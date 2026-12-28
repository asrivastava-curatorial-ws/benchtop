/** fontTools inside Pyodide: what the worker and the tests both start. */
import program from './engine.py?raw';

/** As much of Pyodide as is used here. */
export interface Python {
  unpackArchive(bytes: ArrayBuffer | Uint8Array, format: string): void;
  runPython(code: string): unknown;
  FS: { writeFile(path: string, data: string): void };
}
export type Answer = string | Uint8Array | (string | Uint8Array)[];
type Call = (name: string, ...args: (string | Uint8Array | number)[]) => Answer;

/** Something to tell the person as it is, not a fault of the program. */
export class FontTrouble extends Error {}

/** WOFF2 is packed and unpacked beside Python.  (Here and not in the window: the package makes functions out of text, which the window does not allow.) */
export async function woff2(what: string, bytes: Uint8Array): Promise<Uint8Array> {
  const { compress, decompress } = await import('woff2-encoder');
  const copy = bytes.slice().buffer as ArrayBuffer;
  if (what.startsWith('pack')) return compress(copy);
  try {
    return await decompress(copy);
  } catch {
    throw new FontTrouble('This WOFF2 file is damaged.');
  }
}

export function startEngine(py: Python, wheel: ArrayBuffer | Uint8Array): Call {
  py.unpackArchive(wheel, 'whl');
  py.FS.writeFile('/home/pyodide/font_engine.py', program);
  const call = py.runPython(`
import font_engine
def _call(name, *args):
    out = getattr(font_engine, name)(*[a.to_bytes() if hasattr(a, "to_bytes") and not isinstance(a, int) else a for a in args])
    return list(out) if isinstance(out, tuple) else out
_call
`) as (...args: unknown[]) => unknown;
  return (name, ...args) => {
    try {
      const out = call(name, ...args) as Answer | { toJs(): Answer; destroy(): void };
      if (typeof out === 'string') return out;
      const plain = (out as { toJs(): Answer }).toJs();
      (out as { destroy(): void }).destroy();
      return plain;
    } catch (e) {
      const text = String((e as Error).message ?? e).trim();
      const told = /(?:^|\n)(?:[\w.]*\.)?Told: ([\s\S]*)$/.exec(text);
      if (told) throw new FontTrouble(told[1].trim());
      throw new Error(text.split('\n').pop());
    }
  };
}
