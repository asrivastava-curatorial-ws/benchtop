/** A small picture of a sound: its lowest, highest and average level for every 256 samples, at several zooms. */

export const PEAK_STEP = 256;

export interface Peaks {
  /** Frames in the sound. */
  readonly frames: number;
  /** Level 0 has one entry per 256 frames; every next one covers four times more. */
  readonly levels: readonly { readonly step: number; readonly min: Int8Array; readonly max: Int8Array; readonly rms: Uint8Array }[];
}

/** Loudness as one byte: 0 for silence, then half a decibel a step up to 255 for full scale. */
const toByte = (meanSquare: number) => (meanSquare <= 0 ? 0 : Math.max(0, Math.min(255, Math.round(255 + 20 * Math.log10(meanSquare)))));
export const byteToDb = (b: number) => (b === 0 ? -200 : (b - 255) / 2);

/** Collects peaks while the sound arrives. Channels are combined. */
export class PeakBuilder {
  /** The picture so far (level 0 only), for drawing a recording while it runs. */
  readonly min: number[] = [];
  readonly max: number[] = [];
  readonly rms: number[] = [];
  private lo = 0;
  private hi = 0;
  private sum = 0;
  private n = 0;
  frames = 0;

  push(channels: readonly Float32Array[]): void {
    const count = channels[0]?.length ?? 0;
    const k = channels.length;
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < k; c++) {
        const s = channels[c][i];
        if (s < this.lo) this.lo = s;
        if (s > this.hi) this.hi = s;
        this.sum += s * s;
      }
      if (++this.n === PEAK_STEP) this.close(k);
    }
    this.frames += count;
  }
  private close(channels: number): void {
    this.min.push(Math.max(-127, Math.floor(this.lo * 127)));
    this.max.push(Math.min(127, Math.ceil(this.hi * 127)));
    this.rms.push(toByte(this.sum / (this.n * channels)));
    this.lo = 0;
    this.hi = 0;
    this.sum = 0;
    this.n = 0;
  }
  finish(channels = 1): Peaks {
    if (this.n) this.close(channels);
    return pyramid(this.frames, Int8Array.from(this.min), Int8Array.from(this.max), Uint8Array.from(this.rms));
  }
}

function pyramid(frames: number, min: Int8Array, max: Int8Array, rms: Uint8Array): Peaks {
  const levels = [{ step: PEAK_STEP, min, max, rms }];
  while (levels[levels.length - 1].min.length > 512) {
    const p = levels[levels.length - 1];
    const n = Math.ceil(p.min.length / 4);
    const q = { step: p.step * 4, min: new Int8Array(n), max: new Int8Array(n), rms: new Uint8Array(n) };
    for (let i = 0; i < n; i++) {
      let lo = 0;
      let hi = 0;
      let sum = 0;
      let k = 0;
      for (let j = i * 4; j < i * 4 + 4 && j < p.min.length; j++, k++) {
        if (p.min[j] < lo) lo = p.min[j];
        if (p.max[j] > hi) hi = p.max[j];
        sum += p.rms[j] === 0 ? 0 : 10 ** ((p.rms[j] - 255) / 20);
      }
      q.min[i] = lo;
      q.max[i] = hi;
      q.rms[i] = toByte(sum / Math.max(1, k));
    }
    levels.push(q);
  }
  return { frames, levels };
}

/** Peaks as bytes, to keep next to the sound. */
export function packPeaks(p: Peaks): Uint8Array {
  const { min, max, rms } = p.levels[0];
  const n = min.length;
  const out = new Uint8Array(16 + n * 3);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x314b5042, true);
  v.setFloat64(4, p.frames, true);
  v.setUint32(12, n, true);
  out.set(new Uint8Array(min.buffer, min.byteOffset, n), 16);
  out.set(new Uint8Array(max.buffer, max.byteOffset, n), 16 + n);
  out.set(rms, 16 + n * 2);
  return out;
}
export function unpackPeaks(bytes: Uint8Array): Peaks | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 16 || v.getUint32(0, true) !== 0x314b5042) return null;
  const n = v.getUint32(12, true);
  if (bytes.length < 16 + n * 3) return null;
  const copy = bytes.slice(16, 16 + n * 3);
  return pyramid(v.getFloat64(4, true), new Int8Array(copy.buffer, 0, n), new Int8Array(copy.buffer, n, n), new Uint8Array(copy.buffer, n * 2, n));
}

/** Lowest and highest value (-1 to 1) and level between two frames, for one column of a drawing. */
export function peakRange(p: Peaks, from: number, to: number): { min: number; max: number; db: number } {
  const span = Math.max(1, to - from);
  let level = p.levels[0];
  for (const l of p.levels) if (l.step * 2 <= span) level = l;
  const a = Math.max(0, Math.floor(from / level.step));
  const b = Math.min(level.min.length, Math.max(a + 1, Math.ceil(to / level.step)));
  let lo = 0;
  let hi = 0;
  let top = 0;
  for (let i = a; i < b; i++) {
    if (level.min[i] < lo) lo = level.min[i];
    if (level.max[i] > hi) hi = level.max[i];
    if (level.rms[i] > top) top = level.rms[i];
  }
  return { min: lo / 127, max: hi / 127, db: byteToDb(top) };
}

/** Stretches with sound in them, louder than `db`: joined across gaps shorter than `join` frames, dropped when shorter than `least`. */
export function soundingParts(p: Peaks, from: number, to: number, db: number, join: number, least: number): { from: number; to: number }[] {
  const { rms, step } = p.levels[0];
  const out: { from: number; to: number }[] = [];
  const limit = Math.round(255 + db * 2);
  const last = Math.min(rms.length, Math.ceil(to / step));
  for (let i = Math.max(0, Math.floor(from / step)); i < last; i++) {
    if (rms[i] < limit) continue;
    const start = Math.max(from, i * step);
    const end = Math.min(to, (i + 1) * step);
    const top = out[out.length - 1];
    if (top && start - top.to <= join) top.to = end;
    else out.push({ from: start, to: end });
  }
  return out.filter((s) => s.to - s.from >= least);
}

/** The level of the quietest parts, in dB: what the room sounds like when nobody speaks. */
export function floorLevel(p: Peaks, from = 0, to = p.frames): number {
  const { rms, step } = p.levels[0];
  const list = [...rms.subarray(Math.floor(from / step), Math.ceil(to / step))].sort((a, b) => a - b);
  const low = list[Math.floor(list.length * 0.08)] ?? 0;
  return low === 0 ? -100 : byteToDb(low);
}
/** The usual level of speech, in dB: the middle of the louder half. */
export function speechLevel(p: Peaks, from = 0, to = p.frames): number {
  const { rms, step } = p.levels[0];
  const list = [...rms.subarray(Math.floor(from / step), Math.ceil(to / step))].filter((v) => v > 0).sort((a, b) => a - b);
  return list.length ? byteToDb(list[Math.floor(list.length * 0.75)]) : -100;
}
