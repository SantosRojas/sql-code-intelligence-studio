import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANALYZE_TIMEOUT_MS,
  ApiError,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEPENDENCY_GRAPH_TIMEOUT_MS,
  analyzeImpact,
  analyzeSql,
  checkAccess,
  clearAccessToken,
  exploreDependencyGraph,
  getAccessToken,
  getAllowedHosts,
  getObject,
  isApiError,
  onUnauthorized,
  request,
  searchDefinitions,
  searchObjects,
  setAccessToken,
  testConnection,
} from './api';
import type { SqlConnection } from './types';

const sampleConnection: SqlConnection = {
  host: '127.0.0.1',
  port: 1433,
  database: 'Ventas',
  username: 'reader',
  password: 'secret',
  trustServerCertificate: false,
};

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}

function textResponse(
  body: string,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(body, {
    status: init.status ?? 500,
    headers: {
      'Content-Type': 'text/plain',
      ...init.headers,
    },
  });
}

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  sessionStorage.clear();
  fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('api client', () => {
  it('stores, reads, and clears the access token in sessionStorage', () => {
    expect(getAccessToken()).toBe('');
    setAccessToken('my-secret-token');
    expect(getAccessToken()).toBe('my-secret-token');
    clearAccessToken();
    expect(getAccessToken()).toBe('');
  });

  it('sends authenticated GET and POST requests and returns parsed payloads', async () => {
    setAccessToken('tok-123');
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ authenticated: true }))
      .mockResolvedValueOnce(jsonResponse({ connected: true, serverName: 'SRV', databaseName: 'Ventas', productVersion: '15.0' }))
      .mockResolvedValueOnce(jsonResponse({ items: [{ schemaName: 'dbo', objectName: 'sp_Test', objectType: 'P', typeDescription: 'SQL_STORED_PROCEDURE' }] }))
      .mockResolvedValueOnce(jsonResponse({ items: [{ schemaName: 'dbo', objectName: 'sp_Test', objectType: 'P', typeDescription: 'SQL_STORED_PROCEDURE', matchCount: 2, firstMatchLine: 5, firstMatchColumn: 9, snippet: 'SELECT * FROM OPENJSON(@json)' }] }))
      .mockResolvedValueOnce(jsonResponse({ schemaName: 'dbo', objectName: 'sp_Test', objectType: 'P', typeDescription: 'SQL_STORED_PROCEDURE', definition: 'SELECT 1' }))
      .mockResolvedValueOnce(jsonResponse({ isValid: true, parserVersion: '150', diagnostics: [], nodes: [], edges: [], dependencies: [], notes: [], isFlowComplete: true, lineage: { nodes: [], edges: [], notes: [], isComplete: true } }));

    await checkAccess();
    const connResult = await testConnection(sampleConnection);
    const items = await searchObjects(sampleConnection, 'sp_', 'procedure');
    const definitionMatches = await searchDefinitions(sampleConnection, 'OPENJSON', 'all');
    const obj = await getObject(sampleConnection, 'dbo', 'sp_Test');
    const analysis = await analyzeSql('SELECT 1', 150);

    expect(connResult.connected).toBe(true);
    expect(items).toHaveLength(1);
    expect(definitionMatches[0].firstMatchLine).toBe(5);
    expect(definitionMatches[0].matchCount).toBe(2);
    expect(obj.definition).toBe('SELECT 1');
    expect(analysis.isValid).toBe(true);

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/auth/check',
      expect.objectContaining({
        method: 'GET',
        headers: { Authorization: 'Bearer tok-123' },
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/sql/test',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer tok-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(sampleConnection),
      }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      '/api/sql/definitions',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ ...sampleConnection, query: 'OPENJSON', objectType: 'all', take: 50 }),
      }),
    );
  });

  it('requests reverse impact analysis with bounded depth and node limits', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      rootId: 'object:dbo.sp_base',
      nodes: [],
      edges: [],
      maxDepth: 2,
      truncated: false,
      notes: [],
    }));

    const graph = await analyzeImpact(sampleConnection, 'dbo', 'sp_Base', 2, 40);

    expect(graph.rootId).toBe('object:dbo.sp_base');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/sql/impact',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          ...sampleConnection,
          schemaName: 'dbo',
          objectName: 'sp_Base',
          maxDepth: 2,
          maxNodes: 40,
        }),
      }),
    );
  });

  it('loads configured allowed hosts from the protected endpoint', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ hosts: ['sql01.internal', '172.0.1.156:1433'] }));

    await expect(getAllowedHosts()).resolves.toEqual(['sql01.internal', '172.0.1.156:1433']);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/sql/allowed-hosts',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('parses structured backend JSON errors and captures X-Request-Id', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { code: 'INVALID_SQL', message: 'La consulta SQL está vacía.' },
        { status: 400, headers: { 'X-Request-Id': 'req-abc-123' } },
      ),
    );

    let caught: unknown;
    try {
      await analyzeSql('', 100);
    } catch (error) {
      caught = error;
    }

    expect(isApiError(caught)).toBe(true);
    if (!isApiError(caught)) throw new Error('Expected ApiError');
    expect(caught.status).toBe(400);
    expect(caught.code).toBe('INVALID_SQL');
    expect(caught.message).toBe('La consulta SQL está vacía.');
    expect(caught.requestId).toBe('req-abc-123');
    expect(caught.isAborted).toBe(false);
    expect(caught.isTimeout).toBe(false);
    expect(caught.isUnauthorized).toBe(false);
  });

  it('falls back to error field or default Spanish messages for JSON and non-JSON HTTP errors', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: 'Host no permitido' }, { status: 403 }))
      .mockResolvedValueOnce(textResponse('<html>Bad Gateway</html>', { status: 502, headers: { 'X-Request-Id': '   ' } }))
      .mockResolvedValueOnce(textResponse('Gateway Timeout', { status: 504 }))
      .mockResolvedValueOnce(jsonResponse('unexpected-string-payload', { status: 429 }));

    await expect(request('/a')).rejects.toMatchObject({
      status: 403,
      code: 'HTTP_403',
      message: 'Host no permitido',
      requestId: undefined,
    });

    await expect(request('/b')).rejects.toMatchObject({
      status: 502,
      code: 'HTTP_502',
      message: 'Error del servidor (HTTP 502).',
      requestId: undefined,
    });

    await expect(request('/c')).rejects.toMatchObject({
      status: 504,
      code: 'HTTP_504',
      isTimeout: true,
      message: 'El servidor tardó demasiado en responder. Intenta nuevamente.',
    });

    await expect(request('/d')).rejects.toMatchObject({
      status: 429,
      code: 'HTTP_429',
      message: 'Demasiadas solicitudes en poco tiempo. Espera unos segundos e intenta nuevamente.',
    });
  });

  it('throws INVALID_RESPONSE when a 200 response contains invalid JSON', async () => {
    fetchMock.mockResolvedValueOnce(textResponse('not-json', { status: 200, headers: { 'X-Request-Id': 'req-bad-json' } }));

    await expect(request('/broken')).rejects.toMatchObject({
      name: 'ApiError',
      status: 200,
      code: 'INVALID_RESPONSE',
      requestId: 'req-bad-json',
      message: 'La respuesta del servidor no tiene un formato JSON válido.',
    });
  });

  it('maps network failures to NETWORK_ERROR with a clear Spanish message', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    let caught: unknown;
    try {
      await checkAccess();
    } catch (error) {
      caught = error;
    }

    expect(isApiError(caught)).toBe(true);
    if (!isApiError(caught)) throw new Error('Expected ApiError');
    expect(caught.status).toBe(0);
    expect(caught.code).toBe('NETWORK_ERROR');
    expect(caught.isAborted).toBe(false);
    expect(caught.isTimeout).toBe(false);
    expect(caught.message).toContain('No se pudo conectar con el servidor');
  });

  it('aborts and throws TIMEOUT when the request exceeds timeoutMs', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      });
    }));

    const promise = request('/slow', { timeoutMs: 250 });
    const assertion = expect(promise).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      code: 'TIMEOUT',
      isTimeout: true,
      isAborted: false,
      message: 'La solicitud excedió el tiempo máximo de espera. Intenta nuevamente.',
    });

    await vi.advanceTimersByTimeAsync(250);
    await assertion;
  });

  it('uses a 105s timeout for exploreDependencyGraph so it does not cut before the 90s backend limit', async () => {
    vi.useFakeTimers();
    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(ANALYZE_TIMEOUT_MS).toBe(60_000);
    expect(DEPENDENCY_GRAPH_TIMEOUT_MS).toBe(105_000);

    let aborted = false;
    fetchMock.mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
        reject(new DOMException('Aborted', 'AbortError'));
      });
    }));

    const promise = exploreDependencyGraph(sampleConnection, 'dbo', 'sp_Slow');
    const assertion = expect(promise).rejects.toMatchObject({
      code: 'TIMEOUT',
      isTimeout: true,
    });

    await vi.advanceTimersByTimeAsync(90_000);
    expect(aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(aborted).toBe(true);
    await assertion;
  });

  it('rejects immediately without calling fetch when an external signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(analyzeSql('SELECT 1', 100, controller.signal)).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      code: 'ABORTED',
      isAborted: true,
      isTimeout: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('aborts an in-flight request when the external AbortSignal fires', async () => {
    const external = new AbortController();
    fetchMock.mockImplementationOnce((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('Aborted by user', 'AbortError'));
      });
    }));

    const promise = exploreDependencyGraph(sampleConnection, 'dbo', 'sp_Big', 3, 60, 100, external.signal);
    external.abort();

    await expect(promise).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      code: 'ABORTED',
      isAborted: true,
      isTimeout: false,
      message: 'La operación fue cancelada.',
    });
  });

  it('supports disabling client timeout with timeoutMs <= 0 and handles bare AbortError', async () => {
    const abortError = new Error('aborted');
    abortError.name = 'AbortError';
    fetchMock.mockRejectedValueOnce(abortError);

    await expect(request('/custom', { timeoutMs: 0 })).rejects.toMatchObject({
      code: 'ABORTED',
      isAborted: true,
      isTimeout: false,
    });
  });

  it('clears the access token and notifies unauthorized listeners on HTTP 401', async () => {
    setAccessToken('expired-token');
    const listener = vi.fn();
    const unsubscribe = onUnauthorized(listener);

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { code: 'UNAUTHORIZED', message: 'Token inválido.' },
        { status: 401, headers: { 'X-Request-Id': 'req-401' } },
      ),
    );

    await expect(checkAccess()).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      isUnauthorized: true,
      requestId: 'req-401',
      message: 'Token inválido.',
    });

    expect(getAccessToken()).toBe('');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toBeInstanceOf(ApiError);

    unsubscribe();

    fetchMock.mockResolvedValueOnce(textResponse('Unauthorized', { status: 401 }));
    await expect(checkAccess()).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      isUnauthorized: true,
      message: 'Tu sesión expiró o el token de acceso ya no es válido.',
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('distinguishes ApiError from other errors via isApiError', () => {
    const apiErr = new ApiError({ message: 'fail', status: 500, code: 'INTERNAL' });
    expect(isApiError(apiErr)).toBe(true);
    expect(isApiError(new Error('plain'))).toBe(false);
    expect(isApiError(null)).toBe(false);
  });
});
