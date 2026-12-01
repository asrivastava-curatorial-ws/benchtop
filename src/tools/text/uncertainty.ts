import { compileFn } from '../../lib/eng/expr';
import { fmt, mean, normal, percentile, rng, std } from '../../lib/eng/num';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Density of a metal cylinder: name = value ± uncertainty [distribution] [degrees of freedom]
m = 152.31 ± 0.02 normal            # balance certificate (k = 1)
d = 25.012 ± 0.005 rectangular      # caliper resolution, half-width
repeats h = 40.05 40.09 40.06 40.10 40.04   # repeated readings (type A)`;

interface Input {
  readonly name: string;
  readonly value: number;
  readonly u: number;
  readonly dist: string;
  readonly dof: number;
  readonly note: string;
}

/** Student's t two-sided 95 % factors by degrees of freedom. */
function t95(dof: number): number {
  const table: [number, number][] = [
    [1, 12.71],
    [2, 4.303],
    [3, 3.182],
    [4, 2.776],
    [5, 2.571],
    [6, 2.447],
    [7, 2.365],
    [8, 2.306],
    [9, 2.262],
    [10, 2.228],
    [12, 2.179],
    [15, 2.131],
    [20, 2.086],
    [25, 2.06],
    [30, 2.042],
    [50, 2.009],
    [100, 1.984],
  ];
  if (!Number.isFinite(dof) || dof > 100) return 1.96;
  for (const [d, t] of table) if (dof <= d) return t;
  return 1.96;
}

export function parseInputs(text: string): Input[] {
  const inputs = new Map<string, Input>();
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const repeats = /^repeats\s+([A-Za-z_]\w*)\s*=\s*(.+)$/i.exec(line);
    if (repeats?.[1] && repeats[2]) {
      const values = repeats[2]
        .split(/[\s,;]+/)
        .map(Number)
        .filter(Number.isFinite);
      if (values.length < 2) throw new ToolError(`Give at least two repeated readings for ${repeats[1]}.`);
      const m = mean(values);
      const u = std(values) / Math.sqrt(values.length);
      inputs.set(repeats[1], { name: repeats[1], value: m, u, dist: 'type A', dof: values.length - 1, note: `${values.length} readings, s = ${fmt(std(values), 4)}` });
      continue;
    }
    const m = /^([A-Za-z_]\w*)\s*=\s*([-+\d.eE]+)\s*(?:±|\+\/-|\+-)\s*([\d.eE]+)\s*(%?)\s*(normal|gaussian|rectangular|uniform|triangular|u-shaped|k=?\s*[\d.]+)?\s*(?:dof\s*=?\s*)?(\d+)?$/i.exec(
      line,
    );
    if (!m?.[1] || !m[2] || !m[3]) throw new ToolError(`"${line}" should be "name = value ± uncertainty [distribution]".`);
    if (inputs.has(m[1])) continue;
    const value = Number(m[2]);
    let half = Number(m[3]);
    if (m[4]) half = (Math.abs(value) * half) / 100;
    const dist = (m[5] ?? 'normal').toLowerCase().replace(/\s/g, '');
    let u = half;
    let label = 'normal';
    if (dist === 'rectangular' || dist === 'uniform') {
      u = half / Math.sqrt(3);
      label = 'rectangular';
    } else if (dist === 'triangular') {
      u = half / Math.sqrt(6);
      label = 'triangular';
    } else if (dist === 'u-shaped') {
      u = half / Math.SQRT2;
      label = 'U-shaped';
    } else if (dist.startsWith('k')) {
      const k = Number(dist.replace(/^k=?/, ''));
      u = half / (k || 1);
      label = `normal, k = ${k}`;
    }
    inputs.set(m[1], { name: m[1], value, u, dist: label, dof: m[6] ? Number(m[6]) : Number.POSITIVE_INFINITY, note: '' });
  }
  return [...inputs.values()];
}

export default defineTextTool({
  input: { label: 'Input quantities', sample: SAMPLE },
  output: { label: 'Uncertainty budget' },
  options: [
    { key: 'model', label: 'Measurement model', type: 'text', default: 'm / (pi * (d/2)^2 * h) * 1000', mono: true, wide: true },
    { key: 'unit', label: 'Result unit', type: 'text', default: 'g/cm³' },
    {
      key: 'coverage',
      label: 'Expanded uncertainty',
      type: 'segmented',
      choices: [
        { value: 'k2', label: 'k = 2' },
        { value: 't95', label: '95 % (Student t)' },
      ],
      default: 'k2',
    },
    { key: 'trials', label: 'Monte Carlo check (trials, 0 = off)', type: 'number', default: 100000, min: 0, max: 2000000, step: 10000 },
  ],
  async run(input, o) {
    const inputs = parseInputs(input);
    if (inputs.length === 0) return '';
    const names = inputs.map((i) => i.name);
    const f = await compileFn(o.model, names);
    const x0 = inputs.map((i) => i.value);
    const y = f(...x0);
    if (!Number.isFinite(y)) throw new ToolError('The model does not give a finite number at the input values.');
    const rows = inputs.map((inp, k) => {
      const h = Math.max(Math.abs(inp.value) * 1e-6, inp.u * 1e-3, 1e-12);
      const up = [...x0];
      const down = [...x0];
      up[k] = (up[k] ?? 0) + h;
      down[k] = (down[k] ?? 0) - h;
      const c = (f(...up) - f(...down)) / (2 * h);
      return { inp, c, contribution: Math.abs(c) * inp.u };
    });
    const uc = Math.sqrt(rows.reduce((s, r) => s + r.contribution ** 2, 0));
    const veff = uc ** 4 / rows.reduce((s, r) => s + (Number.isFinite(r.inp.dof) ? r.contribution ** 4 / r.inp.dof : 0), 0);
    const k = o.coverage === 'k2' ? 2 : t95(veff);
    const U = k * uc;
    const digits = Math.max(2, -Math.floor(Math.log10(U || 1)) + 1);
    const lines = [
      'quantity,value,standard uncertainty,distribution,sensitivity c,contribution |c|·u,share',
      ...rows.map(
        (r) =>
          `${r.inp.name},${fmt(r.inp.value, 8)},${fmt(r.inp.u, 3)},${r.inp.dist}${r.inp.note ? ` (${r.inp.note})` : ''},${fmt(r.c, 4)},${fmt(r.contribution, 3)},${((r.contribution ** 2 / (uc * uc || 1)) * 100).toFixed(1)}%`,
      ),
    ];
    lines.push(
      '',
      `y = ${fmt(y, 10)} ${o.unit}`,
      `combined standard uncertainty u_c = ${fmt(uc, 3)} ${o.unit}`,
      `effective degrees of freedom ν_eff = ${Number.isFinite(veff) ? fmt(veff, 3) : '∞'}`,
      `expanded uncertainty U = ${fmt(U, 3)} ${o.unit} (k = ${fmt(k, 3)})`,
      '',
      `Result: ${y.toFixed(Math.min(12, digits))} ± ${U.toFixed(Math.min(12, digits))} ${o.unit}`,
    );
    const fields: Field[] = [
      { label: 'Result', value: `${y.toFixed(Math.min(12, digits))} ± ${U.toFixed(Math.min(12, digits))} ${o.unit}` },
      { label: 'u_c', value: `${fmt(uc, 3)} ${o.unit}` },
      { label: 'Relative', value: `${((uc / Math.abs(y || 1)) * 100).toFixed(3)} %` },
      { label: 'Largest contributor', value: rows.reduce((a, b) => (b.contribution > a.contribution ? b : a)).inp.name },
    ];
    const warnings: string[] = [];
    if (o.trials > 0) {
      const random = rng(2026);
      const draw = (inp: Input): number => {
        if (inp.dist === 'rectangular') return inp.value + (random() * 2 - 1) * inp.u * Math.sqrt(3);
        if (inp.dist === 'triangular') return inp.value + (random() + random() - 1) * inp.u * Math.sqrt(6);
        if (inp.dist === 'U-shaped') return inp.value + Math.sin(Math.PI * (random() - 0.5)) * inp.u * Math.SQRT2;
        return normal(random, inp.value, inp.u);
      };
      const n = Math.round(o.trials);
      const samples = new Float64Array(n);
      for (let i = 0; i < n; i++) samples[i] = f(...inputs.map(draw));
      const sorted = Array.from(samples).sort((a, b) => a - b);
      const lo = percentile(sorted, 2.5);
      const hi = percentile(sorted, 97.5);
      lines.push(
        '',
        `Monte Carlo (GUM Supplement 1, ${n.toLocaleString('en')} trials): mean ${fmt(mean(sorted), 10)}, standard deviation ${fmt(std(sorted), 3)}, 95 % interval [${fmt(lo, 8)}, ${fmt(hi, 8)}]`,
      );
      fields.push({ label: 'Monte Carlo u', value: `${fmt(std(sorted), 3)} ${o.unit}` });
      if (Math.abs(std(sorted) - uc) > 0.05 * uc)
        warnings.push('The Monte Carlo spread differs from the GUM estimate by more than 5 %: the model is noticeably nonlinear over the uncertainties, so prefer the Monte Carlo interval.');
    }
    return { output: lines.join('\n'), fields, warnings };
  },
});
