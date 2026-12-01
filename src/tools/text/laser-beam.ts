import { fmt, linspace } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Gaussian beam radius w(z) for waist w0 (m), wavelength (m) and beam quality M². */
export const beamRadius = (z: number, w0: number, lambda: number, m2 = 1): number => w0 * Math.sqrt(1 + (z / ((Math.PI * w0 * w0) / (m2 * lambda))) ** 2);
export const rayleigh = (w0: number, lambda: number, m2 = 1): number => (Math.PI * w0 * w0) / (m2 * lambda);

/** Waist after a thin lens of focal length f, for a waist w0 at distance d before it (Self's formula). */
export function focus(w0: number, d: number, f: number, lambda: number, m2: number): { w: number; at: number } {
  const zr = rayleigh(w0, lambda, m2);
  const denominator = (1 - d / f) ** 2 + (zr / f) ** 2;
  return { w: w0 / Math.sqrt(denominator), at: f * (1 + (d / f - 1) / denominator) };
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'lambda', label: 'Wavelength', type: 'number', default: 1064, min: 100, step: 1, unit: 'nm' },
    { key: 'w0', label: 'Waist radius w₀ (1/e²)', type: 'number', default: 1, min: 0.0001, step: 0.1, unit: 'mm' },
    { key: 'm2', label: 'Beam quality M²', type: 'number', default: 1.2, min: 1, step: 0.1 },
    { key: 'power', label: 'Power', type: 'number', default: 5, min: 0, step: 0.5, unit: 'W' },
    { key: 'distance', label: 'Distance to a lens (0 for none)', type: 'number', default: 500, min: 0, step: 10, unit: 'mm' },
    { key: 'f', label: 'Lens focal length', type: 'number', default: 100, min: 0.1, step: 1, unit: 'mm' },
    { key: 'range', label: 'Plot over', type: 'number', default: 800, min: 1, step: 50, unit: 'mm' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const lambda = o.lambda * 1e-9;
    const w0 = o.w0 / 1000;
    const zr = rayleigh(w0, lambda, o.m2);
    const divergence = (o.m2 * lambda) / (Math.PI * w0);
    const fields: Field[] = [
      { label: 'Rayleigh range z_R', value: `${fmt(zr * 1000, 5)} mm`, mono: true },
      { label: 'Half-angle divergence θ', value: `${fmt(divergence * 1000, 5)} mrad (full ${fmt(2 * divergence * 1000, 5)} mrad)`, mono: true },
      { label: 'Beam parameter product', value: `${fmt(w0 * divergence * 1e6, 5)} mm·mrad`, mono: true },
      { label: 'Peak intensity at the waist', value: `${fmt((2 * o.power) / (Math.PI * w0 * w0) / 1e4, 5)} W/cm²`, mono: true },
      { label: 'Radius at 1 m', value: `${fmt(beamRadius(1, w0, lambda, o.m2) * 1000, 5)} mm`, mono: true },
    ];
    const series = [{ name: 'beam radius', points: linspace(0, o.range, 300).map((z) => [z, beamRadius(z / 1000, w0, lambda, o.m2) * 1000] as [number, number]) }];
    if (o.distance > 0 && o.distance < o.range) {
      const after = focus(w0, o.distance / 1000, o.f / 1000, lambda, o.m2);
      fields.push(
        { label: 'Focused waist radius', value: `${fmt(after.w * 1e6, 5)} µm`, mono: true, tone: 'ok' },
        { label: 'Focus after the lens', value: `${fmt(after.at * 1000, 5)} mm`, mono: true },
        { label: 'Depth of focus (2 z_R)', value: `${fmt(2 * rayleigh(after.w, lambda, o.m2) * 1000, 5)} mm`, mono: true },
        { label: 'Peak intensity at the focus', value: `${fmt((2 * o.power) / (Math.PI * after.w * after.w) / 1e4, 5)} W/cm²`, mono: true },
      );
      (series[0] as { points: [number, number][] }).points = (series[0] as { points: [number, number][] }).points.filter(([z]) => z <= o.distance);
      series.push({
        name: 'after the lens',
        points: linspace(o.distance, o.range, 300).map((z) => [z, beamRadius((z - o.distance) / 1000 - after.at, after.w, lambda, o.m2) * 1000] as [number, number]),
      });
    }
    const svg = xyPlot([...series, ...series.map((s) => ({ points: s.points.map(([z, w]) => [z, -w] as [number, number]), color: '#0072B2', dash: true }))], {
      title: 'Beam envelope (1/e² radius)',
      xLabel: 'Distance (mm)',
      yLabel: 'Radius (mm)',
      vlines: o.distance > 0 ? [{ x: o.distance, label: `lens f = ${o.f} mm` }] : [],
    });
    return { fields, warnings: ['Laser safety: beams above class 1 can injure eyes, including from reflections. Use the right eyewear and beam stops.'], preview: { kind: 'svg', svg } };
  },
});
