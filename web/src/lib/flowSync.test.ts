import { describe, expect, it } from 'vitest';
import { findFlowNodeId } from './flowSync';
import type { AnalyzeResult, FlowNodeData } from './types';

function node(id: string, lineStart: number, lineEnd: number, isSynthetic = false): FlowNodeData {
  return { id, kind: 'block', title: id, lineStart, lineEnd, snippet: `${id} snippet`, isSynthetic };
}

function resultWith(nodes: FlowNodeData[]): AnalyzeResult {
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
    qualityFindings: [],
  };
}

const nestedNodes = [
  node('module', 1, 13),
  node('block', 3, 13),
  node('decision', 4, 12),
  node('then', 5, 8),
  node('insert', 6, 6),
  node('query', 7, 7),
  node('then-end', 5, 8, true),
  node('else', 10, 12),
  node('print', 11, 11),
  node('exception', 1, 13, true),
];

describe('findFlowNodeId', () => {
  it('returns null without analysis or when the line is outside all nodes', () => {
    expect(findFlowNodeId(null, 6)).toBeNull();
    expect(findFlowNodeId(resultWith(nestedNodes), 14)).toBeNull();
    expect(findFlowNodeId(resultWith(nestedNodes), 0)).toBeNull();
    expect(findFlowNodeId(resultWith([]), 1)).toBeNull();
  });

  it('selects the innermost non-synthetic node containing the line', () => {
    const result = resultWith(nestedNodes);
    expect(findFlowNodeId(result, 2)).toBe('module');
    expect(findFlowNodeId(result, 4)).toBe('decision');
    expect(findFlowNodeId(result, 5)).toBe('then');
    expect(findFlowNodeId(result, 6)).toBe('insert');
    expect(findFlowNodeId(result, 7)).toBe('query');
    expect(findFlowNodeId(result, 8)).toBe('then');
    expect(findFlowNodeId(result, 11)).toBe('print');
    expect(findFlowNodeId(result, 13)).toBe('block');
  });

  it('ignores synthetic nodes even when they are the only match', () => {
    const result = resultWith([node('real', 1, 5), node('generated', 2, 2, true)]);
    expect(findFlowNodeId(result, 2)).toBe('real');
    expect(findFlowNodeId(resultWith([node('generated', 2, 2, true)]), 2)).toBeNull();
  });

  it('keeps the preferred node when it is active and shares the smallest span', () => {
    const result = resultWith([node('first', 5, 8), node('second', 5, 8), node('inner', 6, 7)]);
    expect(findFlowNodeId(result, 6)).toBe('inner');
    expect(findFlowNodeId(result, 8)).toBe('first');
    expect(findFlowNodeId(result, 8, 'second')).toBe('second');
    expect(findFlowNodeId(result, 6, 'second')).toBe('inner');
  });

  it('ignores a preferred node that is outside the line, synthetic, or has a larger span', () => {
    const result = resultWith(nestedNodes);
    expect(findFlowNodeId(result, 6, 'module')).toBe('insert');
    expect(findFlowNodeId(result, 6, 'then-end')).toBe('insert');
    expect(findFlowNodeId(result, 6, 'print')).toBe('insert');
    expect(findFlowNodeId(result, 6, 'missing')).toBe('insert');
    expect(findFlowNodeId(result, 9, 'module')).toBe('decision');
    expect(findFlowNodeId(result, 13, 'module')).toBe('block');
  });
});
