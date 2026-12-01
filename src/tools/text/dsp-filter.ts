import { fmt, linspace } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** RBJ Audio EQ Cookbook biquad coefficients, normalised so a0 = 1: [b0, b1, b2, a1, a2]. */
export function biquad(kind: string, fs: number, f0: number, q: number, gainDb: number): number[] {
  const w = (2 * Math.PI * f0) / fs;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const A = 10 ** (gainDb / 40);
  let b: number[];
  let a: number[];
  switch (kind) {
    case 'lowpass':
      b = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
      a = [1 + alpha, -2 * cos, 1 - alpha];
      break;
    case 'highpass':
      b = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
      a = [1 + alpha, -2 * cos, 1 - alpha];
      break;
    case 'bandpass':
      b = [alpha, 0, -alpha];
      a = [1 + alpha, -2 * cos, 1 - alpha];
      break;
    case 'notch':
      b = [1, -2 * cos, 1];
      a = [1 + alpha, -2 * cos, 1 - alpha];
      break;
    case 'peaking':
      b = [1 + alpha * A, -2 * cos, 1 - alpha * A];
      a = [1 + alpha / A, -2 * cos, 1 - alpha / A];
      break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b = [A * (A + 1 - (A - 1) * cos + s), 2 * A * (A - 1 - (A + 1) * cos), A * (A + 1 - (A - 1) * cos - s)];
      a = [A + 1 + (A - 1) * cos + s, -2 * (A - 1 + (A + 1) * cos), A + 1 + (A - 1) * cos - s];
      break;
    }
    default: {
      const s = 2 * Math.sqrt(A) * alpha;
      b = [A * (A + 1 + (A - 1) * cos + s), -2 * A * (A - 1 + (A + 1) * cos), A * (A + 1 + (A - 1) * cos - s)];
      a = [A + 1 - (A - 1) * cos + s, 2 * (A - 1 - (A + 1) * cos), A + 1 - (A - 1) * cos - s];
    }
  }
  const a0 = a[0] as number;
  return [(b[0] as number) / a0, (b[1] as number) / a0, (b[2] as number) / a0, (a[1] as number) / a0, (a[2] as number) / a0];
}

/** Windowed-sinc FIR taps (odd length) for low-pass, high-pass, band-pass or band-stop. */
export function firTaps(kind: string, fs: number, f1: number, f2: number, taps: number, window: string): number[] {
  const n = taps % 2 ? taps : taps + 1;
  const m = (n - 1) / 2;
  const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
  const lp = (fc: number, i: number) => 2 * (fc / fs) * sinc(2 * (fc / fs) * (i - m));
  const w = (i: number) => {
    const x = (2 * Math.PI * i) / (n - 1);
    if (window === 'hamming') return 0.54 - 0.46 * Math.cos(x);
    if (window === 'blackman') return 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
    if (window === 'rectangular') return 1;
    return 0.5 - 0.5 * Math.cos(x);
  };
  return Array.from({ length: n }, (_, i) => {
    const delta = i === m ? 1 : 0;
    const h = kind === 'lowpass' ? lp(f1, i) : kind === 'highpass' ? delta - lp(f1, i) : kind === 'bandpass' ? lp(f2, i) - lp(f1, i) : delta - (lp(f2, i) - lp(f1, i));
    return h * w(i);
  });
}

/** Magnitude (dB) and phase (degrees) of b/a at frequency f. */
export function response(b: readonly number[], a: readonly number[], fs: number, f: number): [number, number] {
  const w = (2 * Math.PI * f) / fs;
  const at = (c: readonly number[]) => c.reduce(([re, im], x, k) => [re + x * Math.cos(-w * k), im + x * Math.sin(-w * k)], [0, 0]);
  const [nr, ni] = at(b);
  const [dr, di] = at(a);
  const mag = Math.hypot(nr, ni) / Math.hypot(dr, di);
  return [20 * Math.log10(Math.max(mag, 1e-12)), ((Math.atan2(ni, nr) - Math.atan2(di, dr)) * 180) / Math.PI];
}

export default defineTextTool({
  input: false,
  output: { label: 'Coefficients and code', language: 'cpp' },
  options: [
    {
      key: 'design',
      label: 'Design',
      type: 'segmented',
      choices: [
        { value: 'iir', label: 'IIR biquad (EQ)' },
        { value: 'fir', label: 'FIR (windowed sinc)' },
      ],
      default: 'iir',
    },
    {
      key: 'kind',
      label: 'Type',
      type: 'select',
      choices: [
        { value: 'lowpass', label: 'Low-pass' },
        { value: 'highpass', label: 'High-pass' },
        { value: 'bandpass', label: 'Band-pass' },
        { value: 'notch', label: 'Notch / band-stop' },
        { value: 'peaking', label: 'Peaking EQ (IIR)' },
        { value: 'lowshelf', label: 'Low shelf (IIR)' },
        { value: 'highshelf', label: 'High shelf (IIR)' },
      ],
      default: 'lowpass',
    },
    { key: 'fs', label: 'Sample rate', type: 'number', default: 48000, min: 100, step: 1000, unit: 'Hz' },
    { key: 'f0', label: 'Frequency (or lower edge)', type: 'number', default: 1000, min: 1, step: 10, unit: 'Hz' },
    {
      key: 'f2',
      label: 'Upper edge (FIR band filters)',
      type: 'number',
      default: 3000,
      min: 1,
      step: 10,
      unit: 'Hz',
      showIf: (v) => v.design === 'fir' && (v.kind === 'bandpass' || v.kind === 'notch'),
    },
    // biome-ignore lint/suspicious/noApproximativeNumericConstant: the conventional rounded Butterworth Q shown in the box
    { key: 'q', label: 'Q', type: 'number', default: 0.707, min: 0.05, max: 50, step: 0.05, showIf: (v) => v.design === 'iir' },
    { key: 'gain', label: 'Gain (EQ types)', type: 'number', default: 6, min: -40, max: 40, step: 0.5, unit: 'dB', showIf: (v) => v.design === 'iir' },
    { key: 'taps', label: 'Taps', type: 'number', default: 101, min: 3, max: 2047, step: 2, showIf: (v) => v.design === 'fir' },
    { key: 'window', label: 'Window', type: 'select', choices: ['hann', 'hamming', 'blackman', 'rectangular'], default: 'blackman', showIf: (v) => v.design === 'fir' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    if (o.f0 >= o.fs / 2) throw new Error('The frequency must be below half the sample rate (the Nyquist frequency).');
    let b: number[];
    let a: number[];
    let code: string;
    const fields: Field[] = [];
    if (o.design === 'iir') {
      const kind = o.kind;
      const [b0, b1, b2, a1, a2] = biquad(kind, o.fs, o.f0, o.q, o.gain) as [number, number, number, number, number];
      b = [b0, b1, b2];
      a = [1, a1, a2];
      const poleRadius = Math.sqrt(Math.abs(a2));
      fields.push({ label: 'Pole radius', value: fmt(poleRadius, 6), mono: true, tone: poleRadius >= 1 ? 'bad' : poleRadius > 0.999 ? 'warn' : 'ok' });
      code = `// ${kind}, ${o.f0} Hz, Q ${o.q}${['peaking', 'lowshelf', 'highshelf'].includes(kind) ? `, ${o.gain} dB` : ''} at ${o.fs} Hz (direct form I)\nconst float b0 = ${b0.toPrecision(9)}f, b1 = ${b1.toPrecision(9)}f, b2 = ${b2.toPrecision(9)}f;\nconst float a1 = ${a1.toPrecision(9)}f, a2 = ${a2.toPrecision(9)}f;\nfloat x1 = 0, x2 = 0, y1 = 0, y2 = 0;\n\nfloat process(float x) {\n  float y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;\n  x2 = x1; x1 = x; y2 = y1; y1 = y;\n  return y;\n}`;
    } else {
      if (['peaking', 'lowshelf', 'highshelf'].includes(o.kind)) throw new Error('EQ shapes are IIR designs; choose IIR or another type.');
      b = firTaps(o.kind, o.fs, o.f0, o.f2, o.taps, o.window);
      a = [1];
      fields.push({ label: 'Delay (linear phase)', value: `${(b.length - 1) / 2} samples, ${fmt(((b.length - 1) / 2 / o.fs) * 1000, 4)} ms`, mono: true });
      code = `// ${b.length}-tap ${o.kind} FIR, ${o.window} window, at ${o.fs} Hz\nconst float taps[${b.length}] = {\n${b.map((x) => `  ${x.toPrecision(9)}f`).join(',\n')}\n};`;
    }
    const freqs = linspace(1, o.fs / 2, 800);
    const mags = freqs.map((f) => response(b, a, o.fs, f));
    const at = (f: number) => response(b, a, o.fs, f)[0];
    fields.unshift(
      { label: 'Gain at the frequency', value: `${fmt(at(o.f0), 4)} dB`, mono: true },
      { label: 'Gain at DC and at Nyquist', value: `${fmt(at(1e-6), 4)} dB, ${fmt(at(o.fs / 2 - 1e-6), 4)} dB`, mono: true },
    );
    const svg = xyPlot([{ points: freqs.map((f, i) => [f, (mags[i] as [number, number])[0]]) }], {
      title: 'Magnitude response',
      xLabel: 'Frequency (Hz)',
      yLabel: 'dB',
      logX: true,
      yMin: Math.max(-100, Math.min(...mags.map((m) => m[0])) - 3),
      vlines: [{ x: o.f0 }],
    });
    return { fields, output: code, preview: { kind: 'svg', svg } };
  },
});
