import { fmt, logspace } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Normalised response (dB) of a sealed box: second-order high-pass at fc with Qtc. */
export const sealedResponse = (f: number, fc: number, qtc: number): number => {
  const x = (f / fc) ** 2;
  return 10 * Math.log10((x * x) / ((1 - x) ** 2 + x / (qtc * qtc)));
};

/** Vented box (Small 1973): fourth-order high-pass with box losses QL = 7. */
export function ventedResponse(f: number, fs: number, qts: number, vas: number, vb: number, fb: number): number {
  const ql = 7;
  const h = fb / fs;
  const alpha = vas / vb;
  const a1 = (ql + h * qts) / (Math.sqrt(h) * ql * qts);
  const a2 = (h + (alpha + 1 + h * h) * ql * qts) / (h * ql * qts);
  const a3 = (h * ql + qts) / (Math.sqrt(h) * ql * qts);
  const x = f / Math.sqrt(fs * fb);
  const re = x ** 4 - a2 * x * x + 1;
  const im = -a1 * x ** 3 + a3 * x;
  return 20 * Math.log10(x ** 4 / Math.hypot(re, im));
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'fs', label: 'Resonance fs', type: 'number', default: 32, min: 5, step: 1, unit: 'Hz' },
    { key: 'qts', label: 'Total Q (Qts)', type: 'number', default: 0.38, min: 0.1, max: 2, step: 0.01 },
    { key: 'vas', label: 'Equivalent volume Vas', type: 'number', default: 60, min: 0.1, step: 1, unit: 'L' },
    { key: 'sd', label: 'Cone area Sd', type: 'number', default: 210, min: 1, step: 5, unit: 'cm²' },
    { key: 'xmax', label: 'Linear excursion Xmax', type: 'number', default: 6, min: 0.1, step: 0.5, unit: 'mm' },
    {
      key: 'kind',
      label: 'Box',
      type: 'segmented',
      choices: [
        { value: 'sealed', label: 'Sealed' },
        { value: 'vented', label: 'Vented (bass reflex)' },
      ],
      default: 'vented',
    },
    // biome-ignore lint/suspicious/noApproximativeNumericConstant: the conventional rounded Butterworth alignment shown in the box
    { key: 'qtc', label: 'Target Qtc (sealed)', type: 'number', default: 0.707, min: 0.5, max: 1.5, step: 0.01, showIf: (v) => v.kind === 'sealed' },
    { key: 'port', label: 'Port diameter', type: 'number', default: 7, min: 1, step: 0.5, unit: 'cm', showIf: (v) => v.kind === 'vented' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const fields: Field[] = [
      { label: 'EBP (fs / Qes ≈ fs / Qts)', value: `${fmt(o.fs / o.qts, 4)}: ${o.fs / o.qts > 90 ? 'suits a vented box' : o.fs / o.qts < 50 ? 'suits a sealed box' : 'either box works'}`, mono: true },
    ];
    const f = logspace(10, 500, 300);
    let response: [number, number][];
    if (o.kind === 'sealed') {
      if (o.qtc <= o.qts) throw new Error('The target Qtc must be above the driver’s Qts.');
      const alpha = (o.qtc / o.qts) ** 2 - 1;
      const vb = o.vas / alpha;
      const fc = (o.fs * o.qtc) / o.qts;
      const f3 = fc * Math.sqrt((1 / (2 * o.qtc * o.qtc) - 1 + Math.sqrt((1 / (2 * o.qtc * o.qtc) - 1) ** 2 + 4)) / 2);
      fields.push(
        { label: 'Box volume (net)', value: `${fmt(vb, 4)} L`, mono: true, tone: 'ok' },
        { label: 'System resonance fc', value: `${fmt(fc, 4)} Hz`, mono: true },
        { label: '−3 dB point', value: `${fmt(f3, 4)} Hz`, mono: true },
      );
      response = f.map((x) => [x, sealedResponse(x, fc, o.qtc)]);
    } else {
      // QB3/SBB4-style alignment from Qts (Small's empirical fits).
      const vb = 15 * o.vas * o.qts ** 2.87;
      const fb = 0.42 * o.fs * o.qts ** -0.9;
      const f3 = 0.26 * o.fs * o.qts ** -1.4;
      const area = Math.PI * (o.port / 2) ** 2;
      // Port length (cm) by the Helmholtz formula with end correction.
      const length = (23562.5 * o.port ** 2) / (fb * fb * vb) - 0.732 * o.port;
      const volumeVelocity = o.sd * (o.xmax / 10) * 2 * Math.PI * fb; // cm³/s at fb, peak
      const portSpeed = volumeVelocity / area / 100;
      fields.push(
        { label: 'Box volume (net)', value: `${fmt(vb, 4)} L`, mono: true, tone: 'ok' },
        { label: 'Tuning frequency fb', value: `${fmt(fb, 4)} Hz`, mono: true },
        { label: '−3 dB point', value: `${fmt(f3, 4)} Hz`, mono: true },
        {
          label: 'Port length',
          value: length > 0 ? `${fmt(length, 4)} cm for a ${fmt(o.port, 3)} cm round port` : 'the port is too small for this box: make it wider',
          mono: true,
          tone: length > 0 ? undefined : 'bad',
        },
        { label: 'Port air speed at full excursion', value: `${fmt(portSpeed, 4)} m/s`, mono: true, tone: portSpeed > 17 ? 'warn' : 'ok' },
      );
      response = f.map((x) => [x, ventedResponse(x, o.fs, o.qts, o.vas, vb, fb)]);
    }
    const warnings = ['Small-signal Thiele–Small model; room gain, box losses and driver non-linearity are not included.'];
    if (fields.some((x) => x.label.startsWith('Port air') && x.tone === 'warn')) warnings.push('Air in the port above about 17 m/s chuffs audibly: use a wider (and so longer) port.');
    return {
      fields,
      warnings,
      preview: {
        kind: 'svg',
        svg: xyPlot([{ points: response }], { title: 'Low-frequency response', xLabel: 'Frequency (Hz)', yLabel: 'dB', logX: true, yMin: -30, yMax: 6, hlines: [{ y: -3, label: '−3 dB' }] }),
      },
    };
  },
});
