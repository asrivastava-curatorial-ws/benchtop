/**
 * NURBS curves and surfaces, Benchtop's own (after Piegl and Tiller, The NURBS Book): evaluation
 * and derivatives, knot insertion, splitting, interpolation, circles and arcs, extrusions,
 * revolutions, lofts, sweeps, edge (Coons) surfaces, rebuilding, curvature, lengths, closest
 * points and tessellation.  Points are [x, y, z]; weights are kept beside them.
 */

export type Vec3 = [number, number, number];

export interface NurbsCurve {
  readonly degree: number;
  readonly knots: readonly number[];
  readonly points: readonly Vec3[];
  readonly weights: readonly number[];
}

export interface NurbsSurface {
  readonly degreeU: number;
  readonly degreeV: number;
  readonly knotsU: readonly number[];
  readonly knotsV: readonly number[];
  /** points[i][j]: i along u, j along v. */
  readonly points: readonly (readonly Vec3[])[];
  readonly weights: readonly (readonly number[])[];
}

/* ------------------------------------------------------------- vectors -- */

export const add = (a: readonly number[], b: readonly number[]): Vec3 => [(a[0] as number) + (b[0] as number), (a[1] as number) + (b[1] as number), (a[2] as number) + (b[2] as number)];
export const sub = (a: readonly number[], b: readonly number[]): Vec3 => [(a[0] as number) - (b[0] as number), (a[1] as number) - (b[1] as number), (a[2] as number) - (b[2] as number)];
export const scale = (a: readonly number[], k: number): Vec3 => [(a[0] as number) * k, (a[1] as number) * k, (a[2] as number) * k];
export const dot = (a: readonly number[], b: readonly number[]): number => (a[0] as number) * (b[0] as number) + (a[1] as number) * (b[1] as number) + (a[2] as number) * (b[2] as number);
export const cross = (a: readonly number[], b: readonly number[]): Vec3 => [
  (a[1] as number) * (b[2] as number) - (a[2] as number) * (b[1] as number),
  (a[2] as number) * (b[0] as number) - (a[0] as number) * (b[2] as number),
  (a[0] as number) * (b[1] as number) - (a[1] as number) * (b[0] as number),
];
export const length = (a: readonly number[]): number => Math.hypot(a[0] as number, a[1] as number, a[2] as number);
export const dist = (a: readonly number[], b: readonly number[]): number => length(sub(a, b));
export const unit = (a: readonly number[]): Vec3 => {
  const l = length(a);
  return l > 1e-15 ? scale(a, 1 / l) : [0, 0, 0];
};
export const lerp = (a: readonly number[], b: readonly number[], t: number): Vec3 => add(scale(a, 1 - t), scale(b, t));

/** Any unit vector at right angles to n. */
export function perpendicular(n: readonly number[]): Vec3 {
  const a: Vec3 = Math.abs(n[0] as number) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return unit(cross(n, a));
}

/* ------------------------------------------------------------- knots -- */

/** Clamped uniform knots for n+1 points of degree p, from 0 to 1. */
export function uniformKnots(count: number, degree: number): number[] {
  const p = Math.min(degree, count - 1);
  const inner = count - p - 1;
  const knots: number[] = [];
  for (let i = 0; i <= p; i++) knots.push(0);
  for (let i = 1; i <= inner; i++) knots.push(i / (inner + 1));
  for (let i = 0; i <= p; i++) knots.push(1);
  return knots;
}

export function domain(knots: readonly number[], degree: number): [number, number] {
  return [knots[degree] as number, knots[knots.length - degree - 1] as number];
}

/** The knot span holding u (A2.1). n is the index of the last control point. */
export function findSpan(n: number, p: number, u: number, U: readonly number[]): number {
  if (u >= (U[n + 1] as number)) return n;
  if (u <= (U[p] as number)) return p;
  let low = p;
  let high = n + 1;
  let mid = (low + high) >> 1;
  while (u < (U[mid] as number) || u >= (U[mid + 1] as number)) {
    if (u < (U[mid] as number)) high = mid;
    else low = mid;
    mid = (low + high) >> 1;
  }
  return mid;
}

/** The p+1 non-zero basis functions at u (A2.2). */
export function basisFuns(i: number, u: number, p: number, U: readonly number[]): number[] {
  const N = new Array<number>(p + 1).fill(0);
  const left = new Array<number>(p + 1).fill(0);
  const right = new Array<number>(p + 1).fill(0);
  N[0] = 1;
  for (let j = 1; j <= p; j++) {
    left[j] = u - (U[i + 1 - j] as number);
    right[j] = (U[i + j] as number) - u;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const denom = (right[r + 1] as number) + (left[j - r] as number);
      const temp = denom === 0 ? 0 : (N[r] as number) / denom;
      N[r] = saved + (right[r + 1] as number) * temp;
      saved = (left[j - r] as number) * temp;
    }
    N[j] = saved;
  }
  return N;
}

/** Basis functions and their derivatives up to order n at u (A2.3): ders[k][j]. */
export function dersBasisFuns(i: number, u: number, p: number, n: number, U: readonly number[]): number[][] {
  const ndu: number[][] = Array.from({ length: p + 1 }, () => new Array<number>(p + 1).fill(0));
  const left = new Array<number>(p + 1).fill(0);
  const right = new Array<number>(p + 1).fill(0);
  (ndu[0] as number[])[0] = 1;
  for (let j = 1; j <= p; j++) {
    left[j] = u - (U[i + 1 - j] as number);
    right[j] = (U[i + j] as number) - u;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      (ndu[j] as number[])[r] = (right[r + 1] as number) + (left[j - r] as number);
      const denom = (ndu[j] as number[])[r] as number;
      const temp = denom === 0 ? 0 : ((ndu[r] as number[])[j - 1] as number) / denom;
      (ndu[r] as number[])[j] = saved + (right[r + 1] as number) * temp;
      saved = (left[j - r] as number) * temp;
    }
    (ndu[j] as number[])[j] = saved;
  }
  const ders: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(p + 1).fill(0));
  for (let j = 0; j <= p; j++) (ders[0] as number[])[j] = (ndu[j] as number[])[p] as number;
  const a: number[][] = [new Array<number>(p + 1).fill(0), new Array<number>(p + 1).fill(0)];
  for (let r = 0; r <= p; r++) {
    let s1 = 0;
    let s2 = 1;
    (a[0] as number[])[0] = 1;
    for (let k = 1; k <= n; k++) {
      let d = 0;
      const rk = r - k;
      const pk = p - k;
      if (r >= k) {
        const denom = (ndu[pk + 1] as number[])[rk] as number;
        (a[s2] as number[])[0] = denom === 0 ? 0 : ((a[s1] as number[])[0] as number) / denom;
        d = ((a[s2] as number[])[0] as number) * ((ndu[rk] as number[])[pk] as number);
      }
      const j1 = rk >= -1 ? 1 : -rk;
      const j2 = r - 1 <= pk ? k - 1 : p - r;
      for (let j = j1; j <= j2; j++) {
        const denom = (ndu[pk + 1] as number[])[rk + j] as number;
        (a[s2] as number[])[j] = denom === 0 ? 0 : (((a[s1] as number[])[j] as number) - ((a[s1] as number[])[j - 1] as number)) / denom;
        d += ((a[s2] as number[])[j] as number) * ((ndu[rk + j] as number[])[pk] as number);
      }
      if (r <= pk) {
        const denom = (ndu[pk + 1] as number[])[r] as number;
        (a[s2] as number[])[k] = denom === 0 ? 0 : -((a[s1] as number[])[k - 1] as number) / denom;
        d += ((a[s2] as number[])[k] as number) * ((ndu[r] as number[])[pk] as number);
      }
      (ders[k] as number[])[r] = d;
      const t = s1;
      s1 = s2;
      s2 = t;
    }
  }
  let f = p;
  for (let k = 1; k <= n; k++) {
    for (let j = 0; j <= p; j++) (ders[k] as number[])[j] = ((ders[k] as number[])[j] as number) * f;
    f *= p - k;
  }
  return ders;
}

const binomial = (n: number, k: number): number => {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
};

/* ------------------------------------------------------------- curves -- */

export function curve(degree: number, points: readonly Vec3[], weights?: readonly number[], knots?: readonly number[]): NurbsCurve {
  const p = Math.max(1, Math.min(degree, points.length - 1));
  return { degree: p, points: points.map((q) => [...q] as Vec3), weights: weights ? [...weights] : points.map(() => 1), knots: knots ? [...knots] : uniformKnots(points.length, p) };
}

export const curveDomain = (c: NurbsCurve): [number, number] => domain(c.knots, c.degree);

/** Point and derivatives of a rational curve at u, up to order d (A3.2 and A4.2). */
export function curveDerivs(c: NurbsCurve, u: number, d: number): Vec3[] {
  const n = c.points.length - 1;
  const p = c.degree;
  const du = Math.min(d, p);
  const span = findSpan(n, p, u, c.knots);
  const nders = dersBasisFuns(span, u, p, du, c.knots);
  const Aders: Vec3[] = [];
  const wders: number[] = [];
  for (let k = 0; k <= d; k++) {
    const A: Vec3 = [0, 0, 0];
    let w = 0;
    if (k <= du)
      for (let j = 0; j <= p; j++) {
        const idx = span - p + j;
        const wt = c.weights[idx] as number;
        const pt = c.points[idx] as Vec3;
        const b = (nders[k] as number[])[j] as number;
        A[0] += b * pt[0] * wt;
        A[1] += b * pt[1] * wt;
        A[2] += b * pt[2] * wt;
        w += b * wt;
      }
    Aders.push(A);
    wders.push(w);
  }
  const CK: Vec3[] = [];
  for (let k = 0; k <= d; k++) {
    let v: Vec3 = [...(Aders[k] as Vec3)];
    for (let i = 1; i <= k; i++) v = sub(v, scale(CK[k - i] as Vec3, binomial(k, i) * (wders[i] as number)));
    CK.push(scale(v, 1 / (wders[0] as number)));
  }
  return CK;
}

export const curvePoint = (c: NurbsCurve, u: number): Vec3 => curveDerivs(c, u, 0)[0] as Vec3;
export const curveTangent = (c: NurbsCurve, u: number): Vec3 => unit(curveDerivs(c, u, 1)[1] as Vec3);

/** Curvature vector at u (its length is 1 / radius). */
export function curvature(c: NurbsCurve, u: number): Vec3 {
  const [, d1, d2] = curveDerivs(c, u, 2) as [Vec3, Vec3, Vec3];
  const l = length(d1);
  if (l < 1e-12) return [0, 0, 0];
  const t = scale(d1, 1 / l);
  return scale(sub(d2, scale(t, dot(d2, t))), 1 / (l * l));
}

/** Gauss–Legendre five-point nodes and weights on [−1, 1]. */
const GAUSS: readonly (readonly [number, number])[] = [
  [0, 0.5688888888888889],
  [-0.5384693101056831, 0.47862867049936647],
  [0.5384693101056831, 0.47862867049936647],
  [-0.906179845938664, 0.23692688505618908],
  [0.906179845938664, 0.23692688505618908],
];

/** Arc length from u0 to u1, by Gauss quadrature on each knot span split in four. */
export function curveLength(c: NurbsCurve, u0 = curveDomain(c)[0], u1 = curveDomain(c)[1]): number {
  const breaks = [u0, ...[...new Set(c.knots)].filter((k) => k > u0 && k < u1), u1];
  let total = 0;
  for (let i = 0; i + 1 < breaks.length; i++) {
    const a0 = breaks[i] as number;
    const b0 = breaks[i + 1] as number;
    for (let q = 0; q < 4; q++) {
      const a = a0 + ((b0 - a0) * q) / 4;
      const b = a0 + ((b0 - a0) * (q + 1)) / 4;
      for (const [x, w] of GAUSS) total += ((b - a) / 2) * w * length(curveDerivs(c, ((b - a) / 2) * x + (a + b) / 2, 1)[1] as Vec3);
    }
  }
  return total;
}

/** Parameters dividing a curve into `count` pieces of equal length. */
export function divideByLength(c: NurbsCurve, count: number): number[] {
  const [a, b] = curveDomain(c);
  const samples = Math.max(64, count * 16);
  const us: number[] = [];
  const ls: number[] = [0];
  let prev = curvePoint(c, a);
  for (let i = 0; i <= samples; i++) {
    const u = a + ((b - a) * i) / samples;
    us.push(u);
    if (i > 0) {
      const p = curvePoint(c, u);
      ls.push((ls[i - 1] as number) + dist(prev, p));
      prev = p;
    }
  }
  const total = ls[ls.length - 1] as number;
  const out: number[] = [];
  let j = 0;
  for (let k = 0; k <= count; k++) {
    const want = (total * k) / count;
    while (j < samples - 1 && (ls[j + 1] as number) < want) j++;
    const l0 = ls[j] as number;
    const l1 = ls[j + 1] as number;
    const t = l1 > l0 ? (want - l0) / (l1 - l0) : 0;
    out.push((us[j] as number) + ((us[j + 1] as number) - (us[j] as number)) * t);
  }
  return out;
}

/** The parameter of the point on a curve closest to p (sampling, then Newton). */
export function closestParam(c: NurbsCurve, p: readonly number[]): number {
  const [a, b] = curveDomain(c);
  let best = a;
  let bestD = Number.POSITIVE_INFINITY;
  const n = Math.max(50, c.points.length * 10);
  for (let i = 0; i <= n; i++) {
    const u = a + ((b - a) * i) / n;
    const d = dist(curvePoint(c, u), p);
    if (d < bestD) {
      bestD = d;
      best = u;
    }
  }
  let u = best;
  for (let it = 0; it < 12; it++) {
    const [c0, c1, c2] = curveDerivs(c, u, 2) as [Vec3, Vec3, Vec3];
    const diff = sub(c0, p);
    const f = dot(c1, diff);
    const df = dot(c2, diff) + dot(c1, c1);
    if (Math.abs(df) < 1e-14) break;
    const next = Math.min(b, Math.max(a, u - f / df));
    if (Math.abs(next - u) < 1e-12) break;
    u = next;
  }
  return u;
}

/** Inserts the knot u r times (A5.1). */
export function insertKnot(c: NurbsCurve, u: number, r = 1): NurbsCurve {
  const p = c.degree;
  const n = c.points.length - 1;
  const U = c.knots;
  const k = findSpan(n, p, u, U);
  const s = U.filter((x) => Math.abs(x - u) < 1e-12).length;
  r = Math.min(r, p - s);
  if (r <= 0) return c;
  const Pw = c.points.map((q, i) => [q[0] * (c.weights[i] as number), q[1] * (c.weights[i] as number), q[2] * (c.weights[i] as number), c.weights[i] as number]);
  const UQ = [...U.slice(0, k + 1), ...new Array<number>(r).fill(u), ...U.slice(k + 1)];
  const Qw: number[][] = new Array(n + r + 1);
  for (let i = 0; i <= k - p; i++) Qw[i] = Pw[i] as number[];
  for (let i = k - s; i <= n; i++) Qw[i + r] = Pw[i] as number[];
  const Rw: number[][] = [];
  for (let i = 0; i <= p - s; i++) Rw[i] = [...(Pw[k - p + i] as number[])];
  let L = 0;
  for (let j = 1; j <= r; j++) {
    L = k - p + j;
    for (let i = 0; i <= p - j - s; i++) {
      const alpha = (u - (U[L + i] as number)) / ((U[i + k + 1] as number) - (U[L + i] as number));
      Rw[i] = (Rw[i + 1] as number[]).map((v, d) => alpha * v + (1 - alpha) * ((Rw[i] as number[])[d] as number));
    }
    Qw[L] = Rw[0] as number[];
    Qw[k + r - j - s] = Rw[p - j - s] as number[];
  }
  for (let i = L + 1; i < k - s; i++) Qw[i] = Rw[i - L] as number[];
  return {
    degree: p,
    knots: UQ,
    points: Qw.map((q) => [(q[0] as number) / (q[3] as number), (q[1] as number) / (q[3] as number), (q[2] as number) / (q[3] as number)] as Vec3),
    weights: Qw.map((q) => q[3] as number),
  };
}

/** Splits a curve at u into two curves. */
export function splitCurve(c: NurbsCurve, u: number): [NurbsCurve, NurbsCurve] {
  const [a, b] = curveDomain(c);
  if (u <= a || u >= b) throw new Error('Split inside the curve, not at its ends.');
  const existing = c.knots.filter((x) => Math.abs(x - u) < 1e-12).length;
  const full = insertKnot(c, u, c.degree - existing);
  const p = c.degree;
  const at = full.knots.findIndex((x) => Math.abs(x - u) < 1e-12);
  const left: NurbsCurve = { degree: p, knots: [...full.knots.slice(0, at + p), u], points: full.points.slice(0, at), weights: full.weights.slice(0, at) };
  const right: NurbsCurve = { degree: p, knots: [u, ...full.knots.slice(at)], points: full.points.slice(at - 1), weights: full.weights.slice(at - 1) };
  return [left, right];
}

export const reverseCurve = (c: NurbsCurve): NurbsCurve => {
  const [a, b] = curveDomain(c);
  return { degree: c.degree, knots: [...c.knots].reverse().map((k) => a + b - k), points: [...c.points].reverse(), weights: [...c.weights].reverse() };
};

export function transformCurve(c: NurbsCurve, m: Matrix): NurbsCurve {
  return { ...c, points: c.points.map((q) => applyMatrix(m, q)) };
}

/* ------------------------------------------------------- interpolation -- */

/** Solves A x = b for several right-hand sides by Gaussian elimination with pivoting. */
export function solve(A: number[][], B: number[][]): number[][] {
  const n = A.length;
  const M = A.map((row, i) => [...row, ...(B[i] as number[])]);
  const w = (B[0] as number[]).length;
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs((M[r] as number[])[c] as number) > Math.abs((M[piv] as number[])[c] as number)) piv = r;
    [M[c], M[piv]] = [M[piv] as number[], M[c] as number[]];
    const pivot = (M[c] as number[])[c] as number;
    if (Math.abs(pivot) < 1e-14) throw new Error('These points cannot be passed through (some of them repeat).');
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = ((M[r] as number[])[c] as number) / pivot;
      if (f === 0) continue;
      for (let k = c; k < n + w; k++) (M[r] as number[])[k] = ((M[r] as number[])[k] as number) - f * ((M[c] as number[])[k] as number);
    }
  }
  return M.map((row, i) => row.slice(n).map((v) => v / ((M[i] as number[])[i] as number)));
}

/** Chord-length (or centripetal) parameters for points, from 0 to 1. */
export function chordParams(points: readonly Vec3[], centripetal = false): number[] {
  const d: number[] = [0];
  for (let i = 1; i < points.length; i++) d.push((d[i - 1] as number) + dist(points[i] as Vec3, points[i - 1] as Vec3) ** (centripetal ? 0.5 : 1));
  const total = d[d.length - 1] as number;
  return total > 0 ? d.map((x) => x / total) : points.map((_, i) => i / Math.max(1, points.length - 1));
}

/** Knots by averaging the parameters (Piegl and Tiller 9.8). */
export function averagedKnots(params: readonly number[], degree: number): number[] {
  const n = params.length - 1;
  const knots: number[] = new Array(degree + 1).fill(0);
  for (let j = 1; j <= n - degree; j++) {
    let s = 0;
    for (let i = j; i < j + degree; i++) s += params[i] as number;
    knots.push(s / degree);
  }
  for (let i = 0; i <= degree; i++) knots.push(1);
  return knots;
}

/** A curve passing through the points (global interpolation, A9.1). */
export function interpolate(points: readonly Vec3[], degree = 3, params?: readonly number[], knots?: readonly number[]): NurbsCurve {
  if (points.length < 2) throw new Error('Two points at least.');
  const p = Math.min(degree, points.length - 1);
  const t = params ?? chordParams(points);
  const U = knots ?? averagedKnots(t, p);
  const n = points.length - 1;
  const A: number[][] = [];
  for (let k = 0; k <= n; k++) {
    const row = new Array<number>(n + 1).fill(0);
    const span = findSpan(n, p, t[k] as number, U);
    const N = basisFuns(span, t[k] as number, p, U);
    for (let j = 0; j <= p; j++) row[span - p + j] = N[j] as number;
    A.push(row);
  }
  const P = solve(
    A,
    points.map((q) => [...q]),
  );
  return { degree: p, knots: U, points: P.map((q) => [q[0], q[1], q[2]] as Vec3), weights: P.map(() => 1) };
}

/** Rebuilds a curve with `count` points of `degree`, through samples of the original. */
export function rebuildCurve(c: NurbsCurve, count: number, degree = 3): NurbsCurve {
  const us = divideByLength(c, Math.max(count - 1, 2) * 4);
  const pts = us.map((u) => curvePoint(c, u));
  // Least squares would be closer; resampling and interpolating keeps it simple and smooth.
  const step = Math.max(1, Math.floor((pts.length - 1) / (count - 1)));
  const chosen: Vec3[] = [];
  for (let i = 0; i < count - 1; i++) chosen.push(pts[Math.min(pts.length - 1, i * step)] as Vec3);
  chosen.push(pts[pts.length - 1] as Vec3);
  return interpolate(chosen, degree);
}

/* ------------------------------------------------------- standard shapes -- */

export const line = (a: Vec3, b: Vec3): NurbsCurve => curve(1, [a, b]);
export const polyline = (pts: readonly Vec3[]): NurbsCurve => curve(1, pts);

/** An arc of a circle about centre in the plane of x and y axes (unit vectors), from angle a0 to a1 (A7.1). */
export function arc(center: readonly number[], xAxis: readonly number[], yAxis: readonly number[], radius: number, a0: number, a1: number): NurbsCurve {
  let theta = a1 - a0;
  while (theta <= 0) theta += 2 * Math.PI;
  const narcs = theta <= Math.PI / 2 ? 1 : theta <= Math.PI ? 2 : theta <= (3 * Math.PI) / 2 ? 3 : 4;
  const dtheta = theta / narcs;
  const w1 = Math.cos(dtheta / 2);
  const at = (a: number): Vec3 => add(center, add(scale(xAxis, radius * Math.cos(a)), scale(yAxis, radius * Math.sin(a))));
  const tan = (a: number): Vec3 => add(scale(xAxis, -Math.sin(a)), scale(yAxis, Math.cos(a)));
  const points: Vec3[] = [at(a0)];
  const weights: number[] = [1];
  let angle = a0;
  let P0 = at(a0);
  let T0 = tan(a0);
  for (let i = 1; i <= narcs; i++) {
    angle += dtheta;
    const P2 = at(angle);
    // The middle point is where the two tangents meet, tan(Δθ/2)·r along the first.
    const r = radius * Math.tan(dtheta / 2);
    const P1 = add(P0, scale(T0, r));
    points.push(P1, P2);
    weights.push(w1, 1);
    P0 = P2;
    T0 = tan(angle);
  }
  const knots: number[] = [0, 0, 0];
  for (let i = 1; i < narcs; i++) knots.push(i / narcs, i / narcs);
  knots.push(1, 1, 1);
  return { degree: 2, knots, points, weights };
}

export const circle = (center: readonly number[], normal: readonly number[], radius: number): NurbsCurve => {
  const n = unit(normal);
  const x = perpendicular(n);
  return arc(center, x, cross(n, x), radius, 0, 2 * Math.PI);
};

/** A circle through three points, or null when they lie in a line. */
export function circleThrough(a: Vec3, b: Vec3, c: Vec3): { center: Vec3; normal: Vec3; radius: number } | null {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const n = cross(ab, ac);
  const n2 = dot(n, n);
  if (n2 < 1e-18) return null;
  const center = add(a, scale(add(scale(cross(n, ab), dot(ac, ac)), scale(cross(ac, n), dot(ab, ab))), 1 / (2 * n2)));
  return { center, normal: unit(n), radius: dist(center, a) };
}

export function rectangle(corner: Vec3, other: Vec3): NurbsCurve {
  return polyline([corner, [other[0], corner[1], corner[2]], other, [corner[0], other[1], corner[2]], corner]);
}

export function polygon(center: Vec3, radius: number, sides: number, normal: Vec3 = [0, 0, 1]): NurbsCurve {
  const n = unit(normal);
  const x = perpendicular(n);
  const y = cross(n, x);
  const pts: Vec3[] = [];
  for (let i = 0; i <= sides; i++) {
    const a = (2 * Math.PI * (i % sides)) / sides + Math.PI / 2;
    pts.push(add(center, add(scale(x, radius * Math.cos(a)), scale(y, radius * Math.sin(a)))));
  }
  return polyline(pts);
}

export function helix(center: Vec3, radius: number, pitch: number, turns: number): NurbsCurve {
  const pts: Vec3[] = [];
  const steps = Math.max(8, Math.round(turns * 16));
  for (let i = 0; i <= steps; i++) {
    const a = (2 * Math.PI * turns * i) / steps;
    pts.push([center[0] + radius * Math.cos(a), center[1] + radius * Math.sin(a), center[2] + (pitch * turns * i) / steps]);
  }
  return interpolate(pts, 3);
}

/* ------------------------------------------------------------ surfaces -- */

export const surfaceDomainU = (s: NurbsSurface): [number, number] => domain(s.knotsU, s.degreeU);
export const surfaceDomainV = (s: NurbsSurface): [number, number] => domain(s.knotsV, s.degreeV);

/** Point and first derivatives of a rational surface at (u, v): [S, Su, Sv]. */
export function surfaceDerivs(s: NurbsSurface, u: number, v: number): [Vec3, Vec3, Vec3] {
  const nu = s.points.length - 1;
  const nv = (s.points[0] as Vec3[]).length - 1;
  const p = s.degreeU;
  const q = s.degreeV;
  const su = findSpan(nu, p, u, s.knotsU);
  const sv = findSpan(nv, q, v, s.knotsV);
  const Nu = dersBasisFuns(su, u, p, 1, s.knotsU);
  const Nv = dersBasisFuns(sv, v, q, 1, s.knotsV);
  const A = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  for (let i = 0; i <= p; i++)
    for (let j = 0; j <= q; j++) {
      const ii = su - p + i;
      const jj = sv - q + j;
      const w = (s.weights[ii] as number[])[jj] as number;
      const pt = (s.points[ii] as Vec3[])[jj] as Vec3;
      const b00 = ((Nu[0] as number[])[i] as number) * ((Nv[0] as number[])[j] as number);
      const b10 = ((Nu[1] as number[])[i] as number) * ((Nv[0] as number[])[j] as number);
      const b01 = ((Nu[0] as number[])[i] as number) * ((Nv[1] as number[])[j] as number);
      for (const [row, b] of [
        [0, b00],
        [1, b10],
        [2, b01],
      ] as const) {
        const r = A[row] as number[];
        r[0] = (r[0] as number) + b * pt[0] * w;
        r[1] = (r[1] as number) + b * pt[1] * w;
        r[2] = (r[2] as number) + b * pt[2] * w;
        r[3] = (r[3] as number) + b * w;
      }
    }
  const [a0, a1, a2] = A as [number[], number[], number[]];
  const w0 = a0[3] as number;
  const S: Vec3 = [(a0[0] as number) / w0, (a0[1] as number) / w0, (a0[2] as number) / w0];
  const Su: Vec3 = [((a1[0] as number) - (a1[3] as number) * S[0]) / w0, ((a1[1] as number) - (a1[3] as number) * S[1]) / w0, ((a1[2] as number) - (a1[3] as number) * S[2]) / w0];
  const Sv: Vec3 = [((a2[0] as number) - (a2[3] as number) * S[0]) / w0, ((a2[1] as number) - (a2[3] as number) * S[1]) / w0, ((a2[2] as number) - (a2[3] as number) * S[2]) / w0];
  return [S, Su, Sv];
}

export const surfacePoint = (s: NurbsSurface, u: number, v: number): Vec3 => surfaceDerivs(s, u, v)[0];

export function surfaceNormal(s: NurbsSurface, u: number, v: number): Vec3 {
  const [, su, sv] = surfaceDerivs(s, u, v);
  const n = cross(su, sv);
  if (length(n) > 1e-12) return unit(n);
  // At a pole the derivative along one direction vanishes: step inside a little.
  const [u0, u1] = surfaceDomainU(s);
  const [v0, v1] = surfaceDomainV(s);
  const du = (u1 - u0) * 1e-4;
  const dv = (v1 - v0) * 1e-4;
  const [, a, b] = surfaceDerivs(s, Math.min(u1, Math.max(u0, u + (u < (u0 + u1) / 2 ? du : -du))), Math.min(v1, Math.max(v0, v + (v < (v0 + v1) / 2 ? dv : -dv))));
  return unit(cross(a, b));
}

/** The curve of a surface along u at a fixed v (an isocurve). */
export function isoCurveU(s: NurbsSurface, v: number): NurbsCurve {
  const nv = (s.points[0] as Vec3[]).length - 1;
  const span = findSpan(nv, s.degreeV, v, s.knotsV);
  const N = basisFuns(span, v, s.degreeV, s.knotsV);
  const points: Vec3[] = [];
  const weights: number[] = [];
  for (let i = 0; i < s.points.length; i++) {
    let x = 0;
    let y = 0;
    let z = 0;
    let w = 0;
    for (let j = 0; j <= s.degreeV; j++) {
      const jj = span - s.degreeV + j;
      const wt = (s.weights[i] as number[])[jj] as number;
      const pt = (s.points[i] as Vec3[])[jj] as Vec3;
      const b = N[j] as number;
      x += b * pt[0] * wt;
      y += b * pt[1] * wt;
      z += b * pt[2] * wt;
      w += b * wt;
    }
    points.push([x / w, y / w, z / w]);
    weights.push(w);
  }
  return { degree: s.degreeU, knots: s.knotsU, points, weights };
}

export function isoCurveV(s: NurbsSurface, u: number): NurbsCurve {
  return isoCurveU(transposeSurface(s), u);
}

export function transposeSurface(s: NurbsSurface): NurbsSurface {
  const nv = (s.points[0] as Vec3[]).length;
  return {
    degreeU: s.degreeV,
    degreeV: s.degreeU,
    knotsU: s.knotsV,
    knotsV: s.knotsU,
    points: Array.from({ length: nv }, (_, j) => s.points.map((row) => row[j] as Vec3)),
    weights: Array.from({ length: nv }, (_, j) => s.weights.map((row) => row[j] as number)),
  };
}

export function transformSurface(s: NurbsSurface, m: Matrix): NurbsSurface {
  return { ...s, points: s.points.map((row) => row.map((q) => applyMatrix(m, q))) };
}

/** A curve moved along a vector: a ruled surface (ExtrudeCrv). */
export function extrude(c: NurbsCurve, direction: readonly number[]): NurbsSurface {
  return {
    degreeU: c.degree,
    degreeV: 1,
    knotsU: c.knots,
    knotsV: [0, 0, 1, 1],
    points: c.points.map((p) => [p, add(p, direction)]),
    weights: c.weights.map((w) => [w, w]),
  };
}

/** The surface between two curves (made alike first). */
export function ruled(a: NurbsCurve, b: NurbsCurve): NurbsSurface {
  const [ca, cb] = compatible([a, b]) as [NurbsCurve, NurbsCurve];
  return {
    degreeU: ca.degree,
    degreeV: 1,
    knotsU: ca.knots,
    knotsV: [0, 0, 1, 1],
    points: ca.points.map((p, i) => [p, cb.points[i] as Vec3]),
    weights: ca.weights.map((w, i) => [w, cb.weights[i] as number]),
  };
}

/** A curve turned about an axis (A8.1): the profile runs along u, the turn along v. */
export function revolve(profile: NurbsCurve, axisPoint: readonly number[], axisDir: readonly number[], angle = 2 * Math.PI): NurbsSurface {
  const axis = unit(axisDir);
  const template = arc([0, 0, 0], [1, 0, 0], [0, 1, 0], 1, 0, angle);
  const points: Vec3[][] = [];
  const weights: number[][] = [];
  profile.points.forEach((p, i) => {
    const rel = sub(p, axisPoint);
    const along = dot(rel, axis);
    const O = add(axisPoint, scale(axis, along));
    const radial = sub(p, O);
    const r = length(radial);
    const X = r > 1e-12 ? scale(radial, 1 / r) : perpendicular(axis);
    const Y = cross(axis, X);
    const row: Vec3[] = [];
    const wrow: number[] = [];
    template.points.forEach((t, j) => {
      row.push(add(O, add(scale(X, r * t[0]), scale(Y, r * t[1]))));
      wrow.push((template.weights[j] as number) * (profile.weights[i] as number));
    });
    points.push(row);
    weights.push(wrow);
  });
  return { degreeU: profile.degree, degreeV: 2, knotsU: profile.knots, knotsV: template.knots, points, weights };
}

/**
 * Curves made alike for lofting: each is resampled and passed through with the same degree,
 * the same parameters and the same knots, so their control points match one for one.
 */
export function compatible(curves: readonly NurbsCurve[], degree = 3): NurbsCurve[] {
  const most = Math.max(...curves.map((c) => c.points.length));
  const allAlike = curves.every((c) => c.degree === curves[0]?.degree && c.points.length === most && c.knots.every((k, i) => Math.abs(k - (curves[0]?.knots[i] as number)) < 1e-12));
  if (allAlike) return [...curves];
  const count = Math.max(8, Math.min(64, most * 3));
  const samples = curves.map((c) => divideByLength(c, count - 1).map((u) => curvePoint(c, u)));
  const params = new Array<number>(count).fill(0);
  for (const s of samples)
    chordParams(s).forEach((t, i) => {
      params[i] = (params[i] as number) + t / samples.length;
    });
  const p = Math.min(degree, count - 1);
  const knots = averagedKnots(params, p);
  return samples.map((s) => interpolate(s, p, params, knots));
}

/** A surface through section curves (Loft): sections along v, each section along u. */
export function loft(sections: readonly NurbsCurve[], degreeV = 3, straight = false): NurbsSurface {
  if (sections.length < 2) throw new Error('Loft needs two curves at least.');
  const cs = compatible(sections);
  const first = cs[0] as NurbsCurve;
  const n = first.points.length;
  const q = straight ? 1 : Math.min(degreeV, cs.length - 1);
  // Section parameters from the average distance between neighbouring sections.
  const d: number[] = [0];
  for (let k = 1; k < cs.length; k++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += dist((cs[k] as NurbsCurve).points[i] as Vec3, (cs[k - 1] as NurbsCurve).points[i] as Vec3);
    d.push((d[k - 1] as number) + s / n);
  }
  const total = d[d.length - 1] as number;
  const params = d.map((x) => (total > 0 ? x / total : 0));
  const knotsV = q === 1 ? [0, ...params, 1] : averagedKnots(params, q);
  const columns: NurbsCurve[] = [];
  for (let i = 0; i < n; i++) {
    const pts = cs.map((c) => c.points[i] as Vec3);
    columns.push(q === 1 ? { degree: 1, knots: knotsV, points: pts, weights: pts.map(() => 1) } : interpolate(pts, q, params, knotsV));
  }
  return {
    degreeU: first.degree,
    degreeV: q,
    knotsU: first.knots,
    knotsV: (columns[0] as NurbsCurve).knots,
    points: columns.map((c) => c.points as Vec3[]),
    weights: columns.map((c, i) => c.points.map(() => first.weights[i] as number)),
  };
}

/* Frames along a rail that turn as little as they can (double reflection, Wang et al. 2008). */
export function railFrames(rail: NurbsCurve, count: number): { origin: Vec3; tangent: Vec3; normal: Vec3; binormal: Vec3 }[] {
  const us = divideByLength(rail, count - 1);
  const pts = us.map((u) => curvePoint(rail, u));
  const tans = us.map((u) => curveTangent(rail, u));
  let r = perpendicular(tans[0] as Vec3);
  const frames = [{ origin: pts[0] as Vec3, tangent: tans[0] as Vec3, normal: r, binormal: cross(tans[0] as Vec3, r) }];
  for (let i = 0; i + 1 < pts.length; i++) {
    const v1 = sub(pts[i + 1] as Vec3, pts[i] as Vec3);
    const c1 = dot(v1, v1);
    if (c1 < 1e-18) {
      frames.push({ ...(frames[i] as (typeof frames)[number]), origin: pts[i + 1] as Vec3 });
      continue;
    }
    const rL = sub(r, scale(v1, (2 / c1) * dot(v1, r)));
    const tL = sub(tans[i] as Vec3, scale(v1, (2 / c1) * dot(v1, tans[i] as Vec3)));
    const v2 = sub(tans[i + 1] as Vec3, tL);
    const c2 = dot(v2, v2);
    r = c2 < 1e-18 ? rL : sub(rL, scale(v2, (2 / c2) * dot(v2, rL)));
    r = unit(r);
    frames.push({ origin: pts[i + 1] as Vec3, tangent: tans[i + 1] as Vec3, normal: r, binormal: cross(tans[i + 1] as Vec3, r) });
  }
  return frames;
}

/** A profile carried along a rail (Sweep1): copies of the profile in the rail's frames, lofted. */
export function sweep1(profile: NurbsCurve, rail: NurbsCurve, sections = 0): NurbsSurface {
  const count = sections || Math.max(6, Math.min(48, rail.points.length * 4));
  const frames = railFrames(rail, count);
  const f0 = frames[0] as (typeof frames)[number];
  // The profile in the first frame's terms, wherever it was drawn.
  const local = profile.points.map((p) => {
    const d = sub(p, f0.origin);
    return [dot(d, f0.normal), dot(d, f0.binormal), dot(d, f0.tangent)] as Vec3;
  });
  const copies = frames.map((f) => ({ ...profile, points: local.map((l) => add(f.origin, add(add(scale(f.normal, l[0]), scale(f.binormal, l[1])), scale(f.tangent, l[2])))) }));
  return loft(copies, 3);
}

/** A profile swept between two rails (Sweep2), scaled to span them. */
export function sweep2(profile: NurbsCurve, railA: NurbsCurve, railB: NurbsCurve, sections = 24): NurbsSurface {
  const ua = divideByLength(railA, sections - 1);
  const ub = divideByLength(railB, sections - 1);
  const [d0, d1] = curveDomain(profile);
  const start = curvePoint(profile, d0);
  const end = curvePoint(profile, d1);
  if (dist(start, end) < 1e-12) throw new Error('The profile must run from one rail to the other.');
  const copies: NurbsCurve[] = [];
  for (let k = 0; k < sections; k++) {
    const a = curvePoint(railA, ua[k] as number);
    const b = curvePoint(railB, ub[k] as number);
    const span = sub(b, a);
    // Turn and scale the profile so its ends land on the rails, keeping its bulge's side.
    const m = alignSegment(start, end, a, b, cross(curveTangent(railA, ua[k] as number), span));
    copies.push(transformCurve(profile, m));
  }
  return loft(copies, 3);
}

/** Bilinearly blended Coons patch from four edges (EdgeSrf): a(u) and c(u) opposite, b(v) and d(v) opposite. */
export function edgeSurface(edges: readonly NurbsCurve[]): NurbsSurface {
  if (edges.length === 2) return ruled(edges[0] as NurbsCurve, edges[1] as NurbsCurve);
  if (edges.length < 3) throw new Error('EdgeSrf needs two, three or four curves.');
  // Order the edges end to end, then pair the opposites.
  const chain = orderLoop(edges);
  const [e0, e1, e2, e3] = chain.length === 3 ? [chain[0], chain[1], chain[2], line(curveEnd(chain[2] as NurbsCurve), curveStart(chain[0] as NurbsCurve))] : chain;
  const bottom = e0 as NurbsCurve;
  const right = e1 as NurbsCurve;
  const top = reverseCurve(e2 as NurbsCurve);
  const left = reverseCurve(e3 as NurbsCurve);
  const [cu0, cu1] = compatible([bottom, top]) as [NurbsCurve, NurbsCurve];
  const [cv0, cv1] = compatible([left, right]) as [NurbsCurve, NurbsCurve];
  const nu = cu0.points.length;
  const nv = cv0.points.length;
  const gu = greville(cu0);
  const gv = greville(cv0);
  const P00 = cu0.points[0] as Vec3;
  const P10 = cu0.points[nu - 1] as Vec3;
  const P01 = cu1.points[0] as Vec3;
  const P11 = cu1.points[nu - 1] as Vec3;
  const points: Vec3[][] = [];
  for (let i = 0; i < nu; i++) {
    const row: Vec3[] = [];
    const u = gu[i] as number;
    for (let j = 0; j < nv; j++) {
      const v = gv[j] as number;
      const lu = lerp(cu0.points[i] as Vec3, cu1.points[i] as Vec3, v);
      const lv = lerp(cv0.points[j] as Vec3, cv1.points[j] as Vec3, u);
      const b = add(lerp(P00, P10, u), scale(sub(lerp(P01, P11, u), lerp(P00, P10, u)), v));
      row.push(sub(add(lu, lv), b));
    }
    points.push(row);
  }
  return { degreeU: cu0.degree, degreeV: cv0.degree, knotsU: cu0.knots, knotsV: cv0.knots, points, weights: points.map((r) => r.map(() => 1)) };
}

const curveStart = (c: NurbsCurve): Vec3 => curvePoint(c, curveDomain(c)[0]);
const curveEnd = (c: NurbsCurve): Vec3 => curvePoint(c, curveDomain(c)[1]);
export const curveEnds = (c: NurbsCurve): [Vec3, Vec3] => [curveStart(c), curveEnd(c)];

/** Greville abscissae: where each control point has most say. */
export function greville(c: NurbsCurve): number[] {
  const out: number[] = [];
  for (let i = 0; i < c.points.length; i++) {
    let s = 0;
    for (let k = 1; k <= c.degree; k++) s += c.knots[i + k] as number;
    out.push(s / c.degree);
  }
  return out;
}

/** Curves put end to end, each turned round where needed. */
export function orderLoop(curves: readonly NurbsCurve[]): NurbsCurve[] {
  const left = [...curves];
  const out: NurbsCurve[] = [left.shift() as NurbsCurve];
  while (left.length) {
    const end = curveEnd(out[out.length - 1] as NurbsCurve);
    let best = 0;
    let flip = false;
    let bestD = Number.POSITIVE_INFINITY;
    left.forEach((c, i) => {
      const [s, e] = curveEnds(c);
      if (dist(s, end) < bestD) {
        bestD = dist(s, end);
        best = i;
        flip = false;
      }
      if (dist(e, end) < bestD) {
        bestD = dist(e, end);
        best = i;
        flip = true;
      }
    });
    const next = left.splice(best, 1)[0] as NurbsCurve;
    out.push(flip ? reverseCurve(next) : next);
  }
  return out;
}

/** A surface through a grid of points (rows along u). */
export function surfaceThroughPoints(grid: readonly (readonly Vec3[])[], degreeU = 3, degreeV = 3): NurbsSurface {
  const rows = grid.map((r) => interpolate(r as Vec3[], degreeU));
  return transposeSurface(loft(rows, degreeV));
}

/** A planar four-sided surface between corners (bilinear). */
export function planeSurface(a: Vec3, b: Vec3, c: Vec3, d: Vec3): NurbsSurface {
  return {
    degreeU: 1,
    degreeV: 1,
    knotsU: [0, 0, 1, 1],
    knotsV: [0, 0, 1, 1],
    points: [
      [a, d],
      [b, c],
    ],
    weights: [
      [1, 1],
      [1, 1],
    ],
  };
}

/** Rebuilds a surface with nu × nv points, through samples. */
export function rebuildSurface(s: NurbsSurface, nu: number, nv: number, degree = 3): NurbsSurface {
  const [u0, u1] = surfaceDomainU(s);
  const [v0, v1] = surfaceDomainV(s);
  const grid: Vec3[][] = [];
  for (let i = 0; i < nu; i++) {
    const row: Vec3[] = [];
    for (let j = 0; j < nv; j++) row.push(surfacePoint(s, u0 + ((u1 - u0) * i) / (nu - 1), v0 + ((v1 - v0) * j) / (nv - 1)));
    grid.push(row);
  }
  return surfaceThroughPoints(grid, degree, degree);
}

/* ------------------------------------------------------------ meshing -- */

export interface Mesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
}

/** Triangles of a surface on a grid that follows its knots (finer where it bends). */
export function tessellate(s: NurbsSurface, density = 1): Mesh {
  const spansU = new Set(s.knotsU).size - 1;
  const spansV = new Set(s.knotsV).size - 1;
  const nu = Math.min(400, Math.max(8, Math.round(spansU * (s.degreeU === 1 ? 1 : 8) * density) + 1));
  const nv = Math.min(400, Math.max(8, Math.round(spansV * (s.degreeV === 1 ? 1 : 8) * density) + 1));
  const [u0, u1] = surfaceDomainU(s);
  const [v0, v1] = surfaceDomainV(s);
  const positions = new Float32Array((nu + 1) * (nv + 1) * 3);
  const normals = new Float32Array((nu + 1) * (nv + 1) * 3);
  for (let i = 0; i <= nu; i++)
    for (let j = 0; j <= nv; j++) {
      const u = u0 + ((u1 - u0) * i) / nu;
      const v = v0 + ((v1 - v0) * j) / nv;
      const p = surfacePoint(s, u, v);
      const n = surfaceNormal(s, u, v);
      const o = (i * (nv + 1) + j) * 3;
      positions.set(p, o);
      normals.set(n, o);
    }
  const indices = new Uint32Array(nu * nv * 6);
  let k = 0;
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const a = i * (nv + 1) + j;
      const b = a + nv + 1;
      indices.set([a, b, a + 1, a + 1, b, b + 1], k);
      k += 6;
    }
  return { positions, normals, indices };
}

/** Points along a curve close enough to draw it as straight pieces. */
export function curvePolyline(c: NurbsCurve, perSpan = 16): Vec3[] {
  const [a, b] = curveDomain(c);
  const spans = new Set(c.knots).size - 1;
  const n = c.degree === 1 ? c.points.length - 1 : Math.max(8, spans * perSpan);
  if (c.degree === 1) return c.points.map((p) => [...p] as Vec3);
  const out: Vec3[] = [];
  for (let i = 0; i <= n; i++) out.push(curvePoint(c, a + ((b - a) * i) / n));
  return out;
}

/* ----------------------------------------------------------- transforms -- */

/** A 4×4 matrix, row by row. */
export type Matrix = readonly number[];

export const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export function applyMatrix(m: Matrix, p: readonly number[]): Vec3 {
  const x = p[0] as number;
  const y = p[1] as number;
  const z = p[2] as number;
  return [
    (m[0] as number) * x + (m[1] as number) * y + (m[2] as number) * z + (m[3] as number),
    (m[4] as number) * x + (m[5] as number) * y + (m[6] as number) * z + (m[7] as number),
    (m[8] as number) * x + (m[9] as number) * y + (m[10] as number) * z + (m[11] as number),
  ];
}

export function multiply(a: Matrix, b: Matrix): Matrix {
  const out = new Array<number>(16).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) out[i * 4 + j] = (out[i * 4 + j] as number) + (a[i * 4 + k] as number) * (b[k * 4 + j] as number);
  return out;
}

export const translation = (v: readonly number[]): Matrix => [1, 0, 0, v[0] as number, 0, 1, 0, v[1] as number, 0, 0, 1, v[2] as number, 0, 0, 0, 1];

export function scaling(center: readonly number[], kx: number, ky = kx, kz = kx): Matrix {
  return multiply(translation(center), multiply([kx, 0, 0, 0, 0, ky, 0, 0, 0, 0, kz, 0, 0, 0, 0, 1], translation(scale(center, -1))));
}

/** A turn of `angle` radians about an axis through a point (Rodrigues). */
export function rotation(center: readonly number[], axis: readonly number[], angle: number): Matrix {
  const [x, y, z] = unit(axis);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  const r: Matrix = [
    t * x * x + c,
    t * x * y - s * z,
    t * x * z + s * y,
    0,
    t * x * y + s * z,
    t * y * y + c,
    t * y * z - s * x,
    0,
    t * x * z - s * y,
    t * y * z + s * x,
    t * z * z + c,
    0,
    0,
    0,
    0,
    1,
  ];
  return multiply(translation(center), multiply(r, translation(scale(center, -1))));
}

/** A mirror in the plane through a point with a normal. */
export function mirror(point: readonly number[], normal: readonly number[]): Matrix {
  const [a, b, c] = unit(normal);
  const r: Matrix = [1 - 2 * a * a, -2 * a * b, -2 * a * c, 0, -2 * a * b, 1 - 2 * b * b, -2 * b * c, 0, -2 * a * c, -2 * b * c, 1 - 2 * c * c, 0, 0, 0, 0, 1];
  return multiply(translation(point), multiply(r, translation(scale(point, -1))));
}

/** The transform taking segment p0→p1 onto q0→q1 (turned about their line so `side` stays up). */
export function alignSegment(p0: Vec3, p1: Vec3, q0: Vec3, q1: Vec3, side: Vec3): Matrix {
  const a = sub(p1, p0);
  const b = sub(q1, q0);
  const k = length(b) / Math.max(1e-12, length(a));
  const ua = unit(a);
  const ub = unit(b);
  // Frame of the source segment and of the target.
  const sa = perpendicular(ua);
  const ta = cross(ua, sa);
  let sb = unit(sub(side, scale(ub, dot(side, ub))));
  if (length(sb) < 1e-9) sb = perpendicular(ub);
  const tb = cross(ub, sb);
  // fromT turns the source frame onto the axes (the transpose of its rotation); to turns the axes onto the target frame.
  const fromT: Matrix = [ua[0], ua[1], ua[2], 0, sa[0], sa[1], sa[2], 0, ta[0], ta[1], ta[2], 0, 0, 0, 0, 1];
  const to: Matrix = [ub[0], sb[0], tb[0], 0, ub[1], sb[1], tb[1], 0, ub[2], sb[2], tb[2], 0, 0, 0, 0, 1];
  return multiply(translation(q0), multiply(to, multiply(scaling([0, 0, 0], k), multiply(fromT, translation(scale(p0, -1))))));
}

/* ------------------------------------------------ joining and filleting -- */

/** The same curve at a higher degree: cut into Bézier pieces, each raised, put back with C0 joints. */
export function elevateDegree(c: NurbsCurve, to: number): NurbsCurve {
  const p = c.degree;
  if (to <= p) return c;
  const [a, b] = curveDomain(c);
  const interior = [...new Set(c.knots.filter((k) => k > a + 1e-12 && k < b - 1e-12))];
  let d = c;
  for (const u of interior) {
    const have = d.knots.filter((k) => Math.abs(k - u) < 1e-12).length;
    if (have < p) d = insertKnot(d, u, p - have);
  }
  // Homogeneous control points: segment k is points k·p … k·p + p.
  const H = d.points.map((P, i) => {
    const w = d.weights[i] ?? 1;
    return [P[0] * w, P[1] * w, P[2] * w, w];
  });
  const segments = interior.length + 1;
  const out: number[][] = [];
  for (let k = 0; k < segments; k++) {
    let seg = H.slice(k * p, k * p + p + 1);
    for (let q = p; q < to; q++) {
      const next: number[][] = [seg[0] as number[]];
      for (let i = 1; i <= q; i++) {
        const t = i / (q + 1);
        next.push((seg[i - 1] as number[]).map((v, j) => t * v + (1 - t) * ((seg[i] as number[])[j] as number)));
      }
      next.push(seg[q] as number[]);
      seg = next;
    }
    out.push(...(k === 0 ? seg : seg.slice(1)));
  }
  const knots = [...Array(to + 1).fill(a), ...interior.flatMap((u) => Array(to).fill(u)), ...Array(to + 1).fill(b)];
  return {
    degree: to,
    knots,
    points: out.map((h) => [(h[0] as number) / (h[3] as number), (h[1] as number) / (h[3] as number), (h[2] as number) / (h[3] as number)] as Vec3),
    weights: out.map((h) => h[3] as number),
  };
}

/** Curves put end to end (turned round where needed) and made into single curves, exactly. */
export function joinCurves(curves: readonly NurbsCurve[], tol = 1e-6): NurbsCurve[] {
  const left = [...curves];
  const chains: NurbsCurve[][] = [];
  while (left.length) {
    const chain = [left.shift() as NurbsCurve];
    for (let grew = true; grew; ) {
      grew = false;
      const start = curveEnds(chain[0] as NurbsCurve)[0];
      const end = curveEnds(chain[chain.length - 1] as NurbsCurve)[1];
      // A closed chain takes no more.
      if (chain.length > 1 && dist(start, end) <= tol) break;
      for (let i = 0; i < left.length; i++) {
        const c = left[i] as NurbsCurve;
        const [a, b] = curveEnds(c);
        if (dist(end, a) <= tol) chain.push(c);
        else if (dist(end, b) <= tol) chain.push(reverseCurve(c));
        else if (dist(start, b) <= tol) chain.unshift(c);
        else if (dist(start, a) <= tol) chain.unshift(reverseCurve(c));
        else continue;
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    chains.push(chain);
  }
  return chains.map((chain) => (chain.length === 1 ? (chain[0] as NurbsCurve) : concatenate(chain)));
}

function concatenate(chain: readonly NurbsCurve[]): NurbsCurve {
  const q = Math.max(...chain.map((c) => c.degree));
  const knots: number[] = [];
  const points: Vec3[] = [];
  const weights: number[] = [];
  let start = 0;
  chain.forEach((raw, k) => {
    const c = elevateDegree(raw, q);
    const [a, b] = curveDomain(c);
    // Each piece gets a stretch of parameter as long as itself, so the joined curve runs evenly.
    const span = Math.max(1e-9, curveLength(c));
    const mapped = c.knots.map((u) => start + ((u - a) / (b - a || 1)) * span);
    // A rational piece's weights may all be scaled; scale them so the joint's weight agrees.
    const f = k === 0 ? 1 : (weights[weights.length - 1] as number) / (c.weights[0] as number);
    if (k === 0) {
      knots.push(...mapped.slice(0, mapped.length - (q + 1)));
      points.push(...c.points);
      weights.push(...c.weights);
    } else {
      knots.push(...mapped.slice(1, mapped.length - (q + 1)));
      points.push(...c.points.slice(1));
      weights.push(...c.weights.slice(1).map((w) => w * f));
    }
    start += span;
    if (k === chain.length - 1) knots.push(...Array(q + 1).fill(start));
  });
  return { degree: q, knots, points, weights };
}

/** A straight two-point curve, which a fillet may lengthen. */
const isLine = (c: NurbsCurve) => c.degree === 1 && c.points.length === 2;

/**
 * A fillet arc of radius r between two curves in one plane (r = 0 meets them at a corner), with
 * each curve cut back, or a straight one lengthened, to where the arc touches it. The picks say
 * which end of each curve to keep.
 */
export function curveFillet(a: NurbsCurve, pickA: Vec3, b: NurbsCurve, pickB: Vec3, r: number): { a: NurbsCurve; arc: NurbsCurve | null; b: NurbsCurve } {
  // Each curve as a function of a parameter: a straight line runs on past its ends.
  const shape = (c: NurbsCurve) => {
    if (isLine(c)) {
      const p0 = c.points[0] as Vec3;
      const d = sub(c.points[1] as Vec3, p0);
      return { at: (s: number) => add(p0, scale(d, s)), tan: (_: number) => unit(d), lo: Number.NEGATIVE_INFINITY, hi: Number.POSITIVE_INFINITY, param: (p: Vec3) => dot(sub(p, p0), d) / dot(d, d) };
    }
    const [lo, hi] = curveDomain(c);
    const clamp = (s: number) => Math.min(hi, Math.max(lo, s));
    return { at: (s: number) => curvePoint(c, clamp(s)), tan: (s: number) => curveTangent(c, clamp(s)), lo, hi, param: (p: Vec3) => closestParam(c, p) };
  };
  const A = shape(a);
  const B = shape(b);
  const ua = A.param(pickA);
  const ub = B.param(pickB);
  let n = cross(A.tan(ua), B.tan(ub));
  if (length(n) < 1e-9) n = cross(A.tan(ua), sub(pickB, A.at(ua)));
  if (length(n) < 1e-9) throw new Error('The curves run side by side; there is no corner to round.');
  n = unit(n);
  const side = (T: typeof A, u: number, toward: Vec3) => (dot(cross(n, T.tan(u)), sub(toward, T.at(u))) >= 0 ? 1 : -1);
  const sa = side(A, ua, pickB);
  const sb = side(B, ub, pickA);
  // Points r away from each curve, on the side facing the other; they meet at the arc's centre.
  const offA = (s: number) => add(A.at(s), scale(unit(cross(n, A.tan(s))), sa * r));
  const offB = (t: number) => add(B.at(t), scale(unit(cross(n, B.tan(t))), sb * r));
  const e1 = unit(A.tan(ua));
  const e2 = cross(n, e1);
  const solve = (fa: (s: number) => Vec3, fb: (t: number) => Vec3, s0: number, t0: number): [number, number] | null => {
    let s = s0;
    let t = t0;
    const scaleOf = Math.max(1e-6, dist(A.at(ua), B.at(ub)), r);
    for (let i = 0; i < 60; i++) {
      const g = sub(fa(s), fb(t));
      const G = [dot(g, e1), dot(g, e2)];
      if (Math.hypot(G[0] as number, G[1] as number) < 1e-10 * scaleOf) return [s, t];
      const h = 1e-6 * (Number.isFinite(A.hi - A.lo) ? A.hi - A.lo : 1);
      const k = 1e-6 * (Number.isFinite(B.hi - B.lo) ? B.hi - B.lo : 1);
      const ds = scale(sub(fa(s + h), fa(s - h)), 1 / (2 * h));
      const dt = scale(sub(fb(t + k), fb(t - k)), -1 / (2 * k));
      const J = [dot(ds, e1), dot(dt, e1), dot(ds, e2), dot(dt, e2)] as const;
      const det = J[0] * J[3] - J[1] * J[2];
      if (Math.abs(det) < 1e-14) return null;
      const stepS = ((G[0] as number) * J[3] - J[1] * (G[1] as number)) / det;
      const stepT = (J[0] * (G[1] as number) - J[2] * (G[0] as number)) / det;
      s -= stepS;
      t -= stepT;
      if (!Number.isFinite(s) || !Number.isFinite(t)) return null;
    }
    return null;
  };
  const corner = solve(A.at, B.at, ua, ub);
  const found = r > 0 ? (solve(offA, offB, corner?.[0] ?? ua, corner?.[1] ?? ub) ?? solve(offA, offB, ua, ub)) : corner;
  if (!found) throw new Error('No fillet of that radius fits between those curves.');
  const [s, t] = found;
  const inside = (T: typeof A, u: number) => u >= T.lo - 1e-9 && u <= T.hi + 1e-9;
  if (!inside(A, s) || !inside(B, t)) throw new Error('The curves are too short for a fillet of that radius.');
  // Each curve keeps the end its pick was on.
  const cut = (c: NurbsCurve, T: typeof A, u: number, pick: number): NurbsCurve => {
    const at = T.at(u);
    if (isLine(c)) return pick < u ? line(c.points[0] as Vec3, at) : line(at, c.points[1] as Vec3);
    const [lo, hi] = curveDomain(c);
    if (u <= lo + 1e-9 || u >= hi - 1e-9) return c;
    const [left, right] = splitCurve(c, u);
    return pick < u ? left : right;
  };
  const ta = A.at(s);
  const tb = B.at(t);
  let fillet: NurbsCurve | null = null;
  if (r > 0) {
    const centre = offA(s);
    const x = unit(sub(ta, centre));
    let y = cross(n, x);
    let sweep = Math.atan2(dot(sub(tb, centre), y), dot(sub(tb, centre), x));
    if (sweep < 0) {
      y = scale(y, -1);
      sweep = -sweep;
    }
    fillet = arc(centre, x, y, r, 0, sweep);
  }
  return { a: cut(a, A, s, ua), arc: fillet, b: cut(b, B, t, ub) };
}
