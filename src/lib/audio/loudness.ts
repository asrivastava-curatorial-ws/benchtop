/** Loudness as broadcasters and audiobook shops measure it: LUFS (ITU-R BS.1770, EBU R 128), true peak, RMS and noise floor. */

interface Section {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** The two filters of K-weighting, worked out for any sample rate. */
export function kWeighting(rate: number): [Section, Section] {
  const k1 = Math.tan((Math.PI * 1681.974450955533) / rate);
  const q1 = 0.7071752369554196;
  const vh = 10 ** (3.999843853973347 / 20);
  const vb = vh ** 0.4996667741545416;
  const a = 1 + k1 / q1 + k1 * k1;
  const k2 = Math.tan((Math.PI * 38.13547087602444) / rate);
  const q2 = 0.5003270373238773;
  const d = 1 + k2 / q2 + k2 * k2;
  return [
    { b0: (vh + (vb * k1) / q1 + k1 * k1) / a, b1: (2 * (k1 * k1 - vh)) / a, b2: (vh - (vb * k1) / q1 + k1 * k1) / a, a1: (2 * (k1 * k1 - 1)) / a, a2: (1 - k1 / q1 + k1 * k1) / a },
    { b0: 1, b1: -2, b2: 1, a1: (2 * (k2 * k2 - 1)) / d, a2: (1 - k2 / q2 + k2 * k2) / d },
  ];
}

const TAPS = 12;
let phases: Float64Array[] | null = null;
/** Quarter-sample filters for true peak. */
function oversampler(): Float64Array[] {
  if (phases) return phases;
  phases = [1, 2, 3].map((p) => {
    const h = new Float64Array(TAPS);
    let sum = 0;
    for (let i = 0; i < TAPS; i++) {
      const x = i - TAPS / 2 + 1 - p / 4;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS / 2));
      h[i] = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w;
      sum += h[i];
    }
    for (let i = 0; i < TAPS; i++) h[i] /= sum;
    return h;
  });
  return phases;
}

/** Highest level between the samples too, 4 times oversampled. Keeps what it needs from one call to the next. */
export class TruePeak {
  private readonly tail = new Float64Array(TAPS);
  peak = 0;
  push(x: Float32Array): void {
    const filters = oversampler();
    const t = this.tail;
    let top = this.peak;
    for (let i = 0; i < x.length; i++) {
      t.copyWithin(0, 1);
      t[TAPS - 1] = x[i];
      const now = Math.abs(x[i]);
      if (now > top) top = now;
      // Only near a peak can the curve between samples be higher than all before.
      if (Math.abs(t[TAPS / 2]) < top * 0.5 && Math.abs(t[TAPS / 2 - 1]) < top * 0.5) continue;
      for (const h of filters) {
        let s = 0;
        for (let k = 0; k < TAPS; k++) s += h[k] * t[k];
        if (s < 0) s = -s;
        if (s > top) top = s;
      }
    }
    this.peak = top;
  }
}

export interface Loudness {
  /** Loudness of the whole, in LUFS. */
  integrated: number;
  /** Loudest 3 seconds and loudest 0.4 seconds. */
  shortTerm: number;
  momentary: number;
  /** How far quiet and loud parts are apart (LRA), in LU. */
  range: number;
  /** Highest sample and highest true peak, in dB. */
  samplePeak: number;
  truePeak: number;
  /** Plain RMS level of the whole, in dB: what ACX asks for. */
  rms: number;
  /** RMS of the quietest half second, in dB. */
  noiseFloor: number;
  seconds: number;
}

export const db = (amplitude: number): number => (amplitude <= 1e-10 ? -200 : 20 * Math.log10(amplitude));
export const fromDb = (d: number): number => 10 ** (d / 20);
const lufs = (energy: number) => (energy <= 0 ? -200 : -0.691 + 10 * Math.log10(energy));

/** Measures sound that arrives in pieces. */
export class LoudnessMeter {
  private readonly filters: { s1: Float64Array; s2: Float64Array }[];
  private readonly k: [Section, Section];
  private readonly hop: number;
  private readonly peaks: TruePeak[];
  private weighted = 0;
  private plain = 0;
  private filled = 0;
  /** K-weighted energy and plain energy of every tenth of a second. */
  readonly energies: number[] = [];
  private readonly squares: number[] = [];
  private total = 0;
  private frames = 0;
  private top = 0;

  constructor(
    private readonly rate: number,
    private readonly channels: number,
  ) {
    this.k = kWeighting(rate);
    this.hop = Math.round(rate / 10);
    this.filters = Array.from({ length: channels }, () => ({ s1: new Float64Array(2), s2: new Float64Array(2) }));
    this.peaks = Array.from({ length: channels }, () => new TruePeak());
  }

  push(input: readonly Float32Array[]): void {
    const n = input[0]?.length ?? 0;
    for (let c = 0; c < this.channels; c++) this.peaks[c].push(input[c]);
    const [a, b] = this.k;
    let from = 0;
    while (from < n) {
      const to = Math.min(n, from + this.hop - this.filled);
      for (let c = 0; c < this.channels; c++) {
        const x = input[c];
        const { s1, s2 } = this.filters[c];
        let [p, q] = s1;
        let [u, w] = s2;
        let sum = 0;
        let raw = 0;
        let top = this.top;
        for (let i = from; i < to; i++) {
          const v = x[i];
          const y = a.b0 * v + p;
          p = a.b1 * v - a.a1 * y + q;
          q = a.b2 * v - a.a2 * y;
          const z = y + u;
          u = -2 * y - b.a1 * z + w;
          w = y - b.a2 * z;
          sum += z * z;
          raw += v * v;
          const m = v < 0 ? -v : v;
          if (m > top) top = m;
        }
        this.top = top;
        s1[0] = p;
        s1[1] = q;
        s2[0] = u;
        s2[1] = w;
        this.weighted += sum;
        this.plain += raw;
      }
      this.filled += to - from;
      from = to;
      if (this.filled === this.hop) {
        this.energies.push(this.weighted / this.hop);
        this.squares.push(this.plain / (this.hop * this.channels));
        this.weighted = 0;
        this.total += this.plain;
        this.plain = 0;
        this.filled = 0;
      }
    }
    this.frames += n;
  }

  /** Loudness of the last 3 seconds, for a meter. */
  get now(): number {
    const e = this.energies;
    const from = Math.max(0, e.length - 30);
    let sum = 0;
    for (let i = from; i < e.length; i++) sum += e[i];
    return lufs(sum / Math.max(1, e.length - from));
  }

  result(): Loudness {
    const e = this.energies;
    const windows = (length: number, step = 1) => {
      const out: number[] = [];
      if (e.length && e.length < length) return [e.reduce((a, b) => a + b, 0) / e.length];
      let sum = 0;
      for (let i = 0; i < e.length; i++) {
        sum += e[i];
        if (i >= length) sum -= e[i - length];
        if (i >= length - 1 && (i - length + 1) % step === 0) out.push(Math.max(0, sum / length));
      }
      return out;
    };
    const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
    const short = windows(4);
    const gated = short.filter((v) => lufs(v) > -70);
    const relative = lufs(mean(gated)) - 10;
    const kept = gated.filter((v) => lufs(v) > relative);
    const long = windows(30);
    // Loudness range: between the 10th and 95th percentile of the 3-second values.
    const some = long.filter((v) => lufs(v) > -70);
    const limit = lufs(mean(some)) - 20;
    const sorted = some
      .map(lufs)
      .filter((v) => v > limit)
      .sort((x, y) => x - y);
    const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.round((sorted.length - 1) * p))] ?? 0;
    // The quietest half second, leaving out digital silence.
    let floor = Number.POSITIVE_INFINITY;
    for (let i = 4; i < this.squares.length; i++) {
      const v = (this.squares[i] + this.squares[i - 1] + this.squares[i - 2] + this.squares[i - 3] + this.squares[i - 4]) / 5;
      if (v < floor) floor = v;
    }
    const total = (this.total + this.plain) / Math.max(1, this.frames * this.channels);
    return {
      integrated: kept.length ? lufs(mean(kept)) : -200,
      shortTerm: long.length ? lufs(Math.max(...chunkMax(long))) : -200,
      momentary: short.length ? lufs(Math.max(...chunkMax(short))) : -200,
      range: sorted.length > 1 ? at(0.95) - at(0.1) : 0,
      samplePeak: db(this.top),
      truePeak: db(Math.max(this.top, ...this.peaks.map((p) => p.peak))),
      rms: db(Math.sqrt(total)),
      noiseFloor: floor === Number.POSITIVE_INFINITY ? db(Math.sqrt(total)) : db(Math.sqrt(floor)),
      seconds: this.frames / this.rate,
    };
  }
}
/** Highest values in pieces, so a long list is not spread onto the stack. */
const chunkMax = (list: number[]): number[] => {
  const out: number[] = [];
  for (let i = 0; i < list.length; i += 10000) out.push(Math.max(...list.slice(i, i + 10000)));
  return out;
};
