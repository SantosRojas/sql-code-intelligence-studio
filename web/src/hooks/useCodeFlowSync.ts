import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { editor as MonacoEditor } from 'monaco-editor/editor/editor.api';
import { findFlowNodeId } from '../lib/flowSync';
import type { AnalyzeResult, FlowNodeData } from '../lib/types';

export type SqlEditorHandle = MonacoEditor.IStandaloneCodeEditor;
type DecorationCollection = ReturnType<SqlEditorHandle['createDecorationsCollection']>;
type CursorDisposable = { dispose: () => void };

export interface FlowRevealRequest {
  nodeId: string;
  nonce: number;
}

interface UseCodeFlowSyncOptions {
  analysis: AnalyzeResult | null;
  activeTab: string;
  editorVisible: boolean;
  ensureEditorTab: () => void;
}

function findRealFlowNode(analysis: AnalyzeResult | null, nodeId: string | null): FlowNodeData | null {
  if (!analysis || !nodeId) return null;
  return analysis.nodes.find((node) => node.id === nodeId && !node.isSynthetic) ?? null;
}

function shouldClearSelection(analysis: AnalyzeResult | null, nodeId: string | null): boolean {
  return findRealFlowNode(analysis, nodeId) === null;
}

function disposeCursorSubscription(ref: RefObject<CursorDisposable | null>): void {
  ref.current?.dispose();
  ref.current = null;
}

function resetEditorConnection(
  editorRef: RefObject<SqlEditorHandle | null>,
  decorationCollectionRef: RefObject<DecorationCollection | null>,
  cursorDisposableRef: RefObject<CursorDisposable | null>,
  setEditorReady: (ready: boolean) => void,
): void {
  disposeCursorSubscription(cursorDisposableRef);
  decorationCollectionRef.current = null;
  editorRef.current = null;
  setEditorReady(false);
}

function applyFlowDecoration(collection: DecorationCollection | null, node: FlowNodeData | null) {
  if (!collection) return;
  if (!node) {
    collection.clear();
    return;
  }
  collection.set([{
    range: {
      startLineNumber: node.lineStart,
      startColumn: 1,
      endLineNumber: Math.max(node.lineEnd, node.lineStart),
      endColumn: 1,
    },
    options: { isWholeLine: true, className: 'flow-line-highlight' },
  }]);
}

function syncEditorDecoration(
  editorReady: boolean,
  collectionRef: RefObject<DecorationCollection | null>,
  node: FlowNodeData | null,
): void {
  if (editorReady) applyFlowDecoration(collectionRef.current, node);
}

function schedulePendingReveal(
  editorVisible: boolean,
  pendingJumpLine: number | null,
  editorRef: RefObject<SqlEditorHandle | null>,
  setPendingJumpLine: (update: (current: number | null) => number | null) => void,
): (() => void) | undefined {
  if (!editorVisible || pendingJumpLine === null) return undefined;
  const editor = editorRef.current;
  if (!editor) return undefined;
  const frame = window.requestAnimationFrame(() => {
    if (editorRef.current !== editor) return;
    editor.revealLineInCenter(pendingJumpLine);
    editor.setPosition({ lineNumber: pendingJumpLine, column: 1 });
    editor.focus();
    setPendingJumpLine((current) => (current === pendingJumpLine ? null : current));
  });
  return () => window.cancelAnimationFrame(frame);
}

export function useCodeFlowSync({ analysis, activeTab, editorVisible, ensureEditorTab }: UseCodeFlowSyncOptions) {
  const [selectedFlowNodeId, setSelectedFlowNodeId] = useState<string | null>(null);
  const [flowRevealRequest, setFlowRevealRequest] = useState<FlowRevealRequest | null>(null);
  const [pendingJumpLine, setPendingJumpLine] = useState<number | null>(null);
  const [editorReady, setEditorReady] = useState(false);

  const editorRef = useRef<SqlEditorHandle | null>(null);
  const analysisRef = useRef<AnalyzeResult | null>(analysis);
  const selectedFlowNodeRef = useRef<string | null>(null);
  const decorationCollectionRef = useRef<DecorationCollection | null>(null);
  const cursorDisposableRef = useRef<CursorDisposable | null>(null);
  const revealNonceRef = useRef(0);

  const selectedFlowNode = useMemo(
    () => findRealFlowNode(analysis, selectedFlowNodeId),
    [analysis, selectedFlowNodeId],
  );

  useEffect(() => {
    analysisRef.current = analysis;
  }, [analysis]);

  useEffect(() => {
    if (!shouldClearSelection(analysis, selectedFlowNodeId)) return;
    selectedFlowNodeRef.current = null;
    setSelectedFlowNodeId(null);
    setFlowRevealRequest(null);
  }, [analysis, selectedFlowNodeId]);

  useEffect(() => {
    if (editorVisible) return;
    resetEditorConnection(editorRef, decorationCollectionRef, cursorDisposableRef, setEditorReady);
  }, [editorVisible]);

  useEffect(() => {
    syncEditorDecoration(editorReady, decorationCollectionRef, selectedFlowNode);
  }, [editorReady, selectedFlowNode]);

  useEffect(
    () => schedulePendingReveal(editorVisible, pendingJumpLine, editorRef, setPendingJumpLine),
    [activeTab, editorVisible, editorReady, pendingJumpLine],
  );

  const commitSelection = useCallback((nodeId: string | null) => {
    if (nodeId === selectedFlowNodeRef.current) return;
    selectedFlowNodeRef.current = nodeId;
    setSelectedFlowNodeId(nodeId);
    if (nodeId) {
      revealNonceRef.current += 1;
      setFlowRevealRequest({ nodeId, nonce: revealNonceRef.current });
    } else {
      setFlowRevealRequest(null);
    }
  }, []);

  const jumpToLine = useCallback((line: number, explicitNodeId?: string) => {
    const nodeId = explicitNodeId ?? findFlowNodeId(analysisRef.current, line, selectedFlowNodeRef.current);
    commitSelection(nodeId);
    setPendingJumpLine(line);
    ensureEditorTab();
  }, [commitSelection, ensureEditorTab]);

  const handleFlowNodeSelect = useCallback((node: FlowNodeData) => {
    selectedFlowNodeRef.current = node.id;
    setSelectedFlowNodeId(node.id);
    setFlowRevealRequest(null);
    jumpToLine(node.lineStart, node.id);
  }, [jumpToLine]);

  const handleEditorMount = useCallback((editor: SqlEditorHandle) => {
    editorRef.current = editor;
    const collection = editor.createDecorationsCollection();
    decorationCollectionRef.current = collection;
    applyFlowDecoration(collection, findRealFlowNode(analysisRef.current, selectedFlowNodeRef.current));
    setEditorReady(true);
    disposeCursorSubscription(cursorDisposableRef);
    cursorDisposableRef.current = editor.onDidChangeCursorPosition((event) => {
      commitSelection(findFlowNodeId(analysisRef.current, event.position.lineNumber, selectedFlowNodeRef.current));
    });
  }, [commitSelection]);

  const resetFlowSync = useCallback(() => {
    selectedFlowNodeRef.current = null;
    setSelectedFlowNodeId(null);
    setFlowRevealRequest(null);
    setPendingJumpLine(null);
  }, []);

  return {
    selectedFlowNodeId,
    selectedFlowNode,
    flowRevealRequest,
    handleEditorMount,
    jumpToLine,
    handleFlowNodeSelect,
    resetFlowSync,
  };
}
