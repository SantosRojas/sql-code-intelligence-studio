import { useEffect, useMemo, useRef } from 'react';
import type { ElkNode } from 'elkjs/lib/elk-api.js';
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
  type ReactFlowInstance,
} from '@xyflow/react';
import { GitBranch, Info } from 'lucide-react';
import DiagramExportActions from './DiagramExportActions';
import { useElkLayout } from '../hooks/useElkLayout';
import { flowToDot, flowToMermaid } from '../lib/diagramExport';
import type { AnalyzeResult, FlowNodeData } from '../lib/types';
import { canvasTokens, edgeLook, flowPalette, type ResolvedTheme } from '../lib/theme';

interface Props {
  analysis: AnalyzeResult | null;
  theme: ResolvedTheme;
  selectedNodeId?: string | null;
  revealRequest?: { nodeId: string; nonce: number } | null;
  onNodeSelect?: (node: FlowNodeData) => void;
}

interface PositionedFlowNode {
  id: string;
  x: number;
  y: number;
  source: FlowNodeData;
}

const NODE_WIDTH = 310;
const NODE_HEIGHT = 96;

export default function FlowDiagram({
  analysis,
  theme,
  selectedNodeId = null,
  revealRequest = null,
  onNodeSelect,
}: Props) {
  const flowNodesById = useMemo(
    () => new Map((analysis?.nodes ?? []).map((node) => [node.id, node] as const)),
    [analysis],
  );
  const flowRef = useRef<ReactFlowInstance | null>(null);
  const lastRevealNonce = useRef<number | null>(null);
  const initialFitDone = useRef(false);

  const layoutGraph = useMemo<ElkNode | null>(() => {
    if (!analysis || analysis.nodes.length === 0) return null;
    return {
      id: 'sql-control-flow-root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': 'DOWN',
        'elk.spacing.nodeNode': '34',
        'elk.layered.spacing.nodeNodeBetweenLayers': '42',
        'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
        'elk.layered.crossingMinimization.strategy': 'NONE',
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      },
      children: analysis.nodes.map((item) => ({ id: item.id, width: NODE_WIDTH, height: NODE_HEIGHT })),
      // React Flow draws edge paths and labels; ELK only needs connectivity for node placement.
      edges: analysis.edges.map((edge) => ({
        id: edge.id,
        sources: [edge.source],
        targets: [edge.target],
      })),
    };
  }, [analysis]);

  const { positions, layouting, layoutError } = useElkLayout(layoutGraph);

  useEffect(() => {
    lastRevealNonce.current = null;
    initialFitDone.current = false;
  }, [analysis]);

  const positionedNodes = useMemo<PositionedFlowNode[]>(() => {
    if (!analysis) return [];
    return analysis.nodes.flatMap((source) => {
      const point = positions.get(source.id);
      if (!point) return [];
      return [{ id: source.id, x: point.x, y: point.y, source }];
    });
  }, [analysis, positions]);

  const displayNodes = useMemo<Node[]>(() => {
    const canvas = canvasTokens[theme];
    const selectedGlow = theme === 'dark' ? '0 10px 26px rgba(0, 0, 0, .38)' : '0 10px 24px rgba(22, 34, 52, .14)';
    return positionedNodes.map(({ id, x, y, source }) => {
      const palette = flowPalette(theme, source.kind);
      const selected = !source.isSynthetic && source.id === selectedNodeId;
      return {
        id,
        position: { x, y },
        data: {
          label: (
            <div className="flow-node-content">
              <div className="flow-node-heading">
                <span>{source.title}</span>
                <small>{source.isSynthetic ? 'GENERADO' : `L${source.lineStart}${source.lineEnd > source.lineStart ? `–${source.lineEnd}` : ''}`}</small>
              </div>
              <code>{source.snippet.slice(0, 118)}{source.snippet.length > 118 ? '…' : ''}</code>
            </div>
          ),
        },
        style: {
          width: NODE_WIDTH,
          minHeight: NODE_HEIGHT,
          border: `${source.isSynthetic ? '1px dashed' : selected ? '2px solid' : '1px solid'} ${selected ? canvas.focusRing : palette.border}`,
          borderRadius: source.kind === 'decision' || source.kind === 'loop' ? 16 : 11,
          background: palette.bg,
          color: palette.text,
          padding: '10px 12px',
          boxShadow: selected ? `0 0 0 2px ${canvas.focusRing}, ${selectedGlow}` : theme === 'dark' ? '0 4px 14px rgba(0, 0, 0, .24)' : '0 4px 14px rgba(22, 34, 52, .06)',
          cursor: source.isSynthetic ? 'default' : 'pointer',
          transition: 'box-shadow .18s ease, border-color .18s ease',
        },
        selectable: !source.isSynthetic,
      } satisfies Node;
    });
  }, [positionedNodes, theme, selectedNodeId]);

  const displayEdges = useMemo<Edge[]>(() => {
    if (!analysis) return [];
    const canvas = canvasTokens[theme];
    return analysis.edges.map((edge) => {
      const look = edgeLook(theme, edge.kind);
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        label: edge.label ?? undefined,
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed, color: look.color },
        style: { stroke: look.color, strokeWidth: 1.7, strokeDasharray: look.dash },
        labelStyle: { fill: canvas.labelText, fontSize: 10, fontWeight: 600 },
        labelBgStyle: { fill: canvas.labelBg, fillOpacity: 0.94 },
        labelBgPadding: [5, 3] as [number, number],
        labelBgBorderRadius: 4,
      };
    });
  }, [analysis, theme]);

  const exportDiagrams = useMemo(
    () => (analysis ? { mermaid: flowToMermaid(analysis), dot: flowToDot(analysis) } : null),
    [analysis],
  );

  useEffect(() => {
    if (positionedNodes.length === 0) return;
    let frame = 0;
    let attempts = 0;
    const applyViewport = () => {
      const instance = flowRef.current;
      if (!instance) {
        if (attempts < 10) {
          attempts += 1;
          frame = window.requestAnimationFrame(applyViewport);
        }
        return;
      }
      const hasPendingReveal = Boolean(revealRequest && revealRequest.nonce !== lastRevealNonce.current);
      if (hasPendingReveal && revealRequest) {
        const node = positionedNodes.find((item) => item.id === revealRequest.nodeId);
        if (node) {
          lastRevealNonce.current = revealRequest.nonce;
          initialFitDone.current = true;
          const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          const zoom = Math.min(Math.max(instance.getZoom(), 0.6), 1.1);
          instance.setCenter(node.x + NODE_WIDTH / 2, node.y + NODE_HEIGHT / 2, {
            zoom,
            duration: reduceMotion ? 0 : 320,
          });
          return;
        }
      }
      if (!initialFitDone.current) {
        initialFitDone.current = true;
        instance.fitView({ padding: '8%', minZoom: 0.3, maxZoom: 1.05 });
      }
    };
    frame = window.requestAnimationFrame(applyViewport);
    return () => window.cancelAnimationFrame(frame);
  }, [revealRequest, positionedNodes]);

  if (!analysis) {
    return <div className="empty-state"><GitBranch size={30} /><strong>Diagrama no disponible</strong><span>Selecciona un objeto SQL para analizar su estructura.</span></div>;
  }
  if (analysis.nodes.length === 0) {
    return <div className="empty-state"><GitBranch size={30} /><strong>No se detectaron bloques visualizables</strong><span>El objeto puede no contener instrucciones ejecutables reconocibles.</span></div>;
  }

  return (
    <div className="diagram-wrap">
      <div className="diagram-toolbar">
        <div>
          <strong>{analysis.nodes.length} nodos</strong>
          <span>{analysis.edges.length} conexiones · Grafo de flujo · {analysis.parserVersion}</span>
        </div>
        <div className="diagram-toolbar-right">
          <div className="diagram-status">
            <span className={`flow-status-dot ${analysis.isFlowComplete ? 'complete' : 'partial'}`} />
            {analysis.isFlowComplete ? 'Análisis completo' : 'Flujo parcial'}
            {layouting && <span className="muted-label">Organizando…</span>}
          </div>
          {exportDiagrams && (
            <DiagramExportActions
              mermaid={exportDiagrams.mermaid}
              dot={exportDiagrams.dot}
              baseName="flujo-sql"
            />
          )}
        </div>
      </div>
      <div className="diagram-canvas">
        {layoutError ? (
          <div className="empty-state"><GitBranch size={26} /><strong>No se pudo organizar el diagrama</strong><span>El análisis SQL se completó, pero ELK.js no pudo calcular la distribución visual.</span></div>
        ) : positionedNodes.length === 0 ? (
          <div className="panel-loading"><span className="spinner dark" /> Organizando diagrama…</div>
        ) : (
          <ReactFlow
            nodes={displayNodes}
            edges={displayEdges}
            nodesConnectable={false}
            nodesDraggable
            elementsSelectable
            onInit={(instance) => { flowRef.current = instance; }}
            onNodeClick={(_, node) => {
              const source = flowNodesById.get(node.id);
              if (source && !source.isSynthetic) onNodeSelect?.(source);
            }}
          >
            <Background color={canvasTokens[theme].dot} gap={20} size={1} />
            <MiniMap
              pannable
              zoomable
              maskColor={canvasTokens[theme].minimapMask}
              nodeColor={(node) => {
                const source = flowNodesById.get(node.id);
                return flowPalette(theme, source?.kind).border;
              }}
            />
            <Controls />
          </ReactFlow>
        )}
      </div>
      <div className="diagram-note"><Info size={15} /><span>Haz clic en un nodo para resaltar su rango en el código. Ramas Sí/No y ciclos se obtienen del AST; las aristas de excepción representan fallos posibles de sentencias y su transferencia al CATCH o a una salida no controlada.</span></div>
    </div>
  );
}
