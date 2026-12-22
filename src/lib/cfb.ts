/**
 * Compound files (Microsoft's "structured storage", MS-CFB): the container of
 * Office 97-2003 documents, Outlook messages (.msg) and Office Binder files.
 * A compound file is a small file system: storages (folders) holding streams
 * (files) and other storages.  This reads them into a tree and writes a tree
 * back (version 3, 512-byte sectors, small streams in the mini stream).
 */

export interface CfbStream {
  readonly kind: 'stream';
  readonly name: string;
  readonly data: Uint8Array;
}

export interface CfbStorage {
  readonly kind: 'storage';
  readonly name: string;
  /** The class id (16 bytes), as in the file. */
  readonly clsid: Uint8Array;
  readonly children: readonly CfbNode[];
}

export type CfbNode = CfbStream | CfbStorage;

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const FREE = 0xffffffff;
const END = 0xfffffffe;
const FAT_SECTOR = 0xfffffffd;
const DIFAT_SECTOR = 0xfffffffc;
const NONE = 0xffffffff;
const MINI_CUTOFF = 4096;

export const NULL_CLSID = new Uint8Array(16);

export function isCfb(bytes: Uint8Array): boolean {
  return bytes.length >= 512 && SIGNATURE.every((b, i) => bytes[i] === b);
}

/* ------------------------------------------------------------- clsids -- */

const hex2 = (n: number) => n.toString(16).padStart(2, '0');

/** A class id as text: {00020906-0000-0000-C000-000000000046}. */
export function clsidText(id: Uint8Array): string {
  const b = [...id].map(hex2);
  const le = (from: number, to: number) => b.slice(from, to).reverse().join('');
  return `${le(0, 4)}-${le(4, 6)}-${le(6, 8)}-${b.slice(8, 10).join('')}-${b.slice(10, 16).join('')}`.toUpperCase();
}

/** The bytes of a class id written as text (with or without braces). */
export function clsidBytes(text: string): Uint8Array {
  const h = text.replace(/[{}-]/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(h)) throw new Error(`Not a class id: ${text}`);
  const at = (i: number) => Number.parseInt(h.slice(i * 2, i * 2 + 2), 16);
  const order = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
  return Uint8Array.from(order.map(at));
}

/* ------------------------------------------------------------ reading -- */

interface DirEntry {
  name: string;
  type: number;
  left: number;
  right: number;
  child: number;
  clsid: Uint8Array;
  start: number;
  size: number;
}

/** Reads a compound file into its tree of storages and streams. */
export function readCfb(bytes: Uint8Array): CfbStorage {
  if (!isCfb(bytes)) throw new Error('This is not a compound file (OLE2 / structured storage).');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number) => (at + 4 <= bytes.length ? view.getUint32(at, true) : END);
  const major = view.getUint16(26, true);
  const sectorShift = view.getUint16(30, true);
  const sectorSize = 1 << sectorShift;
  if ((major !== 3 && major !== 4) || (sectorSize !== 512 && sectorSize !== 4096)) throw new Error('This compound file has a layout this reader does not know.');
  const miniSize = 1 << view.getUint16(32, true);
  const firstDir = u32(48);
  const firstMiniFat = u32(60);
  const miniFatCount = u32(64);
  let difatNext = u32(68);
  const difatCount = u32(72);
  const sectorCount = Math.floor((bytes.length - sectorSize) / sectorSize) + 1;
  const sectorAt = (n: number) => sectorSize * (n + 1);

  // The FAT's own sectors: 109 listed in the header, the rest in DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = u32(76 + i * 4);
    if (s !== FREE && s !== END) fatSectors.push(s);
  }
  const perSector = sectorSize / 4;
  for (let n = 0; n < difatCount && difatNext < sectorCount && n < 1_000_000; n++) {
    const base = sectorAt(difatNext);
    for (let i = 0; i < perSector - 1; i++) {
      const s = u32(base + i * 4);
      if (s !== FREE && s !== END) fatSectors.push(s);
    }
    difatNext = u32(base + (perSector - 1) * 4);
  }
  const fat: number[] = [];
  for (const s of fatSectors) {
    const base = sectorAt(s);
    for (let i = 0; i < perSector; i++) fat.push(u32(base + i * 4));
  }

  const chain = (start: number, table: readonly number[], limit: number): number[] => {
    const out: number[] = [];
    const seen = new Set<number>();
    for (let s = start; s !== END && s !== FREE && s < limit; s = table[s] ?? END) {
      if (seen.has(s)) throw new Error('This compound file is damaged (a sector chain loops).');
      seen.add(s);
      out.push(s);
    }
    return out;
  };
  const readChain = (start: number, size: number): Uint8Array => {
    const out = new Uint8Array(size);
    let at = 0;
    for (const s of chain(start, fat, sectorCount)) {
      if (at >= size) break;
      const take = Math.min(sectorSize, size - at);
      out.set(bytes.subarray(sectorAt(s), sectorAt(s) + take), at);
      at += take;
    }
    return out.subarray(0, at);
  };

  const dirSectors = chain(firstDir, fat, sectorCount);
  const dirBytes = new Uint8Array(dirSectors.length * sectorSize);
  dirSectors.forEach((s, i) => {
    dirBytes.set(bytes.subarray(sectorAt(s), sectorAt(s) + sectorSize), i * sectorSize);
  });
  const dv = new DataView(dirBytes.buffer);
  const entries: DirEntry[] = [];
  for (let at = 0; at + 128 <= dirBytes.length; at += 128) {
    const nameLength = Math.min(64, dv.getUint16(at + 64, true));
    let name = '';
    for (let i = 0; i + 2 < nameLength; i += 2) name += String.fromCharCode(dv.getUint16(at + i, true));
    entries.push({
      name,
      type: dirBytes[at + 66] as number,
      left: dv.getUint32(at + 68, true),
      right: dv.getUint32(at + 72, true),
      child: dv.getUint32(at + 76, true),
      clsid: dirBytes.slice(at + 80, at + 96),
      start: dv.getUint32(at + 116, true),
      size: major === 3 ? dv.getUint32(at + 120, true) : Number(dv.getBigUint64(at + 120, true)),
    });
  }
  const root = entries[0];
  if (root?.type !== 5) throw new Error('This compound file has no root storage.');

  const miniFat: number[] = [];
  for (const s of chain(firstMiniFat, fat, sectorCount).slice(0, miniFatCount)) {
    const base = sectorAt(s);
    for (let i = 0; i < perSector; i++) miniFat.push(u32(base + i * 4));
  }
  const miniStream = readChain(root.start, root.size);
  const miniCount = Math.ceil(miniStream.length / miniSize);
  const readMini = (start: number, size: number): Uint8Array => {
    const out = new Uint8Array(size);
    let at = 0;
    for (const s of chain(start, miniFat, miniCount)) {
      if (at >= size) break;
      const take = Math.min(miniSize, size - at);
      out.set(miniStream.subarray(s * miniSize, s * miniSize + take), at);
      at += take;
    }
    return out.subarray(0, at);
  };

  const visited = new Set<number>();
  const siblings = (start: number): number[] => {
    const out: number[] = [];
    const walk = (id: number, depth: number) => {
      if (id === NONE || id >= entries.length || visited.has(id) || depth > 512) return;
      visited.add(id);
      const e = entries[id] as DirEntry;
      walk(e.left, depth + 1);
      out.push(id);
      walk(e.right, depth + 1);
    };
    walk(start, 0);
    return out;
  };
  const build = (id: number): CfbNode | null => {
    const e = entries[id] as DirEntry;
    if (e.type === 2) {
      const size = Math.min(e.size, bytes.length * 2);
      return { kind: 'stream', name: e.name, data: size < MINI_CUTOFF ? readMini(e.start, size) : readChain(e.start, size) };
    }
    if (e.type === 1 || e.type === 5) {
      const children = siblings(e.child)
        .map(build)
        .filter((n): n is CfbNode => n !== null);
      return { kind: 'storage', name: e.name, clsid: e.clsid, children };
    }
    return null;
  };
  visited.add(0);
  return build(0) as CfbStorage;
}

/** A child of a storage by name (compared as compound files do, ignoring case). */
export function child(storage: CfbStorage, name: string): CfbNode | undefined {
  const want = name.toUpperCase();
  return storage.children.find((c) => c.name.toUpperCase() === want);
}

export function streamAt(storage: CfbStorage, path: string): Uint8Array | null {
  let at: CfbNode | undefined = storage;
  for (const part of path.split('/')) {
    if (at?.kind !== 'storage') return null;
    at = child(at, part);
  }
  return at?.kind === 'stream' ? at.data : null;
}

/* ------------------------------------------------------------ writing -- */

/** Compound files order names by length, then by upper-case characters. */
function compareNames(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  const x = a.toUpperCase();
  const y = b.toUpperCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

interface Flat {
  node: CfbNode;
  left: number;
  right: number;
  child: number;
  start: number;
  size: number;
}

/** Writes a tree as a compound file (version 3). */
export function writeCfb(root: CfbStorage): Uint8Array {
  const S = 512;
  const flat: Flat[] = [];
  const add = (node: CfbNode): number => {
    const id = flat.length;
    flat.push({ node, left: NONE, right: NONE, child: NONE, start: END, size: node.kind === 'stream' ? node.data.length : 0 });
    if (node.kind === 'storage') {
      const names = new Set<string>();
      for (const c of node.children) {
        if (c.name.length > 31) throw new Error(`"${c.name}" is too long a name for a compound file (31 characters at most).`);
        const key = c.name.toUpperCase();
        if (names.has(key)) throw new Error(`"${c.name}" appears twice in one storage.`);
        names.add(key);
      }
      const ids = [...node.children].sort((a, b) => compareNames(a.name, b.name)).map(add);
      // A balanced binary tree with every node black, which the format allows.
      const tree = (from: number, to: number): number => {
        if (from > to) return NONE;
        const mid = (from + to) >> 1;
        const e = flat[ids[mid] as number] as Flat;
        e.left = tree(from, mid - 1);
        e.right = tree(mid + 1, to);
        return ids[mid] as number;
      };
      (flat[id] as Flat).child = tree(0, ids.length - 1);
    }
    return id;
  };
  add({ ...root, name: 'Root Entry' });

  // Small streams go in the mini stream (64-byte sectors), the rest in sectors of their own.
  const miniFat: number[] = [];
  const miniParts: Uint8Array[] = [];
  let miniSectors = 0;
  const big: Flat[] = [];
  for (const e of flat) {
    if (e.node.kind !== 'stream' || e.size === 0) continue;
    if (e.size < MINI_CUTOFF) {
      const n = Math.ceil(e.size / 64);
      e.start = miniSectors;
      for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? END : miniSectors + i + 1);
      const padded = new Uint8Array(n * 64);
      padded.set(e.node.data);
      miniParts.push(padded);
      miniSectors += n;
    } else big.push(e);
  }
  const miniStreamSize = miniSectors * 64;
  const sectors = (n: number) => Math.ceil(n / S);
  const miniStreamSectors = sectors(miniStreamSize);
  const miniFatSectors = sectors(miniFat.length * 4);
  const dirSectors = sectors(flat.length * 128);
  const bigSectors = big.reduce((sum, e) => sum + sectors(e.size), 0);
  const content = miniStreamSectors + bigSectors + miniFatSectors + dirSectors;
  // The FAT must also list its own sectors and those of the DIFAT.
  let fatSectors = 1;
  let difatSectors = 0;
  for (;;) {
    difatSectors = fatSectors > 109 ? Math.ceil((fatSectors - 109) / 127) : 0;
    const need = Math.ceil((content + fatSectors + difatSectors) / 128);
    if (need <= fatSectors) break;
    fatSectors = need;
  }
  const total = content + fatSectors + difatSectors;
  const fat = new Array<number>(fatSectors * 128).fill(FREE);
  let next = 0;
  const allocate = (count: number): number => {
    if (!count) return END;
    const start = next;
    for (let i = 0; i < count; i++) fat[start + i] = i === count - 1 ? END : start + i + 1;
    next += count;
    return start;
  };
  const rootEntry = flat[0] as Flat;
  rootEntry.start = allocate(miniStreamSectors);
  rootEntry.size = miniStreamSize;
  if (!miniStreamSectors) rootEntry.start = END;
  for (const e of big) e.start = allocate(sectors(e.size));
  const miniFatStart = allocate(miniFatSectors);
  const dirStart = allocate(dirSectors);
  const fatStart = next;
  for (let i = 0; i < fatSectors; i++) fat[next++] = FAT_SECTOR;
  const difatStart = next;
  for (let i = 0; i < difatSectors; i++) fat[next++] = DIFAT_SECTOR;

  const out = new Uint8Array(S * (total + 1));
  const view = new DataView(out.buffer);
  const at = (sector: number) => S * (sector + 1);
  // Header.
  out.set(SIGNATURE, 0);
  view.setUint16(24, 0x003e, true);
  view.setUint16(26, 3, true);
  view.setUint16(28, 0xfffe, true);
  view.setUint16(30, 9, true);
  view.setUint16(32, 6, true);
  view.setUint32(44, fatSectors, true);
  view.setUint32(48, dirStart, true);
  view.setUint32(56, MINI_CUTOFF, true);
  view.setUint32(60, miniFatSectors ? miniFatStart : END, true);
  view.setUint32(64, miniFatSectors, true);
  view.setUint32(68, difatSectors ? difatStart : END, true);
  view.setUint32(72, difatSectors, true);
  for (let i = 0; i < 109; i++) view.setUint32(76 + i * 4, i < fatSectors ? fatStart + i : FREE, true);
  // Mini stream and big streams.
  let pos = rootEntry.start === END ? 0 : at(rootEntry.start);
  for (const part of miniParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const e of big) out.set((e.node as CfbStream).data, at(e.start));
  // Mini FAT.
  for (let i = 0; i < miniFatSectors * 128; i++) view.setUint32(at(miniFatStart) + i * 4, miniFat[i] ?? FREE, true);
  // Directory.
  for (let i = 0; i < dirSectors * 4; i++) {
    const base = at(dirStart) + i * 128;
    const e = flat[i];
    if (!e) {
      view.setUint32(base + 68, NONE, true);
      view.setUint32(base + 72, NONE, true);
      view.setUint32(base + 76, NONE, true);
      continue;
    }
    const name = e.node.name;
    for (let j = 0; j < name.length; j++) view.setUint16(base + j * 2, name.charCodeAt(j), true);
    view.setUint16(base + 64, (name.length + 1) * 2, true);
    out[base + 66] = i === 0 ? 5 : e.node.kind === 'storage' ? 1 : 2;
    out[base + 67] = 1;
    view.setUint32(base + 68, e.left, true);
    view.setUint32(base + 72, e.right, true);
    view.setUint32(base + 76, e.child, true);
    if (e.node.kind === 'storage') out.set(e.node.clsid.subarray(0, 16), base + 80);
    view.setUint32(base + 116, e.node.kind === 'stream' || i === 0 ? e.start : 0, true);
    view.setUint32(base + 120, e.node.kind === 'stream' || i === 0 ? e.size : 0, true);
  }
  // FAT and DIFAT.
  for (let i = 0; i < fatSectors * 128; i++) view.setUint32(at(fatStart) + i * 4, fat[i] ?? FREE, true);
  for (let d = 0; d < difatSectors; d++) {
    const base = at(difatStart + d);
    for (let i = 0; i < 127; i++) {
      const n = 109 + d * 127 + i;
      view.setUint32(base + i * 4, n < fatSectors ? fatStart + n : FREE, true);
    }
    view.setUint32(base + 127 * 4, d === difatSectors - 1 ? END : difatStart + d + 1, true);
  }
  return out;
}

/** A stream node. */
export const stream = (name: string, data: Uint8Array): CfbStream => ({ kind: 'stream', name, data });

/** A storage node. */
export const storage = (name: string, children: readonly CfbNode[], clsid: Uint8Array = NULL_CLSID): CfbStorage => ({ kind: 'storage', name, clsid, children });
