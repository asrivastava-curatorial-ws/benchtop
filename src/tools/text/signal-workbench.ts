import { compileFn } from '../../lib/eng/expr';
import { fft, fmt, nextPow2, numbers, spectrum, type WindowName } from '../../lib/eng/num';
import { COLORS, stackFigures, xyPlot } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';
import { biquad, firTaps } from './dsp-filter';
import { peaks } from './vibration-spectrum';

export function filterSignal(x: readonly number[], b: readonly number[], a: readonly number[]): number[] {
  const y: number[] = [];
  for (let n = 0; n < x.length; n++) {
    let acc = 0;
    for (let k = 0; k < b.length; k++) acc += (b[k] ?? 0) * (x[n - k] ?? 0);
    for (let k = 1; k < a.length; k++) acc -= (a[k] ?? 0) * (y[n - k] ?? 0);
    y.push(acc);
  }
  return y;
}

export function convolve(x: readonly number[], h: readonly number[]): number[] {
  const n = x.length + h.length - 1;
  const size = nextPow2(n);
  const ar = new Float64Array(size);
  const ai = new Float64Array(size);
  const br = new Float64Array(size);
  const bi = new Float64Array(size);
  x.forEach((v, i) => {
    ar[i] = v;
  });
  h.forEach((v, i) => {
    br[i] = v;
  });
  fft(ar, ai);
  fft(br, bi);
  for (let i = 0; i < size; i++) {
    const re = (ar[i] ?? 0) * (br[i] ?? 0) - (ai[i] ?? 0) * (bi[i] ?? 0);
    const im = (ar[i] ?? 0) * (bi[i] ?? 0) + (ai[i] ?? 0) * (br[i] ?? 0);
    ar[i] = re;
    ai[i] = im;
  }
  fft(ar, ai, true);
  return Array.from(ar.subarray(0, n));
}

/** Analytic-signal envelope via the FFT (Hilbert transform). */
export function envelope(x: readonly number[]): number[] {
  const size = nextPow2(x.length);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  x.forEach((v, i) => {
    re[i] = v;
  });
  fft(re, im);
  for (let i = 1; i < size / 2; i++) {
    re[i] = (re[i] ?? 0) * 2;
    im[i] = (im[i] ?? 0) * 2;
  }
  for (let i = size / 2 + 1; i < size; i++) {
    re[i] = 0;
    im[i] = 0;
  }
  fft(re, im, true);
  return x.map((_, i) => Math.hypot(re[i] ?? 0, im[i] ?? 0));
}

export default defineTextTool({
  input: { label: 'Samples (numbers, or the last column of CSV) — leave empty to generate', placeholder: 'Leave empty to use the expression' },
  input2: { label: 'Second signal or kernel (for convolution and correlation)' },
  output: { label: 'Result' },
  options: [
    { key: 'expr', label: 'Generate x(t) when the input is empty', type: 'text', default: 'sin(2*pi*50*t) + 0.5*sin(2*pi*120*t) + 0.2*random()', mono: true, wide: true },
    { key: 'rate', label: 'Sample rate', type: 'number', default: 1000, min: 1, step: 100, unit: 'Hz' },
    { key: 'duration', label: 'Duration (generated)', type: 'number', default: 1, min: 0.001, step: 0.1, unit: 's' },
    {
      key: 'op',
      label: 'Operation',
      type: 'select',
      choices: [
        { value: 'spectrum', label: 'Spectrum (FFT)' },
        { value: 'filter', label: 'Filter' },
        { value: 'convolve', label: 'Convolve with the second signal' },
        { value: 'correlate', label: 'Cross-correlate with the second signal' },
        { value: 'envelope', label: 'Envelope (Hilbert)' },
        { value: 'resample', label: 'Resample' },
      ],
      default: 'spectrum',
    },
    { key: 'window', label: 'Window', type: 'select', choices: ['hann', 'hamming', 'blackman', 'flattop', 'rectangular'], default: 'hann', showIf: (v) => v.op === 'spectrum' },
    { key: 'kind', label: 'Filter', type: 'select', choices: ['lowpass', 'highpass', 'bandpass', 'notch'], default: 'lowpass', showIf: (v) => v.op === 'filter' },
    {
      key: 'design',
      label: 'Filter design',
      type: 'segmented',
      choices: [
        { value: 'fir', label: 'FIR (windowed sinc)' },
        { value: 'iir', label: 'IIR biquad' },
      ],
      default: 'fir',
      showIf: (v) => v.op === 'filter',
    },
    { key: 'f1', label: 'Cut-off / centre', type: 'number', default: 80, min: 0.01, step: 1, unit: 'Hz', showIf: (v) => v.op === 'filter' },
    { key: 'f2', label: 'Upper edge (FIR band)', type: 'number', default: 200, min: 0.01, step: 1, unit: 'Hz', showIf: (v) => v.op === 'filter' && v.design === 'fir' },
    { key: 'taps', label: 'FIR taps', type: 'number', default: 101, min: 3, max: 4001, step: 2, showIf: (v) => v.op === 'filter' && v.design === 'fir' },
    { key: 'newRate', label: 'New sample rate', type: 'number', default: 500, min: 1, step: 50, unit: 'Hz', showIf: (v) => v.op === 'resample' },
  ],
  runOnEmpty: true,
  async run(input, o, ctx) {
    const fs = o.rate;
    let x: number[];
    if (input.trim()) {
      x = input
        .split('\n')
        .map((l) => numbers(l))
        .filter((r) => r.length)
        .map((r) => r[r.length - 1] ?? 0);
    } else {
      const f = await compileFn(o.expr, ['t']);
      const n = Math.min(1_000_000, Math.round(o.duration * fs));
      x = Array.from({ length: n }, (_, i) => f(i / fs));
    }
    if (x.length < 4) throw new ToolError('Give at least four samples.');
    if (!x.every(Number.isFinite)) throw new ToolError('Some samples are not numbers.');
    const rms = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
    const peak = Math.max(...x.map(Math.abs));
    const fields: Field[] = [
      { label: 'Samples', value: x.length.toLocaleString('en') },
      { label: 'Duration', value: `${fmt(x.length / fs, 4)} s` },
      { label: 'RMS', value: fmt(rms, 5) },
      { label: 'Peak', value: fmt(peak, 5) },
      { label: 'Crest factor', value: rms ? fmt(peak / rms, 4) : '—' },
    ];
    const timePlot = (series: { name: string; y: readonly number[]; color?: string }[], title: string): string =>
      xyPlot(
        series.map((s, k) => ({ name: s.name, points: s.y.slice(0, 4000).map((v, i) => [i / fs, v] as [number, number]), color: s.color ?? COLORS[k] })),
        { title, xLabel: 'time (s)', yLabel: 'amplitude', height: 240 },
      );
    if (o.op === 'spectrum') {
      const s = spectrum(x, fs, o.window as WindowName);
      const top = peaks(s.f, s.amplitude, 8);
      fields.push({ label: 'Strongest frequency', value: `${fmt(top[0]?.f ?? 0, 5)} Hz` }, { label: 'Resolution', value: `${fmt(fs / nextPow2(x.length), 4)} Hz` });
      const lines = [
        'Peaks:',
        ...top.map((p) => `  ${fmt(p.f, 6).padStart(10)} Hz   amplitude ${fmt(p.a, 4)}`),
        '',
        'frequency Hz,amplitude',
        ...s.f.map((f, i) => `${fmt(f, 6)},${fmt(s.amplitude[i] ?? 0, 6)}`),
      ];
      return {
        output: lines.join('\n'),
        fields,
        preview: {
          kind: 'svg',
          svg: stackFigures([
            timePlot([{ name: 'x(t)', y: x }], 'Signal'),
            xyPlot([{ name: 'amplitude', points: s.f.map((f, i) => [f, s.amplitude[i] ?? 0] as [number, number]), color: COLORS[0] }], {
              title: 'Spectrum',
              xLabel: 'frequency (Hz)',
              yLabel: 'amplitude',
              height: 240,
            }),
          ]),
        },
      };
    }
    if (o.op === 'filter') {
      let y: number[];
      let label: string;
      if (o.design === 'fir') {
        const taps = firTaps(o.kind, fs, o.f1, o.f2, Math.round(o.taps), 'hamming');
        y = filterSignal(x, taps, [1]);
        const delay = (taps.length - 1) / 2;
        y = [...y.slice(delay), ...new Array<number>(delay).fill(0)];
        label = `${taps.length}-tap FIR ${o.kind} (delay compensated)`;
      } else {
        const [b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0] = biquad(o.kind, fs, o.f1, Math.SQRT1_2, 0);
        y = filterSignal(x, [b0, b1, b2], [1, a1, a2]);
        label = `biquad ${o.kind} at ${o.f1} Hz (Q 0.707)`;
      }
      if (o.f1 >= fs / 2) throw new ToolError(`The cut-off must be below half the sample rate (${fs / 2} Hz).`);
      fields.push({ label: 'Filter', value: label }, { label: 'Output RMS', value: fmt(Math.sqrt(y.reduce((s, v) => s + v * v, 0) / y.length), 5) });
      return {
        output: y.map((v) => fmt(v, 8)).join('\n'),
        fields,
        preview: {
          kind: 'svg',
          svg: timePlot(
            [
              { name: 'input', y: x, color: '#9fb3c8' },
              { name: 'filtered', y, color: COLORS[0] },
            ],
            label,
          ),
        },
      };
    }
    if (o.op === 'convolve' || o.op === 'correlate') {
      const h = ctx.input2
        .split('\n')
        .map((l) => numbers(l))
        .filter((r) => r.length)
        .map((r) => r[r.length - 1] ?? 0);
      if (h.length === 0) throw new ToolError('Put the second signal or kernel in the second pane.');
      const y = o.op === 'convolve' ? convolve(x, h) : convolve(x, [...h].reverse());
      if (o.op === 'correlate') {
        let best = 0;
        y.forEach((v, i) => {
          if (Math.abs(v) > Math.abs(y[best] ?? 0)) best = i;
        });
        const lag = best - (h.length - 1);
        fields.push({ label: 'Best lag', value: `${lag} samples (${fmt(lag / fs, 5)} s)` });
      }
      return {
        output: y.map((v) => fmt(v, 8)).join('\n'),
        fields,
        preview: {
          kind: 'svg',
          svg: timePlot([{ name: o.op === 'convolve' ? 'x * h' : 'cross-correlation', y }], o.op === 'convolve' ? 'Convolution' : 'Cross-correlation (index − kernel length + 1 = lag)'),
        },
      };
    }
    if (o.op === 'envelope') {
      const env = envelope(x);
      return {
        output: env.map((v) => fmt(v, 8)).join('\n'),
        fields,
        preview: {
          kind: 'svg',
          svg: timePlot(
            [
              { name: 'signal', y: x, color: '#9fb3c8' },
              { name: 'envelope', y: env, color: COLORS[3] },
            ],
            'Envelope',
          ),
        },
      };
    }
    const ratio = o.newRate / fs;
    const n = Math.max(2, Math.round(x.length * ratio));
    let src = x;
    if (ratio < 1) {
      const taps = firTaps('lowpass', fs, (o.newRate / 2) * 0.9, 0, 63, 'hamming');
      src = filterSignal(x, taps, [1]);
      src = [...src.slice(31), ...new Array<number>(31).fill(0)];
    }
    const y = Array.from({ length: n }, (_, i) => {
      const pos = i / ratio;
      const k = Math.floor(pos);
      const f = pos - k;
      return (src[k] ?? 0) * (1 - f) + (src[k + 1] ?? src[k] ?? 0) * f;
    });
    fields.push({ label: 'New length', value: n.toLocaleString('en') });
    return { output: y.map((v) => fmt(v, 8)).join('\n'), fields, warnings: ratio < 1 ? ['An anti-aliasing low-pass filter was applied before downsampling.'] : [] };
  },
});
