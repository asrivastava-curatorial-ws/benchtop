/** Changes made to a piece of sound once, for good: speed, pitch, clicks, clipped peaks, generated tones. */
import { Fft } from '../audio/fft';
import { db } from '../audio/loudness';
import { resample } from '../audio/resample';
import { type FadeCurve, fadeAt, RATE } from './model';

type Sound = Float32Array[];
const TAU = Math.PI * 2;

/* ---------------------------------------------------------------- time and pitch -- */

/**
 * Longer or shorter at the same pitch (a phase vocoder that keeps the peaks of the spectrum together,
 * and begins afresh where something is struck). `by` 2 is twice as long.
 */
export function stretched(x: Sound, by: number, report?: (part: number) => void): Sound {
  const n = x[0].length;
  const want = Math.round(n * by);
  if (Math.abs(by - 1) < 1e-4) return x.map((c) => c.slice());
  const size = 4096;
  const hop = size / 4;
  const inHop = hop / by;
  const half = size / 2;
  const fft = new Fft(size);
  const win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((TAU * i) / size));
  const C = x.length;
  const out = x.map(() => new Float64Array(want + size * 2));
  const norm = new Float64Array(want + size * 2);
  const [re, im] = [new Float64Array(size), new Float64Array(size)];
  const mags = x.map(() => new Float64Array(half + 1));
  const phases = x.map(() => new Float64Array(half + 1));
  const last = x.map(() => new Float64Array(half + 1));
  const total = x.map(() => new Float64Array(half + 1));
  const before = new Float64Array(half + 1);
  const steps = Math.ceil((want + size) / hop);
  let flux = 0;
  const load = (c: number, at: number, mag: Float64Array, ph: Float64Array) => {
    const s = x[c];
    for (let i = 0; i < size; i++) {
      const k = at + i;
      re[i] = k >= 0 && k < n ? s[k] * win[i] : 0;
      im[i] = 0;
    }
    fft.run(re, im);
    for (let k = 0; k <= half; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
      ph[k] = Math.atan2(im[k], re[k]);
    }
  };
  const wrap = (p: number) => p - TAU * Math.round(p / TAU);
  for (let s = 0; s < steps; s++) {
    const at = Math.round(s * inHop) - half;
    for (let c = 0; c < C; c++) {
      // The step before, exactly one output hop earlier, tells how fast each part turns.
      load(c, at - hop, mags[c], last[c]);
      load(c, at, mags[c], phases[c]);
    }
    let rise = 0;
    let sum = 1e-9;
    for (let k = 1; k <= half; k++) {
      let m = 0;
      for (let c = 0; c < C; c++) m += mags[c][k];
      if (m > before[k]) rise += m - before[k];
      sum += m;
      before[k] = m;
    }
    const part = rise / sum;
    const struck = s === 0 || (part > 0.35 && part > flux * 1.8);
    flux = flux * 0.7 + part * 0.3;
    for (let c = 0; c < C; c++) {
      const [mag, ph, was, sumOf] = [mags[c], phases[c], last[c], total[c]];
      if (struck) sumOf.set(ph);
      else {
        // Peaks turn by themselves; what is around a peak keeps its place to it.
        const next = new Float64Array(half + 1);
        const peaks: number[] = [];
        for (let k = 2; k < half - 1; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1] && mag[k] > mag[k - 2] && mag[k] >= mag[k + 2]) peaks.push(k);
        if (!peaks.length) peaks.push(1);
        for (let q = 0; q < peaks.length; q++) {
          const k = peaks[q];
          const w = (TAU * k * hop) / size;
          const turned = sumOf[k] + w + wrap(ph[k] - was[k] - w);
          const from = q ? Math.floor((peaks[q - 1] + k) / 2) + 1 : 0;
          const to = q < peaks.length - 1 ? Math.floor((k + peaks[q + 1]) / 2) : half;
          for (let j = from; j <= to; j++) next[j] = turned + ph[j] - ph[k];
        }
        sumOf.set(next.map(wrap));
      }
      for (let k = 0; k <= half; k++) {
        re[k] = mag[k] * Math.cos(sumOf[k]);
        im[k] = mag[k] * Math.sin(sumOf[k]);
        if (k > 0 && k < half) {
          re[size - k] = re[k];
          im[size - k] = -im[k];
        }
      }
      fft.run(re, im, true);
      const o = s * hop;
      for (let i = 0; i < size; i++) out[c][o + i] += re[i] * win[i];
    }
    for (let i = 0; i < size; i++) norm[s * hop + i] += win[i] * win[i];
    if (s % 32 === 0) report?.(s / steps);
  }
  return out.map((o) => Float32Array.from({ length: want }, (_, i) => (norm[i + half] > 1e-3 ? o[i + half] / norm[i + half] : 0)));
}
/** As a tape: faster is higher. */
export const respeed = (x: Sound, speed: number): Sound => (Math.abs(speed - 1) < 1e-6 ? x.map((c) => c.slice()) : x.map((c) => resample(c, Math.round(RATE * speed), RATE)));
export function repitched(x: Sound, steps: number, report?: (part: number) => void): Sound {
  const k = 2 ** (steps / 12);
  const n = x[0].length;
  return respeed(stretched(x, k, report), k).map((c) => {
    const o = new Float32Array(n);
    o.set(c.subarray(0, n));
    return o;
  });
}

/* ------------------------------------------------------------------------ level -- */

export const peakOf = (x: Sound): number => x.reduce((m, c) => c.reduce((a, v) => Math.max(a, Math.abs(v)), m), 0);
export const peakDb = (x: Sound): number => db(peakOf(x));
export function scaled(x: Sound, g: number): Sound {
  return x.map((c) => c.map((v) => v * g));
}
export function fadedSound(x: Sound, curve: FadeCurve, out: boolean): Sound {
  const n = x[0].length;
  return x.map((c) => c.map((v, i) => v * fadeAt(curve, out ? (n - i - 0.5) / n : (i + 0.5) / n)));
}
/** Takes away a constant part. */
export const centred = (x: Sound): Sound =>
  x.map((c) => {
    const m = c.reduce((a, v) => a + v, 0) / Math.max(1, c.length);
    return c.map((v) => v - m);
  });

/* ----------------------------------------------------------------------- repair -- */

/** What each sample owes to those before it (Burg's method). */
function predictor(x: readonly number[] | Float64Array, order: number): Float64Array {
  const n = x.length;
  let f = Float64Array.from(x);
  let b = Float64Array.from(x);
  let c = new Float64Array(0);
  for (let m = 0; m < order; m++) {
    let [up, down] = [0, 1e-20];
    for (let i = m + 1; i < n; i++) {
      up += f[i] * b[i - 1];
      down += f[i] * f[i] + b[i - 1] * b[i - 1];
    }
    const k = (2 * up) / down;
    const next = new Float64Array(m + 1);
    for (let i = 0; i < m; i++) next[i] = c[i] - k * c[m - 1 - i];
    next[m] = k;
    c = next;
    const [g, h] = [f.slice(), b.slice()];
    for (let i = m + 1; i < n; i++) {
      g[i] = f[i] - k * b[i - 1];
      h[i] = b[i - 1] - k * f[i];
    }
    [f, b] = [g, h];
  }
  return c;
}
/** Fills a gap with what fits best to both sides (Janssen, Veldhuis and Vries). */
function bridge(x: Float32Array, from: number, to: number): void {
  const order = 32;
  const reach = Math.max(order * 8, (to - from) * 4);
  const a = Math.max(0, from - reach);
  const b = Math.min(x.length, to + reach);
  const y = Float64Array.from(x.subarray(a, b));
  const [u, n] = [from - a, to - from];
  // A straight line to begin with; twice over is enough.
  const [p, q] = [y[u - 1] ?? 0, y[u + n] ?? 0];
  for (let i = 0; i < n; i++) y[u + i] = p + ((q - p) * (i + 1)) / (n + 1);
  for (let round = 0; round < 3; round++) {
    const c = predictor(y, order);
    const h = Float64Array.from({ length: order + 1 }, (_, k) => (k ? -c[k - 1] : 1));
    const r = Float64Array.from({ length: order + 1 }, (_, d) => {
      let s = 0;
      for (let k = 0; k + d <= order; k++) s += h[k] * h[k + d];
      return s;
    });
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let m = u + i - order; m <= u + i + order; m++) if ((m < u || m >= u + n) && m >= 0 && m < y.length) s -= r[Math.abs(u + i - m)] * y[m];
      v[i] = s;
    }
    // Cholesky.
    const L = Array.from({ length: n }, () => new Float64Array(n));
    for (let i = 0; i < n; i++)
      for (let j = 0; j <= i; j++) {
        let s = i - j <= order ? r[i - j] : 0;
        if (i === j) s += r[0] * 1e-9;
        for (let k = Math.max(0, i - order); k < j; k++) s -= L[i][k] * L[j][k];
        L[i][j] = i === j ? Math.sqrt(Math.max(1e-18, s)) : s / L[j][j];
      }
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < i; k++) v[i] -= L[i][k] * v[k];
      v[i] /= L[i][i];
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let k = i + 1; k < n; k++) v[i] -= L[k][i] * v[k];
      v[i] /= L[i][i];
    }
    for (let i = 0; i < n; i++) y[u + i] = Math.max(-1.5, Math.min(1.5, v[i]));
  }
  for (let i = 0; i < n; i++) x[from + i] = y[u + i];
}
/** Finds single clicks (records, bad cables) and draws them over. Gives how many there were. */
export function declick(x: Sound, sensitivity: number): { sound: Sound; count: number } {
  let count = 0;
  const limit = 26 - sensitivity * 20;
  const sound = x.map((c) => {
    const y = c.slice();
    const n = y.length;
    // How much a sample differs from what its neighbours foretell, against what is usual around it.
    const d = new Float32Array(n);
    for (let i = 3; i < n - 3; i++) d[i] = Math.abs(y[i] - (4 * (y[i - 1] + y[i + 1]) - (y[i - 2] + y[i + 2])) / 6);
    const W = 512;
    let i = 3;
    while (i < n - 3) {
      const a = Math.max(0, Math.floor(i / W) * W - W);
      const b = Math.min(n, a + W * 3);
      const list = Array.from(d.subarray(a, b)).sort((p, q) => p - q);
      const usual = Math.max(1e-5, list[Math.floor(list.length * 0.6)]);
      const end = Math.min(n - 3, (Math.floor(i / W) + 1) * W);
      for (; i < end; i++) {
        if (d[i] < usual * limit || d[i] < 0.004) continue;
        let to = i;
        for (let k = i; k < Math.min(n - 3, i + 90) && k - to < 12; k++) if (d[k] > usual * limit * 0.35) to = k;
        const from = Math.max(3, i - 3);
        to = Math.min(n - 3, to + 4);
        if (to - from < 100) {
          bridge(y, from, to);
          count++;
        }
        i = to;
      }
    }
    return y;
  });
  return { sound, count };
}
/** Draws the peaks again that were cut off flat. */
export function declip(x: Sound, level = 0.98): { sound: Sound; count: number } {
  let count = 0;
  const top = peakOf(x) * level;
  const sound = x.map((c) => {
    const y = c.slice();
    for (let i = 1; i < y.length - 1; i++) {
      if (Math.abs(y[i]) < top) continue;
      let to = i;
      while (to < y.length && Math.abs(y[to]) >= top && y[to] * y[i] > 0) to++;
      if (to - i >= 3 && i > 4 && to < y.length - 4) {
        // A curve of the third degree through the slopes at both sides.
        const [p, q] = [y[i - 1], y[Math.min(y.length - 1, to)]];
        const [a, b] = [(y[i - 1] - y[i - 3]) / 2, (y[to + 2] - y[to]) / 2];
        const n = to - i + 1;
        for (let k = i; k < to; k++) {
          const t = (k - i + 1) / n;
          const h = (2 * t ** 3 - 3 * t * t + 1) * p + (t ** 3 - 2 * t * t + t) * n * a + (3 * t * t - 2 * t ** 3) * q + (t ** 3 - t * t) * n * b;
          y[k] = Math.sign(y[k]) * Math.max(Math.abs(y[k]), Math.min(4, Math.abs(h)));
        }
        count++;
      }
      i = to;
    }
    return y;
  });
  const most = peakOf(sound);
  return { sound: most > 0.99 ? scaled(sound, 0.99 / most) : sound, count };
}
/** Makes a box of the spectrum quieter: a cough, a bird, a phone. */
export function spectralGain(x: Sound, low: number, high: number, gain: number, feather = 0.15): Sound {
  const size = 2048;
  const hop = size / 4;
  const half = size / 2;
  const fft = new Fft(size);
  const win = Float64Array.from({ length: size }, (_, i) => Math.sqrt(0.5 - 0.5 * Math.cos((TAU * i) / size)));
  const g = Float64Array.from({ length: half + 1 }, (_, k) => {
    const f = (k * RATE) / size;
    const soft = Math.max(40, (high - low) * feather);
    const inside = Math.max(0, Math.min(1, (f - low) / soft + 1, (high - f) / soft + 1));
    return 1 + (gain - 1) * inside;
  });
  return x.map((c) => {
    const n = c.length;
    const out = new Float64Array(n + size * 2);
    const [re, im] = [new Float64Array(size), new Float64Array(size)];
    for (let at = -size + hop; at < n; at += hop) {
      for (let i = 0; i < size; i++) {
        const k = at + i;
        re[i] = k >= 0 && k < n ? c[k] * win[i] : 0;
        im[i] = 0;
      }
      fft.run(re, im);
      for (let k = 0; k <= half; k++) {
        re[k] *= g[k];
        im[k] *= g[k];
        if (k > 0 && k < half) {
          re[size - k] *= g[k];
          im[size - k] *= g[k];
        }
      }
      fft.run(re, im, true);
      for (let i = 0; i < size; i++) out[at + size + i] += re[i] * win[i] * 0.5;
    }
    // At the ends the box fades in and out, so that nothing clicks.
    const edge = Math.min(256, n / 4);
    return Float32Array.from(c, (v, i) => {
      const w = Math.min(1, i / edge, (n - 1 - i) / edge);
      return v + (out[i + size] - v) * Math.max(0, w);
    });
  });
}

/* --------------------------------------------------------------------- generated -- */

export type Tone = 'sine' | 'square' | 'saw' | 'triangle' | 'sweep' | 'white' | 'pink' | 'brown' | 'click' | 'dtmf' | 'silence';
export interface ToneArgs {
  kind: Tone;
  seconds: number;
  /** Hz; for a sweep where it begins and ends. */
  f: number;
  to: number;
  /** dB. */
  level: number;
  /** Keys of a telephone. */
  keys: string;
  /** Beats a minute and in a bar, for a click track. */
  tempo: number;
  beats: number;
}
export function generated(a: ToneArgs): Float32Array {
  const keys = a.keys.toUpperCase().replace(/[^0-9A-D*#]/g, '');
  const n = Math.round((a.kind === 'dtmf' ? keys.length * 0.2 : a.seconds) * RATE);
  const g = 10 ** (a.level / 20);
  const x = new Float32Array(n);
  let p = 0;
  let seed = 22222;
  const white = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return seed / 2147483648;
  };
  const b = new Float64Array(7);
  let brown = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    switch (a.kind) {
      case 'sine':
      case 'square':
      case 'saw':
      case 'triangle': {
        p = (p + a.f / RATE) % 1;
        const s = Math.sin(TAU * p);
        if (a.kind === 'sine') x[i] = s;
        else {
          // Only overtones that fit below half the sample rate.
          let y = 0;
          const most = Math.min(60, Math.floor(RATE / 2 / a.f));
          for (let k = 1; k <= most; k++) {
            if (a.kind !== 'saw' && k % 2 === 0) continue;
            y += a.kind === 'triangle' ? (Math.sin(TAU * p * k) * (k % 4 === 1 ? 1 : -1)) / (k * k) : Math.sin(TAU * p * k) / k;
          }
          x[i] = y * (a.kind === 'triangle' ? 8 / (Math.PI * Math.PI) : a.kind === 'square' ? 4 / Math.PI : 2 / Math.PI) * (a.kind === 'triangle' ? 1 : 0.85);
        }
        break;
      }
      case 'sweep': {
        const f = a.f * (a.to / a.f) ** (i / n);
        p = (p + f / RATE) % 1;
        x[i] = Math.sin(TAU * p);
        break;
      }
      case 'white':
        x[i] = white();
        break;
      case 'pink': {
        // Paul Kellet's filter.
        const w = white();
        b[0] = 0.99886 * b[0] + w * 0.0555179;
        b[1] = 0.99332 * b[1] + w * 0.0750759;
        b[2] = 0.969 * b[2] + w * 0.153852;
        b[3] = 0.8665 * b[3] + w * 0.3104856;
        b[4] = 0.55 * b[4] + w * 0.5329522;
        b[5] = -0.7616 * b[5] - w * 0.016898;
        x[i] = (b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362) * 0.15;
        b[6] = w * 0.115926;
        break;
      }
      case 'brown':
        brown = (brown + 0.02 * white()) / 1.02;
        x[i] = brown * 3.5;
        break;
      case 'click': {
        const beat = (t * a.tempo) / 60;
        const into = ((beat % 1) * 60) / a.tempo;
        const first = Math.floor(beat + 1e-9) % a.beats === 0;
        x[i] = into < 0.04 ? Math.sin(TAU * (first ? 1760 : 1175) * into) * Math.exp(-into / 0.008) : 0;
        break;
      }
      case 'dtmf': {
        const k = Math.floor(t / 0.2);
        const into = t - k * 0.2;
        const c = '123A456B789C*0#D'.indexOf(keys[k]);
        if (into < 0.12 && c >= 0)
          x[i] = (Math.sin(TAU * [697, 770, 852, 941][c >> 2] * t) + Math.sin(TAU * [1209, 1336, 1477, 1633][c & 3] * t)) * 0.5 * Math.min(1, into / 0.003, (0.12 - into) / 0.003);
        break;
      }
      default:
    }
    x[i] *= g;
  }
  // No click at the ends of a tone.
  if (['sine', 'square', 'saw', 'triangle', 'sweep'].includes(a.kind)) {
    const e = Math.min(220, n >> 2);
    for (let i = 0; i < e; i++) {
      x[i] *= i / e;
      x[n - 1 - i] *= i / e;
    }
  }
  return x;
}

/* --------------------------------------------------------------------- listening -- */

/** Beats a minute, and where the first beat is, from where the sound gets louder. */
export function findTempo(x: Float32Array, from = 60, to = 190): { tempo: number; first: number; sure: number } | null {
  const hop = 441;
  const size = 1024;
  const frames = Math.floor((x.length - size) / hop);
  if (frames < 200) return null;
  const fft = new Fft(size);
  const win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((TAU * i) / size));
  const [re, im] = [new Float64Array(size), new Float64Array(size)];
  const before = new Float64Array(size / 2);
  const on = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < size; i++) {
      re[i] = x[f * hop + i] * win[i];
      im[i] = 0;
    }
    fft.run(re, im);
    let s = 0;
    for (let k = 1; k < size / 2; k++) {
      const m = Math.log1p(100 * Math.hypot(re[k], im[k]));
      if (m > before[k]) s += m - before[k];
      before[k] = m;
    }
    on[f] = s;
  }
  // Against the usual strength around it.
  const flat = on.map((v, i) => {
    let s = 0;
    let n = 0;
    for (let k = Math.max(0, i - 40); k < Math.min(frames, i + 40); k++) {
      s += on[k];
      n++;
    }
    return Math.max(0, v - s / n);
  });
  const rate = RATE / hop;
  const at = (lag: number): number => {
    let s = 0;
    const k = Math.floor(lag);
    const f = lag - k;
    for (let i = 0; i + k + 1 < frames; i++) s += flat[i] * (flat[i + k] * (1 - f) + flat[i + k + 1] * f);
    return s / (frames - k);
  };
  let best = 0;
  let tempo = 0;
  let all = 0;
  let n = 0;
  for (let bpm = from; bpm <= to; bpm += 0.5) {
    const lag = (60 / bpm) * rate;
    // Several beats have to agree; tempos near 120 are a little more likely.
    const s = (at(lag) + 0.6 * at(lag * 2) + 0.4 * at(lag * 4)) * Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    all += s;
    n++;
    if (s > best) {
      best = s;
      tempo = bpm;
    }
  }
  if (!best) return null;
  let fine = tempo;
  let top = 0;
  for (let bpm = tempo - 0.6; bpm <= tempo + 0.6; bpm += 0.02) {
    const lag = (60 / bpm) * rate;
    const s = at(lag * 8) + at(lag * 4) + at(lag * 16);
    if (s > top) {
      top = s;
      fine = bpm;
    }
  }
  const lag = (60 / fine) * rate;
  let phase = 0;
  let most = -1;
  for (let p = 0; p < lag; p++) {
    let s = 0;
    for (let i = p; i < frames; i += lag) s += flat[Math.round(i)] ?? 0;
    if (s > most) {
      most = s;
      phase = p;
    }
  }
  // Nearly whole tempos are whole.
  const whole = Math.abs(fine - Math.round(fine)) < 0.06 ? Math.round(fine) : Math.round(fine * 100) / 100;
  return { tempo: whole, first: Math.round(phase * hop + size / 2 - hop), sure: Math.min(1, best / (all / n) / 6) };
}
/** The pitch of a voice or an instrument in a short piece, in Hz (McLeod's method). */
export function findPitch(x: Float32Array, rate = RATE): { hz: number; sure: number } | null {
  const n = Math.min(4096, x.length);
  const half = n >> 1;
  let e = 0;
  for (let i = 0; i < n; i++) e += x[i] * x[i];
  if (e / n < 1e-6) return null;
  const nsdf = new Float64Array(half);
  for (let t = 0; t < half; t++) {
    let [a, m] = [0, 0];
    for (let i = 0; i < n - t; i++) {
      a += x[i] * x[i + t];
      m += x[i] * x[i] + x[i + t] * x[i + t];
    }
    nsdf[t] = m ? (2 * a) / m : 0;
  }
  const peaks: number[] = [];
  let t = 0;
  while (t < half && nsdf[t] > 0) t++;
  while (t < half) {
    while (t < half && nsdf[t] <= 0) t++;
    let best = t;
    while (t < half && nsdf[t] > 0) {
      if (nsdf[t] > nsdf[best]) best = t;
      t++;
    }
    if (best < half - 1 && best > 1) peaks.push(best);
  }
  if (!peaks.length) return null;
  const top = Math.max(...peaks.map((p) => nsdf[p]));
  const p = peaks.find((q) => nsdf[q] >= top * 0.9) ?? peaks[0];
  const [a, b, c] = [nsdf[p - 1], nsdf[p], nsdf[p + 1]];
  const d = a - 2 * b + c;
  return { hz: rate / (p + (d ? (a - c) / (2 * d) : 0)), sure: nsdf[p] };
}
/** One column of a spectrogram after another: 0 to 255 for each of `rows` heights, high tones first. */
export function spectrogram(x: Float32Array, columns: number, rows: number, low = 40, high = 20000, floor = -100): Uint8Array {
  const size = 2048;
  const fft = new Fft(size);
  const win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((TAU * i) / size));
  const [re, im] = [new Float64Array(size), new Float64Array(size)];
  const out = new Uint8Array(columns * rows);
  const f = Float64Array.from({ length: rows + 1 }, (_, r) => (high * (low / high) ** (r / rows) * size) / RATE);
  for (let c = 0; c < columns; c += 2) {
    // Two columns in one transform.
    for (let k = 0; k < 2; k++) {
      const at = Math.round(((c + k + 0.5) / columns) * x.length - size / 2);
      const to = k ? im : re;
      for (let i = 0; i < size; i++) to[i] = at + i >= 0 && at + i < x.length ? x[at + i] * win[i] : 0;
    }
    fft.run(re, im);
    const m = [new Float64Array(size / 2), new Float64Array(size / 2)];
    for (let k = 1; k < size / 2; k++) {
      const [a, b, p, q] = [re[k], im[k], re[size - k], im[size - k]];
      m[0][k] = Math.hypot(a + p, b - q) / 2;
      m[1][k] = Math.hypot(b + q, p - a) / 2;
    }
    for (let k = 0; k < 2 && c + k < columns; k++)
      for (let r = 0; r < rows; r++) {
        const [a, b] = [f[r + 1], f[r]];
        let v = 0;
        if (b - a < 1) {
          const i = Math.floor((a + b) / 2);
          const t = (a + b) / 2 - i;
          v = (m[k][i] ?? 0) * (1 - t) + (m[k][i + 1] ?? 0) * t;
        } else for (let i = Math.ceil(a); i <= b; i++) v = Math.max(v, m[k][i] ?? 0);
        const d = v > 0 ? 20 * Math.log10(v / (size / 4)) : -200;
        out[r * columns + c + k] = Math.max(0, Math.min(255, ((d - floor) / -floor) * 255));
      }
  }
  return out;
}
