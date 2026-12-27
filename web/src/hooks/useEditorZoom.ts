import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clampEditorZoomLevel,
  DEFAULT_EDITOR_ZOOM_LEVEL,
  MAX_EDITOR_ZOOM_LEVEL,
  MIN_EDITOR_ZOOM_LEVEL,
  persistEditorZoomLevel,
  readStoredEditorZoomLevel,
} from '../lib/preferences';

export const BASE_EDITOR_FONT_SIZE = 13;
export const BASE_EDITOR_LINE_HEIGHT = 21;

const WHEEL_ZOOM_THRESHOLD = 40;
const WHEEL_LINE_DELTA = 40;
const WHEEL_PAGE_DELTA = 800;

export function editorZoomPercent(level: number): number {
  return 100 + clampEditorZoomLevel(level) * 10;
}

export function editorFontSizeForZoom(level: number): number {
  const fontSize = BASE_EDITOR_FONT_SIZE * (editorZoomPercent(level) / 100);
  return Math.round(fontSize * 10) / 10;
}

export function editorLineHeightForZoom(level: number): number {
  return Math.round(BASE_EDITOR_LINE_HEIGHT * (editorZoomPercent(level) / 100));
}

function normalizeWheelDelta(event: WheelEvent): number {
  const unit = event.deltaMode === 1
    ? WHEEL_LINE_DELTA
    : event.deltaMode === 2
      ? WHEEL_PAGE_DELTA
      : 1;
  return Math.abs(event.deltaY) * unit;
}

export function useEditorZoom() {
  const [zoomLevel, setZoomLevel] = useState<number>(readStoredEditorZoomLevel);
  const wheelStateRef = useRef({ amount: 0, direction: 0 });

  useEffect(() => {
    persistEditorZoomLevel(zoomLevel);
  }, [zoomLevel]);

  const applyZoom = useCallback((update: (current: number) => number) => {
    setZoomLevel((current) => clampEditorZoomLevel(update(current)));
  }, []);

  const zoomIn = useCallback(() => applyZoom((current) => current + 1), [applyZoom]);
  const zoomOut = useCallback(() => applyZoom((current) => current - 1), [applyZoom]);
  const resetZoom = useCallback(() => applyZoom(() => DEFAULT_EDITOR_ZOOM_LEVEL), [applyZoom]);

  const onWheelZoom = useCallback((event: WheelEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.deltaY === 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const direction = event.deltaY < 0 ? 1 : -1;
    const wheelState = wheelStateRef.current;
    if (direction !== wheelState.direction) {
      wheelState.direction = direction;
      wheelState.amount = 0;
    }
    wheelState.amount += normalizeWheelDelta(event);
    if (wheelState.amount < WHEEL_ZOOM_THRESHOLD) return;

    wheelState.amount = 0;
    if (direction > 0) {
      zoomIn();
    } else {
      zoomOut();
    }
  }, [zoomIn, zoomOut]);

  const onZoomKeyDown = useCallback((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key;
    const code = event.code;

    if (key === '0' || code === 'Digit0' || code === 'Numpad0') {
      resetZoom();
    } else if (key === '+' || key === '=' || code === 'Equal' || code === 'NumpadAdd') {
      zoomIn();
    } else if (key === '-' || key === '_' || code === 'Minus' || code === 'NumpadSubtract') {
      zoomOut();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }, [resetZoom, zoomIn, zoomOut]);

  return {
    zoomLevel,
    zoomPercent: editorZoomPercent(zoomLevel),
    fontSize: editorFontSizeForZoom(zoomLevel),
    lineHeight: editorLineHeightForZoom(zoomLevel),
    canZoomIn: zoomLevel < MAX_EDITOR_ZOOM_LEVEL,
    canZoomOut: zoomLevel > MIN_EDITOR_ZOOM_LEVEL,
    zoomIn,
    zoomOut,
    resetZoom,
    onWheelZoom,
    onZoomKeyDown,
  };
}
