import { useMemo } from 'react';
import GraphCanvas from './GraphCanvas';
import type { DataLineage } from '../lib/types';
import type { ResolvedTheme } from '../lib/theme';

interface Props {
  lineage: DataLineage | null;
  theme: ResolvedTheme;
  onLineSelect?: (line: number) => void;
}

export default function DataLineageView({ lineage, theme, onLineSelect }: Props) {
  const nodes = useMemo(() => lineage?.nodes.map((node) => ({
    id: node.id,
    title: node.name,
    subtitle: node.kind === 'target' ? 'Objeto destino' : node.kind === 'function' ? 'Función de origen' : 'Objeto de origen',
    kind: node.kind,
    line: node.line,
  })) ?? [], [lineage]);
  const edges = useMemo(() => lineage?.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: `${edge.operation} · L${edge.line}`,
  })) ?? [], [lineage]);

  if (!lineage) {
    return <div className="empty-state"><strong>Linaje no disponible</strong><span>Selecciona y analiza un objeto SQL para identificar relaciones de datos.</span></div>;
  }

  return (
    <div className="analysis-graph-panel">
      <div className="dependency-intro">
        <div><h2>Linaje de datos</h2><p>Objetos de origen y destinos modificados o materializados por el código.</p></div>
        <span>{lineage.isComplete ? 'Análisis sin omisiones detectadas' : 'Análisis parcial'}</span>
      </div>
      <GraphCanvas
        nodes={nodes}
        edges={edges}
        theme={theme}
        emptyTitle="No se encontraron relaciones origen-destino"
        emptyDescription="Las lecturas SELECT se reconocen como referencias, pero solo se dibujan conexiones cuando el AST permite asociarlas con un destino como INSERT, UPDATE, MERGE, SELECT INTO o CREATE VIEW."
        footer="Las relaciones describen estructura SQL estática, no cantidades ni filas reales transferidas. Las ramas condicionales y el SQL dinámico pueden alterar el comportamiento efectivo."
        onNodeClick={(nodeId) => {
          const node = lineage.nodes.find((item) => item.id === nodeId);
          if (node) onLineSelect?.(node.line);
        }}
        onEdgeClick={(edgeId) => {
          const edge = lineage.edges.find((item) => item.id === edgeId);
          if (edge) onLineSelect?.(edge.line);
        }}
      />
      {lineage.notes.length > 0 && <div className="graph-notes">{lineage.notes.map((note, index) => <p key={index}>{note}</p>)}</div>}
    </div>
  );
}
