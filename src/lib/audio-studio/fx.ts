/** Effects: each has numbers that can be changed while it runs, and works on two channels at a time. */
import { Compressor, type CompressorSetting, coefficients, DeEsser, type Effect, FFT_SIZE, humFilters, Leveller, Limiter, Spectral } from '../audio/dsp';
import { Fft } from '../audio/fft';
import { fromDb } from '../audio/loudness';
import type { BandSetting, FxValue, FxValues } from './model';

export type FxParam =
  | { id: string; name: string; kind: 'range'; min: number; max: number; step: number; value: number; unit?: string /** Low numbers get more of the slider. */; curve?: boolean }
  | { id: string; name: string; kind: 'pick'; value: string; options: readonly (readonly [string, string])[] }
  | { id: string; name: string; kind: 'check'; value: boolean }
  | { id: string; name: string; kind: 'bands'; value: readonly BandSetting[] }
  | { id: string; name: string; kind: 'noise'; value: null };

/** An effect that is running. */
export interface Fx {
  readonly latency: number;
  set(values: FxValues, tempo: number): void;
  process(l: Float32Array, r: Float32Array): void;
  /** For a meter: how much it takes away right now, in dB. */
  reduction?(): number;
}
export interface FxInfo {
  id: string;
  name: string;
  group: 'Level' | 'Tone' | 'Space' | 'Movement' | 'Colour' | 'Clean' | 'Pitch';
  what: string;
  params: readonly FxParam[];
  build: (rate: number) => Fx;
}

const N = (id: string, name: string, min: number, max: number, value: number, step: number, unit = '', curve = false): FxParam => ({ id, name, kind: 'range', min, max, value, step, unit, curve });
const C = (id: string, name: string, value: boolean): FxParam => ({ id, name, kind: 'check', value });
const P = (id: string, name: string, options: readonly (readonly [string, string])[], value = options[0][0]): FxParam => ({ id, name, kind: 'pick', options, value });
const num = (v: FxValues, k: string, usual = 0): number => (typeof v[k] === 'number' ? (v[k] as number) : usual);
const NOTES = [
  ['free', 'Free'],
  ['4', 'Whole note'],
  ['2', 'Half'],
  ['1.5', 'Dotted quarter'],
  ['1', 'Quarter'],
  ['0.75', 'Dotted eighth'],
  ['0.6667', 'Quarter triplet'],
  ['0.5', 'Eighth'],
  ['0.3333', 'Eighth triplet'],
  ['0.25', 'Sixteenth'],
] as const;

/** Follows a number without a jump. */
class Smooth {
  value: number;
  private to: number;
  private readonly k: number;
  constructor(value: number, rate: number, ms = 12) {
    this.value = value;
    this.to = value;
    this.k = 1 - Math.exp(-1000 / (ms * rate));
  }
  aim(v: number): void {
    this.to = v;
  }
  jump(v: number): void {
    this.to = v;
    this.value = v;
  }
  next(): number {
    this.value += (this.to - this.value) * this.k;
    return this.value;
  }
}
/** Two poles, as a filter that can be moved while it runs (Andrew Simper's form). */
class Svf {
  private a = 0;
  private b = 0;
  private g = 0;
  private k = 1;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  low = 0;
  band = 0;
  high = 0;
  set(f: number, q: number, rate: number): void {
    this.g = Math.tan(Math.PI * Math.min(0.49, Math.max(10, f) / rate));
    this.k = 1 / Math.max(0.3, q);
    this.a1 = 1 / (1 + this.g * (this.g + this.k));
    this.a2 = this.g * this.a1;
    this.a3 = this.g * this.a2;
  }
  tick(x: number): void {
    const v3 = x - this.b;
    const v1 = this.a1 * this.a + this.a2 * v3;
    const v2 = this.b + this.a2 * this.a + this.a3 * v3;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    this.low = v2;
    this.band = v1;
    this.high = x - this.k * v1 - v2;
  }
}

export { Svf };

class Line {
  readonly data: Float32Array;
  at = 0;
  private readonly mask: number;
  constructor(frames: number) {
    const n = 2 ** Math.ceil(Math.log2(Math.max(4, frames + 4)));
    this.data = new Float32Array(n);
    this.mask = n - 1;
  }
  put(x: number): void {
    this.data[this.at] = x;
    this.at = (this.at + 1) & this.mask;
  }
  /** What went in so many frames ago; between frames by a curve through four. */
  get(back: number): number {
    const i = Math.floor(back);
    const f = back - i;
    const { data: d, mask: m } = this;
    const p = this.at - 1 - i;
    const [y0, y1, y2, y3] = [d[(p + 1) & m], d[p & m], d[(p - 1) & m], d[(p - 2) & m]];
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * f + c2) * f + c1) * f + y1;
  }
  whole(back: number): number {
    return this.data[(this.at - 1 - back) & this.mask];
  }
}

/* ------------------------------------------------------------------------ level -- */

export const BANDS: readonly BandSetting[] = [
  { kind: 'highpass', f: 30, g: 0, q: 0.71, on: false },
  { kind: 'lowshelf', f: 120, g: 0, q: 0.71, on: true },
  { kind: 'peak', f: 400, g: 0, q: 1, on: true },
  { kind: 'peak', f: 1500, g: 0, q: 1, on: true },
  { kind: 'peak', f: 5000, g: 0, q: 1, on: true },
  { kind: 'highshelf', f: 10000, g: 0, q: 0.71, on: true },
  { kind: 'lowpass', f: 18000, g: 0, q: 0.71, on: false },
];
class Eq implements Fx {
  readonly latency = 0;
  private list: { c: number[]; to: number[]; z: Float64Array }[] = [];
  constructor(private readonly rate: number) {}
  set(v: FxValues): void {
    const bands = ((v.bands as readonly BandSetting[] | undefined) ?? BANDS).filter((b) => b.on && !(b.kind !== 'highpass' && b.kind !== 'lowpass' && b.kind !== 'notch' && Math.abs(b.g) < 0.01));
    this.list = bands.map((b, i) => {
      const to = coefficients(b, this.rate) as number[];
      const old = this.list[i];
      return { c: old ? old.c : [...to], to, z: old?.z ?? new Float64Array(4) };
    });
  }
  process(l: Float32Array, r: Float32Array): void {
    for (const s of this.list) {
      const { c, to, z } = s;
      // Settings glide, so that a moved handle makes no crackle.
      for (let k = 0; k < 5; k++) c[k] += (to[k] - c[k]) * 0.35;
      const [b0, b1, b2, a1, a2] = c;
      let [z1, z2, z3, z4] = z;
      for (let i = 0; i < l.length; i++) {
        const x = l[i];
        const y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        l[i] = y;
        const u = r[i];
        const w = b0 * u + z3;
        z3 = b1 * u - a1 * w + z4;
        z4 = b2 * u - a2 * w;
        r[i] = w;
      }
      z[0] = z1;
      z[1] = z2;
      z[2] = z3;
      z[3] = z4;
    }
  }
}
class Comp implements Fx {
  readonly latency = 0;
  private readonly s: CompressorSetting = { threshold: -20, ratio: 3, attack: 8, release: 120, knee: 6, makeup: 0 };
  private readonly c: Compressor;
  constructor(rate: number) {
    this.c = new Compressor(rate, this.s);
  }
  set(v: FxValues): void {
    Object.assign(this.s, { threshold: num(v, 'threshold'), ratio: num(v, 'ratio', 3), attack: num(v, 'attack', 8), release: num(v, 'release', 120), knee: num(v, 'knee'), makeup: num(v, 'makeup') });
  }
  process(l: Float32Array, r: Float32Array): void {
    this.c.process([l, r]);
  }
  reduction(): number {
    return this.c.reduction;
  }
}
/** Wraps an effect whose numbers are fixed when it is made: a new one is made when they change. */
class Remade implements Fx {
  readonly latency: number;
  private key = '';
  private now: Effect;
  constructor(
    private readonly make: (v: FxValues) => Effect,
    first: FxValues,
    private readonly say?: (e: Effect) => number,
  ) {
    this.now = make(first);
    this.latency = this.now.latency;
  }
  set(v: FxValues): void {
    const key = JSON.stringify(v);
    if (key === this.key) return;
    this.key = key;
    this.now = this.make(v);
  }
  process(l: Float32Array, r: Float32Array): void {
    this.now.process([l, r]);
  }
  reduction(): number {
    return this.say?.(this.now) ?? 0;
  }
}
class Limit implements Fx {
  readonly latency: number;
  private lim: Limiter;
  private top = -1;
  private readonly drive: Smooth;
  constructor(private readonly rate: number) {
    this.lim = new Limiter(2, rate, -1);
    this.latency = this.lim.latency;
    this.drive = new Smooth(1, rate);
  }
  set(v: FxValues): void {
    this.drive.aim(fromDb(num(v, 'drive')));
    const top = num(v, 'ceiling', -1);
    if (top !== this.top) {
      this.top = top;
      this.lim = new Limiter(2, this.rate, top);
    }
  }
  process(l: Float32Array, r: Float32Array): void {
    for (let i = 0; i < l.length; i++) {
      const g = this.drive.next();
      l[i] *= g;
      r[i] *= g;
    }
    this.lim.deepest = 0;
    this.lim.process([l, r]);
  }
  reduction(): number {
    return this.lim.deepest;
  }
}
class Gate implements Fx {
  readonly latency = 0;
  private open = 0;
  private hold = 0;
  private env = 0;
  private s = { on: 0.01, off: 0.005, floor: 0, up: 0.1, down: 0.001, wait: 100 };
  constructor(private readonly rate: number) {}
  set(v: FxValues): void {
    const t = num(v, 'threshold', -45);
    const k = (ms: number) => 1 - Math.exp(-1000 / (Math.max(0.05, ms) * this.rate));
    this.s = {
      on: fromDb(t),
      off: fromDb(t - num(v, 'gap', 6)),
      floor: fromDb(-num(v, 'range', 60)),
      up: k(num(v, 'attack', 2)),
      down: k(num(v, 'release', 150)),
      wait: (num(v, 'hold', 60) * this.rate) / 1000,
    };
  }
  process(l: Float32Array, r: Float32Array): void {
    const { on, off, floor, up, down, wait } = this.s;
    for (let i = 0; i < l.length; i++) {
      const x = Math.max(Math.abs(l[i]), Math.abs(r[i]));
      this.env = x > this.env ? x : this.env * 0.9995;
      if (this.env > on) this.hold = wait;
      else if (this.env < off && this.hold > 0) this.hold--;
      const to = this.hold > 0 ? 1 : floor;
      this.open += (to - this.open) * (to > this.open ? up : down);
      l[i] *= this.open;
      r[i] *= this.open;
    }
  }
  reduction(): number {
    return this.open > 0 ? Math.min(60, -20 * Math.log10(this.open)) : 60;
  }
}
/** Splits at two places and compresses each part by itself. */
class Bands3 implements Fx {
  readonly latency = 0;
  private readonly s = [0, 1, 2].map((): CompressorSetting => ({ threshold: -24, ratio: 2, attack: 10, release: 150, knee: 6, makeup: 0 }));
  private readonly c: Compressor[];
  private readonly f: { lp1: Lr4[]; hp1: Lr4[]; lp2: Lr4[]; hp2: Lr4[]; all: Lr4[][] };
  private bufs = Array.from({ length: 6 }, () => new Float32Array(0));
  constructor(private readonly rate: number) {
    this.c = this.s.map((s) => new Compressor(rate, s));
    const two = () => [new Lr4(), new Lr4()];
    this.f = { lp1: two(), hp1: two(), lp2: two(), hp2: two(), all: [two(), two()] };
  }
  set(v: FxValues): void {
    const [a, b] = [num(v, 'low', 200), Math.max(num(v, 'low', 200) * 1.5, num(v, 'high', 3000))];
    for (const c of [0, 1]) {
      this.f.lp1[c].set('low', a, this.rate);
      this.f.hp1[c].set('high', a, this.rate);
      this.f.lp2[c].set('low', b, this.rate);
      this.f.hp2[c].set('high', b, this.rate);
      this.f.all[0][c].set('low', b, this.rate);
      this.f.all[1][c].set('high', b, this.rate);
    }
    const amount = num(v, 'amount', 50) / 100;
    ['g1', 'g2', 'g3'].forEach((g, i) => {
      Object.assign(this.s[i], { threshold: num(v, `t${i + 1}`, -24), ratio: 1 + amount * 5, attack: [20, 10, 4][i], release: [250, 150, 80][i], makeup: num(v, g) });
    });
  }
  process(l: Float32Array, r: Float32Array): void {
    const n = l.length;
    if (this.bufs[0].length !== n) this.bufs = Array.from({ length: 6 }, () => new Float32Array(n));
    const [l1, r1, l2, r2, l3, r3] = this.bufs;
    const { lp1, hp1, lp2, hp2, all } = this.f;
    [l, r].forEach((x, c) => {
      const [a, b, d] = c ? [r1, r2, r3] : [l1, l2, l3];
      for (let i = 0; i < n; i++) {
        const low = lp1[c].tick(x[i]);
        const rest = hp1[c].tick(x[i]);
        b[i] = lp2[c].tick(rest);
        d[i] = hp2[c].tick(rest);
        // The low part goes through the second split too, so that all three stay in step.
        a[i] = all[0][c].tick(low) + all[1][c].tick(low);
      }
    });
    this.c[0].process([l1, r1]);
    this.c[1].process([l2, r2]);
    this.c[2].process([l3, r3]);
    for (let i = 0; i < n; i++) {
      l[i] = l1[i] + l2[i] + l3[i];
      r[i] = r1[i] + r2[i] + r3[i];
    }
  }
  reduction(): number {
    return Math.max(...this.c.map((c) => c.reduction));
  }
}
/** Linkwitz and Riley's fourth order: two Butterworth filters in a row, whose halves add up flat. */
class Lr4 {
  private c: number[] = [1, 0, 0, 0, 0];
  private readonly z = new Float64Array(4);
  set(kind: 'low' | 'high', f: number, rate: number): void {
    this.c = coefficients({ kind: kind === 'low' ? 'lowpass' : 'highpass', f, g: 0, q: Math.SQRT1_2 }, rate);
  }
  tick(x: number): number {
    const [b0, b1, b2, a1, a2] = this.c;
    const { z } = this;
    const y = b0 * x + z[0];
    z[0] = b1 * x - a1 * y + z[1];
    z[1] = b2 * x - a2 * y;
    const w = b0 * y + z[2];
    z[2] = b1 * y - a1 * w + z[3];
    z[3] = b2 * y - a2 * w;
    return w;
  }
}
class Utility implements Fx {
  readonly latency = 0;
  private readonly g: Smooth;
  private readonly w: Smooth;
  private readonly b: Smooth;
  private flip = [1, 1];
  private swap = false;
  private below = 0;
  private readonly side = new Lr4();
  constructor(private readonly rate: number) {
    this.g = new Smooth(1, rate);
    this.w = new Smooth(1, rate);
    this.b = new Smooth(0, rate);
  }
  set(v: FxValues): void {
    this.g.aim(fromDb(num(v, 'gain')));
    this.w.aim(num(v, 'width', 100) / 100);
    this.b.aim(num(v, 'balance') / 100);
    this.flip = [v.flipL ? -1 : 1, v.flipR ? -1 : 1];
    this.swap = !!v.swap;
    this.below = num(v, 'below');
    if (this.below > 0) this.side.set('high', this.below, this.rate);
  }
  process(l: Float32Array, r: Float32Array): void {
    for (let i = 0; i < l.length; i++) {
      let [a, b] = this.swap ? [r[i], l[i]] : [l[i], r[i]];
      a *= this.flip[0];
      b *= this.flip[1];
      const m = (a + b) / 2;
      let s = ((a - b) / 2) * this.w.next();
      if (this.below > 0) s = this.side.tick(s);
      const g = this.g.next();
      const bal = this.b.next();
      l[i] = (m + s) * g * (bal > 0 ? 1 - bal : 1);
      r[i] = (m - s) * g * (bal < 0 ? 1 + bal : 1);
    }
  }
}

/* ----------------------------------------------------------------------- colour -- */

/** Works at twice the rate, so that new overtones do not fold back into the sound. */
class Drive implements Fx {
  readonly latency = 0;
  private kind = 'tape';
  private readonly g: Smooth;
  private readonly mix: Smooth;
  private readonly out: Smooth;
  private readonly tone = [new Svf(), new Svf()];
  private toneAt = 0;
  private readonly z = [new Float64Array(8), new Float64Array(8)];
  private readonly dc = new Float64Array(4);
  constructor(private readonly rate: number) {
    this.g = new Smooth(1, rate);
    this.mix = new Smooth(1, rate);
    this.out = new Smooth(1, rate);
  }
  set(v: FxValues): void {
    this.kind = String(v.kind ?? 'tape');
    this.g.aim(fromDb(num(v, 'drive', 12)));
    this.mix.aim(num(v, 'mix', 100) / 100);
    this.out.aim(fromDb(num(v, 'level')));
    this.toneAt = num(v, 'tone', 20000);
    for (const t of this.tone) t.set(this.toneAt, 0.7, this.rate);
  }
  private shape(x: number): number {
    switch (this.kind) {
      case 'tube': {
        // Pushes one side more than the other: even overtones, as a triode makes.
        const y = x + 0.25;
        return (y > 0 ? 1 - Math.exp(-y) : -1 + Math.exp(y * 0.8)) * 0.95 - 0.2101;
      }
      case 'hard':
        return Math.max(-0.9, Math.min(0.9, x));
      case 'fuzz': {
        const y = Math.tanh(x * 4);
        return Math.sign(y) * Math.abs(y) ** 0.4 * 0.8;
      }
      case 'fold': {
        const t = ((((x + 1) % 4) + 4) % 4) - 1;
        return t > 1 ? 2 - t : t;
      }
      default:
        return Math.tanh(x);
    }
  }
  process(l: Float32Array, r: Float32Array): void {
    [l, r].forEach((x, c) => {
      const z = this.z[c];
      for (let i = 0; i < x.length; i++) {
        const [g, m, o] = c === 0 ? [this.g.next(), this.mix.next(), this.out.next()] : [this.g.value, this.mix.value, this.out.value];
        const dry = x[i];
        // One sample between two, made by half-band filters before and after.
        const a = this.shape(half(z, 0, dry * g));
        const b = this.shape(half(z, 0, 0, true));
        let y = half(z, 4, a) * 0.5 + half(z, 4, b) * 0.5;
        // No constant part stays behind.
        const d = this.dc[c] + 0.9995 * this.dc[c + 2];
        void d;
        const hp = y - this.dc[c] + 0.9993 * this.dc[c + 2];
        this.dc[c] = y;
        this.dc[c + 2] = hp;
        y = hp;
        if (this.toneAt < 19_000) {
          this.tone[c].tick(y);
          y = this.tone[c].low;
        }
        x[i] = (dry + (y - dry) * m) * o;
      }
    });
  }
}
/** A gentle low pass over neighbours; `again` gives the sample between. */
function half(z: Float64Array, o: number, x: number, again = false): number {
  if (again) return (z[o] * 9 + z[o + 1] * 9 - z[o + 2] - z[o + 3]) / 16 + 0;
  z[o + 3] = z[o + 2];
  z[o + 2] = z[o + 1];
  z[o + 1] = z[o];
  z[o] = x;
  return x;
}
class Crush implements Fx {
  readonly latency = 0;
  private bits = 8;
  private every = 4;
  private mix = 1;
  private n = 0;
  private held = [0, 0];
  set(v: FxValues): void {
    this.bits = num(v, 'bits', 8);
    this.every = num(v, 'every', 4);
    this.mix = num(v, 'mix', 100) / 100;
  }
  process(l: Float32Array, r: Float32Array): void {
    const steps = 2 ** (this.bits - 1);
    for (let i = 0; i < l.length; i++) {
      this.n++;
      if (this.n >= this.every) {
        this.n -= this.every;
        this.held = [Math.round(l[i] * steps) / steps, Math.round(r[i] * steps) / steps];
      }
      l[i] += (this.held[0] - l[i]) * this.mix;
      r[i] += (this.held[1] - r[i]) * this.mix;
    }
  }
}
class Exciter implements Fx {
  readonly latency = 0;
  private readonly f = [new Lr4(), new Lr4()];
  private amount = 0.3;
  constructor(private readonly rate: number) {}
  set(v: FxValues): void {
    this.amount = num(v, 'amount', 30) / 100;
    for (const f of this.f) f.set('high', num(v, 'from', 3500), this.rate);
  }
  process(l: Float32Array, r: Float32Array): void {
    [l, r].forEach((x, c) => {
      for (let i = 0; i < x.length; i++) {
        const h = this.f[c].tick(x[i]);
        x[i] += (Math.tanh(h * 6) * 0.35 + h * h * 1.5) * this.amount;
      }
    });
  }
}

/* ------------------------------------------------------------------------ space -- */

class Echo implements Fx {
  readonly latency = 0;
  private readonly a: Line;
  private readonly b: Line;
  private readonly time: Smooth;
  private readonly mix: Smooth;
  private back = 0.4;
  private bounce = false;
  private readonly damp = [new Svf(), new Svf()];
  private readonly cut = [new Svf(), new Svf()];
  constructor(private readonly rate: number) {
    this.a = new Line(rate * 4.2);
    this.b = new Line(rate * 4.2);
    this.time = new Smooth(rate * 0.35, rate, 90);
    this.mix = new Smooth(0.3, rate);
  }
  private first = true;
  set(v: FxValues, tempo: number): void {
    const t = v.sync && v.sync !== 'free' ? Math.min(4, (60 / tempo) * Number(v.sync)) : num(v, 'time', 350) / 1000;
    if (this.first) this.time.jump(t * this.rate);
    else this.time.aim(t * this.rate);
    this.first = false;
    this.mix.aim(num(v, 'mix', 30) / 100);
    this.back = Math.min(0.98, num(v, 'feedback', 40) / 100);
    this.bounce = !!v.bounce;
    for (const d of this.damp) d.set(num(v, 'high', 6000), 0.7, this.rate);
    for (const d of this.cut) d.set(num(v, 'low', 80), 0.7, this.rate);
  }
  process(l: Float32Array, r: Float32Array): void {
    for (let i = 0; i < l.length; i++) {
      const t = Math.max(1, this.time.next() - 1);
      const [x, y] = [this.a.get(t), this.b.get(t)];
      this.damp[0].tick(x);
      this.damp[1].tick(y);
      this.cut[0].tick(this.damp[0].low);
      this.cut[1].tick(this.damp[1].low);
      const [u, w] = [this.cut[0].high * this.back, this.cut[1].high * this.back];
      if (this.bounce) {
        this.a.put((l[i] + r[i]) * 0.5 + w);
        this.b.put(u);
      } else {
        this.a.put(l[i] + u);
        this.b.put(r[i] + w);
      }
      const m = this.mix.next();
      l[i] += x * m;
      r[i] += y * m;
    }
  }
}
/** Eight delays that feed each other (a feedback delay network), after a few early reflections. */
class Reverb implements Fx {
  readonly latency = 0;
  private readonly lines: Line[];
  private readonly pre: Line[];
  private readonly lp = new Float64Array(8);
  private readonly diff: { line: Line; n: number }[];
  private lengths: number[] = [];
  private gains: number[] = [];
  private damp = 0.3;
  private wait = 0;
  private width = 1;
  private mix = new Smooth(0.25, 44100);
  private phase = 0;
  private wobble = 4;
  private early = 0.5;
  private readonly cut = [new Svf(), new Svf()];
  constructor(private readonly rate: number) {
    this.lines = Array.from({ length: 8 }, () => new Line(rate * 0.32));
    this.pre = [new Line(rate * 0.52), new Line(rate * 0.52)];
    this.diff = [142, 107, 379, 277, 151, 113, 389, 283].map((n) => ({ line: new Line(rate * 0.012), n: Math.round((n * rate) / 44100) }));
    this.mix = new Smooth(0.25, rate);
  }
  set(v: FxValues): void {
    const size = num(v, 'size', 50) / 100;
    const decay = num(v, 'decay', 1.8);
    const base = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0617, 0.0683, 0.0797];
    this.lengths = base.map((b) => Math.max(200, Math.round(b * (0.35 + size * 2.4) * this.rate)));
    // Each line loses 60 dB in the time asked for.
    this.gains = this.lengths.map((n) => 10 ** ((-3 * n) / (decay * this.rate)));
    this.damp = Math.min(0.95, num(v, 'damp', 40) / 105);
    this.wait = Math.round((num(v, 'wait', 12) / 1000) * this.rate);
    this.width = num(v, 'width', 100) / 100;
    this.early = num(v, 'early', 50) / 100;
    this.mix.aim(num(v, 'mix', 25) / 100);
    for (const c of this.cut) c.set(num(v, 'low', 90), 0.7, this.rate);
  }
  private spread(x: number, from: number): number {
    for (let k = from; k < from + 4; k++) {
      const { line, n } = this.diff[k];
      const d = line.whole(n);
      const y = x - 0.62 * d;
      line.put(y);
      x = d + 0.62 * y;
    }
    return x;
  }
  process(l: Float32Array, r: Float32Array): void {
    const { lines, lp, lengths, gains, damp } = this;
    const out = new Float64Array(8);
    const E = [0.0043, 0.0215, 0.0225, 0.0268, 0.027, 0.0298, 0.0458, 0.0485, 0.0572, 0.0587, 0.0595, 0.0612];
    for (let i = 0; i < l.length; i++) {
      this.cut[0].tick(l[i]);
      this.cut[1].tick(r[i]);
      this.pre[0].put(this.cut[0].high);
      this.pre[1].put(this.cut[1].high);
      const a = this.spread(this.pre[0].whole(this.wait), 0);
      const b = this.spread(this.pre[1].whole(this.wait), 4);
      this.phase += 0.7 / this.rate;
      if (this.phase >= 1) this.phase -= 1;
      let sum = 0;
      for (let k = 0; k < 8; k++) {
        // The longer lines sway a little, which keeps the tail from ringing.
        const x = k >= 4 ? lines[k].get(lengths[k] + this.wobble * Math.sin(6.2831853 * (this.phase + k / 8))) : lines[k].whole(lengths[k]);
        lp[k] += (x - lp[k]) * (1 - damp);
        out[k] = lp[k] * gains[k];
        sum += out[k];
      }
      sum *= 0.25;
      for (let k = 0; k < 8; k++) lines[k].put((k % 2 ? b : a) * 0.5 + out[k] - sum);
      let wl = (out[0] - out[2] + out[4] - out[6]) * 0.6;
      let wr = (out[1] - out[3] + out[5] - out[7]) * 0.6;
      if (this.early > 0) {
        let [el, er] = [0, 0];
        for (let k = 0; k < E.length; k++) {
          const at = this.wait + Math.round(E[k] * this.rate);
          const g = 0.7 * (1 - k / 15);
          if (k % 2) el += this.pre[0].whole(at) * g;
          else er += this.pre[1].whole(at) * g;
        }
        wl += el * this.early * 0.45;
        wr += er * this.early * 0.45;
      }
      const mid = (wl + wr) / 2;
      const m = this.mix.next();
      const dry = Math.min(1, 2 - m * 2);
      l[i] = l[i] * dry + (mid + (wl - mid) * this.width) * m * 1.6;
      r[i] = r[i] * dry + (mid + (wr - mid) * this.width) * m * 1.6;
    }
  }
}

/* --------------------------------------------------------------------- movement -- */

const TAU = Math.PI * 2;
/** Chorus and flanger: copies whose delay sways. */
class Sway implements Fx {
  readonly latency = 0;
  private readonly lines: Line[];
  private phase = 0;
  private s = { rate: 0.8, depth: 0.003, base: 0.012, voices: 3, back: 0, mix: 0.5, spread: 1 };
  private readonly fb = [0, 0];
  constructor(
    private readonly rate: number,
    private readonly flange: boolean,
  ) {
    this.lines = [new Line(rate * 0.08), new Line(rate * 0.08)];
  }
  set(v: FxValues): void {
    const f = this.flange;
    this.s = {
      rate: num(v, 'rate', f ? 0.25 : 0.8),
      depth: ((num(v, 'depth', 50) / 100) * (f ? 0.004 : 0.006)) as number,
      base: f ? 0.0008 : 0.012,
      voices: f ? 1 : Math.round(num(v, 'voices', 3)),
      back: f ? num(v, 'feedback', 50) / 105 : 0,
      mix: num(v, 'mix', 50) / 100,
      spread: num(v, 'width', 100) / 100,
    };
  }
  process(l: Float32Array, r: Float32Array): void {
    const { rate, depth, base, voices, back, mix, spread } = this.s;
    for (let i = 0; i < l.length; i++) {
      this.phase += rate / this.rate;
      if (this.phase >= 1) this.phase -= 1;
      [l, r].forEach((x, c) => {
        const line = this.lines[c];
        line.put(x[i] + this.fb[c] * back);
        let wet = 0;
        for (let k = 0; k < voices; k++) {
          const p = this.phase + k / voices + c * 0.25 * spread;
          wet += line.get((base + k * 0.0037 + depth * (1 + Math.sin(TAU * p)) * 0.5) * this.rate);
        }
        wet /= Math.sqrt(voices);
        this.fb[c] = wet;
        x[i] = x[i] * (1 - mix * 0.5) + wet * mix;
      });
    }
  }
}
class Phaser implements Fx {
  readonly latency = 0;
  private phase = 0;
  private s = { rate: 0.4, depth: 0.7, back: 0.4, mix: 0.5, stages: 6 };
  private readonly z = [new Float64Array(12), new Float64Array(12)];
  private readonly last = [0, 0];
  constructor(private readonly rate: number) {}
  set(v: FxValues): void {
    this.s = { rate: num(v, 'rate', 0.4), depth: num(v, 'depth', 70) / 100, back: num(v, 'feedback', 40) / 105, mix: num(v, 'mix', 50) / 100, stages: Math.round(num(v, 'stages', 6)) };
  }
  process(l: Float32Array, r: Float32Array): void {
    const { rate, depth, back, mix, stages } = this.s;
    for (let i = 0; i < l.length; i++) {
      this.phase += rate / this.rate;
      if (this.phase >= 1) this.phase -= 1;
      [l, r].forEach((x, c) => {
        const sway = 0.5 + 0.5 * Math.sin(TAU * (this.phase + c * 0.2));
        const f = 200 * 2 ** (sway * depth * 4.6);
        const t = Math.tan((Math.PI * f) / this.rate);
        const a = (t - 1) / (t + 1);
        const z = this.z[c];
        let y = x[i] + this.last[c] * back;
        for (let k = 0; k < stages; k++) {
          const o = a * y + z[k];
          z[k] = y - a * o;
          y = o;
        }
        this.last[c] = y;
        x[i] = x[i] * (1 - mix * 0.5) + y * mix * 0.8;
      });
    }
  }
}
class Tremolo implements Fx {
  readonly latency = 0;
  private phase = 0;
  private s = { rate: 5, depth: 0.6, shape: 'sine', pan: 0 };
  private g = [1, 1];
  constructor(private readonly rate: number) {}
  set(v: FxValues, tempo: number): void {
    this.s = { rate: v.sync && v.sync !== 'free' ? tempo / 60 / Number(v.sync) : num(v, 'rate', 5), depth: num(v, 'depth', 60) / 100, shape: String(v.shape ?? 'sine'), pan: v.pan ? 0.5 : 0 };
  }
  process(l: Float32Array, r: Float32Array): void {
    const { rate, depth, shape, pan } = this.s;
    const wave = (p: number) => {
      const t = p % 1;
      return shape === 'square' ? (t < 0.5 ? 1 : 0) : shape === 'triangle' ? 1 - Math.abs(2 * t - 1) : shape === 'down' ? 1 - t : 0.5 + 0.5 * Math.sin(TAU * t);
    };
    for (let i = 0; i < l.length; i++) {
      this.phase = (this.phase + rate / this.rate) % 1;
      this.g[0] += (1 - depth * wave(this.phase) - this.g[0]) * 0.02;
      this.g[1] += (1 - depth * wave(this.phase + pan) - this.g[1]) * 0.02;
      l[i] *= this.g[0];
      r[i] *= this.g[1];
    }
  }
}
class Wah implements Fx {
  readonly latency = 0;
  private readonly f = [new Svf(), new Svf()];
  private phase = 0;
  private env = 0;
  private n = 0;
  private s = { kind: 'low', cut: 1200, q: 2, rate: 1, depth: 0, follow: 0, mix: 1 };
  constructor(private readonly rate: number) {}
  set(v: FxValues, tempo: number): void {
    this.s = {
      kind: String(v.kind ?? 'low'),
      cut: num(v, 'cut', 1200),
      q: num(v, 'q', 2),
      rate: v.sync && v.sync !== 'free' ? tempo / 60 / Number(v.sync) : num(v, 'rate', 1),
      depth: num(v, 'depth') / 100,
      follow: num(v, 'follow') / 100,
      mix: num(v, 'mix', 100) / 100,
    };
    this.n = 0;
  }
  process(l: Float32Array, r: Float32Array): void {
    const { kind, cut, q, rate, depth, follow, mix } = this.s;
    for (let i = 0; i < l.length; i++) {
      this.phase = (this.phase + rate / this.rate) % 1;
      const x = Math.max(Math.abs(l[i]), Math.abs(r[i]));
      this.env += (x - this.env) * (x > this.env ? 0.01 : 0.0004);
      if (this.n-- <= 0) {
        this.n = 16;
        const f = cut * 2 ** (depth * 3 * Math.sin(TAU * this.phase) + follow * 5 * Math.min(1, this.env * 2.5));
        this.f[0].set(f, q, this.rate);
        this.f[1].set(f, q, this.rate);
      }
      [l, r].forEach((y, c) => {
        const s = this.f[c];
        s.tick(y[i]);
        const w = kind === 'high' ? s.high : kind === 'band' ? s.band * 1.4 : s.low;
        y[i] += (w - y[i]) * mix;
      });
    }
  }
}
class Ring implements Fx {
  readonly latency = 0;
  private phase = 0;
  private f = 400;
  private mix = 1;
  constructor(private readonly rate: number) {}
  set(v: FxValues): void {
    this.f = num(v, 'f', 400);
    this.mix = num(v, 'mix', 60) / 100;
  }
  process(l: Float32Array, r: Float32Array): void {
    for (let i = 0; i < l.length; i++) {
      this.phase = (this.phase + this.f / this.rate) % 1;
      const g = 1 - this.mix + this.mix * Math.sin(TAU * this.phase);
      l[i] *= g;
      r[i] *= g;
    }
  }
}

/* ------------------------------------------------------------------------ pitch -- */

const GRAIN = 2048;
/** Higher or lower without getting faster: overlapping pieces, each begun where it fits the last one. */
class Shift implements Fx {
  readonly latency = GRAIN;
  private readonly lines: Line[];
  private readonly taps = [
    { back: GRAIN, t: 0 },
    { back: GRAIN, t: 0.5 },
  ];
  private ratio = 1;
  private mix = 1;
  constructor(rate: number) {
    this.lines = [new Line(rate * 0.4), new Line(rate * 0.4)];
  }
  set(v: FxValues): void {
    this.ratio = 2 ** ((num(v, 'steps') + num(v, 'cents') / 100) / 12);
    this.mix = num(v, 'mix', 100) / 100;
  }
  /** The place near `back` where the sound runs as it does at the other tap. */
  private fitting(back: number, other: number): number {
    const line = this.lines[0];
    const line2 = this.lines[1];
    let best = back;
    let most = -Infinity;
    for (let d = -420; d <= 420; d += 4) {
      const b = back + d;
      if (b < 260) continue;
      let sum = 0;
      let e = 1e-6;
      for (let k = 0; k < 256; k += 4) {
        const x = line.whole(Math.round(b) + k) + line2.whole(Math.round(b) + k);
        const y = line.whole(Math.round(other) + k) + line2.whole(Math.round(other) + k);
        sum += x * y;
        e += x * x;
      }
      const s = sum / Math.sqrt(e);
      if (s > most) {
        most = s;
        best = b;
      }
    }
    return best;
  }
  process(l: Float32Array, r: Float32Array): void {
    const { taps, ratio, mix, lines } = this;
    const speed = 1 - ratio;
    for (let i = 0; i < l.length; i++) {
      lines[0].put(l[i]);
      lines[1].put(r[i]);
      const dry = [lines[0].whole(GRAIN), lines[1].whole(GRAIN)];
      let [a, b] = [0, 0];
      for (let k = 0; k < 2; k++) {
        const tap = taps[k];
        const w = 0.5 - 0.5 * Math.cos(TAU * tap.t);
        a += lines[0].get(tap.back) * w;
        b += lines[1].get(tap.back) * w;
        tap.back += speed;
        tap.t += 1 / GRAIN;
        if (tap.t >= 1) {
          tap.t -= 1;
          // Begin where the piece will be centred on the wanted delay.
          const start = GRAIN - (speed * GRAIN) / 2;
          tap.back = Math.abs(speed) < 1e-6 ? GRAIN : Math.max(300, this.fitting(start, taps[1 - k].back));
        }
      }
      l[i] = dry[0] + (a - dry[0]) * mix;
      r[i] = dry[1] + (b - dry[1]) * mix;
    }
  }
}

/** Changes the colour of a voice: the whole form of its spectrum is moved, the notes stay. */
class Formant implements Fx {
  readonly latency = FFT_SIZE;
  private readonly fft = new Fft(FFT_SIZE);
  private readonly win = Float64Array.from({ length: FFT_SIZE }, (_, i) => Math.sqrt(0.5 - 0.5 * Math.cos((TAU * i) / FFT_SIZE)));
  private readonly inn = [new Float32Array(FFT_SIZE), new Float32Array(FFT_SIZE)];
  private readonly out = [new Float64Array(FFT_SIZE), new Float64Array(FFT_SIZE)];
  private at = 0;
  private by = 1;
  private readonly re = new Float64Array(FFT_SIZE);
  private readonly im = new Float64Array(FFT_SIZE);
  set(v: FxValues): void {
    this.by = 2 ** (num(v, 'steps', 0) / 12);
  }
  process(l: Float32Array, r: Float32Array): void {
    const hop = FFT_SIZE / 4;
    for (let i = 0; i < l.length; i++) {
      [l, r].forEach((x, c) => {
        const o = this.out[c][this.at];
        this.out[c][this.at] = 0;
        this.inn[c][this.at] = x[i];
        x[i] = o;
      });
      this.at = (this.at + 1) % FFT_SIZE;
      if (this.at % hop === 0) this.frame();
    }
  }
  private frame(): void {
    const { re, im, win } = this;
    for (let c = 0; c < 2; c++) {
      for (let i = 0; i < FFT_SIZE; i++) {
        re[i] = this.inn[c][(this.at + i) % FFT_SIZE] * win[i];
        im[i] = 0;
      }
      this.fft.run(re, im);
      const half = FFT_SIZE / 2;
      const m = new Float64Array(half + 1);
      for (let k = 0; k <= half; k++) m[k] = Math.hypot(re[k], im[k]) + 1e-9;
      // The form without the notes: a wide mean over the logarithm.
      const env = new Float64Array(half + 1);
      const W = 9;
      let sum = 0;
      for (let k = -W; k <= half; k++) {
        if (k + W <= half) sum += Math.log(m[Math.max(0, k + W)]);
        if (k - W - 1 >= 0) sum -= Math.log(m[k - W - 1]);
        if (k >= 0) env[k] = Math.exp(sum / (Math.min(half, k + W) - Math.max(0, k - W) + 1));
      }
      for (let k = 0; k <= half; k++) {
        const q = k / this.by;
        const i = Math.floor(q);
        const e = i + 1 <= half ? env[i] + (env[i + 1] - env[i]) * (q - i) : env[half] * 0.1;
        const g = Math.min(8, e / env[k]);
        re[k] *= g;
        im[k] *= g;
        if (k > 0 && k < half) {
          re[FFT_SIZE - k] = re[k];
          im[FFT_SIZE - k] = -im[k];
        }
      }
      this.fft.run(re, im, true);
      for (let i = 0; i < FFT_SIZE; i++) this.out[c][(this.at + i) % FFT_SIZE] += re[i] * win[i] * 0.5;
    }
  }
}

/* -------------------------------------------------------------------- the list -- */

const hum = (v: FxValues, rate: number): Effect => humFilters(num(v, 'mains', 50), rate);
export const FX: readonly FxInfo[] = [
  {
    id: 'eq',
    name: 'Equaliser',
    group: 'Tone',
    what: 'Seven bands: turn parts of the sound up or down.',
    params: [{ id: 'bands', name: 'Bands', kind: 'bands', value: BANDS }],
    build: (r) => new Eq(r),
  },
  {
    id: 'compressor',
    name: 'Compressor',
    group: 'Level',
    what: 'Makes loud and quiet places closer to each other.',
    params: [
      N('threshold', 'From', -60, 0, -20, 0.5, 'dB'),
      N('ratio', 'Ratio', 1, 20, 3, 0.1, ': 1', true),
      N('attack', 'Attack', 0.1, 100, 8, 0.1, 'ms', true),
      N('release', 'Release', 5, 2000, 120, 5, 'ms', true),
      N('knee', 'Knee', 0, 24, 6, 1, 'dB'),
      N('makeup', 'Then louder by', -12, 24, 0, 0.5, 'dB'),
    ],
    build: (r) => new Comp(r),
  },
  {
    id: 'multiband',
    name: 'Multiband compressor',
    group: 'Level',
    what: 'Low, middle and high sounds are evened out by themselves.',
    params: [
      N('low', 'Low up to', 60, 800, 200, 10, 'Hz', true),
      N('high', 'High from', 1000, 10000, 3000, 50, 'Hz', true),
      N('amount', 'Amount', 0, 100, 50, 1, '%'),
      N('t1', 'Low from', -60, 0, -24, 0.5, 'dB'),
      N('g1', 'Low louder', -12, 12, 0, 0.5, 'dB'),
      N('t2', 'Middle from', -60, 0, -24, 0.5, 'dB'),
      N('g2', 'Middle louder', -12, 12, 0, 0.5, 'dB'),
      N('t3', 'High from', -60, 0, -24, 0.5, 'dB'),
      N('g3', 'High louder', -12, 12, 0, 0.5, 'dB'),
    ],
    build: (r) => new Bands3(r),
  },
  {
    id: 'limiter',
    name: 'Limiter',
    group: 'Level',
    what: 'Nothing gets louder than the ceiling, between samples too.',
    params: [N('drive', 'Push', 0, 24, 0, 0.5, 'dB'), N('ceiling', 'Ceiling', -12, 0, -1, 0.1, 'dB')],
    build: (r) => new Limit(r),
  },
  {
    id: 'gate',
    name: 'Gate',
    group: 'Level',
    what: 'Silence where the sound falls under a level.',
    params: [
      N('threshold', 'Opens at', -80, 0, -45, 0.5, 'dB'),
      N('gap', 'Closes lower by', 0, 20, 6, 0.5, 'dB'),
      N('range', 'Quieter by', 3, 80, 60, 1, 'dB'),
      N('attack', 'Attack', 0.05, 50, 2, 0.05, 'ms', true),
      N('hold', 'Hold', 0, 1000, 60, 5, 'ms', true),
      N('release', 'Release', 5, 2000, 150, 5, 'ms', true),
    ],
    build: (r) => new Gate(r),
  },
  {
    id: 'leveller',
    name: 'Leveller',
    group: 'Level',
    what: 'Rides the volume of speech, as a hand on the fader would.',
    params: [N('level', 'Level', -36, -10, -20, 0.5, 'dB'), N('range', 'At most by', 3, 18, 9, 0.5, 'dB')],
    build: (r) => new Remade((v) => new Leveller(2, r, num(v, 'level', -20), num(v, 'range', 9)), {}),
  },
  {
    id: 'utility',
    name: 'Volume and width',
    group: 'Level',
    what: 'Volume, balance, width, swapped or turned channels.',
    params: [
      N('gain', 'Volume', -60, 24, 0, 0.5, 'dB'),
      N('balance', 'Balance', -100, 100, 0, 1, ''),
      N('width', 'Width', 0, 200, 100, 1, '%'),
      N('below', 'One channel below', 0, 400, 0, 10, 'Hz'),
      C('swap', 'Swap left and right', false),
      C('flipL', 'Turn the left wave over', false),
      C('flipR', 'Turn the right wave over', false),
    ],
    build: (r) => new Utility(r),
  },
  {
    id: 'filter',
    name: 'Filter',
    group: 'Tone',
    what: 'Cuts highs or lows; can sway with the beat or follow how loud it is (auto-wah).',
    params: [
      P('kind', 'Keeps', [
        ['low', 'Lows'],
        ['high', 'Highs'],
        ['band', 'A band'],
      ]),
      N('cut', 'At', 30, 18000, 1200, 10, 'Hz', true),
      N('q', 'Sharp', 0.3, 14, 1, 0.1, '', true),
      P('sync', 'In time', NOTES),
      N('rate', 'Sways', 0.05, 12, 1, 0.05, 'Hz', true),
      N('depth', 'Sway', 0, 100, 0, 1, '%'),
      N('follow', 'Follows loudness', -100, 100, 0, 1, '%'),
      N('mix', 'Mix', 0, 100, 100, 1, '%'),
    ],
    build: (r) => new Wah(r),
  },
  {
    id: 'exciter',
    name: 'Exciter',
    group: 'Tone',
    what: 'New overtones for a dull recording.',
    params: [N('from', 'From', 1000, 10000, 3500, 50, 'Hz', true), N('amount', 'Amount', 0, 100, 30, 1, '%')],
    build: (r) => new Exciter(r),
  },
  {
    id: 'reverb',
    name: 'Reverb',
    group: 'Space',
    what: 'A room around the sound, from a closet to a cathedral.',
    params: [
      N('size', 'Size', 0, 100, 50, 1, '%'),
      N('decay', 'Lasts', 0.1, 20, 1.8, 0.1, 's', true),
      N('damp', 'Soft walls', 0, 100, 40, 1, '%'),
      N('wait', 'Begins after', 0, 250, 12, 1, 'ms', true),
      N('early', 'First echoes', 0, 100, 50, 1, '%'),
      N('low', 'Without below', 20, 800, 90, 10, 'Hz', true),
      N('width', 'Width', 0, 100, 100, 1, '%'),
      N('mix', 'Mix', 0, 100, 25, 1, '%'),
    ],
    build: (r) => new Reverb(r),
  },
  {
    id: 'delay',
    name: 'Echo',
    group: 'Space',
    what: 'Repeats, in time with the music if you like.',
    params: [
      P('sync', 'In time', NOTES),
      N('time', 'Every', 1, 2000, 350, 1, 'ms', true),
      N('feedback', 'Again', 0, 98, 40, 1, '%'),
      N('high', 'Without above', 500, 18000, 6000, 50, 'Hz', true),
      N('low', 'Without below', 20, 1000, 80, 10, 'Hz', true),
      C('bounce', 'From side to side', false),
      N('mix', 'Mix', 0, 100, 30, 1, '%'),
    ],
    build: (r) => new Echo(r),
  },
  {
    id: 'chorus',
    name: 'Chorus',
    group: 'Movement',
    what: 'Several players instead of one.',
    params: [
      N('rate', 'Speed', 0.05, 8, 0.8, 0.05, 'Hz', true),
      N('depth', 'Depth', 0, 100, 50, 1, '%'),
      N('voices', 'Voices', 1, 6, 3, 1),
      N('width', 'Width', 0, 100, 100, 1, '%'),
      N('mix', 'Mix', 0, 100, 50, 1, '%'),
    ],
    build: (r) => new Sway(r, false),
  },
  {
    id: 'flanger',
    name: 'Flanger',
    group: 'Movement',
    what: 'A jet passing over.',
    params: [
      N('rate', 'Speed', 0.02, 5, 0.25, 0.01, 'Hz', true),
      N('depth', 'Depth', 0, 100, 60, 1, '%'),
      N('feedback', 'Again', 0, 95, 50, 1, '%'),
      N('width', 'Width', 0, 100, 60, 1, '%'),
      N('mix', 'Mix', 0, 100, 60, 1, '%'),
    ],
    build: (r) => new Sway(r, true),
  },
  {
    id: 'phaser',
    name: 'Phaser',
    group: 'Movement',
    what: 'Notches that move through the sound.',
    params: [
      N('rate', 'Speed', 0.02, 8, 0.4, 0.01, 'Hz', true),
      N('depth', 'Depth', 0, 100, 70, 1, '%'),
      N('stages', 'Stages', 2, 12, 6, 2),
      N('feedback', 'Again', 0, 95, 40, 1, '%'),
      N('mix', 'Mix', 0, 100, 60, 1, '%'),
    ],
    build: (r) => new Phaser(r),
  },
  {
    id: 'tremolo',
    name: 'Tremolo and auto-pan',
    group: 'Movement',
    what: 'Louder and quieter, or from side to side.',
    params: [
      P('sync', 'In time', NOTES),
      N('rate', 'Speed', 0.1, 20, 5, 0.1, 'Hz', true),
      N('depth', 'Depth', 0, 100, 60, 1, '%'),
      P('shape', 'Form', [
        ['sine', 'Round'],
        ['triangle', 'Even'],
        ['square', 'On and off'],
        ['down', 'Falling (pumping)'],
      ]),
      C('pan', 'From side to side', false),
    ],
    build: (r) => new Tremolo(r),
  },
  {
    id: 'drive',
    name: 'Distortion',
    group: 'Colour',
    what: 'From warm tape to fuzz.',
    params: [
      P('kind', 'Kind', [
        ['tape', 'Tape'],
        ['tube', 'Tube'],
        ['hard', 'Hard'],
        ['fuzz', 'Fuzz'],
        ['fold', 'Folded'],
      ]),
      N('drive', 'Push', 0, 48, 12, 0.5, 'dB'),
      N('tone', 'Without above', 500, 20000, 20000, 50, 'Hz', true),
      N('level', 'Then louder by', -36, 12, -6, 0.5, 'dB'),
      N('mix', 'Mix', 0, 100, 100, 1, '%'),
    ],
    build: (r) => new Drive(r),
  },
  {
    id: 'crusher',
    name: 'Bit crusher',
    group: 'Colour',
    what: 'The sound of old computers.',
    params: [N('bits', 'Bits', 1, 16, 8, 0.5), N('every', 'Keeps one sample of', 1, 60, 4, 1, '', true), N('mix', 'Mix', 0, 100, 100, 1, '%')],
    build: () => new Crush(),
  },
  {
    id: 'ring',
    name: 'Ring modulator',
    group: 'Colour',
    what: 'Metal voices and robots.',
    params: [N('f', 'Tone', 10, 4000, 400, 1, 'Hz', true), N('mix', 'Mix', 0, 100, 60, 1, '%')],
    build: (r) => new Ring(r),
  },
  {
    id: 'pitch',
    name: 'Pitch',
    group: 'Pitch',
    what: 'Higher or lower at the same speed.',
    params: [N('steps', 'Half tones', -24, 24, 0, 1), N('cents', 'Fine', -100, 100, 0, 1, 'cents'), N('mix', 'Mix', 0, 100, 100, 1, '%')],
    build: (r) => new Shift(r),
  },
  {
    id: 'formant',
    name: 'Voice colour',
    group: 'Pitch',
    what: 'A larger or smaller speaker, with the same melody.',
    params: [N('steps', 'Smaller or larger', -12, 12, 3, 0.5)],
    build: () => new Formant(),
  },
  {
    id: 'deesser',
    name: 'De-esser',
    group: 'Clean',
    what: 'Softens sharp s and sh sounds.',
    params: [N('amount', 'Amount', 0, 100, 50, 1, '%')],
    build: (r) => new Remade((v) => new DeEsser(r, num(v, 'amount', 50) / 100), {}),
  },
  {
    id: 'hum',
    name: 'Hum remover',
    group: 'Clean',
    what: 'Takes out the tone of the mains and its overtones.',
    params: [
      P('mains', 'Mains', [
        ['50', '50 Hz (India, Europe)'],
        ['60', '60 Hz (America)'],
      ]),
    ],
    build: (r) => new Remade((v) => hum({ mains: Number(v.mains ?? 50) }, r), {}),
  },
  {
    id: 'noise',
    name: 'Noise reduction',
    group: 'Clean',
    what: 'Takes away a steady background. Select a place with only the noise and take its print first.',
    params: [{ id: 'print', name: 'Noise print', kind: 'noise', value: null }, N('reduce', 'Quieter by', 3, 40, 15, 1, 'dB'), N('sensitivity', 'Takes', 0, 100, 40, 1, '%')],
    build: (r) =>
      new Remade(
        (v) =>
          Array.isArray(v.print) && v.print.length
            ? new Spectral(2, r, { profile: v.print as number[], reduce: num(v, 'reduce', 15), sensitivity: num(v, 'sensitivity', 40) / 100 }, null)
            : new Late(FFT_SIZE),
        { print: null },
      ),
  },
];
/** Only late, so that nothing jumps when a print is taken. */
class Late implements Effect {
  private readonly lines: Line[];
  constructor(readonly latency: number) {
    this.lines = [new Line(latency + 8), new Line(latency + 8)];
  }
  process(channels: readonly Float32Array[]): void {
    channels.forEach((x, c) => {
      for (let i = 0; i < x.length; i++) {
        this.lines[c].put(x[i]);
        x[i] = this.lines[c].whole(this.latency);
      }
    });
  }
}
export const fxInfo = (id: string): FxInfo | undefined => FX.find((f) => f.id === id);
export const fxDefaults = (id: string): FxValues => Object.fromEntries((fxInfo(id)?.params ?? []).map((p) => [p.id, p.value as FxValue]));

/** Several effects at once, for common wishes. */
export const RACKS: readonly { name: string; slots: readonly (readonly [string, FxValues])[] }[] = [
  {
    name: 'Clear speech',
    slots: [
      [
        'eq',
        {
          bands: [
            { kind: 'highpass', f: 80, g: 0, q: 0.71, on: true },
            { kind: 'peak', f: 280, g: -2.5, q: 1, on: true },
            { kind: 'peak', f: 3200, g: 2.5, q: 0.9, on: true },
            { kind: 'highshelf', f: 9000, g: 1.5, q: 0.71, on: true },
          ],
        },
      ],
      ['compressor', { threshold: -22, ratio: 3, attack: 6, release: 140, knee: 8, makeup: 4 }],
      ['deesser', { amount: 45 }],
      ['limiter', { drive: 0, ceiling: -1 }],
    ],
  },
  {
    name: 'Radio voice',
    slots: [
      [
        'eq',
        {
          bands: [
            { kind: 'highpass', f: 70, g: 0, q: 0.71, on: true },
            { kind: 'lowshelf', f: 140, g: 3, q: 0.71, on: true },
            { kind: 'peak', f: 400, g: -3, q: 1.2, on: true },
            { kind: 'peak', f: 4000, g: 3, q: 0.9, on: true },
          ],
        },
      ],
      ['compressor', { threshold: -28, ratio: 5, attack: 3, release: 90, knee: 6, makeup: 9 }],
      ['limiter', { drive: 2, ceiling: -1 }],
    ],
  },
  {
    name: 'Telephone',
    slots: [
      [
        'eq',
        {
          bands: [
            { kind: 'highpass', f: 420, g: 0, q: 0.9, on: true },
            { kind: 'peak', f: 1600, g: 6, q: 0.8, on: true },
            { kind: 'lowpass', f: 3100, g: 0, q: 0.9, on: true },
          ],
        },
      ],
      ['drive', { kind: 'tape', drive: 14, tone: 4000, level: -10, mix: 70 }],
    ],
  },
  {
    name: 'Old record',
    slots: [
      [
        'eq',
        {
          bands: [
            { kind: 'highpass', f: 180, g: 0, q: 0.71, on: true },
            { kind: 'peak', f: 900, g: 4, q: 0.7, on: true },
            { kind: 'lowpass', f: 5200, g: 0, q: 0.71, on: true },
          ],
        },
      ],
      ['drive', { kind: 'tube', drive: 10, tone: 6000, level: -6, mix: 60 }],
      ['utility', { gain: 0, balance: 0, width: 0, below: 0, swap: false, flipL: false, flipR: false }],
    ],
  },
  { name: 'Large hall', slots: [['reverb', { size: 85, decay: 4.2, damp: 35, wait: 30, early: 35, low: 120, width: 100, mix: 35 }]] },
  { name: 'Small room', slots: [['reverb', { size: 14, decay: 0.45, damp: 55, wait: 3, early: 80, low: 90, width: 80, mix: 30 }]] },
  {
    name: 'Robot',
    slots: [
      ['ring', { f: 55, mix: 85 }],
      ['crusher', { bits: 7, every: 3, mix: 50 }],
      ['flanger', { rate: 0.1, depth: 30, feedback: 60, width: 0, mix: 50 }],
    ],
  },
  {
    name: 'Finished mix',
    slots: [
      ['multiband', { low: 160, high: 3500, amount: 30, t1: -22, g1: 1, t2: -24, g2: 0.5, t3: -28, g3: 1.5 }],
      ['limiter', { drive: 3, ceiling: -1 }],
    ],
  },
];
