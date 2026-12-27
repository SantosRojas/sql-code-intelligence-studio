import { describe, expect, it, vi } from 'vitest';
import type { ElkNode } from 'elkjs/lib/elk-api.js';
import { createElkLayoutClient, type ElkWorkerLike } from './elkLayout';

class FakeWorker implements ElkWorkerLike {
  posted: unknown[] = [];
  terminated = false;
  private messageListeners: Array<(event: MessageEvent) => void> = [];
  private errorListeners: Array<(event: Event) => void> = [];
  failPost = false;

  postMessage(message: unknown) {
    if (this.failPost) throw new Error('post failed');
    this.posted.push(message);
  }

  addEventListener(type: 'message' | 'error', listener: (event: never) => void) {
    if (type === 'message') this.messageListeners.push(listener as (event: MessageEvent) => void);
    else this.errorListeners.push(listener as (event: Event) => void);
  }

  terminate() {
    this.terminated = true;
  }

  emitMessage(data: unknown) {
    for (const listener of this.messageListeners) listener({ data } as MessageEvent);
  }

  emitError() {
    for (const listener of this.errorListeners) listener(new Event('error'));
  }
}

const graph: ElkNode = { id: 'root', children: [{ id: 'a', width: 10, height: 10 }] };

describe('createElkLayoutClient', () => {
  it('correlates responses by request id and reuses the worker', async () => {
    const worker = new FakeWorker();
    const factory = vi.fn(() => worker);
    const client = createElkLayoutClient(factory);

    const first = client.layout(graph);
    const second = client.layout({ id: 'other' });
    expect(factory).toHaveBeenCalledTimes(1);
    expect(worker.posted).toHaveLength(2);

    worker.emitMessage({ id: 2, layout: { id: 'other-layout' } });
    worker.emitMessage({ id: 1, layout: { id: 'first-layout' } });

    await expect(first).resolves.toEqual({ id: 'first-layout' });
    await expect(second).resolves.toEqual({ id: 'other-layout' });
  });

  it('ignores unknown responses and rejects error or layout-less responses', async () => {
    const worker = new FakeWorker();
    const client = createElkLayoutClient(() => worker);
    worker.emitMessage({ id: 999, layout: graph });

    const failed = client.layout(graph);
    worker.emitMessage({ id: 1, error: 'boom' });
    await expect(failed).rejects.toThrow('boom');

    const missing = client.layout(graph);
    worker.emitMessage({ id: 2 });
    await expect(missing).rejects.toThrow('ELK layout failed');
  });

  it('rejects pending requests when the worker errors and recreates it next time', async () => {
    const firstWorker = new FakeWorker();
    const secondWorker = new FakeWorker();
    const factory = vi.fn()
      .mockReturnValueOnce(firstWorker)
      .mockReturnValueOnce(secondWorker);
    const client = createElkLayoutClient(factory);

    const pending = client.layout(graph);
    firstWorker.emitError();
    await expect(pending).rejects.toThrow('ELK worker failed');
    expect(firstWorker.terminated).toBe(true);

    const retried = client.layout(graph);
    expect(factory).toHaveBeenCalledTimes(2);
    secondWorker.emitMessage({ id: 2, layout: { id: 'ok' } });
    await expect(retried).resolves.toEqual({ id: 'ok' });
  });

  it('rejects and stops tracking a request when postMessage throws', async () => {
    const worker = new FakeWorker();
    worker.failPost = true;
    const client = createElkLayoutClient(() => worker);

    await expect(client.layout(graph)).rejects.toThrow('post failed');
    worker.failPost = false;
    const retry = client.layout(graph);
    const request = worker.posted.at(-1) as { id: number };
    worker.emitMessage({ id: request.id, layout: { id: 'recovered' } });
    await expect(retry).resolves.toEqual({ id: 'recovered' });
  });

  it('rejects pending work on dispose', async () => {
    const worker = new FakeWorker();
    const client = createElkLayoutClient(() => worker);

    const pending = client.layout(graph);
    client.dispose();
    await expect(pending).rejects.toThrow('disposed');
    expect(worker.terminated).toBe(true);
  });
});
