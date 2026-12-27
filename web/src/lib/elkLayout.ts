import type { ElkNode } from 'elkjs/lib/elk-api.js';

export type { ElkNode };

export interface ElkWorkerLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  addEventListener(type: 'error', listener: (event: Event) => void): void;
  terminate(): void;
}

interface PendingRequest {
  resolve: (layout: ElkNode) => void;
  reject: (error: Error) => void;
}

interface ElkWorkerRequest {
  id: number;
  graph: ElkNode;
}

interface ElkWorkerResponse {
  id: number;
  layout?: ElkNode;
  error?: string;
}

export interface ElkLayoutClient {
  layout(graph: ElkNode): Promise<ElkNode>;
  dispose(): void;
}

/**
 * Runs ELK graph layout in a dedicated worker so large diagrams do not block the UI thread.
 * Requests are correlated by id; a repeated or stale request is simply ignored by the caller.
 */
export function createElkLayoutClient(createWorker: () => ElkWorkerLike): ElkLayoutClient {
  let worker: ElkWorkerLike | null = null;
  let nextId = 1;
  const pending = new Map<number, PendingRequest>();

  const failAll = (error: Error) => {
    for (const request of pending.values()) {
      request.reject(error);
    }
    pending.clear();
    worker?.terminate();
    worker = null;
  };

  const ensureWorker = (): ElkWorkerLike => {
    if (worker) return worker;
    const created = createWorker();
    created.addEventListener('message', (event: MessageEvent<ElkWorkerResponse>) => {
      const response = event.data;
      const request = pending.get(response.id);
      if (!request) return;
      pending.delete(response.id);
      if (response.error || !response.layout) {
        request.reject(new Error(response.error ?? 'ELK layout failed'));
        return;
      }
      request.resolve(response.layout);
    });
    created.addEventListener('error', () => {
      failAll(new Error('ELK worker failed'));
    });
    worker = created;
    return created;
  };

  return {
    layout(graph) {
      return new Promise<ElkNode>((resolve, reject) => {
        const id = nextId;
        nextId += 1;
        pending.set(id, { resolve, reject });
        try {
          const request: ElkWorkerRequest = { id, graph };
          ensureWorker().postMessage(request);
        } catch (error) {
          pending.delete(id);
          reject(error instanceof Error ? error : new Error('ELK worker failed'));
        }
      });
    },
    dispose() {
      failAll(new Error('ELK layout client disposed'));
    },
  };
}

let sharedClient: ElkLayoutClient | null = null;

function createDefaultWorker(): ElkWorkerLike {
  return new Worker(new URL('../workers/elk.worker.ts', import.meta.url), { type: 'module' });
}

export function layoutWithElk(graph: ElkNode): Promise<ElkNode> {
  if (!sharedClient) {
    sharedClient = createElkLayoutClient(createDefaultWorker);
  }
  return sharedClient.layout(graph);
}
