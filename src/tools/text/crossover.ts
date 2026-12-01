import { type Complex, cAbs, cAdd, cDiv, cMul, fmt, logspace } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Component values for passive crossovers into a resistive load R at fc (Hz). */
export function components(order: number, kind: 'butterworth' | 'lr', R: number, fc: number) {
  const w = 2 * Math.PI * fc;
  switch (`${order}${kind}`) {
    case '1butterworth':
    case '1lr':
      return { low: [{ L: R / w }], high: [{ C: 1 / (w * R) }] };
    case '2butterworth':
      return { low: [{ L: (Math.SQRT2 * R) / w }, { C: 1 / (Math.SQRT2 * w * R) }], high: [{ C: 1 / (Math.SQRT2 * w * R) }, { L: (Math.SQRT2 * R) / w }] };
    case '2lr':
      return { low: [{ L: (2 * R) / w }, { C: 1 / (2 * w * R) }], high: [{ C: 1 / (2 * w * R) }, { L: (2 * R) / w }] };
    case '3butterworth':
      return { low: [{ L: (1.5 * R) / w }, { C: 4 / (3 * w * R) }, { L: R / (2 * w) }], high: [{ C: 2 / (3 * w * R) }, { L: (3 * R) / (4 * w) }, { C: 2 / (w * R) }] };
    default:
      // 4th-order Linkwitz-Riley: ladder values solved from (s² + √2 s + 1)² into a resistive load.
      return {
        low: [{ L: (1.8856 * R) / w }, { C: 1.591 / (w * R) }, { L: (0.9428 * R) / w }, { C: 0.35355 / (w * R) }],
        high: [{ C: 0.53033 / (w * R) }, { L: (0.62854 * R) / w }, { C: 1.06066 / (w * R) }, { L: (2.82843 * R) / w }],
      };
  }
}

/** Gain (dB) of a ladder (series element first, then shunt, alternately) driving the load R. */
export function ladderGain(parts: readonly ({ L: number } | { C: number })[], R: number, f: number): number {
  const s: Complex = [0, 2 * Math.PI * f];
  const z = (p: { L: number } | { C: number }): Complex => ('L' in p ? cMul(s, [p.L, 0]) : cDiv([1, 0], cMul(s, [p.C, 0])));
  // ABCD chain: series Z is [[1, Z], [0, 1]]; shunt Z is [[1, 0], [1/Z, 1]].
  let A: Complex = [1, 0];
  let B: Complex = [0, 0];
  let C: Complex = [0, 0];
  let D: Complex = [1, 0];
  parts.forEach((part, i) => {
    const zi = z(part);
    if (i % 2 === 0) {
      B = cAdd(cMul(A, zi), B);
      D = cAdd(cMul(C, zi), D);
    } else {
      const y = cDiv([1, 0], zi);
      A = cAdd(A, cMul(B, y));
      C = cAdd(C, cMul(D, y));
    }
  });
  // Vout / Vin = R / (A R + B).
  return 20 * Math.log10(cAbs(cDiv([R, 0], cAdd(cMul(A, [R, 0]), B))));
}

const unit = (p: { L: number } | { C: number }) => ('L' in p ? `${fmt(p.L * 1000, 4)} mH` : `${fmt(p.C * 1e6, 4)} µF`);

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'fc', label: 'Crossover frequency', type: 'number', default: 2500, min: 20, step: 50, unit: 'Hz' },
    { key: 'woofer', label: 'Woofer impedance', type: 'number', default: 8, min: 1, step: 0.5, unit: 'Ω' },
    { key: 'tweeter', label: 'Tweeter impedance', type: 'number', default: 6, min: 1, step: 0.5, unit: 'Ω' },
    {
      key: 'type',
      label: 'Type',
      type: 'select',
      choices: [
        { value: '1butterworth', label: '1st order (6 dB/octave)' },
        { value: '2lr', label: '2nd order Linkwitz–Riley (12 dB/oct)' },
        { value: '2butterworth', label: '2nd order Butterworth' },
        { value: '3butterworth', label: '3rd order Butterworth (18 dB/oct)' },
        { value: '4lr', label: '4th order Linkwitz–Riley (24 dB/oct)' },
      ],
      default: '2lr',
    },
    { key: 'sensitivity', label: 'Tweeter louder than the woofer by', type: 'number', default: 3, min: 0, max: 20, step: 0.5, unit: 'dB' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const order = Number(o.type[0]);
    const kind = o.type.endsWith('lr') ? 'lr' : 'butterworth';
    const low = components(order, kind, o.woofer, o.fc).low;
    const high = components(order, kind, o.tweeter, o.fc).high;
    const fields: Field[] = [
      { label: 'Woofer (low-pass), from the amplifier', value: low.map((p, i) => `${i % 2 ? 'shunt' : 'series'} ${unit(p)}`).join(', '), mono: true },
      { label: 'Tweeter (high-pass), from the amplifier', value: high.map((p, i) => `${i % 2 ? 'shunt' : 'series'} ${unit(p)}`).join(', '), mono: true },
    ];
    if (o.sensitivity > 0) {
      const k = 10 ** (-o.sensitivity / 20);
      fields.push({ label: `L-pad for −${o.sensitivity} dB on the tweeter`, value: `series ${fmt(o.tweeter * (1 - k), 4)} Ω, shunt ${fmt((o.tweeter * k) / (1 - k), 4)} Ω`, mono: true });
    }
    if (kind === 'lr' && order === 2) fields.push({ label: 'Polarity', value: 'connect the tweeter reversed (2nd-order filters are 180° apart at fc)' });
    const f = logspace(20, 20000, 300);
    const lowCurve = f.map((x) => [x, ladderGain(low, o.woofer, x)] as [number, number]);
    const highCurve = f.map((x) => [x, ladderGain(high, o.tweeter, x)] as [number, number]);
    const svg = xyPlot(
      [
        { name: 'woofer', points: lowCurve },
        { name: 'tweeter', points: highCurve },
      ],
      { title: 'Filter response into resistive loads', xLabel: 'Frequency (Hz)', yLabel: 'dB', logX: true, yMin: -40, yMax: 3, vlines: [{ x: o.fc, label: 'fc' }] },
    );
    return {
      fields,
      warnings: ['Values assume purely resistive drivers; add an impedance (Zobel) network for the woofer’s rising impedance, and check the result with measurements.'],
      preview: { kind: 'svg', svg },
    };
  },
});
