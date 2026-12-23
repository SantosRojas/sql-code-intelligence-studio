import type { AnalyzeResult, FlowNodeData } from './types';

function containsLine(node: FlowNodeData, line: number): boolean {
  return !node.isSynthetic && line >= node.lineStart && line <= node.lineEnd;
}

function hasSmallerSpan(candidate: FlowNodeData, current: FlowNodeData): boolean {
  return candidate.lineEnd - candidate.lineStart < current.lineEnd - current.lineStart;
}

/**
 * Returns the innermost non-synthetic flow node containing the given line.
 * When two candidate nodes share the same span, the current selection is kept
 * if it is still valid so cursor movement inside a node does not flicker.
 */
export function findFlowNodeId(
  result: AnalyzeResult | null,
  line: number,
  preferredId?: string | null,
): string | null {
  if (!result) return null;
  const candidates = result.nodes.filter((node) => containsLine(node, line));
  if (candidates.length === 0) return null;
  const best = candidates.reduce((current, node) => (hasSmallerSpan(node, current) ? node : current));
  if (!preferredId) return best.id;
  const preferred = candidates.find((node) => node.id === preferredId);
  if (preferred && preferred.lineEnd - preferred.lineStart === best.lineEnd - best.lineStart) {
    return preferred.id;
  }
  return best.id;
}
