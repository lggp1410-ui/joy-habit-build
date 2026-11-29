// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { waitFor } from '@testing-library/dom';
import type { Session, User } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuth } from './useAuth';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  signOut: vi.fn(),
  signInWithOAuth: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: mocks.onAuthStateChange,
      signOut: mocks.signOut,
    },
  },
}));

vi.mock('@/integrations/lovable', () => ({
  lovable: { auth: { signInWithOAuth: mocks.signInWithOAuth } },
}));

describe('useAuth', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    mocks.getSession.mockResolvedValue({ data: { session: null } });
    mocks.onAuthStateChange.mockReturnValue({
      data: { subscription: { unsubscribe: mocks.unsubscribe } },
    });
    mocks.signOut.mockResolvedValue({ error: null });
    mocks.signInWithOAuth.mockResolvedValue({ error: null, redirected: true });
  });

  it('restores the authenticated account and keeps its profile data available', async () => {
    const user = {
      id: 'user-1',
      email: 'person@example.com',
      app_metadata: {},
      aud: 'authenticated',
      created_at: '2026-01-01T00:00:00Z',
      user_metadata: { full_name: 'Pessoa', avatar_url: 'avatar.png' },
    } as User;
    mocks.getSession.mockResolvedValue({ data: { session: { user } as Session } });

    const { result } = renderHook(() => useAuth());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user).toEqual({ id: 'user-1', name: 'Pessoa', avatar: 'avatar.png' });
    expect(result.current.isAuthenticated).toBe(true);
    expect(result.current.isGuest).toBe(false);
  });

  it('continues as guest locally without calling an authentication endpoint', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => result.current.continueAsGuest());

    expect(result.current.user?.id).toBe('guest');
    expect(result.current.isGuest).toBe(true);
    expect(localStorage.getItem('planlizz-guest')).toBe('true');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('uses the managed Google flow and returns failures without throwing', async () => {
    const { result } = renderHook(() => useAuth());
    await waitFor(() => expect(result.current.loading).toBe(false));
    mocks.signInWithOAuth.mockResolvedValue({ error: new Error('popup_closed'), redirected: false });

    let authResult: { error: Error | null } = { error: null };
    await act(async () => {
      authResult = await result.current.signInWithGoogle();
    });

    expect(mocks.signInWithOAuth).toHaveBeenCalledWith('google', {
      redirect_uri: window.location.origin,
    });
    expect(authResult.error?.message).toBe('popup_closed');
  });
});
