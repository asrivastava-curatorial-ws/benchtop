import type { MathNode } from 'mathjs';
import { mathjs } from '../../lib/eng/expr';
import { fmt, mean, normal, percentile, rng, std } from '../../lib/eng/num';
import { COLORS, esc, figure, INK, MUTED, stackFigures, xyPlot } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# A shaft in a bearing: will it fit?
bore  = normal(25.020, 0.004)        # mm
shaft = normal(25.000, 0.005)        # mm
heat  = uniform(0, 0.006)            # thermal growth of the shaft, mm
wear  = triangular(0, 0.001, 0.004)  # mm
clearance = bore - (shaft + heat) + wear`;

function gamma(random: () => number, shape: number): number {
  if (shape < 1) return gamma(random, shape + 1) * random() ** (1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(random);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = random();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

export function distributions(random: () => number): Record<string, (...a: number[]) => number> {
  return {
    normal: (mu = 0, sigma = 1) => normal(random, mu, sigma),
    uniform: (a = 0, b = 1) => a + (b - a) * random(),
    triangular: (a = 0, c = 0.5, b = 1) => {
      const u = random();
      const f = (c - a) / (b - a);
      return u < f ? a + Math.sqrt(u * (b - a) * (c - a)) : b - Math.sqrt((1 - u) * (b - a) * (b - c));
    },
    lognormal: (mu = 0, sigma = 1) => Math.exp(normal(random, mu, sigma)),
    exponential: (rate = 1) => -Math.log(1 - random()) / rate,
    weibull: (shape = 1, scale = 1) => scale * (-Math.log(1 - random())) ** (1 / shape),
    pert: (a = 0, m = 0.5, b = 1) => {
      const alpha = 1 + (4 * (m - a)) / (b - a);
      const beta = 1 + (4 * (b - m)) / (b - a);
      const x = gamma(random, alpha);
      const y = gamma(random, beta);
      return a + (b - a) * (x / (x + y));
    },
    bernoulli: (p = 0.5) => (random() < p ? 1 : 0),
  };
}

const ranks = (v: readonly number[]): number[] => {
  const order = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const r = new Array<number>(v.length);
  order.forEach(([, i], k) => {
    r[i] = k;
  });
  return r;
};

function spearman(a: readonly number[], b: readonly number[]): number {
  const ra = ranks(a);
  const rb = ranks(b);
  const ma = mean(ra);
  const mb = mean(rb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < ra.length; i++) {
    const x = (ra[i] ?? 0) - ma;
    const y = (rb[i] ?? 0) - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

function tornado(items: readonly [string, number][]): string {
  const rowH = 24;
  const mid = 260;
  const half = 200;
  const body = items
    .map(([name, r], i) => {
      const y = 40 + i * rowH;
      const w = Math.abs(r) * half;
      return `<text x='${mid - half - 10}' y='${y + 14}' text-anchor='end' font-size='12' fill='${INK}' font-family='Barlow, system-ui, sans-serif'>${esc(name)}</text><rect x='${r < 0 ? mid - w : mid}' y='${y + 3}' width='${Math.max(1, w)}' height='16' rx='2' fill='${r < 0 ? COLORS[1] : COLORS[0]}'/><text x='${r < 0 ? mid - w - 4 : mid + w + 4}' y='${y + 15}' text-anchor='${r < 0 ? 'end' : 'start'}' font-size='11' fill='${MUTED}' font-family='Barlow, system-ui, sans-serif'>${r.toFixed(2)}</text>`;
    })
    .join('');
  return figure(mid + half + 60, 50 + items.length * rowH, `<path d='M${mid} 34V${44 + items.length * rowH}' stroke='${INK}'/>${body}`, 'Sensitivity (rank correlation with the output)');
}

export default defineTextTool({
  input: { label: 'Model: one "name = expression" per line; the last line is the output', sample: SAMPLE },
  output: { label: 'Results' },
  options: [
    { key: 'n', label: 'Trials', type: 'number', default: 20000, min: 100, max: 1000000, step: 1000 },
    { key: 'seed', label: 'Seed', type: 'number', default: 1, min: 0, step: 1 },
    { key: 'output', label: 'Output variable', type: 'text', default: '', placeholder: 'The last one', mono: true },
    { key: 'lower', label: 'Lower limit', type: 'text', default: '0', mono: true },
    { key: 'upper', label: 'Upper limit', type: 'text', default: '', mono: true },
  ],
  async run(input, o) {
    const m = await mathjs();
    const defs = input
      .split('\n')
      .map((l) => l.replace(/#.*$/, '').trim())
      .filter(Boolean)
      .map((line) => {
        const eq = /^([A-Za-z_]\w*)\s*=\s*(.+)$/.exec(line);
        if (!eq?.[1] || !eq[2]) throw new ToolError(`"${line}" should look like "name = expression".`);
        let node: MathNode;
        try {
          node = m.parse(eq[2]) as MathNode;
        } catch (error) {
          throw new ToolError(`"${line}": ${error instanceof Error ? error.message : String(error)}`);
        }
        let random = false;
        node.traverse((n: MathNode) => {
          if (n.type === 'FunctionNode' && /^(normal|uniform|triangular|lognormal|exponential|weibull|pert|bernoulli)$/.test((n as unknown as { fn: { name: string } }).fn.name)) random = true;
        });
        return { name: eq[1], code: node.compile(), random };
      });
    if (defs.length === 0) return '';
    const outName = o.output.trim() || defs[defs.length - 1]?.name || '';
    if (!defs.some((d) => d.name === outName)) throw new ToolError(`There is no variable called ${outName}.`);
    const random = rng(Math.round(o.seed) || 1);
    const scope: Record<string, unknown> = { ...distributions(random) };
    const n = Math.max(100, Math.min(1_000_000, Math.round(o.n)));
    const samples = new Map(defs.map((d) => [d.name, new Float64Array(n)]));
    for (let t = 0; t < n; t++) {
      for (const d of defs) {
        const v = Number(d.code.evaluate(scope));
        scope[d.name] = v;
        (samples.get(d.name) as Float64Array)[t] = v;
      }
    }
    const out = Array.from(samples.get(outName) ?? []);
    if (!out.every(Number.isFinite)) throw new ToolError('Some trials gave a value that is not a finite number (for example a division by zero).');
    const sorted = [...out].sort((a, b) => a - b);
    const lower = o.lower.trim() === '' ? null : Number(o.lower);
    const upper = o.upper.trim() === '' ? null : Number(o.upper);
    const below = lower === null ? 0 : out.filter((v) => v < lower).length / n;
    const above = upper === null ? 0 : out.filter((v) => v > upper).length / n;
    const pct = (p: number): string => fmt(percentile(sorted, p), 6);
    const fields: Field[] = [
      { label: 'Mean', value: fmt(mean(out), 6) },
      { label: 'Standard deviation', value: fmt(std(out), 4) },
      { label: '5th–95th percentile', value: `${pct(5)} … ${pct(95)}` },
      { label: 'Median', value: pct(50) },
    ];
    if (lower !== null || upper !== null) {
      const fail = below + above;
      fields.push({ label: 'Outside the limits', value: `${(fail * 100).toFixed(fail < 0.01 ? 3 : 2)} % (${Math.round(fail * 1e6).toLocaleString('en')} per million)` });
    }
    const inputs = defs.filter((d) => d.random && d.name !== outName);
    const sens = inputs.map((d) => [d.name, spearman(Array.from(samples.get(d.name) ?? []), out)] as [string, number]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    const lines = [
      `Output: ${outName} (${n.toLocaleString('en')} trials, seed ${o.seed})`,
      '',
      'percentile,value',
      ...[0.1, 1, 5, 10, 25, 50, 75, 90, 95, 99, 99.9].map((p) => `${p},${pct(p)}`),
      '',
      `min ${fmt(sorted[0] ?? 0, 6)}, max ${fmt(sorted[sorted.length - 1] ?? 0, 6)}`,
      '',
      'Inputs (mean ± standard deviation):',
      ...defs
        .filter((d) => d.name !== outName)
        .map((d) => {
          const v = Array.from(samples.get(d.name) ?? []);
          return `  ${d.name.padEnd(12)} ${fmt(mean(v), 6)} ± ${fmt(std(v), 4)}${d.random ? '' : '  (calculated)'}`;
        }),
    ];
    const bins = 60;
    const lo = sorted[0] ?? 0;
    const hi = sorted[sorted.length - 1] ?? 1;
    const width = (hi - lo) / bins || 1;
    const counts = new Array<number>(bins).fill(0);
    for (const v of out) counts[Math.min(bins - 1, Math.floor((v - lo) / width))]++;
    const hist: [number, number][] = counts.flatMap(
      (c, i) =>
        [
          [lo + i * width, c / n / width],
          [lo + (i + 1) * width, c / n / width],
        ] as [number, number][],
    );
    const histogram = xyPlot([{ name: outName, points: hist, color: COLORS[0], area: true }], {
      title: `Distribution of ${outName}`,
      xLabel: outName,
      yLabel: 'probability density',
      vlines: [...(lower !== null ? [{ x: lower, label: 'lower limit', color: '#c0392b' }] : []), ...(upper !== null ? [{ x: upper, label: 'upper limit', color: '#c0392b' }] : [])],
    });
    return {
      output: lines.join('\n'),
      fields,
      ...(sens.length ? { warnings: [`Most influential input: ${sens[0]?.[0]} (rank correlation ${sens[0]?.[1].toFixed(2)}).`] } : {}),
      preview: { kind: 'svg', svg: sens.length > 1 ? stackFigures([histogram, tornado(sens.slice(0, 12))]) : histogram },
    };
  },
});
