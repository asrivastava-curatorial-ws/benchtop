/**
 * Zip files written as they are made and read a piece at a time, so that a book of several gigabytes
 * never has to fit in memory. Sound and pictures are stored, text is packed; past 4 GB it is ZIP64.
 */
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { crc32 } from '../archive-common';

const MAX32 = 0xffffffff;
const DOS_DATE = (d: Date) => (Math.max(0, d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
const DOS_TIME = (d: Date) => (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);

interface Entry {
  name: Uint8Array;
  method: 0 | 8;
  /** The checksum and sizes follow the data. */
  later: boolean;
  crc: number;
  packed: number;
  size: number;
  at: number;
}

export class ZipWriter {
  private at = 0;
  private readonly entries: Entry[] = [];
  private open: (Entry & { long: boolean }) | null = null;
  private readonly made = new Date();

  constructor(private readonly write: (bytes: Uint8Array) => Promise<void> | void) {}

  private async out(bytes: Uint8Array): Promise<void> {
    this.at += bytes.length;
    await this.write(bytes);
  }
  private localHeader(e: Entry, long: boolean): Uint8Array {
    const extra = long ? 20 : 0;
    const h = new Uint8Array(30 + e.name.length + extra);
    const v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, long ? 45 : 20, true);
    v.setUint16(6, 0x0800 | (e.later ? 8 : 0), true);
    v.setUint16(8, e.method, true);
    v.setUint16(10, DOS_TIME(this.made), true);
    v.setUint16(12, DOS_DATE(this.made), true);
    if (!e.later) v.setUint32(14, e.crc, true);
    v.setUint32(18, long ? MAX32 : e.packed, true);
    v.setUint32(22, long ? MAX32 : e.size, true);
    v.setUint16(26, e.name.length, true);
    v.setUint16(28, extra, true);
    h.set(e.name, 30);
    if (long) {
      const p = 30 + e.name.length;
      v.setUint16(p, 1, true);
      v.setUint16(p + 2, 16, true);
      v.setBigUint64(p + 4, BigInt(e.size), true);
      v.setBigUint64(p + 12, BigInt(e.packed), true);
    }
    return h;
  }

  /** A whole file. */
  async add(path: string, data: string | Uint8Array): Promise<void> {
    const bytes = typeof data === 'string' ? strToU8(data) : data;
    const plain = path === 'mimetype' || /\.(mp3|m4a|m4b|opus|ogg|flac|wav|jpe?g|png|webp|zip|epub)$/i.test(path);
    const packed = plain ? bytes : deflateSync(bytes, { level: 6 });
    const smaller = packed.length < bytes.length;
    const e: Entry = { name: strToU8(path), method: smaller ? 8 : 0, later: false, crc: crc32(bytes), packed: smaller ? packed.length : bytes.length, size: bytes.length, at: this.at };
    await this.out(this.localHeader(e, false));
    await this.out(smaller ? packed : bytes);
    this.entries.push(e);
  }

  /** A file in pieces: begin(), then piece() until end(). `size` is only needed for files that may pass 4 GB. */
  async begin(path: string, size = 0): Promise<void> {
    const long = size >= MAX32 - 1024;
    this.open = { name: strToU8(path), method: 0, later: true, crc: 0, packed: 0, size: 0, at: this.at, long };
    await this.out(this.localHeader(this.open, long));
  }
  async piece(bytes: Uint8Array): Promise<void> {
    const e = this.open;
    if (!e || !bytes.length) return;
    e.crc = crc32(bytes, e.crc);
    e.size += bytes.length;
    e.packed += bytes.length;
    await this.out(bytes);
  }
  async end(): Promise<void> {
    const e = this.open;
    if (!e) return;
    this.open = null;
    const d = new Uint8Array(e.long ? 24 : 16);
    const v = new DataView(d.buffer);
    v.setUint32(0, 0x08074b50, true);
    v.setUint32(4, e.crc, true);
    if (e.long) {
      v.setBigUint64(8, BigInt(e.packed), true);
      v.setBigUint64(16, BigInt(e.size), true);
    } else {
      if (e.size > MAX32) throw new Error('A file in the ZIP passed 4 GB.');
      v.setUint32(8, e.packed, true);
      v.setUint32(12, e.size, true);
    }
    await this.out(d);
    this.entries.push(e);
  }

  async close(): Promise<void> {
    const start = this.at;
    for (const e of this.entries) {
      const big = [e.size, e.packed, e.at].map((n) => n >= MAX32);
      const extra = big.some(Boolean) ? 4 + big.filter(Boolean).length * 8 : 0;
      const h = new Uint8Array(46 + e.name.length + extra);
      const v = new DataView(h.buffer);
      v.setUint32(0, 0x02014b50, true);
      v.setUint16(4, extra ? 45 : 20, true);
      v.setUint16(6, extra ? 45 : 20, true);
      v.setUint16(8, 0x0800 | (e.later ? 8 : 0), true);
      v.setUint16(10, e.method, true);
      v.setUint16(12, DOS_TIME(this.made), true);
      v.setUint16(14, DOS_DATE(this.made), true);
      v.setUint32(16, e.crc, true);
      v.setUint32(20, big[1] ? MAX32 : e.packed, true);
      v.setUint32(24, big[0] ? MAX32 : e.size, true);
      v.setUint16(28, e.name.length, true);
      v.setUint16(30, extra, true);
      v.setUint32(42, big[2] ? MAX32 : e.at, true);
      h.set(e.name, 46);
      if (extra) {
        let p = 46 + e.name.length;
        v.setUint16(p, 1, true);
        v.setUint16(p + 2, extra - 4, true);
        p += 4;
        [e.size, e.packed, e.at].forEach((n, i) => {
          if (!big[i]) return;
          v.setBigUint64(p, BigInt(n), true);
          p += 8;
        });
      }
      await this.out(h);
    }
    const size = this.at - start;
    const count = this.entries.length;
    if (start >= MAX32 || size >= MAX32 || count >= 0xffff) {
      const at = this.at;
      const z = new Uint8Array(76);
      const v = new DataView(z.buffer);
      v.setUint32(0, 0x06064b50, true);
      v.setBigUint64(4, 44n, true);
      v.setUint16(12, 45, true);
      v.setUint16(14, 45, true);
      v.setBigUint64(24, BigInt(count), true);
      v.setBigUint64(32, BigInt(count), true);
      v.setBigUint64(40, BigInt(size), true);
      v.setBigUint64(48, BigInt(start), true);
      v.setUint32(56, 0x07064b50, true);
      v.setBigUint64(64, BigInt(at), true);
      v.setUint32(72, 1, true);
      await this.out(z);
    }
    const e = new Uint8Array(22);
    const v = new DataView(e.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, Math.min(count, 0xffff), true);
    v.setUint16(10, Math.min(count, 0xffff), true);
    v.setUint32(12, Math.min(size, MAX32), true);
    v.setUint32(16, Math.min(start, MAX32), true);
    await this.out(e);
  }
}

export interface ZipEntry {
  readonly name: string;
  readonly size: number;
  /** The contents, to be read in pieces; what is stored unpacked is not read until then. */
  readonly data: () => Promise<Blob>;
  readonly bytes: () => Promise<Uint8Array>;
}

/** Lists a zip file's contents without reading them. */
export async function openZip(file: Blob): Promise<ZipEntry[]> {
  const bytesAt = async (from: number, to: number) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  const wrong = () => new Error('This file is damaged or is not a ZIP file.');
  const tail = await bytesAt(Math.max(0, file.size - 65600), file.size);
  let end = tail.length - 22;
  const t = new DataView(tail.buffer);
  while (end >= 0 && t.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw wrong();
  let count = t.getUint16(end + 10, true);
  let size = t.getUint32(end + 12, true);
  let start = t.getUint32(end + 16, true);
  if (end >= 20 && t.getUint32(end - 20, true) === 0x07064b50) {
    const at = Number(t.getBigUint64(end - 12, true));
    const z = await bytesAt(at, at + 56);
    const v = new DataView(z.buffer);
    if (z.length < 56 || v.getUint32(0, true) !== 0x06064b50) throw wrong();
    count = Number(v.getBigUint64(32, true));
    size = Number(v.getBigUint64(40, true));
    start = Number(v.getBigUint64(48, true));
  }
  if (size > 1 << 28 || start + size > file.size) throw wrong();
  const dir = await bytesAt(start, start + size);
  const v = new DataView(dir.buffer);
  const list: ZipEntry[] = [];
  for (let p = 0, i = 0; i < count; i++) {
    if (p + 46 > dir.length || v.getUint32(p, true) !== 0x02014b50) throw wrong();
    const method = v.getUint16(p + 10, true);
    let packed = v.getUint32(p + 20, true);
    let full = v.getUint32(p + 24, true);
    const n = v.getUint16(p + 28, true);
    const x = v.getUint16(p + 30, true);
    let at = v.getUint32(p + 42, true);
    const name = strFromU8(dir.subarray(p + 46, p + 46 + n));
    for (let q = p + 46 + n; q + 4 <= p + 46 + n + x; ) {
      const id = v.getUint16(q, true);
      const length = v.getUint16(q + 2, true);
      if (id === 1) {
        let w = q + 4;
        const next = () => {
          const value = Number(v.getBigUint64(w, true));
          w += 8;
          return value;
        };
        if (full === MAX32) full = next();
        if (packed === MAX32) packed = next();
        if (at === MAX32) at = next();
      }
      q += 4 + length;
    }
    p += 46 + n + x + v.getUint16(p + 32, true);
    const raw = async () => {
      const h = await bytesAt(at, at + 30);
      const l = new DataView(h.buffer);
      if (h.length < 30 || l.getUint32(0, true) !== 0x04034b50) throw wrong();
      const from = at + 30 + l.getUint16(26, true) + l.getUint16(28, true);
      return file.slice(from, from + packed);
    };
    const bytes = async () => {
      const inside = new Uint8Array(await (await raw()).arrayBuffer());
      if (method === 0) return inside;
      if (method !== 8 || full > 1 << 30) throw new Error(`${name} is packed in a way that is not read here.`);
      return inflateSync(inside, { out: new Uint8Array(full) });
    };
    const data = async () => (method === 0 ? raw() : new Blob([(await bytes()) as BlobPart]));
    list.push({ name, size: full, data, bytes });
  }
  return list;
}
