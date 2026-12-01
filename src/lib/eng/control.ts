/** Linear control helpers: transfer functions (polynomials, highest power first), frequency response, state space. */
import { type Complex, cAbs, cArg, cDiv, type Mat, matvec, polyAt, polyRoots, rk4, type Vec } from './num';

export interface Tf {
  readonly num: readonly number[];
  readonly den: readonly number[];
}

/** Parses "1, 2, 3" (coefficients, highest power first) or a polynomial like "s^2 + 2s + 3". */
export function parsePoly(text: string): number[] {
  const t = text.trim();
  if (!t) throw new Error('Enter a polynomial.');
  if (!/s/.test(t)) {
    const values = t
      .split(/[\s,;]+/)
      .filter(Boolean)
      .map(Number);
    if (values.some((v) => !Number.isFinite(v))) throw new Error(`“${text}” is not a list of coefficients.`);
    return values;
  }
  const terms = t.replace(/\s+/g, '').replace(/-/g, '+-').split('+').filter(Boolean);
  const coeffs = new Map<number, number>();
  for (const term of terms) {
    const m = /^([+-]?[\d.]*(?:e[+-]?\d+)?)\*?(s(?:\^(\d+))?)?$/.exec(term);
    if (!m) throw new Error(`Cannot read the term “${term}”.`);
    const c = m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : Number(m[1]);
    const power = m[2] ? (m[3] ? Number(m[3]) : 1) : 0;
    coeffs.set(power, (coeffs.get(power) ?? 0) + c);
  }
  const top = Math.max(...coeffs.keys());
  return Array.from({ length: top + 1 }, (_, i) => coeffs.get(top - i) ?? 0);
}

export const polyMul = (a: readonly number[], b: readonly number[]): number[] => {
  const out = new Array<number>(a.length + b.length - 1).fill(0);
  a.forEach((x, i) => {
    b.forEach((y, j) => {
      out[i + j] = (out[i + j] as number) + x * y;
    });
  });
  return out;
};

export const polyAdd = (a: readonly number[], b: readonly number[]): number[] => {
  const n = Math.max(a.length, b.length);
  const pa = [...new Array(n - a.length).fill(0), ...a];
  const pb = [...new Array(n - b.length).fill(0), ...b];
  return pa.map((x, i) => x + (pb[i] as number));
};

export const evalTf = (g: Tf, s: Complex): Complex => cDiv(polyAt(g.num, s), polyAt(g.den, s));

/** Bode data: frequency (rad/s), magnitude (dB) and unwrapped phase (degrees). */
export function bode(g: Tf, w: readonly number[]): { w: Vec; mag: Vec; phase: Vec } {
  const mag: Vec = [];
  const phase: Vec = [];
  let prev = 0;
  let offset = 0;
  w.forEach((x, i) => {
    const v = evalTf(g, [0, x]);
    mag.push(20 * Math.log10(cAbs(v)));
    let p = (cArg(v) * 180) / Math.PI;
    if (i > 0) {
      while (p + offset - prev > 180) offset -= 360;
      while (p + offset - prev < -180) offset += 360;
    }
    p += offset;
    phase.push(p);
    prev = p;
  });
  return { w: [...w], mag, phase };
}

/** Gain and phase margins from Bode data (gain margin in dB, phase margin in degrees). */
export function margins(data: { w: Vec; mag: Vec; phase: Vec }): { gm: number; wgm: number; pm: number; wpm: number } {
  let gm = Number.POSITIVE_INFINITY;
  let wgm = Number.NaN;
  let pm = Number.POSITIVE_INFINITY;
  let wpm = Number.NaN;
  for (let i = 1; i < data.w.length; i++) {
    const m0 = data.mag[i - 1] as number;
    const m1 = data.mag[i] as number;
    const p0 = data.phase[i - 1] as number;
    const p1 = data.phase[i] as number;
    if ((m0 > 0 && m1 <= 0) || (m0 < 0 && m1 >= 0)) {
      const t = m0 / (m0 - m1);
      const p = p0 + t * (p1 - p0);
      const margin = 180 + (((p % 360) + 540) % 360) - 180;
      if (Math.abs(margin) < Math.abs(pm)) {
        pm = margin;
        wpm = (data.w[i - 1] as number) * ((data.w[i] as number) / (data.w[i - 1] as number)) ** t;
      }
    }
    for (const k of [-180, -540, 180]) {
      if ((p0 - k) * (p1 - k) < 0) {
        const t = (p0 - k) / (p0 - p1);
        const m = m0 + t * (m1 - m0);
        if (-m < gm) {
          gm = -m;
          wgm = (data.w[i - 1] as number) * ((data.w[i] as number) / (data.w[i - 1] as number)) ** t;
        }
      }
    }
  }
  return { gm, wgm, pm, wpm };
}

/** Controllable canonical state-space form of a proper transfer function. */
export function toStateSpace(g: Tf): { A: Mat; B: Vec; C: Vec; D: number } {
  const den = [...g.den];
  while (den.length > 1 && den[0] === 0) den.shift();
  const lead = den[0] as number;
  const a = den.map((x) => x / lead);
  const n = a.length - 1;
  const num = [...new Array(Math.max(0, a.length - g.num.length)).fill(0), ...g.num].map((x) => x / lead);
  if (num.length > a.length) throw new Error('The transfer function has more zeros than poles (it is not proper).');
  const D = num[0] as number;
  const b = num.map((x, i) => x - D * (a[i] as number));
  const A: Mat = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i < n - 1 ? (j === i + 1 ? 1 : 0) : -(a[n - j] as number))));
  const B: Vec = Array.from({ length: n }, (_, i) => (i === n - 1 ? 1 : 0));
  const C: Vec = Array.from({ length: n }, (_, j) => b[n - j] as number);
  return { A, B, C, D };
}

/** Step response of a transfer function sampled at n points up to tEnd. */
export function stepResponse(g: Tf, tEnd: number, n = 400): { t: Vec; y: Vec } {
  const { A, B, C, D } = toStateSpace(g);
  if (A.length === 0) return { t: [0, tEnd], y: [D, D] };
  const sim = rk4((_t, x) => matvec(A, x).map((v, i) => v + (B[i] as number)), new Array(A.length).fill(0), 0, tEnd, n * 4);
  const t: Vec = [];
  const y: Vec = [];
  for (let i = 0; i <= n * 4; i += 4) {
    t.push(sim.t[i] as number);
    y.push((sim.y[i] as Vec).reduce((s, x, k) => s + x * (C[k] as number), 0) + D);
  }
  return { t, y };
}

export const poles = (g: Tf): Complex[] => polyRoots(g.den);
export const zeros = (g: Tf): Complex[] => polyRoots(g.num);

/** Rise time (10–90 %), overshoot (%), settling time (2 %) and final value of a step response. */
export function stepInfo(t: readonly number[], y: readonly number[]): { rise: number; overshoot: number; settling: number; final: number; peak: number } {
  const final = y[y.length - 1] as number;
  const at = (level: number) => {
    for (let i = 1; i < y.length; i++)
      if (((y[i - 1] as number) - level) * ((y[i] as number) - level) <= 0 && y[i] !== y[i - 1])
        return (t[i - 1] as number) + (((t[i] as number) - (t[i - 1] as number)) * (level - (y[i - 1] as number))) / ((y[i] as number) - (y[i - 1] as number));
    return Number.NaN;
  };
  const peak = Math.max(...y.map((v) => v * Math.sign(final || 1))) * Math.sign(final || 1);
  let settling = 0;
  for (let i = y.length - 1; i >= 0; i--) {
    if (Math.abs((y[i] as number) - final) > 0.02 * Math.abs(final || 1)) {
      settling = t[Math.min(i + 1, t.length - 1)] as number;
      break;
    }
  }
  return { rise: at(0.9 * final) - at(0.1 * final), overshoot: final !== 0 ? Math.max(0, ((peak - final) / Math.abs(final)) * 100) : 0, settling, final, peak };
}
