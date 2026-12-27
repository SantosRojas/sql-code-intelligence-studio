import { describe, expect, it } from 'vitest';
import { computeLineDiff, diffStats, summarizeAnalysisDiff } from './sqlDiff';
import type { AnalyzeResult, Dependency, QualityFinding } from './types';

function analysis(overrides: Partial<AnalyzeResult> = {}): AnalyzeResult {
  return {
    isValid: true,
    parserVersion: '150',
    diagnostics: [],
    nodes: [],
    edges: [],
    dependencies: [],
    notes: [],
    isFlowComplete: true,
    lineage: { nodes: [], edges: [], notes: [], isComplete: true },
    qualityFindings: [],
    ...overrides,
  };
}

function dependency(name: string, line: number, kind = 'table-or-view'): Dependency {
  return { name, kind, line };
}

function finding(code: string, line: number, message = 'mensaje'): QualityFinding {
  return { code, severity: 'warning', category: 'estilo', message, line, column: 1 };
}

describe('sqlDiff', () => {
  it('returns added or removed rows when one side is empty', () => {
    expect(computeLineDiff('', 'SELECT 1;\nSELECT 2;')).toEqual([
      { kind: 'added', nextLine: 1, text: 'SELECT 1;' },
      { kind: 'added', nextLine: 2, text: 'SELECT 2;' },
    ]);
    expect(computeLineDiff('SELECT 1;', '')).toEqual([
      { kind: 'removed', baseLine: 1, text: 'SELECT 1;' },
    ]);
    expect(computeLineDiff('', '')).toEqual([]);
  });

  it('computes equal, added and removed lines for a modified script', () => {
    const base = 'SELECT Id\r\nFROM dbo.Orders\r\nWHERE Id = 1;\r\n';
    const next = 'SELECT Id\nFROM dbo.Orders\nWHERE Id = 2;\nORDER BY Id;\n';

    const rows = computeLineDiff(base, next);

    expect(diffStats(rows)).toEqual({ equal: 2, added: 2, removed: 1 });
    expect(rows[0]).toEqual({ kind: 'equal', baseLine: 1, nextLine: 1, text: 'SELECT Id' });
    expect(rows).toContainEqual({ kind: 'removed', baseLine: 3, text: 'WHERE Id = 1;' });
    expect(rows).toContainEqual({ kind: 'added', nextLine: 3, text: 'WHERE Id = 2;' });
    expect(rows).toContainEqual({ kind: 'added', nextLine: 4, text: 'ORDER BY Id;' });
  });

  it('degrades to a coarse replace block when the LCS table would be too large', () => {
    const base = Array.from({ length: 1500 }, (_, index) => `line ${index}`).join('\n');
    const next = Array.from({ length: 1500 }, (_, index) => `line ${index + 1}`).join('\n');

    const rows = computeLineDiff(base, next);

    expect(rows).toHaveLength(3000);
    expect(rows.every((row) => row.kind === 'removed')).toBe(false);
    expect(diffStats(rows)).toEqual({ equal: 0, added: 1500, removed: 1500 });
  });

  it('summarizes semantic dependency and quality deltas ignoring line shifts', () => {
    const base = analysis({
      dependencies: [dependency('dbo.Orders', 2), dependency('dbo.Legacy', 5)],
      qualityFindings: [finding('SQL001', 2), finding('SQL002', 3)],
      nodes: [{ id: 'n1', kind: 'block', title: 'A', lineStart: 1, lineEnd: 1, snippet: 'x' }],
    });
    const next = analysis({
      dependencies: [dependency('dbo.Orders', 9), dependency('dbo.Customers', 4, 'procedure')],
      qualityFindings: [finding('SQL001', 9), finding('SQL003', 7), finding('SQL003', 8)],
      diagnostics: [{ message: 'error', line: 1, column: 1, number: 102 }],
      nodes: [],
    });

    const summary = summarizeAnalysisDiff(base, next);

    expect(summary.dependenciesAdded.map((item) => item.name)).toEqual(['dbo.Customers']);
    expect(summary.dependenciesRemoved.map((item) => item.name)).toEqual(['dbo.Legacy']);
    expect(summary.qualityAdded.map((item) => item.code)).toEqual(['SQL003', 'SQL003']);
    expect(summary.qualityRemoved.map((item) => item.code)).toEqual(['SQL002']);
    expect(summary.diagnosticsDelta).toBe(1);
    expect(summary.nodesDelta).toBe(-1);
  });

  it('handles a missing base analysis', () => {
    const next = analysis({
      dependencies: [dependency('dbo.Orders', 1)],
      qualityFindings: [finding('SQL001', 2)],
    });

    const summary = summarizeAnalysisDiff(null, next);

    expect(summary.dependenciesAdded).toHaveLength(1);
    expect(summary.dependenciesRemoved).toEqual([]);
    expect(summary.qualityAdded).toHaveLength(1);
    expect(summary.qualityRemoved).toEqual([]);
    expect(summary.diagnosticsDelta).toBe(0);
  });
});
