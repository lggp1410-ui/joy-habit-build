// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAirtableIcons } from './useAirtableIcons';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  getCachedIcons: vi.fn(),
  setCachedIcons: vi.fn(),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: { functions: { invoke: mocks.invoke } },
}));

vi.mock('@/lib/localDb', () => ({
  getCachedIcons: mocks.getCachedIcons,
  setCachedIcons: mocks.setCachedIcons,
}));

function iconList(filenames: string[]) {
  return {
    categories: [
      {
        name: 'Manha',
        icons: filenames.map(f => ({ url: `https://icons.test/${f}`, filename: f })),
      },
    ],
  };
}

function filenames(categories: { icons: { filename: string }[] }[]) {
  return categories.flatMap(c => c.icons).map(i => i.filename);
}

describe('useAirtableIcons', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    mocks.getCachedIcons.mockResolvedValue([]);
    mocks.setCachedIcons.mockResolvedValue(undefined);
  });

  it('reloads the icon list as soon as a sync finishes', async () => {
    let libraryCalls = 0;
    mocks.invoke.mockImplementation((fn: string) => {
      if (fn === 'sync-airtable-icons') {
        return Promise.resolve({ data: { success: true, stats: { uploaded: 1 } }, error: null });
      }
      libraryCalls += 1;
      return Promise.resolve({
        data: iconList(libraryCalls === 1 ? ['old.png'] : ['old.png', 'new.png']),
        error: null,
      });
    });

    const { result } = renderHook(() => useAirtableIcons());

    await waitFor(() => expect(filenames(result.current.categories)).toContain('new.png'));

    expect(mocks.invoke).toHaveBeenCalledWith('sync-airtable-icons', { method: 'POST' });
    expect(libraryCalls).toBe(2);
  });

  it('keeps the icons from a finished sync when an older request lands later', async () => {
    // Cached library: the background reload and the sync run side by side.
    mocks.getCachedIcons.mockResolvedValue([
      { id: 'Manha/old.png', category: 'Manha', filename: 'old.png', url: 'https://icons.test/old.png' },
    ]);

    let resolveStale: (value: unknown) => void = () => {};
    const stale = new Promise(resolve => {
      resolveStale = resolve;
    });
    let libraryCalls = 0;

    mocks.invoke.mockImplementation((fn: string) => {
      if (fn === 'sync-airtable-icons') {
        return Promise.resolve({ data: { success: true }, error: null });
      }
      libraryCalls += 1;
      if (libraryCalls === 1) return stale;
      return Promise.resolve({ data: iconList(['old.png', 'new.png']), error: null });
    });

    const { result } = renderHook(() => useAirtableIcons());

    await waitFor(() => expect(filenames(result.current.categories)).toContain('new.png'));

    await act(async () => {
      resolveStale({ data: iconList(['old.png']), error: null });
      await new Promise(resolve => setTimeout(resolve, 20));
    });

    expect(filenames(result.current.categories)).toEqual(['old.png', 'new.png']);
  });

  it('lets the next sync attempt run right away after a failed one', async () => {
    mocks.invoke.mockImplementation((fn: string) => {
      if (fn === 'sync-airtable-icons') {
        return Promise.resolve({ data: null, error: new Error('sync failed') });
      }
      return Promise.resolve({ data: iconList(['old.png']), error: null });
    });

    renderHook(() => useAirtableIcons());

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith('sync-airtable-icons', { method: 'POST' }),
    );
    await waitFor(() => expect(localStorage.getItem('planlizz-icons-last-sync')).toBeNull());
  });
});
