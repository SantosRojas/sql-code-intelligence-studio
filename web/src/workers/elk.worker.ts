/// <reference lib="webworker" />
import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkNode } from 'elkjs/lib/elk-api.js';

interface ElkWorkerRequest {
  id: number;
  graph: ElkNode;
}

const elk = new ELK();

self.onmessage = (event: MessageEvent<ElkWorkerRequest>) => {
  const { id, graph } = event.data;
  elk.layout(graph)
    .then((layout) => {
      self.postMessage({ id, layout });
    })
    .catch((error: unknown) => {
      self.postMessage({ id, error: error instanceof Error ? error.message : 'ELK layout failed' });
    });
};
