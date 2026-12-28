/** What a DOS program needs to run: its files, its settings as dosbox.conf, and the archives and disks it comes in. */
import { strToU8, unzip, type Zippable, zip } from 'fflate';
import { ToolError } from '../errors';
import type { DosFile, Engine } from './machine';

export interface Disk {
  /** The image among the files of the program. */
  readonly path: string;
  /** The drive it is in. */
  readonly drive: 'a' | 'b' | 'c' | 'd';
  readonly kind: 'floppy' | 'cd' | 'hard';
}
export interface Setup {
  readonly engine: Engine;
  /** What is typed at the prompt, line by line. */
  readonly run: string;
  /** auto, max, or how many instructions in a millisecond. */
  readonly cycles: string;
  readonly memory: number;
  readonly machine: string;
  readonly sound: string;
  readonly disks: readonly Disk[];
  /** Start the computer from the disk in A or C instead of from DOS. */
  readonly boot: '' | 'a' | 'c';
  readonly keyboard: string;
  /** Lines of one's own for dosbox.conf. */
  readonly extra: string;
  /** The settings the program came with, as they are, instead of the ones above. */
  readonly conf: string;
}
export const newSetup = (more: Partial<Setup> = {}): Setup => ({
  engine: 'dosbox',
  run: '',
  cycles: 'auto',
  memory: 16,
  machine: 'svga_s3',
  sound: 'sb16',
  disks: [],
  boot: '',
  keyboard: 'auto',
  extra: '',
  conf: '',
  ...more,
});
export const MACHINES: readonly (readonly [string, string])[] = [
  ['svga_s3', 'VGA and Super VGA'],
  ['ega', 'EGA, 16 colours'],
  ['cga', 'CGA, 4 colours'],
  ['tandy', 'Tandy'],
  ['pcjr', 'PCjr'],
  ['hercules', 'Hercules, one colour'],
];
export const SOUNDS: readonly (readonly [string, string])[] = [
  ['sb16', 'Sound Blaster 16'],
  ['sbpro2', 'Sound Blaster Pro'],
  ['sb1', 'Sound Blaster'],
  ['none', 'Only the speaker'],
];
export const SPEEDS: readonly (readonly [string, string])[] = [
  ['auto', 'As the program needs'],
  ['max', 'As fast as it goes'],
  ['300', 'IBM PC of 1981'],
  ['1500', 'AT, 286'],
  ['4000', '386, 16 MHz'],
  ['12000', '486, 33 MHz'],
  ['26000', '486, 66 MHz'],
  ['60000', 'Pentium'],
];

/** The path as DOS writes it. */
export const dosPath = (p: string): string => p.replace(/\//g, '\\');
export function confOf(s: Setup): string {
  if (s.conf) return s.conf;
  const x = s.engine === 'dosbox-x';
  const cycles = /^\d+$/.test(s.cycles) ? `fixed ${s.cycles}` : s.cycles;
  const mounts = s.disks.flatMap((d) =>
    s.boot === d.drive
      ? []
      : d.kind === 'cd'
        ? [`imgmount ${d.drive} "${dosPath(d.path)}" -t iso`]
        : d.kind === 'floppy'
          ? [`imgmount ${d.drive} "${dosPath(d.path)}" -t floppy`]
          : [`imgmount ${d.drive} "${dosPath(d.path)}" -t hdd -fs fat`],
  );
  const from = s.disks.find((d) => d.drive === s.boot);
  const start = from
    ? from.kind === 'floppy'
      ? [`boot "${dosPath(from.path)}"`]
      : [`imgmount 2 "${dosPath(from.path)}" -t hdd -fs none -size 512,63,16,142`, 'boot -l c']
    : s.run.split(/\r?\n/).filter((l) => l.trim());
  return [
    '[sdl]',
    'autolock=false',
    '[dosbox]',
    `machine=${s.machine}`,
    `memsize=${s.memory}`,
    // Without its opening picture it starts sooner, and more surely.
    ...(x ? ['quit warning=false', 'startbanner=false', 'fastbioslogo=true', 'disable graphical splash=true'] : []),
    '[cpu]',
    'core=auto',
    'cputype=auto',
    `cycles=${cycles}`,
    '[render]',
    'aspect=false',
    'scaler=none',
    '[mixer]',
    'rate=44100',
    '[sblaster]',
    `sbtype=${s.sound}`,
    'oplmode=auto',
    '[speaker]',
    'pcspeaker=true',
    '[joystick]',
    'joysticktype=auto',
    '[dos]',
    `keyboardlayout=${s.keyboard}`,
    ...(s.extra.trim() ? [s.extra.trim()] : []),
    '[autoexec]',
    '@echo off',
    'mount c .',
    'c:',
    'cls',
    ...mounts,
    ...start,
    '',
  ].join('\n');
}

/* ------------------------------------------------------------------- opening things -- */

const inflate = (bytes: Uint8Array): Promise<Record<string, Uint8Array>> => new Promise((ok, no) => unzip(bytes, (e, d) => (e ? no(new ToolError('This archive cannot be unpacked.')) : ok(d))));
export interface Opened {
  name: string;
  files: DosFile[];
  setup: Setup;
}
const IMAGE = /\.(img|ima|vfd|flp|dsk)$/i;
const CD = /\.(iso|cue|mdf|chd)$/i;
const RUN = /\.(exe|com|bat)$/i;
/** A floppy that the computer starts from: the program is its first sector, and what follows it. */
export function bootDisk(program: Uint8Array): Uint8Array {
  const out = new Uint8Array(1_474_560);
  out.set(program.subarray(0, out.length));
  return out;
}
export const startsAlone = (b: Uint8Array): boolean => b.length >= 512 && b.length % 512 === 0 && b[510] === 0x55 && b[511] === 0xaa;
export const DOS_ACCEPT = '.zip,.jsdos,.exe,.com,.bat,.img,.ima,.vfd,.iso,.cue,.bin,.vhd';
/** The names of what can be started, the likeliest first. */
export function programs(files: readonly { path: string }[]): string[] {
  const score = (p: string) => {
    const name = p.split('/').at(-1)?.toLowerCase() ?? '';
    const deep = p.split('/').length;
    let n = deep * 4;
    if (/^(setup|install|config|sound|uninst|readme|order|help|register|dos4gw|cwsdpmi|univbe|catalog|mouse|unzip|pkunzip|deice)/.test(name)) n += 50;
    const starts = /^(start|run|play|go|game|main)\./.test(name);
    if (starts) n -= 6;
    if (name.endsWith('.bat')) n += starts ? -1 : 2;
    // Often the program is called like the folder it is in.
    if (deep > 1 && name.replace(/\..*$/, '') === p.split('/').at(-2)?.toLowerCase()) n -= 5;
    return n;
  };
  return files
    .map((f) => f.path)
    .filter((p) => RUN.test(p))
    .sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}
/** The lines that start a program where it lies. */
export function runLines(path: string): string {
  const parts = path.split('/');
  const name = parts.pop() ?? '';
  return [...(parts.length ? [`cd ${dosPath(parts.join('/'))}`] : []), /\.bat$/i.test(name) ? `call ${name}` : name].join('\n');
}
const plainName = (n: string) => n.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

/** Opens what was chosen: an archive, a bundle of js-dos, disk images, or programs with the files beside them. */
export async function openDos(given: readonly { name: string; bytes: Uint8Array }[]): Promise<Opened> {
  if (!given.length) throw new ToolError('Nothing was chosen.');
  const one = given[0];
  if (given.length === 1 && /\.(zip|jsdos)$/i.test(one.name)) {
    const all = await inflate(one.bytes);
    const conf = all['.jsdos/dosbox.conf'];
    const files = Object.entries(all).flatMap(([path, contents]) => (path.endsWith('/') || path.startsWith('.jsdos/') || path.startsWith('__MACOSX/') ? [] : [{ path, contents }]));
    if (!files.length && !conf) throw new ToolError('This archive is empty.');
    const name = plainName(one.name);
    if (conf) {
      const text = new TextDecoder('iso-8859-1').decode(conf);
      return { name, files, setup: newSetup({ conf: text, engine: /\bdosbox-x\b|voodoo|\[ide,/i.test(text) ? 'dosbox-x' : 'dosbox' }) };
    }
    return { name, files, setup: fitted(files) };
  }
  const files = given.map((g) => ({ path: g.name.replace(/^\/+/, ''), contents: g.bytes }));
  return { name: plainName(programs(files)[0] ?? one.name), files, setup: fitted(files) };
}
function fitted(files: readonly DosFile[]): Setup {
  const first = programs(files)[0];
  const disks: Disk[] = [];
  for (const f of files) {
    if (CD.test(f.path) && !disks.some((d) => d.kind === 'cd')) disks.push({ path: f.path, drive: 'd', kind: 'cd' });
    else if (IMAGE.test(f.path) || /\.vhd$/i.test(f.path)) {
      const hard = f.contents.length > 2_949_120;
      if (!disks.some((d) => d.drive === (hard ? 'c' : 'a'))) disks.push({ path: f.path, drive: hard ? 'c' : 'a', kind: hard ? 'hard' : 'floppy' });
    }
  }
  const floppy = disks.find((d) => d.kind === 'floppy');
  const start = floppy && files.find((f) => f.path === floppy.path);
  // A floppy that starts by itself has the two signs at the end of its first sector and a jump at its beginning.
  const boots =
    !first &&
    start &&
    start.contents[510] === 0x55 &&
    start.contents[511] === 0xaa &&
    (start.contents[0] === 0xeb || start.contents[0] === 0xe9 || start.contents[0] === 0xfa) &&
    !readable(start.contents);
  return newSetup({
    run: first ? runLines(first) : floppy ? 'a:\ndir' : disks.length ? `${disks[0].drive}:\ndir` : 'dir',
    disks,
    boot: boots ? 'a' : '',
    ...(disks.some((d) => d.kind === 'hard') ? { engine: 'dosbox-x' as const } : {}),
  });
}
/** Whether a floppy holds a directory with a program that DOS can start. */
const readable = (image: Uint8Array): boolean => {
  try {
    return programs(readFloppy(image)).length > 0;
  } catch {
    return false;
  }
};

/** A bundle for js-dos: the files with their settings, in one archive that any js-dos opens. */
export function packJsdos(files: readonly DosFile[], conf: string): Promise<Uint8Array> {
  const all: Zippable = { '.jsdos/dosbox.conf': strToU8(conf), '.jsdos/jsdos.json': strToU8(JSON.stringify({ version: 'js-dos-v8' })) };
  for (const f of files) all[f.path] = [f.contents, { level: 6 }];
  return new Promise((ok, no) => zip(all, (e, d) => (e ? no(e) : ok(d))));
}

/* ------------------------------------------------------------------------- floppies -- */

export interface FloppyKind {
  readonly name: string;
  readonly kb: number;
  readonly tracks: number;
  readonly heads: 2;
  readonly sectors: number;
  readonly media: number;
  readonly perCluster: number;
  readonly fat: number;
  readonly root: number;
}
export const FLOPPIES: readonly FloppyKind[] = [
  { name: '3½ inch, 1.44 MB', kb: 1440, tracks: 80, heads: 2, sectors: 18, media: 0xf0, perCluster: 1, fat: 9, root: 224 },
  { name: '3½ inch, 720 kB', kb: 720, tracks: 80, heads: 2, sectors: 9, media: 0xf9, perCluster: 2, fat: 3, root: 112 },
  { name: '5¼ inch, 1.2 MB', kb: 1200, tracks: 80, heads: 2, sectors: 15, media: 0xf9, perCluster: 1, fat: 7, root: 224 },
  { name: '5¼ inch, 360 kB', kb: 360, tracks: 40, heads: 2, sectors: 9, media: 0xfd, perCluster: 2, fat: 2, root: 112 },
];
/** Names as DOS knows them: eight letters, a point, three letters; the same name twice gets a number. */
export function shortNames(names: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  const clean = (s: string) =>
    s
      .toUpperCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[^A-Z0-9_!#$%&'()@^`{}~-]/g, '');
  for (const n of names) {
    const dot = n.lastIndexOf('.');
    const stem = clean(dot > 0 ? n.slice(0, dot) : n) || 'FILE';
    const ext = dot > 0 ? clean(n.slice(dot + 1)).slice(0, 3) : '';
    let name = stem.slice(0, 8);
    for (let i = 1; used.has(`${name}.${ext}`); i++) name = `${stem.slice(0, 7 - String(i).length)}~${i}`;
    used.add(`${name}.${ext}`);
    out.set(n, ext ? `${name}.${ext}` : name);
  }
  return out;
}
/** A floppy as a file, with these files on it. (It holds data and programs; it does not start a computer, as it has no DOS on it.) */
export function makeFloppy(files: readonly DosFile[], kind: FloppyKind = FLOPPIES[0], label = 'BENCHTOP', when = new Date()): Uint8Array {
  const S = 512;
  const image = new Uint8Array(kind.kb * 1024);
  const v = new DataView(image.buffer);
  const text = (at: number, s: string, n: number) => {
    for (let i = 0; i < n; i++) image[at + i] = i < s.length ? s.charCodeAt(i) : 0x20;
  };
  // The first sector: how the disk is laid out, and a program that says there is no DOS here.
  image.set([0xeb, 0x3c, 0x90]);
  text(3, 'BENCHTOP', 8);
  v.setUint16(11, S, true);
  image[13] = kind.perCluster;
  v.setUint16(14, 1, true);
  image[16] = 2;
  v.setUint16(17, kind.root, true);
  v.setUint16(19, kind.kb * 2, true);
  image[21] = kind.media;
  v.setUint16(22, kind.fat, true);
  v.setUint16(24, kind.sectors, true);
  v.setUint16(26, kind.heads, true);
  image[38] = 0x29;
  v.setUint32(39, Math.floor(when.getTime() / 1000) >>> 0, true);
  text(43, label.toUpperCase().slice(0, 11), 11);
  text(54, 'FAT12', 8);
  const say = 'This disk holds files and no DOS. Take it out and press a key.\r\n';
  // mov si, text; print it with the BIOS; wait for a key; start again.
  image.set(
    [0xfa, 0x31, 0xc0, 0x8e, 0xd8, 0xfb, 0xbe, 0x5f, 0x7c, 0xac, 0x08, 0xc0, 0x74, 0x09, 0xb4, 0x0e, 0xbb, 0x07, 0x00, 0xcd, 0x10, 0xeb, 0xf2, 0x31, 0xc0, 0xcd, 0x16, 0xcd, 0x19, 0xeb, 0xfe],
    62,
  );
  image.set(strToU8(say), 95);
  image[510] = 0x55;
  image[511] = 0xaa;

  const rootAt = (1 + 2 * kind.fat) * S;
  const dataAt = rootAt + kind.root * 32;
  const cluster = kind.perCluster * S;
  const clusters = Math.floor((image.length - dataAt) / cluster);
  const fat = new Uint16Array(clusters + 2);
  fat[0] = 0xf00 | kind.media;
  fat[1] = 0xfff;
  let next = 2;
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const day = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const store = (data: Uint8Array): number => {
    if (!data.length) return 0;
    const n = Math.ceil(data.length / cluster);
    if (next + n > clusters + 2) throw new ToolError(`The files do not fit on this disk of ${kind.kb} kB.`);
    const first = next;
    image.set(data, dataAt + (first - 2) * cluster);
    for (let i = 0; i < n; i++) fat[next + i] = i === n - 1 ? 0xfff : next + i + 1;
    next += n;
    return first;
  };
  const entry = (at: number, name: string, kindOf: number, first: number, size: number, into: Uint8Array) => {
    const w = new DataView(into.buffer, into.byteOffset);
    const dot = name === '.' || name === '..' ? -1 : name.lastIndexOf('.');
    const [a, b] = dot >= 0 && kindOf !== 8 ? [name.slice(0, dot), name.slice(dot + 1)] : [name.slice(0, 11), ''];
    for (let i = 0; i < 11; i++) into[at + i] = (kindOf === 8 ? a : i < 8 ? a : b).charCodeAt(kindOf === 8 || i < 8 ? i : i - 8) || 0x20;
    into[at + 11] = kindOf;
    w.setUint16(at + 22, time, true);
    w.setUint16(at + 24, day, true);
    w.setUint16(at + 26, first, true);
    w.setUint32(at + 28, size, true);
  };
  interface Folder {
    files: DosFile[];
    folders: Map<string, Folder>;
  }
  const top: Folder = { files: [], folders: new Map() };
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    let at = top;
    for (const p of parts.slice(0, -1)) {
      let inner = at.folders.get(p);
      if (!inner) {
        inner = { files: [], folders: new Map() };
        at.folders.set(p, inner);
      }
      at = inner;
    }
    at.files.push({ path: parts.at(-1) ?? 'FILE', contents: f.contents });
  }
  const write = (folder: Folder, into: Uint8Array, from: number) => {
    const names = shortNames([...folder.folders.keys(), ...folder.files.map((f) => f.path)]);
    let at = from;
    const room = () => {
      if (at + 32 > into.length) throw new ToolError('There are too many files for one directory of this disk.');
    };
    for (const [name, inner] of folder.folders) {
      room();
      const count = inner.files.length + inner.folders.size + 2;
      const table = new Uint8Array(Math.ceil((count * 32) / cluster) * cluster);
      const first = store(table);
      entry(at, names.get(name) ?? name, 0x10, first, 0, into);
      at += 32;
      entry(0, '.', 0x10, first, 0, table);
      entry(32, '..', 0x10, 0, 0, table);
      write(inner, table, 64);
      image.set(table, dataAt + (first - 2) * cluster);
    }
    for (const f of folder.files) {
      room();
      entry(at, names.get(f.path) ?? f.path, 0x20, store(f.contents), f.contents.length, into);
      at += 32;
    }
  };
  const root = image.subarray(rootAt, dataAt);
  entry(0, label.toUpperCase(), 8, 0, 0, root);
  write(top, root, 32);
  for (let copy = 0; copy < 2; copy++) {
    const at = (1 + copy * kind.fat) * S;
    for (let i = 0; i < fat.length; i++) {
      const o = at + Math.floor(i * 1.5);
      if (i % 2) {
        image[o] = (image[o] & 0x0f) | ((fat[i] << 4) & 0xf0);
        image[o + 1] = fat[i] >> 4;
      } else {
        image[o] = fat[i] & 0xff;
        image[o + 1] = (image[o + 1] & 0xf0) | (fat[i] >> 8);
      }
    }
  }
  return image;
}
/** The files on a floppy image with FAT12 or FAT16. */
export function readFloppy(image: Uint8Array): DosFile[] {
  const v = new DataView(image.buffer, image.byteOffset, image.byteLength);
  const S = v.getUint16(11, true);
  const per = image[13];
  const reserved = v.getUint16(14, true);
  const fats = image[16];
  const roots = v.getUint16(17, true);
  const size = v.getUint16(22, true);
  if (S !== 512 || !per || !fats || !size || !roots || image.length < 40 * 1024) throw new ToolError('This disk has no directory that can be read.');
  const total = v.getUint16(19, true) || v.getUint32(32, true);
  const rootAt = (reserved + fats * size) * S;
  const dataAt = rootAt + roots * 32;
  const clusters = Math.floor((total * S - dataAt) / (per * S));
  const wide = clusters >= 4085;
  const after = (c: number) => {
    if (wide) return v.getUint16(reserved * S + c * 2, true);
    const w = v.getUint16(reserved * S + Math.floor(c * 1.5), true);
    return c % 2 ? w >> 4 : w & 0xfff;
  };
  const end = wide ? 0xfff8 : 0xff8;
  const chain = (first: number, most: number): Uint8Array => {
    const parts: Uint8Array[] = [];
    let n = 0;
    for (let c = first; c >= 2 && c < end && n < most && parts.length <= clusters; c = after(c)) {
      const at = dataAt + (c - 2) * per * S;
      const p = image.subarray(at, at + per * S);
      parts.push(p);
      n += p.length;
    }
    const out = new Uint8Array(Math.min(n, most));
    let at = 0;
    for (const p of parts) {
      out.set(p.subarray(0, out.length - at), at);
      at += p.length;
    }
    return out;
  };
  const out: DosFile[] = [];
  const list = (table: Uint8Array, before: string, depth: number) => {
    for (let o = 0; o + 32 <= table.length; o += 32) {
      if (table[o] === 0) break;
      const kind = table[o + 11];
      if (table[o] === 0xe5 || kind === 0x0f || kind & 8) continue;
      const part = (a: number, n: number) => String.fromCharCode(...table.subarray(o + a, o + a + n)).trimEnd();
      const [name, ext] = [part(0, 8), part(8, 3)];
      if (name.startsWith('.')) continue;
      const t = new DataView(table.buffer, table.byteOffset + o, 32);
      const path = before + (ext ? `${name}.${ext}` : name);
      if (kind & 0x10) {
        if (depth < 12) list(chain(t.getUint16(26, true), 1 << 20), `${path}/`, depth + 1);
      } else out.push({ path, contents: chain(t.getUint16(26, true), t.getUint32(28, true)) });
    }
  };
  list(image.subarray(rootAt, dataAt), '', 0);
  return out;
}
