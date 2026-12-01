import { compileFn } from '../../lib/eng/expr';
import { brent, fmt, numberRows, solve } from '../../lib/eng/num';
import { COLORS, xyPlot } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

type F = (x: number) => number;

export function bisection(f: F, a: number, b: number, tol: number, max = 200): { x: number; steps: [number, number][] } {
  let fa = f(a);
  if (fa * f(b) > 0) throw new ToolError('f(a) and f(b) have the same sign, so the interval may not contain a root.');
  const steps: [number, number][] = [];
  let m = a;
  for (let i = 0; i < max; i++) {
    m = (a + b) / 2;
    const fm = f(m);
    steps.push([m, fm]);
    if (Math.abs(fm) === 0 || (b - a) / 2 < tol) break;
    if (fa * fm < 0) b = m;
    else {
      a = m;
      fa = fm;
    }
  }
  return { x: m, steps };
}

export function newton(f: F, x0: number, tol: number, max = 100): { x: number; steps: [number, number][] } {
  let x = x0;
  const steps: [number, number][] = [];
  for (let i = 0; i < max; i++) {
    const fx = f(x);
    steps.push([x, fx]);
    const h = 1e-6 * Math.max(1, Math.abs(x));
    const d = (f(x + h) - f(x - h)) / (2 * h);
    if (!Number.isFinite(d) || d === 0) throw new ToolError(`Newton's method stopped: the derivative is zero near x = ${fmt(x)}.`);
    const next = x - fx / d;
    if (Math.abs(next - x) < tol) {
      steps.push([next, f(next)]);
      return { x: next, steps };
    }
    x = next;
  }
  return { x, steps };
}

export function secant(f: F, a: number, b: number, tol: number, max = 100): { x: number; steps: [number, number][] } {
  let x0 = a;
  let x1 = b;
  const steps: [number, number][] = [];
  for (let i = 0; i < max; i++) {
    const f0 = f(x0);
    const f1 = f(x1);
    steps.push([x1, f1]);
    if (f1 === f0) break;
    const x2 = x1 - (f1 * (x1 - x0)) / (f1 - f0);
    if (Math.abs(x2 - x1) < tol) {
      steps.push([x2, f(x2)]);
      return { x: x2, steps };
    }
    x0 = x1;
    x1 = x2;
  }
  return { x: x1, steps };
}

const GL5: [number, number][] = [
  [0, 0.5688888888888889],
  [-0.5384693101056831, 0.47862867049936647],
  [0.5384693101056831, 0.47862867049936647],
  [-0.906179845938664, 0.23692688505618908],
  [0.906179845938664, 0.23692688505618908],
];

export function integrate(f: F, a: number, b: number, n: number): { name: string; value: number; evaluations: number }[] {
  const h = (b - a) / n;
  let trap = (f(a) + f(b)) / 2;
  for (let i = 1; i < n; i++) trap += f(a + i * h);
  trap *= h;
  const m = n % 2 === 0 ? n : n + 1;
  const hs = (b - a) / m;
  let simpson = f(a) + f(b);
  for (let i = 1; i < m; i++) simpson += (i % 2 ? 4 : 2) * f(a + i * hs);
  simpson *= hs / 3;
  let gauss = 0;
  for (let i = 0; i < n; i++) {
    const lo = a + i * h;
    for (const [x, w] of GL5) gauss += w * f(lo + (h * (x + 1)) / 2) * (h / 2);
  }
  // Romberg
  const R: number[][] = [];
  let rombergEvals = 2;
  R[0] = [((b - a) / 2) * (f(a) + f(b))];
  for (let k = 1; k <= 12; k++) {
    const pts = 2 ** (k - 1);
    const hk = (b - a) / 2 ** k;
    let s = 0;
    for (let i = 1; i <= pts; i++) s += f(a + (2 * i - 1) * hk);
    rombergEvals += pts;
    const row = [0.5 * (R[k - 1]?.[0] ?? 0) + hk * s];
    for (let j = 1; j <= k; j++) row[j] = (row[j - 1] ?? 0) + ((row[j - 1] ?? 0) - (R[k - 1]?.[j - 1] ?? 0)) / (4 ** j - 1);
    R[k] = row;
    if (k > 4 && Math.abs((row[k] ?? 0) - (R[k - 1]?.[k - 1] ?? 0)) < 1e-13 * Math.max(1, Math.abs(row[k] ?? 0))) break;
  }
  const last = R[R.length - 1] ?? [0];
  let adaptiveEvals = 0;
  const g = (x: number): number => {
    adaptiveEvals++;
    return f(x);
  };
  const simp = (lo: number, hi: number, flo: number, fm: number, fhi: number): number => ((hi - lo) / 6) * (flo + 4 * fm + fhi);
  const adapt = (lo: number, hi: number, flo: number, fm: number, fhi: number, whole: number, tol: number, depth: number): number => {
    const mid = (lo + hi) / 2;
    const lm = (lo + mid) / 2;
    const rm = (mid + hi) / 2;
    const flm = g(lm);
    const frm = g(rm);
    const left = simp(lo, mid, flo, flm, fm);
    const right = simp(mid, hi, fm, frm, fhi);
    if (depth > 40 || Math.abs(left + right - whole) <= 15 * tol) return left + right + (left + right - whole) / 15;
    return adapt(lo, mid, flo, flm, fm, left, tol / 2, depth + 1) + adapt(mid, hi, fm, frm, fhi, right, tol / 2, depth + 1);
  };
  const fa = g(a);
  const fb = g(b);
  const fm = g((a + b) / 2);
  const adaptive = adapt(a, b, fa, fm, fb, simp(a, b, fa, fm, fb), 1e-12, 0);
  return [
    { name: `Trapezoid (${n} panels)`, value: trap, evaluations: n + 1 },
    { name: `Simpson (${m} panels)`, value: simpson, evaluations: m + 1 },
    { name: `Gauss–Legendre, 5 points × ${n}`, value: gauss, evaluations: 5 * n },
    { name: 'Romberg', value: last[last.length - 1] ?? 0, evaluations: rombergEvals },
    { name: 'Adaptive Simpson', value: adaptive, evaluations: adaptiveEvals },
  ];
}

/** Natural cubic spline through (x, y) sorted by x. */
export function spline(xs: number[], ys: number[]): F {
  const n = xs.length;
  if (n < 3) return (x) => lagrange(xs, ys)(x);
  const h = xs.slice(1).map((x, i) => x - (xs[i] ?? 0));
  const A: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const r = new Array<number>(n).fill(0);
  (A[0] as number[])[0] = 1;
  (A[n - 1] as number[])[n - 1] = 1;
  for (let i = 1; i < n - 1; i++) {
    const row = A[i] as number[];
    row[i - 1] = h[i - 1] ?? 0;
    row[i] = 2 * ((h[i - 1] ?? 0) + (h[i] ?? 0));
    row[i + 1] = h[i] ?? 0;
    r[i] = 3 * (((ys[i + 1] ?? 0) - (ys[i] ?? 0)) / (h[i] ?? 1) - ((ys[i] ?? 0) - (ys[i - 1] ?? 0)) / (h[i - 1] ?? 1));
  }
  const c = solve(A, r);
  return (x) => {
    let i = 0;
    while (i < n - 2 && x > (xs[i + 1] ?? 0)) i++;
    const hi = h[i] ?? 1;
    const dx = x - (xs[i] ?? 0);
    const ci = c[i] ?? 0;
    const cj = c[i + 1] ?? 0;
    const b = ((ys[i + 1] ?? 0) - (ys[i] ?? 0)) / hi - (hi * (2 * ci + cj)) / 3;
    const d = (cj - ci) / (3 * hi);
    return (ys[i] ?? 0) + b * dx + ci * dx * dx + d * dx * dx * dx;
  };
}

export function lagrange(xs: number[], ys: number[]): F {
  return (x) => xs.reduce((s, xi, i) => s + (ys[i] ?? 0) * xs.reduce((p, xj, j) => (j === i ? p : (p * (x - xj)) / (xi - xj)), 1), 0);
}

export default defineTextTool({
  input: { label: 'Data points for interpolation (x y per line)', sample: '0 0\n1 0.8415\n2 0.9093\n3 0.1411\n4 -0.7568\n5 -0.9589' },
  output: { label: 'Results' },
  options: [
    {
      key: 'task',
      label: 'Task',
      type: 'select',
      choices: [
        { value: 'root', label: 'Find a root of f(x) = 0' },
        { value: 'integral', label: 'Integrate f(x) from a to b' },
        { value: 'derivative', label: 'Differentiate f at x₀' },
        { value: 'interpolate', label: 'Interpolate the data points' },
        { value: 'ode', label: "Solve y' = f(t, y)" },
      ],
      default: 'root',
    },
    { key: 'f', label: 'f(x) (or f(t, y))', type: 'text', default: 'x^3 - 2*x - 5', mono: true, wide: true },
    { key: 'a', label: 'a (start)', type: 'number', default: 2, step: 0.1 },
    { key: 'b', label: 'b (end)', type: 'number', default: 3, step: 0.1 },
    { key: 'n', label: 'Steps or panels', type: 'number', default: 20, min: 1, max: 100000, step: 1 },
    { key: 'tol', label: 'Tolerance', type: 'number', default: 1e-10, min: 1e-15, max: 1, step: 1e-10 },
    { key: 'y0', label: "y(a) for y'", type: 'number', default: 1, step: 0.1, showIf: (v) => v.task === 'ode' },
  ],
  runOnEmpty: true,
  async run(input, o) {
    const fields: Field[] = [];
    const lines: string[] = [];
    if (o.task === 'ode') {
      const f = await compileFn(o.f, ['t', 'y']);
      const h = (o.b - o.a) / o.n;
      const euler: [number, number][] = [[o.a, o.y0]];
      const heun: [number, number][] = [[o.a, o.y0]];
      const rk: [number, number][] = [[o.a, o.y0]];
      for (let i = 0; i < o.n; i++) {
        const t = o.a + i * h;
        const [, ye] = euler[i] ?? [0, 0];
        euler.push([t + h, ye + h * f(t, ye)]);
        const [, yh] = heun[i] ?? [0, 0];
        const k1h = f(t, yh);
        heun.push([t + h, yh + (h / 2) * (k1h + f(t + h, yh + h * k1h))]);
        const [, y] = rk[i] ?? [0, 0];
        const k1 = f(t, y);
        const k2 = f(t + h / 2, y + (h / 2) * k1);
        const k3 = f(t + h / 2, y + (h / 2) * k2);
        const k4 = f(t + h, y + h * k3);
        rk.push([t + h, y + (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4)]);
      }
      lines.push('t,Euler,Heun,RK4', ...rk.map(([t, y], i) => `${fmt(t, 6)},${fmt(euler[i]?.[1] ?? 0, 8)},${fmt(heun[i]?.[1] ?? 0, 8)},${fmt(y, 8)}`));
      fields.push(
        { label: 'y(b) by RK4', value: fmt(rk[rk.length - 1]?.[1] ?? 0, 10) },
        { label: 'Euler − RK4 at b', value: fmt((euler[euler.length - 1]?.[1] ?? 0) - (rk[rk.length - 1]?.[1] ?? 0), 4) },
      );
      return {
        output: lines.join('\n'),
        fields,
        preview: {
          kind: 'svg',
          svg: xyPlot(
            [
              { name: 'Euler', points: euler, color: COLORS[1] },
              { name: 'Heun', points: heun, color: COLORS[2] },
              { name: 'RK4', points: rk, color: COLORS[0] },
            ],
            { title: `y' = ${o.f}`, xLabel: 't', yLabel: 'y' },
          ),
        },
      };
    }
    if (o.task === 'interpolate') {
      const rows = numberRows(input)
        .filter((r) => r.length >= 2)
        .sort((p, q) => (p[0] ?? 0) - (q[0] ?? 0));
      if (rows.length < 2) throw new ToolError('Give at least two points as "x y" lines.');
      const xs = rows.map((r) => r[0] ?? 0);
      const ys = rows.map((r) => r[1] ?? 0);
      const s = spline(xs, ys);
      const l = lagrange(xs, ys);
      const lo = xs[0] ?? 0;
      const hi = xs[xs.length - 1] ?? 1;
      const grid = Array.from({ length: 201 }, (_, i) => lo + ((hi - lo) * i) / 200);
      const query = [o.a, o.b].filter((x) => x >= lo && x <= hi);
      lines.push('x,linear,cubic spline,polynomial (Lagrange)');
      const linear = (x: number): number => {
        let i = 0;
        while (i < xs.length - 2 && x > (xs[i + 1] ?? 0)) i++;
        const x0 = xs[i] ?? 0;
        const x1 = xs[i + 1] ?? 1;
        return (ys[i] ?? 0) + (((ys[i + 1] ?? 0) - (ys[i] ?? 0)) * (x - x0)) / (x1 - x0);
      };
      for (const x of query) lines.push(`${fmt(x, 6)},${fmt(linear(x), 8)},${fmt(s(x), 8)},${fmt(l(x), 8)}`);
      if (query.length === 0) lines.push(`(set a or b inside ${fmt(lo)}…${fmt(hi)} to evaluate there)`);
      fields.push({ label: 'Points', value: String(xs.length) }, { label: 'Polynomial degree', value: String(xs.length - 1) });
      const warnings = xs.length > 8 ? ['A single polynomial through many points oscillates near the ends (Runge’s phenomenon); prefer the spline.'] : [];
      return {
        output: lines.join('\n'),
        fields,
        warnings,
        preview: {
          kind: 'svg',
          svg: xyPlot(
            [
              { name: 'data', points: rows.map((r) => [r[0] ?? 0, r[1] ?? 0] as [number, number]), scatter: true, color: COLORS[3] },
              { name: 'cubic spline', points: grid.map((x) => [x, s(x)] as [number, number]), color: COLORS[0] },
              { name: 'polynomial', points: grid.map((x) => [x, l(x)] as [number, number]), color: COLORS[1], dash: true },
            ],
            { title: 'Interpolation', xLabel: 'x', yLabel: 'y' },
          ),
        },
      };
    }
    const f = await compileFn(o.f, ['x']);
    const curve = (lo: number, hi: number): [number, number][] =>
      Array.from({ length: 301 }, (_, i) => lo + ((hi - lo) * i) / 300)
        .map((x) => [x, f(x)] as [number, number])
        .filter(([, y]) => Number.isFinite(y));
    if (o.task === 'root') {
      const results: [string, number, number][] = [];
      const warnings: string[] = [];
      for (const [name, method] of [
        ['Bisection', () => bisection(f, o.a, o.b, o.tol)],
        ['Newton', () => newton(f, (o.a + o.b) / 2, o.tol)],
        ['Secant', () => secant(f, o.a, o.b, o.tol)],
      ] as const) {
        try {
          const r = method();
          results.push([name, r.x, r.steps.length]);
          lines.push(`${name}:`, ...r.steps.slice(0, 60).map(([x, fx], i) => `  ${String(i + 1).padStart(3)}  x = ${x.toPrecision(15)}  f(x) = ${fx.toExponential(3)}`), '');
        } catch (error) {
          warnings.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      try {
        const x = brent(f, o.a, o.b, o.tol);
        results.push(['Brent', x, 0]);
      } catch {
        // Brent needs a sign change, like bisection.
      }
      for (const [name, x, steps] of results) fields.push({ label: name, value: `${x.toPrecision(12)}${steps ? ` (${steps} steps)` : ''}` });
      return {
        output: lines.join('\n'),
        fields,
        warnings,
        preview: {
          kind: 'svg',
          svg: xyPlot([{ name: 'f(x)', points: curve(o.a - (o.b - o.a) * 0.2, o.b + (o.b - o.a) * 0.2), color: COLORS[0] }], {
            title: `f(x) = ${o.f}`,
            xLabel: 'x',
            yLabel: 'f(x)',
            hlines: [{ y: 0 }],
            vlines: results.slice(0, 1).map(([, x]) => ({ x, label: 'root' })),
          }),
        },
      };
    }
    if (o.task === 'integral') {
      const results = integrate(f, o.a, o.b, Math.max(1, Math.round(o.n)));
      const best = results.find((r) => r.name === 'Adaptive Simpson')?.value ?? 0;
      lines.push(
        'method,value,difference from adaptive Simpson,function evaluations',
        ...results.map((r) => `${r.name},${r.value.toPrecision(15)},${(r.value - best).toExponential(2)},${r.evaluations}`),
      );
      fields.push({ label: '∫ f(x) dx', value: best.toPrecision(14) });
      return {
        output: lines.join('\n'),
        fields,
        preview: {
          kind: 'svg',
          svg: xyPlot([{ name: 'f(x)', points: curve(o.a, o.b), color: COLORS[0], area: true }], {
            title: `∫ ${o.f} dx from ${fmt(o.a)} to ${fmt(o.b)}`,
            xLabel: 'x',
            yLabel: 'f(x)',
            includeZero: true,
          }),
        },
      };
    }
    const x0 = o.a;
    lines.push('h,forward,backward,central,Richardson (central)');
    let best = 0;
    for (let k = 1; k <= 8; k++) {
      const h = 10 ** -k;
      const fwd = (f(x0 + h) - f(x0)) / h;
      const bwd = (f(x0) - f(x0 - h)) / h;
      const cen = (f(x0 + h) - f(x0 - h)) / (2 * h);
      const cen2 = (f(x0 + 2 * h) - f(x0 - 2 * h)) / (4 * h);
      const rich = (4 * cen - cen2) / 3;
      if (k === 3) best = rich;
      lines.push(`1e-${k},${fwd.toPrecision(12)},${bwd.toPrecision(12)},${cen.toPrecision(12)},${rich.toPrecision(14)}`);
    }
    const second = (f(x0 + 1e-4) - 2 * f(x0) + f(x0 - 1e-4)) / 1e-8;
    fields.push({ label: "f'(x₀)", value: best.toPrecision(12) }, { label: "f''(x₀)", value: second.toPrecision(8) });
    return {
      output: lines.join('\n'),
      fields,
      warnings: ['Very small steps lose digits to rounding; the best estimates usually sit around h = 1e-3 to 1e-5.'],
      preview: {
        kind: 'svg',
        svg: xyPlot(
          [
            { name: 'f(x)', points: curve(x0 - 2, x0 + 2), color: COLORS[0] },
            {
              name: 'tangent',
              points: [
                [x0 - 2, f(x0) - 2 * best],
                [x0 + 2, f(x0) + 2 * best],
              ],
              color: COLORS[1],
              dash: true,
            },
          ],
          { title: 'Tangent at x₀', xLabel: 'x', yLabel: 'f(x)' },
        ),
      },
    };
  },
});
