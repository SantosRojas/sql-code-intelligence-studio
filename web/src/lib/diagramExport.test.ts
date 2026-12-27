import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dependencyGraphToDot,
  dependencyGraphToMermaid,
  downloadTextFile,
  flowToDot,
  flowToMermaid,
  safeFileStem,
} from './diagramExport';
import type { AnalyzeResult, DependencyGraphResult } from './types';

const analysis: AnalyzeResult = {
  isValid: true,
  parserVersion: '150',
  diagnostics: [],
  nodes: [
    { id: 'n1', kind: 'decision', title: 'IF "x" | y\nactivo', lineStart: 1, lineEnd: 2, snippet: '' },
    { id: 'n2', kind: 'terminal', title: 'Fin', lineStart: 3, lineEnd: 3, snippet: '' },
    { id: 'n3', kind: 'block', title: 'UPDATE dbo.Orders', lineStart: 4, lineEnd: 4, snippet: '' },
  ],
  edges: [
    { id: 'e1', source: 'n1', target: 'n2', label: 'Sí', kind: 'branch' },
    { id: 'e2', source: 'n1', target: 'n3', label: null, kind: 'normal' },
    { id: 'e3', source: 'n1', target: 'missing', label: 'ignored', kind: 'normal' },
  ],
  dependencies: [],
  notes: [],
  isFlowComplete: true,
  lineage: { nodes: [], edges: [], notes: [], isComplete: true },
  qualityFindings: [],
};

const graph: DependencyGraphResult = {
  rootId: 'object:dbo.sp_base',
  nodes: [
    { id: 'object:dbo.sp_base', name: 'dbo.sp_base', objectName: 'sp_base', kind: 'procedure', depth: 0, status: 'root' },
    { id: 'object:dbo.sp_oculto', name: 'dbo.sp_oculto', objectName: 'sp_oculto', kind: 'procedure', depth: 1, status: 'encrypted' },
  ],
  edges: [
    { id: 'e1', source: 'object:dbo.sp_oculto', target: 'object:dbo.sp_base', kind: 'metadata', line: 0 },
    { id: 'e2', source: 'object:dbo.sp_oculto', target: 'object:dbo.sp_base', kind: 'procedure', line: 12 },
  ],
  maxDepth: 3,
  truncated: false,
  notes: [],
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('diagramExport', () => {
  it('exports SQL flow to Mermaid with sanitized labels and aliases', () => {
    const mermaid = flowToMermaid(analysis);

    expect(mermaid).toContain('flowchart TD');
    expect(mermaid).toContain('n0["IF \'x\' / y activo"]');
    expect(mermaid).toContain('n1["Fin"]');
    expect(mermaid).toContain('n0 -->|Sí| n1');
    expect(mermaid).toContain('n0 -->|normal| n2');
    expect(mermaid).not.toContain('missing');
  });

  it('exports SQL flow to Graphviz DOT with decision and terminal shapes', () => {
    const dot = flowToDot(analysis);

    expect(dot).toContain('digraph sql_flow {');
    expect(dot).toContain('n0 [label="IF \\"x\\" | y activo", shape=diamond];');
    expect(dot).toContain('n1 [label="Fin", shape=ellipse];');
    expect(dot).toContain('n2 [label="UPDATE dbo.Orders", shape=box];');
    expect(dot).toContain('n0 -> n1 [label="Sí"];');
    expect(dot).toContain('n0 -> n2 [label="normal"];');
  });

  it('exports dependency graphs in both formats', () => {
    const mermaid = dependencyGraphToMermaid(graph);
    const dot = dependencyGraphToDot(graph);

    expect(mermaid).toContain('flowchart LR');
    expect(mermaid).toContain('n1["dbo.sp_oculto · cifrado"]');
    expect(mermaid).toContain('n1 -->|metadatos| n0');
    expect(mermaid).toContain('n1 -->|procedure · L12| n0');
    expect(dot).toContain('digraph sql_dependencies {');
    expect(dot).toContain('label="dbo.sp_oculto · cifrado"');
    expect(dot).toContain('n1 -> n0 [label="procedure · L12"];');
  });

  it('sanitizes file stems for safe downloads', () => {
    expect(safeFileStem('dbo.sp Ventas / 2026')).toBe('dbo.sp-Ventas-2026');
    expect(safeFileStem('   ')).toBe('diagrama');
    expect(safeFileStem('---')).toBe('diagrama');
    expect(safeFileStem('a'.repeat(120))).toHaveLength(80);
  });

  it('downloads diagrams when object URLs are available', () => {
    const createObjectURL = vi.fn(() => 'blob:mock');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const ok = downloadTextFile('flujo.mmd', 'flowchart TD\n');

    expect(ok).toBe(true);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock');
  });

  it('handles environments without object URL support', () => {
    const original = URL.createObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: undefined });
    try {
      expect(downloadTextFile('flujo.mmd', 'flowchart TD')).toBe(false);
    } finally {
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: original });
    }
  });
});
