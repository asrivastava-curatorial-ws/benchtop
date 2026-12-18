/** Talks to the rhino3dm worker (rhino.worker.ts) for .3dm files. */
import type { RhinoItem, RhinoLayer } from './rhino-io';

export type { RhinoItem, RhinoLayer } from './rhino-io';

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function call<T>(op: 'read' | 'write', args: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  if (!worker) {
    const w = new Worker(new URL('./rhino.worker.ts', import.meta.url), { type: 'module', name: 'benchtop-rhino3dm' });
    w.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const job = waiting.get(event.data.id);
      if (!job) return;
      waiting.delete(event.data.id);
      if (event.data.ok) job.resolve(event.data.result);
      else job.reject(new Error(event.data.error ?? 'rhino3dm failed.'));
    };
    w.onerror = (event) => {
      for (const job of waiting.values()) job.reject(new Error(`rhino3dm stopped: ${event.message || 'it could not be loaded'}.`));
      waiting.clear();
      worker = null;
    };
    worker = w;
  }
  const id = next++;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    (worker as Worker).postMessage({ id, op, args }, transfer);
  });
}

export const read3dm = (bytes: ArrayBuffer): Promise<{ items: RhinoItem[]; layers: RhinoLayer[] }> => call('read', { bytes }, [bytes]);
export const write3dm = (items: RhinoItem[], layers: RhinoLayer[]): Promise<ArrayBuffer> => call('write', { items, layers });
