/**
 * Talks to the OpenCascade worker (occt.worker.ts): one worker, started when first needed, with
 * requests answered in turn.
 */
import type { NurbsSurface } from './core';
import type { OcShape } from './occt-ops';

export type { OcMesh, OcShape, ShapeRef } from './occt-ops';

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function start(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./occt.worker.ts', import.meta.url), { type: 'module', name: 'benchtop-occt' });
  w.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
    const job = waiting.get(event.data.id);
    if (!job) return;
    waiting.delete(event.data.id);
    if (event.data.ok) job.resolve(event.data.result);
    else job.reject(new Error(event.data.error ?? 'OpenCascade failed.'));
  };
  w.onerror = (event) => {
    for (const job of waiting.values()) job.reject(new Error(`OpenCascade stopped: ${event.message || 'it could not be loaded'}.`));
    waiting.clear();
    worker = null;
  };
  worker = w;
  return w;
}

export function occt<T>(op: string, args: Record<string, unknown> = {}, transfer: Transferable[] = []): Promise<T> {
  const w = start();
  const id = next++;
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ id, op, args }, transfer);
  });
}

export const occtReady = (): Promise<boolean> => occt<boolean>('init');
export const surfacesToBrep = (surfaces: readonly NurbsSurface[], solid: boolean): Promise<OcShape> => occt<OcShape>('fromSurfaces', { surfaces, solid });

export function stopOcct(): void {
  worker?.terminate();
  worker = null;
  for (const job of waiting.values()) job.reject(new Error('Stopped.'));
  waiting.clear();
}
