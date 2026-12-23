import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SIDEBAR_STORAGE_KEY } from '../lib/preferences';
import { useSidebarCollapsed } from './useSidebarCollapsed';

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useSidebarCollapsed', () => {
  it('starts expanded by default and persists changes', () => {
    const { result } = renderHook(() => useSidebarCollapsed());

    expect(result.current.sidebarCollapsed).toBe(false);
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('0');

    act(() => result.current.setSidebarCollapsed(true));
    expect(result.current.sidebarCollapsed).toBe(true);
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('1');

    act(() => result.current.setSidebarCollapsed(false));
    expect(result.current.sidebarCollapsed).toBe(false);
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('0');
  });

  it('restores a persisted collapsed state on mount', () => {
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, '1');
    const { result } = renderHook(() => useSidebarCollapsed());
    expect(result.current.sidebarCollapsed).toBe(true);
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('1');
  });

  it('still toggles when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    const { result } = renderHook(() => useSidebarCollapsed());

    expect(result.current.sidebarCollapsed).toBe(false);
    act(() => result.current.setSidebarCollapsed(true));
    expect(result.current.sidebarCollapsed).toBe(true);
  });
});
