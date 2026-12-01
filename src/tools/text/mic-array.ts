import { fmt } from '../../lib/eng/num';
import { polarPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Polar patterns of single microphones: sensitivity at angle θ (0 = on axis). */
export const PATTERNS: Readonly<Record<string, [string, number]>> = {
  omni: ['Omnidirectional', 1],
  subcardioid: ['Subcardioid', 0.7],
  cardioid: ['Cardioid', 0.5],
  supercardioid: ['Supercardioid', 0.37],
  hypercardioid: ['Hypercardioid', 0.25],
  figure8: ['Figure of eight', 0],
};

export const single = (a: number, theta: number): number => Math.abs(a + (1 - a) * Math.cos(theta));

/** Delay-and-sum array response at angle θ for frequency f (Hz), steered to angle φ. */
export function arrayGain(positions: readonly [number, number][], f: number, theta: number, steer: number, c = 343): number {
  const k = (2 * Math.PI * f) / c;
  let re = 0;
  let im = 0;
  for (const [x, y] of positions) {
    const phase = k * (x * (Math.sin(theta) - Math.sin(steer)) + y * (Math.cos(theta) - Math.cos(steer)));
    re += Math.cos(phase);
    im += Math.sin(phase);
  }
  return Math.hypot(re, im) / positions.length;
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'pattern', label: 'Each microphone', type: 'select', choices: Object.entries(PATTERNS).map(([value, p]) => ({ value, label: p[0] })), default: 'omni' },
    {
      key: 'layout',
      label: 'Array',
      type: 'segmented',
      choices: [
        { value: 'single', label: 'One microphone' },
        { value: 'line', label: 'Line' },
        { value: 'circle', label: 'Circle' },
      ],
      default: 'line',
    },
    { key: 'count', label: 'Microphones', type: 'number', default: 6, min: 2, max: 64, step: 1, showIf: (v) => v.layout !== 'single' },
    { key: 'spacing', label: 'Spacing (line) or radius (circle)', type: 'number', default: 40, min: 1, step: 1, unit: 'mm', showIf: (v) => v.layout !== 'single' },
    { key: 'freq', label: 'Frequency', type: 'number', default: 2000, min: 20, step: 100, unit: 'Hz' },
    { key: 'steer', label: 'Steer towards', type: 'number', default: 0, min: -90, max: 90, step: 5, unit: '°', showIf: (v) => v.layout !== 'single' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const a = (PATTERNS[o.pattern] as [string, number])[1];
    const positions: [number, number][] =
      o.layout === 'single'
        ? [[0, 0]]
        : o.layout === 'line'
          ? Array.from({ length: o.count }, (_, i) => [((i - (o.count - 1) / 2) * o.spacing) / 1000, 0])
          : Array.from({ length: o.count }, (_, i) => [(o.spacing / 1000) * Math.cos((2 * Math.PI * i) / o.count), (o.spacing / 1000) * Math.sin((2 * Math.PI * i) / o.count)]);
    const steer = (o.steer * Math.PI) / 180;
    const gain = (theta: number) => single(a, theta) * arrayGain(positions, o.freq, theta, steer);
    const points: [number, number][] = [];
    for (let d = 0; d <= 360; d += 1) points.push([(d * Math.PI) / 180, gain((d * Math.PI) / 180)]);
    const dB = (v: number) => Math.max(0, 40 + 20 * Math.log10(Math.max(v, 1e-6)));
    // Directivity index by integrating over the horizontal plane (2D approximation).
    const mean = points.reduce((s, [, v]) => s + v * v, 0) / points.length;
    const onAxis = gain(steer) ** 2;
    const lambda = 343 / o.freq;
    const fields: Field[] = [
      { label: 'On-axis response', value: `${fmt(20 * Math.log10(Math.max(gain(steer), 1e-9)), 4)} dB`, mono: true },
      { label: 'Directivity (horizontal plane)', value: `${fmt(10 * Math.log10(onAxis / mean), 4)} dB`, mono: true },
      { label: 'Rear rejection (180°)', value: `${fmt(20 * Math.log10(Math.max(gain(steer + Math.PI), 1e-6) / Math.max(gain(steer), 1e-9)), 4)} dB`, mono: true },
      { label: 'Wavelength', value: `${fmt(lambda * 1000, 4)} mm`, mono: true },
    ];
    const warnings: string[] = [];
    if (o.layout === 'line' && o.spacing / 1000 > lambda / 2)
      warnings.push(`Spacing above half a wavelength (${fmt((lambda * 1000) / 2, 4)} mm) gives grating lobes: extra beams in other directions.`);
    return {
      fields,
      warnings,
      preview: {
        kind: 'svg',
        svg: polarPlot([{ name: 'response (dB, 40 dB range)', points: points.map(([t, v]) => [t, dB(v)] as [number, number]) }], {
          title: `Pickup at ${o.freq} Hz, 0° straight ahead`,
          rMax: 40,
          rings: [10, 20, 30, 40],
          ringLabel: (r) => `${r - 40} dB`,
        }),
      },
    };
  },
});
