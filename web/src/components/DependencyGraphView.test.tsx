import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DependencyGraphResult } from '../lib/types';
import DependencyGraphView from './DependencyGraphView';

vi.mock('./GraphCanvas', () => ({
  default: ({
    nodes,
    edges,
    footer,
  }: {
    nodes: Array<{ id: string; subtitle: string; status?: string }>;
    edges: Array<{ id: string; label?: string }>;
    footer?: string;
  }) => (
    <div data-testid="graph-canvas">
      <span>{nodes.map((node) => `${node.id}:${node.subtitle}:${node.status}`).join('|')}</span>
      <span>{edges.map((edge) => `${edge.id}:${edge.label}`).join('|')}</span>
      <span>{footer}</span>
    </div>
  ),
}));

const encryptedGraph: DependencyGraphResult = {
  rootId: 'object:dbo.sp_raiz',
  nodes: [
    {
      id: 'object:dbo.sp_raiz',
      name: 'dbo.sp_raiz',
      schemaName: 'dbo',
      objectName: 'sp_raiz',
      objectType: 'SQL_STORED_PROCEDURE',
      kind: 'procedure',
      depth: 0,
      status: 'root',
    },
    {
      id: 'object:dbo.sp_oculto',
      name: 'dbo.sp_oculto',
      schemaName: 'dbo',
      objectName: 'sp_oculto',
      objectType: 'SQL_STORED_PROCEDURE',
      kind: 'procedure',
      depth: 1,
      status: 'encrypted',
    },
  ],
  edges: [
    {
      id: 'object:dbo.sp_raiz->object:dbo.sp_oculto:metadata:0',
      source: 'object:dbo.sp_raiz',
      target: 'object:dbo.sp_oculto',
      kind: 'metadata',
      line: 0,
    },
  ],
  maxDepth: 3,
  truncated: true,
  isPartial: true,
  notes: ['Grafo construido con metadatos.'],
};

afterEach(cleanup);

describe('DependencyGraphView', () => {
  it('marks encrypted nodes, metadata edges, partial state, notes and truncation', () => {
    render(<DependencyGraphView graph={encryptedGraph} loading={false} theme="light" />);

    const canvas = screen.getByTestId('graph-canvas');
    expect(canvas.textContent).toContain('object:dbo.sp_oculto:cifrado · profundidad 1:encrypted');
    expect(canvas.textContent).toContain('metadatos');
    expect(screen.getByText('Grafo construido con metadatos.')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Grafo parcial');
    expect(screen.getByText(/truncó al alcanzar el límite/)).toBeTruthy();
  });

  it('offers cancellation while exploration is loading', () => {
    const onCancel = vi.fn();
    render(
      <DependencyGraphView graph={null} loading theme="dark" onCancel={onCancel} />,
    );

    expect(screen.getByRole('status').textContent).toContain('Explorando dependencias');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('shows an actionable empty state before a graph is generated', () => {
    render(<DependencyGraphView graph={null} loading={false} theme="light" />);

    expect(screen.getByText('Mapa de dependencias pendiente')).toBeTruthy();
  });

  it('labels reverse impact metadata edges and updates loading copy', () => {
    const { rerender } = render(
      <DependencyGraphView graph={encryptedGraph} loading={false} theme="light" mode="impact" />,
    );

    expect(screen.getByText('Análisis de impacto inverso')).toBeTruthy();
    const canvas = screen.getByTestId('graph-canvas');
    expect(canvas.textContent).toContain('impacta');
    expect(canvas.textContent).not.toContain('metadatos');

    rerender(<DependencyGraphView graph={null} loading theme="dark" mode="impact" />);
    expect(screen.getByRole('status').textContent).toContain('Calculando impacto inverso');
  });

  it('shows the impact-specific pending state', () => {
    render(<DependencyGraphView graph={null} loading={false} theme="light" mode="impact" />);

    expect(screen.getByText('Impacto inverso pendiente')).toBeTruthy();
  });
});
