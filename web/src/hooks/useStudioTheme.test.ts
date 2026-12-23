import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_STORAGE_KEY } from '../lib/theme';
import { installMatchMedia } from '../test/matchMedia';
import { useStudioTheme } from './useStudioTheme';

beforeEach(() => {
  window.localStorage.clear();
  document.head.innerHTML = '<meta name="theme-color" content="#000000">';
  delete document.documentElement.dataset.theme;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useStudioTheme', () => {
  it('defaults to system preference and reacts to OS theme changes', () => {
    const media = installMatchMedia(false);
    const { result, unmount } = renderHook(() => useStudioTheme());

    expect(result.current.themePreference).toBe('system');
    expect(result.current.resolvedTheme).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(media.listenerCount()).toBe(1);

    act(() => media.setMatches(true));
    expect(result.current.resolvedTheme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#0b1220');

    act(() => media.setMatches(false));
    expect(result.current.resolvedTheme).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    unmount();
    expect(media.listenerCount()).toBe(0);
  });

  it('loads the persisted preference and switches explicit themes without subscribing', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    const media = installMatchMedia(false);
    const { result } = renderHook(() => useStudioTheme());

    expect(result.current.themePreference).toBe('dark');
    expect(result.current.resolvedTheme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(media.listenerCount()).toBe(0);

    act(() => result.current.changeTheme('system'));
    expect(result.current.themePreference).toBe('system');
    expect(result.current.resolvedTheme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');
    expect(media.listenerCount()).toBe(1);

    act(() => result.current.changeTheme('light'));
    expect(result.current.themePreference).toBe('light');
    expect(result.current.resolvedTheme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(media.listenerCount()).toBe(0);

    act(() => result.current.changeTheme('dark'));
    expect(result.current.resolvedTheme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('works when matchMedia is unavailable', () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: undefined });
    const { result } = renderHook(() => useStudioTheme());

    expect(result.current.resolvedTheme).toBe('light');
    act(() => result.current.changeTheme('system'));
    expect(result.current.themePreference).toBe('system');
    expect(result.current.resolvedTheme).toBe('light');
  });
});
