/**
 * LZ4 frames (the .lz4 files the lz4 program writes): compression with
 * independent 4 MB blocks, the content size and checksum; decompression of
 * frames one after another, skippable frames and the legacy format.
 * Written from the LZ4 frame and block format descriptions.
 */

const P1 = 2654435761;
const P2 = 2246822519;
const P3 = 3266489917;
const P4 = 668265263;
const P5 = 374761393;

const rotl = (x: number, r: number) => ((x << r) | (x >>> (32 - r))) >>> 0;
const read32 = (b: Uint8Array, i: number) => ((b[i] as number) | ((b[i + 1] as number) << 8) | ((b[i + 2] as number) << 16) | ((b[i + 3] as number) << 24)) >>> 0;

/** xxHash32. */
export function xxh32(data: Uint8Array, seed = 0, start = 0, end = data.length): number {
  const len = end - start;
  let i = start;
  let h: number;
  if (len >= 16) {
    let v1 = (seed + P1 + P2) >>> 0;
    let v2 = (seed + P2) >>> 0;
    let v3 = seed >>> 0;
    let v4 = (seed - P1) >>> 0;
    const round = (acc: number, input: number) => Math.imul(rotl((acc + Math.imul(input, P2)) >>> 0, 13), P1) >>> 0;
    for (; i <= end - 16; i += 16) {
      v1 = round(v1, read32(data, i));
      v2 = round(v2, read32(data, i + 4));
      v3 = round(v3, read32(data, i + 8));
      v4 = round(v4, read32(data, i + 12));
    }
    h = (rotl(v1, 1) + rotl(v2, 7) + rotl(v3, 12) + rotl(v4, 18)) >>> 0;
  } else h = (seed + P5) >>> 0;
  h = (h + len) >>> 0;
  for (; i + 4 <= end; i += 4) h = Math.imul(rotl((h + Math.imul(read32(data, i), P3)) >>> 0, 17), P4) >>> 0;
  for (; i < end; i++) h = Math.imul(rotl((h + Math.imul(data[i] as number, P5)) >>> 0, 11), P1) >>> 0;
  h = Math.imul(h ^ (h >>> 15), P2) >>> 0;
  h = Math.imul(h ^ (h >>> 13), P3) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

const MAGIC = 0x184d2204;
const LEGACY = 0x184c2102;
const BLOCK = 4 << 20;
const MIN_MATCH = 4;
const LAST_LITERALS = 5;
const MF_LIMIT = 12;

class Out {
  buf: Uint8Array;
  length = 0;
  constructor(size: number) {
    this.buf = new Uint8Array(Math.max(256, size));
  }
  room(n: number) {
    if (this.length + n <= this.buf.length) return;
    const bigger = new Uint8Array(Math.max(this.length + n, this.buf.length * 2));
    bigger.set(this.buf.subarray(0, this.length));
    this.buf = bigger;
  }
  byte(b: number) {
    this.room(1);
    this.buf[this.length++] = b;
  }
  u32(v: number) {
    this.room(4);
    for (let k = 0; k < 4; k++) this.buf[this.length++] = (v >>> (8 * k)) & 0xff;
  }
  bytes(b: Uint8Array) {
    this.room(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

function writeLength(out: Uint8Array, at: number, n: number): number {
  let o = at;
  for (; n >= 255; n -= 255) out[o++] = 255;
  out[o++] = n;
  return o;
}

/** One block on its own; returns its length in `dst`, or 0 when it does not get smaller. */
function compressBlock(src: Uint8Array, start: number, end: number, dst: Uint8Array, table: Int32Array): number {
  table.fill(0);
  let o = 0;
  let anchor = start;
  let ip = start;
  const mfLimit = end - MF_LIMIT;
  const matchLimit = end - LAST_LITERALS;
  const emit = (literalEnd: number, offset: number, matchLength: number) => {
    const literals = literalEnd - anchor;
    const tokenAt = o++;
    let token = Math.min(literals, 15) << 4;
    if (literals >= 15) o = writeLength(dst, o, literals - 15);
    dst.set(src.subarray(anchor, literalEnd), o);
    o += literals;
    if (offset) {
      dst[o++] = offset & 0xff;
      dst[o++] = offset >>> 8;
      const ml = matchLength - MIN_MATCH;
      token |= Math.min(ml, 15);
      if (ml >= 15) o = writeLength(dst, o, ml - 15);
    }
    dst[tokenAt] = token;
  };
  while (ip < mfLimit) {
    const seq = read32(src, ip);
    const h = Math.imul(seq, 2654435761) >>> 16;
    const ref = (table[h] as number) - 1;
    table[h] = ip + 1;
    if (ref >= start && ip - ref <= 65535 && read32(src, ref) === seq) {
      let len = MIN_MATCH;
      while (ip + len < matchLimit && src[ip + len] === src[ref + len]) len++;
      emit(ip, ip - ref, len);
      ip += len;
      anchor = ip;
      if (ip < mfLimit) table[Math.imul(read32(src, ip - 2), 2654435761) >>> 16] = ip - 2 + 1;
    } else ip += 1 + ((ip - anchor) >>> 6);
    if (o > end - start) return 0;
  }
  emit(end, 0, 0);
  return o < end - start ? o : 0;
}

/** An LZ4 frame, as `lz4` writes one: independent 4 MB blocks, with the content size and checksum. */
export function compressLz4(data: Uint8Array): Uint8Array {
  const out = new Out(data.length + (data.length >>> 8) + 64);
  out.u32(MAGIC);
  const descriptor = new Uint8Array(10);
  descriptor[0] = 0x40 | 0x20 | 0x08 | 0x04; // version 1, independent blocks, content size, content checksum
  descriptor[1] = 7 << 4; // 4 MB blocks
  new DataView(descriptor.buffer).setBigUint64(2, BigInt(data.length), true);
  out.bytes(descriptor);
  out.byte((xxh32(descriptor) >>> 8) & 0xff);
  const table = new Int32Array(1 << 16);
  const scratch = new Uint8Array(BLOCK + (BLOCK >>> 7) + 64);
  for (let at = 0; at < data.length; at += BLOCK) {
    const end = Math.min(data.length, at + BLOCK);
    const n = end - at >= 13 ? compressBlock(data, at, end, scratch, table) : 0;
    if (n) {
      out.u32(n);
      out.bytes(scratch.subarray(0, n));
    } else {
      out.u32((0x80000000 | (end - at)) >>> 0);
      out.bytes(data.subarray(at, end));
    }
  }
  out.u32(0);
  out.u32(xxh32(data));
  return out.done();
}

function decodeBlock(src: Uint8Array, start: number, end: number, out: Out, floor: number) {
  let i = start;
  const fail = () => new Error('The LZ4 data is damaged.');
  while (i < end) {
    const token = src[i++] as number;
    let literals = token >>> 4;
    if (literals === 15) {
      let b: number;
      do {
        if (i >= end) throw fail();
        b = src[i++] as number;
        literals += b;
      } while (b === 255);
    }
    if (i + literals > end) throw fail();
    out.room(literals);
    out.buf.set(src.subarray(i, i + literals), out.length);
    out.length += literals;
    i += literals;
    if (i >= end) break;
    if (i + 2 > end) throw fail();
    const offset = (src[i] as number) | ((src[i + 1] as number) << 8);
    i += 2;
    let length = token & 15;
    if (length === 15) {
      let b: number;
      do {
        if (i >= end) throw fail();
        b = src[i++] as number;
        length += b;
      } while (b === 255);
    }
    length += MIN_MATCH;
    if (offset === 0 || out.length - offset < floor) throw fail();
    out.room(length);
    const buf = out.buf;
    let from = out.length - offset;
    let to = out.length;
    if (offset >= length) buf.copyWithin(to, from, from + length);
    else for (const stop = to + length; to < stop; ) buf[to++] = buf[from++] as number;
    out.length += length;
  }
}

export const isLz4 = (bytes: Uint8Array) => read32(bytes, 0) === MAGIC || read32(bytes, 0) === LEGACY;

/** Unpacks LZ4 frames (and skippable or legacy frames) one after another. */
export function decompressLz4(src: Uint8Array): Uint8Array {
  const out = new Out(src.length * 3);
  let i = 0;
  const fail = (why: string) => new Error(`The LZ4 data is damaged (${why}).`);
  while (i + 4 <= src.length) {
    const magic = read32(src, i);
    i += 4;
    if (magic >= 0x184d2a50 && magic <= 0x184d2a5f) {
      i += 4 + read32(src, i);
      continue;
    }
    if (magic === LEGACY) {
      while (i + 4 <= src.length) {
        const size = read32(src, i);
        if (size === MAGIC || size === LEGACY || (size >= 0x184d2a50 && size <= 0x184d2a5f)) break;
        i += 4;
        if (i + size > src.length) throw fail('a block runs past the end');
        decodeBlock(src, i, i + size, out, out.length);
        i += size;
      }
      continue;
    }
    if (magic !== MAGIC) {
      if (out.length && src.subarray(i - 4).every((b) => b === 0)) break;
      throw fail('not an LZ4 frame');
    }
    const flg = src[i] as number;
    const bd = src[i + 1] as number;
    if (flg >>> 6 !== 1) throw fail('unknown version');
    const blockSums = (flg & 0x10) !== 0;
    const sizeKnown = (flg & 0x08) !== 0;
    const contentSum = (flg & 0x04) !== 0;
    if (flg & 0x01) throw new Error('This LZ4 file needs a dictionary, which Benchtop does not have.');
    const maxBlock = [0, 0, 0, 0, 64 << 10, 256 << 10, 1 << 20, 4 << 20][(bd >>> 4) & 7] ?? 0;
    if (!maxBlock) throw fail('block size');
    const descEnd = i + 2 + (sizeKnown ? 8 : 0);
    if (descEnd >= src.length) throw fail('cut short');
    if (((xxh32(src, 0, i, descEnd) >>> 8) & 0xff) !== src[descEnd]) throw fail('header checksum');
    if (sizeKnown) out.room(Math.min(Number(new DataView(src.buffer, src.byteOffset + i + 2, 8).getBigUint64(0, true)), src.length * 256 + 1024));
    i = descEnd + 1;
    const frameStart = out.length;
    for (;;) {
      if (i + 4 > src.length) throw fail('cut short');
      const word = read32(src, i);
      i += 4;
      if (word === 0) break;
      const size = word & 0x7fffffff;
      if (size > maxBlock || i + size + (blockSums ? 4 : 0) > src.length) throw fail('block size');
      if (blockSums && xxh32(src, 0, i, i + size) !== read32(src, i + size)) throw fail('block checksum');
      if (word & 0x80000000) {
        out.room(size);
        out.buf.set(src.subarray(i, i + size), out.length);
        out.length += size;
      } else decodeBlock(src, i, i + size, out, frameStart);
      i += size + (blockSums ? 4 : 0);
    }
    if (contentSum) {
      if (i + 4 > src.length) throw fail('cut short');
      if (xxh32(out.buf, 0, frameStart, out.length) !== read32(src, i)) throw fail('content checksum');
      i += 4;
    }
  }
  return out.done();
}
