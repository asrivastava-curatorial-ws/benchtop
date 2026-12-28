/** Voice processing: filters, noise reduction, de-essing, compression, levelling and limiting, on sound that arrives in pieces. */
import { Fft } from './fft';
import { db, fromDb } from './loudness';

/** Changes one or two channels in place; what comes out is `latency` frames late. */
export interface Effect {
  readonly latency: number;
  process(channels: readonly Float32Array[]): void;
}

/* ------------------------------------------------------------------ filters -- */

export type FilterKind = 'highpass' | 'lowpass' | 'peak' | 'lowshelf' | 'highshelf' | 'notch';

export interface Band {
  kind: FilterKind;
  /** Hz. */
  f: number;
  /** dB, for peaks and shelves. */
  g: number;
  q: number;
}

/** The well-known formulas of Robert Bristow-Johnson's cookbook. */
export function coefficients(band: Band, rate: number): [number, number, number, number, number] {
  const w = (2 * Math.PI * Math.min(band.f, rate * 0.49)) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * Math.max(0.05, band.q));
  const a = 10 ** (band.g / 40);
  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;
  switch (band.kind) {
    case 'highpass':
      [b0, b1, b2, a0, a1, a2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
      break;
    case 'lowpass':
      [b0, b1, b2, a0, a1, a2] = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
      break;
    case 'notch':
      [b0, b1, b2, a0, a1, a2] = [1, -2 * cos, 1, 1 + alpha, -2 * cos, 1 - alpha];
      break;
    case 'peak':
      [b0, b1, b2, a0, a1, a2] = [1 + alpha * a, -2 * cos, 1 - alpha * a, 1 + alpha / a, -2 * cos, 1 - alpha / a];
      break;
    default: {
      const s = 2 * Math.sqrt(a) * alpha;
      const k = band.kind === 'lowshelf' ? 1 : -1;
      b0 = a * (a + 1 - k * (a - 1) * cos + s);
      b1 = 2 * a * k * (a - 1 - k * (a + 1) * cos);
      b2 = a * (a + 1 - k * (a - 1) * cos - s);
      a0 = a + 1 + k * (a - 1) * cos + s;
      a1 = -2 * k * (a - 1 + k * (a + 1) * cos);
      a2 = a + 1 + k * (a - 1) * cos - s;
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/** How much a set of bands changes one frequency, in dB, for drawing the curve. */
export function response(bands: readonly Band[], f: number, rate: number): number {
  const w = (2 * Math.PI * f) / rate;
  let total = 0;
  for (const band of bands) {
    const [b0, b1, b2, a1, a2] = coefficients(band, rate);
    const mag = (x: number, y: number, z: number) => {
      const re = x + y * Math.cos(w) + z * Math.cos(2 * w);
      const im = y * Math.sin(w) + z * Math.sin(2 * w);
      return re * re + im * im;
    };
    total += 10 * Math.log10(Math.max(1e-12, mag(b0, b1, b2)) / Math.max(1e-12, mag(1, a1, a2)));
  }
  return total;
}

export class Filters implements Effect {
  readonly latency = 0;
  private readonly set: { k: [number, number, number, number, number]; s: Float64Array }[];
  constructor(bands: readonly Band[], rate: number) {
    this.set = bands.map((b) => ({ k: coefficients(b, rate), s: new Float64Array(4) }));
  }
  process(channels: readonly Float32Array[]): void {
    for (const { k, s } of this.set) {
      const [b0, b1, b2, a1, a2] = k;
      for (let c = 0; c < channels.length; c++) {
        const x = channels[c];
        let p = s[c * 2];
        let q = s[c * 2 + 1];
        for (let i = 0; i < x.length; i++) {
          const v = x[i];
          const y = b0 * v + p;
          p = b1 * v - a1 * y + q;
          q = b2 * v - a2 * y;
          x[i] = y;
        }
        // Tiny leftovers would slow the processor down.
        s[c * 2] = Math.abs(p) < 1e-20 ? 0 : p;
        s[c * 2 + 1] = Math.abs(q) < 1e-20 ? 0 : q;
      }
    }
  }
}

/** Takes out mains hum: 50 or 60 Hz and what is above it. */
export const humFilters = (mains: number, rate: number): Filters =>
  new Filters(
    [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ kind: 'notch', f: mains * n, g: 0, q: n === 1 ? 12 : 30 })),
    rate,
  );

/* -------------------------------------------------------- spectrum: noise and match -- */

export const FFT_SIZE = 2048;
const HOP = FFT_SIZE / 4;
export const BINS = FFT_SIZE / 2 + 1;

const windowOf = (): Float64Array => {
  const w = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) w[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE));
  return w;
};

/** The average spectrum of a sound, as power per bin in dB: a noise print, or the colour of a voice. */
export function spectrumOf(channels: readonly Float32Array[], only?: (energy: number) => boolean): number[] {
  const fft = new Fft(FFT_SIZE);
  const w = windowOf();
  const sum = new Float64Array(BINS);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const [l] = channels;
  const r = channels[1];
  let count = 0;
  for (let at = 0; at + FFT_SIZE <= l.length; at += HOP) {
    let energy = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = l[at + i] * w[i];
      im[i] = r ? r[at + i] * w[i] : 0;
      energy += re[i] * re[i] + im[i] * im[i];
    }
    if (only && !only((2 * energy) / FFT_SIZE)) continue;
    fft.run(re, im);
    for (let k = 0; k < BINS; k++) {
      const m = (FFT_SIZE - k) % FFT_SIZE;
      sum[k] += (re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m]) / 2;
    }
    count++;
  }
  if (!count) throw new Error('Choose a longer stretch: at least a tenth of a second.');
  return Array.from(sum, (v) => Math.round(100 * Math.log10(Math.max(1e-12, v / count))) / 10);
}

/** Centres of the thirds of octaves a match curve is kept in. */
export const THIRDS: readonly number[] = Array.from({ length: 28 }, (_, i) => 40 * 2 ** (i / 3));

/** The equaliser that gives a voice with spectrum `own` the colour of `wanted`, as dB per third of an octave. */
export function matchCurve(own: readonly number[], wanted: readonly number[], rate: number, limit = 10): number[] {
  const band = (s: readonly number[], f: number) => {
    const from = Math.max(1, Math.floor((f / 2 ** (1 / 6) / rate) * FFT_SIZE));
    const to = Math.min(BINS - 1, Math.max(from, Math.ceil(((f * 2 ** (1 / 6)) / rate) * FFT_SIZE)));
    let sum = 0;
    for (let k = from; k <= to; k++) sum += 10 ** (s[k] / 10);
    return 10 * Math.log10(sum / (to - from + 1));
  };
  const raw = THIRDS.map((f) => band(wanted, f) - band(own, f));
  // Only the colour counts, not how loud it is: the middle of speech stays where it is.
  const inMiddle = raw.filter((_, i) => THIRDS[i] >= 200 && THIRDS[i] <= 4000);
  const middle = inMiddle.reduce((a, b) => a + b, 0) / inMiddle.length;
  const smooth = raw.map((_, i) => {
    const near = raw.slice(Math.max(0, i - 1), i + 2);
    return near.reduce((a, b) => a + b, 0) / near.length - middle;
  });
  return smooth.map((v, i) => {
    // Very low and very high thirds hold little speech: go easy there.
    const edge = THIRDS[i] < 80 || THIRDS[i] > 12000 ? 0.4 : 1;
    return Math.round(Math.max(-limit, Math.min(limit, v * edge)) * 10) / 10;
  });
}
const curveToBins = (curve: readonly number[], rate: number): Float64Array => {
  const out = new Float64Array(BINS);
  for (let k = 0; k < BINS; k++) {
    const f = Math.max(20, (k * rate) / FFT_SIZE);
    const x = Math.max(0, Math.min(curve.length - 1, 3 * Math.log2(f / 40)));
    const i = Math.min(curve.length - 2, Math.floor(x));
    out[k] = fromDb(curve[i] + (curve[i + 1] - curve[i]) * (x - i));
  }
  return out;
};

export interface NoiseSetting {
  /** The noise print, from spectrumOf() of a stretch with only the room in it. */
  profile: readonly number[];
  /** How far the noise goes down, in dB. */
  reduce: number;
  /** 0 is careful, 1 takes more. */
  sensitivity: number;
}

/** Takes away a steady background by its noise print, and colours the voice, both in the spectrum. */
export class Spectral implements Effect {
  readonly latency = FFT_SIZE;
  private readonly fft = new Fft(FFT_SIZE);
  private readonly w = windowOf();
  private readonly input: Float32Array[];
  private readonly output: Float64Array[];
  private readonly re = new Float64Array(FFT_SIZE);
  private readonly im = new Float64Array(FFT_SIZE);
  private readonly power = new Float64Array(BINS);
  private readonly slow = new Float64Array(BINS);
  private readonly gain = new Float64Array(BINS);
  private readonly want = new Float64Array(BINS);
  private readonly noise: Float64Array | null;
  private readonly curve: Float64Array | null;
  private fill = 0;

  constructor(
    channels: number,
    rate: number,
    private readonly setting: NoiseSetting | null,
    curve: readonly number[] | null,
  ) {
    this.input = Array.from({ length: channels }, () => new Float32Array(FFT_SIZE));
    this.output = Array.from({ length: channels }, () => new Float64Array(FFT_SIZE + HOP));
    this.noise = setting ? Float64Array.from(setting.profile, (v) => 10 ** (v / 10)) : null;
    this.curve = curve ? curveToBins(curve, rate) : null;
  }

  process(channels: readonly Float32Array[]): void {
    const n = channels[0].length;
    for (let from = 0; from < n; ) {
      const take = Math.min(n - from, HOP - this.fill);
      for (let c = 0; c < channels.length; c++) {
        const x = channels[c];
        const ring = this.input[c];
        const o = this.output[c];
        for (let i = 0; i < take; i++) {
          ring[FFT_SIZE - HOP + this.fill + i] = x[from + i];
          x[from + i] = o[this.fill + i];
        }
      }
      this.fill += take;
      from += take;
      if (this.fill === HOP) {
        this.frame();
        this.fill = 0;
      }
    }
  }

  private frame(): void {
    const { re, im, w, input, output, fft } = this;
    const l = input[0];
    const r = input[1];
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = l[i] * w[i];
      im[i] = r ? r[i] * w[i] : 0;
    }
    fft.run(re, im);
    if (this.noise && this.setting) this.gate(this.noise, this.setting);
    for (let k = 0; k < BINS; k++) {
      const g = (this.noise ? this.gain[k] : 1) * (this.curve ? this.curve[k] : 1);
      re[k] *= g;
      im[k] *= g;
      if (k > 0 && k < BINS - 1) {
        re[FFT_SIZE - k] *= g;
        im[FFT_SIZE - k] *= g;
      }
    }
    fft.run(re, im, true);
    for (let c = 0; c < input.length; c++) {
      const from = c === 0 ? re : im;
      const o = output[c];
      o.copyWithin(0, HOP);
      o.fill(0, FFT_SIZE - HOP);
      // Four windows overlap and add up to 2.
      for (let i = 0; i < FFT_SIZE; i++) o[i] += (from[i] * w[i]) / 2;
      input[c].copyWithin(0, HOP);
    }
  }

  private gate(noise: Float64Array, { reduce, sensitivity }: NoiseSetting): void {
    const { re, im, power, slow, gain, want } = this;
    const least = fromDb(-reduce);
    const low = 1 + sensitivity * 5;
    const span = 7;
    for (let k = 0; k < BINS; k++) {
      const m = (FFT_SIZE - k) % FFT_SIZE;
      const p = (re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m]) / 2;
      // Noise jumps about from moment to moment; a short average tells it from speech.
      slow[k] += (p - slow[k]) * 0.35;
      power[k] = Math.max(slow[k], p * 0.35);
    }
    for (let k = 0; k < BINS; k++) {
      const a = Math.max(0, k - 2);
      const b = Math.min(BINS - 1, k + 2);
      let p = 0;
      let q = 0;
      for (let j = a; j <= b; j++) {
        p += power[j];
        q += noise[j];
      }
      const over = 10 * Math.log10((p + 1e-14) / (q + 1e-14)) - low;
      want[k] = over >= span ? 1 : over <= 0 ? least : fromDb((-reduce * (span - over)) / span);
    }
    for (let k = 0; k < BINS; k++) {
      const a = Math.max(0, k - 1);
      const b = Math.min(BINS - 1, k + 1);
      const g = (want[a] + want[k] * 2 + want[b]) / 4;
      // Opens at once, closes over about a tenth of a second.
      gain[k] = g > gain[k] ? g : gain[k] + (g - gain[k]) * 0.18;
    }
  }
}

/* ---------------------------------------------------------------- dynamics -- */

const pole = (ms: number, rate: number) => (ms <= 0 ? 0 : Math.exp(-1 / ((ms / 1000) * rate)));

/** Turns the sound down a little further between words. */
export class Expander implements Effect {
  readonly latency: number;
  private readonly delay: Float32Array[];
  private at = 0;
  private level = 0;
  private hold = 0;
  private g: number;
  private readonly floor: number;
  constructor(
    channels: number,
    private readonly rate: number,
    private readonly threshold: number,
    range: number,
  ) {
    this.latency = Math.round(rate * 0.012);
    this.delay = Array.from({ length: channels }, () => new Float32Array(this.latency));
    this.floor = fromDb(-range);
    this.g = 1;
  }
  process(channels: readonly Float32Array[]): void {
    const { rate, floor, delay } = this;
    const limit = fromDb(this.threshold);
    const fall = pole(15, rate);
    const open = 1 - pole(3, rate);
    const close = 1 - pole(90, rate);
    const wait = rate * 0.12;
    for (let i = 0; i < channels[0].length; i++) {
      let v = Math.abs(channels[0][i]);
      if (channels[1]) v = Math.max(v, Math.abs(channels[1][i]));
      this.level = v > this.level ? v : this.level * fall;
      if (this.level > limit) this.hold = wait;
      else if (this.hold > 0) this.hold--;
      const target = this.hold > 0 ? 1 : Math.max(floor, (this.level / limit) ** 1.5);
      this.g += (target - this.g) * (target > this.g ? open : close);
      for (let c = 0; c < channels.length; c++) {
        const d = delay[c];
        const out = d[this.at] * this.g;
        d[this.at] = channels[c][i];
        channels[c][i] = out;
      }
      this.at = (this.at + 1) % this.latency;
    }
  }
}

export interface CompressorSetting {
  /** dB. */
  threshold: number;
  ratio: number;
  /** Milliseconds. */
  attack: number;
  release: number;
  knee: number;
  makeup: number;
}

/** Makes loud and quiet words closer to each other. */
export class Compressor implements Effect {
  readonly latency = 0;
  /** Gain reduction right now, in dB, for a meter. */
  reduction = 0;
  private y1 = 0;
  private yl = 0;
  constructor(
    private readonly rate: number,
    private readonly s: CompressorSetting,
  ) {}
  process(channels: readonly Float32Array[]): void {
    const { threshold: t, ratio, knee, makeup } = this.s;
    const a = pole(this.s.attack, this.rate);
    const r = pole(this.s.release, this.rate);
    const slope = 1 - 1 / Math.max(1, ratio);
    let { y1, yl } = this;
    const [l, right] = channels;
    for (let i = 0; i < l.length; i++) {
      let v = l[i] < 0 ? -l[i] : l[i];
      if (right) {
        const w = right[i] < 0 ? -right[i] : right[i];
        if (w > v) v = w;
      }
      const x = v < 1e-6 ? -120 : 8.685889638 * Math.log(v);
      const over = x - t;
      const down = 2 * over < -knee ? 0 : 2 * over > knee ? slope * over : (slope * (over + knee / 2) ** 2) / (2 * knee);
      y1 = Math.max(down, r * y1 + (1 - r) * down);
      yl = a * yl + (1 - a) * y1;
      const g = Math.exp((makeup - yl) * 0.115129254649702);
      l[i] *= g;
      if (right) right[i] *= g;
    }
    this.y1 = y1;
    this.yl = yl;
    this.reduction = yl;
  }
}

/** Softens sharp s and sh sounds. */
export class DeEsser implements Effect {
  readonly latency = 0;
  private readonly high: Filters;
  private bufs: Float32Array[] = [];
  private eHigh = 0;
  private eAll = 0;
  private g = 1;
  constructor(
    private readonly rate: number,
    /** 0 to 1. */
    private readonly amount: number,
  ) {
    this.high = new Filters([{ kind: 'highpass', f: 5200, g: 0, q: Math.SQRT1_2 }], rate);
  }
  process(channels: readonly Float32Array[]): void {
    const n = channels[0].length;
    if ((this.bufs[0]?.length ?? 0) !== n || this.bufs.length !== channels.length) this.bufs = channels.map(() => new Float32Array(n));
    channels.forEach((x, c) => {
      this.bufs[c].set(x);
    });
    this.high.process(this.bufs);
    const s = 1 - pole(4, this.rate);
    const up = 1 - pole(25, this.rate);
    const down = 1 - pole(1.5, this.rate);
    // Speech has about a tenth of its energy up here; an s has most of it.
    const share = 0.42 - this.amount * 0.27;
    const least = fromDb(-4 - this.amount * 10);
    for (let i = 0; i < n; i++) {
      let h = 0;
      let a = 0;
      for (let c = 0; c < channels.length; c++) {
        h += this.bufs[c][i] ** 2;
        a += channels[c][i] ** 2;
      }
      this.eHigh += (h - this.eHigh) * s;
      this.eAll += (a - this.eAll) * s;
      const part = this.eAll > 1e-7 ? this.eHigh / this.eAll : 0;
      const target = part <= share ? 1 : Math.max(least, (share / part) ** 0.75);
      this.g += (target - this.g) * (target < this.g ? down : up);
      const cut = 1 - this.g;
      for (let c = 0; c < channels.length; c++) channels[c][i] -= cut * this.bufs[c][i];
    }
  }
}

/** Rides the level like a hand on a fader: slow, and looking ahead. */
export class Leveller implements Effect {
  readonly latency: number;
  private readonly step: number;
  private readonly delay: Float32Array[];
  private at = 0;
  private sum = 0;
  private n = 0;
  private readonly recent: number[] = [];
  private g = 1;
  private target = 1;
  constructor(
    channels: number,
    private readonly rate: number,
    /** Level speech should have, in dB RMS. */
    private readonly level: number,
    /** The most it may turn up or down, in dB. */
    private readonly range: number,
  ) {
    this.step = Math.round(rate / 50);
    this.latency = this.step * 60;
    this.delay = Array.from({ length: channels }, () => new Float32Array(this.latency));
  }
  process(channels: readonly Float32Array[]): void {
    const move = 1 - pole(250, this.rate);
    for (let i = 0; i < channels[0].length; i++) {
      for (let c = 0; c < channels.length; c++) this.sum += channels[c][i] ** 2;
      if (++this.n === this.step) {
        this.recent.push(this.sum / (this.step * channels.length));
        if (this.recent.length > 120) this.recent.shift();
        this.sum = 0;
        this.n = 0;
        this.target = this.wanted();
      }
      this.g += (this.target - this.g) * move;
      for (let c = 0; c < channels.length; c++) {
        const d = this.delay[c];
        const out = d[this.at] * this.g;
        d[this.at] = channels[c][i];
        channels[c][i] = out;
      }
      this.at = (this.at + 1) % this.latency;
    }
  }
  /** From the 2.4 seconds around now, without the pauses. */
  private wanted(): number {
    const top = Math.max(...this.recent);
    const gate = Math.max(top * 0.01, 1e-5);
    let sum = 0;
    let n = 0;
    for (const v of this.recent)
      if (v > gate) {
        sum += v;
        n++;
      }
    if (!n || top < 3e-5) return this.target;
    const change = this.level - 10 * Math.log10(sum / n);
    return fromDb(Math.max(-this.range, Math.min(this.range, change)));
  }
}

/* ----------------------------------------------------------------- limiter -- */

const LOOK = 4;
/** Keeps every peak, between samples too, under a ceiling, without a click. */
export class Limiter implements Effect {
  readonly latency: number;
  /** Most reduction so far, in dB. */
  deepest = 0;
  private readonly hold: number;
  private readonly delay: Float32Array[];
  private readonly tails: Float64Array[];
  private at = 0;
  private readonly minAt: number[] = [];
  private readonly minVal: number[] = [];
  private readonly box: Float64Array;
  private boxSum: number;
  private boxAt = 0;
  private count = 0;
  private env = 1;
  constructor(
    channels: number,
    private readonly rate: number,
    /** dB below full scale. */
    ceiling: number,
  ) {
    this.hold = Math.round((rate * LOOK) / 1000);
    this.latency = this.hold + 6;
    this.delay = Array.from({ length: channels }, () => new Float32Array(this.latency));
    this.tails = Array.from({ length: channels }, () => new Float64Array(12));
    this.box = new Float64Array(this.hold).fill(1);
    this.boxSum = this.hold;
    this.top = fromDb(ceiling);
  }
  private readonly top: number;
  process(channels: readonly Float32Array[]): void {
    const { top, hold, tails, delay, box, minAt, minVal } = this;
    const release = 1 - pole(80, this.rate);
    const filters = quarter();
    for (let i = 0; i < channels[0].length; i++) {
      let peak = 0;
      for (let c = 0; c < channels.length; c++) {
        const t = tails[c];
        t.copyWithin(0, 1);
        t[11] = channels[c][i];
        const near = Math.max(Math.abs(t[5]), Math.abs(t[6]));
        if (near > peak) peak = near;
        if (near > top * 0.6)
          for (const h of filters) {
            let s = 0;
            for (let k = 0; k < 12; k++) s += h[k] * t[k];
            if (s < 0) s = -s;
            if (s > peak) peak = s;
          }
      }
      const need = peak > top ? top / peak : 1;
      // Lowest gain needed in the next few milliseconds.
      while (minVal.length && minVal[minVal.length - 1] >= need) {
        minVal.pop();
        minAt.pop();
      }
      minVal.push(need);
      minAt.push(this.count);
      if (minAt[0] <= this.count - hold) {
        minAt.shift();
        minVal.shift();
      }
      this.count++;
      const low = minVal[0];
      this.env = low < this.env ? low : this.env + (low - this.env) * release;
      this.boxSum += this.env - box[this.boxAt];
      box[this.boxAt] = this.env;
      this.boxAt = (this.boxAt + 1) % hold;
      const g = Math.min(1, this.boxSum / hold);
      if (g < this.deepest) this.deepest = g;
      for (let c = 0; c < channels.length; c++) {
        const d = delay[c];
        const out = d[this.at] * g;
        d[this.at] = channels[c][i];
        channels[c][i] = out;
      }
      this.at = (this.at + 1) % this.latency;
    }
  }
}
let quarters: Float64Array[] | null = null;
function quarter(): Float64Array[] {
  if (quarters) return quarters;
  quarters = [1, 2, 3].map((p) => {
    const h = new Float64Array(12);
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      const x = i - 5 - p / 4;
      h[i] = (Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos((Math.PI * x) / 6));
      sum += h[i];
    }
    for (let i = 0; i < 12; i++) h[i] /= sum;
    return h;
  });
  return quarters;
}

/* ----------------------------------------------------------------- a whole chain -- */

export interface VoiceChain {
  on: boolean;
  /** Removes rumble below this many Hz; 0 leaves it. */
  lowCut: number;
  hum: 0 | 50 | 60;
  noise: { on: boolean; reduce: number; sensitivity: number };
  expander: { on: boolean; threshold: number; range: number };
  eq: Band[];
  deEss: number;
  comp: { on: boolean } & CompressorSetting;
  leveller: { on: boolean; range: number };
}

/** What the thresholds count on: speech arrives at this level (clips are set to it), in dB RMS. */
export const SPEECH_LEVEL = -20;

const flat = (): Band[] => [
  { kind: 'lowshelf', f: 120, g: 0, q: 0.7 },
  { kind: 'peak', f: 350, g: 0, q: 1 },
  { kind: 'peak', f: 3200, g: 0, q: 0.9 },
  { kind: 'highshelf', f: 9000, g: 0, q: 0.7 },
];
const eq = (...gains: [number, number, number, number]): Band[] => flat().map((b, i) => ({ ...b, g: gains[i] }));

export const PLAIN: VoiceChain = {
  on: true,
  lowCut: 0,
  hum: 0,
  noise: { on: false, reduce: 12, sensitivity: 0.4 },
  expander: { on: false, threshold: -48, range: 8 },
  eq: flat(),
  deEss: 0,
  comp: { on: false, threshold: -22, ratio: 2, attack: 8, release: 120, knee: 8, makeup: 0 },
  leveller: { on: false, range: 6 },
};

export const VOICE_PRESETS: readonly { id: string; name: string; hint: string; chain: VoiceChain }[] = [
  { id: 'plain', name: 'As recorded', hint: 'No processing', chain: PLAIN },
  {
    id: 'narrator',
    name: 'Narrator',
    hint: 'Gentle: rumble out, room noise down a little, light compression',
    chain: {
      ...PLAIN,
      lowCut: 75,
      noise: { on: true, reduce: 10, sensitivity: 0.35 },
      expander: { on: true, threshold: -50, range: 6 },
      eq: eq(0, -1.5, 1, 1),
      deEss: 0.35,
      comp: { on: true, threshold: -20, ratio: 2.2, attack: 10, release: 140, knee: 10, makeup: 1.5 },
    },
  },
  {
    id: 'podcast',
    name: 'Podcast voice',
    hint: 'Fuller and closer, evens out loud and quiet',
    chain: {
      ...PLAIN,
      lowCut: 80,
      noise: { on: true, reduce: 12, sensitivity: 0.4 },
      expander: { on: true, threshold: -46, range: 9 },
      eq: eq(1.5, -2, 2, 1.5),
      deEss: 0.45,
      comp: { on: true, threshold: -24, ratio: 3, attack: 6, release: 110, knee: 8, makeup: 4 },
      leveller: { on: true, range: 6 },
    },
  },
  {
    id: 'guest',
    name: 'Remote guest',
    hint: 'For calls and laptop microphones: less mud and boxiness, steadier level',
    chain: {
      ...PLAIN,
      lowCut: 110,
      noise: { on: true, reduce: 16, sensitivity: 0.55 },
      expander: { on: true, threshold: -44, range: 12 },
      eq: eq(0, -4, 3, 2),
      deEss: 0.3,
      comp: { on: true, threshold: -26, ratio: 3.5, attack: 5, release: 100, knee: 8, makeup: 5 },
      leveller: { on: true, range: 10 },
    },
  },
  {
    id: 'gallery',
    name: 'Audio guide',
    hint: 'Clear in noisy rooms and on small speakers',
    chain: {
      ...PLAIN,
      lowCut: 140,
      noise: { on: true, reduce: 14, sensitivity: 0.45 },
      expander: { on: true, threshold: -44, range: 10 },
      eq: eq(-3, -3, 4, 2),
      deEss: 0.4,
      comp: { on: true, threshold: -28, ratio: 4, attack: 4, release: 90, knee: 6, makeup: 8 },
      leveller: { on: true, range: 8 },
    },
  },
];

/** What a chain needs to know about the sound it works on. */
export interface ChainContext {
  readonly channels: number;
  readonly rate: number;
  readonly profile: readonly number[] | null;
  readonly match: readonly number[] | null;
}

export function buildChain(chain: VoiceChain, { channels, rate, profile, match }: ChainContext): Effect[] {
  if (!chain.on) return [];
  const out: Effect[] = [];
  if (chain.lowCut > 0)
    out.push(
      new Filters(
        [
          { kind: 'highpass', f: chain.lowCut, g: 0, q: 0.54 },
          { kind: 'highpass', f: chain.lowCut, g: 0, q: 1.31 },
        ],
        rate,
      ),
    );
  if (chain.hum) out.push(humFilters(chain.hum, rate));
  const noise = chain.noise.on && profile ? { profile, reduce: chain.noise.reduce, sensitivity: chain.noise.sensitivity } : null;
  if (noise || match) out.push(new Spectral(channels, rate, noise, match));
  if (chain.expander.on) out.push(new Expander(channels, rate, chain.expander.threshold, chain.expander.range));
  const bands = chain.eq.filter((b) => b.g !== 0 || b.kind === 'highpass' || b.kind === 'lowpass' || b.kind === 'notch');
  if (bands.length) out.push(new Filters(bands, rate));
  if (chain.deEss > 0) out.push(new DeEsser(rate, chain.deEss));
  if (chain.comp.on) out.push(new Compressor(rate, chain.comp));
  if (chain.leveller.on) out.push(new Leveller(channels, rate, SPEECH_LEVEL, chain.leveller.range));
  return out;
}

export const chainLatency = (effects: readonly Effect[]): number => effects.reduce((n, e) => n + e.latency, 0);

export { db, fromDb };
