/// <reference lib="webworker" />
/**
 * OpenCascade for NURBS Studio, in a worker of its own (the work is in occt-ops.ts).  The
 * bindings build their call wrappers at run time, which a worker loaded from the app may do.
 */
import { setOC } from 'replicad';
import opencascade from 'replicad-opencascadejs';
import wasmUrl from 'replicad-opencascadejs/wasm?url';
import { OPS } from './occt-ops';

export type { OcMesh, OcShape } from './occt-ops';

type Request = { id: number; op: string; args: Record<string, unknown> };

let ready: Promise<void> | null = null;
const init = () =>
  (ready ??= (async () => {
    const oc = await (opencascade as unknown as (o: { locateFile: () => string }) => Promise<unknown>)({ locateFile: () => wasmUrl });
    setOC(oc as Parameters<typeof setOC>[0]);
  })());

self.onmessage = async (event: MessageEvent<Request>) => {
  const { id, op, args } = event.data;
  try {
    await init();
    const fn = OPS[op];
    if (!fn) throw new Error(`OpenCascade has no "${op}".`);
    const result = await fn(args ?? {});
    const transfer = result instanceof ArrayBuffer ? [result] : [];
    (self as unknown as Worker).postMessage({ id, ok: true, result }, transfer);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : typeof error === 'number' ? `OpenCascade failed (code ${error}); the shapes may not touch, or the radius may be too large.` : String(error);
    (self as unknown as Worker).postMessage({ id, ok: false, error: message });
  }
};
