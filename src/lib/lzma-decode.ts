/**
 * LZMA and LZMA2 decoding, after Igor Pavlov's LZMA specification (public
 * domain).  Used for the small streams Benchtop must unpack itself, such as
 * the compressed (and decrypted) header of an encrypted 7z archive.
 */

const PROB_INIT = 1024;
const NUM_STATES = 12;
const POS_STATES_MAX = 1 << 4;
const LEN_TO_POS_STATES = 4;
const END_POS_MODEL_INDEX = 14;
const FULL_DISTANCES = 1 << (END_POS_MODEL_INDEX >> 1);
const ALIGN_BITS = 4;
const MATCH_MIN_LEN = 2;

class RangeDecoder {
  private range = 0xffffffff;
  private code = 0;
  pos: number;

  constructor(
    private readonly input: Uint8Array,
    start: number,
    private readonly end: number,
  ) {
    this.pos = start;
    if (this.next() !== 0) throw new Error('The LZMA stream is damaged.');
    for (let i = 0; i < 4; i++) this.code = ((this.code << 8) | this.next()) >>> 0;
    if (this.code === this.range) throw new Error('The LZMA stream is damaged.');
  }

  private next(): number {
    if (this.pos >= this.end) throw new Error('The LZMA stream ends too soon.');
    return this.input[this.pos++] as number;
  }

  private normalise() {
    if (this.range < 0x1000000) {
      this.range = (this.range << 8) >>> 0;
      this.code = ((this.code << 8) | this.next()) >>> 0;
    }
  }

  bit(probs: Uint16Array, i: number): number {
    const p = probs[i] as number;
    const bound = (this.range >>> 11) * p;
    let b: number;
    if (this.code < bound) {
      this.range = bound;
      probs[i] = p + ((2048 - p) >>> 5);
      b = 0;
    } else {
      this.range = (this.range - bound) >>> 0;
      this.code = (this.code - bound) >>> 0;
      probs[i] = p - (p >>> 5);
      b = 1;
    }
    this.normalise();
    return b;
  }

  direct(count: number): number {
    let res = 0;
    for (let i = 0; i < count; i++) {
      this.range >>>= 1;
      let b = 0;
      if (this.code >= this.range) {
        this.code = (this.code - this.range) >>> 0;
        b = 1;
      }
      res = ((res << 1) | b) >>> 0;
      this.normalise();
    }
    return res;
  }

  tree(probs: Uint16Array, base: number, bits: number): number {
    let m = 1;
    for (let i = 0; i < bits; i++) m = (m << 1) | this.bit(probs, base + m);
    return m - (1 << bits);
  }

  reverse(probs: Uint16Array, base: number, bits: number): number {
    let m = 1;
    let sym = 0;
    for (let i = 0; i < bits; i++) {
      const b = this.bit(probs, base + m);
      m = (m << 1) | b;
      sym |= b << i;
    }
    return sym;
  }
}

class LenDecoder {
  readonly choice = new Uint16Array(2).fill(PROB_INIT);
  readonly low = new Uint16Array(POS_STATES_MAX << 3).fill(PROB_INIT);
  readonly mid = new Uint16Array(POS_STATES_MAX << 3).fill(PROB_INIT);
  readonly high = new Uint16Array(256).fill(PROB_INIT);

  decode(rc: RangeDecoder, posState: number): number {
    if (rc.bit(this.choice, 0) === 0) return rc.tree(this.low, posState << 3, 3);
    if (rc.bit(this.choice, 1) === 0) return 8 + rc.tree(this.mid, posState << 3, 3);
    return 16 + rc.tree(this.high, 0, 8);
  }
}

interface Props {
  readonly lc: number;
  readonly lp: number;
  readonly pb: number;
}

export function readProps(byte: number): Props {
  if (byte >= 9 * 5 * 5) throw new Error('The LZMA properties are not valid.');
  const lc = byte % 9;
  const rest = Math.floor(byte / 9);
  return { lc, lp: rest % 5, pb: Math.floor(rest / 5) };
}

/** The decoder's state, kept between LZMA2 chunks. */
class Lzma {
  private props: Props = { lc: 3, lp: 0, pb: 2 };
  private literals = new Uint16Array(0);
  private isMatch = new Uint16Array(NUM_STATES << 4);
  private isRep = new Uint16Array(NUM_STATES);
  private isRepG0 = new Uint16Array(NUM_STATES);
  private isRepG1 = new Uint16Array(NUM_STATES);
  private isRepG2 = new Uint16Array(NUM_STATES);
  private isRep0Long = new Uint16Array(NUM_STATES << 4);
  private posSlot = new Uint16Array(LEN_TO_POS_STATES << 6);
  private posDecoders = new Uint16Array(1 + FULL_DISTANCES - END_POS_MODEL_INDEX);
  private align = new Uint16Array(1 << ALIGN_BITS);
  private len = new LenDecoder();
  private repLen = new LenDecoder();
  private state = 0;
  private reps = [0, 0, 0, 0];

  constructor(
    public out: Uint8Array,
    /** Whether the output may grow (the unpacked size is not known). */
    private readonly grows = false,
    public outPos = 0,
    /** Where the dictionary starts: references may not reach before it. */
    public dictStart = 0,
  ) {}

  setProps(props: Props) {
    this.props = props;
    this.literals = new Uint16Array(0x300 << (props.lc + props.lp));
  }

  resetState() {
    for (const a of [this.literals, this.isMatch, this.isRep, this.isRepG0, this.isRepG1, this.isRepG2, this.isRep0Long, this.posSlot, this.posDecoders, this.align]) a.fill(PROB_INIT);
    this.len = new LenDecoder();
    this.repLen = new LenDecoder();
    this.state = 0;
    this.reps = [0, 0, 0, 0];
  }

  private literal(rc: RangeDecoder) {
    const { lc, lp } = this.props;
    const prev = this.outPos > this.dictStart ? (this.out[this.outPos - 1] as number) : 0;
    const base = 0x300 * ((((this.outPos - this.dictStart) & ((1 << lp) - 1)) << lc) + (prev >>> (8 - lc)));
    let symbol = 1;
    if (this.state >= 7) {
      let matchByte = this.out[this.outPos - (this.reps[0] as number) - 1] as number;
      do {
        const matchBit = (matchByte >>> 7) & 1;
        matchByte <<= 1;
        const b = rc.bit(this.literals, base + ((1 + matchBit) << 8) + symbol);
        symbol = (symbol << 1) | b;
        if (matchBit !== b) break;
      } while (symbol < 0x100);
    }
    while (symbol < 0x100) symbol = (symbol << 1) | rc.bit(this.literals, base + symbol);
    this.put(symbol - 0x100);
  }

  private put(byte: number) {
    if (this.outPos >= this.out.length) {
      if (!this.grows) throw new Error('The LZMA stream is longer than it says.');
      const bigger = new Uint8Array(Math.max(1 << 16, this.out.length * 2));
      bigger.set(this.out);
      this.out = bigger;
    }
    this.out[this.outPos++] = byte;
  }

  private distance(rc: RangeDecoder, len: number): number {
    const lenState = Math.min(len, LEN_TO_POS_STATES - 1);
    const slot = rc.tree(this.posSlot, lenState << 6, 6);
    if (slot < 4) return slot;
    const directBits = (slot >>> 1) - 1;
    let dist = ((2 | (slot & 1)) << directBits) >>> 0;
    if (slot < END_POS_MODEL_INDEX) dist += rc.reverse(this.posDecoders, dist - slot, directBits);
    else {
      dist += rc.direct(directBits - ALIGN_BITS) << ALIGN_BITS;
      dist += rc.reverse(this.align, 0, ALIGN_BITS);
    }
    return dist >>> 0;
  }

  /**
   * Decodes until `stop` bytes are out or an end marker comes; no match may
   * run past `limit`.  Returns whether the end marker was met.
   */
  decode(rc: RangeDecoder, limit: number, markerAllowed: boolean, stop = limit): boolean {
    const pbMask = (1 << this.props.pb) - 1;
    while (this.outPos < stop) {
      const posState = (this.outPos - this.dictStart) & pbMask;
      if (rc.bit(this.isMatch, (this.state << 4) + posState) === 0) {
        this.literal(rc);
        this.state = this.state < 4 ? 0 : this.state < 10 ? this.state - 3 : this.state - 6;
        continue;
      }
      let len: number;
      if (rc.bit(this.isRep, this.state) !== 0) {
        if (this.outPos === this.dictStart) throw new Error('The LZMA stream is damaged.');
        if (rc.bit(this.isRepG0, this.state) === 0) {
          if (rc.bit(this.isRep0Long, (this.state << 4) + posState) === 0) {
            this.state = this.state < 7 ? 9 : 11;
            this.put(this.out[this.outPos - (this.reps[0] as number) - 1] as number);
            continue;
          }
        } else {
          let dist: number;
          if (rc.bit(this.isRepG1, this.state) === 0) dist = this.reps[1] as number;
          else {
            if (rc.bit(this.isRepG2, this.state) === 0) dist = this.reps[2] as number;
            else {
              dist = this.reps[3] as number;
              this.reps[3] = this.reps[2] as number;
            }
            this.reps[2] = this.reps[1] as number;
          }
          this.reps[1] = this.reps[0] as number;
          this.reps[0] = dist;
        }
        len = this.repLen.decode(rc, posState);
        this.state = this.state < 7 ? 8 : 11;
      } else {
        this.reps[3] = this.reps[2] as number;
        this.reps[2] = this.reps[1] as number;
        this.reps[1] = this.reps[0] as number;
        len = this.len.decode(rc, posState);
        this.state = this.state < 7 ? 7 : 10;
        const dist = this.distance(rc, len);
        if (dist === 0xffffffff) {
          if (!markerAllowed) throw new Error('The LZMA stream has an end mark where none belongs.');
          return true;
        }
        this.reps[0] = dist;
      }
      const rep0 = this.reps[0] as number;
      if (rep0 >= this.outPos - this.dictStart) throw new Error('The LZMA stream is damaged (a distance reaches too far back).');
      const n = len + MATCH_MIN_LEN;
      if (this.outPos + n > limit) throw new Error('The LZMA stream is longer than it says.');
      for (let i = 0; i < n; i++) this.put(this.out[this.outPos - rep0 - 1] as number);
    }
    return false;
  }
}

/**
 * Raw LZMA (as 7z stores it): `props` is the coder's five property bytes
 * (lc/lp/pb, then the dictionary size), `size` the unpacked size.
 */
export function decodeLzma(input: Uint8Array, props: Uint8Array, size: number, stop = size): Uint8Array {
  if (props.length < 1) throw new Error('The LZMA properties are missing.');
  const lzma = new Lzma(new Uint8Array(size));
  lzma.setProps(readProps(props[0] as number));
  lzma.resetState();
  const rc = new RangeDecoder(input, 0, input.length);
  lzma.decode(rc, size, true, Math.min(stop, size));
  if (stop >= size && lzma.outPos !== size) throw new Error('The LZMA stream is shorter than it says.');
  return lzma.out.subarray(0, lzma.outPos);
}

/** A .lzma file (LZMA-alone: properties, dictionary size, unpacked size or -1, then the stream). */
export function decodeLzmaAlone(input: Uint8Array): Uint8Array {
  if (input.length < 13) throw new Error('The .lzma file is too short.');
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const low = view.getUint32(5, true);
  const high = view.getUint32(9, true);
  const known = !(low === 0xffffffff && high === 0xffffffff);
  if (known && high > 0x1f) throw new Error('The .lzma file says it holds more than Benchtop can unpack.');
  const size = known ? high * 2 ** 32 + low : 0;
  const lzma = new Lzma(new Uint8Array(known ? size : Math.min(1 << 24, input.length * 4 + 4096)), !known);
  lzma.setProps(readProps(input[0] as number));
  lzma.resetState();
  const rc = new RangeDecoder(input, 13, input.length);
  const ended = lzma.decode(rc, known ? size : Number.MAX_SAFE_INTEGER, true);
  if (known ? lzma.outPos !== size : !ended) throw new Error('The .lzma file is cut short.');
  return lzma.out.subarray(0, lzma.outPos);
}

/** Whether the first bytes of a stream decode without a fault: a cheap test of a password. */
export function decodesCleanly(method: 'lzma' | 'lzma2', input: Uint8Array, props: Uint8Array, size: number, bytes = 4096): boolean {
  try {
    if (method === 'lzma') decodeLzma(input, props, size, bytes);
    else decodeLzma2(input, size, bytes);
    return true;
  } catch {
    return false;
  }
}

/** Raw LZMA2 (as 7z and xz store it), unpacked to `size` bytes (or the first `stop` of them). */
export function decodeLzma2(input: Uint8Array, size: number, stop = size): Uint8Array {
  const out = new Uint8Array(size);
  const lzma = new Lzma(out);
  let pos = 0;
  let needProps = true;
  let needDictReset = true;
  const next = () => {
    if (pos >= input.length) throw new Error('The LZMA2 stream ends too soon.');
    return input[pos++] as number;
  };
  for (;;) {
    if (lzma.outPos >= stop && stop < size) return out.subarray(0, lzma.outPos);
    const control = next();
    if (control === 0) break;
    if (control === 1 || control === 2) {
      if (control === 1) {
        lzma.dictStart = lzma.outPos;
        needDictReset = false;
      } else if (needDictReset) throw new Error('The LZMA2 stream is damaged.');
      const n = ((next() << 8) | next()) + 1;
      if (pos + n > input.length || lzma.outPos + n > out.length) throw new Error('The LZMA2 stream is damaged.');
      out.set(input.subarray(pos, pos + n), lzma.outPos);
      lzma.outPos += n;
      pos += n;
      continue;
    }
    if (control < 0x80) throw new Error('The LZMA2 stream is damaged.');
    const unpacked = ((control & 0x1f) << 16) + ((next() << 8) | next()) + 1;
    const packed = ((next() << 8) | next()) + 1;
    const mode = (control >>> 5) & 3;
    if (mode === 3) {
      lzma.dictStart = lzma.outPos;
      needDictReset = false;
    } else if (needDictReset) throw new Error('The LZMA2 stream is damaged.');
    if (mode >= 2) {
      lzma.setProps(readProps(next()));
      needProps = false;
    } else if (needProps) throw new Error('The LZMA2 stream is damaged.');
    if (mode >= 1) lzma.resetState();
    if (pos + packed > input.length) throw new Error('The LZMA2 stream ends too soon.');
    const rc = new RangeDecoder(input, pos, pos + packed);
    const end = lzma.outPos + unpacked;
    if (end > out.length) throw new Error('The LZMA2 stream is longer than it says.');
    lzma.decode(rc, end, false, Math.min(end, Math.max(stop, lzma.outPos + 1)));
    pos += packed;
  }
  if (lzma.outPos !== size) throw new Error('The LZMA2 stream is shorter than it says.');
  return out;
}
