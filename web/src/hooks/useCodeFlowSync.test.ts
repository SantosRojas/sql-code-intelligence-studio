import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyzeResult, FlowNodeData } from '../lib/types';

vi.mock('monaco-editor', () => ({
  Range: class MockRange {
    constructor(
      public startLineNumber: number,
      public startColumn: number,
      public endLineNumber: number,
      public endColumn: number,
    ) {}
  },
}));

import { useCodeFlowSync, type SqlEditorHandle } from './useCodeFlowSync';

function node(id: string, lineStart: number, lineEnd: number, isSynthetic = false): FlowNodeData {
  return { id, kind: 'block', title: id, lineStart, lineEnd, snippet: `${id} snippet`, isSynthetic };
}

function makeAnalysis(nodes: FlowNodeData[]): AnalyzeResult {
  return {
    isValid: true,
    parserVersion: 'test',
    diagnostics: [],
    nodes,
    edges: [],
    dependencies: [],
    notes: [],
    isFlowComplete: true,
    lineage: { nodes: [], edges: [], notes: [], isComplete: true },
  };
}

const inner = node('inner', 6, 8);
const outer = node('outer', 5, 10);
const synthetic = node('synthetic', 6, 8, true);
const analysis = makeAnalysis([outer, inner, synthetic]);

interface FrameScheduler {
  flush(): void;
  flushStale(): void;
  cancelledIds: number[];
}

function installFrameScheduler(): FrameScheduler {
  let nextId = 1;
  const pending = new Map<number, { callback: FrameRequestCallback; cancelled: boolean }>();
  const all: Array<{ callback: FrameRequestCallback; cancelled: boolean }> = [];
  const invoke = (entry: { callback: FrameRequestCallback }) => entry.callback(0);

  Object.defineProperty(window, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: vi.fn((callback: FrameRequestCallback) => {
      const id = nextId;
      nextId += 1;
      const entry = { callback, cancelled: false };
      pending.set(id, entry);
      all.push(entry);
      return id;
    }),
  });
  const cancelledIds: number[] = [];
  Object.defineProperty(window, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: vi.fn((id: number) => {
      cancelledIds.push(id);
      const entry = pending.get(id);
      if (entry) entry.cancelled = true;
      pending.delete(id);
    }),
  });

  return {
    flush() {
      const entries = [...pending.values()];
      pending.clear();
      entries.forEach(invoke);
    },
    flushStale() {
      all.splice(0).forEach(invoke);
    },
    cancelledIds,
  };
}

function createMockEditor() {
  const collection = { set: vi.fn(), clear: vi.fn() };
  let cursorListener: ((event: { position: { lineNumber: number } }) => void) | null = null;
  const disposable = {
    dispose: vi.fn(() => {
      cursorListener = null;
    }),
  };
  const editor = {
    createDecorationsCollection: vi.fn(() => collection),
    onDidChangeCursorPosition: vi.fn((listener: (event: { position: { lineNumber: number } }) => void) => {
      cursorListener = listener;
      return disposable;
    }),
    revealLineInCenter: vi.fn(),
    setPosition: vi.fn(),
    focus: vi.fn(),
  };

  return {
    handle: editor as unknown as SqlEditorHandle,
    editor,
    collection,
    disposable,
    moveCursor(lineNumber: number) {
      cursorListener?.({ position: { lineNumber } });
    },
    hasCursorListener: () => cursorListener !== null,
  };
}

function makeProps(overrides: Partial<{ analysis: AnalyzeResult | null; activeTab: string; editorVisible: boolean }> = {}) {
  return {
    analysis,
    activeTab: 'code',
    editorVisible: true,
    ensureEditorTab: vi.fn(),
    ...overrides,
  };
}

let frames: FrameScheduler;

beforeEach(() => {
  frames = installFrameScheduler();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useCodeFlowSync', () => {
  it('jumps to the innermost node and reveals the line once the editor is mounted', () => {
    const props = makeProps();
    const { result } = renderHook((current) => useCodeFlowSync(current), { initialProps: props });

    act(() => result.current.jumpToLine(7));
    expect(result.current.selectedFlowNodeId).toBe('inner');
    expect(result.current.selectedFlowNode).toEqual(inner);
    expect(result.current.flowRevealRequest).toEqual({ nodeId: 'inner', nonce: 1 });
    expect(props.ensureEditorTab).toHaveBeenCalledTimes(1);
    act(() => frames.flush());

    const mock = createMockEditor();
    act(() => result.current.handleEditorMount(mock.handle));
    expect(mock.collection.set).toHaveBeenCalledWith([
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 6, startColumn: 1, endLineNumber: 8, endColumn: 1 }),
        options: { isWholeLine: true, className: 'flow-line-highlight' },
      }),
    ]);
    expect(mock.editor.onDidChangeCursorPosition).toHaveBeenCalledTimes(1);
    expect(mock.hasCursorListener()).toBe(true);

    act(() => frames.flush());
    expect(mock.editor.revealLineInCenter).toHaveBeenCalledWith(7);
    expect(mock.editor.setPosition).toHaveBeenCalledWith({ lineNumber: 7, column: 1 });
    expect(mock.editor.focus).toHaveBeenCalledTimes(1);
  });

  it('keeps the selection and does not request a new reveal when jumping inside the same node', () => {
    const { result } = renderHook(() => useCodeFlowSync(makeProps()));
    const mock = createMockEditor();
    act(() => result.current.handleEditorMount(mock.handle));

    act(() => result.current.jumpToLine(6));
    act(() => frames.flush());
    expect(result.current.flowRevealRequest).toEqual({ nodeId: 'inner', nonce: 1 });

    act(() => result.current.jumpToLine(8));
    expect(result.current.selectedFlowNodeId).toBe('inner');
    expect(result.current.flowRevealRequest).toEqual({ nodeId: 'inner', nonce: 1 });

    act(() => result.current.jumpToLine(2));
    expect(result.current.selectedFlowNodeId).toBeNull();
    expect(result.current.selectedFlowNode).toBeNull();
    expect(result.current.flowRevealRequest).toBeNull();
    expect(mock.collection.clear).toHaveBeenCalled();
  });

  it('reveals a pending line after the editor mounts later', () => {
    const { result } = renderHook(() => useCodeFlowSync(makeProps({ editorVisible: true })));

    act(() => result.current.jumpToLine(7, 'inner'));
    expect(result.current.selectedFlowNodeId).toBe('inner');
    expect(result.current.flowRevealRequest).toEqual({ nodeId: 'inner', nonce: 1 });
    act(() => frames.flush());

    const mock = createMockEditor();
    act(() => result.current.handleEditorMount(mock.handle));
    expect(mock.collection.set).toHaveBeenCalledTimes(2);
    expect(mock.collection.clear).not.toHaveBeenCalled();
    expect(mock.collection.set).toHaveBeenCalledWith([
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 6, endLineNumber: 8 }),
      }),
    ]);

    act(() => frames.flush());
    expect(mock.editor.revealLineInCenter).toHaveBeenCalledWith(7);
    expect(mock.editor.setPosition).toHaveBeenCalledWith({ lineNumber: 7, column: 1 });
    expect(mock.editor.focus).toHaveBeenCalledTimes(1);
  });

  it('does not reveal when the editor is hidden, and cancels pending frames on cleanup', () => {
    const { result, rerender } = renderHook((current) => useCodeFlowSync(current), {
      initialProps: makeProps({ editorVisible: false }),
    });
    const mock = createMockEditor();
    act(() => result.current.handleEditorMount(mock.handle));
    act(() => result.current.jumpToLine(7));
    act(() => frames.flush());
    expect(mock.editor.revealLineInCenter).not.toHaveBeenCalled();

    rerender(makeProps({ editorVisible: true }));
    act(() => frames.flush());
    expect(mock.editor.revealLineInCenter).toHaveBeenCalledWith(7);
    expect(mock.editor.setPosition).toHaveBeenCalledWith({ lineNumber: 7, column: 1 });

    act(() => result.current.jumpToLine(6));
    rerender(makeProps({ editorVisible: false }));
    expect(frames.cancelledIds.length).toBeGreaterThan(0);
    expect(mock.disposable.dispose).toHaveBeenCalledTimes(1);
    expect(mock.hasCursorListener()).toBe(false);
  });

  it('syncs cursor movement to the selected node and clears the selection outside nodes', () => {
    const { result } = renderHook(() => useCodeFlowSync(makeProps()));
    const mock = createMockEditor();
    act(() => result.current.handleEditorMount(mock.handle));

    act(() => mock.moveCursor(7));
    expect(result.current.selectedFlowNodeId).toBe('inner');
    expect(result.current.flowRevealRequest).toEqual({ nodeId: 'inner', nonce: 1 });
    expect(mock.collection.set).toHaveBeenCalledWith([
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 6, endLineNumber: 8 }),
      }),
    ]);

    act(() => mock.moveCursor(8));
    expect(result.current.selectedFlowNodeId).toBe('inner');
    expect(result.current.flowRevealRequest).toEqual({ nodeId: 'inner', nonce: 1 });

    act(() => mock.moveCursor(11));
    expect(result.current.selectedFlowNodeId).toBeNull();
    expect(result.current.selectedFlowNode).toBeNull();
    expect(result.current.flowRevealRequest).toBeNull();
    expect(mock.collection.clear).toHaveBeenCalled();

    act(() => mock.moveCursor(6));
    expect(result.current.flowRevealRequest).toEqual({ nodeId: 'inner', nonce: 2 });
  });

  it('selects flow nodes explicitly without echoing a reveal request back to the diagram', () => {
    const { result } = renderHook(() => useCodeFlowSync(makeProps()));
    const mock = createMockEditor();
    act(() => result.current.handleEditorMount(mock.handle));

    act(() => result.current.handleFlowNodeSelect(outer));
    expect(result.current.selectedFlowNodeId).toBe('outer');
    expect(result.current.selectedFlowNode).toEqual(outer);
    expect(result.current.flowRevealRequest).toBeNull();
    expect(mock.collection.set).toHaveBeenLastCalledWith([
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 5, endLineNumber: 10 }),
      }),
    ]);

    act(() => frames.flush());
    expect(mock.editor.revealLineInCenter).toHaveBeenCalledWith(5);
    expect(mock.editor.setPosition).toHaveBeenCalledWith({ lineNumber: 5, column: 1 });
  });

  it('clears stale selections when the analysis changes or the node becomes synthetic', () => {
    const { result, rerender } = renderHook((current) => useCodeFlowSync(current), { initialProps: makeProps() });
    act(() => result.current.jumpToLine(7));
    expect(result.current.selectedFlowNodeId).toBe('inner');

    rerender(makeProps({ analysis: makeAnalysis([outer, node('inner', 6, 8, true)]) }));
    expect(result.current.selectedFlowNodeId).toBeNull();
    expect(result.current.selectedFlowNode).toBeNull();
    expect(result.current.flowRevealRequest).toBeNull();

    act(() => result.current.jumpToLine(7, 'outer'));
    rerender(makeProps({ analysis: null }));
    expect(result.current.selectedFlowNodeId).toBeNull();
    expect(result.current.flowRevealRequest).toBeNull();
  });

  it('resets selection, reveal requests, and pending jumps', () => {
    const { result } = renderHook(() => useCodeFlowSync(makeProps()));
    const mock = createMockEditor();
    act(() => result.current.handleEditorMount(mock.handle));

    act(() => result.current.jumpToLine(7));
    expect(result.current.selectedFlowNodeId).toBe('inner');
    expect(result.current.flowRevealRequest).toEqual({ nodeId: 'inner', nonce: 1 });

    act(() => result.current.resetFlowSync());
    expect(result.current.selectedFlowNodeId).toBeNull();
    expect(result.current.selectedFlowNode).toBeNull();
    expect(result.current.flowRevealRequest).toBeNull();

    act(() => frames.flush());
    expect(mock.editor.revealLineInCenter).not.toHaveBeenCalled();
  });

  it('disposes the previous cursor listener and applies the current selection when remounting', () => {
    const { result } = renderHook(() => useCodeFlowSync(makeProps()));
    const first = createMockEditor();
    act(() => result.current.handleEditorMount(first.handle));
    act(() => result.current.jumpToLine(7));
    act(() => frames.flush());
    expect(first.editor.revealLineInCenter).toHaveBeenCalledTimes(1);

    const second = createMockEditor();
    act(() => result.current.handleEditorMount(second.handle));
    expect(first.disposable.dispose).toHaveBeenCalledTimes(1);
    expect(first.hasCursorListener()).toBe(false);
    expect(second.hasCursorListener()).toBe(true);
    expect(second.collection.set).toHaveBeenCalledWith([
      expect.objectContaining({
        range: expect.objectContaining({ startLineNumber: 6, endLineNumber: 8 }),
      }),
    ]);

    act(() => frames.flush());
    expect(first.editor.revealLineInCenter).toHaveBeenCalledTimes(1);
    expect(second.editor.revealLineInCenter).not.toHaveBeenCalled();

    act(() => frames.flushStale());
    expect(second.editor.revealLineInCenter).not.toHaveBeenCalled();
  });

  it('ignores stale animation frames after the editor is cleared', () => {
    const { result, rerender } = renderHook((current) => useCodeFlowSync(current), {
      initialProps: makeProps({ editorVisible: true }),
    });
    const mock = createMockEditor();
    act(() => result.current.handleEditorMount(mock.handle));
    act(() => result.current.jumpToLine(7));

    rerender(makeProps({ editorVisible: false }));
    act(() => frames.flushStale());
    expect(mock.editor.revealLineInCenter).not.toHaveBeenCalled();
  });

  it('skips decoration work when the editor is hidden while the selected node changes', () => {
    const { result, rerender } = renderHook((current) => useCodeFlowSync(current), {
      initialProps: makeProps({ editorVisible: true }),
    });
    const mock = createMockEditor();
    act(() => result.current.handleEditorMount(mock.handle));
    act(() => result.current.jumpToLine(7));
    act(() => frames.flush());
    const setCalls = mock.collection.set.mock.calls.length;
    const clearCalls = mock.collection.clear.mock.calls.length;

    rerender(makeProps({ analysis: null, editorVisible: false }));
    expect(result.current.selectedFlowNode).toBeNull();
    expect(mock.collection.set).toHaveBeenCalledTimes(setCalls);
    expect(mock.collection.clear).toHaveBeenCalledTimes(clearCalls);
  });
});
