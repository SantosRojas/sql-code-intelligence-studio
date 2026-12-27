import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_EDITOR_ZOOM_LEVEL,
  DEFAULT_SPLIT_RATIO,
  EDITOR_ZOOM_STORAGE_KEY,
  MAX_EDITOR_ZOOM_LEVEL,
  MAX_SPLIT_RATIO,
  MIN_EDITOR_ZOOM_LEVEL,
  MIN_SPLIT_RATIO,
  SIDEBAR_STORAGE_KEY,
  SPLIT_RATIO_STORAGE_KEY,
  clampEditorZoomLevel,
  clampSplitRatio,
  parseStoredEditorZoomLevel,
  parseStoredSidebarCollapsed,
  parseStoredSplitRatio,
  persistEditorZoomLevel,
  persistSidebarCollapsed,
  persistSplitRatio,
  readStoredEditorZoomLevel,
  readStoredSidebarCollapsed,
  readStoredSplitRatio,
  splitRatioFromPointer,
} from './preferences';

describe('parseStoredSplitRatio', () => {
  it.each([
    ['28', 28],
    ['72', 72],
    ['42.5', 42.5],
    [' 55 ', 55],
    ['50', 50],
  ])('accepts in-range value %j', (raw, expected) => {
    expect(parseStoredSplitRatio(raw)).toBe(expected);
  });

  it.each([null, '', '   ', '27.9', '72.1', 'abc', 'NaN', 'Infinity', '-50', '150'])('falls back to 50 for %j', (raw) => {
    expect(parseStoredSplitRatio(raw)).toBe(DEFAULT_SPLIT_RATIO);
  });
});

describe('clampSplitRatio', () => {
  it('clamps below and above the allowed range', () => {
    expect(clampSplitRatio(-100)).toBe(MIN_SPLIT_RATIO);
    expect(clampSplitRatio(0)).toBe(MIN_SPLIT_RATIO);
    expect(clampSplitRatio(27.9)).toBe(MIN_SPLIT_RATIO);
    expect(clampSplitRatio(99)).toBe(MAX_SPLIT_RATIO);
  });

  it('rounds to one decimal and keeps in-range values', () => {
    expect(clampSplitRatio(55.44)).toBe(55.4);
    expect(clampSplitRatio(55.46)).toBe(55.5);
    expect(clampSplitRatio(50)).toBe(50);
  });

  it('returns the default for non-finite values', () => {
    expect(clampSplitRatio(Number.NaN)).toBe(DEFAULT_SPLIT_RATIO);
    expect(clampSplitRatio(Number.POSITIVE_INFINITY)).toBe(DEFAULT_SPLIT_RATIO);
    expect(clampSplitRatio(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_SPLIT_RATIO);
  });
});

describe('splitRatioFromPointer', () => {
  it('computes the percentage relative to the container', () => {
    expect(splitRatioFromPointer(550, 100, 1000)).toBe(45);
    expect(splitRatioFromPointer(600, 0, 400)).toBe(72);
  });

  it('clamps pointer positions outside the container', () => {
    expect(splitRatioFromPointer(-500, 100, 1000)).toBe(MIN_SPLIT_RATIO);
    expect(splitRatioFromPointer(5000, 100, 1000)).toBe(MAX_SPLIT_RATIO);
  });

  it('returns the default when the container has no width', () => {
    expect(splitRatioFromPointer(500, 100, 0)).toBe(DEFAULT_SPLIT_RATIO);
    expect(splitRatioFromPointer(500, 100, -10)).toBe(DEFAULT_SPLIT_RATIO);
  });
});

describe('parseStoredEditorZoomLevel', () => {
  it.each([
    ['-5', -5],
    ['0', 0],
    [' 12 ', 12],
    ['20', 20],
  ])('accepts in-range value %j', (raw, expected) => {
    expect(parseStoredEditorZoomLevel(raw)).toBe(expected);
  });

  it.each([null, '', '   ', '1.5', '-6', '21', 'abc', 'NaN', 'Infinity'])('falls back to default for %j', (raw) => {
    expect(parseStoredEditorZoomLevel(raw)).toBe(DEFAULT_EDITOR_ZOOM_LEVEL);
  });
});

describe('clampEditorZoomLevel', () => {
  it('clamps and rounds values to the allowed range', () => {
    expect(clampEditorZoomLevel(-100)).toBe(MIN_EDITOR_ZOOM_LEVEL);
    expect(clampEditorZoomLevel(100)).toBe(MAX_EDITOR_ZOOM_LEVEL);
    expect(clampEditorZoomLevel(2.4)).toBe(2);
    expect(clampEditorZoomLevel(2.6)).toBe(3);
    expect(clampEditorZoomLevel(4)).toBe(4);
  });

  it('returns the default for non-finite values', () => {
    expect(clampEditorZoomLevel(Number.NaN)).toBe(DEFAULT_EDITOR_ZOOM_LEVEL);
    expect(clampEditorZoomLevel(Number.POSITIVE_INFINITY)).toBe(DEFAULT_EDITOR_ZOOM_LEVEL);
  });
});

describe('parseStoredSidebarCollapsed', () => {
  it.each([
    ['1', true],
    ['0', false],
    [null, false],
    ['true', false],
    ['', false],
  ])('parses %j as %s', (raw, expected) => {
    expect(parseStoredSidebarCollapsed(raw)).toBe(expected);
  });
});

describe('localStorage helpers', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads stored values with defaults', () => {
    expect(readStoredSplitRatio()).toBe(50);
    expect(readStoredSidebarCollapsed()).toBe(false);
    expect(readStoredEditorZoomLevel()).toBe(DEFAULT_EDITOR_ZOOM_LEVEL);

    window.localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, '61.5');
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, '1');
    window.localStorage.setItem(EDITOR_ZOOM_STORAGE_KEY, '4');
    expect(readStoredSplitRatio()).toBe(61.5);
    expect(readStoredSidebarCollapsed()).toBe(true);
    expect(readStoredEditorZoomLevel()).toBe(4);
  });

  it('persists split ratio, sidebar state, and editor zoom', () => {
    persistSplitRatio(64);
    expect(window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBe('64');

    persistSidebarCollapsed(true);
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('1');

    persistSidebarCollapsed(false);
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('0');

    persistEditorZoomLevel(7);
    expect(window.localStorage.getItem(EDITOR_ZOOM_STORAGE_KEY)).toBe('7');
    persistEditorZoomLevel(999);
    expect(window.localStorage.getItem(EDITOR_ZOOM_STORAGE_KEY)).toBe(String(MAX_EDITOR_ZOOM_LEVEL));
  });

  it('reads defaults when localStorage.getItem throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    expect(readStoredSplitRatio()).toBe(50);
    expect(readStoredSidebarCollapsed()).toBe(false);
    expect(readStoredEditorZoomLevel()).toBe(DEFAULT_EDITOR_ZOOM_LEVEL);
  });

  it('does not throw when localStorage.setItem throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    expect(() => persistSplitRatio(55)).not.toThrow();
    expect(() => persistSidebarCollapsed(true)).not.toThrow();
    expect(() => persistEditorZoomLevel(3)).not.toThrow();
  });
});
