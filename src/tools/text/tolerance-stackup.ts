import { fmt, mean, normal, percentile, rng, std } from '../../lib/eng/num';
import { COLORS, xyPlot } from '../../lib/eng/plot';
import { histogram } from '../../lib/svg-chart';
import { defineTextTool, type Field } from '../types';

interface Dimension {
  name: string;
  nominal: number;
  plus: number;
  minus: number;
  sign: 1 | -1;
  distribution: 'normal' | 'uniform' | 'triangular';
}

const SAMPLE = `# name, nominal, +tol, -tol, direction (+ or -), distribution (normal, uniform, triangular)
Housing bore depth, 42.00, 0.10, 0.10, +, normal
Bearing width, 12.00, 0.00, 0.12, -, normal
Spacer, 18.00, 0.05, 0.05, -, normal
Shaft shoulder to groove, 11.50, 0.08, 0.00, -, uniform
Circlip thickness, 0.00, 0.00, 0.00, -, normal`;

export function parseStack(text: string): Dimension[] {
  const out: Dimension[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const parts = line.split(/\s*[,;\t]\s*/);
    if (parts.length < 4) throw new Error(`Each line needs a name, nominal, +tolerance and −tolerance: “${line}”`);
    const [name, nominal, plus, minus, direction, distribution] = parts;
    const values = [nominal, plus, minus].map((v) => Number(v));
    if (values.some((v) => !Number.isFinite(v))) throw new Error(`The numbers on “${line}” could not be read.`);
    const dist = (distribution ?? 'normal').toLowerCase();
    out.push({
      name: name ?? '',
      nominal: values[0] as number,
      plus: Math.abs(values[1] as number),
      minus: Math.abs(values[2] as number),
      sign: (direction ?? '+').trim().startsWith('-') ? -1 : 1,
      distribution: dist.startsWith('u') ? 'uniform' : dist.startsWith('t') ? 'triangular' : 'normal',
    });
  }
  if (!out.length) throw new Error('List at least one dimension.');
  return out;
}

export function stack(dims: readonly Dimension[]) {
  // Each dimension becomes a mean (centre of its tolerance band) and a half-width.
  const parts = dims.map((d) => {
    const centre = d.nominal + (d.plus - d.minus) / 2;
    const half = (d.plus + d.minus) / 2;
    // Standard deviation: ±3σ for normal, half/√3 for uniform, half/√6 for triangular.
    const sigma = d.distribution === 'normal' ? half / 3 : d.distribution === 'uniform' ? half / Math.sqrt(3) : half / Math.sqrt(6);
    return { ...d, centre, half, sigma };
  });
  const nominal = parts.reduce((s, p) => s + p.sign * p.nominal, 0);
  const centre = parts.reduce((s, p) => s + p.sign * p.centre, 0);
  const worst = parts.reduce((s, p) => s + p.half, 0);
  const sigma = Math.sqrt(parts.reduce((s, p) => s + p.sigma * p.sigma, 0));
  const rss = Math.sqrt(parts.reduce((s, p) => s + p.half * p.half, 0));
  return { parts, nominal, centre, worst, rss, sigma };
}

export default defineTextTool({
  input: { label: 'Dimensions in the loop', placeholder: SAMPLE, sample: SAMPLE },
  output: { label: 'Contributions (CSV)' },
  options: [
    { key: 'lsl', label: 'Lower limit of the gap (LSL)', type: 'number', default: 0.05, step: 0.01, unit: 'mm' },
    { key: 'usl', label: 'Upper limit of the gap (USL)', type: 'number', default: 0.6, step: 0.01, unit: 'mm' },
    { key: 'trials', label: 'Monte Carlo trials', type: 'number', default: 100000, min: 1000, max: 1000000, step: 1000 },
    { key: 'seed', label: 'Random seed', type: 'number', default: 1, min: 0, step: 1 },
  ],
  run(input, o) {
    const dims = parseStack(input);
    const s = stack(dims);
    const random = rng(o.seed);
    const trials = Math.round(Math.min(1_000_000, Math.max(1000, o.trials)));
    const samples = new Float64Array(trials);
    for (let t = 0; t < trials; t++) {
      let total = 0;
      for (const p of s.parts) {
        let x: number;
        if (p.distribution === 'normal') x = normal(random, p.centre, p.sigma);
        else if (p.distribution === 'uniform') x = p.centre - p.half + 2 * p.half * random();
        else x = p.centre - p.half + p.half * (random() + random());
        total += p.sign * x;
      }
      samples[t] = total;
    }
    const sorted = Array.from(samples).sort((a, b) => a - b);
    const below = sorted.filter((x) => x < o.lsl).length / trials;
    const above = sorted.filter((x) => x > o.usl).length / trials;
    const mcMean = mean(sorted);
    const mcStd = std(sorted);
    const cpk = Math.min(o.usl - mcMean, mcMean - o.lsl) / (3 * mcStd);
    const fields: Field[] = [
      { label: 'Nominal gap', value: `${fmt(s.nominal, 6)} mm`, mono: true },
      { label: 'Centre of the tolerance bands', value: `${fmt(s.centre, 6)} mm`, mono: true },
      {
        label: 'Worst case',
        value: `${fmt(s.centre - s.worst, 6)} to ${fmt(s.centre + s.worst, 6)} mm (±${fmt(s.worst, 4)})`,
        mono: true,
        tone: s.centre - s.worst < o.lsl || s.centre + s.worst > o.usl ? 'warn' : 'ok',
      },
      { label: 'RSS (root sum of squares)', value: `${fmt(s.centre - s.rss, 6)} to ${fmt(s.centre + s.rss, 6)} mm (±${fmt(s.rss, 4)})`, mono: true },
      { label: 'Statistical ±3σ', value: `±${fmt(3 * s.sigma, 4)} mm (σ = ${fmt(s.sigma, 4)})`, mono: true },
      { label: 'Monte Carlo mean and σ', value: `${fmt(mcMean, 6)} mm, σ ${fmt(mcStd, 4)} mm`, mono: true },
      { label: 'Monte Carlo 0.135 % – 99.865 %', value: `${fmt(percentile(sorted, 0.00135), 6)} to ${fmt(percentile(sorted, 0.99865), 6)} mm`, mono: true },
      {
        label: 'Outside the limits',
        value: `${fmt((below + above) * 100, 3)} % (${fmt(below * 1e6, 4)} ppm below, ${fmt(above * 1e6, 4)} ppm above)`,
        mono: true,
        tone: below + above > 0.0027 ? 'bad' : 'ok',
      },
      { label: 'Cpk of the gap', value: fmt(cpk, 3), mono: true, tone: cpk < 1.33 ? 'warn' : 'ok' },
    ];
    const variance = s.sigma * s.sigma || 1;
    const rows = [['Dimension', 'Direction', 'Mean', 'Half tolerance', 'σ', 'Share of variance %', 'Share of worst case %'].join(',')];
    for (const p of s.parts)
      rows.push(
        [
          `"${p.name.replace(/"/g, '""')}"`,
          p.sign > 0 ? '+' : '−',
          fmt(p.centre, 6),
          fmt(p.half, 4),
          fmt(p.sigma, 4),
          fmt((100 * p.sigma * p.sigma) / variance, 3),
          fmt((100 * p.half) / (s.worst || 1), 3),
        ].join(','),
      );
    const { edges, counts } = histogram(sorted, 60);
    const points: [number, number][] = [];
    counts.forEach((c, i) => {
      points.push([edges[i] as number, c], [edges[i + 1] as number, c]);
    });
    const svg = xyPlot([{ name: 'Monte Carlo', points, color: COLORS[0], area: true }], {
      title: 'Distribution of the gap',
      xLabel: 'Gap (mm)',
      yLabel: 'Trials',
      includeZero: true,
      vlines: [
        { x: o.lsl, label: 'LSL', color: '#b3261e' },
        { x: o.usl, label: 'USL', color: '#b3261e' },
        { x: s.centre - s.worst, label: 'worst', color: '#7d5200' },
        { x: s.centre + s.worst, color: '#7d5200' },
      ],
    });
    return { fields, output: rows.join('\n'), preview: { kind: 'svg', svg }, filename: 'stack-up.csv' };
  },
});
