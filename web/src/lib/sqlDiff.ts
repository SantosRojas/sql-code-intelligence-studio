import type { AnalyzeResult, Dependency, QualityFinding } from './types';

export type DiffRowKind = 'equal' | 'added' | 'removed';

export interface DiffRow {
  kind: DiffRowKind;
  baseLine?: number;
  nextLine?: number;
  text: string;
}

export interface DiffStats {
  equal: number;
  added: number;
  removed: number;
}

export interface AnalysisDiffSummary {
  dependenciesAdded: Dependency[];
  dependenciesRemoved: Dependency[];
  qualityAdded: QualityFinding[];
  qualityRemoved: QualityFinding[];
  diagnosticsDelta: number;
  nodesDelta: number;
}

const MAX_LCS_CELLS = 2_000_000;

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function diffStats(rows: DiffRow[]): DiffStats {
  const stats: DiffStats = { equal: 0, added: 0, removed: 0 };
  for (const row of rows) {
    stats[row.kind] += 1;
  }
  return stats;
}

/**
 * Computes a deterministic line diff using an LCS table when the input fits the
 * bounded memory budget; oversized inputs degrade to a coarse replace block.
 */
export function computeLineDiff(baseText: string, nextText: string): DiffRow[] {
  const base = splitLines(baseText);
  const next = splitLines(nextText);
  const m = base.length;
  const n = next.length;
  if (m === 0) {
    return next.map((text, index) => ({ kind: 'added', nextLine: index + 1, text }));
  }
  if (n === 0) {
    return base.map((text, index) => ({ kind: 'removed', baseLine: index + 1, text }));
  }
  if ((m + 1) * (n + 1) > MAX_LCS_CELLS) {
    return [
      ...base.map((text, index) => ({ kind: 'removed' as const, baseLine: index + 1, text })),
      ...next.map((text, index) => ({ kind: 'added' as const, nextLine: index + 1, text })),
    ];
  }

  const width = n + 1;
  const table = new Uint32Array((m + 1) * width);
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      const current = i * width + j;
      if (base[i] === next[j]) {
        table[current] = table[(i + 1) * width + (j + 1)] + 1;
      } else {
        table[current] = Math.max(table[(i + 1) * width + j], table[i * width + (j + 1)]);
      }
    }
  }

  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (base[i] === next[j]) {
      rows.push({ kind: 'equal', baseLine: i + 1, nextLine: j + 1, text: base[i] });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j] >= table[i * width + (j + 1)]) {
      rows.push({ kind: 'removed', baseLine: i + 1, text: base[i] });
      i += 1;
    } else {
      rows.push({ kind: 'added', nextLine: j + 1, text: next[j] });
      j += 1;
    }
  }
  while (i < m) {
    rows.push({ kind: 'removed', baseLine: i + 1, text: base[i] });
    i += 1;
  }
  while (j < n) {
    rows.push({ kind: 'added', nextLine: j + 1, text: next[j] });
    j += 1;
  }
  return rows;
}

function dependencyKey(dependency: Dependency): string {
  return `${dependency.kind}|${dependency.name}`;
}

function qualityKey(finding: QualityFinding): string {
  return `${finding.code}|${finding.severity}|${finding.category}|${finding.message}`;
}

export function summarizeAnalysisDiff(
  base: AnalyzeResult | null,
  next: AnalyzeResult,
): AnalysisDiffSummary {
  const baseDependencies = new Map<string, Dependency>();
  for (const dependency of base?.dependencies ?? []) {
    if (!baseDependencies.has(dependencyKey(dependency))) {
      baseDependencies.set(dependencyKey(dependency), dependency);
    }
  }
  const nextDependencies = new Map<string, Dependency>();
  for (const dependency of next.dependencies) {
    if (!nextDependencies.has(dependencyKey(dependency))) {
      nextDependencies.set(dependencyKey(dependency), dependency);
    }
  }
  const dependenciesAdded = [...nextDependencies.entries()]
    .filter(([key]) => !baseDependencies.has(key))
    .map(([, dependency]) => dependency)
    .sort((left, right) => left.name.localeCompare(right.name));
  const dependenciesRemoved = [...baseDependencies.entries()]
    .filter(([key]) => !nextDependencies.has(key))
    .map(([, dependency]) => dependency)
    .sort((left, right) => left.name.localeCompare(right.name));

  const qualityCounts = (findings: QualityFinding[]): Map<string, { finding: QualityFinding; count: number }> => {
    const counts = new Map<string, { finding: QualityFinding; count: number }>();
    for (const finding of findings) {
      const key = qualityKey(finding);
      const existing = counts.get(key);
      counts.set(key, { finding, count: (existing?.count ?? 0) + 1 });
    }
    return counts;
  };
  const baseQuality = qualityCounts(base?.qualityFindings ?? []);
  const nextQuality = qualityCounts(next.qualityFindings);
  const qualityAdded: QualityFinding[] = [];
  const qualityRemoved: QualityFinding[] = [];
  for (const [key, entry] of nextQuality) {
    const delta = entry.count - (baseQuality.get(key)?.count ?? 0);
    for (let i = 0; i < delta; i += 1) qualityAdded.push(entry.finding);
  }
  for (const [key, entry] of baseQuality) {
    const delta = entry.count - (nextQuality.get(key)?.count ?? 0);
    for (let i = 0; i < delta; i += 1) qualityRemoved.push(entry.finding);
  }
  qualityAdded.sort((left, right) => left.line - right.line || left.code.localeCompare(right.code));
  qualityRemoved.sort((left, right) => left.line - right.line || left.code.localeCompare(right.code));

  return {
    dependenciesAdded,
    dependenciesRemoved,
    qualityAdded,
    qualityRemoved,
    diagnosticsDelta: next.diagnostics.length - (base?.diagnostics.length ?? 0),
    nodesDelta: next.nodes.length - (base?.nodes.length ?? 0),
  };
}
