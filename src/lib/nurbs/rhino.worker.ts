/// <reference lib="webworker" />
/** rhino3dm in a worker of its own, for NURBS Studio's .3dm files (see rhino-io.ts). */
import rhino3dm from 'rhino3dm';
import wasmUrl from 'rhino3dm/rhino3dm.wasm?url';
import { type Any, read3dmWith, write3dmWith } from './rhino-io';

export type { RhinoItem, RhinoLayer } from './rhino-io';

let module: Promise<Any> | null = null;
const rhino = (): Promise<Any> => (module ??= (rhino3dm as unknown as (o: { locateFile: () => string }) => Promise<Any>)({ locateFile: () => wasmUrl }));

self.onmessage = async (event: MessageEvent<{ id: number; op: 'read' | 'write'; args: Any }>) => {
  const { id, op, args } = event.data;
  try {
    const r = await rhino();
    const result = op === 'read' ? read3dmWith(r, args.bytes) : write3dmWith(r, args.items, args.layers);
    (self as unknown as Worker).postMessage({ id, ok: true, result }, result instanceof ArrayBuffer ? [result] : []);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
