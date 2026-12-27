import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ElkNode } from 'elkjs/lib/elk-api.js';

const layoutWithElk = vi.fn();
vi.mock('../lib/elkLayout', () => ({
  layoutWithElk: (graph: ElkNode) => layoutWithElk(graph),
}));

import { useElkLayout } from './useElkLayout';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const graph: ElkNode = { id: 'root', children: [{ id: 'a', width: 10, height: 10 }] };

describe('useElkLayout', () => {
  beforeEach(() => {
    layoutWithElk.mockReset();
  });

  it('stays idle for a null or childless graph', () => {
    const { result, rerender } = renderHook(({ value }) => useElkLayout(value), {
      initialProps: { value: null as ElkNode | null },
    });
    expect(result.current.layouting).toBe(false);
    expect(result.current.layoutError).toBe(false);
    expect(result.current.positions.size).toBe(0);
    expect(layoutWithElk).not.toHaveBeenCalled();

    rerender({ value: { id: 'empty', children: [] } });
    expect(result.current.layouting).toBe(false);
    expect(layoutWithElk).not.toHaveBeenCalled();
  });

  it('exposes positions when the layout resolves and ignores incomplete children', async () => {
    const pending = deferred<ElkNode>();
    layoutWithElk.mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useElkLayout(graph));

    expect(result.current.layouting).toBe(true);
    await act(async () => {
      pending.resolve({
        id: 'root',
        children: [
          { id: 'a', x: 12, y: 34 },
          { id: 'incomplete', x: 1 },
        ],
      });
    });

    expect(result.current.layouting).toBe(false);
    expect(result.current.layoutError).toBe(false);
    expect(result.current.positions.get('a')).toEqual({ x: 12, y: 34 });
    expect(result.current.positions.has('incomplete')).toBe(false);
  });

  it('reports a layout error when ELK rejects', async () => {
    const pending = deferred<ElkNode>();
    layoutWithElk.mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useElkLayout(graph));

    await act(async () => {
      pending.reject(new Error('layout failed'));
      await Promise.resolve();
    });

    expect(result.current.layouting).toBe(false);
    expect(result.current.layoutError).toBe(true);
    expect(result.current.positions.size).toBe(0);
  });

  it('discards stale layouts after the graph changes or the component unmounts', async () => {
    const first = deferred<ElkNode>();
    const second = deferred<ElkNode>();
    layoutWithElk
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const otherGraph: ElkNode = { id: 'root', children: [{ id: 'b', width: 10, height: 10 }] };

    const { result, rerender, unmount } = renderHook(({ value }) => useElkLayout(value), {
      initialProps: { value: graph },
    });
    rerender({ value: otherGraph });

    await act(async () => {
      first.resolve({ id: 'root', children: [{ id: 'a', x: 1, y: 2 }] });
      await Promise.resolve();
    });
    // The stale layout must not overwrite the pending state of the new graph.
    expect(result.current.positions.size).toBe(0);
    expect(result.current.layouting).toBe(true);

    await act(async () => {
      second.resolve({ id: 'root', children: [{ id: 'b', x: 5, y: 6 }] });
      await Promise.resolve();
    });
    expect(result.current.positions.get('b')).toEqual({ x: 5, y: 6 });

    const third = deferred<ElkNode>();
    layoutWithElk.mockReturnValueOnce(third.promise);
    rerender({ value: graph });
    unmount();
    await act(async () => {
      third.resolve({ id: 'root', children: [{ id: 'a', x: 9, y: 9 }] });
      await Promise.resolve();
    });
    expect(layoutWithElk).toHaveBeenCalledTimes(3);
  });
});
