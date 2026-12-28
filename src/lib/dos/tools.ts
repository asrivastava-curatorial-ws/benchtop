/**
 * Builds DOS programs on this computer: Smaller C (BSD-2) and NASM (BSD-2), compiled to WebAssembly from their
 * sources by third_party/dos-tools, run one after another on files in memory.
 */
import { unzip } from 'fflate';
import { ToolError } from '../errors';
import { basicToC } from './basic';
import basC from './c/basrt.c?raw';
import basH from './c/basrt.h?raw';
import dosplusC from './c/dosplus.c?raw';
import dosplusH from './c/dosplus.h?raw';
import pasC from './c/pasrt.c?raw';
import pasH from './c/pasrt.h?raw';
import { toSource } from './ctext';
import { pascalToC, type Turned } from './pascal';
import { type Files, type Ran, runWasi } from './wasi';

export type Tool = 'nasm' | 'ndisasm' | 'smlrpp' | 'smlrc' | 'smlrl';
/** com: one segment of 64 kB; small: 64 kB of code and 64 kB of data; large: up to 640 kB, for a 386. */
export type Model = 'com' | 'small' | 'large';
export const MODELS: readonly (readonly [Model, string])[] = [
  ['large', 'Large: up to 640 kB, for a 386 and later'],
  ['small', 'Small: 64 kB of code and 64 kB of data'],
  ['com', '.COM: everything in 64 kB'],
];
export interface Message {
  readonly file: string;
  readonly line: number;
  readonly col?: number;
  readonly kind: 'error' | 'warning';
  readonly text: string;
}
export interface Built {
  readonly program: Uint8Array | null;
  readonly ext: 'exe' | 'com' | 'bin';
  readonly messages: readonly Message[];
}

/* -------------------------------------------------------------------- the programs -- */

type Load = (name: string) => Promise<Uint8Array>;
let load: Load = async (name) => {
  const r = await fetch(`${import.meta.env.BASE_URL}dos/tools/${name}`);
  if (!r.ok) throw new Error(`The compiler’s part ${name} is missing.`);
  return new Uint8Array(await r.arrayBuffer());
};
/** Tests read the same files from the folder. */
export const loadToolsWith = (f: Load): void => {
  load = f;
};
const modules = new Map<Tool, Promise<WebAssembly.Module>>();
const once = <K, V>(map: Map<K, Promise<V>>, key: K, make: () => Promise<V>): Promise<V> => {
  let p = map.get(key);
  if (!p) {
    p = make();
    p.catch(() => map.delete(key));
    map.set(key, p);
  }
  return p;
};
export const runTool = async (tool: Tool, args: readonly string[], files: Files): Promise<Ran> =>
  runWasi(await once(modules, tool, async () => WebAssembly.compile((await load(`${tool}.wasm`)) as BufferSource)), [tool, ...args], files);
const packed = new Map<string, Promise<Files>>();
/** Smaller C's headers and libraries. */
const library = (): Promise<Files> =>
  once(
    packed,
    'c.zip',
    async () =>
      new Map(
        Object.entries(
          await new Promise<Record<string, Uint8Array>>((ok, no) => {
            void load('c.zip').then((b) => unzip(b, (e, d) => (e ? no(e) : ok(d))), no);
          }),
        ),
      ),
  );

/* -------------------------------------------------------------------------- building -- */

const enc = new TextEncoder();
const FLAGS: Record<Model, { defines: string[]; compile: string; link: string; lib: string }> = {
  com: { defines: ['__SMALLER_C_16__'], compile: '-seg16', link: '-tiny', lib: 'lib/lcds.a' },
  small: { defines: ['__SMALLER_C_16__'], compile: '-seg16', link: '-small', lib: 'lib/lcds.a' },
  large: { defines: ['__SMALLER_C_32__', '__HUGE__'], compile: '-huge', link: '-huge', lib: 'lib/lcdh.a' },
};
/** One C file to an object file; gives nothing when there are errors. */
async function compileC(files: Files, name: string, model: Model, messages: Message[]): Promise<string | null> {
  const f = FLAGS[model];
  const stem = `_out/${name.replace(/[^\w.]/g, '_')}`;
  const defines = ['_DOS', '__SMALLER_C__', ...f.defines, '__SMALLER_C_SCHAR__', '__SMALLER_C_UWCHAR__', '__SMALLER_C_WCHAR16__', '__SMALLER_PP__'].flatMap((d) => ['-D', d]);
  const pre = await runTool('smlrpp', ['-U', '__STDC_VERSION__', '-zI', '-J', 'include', '-I', '.', ...defines, '-o', `${stem}.i`, name], files);
  messages.push(...said(pre.err + pre.out, name));
  if (pre.code || messages.some((m) => m.kind === 'error')) {
    if (!messages.some((m) => m.kind === 'error')) messages.push({ file: name, line: 0, kind: 'error', text: 'The preprocessor stopped.' });
    return null;
  }
  const c = await runTool('smlrc', [f.compile, '-nopp', '-Wall', `${stem}.i`, `${stem}.asm`], files);
  messages.push(...said(c.out + c.err, name));
  if (c.code) {
    if (!messages.some((m) => m.kind === 'error')) messages.push({ file: name, line: 0, kind: 'error', text: 'The compiler stopped.' });
    return null;
  }
  return assemble(files, `${stem}.asm`, `${stem}.o`, name, messages);
}
async function assemble(files: Files, source: string, object: string, name: string, messages: Message[]): Promise<string | null> {
  const r = await runTool('nasm', ['-f', 'elf', '-I', './', source, '-o', object], files);
  for (const m of said(r.err + r.out, name)) messages.push(source.startsWith('_out/') ? { ...m, file: name, line: 0, text: `In asm: ${m.text}` } : m);
  return r.code ? null : object;
}
/** What the four programs say, each in its own way. */
export function said(text: string, file: string): Message[] {
  const out: Message[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || /^\d+ (?:warnings?|errors?)$/.test(l)) continue;
    // smlrc: Error in "main.c" (3:15) / the text on the next line.
    const a = /^(Error|Warning) in "([^"]*)" \((\d+):(\d+)\)$/.exec(l);
    // nasm: main.asm:3: error: … ; ucpp: main.c: line 4: …
    const b = /^(.+?):(\d+)(?::\d+)?: (error|fatal|warning|panic)?:? ?(.*)$/.exec(l);
    const c = /^(?:(error|warning): )?(.+?): line (\d+)(?:, column (\d+))?: (?:(error|warning): )?(.*)$/.exec(l);
    if (a) out.push({ file: a[2], line: Number(a[3]), col: Number(a[4]), kind: a[1] === 'Error' ? 'error' : 'warning', text: (lines[++i] ?? '').trim() });
    else if (c) out.push({ file: c[2], line: Number(c[3]), kind: (c[1] ?? c[5]) === 'warning' ? 'warning' : 'error', text: c[6] });
    else if (b) out.push({ file: b[1], line: Number(b[2]), kind: b[3] === 'warning' ? 'warning' : 'error', text: b[4].replace(/\s*\[-w\+[\w-]+\]$/, '') });
    else out.push({ file, line: 0, kind: /^warning/i.test(l) ? 'warning' : 'error', text: l });
  }
  return out;
}

const RUNTIME = new Map<string, Promise<Uint8Array>>();
/** The parts of Benchtop's own library, compiled when they are first wanted. */
function part(name: string, sources: Readonly<Record<string, string>>): Promise<Uint8Array> {
  return once(RUNTIME, name, async () => {
    const files: Files = new Map(await library());
    for (const [n, t] of Object.entries(sources)) files.set(n, enc.encode(t));
    const messages: Message[] = [];
    const object = await compileC(files, name, 'large', messages);
    const o = object && files.get(object);
    if (!o) throw new Error(`${name}: ${messages.map((m) => `${m.line}: ${m.text}`).join('; ')}`);
    return o;
  });
}
export interface Extra {
  /** The C file to compile, and the headers it needs. */
  readonly name: string;
  readonly sources: Readonly<Record<string, string>>;
}
const DOSPLUS: Extra = { name: 'dosplus.c', sources: { 'dosplus.c': dosplusC, 'dosplus.h': dosplusH } };

/** Several C and assembler files to one program. */
export async function buildC(sources: ReadonlyMap<string, string>, model: Model, extras: readonly Extra[] = []): Promise<Built> {
  const ext = model === 'com' ? 'com' : 'exe';
  const messages: Message[] = [];
  const files: Files = new Map(await library());
  files.set('include/dosplus.h', enc.encode(dosplusH));
  for (const x of extras) for (const [n, t] of Object.entries(x.sources)) if (n.endsWith('.h')) files.set(`include/${n}`, enc.encode(t));
  for (const [n, t] of sources) files.set(n, toSource(t));
  const objects: string[] = [];
  for (const name of sources.keys()) {
    const o = /\.c$/i.test(name)
      ? await compileC(files, name, model, messages)
      : /\.(asm|s)$/i.test(name)
        ? await assemble(files, name, `_out/${name.replace(/[^\w.]/g, '_')}.o`, name, messages)
        : undefined;
    if (o) objects.push(o);
  }
  if (messages.some((m) => m.kind === 'error')) return { program: null, ext, messages };
  if (!objects.length) return { program: null, ext, messages: [...messages, { file: '', line: 0, kind: 'error', text: 'There is no .c file to compile.' }] };
  if (model === 'large') {
    const wanted = [...extras, DOSPLUS];
    const archive = new Map<string, Uint8Array>();
    for (const x of wanted) archive.set(x.name.replace(/\.c$/, '.o'), await part(x.name, x.sources));
    files.set('_out/bench.a', makeArchive(archive));
    objects.push('_out/bench.a');
  }
  const f = FLAGS[model];
  const link = await runTool('smlrl', [f.link, ...objects, f.lib, '-o', `_out/program.${ext}`], files);
  const text = (link.out + link.err).trim();
  if (link.code || /not found|error/i.test(text)) {
    for (const l of text.split(/\n+/)) {
      const s = /Symbol '_?(.+?)' not found/.exec(l);
      if (l.trim())
        messages.push({
          file: '',
          line: 0,
          kind: 'error',
          text: !s
            ? l.trim()
            : s[1] === 'main'
              ? 'There is no main function.'
              : model !== 'large' && (MATH.has(s[1]) || /^__\w*sf\w*$/.test(s[1]))
                ? 'Numbers with a point need the large model.'
                : `${s[1]} is used and nowhere written.`,
        });
    }
    return { program: null, ext, messages };
  }
  const program = files.get(`_out/program.${ext}`) ?? null;
  if (program && model === 'com' && program.length > 65_000) messages.push({ file: '', line: 0, kind: 'error', text: `The program has ${program.length} bytes; a .COM holds at most 65 000.` });
  return { program: messages.some((m) => m.kind === 'error') ? null : program, ext, messages };
}
const MATH = new Set(['sqrt', 'sin', 'cos', 'tan', 'atan', 'exp', 'log', 'pow', 'floor', 'ceil', 'fabs']);

const PASCAL: Extra = { name: 'pasrt.c', sources: { 'pasrt.c': pasC, 'pasrt.h': pasH, 'dosplus.h': dosplusH } };
const BASIC: Extra = { name: 'basrt.c', sources: { 'basrt.c': basC, 'basrt.h': basH, 'dosplus.h': dosplusH } };
/** Pascal and BASIC: the main program and what it uses, by way of C. */
async function byWayOfC(turned: Turned, sources: ReadonlyMap<string, string>, extra: Extra): Promise<Built & { c: string }> {
  const { c, messages } = turned;
  if (!c || messages.some((m) => m.kind === 'error')) return { program: null, ext: 'exe', messages, c };
  const others = [...sources].filter(([n]) => /\.(c|h|asm|inc)$/i.test(n));
  const b = await buildC(new Map([['_main.c', c], ...others]), 'large', [extra]);
  // The compiler's own remarks about the C in between say nothing to who wrote something else.
  return { ...b, messages: [...messages, ...b.messages.filter((m) => m.kind === 'error')], c };
}
export const buildPascal = (sources: ReadonlyMap<string, string>, main: string) => byWayOfC(pascalToC(main, sources), sources, PASCAL);
export const buildBasic = (sources: ReadonlyMap<string, string>, main: string) => byWayOfC(basicToC(main, sources), sources, BASIC);

/** One assembler file to a program as NASM writes it by itself: a .COM, a sector to start from, or any bytes. */
export async function buildAsm(sources: ReadonlyMap<string, string>, main: string): Promise<Built> {
  const files: Files = new Map();
  for (const [n, t] of sources) files.set(n, toSource(t));
  const r = await runTool('nasm', ['-f', 'bin', '-I', './', main, '-o', '_out/program'], files);
  const messages = said(r.err + r.out, main);
  const program = r.code ? null : (files.get('_out/program') ?? null);
  // A program of its own making that begins with MZ is an .exe.
  const ext = program && program[0] === 0x4d && program[1] === 0x5a ? 'exe' : 'com';
  if (program && !program.length) return { program: null, ext, messages: [...messages, { file: main, line: 0, kind: 'error', text: 'There is nothing in this program.' }] };
  return { program, ext, messages };
}

/** The common format of libraries on Unix: a head and one member after another. */
export function makeArchive(members: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const parts: Uint8Array[] = [enc.encode('!<arch>\n')];
  for (const [name, data] of members) {
    if (name.length > 15) throw new ToolError('This name is too long for a library.');
    parts.push(enc.encode(`${`${name}/`.padEnd(16)}${'0'.padEnd(12)}${'0'.padEnd(6)}${'0'.padEnd(6)}${'644'.padEnd(8)}${String(data.length).padEnd(10)}\`\n`), data);
    if (data.length % 2) parts.push(Uint8Array.of(10));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Machine code as text, for programs of the 8086 up to the 386. */
export async function disassemble(code: Uint8Array, origin: number, bits: 16 | 32 = 16, starts: readonly number[] = []): Promise<string> {
  const files: Files = new Map([['code.bin', code]]);
  const r = await runTool('ndisasm', ['-a', '-b', String(bits), '-o', String(origin), ...starts.flatMap((s) => ['-s', String(s)]), 'code.bin'], files);
  return r.out;
}
/** One or more lines of assembler for this place in a program. */
export async function assembleAt(text: string, origin: number, bits: 16 | 32 = 16): Promise<Uint8Array> {
  const files: Files = new Map([['patch.asm', enc.encode(`bits ${bits}\norg ${origin}\n${text}\n`)]]);
  const r = await runTool('nasm', ['-f', 'bin', 'patch.asm', '-o', 'patch.bin'], files);
  if (r.code)
    throw new ToolError(
      said(r.err, '')
        .map((m) => m.text)
        .join(' ') || 'This cannot be assembled.',
    );
  return files.get('patch.bin') ?? new Uint8Array();
}
