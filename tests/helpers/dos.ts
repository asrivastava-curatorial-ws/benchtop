/** Runs DOS programs in the tests, in the same emulator as the app, without a window. */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { DosFile, Tree } from '../../src/lib/dos/machine';
import { confOf, newSetup, type Setup } from '../../src/lib/dos/setup';

interface Machine {
  fsTree(): Promise<Tree>;
  fsReadFile(path: string): Promise<Uint8Array>;
  exit(): Promise<void>;
  sendKeyEvent(code: number, down: boolean): void;
  screenshot(): Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
}
const require = createRequire(import.meta.url);
/** Node has no pictures: the emulator's are held by this. */
class Pixels {
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {}
}
(globalThis as { ImageData?: unknown }).ImageData ??= Pixels;
type Emulators = Record<'dosboxNode' | 'dosboxXNode', (init: unknown[]) => Promise<Machine>> & { pathPrefix: string };
let loaded: Emulators | null = null;
function emulators(): Emulators {
  if (!loaded) {
    const home = join(dirname(require.resolve('emulators/package.json')), 'dist/');
    require(join(home, 'emulators.js'));
    loaded = (globalThis as unknown as { emulators: Emulators }).emulators;
    loaded.pathPrefix = home;
  }
  return loaded;
}
export interface DosRun {
  out: string;
  read: (path: string) => Promise<Uint8Array>;
  done: boolean;
}
/** Runs the lines and gives back what they wrote (into OUT.TXT), when the last one is over. */
export async function runDos(files: readonly DosFile[], lines: string, more: Partial<Setup> & { wait?: number; keys?: readonly number[]; look?: (m: Machine) => Promise<void> } = {}): Promise<DosRun> {
  const { wait = 8000, keys, look, ...setup } = more;
  const s = newSetup({ cycles: 'max', ...setup, run: `${lines}\necho over > ZZDONE.TXT` });
  const m = await emulators()[s.engine === 'dosbox-x' ? 'dosboxXNode' : 'dosboxNode']([{ dosboxConf: confOf(s), jsdosConf: { version: '8' } }, ...files]);
  const until = Date.now() + wait;
  let done = false;
  if (keys) {
    await new Promise((r) => setTimeout(r, 700));
    for (const k of keys) {
      m.sendKeyEvent(k, true);
      await new Promise((r) => setTimeout(r, 40));
      m.sendKeyEvent(k, false);
      await new Promise((r) => setTimeout(r, 40));
    }
  }
  if (look) await look(m);
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 60));
    if ((await m.fsTree()).nodes?.some((n) => n.name === 'ZZDONE.TXT' && n.size)) {
      done = true;
      break;
    }
  }
  const kept = new Map<string, Uint8Array>();
  const walk = async (t: Tree, before: string): Promise<void> => {
    for (const n of t.nodes ?? []) {
      if (n.name === '.jsdos') continue;
      if (n.nodes) await walk(n, `${before}${n.name}/`);
      else if ((n.size ?? 0) < 2_000_000) kept.set(before + n.name, (await m.fsReadFile(before + n.name)).slice());
    }
  };
  await walk(await m.fsTree(), '');
  await m.exit();
  const read = async (p: string) => kept.get(p) ?? new Uint8Array();
  return { out: new TextDecoder('iso-8859-1').decode(await read('OUT.TXT')).replace(/\r\n/g, '\n'), read, done };
}
