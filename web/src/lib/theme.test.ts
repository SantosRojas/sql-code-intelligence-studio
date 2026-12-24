import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  canvasTokens,
  edgeLook,
  edgeLooks,
  flowPalette,
  flowPalettes,
  getStoredThemePreference,
  graphPalette,
  graphPalettes,
  resolveTheme,
} from './theme';
import { installMatchMedia } from '../test/matchMedia';

describe('getStoredThemePreference', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('defaults to system when nothing is stored', () => {
    expect(getStoredThemePreference()).toBe('system');
  });

  it.each(['light', 'dark', 'system'] as const)('returns stored preference %s', (preference) => {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    expect(getStoredThemePreference()).toBe(preference);
  });

  it('ignores invalid stored values', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'sepia');
    expect(getStoredThemePreference()).toBe('system');
  });

  it('falls back to system when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    expect(getStoredThemePreference()).toBe('system');
  });
});

describe('resolveTheme', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns explicit preferences unchanged', () => {
    installMatchMedia(true);
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
  });

  it('resolves system from the OS media query', () => {
    installMatchMedia(false);
    expect(resolveTheme('system')).toBe('light');
    installMatchMedia(true);
    expect(resolveTheme('system')).toBe('dark');
  });

  it('resolves system to light when matchMedia is unavailable', () => {
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: undefined });
    expect(resolveTheme('system')).toBe('light');
  });
});

describe('applyTheme', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.head.innerHTML = '<meta name="theme-color" content="#000000">';
    delete document.documentElement.dataset.theme;
    document.documentElement.style.colorScheme = '';
  });
  afterEach(() => vi.restoreAllMocks());

  it('updates root dataset, color-scheme, meta theme-color, and persistence', () => {
    installMatchMedia(false);
    expect(applyTheme('dark')).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#0b1220');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    expect(applyTheme('light')).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#101c31');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('resolves and persists system using the media query', () => {
    const media = installMatchMedia(true);
    expect(applyTheme('system')).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');

    media.setMatches(false);
    expect(applyTheme('system')).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe('#101c31');
  });

  it('works without a theme-color meta tag and when storage throws', () => {
    installMatchMedia(false);
    document.head.innerHTML = '';
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    expect(applyTheme('dark')).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});

describe('theme palettes', () => {
  it('exposes flow palettes by resolved theme with statement fallback', () => {
    expect(flowPalettes.light).toBeDefined();
    expect(flowPalettes.dark).toBeDefined();
    expect(flowPalette('light', 'write')).toEqual({ bg: '#eaf8f1', border: '#67b48c', text: '#1d6847' });
    expect(flowPalette('dark', 'write')).toEqual({ bg: '#122a21', border: '#4f9f7c', text: '#a8e3c5' });
    expect(flowPalette('light', 'unknown-kind')).toEqual(flowPalettes.light.statement);
    expect(flowPalette('dark', undefined)).toEqual(flowPalettes.dark.statement);
  });

  it('exposes edge looks with default fallback', () => {
    expect(edgeLooks.light).toBeDefined();
    expect(edgeLooks.dark).toBeDefined();
    expect(edgeLook('light', 'loop')).toEqual({ color: '#8b6ab8', dash: '5 4' });
    expect(edgeLook('dark', 'terminal')).toEqual({ color: '#7f8ba0', dash: '3 3' });
    expect(edgeLook('light', 'unknown')).toEqual(edgeLooks.light.default);
    expect(edgeLook('dark', undefined)).toEqual(edgeLooks.dark.default);
  });

  it('exposes graph palettes with source fallback', () => {
    expect(graphPalettes.light).toBeDefined();
    expect(graphPalettes.dark).toBeDefined();
    expect(graphPalette('light', 'root')).toEqual(graphPalettes.light.root);
    expect(graphPalette('dark', 'procedure')).toEqual(graphPalettes.dark.procedure);
    expect(graphPalette('light', 'encrypted')).toEqual({
      background: '#fff1e4',
      border: '#cf8a3a',
      color: '#7a3f0b',
    });
    expect(graphPalette('dark', 'encrypted')).toEqual({
      background: '#32230f',
      border: '#c9873a',
      color: '#f3c98f',
    });
    expect(graphPalette('light', 'encrypted')).not.toEqual(graphPalette('light', 'unresolved'));
    expect(graphPalette('dark', 'encrypted')).not.toEqual(graphPalette('dark', 'unresolved'));
    expect(graphPalette('light', 'unknown')).toEqual(graphPalettes.light.source);
    expect(graphPalette('dark', undefined)).toEqual(graphPalettes.dark.source);
  });

  it('defines distinct canvas tokens per theme', () => {
    expect(canvasTokens.light.dot).not.toBe(canvasTokens.dark.dot);
    expect(canvasTokens.light.focusRing).toBe('#3978db');
    expect(canvasTokens.dark.focusRing).toBe('#6ea8ff');
  });
});
