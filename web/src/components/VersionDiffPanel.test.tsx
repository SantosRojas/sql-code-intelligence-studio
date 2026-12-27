import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyzeResult } from '../lib/types';

const analyzeSql = vi.fn();
vi.mock('../lib/api', () => ({
  analyzeSql: (...args: unknown[]) => analyzeSql(...args),
}));

import VersionDiffPanel from './VersionDiffPanel';

function makeAnalysis(overrides: Partial<AnalyzeResult> = {}): AnalyzeResult {
  return {
    isValid: true,
    parserVersion: '150',
    diagnostics: [],
    nodes: [
      { id: 'n1', kind: 'block', title: 'SELECT', lineStart: 1, lineEnd: 1, snippet: 'SELECT 1' },
      { id: 'n2', kind: 'block', title: 'UPDATE', lineStart: 2, lineEnd: 2, snippet: 'UPDATE x' },
    ],
    edges: [],
    dependencies: [
      { name: 'dbo.Orders', kind: 'table-or-view', line: 1 },
      { name: 'dbo.Legacy', kind: 'table-or-view', line: 2 },
    ],
    notes: [],
    isFlowComplete: true,
    lineage: { nodes: [], edges: [], notes: [], isComplete: true },
    qualityFindings: [
      { code: 'SQL001', severity: 'warning', category: 'estilo', message: 'Evita SELECT *', line: 1, column: 1 },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  analyzeSql.mockReset();
});

afterEach(cleanup);

describe('VersionDiffPanel', () => {
  it('requires a candidate version before running the analysis', () => {
    render(
      <VersionDiffPanel
        baseDefinition="SELECT 1;"
        baseAnalysis={makeAnalysis()}
        compatibilityLevel={150}
      />,
    );

    expect(screen.getByRole('button', { name: /Analizar y comparar/ }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Usar versión actual' }));
    expect(screen.getByLabelText('Versión propuesta (SQL)')).toHaveProperty('value', 'SELECT 1;');
    expect(analyzeSql).not.toHaveBeenCalled();
  });

  it('analyzes the candidate and renders semantic and line differences', async () => {
    const next = makeAnalysis({
      dependencies: [
        { name: 'dbo.Orders', kind: 'table-or-view', line: 5 },
        { name: 'dbo.Customers', kind: 'table-or-view', line: 6 },
      ],
      qualityFindings: [
        { code: 'SQL001', severity: 'warning', category: 'estilo', message: 'Evita SELECT *', line: 4, column: 1 },
        { code: 'SQL002', severity: 'warning', category: 'concurrencia', message: 'Evita NOLOCK', line: 5, column: 2 },
      ],
    });
    analyzeSql.mockResolvedValueOnce(next);

    render(
      <VersionDiffPanel
        baseDefinition={'SELECT *\nFROM dbo.Orders\nJOIN dbo.Legacy ON 1 = 1;'}
        baseAnalysis={makeAnalysis()}
        compatibilityLevel={130}
      />,
    );

    fireEvent.change(screen.getByLabelText('Versión propuesta (SQL)'), {
      target: { value: 'SELECT Id\nFROM dbo.Orders\nJOIN dbo.Customers ON 1 = 1;\nORDER BY Id;' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analizar y comparar/ }));

    await waitFor(() => expect(screen.getByText('+3 / -2')).toBeTruthy());
    expect(analyzeSql).toHaveBeenCalledWith(
      expect.stringContaining('ORDER BY Id;'),
      130,
      expect.any(AbortSignal),
    );
    expect(screen.getByText('+ dbo.Customers')).toBeTruthy();
    expect(screen.getByText('- dbo.Legacy')).toBeTruthy();
    expect(screen.getByText('SQL002 · Evita NOLOCK')).toBeTruthy();
    expect(screen.queryByText('SQL001 · Evita SELECT *')).toBeNull();
    expect(screen.getByRole('table', { name: 'Diferencias línea a línea' }).textContent).toContain('ORDER BY Id;');
    expect(screen.getByText('Válida')).toBeTruthy();
    expect(screen.queryByText('2 diagnósticos')).toBeNull();
  });

  it('reports parser analysis errors and supports loading a local file', async () => {
    analyzeSql.mockRejectedValueOnce(new Error('Parser no disponible'));

    const { container } = render(
      <VersionDiffPanel
        baseDefinition="SELECT 1;"
        baseAnalysis={null}
        compatibilityLevel={150}
      />,
    );

    fireEvent.change(screen.getByLabelText('Versión propuesta (SQL)'), {
      target: { value: 'SELECT 2;' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analizar y comparar/ }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Parser no disponible'));

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['SELECT 3;'], 'version.sql', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByLabelText('Versión propuesta (SQL)')).toHaveProperty('value', 'SELECT 3;'));

    const bigFile = new File(['x'.repeat(1_000_001)], 'big.sql', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [bigFile] } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('supera el tamaño máximo'));
  });
});
