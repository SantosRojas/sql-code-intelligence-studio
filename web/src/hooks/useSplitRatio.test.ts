import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPLIT_RATIO_STORAGE_KEY } from '../lib/preferences';
import { useSplitRatio } from './useSplitRatio';

function keyEvent(key: string) {
  return { key, preventDefault: vi.fn() } as unknown as ReactKeyboardEvent<HTMLDivElement>;
}

function pointerDownEvent() {
  return { preventDefault: vi.fn() } as unknown as ReactPointerEvent<HTMLDivElement>;
}

function makeContainer(left: number, width: number) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
    left, width, top: 0, height: 500, right: left + width, bottom: 500, x: left, y: 0, toJSON: () => ({}),
  } as DOMRect);
  return container;
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = '';
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.style.cursor = '';
  document.body.style.userSelect = '';
});

describe('useSplitRatio', () => {
  it('loads a valid persisted ratio and ignores invalid values', () => {
    window.localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, '63.5');
    const first = renderHook(() => useSplitRatio());
    expect(first.result.current.splitRatio).toBe(63.5);
    first.unmount();

    window.localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, '99');
    const second = renderHook(() => useSplitRatio());
    expect(second.result.current.splitRatio).toBe(50);

    window.localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, 'not-a-number');
    const third = renderHook(() => useSplitRatio());
    expect(third.result.current.splitRatio).toBe(50);
  });

  it('adjusts the ratio with keyboard arrows, clamps, and resets with Home', () => {
    const { result } = renderHook(() => useSplitRatio());

    const right = keyEvent('ArrowRight');
    act(() => result.current.handleSplitterKeyDown(right));
    expect(result.current.splitRatio).toBe(54);
    expect(right.preventDefault).toHaveBeenCalledTimes(1);

    act(() => result.current.setSplitRatio(70));
    act(() => result.current.handleSplitterKeyDown(keyEvent('ArrowRight')));
    expect(result.current.splitRatio).toBe(72);

    act(() => result.current.setSplitRatio(30));
    act(() => result.current.handleSplitterKeyDown(keyEvent('ArrowLeft')));
    expect(result.current.splitRatio).toBe(28);

    act(() => result.current.setSplitRatio(31));
    act(() => result.current.handleSplitterKeyDown(keyEvent('ArrowLeft')));
    expect(result.current.splitRatio).toBe(28);

    const home = keyEvent('Home');
    act(() => result.current.handleSplitterKeyDown(home));
    expect(result.current.splitRatio).toBe(50);
    expect(home.preventDefault).toHaveBeenCalledTimes(1);

    const other = keyEvent('Tab');
    act(() => result.current.handleSplitterKeyDown(other));
    expect(result.current.splitRatio).toBe(50);
    expect(other.preventDefault).not.toHaveBeenCalled();

    act(() => result.current.resetSplitRatio());
    expect(result.current.splitRatio).toBe(50);
  });

  it('persists the ratio after the debounce delay', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSplitRatio());

    act(() => result.current.handleSplitterKeyDown(keyEvent('ArrowRight')));
    expect(result.current.splitRatio).toBe(54);
    expect(window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBeNull();

    act(() => { vi.advanceTimersByTime(179); });
    expect(window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBeNull();

    act(() => { vi.advanceTimersByTime(1); });
    expect(window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBe('54');

    act(() => result.current.handleSplitterKeyDown(keyEvent('Home')));
    act(() => { vi.advanceTimersByTime(180); });
    expect(window.localStorage.getItem(SPLIT_RATIO_STORAGE_KEY)).toBe('50');
  });

  it('drags the divider with pointer events and cleans up the drag state', () => {
    const container = makeContainer(100, 1000);
    const { result } = renderHook(() => useSplitRatio());
    result.current.splitContainerRef.current = container;

    const down = pointerDownEvent();
    act(() => result.current.handleSplitterPointerDown(down));
    expect(down.preventDefault).toHaveBeenCalledTimes(1);
    expect(document.body.style.cursor).toBe('col-resize');
    expect(document.body.style.userSelect).toBe('none');

    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 700 })); });
    expect(result.current.splitRatio).toBe(60);

    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 655 })); });
    expect(result.current.splitRatio).toBe(55.5);

    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: -500 })); });
    expect(result.current.splitRatio).toBe(28);

    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 5000 })); });
    expect(result.current.splitRatio).toBe(72);

    act(() => { window.dispatchEvent(new MouseEvent('pointerup')); });
    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');

    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 400 })); });
    expect(result.current.splitRatio).toBe(72);
  });

  it('ends a drag on pointercancel', () => {
    const container = makeContainer(0, 1000);
    const { result } = renderHook(() => useSplitRatio());
    result.current.splitContainerRef.current = container;

    act(() => result.current.handleSplitterPointerDown(pointerDownEvent()));
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 450 })); });
    expect(result.current.splitRatio).toBe(45);

    act(() => { window.dispatchEvent(new MouseEvent('pointercancel')); });
    expect(document.body.style.cursor).toBe('');
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 650 })); });
    expect(result.current.splitRatio).toBe(45);
  });

  it('ignores pointer down when there is no container or the container has no width', () => {
    const { result } = renderHook(() => useSplitRatio());
    const missing = pointerDownEvent();
    act(() => result.current.handleSplitterPointerDown(missing));
    expect(missing.preventDefault).not.toHaveBeenCalled();
    expect(document.body.style.cursor).toBe('');

    result.current.splitContainerRef.current = makeContainer(100, 0);
    const noWidth = pointerDownEvent();
    act(() => result.current.handleSplitterPointerDown(noWidth));
    expect(noWidth.preventDefault).toHaveBeenCalledTimes(1);
    act(() => { window.dispatchEvent(new MouseEvent('pointermove', { clientX: 600 })); });
    expect(result.current.splitRatio).toBe(50);
    act(() => { window.dispatchEvent(new MouseEvent('pointerup')); });
  });
});
