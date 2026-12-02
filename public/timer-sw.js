// PlanLizz Service Worker — background timer, precise reminders, offline cache
// Version: 7.0

const CACHE_NAME = 'planlizz-v7.0';
const STATIC_ASSETS = [
  '/', '/index.html', '/manifest.json', '/images/logo.png',
  '/sounds/Pop.m4a', '/sounds/Ding.m4a', '/sounds/Conquista.m4a', '/sounds/Correto.m4a',
  '/sounds/Flecha.m4a', '/sounds/Latido.m4a', '/sounds/Passaros.mp3', '/sounds/Gatinho.m4a',
  '/sounds/Apito.m4a',
];

const ACTIVE_TIMER_TAG = 'active-timer';
const COMPLETION_TAG = 'timer-task-complete';
const ACTIONS = [{ action: 'open', title: '▶ Abrir App' }];

// ── Install / activate ───────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(STATIC_ASSETS.map((url) => cache.add(url).catch(() => {})))
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      caches.keys().then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      ),
      restoreState(),
    ])
  );
});

// ── Fetch ────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(() =>
        caches.match('/index.html').then((r) => r || fetch(event.request))
      )
    );
    return;
  }

  if (url.pathname.startsWith('/icons/') || url.pathname.startsWith('/images/') || url.pathname.startsWith('/sounds/')) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
          }
          return response;
        }).catch(() => new Response('', { status: 404 }));
      })
    );
    return;
  }

  event.respondWith(
    fetch(event.request).then((response) => {
      if (response.ok) {
        const clone = response.clone();
        caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
      }
      return response;
    }).catch(() => caches.match(event.request))
  );
});

// ── IndexedDB persistence ────────────────────────────────────────────────────
const IDB_NAME = 'planlizz-sw-reminders';
const IDB_VERSION = 2;
const IDB_STORE = 'reminders';
const IDB_TIMER_STORE = 'activeTimer';

function openIDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(IDB_TIMER_STORE)) db.createObjectStore(IDB_TIMER_STORE, { keyPath: 'id' });
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = (e) => reject(e.target.error);
  });
}

async function idbOp(store, mode, fn) {
  try {
    const db = await openIDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      let result;
      if (req) req.onsuccess = (e) => { result = e.target.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = reject;
    });
  } catch (e) {
    console.warn('[SW] IDB error:', e);
    return undefined;
  }
}

const idbSaveReminder = (r) => idbOp(IDB_STORE, 'readwrite', (s) => s.put(r));
const idbDeleteReminder = (id) => idbOp(IDB_STORE, 'readwrite', (s) => s.delete(id));
const idbGetReminders = async () => (await idbOp(IDB_STORE, 'readonly', (s) => s.getAll())) || [];
const idbSaveTimer = (t) => idbOp(IDB_TIMER_STORE, 'readwrite', (s) => s.put({ ...t, id: 'current' }));
const idbGetTimer = async () => (await idbOp(IDB_TIMER_STORE, 'readonly', (s) => s.get('current'))) || null;
const idbClearTimer = () => idbOp(IDB_TIMER_STORE, 'readwrite', (s) => s.delete('current'));

// ── Helpers ──────────────────────────────────────────────────────────────────
function formatSeconds(secs) {
  const abs = Math.abs(secs);
  const m = String(Math.floor(abs / 60)).padStart(2, '0');
  const s = String(abs % 60).padStart(2, '0');
  return `${secs < 0 ? '-' : ''}${m}:${s}`;
}

async function closeByTag(tag) {
  try {
    const ns = await self.registration.getNotifications({ tag });
    ns.forEach((n) => n.close());
  } catch {}
}

// The same alert can be requested from several paths (screen, scheduled
// alert, background engine). Show it once per tag within a short window.
const recentlyShown = {};
function shouldShowOnce(key, windowMs = 5000) {
  const now = Date.now();
  if (recentlyShown[key] && now - recentlyShown[key] < windowMs) return false;
  recentlyShown[key] = now;
  return true;
}

async function playAudioInSW(soundUrl) {
  try {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    clients.forEach((client) => client.postMessage({ type: 'PLAY_COMPLETION_SOUND', soundUrl }));
  } catch (e) {
    console.error('[SW] playAudioInSW error:', e);
  }
}

// ── Reminders (exact time, persisted) ────────────────────────────────────────
// { id -> { id, fireAtMs, title, body, tag, vibrate, playSound, soundUrl, data } }
const scheduledReminders = {};
const reminderTimeouts = {};
let reminderPollId = null;

function scheduleReminder(r) {
  if (reminderTimeouts[r.id]) clearTimeout(reminderTimeouts[r.id]);
  scheduledReminders[r.id] = r;
  const delay = Math.max(0, r.fireAtMs - Date.now());
  // Fast path: precise timeout. The poller below is the safety net when the
  // browser delays timers.
  reminderTimeouts[r.id] = setTimeout(checkReminders, delay);
  if (reminderPollId === null) reminderPollId = setInterval(checkReminders, 1000);
}

function removeReminder(id) {
  if (reminderTimeouts[id]) clearTimeout(reminderTimeouts[id]);
  delete reminderTimeouts[id];
  delete scheduledReminders[id];
  idbDeleteReminder(id);
  if (Object.keys(scheduledReminders).length === 0 && reminderPollId !== null) {
    clearInterval(reminderPollId);
    reminderPollId = null;
  }
}

function checkReminders() {
  const now = Date.now();
  Object.values(scheduledReminders).forEach((r) => {
    if (now >= r.fireAtMs) {
      removeReminder(r.id);
      // Skip reminders that are far too late (e.g. device was off for hours).
      if (now - r.fireAtMs <= 10 * 60 * 1000) fireReminder(r);
    }
  });
}

function fireReminder(r) {
  const tag = r.tag || 'reminder';
  if (!shouldShowOnce(`${tag}-${r.fireAtMs}`, 60000)) return Promise.resolve();
  if (tag === COMPLETION_TAG && !shouldShowOnce(COMPLETION_TAG)) return Promise.resolve();
  if (r.playSound && r.soundUrl) playAudioInSW(r.soundUrl);
  return self.registration.showNotification(r.title, {
    body: r.body,
    icon: '/images/logo.png',
    badge: '/images/logo.png',
    vibrate: r.vibrate || [300, 100, 300, 100, 300, 100, 400],
    tag,
    requireInteraction: true,
    silent: false,
    renotify: true,
    data: r.data || { url: '/', type: 'reminder', tag },
    actions: ACTIONS,
  });
}

// ── Background timer engine ──────────────────────────────────────────────────
// Single owner of the live timer notification. It uses the same formula as
// the screen (pausedRemaining - elapsed since startTimestamp) and ticks on the
// same second boundaries, so both always show the same value. It only exists
// while the timer is running: pausing or stopping removes the notification.

let bgTimer = null;
let bgTimeoutId = null;
let lastShownSecond = null;

function remainingSecondsAt(now) {
  const elapsedMs = now - bgTimer.startTimestamp;
  return Math.ceil((bgTimer.pausedRemaining * 1000 - elapsedMs) / 1000);
}

function stopEngine() {
  if (bgTimeoutId !== null) clearTimeout(bgTimeoutId);
  bgTimeoutId = null;
  lastShownSecond = null;
}

function startEngine() {
  stopEngine();
  tick();
}

function tick() {
  if (!bgTimer || bgTimer.isPaused) return stopEngine();
  const now = Date.now();
  const secs = remainingSecondsAt(now);

  if (secs !== lastShownSecond) {
    lastShownSecond = secs;
    showTimerNotification(secs);
  }

  if (secs <= 0 && !bgTimer.completionFired && !bgTimer.isResting) {
    bgTimer.completionFired = true;
    idbSaveTimer(bgTimer);
    fireReminder({
      id: 'bg-completion',
      fireAtMs: bgTimer.startTimestamp + bgTimer.pausedRemaining * 1000,
      title: `✅ ${bgTimer.taskName}`,
      body: `Tarefa ${bgTimer.taskName} concluída! ⭐ Hora da próxima!`,
      tag: COMPLETION_TAG,
      vibrate: [300, 100, 300, 100, 400, 100, 400],
      playSound: bgTimer.playSound,
      soundUrl: bgTimer.soundUrl,
      data: bgTimer.data || { url: '/', type: 'completion' },
    });
  }

  // Align to the next second boundary of the shared start timestamp.
  const msIntoSecond = (now - bgTimer.startTimestamp) % 1000;
  const delay = msIntoSecond <= 0 ? 1000 : 1000 - msIntoSecond;
  bgTimeoutId = setTimeout(tick, delay + 5);
}

function showTimerNotification(secs) {
  if (!bgTimer) return Promise.resolve();
  const emoji = bgTimer.isResting ? '🌴' : '⏱️';
  const first = !bgTimer.visibleStarted;
  if (first) {
    bgTimer.visibleStarted = true;
    idbSaveTimer(bgTimer);
  }
  return self.registration.showNotification(`${emoji} ${bgTimer.taskName}`, {
    body: formatSeconds(secs),
    icon: '/images/logo.png',
    badge: '/images/logo.png',
    tag: ACTIVE_TIMER_TAG,
    requireInteraction: true,
    silent: true,
    renotify: false,
    data: bgTimer.data || { url: '/', isPersistentTimer: true },
    actions: ACTIONS,
  });
}

function setRunningTimer(data) {
  bgTimer = {
    taskName: data.taskName,
    startTimestamp: data.startTimestamp,
    pausedRemaining: data.pausedRemaining,
    isResting: !!data.isResting,
    soundUrl: data.soundUrl || '',
    playSound: !!data.playSound,
    isPaused: false,
    data: data.data || { url: '/', isPersistentTimer: true },
    completionFired: false,
    visibleStarted: false,
  };
  // A timer restored already past zero must not re-alert.
  bgTimer.completionFired = remainingSecondsAt(Date.now()) <= 0;
  idbSaveTimer(bgTimer);
  startEngine();
}

function clearTimer() {
  bgTimer = null;
  stopEngine();
  idbClearTimer();
  return closeByTag(ACTIVE_TIMER_TAG);
}

// ── Restore after the SW was stopped by the browser ──────────────────────────
let restored = null;
function restoreState() {
  if (!restored) {
    restored = (async () => {
      const items = await idbGetReminders();
      items.forEach((r) => scheduleReminder(r));
      checkReminders();

      const saved = await idbGetTimer();
      if (saved && !bgTimer) {
        bgTimer = saved;
        if (saved.isPaused) {
          await closeByTag(ACTIVE_TIMER_TAG);
        } else {
          startEngine();
        }
      }
    })();
  }
  return restored;
}

// ── Messages from the app ────────────────────────────────────────────────────
self.addEventListener('message', (event) => {
  const data = event.data || {};
  const work = (async () => {
    await restoreState();
    await handleMessage(data);
  })();
  if (event.waitUntil) event.waitUntil(work);
});

async function handleMessage(data) {
  switch (data.type) {
    case 'SKIP_WAITING':
      self.skipWaiting();
      return;

    case 'REGISTER_BACKGROUND_TIMER':
    case 'RESUME_BACKGROUND_TIMER':
      setRunningTimer(data);
      return;

    case 'PAUSE_BACKGROUND_TIMER':
      stopEngine();
      if (bgTimer) {
        bgTimer.pausedRemaining = data.pausedRemaining;
        bgTimer.startTimestamp = Date.now();
        bgTimer.isPaused = true;
        bgTimer.visibleStarted = false;
        idbSaveTimer(bgTimer);
      }
      // Notification shows only while the timer is running.
      await closeByTag(ACTIVE_TIMER_TAG);
      return;

    case 'STOP_BACKGROUND_TIMER':
    case 'STOP_PERSISTENT_TIMER':
      await clearTimer();
      return;

    // The screen used to draw the live notification itself. The engine owns it
    // now, so these only act as a keep-alive that restarts a stalled engine.
    case 'START_PERSISTENT_TIMER':
    case 'UPDATE_PERSISTENT_TIMER':
      if (bgTimer && !bgTimer.isPaused && bgTimeoutId === null) startEngine();
      return;

    case 'SCHEDULE_NOTIFICATION': {
      const fireAtMs = data.fireAtMs || data.targetTimestamp || Date.now() + (data.delay || 0);
      const reminder = {
        id: data.id,
        fireAtMs,
        title: data.title,
        body: data.body,
        vibrate: data.vibrate,
        tag: data.tag,
        playSound: !!data.playSound,
        soundUrl: data.soundUrl || '',
        data: data.data,
      };
      if (fireAtMs <= Date.now()) {
        removeReminder(reminder.id);
        await fireReminder(reminder);
        return;
      }
      await idbSaveReminder(reminder);
      scheduleReminder(reminder);
      return;
    }

    case 'PLAY_SOUND':
      if (data.soundUrl) playAudioInSW(data.soundUrl);
      return;

    case 'CANCEL_NOTIFICATION':
      if (data.id) removeReminder(data.id);
      if (data.tag) await closeByTag(data.tag);
      return;

    case 'CANCEL_ALL':
      Object.keys(scheduledReminders).forEach((id) => {
        if (!id.startsWith('reminder-')) removeReminder(id);
      });
      await clearTimer();
      return;

    case 'CANCEL_REMINDERS':
      Object.keys(scheduledReminders).forEach((id) => {
        if (id.startsWith('reminder-')) removeReminder(id);
      });
      return;
  }
}

// ── Notification click ───────────────────────────────────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const url = notifData.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes(self.location.origin)) {
          client.postMessage({
            type: 'NOTIFICATION_CLICKED',
            url,
            notifData,
            routineId: notifData.routineId,
            openTimer: !!(notifData.openTimer || notifData.isPersistentTimer),
          });
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});

// ── Push ─────────────────────────────────────────────────────────────────────
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = {}; }
  event.waitUntil(
    self.registration.showNotification(payload.title || 'PlanLizz', {
      body: payload.body || '',
      icon: '/images/logo.png',
      badge: '/images/logo.png',
      vibrate: [300, 100, 300, 100, 300],
      tag: payload.tag || 'planlizz-reminder',
      requireInteraction: true,
      renotify: true,
      silent: false,
      data: payload.data || { url: '/' },
      actions: ACTIONS,
    })
  );
});
