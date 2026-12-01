import { compileFn } from '../../lib/eng/expr';
import { fmt, solve } from '../../lib/eng/num';
import { figure, label, r2, xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const RAD = Math.PI / 180;

/** Freudenstein's equation through three (θ2, θ4) pairs: link lengths for ground length d. */
export function freudenstein(pairs: readonly [number, number][], d: number): { a: number; b: number; c: number } {
  // K1 cos θ4 − K2 cos θ2 + K3 = cos(θ2 − θ4)
  const m = pairs.map(([t2, t4]) => [Math.cos(t4), -Math.cos(t2), 1]);
  const rhs = pairs.map(([t2, t4]) => Math.cos(t2 - t4));
  const [k1, k2, k3] = solve(m, rhs) as [number, number, number];
  const a = d / k1;
  const c = d / k2;
  const b2 = a * a + c * c + d * d - 2 * a * c * k3;
  if (!(b2 > 0)) throw new Error('No real coupler length fits these positions; spread the precision points or change the angle ranges.');
  return { a, b: Math.sqrt(b2), c };
}

/** Output angle of a four-bar (crank a, coupler b, rocker c, ground d along +x) for input θ2, open branch. */
export function outputAngle(a: number, b: number, c: number, d: number, theta2: number, branch = 1): number | null {
  // Solve with the standard closure: A cos θ4 + B sin θ4 = C.
  const A = 2 * c * (a * Math.cos(theta2) - d);
  const B = 2 * a * c * Math.sin(theta2);
  const C = a * a + c * c + d * d - b * b - 2 * a * d * Math.cos(theta2);
  const r = Math.hypot(A, B);
  if (r === 0 || Math.abs(C) > r) return null;
  return Math.atan2(B, A) + branch * Math.acos(C / r);
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'f', label: 'Function to generate, y = f(x)', type: 'text', default: 'log10(x)', placeholder: 'x^2, sqrt(x), sin(x)…' },
    { key: 'x0', label: 'x from', type: 'number', default: 1, step: 0.1 },
    { key: 'x1', label: 'x to', type: 'number', default: 2, step: 0.1 },
    { key: 'start2', label: 'Input crank starts at', type: 'number', default: 45, step: 1, unit: '°' },
    { key: 'range2', label: 'Input crank turns through', type: 'number', default: 60, step: 1, unit: '°' },
    { key: 'start4', label: 'Output rocker starts at', type: 'number', default: 135, step: 1, unit: '°' },
    { key: 'range4', label: 'Output rocker turns through', type: 'number', default: 90, step: 1, unit: '°' },
    { key: 'd', label: 'Ground link length', type: 'number', default: 100, min: 1, step: 1, unit: 'mm' },
  ],
  runOnEmpty: true,
  async run(_input, o) {
    const f = await compileFn(o.f, ['x']);
    const y0 = f(o.x0);
    const y1 = f(o.x1);
    if (!Number.isFinite(y0) || !Number.isFinite(y1) || y0 === y1) throw new Error('f(x) must be finite and different at the two ends of the range.');
    // Chebyshev spacing of the three precision points.
    const cheb = [1, 2, 3].map((j) => (o.x0 + o.x1) / 2 - ((o.x1 - o.x0) / 2) * Math.cos(((2 * j - 1) * Math.PI) / 6));
    const toT2 = (x: number) => (o.start2 + ((x - o.x0) / (o.x1 - o.x0)) * o.range2) * RAD;
    const toT4 = (y: number) => (o.start4 + ((y - y0) / (y1 - y0)) * o.range4) * RAD;
    const pairs = cheb.map((x) => [toT2(x), toT4(f(x))] as [number, number]);
    const { a, b, c } = freudenstein(pairs, o.d);
    const links = [a, b, c, o.d].map(Math.abs);
    const sorted = [...links].sort((p, q) => p - q);
    const grashof = (sorted[0] as number) + (sorted[3] as number) <= (sorted[1] as number) + (sorted[2] as number);
    // Pick the branch that passes through the first precision point.
    const first = pairs[0] as [number, number];
    const branch = [1, -1].reduce(
      (best, k) => {
        const t = outputAngle(a, b, c, o.d, first[0], k);
        const err = t === null ? Number.POSITIVE_INFINITY : Math.abs(Math.atan2(Math.sin(t - first[1]), Math.cos(t - first[1])));
        return err < best.err ? { k, err } : best;
      },
      { k: 1, err: Number.POSITIVE_INFINITY },
    ).k;
    const desired: [number, number][] = [];
    const actual: [number, number][] = [];
    let worst = 0;
    let minTransmission = 180;
    let maxTransmission = 0;
    for (let i = 0; i <= 60; i++) {
      const x = o.x0 + ((o.x1 - o.x0) * i) / 60;
      const t2 = toT2(x);
      const t4 = outputAngle(a, b, c, o.d, t2, branch);
      desired.push([x, f(x)]);
      if (t4 === null) continue;
      let deg = t4 / RAD;
      while (deg - o.start4 > 180) deg -= 360;
      while (deg - o.start4 < -180) deg += 360;
      const y = y0 + ((deg - o.start4) / o.range4) * (y1 - y0);
      actual.push([x, y]);
      worst = Math.max(worst, Math.abs(y - f(x)));
      // Transmission angle between coupler and rocker.
      const bx = a * Math.cos(t2);
      const by = a * Math.sin(t2);
      const cx = o.d + c * Math.cos(t4);
      const cy = c * Math.sin(t4);
      const mu = Math.acos(Math.max(-1, Math.min(1, ((bx - cx) * Math.cos(t4) + (by - cy) * Math.sin(t4)) / b))) / RAD;
      const tr = mu > 90 ? 180 - mu : mu;
      minTransmission = Math.min(minTransmission, tr);
      maxTransmission = Math.max(maxTransmission, tr);
    }
    const fields: Field[] = [
      { label: 'Input crank a', value: `${fmt(a, 5)} mm`, mono: true, tone: a < 0 ? 'warn' : undefined },
      { label: 'Coupler b', value: `${fmt(b, 5)} mm`, mono: true },
      { label: 'Output rocker c', value: `${fmt(c, 5)} mm`, mono: true, tone: c < 0 ? 'warn' : undefined },
      { label: 'Ground d', value: `${fmt(o.d, 5)} mm`, mono: true },
      { label: 'Precision points (Chebyshev)', value: cheb.map((x) => fmt(x, 4)).join(', '), mono: true },
      { label: 'Grashof', value: grashof ? 'yes: the shortest link can turn fully' : 'no: no link turns fully (triple rocker)', tone: grashof ? 'ok' : 'warn' },
      { label: 'Largest error over the range', value: `${fmt(worst, 4)} (in y)`, mono: true },
      { label: 'Transmission angle', value: actual.length ? `${fmt(minTransmission, 3)}° to ${fmt(maxTransmission, 3)}°` : '—', mono: true, tone: minTransmission < 40 ? 'warn' : 'ok' },
    ];
    const warnings: string[] = [];
    if (a < 0 || c < 0) warnings.push('A negative length means that link points the opposite way from the angle convention; the linkage still works with the link drawn 180° round.');
    if (actual.length < 61) warnings.push('The linkage cannot be assembled over part of the range (the loop does not close there).');
    if (minTransmission < 40) warnings.push('The transmission angle falls below 40°: the linkage will be stiff to drive or may jam near there.');
    const plot = xyPlot(
      [
        { name: 'wanted f(x)', points: desired },
        { name: 'linkage gives', points: actual, dash: true },
      ],
      { title: 'Function generated', xLabel: 'x', yLabel: 'y', width: 380, height: 260 },
    );
    // Linkage at the three precision points.
    const s = 150 / Math.max(...links);
    const ox = 400;
    const oy = 200;
    const parts: string[] = [];
    pairs.forEach(([t2], i) => {
      const t4 = outputAngle(a, b, c, o.d, t2, branch);
      if (t4 === null) return;
      const B = [ox + a * Math.cos(t2) * s, oy - a * Math.sin(t2) * s];
      const C = [ox + (o.d + c * Math.cos(t4)) * s, oy - c * Math.sin(t4) * s];
      const colour = ['#0072B2', '#E69F00', '#009E73'][i] as string;
      parts.push(
        `<path d='M${ox} ${oy}L${r2(B[0] as number)} ${r2(B[1] as number)}L${r2(C[0] as number)} ${r2(C[1] as number)}L${r2(ox + o.d * s)} ${oy}' fill='none' stroke='${colour}' stroke-width='2'/>`,
      );
    });
    parts.push(`<line x1='${ox}' y1='${oy}' x2='${r2(ox + o.d * s)}' y2='${oy}' stroke='#19222a' stroke-width='3'/>`);
    parts.push(label(ox, 30, 'Linkage at the three precision points', { size: 12, weight: 600 }));
    const svg = figure(760, 280, `<g>${plot.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}</g>${parts.join('')}`);
    return { fields, warnings, preview: { kind: 'svg', svg } };
  },
});
