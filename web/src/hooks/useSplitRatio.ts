import {
  useCallback, useEffect, useRef, useState,
  type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  DEFAULT_SPLIT_RATIO, clampSplitRatio, persistSplitRatio, readStoredSplitRatio, splitRatioFromPointer,
} from '../lib/preferences';

const SPLIT_PERSIST_DELAY_MS = 180;
const KEYBOARD_STEP = 4;

export function useSplitRatio() {
  const [splitRatio, setSplitRatio] = useState<number>(readStoredSplitRatio);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => persistSplitRatio(splitRatio), SPLIT_PERSIST_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [splitRatio]);

  const handleSplitterPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const container = splitContainerRef.current;
    if (!container) return;
    event.preventDefault();
    const updateRatio = (clientX: number) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      setSplitRatio(splitRatioFromPointer(clientX, rect.left, rect.width));
    };
    const handleMove = (moveEvent: PointerEvent) => updateRatio(moveEvent.clientX);
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  }, []);

  const handleSplitterKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setSplitRatio((current) => clampSplitRatio(current - KEYBOARD_STEP));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setSplitRatio((current) => clampSplitRatio(current + KEYBOARD_STEP));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setSplitRatio(DEFAULT_SPLIT_RATIO);
    }
  }, []);

  const resetSplitRatio = useCallback(() => setSplitRatio(DEFAULT_SPLIT_RATIO), []);

  return {
    splitRatio,
    setSplitRatio,
    splitContainerRef,
    handleSplitterPointerDown,
    handleSplitterKeyDown,
    resetSplitRatio,
  };
}
