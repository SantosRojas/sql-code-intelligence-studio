import type {
  AnalyzeResult,
  ConnectionTestResult,
  DependencyGraphResult,
  ObjectKind,
  SqlConnection,
  SqlObjectDefinition,
  SqlObjectSummary,
} from './types';

const TOKEN_KEY = 'sql-intelligence.access-token';

export function getAccessToken(): string {
  return sessionStorage.getItem(TOKEN_KEY) ?? '';
}

export function setAccessToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearAccessToken(): void {
  sessionStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${getAccessToken()}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (!response.ok) {
    let message = `Error HTTP ${response.status}`;
    try {
      const payload = (await response.json()) as { message?: string; error?: string };
      message = payload.message ?? payload.error ?? message;
    } catch {
      // Keep the HTTP status message when the server did not return JSON.
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

export async function checkAccess(): Promise<void> {
  await request<{ authenticated: boolean }>('/auth/check');
}

export function testConnection(connection: SqlConnection): Promise<ConnectionTestResult> {
  return request('/sql/test', connection);
}

export async function searchObjects(
  connection: SqlConnection,
  search: string,
  objectType: ObjectKind,
): Promise<SqlObjectSummary[]> {
  const response = await request<{ items: SqlObjectSummary[] }>('/sql/objects', {
    ...connection,
    search,
    objectType,
    take: 150,
  });
  return response.items;
}

export function getObject(
  connection: SqlConnection,
  schemaName: string,
  objectName: string,
): Promise<SqlObjectDefinition> {
  return request('/sql/object', { ...connection, schemaName, objectName });
}

export function analyzeSql(sql: string, compatibilityLevel: number): Promise<AnalyzeResult> {
  return request('/analyze', { sql, compatibilityLevel });
}


export function exploreDependencyGraph(
  connection: SqlConnection,
  schemaName: string,
  objectName: string,
  maxDepth = 3,
  maxNodes = 60,
  compatibilityLevel = 100,
): Promise<DependencyGraphResult> {
  return request('/sql/dependency-graph', {
    ...connection,
    schemaName,
    objectName,
    maxDepth,
    maxNodes,
    compatibilityLevel,
  });
}
