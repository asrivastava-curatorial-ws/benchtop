import { fmt, mean, numberRows, spectrum, type WindowName } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** A synthetic recording: running speed 1×, 2× (misalignment), a bearing tone and noise. */
function sample(): string {
  const rate = 2048;
  const lines = ['# time s, velocity mm/s (sampled at 2048 Hz)'];
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  for (let i = 0; i < 2048; i++) {
    const t = i / rate;
    const v = 4 * Math.sin(2 * Math.PI * 24.5 * t) + 2.2 * Math.sin(2 * Math.PI * 49 * t + 0.6) + 0.8 * Math.sin(2 * Math.PI * 163.7 * t) + random();
    lines.push(`${t.toFixed(6)}, ${v.toFixed(4)}`);
  }
  return lines.join('\n');
}

const SAMPLE = sample();

/** The largest local maxima of an amplitude spectrum. */
export function peaks(f: readonly number[], a: readonly number[], count: number): { f: number; a: number }[] {
  const found: { f: number; a: number }[] = [];
  for (let i = 1; i < a.length - 1; i++) {
    const v = a[i] as number;
    if (v > (a[i - 1] as number) && v >= (a[i + 1] as number)) {
      // Parabolic interpolation of the peak position.
      const y0 = a[i - 1] as number;
      const y2 = a[i + 1] as number;
      const delta = (0.5 * (y0 - y2)) / (y0 - 2 * v + y2 || 1);
      const df = (f[1] as number) - (f[0] as number);
      found.push({ f: (f[i] as number) + delta * df, a: v - 0.25 * (y0 - y2) * delta });
    }
  }
  return found.sort((x, y) => y.a - x.a).slice(0, count);
}

export default defineTextTool({
  input: { label: 'Signal: time and value, or one value per line', sample: SAMPLE, placeholder: '0.000, 1.23\n0.001, 1.19\n…' },
  output: { label: 'Spectrum (CSV)' },
  options: [
    { key: 'rate', label: 'Sample rate (when there is one column)', type: 'number', default: 2048, min: 1, step: 1, unit: 'Hz' },
    { key: 'window', label: 'Window', type: 'select', choices: ['hann', 'hamming', 'blackman', 'flattop', 'rectangular'], default: 'hann' },
    { key: 'rpm', label: 'Running speed (for orders)', type: 'number', default: 1470, min: 0, step: 10, unit: 'rpm' },
    {
      key: 'units',
      label: 'Units of the signal',
      type: 'select',
      choices: [
        { value: 'mm/s', label: 'Velocity mm/s' },
        { value: 'g', label: 'Acceleration g' },
        { value: 'm/s²', label: 'Acceleration m/s²' },
        { value: 'µm', label: 'Displacement µm' },
        { value: 'unit', label: 'Other' },
      ],
      default: 'mm/s',
    },
    { key: 'peaks', label: 'Peaks to list', type: 'number', default: 8, min: 1, max: 40, step: 1 },
  ],
  run(input, o) {
    const rows = numberRows(input);
    if (rows.length < 16) throw new Error('Give at least 16 samples.');
    let values: number[];
    let rate = o.rate;
    if ((rows[0] as number[]).length >= 2) {
      values = rows.map((r) => r[1] as number);
      const dt = ((rows[rows.length - 1] as number[])[0] as number) - ((rows[0] as number[])[0] as number);
      if (dt > 0) rate = (rows.length - 1) / dt;
    } else values = rows.map((r) => r[0] as number);
    const m = mean(values);
    const rms = Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / values.length);
    const peak = Math.max(...values.map((v) => Math.abs(v - m)));
    const kurtosis = values.reduce((s, v) => s + (v - m) ** 4, 0) / values.length / rms ** 4;
    const { f, amplitude } = spectrum(values, rate, o.window as WindowName);
    const top = peaks(f, amplitude, o.peaks);
    const run = o.rpm / 60;
    const fields: Field[] = [
      { label: 'Samples and rate', value: `${values.length} at ${fmt(rate, 6)} Hz (${fmt(values.length / rate, 4)} s)`, mono: true },
      { label: 'Resolution', value: `${fmt((f[1] as number) - (f[0] as number), 4)} Hz per line`, mono: true },
      { label: 'Overall RMS', value: `${fmt(rms, 4)} ${o.units}`, mono: true },
      { label: 'Crest factor', value: fmt(peak / rms, 4), mono: true, tone: peak / rms > 5 ? 'warn' : undefined },
      { label: 'Kurtosis', value: fmt(kurtosis, 4), mono: true, tone: kurtosis > 4 ? 'warn' : undefined },
    ];
    if (o.units === 'mm/s') {
      const zone = rms <= 1.4 ? 'A (newly commissioned)' : rms <= 2.8 ? 'B (unrestricted long-term operation)' : rms <= 4.5 ? 'C (restricted operation)' : 'D (damage likely)';
      fields.push({ label: 'Zone (ISO 10816-3 group 2, rigid mount)', value: zone, tone: rms > 4.5 ? 'bad' : rms > 2.8 ? 'warn' : 'ok' });
    }
    for (const p of top) fields.push({ label: `${fmt(p.f, 5)} Hz${run > 0 ? ` (${fmt(p.f / run, 3)}×)` : ''}`, value: `${fmt(p.a, 4)} ${o.units} peak`, mono: true });
    const warnings: string[] = [];
    if (kurtosis > 4) warnings.push('High kurtosis means impacts: look for bearing defects or looseness.');
    const orders = run > 0 ? [1, 2, 3, 4].map((k) => ({ x: k * run, label: `${k}×`, color: '#b7861b' })).filter((l) => l.x < rate / 2) : [];
    const svg = xyPlot([{ points: f.map((x, i) => [x, amplitude[i] as number] as [number, number]) }], {
      title: 'Amplitude spectrum',
      xLabel: 'Frequency (Hz)',
      yLabel: `Amplitude (${o.units})`,
      includeZero: true,
      vlines: orders,
    });
    const csv = ['Frequency Hz,Amplitude', ...f.map((x, i) => `${fmt(x, 6)},${fmt(amplitude[i] as number, 6)}`)].join('\n');
    return { fields, warnings, output: csv, preview: { kind: 'svg', svg }, filename: 'spectrum.csv' };
  },
});
