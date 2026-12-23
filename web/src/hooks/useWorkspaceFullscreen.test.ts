import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWorkspaceFullscreen } from './useWorkspaceFullscreen';

let fullscreenElement: Element | null = null;
let exitFullscreen: ReturnType<typeof vi.fn>;

function createWorkspace(requestFullscreen: () => Promise<void>) {
  const element = document.createElement('div');
  Object.defineProperty(element, 'requestFullscreen', { configurable: true, value: vi.fn(requestFullscreen) });
  return element;
}

beforeEach(() => {
  fullscreenElement = null;
  exitFullscreen = vi.fn(async () => {
    fullscreenElement = null;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => fullscreenElement,
  });
  Object.defineProperty(document, 'exitFullscreen', {
    configurable: true,
    writable: true,
    value: exitFullscreen,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useWorkspaceFullscreen', () => {
  it('enters fullscreen through the native API and exits through the toggle', async () => {
    const { result } = renderHook(() => useWorkspaceFullscreen(true));
    const workspace = createWorkspace(async () => { fullscreenElement = workspace; });
    result.current.workspaceRef.current = workspace;

    act(() => result.current.toggleFullscreenView());
    expect(result.current.isViewFullscreen).toBe(true);
    expect(workspace.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(fullscreenElement).toBe(workspace);

    await act(async () => {
      result.current.toggleFullscreenView();
      await Promise.resolve();
    });
    expect(result.current.isViewFullscreen).toBe(false);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('uses the in-app overlay when the Fullscreen API rejects', async () => {
    const { result } = renderHook(() => useWorkspaceFullscreen(true));
    const workspace = createWorkspace(() => Promise.reject(new Error('blocked')));
    result.current.workspaceRef.current = workspace;

    await act(async () => {
      result.current.toggleFullscreenView();
      await Promise.resolve();
    });
    expect(result.current.isViewFullscreen).toBe(true);
    expect(fullscreenElement).toBeNull();

    await act(async () => {
      result.current.toggleFullscreenView();
      await Promise.resolve();
    });
    expect(result.current.isViewFullscreen).toBe(false);
    expect(exitFullscreen).not.toHaveBeenCalled();
  });

  it('enters the overlay even without a workspace element', () => {
    const { result } = renderHook(() => useWorkspaceFullscreen(true));
    act(() => result.current.toggleFullscreenView());
    expect(result.current.isViewFullscreen).toBe(true);
    act(() => result.current.toggleFullscreenView());
    expect(result.current.isViewFullscreen).toBe(false);
  });

  it('exits on Escape while fullscreen and removes the listener afterwards', async () => {
    const { result } = renderHook(() => useWorkspaceFullscreen(true));
    const workspace = createWorkspace(async () => { fullscreenElement = workspace; });
    result.current.workspaceRef.current = workspace;

    act(() => result.current.toggleFullscreenView());
    expect(result.current.isViewFullscreen).toBe(true);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await Promise.resolve();
    });
    expect(result.current.isViewFullscreen).toBe(false);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await Promise.resolve();
    });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('ignores keys other than Escape', () => {
    const { result } = renderHook(() => useWorkspaceFullscreen(true));
    act(() => result.current.toggleFullscreenView());
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })));
    expect(result.current.isViewFullscreen).toBe(true);
  });

  it('syncs overlay state when the browser leaves fullscreen natively', () => {
    const { result } = renderHook(() => useWorkspaceFullscreen(true));
    const workspace = createWorkspace(async () => { fullscreenElement = workspace; });
    result.current.workspaceRef.current = workspace;

    act(() => result.current.toggleFullscreenView());
    expect(result.current.isViewFullscreen).toBe(true);

    act(() => document.dispatchEvent(new Event('fullscreenchange')));
    expect(result.current.isViewFullscreen).toBe(true);

    fullscreenElement = null;
    act(() => document.dispatchEvent(new Event('fullscreenchange')));
    expect(result.current.isViewFullscreen).toBe(false);
  });

  it('exits when the active object disappears', async () => {
    const { result, rerender } = renderHook(({ hasActiveObject }) => useWorkspaceFullscreen(hasActiveObject), {
      initialProps: { hasActiveObject: true },
    });
    const workspace = createWorkspace(async () => { fullscreenElement = workspace; });
    result.current.workspaceRef.current = workspace;

    act(() => result.current.toggleFullscreenView());
    expect(result.current.isViewFullscreen).toBe(true);

    await act(async () => {
      rerender({ hasActiveObject: false });
      await Promise.resolve();
    });
    expect(result.current.isViewFullscreen).toBe(false);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('clears the overlay even when document.exitFullscreen rejects', async () => {
    exitFullscreen = vi.fn(() => Promise.reject(new Error('exit blocked')));
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, writable: true, value: exitFullscreen });
    const { result } = renderHook(() => useWorkspaceFullscreen(true));
    const workspace = createWorkspace(async () => { fullscreenElement = workspace; });
    result.current.workspaceRef.current = workspace;

    act(() => result.current.toggleFullscreenView());
    await act(async () => {
      result.current.toggleFullscreenView();
      await Promise.resolve();
    });
    expect(result.current.isViewFullscreen).toBe(false);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });
});
