import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { getCachedIcons, setCachedIcons, CachedIcon } from '@/lib/localDb';
import { ICON_CATEGORIES } from '@/types/routine';

export interface AirtableIcon {
  url: string;
  filename: string;
}

export interface AirtableCategory {
  name: string;
  icons: AirtableIcon[];
}

const SYNC_KEY = 'planlizz-icons-last-sync';
const SYNC_DONE_KEY = 'planlizz-icons-last-sync-done';
const SYNC_INTERVAL_MS = 60_000;
const SYNC_CHANNEL = 'planlizz-icons-synced';

const CATEGORY_ORDER: string[] = [...ICON_CATEGORIES];

function filterValidIcons(categories: AirtableCategory[]): AirtableCategory[] {
  return categories.map(cat => {
    const seen = new Set<string>();
    return {
      ...cat,
      icons: cat.icons.filter(icon => {
        if (!icon.url || !icon.filename) return false;
        const isValid = icon.url.startsWith('http') || icon.url.startsWith('data:');
        if (!isValid) return false;
        if (seen.has(icon.filename)) return false;
        seen.add(icon.filename);
        return true;
      }),
    };
  }).filter(cat => cat.icons.length > 0);
}

function sortCategories(cats: AirtableCategory[]): AirtableCategory[] {
  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const map = Object.fromEntries(cats.map(c => [normalize(c.name), c]));
  const ordered = CATEGORY_ORDER.filter(n => map[n]).map(n => map[n]);
  const rest = cats.filter(c => !CATEGORY_ORDER.includes(normalize(c.name)));

  return [...ordered, ...rest];
}

function idbToCategories(cached: CachedIcon[]): AirtableCategory[] {
  const map: Record<string, AirtableCategory> = {};
  for (const icon of cached) {
    if (!map[icon.category]) map[icon.category] = { name: icon.category, icons: [] };
    map[icon.category].icons.push({ url: icon.url, filename: icon.filename });
  }
  return sortCategories(Object.values(map));
}

function apiToIdb(categories: AirtableCategory[]): CachedIcon[] {
  const result: CachedIcon[] = [];
  for (const cat of categories) {
    for (const icon of cat.icons) {
      result.push({
        id: `${cat.name}/${icon.filename}`,
        category: cat.name,
        filename: icon.filename,
        url: icon.url,
      });
    }
  }
  return result;
}

export function useAirtableIcons() {
  const [categories, setCategories] = useState<AirtableCategory[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let channel: BroadcastChannel | null = null;
    // Only the newest request may write the list. A refresh started before a
    // sync must never overwrite the result of the refresh started after it.
    let requestSeq = 0;

    async function loadFromIDB() {
      try {
        const cached = await getCachedIcons();
        if (!cancelled && cached.length > 0) {
          const cats = filterValidIcons(idbToCategories(cached));
          if (cats.length > 0) {
            setCategories(cats);
            setIsLoading(false);
            // Refresh from server in background
            void refreshFromServer(true);
            return true;
          }
        }
      } catch {
        // ignore IDB errors
      }
      return false;
    }

    async function refreshFromServer(background = false) {
      const seq = ++requestSeq;
      try {
        const { data, error: fnError } = await supabase.functions.invoke('airtable-icons');
        if (cancelled || seq !== requestSeq) return;

        if (fnError) {
          if (!background) {
            setError(`Icons API error: ${fnError.message}`);
            setIsLoading(false);
          }
          return;
        }

        if (data?.categories && data.categories.length > 0) {
          const sorted = sortCategories(data.categories);
          const filtered = filterValidIcons(sorted);

          setCategories(filtered);
          setError(null);
          setIsLoading(false);

          // Persist to IndexedDB for offline use
          const toCache = apiToIdb(filtered);
          await setCachedIcons(toCache);
        } else if (!background) {
          // Empty DB — server may still be syncing; retry after 8s
          setIsLoading(false);
          if (!cancelled) {
            retryTimer = setTimeout(() => {
              if (!cancelled) refreshFromServer(false);
            }, 8000);
          }
        }
      } catch (err: any) {
        if (cancelled || seq !== requestSeq) return;
        if (!background) {
          setError(err.message);
          setIsLoading(false);
        }
      }
    }

    // Pull new icons from Airtable into PlanLizz storage, then refresh the list
    async function syncFromAirtable(force = false) {
      if (cancelled || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
      if (!force) {
        const last = Number(localStorage.getItem(SYNC_KEY) || 0);
        if (Date.now() - last < SYNC_INTERVAL_MS - 1000) return;
      }
      localStorage.setItem(SYNC_KEY, String(Date.now()));
      setIsSyncing(true);
      try {
        const { error: syncError } = await supabase.functions.invoke('sync-airtable-icons', { method: 'POST' });
        if (cancelled) return;

        if (syncError) {
          // A failed sync must not make the next attempt wait out the throttle.
          try {
            localStorage.removeItem(SYNC_KEY);
          } catch {
            // ignore storage errors
          }
          return;
        }

        // New icons are stored now: reload the library right away instead of
        // waiting for the next poll or for the library being reopened.
        await refreshFromServer(true);

        // Tell every other open library (and other tabs) to reload too.
        try {
          localStorage.setItem(SYNC_DONE_KEY, String(Date.now()));
        } catch {
          // ignore storage errors
        }
        try {
          channel?.postMessage('synced');
        } catch {
          // ignore channel errors
        }
      } catch {
        try {
          localStorage.removeItem(SYNC_KEY);
        } catch {
          // ignore storage errors
        }
      } finally {
        if (!cancelled) setIsSyncing(false);
      }
    }

    refreshRef.current = () => {
      if (!cancelled) void refreshFromServer(false);
    };

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(SYNC_CHANNEL);
        channel.onmessage = () => {
          if (!cancelled) void refreshFromServer(true);
        };
      } catch {
        channel = null;
      }
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key === SYNC_DONE_KEY && !cancelled) void refreshFromServer(true);
    };
    window.addEventListener('storage', onStorage);

    async function init() {
      const hadCache = await loadFromIDB();
      if (!hadCache) {
        // No cache — fetch from network immediately
        await refreshFromServer(false);
      }
      void syncFromAirtable(false);
    }

    init();
    const syncTimer = setInterval(() => {
      void syncFromAirtable(false);
    }, SYNC_INTERVAL_MS);
    const onOnline = () => {
      void syncFromAirtable(false);
    };
    window.addEventListener('online', onOnline);

    return () => {
      cancelled = true;
      refreshRef.current = () => {};
      if (retryTimer) clearTimeout(retryTimer);
      clearInterval(syncTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('storage', onStorage);
      try {
        channel?.close();
      } catch {
        // ignore channel errors
      }
    };
  }, []);

  const refresh = useCallback(() => refreshRef.current(), []);

  return { categories, isLoading, isSyncing, error, refresh };
}
