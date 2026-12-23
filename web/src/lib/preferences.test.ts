import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SPLIT_RATIO,
  MAX_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  SIDEBAR_STORAGE_KEY,
  SPLIT_RATIO_STORAGE_KEY,
  clampSplitRatio,
  parseStoredSidebarCollapsed,
  parseStoredSplitRatio,
  persistSidebarCollapsed,
  persistSplitRatio,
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

    window.localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, '61.5');
    window.localStorage.setItem(SIDEBAR_STORAGE_KEY, '1');
    expect(readStoredSplitRatio()).toBe(61.5);
    expect(readStoredSidebarCollapsed()).toBe(true);
  });

  it('persists split ratio and sidebar state', () => {
    persistSplitRatio(64);
    expect(window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBe('64');

    persistSidebarCollapsed(true);
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('1');

    persistSidebarCollapsed(false);
    expect(window.localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe('0');
  });

  it('reads defaults when localStorage.getItem throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    expect(readStoredSplitRatio()).toBe(50);
    expect(readStoredSidebarCollapsed()).toBe(false);
  });

  it('does not throw when localStorage.setItem throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    expect(() => persistSplitRatio(55)).not.toThrow();
    expect(() => persistSidebarCollapsed(true)).not.toThrow();
  });
});
