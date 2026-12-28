/** The font engine as the window asks it: fontTools in a worker, WOFF2 beside it. */
import { type Answer, FontTrouble } from './engine-python';
import { madeRules } from './features';
import { type Font, newId } from './model';

export { FontTrouble } from './engine-python';

let worker: Worker | null = null;
let count = 0;
const waiting = new Map<number, { done: (a: Answer) => void; fail: (e: Error) => void }>();

function engine(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'benchtop-fonts' });
  const at = (path: string) => new URL(path, document.baseURI).href;
  w.postMessage({ base: at('coderun/pyodide/'), wheel: at('coderun/python/fonttools.whl') });
  w.onmessage = ({ data }: MessageEvent<{ id: number; out?: Answer; why?: string; told?: boolean }>) => {
    const one = waiting.get(data.id);
    waiting.delete(data.id);
    if (!one) return;
    if (data.why !== undefined) one.fail(data.told ? new FontTrouble(data.why) : new Error(data.why));
    else one.done(data.out as Answer);
  };
  w.onerror = (e) => {
    const why = new Error(`The font engine stopped: ${e.message || 'it could not start'}.`);
    for (const one of waiting.values()) one.fail(why);
    waiting.clear();
    w.terminate();
    worker = null;
  };
  worker = w;
  return w;
}
/** What does the work: the worker here, Python itself in the tests. */
export type Ask = (name: string, ...args: (string | Uint8Array | number)[]) => Promise<Answer>;
let ask: Ask = (name, ...args) =>
  new Promise((done, fail) => {
    const id = ++count;
    waiting.set(id, { done, fail });
    engine().postMessage({ id, name, args });
  });
export const useEngine = (other: Ask): void => {
  ask = other;
};
/** Starts it before it is needed: Python takes a moment. */
export const warmUp = (): void => void engine();
/** Ends it, with whatever it is doing. */
export function stopEngine(): void {
  worker?.terminate();
  worker = null;
  for (const one of waiting.values()) one.fail(new Error('Stopped.'));
  waiting.clear();
}

const isWoff2 = (b: Uint8Array) => b[0] === 0x77 && b[1] === 0x4f && b[2] === 0x46 && b[3] === 0x32;
async function plain(bytes: Uint8Array): Promise<Uint8Array> {
  if (!isWoff2(bytes)) return bytes;
  return (await ask('unpack woff2', bytes)) as Uint8Array;
}
export const toWoff2 = async (font: Uint8Array): Promise<Uint8Array> => (await ask('pack woff2', font)) as Uint8Array;

export interface Axis {
  readonly tag: string;
  readonly name: string;
  readonly min: number;
  readonly normal: number;
  readonly max: number;
}
export interface Variable {
  readonly axes: readonly Axis[];
  readonly named: readonly { readonly name: string; readonly at: Readonly<Record<string, number>> }[];
}
export interface OpenChoice {
  /** Which font of a collection. */
  readonly number?: number;
  /** Where on the axes of a variable font. */
  readonly at?: Readonly<Record<string, number>>;
  /** Only these characters. */
  readonly codes?: readonly number[];
}
/** A font, or what has to be chosen first. */
export type Opened =
  | { readonly kind: 'font'; readonly font: Font; readonly base: Uint8Array | null }
  | { readonly kind: 'faces'; readonly faces: readonly string[] }
  | { readonly kind: 'variable'; readonly variable: Variable }
  | { readonly kind: 'many'; readonly count: number; readonly codes: readonly number[] };

/** Opens TTF, OTF, TTC, WOFF, WOFF2, and UFO in a zip. */
export async function openFont(file: Uint8Array, choice: OpenChoice = {}): Promise<Opened> {
  const bytes = await plain(file);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const got = JSON.parse((await ask('from_ufo', bytes)) as string) as Partial<Font>;
    return {
      kind: 'font',
      base: null,
      font: { v: 1, id: newId(), pairs: [], groups: [], rules: '', base: '', baseKind: '', baseKerning: null, baseRules: [], baseTables: [], infoChanged: true, ...got } as Font,
    };
  }
  if (choice.number === undefined && String.fromCharCode(...bytes.slice(0, 4)) === 'ttcf') {
    const faces = (await ask('faces', bytes)) as string[];
    if (faces.length > 1) return { kind: 'faces', faces };
  }
  const [text, kept] = (await ask('open_font', bytes, JSON.stringify(choice))) as [string, Uint8Array];
  const got = JSON.parse(text) as { variable?: Variable; many?: number; codes?: number[] } & Partial<Font>;
  if (got.variable) return { kind: 'variable', variable: got.variable };
  if (got.many) return { kind: 'many', count: got.many, codes: got.codes ?? [] };
  const id = newId();
  return { kind: 'font', base: kept, font: { v: 1, id, pairs: [], groups: [], rules: '', infoChanged: false, ...got, base: `font-studio:base:${id}` } as Font };
}

/** What the engine needs of a font: with an opened one behind it, only the letters that are new. */
const slim = (f: Font): string =>
  JSON.stringify({
    ...f,
    baseKerning: null,
    glyphs: f.base ? Object.fromEntries(Object.entries(f.glyphs).map(([n, g]) => [n, g.own ? g : { ...g, paths: [], parts: g.parts }])) : f.glyphs,
  });
/** The font as a file. */
export async function writeFont(f: Font, base: Uint8Array | null, kind: 'ttf' | 'otf'): Promise<Uint8Array> {
  // Where the other kind is written, or a letter holds another one, every outline is needed.
  const whole = !f.base || f.baseKind !== kind || Object.values(f.glyphs).some((g) => g.own && g.parts.length);
  const text = whole ? JSON.stringify({ ...f, baseKerning: null }) : slim(f);
  return (await ask('write', text, base ?? new Uint8Array(0), JSON.stringify({ kind, made: madeRules(f) }))) as Uint8Array;
}
export interface Checked {
  readonly features?: readonly string[];
  readonly error?: string;
  /** Line in the person's rules, from 1; 0 when it lies in what was made for them. */
  readonly line?: number;
}
export const checkRules = async (f: Font, rules = f.rules): Promise<Checked> => JSON.parse((await ask('check_rules', JSON.stringify(f.order), rules, madeRules(f))) as string);
/** Only some characters of a font; empty when it has none of them. */
export const smallerFont = async (font: Uint8Array, codes: readonly number[] | null, hints = false): Promise<Uint8Array> =>
  (await ask('smaller', font, JSON.stringify({ codes, hints }))) as Uint8Array;
export const toUfo = async (f: Font): Promise<Uint8Array> => (await ask('to_ufo', JSON.stringify({ ...f, baseKerning: null }), madeRules(f))) as Uint8Array;
