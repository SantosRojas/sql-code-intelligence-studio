import { useEffect, useRef, useState } from 'react';
import type { ElkNode, ElkPoint } from 'elkjs/lib/elk-api.js';
import { layoutWithElk } from '../lib/elkLayout';

export interface ElkLayoutResult {
  positions: Map<string, ElkPoint>;
  layouting: boolean;
  layoutError: boolean;
}

const EMPTY_POSITIONS = new Map<string, ElkPoint>();

/**
 * Computes ELK node positions off the main thread for a memoized graph.
 * Stale layouts are discarded when the graph changes or the component unmounts.
 */
export function useElkLayout(graph: ElkNode | null): ElkLayoutResult {
  const [positions, setPositions] = useState<Map<string, ElkPoint>>(EMPTY_POSITIONS);
  const [layouting, setLayouting] = useState(false);
  const [layoutError, setLayoutError] = useState(false);
  const latestRequest = useRef(0);

  useEffect(() => {
    latestRequest.current += 1;
    const requestId = latestRequest.current;
    if (!graph || !graph.children || graph.children.length === 0) {
      setPositions(EMPTY_POSITIONS);
      setLayouting(false);
      setLayoutError(false);
      return;
    }

    setPositions(EMPTY_POSITIONS);
    setLayouting(true);
    setLayoutError(false);
    layoutWithElk(graph)
      .then((layout) => {
        if (requestId !== latestRequest.current) return;
        const next = new Map<string, ElkPoint>();
        for (const child of layout.children ?? []) {
          if (typeof child.x === 'number' && typeof child.y === 'number') {
            next.set(child.id, { x: child.x, y: child.y });
          }
        }
        setPositions(next);
        setLayouting(false);
      })
      .catch(() => {
        if (requestId !== latestRequest.current) return;
        setLayoutError(true);
        setLayouting(false);
      });

    return () => {
      latestRequest.current += 1;
    };
  }, [graph]);

  return { positions, layouting, layoutError };
}
