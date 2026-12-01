import { fmt, mean, normalCdf, numberRows, std } from '../../lib/eng/num';
import { COLORS, stackFigures, xyPlot } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Shaft diameters (mm), five parts per hourly subgroup
25.003 24.998 25.001 25.004 24.999
25.001 25.002 24.997 25.000 25.003
24.999 25.004 25.002 25.001 24.998
25.002 25.000 25.003 24.997 25.001
25.004 25.001 24.999 25.002 25.000
25.000 24.998 25.002 25.003 25.001
25.003 25.005 25.004 25.006 25.002
25.001 24.999 25.000 25.002 24.998
25.002 25.003 25.001 24.999 25.004
24.998 25.001 25.003 25.000 25.002`;

/** Control-chart constants by subgroup size n = 2…10 (ASTM / Montgomery). */
const K: Record<number, { A2: number; D3: number; D4: number; d2: number; A3: number; B3: number; B4: number; c4: number }> = {
  2: { A2: 1.88, D3: 0, D4: 3.267, d2: 1.128, A3: 2.659, B3: 0, B4: 3.267, c4: 0.7979 },
  3: { A2: 1.023, D3: 0, D4: 2.574, d2: 1.693, A3: 1.954, B3: 0, B4: 2.568, c4: 0.8862 },
  4: { A2: 0.729, D3: 0, D4: 2.282, d2: 2.059, A3: 1.628, B3: 0, B4: 2.266, c4: 0.9213 },
  5: { A2: 0.577, D3: 0, D4: 2.114, d2: 2.326, A3: 1.427, B3: 0, B4: 2.089, c4: 0.94 },
  6: { A2: 0.483, D3: 0, D4: 2.004, d2: 2.534, A3: 1.287, B3: 0.03, B4: 1.97, c4: 0.9515 },
  7: { A2: 0.419, D3: 0.076, D4: 1.924, d2: 2.704, A3: 1.182, B3: 0.118, B4: 1.882, c4: 0.9594 },
  8: { A2: 0.373, D3: 0.136, D4: 1.864, d2: 2.847, A3: 1.099, B3: 0.185, B4: 1.815, c4: 0.965 },
  9: { A2: 0.337, D3: 0.184, D4: 1.816, d2: 2.97, A3: 1.032, B3: 0.239, B4: 1.761, c4: 0.9693 },
  10: { A2: 0.308, D3: 0.223, D4: 1.777, d2: 3.078, A3: 0.975, B3: 0.284, B4: 1.716, c4: 0.9727 },
};

export interface Chart {
  readonly name: string;
  readonly points: number[];
  readonly centre: number;
  readonly ucl: number[];
  readonly lcl: number[];
}

/** Western Electric rules; returns messages with point numbers (1-based). */
export function westernElectric(c: Chart): string[] {
  const out: string[] = [];
  const sigma = (i: number): number => ((c.ucl[i] ?? c.centre) - c.centre) / 3;
  const z = c.points.map((p, i) => (sigma(i) > 0 ? (p - c.centre) / sigma(i) : 0));
  z.forEach((v, i) => {
    if (Math.abs(v) > 3) out.push(`${c.name} point ${i + 1} is beyond the 3σ limits.`);
  });
  for (let i = 2; i < z.length; i++) {
    const w = z.slice(i - 2, i + 1);
    for (const side of [1, -1]) if (w.filter((v) => v * side > 2).length >= 2 && (z[i] ?? 0) * side > 2) out.push(`${c.name} points ${i - 1}–${i + 1}: two of three beyond 2σ on one side.`);
  }
  for (let i = 4; i < z.length; i++) {
    const w = z.slice(i - 4, i + 1);
    for (const side of [1, -1]) if (w.filter((v) => v * side > 1).length >= 4 && (z[i] ?? 0) * side > 1) out.push(`${c.name} points ${i - 3}–${i + 1}: four of five beyond 1σ on one side.`);
  }
  let run = 0;
  let last = 0;
  z.forEach((v, i) => {
    const side = Math.sign(v);
    run = side !== 0 && side === last ? run + 1 : side !== 0 ? 1 : 0;
    last = side;
    if (run === 8) out.push(`${c.name} points ${i - 6}–${i + 1}: eight in a row on one side of the centre line.`);
  });
  let trend = 1;
  for (let i = 1; i < c.points.length; i++) {
    const up = (c.points[i] ?? 0) > (c.points[i - 1] ?? 0);
    const prevUp = i > 1 ? (c.points[i - 1] ?? 0) > (c.points[i - 2] ?? 0) : up;
    trend = i > 1 && up === prevUp ? trend + 1 : 2;
    if (trend === 6) out.push(`${c.name} points ${i - 4}–${i + 1}: six in a row ${up ? 'rising' : 'falling'}.`);
  }
  return out;
}

function plot(c: Chart, label: string): string {
  const x = c.points.map((_, i) => i + 1);
  const out = c.points.map((p, i) => [x[i] ?? 0, p] as [number, number]).filter(([i, p]) => p > (c.ucl[i - 1] ?? Infinity) || p < (c.lcl[i - 1] ?? -Infinity));
  return xyPlot(
    [
      { name: c.name, points: c.points.map((p, i) => [i + 1, p] as [number, number]), color: COLORS[0], markers: true },
      { name: 'UCL', points: c.ucl.map((v, i) => [i + 1, v] as [number, number]), color: '#c0392b', dash: true },
      { name: 'LCL', points: c.lcl.map((v, i) => [i + 1, v] as [number, number]), color: '#c0392b', dash: true },
      {
        name: 'centre',
        points: [
          [1, c.centre],
          [c.points.length, c.centre],
        ],
        color: COLORS[2],
      },
      ...(out.length ? [{ name: 'out of control', points: out, scatter: true, color: '#c0392b' }] : []),
    ],
    { title: `${c.name} chart`, xLabel: label, yLabel: c.name, height: 260 },
  );
}

export default defineTextTool({
  input: { label: 'Measurements: one subgroup per line (or one value per line for I-MR), or counts for attribute charts', sample: SAMPLE },
  output: { label: 'Control limits and capability' },
  options: [
    {
      key: 'chart',
      label: 'Chart',
      type: 'select',
      choices: [
        { value: 'auto', label: 'Automatic (X̄-R, X̄-S or I-MR)' },
        { value: 'xbar-r', label: 'X̄ and R' },
        { value: 'xbar-s', label: 'X̄ and S' },
        { value: 'imr', label: 'Individuals and moving range' },
        { value: 'p', label: 'p (fraction defective): "defectives sample-size" per line' },
        { value: 'np', label: 'np (number defective): "defectives sample-size" per line' },
        { value: 'c', label: 'c (defects per unit, constant area)' },
        { value: 'u', label: 'u (defects per unit): "defects units" per line' },
      ],
      default: 'auto',
    },
    { key: 'lsl', label: 'Lower specification', type: 'text', default: '24.990', mono: true },
    { key: 'usl', label: 'Upper specification', type: 'text', default: '25.010', mono: true },
  ],
  run(input, o) {
    const rows = numberRows(input.replace(/#[^\n]*/g, '')).filter((r) => r.length > 0);
    if (rows.length < 2) throw new ToolError('Give at least two subgroups or values.');
    const charts: Chart[] = [];
    const fields: Field[] = [];
    let sigmaWithin = 0;
    let all: number[] = [];
    let type = o.chart;
    const size = Math.min(...rows.map((r) => r.length));
    if (type === 'auto') type = size === 1 ? 'imr' : size > 10 ? 'xbar-s' : 'xbar-r';
    if (type === 'xbar-r' || type === 'xbar-s') {
      const n = size;
      if (n < 2) throw new ToolError('X̄ charts need subgroups of at least two values per line.');
      if (n > 10 && type === 'xbar-r') throw new ToolError('Use X̄-S for subgroups larger than 10.');
      const k = K[Math.min(10, n)] ?? K[10];
      if (!k) throw new ToolError('Unsupported subgroup size.');
      const groups = rows.map((r) => r.slice(0, n));
      all = groups.flat();
      const xbar = groups.map((g) => mean(g));
      const centre = mean(xbar);
      if (type === 'xbar-r') {
        const R = groups.map((g) => Math.max(...g) - Math.min(...g));
        const rbar = mean(R);
        sigmaWithin = rbar / k.d2;
        charts.push({ name: 'X̄', points: xbar, centre, ucl: xbar.map(() => centre + k.A2 * rbar), lcl: xbar.map(() => centre - k.A2 * rbar) });
        charts.push({ name: 'R', points: R, centre: rbar, ucl: R.map(() => k.D4 * rbar), lcl: R.map(() => k.D3 * rbar) });
      } else {
        const S = groups.map((g) => std(g));
        const sbar = mean(S);
        sigmaWithin = sbar / k.c4;
        charts.push({ name: 'X̄', points: xbar, centre, ucl: xbar.map(() => centre + k.A3 * sbar), lcl: xbar.map(() => centre - k.A3 * sbar) });
        charts.push({ name: 'S', points: S, centre: sbar, ucl: S.map(() => k.B4 * sbar), lcl: S.map(() => k.B3 * sbar) });
      }
      fields.push({ label: 'Subgroups', value: `${groups.length} of ${n}` });
    } else if (type === 'imr') {
      all = rows.flat();
      const mr = all.slice(1).map((v, i) => Math.abs(v - (all[i] ?? 0)));
      const mrbar = mean(mr);
      sigmaWithin = mrbar / 1.128;
      const centre = mean(all);
      charts.push({ name: 'I', points: all, centre, ucl: all.map(() => centre + 2.66 * mrbar), lcl: all.map(() => centre - 2.66 * mrbar) });
      charts.push({ name: 'MR', points: mr, centre: mrbar, ucl: mr.map(() => 3.267 * mrbar), lcl: mr.map(() => 0) });
      fields.push({ label: 'Values', value: String(all.length) });
    } else {
      const defects = rows.map((r) => r[0] ?? 0);
      const sizes = rows.map((r) => r[1] ?? 1);
      if (type === 'c') {
        const cbar = mean(defects);
        charts.push({ name: 'c', points: defects, centre: cbar, ucl: defects.map(() => cbar + 3 * Math.sqrt(cbar)), lcl: defects.map(() => Math.max(0, cbar - 3 * Math.sqrt(cbar))) });
      } else if (type === 'u') {
        const ubar = defects.reduce((s, v) => s + v, 0) / sizes.reduce((s, v) => s + v, 0);
        charts.push({
          name: 'u',
          points: defects.map((d, i) => d / (sizes[i] ?? 1)),
          centre: ubar,
          ucl: sizes.map((n) => ubar + 3 * Math.sqrt(ubar / n)),
          lcl: sizes.map((n) => Math.max(0, ubar - 3 * Math.sqrt(ubar / n))),
        });
      } else {
        const pbar = defects.reduce((s, v) => s + v, 0) / sizes.reduce((s, v) => s + v, 0);
        if (type === 'p')
          charts.push({
            name: 'p',
            points: defects.map((d, i) => d / (sizes[i] ?? 1)),
            centre: pbar,
            ucl: sizes.map((n) => Math.min(1, pbar + 3 * Math.sqrt((pbar * (1 - pbar)) / n))),
            lcl: sizes.map((n) => Math.max(0, pbar - 3 * Math.sqrt((pbar * (1 - pbar)) / n))),
          });
        else {
          const n = mean(sizes);
          charts.push({
            name: 'np',
            points: defects,
            centre: n * pbar,
            ucl: defects.map(() => n * pbar + 3 * Math.sqrt(n * pbar * (1 - pbar))),
            lcl: defects.map(() => Math.max(0, n * pbar - 3 * Math.sqrt(n * pbar * (1 - pbar)))),
          });
        }
      }
      fields.push({ label: 'Samples', value: String(rows.length) });
    }
    const lines: string[] = [];
    for (const c of charts)
      lines.push(`${c.name} chart: centre ${fmt(c.centre, 6)}, UCL ${fmt(c.ucl[0] ?? 0, 6)}${new Set(c.ucl.map((v) => v.toFixed(9))).size > 1 ? ' (varies)' : ''}, LCL ${fmt(c.lcl[0] ?? 0, 6)}`);
    const warnings = charts.flatMap(westernElectric);
    const lsl = o.lsl.trim() === '' ? null : Number(o.lsl);
    const usl = o.usl.trim() === '' ? null : Number(o.usl);
    if (all.length && (lsl !== null || usl !== null)) {
      const mu = mean(all);
      const sigmaOverall = std(all);
      const cap = (sigma: number): [number | null, number | null] => {
        const cp = lsl !== null && usl !== null ? (usl - lsl) / (6 * sigma) : null;
        const cpk = Math.min(usl !== null ? (usl - mu) / (3 * sigma) : Number.POSITIVE_INFINITY, lsl !== null ? (mu - lsl) / (3 * sigma) : Number.POSITIVE_INFINITY);
        return [cp, Number.isFinite(cpk) ? cpk : null];
      };
      const [cp, cpk] = cap(sigmaWithin);
      const [pp, ppk] = cap(sigmaOverall);
      const ppm = ((lsl !== null ? normalCdf((lsl - mu) / sigmaOverall) : 0) + (usl !== null ? 1 - normalCdf((usl - mu) / sigmaOverall) : 0)) * 1e6;
      fields.push(
        { label: 'Cp / Cpk (within)', value: `${cp === null ? '—' : fmt(cp, 3)} / ${cpk === null ? '—' : fmt(cpk, 3)}` },
        { label: 'Pp / Ppk (overall)', value: `${pp === null ? '—' : fmt(pp, 3)} / ${ppk === null ? '—' : fmt(ppk, 3)}` },
        { label: 'Expected out of spec', value: `${fmt(ppm, 3)} ppm` },
      );
      lines.push('', `Mean ${fmt(mu, 6)}, σ within ${fmt(sigmaWithin, 4)}, σ overall ${fmt(sigmaOverall, 4)}`);
      if (cpk !== null && cpk < 1.33) warnings.push(`Cpk ${fmt(cpk, 3)} is below 1.33, the usual minimum for a capable process.`);
    }
    if (warnings.length === 0) lines.push('', 'No Western Electric rule is broken: the process looks in statistical control.');
    const svg = charts.map((c) => plot(c, type === 'imr' ? 'observation' : 'subgroup'));
    return { output: lines.join('\n'), fields, warnings, preview: { kind: 'svg', svg: stackFigures(svg) } };
  },
});
