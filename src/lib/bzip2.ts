/**
 * bzip2 decompression (blocks of Huffman-coded move-to-front values over a
 * Burrows–Wheeler transform), written from the format as bzip2 1.0 writes it.
 * Streams joined one after another (as pbzip2 writes them) are read in turn.
 */

class BitReader {
  private buf = 0;
  private n = 0;
  pos: number;

  constructor(
    private readonly bytes: Uint8Array,
    start = 0,
  ) {
    this.pos = start;
  }

  /** Up to 24 bits, most significant first. */
  bits(k: number): number {
    while (this.n < k) {
      if (this.pos >= this.bytes.length) throw new Error('The bzip2 data ends too soon.');
      this.buf = (this.buf << 8) | (this.bytes[this.pos++] as number);
      this.n += 8;
    }
    this.n -= k;
    const v = this.buf >>> this.n;
    this.buf &= (1 << this.n) - 1;
    return v;
  }

  bit(): number {
    return this.bits(1);
  }

  /** Drops the bits left in the current byte. */
  align() {
    this.n = 0;
    this.buf = 0;
  }

  get atEnd(): boolean {
    return this.n === 0 && this.pos >= this.bytes.length;
  }
}

let crcTable: Uint32Array | null = null;

/** bzip2's CRC-32: the same polynomial as zlib's, most significant bit first. */
function crcTableFor(): Uint32Array {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    crcTable[i] = c >>> 0;
  }
  return crcTable;
}

interface Huffman {
  readonly min: number;
  readonly max: number;
  readonly limit: Int32Array;
  readonly base: Int32Array;
  readonly perm: Int32Array;
}

function huffman(lengths: Uint8Array): Huffman {
  let min = 32;
  let max = 0;
  for (const l of lengths) {
    if (l < min) min = l;
    if (l > max) max = l;
  }
  const perm = new Int32Array(lengths.length);
  const limit = new Int32Array(max + 2).fill(-1);
  const base = new Int32Array(max + 2);
  let index = 0;
  let code = 0;
  for (let l = min; l <= max; l++) {
    const first = index;
    for (let s = 0; s < lengths.length; s++) if (lengths[s] === l) perm[index++] = s;
    base[l] = first - code;
    code += index - first;
    limit[l] = code - 1;
    code <<= 1;
  }
  return { min, max, limit, base, perm };
}

function decodeSymbol(r: BitReader, h: Huffman): number {
  let l = h.min;
  let v = r.bits(l);
  for (;;) {
    if (v <= (h.limit[l] as number)) {
      const at = v + (h.base[l] as number);
      if (at < 0 || at >= h.perm.length) break;
      return h.perm[at] as number;
    }
    if (++l > h.max) break;
    v = (v << 1) | r.bit();
  }
  throw new Error('The bzip2 data is damaged (a code that means nothing).');
}

const MAX_GROUPS = 6;
const GROUP_SIZE = 50;
const MAX_SELECTORS = 18002;

/** One block: its bytes after the Burrows–Wheeler and run-length steps are undone. */
function readBlock(r: BitReader, maxBlock: number, out: Output): number {
  const crc = ((r.bits(16) << 16) | r.bits(16)) >>> 0;
  if (r.bit()) throw new Error('This bzip2 file uses randomised blocks (from bzip2 0.9.0 or older), which Benchtop does not read.');
  const origPtr = r.bits(24);

  // The bytes the block uses.
  const used: number[] = [];
  const groups = r.bits(16);
  for (let i = 0; i < 16; i++) {
    if (!(groups & (0x8000 >>> i))) continue;
    const bits = r.bits(16);
    for (let j = 0; j < 16; j++) if (bits & (0x8000 >>> j)) used.push(i * 16 + j);
  }
  if (!used.length) throw new Error('The bzip2 data is damaged (no symbols).');
  const alphaSize = used.length + 2;

  const nGroups = r.bits(3);
  if (nGroups < 2 || nGroups > MAX_GROUPS) throw new Error('The bzip2 data is damaged (tables).');
  const nSelectors = r.bits(15);
  if (nSelectors < 1) throw new Error('The bzip2 data is damaged (selectors).');
  const order = Array.from({ length: nGroups }, (_, i) => i);
  const selectors = new Uint8Array(Math.min(nSelectors, MAX_SELECTORS));
  for (let i = 0; i < nSelectors; i++) {
    let j = 0;
    while (r.bit()) if (++j >= nGroups) throw new Error('The bzip2 data is damaged (selectors).');
    // Undo the move to front as we go.
    const g = order[j] as number;
    order.splice(j, 1);
    order.unshift(g);
    if (i < MAX_SELECTORS) selectors[i] = g;
  }

  const tables: Huffman[] = [];
  for (let t = 0; t < nGroups; t++) {
    const lengths = new Uint8Array(alphaSize);
    let len = r.bits(5);
    for (let s = 0; s < alphaSize; s++) {
      for (;;) {
        if (len < 1 || len > 20) throw new Error('The bzip2 data is damaged (code lengths).');
        if (!r.bit()) break;
        len += r.bit() ? -1 : 1;
      }
      lengths[s] = len;
    }
    tables.push(huffman(lengths));
  }

  // Move-to-front values, with runs of the front symbol in RUNA/RUNB.
  const eob = alphaSize - 1;
  const mtf = Uint8Array.from(used.keys());
  const tt = new Uint32Array(maxBlock);
  const counts = new Uint32Array(256);
  let n = 0;
  let group = 0;
  let left = 0;
  let table = tables[0] as Huffman;
  let run = 0;
  let weight = 1;
  for (;;) {
    if (left === 0) {
      if (group >= selectors.length) throw new Error('The bzip2 data is damaged (too few selectors).');
      table = tables[selectors[group++] as number] as Huffman;
      left = GROUP_SIZE;
    }
    left--;
    const sym = decodeSymbol(r, table);
    if (sym <= 1) {
      run += weight << sym;
      weight <<= 1;
      if (run > maxBlock) throw new Error('The bzip2 data is damaged (a run is too long).');
      continue;
    }
    if (run) {
      const b = used[mtf[0] as number] as number;
      if (n + run > maxBlock) throw new Error('The bzip2 data is damaged (the block is too long).');
      tt.fill(b, n, n + run);
      counts[b] = (counts[b] as number) + run;
      n += run;
      run = 0;
      weight = 1;
    }
    if (sym === eob) break;
    const idx = sym - 1;
    const v = mtf[idx] as number;
    mtf.copyWithin(1, 0, idx);
    mtf[0] = v;
    const b = used[v] as number;
    if (n >= maxBlock) throw new Error('The bzip2 data is damaged (the block is too long).');
    tt[n++] = b;
    counts[b] = (counts[b] as number) + 1;
  }
  if (origPtr >= n) throw new Error('The bzip2 data is damaged (the start points outside the block).');

  // Undo the Burrows–Wheeler transform.
  const cftab = new Uint32Array(256);
  for (let i = 0, sum = 0; i < 256; i++) {
    cftab[i] = sum;
    sum += counts[i] as number;
  }
  for (let i = 0; i < n; i++) {
    const b = (tt[i] as number) & 0xff;
    const at = cftab[b] as number;
    tt[at] = ((tt[at] as number) | (i << 8)) >>> 0;
    cftab[b] = at + 1;
  }

  // Undo the first run-length step (4 alike, then a count), with the CRC.
  const table32 = crcTableFor();
  let blockCrc = 0xffffffff;
  let pos = (tt[origPtr] as number) >>> 8;
  let prev = -1;
  let same = 0;
  for (let i = 0; i < n; i++) {
    const t = tt[pos] as number;
    const b = t & 0xff;
    pos = t >>> 8;
    if (same === 4) {
      out.repeat(prev, b);
      for (let k = 0; k < b; k++) blockCrc = ((blockCrc << 8) ^ (table32[((blockCrc >>> 24) ^ prev) & 0xff] as number)) >>> 0;
      same = 0;
      continue;
    }
    out.push(b);
    blockCrc = ((blockCrc << 8) ^ (table32[((blockCrc >>> 24) ^ b) & 0xff] as number)) >>> 0;
    if (b === prev) same++;
    else {
      prev = b;
      same = 1;
    }
  }
  blockCrc = ~blockCrc >>> 0;
  if (blockCrc !== crc) throw new Error('The bzip2 data is damaged (a block’s checksum does not match).');
  return crc;
}

class Output {
  buf: Uint8Array;
  length = 0;
  constructor(size: number) {
    this.buf = new Uint8Array(Math.max(1024, size));
  }
  private room(n: number) {
    if (this.length + n <= this.buf.length) return;
    const bigger = new Uint8Array(Math.max(this.length + n, this.buf.length * 2));
    bigger.set(this.buf.subarray(0, this.length));
    this.buf = bigger;
  }
  push(b: number) {
    if (this.length >= this.buf.length) this.room(1);
    this.buf[this.length++] = b;
  }
  repeat(b: number, count: number) {
    this.room(count);
    this.buf.fill(b, this.length, this.length + count);
    this.length += count;
  }
}

export const isBzip2 = (bytes: Uint8Array) => bytes[0] === 0x42 && bytes[1] === 0x5a && bytes[2] === 0x68 && (bytes[3] as number) >= 0x31 && (bytes[3] as number) <= 0x39;

/** Unpacks bzip2 data (one stream or several joined). */
export function bunzip2(bytes: Uint8Array): Uint8Array {
  if (!isBzip2(bytes)) throw new Error('This is not bzip2 data.');
  const out = new Output(Math.min(bytes.length * 4, 1 << 26));
  const r = new BitReader(bytes);
  for (;;) {
    if (r.bits(8) !== 0x42 || r.bits(8) !== 0x5a || r.bits(8) !== 0x68) throw new Error('The bzip2 data is damaged (stream header).');
    const level = r.bits(8) - 0x30;
    if (level < 1 || level > 9) throw new Error('The bzip2 data is damaged (block size).');
    let combined = 0;
    for (;;) {
      const hi = r.bits(24);
      const lo = r.bits(24);
      if (hi === 0x314159 && lo === 0x265359) {
        const crc = readBlock(r, level * 100_000, out);
        combined = (((combined << 1) | (combined >>> 31)) ^ crc) >>> 0;
        continue;
      }
      if (hi === 0x177245 && lo === 0x385090) {
        const crc = ((r.bits(16) << 16) | r.bits(16)) >>> 0;
        if (crc !== combined) throw new Error('The bzip2 data is damaged (the stream’s checksum does not match).');
        break;
      }
      throw new Error('The bzip2 data is damaged (block header).');
    }
    r.align();
    // Another stream may follow; anything else (zero padding) ends the data.
    if (r.atEnd || !isBzip2(bytes.subarray(r.pos))) break;
  }
  return out.buf.slice(0, out.length);
}
