import { useCallback, useEffect, useRef, useState } from 'react';

async function exitNativeFullscreen(): Promise<void> {
  if (!document.fullscreenElement) return;
  try {
    await document.exitFullscreen();
  } catch {
    // The CSS overlay state is already cleared even if the browser API rejects.
  }
}

function enterNativeFullscreen(element: HTMLElement | null): void {
  if (!element || document.fullscreenElement) return;
  void element.requestFullscreen?.().catch(() => {
    // Fall back to the in-app fullscreen overlay when the browser blocks the Fullscreen API.
  });
}

export function useWorkspaceFullscreen(hasActiveObject: boolean) {
  const [isViewFullscreen, setIsViewFullscreen] = useState(false);
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  const exitFullscreenView = useCallback(async () => {
    setIsViewFullscreen(false);
    await exitNativeFullscreen();
  }, []);

  const toggleFullscreenView = useCallback(() => {
    if (isViewFullscreen) {
      void exitFullscreenView();
      return;
    }
    setIsViewFullscreen(true);
    enterNativeFullscreen(workspaceRef.current);
  }, [isViewFullscreen, exitFullscreenView]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      if (!document.fullscreenElement) setIsViewFullscreen(false);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  useEffect(() => {
    if (!isViewFullscreen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void exitFullscreenView();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isViewFullscreen, exitFullscreenView]);

  useEffect(() => {
    if (!hasActiveObject) void exitFullscreenView();
  }, [hasActiveObject, exitFullscreenView]);

  return { isViewFullscreen, workspaceRef, toggleFullscreenView, exitFullscreenView };
}
