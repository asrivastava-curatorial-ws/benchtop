/**
 * Numerical building blocks shared by the engineering, robotics, optics and
 * computation tools: linear systems, least squares, minimisation, ODEs, FFT,
 * seeded random numbers and small statistics.  Plain arrays, no dependencies.
 */

export type Vec = number[];
export type Mat = number[][];

export const sum = (v: readonly number[]): number => v.reduce((s, x) => s + x, 0);
export const mean = (v: readonly number[]): number => (v.length ? sum(v) / v.length : Number.NaN);

export function std(v: readonly number[], sample = true): number {
  if (v.length < 2) return 0;
  const m = mean(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - (sample ? 1 : 0)));
}

/** Linear interpolation of a sorted sample at quantile p (0-1). */
export function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return Number.NaN;
  const at = (sorted.length - 1) * Math.min(1, Math.max(0, p));
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return (sorted[lo] as number) + ((sorted[hi] as number) - (sorted[lo] as number)) * (at - lo);
}

export const linspace = (a: number, b: number, n: number): Vec => Array.from({ length: n }, (_, i) => (n === 1 ? a : a + ((b - a) * i) / (n - 1)));

export const logspace = (a: number, b: number, n: number): Vec => linspace(Math.log10(a), Math.log10(b), n).map((x) => 10 ** x);

export const zeros = (rows: number, cols: number): Mat => Array.from({ length: rows }, () => new Array<number>(cols).fill(0));

export const identity = (n: number): Mat => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));

export const matmul = (a: Mat, b: Mat): Mat => a.map((row) => (b[0] ?? []).map((_, j) => row.reduce((s, x, k) => s + x * ((b[k] as Vec)[j] as number), 0)));

export const matvec = (a: Mat, v: Vec): Vec => a.map((row) => row.reduce((s, x, k) => s + x * (v[k] as number), 0));

export const transpose = (a: Mat): Mat => (a[0] ?? []).map((_, j) => a.map((row) => row[j] as number));

/** Solves A x = b by Gaussian elimination with partial pivoting; throws when A is singular. */
export function solve(a: Mat, b: Vec): Vec {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i] as number]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs((m[r] as Vec)[c] as number) > Math.abs((m[pivot] as Vec)[c] as number)) pivot = r;
    const top = m[pivot] as Vec;
    if (Math.abs(top[c] as number) < 1e-14) throw new Error('The system has no unique solution (the matrix is singular).');
    [m[c], m[pivot]] = [top, m[c] as Vec];
    const row = m[c] as Vec;
    for (let r = c + 1; r < n; r++) {
      const target = m[r] as Vec;
      const f = (target[c] as number) / (row[c] as number);
      if (f === 0) continue;
      for (let k = c; k <= n; k++) target[k] = (target[k] as number) - f * (row[k] as number);
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    const row = m[r] as Vec;
    let s = row[n] as number;
    for (let k = r + 1; k < n; k++) s -= (row[k] as number) * (x[k] as number);
    x[r] = s / (row[r] as number);
  }
  return x;
}

export function inverse(a: Mat): Mat {
  const n = a.length;
  const columns = identity(n).map((e) => solve(a, e));
  return transpose(columns);
}

export function determinant(a: Mat): number {
  const n = a.length;
  const m = a.map((row) => [...row]);
  let det = 1;
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs((m[r] as Vec)[c] as number) > Math.abs((m[pivot] as Vec)[c] as number)) pivot = r;
    if (Math.abs((m[pivot] as Vec)[c] as number) < 1e-300) return 0;
    if (pivot !== c) {
      [m[c], m[pivot]] = [m[pivot] as Vec, m[c] as Vec];
      det = -det;
    }
    const row = m[c] as Vec;
    det *= row[c] as number;
    for (let r = c + 1; r < n; r++) {
      const target = m[r] as Vec;
      const f = (target[c] as number) / (row[c] as number);
      for (let k = c; k < n; k++) target[k] = (target[k] as number) - f * (row[k] as number);
    }
  }
  return det;
}

/** Least-squares solution of A x ≈ b (normal equations with a tiny ridge for stability). */
export function leastSquares(a: Mat, b: Vec): Vec {
  const at = transpose(a);
  const ata = matmul(at, a);
  ata.forEach((row, i) => {
    row[i] = (row[i] as number) * (1 + 1e-12) + 1e-300;
  });
  return solve(ata, matvec(at, b));
}

/** Eigenvalues of a small real matrix by the shifted QR algorithm (complex pairs as [re, im]). */
export function eigenvalues(input: Mat): [number, number][] {
  const n = input.length;
  if (n === 0) return [];
  // Reduce to Hessenberg form, then iterate (shifted QR keeps the form, so the
  // sub-diagonal entries alone tell when a value has converged).
  let h = hessenberg(input);
  const values: [number, number][] = [];
  let size = n;
  let iterations = 0;
  while (size > 0 && iterations < 10_000) {
    iterations++;
    if (size === 1) {
      values.push([(h[0] as Vec)[0] as number, 0]);
      size = 0;
      break;
    }
    const a = (h[size - 2] as Vec)[size - 2] as number;
    const b = (h[size - 2] as Vec)[size - 1] as number;
    const c = (h[size - 1] as Vec)[size - 2] as number;
    const d = (h[size - 1] as Vec)[size - 1] as number;
    const small = Math.abs(c) < 1e-12 * (Math.abs(a) + Math.abs(d) + 1e-300);
    // A 2×2 block that has converged (sub-diagonal entry above it is tiny).
    const above = size > 2 ? Math.abs((h[size - 2] as Vec)[size - 3] as number) : 0;
    if (small) {
      values.push([d, 0]);
      size--;
      h = h.slice(0, size).map((row) => row.slice(0, size));
      continue;
    }
    if (size === 2 || above < 1e-12 * (Math.abs(a) + Math.abs(d) + 1e-300)) {
      const tr = a + d;
      const det = a * d - b * c;
      const disc = (tr * tr) / 4 - det;
      if (disc >= 0) {
        values.push([tr / 2 + Math.sqrt(disc), 0], [tr / 2 - Math.sqrt(disc), 0]);
      } else {
        values.push([tr / 2, Math.sqrt(-disc)], [tr / 2, -Math.sqrt(-disc)]);
      }
      size -= 2;
      h = h.slice(0, size).map((row) => row.slice(0, size));
      continue;
    }
    // Wilkinson shift from the trailing 2×2 block.
    const tr = a + d;
    const det = a * d - b * c;
    const disc = (tr * tr) / 4 - det;
    const mu = disc >= 0 ? (Math.abs(tr / 2 + Math.sqrt(disc) - d) < Math.abs(tr / 2 - Math.sqrt(disc) - d) ? tr / 2 + Math.sqrt(disc) : tr / 2 - Math.sqrt(disc)) : d;
    const shift = iterations % 11 === 0 ? mu + 1e-3 * (Math.abs(mu) + 1) : mu;
    const shifted = h.map((row, i) => row.map((x, j) => (i === j ? x - shift : x)));
    const { q, r } = qr(shifted);
    h = matmul(r, q).map((row, i) => row.map((x, j) => (i === j ? x + shift : x)));
  }
  return values;
}

/** Upper Hessenberg form by Householder reflections (same eigenvalues). */
export function hessenberg(input: Mat): Mat {
  const n = input.length;
  const h = input.map((row) => [...row]);
  for (let k = 0; k < n - 2; k++) {
    const x = h.slice(k + 1).map((row) => row[k] as number);
    const norm = Math.hypot(...x);
    if (norm < 1e-300) continue;
    const alpha = (x[0] as number) > 0 ? -norm : norm;
    const v = [...x];
    v[0] = (v[0] as number) - alpha;
    const vn = Math.hypot(...v);
    if (vn < 1e-300) continue;
    for (let i = 0; i < v.length; i++) v[i] = (v[i] as number) / vn;
    // h = P h, with P = I - 2 v vᵀ acting on rows k+1…n-1.
    for (let j = 0; j < n; j++) {
      let dot = 0;
      for (let i = 0; i < v.length; i++) dot += (v[i] as number) * ((h[k + 1 + i] as Vec)[j] as number);
      for (let i = 0; i < v.length; i++) (h[k + 1 + i] as Vec)[j] = ((h[k + 1 + i] as Vec)[j] as number) - 2 * (v[i] as number) * dot;
    }
    // h = h P, acting on columns k+1…n-1.
    for (let i = 0; i < n; i++) {
      const row = h[i] as Vec;
      let dot = 0;
      for (let j = 0; j < v.length; j++) dot += (row[k + 1 + j] as number) * (v[j] as number);
      for (let j = 0; j < v.length; j++) row[k + 1 + j] = (row[k + 1 + j] as number) - 2 * dot * (v[j] as number);
    }
    for (let i = k + 2; i < n; i++) (h[i] as Vec)[k] = 0;
  }
  return h;
}

/** QR decomposition by Gram-Schmidt with reorthogonalisation. */
export function qr(a: Mat): { q: Mat; r: Mat } {
  const n = a.length;
  const m = (a[0] ?? []).length;
  const q = zeros(n, m);
  const r = zeros(m, m);
  for (let j = 0; j < m; j++) {
    const v = a.map((row) => row[j] as number);
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < j; k++) {
        let dot = 0;
        for (let i = 0; i < n; i++) dot += ((q[i] as Vec)[k] as number) * (v[i] as number);
        (r[k] as Vec)[j] = ((r[k] as Vec)[j] as number) + dot;
        for (let i = 0; i < n; i++) v[i] = (v[i] as number) - dot * ((q[i] as Vec)[k] as number);
      }
    }
    const norm = Math.hypot(...v);
    (r[j] as Vec)[j] = norm;
    for (let i = 0; i < n; i++) (q[i] as Vec)[j] = norm > 1e-300 ? (v[i] as number) / norm : 0;
  }
  return { q, r };
}

/** Nelder-Mead minimisation. */
export function nelderMead(f: (x: Vec) => number, start: Vec, options: { step?: number; iterations?: number; tolerance?: number } = {}): { x: Vec; value: number; iterations: number } {
  const n = start.length;
  const step = options.step ?? 0.1;
  const maxIterations = options.iterations ?? 2000 * Math.max(1, n);
  const tolerance = options.tolerance ?? 1e-10;
  let simplex = [start, ...start.map((_, i) => start.map((x, j) => (i === j ? x + (x !== 0 ? step * Math.abs(x) : step) : x)))].map((x) => ({ x, v: f(x) }));
  let k = 0;
  for (; k < maxIterations; k++) {
    simplex.sort((a, b) => a.v - b.v);
    const best = simplex[0] as { x: Vec; v: number };
    const worst = simplex[n] as { x: Vec; v: number };
    if (Math.abs(worst.v - best.v) <= tolerance * (Math.abs(best.v) + tolerance)) break;
    const centroid = start.map((_, j) => mean(simplex.slice(0, n).map((p) => p.x[j] as number)));
    const along = (t: number) => centroid.map((c, j) => c + t * ((worst.x[j] as number) - c));
    const reflected = along(-1);
    const fr = f(reflected);
    if (fr < best.v) {
      const expanded = along(-2);
      const fe = f(expanded);
      simplex[n] = fe < fr ? { x: expanded, v: fe } : { x: reflected, v: fr };
    } else if (fr < (simplex[n - 1] as { v: number }).v) {
      simplex[n] = { x: reflected, v: fr };
    } else {
      const contracted = fr < worst.v ? along(-0.5) : along(0.5);
      const fc = f(contracted);
      if (fc < Math.min(fr, worst.v)) simplex[n] = { x: contracted, v: fc };
      else
        simplex = simplex
          .map((p, i) => (i === 0 ? p : { x: p.x.map((x, j) => (best.x[j] as number) + 0.5 * (x - (best.x[j] as number))), v: Number.NaN }))
          .map((p) => (Number.isNaN(p.v) ? { x: p.x, v: f(p.x) } : p));
    }
  }
  simplex.sort((a, b) => a.v - b.v);
  const best = simplex[0] as { x: Vec; v: number };
  return { x: best.x, value: best.v, iterations: k };
}

/** Levenberg-Marquardt least-squares fit of model(x, p) to (xs, ys); returns parameters and their standard errors. */
export function levenbergMarquardt(
  model: (x: number, p: Vec) => number,
  xs: readonly number[],
  ys: readonly number[],
  start: Vec,
  iterations = 200,
): { p: Vec; errors: Vec; residual: number; converged: boolean } {
  let p = [...start];
  let lambda = 1e-3;
  const residuals = (q: Vec) => xs.map((x, i) => (ys[i] as number) - model(x, q));
  let r = residuals(p);
  let cost = sum(r.map((e) => e * e));
  let converged = false;
  const jacobian = (q: Vec) =>
    xs.map((x) =>
      q.map((_, j) => {
        const h = 1e-6 * (Math.abs(q[j] as number) + 1e-6);
        const up = [...q];
        up[j] = (up[j] as number) + h;
        const down = [...q];
        down[j] = (down[j] as number) - h;
        return (model(x, up) - model(x, down)) / (2 * h);
      }),
    );
  for (let it = 0; it < iterations; it++) {
    const j = jacobian(p);
    const jt = transpose(j);
    const jtj = matmul(jt, j);
    const g = matvec(jt, r);
    let improved = false;
    for (let attempt = 0; attempt < 20; attempt++) {
      const damped = jtj.map((row, i) => row.map((x, k) => (i === k ? x * (1 + lambda) + 1e-12 : x)));
      let delta: Vec;
      try {
        delta = solve(damped, g);
      } catch {
        lambda *= 10;
        continue;
      }
      const trial = p.map((x, i) => x + (delta[i] as number));
      const tr = residuals(trial);
      const trialCost = sum(tr.map((e) => e * e));
      if (Number.isFinite(trialCost) && trialCost < cost) {
        const change = Math.abs(cost - trialCost) / (cost + 1e-300);
        p = trial;
        r = tr;
        cost = trialCost;
        lambda = Math.max(lambda / 10, 1e-12);
        improved = true;
        if (change < 1e-12) converged = true;
        break;
      }
      lambda *= 10;
    }
    if (!improved || converged) {
      converged = true;
      break;
    }
  }
  const dof = Math.max(1, xs.length - p.length);
  let errors: Vec = p.map(() => Number.NaN);
  try {
    const j = jacobian(p);
    const covariance = inverse(matmul(transpose(j), j));
    errors = covariance.map((row, i) => Math.sqrt(Math.abs((row[i] as number) * (cost / dof))));
  } catch {
    // leave NaN: the fit is underdetermined
  }
  return { p, errors, residual: cost, converged };
}

/** Classic fourth-order Runge-Kutta for y' = f(t, y). */
export function rk4(f: (t: number, y: Vec) => Vec, y0: Vec, t0: number, t1: number, steps: number): { t: Vec; y: Mat } {
  const h = (t1 - t0) / steps;
  const ts: Vec = [t0];
  const ys: Mat = [y0];
  let y = y0;
  let t = t0;
  for (let i = 0; i < steps; i++) {
    const k1 = f(t, y);
    const k2 = f(
      t + h / 2,
      y.map((v, j) => v + (h / 2) * (k1[j] as number)),
    );
    const k3 = f(
      t + h / 2,
      y.map((v, j) => v + (h / 2) * (k2[j] as number)),
    );
    const k4 = f(
      t + h,
      y.map((v, j) => v + h * (k3[j] as number)),
    );
    y = y.map((v, j) => v + (h / 6) * ((k1[j] as number) + 2 * (k2[j] as number) + 2 * (k3[j] as number) + (k4[j] as number)));
    t += h;
    ts.push(t);
    ys.push(y);
  }
  return { t: ts, y: ys };
}

/** In-place radix-2 FFT of a complex signal (length a power of two). */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (n & (n - 1)) throw new Error('The FFT length must be a power of two.');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / size;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let start = 0; start < n; start += size) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < size / 2; k++) {
        const a = start + k;
        const b = a + size / 2;
        const tr = (re[b] as number) * cr - (im[b] as number) * ci;
        const ti = (re[b] as number) * ci + (im[b] as number) * cr;
        re[b] = (re[a] as number) - tr;
        im[b] = (im[a] as number) - ti;
        re[a] = (re[a] as number) + tr;
        im[a] = (im[a] as number) + ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] = (re[i] as number) / n;
      im[i] = (im[i] as number) / n;
    }
  }
}

export type WindowName = 'rectangular' | 'hann' | 'hamming' | 'blackman' | 'flattop';

export function windowFunction(name: WindowName, n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = (2 * Math.PI * i) / Math.max(1, n - 1);
    w[i] =
      name === 'hann'
        ? 0.5 - 0.5 * Math.cos(x)
        : name === 'hamming'
          ? 0.54 - 0.46 * Math.cos(x)
          : name === 'blackman'
            ? 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x)
            : name === 'flattop'
              ? 0.21557895 - 0.41663158 * Math.cos(x) + 0.277263158 * Math.cos(2 * x) - 0.083578947 * Math.cos(3 * x) + 0.006947368 * Math.cos(4 * x)
              : 1;
  }
  return w;
}

export const nextPow2 = (n: number): number => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

/** One-sided amplitude spectrum of a real signal: frequencies and amplitudes (peak, in signal units). */
export function spectrum(signal: readonly number[], rate: number, window: WindowName = 'hann'): { f: Vec; amplitude: Vec } {
  const n = nextPow2(signal.length);
  const w = windowFunction(window, signal.length);
  let gain = 0;
  for (let i = 0; i < signal.length; i++) gain += w[i] as number;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const m = mean(signal);
  for (let i = 0; i < signal.length; i++) re[i] = ((signal[i] as number) - m) * (w[i] as number);
  fft(re, im);
  const f: Vec = [];
  const amplitude: Vec = [];
  for (let k = 0; k <= n / 2; k++) {
    f.push((k * rate) / n);
    amplitude.push(((k === 0 || k === n / 2 ? 1 : 2) * Math.hypot(re[k] as number, im[k] as number)) / gain);
  }
  return { f, amplitude };
}

/** A small, fast, seedable random generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A normally distributed sample (Box-Muller) from a uniform generator. */
export function normal(random: () => number, mu = 0, sigma = 1): number {
  const u = Math.max(random(), 1e-300);
  const v = random();
  return mu + sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** The standard normal cumulative distribution. */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - p : p;
}

/** Inverse of the standard normal cumulative distribution (Acklam's approximation). */
export function normalQuantile(p: number): number {
  if (p <= 0) return Number.NEGATIVE_INFINITY;
  if (p >= 1) return Number.POSITIVE_INFINITY;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  const [a0, a1, a2, a3, a4, a5] = a as [number, number, number, number, number, number];
  const [b0, b1, b2, b3, b4] = b as [number, number, number, number, number];
  const [c0, c1, c2, c3, c4, c5] = c as [number, number, number, number, number, number];
  const [d0, d1, d2, d3] = d as [number, number, number, number];
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c0 * q + c1) * q + c2) * q + c3) * q + c4) * q + c5) / ((((d0 * q + d1) * q + d2) * q + d3) * q + 1);
  }
  if (p > 1 - low) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c0 * q + c1) * q + c2) * q + c3) * q + c4) * q + c5) / ((((d0 * q + d1) * q + d2) * q + d3) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((a0 * r + a1) * r + a2) * r + a3) * r + a4) * r + a5) * q) / (((((b0 * r + b1) * r + b2) * r + b3) * r + b4) * r + 1);
}

/** Finds a root of f in [a, b] by Brent's method. */
export function brent(f: (x: number) => number, a: number, b: number, tolerance = 1e-12, iterations = 200): number {
  let fa = f(a);
  let fb = f(b);
  if (fa * fb > 0) throw new Error('The function has the same sign at both ends of the interval.');
  if (Math.abs(fa) < Math.abs(fb)) {
    [a, b] = [b, a];
    [fa, fb] = [fb, fa];
  }
  let c = a;
  let fc = fa;
  let d = b - a;
  let mflag = true;
  for (let i = 0; i < iterations; i++) {
    if (fb === 0 || Math.abs(b - a) < tolerance) return b;
    let s: number;
    if (fa !== fc && fb !== fc) {
      s = (a * fb * fc) / ((fa - fb) * (fa - fc)) + (b * fa * fc) / ((fb - fa) * (fb - fc)) + (c * fa * fb) / ((fc - fa) * (fc - fb));
    } else {
      s = b - (fb * (b - a)) / (fb - fa);
    }
    const between = (s - (3 * a + b) / 4) * (s - b) < 0;
    if (!between || (mflag && Math.abs(s - b) >= Math.abs(b - c) / 2) || (!mflag && Math.abs(s - b) >= Math.abs(c - d) / 2)) {
      s = (a + b) / 2;
      mflag = true;
    } else {
      mflag = false;
    }
    const fs = f(s);
    d = c;
    c = b;
    fc = fb;
    if (fa * fs < 0) {
      b = s;
      fb = fs;
    } else {
      a = s;
      fa = fs;
    }
    if (Math.abs(fa) < Math.abs(fb)) {
      [a, b] = [b, a];
      [fa, fb] = [fb, fa];
    }
  }
  return b;
}

/** Complex numbers as [re, im]. */
export type Complex = readonly [number, number];
export const cAdd = (a: Complex, b: Complex): Complex => [a[0] + b[0], a[1] + b[1]];
export const cSub = (a: Complex, b: Complex): Complex => [a[0] - b[0], a[1] - b[1]];
export const cMul = (a: Complex, b: Complex): Complex => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
export function cDiv(a: Complex, b: Complex): Complex {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
}
export const cAbs = (a: Complex): number => Math.hypot(a[0], a[1]);
export const cArg = (a: Complex): number => Math.atan2(a[1], a[0]);

/** Value of a real polynomial (coefficients highest power first) at a complex point. */
export function polyAt(coefficients: readonly number[], s: Complex): Complex {
  let value: Complex = [0, 0];
  for (const c of coefficients) value = cAdd(cMul(value, s), [c, 0]);
  return value;
}

/** Roots of a real polynomial (highest power first) by the Durand-Kerner method. */
export function polyRoots(coefficients: readonly number[]): Complex[] {
  let c = [...coefficients];
  while (c.length > 1 && Math.abs(c[0] as number) < 1e-300) c = c.slice(1);
  const n = c.length - 1;
  if (n < 1) return [];
  const lead = c[0] as number;
  const monic = c.map((x) => x / lead);
  let roots: Complex[] = Array.from({ length: n }, (_, k) => {
    const angle = (2 * Math.PI * k) / n + 0.4;
    return [0.9 * Math.cos(angle), 0.9 * Math.sin(angle)] as Complex;
  });
  const radius = 1 + Math.max(...monic.slice(1).map(Math.abs));
  roots = roots.map(([re, im]) => [re * radius, im * radius] as Complex);
  for (let it = 0; it < 500; it++) {
    let change = 0;
    roots = roots.map((r, i) => {
      let denominator: Complex = [1, 0];
      roots.forEach((other, j) => {
        if (i !== j) denominator = cMul(denominator, cSub(r, other));
      });
      const step = cDiv(polyAt(monic, r), denominator);
      change = Math.max(change, cAbs(step));
      return cSub(r, step);
    });
    if (change < 1e-14) break;
  }
  return roots.map(([re, im]) => [Math.abs(re) < 1e-12 ? 0 : re, Math.abs(im) < 1e-10 ? 0 : im] as Complex);
}

/** Parses "1, 2 3;4" or lines of numbers into a flat list. */
export const numbers = (text: string): number[] =>
  text
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map(Number)
    .filter((x) => Number.isFinite(x));

/** Parses rows of numbers (lines; values split by commas, tabs or spaces). Rows with text are skipped. */
export function numberRows(text: string): number[][] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(/[\s,;\t]+/).map(Number))
    .filter((row) => row.length > 0 && row.every((x) => Number.isFinite(x)));
}

/** "1.23e-4" style formatting with sensible significant digits. */
export function fmt(value: number, digits = 4): string {
  if (!Number.isFinite(value)) return value > 0 ? '∞' : value < 0 ? '−∞' : '—';
  if (value === 0) return '0';
  const a = Math.abs(value);
  if (a >= 1e6 || a < 1e-3) return value.toExponential(Math.max(0, digits - 1)).replace('e+', 'e');
  return String(Number(value.toPrecision(digits)));
}
