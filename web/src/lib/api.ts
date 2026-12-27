import type {
  AnalyzeResult,
  ConnectionTestResult,
  DependencyGraphResult,
  ObjectKind,
  SqlConnection,
  SqlDefinitionMatch,
  SqlObjectDefinition,
  SqlObjectSummary,
} from './types';

const TOKEN_KEY = 'sql-intelligence.access-token';

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
export const ANALYZE_TIMEOUT_MS = 60_000;
export const DEPENDENCY_GRAPH_TIMEOUT_MS = 105_000;

export interface ApiErrorOptions {
  message: string;
  status: number;
  code: string;
  requestId?: string;
  isAborted?: boolean;
  isTimeout?: boolean;
  isUnauthorized?: boolean;
  cause?: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly isAborted: boolean;
  readonly isTimeout: boolean;
  readonly isUnauthorized: boolean;

  constructor(options: ApiErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.requestId = options.requestId;
    this.isAborted = options.isAborted ?? false;
    this.isTimeout = options.isTimeout ?? false;
    this.isUnauthorized = options.isUnauthorized ?? false;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export type UnauthorizedListener = (error: ApiError) => void;

const unauthorizedListeners = new Set<UnauthorizedListener>();

export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function notifyUnauthorized(error: ApiError): void {
  for (const listener of unauthorizedListeners) {
    listener(error);
  }
}

export function getAccessToken(): string {
  return sessionStorage.getItem(TOKEN_KEY) ?? '';
}

export function setAccessToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearAccessToken(): void {
  sessionStorage.removeItem(TOKEN_KEY);
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
}

interface ParsedErrorBody {
  code?: string;
  message?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function extractErrorBody(payload: unknown): ParsedErrorBody {
  if (!isRecord(payload)) return {};
  const code = typeof payload.code === 'string' && payload.code.trim().length > 0
    ? payload.code.trim()
    : undefined;
  const message = typeof payload.message === 'string' && payload.message.trim().length > 0
    ? payload.message.trim()
    : typeof payload.error === 'string' && payload.error.trim().length > 0
      ? payload.error.trim()
      : undefined;
  return { code, message };
}

function defaultStatusMessage(status: number): string {
  if (status === 401) {
    return 'Tu sesión expiró o el token de acceso ya no es válido.';
  }
  if (status === 408 || status === 504) {
    return 'El servidor tardó demasiado en responder. Intenta nuevamente.';
  }
  if (status === 429) {
    return 'Demasiadas solicitudes en poco tiempo. Espera unos segundos e intenta nuevamente.';
  }
  return `Error del servidor (HTTP ${status}).`;
}

function readRequestId(headers: Headers | undefined): string | undefined {
  const value = headers?.get('X-Request-Id')?.trim();
  return value && value.length > 0 ? value : undefined;
}

function isAbortLikeError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError')
    || (error instanceof Error && error.name === 'AbortError')
  );
}

function toTransportOrAbortError(
  error: unknown,
  timedOut: boolean,
  externallyAborted: boolean,
  fallback: { status: number; code: string; message: string; requestId?: string },
): ApiError {
  if (timedOut) {
    return new ApiError({
      message: 'La solicitud excedió el tiempo máximo de espera. Intenta nuevamente.',
      status: 0,
      code: 'TIMEOUT',
      requestId: fallback.requestId,
      isTimeout: true,
      cause: error,
    });
  }
  if (externallyAborted || isAbortLikeError(error)) {
    return new ApiError({
      message: 'La operación fue cancelada.',
      status: 0,
      code: 'ABORTED',
      requestId: fallback.requestId,
      isAborted: true,
      cause: error,
    });
  }
  return new ApiError({
    message: fallback.message,
    status: fallback.status,
    code: fallback.code,
    requestId: fallback.requestId,
    cause: error,
  });
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, signal: externalSignal, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = options;
  const method = options.method ?? (body === undefined ? 'GET' : 'POST');

  if (externalSignal?.aborted) {
    throw new ApiError({
      message: 'La operación fue cancelada.',
      status: 0,
      code: 'ABORTED',
      isAborted: true,
    });
  }

  const controller = new AbortController();
  let timedOut = false;
  let externallyAborted = false;

  const onExternalAbort = () => {
    externallyAborted = true;
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = timeoutMs > 0
    ? globalThis.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : undefined;

  try {
    let response: Response;
    try {
      response = await fetch(`/api${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${getAccessToken()}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error: unknown) {
      throw toTransportOrAbortError(error, timedOut, externallyAborted, {
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'No se pudo conectar con el servidor. Verifica tu conexión e intenta nuevamente.',
      });
    }

    const requestId = readRequestId(response.headers);

    if (!response.ok) {
      let parsed: ParsedErrorBody = {};
      try {
        parsed = extractErrorBody(await response.json());
      } catch {
        // Keep the fallback status message when the server did not return valid JSON.
      }
      const isUnauthorized = response.status === 401;
      const isTimeout = response.status === 408 || response.status === 504;
      const apiError = new ApiError({
        message: parsed.message ?? defaultStatusMessage(response.status),
        status: response.status,
        code: parsed.code ?? (isUnauthorized ? 'UNAUTHORIZED' : `HTTP_${response.status}`),
        requestId,
        isTimeout,
        isUnauthorized,
      });

      if (isUnauthorized) {
        clearAccessToken();
        notifyUnauthorized(apiError);
      }

      throw apiError;
    }

    try {
      return (await response.json()) as T;
    } catch (error: unknown) {
      throw toTransportOrAbortError(error, timedOut, externallyAborted, {
        status: response.status,
        code: 'INVALID_RESPONSE',
        message: 'La respuesta del servidor no tiene un formato JSON válido.',
        requestId,
      });
    }
  } finally {
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
    }
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function checkAccess(signal?: AbortSignal): Promise<void> {
  await request<{ authenticated: boolean }>('/auth/check', { signal });
}

export async function getAllowedHosts(signal?: AbortSignal): Promise<string[]> {
  const response = await request<{ hosts: string[] }>('/sql/allowed-hosts', { signal });
  return response.hosts;
}

export function testConnection(
  connection: SqlConnection,
  signal?: AbortSignal,
): Promise<ConnectionTestResult> {
  return request('/sql/test', { body: connection, signal });
}

export async function searchObjects(
  connection: SqlConnection,
  search: string,
  objectType: ObjectKind,
  signal?: AbortSignal,
): Promise<SqlObjectSummary[]> {
  const response = await request<{ items: SqlObjectSummary[] }>('/sql/objects', {
    body: {
      ...connection,
      search,
      objectType,
      take: 150,
    },
    signal,
  });
  return response.items;
}

export async function searchDefinitions(
  connection: SqlConnection,
  query: string,
  objectType: ObjectKind,
  signal?: AbortSignal,
): Promise<SqlDefinitionMatch[]> {
  const response = await request<{ items: SqlDefinitionMatch[] }>('/sql/definitions', {
    body: {
      ...connection,
      query,
      objectType,
      take: 50,
    },
    signal,
  });
  return response.items;
}

export function getObject(
  connection: SqlConnection,
  schemaName: string,
  objectName: string,
  signal?: AbortSignal,
): Promise<SqlObjectDefinition> {
  return request('/sql/object', {
    body: { ...connection, schemaName, objectName },
    signal,
  });
}

export function analyzeSql(
  sql: string,
  compatibilityLevel: number,
  signal?: AbortSignal,
): Promise<AnalyzeResult> {
  return request('/analyze', {
    body: { sql, compatibilityLevel },
    timeoutMs: ANALYZE_TIMEOUT_MS,
    signal,
  });
}

export function analyzeImpact(
  connection: SqlConnection,
  schemaName: string,
  objectName: string,
  maxDepth = 3,
  maxNodes = 60,
  signal?: AbortSignal,
): Promise<DependencyGraphResult> {
  return request('/sql/impact', {
    body: {
      ...connection,
      schemaName,
      objectName,
      maxDepth,
      maxNodes,
    },
    timeoutMs: DEPENDENCY_GRAPH_TIMEOUT_MS,
    signal,
  });
}

export function exploreDependencyGraph(
  connection: SqlConnection,
  schemaName: string,
  objectName: string,
  maxDepth = 3,
  maxNodes = 60,
  compatibilityLevel = 100,
  signal?: AbortSignal,
): Promise<DependencyGraphResult> {
  return request('/sql/dependency-graph', {
    body: {
      ...connection,
      schemaName,
      objectName,
      maxDepth,
      maxNodes,
      compatibilityLevel,
    },
    timeoutMs: DEPENDENCY_GRAPH_TIMEOUT_MS,
    signal,
  });
}
