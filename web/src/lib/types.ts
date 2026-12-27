export type ObjectKind = 'all' | 'procedure' | 'view' | 'function';

export interface SqlConnection {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  trustServerCertificate: boolean;
}

export interface ConnectionTestResult {
  connected: boolean;
  serverName: string;
  databaseName: string;
  productVersion: string;
}

export interface SqlObjectSummary {
  schemaName: string;
  objectName: string;
  objectType: string;
  typeDescription: string;
  isEncrypted?: boolean;
}

export interface SqlDefinitionMatch extends SqlObjectSummary {
  matchCount: number;
  firstMatchLine: number;
  firstMatchColumn: number;
  snippet: string;
}

export interface SqlObjectDefinition extends SqlObjectSummary {
  definition: string;
  modifyDate?: string | null;
  isLocal?: boolean;
}

export interface ParseDiagnostic {
  message: string;
  line: number;
  column: number;
  number: number;
}

export interface FlowNodeData {
  id: string;
  kind: string;
  title: string;
  lineStart: number;
  lineEnd: number;
  snippet: string;
  isSynthetic?: boolean;
}

export interface FlowEdgeData {
  id: string;
  source: string;
  target: string;
  label?: string | null;
  kind?: 'normal' | 'branch' | 'loop' | 'exception' | 'terminal' | string;
}

export interface Dependency {
  name: string;
  kind: string;
  line: number;
  schemaName?: string | null;
  objectName?: string | null;
  databaseName?: string | null;
  serverName?: string | null;
}

export interface LineageNode {
  id: string;
  name: string;
  kind: string;
  line: number;
}

export interface LineageEdge {
  id: string;
  source: string;
  target: string;
  operation: string;
  line: number;
  confidence: string;
}

export interface DataLineage {
  nodes: LineageNode[];
  edges: LineageEdge[];
  notes: string[];
  isComplete: boolean;
}

export interface DependencyGraphNode {
  id: string;
  name: string;
  schemaName?: string | null;
  objectName: string;
  objectType?: string | null;
  kind: string;
  depth: number;
  status: 'root' | 'resolved' | 'leaf' | 'unresolved' | 'external' | 'encrypted' | string;
}

export interface DependencyGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
  line: number;
}

export interface DependencyGraphResult {
  rootId: string;
  nodes: DependencyGraphNode[];
  edges: DependencyGraphEdge[];
  maxDepth: number;
  truncated: boolean;
  isPartial?: boolean;
  notes: string[];
}

export interface QualityFinding {
  code: string;
  severity: 'warning' | 'info' | string;
  category: string;
  message: string;
  line: number;
  column: number;
}

export interface AnalyzeResult {
  isValid: boolean;
  parserVersion: string;
  diagnostics: ParseDiagnostic[];
  nodes: FlowNodeData[];
  edges: FlowEdgeData[];
  dependencies: Dependency[];
  notes: string[];
  isFlowComplete: boolean;
  lineage: DataLineage;
  qualityFindings: QualityFinding[];
}

export interface ApiErrorPayload {
  code?: string;
  message?: string;
  error?: string;
}
