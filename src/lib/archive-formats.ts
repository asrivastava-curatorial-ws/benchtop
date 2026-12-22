/**
 * Writers for ISO disc images (ISO 9660 with Joliet), Microsoft Cabinets
 * (MSZIP) and RAR 5 archives (stored, without compression), from the files
 * Archive Studio holds.  Written from ECMA-119 and Microsoft's Joliet notes,
 * the [MS-CAB] specification and RARLAB's RAR 5.0 archive format notes.
 */
import { crc32 } from './archive-common';
import type { Item } from './archive-studio';

const SECTOR = 2048;

interface Node {
  readonly name: string;
  readonly item: Item | null;
  readonly children: Node[];
  /** The children in Joliet's order. */
  jolietChildren: Node[];
  /** Directory number in the path tables (1 for the root). */
  number: number;
  jolietNumber: number;
  parent: Node | null;
  isoId: Uint8Array;
  jolietId: Uint8Array;
  extent: number;
  jolietExtent: number;
  sectors: number;
  jolietSectors: number;
}

function tree(items: readonly Item[]): Node {
  const make = (name: string, item: Item | null, parent: Node | null): Node => ({
    name,
    item,
    children: [],
    jolietChildren: [],
    number: 0,
    jolietNumber: 0,
    parent,
    isoId: new Uint8Array(0),
    jolietId: new Uint8Array(0),
    extent: 0,
    jolietExtent: 0,
    sectors: 0,
    jolietSectors: 0,
  });
  const root = make('', null, null);
  const dirs = new Map<string, Node>([['', root]]);
  const dirItems = new Map(items.filter((i) => i.dir).map((i) => [i.path, i]));
  const dirFor = (path: string): Node => {
    const known = dirs.get(path);
    if (known) return known;
    const cut = path.lastIndexOf('/');
    const parent = dirFor(cut < 0 ? '' : path.slice(0, cut));
    const node = make(path.slice(cut + 1), dirItems.get(path) ?? null, parent);
    parent.children.push(node);
    dirs.set(path, node);
    return node;
  };
  for (const i of [...items].sort((a, b) => a.path.localeCompare(b.path))) {
    if (i.dir) dirFor(i.path);
    else {
      const cut = i.path.lastIndexOf('/');
      const parent = dirFor(cut < 0 ? '' : i.path.slice(0, cut));
      parent.children.push(make(i.path.slice(cut + 1), i, parent));
    }
  }
  return root;
}

const isDirNode = (n: Node) => !n.item || n.item.dir;

/** ISO 9660 level 1 names (8.3, A–Z, 0–9 and _), made unique in their folder. */
function isoNames(dir: Node) {
  const taken = new Set<string>();
  const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  for (const child of dir.children) {
    const folder = isDirNode(child);
    const dot = folder ? -1 : child.name.lastIndexOf('.');
    const stem = clean(dot > 0 ? child.name.slice(0, dot) : child.name) || '_';
    const ext = dot > 0 ? clean(child.name.slice(dot + 1)).slice(0, 3) : '';
    let base = stem.slice(0, 8);
    for (let n = 1; ; n++) {
      const id = folder ? base : `${base}.${ext}`;
      if (!taken.has(id)) {
        taken.add(id);
        child.isoId = new TextEncoder().encode(folder ? id : `${id};1`);
        break;
      }
      const tag = String(n);
      base = stem.slice(0, 8 - tag.length) + tag;
    }
  }
  // ISO 9660 sorts by name, then extension, each padded with spaces.
  const key = (n: Node) => {
    const id = new TextDecoder().decode(n.isoId).replace(/;1$/, '');
    const dot = id.indexOf('.');
    return dot < 0 ? id.padEnd(8, ' ') : `${id.slice(0, dot).padEnd(8, ' ')}${id.slice(dot + 1).padEnd(3, ' ')}`;
  };
  dir.children.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

const ucs2 = (s: string) => {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[i * 2] = c >>> 8;
    out[i * 2 + 1] = c & 0xff;
  }
  return out;
};

/** Joliet names: the real names in UCS-2, up to 64 characters, made unique. */
function jolietNames(dir: Node) {
  const taken = new Set<string>();
  for (const child of dir.children) {
    const name = child.name.replace(/[*/:;?\\]/g, '_') || '_';
    const dot = isDirNode(child) ? -1 : name.lastIndexOf('.');
    const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : '';
    const stem = ext ? name.slice(0, dot) : name;
    let id = (stem.slice(0, 64 - ext.length) + ext).slice(0, 64);
    for (let n = 1; taken.has(id.toLowerCase()); n++) {
      const tag = `~${n}`;
      id = stem.slice(0, 64 - ext.length - tag.length) + tag + ext;
    }
    taken.add(id.toLowerCase());
    child.jolietId = ucs2(id);
  }
  const compare = (a: Uint8Array, b: Uint8Array) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
    return a.length - b.length;
  };
  dir.jolietChildren = [...dir.children].sort((a, b) => compare(a.jolietId, b.jolietId));
}

function recordLength(id: Uint8Array) {
  return 33 + id.length + (id.length % 2 === 0 ? 1 : 0);
}

function directorySectors(lengths: readonly number[]): number {
  let sectors = 1;
  let used = 0;
  for (const l of lengths) {
    if (used + l > SECTOR) {
      sectors++;
      used = 0;
    }
    used += l;
  }
  return sectors;
}

class Image {
  readonly bytes: Uint8Array;
  readonly view: DataView;
  constructor(sectors: number) {
    this.bytes = new Uint8Array(sectors * SECTOR);
    this.view = new DataView(this.bytes.buffer);
  }
  both16(at: number, v: number) {
    this.view.setUint16(at, v, true);
    this.view.setUint16(at + 2, v, false);
  }
  both32(at: number, v: number) {
    this.view.setUint32(at, v, true);
    this.view.setUint32(at + 4, v, false);
  }
  text(at: number, length: number, s: string) {
    for (let i = 0; i < length; i++) this.bytes[at + i] = i < s.length ? s.charCodeAt(i) & 0x7f : 0x20;
  }
  /** Space-padded UCS-2 text, for the Joliet descriptor. */
  wide(at: number, length: number, s: string) {
    for (let i = 0; i < length / 2; i++) this.view.setUint16(at + i * 2, i < s.length ? s.charCodeAt(i) : 0x20, false);
  }
  /** The 17-character dates of a volume descriptor. */
  longDate(at: number, d: Date | null) {
    const p = (n: number, w: number) => String(n).padStart(w, '0');
    const s = d ? `${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1, 2)}${p(d.getUTCDate(), 2)}${p(d.getUTCHours(), 2)}${p(d.getUTCMinutes(), 2)}${p(d.getUTCSeconds(), 2)}00` : '0000000000000000';
    this.text(at, 16, s);
    this.bytes[at + 16] = 0;
  }
  record(at: number, id: Uint8Array, extent: number, size: number, date: Date, dir: boolean): number {
    const length = recordLength(id);
    this.bytes[at] = length;
    this.both32(at + 2, extent);
    this.both32(at + 10, size);
    const year = Math.min(255, Math.max(0, date.getUTCFullYear() - 1900));
    this.bytes.set([year, date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), 0], at + 18);
    this.bytes[at + 25] = dir ? 2 : 0;
    this.both16(at + 28, 1);
    this.bytes[at + 32] = id.length;
    this.bytes.set(id, at + 33);
    return length;
  }
}

export interface IsoOptions {
  /** The disc's name (up to 32 letters; Joliet keeps 16). */
  readonly volume?: string;
  readonly date?: Date;
}

/** An ISO 9660 disc image with Joliet names, from the files and folders. */
export function writeIso(items: readonly Item[], options: IsoOptions = {}): Uint8Array {
  const now = options.date ?? new Date();
  const big = items.find((i) => !i.dir && i.data.length >= 2 ** 32);
  if (big) throw new Error(`${big.path} is 4 GB or larger, which an ISO 9660 image cannot hold in one piece.`);
  const root = tree(items);
  // Directories in path-table order: by depth, then parent, then name.
  const order: Node[] = [];
  for (const queue = [root]; queue.length; ) {
    const d = queue.shift() as Node;
    isoNames(d);
    jolietNames(d);
    d.number = order.push(d);
    queue.push(...d.children.filter(isDirNode));
  }
  const jolietOrder: Node[] = [];
  for (const queue = [root]; queue.length; ) {
    const d = queue.shift() as Node;
    d.jolietNumber = jolietOrder.push(d);
    queue.push(...d.jolietChildren.filter(isDirNode));
  }
  const files: Node[] = [];
  for (const d of order) files.push(...d.children.filter((c) => !isDirNode(c)));

  // Sizes of the directories (in both hierarchies) and path tables.
  for (const d of order) {
    d.sectors = directorySectors([34, 34, ...d.children.map((c) => recordLength(c.isoId))]);
    d.jolietSectors = directorySectors([34, 34, ...d.children.map((c) => recordLength(c.jolietId))]);
  }
  const pathTableSize = (wide: boolean) => order.reduce((s, d) => s + 8 + (d === root ? 2 : (wide ? d.jolietId : d.isoId).length + ((wide ? d.jolietId : d.isoId).length % 2)), 0);
  const isoPt = pathTableSize(false);
  const jolietPt = pathTableSize(true);
  const ptSectors = (n: number) => Math.ceil(n / SECTOR);

  let next = 19;
  const isoL = next;
  next += ptSectors(isoPt);
  const isoM = next;
  next += ptSectors(isoPt);
  const jolL = next;
  next += ptSectors(jolietPt);
  const jolM = next;
  next += ptSectors(jolietPt);
  for (const d of order) {
    d.extent = next;
    next += d.sectors;
  }
  for (const d of jolietOrder) {
    d.jolietExtent = next;
    next += d.jolietSectors;
  }
  for (const f of files) {
    const size = f.item?.data.length ?? 0;
    f.extent = size ? next : 0;
    f.jolietExtent = f.extent;
    next += Math.ceil(size / SECTOR);
  }
  const img = new Image(next);

  // Volume descriptors: primary, Joliet, terminator.
  const volume = (options.volume || 'BENCHTOP')
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_')
    .slice(0, 32);
  const descriptor = (sector: number, joliet: boolean) => {
    const at = sector * SECTOR;
    img.bytes[at] = joliet ? 2 : 1;
    img.text(at + 1, 5, 'CD001');
    img.bytes[at + 6] = 1;
    if (joliet) {
      img.wide(at + 8, 32, '');
      img.wide(at + 40, 32, (options.volume || 'Benchtop').slice(0, 16));
      img.bytes.set([0x25, 0x2f, 0x45], at + 88);
    } else {
      img.text(at + 8, 32, '');
      img.text(at + 40, 32, volume);
    }
    img.both32(at + 80, next);
    img.both16(at + 120, 1);
    img.both16(at + 124, 1);
    img.both16(at + 128, SECTOR);
    img.both32(at + 132, joliet ? jolietPt : isoPt);
    img.view.setUint32(at + 140, joliet ? jolL : isoL, true);
    img.view.setUint32(at + 148, joliet ? jolM : isoM, false);
    img.record(at + 156, new Uint8Array([0]), joliet ? root.jolietExtent : root.extent, (joliet ? root.jolietSectors : root.sectors) * SECTOR, now, true);
    for (const [offset, length] of [
      [190, 128],
      [318, 128],
      [446, 128],
      [574, 128],
      [702, 37],
      [739, 37],
      [776, 37],
    ] as const) {
      if (joliet) img.wide(at + offset, length - (length % 2), offset === 574 ? 'Benchtop Archive Studio' : '');
      else img.text(at + offset, length, offset === 574 ? 'BENCHTOP ARCHIVE STUDIO' : '');
    }
    img.longDate(at + 813, now);
    img.longDate(at + 830, now);
    img.longDate(at + 847, null);
    img.longDate(at + 864, now);
    img.bytes[at + 881] = 1;
  };
  descriptor(16, false);
  descriptor(17, true);
  img.bytes[18 * SECTOR] = 255;
  img.text(18 * SECTOR + 1, 5, 'CD001');
  img.bytes[18 * SECTOR + 6] = 1;

  // Path tables (little- and big-endian) for both hierarchies.
  const pathTable = (sector: number, littleEndian: boolean, joliet: boolean) => {
    let at = sector * SECTOR;
    for (const d of joliet ? jolietOrder : order) {
      const id = d === root ? new Uint8Array([0]) : joliet ? d.jolietId : d.isoId;
      img.bytes[at] = id.length;
      img.view.setUint32(at + 2, joliet ? d.jolietExtent : d.extent, littleEndian);
      img.view.setUint16(at + 6, d.parent ? (joliet ? d.parent.jolietNumber : d.parent.number) : 1, littleEndian);
      img.bytes.set(id, at + 8);
      at += 8 + id.length + (id.length % 2);
    }
  };
  pathTable(isoL, true, false);
  pathTable(isoM, false, false);
  pathTable(jolL, true, true);
  pathTable(jolM, false, true);

  // Directories.
  for (const joliet of [false, true]) {
    for (const d of order) {
      const start = (joliet ? d.jolietExtent : d.extent) * SECTOR;
      const size = (joliet ? d.jolietSectors : d.sectors) * SECTOR;
      const parent = d.parent ?? d;
      const when = d.item?.date ?? now;
      let at = start;
      at += img.record(at, new Uint8Array([0]), joliet ? d.jolietExtent : d.extent, size, when, true);
      at += img.record(at, new Uint8Array([1]), joliet ? parent.jolietExtent : parent.extent, (joliet ? parent.jolietSectors : parent.sectors) * SECTOR, parent.item?.date ?? now, true);
      for (const c of joliet ? d.jolietChildren : d.children) {
        const id = joliet ? c.jolietId : c.isoId;
        const length = recordLength(id);
        if (((at - start) % SECTOR) + length > SECTOR) at += SECTOR - ((at - start) % SECTOR);
        const dir = isDirNode(c);
        const extent = dir ? (joliet ? c.jolietExtent : c.extent) : c.extent;
        const bytes = dir ? (joliet ? c.jolietSectors : c.sectors) * SECTOR : (c.item?.data.length ?? 0);
        at += img.record(at, id, extent, bytes, c.item?.date ?? now, dir);
      }
    }
  }
  for (const f of files) if (f.item?.data.length) img.bytes.set(f.item.data, f.extent * SECTOR);
  return img.bytes;
}

/* ---------------------------------------------------------------- TAR -- */

const enc = new TextEncoder();

/** A pax extended-header record: "length key=value\n", where the length counts itself. */
function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  let length = enc.encode(body).length + 1;
  while (String(length).length + enc.encode(body).length !== length) length = String(length).length + enc.encode(body).length;
  return `${length}${body}`;
}

function tarHeader(name: Uint8Array, prefix: Uint8Array, size: number, mode: number, mtime: number, type: string): Uint8Array {
  const h = new Uint8Array(512);
  const octal = (at: number, width: number, value: number) =>
    h.set(
      enc.encode(
        `${Math.max(0, Math.floor(value))
          .toString(8)
          .padStart(width - 1, '0')}\0`,
      ),
      at,
    );
  h.set(name.subarray(0, 100), 0);
  octal(100, 8, mode & 0o7777);
  octal(108, 8, 0);
  octal(116, 8, 0);
  octal(124, 12, size);
  octal(136, 12, mtime);
  h.fill(0x20, 148, 156);
  h[156] = type.charCodeAt(0);
  h.set(enc.encode('ustar\0'), 257);
  h.set(enc.encode('00'), 263);
  h.set(prefix.subarray(0, 155), 345);
  let sum = 0;
  for (const b of h) sum += b;
  h.set(enc.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);
  return h;
}

/** A POSIX tar (ustar, with pax headers for long or non-ASCII names), as GNU tar and bsdtar write and read. */
export function writeTarPlain(items: readonly Item[]): Uint8Array {
  const entries = [...items].sort((a, b) => a.path.localeCompare(b.path));
  const blocks: Uint8Array[] = [];
  let total = 0;
  const push = (b: Uint8Array) => {
    blocks.push(b);
    total += b.length;
  };
  const padded = (data: Uint8Array) => {
    push(data);
    if (data.length % 512) push(new Uint8Array(512 - (data.length % 512)));
  };
  for (const e of entries) {
    const path = e.dir ? `${e.path}/` : e.path;
    const full = enc.encode(path);
    const mtime = Math.max(0, Math.floor(e.date.getTime() / 1000));
    const mode = e.mode ?? (e.dir ? 0o755 : 0o644);
    const size = e.dir ? 0 : e.data.length;
    let name = full;
    let prefix = new Uint8Array(0);
    const ascii = !/[^\x20-\x7e]/.test(path);
    if (full.length > 100 && ascii) {
      // ustar can split a long name at a slash: up to 155 bytes before it and 100 after.
      const cut = path.lastIndexOf('/', path.length - 2);
      for (let at = cut; at > 0; at = path.lastIndexOf('/', at - 1)) {
        if (at <= 155 && path.length - at - 1 <= 100) {
          prefix = enc.encode(path.slice(0, at));
          name = enc.encode(path.slice(at + 1));
          break;
        }
      }
    }
    if (!ascii || name.length > 100) {
      // A pax header carries the whole name (in UTF-8); the ustar fields keep a short stand-in.
      const record = enc.encode(paxRecord('path', path));
      const short = enc.encode(`PaxHeaders/${path.replace(/[^\x20-\x7e]/g, '_').slice(-80)}`);
      push(tarHeader(short, new Uint8Array(0), record.length, 0o644, mtime, 'x'));
      padded(record);
      name = enc.encode(path.replace(/[^\x20-\x7e]/g, '_').slice(-99));
      prefix = new Uint8Array(0);
    }
    push(tarHeader(name, prefix, size, mode, mtime, e.dir ? '5' : '0'));
    if (size) padded(e.data);
  }
  push(new Uint8Array(1024));
  // Whole records of 10 240 bytes, as tar programs write.
  if (total % 10240) push(new Uint8Array(10240 - (total % 10240)));
  const out = new Uint8Array(total);
  let at = 0;
  for (const b of blocks) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

/* ---------------------------------------------------------------- CAB -- */

/** [MS-CAB]'s checksum: 32-bit words XORed, the last few bytes taken in reverse. */
export function cabChecksum(bytes: Uint8Array, seed = 0): number {
  let csum = seed >>> 0;
  const whole = bytes.length - (bytes.length % 4);
  for (let i = 0; i < whole; i += 4) csum ^= ((bytes[i] as number) | ((bytes[i + 1] as number) << 8) | ((bytes[i + 2] as number) << 16) | ((bytes[i + 3] as number) << 24)) >>> 0;
  let tail = 0;
  for (let i = whole; i < bytes.length; i++) tail = (tail << 8) | (bytes[i] as number);
  return (csum ^ tail) >>> 0;
}

const dosDate = (d: Date) => ((Math.min(127, Math.max(0, d.getFullYear() - 1980)) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
const dosTime = (d: Date) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;

export interface CabOptions {
  /** MSZIP (deflate) or no compression. */
  readonly compress?: boolean;
  /** 0 to 9, for MSZIP. */
  readonly level?: number;
}

/** A Microsoft Cabinet with every file in one folder, compressed with MSZIP. */
export async function writeCab(items: readonly Item[], options: CabOptions = {}): Promise<Uint8Array> {
  const files = items.filter((i) => !i.dir).sort((a, b) => a.path.localeCompare(b.path));
  if (!files.length) throw new Error('A cabinet needs at least one file (it cannot hold empty folders).');
  if (files.length > 65535) throw new Error('A cabinet holds at most 65,535 files.');
  const total = files.reduce((s, f) => s + f.data.length, 0);
  if (total > 0x7fff8000) throw new Error('A cabinet holds at most 2 GB.');
  const compress = options.compress !== false;
  const { deflateSync } = await import('fflate');
  const names = files.map((f) => enc.encode(f.path.replace(/\//g, '\\')));

  // The folder's data, cut into blocks of 32 KB.
  const all = new Uint8Array(total);
  let at = 0;
  for (const f of files) {
    all.set(f.data, at);
    at += f.data.length;
  }
  const blocks: Uint8Array[] = [];
  for (let i = 0; i < total; i += 32768) {
    const chunk = all.subarray(i, Math.min(total, i + 32768));
    let body = chunk;
    if (compress) {
      const packed = deflateSync(chunk, { level: Math.min(9, Math.max(0, options.level ?? 6)) as 6 });
      body = new Uint8Array(packed.length + 2);
      body.set([0x43, 0x4b]);
      body.set(packed, 2);
    }
    const block = new Uint8Array(8 + body.length);
    const v = new DataView(block.buffer);
    v.setUint16(4, body.length, true);
    v.setUint16(6, chunk.length, true);
    block.set(body, 8);
    v.setUint32(0, cabChecksum(block.subarray(4, 8), cabChecksum(body)), true);
    blocks.push(block);
  }
  if (blocks.length > 65535) throw new Error('This is too much for one cabinet folder.');

  const headerSize = 36;
  const folderSize = 8;
  const fileEntries = files.reduce((s, _, i) => s + 16 + (names[i] as Uint8Array).length + 1, 0);
  const dataStart = headerSize + folderSize + fileEntries;
  const size = dataStart + blocks.reduce((s, b) => s + b.length, 0);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  out.set([0x4d, 0x53, 0x43, 0x46], 0);
  v.setUint32(8, size, true);
  v.setUint32(16, headerSize + folderSize, true);
  out[24] = 3;
  out[25] = 1;
  v.setUint16(26, 1, true);
  v.setUint16(28, files.length, true);
  v.setUint32(headerSize, dataStart, true);
  v.setUint16(headerSize + 4, blocks.length, true);
  v.setUint16(headerSize + 6, compress ? 1 : 0, true);
  let p = headerSize + folderSize;
  let offset = 0;
  files.forEach((f, i) => {
    const name = names[i] as Uint8Array;
    v.setUint32(p, f.data.length, true);
    v.setUint32(p + 4, offset, true);
    v.setUint16(p + 8, 0, true);
    v.setUint16(p + 10, dosDate(f.date), true);
    v.setUint16(p + 12, dosTime(f.date), true);
    // Archive, and "the name is UTF-8" when it is not plain ASCII.
    v.setUint16(p + 14, 0x20 | (name.some((b) => b > 0x7f) ? 0x80 : 0), true);
    out.set(name, p + 16);
    p += 16 + name.length + 1;
    offset += f.data.length;
  });
  for (const b of blocks) {
    out.set(b, p);
    p += b.length;
  }
  return out;
}

/* ---------------------------------------------------------------- RAR -- */

class Vbytes {
  parts: number[] = [];
  vint(value: number) {
    let v = value;
    do {
      let b = v % 128;
      v = Math.floor(v / 128);
      if (v > 0) b |= 0x80;
      this.parts.push(b);
    } while (v > 0);
  }
  u32(v: number) {
    for (let i = 0; i < 4; i++) this.parts.push((v >>> (8 * i)) & 0xff);
  }
  bytes(b: Uint8Array) {
    for (const x of b) this.parts.push(x);
  }
}

/** A whole RAR 5 block: CRC, size, then the header fields given. */
function rarBlock(fields: Vbytes): Uint8Array {
  const size = new Vbytes();
  size.vint(fields.parts.length);
  const body = Uint8Array.from([...size.parts, ...fields.parts]);
  const out = new Uint8Array(4 + body.length);
  new DataView(out.buffer).setUint32(0, crc32(body), true);
  out.set(body, 4);
  return out;
}

/** A RAR 5 archive with the files stored as they are (WinRAR's "Store"), with folders, dates and CRCs. */
export function writeRar(items: readonly Item[]): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])];
  const main = new Vbytes();
  main.vint(1); // main archive header
  main.vint(0); // header flags
  main.vint(0); // archive flags
  parts.push(rarBlock(main));
  const entries = [...items].sort((a, b) => (a.dir === b.dir ? a.path.localeCompare(b.path) : a.dir ? -1 : 1));
  for (const e of entries) {
    const h = new Vbytes();
    h.vint(2); // file header
    // A data area, empty for folders (libarchive insists on one, as WinRAR writes).
    h.vint(0x0002);
    h.vint(e.dir ? 0 : e.data.length);
    h.vint(e.dir ? 0x0001 | 0x0002 : 0x0002 | 0x0004); // directory / time / CRC
    h.vint(e.dir ? 0 : e.data.length);
    h.vint(e.mode ?? (e.dir ? 0o40755 : 0o100644));
    h.u32(Math.min(0xffffffff, Math.max(0, Math.floor(e.date.getTime() / 1000))));
    if (!e.dir) h.u32(crc32(e.data));
    h.vint(0); // compression: version 0, stored
    h.vint(1); // made on Unix (so the attributes are a Unix mode)
    const name = enc.encode(e.path);
    h.vint(name.length);
    h.bytes(name);
    parts.push(rarBlock(h));
    if (!e.dir && e.data.length) parts.push(e.data);
  }
  const end = new Vbytes();
  end.vint(5); // end of archive
  end.vint(0);
  end.vint(0);
  parts.push(rarBlock(end));
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
