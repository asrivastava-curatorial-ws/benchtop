/** Opens and writes fonts beside the window: Python with fontTools, from the app itself. */
import { type Answer, FontTrouble, type Python, startEngine, woff2 } from './engine-python';

type Asked = { id: number; name: string; args: (string | Uint8Array | number)[] } | { base: string; wheel: string };
const scope = self as unknown as { postMessage(m: unknown, move?: Transferable[]): void; onmessage: ((e: MessageEvent<Asked>) => void) | null };

let engine: Promise<ReturnType<typeof startEngine>> | null = null;
async function start(base: string, wheel: string): Promise<ReturnType<typeof startEngine>> {
  const [{ loadPyodide }, bytes] = await Promise.all([
    import(/* @vite-ignore */ `${base}pyodide.mjs`) as Promise<{ loadPyodide(o: { indexURL: string; fullStdLib: boolean }): Promise<Python> }>,
    fetch(wheel).then((r) => {
      if (!r.ok) throw new Error('fontTools is missing from this copy of Benchtop.');
      return r.arrayBuffer();
    }),
  ]);
  return startEngine(await loadPyodide({ indexURL: base, fullStdLib: false }), bytes);
}
scope.onmessage = async ({ data }) => {
  if ('base' in data) {
    engine ??= start(data.base, data.wheel);
    engine.catch(() => undefined);
    return;
  }
  try {
    const out: Answer = data.name.endsWith('woff2') ? await woff2(data.name, data.args[0] as Uint8Array) : (await (engine as Promise<ReturnType<typeof startEngine>>))(data.name, ...data.args);
    const move = (Array.isArray(out) ? out : [out]).flatMap((x) => (x instanceof Uint8Array && x.byteLength ? [x.buffer as ArrayBuffer] : []));
    scope.postMessage({ id: data.id, out }, [...new Set(move)]);
  } catch (e) {
    scope.postMessage({ id: data.id, why: String((e as Error).message ?? e), told: e instanceof FontTrouble });
  }
};
