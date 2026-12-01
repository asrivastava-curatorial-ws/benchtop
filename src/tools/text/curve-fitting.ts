import { mathjs } from '../../lib/eng/expr';
import { fmt, leastSquares, levenbergMarquardt, numberRows } from '../../lib/eng/num';
import { COLORS, stackFigures, xyPlot } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# time (min)  temperature (°C) of a cooling cup of tea
0 92.1
2 83.5
4 76.2
6 70.4
8 65.1
10 61.0
14 54.3
18 49.6
24 44.8
30 41.6
40 38.2`;

interface Model {
  readonly name: string;
  readonly params: string[];
  readonly f: (x: number, p: number[]) => number;
  readonly start: (xs: number[], ys: number[]) => number[];
  readonly text: (p: number[]) => string;
}

const span = (v: number[]): number => Math.max(...v) - Math.min(...v) || 1;

export const MODELS: Record<string, Model> = {
  linear: { name: 'Straight line', params: ['a', 'b'], f: (x, p) => (p[0] ?? 0) + (p[1] ?? 0) * x, start: () => [0, 1], text: (p) => `y = ${fmt(p[0] ?? 0)} + ${fmt(p[1] ?? 0)}·x` },
  quadratic: {
    name: 'Quadratic',
    params: ['a', 'b', 'c'],
    f: (x, p) => (p[0] ?? 0) + (p[1] ?? 0) * x + (p[2] ?? 0) * x * x,
    start: () => [0, 1, 0],
    text: (p) => `y = ${fmt(p[0] ?? 0)} + ${fmt(p[1] ?? 0)}·x + ${fmt(p[2] ?? 0)}·x²`,
  },
  cubic: {
    name: 'Cubic',
    params: ['a', 'b', 'c', 'd'],
    f: (x, p) => (p[0] ?? 0) + (p[1] ?? 0) * x + (p[2] ?? 0) * x * x + (p[3] ?? 0) * x ** 3,
    start: () => [0, 1, 0, 0],
    text: (p) => `y = ${fmt(p[0] ?? 0)} + ${fmt(p[1] ?? 0)}·x + ${fmt(p[2] ?? 0)}·x² + ${fmt(p[3] ?? 0)}·x³`,
  },
  exponential: {
    name: 'Exponential with offset',
    params: ['a', 'b', 'c'],
    f: (x, p) => (p[0] ?? 0) * Math.exp((p[1] ?? 0) * x) + (p[2] ?? 0),
    start: (xs, ys) => [(ys[0] ?? 1) - (ys[ys.length - 1] ?? 0), ((ys[ys.length - 1] ?? 0) < (ys[0] ?? 0) ? -1 : 1) / span(xs), ys[ys.length - 1] ?? 0],
    text: (p) => `y = ${fmt(p[0] ?? 0)}·e^(${fmt(p[1] ?? 0)}·x) + ${fmt(p[2] ?? 0)}`,
  },
  power: { name: 'Power law', params: ['a', 'b'], f: (x, p) => (p[0] ?? 0) * x ** (p[1] ?? 0), start: () => [1, 1], text: (p) => `y = ${fmt(p[0] ?? 0)}·x^${fmt(p[1] ?? 0)}` },
  log: { name: 'Logarithmic', params: ['a', 'b'], f: (x, p) => (p[0] ?? 0) + (p[1] ?? 0) * Math.log(x), start: () => [0, 1], text: (p) => `y = ${fmt(p[0] ?? 0)} + ${fmt(p[1] ?? 0)}·ln x` },
  logistic: {
    name: 'Logistic (S-curve)',
    params: ['L', 'k', 'x0'],
    f: (x, p) => (p[0] ?? 1) / (1 + Math.exp(-(p[1] ?? 1) * (x - (p[2] ?? 0)))),
    start: (xs, ys) => [Math.max(...ys) * 1.05, 4 / span(xs), (Math.min(...xs) + Math.max(...xs)) / 2],
    text: (p) => `y = ${fmt(p[0] ?? 0)} / (1 + e^(−${fmt(p[1] ?? 0)}·(x − ${fmt(p[2] ?? 0)})))`,
  },
  gaussian: {
    name: 'Gaussian peak',
    params: ['a', 'mu', 'sigma'],
    f: (x, p) => (p[0] ?? 1) * Math.exp(-((x - (p[1] ?? 0)) ** 2) / (2 * (p[2] ?? 1) ** 2)),
    start: (xs, ys) => [Math.max(...ys), xs[ys.indexOf(Math.max(...ys))] ?? 0, span(xs) / 6],
    text: (p) => `y = ${fmt(p[0] ?? 0)}·e^(−(x − ${fmt(p[1] ?? 0)})² / (2·${fmt(p[2] ?? 0)}²))`,
  },
  sine: {
    name: 'Sine wave',
    params: ['A', 'w', 'phi', 'c'],
    f: (x, p) => (p[0] ?? 1) * Math.sin((p[1] ?? 1) * x + (p[2] ?? 0)) + (p[3] ?? 0),
    start: (xs, ys) => [span(ys) / 2, (2 * Math.PI) / span(xs), 0, ys.reduce((a, b) => a + b, 0) / ys.length],
    text: (p) => `y = ${fmt(p[0] ?? 0)}·sin(${fmt(p[1] ?? 0)}·x + ${fmt(p[2] ?? 0)}) + ${fmt(p[3] ?? 0)}`,
  },
  saturation: {
    name: 'Saturation (Michaelis–Menten)',
    params: ['Vmax', 'K'],
    f: (x, p) => ((p[0] ?? 1) * x) / ((p[1] ?? 1) + x),
    start: (xs, ys) => [Math.max(...ys), (Math.min(...xs) + Math.max(...xs)) / 2],
    text: (p) => `y = ${fmt(p[0] ?? 0)}·x / (${fmt(p[1] ?? 0)} + x)`,
  },
};

export interface FitResult {
  readonly model: Model;
  readonly p: number[];
  readonly errors: number[];
  readonly r2: number;
  readonly rmse: number;
  readonly aic: number;
  readonly converged: boolean;
}

export function fitModel(model: Model, xs: number[], ys: number[], start?: number[]): FitResult {
  const n = xs.length;
  let p: number[];
  let errors: number[];
  let converged = true;
  if (['linear', 'quadratic', 'cubic'].includes(Object.keys(MODELS).find((k) => MODELS[k] === model) ?? '')) {
    const degree = model.params.length - 1;
    const A = xs.map((x) => Array.from({ length: degree + 1 }, (_, j) => x ** j));
    p = leastSquares(A, ys);
    const res = ys.map((y, i) => y - model.f(xs[i] ?? 0, p));
    const s2 = res.reduce((s, r) => s + r * r, 0) / Math.max(1, n - p.length);
    const AtA = A[0]?.map((_, a) => A[0]?.map((__, b) => A.reduce((s, row) => s + (row[a] ?? 0) * (row[b] ?? 0), 0)) ?? []) ?? [];
    const inv = invert(AtA);
    errors = p.map((_, j) => Math.sqrt(Math.max(0, s2 * (inv[j]?.[j] ?? 0))));
  } else {
    const r = levenbergMarquardt(model.f, xs, ys, start ?? model.start(xs, ys), 500);
    p = r.p;
    errors = r.errors;
    converged = r.converged;
  }
  const res = ys.map((y, i) => y - model.f(xs[i] ?? 0, p));
  const ssr = res.reduce((s, r) => s + r * r, 0);
  const my = ys.reduce((a, b) => a + b, 0) / n;
  const sst = ys.reduce((s, y) => s + (y - my) ** 2, 0);
  const k = p.length;
  return { model, p, errors, r2: 1 - ssr / (sst || 1), rmse: Math.sqrt(ssr / n), aic: n * Math.log(ssr / n || 1e-300) + 2 * k + (n - k - 1 > 0 ? (2 * k * (k + 1)) / (n - k - 1) : 0), converged };
}

function invert(a: number[][]): number[][] {
  const n = a.length;
  const m = a.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(m[i]?.[c] ?? 0) > Math.abs(m[p]?.[c] ?? 0)) p = i;
    [m[c], m[p]] = [m[p] as number[], m[c] as number[]];
    const pv = m[c]?.[c] ?? 1;
    if (Math.abs(pv) < 1e-300) continue;
    (m[c] as number[]).forEach((v, j) => {
      (m[c] as number[])[j] = v / pv;
    });
    for (let i = 0; i < n; i++) {
      if (i === c) continue;
      const f = m[i]?.[c] ?? 0;
      (m[i] as number[]).forEach((v, j) => {
        (m[i] as number[])[j] = v - f * (m[c]?.[j] ?? 0);
      });
    }
  }
  return m.map((row) => row.slice(n));
}

export default defineTextTool({
  input: { label: 'Data: x y per line', sample: SAMPLE },
  output: { label: 'Fit' },
  options: [
    {
      key: 'model',
      label: 'Model',
      type: 'select',
      choices: [{ value: 'compare', label: 'Compare every built-in model' }, ...Object.entries(MODELS).map(([value, m]) => ({ value, label: m.name })), { value: 'custom', label: 'My own formula' }],
      default: 'compare',
    },
    { key: 'formula', label: 'Formula in x (other letters become parameters)', type: 'text', default: 'a * exp(-b * x) + c', mono: true, wide: true, showIf: (v) => v.model === 'custom' },
    { key: 'start', label: 'Start values', type: 'text', default: 'a=50, b=0.1, c=20', mono: true, showIf: (v) => v.model === 'custom' },
  ],
  async run(input, o) {
    const rows = numberRows(input.replace(/#[^\n]*/g, '')).filter((r) => r.length >= 2);
    if (rows.length < 3) throw new ToolError('Give at least three "x y" points.');
    const xs = rows.map((r) => r[0] ?? 0);
    const ys = rows.map((r) => r[1] ?? 0);
    let results: FitResult[];
    if (o.model === 'custom') {
      const m = await mathjs();
      const node = m.parse(o.formula);
      const params = [...new Set(node.filter((n) => n.type === 'SymbolNode').map((n) => (n as unknown as { name: string }).name))].filter(
        (name) => name !== 'x' && !['pi', 'e', 'exp', 'sin', 'cos', 'tan', 'log', 'sqrt', 'abs', 'tanh', 'log10'].includes(name),
      );
      if (params.length === 0) throw new ToolError('The formula has no parameters to fit.');
      const code = node.compile();
      const starts = new Map(
        o.start
          .split(',')
          .map((s) => s.split('=').map((t) => t.trim()) as [string, string])
          .filter(([k, v]) => k && v !== undefined)
          .map(([k, v]) => [k, Number(v)]),
      );
      const model: Model = {
        name: 'Your formula',
        params,
        f: (x, p) => {
          const scope: Record<string, number> = { x };
          params.forEach((name, i) => {
            scope[name] = p[i] ?? 0;
          });
          return Number(code.evaluate(scope));
        },
        start: () => params.map((name) => starts.get(name) ?? 1),
        text: (p) => `${o.formula}  with ${params.map((name, i) => `${name} = ${fmt(p[i] ?? 0)}`).join(', ')}`,
      };
      results = [fitModel(model, xs, ys)];
    } else if (o.model === 'compare') {
      results = Object.values(MODELS)
        .filter((m) => !(m === MODELS.power || m === MODELS.log) || xs.every((x) => x > 0))
        .map((m) => {
          try {
            return fitModel(m, xs, ys);
          } catch {
            return null;
          }
        })
        .filter((r): r is FitResult => r !== null && Number.isFinite(r.rmse) && r.p.every(Number.isFinite))
        .sort((a, b) => a.aic - b.aic);
    } else {
      const m = MODELS[o.model];
      if (!m) throw new ToolError('Unknown model.');
      results = [fitModel(m, xs, ys)];
    }
    const best = results[0];
    if (!best) throw new ToolError('No model could be fitted.');
    const lines: string[] = [];
    if (results.length > 1) {
      lines.push('model,R²,RMSE,AICc (lower is better)', ...results.map((r) => `${r.model.name},${fmt(r.r2, 6)},${fmt(r.rmse, 5)},${fmt(r.aic, 5)}`), '');
    }
    lines.push(
      `Best: ${best.model.text(best.p)}`,
      '',
      'parameter,value,standard error',
      ...best.model.params.map((name, i) => `${name},${fmt(best.p[i] ?? 0, 8)},${fmt(best.errors[i] ?? 0, 4)}`),
      '',
      'x,y,fit,residual',
      ...xs.map((x, i) => `${x},${ys[i]},${fmt(best.model.f(x, best.p), 6)},${fmt((ys[i] ?? 0) - best.model.f(x, best.p), 4)}`),
    );
    const fields: Field[] = [
      { label: 'Model', value: best.model.name },
      { label: 'R²', value: fmt(best.r2, 6) },
      { label: 'RMSE', value: fmt(best.rmse, 5) },
      { label: 'Points', value: String(xs.length) },
    ];
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    const grid = Array.from({ length: 200 }, (_, i) => lo + ((hi - lo) * i) / 199);
    const svg = stackFigures([
      xyPlot(
        [
          { name: 'data', points: xs.map((x, i) => [x, ys[i] ?? 0] as [number, number]), scatter: true, color: COLORS[3] },
          ...results
            .slice(0, 3)
            .map((r, k) => ({ name: r.model.name, points: grid.map((x) => [x, r.model.f(x, r.p)] as [number, number]).filter(([, y]) => Number.isFinite(y)), color: COLORS[k], dash: k > 0 })),
        ],
        { title: 'Data and fitted curves', xLabel: 'x', yLabel: 'y' },
      ),
      xyPlot([{ name: 'residuals', points: xs.map((x, i) => [x, (ys[i] ?? 0) - best.model.f(x, best.p)] as [number, number]), scatter: true, color: COLORS[0] }], {
        title: `Residuals (${best.model.name})`,
        xLabel: 'x',
        yLabel: 'y − fit',
        hlines: [{ y: 0 }],
        height: 200,
      }),
    ]);
    return { output: lines.join('\n'), fields, warnings: best.converged ? [] : ['The fit did not fully converge; try other start values.'], preview: { kind: 'svg', svg } };
  },
});
