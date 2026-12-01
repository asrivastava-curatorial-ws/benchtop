import { brent, fmt } from '../../lib/eng/num';
import { COLORS, xyPlot } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Hours to failure of projector lamps; "+" marks a lamp still working (suspended)
1180
1650
2010
2240+
2390
2700
3100+
3350
3600
4200+`;

/** Lanczos approximation of the gamma function. */
export function gammaFn(z: number): number {
  const g = 7;
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gammaFn(1 - z));
  const x = z - 1;
  let a = c[0] ?? 1;
  const t = x + g + 0.5;
  for (let i = 1; i < g + 2; i++) a += (c[i] ?? 0) / (x + i);
  return Math.sqrt(2 * Math.PI) * t ** (x + 0.5) * Math.exp(-t) * a;
}

export interface Fit {
  readonly beta: number;
  readonly eta: number;
  readonly r2?: number;
}

/** Median-rank regression (Johnson's adjusted ranks for suspensions, Bernard's approximation), Y on X. */
export function rankRegression(times: number[], failed: boolean[]): { fit: Fit; points: [number, number][] } {
  const order = times.map((t, i) => [t, failed[i] ?? true] as const).sort((a, b) => a[0] - b[0]);
  const n = order.length;
  let previous = 0;
  const pts: [number, number][] = [];
  order.forEach(([t, f], i) => {
    if (!f) return;
    const reverseRank = n - i;
    const rank = previous + (n + 1 - previous) / (1 + reverseRank);
    previous = rank;
    const F = (rank - 0.3) / (n + 0.4);
    pts.push([t, F]);
  });
  if (pts.length < 2) throw new ToolError('At least two failures are needed to fit a Weibull distribution.');
  const xs = pts.map(([t]) => Math.log(t));
  const ys = pts.map(([, F]) => Math.log(-Math.log(1 - F)));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  xs.forEach((x, i) => {
    sxy += (x - mx) * ((ys[i] ?? 0) - my);
    sxx += (x - mx) ** 2;
    syy += ((ys[i] ?? 0) - my) ** 2;
  });
  const beta = sxy / sxx;
  const eta = Math.exp(mx - my / beta);
  return { fit: { beta, eta, r2: (sxy * sxy) / (sxx * syy) }, points: pts };
}

/** Maximum likelihood with right-censored data. */
export function mle(times: number[], failed: boolean[]): Fit {
  const r = failed.filter(Boolean).length;
  if (r < 2) throw new ToolError('At least two failures are needed to fit a Weibull distribution.');
  const lnFail = times.filter((_, i) => failed[i]).map(Math.log);
  const sumLn = lnFail.reduce((a, b) => a + b, 0);
  const g = (beta: number): number => {
    let s0 = 0;
    let s1 = 0;
    for (const t of times) {
      const tb = t ** beta;
      s0 += tb;
      s1 += tb * Math.log(t);
    }
    return s1 / s0 - 1 / beta - sumLn / r;
  };
  let lo = 0.05;
  let hi = 50;
  while (g(lo) > 0 && lo > 1e-4) lo /= 2;
  while (g(hi) < 0 && hi < 1e4) hi *= 2;
  const beta = brent(g, lo, hi, 1e-12);
  const eta = (times.reduce((s, t) => s + t ** beta, 0) / r) ** (1 / beta);
  return { beta, eta };
}

export const reliability = (fit: Fit, t: number): number => Math.exp(-((t / fit.eta) ** fit.beta));
export const bLife = (fit: Fit, p: number): number => fit.eta * (-Math.log(1 - p)) ** (1 / fit.beta);

export default defineTextTool({
  input: { label: 'Times to failure, one per line ("+" or "s" after a value = still running)', sample: SAMPLE },
  output: { label: 'Weibull fit' },
  options: [
    {
      key: 'method',
      label: 'Fit by',
      type: 'segmented',
      choices: [
        { value: 'mle', label: 'Maximum likelihood' },
        { value: 'rr', label: 'Rank regression' },
      ],
      default: 'mle',
    },
    { key: 'at', label: 'Reliability at time', type: 'number', default: 2000, min: 0, step: 100 },
    { key: 'unit', label: 'Time unit', type: 'text', default: 'h' },
  ],
  run(input, o) {
    const times: number[] = [];
    const failed: boolean[] = [];
    for (const raw of input.split('\n')) {
      const line = raw.replace(/#.*$/, '').trim();
      if (!line) continue;
      const value = Number(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/.exec(line)?.[0]);
      if (!Number.isFinite(value) || value <= 0) throw new ToolError(`"${line}" is not a positive time.`);
      times.push(value);
      failed.push(!/[+s>]|susp|cens/i.test(line.replace(/[\d.eE-]+/, '')));
    }
    const rr = rankRegression(times, failed);
    const fit = o.method === 'rr' ? rr.fit : mle(times, failed);
    const mttf = fit.eta * gammaFn(1 + 1 / fit.beta);
    const u = o.unit;
    const shape =
      fit.beta < 0.95
        ? 'early-life failures (decreasing failure rate: infant mortality)'
        : fit.beta <= 1.05
          ? 'random failures (constant failure rate)'
          : fit.beta < 4
            ? 'wear-out (increasing failure rate)'
            : 'rapid wear-out (failures bunch around one age)';
    const fields: Field[] = [
      { label: 'Shape β', value: fmt(fit.beta, 4) },
      { label: 'Scale η (63.2% failed)', value: `${fmt(fit.eta, 5)} ${u}` },
      { label: 'Mean life (MTTF)', value: `${fmt(mttf, 5)} ${u}` },
      { label: 'B10 life', value: `${fmt(bLife(fit, 0.1), 5)} ${u}` },
      { label: `Reliability at ${o.at} ${u}`, value: `${(reliability(fit, o.at) * 100).toFixed(2)} %` },
      { label: 'Failures / suspensions', value: `${failed.filter(Boolean).length} / ${failed.filter((f) => !f).length}` },
    ];
    if (rr.fit.r2 !== undefined) fields.push({ label: 'Rank regression R²', value: fmt(rr.fit.r2, 4) });
    const lines = [
      `β = ${fmt(fit.beta, 4)}: ${shape}.`,
      '',
      'B-lives:',
      ...[0.01, 0.05, 0.1, 0.2, 0.5].map((p) => `  B${p * 100}: ${fmt(bLife(fit, p), 5)} ${u}`),
      '',
      `time ${u},reliability,unreliability,failure rate per ${u}`,
    ];
    const tmax = Math.max(...times) * 1.5;
    for (let i = 1; i <= 10; i++) {
      const t = (tmax * i) / 10;
      lines.push(`${fmt(t, 5)},${reliability(fit, t).toFixed(5)},${(1 - reliability(fit, t)).toFixed(5)},${((fit.beta / fit.eta) * (t / fit.eta) ** (fit.beta - 1)).toExponential(3)}`);
    }
    const lnln = (F: number): number => Math.log(-Math.log(1 - F));
    const tGrid = Array.from({ length: 50 }, (_, i) => Math.min(...times) * 0.5 * (tmax / (Math.min(...times) * 0.5)) ** (i / 49));
    const svg = xyPlot(
      [
        { name: 'failures (median ranks)', points: rr.points.map(([t, F]) => [t, lnln(F)] as [number, number]), scatter: true, color: COLORS[3] },
        { name: `fit β=${fmt(fit.beta, 3)}, η=${fmt(fit.eta, 4)}`, points: tGrid.map((t) => [t, fit.beta * Math.log(t / fit.eta)] as [number, number]), color: COLORS[0] },
      ],
      {
        title: 'Weibull probability plot',
        xLabel: `time (${u}, log scale)`,
        yLabel: 'ln(−ln(1 − F))',
        logX: true,
        hlines: [
          { y: 0, label: '63.2 %' },
          { y: lnln(0.1), label: '10 %' },
        ],
      },
    );
    return { output: lines.join('\n'), fields, preview: { kind: 'svg', svg } };
  },
});
