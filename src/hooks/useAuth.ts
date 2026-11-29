import { useCallback, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { lovable } from '@/integrations/lovable';

export interface AuthUser {
  id: string;
  name?: string;
  avatar?: string;
}

interface AuthState {
  user: AuthUser | null;
  isGuest: boolean;
  loading: boolean;
}

const GUEST_KEY = 'planlizz-guest';
const GUEST_USER: AuthUser = { id: 'guest', name: 'Guest' };

function isGuestUser() {
  try {
    return localStorage.getItem(GUEST_KEY) === 'true';
  } catch {
    return false;
  }
}

function setGuestUser(enabled: boolean) {
  try {
    if (enabled) localStorage.setItem(GUEST_KEY, 'true');
    else localStorage.removeItem(GUEST_KEY);
  } catch {
    // The in-memory state still works when browser storage is unavailable.
  }
}

function toAuthUser(user: User): AuthUser {
  const metadata = user.user_metadata ?? {};
  return {
    id: user.id,
    name: metadata.full_name ?? metadata.name ?? user.email ?? undefined,
    avatar: metadata.avatar_url ?? metadata.picture ?? undefined,
  };
}

export function useAuth() {
  const [state, setState] = useState<AuthState>(() => {
    const guest = isGuestUser();
    return {
      user: guest ? GUEST_USER : null,
      isGuest: guest,
      loading: true,
    };
  });

  useEffect(() => {
    let mounted = true;

    const applySession = (session: Session | null) => {
      if (!mounted) return;
      const authUser = session?.user ? toAuthUser(session.user) : null;
      const guest = !authUser && isGuestUser();
      if (authUser) setGuestUser(false);
      setState({
        user: authUser ?? (guest ? GUEST_USER : null),
        isGuest: guest,
        loading: false,
      });
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      applySession(session);
    });

    supabase.auth.getSession()
      .then(({ data: { session } }) => applySession(session))
      .catch(() => applySession(null));

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const continueAsGuest = useCallback(async () => {
    setGuestUser(true);
    setState({ user: GUEST_USER, isGuest: true, loading: false });
  }, []);

  const signOut = useCallback(async () => {
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Local sign-out below still clears the app state if the network is unavailable.
    }
    setGuestUser(false);
    setState({ user: null, isGuest: false, loading: false });
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<{ error: Error | null }> => {
    try {
      const result = await lovable.auth.signInWithOAuth('google', {
        redirect_uri: window.location.origin,
      });
      return { error: result.error ?? null };
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  }, []);

  const isAuthenticated = !!state.user || state.isGuest;

  return { ...state, isAuthenticated, continueAsGuest, signOut, signInWithGoogle };
}
