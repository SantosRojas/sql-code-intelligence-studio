import type { AnalyzeResult, DependencyGraphResult } from './types';

interface ExportNode {
  id: string;
  label: string;
  shape?: 'box' | 'diamond' | 'ellipse';
}

interface ExportEdge {
  source: string;
  target: string;
  label?: string;
}

function cleanLabel(value: string | null | undefined): string {
  return (value ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function mermaidLabel(value: string): string {
  return cleanLabel(value).replace(/"/g, "'").replace(/\|/g, '/');
}

function dotLabel(value: string): string {
  return cleanLabel(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

function buildAliases(nodes: ExportNode[]): Map<string, string> {
  const aliases = new Map<string, string>();
  nodes.forEach((node, index) => {
    if (!aliases.has(node.id)) aliases.set(node.id, `n${index}`);
  });
  return aliases;
}

function renderMermaid(direction: 'TD' | 'LR', nodes: ExportNode[], edges: ExportEdge[]): string {
  const aliases = buildAliases(nodes);
  const lines = [`flowchart ${direction}`];
  for (const node of nodes) {
    const alias = aliases.get(node.id);
    if (!alias) continue;
    lines.push(`    ${alias}["${mermaidLabel(node.label)}"]`);
  }
  for (const edge of edges) {
    const source = aliases.get(edge.source);
    const target = aliases.get(edge.target);
    if (!source || !target) continue;
    const label = mermaidLabel(edge.label ?? '');
    lines.push(label ? `    ${source} -->|${label}| ${target}` : `    ${source} --> ${target}`);
  }
  return `${lines.join('\n')}\n`;
}

function renderDot(name: string, nodes: ExportNode[], edges: ExportEdge[]): string {
  const aliases = buildAliases(nodes);
  const lines = [
    `digraph ${name} {`,
    '  rankdir=TB;',
    '  node [shape=box, fontname="Helvetica", fontsize=10];',
    '  edge [fontname="Helvetica", fontsize=9];',
  ];
  for (const node of nodes) {
    const alias = aliases.get(node.id);
    if (!alias) continue;
    const shape = node.shape === 'diamond' ? 'diamond' : node.shape === 'ellipse' ? 'ellipse' : 'box';
    lines.push(`  ${alias} [label="${dotLabel(node.label)}", shape=${shape}];`);
  }
  for (const edge of edges) {
    const source = aliases.get(edge.source);
    const target = aliases.get(edge.target);
    if (!source || !target) continue;
    const label = cleanLabel(edge.label);
    lines.push(label ? `  ${source} -> ${target} [label="${dotLabel(label)}"];` : `  ${source} -> ${target};`);
  }
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

function flowShape(kind: string): ExportNode['shape'] {
  if (kind === 'decision') return 'diamond';
  if (kind === 'terminal') return 'ellipse';
  return 'box';
}

function flowNodes(analysis: AnalyzeResult): ExportNode[] {
  return analysis.nodes.map((node) => ({
    id: node.id,
    label: node.title,
    shape: flowShape(node.kind),
  }));
}

function flowEdges(analysis: AnalyzeResult): ExportEdge[] {
  return analysis.edges.map((edge) => ({
    source: edge.source,
    target: edge.target,
    label: edge.label ?? edge.kind ?? '',
  }));
}

export function flowToMermaid(analysis: AnalyzeResult): string {
  return renderMermaid('TD', flowNodes(analysis), flowEdges(analysis));
}

export function flowToDot(analysis: AnalyzeResult): string {
  return renderDot('sql_flow', flowNodes(analysis), flowEdges(analysis));
}

function dependencyNodes(graph: DependencyGraphResult): ExportNode[] {
  return graph.nodes.map((node) => ({
    id: node.id,
    label: `${node.name} · ${node.status === 'encrypted' ? 'cifrado' : node.kind}`,
    shape: 'box',
  }));
}

function dependencyEdges(graph: DependencyGraphResult): ExportEdge[] {
  return graph.edges.map((edge) => ({
    source: edge.source,
    target: edge.target,
    label: edge.kind === 'metadata' ? 'metadatos' : `${edge.kind} · L${edge.line}`,
  }));
}

export function dependencyGraphToMermaid(graph: DependencyGraphResult): string {
  return renderMermaid('LR', dependencyNodes(graph), dependencyEdges(graph));
}

export function dependencyGraphToDot(graph: DependencyGraphResult): string {
  return renderDot('sql_dependencies', dependencyNodes(graph), dependencyEdges(graph));
}

export function safeFileStem(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 80) : 'diagrama';
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8',
): boolean {
  if (
    typeof document === 'undefined'
    || typeof URL === 'undefined'
    || typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  return true;
}
