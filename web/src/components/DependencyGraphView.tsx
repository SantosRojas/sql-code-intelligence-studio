import { useMemo } from 'react';
import DiagramExportActions from './DiagramExportActions';
import GraphCanvas from './GraphCanvas';
import { dependencyGraphToDot, dependencyGraphToMermaid } from '../lib/diagramExport';
import type { DependencyGraphResult } from '../lib/types';
import type { ResolvedTheme } from '../lib/theme';

interface Props {
  graph: DependencyGraphResult | null;
  loading: boolean;
  theme: ResolvedTheme;
  onEdgeSelect?: (line: number) => void;
  onCancel?: () => void;
  mode?: 'dependencies' | 'impact';
}

export default function DependencyGraphView({
  graph,
  loading,
  theme,
  onEdgeSelect,
  onCancel,
  mode = 'dependencies',
}: Props) {
  const isImpact = mode === 'impact';
  const nodes = useMemo(() => graph?.nodes.map((node) => ({
    id: node.id,
    title: node.name,
    subtitle: `${node.status === 'encrypted' ? 'cifrado' : node.kind} · profundidad ${node.depth}`,
    kind: node.kind,
    status: node.status,
  })) ?? [], [graph]);
  const edges = useMemo(() => graph?.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.kind === 'metadata'
      ? (isImpact ? 'impacta' : 'metadatos')
      : `${edge.kind} · L${edge.line}`,
  })) ?? [], [graph, isImpact]);
  const exportDiagrams = useMemo(
    () => (graph ? { mermaid: dependencyGraphToMermaid(graph), dot: dependencyGraphToDot(graph) } : null),
    [graph],
  );

  if (loading) {
    return (
      <div className="panel-loading panel-loading-column" role="status" aria-live="polite">
        <div className="panel-loading-row">
          <span className="spinner dark" aria-hidden="true" />
          <span>{isImpact ? 'Calculando impacto inverso de forma recursiva…' : 'Explorando dependencias de forma recursiva…'}</span>
        </div>
        <p className="panel-loading-hint">
          Esta operación puede tardar hasta 90 segundos en objetos con múltiples niveles de dependencia.
        </p>
        {onCancel && (
          <button type="button" className="cancel-action" onClick={onCancel}>
            Cancelar
          </button>
        )}
      </div>
    );
  }
  if (!graph) {
    return (
      <div className="empty-state">
        <strong>{isImpact ? 'Impacto inverso pendiente' : 'Mapa de dependencias pendiente'}</strong>
        <span>Genera el mapa desde la pestaña Dependencias. El recorrido está limitado por profundidad y cantidad de objetos.</span>
      </div>
    );
  }

  return (
    <div className="analysis-graph-panel">
      <div className="dependency-intro">
        <div>
          <h2>{isImpact ? 'Análisis de impacto inverso' : 'Mapa recursivo de dependencias'}</h2>
          <p>{isImpact
            ? 'Objetos que referencian al objetivo, directa o indirectamente, según metadatos de SQL Server.'
            : 'Relaciones detectadas estáticamente a partir del objeto raíz.'}</p>
        </div>
        <div className="dependency-intro-meta">
          <span>{graph.maxDepth} niveles máximos</span>
          {exportDiagrams && (
            <DiagramExportActions
              mermaid={exportDiagrams.mermaid}
              dot={exportDiagrams.dot}
              baseName={isImpact ? 'impacto' : 'dependencias'}
            />
          )}
        </div>
      </div>
      <GraphCanvas
        nodes={nodes}
        edges={edges}
        theme={theme}
        emptyTitle={isImpact ? 'Sin impacto detectado' : 'No hay dependencias visualizables'}
        emptyDescription={isImpact
          ? 'Ningún objeto de la base referencia al objetivo según sys.sql_expression_dependencies.'
          : 'No se encontraron referencias estáticas adicionales.'}
        footer={isImpact
          ? 'Las flechas van del objeto afectado hacia el objeto referenciado. SQL dinámico, referencias remotas y permisos insuficientes pueden ocultar impacto.'
          : 'Las tablas y sinónimos se muestran como hojas. Los objetos externos, no resueltos o cifrados quedan identificados; SQL dinámico puede ocultar relaciones.'}
        onEdgeClick={(edgeId) => {
          const edge = graph.edges.find((item) => item.id === edgeId);
          if (edge) onEdgeSelect?.(edge.line);
        }}
      />
      {graph.notes.length > 0 && <div className="graph-notes">{graph.notes.map((note, index) => <p key={index}>{note}</p>)}</div>}
      {graph.isPartial && <div className="graph-warning" role="status">Grafo parcial: incluye objetos cifrados o referencias que no se pudieron expandir desde el texto T-SQL.</div>}
      {graph.truncated && <div className="graph-warning">El grafo se truncó al alcanzar el límite configurado de nodos.</div>}
    </div>
  );
}
