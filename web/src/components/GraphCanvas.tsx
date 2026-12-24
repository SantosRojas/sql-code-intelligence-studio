import { useEffect, useMemo, useState } from 'react';
import ELK from 'elkjs/lib/elk.bundled.js';
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import { Network } from 'lucide-react';
import { canvasTokens, graphPalette, type ResolvedTheme } from '../lib/theme';

export interface GraphNodeInput {
  id: string;
  title: string;
  subtitle: string;
  kind: string;
  status?: string;
  line?: number;
}

export interface GraphEdgeInput {
  id: string;
  source: string;
  target: string;
  label?: string;
}

interface Props {
  nodes: GraphNodeInput[];
  edges: GraphEdgeInput[];
  emptyTitle: string;
  emptyDescription: string;
  footer?: string;
  theme: ResolvedTheme;
  onNodeClick?: (nodeId: string) => void;
  onEdgeClick?: (edgeId: string) => void;
}

interface PositionedGraphNode {
  id: string;
  x: number;
  y: number;
  source: GraphNodeInput;
}

const GRAPH_NODE_WIDTH = 270;
const GRAPH_NODE_HEIGHT = 96;

export default function GraphCanvas({
  nodes: inputNodes,
  edges: inputEdges,
  emptyTitle,
  emptyDescription,
  footer,
  theme,
  onNodeClick,
  onEdgeClick,
}: Props) {
  const elk = useMemo(() => new ELK(), []);
  const inputNodesById = useMemo(
    () => new Map(inputNodes.map((node) => [node.id, node] as const)),
    [inputNodes],
  );
  const [positionedNodes, setPositionedNodes] = useState<PositionedGraphNode[]>([]);
  const [layouting, setLayouting] = useState(false);
  const [layoutError, setLayoutError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (inputNodes.length === 0) {
      setPositionedNodes([]);
      setLayoutError(false);
      setLayouting(false);
      return;
    }

    setPositionedNodes([]);
    setLayouting(true);
    setLayoutError(false);
    const graph = {
      id: 'sql-intelligence-graph',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': 'RIGHT',
        'elk.spacing.nodeNode': '34',
        'elk.layered.spacing.nodeNodeBetweenLayers': '74',
        'elk.edgeRouting': 'ORTHOGONAL',
      },
      children: inputNodes.map((node) => ({ id: node.id, width: GRAPH_NODE_WIDTH, height: GRAPH_NODE_HEIGHT })),
      edges: inputEdges
        .filter((edge) => inputNodesById.has(edge.source) && inputNodesById.has(edge.target))
        .map((edge) => ({ id: edge.id, sources: [edge.source], targets: [edge.target] })),
    };

    elk.layout(graph).then((layout) => {
      if (cancelled) return;
      const positioned = (layout.children ?? []).flatMap((item): PositionedGraphNode[] => {
        const source = inputNodesById.get(item.id);
        if (!source) return [];
        return [{ id: source.id, x: item.x ?? 0, y: item.y ?? 0, source }];
      });
      setPositionedNodes(positioned);
      setLayouting(false);
    }).catch(() => {
      if (cancelled) return;
      setLayoutError(true);
      setLayouting(false);
    });

    return () => { cancelled = true; };
  }, [inputNodes, inputNodesById, inputEdges, elk]);

  const displayNodes = useMemo<Node[]>(() => positionedNodes.map(({ id, x, y, source }) => {
    const palette = graphPalette(theme, source.status ?? source.kind);
    return {
      id,
      position: { x, y },
      data: {
        label: (
          <div className="graph-node-content">
            <strong>{source.title}</strong>
            <span>{source.subtitle}</span>
            <small>{source.status ? source.status.toUpperCase() : source.kind.toUpperCase()}{source.line ? ` · L${source.line}` : ''}</small>
          </div>
        ),
      },
      style: {
        width: GRAPH_NODE_WIDTH,
        minHeight: 90,
        border: `1px solid ${palette.border}`,
        borderRadius: 11,
        background: palette.background,
        color: palette.color,
        padding: '12px 13px',
        boxShadow: theme === 'dark' ? '0 4px 14px rgba(0, 0, 0, .26)' : '0 4px 14px rgba(22, 34, 52, .06)',
      },
    } satisfies Node;
  }), [positionedNodes, theme]);

  const displayEdges = useMemo<Edge[]>(() => {
    const canvas = canvasTokens[theme];
    return inputEdges
      .filter((edge) => inputNodesById.has(edge.source) && inputNodesById.has(edge.target))
      .map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        label: edge.label,
        type: 'smoothstep',
        markerEnd: { type: MarkerType.ArrowClosed, color: canvas.graphEdge },
        style: { stroke: canvas.graphEdge, strokeWidth: 1.8 },
        labelStyle: { fill: canvas.labelText, fontSize: 10, fontWeight: 600 },
        labelBgStyle: { fill: canvas.labelBg, fillOpacity: 0.94 },
      }));
  }, [inputNodesById, inputEdges, theme]);

  if (inputNodes.length === 0) {
    return <div className="empty-state"><Network size={30} /><strong>{emptyTitle}</strong><span>{emptyDescription}</span></div>;
  }

  return (
    <div className="graph-workspace">
      <div className="graph-toolbar">
        <div><strong>{inputNodes.length} nodos</strong><span>{inputEdges.length} relaciones</span></div>
        <span>{layouting ? 'Organizando diagrama…' : layoutError ? 'Error de distribución' : 'Diagrama interactivo'}</span>
      </div>
      <div className="graph-canvas">
        {layoutError ? (
          <div className="empty-state"><Network size={28} /><strong>No se pudo organizar el grafo</strong><span>El análisis está disponible, pero ELK.js no pudo calcular su distribución.</span></div>
        ) : positionedNodes.length === 0 ? (
          <div className="panel-loading"><span className="spinner dark" /> Organizando grafo…</div>
        ) : (
          <ReactFlow
            nodes={displayNodes}
            edges={displayEdges}
            fitView
            fitViewOptions={{ padding: '10%', minZoom: 0.25, maxZoom: 1.1 }}
            nodesConnectable={false}
            nodesDraggable
            elementsSelectable
            onNodeClick={(_, node) => onNodeClick?.(node.id)}
            onEdgeClick={(_, edge) => onEdgeClick?.(edge.id)}
          >
            <Background color={canvasTokens[theme].dot} gap={20} size={1} />
            <MiniMap
              pannable
              zoomable
              maskColor={canvasTokens[theme].minimapMask}
              nodeColor={(node) => {
                const source = inputNodesById.get(node.id);
                return graphPalette(theme, source?.status ?? source?.kind).border;
              }}
            />
            <Controls />
          </ReactFlow>
        )}
      </div>
      {footer && <div className="graph-footnote"><Network size={14} /><span>{footer}</span></div>}
    </div>
  );
}
