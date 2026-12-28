/** Instruments: a synthesiser, bells and electric pianos, organ, strings, two drum kits, and a player for own sounds. */
import { fromDb } from '../audio/loudness';
import { type FxParam, Svf } from './fx';
import { type FxValues, hertz } from './model';

export interface Instrument {
  on(pitch: number, force: number): void;
  off(pitch: number): void;
  /** Every note ends, at once or as it would. */
  quiet(now: boolean): void;
  set(values: FxValues, tempo: number): void;
  /** Adds its sound. */
  render(l: Float32Array, r: Float32Array, from: number, to: number): void;
  /** Whether anything still sounds. */
  readonly busy: boolean;
}
/** Gives an instrument its recorded sound, as far as it has arrived. */
export type Samples = (sound: string) => { channels: number; frames: number; at: (c: number, i: number) => number } | null;

const TAU = Math.PI * 2;
const N = (id: string, name: string, min: number, max: number, value: number, step: number, unit = '', curve = false): FxParam => ({ id, name, kind: 'range', min, max, value, step, unit, curve });
const P = (id: string, name: string, options: readonly (readonly [string, string])[], value = options[0][0]): FxParam => ({ id, name, kind: 'pick', options, value });
const C = (id: string, name: string, value: boolean): FxParam => ({ id, name, kind: 'check', value });
const num = (v: FxValues, k: string, usual: number): number => (typeof v[k] === 'number' ? (v[k] as number) : usual);

/** Attack, decay, sustain, release; exponential, as in real ones. */
class Env {
  stage: 'a' | 'd' | 'r' | 'off' = 'off';
  value = 0;
  private a = 0;
  private d = 0;
  private s = 1;
  private r = 0;
  set(a: number, d: number, s: number, r: number, rate: number): void {
    const k = (sec: number) => 1 - Math.exp(-1 / (Math.max(0.0008, sec) * rate * 0.3));
    this.a = k(a);
    this.d = k(d);
    this.s = s;
    this.r = k(r);
  }
  start(): void {
    this.stage = 'a';
  }
  end(): void {
    if (this.stage !== 'off') this.stage = 'r';
  }
  next(): number {
    if (this.stage === 'a') {
      this.value += (1.25 - this.value) * this.a;
      if (this.value >= 1) {
        this.value = 1;
        this.stage = 'd';
      }
    } else if (this.stage === 'd') this.value += (this.s - this.value) * this.d;
    else if (this.stage === 'r') {
      this.value -= this.value * this.r;
      if (this.value < 0.00012) {
        this.value = 0;
        this.stage = 'off';
      }
    }
    return this.value;
  }
}
/** Rounds the corners of a saw or square wave, so that high notes stay clean. */
const blep = (t: number, dt: number): number => {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
};
const wave = (kind: string, p: number, dt: number, width: number): number => {
  switch (kind) {
    case 'saw':
      return 2 * p - 1 - blep(p, dt);
    case 'square': {
      const q = (p + 1 - width) % 1;
      return (p < width ? 1 : -1) + blep(p, dt) - blep(q, dt) - (2 * width - 1);
    }
    case 'triangle':
      return 1 - 4 * Math.abs(p - 0.5);
    case 'sine':
      return Math.sin(TAU * p);
    default:
      return 0;
  }
};
let seed = 1;
const noise = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return seed / 2147483648;
};

/** Hands out voices; the oldest one is taken over when all are in use. */
abstract class Poly<V extends { pitch: number; age: number; held: boolean; live: boolean }> implements Instrument {
  protected voices: V[] = [];
  protected v: FxValues = {};
  protected tempo = 120;
  private age = 0;
  constructor(
    protected readonly rate: number,
    private readonly most: number,
  ) {}
  protected abstract make(): V;
  protected abstract begin(v: V, force: number): void;
  protected abstract release(v: V): void;
  protected abstract voice(v: V, l: Float32Array, r: Float32Array, from: number, to: number): void;
  protected tuned(_v: V): void {}
  get busy(): boolean {
    return this.voices.some((v) => v.live);
  }
  set(values: FxValues, tempo: number): void {
    this.v = values;
    this.tempo = tempo;
    for (const v of this.voices) this.tuned(v);
  }
  on(pitch: number, force: number): void {
    let v = this.voices.find((x) => !x.live);
    if (!v) {
      if (this.voices.length < this.most) {
        v = this.make();
        this.voices.push(v);
      } else v = this.voices.reduce((a, b) => ((a.held ? 1e9 : 0) + a.age < (b.held ? 1e9 : 0) + b.age ? a : b));
    }
    Object.assign(v, { pitch, age: ++this.age, held: true, live: true });
    this.begin(v, force);
  }
  off(pitch: number): void {
    for (const v of this.voices)
      if (v.live && v.held && v.pitch === pitch) {
        v.held = false;
        this.release(v);
        return;
      }
  }
  quiet(now: boolean): void {
    for (const v of this.voices) {
      if (now) v.live = false;
      else if (v.held) {
        v.held = false;
        this.release(v);
      }
    }
  }
  render(l: Float32Array, r: Float32Array, from: number, to: number): void {
    for (const v of this.voices) if (v.live) this.voice(v, l, r, from, to);
  }
}

/* ----------------------------------------------------------------- synthesiser -- */

interface AnalogVoice {
  pitch: number;
  age: number;
  held: boolean;
  live: boolean;
  force: number;
  phases: Float64Array;
  sub: number;
  now: number;
  amp: Env;
  mod: Env;
  fl: Svf;
  fr: Svf;
  fl2: Svf;
  fr2: Svf;
  n: number;
}
class Analog extends Poly<AnalogVoice> {
  private lfo = 0;
  private last = 60;
  protected make(): AnalogVoice {
    return {
      pitch: 60,
      age: 0,
      held: false,
      live: false,
      force: 1,
      phases: Float64Array.from({ length: 14 }, () => Math.random()),
      sub: 0,
      now: 60,
      amp: new Env(),
      mod: new Env(),
      fl: new Svf(),
      fr: new Svf(),
      fl2: new Svf(),
      fr2: new Svf(),
      n: 0,
    };
  }
  protected override tuned(v: AnalogVoice): void {
    v.amp.set(num(this.v, 'attack', 0.01), num(this.v, 'decay', 0.3), num(this.v, 'sustain', 70) / 100, num(this.v, 'release', 0.25), this.rate);
    v.mod.set(num(this.v, 'fattack', 0.01), num(this.v, 'fdecay', 0.4), num(this.v, 'fsustain', 20) / 100, num(this.v, 'release', 0.25), this.rate);
  }
  protected begin(v: AnalogVoice, force: number): void {
    v.force = force;
    v.now = num(this.v, 'glide', 0) > 0 ? this.last : v.pitch;
    this.last = v.pitch;
    this.tuned(v);
    v.amp.start();
    v.mod.start();
  }
  protected release(v: AnalogVoice): void {
    v.amp.end();
    v.mod.end();
  }
  override render(l: Float32Array, r: Float32Array, from: number, to: number): void {
    super.render(l, r, from, to);
    this.lfo = (this.lfo + ((to - from) * num(this.v, 'lfo', 5)) / this.rate) % 1;
  }
  protected voice(v: AnalogVoice, l: Float32Array, r: Float32Array, from: number, to: number): void {
    const s = this.v;
    const [a, b] = [String(s.wave1 ?? 'saw'), String(s.wave2 ?? 'saw')];
    const mix = num(s, 'mix', 40) / 100;
    const uni = Math.max(1, Math.min(7, Math.round(num(s, 'unison', 1))));
    const spread = num(s, 'spread', 15) / 100;
    const width = num(s, 'pulse', 50) / 100;
    const tune2 = num(s, 'tune2', 0) + num(s, 'fine2', 7) / 100;
    const [sub, dust] = [num(s, 'sub', 0) / 100, num(s, 'noise', 0) / 100];
    const [cut, q, amount, track] = [num(s, 'cut', 4000), num(s, 'q', 1), num(s, 'amount', 30) / 100, num(s, 'track', 40) / 100];
    const [toPitch, toCut, toAmp] = [num(s, 'vibrato', 0) / 100, num(s, 'lfocut', 0) / 100, num(s, 'lfoamp', 0) / 100];
    const glide = 1 - Math.exp(-1 / (Math.max(0.0001, num(s, 'glide', 0)) * this.rate * 0.4));
    const gain = fromDb(num(s, 'gain', -9)) * (0.35 + 0.65 * v.force) * (1 / Math.sqrt(uni));
    const kind = String(s.filter ?? 'low');
    const speed = num(s, 'lfo', 5) / this.rate;
    let lfo = this.lfo;
    for (let i = from; i < to; i++) {
      lfo += speed;
      if (lfo >= 1) lfo -= 1;
      const sway = Math.sin(TAU * lfo);
      v.now += (v.pitch - v.now) * glide;
      const base = v.now + sway * toPitch * 0.6;
      let [x, y] = [0, 0];
      for (let u = 0; u < uni; u++) {
        const off = uni > 1 ? (u / (uni - 1) - 0.5) * 2 : 0;
        const d1 = hertz(base + off * spread) / this.rate;
        const d2 = d1 * 2 ** (tune2 / 12);
        const k = u * 2;
        v.phases[k] = (v.phases[k] + d1) % 1;
        v.phases[k + 1] = (v.phases[k + 1] + d2) % 1;
        const z = wave(a, v.phases[k], d1, width) * (1 - mix) + (b === 'none' ? 0 : wave(b, v.phases[k + 1], d2, width) * mix);
        x += z * (1 - off * 0.7);
        y += z * (1 + off * 0.7);
      }
      if (sub) {
        v.sub = (v.sub + hertz(base - 12) / this.rate) % 1;
        const z = Math.sin(TAU * v.sub) * sub * uni ** 0.5;
        x += z;
        y += z;
      }
      if (dust) {
        const z = noise() * dust;
        x += z;
        y += z;
      }
      const e = v.mod.next();
      if (v.n-- <= 0) {
        v.n = 8;
        const f = Math.min(18_000, Math.max(20, cut * 2 ** (amount * 7 * e + ((v.pitch - 60) / 12) * track + sway * toCut * 3 + (v.force - 0.7) * 1.2)));
        const half = Math.sqrt(q);
        v.fl.set(f, half, this.rate);
        v.fr.set(f, half, this.rate);
        v.fl2.set(f, q, this.rate);
        v.fr2.set(f, q, this.rate);
      }
      const go = (one: Svf, two: Svf, z: number): number => {
        one.tick(z);
        const m = kind === 'high' ? one.high : kind === 'band' ? one.band : one.low;
        two.tick(m);
        return kind === 'high' ? two.high : kind === 'band' ? two.band : two.low;
      };
      const g = v.amp.next() * gain * (1 - toAmp * 0.5 * (1 + sway));
      l[i] += go(v.fl, v.fl2, x) * g;
      r[i] += go(v.fr, v.fr2, y) * g;
      if (v.amp.stage === 'off') {
        v.live = false;
        return;
      }
    }
  }
}

/* ------------------------------------------------- bells and electric pianos -- */

interface FmVoice {
  pitch: number;
  age: number;
  held: boolean;
  live: boolean;
  force: number;
  p: Float64Array;
  env: Env[];
  back: number;
}
/** Tones that bend each other's waves: two pairs, as in the keyboards of the eighties. */
class Fm extends Poly<FmVoice> {
  protected make(): FmVoice {
    return { pitch: 60, age: 0, held: false, live: false, force: 1, p: new Float64Array(4), env: [new Env(), new Env(), new Env(), new Env()], back: 0 };
  }
  protected override tuned(v: FmVoice): void {
    const long = num(this.v, 'decay', 1.6) * 2 ** ((60 - v.pitch) / 30);
    const [att, sus, rel] = [num(this.v, 'attack', 0.002), num(this.v, 'sustain', 0) / 100, num(this.v, 'release', 0.35)];
    v.env[0].set(att, long * 3, sus, rel, this.rate);
    v.env[1].set(att, long, sus * 0.5, rel, this.rate);
    v.env[2].set(att, long * 1.4, sus, rel, this.rate);
    v.env[3].set(0.001, long * 0.22, 0, rel, this.rate);
  }
  protected begin(v: FmVoice, force: number): void {
    v.force = force;
    v.p.fill(0);
    v.back = 0;
    this.tuned(v);
    for (const e of v.env) {
      e.value = 0;
      e.start();
    }
  }
  protected release(v: FmVoice): void {
    for (const e of v.env) e.end();
  }
  protected voice(v: FmVoice, l: Float32Array, r: Float32Array, from: number, to: number): void {
    const s = this.v;
    const f = hertz(v.pitch) / this.rate;
    const [r1, r2] = [num(s, 'ratio1', 1), num(s, 'ratio2', 14)];
    const [d1, d2] = [num(s, 'depth1', 25) / 25, num(s, 'depth2', 15) / 25];
    const [mix, back, wide] = [num(s, 'mix', 30) / 100, num(s, 'back', 0) / 160, num(s, 'detune', 4) / 100];
    const gain = fromDb(num(s, 'gain', -10)) * (0.25 + 0.75 * v.force);
    const bright = 0.35 + 0.9 * v.force;
    const dim = Math.min(1, 2 ** ((72 - v.pitch) / 22));
    const [f2, fd] = [f * 2 ** (wide / 12), f * r2];
    for (let i = from; i < to; i++) {
      const e = [v.env[0].next(), v.env[1].next(), v.env[2].next(), v.env[3].next()];
      v.p[0] = (v.p[0] + f) % 1;
      v.p[1] = (v.p[1] + f * r1) % 1;
      v.p[2] = (v.p[2] + f2) % 1;
      v.p[3] = (v.p[3] + fd) % 1;
      const m1 = Math.sin(TAU * v.p[1] + v.back * back * 8);
      v.back = m1;
      const a = Math.sin(TAU * v.p[0] + m1 * d1 * e[1] * bright * dim) * e[0];
      const b = Math.sin(TAU * v.p[2] + (fd < 0.45 ? Math.sin(TAU * v.p[3]) : 0) * d2 * e[3] * bright * dim) * e[2];
      l[i] += (a * (1 - mix) + b * mix * 0.85) * gain;
      r[i] += (a * (1 - mix) * 0.94 + b * mix) * gain;
      if (v.env[0].stage === 'off' || (e[0] < 0.0004 && v.env[0].stage === 'd')) {
        v.live = false;
        return;
      }
    }
  }
}

/* ----------------------------------------------------------------------- organ -- */

interface OrganVoice {
  pitch: number;
  age: number;
  held: boolean;
  live: boolean;
  p: Float64Array;
  env: Env;
  click: number;
}
const PIPES = [0.5, 1.4983, 1, 2, 2.9966, 4, 5.0397, 5.9932, 8];
class Organ extends Poly<OrganVoice> {
  private spin = 0;
  private fast = 0.8;
  protected make(): OrganVoice {
    return { pitch: 60, age: 0, held: false, live: false, p: new Float64Array(9), env: new Env(), click: 0 };
  }
  protected begin(v: OrganVoice): void {
    v.env.set(0.004, 1, 1, 0.03, this.rate);
    v.env.start();
    v.click = 0.02 * this.rate * (num(this.v, 'click', 30) / 100);
  }
  protected release(v: OrganVoice): void {
    v.env.end();
  }
  override render(l: Float32Array, r: Float32Array, from: number, to: number): void {
    if (!this.busy) return;
    const [a, b] = [new Float32Array(l.length), new Float32Array(r.length)];
    super.render(a, b, from, to);
    // The turning horn of its cabinet: louder, brighter and higher as it comes near.
    const want = this.v.fast ? 6.7 : 0.8;
    const depth = num(this.v, 'spin', 60) / 100;
    for (let i = from; i < to; i++) {
      this.fast += (want - this.fast) * 0.00002;
      this.spin = (this.spin + this.fast / this.rate) % 1;
      const w = Math.sin(TAU * this.spin);
      l[i] += a[i] * (1 - depth * 0.35 * (1 + w));
      r[i] += a[i] * (1 - depth * 0.35 * (1 - w));
    }
  }
  protected voice(v: OrganVoice, l: Float32Array, _r: Float32Array, from: number, to: number): void {
    const s = this.v;
    const bars = PIPES.map((_, k) => num(s, `bar${k + 1}`, [8, 8, 8, 0, 0, 0, 0, 0, 0][k]) / 8);
    const gain = fromDb(num(s, 'gain', -14));
    const f = hertz(v.pitch) / this.rate;
    const wob = 1 + (num(s, 'spin', 60) / 100) * 0.0025 * Math.sin(TAU * (this.spin + 0.25));
    for (let i = from; i < to; i++) {
      let x = 0;
      for (let k = 0; k < 9; k++) {
        if (!bars[k]) continue;
        const d = f * PIPES[k] * wob;
        if (d > 0.45) continue;
        v.p[k] = (v.p[k] + d) % 1;
        x += Math.sin(TAU * v.p[k]) * bars[k];
      }
      if (v.click > 0) {
        v.click--;
        x += noise() * 0.5;
      }
      l[i] += Math.tanh(x * 0.4) * 1.6 * v.env.next() * gain;
      if (v.env.stage === 'off') {
        v.live = false;
        return;
      }
    }
  }
}

/* --------------------------------------------------------------------- strings -- */

interface StringVoice {
  pitch: number;
  age: number;
  held: boolean;
  live: boolean;
  lines: Float32Array[];
  at: number;
  n: number;
  frac: number[];
  low: number[];
  ap: number[];
  gain: number;
  loss: number;
  quiet: number;
}
/** A plucked or struck string: a short noise that runs round and loses its brightness. */
class Strings extends Poly<StringVoice> {
  protected make(): StringVoice {
    return { pitch: 60, age: 0, held: false, live: false, lines: [], at: 0, n: 0, frac: [0, 0], low: [0, 0], ap: [0, 0, 0, 0], gain: 1, loss: 1, quiet: 0 };
  }
  protected begin(v: StringVoice, force: number): void {
    const s = this.v;
    const bright = num(s, 'bright', 60) / 100;
    const hard = num(s, 'hard', 50) / 100;
    const place = 0.05 + (num(s, 'place', 25) / 100) * 0.45;
    v.gain = fromDb(num(s, 'gain', -4)) * (0.3 + 0.7 * force);
    v.lines = [];
    v.low = [0, 0];
    v.ap = [0, 0, 0, 0];
    for (let k = 0; k < 2; k++) {
      // Two strings, a little apart, as on a piano or a twelve-string guitar.
      // What the damping and the fine tuning are late by is taken off the length.
      const long = this.rate / hertz(v.pitch + (k ? num(s, 'detune', 3) / 100 : 0)) - 0.5 * (1 - bright * 0.92);
      const n = Math.max(2, Math.floor(long - 0.3));
      v.frac[k] = long - n;
      const line = new Float32Array(n + 2);
      let y = 0;
      const soft = 0.08 + 0.9 * (0.25 + 0.75 * hard) * (0.4 + 0.6 * force);
      const raw = Float32Array.from({ length: n }, () => {
        y += (noise() - y) * soft;
        return y;
      });
      const away = Math.max(1, Math.round(n * place));
      let mean = 0;
      for (let i = 0; i < n; i++) {
        line[i] = raw[i] - raw[(i + n - away) % n];
        mean += line[i];
      }
      for (let i = 0; i < n; i++) line[i] -= mean / n;
      v.lines.push(line);
    }
    v.n = v.lines[0].length;
    v.at = 0;
    v.quiet = 0;
    this.tuned(v);
  }
  protected override tuned(v: StringVoice): void {
    const seconds = num(this.v, 'long', 4) * 2 ** ((55 - v.pitch) / 26);
    v.loss = v.held ? 10 ** (-3 / (Math.max(0.05, seconds) * hertz(v.pitch))) : 10 ** (-3 / (Math.max(0.03, num(this.v, 'release', 0.3)) * hertz(v.pitch)));
  }
  protected release(v: StringVoice): void {
    this.tuned(v);
  }
  private readonly pos: number[] = [0, 0];
  protected voice(v: StringVoice, l: Float32Array, r: Float32Array, from: number, to: number): void {
    const damp = 0.5 * (1 - (num(this.v, 'bright', 60) / 100) * 0.92);
    let top = 0;
    const body = num(this.v, 'body', 40) / 100;
    for (let i = from; i < to; i++) {
      const out = [0, 0];
      for (let k = 0; k < 2; k++) {
        const line = v.lines[k];
        const n = line.length - 2;
        const p = (v.at + this.pos[0]) % n;
        const x = line[p];
        const y = x * (1 - damp) + v.low[k] * damp;
        v.low[k] = x;
        // The part of a sample that is missing for the right pitch.
        const c = (1 - v.frac[k]) / (1 + v.frac[k]);
        const z = c * y + v.ap[k * 2] - c * v.ap[k * 2 + 1];
        v.ap[k * 2] = y;
        v.ap[k * 2 + 1] = z;
        line[p] = z * v.loss;
        out[k] = x;
      }
      v.at++;
      if (v.at > 1e9) v.at = 0;
      const mid = (out[0] + out[1]) * 0.7;
      const a = (mid + (out[0] - mid) * 0.7) * v.gain;
      const b = (mid + (out[1] - mid) * 0.7) * v.gain;
      l[i] += a + body * Math.tanh(b * 1.5) * 0.35;
      r[i] += b + body * Math.tanh(a * 1.5) * 0.35;
      const m = Math.abs(mid);
      if (m > top) top = m;
    }
    v.quiet = top < 0.00025 ? v.quiet + (to - from) : 0;
    if (v.quiet > this.rate * 0.08) v.live = false;
  }
}

/* ----------------------------------------------------------------------- drums -- */

export interface Pad {
  pitch: number;
  name: string;
}
interface Hit {
  pitch: number;
  age: number;
  held: boolean;
  live: boolean;
  force: number;
  t: number;
  p: Float64Array;
  a: Svf;
  b: Svf;
  z: number;
}
export const KITS: Readonly<Record<string, readonly Pad[]>> = {
  kit: [
    { pitch: 36, name: 'Bass drum' },
    { pitch: 38, name: 'Snare' },
    { pitch: 37, name: 'Rim' },
    { pitch: 39, name: 'Clap' },
    { pitch: 42, name: 'Hi-hat, closed' },
    { pitch: 46, name: 'Hi-hat, open' },
    { pitch: 45, name: 'Low tom' },
    { pitch: 47, name: 'Middle tom' },
    { pitch: 50, name: 'High tom' },
    { pitch: 49, name: 'Crash' },
    { pitch: 51, name: 'Ride' },
    { pitch: 54, name: 'Tambourine' },
    { pitch: 56, name: 'Cowbell' },
    { pitch: 70, name: 'Shaker' },
    { pitch: 75, name: 'Claves' },
  ],
  tabla: [
    { pitch: 60, name: 'Na' },
    { pitch: 61, name: 'Tin' },
    { pitch: 62, name: 'Tun' },
    { pitch: 63, name: 'Te' },
    { pitch: 64, name: 'Ge' },
    { pitch: 65, name: 'Ke' },
    { pitch: 66, name: 'Dha' },
    { pitch: 67, name: 'Dhin' },
    { pitch: 68, name: 'Manjira (cymbals)' },
    { pitch: 69, name: 'Dholak, low' },
    { pitch: 70, name: 'Dholak, high' },
    { pitch: 71, name: 'Ghungroo (bells)' },
  ],
};
class Drums extends Poly<Hit> {
  protected make(): Hit {
    return { pitch: 36, age: 0, held: false, live: false, force: 1, t: 0, p: new Float64Array(10), a: new Svf(), b: new Svf(), z: 0 };
  }
  protected begin(v: Hit, force: number): void {
    v.force = force;
    v.t = 0;
    v.p.fill(0);
    v.z = 0;
    // A closed hi-hat stops an open one.
    if (this.v.kit !== 'tabla' && (v.pitch === 42 || v.pitch === 44)) for (const o of this.voices) if (o !== v && o.live && o.pitch === 46) o.t = Math.max(o.t, 0.55);
  }
  protected release(): void {}
  protected voice(v: Hit, l: Float32Array, r: Float32Array, from: number, to: number): void {
    const s = this.v;
    const tabla = s.kit === 'tabla';
    const tune = 2 ** (num(s, 'tune', 0) / 12);
    const long = num(s, 'long', 100) / 100;
    const gain = fromDb(num(s, 'gain', -3)) * (0.15 + 0.85 * v.force * v.force);
    const dt = 1 / this.rate;
    const osc = (k: number, f: number): number => {
      v.p[k] = (v.p[k] + f * dt) % 1;
      return Math.sin(TAU * v.p[k]);
    };
    const metal = (base: number): number => {
      let x = 0;
      [1, 1.342, 1.2312, 1.6532, 1.9523, 2.1523].forEach((q, k) => {
        v.p[k] = (v.p[k] + base * q * dt) % 1;
        x += v.p[k] < 0.5 ? 1 : -1;
      });
      return x / 6;
    };
    const pan = tabla ? (v.pitch >= 64 && v.pitch <= 65 ? -0.25 : 0.2) : ({ 42: 0.25, 46: 0.25, 45: -0.4, 47: 0, 50: 0.4, 49: -0.35, 51: 0.4, 70: -0.3, 54: 0.3 }[v.pitch] ?? 0);
    const [gl, gr] = [gain * Math.min(1, 1 - pan), gain * Math.min(1, 1 + pan)];
    // Modes of a loaded skin (dayan): nearly whole-numbered overtones, which is why a tabla sings.
    const skin = (f: number, parts: readonly (readonly [number, number, number])[], t: number): number => parts.reduce((x, [q, a, d], k) => x + osc(k, f * q) * a * Math.exp(-t / (d * long)), 0);
    if (v.t === 0) {
      const set = (f: number, q: number, g = f, h = q) => {
        v.a.set(f, q, this.rate);
        v.b.set(g, h, this.rate);
      };
      if (tabla) set(3200, 0.8, 800, 1);
      else if (v.pitch === 38 || v.pitch === 40) set(1700, 0.6, 5200, 0.8);
      else if (v.pitch === 39) set(1100, 1.6, 2400, 0.8);
      else if (v.pitch === 70 || v.pitch === 54) set(6200, 0.9, 8200, 1.2);
      else set(7200, 0.8, 9800, 0.9);
    }
    for (let i = from; i < to; i++) {
      const t = v.t;
      let x = 0;
      let last = 0;
      if (tabla) {
        const dayan = 293.66 * tune;
        const bayan = 82 * tune;
        const slap = (ms: number, g: number) => {
          v.a.tick(noise());
          return v.a.band * g * Math.exp(-t / ms);
        };
        switch (v.pitch) {
          case 60:
            x =
              skin(
                dayan,
                [
                  [1, 0.12, 0.08],
                  [2, 0.75, 0.42],
                  [3, 0.42, 0.34],
                  [4.02, 0.22, 0.22],
                  [5.04, 0.12, 0.14],
                ],
                t,
              ) + slap(0.006, 1.1);
            last = 1.7;
            break;
          case 61:
            x =
              skin(
                dayan,
                [
                  [1, 0.5, 0.5],
                  [2, 0.5, 0.6],
                  [3, 0.18, 0.3],
                  [4.02, 0.08, 0.2],
                ],
                t,
              ) + slap(0.004, 0.5);
            last = 2.6;
            break;
          case 62:
            x =
              skin(
                dayan,
                [
                  [1, 0.95, 0.9],
                  [2, 0.16, 0.5],
                  [3, 0.05, 0.3],
                ],
                t,
              ) + slap(0.004, 0.35);
            last = 3.4;
            break;
          case 63:
            x =
              skin(
                dayan * 1.1,
                [
                  [1.5, 0.4, 0.025],
                  [2.6, 0.3, 0.02],
                ],
                t,
              ) + slap(0.014, 1.5);
            last = 0.2;
            break;
          case 65:
            v.b.tick(noise());
            x = v.b.band * 1.6 * Math.exp(-t / 0.018) + skin(bayan * 1.6, [[1, 0.4, 0.03]], t);
            last = 0.2;
            break;
          case 68:
            x = [2093, 2217, 4430, 5610, 7300].reduce((y, f, k) => y + osc(k, f * tune) * [0.4, 0.4, 0.25, 0.18, 0.1][k] * Math.exp(-t / ([1.4, 1.3, 0.7, 0.5, 0.3][k] * long)), 0);
            last = 5;
            break;
          case 69:
            x =
              skin(
                98 * tune * (1 + 0.25 * Math.exp(-t / 0.05)),
                [
                  [1, 0.95, 0.35],
                  [1.6, 0.25, 0.14],
                ],
                t,
              ) + slap(0.008, 0.6);
            last = 1.4;
            break;
          case 70:
            x =
              skin(
                330 * tune,
                [
                  [1, 0.7, 0.16],
                  [1.6, 0.4, 0.1],
                  [2.2, 0.25, 0.07],
                ],
                t,
              ) + slap(0.007, 1);
            last = 0.8;
            break;
          case 71: {
            const again = Math.exp(-((t % 0.045) / 0.012));
            v.a.tick(noise());
            x = (osc(0, 5200 * tune) * 0.2 + osc(1, 6870 * tune) * 0.18 + osc(2, 7930 * tune) * 0.12 + v.a.high * 0.25) * again * Math.exp(-t / (0.22 * long));
            last = 1.2;
            break;
          }
          default: {
            // Ge: the heel of the hand slides over the bass drum and bends its tone up.
            const bend = bayan * (1 + 0.55 * (1 - Math.exp(-t / 0.09)) * Math.exp(-t / 0.5));
            const low =
              skin(
                bend,
                [
                  [1, 0.95, 0.55],
                  [2.02, 0.18, 0.2],
                ],
                t,
              ) + slap(0.005, 0.35);
            if (v.pitch === 64) x = low;
            else {
              const high =
                v.pitch === 66
                  ? [
                      [2, 0.6, 0.4],
                      [3, 0.34, 0.32],
                      [4.02, 0.18, 0.2],
                    ]
                  : [
                      [1, 0.42, 0.5],
                      [2, 0.4, 0.6],
                      [3, 0.14, 0.3],
                    ];
              x = low * 0.85 + high.reduce((y, [q, a, d], k) => y + osc(5 + k, dayan * q) * a * Math.exp(-t / (d * long)), 0) + slap(0.005, 0.6);
            }
            last = 2.6;
          }
        }
      } else
        switch (v.pitch) {
          case 35:
          case 36: {
            const f = (46 + 170 * Math.exp(-t / 0.028) + 60 * Math.exp(-t / 0.006)) * tune;
            x = Math.tanh(osc(0, f) * 1.5) * Math.exp(-t / (0.26 * long)) + noise() * 0.25 * Math.exp(-t / 0.003);
            last = 1.6;
            break;
          }
          case 38:
          case 40: {
            v.a.tick(noise());
            v.b.tick(noise());
            const body = osc(0, (185 + 60 * Math.exp(-t / 0.02)) * tune) * 0.55 * Math.exp(-t / (0.11 * long)) + osc(1, 331 * tune) * 0.28 * Math.exp(-t / (0.07 * long));
            x = body + (v.a.band * 0.5 + v.b.high * 0.42) * Math.exp(-t / (0.16 * long));
            last = 1;
            break;
          }
          case 37:
            x = (osc(0, 1720 * tune) * 0.6 + osc(1, 480 * tune) * 0.5) * Math.exp(-t / 0.018) + noise() * 0.25 * Math.exp(-t / 0.004);
            last = 0.2;
            break;
          case 39: {
            v.a.tick(noise());
            const claps = t < 0.033 ? Math.exp(-((t % 0.011) / 0.004)) : Math.exp(-(t - 0.033) / (0.1 * long));
            x = v.a.band * 1.7 * claps;
            last = 0.8;
            break;
          }
          case 42:
          case 44:
          case 46: {
            v.a.tick(metal(540 * tune) * 0.8 + noise() * 0.5);
            v.b.tick(v.a.high);
            x = v.b.high * 1.3 * Math.exp(-t / ((v.pitch === 46 ? 0.32 : 0.045) * long)) * (v.pitch === 46 && t > 0.55 ? Math.exp(-(t - 0.55) / 0.012) : 1);
            last = v.pitch === 46 ? 2.4 : 0.5;
            break;
          }
          case 41:
          case 43:
          case 45:
          case 47:
          case 48:
          case 50: {
            const f = (v.pitch <= 45 ? 98 : v.pitch <= 47 ? 138 : 188) * tune;
            x = osc(0, f * (1 + 0.55 * Math.exp(-t / 0.04))) * Math.exp(-t / (0.32 * long)) + osc(1, f * 1.59) * 0.25 * Math.exp(-t / (0.12 * long)) + noise() * 0.12 * Math.exp(-t / 0.01);
            last = 2;
            break;
          }
          case 49:
          case 57: {
            v.a.tick(metal(410 * tune) * 0.6 + noise() * 0.8);
            x = v.a.high * 0.95 * (Math.exp(-t / (1.1 * long)) * 0.8 + Math.exp(-t / 0.08) * 0.5);
            last = 6;
            break;
          }
          case 51:
          case 53:
          case 59: {
            v.a.tick(metal(620 * tune));
            x = v.a.high * 0.3 * Math.exp(-t / (1.3 * long)) + (osc(7, 3300 * tune) * 0.18 + osc(8, 5120 * tune) * 0.12) * Math.exp(-t / (0.8 * long)) + noise() * 0.12 * Math.exp(-t / 0.004);
            last = 6;
            break;
          }
          case 54:
            v.a.tick(noise());
            x = (v.a.high * 0.5 + metal(2400 * tune) * 0.22) * Math.exp(-t / (0.12 * long));
            last = 0.8;
            break;
          case 56:
            x = Math.sign(osc(0, 562 * tune)) * 0.4 * Math.exp(-t / (0.16 * long)) + Math.sign(osc(1, 845 * tune)) * 0.3 * Math.exp(-t / (0.12 * long));
            last = 1.2;
            break;
          case 75:
            x = osc(0, 2500 * tune) * 0.8 * Math.exp(-t / 0.032);
            last = 0.3;
            break;
          default:
            v.a.tick(noise());
            x = v.a.high * 0.7 * Math.min(1, t / 0.018) * Math.exp(-t / (0.05 * long));
            last = 0.5;
        }
      l[i] += x * gl;
      r[i] += x * gr;
      v.t += dt;
      if (t > last * Math.max(1, long)) {
        v.live = false;
        return;
      }
    }
  }
}

/* ------------------------------------------------------------------- own sound -- */

interface SampleVoice {
  pitch: number;
  age: number;
  held: boolean;
  live: boolean;
  force: number;
  at: number;
  env: Env;
}
class Sampler extends Poly<SampleVoice> {
  constructor(
    rate: number,
    private readonly samples: Samples,
  ) {
    super(rate, 24);
  }
  protected make(): SampleVoice {
    return { pitch: 60, age: 0, held: false, live: false, force: 1, at: 0, env: new Env() };
  }
  protected begin(v: SampleVoice, force: number): void {
    v.force = force;
    v.at = num(this.v, 'from', 0) * this.rate;
    v.env.set(num(this.v, 'attack', 0.002), 1, 1, num(this.v, 'release', 0.15), this.rate);
    v.env.value = 0;
    v.env.start();
  }
  protected release(v: SampleVoice): void {
    if (!this.v.whole) v.env.end();
  }
  protected voice(v: SampleVoice, l: Float32Array, r: Float32Array, from: number, to: number): void {
    const s = this.samples(String(this.v.sound ?? ''));
    if (!s) {
      v.live = false;
      return;
    }
    const step = this.v.fixed ? 1 : hertz(v.pitch) / hertz(num(this.v, 'root', 60) + num(this.v, 'fine', 0) / 100);
    const gain = fromDb(num(this.v, 'gain', -3)) * (0.2 + 0.8 * v.force);
    const end = Math.min(s.frames, num(this.v, 'to', 0) > 0 ? num(this.v, 'to', 0) * this.rate : s.frames);
    const loop = this.v.loop ? num(this.v, 'loopfrom', 0) * this.rate : -1;
    for (let i = from; i < to; i++) {
      if (v.at >= end - 1) {
        if (loop < 0 || end - loop < 32) {
          v.live = false;
          return;
        }
        v.at = loop + (v.at - end + 1);
      }
      const k = Math.floor(v.at);
      const f = v.at - k;
      const g = v.env.next() * gain;
      const a = s.at(0, k) * (1 - f) + s.at(0, k + 1) * f;
      const b = s.channels > 1 ? s.at(1, k) * (1 - f) + s.at(1, k + 1) * f : a;
      l[i] += a * g;
      r[i] += b * g;
      v.at += step;
      if (v.env.stage === 'off') {
        v.live = false;
        return;
      }
    }
  }
}

/* -------------------------------------------------------------------- the list -- */

const WAVES = [
  ['saw', 'Saw'],
  ['square', 'Square'],
  ['triangle', 'Triangle'],
  ['sine', 'Sine'],
] as const;
export interface InstrumentInfo {
  id: string;
  name: string;
  what: string;
  params: readonly FxParam[];
  presets: readonly { name: string; values: FxValues }[];
  build: (rate: number, samples: Samples) => Instrument;
}
export const INSTRUMENTS: readonly InstrumentInfo[] = [
  {
    id: 'analog',
    name: 'Synthesiser',
    what: 'Two waves, a filter, two envelopes and a slow wave to move them.',
    params: [
      P('wave1', 'First wave', WAVES),
      P('wave2', 'Second wave', [...WAVES, ['none', 'None']]),
      N('mix', 'Second louder', 0, 100, 40, 1, '%'),
      N('tune2', 'Second higher by', -24, 24, 0, 1, 'half tones'),
      N('fine2', 'Second off by', -100, 100, 7, 1, 'cents'),
      N('pulse', 'Square’s width', 5, 95, 50, 1, '%'),
      N('unison', 'Copies', 1, 7, 1, 1),
      N('spread', 'Copies apart', 0, 100, 15, 1, 'cents'),
      N('sub', 'Octave below', 0, 100, 0, 1, '%'),
      N('noise', 'Noise', 0, 100, 0, 1, '%'),
      P('filter', 'Filter keeps', [
        ['low', 'Lows'],
        ['band', 'A band'],
        ['high', 'Highs'],
      ]),
      N('cut', 'Filter at', 30, 18000, 4000, 10, 'Hz', true),
      N('q', 'Sharp', 0.5, 14, 1, 0.1, '', true),
      N('amount', 'Envelope opens it', -100, 100, 30, 1, '%'),
      N('track', 'Follows the keys', 0, 100, 40, 1, '%'),
      N('fattack', 'Filter attack', 0.001, 5, 0.01, 0.001, 's', true),
      N('fdecay', 'Filter decay', 0.01, 8, 0.4, 0.01, 's', true),
      N('fsustain', 'Filter sustain', 0, 100, 20, 1, '%'),
      N('attack', 'Attack', 0.001, 5, 0.01, 0.001, 's', true),
      N('decay', 'Decay', 0.01, 8, 0.3, 0.01, 's', true),
      N('sustain', 'Sustain', 0, 100, 70, 1, '%'),
      N('release', 'Release', 0.005, 8, 0.25, 0.005, 's', true),
      N('lfo', 'Slow wave', 0.05, 20, 5, 0.05, 'Hz', true),
      N('vibrato', 'It moves the pitch', 0, 100, 0, 1, '%'),
      N('lfocut', 'It moves the filter', 0, 100, 0, 1, '%'),
      N('lfoamp', 'It moves the volume', 0, 100, 0, 1, '%'),
      N('glide', 'Glides', 0, 1, 0, 0.005, 's', true),
      N('gain', 'Volume', -40, 6, -9, 0.5, 'dB'),
    ],
    presets: [
      {
        name: 'Warm pad',
        values: {
          wave1: 'saw',
          wave2: 'saw',
          mix: 50,
          fine2: 9,
          unison: 5,
          spread: 18,
          cut: 900,
          q: 1,
          amount: 18,
          fattack: 1.2,
          fdecay: 3,
          fsustain: 60,
          attack: 0.8,
          decay: 2,
          sustain: 85,
          release: 1.6,
          gain: -10,
        },
      },
      {
        name: 'Bass',
        values: {
          wave1: 'saw',
          wave2: 'square',
          mix: 40,
          tune2: -12,
          fine2: 3,
          sub: 50,
          cut: 240,
          q: 2.4,
          amount: 46,
          fdecay: 0.22,
          fsustain: 12,
          attack: 0.003,
          decay: 0.3,
          sustain: 60,
          release: 0.09,
          gain: -11,
        },
      },
      {
        name: 'Lead',
        values: {
          wave1: 'saw',
          wave2: 'square',
          mix: 45,
          fine2: 11,
          unison: 3,
          spread: 10,
          cut: 3200,
          q: 2,
          amount: 24,
          attack: 0.008,
          decay: 0.4,
          sustain: 80,
          release: 0.15,
          vibrato: 14,
          lfo: 5.4,
          glide: 0.06,
          gain: -9,
        },
      },
      {
        name: 'Pluck',
        values: { wave1: 'saw', wave2: 'saw', mix: 50, fine2: 6, cut: 500, q: 2.2, amount: 58, fdecay: 0.16, fsustain: 0, attack: 0.002, decay: 0.32, sustain: 0, release: 0.2, gain: -6 },
      },
      {
        name: 'Brass',
        values: {
          wave1: 'saw',
          wave2: 'saw',
          mix: 50,
          fine2: 5,
          unison: 2,
          spread: 8,
          cut: 700,
          q: 1.1,
          amount: 42,
          fattack: 0.09,
          fdecay: 0.5,
          fsustain: 55,
          attack: 0.05,
          decay: 0.3,
          sustain: 85,
          release: 0.16,
          gain: -9,
        },
      },
      {
        name: 'Drone (tanpura)',
        values: {
          wave1: 'saw',
          wave2: 'saw',
          mix: 50,
          fine2: 4,
          unison: 3,
          spread: 5,
          cut: 1500,
          q: 3.2,
          amount: 20,
          fattack: 0.4,
          fdecay: 2.5,
          fsustain: 30,
          attack: 0.02,
          decay: 4,
          sustain: 40,
          release: 2.5,
          lfo: 0.4,
          lfocut: 25,
          gain: -11,
        },
      },
      { name: 'Old game', values: { wave1: 'square', wave2: 'none', mix: 0, pulse: 25, cut: 18000, q: 0.7, amount: 0, attack: 0.001, decay: 0.1, sustain: 70, release: 0.02, gain: -13 } },
      {
        name: 'Wind',
        values: {
          wave1: 'sine',
          wave2: 'none',
          mix: 0,
          noise: 100,
          filter: 'band',
          cut: 700,
          q: 6,
          amount: 10,
          attack: 1.4,
          decay: 2,
          sustain: 90,
          release: 2.4,
          lfo: 0.2,
          lfocut: 45,
          track: 60,
          gain: -9,
        },
      },
    ],
    build: (r) => new Analog(r, 20),
  },
  {
    id: 'fm',
    name: 'Bells and electric piano',
    what: 'Tones that bend each other: electric piano, bells, marimba.',
    params: [
      N('ratio1', 'First bender', 0.5, 16, 1, 0.5, '×'),
      N('depth1', 'Bends by', 0, 200, 25, 1, '%'),
      N('ratio2', 'Second bender', 0.5, 20, 14, 0.5, '×'),
      N('depth2', 'Bends by, second', 0, 200, 15, 1, '%'),
      N('mix', 'Second pair', 0, 100, 30, 1, '%'),
      N('back', 'Feeds itself', 0, 100, 0, 1, '%'),
      N('detune', 'Apart', 0, 50, 4, 1, 'cents'),
      N('attack', 'Attack', 0.001, 2, 0.002, 0.001, 's', true),
      N('decay', 'Decay', 0.05, 8, 1.6, 0.05, 's', true),
      N('sustain', 'Sustain', 0, 100, 0, 1, '%'),
      N('release', 'Release', 0.02, 6, 0.35, 0.01, 's', true),
      N('gain', 'Volume', -40, 6, -10, 0.5, 'dB'),
    ],
    presets: [
      { name: 'Electric piano', values: { ratio1: 1, depth1: 28, ratio2: 14, depth2: 14, mix: 34, detune: 5, decay: 1.7, release: 0.3 } },
      { name: 'Bell', values: { ratio1: 3.5, depth1: 90, ratio2: 7, depth2: 70, mix: 40, decay: 3.4, release: 2.5, gain: -13 } },
      { name: 'Marimba', values: { ratio1: 4, depth1: 34, ratio2: 10, depth2: 20, mix: 25, decay: 0.35, release: 0.2, gain: -7 } },
      { name: 'Glass', values: { ratio1: 2, depth1: 16, ratio2: 5, depth2: 30, mix: 45, attack: 0.03, decay: 2.8, release: 1.8, gain: -12 } },
      { name: 'Hard bass', values: { ratio1: 1, depth1: 95, ratio2: 2, depth2: 50, mix: 20, back: 30, decay: 0.5, sustain: 40, release: 0.08, gain: -9 } },
    ],
    build: (r) => new Fm(r, 20),
  },
  {
    id: 'organ',
    name: 'Organ',
    what: 'Nine drawbars and a turning cabinet; harmonium-like with few bars.',
    params: [
      ...PIPES.map((_, k) => N(`bar${k + 1}`, ['16′', '5⅓′', '8′', '4′', '2⅔′', '2′', '1⅗′', '1⅓′', '1′'][k], 0, 8, [8, 8, 8, 0, 0, 0, 0, 0, 0][k], 1)),
      N('click', 'Key click', 0, 100, 30, 1, '%'),
      N('spin', 'Turning cabinet', 0, 100, 60, 1, '%'),
      C('fast', 'Turns fast', false),
      N('gain', 'Volume', -40, 6, -14, 0.5, 'dB'),
    ],
    presets: [
      { name: 'Jazz', values: { bar1: 8, bar2: 8, bar3: 8, bar4: 0, bar5: 0, bar6: 0, bar7: 0, bar8: 0, bar9: 0, click: 40 } },
      { name: 'Full', values: { bar1: 8, bar2: 8, bar3: 8, bar4: 8, bar5: 8, bar6: 8, bar7: 8, bar8: 8, bar9: 8, fast: true, gain: -18 } },
      { name: 'Church', values: { bar1: 8, bar2: 0, bar3: 8, bar4: 8, bar5: 0, bar6: 6, bar7: 0, bar8: 0, bar9: 5, spin: 0, click: 0, gain: -16 } },
      { name: 'Harmonium', values: { bar1: 2, bar2: 0, bar3: 8, bar4: 6, bar5: 3, bar6: 4, bar7: 2, bar8: 1, bar9: 1, spin: 12, click: 0, gain: -15 } },
    ],
    build: (r) => new Organ(r, 24),
  },
  {
    id: 'strings',
    name: 'Plucked strings',
    what: 'Guitar, harp, sitar-like and piano-like strings.',
    params: [
      N('bright', 'Bright', 0, 100, 60, 1, '%'),
      N('hard', 'Hard pluck', 0, 100, 50, 1, '%'),
      N('place', 'Plucked near the middle', 0, 100, 25, 1, '%'),
      N('long', 'Rings for', 0.1, 20, 4, 0.1, 's', true),
      N('release', 'After letting go', 0.02, 10, 0.3, 0.01, 's', true),
      N('detune', 'Two strings apart', 0, 30, 3, 0.5, 'cents'),
      N('body', 'Body', 0, 100, 40, 1, '%'),
      N('gain', 'Volume', -40, 12, -4, 0.5, 'dB'),
    ],
    presets: [
      { name: 'Nylon guitar', values: { bright: 45, hard: 35, place: 30, long: 3.5, release: 0.25, detune: 1, body: 55 } },
      { name: 'Steel guitar', values: { gain: -6, bright: 84, hard: 80, place: 14, long: 7, release: 0.3, detune: 4, body: 30 } },
      { name: 'Harp', values: { bright: 60, hard: 40, place: 40, long: 6, release: 5, detune: 1, body: 20 } },
      { name: 'Piano-like', values: { gain: -6, bright: 70, hard: 45, place: 12, long: 9, release: 0.18, detune: 2, body: 45 } },
      { name: 'Sitar-like', values: { bright: 97, hard: 95, place: 6, long: 6, release: 2, detune: 9, body: 90, gain: -8 } },
      { name: 'Bass guitar', values: { bright: 55, hard: 55, place: 20, long: 6, release: 0.12, detune: 0, body: 50, gain: -5 } },
    ],
    build: (r) => new Strings(r, 24),
  },
  {
    id: 'drums',
    name: 'Drums',
    what: 'A drum kit, or tabla, dholak and bells.',
    params: [
      P('kit', 'Set', [
        ['kit', 'Drum kit'],
        ['tabla', 'Tabla and dholak'],
      ]),
      N('tune', 'Tuned', -12, 12, 0, 0.5, 'half tones'),
      N('long', 'Rings', 20, 300, 100, 5, '%', true),
      N('gain', 'Volume', -40, 12, -3, 0.5, 'dB'),
    ],
    presets: [
      { name: 'Drum kit', values: { kit: 'kit', tune: 0, long: 100 } },
      { name: 'Tight kit', values: { kit: 'kit', tune: 2, long: 60 } },
      { name: 'Deep kit', values: { kit: 'kit', tune: -4, long: 160 } },
      { name: 'Tabla', values: { kit: 'tabla', tune: 0, long: 100 } },
    ],
    build: (r) => new Drums(r, 28),
  },
  {
    id: 'sampler',
    name: 'Own sound',
    what: 'Plays one of your recordings on the keys.',
    params: [
      N('root', 'Its own pitch', 0, 127, 60, 1, 'key'),
      N('fine', 'Fine', -100, 100, 0, 1, 'cents'),
      N('from', 'Begins at', 0, 60, 0, 0.01, 's', true),
      N('to', 'Ends at (0: its end)', 0, 60, 0, 0.01, 's', true),
      C('loop', 'Repeats while held', false),
      N('loopfrom', 'Repeats from', 0, 60, 0, 0.01, 's', true),
      C('whole', 'Always plays to its end', false),
      C('fixed', 'Same pitch on every key', false),
      N('attack', 'Attack', 0.001, 5, 0.002, 0.001, 's', true),
      N('release', 'Release', 0.005, 8, 0.15, 0.005, 's', true),
      N('gain', 'Volume', -40, 12, -3, 0.5, 'dB'),
    ],
    presets: [],
    build: (r, samples) => new Sampler(r, samples),
  },
];
export const instrumentInfo = (id: string): InstrumentInfo | undefined => INSTRUMENTS.find((i) => i.id === id);
export const instrumentDefaults = (id: string): FxValues => ({
  ...Object.fromEntries((instrumentInfo(id)?.params ?? []).map((p) => [p.id, p.value])),
  ...(instrumentInfo(id)?.presets[0]?.values ?? {}),
});
export const padsOf = (values: FxValues): readonly Pad[] => KITS[String(values.kit ?? 'kit')] ?? KITS.kit;
