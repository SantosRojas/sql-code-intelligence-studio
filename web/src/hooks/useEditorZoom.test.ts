import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EDITOR_ZOOM_STORAGE_KEY } from '../lib/preferences';
import {
  editorFontSizeForZoom,
  editorLineHeightForZoom,
  editorZoomPercent,
  useEditorZoom,
} from './useEditorZoom';

interface WheelInit {
  deltaY?: number;
  deltaMode?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

function wheelEvent(init: WheelInit = {}) {
  return {
    deltaY: -120,
    deltaMode: 0,
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...init,
  } as unknown as WheelEvent;
}

interface KeyInit {
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

function keyEvent(init: KeyInit = {}) {
  return {
    key: '=',
    code: 'Equal',
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...init,
  } as unknown as KeyboardEvent;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('editor zoom calculations', () => {
  it('maps levels to percentages, font sizes, and line heights', () => {
    expect(editorZoomPercent(-5)).toBe(50);
    expect(editorZoomPercent(0)).toBe(100);
    expect(editorZoomPercent(3)).toBe(130);
    expect(editorZoomPercent(20)).toBe(300);
    expect(editorZoomPercent(99)).toBe(300);

    expect(editorFontSizeForZoom(0)).toBe(13);
    expect(editorFontSizeForZoom(1)).toBe(14.3);
    expect(editorFontSizeForZoom(3)).toBe(16.9);
    expect(editorFontSizeForZoom(20)).toBe(39);

    expect(editorLineHeightForZoom(0)).toBe(21);
    expect(editorLineHeightForZoom(1)).toBe(23);
    expect(editorLineHeightForZoom(-5)).toBe(11);
    expect(editorLineHeightForZoom(20)).toBe(63);
  });
});

describe('useEditorZoom', () => {
  it('starts at 100 %, restores persisted state, and persists changes', () => {
    const initial = renderHook(() => useEditorZoom());
    expect(initial.result.current.zoomLevel).toBe(0);
    expect(initial.result.current.zoomPercent).toBe(100);
    expect(initial.result.current.fontSize).toBe(13);
    expect(initial.result.current.lineHeight).toBe(21);
    expect(initial.result.current.canZoomIn).toBe(true);
    expect(initial.result.current.canZoomOut).toBe(true);

    act(() => initial.result.current.zoomIn());
    expect(initial.result.current.zoomLevel).toBe(1);
    expect(initial.result.current.zoomPercent).toBe(110);
    expect(window.localStorage.getItem(EDITOR_ZOOM_STORAGE_KEY)).toBe('1');

    act(() => initial.result.current.resetZoom());
    expect(initial.result.current.zoomLevel).toBe(0);

    initial.unmount();
    window.localStorage.setItem(EDITOR_ZOOM_STORAGE_KEY, '4');
    const persisted = renderHook(() => useEditorZoom());
    expect(persisted.result.current.zoomLevel).toBe(4);
    expect(persisted.result.current.zoomPercent).toBe(140);
  });

  it('clamps zoom in and out at the configured limits', () => {
    window.localStorage.setItem(EDITOR_ZOOM_STORAGE_KEY, '20');
    const max = renderHook(() => useEditorZoom());
    expect(max.result.current.canZoomIn).toBe(false);
    expect(max.result.current.fontSize).toBe(39);
    expect(max.result.current.lineHeight).toBe(63);
    act(() => max.result.current.zoomIn());
    expect(max.result.current.zoomLevel).toBe(20);
    max.unmount();

    window.localStorage.setItem(EDITOR_ZOOM_STORAGE_KEY, '-5');
    const min = renderHook(() => useEditorZoom());
    expect(min.result.current.canZoomOut).toBe(false);
    expect(min.result.current.zoomPercent).toBe(50);
    expect(min.result.current.fontSize).toBe(6.5);
    expect(min.result.current.lineHeight).toBe(11);
    act(() => min.result.current.zoomOut());
    expect(min.result.current.zoomLevel).toBe(-5);
  });

  it('zooms with Ctrl/Cmd + wheel and ignores non-zoom wheel events', () => {
    const { result } = renderHook(() => useEditorZoom());

    const ignored = wheelEvent({ ctrlKey: false });
    act(() => result.current.onWheelZoom(ignored));
    expect(result.current.zoomLevel).toBe(0);
    expect(ignored.preventDefault).not.toHaveBeenCalled();

    const withAlt = wheelEvent({ altKey: true });
    act(() => result.current.onWheelZoom(withAlt));
    expect(withAlt.preventDefault).not.toHaveBeenCalled();

    const withShift = wheelEvent({ shiftKey: true });
    act(() => result.current.onWheelZoom(withShift));
    expect(withShift.preventDefault).not.toHaveBeenCalled();

    const horizontal = wheelEvent({ deltaY: 0 });
    act(() => result.current.onWheelZoom(horizontal));
    expect(horizontal.preventDefault).not.toHaveBeenCalled();

    const zoomIn = wheelEvent({ deltaY: -120 });
    act(() => result.current.onWheelZoom(zoomIn));
    expect(result.current.zoomLevel).toBe(1);
    expect(zoomIn.preventDefault).toHaveBeenCalledTimes(1);
    expect(zoomIn.stopPropagation).toHaveBeenCalledTimes(1);

    const zoomOut = wheelEvent({ deltaY: 120, ctrlKey: false, metaKey: true });
    act(() => result.current.onWheelZoom(zoomOut));
    expect(result.current.zoomLevel).toBe(0);
    expect(zoomOut.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('accumulates small wheel deltas and normalizes line/page delta modes', () => {
    const { result } = renderHook(() => useEditorZoom());

    const first = wheelEvent({ deltaY: -10 });
    act(() => result.current.onWheelZoom(first));
    act(() => result.current.onWheelZoom(wheelEvent({ deltaY: -10 })));
    act(() => result.current.onWheelZoom(wheelEvent({ deltaY: -10 })));
    expect(result.current.zoomLevel).toBe(0);
    expect(first.preventDefault).toHaveBeenCalledTimes(1);

    act(() => result.current.onWheelZoom(wheelEvent({ deltaY: -10 })));
    expect(result.current.zoomLevel).toBe(1);

    // Cambiar de dirección reinicia la acumulación.
    act(() => result.current.onWheelZoom(wheelEvent({ deltaY: 20 })));
    expect(result.current.zoomLevel).toBe(1);
    act(() => result.current.onWheelZoom(wheelEvent({ deltaY: 20 })));
    expect(result.current.zoomLevel).toBe(0);

    act(() => result.current.onWheelZoom(wheelEvent({ deltaY: -1, deltaMode: 1 })));
    expect(result.current.zoomLevel).toBe(1);

    act(() => result.current.onWheelZoom(wheelEvent({ deltaY: 1, deltaMode: 2 })));
    expect(result.current.zoomLevel).toBe(0);
  });

  it.each([
    [{ key: '=', code: 'Equal' }, 1],
    [{ key: '+', code: 'Equal', shiftKey: true }, 1],
    [{ key: 'Unidentified', code: 'Equal' }, 1],
    [{ key: '+', code: 'NumpadAdd' }, 1],
    [{ key: '-', code: 'Minus' }, -1],
    [{ key: '_', code: 'Minus', shiftKey: true }, -1],
    [{ key: 'Unidentified', code: 'Minus' }, -1],
    [{ key: '-', code: 'NumpadSubtract' }, -1],
  ])('handles zoom keyboard shortcut %j', (init, expectedDelta) => {
    const { result } = renderHook(() => useEditorZoom());
    const event = keyEvent(init);
    act(() => result.current.onZoomKeyDown(event));
    expect(result.current.zoomLevel).toBe(expectedDelta);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
  });

  it('resets zoom with Ctrl/Cmd + 0 from any zoom level', () => {
    const { result } = renderHook(() => useEditorZoom());
    act(() => result.current.zoomIn());
    act(() => result.current.zoomIn());
    expect(result.current.zoomLevel).toBe(2);

    for (const init of [
      { key: '0', code: 'Digit0' },
      { key: 'Unidentified', code: 'Digit0' },
      { key: '0', code: 'Numpad0', ctrlKey: false, metaKey: true },
    ]) {
      act(() => result.current.zoomIn());
      const event = keyEvent(init);
      act(() => result.current.onZoomKeyDown(event));
      expect(result.current.zoomLevel).toBe(0);
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
    }
  });

  it('ignores keyboard events without a zoom modifier or with an unrelated key', () => {
    const { result } = renderHook(() => useEditorZoom());
    const noModifier = keyEvent({ ctrlKey: false });
    act(() => result.current.onZoomKeyDown(noModifier));
    expect(noModifier.preventDefault).not.toHaveBeenCalled();

    const withAlt = keyEvent({ altKey: true });
    act(() => result.current.onZoomKeyDown(withAlt));
    expect(withAlt.preventDefault).not.toHaveBeenCalled();

    const other = keyEvent({ key: 'a', code: 'KeyA' });
    act(() => result.current.onZoomKeyDown(other));
    expect(other.preventDefault).not.toHaveBeenCalled();
    expect(result.current.zoomLevel).toBe(0);
  });
});
