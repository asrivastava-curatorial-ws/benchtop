import { bode, evalTf, margins, parsePoly, polyAdd, polyMul, stepInfo, stepResponse, type Tf } from '../../lib/eng/control';
import { fmt, logspace, polyRoots } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'num', label: 'Open-loop numerator G(s)', type: 'text', default: '10', mono: true, placeholder: '10  or  s + 2  or  1, 2' },
    { key: 'den', label: 'Open-loop denominator', type: 'text', default: 's^3 + 6s^2 + 11s + 6', mono: true },
    { key: 'gain', label: 'Controller gain K', type: 'number', default: 1, min: 0, step: 0.1 },
    {
      key: 'view',
      label: 'Plot',
      type: 'select',
      choices: [
        { value: 'bode', label: 'Bode (magnitude and phase)' },
        { value: 'nyquist', label: 'Nyquist' },
        { value: 'locus', label: 'Root locus' },
        { value: 'step', label: 'Closed-loop step response' },
      ],
      default: 'bode',
    },
    { key: 'wmin', label: 'Lowest frequency', type: 'number', default: 0.01, min: 1e-6, step: 0.01, unit: 'rad/s' },
    { key: 'wmax', label: 'Highest frequency', type: 'number', default: 100, min: 0.001, step: 10, unit: 'rad/s' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const g: Tf = { num: parsePoly(o.num).map((c) => c * o.gain), den: parsePoly(o.den) };
    const closed: Tf = { num: g.num, den: polyAdd(g.den, g.num) };
    const w = logspace(o.wmin, o.wmax, 600);
    const data = bode(g, w);
    const m = margins(data);
    const clPoles = polyRoots(closed.den);
    const stable = clPoles.every(([re]) => re < 0);
    const fields: Field[] = [
      { label: 'Closed-loop poles', value: clPoles.map(([re, im]) => (im ? `${fmt(re, 4)} ${im > 0 ? '+' : '−'} ${fmt(Math.abs(im), 4)}j` : fmt(re, 4))).join(', '), mono: true },
      { label: 'Closed loop (unity feedback)', value: stable ? 'stable' : 'unstable', tone: stable ? 'ok' : 'bad' },
      { label: 'Gain margin', value: Number.isFinite(m.gm) ? `${fmt(m.gm, 4)} dB at ${fmt(m.wgm, 4)} rad/s` : 'infinite (phase never reaches −180°)', mono: true, tone: m.gm < 6 ? 'warn' : 'ok' },
      { label: 'Phase margin', value: Number.isFinite(m.pm) ? `${fmt(m.pm, 4)}° at ${fmt(m.wpm, 4)} rad/s` : 'infinite (gain never crosses 0 dB)', mono: true, tone: m.pm < 30 ? 'warn' : 'ok' },
      { label: 'DC gain of G', value: fmt(Math.hypot(...evalTf(g, [0, 1e-9])), 5), mono: true },
    ];
    let svg: string;
    if (o.view === 'nyquist') {
      const pts = w.map((x) => evalTf(g, [0, x]) as [number, number]);
      svg = xyPlot(
        [
          { name: 'ω > 0', points: pts.map(([re, im]) => [re, im] as [number, number]) },
          { name: 'ω < 0', points: pts.map(([re, im]) => [re, -im] as [number, number]), dash: true },
          { name: '−1', points: [[-1, 0]], scatter: true, color: '#b3261e' },
        ],
        { title: 'Nyquist', xLabel: 'Real', yLabel: 'Imaginary', equal: true },
      );
    } else if (o.view === 'locus') {
      const gains = logspace(1e-3, 1e3, 300).map((k) => k * Math.max(o.gain, 1e-3));
      const branches: [number, number][] = [];
      for (const k of gains) for (const [re, im] of polyRoots(polyAdd(parsePoly(o.den), polyMul(parsePoly(o.num), [k])))) branches.push([re, im]);
      const open = polyRoots(parsePoly(o.den));
      svg = xyPlot(
        [
          { name: 'closed-loop poles as K grows', points: branches, scatter: true, color: '#56B4E9' },
          { name: 'open-loop poles', points: open.map(([a, b]) => [a, b] as [number, number]), scatter: true, color: '#b3261e' },
          { name: `poles at K = ${o.gain}`, points: clPoles.map(([a, b]) => [a, b] as [number, number]), scatter: true, color: '#009E73' },
        ],
        { title: 'Root locus', xLabel: 'Real', yLabel: 'Imaginary', vlines: [{ x: 0, color: '#8d99a3' }] },
      );
    } else if (o.view === 'step') {
      const slowest = Math.min(...clPoles.map(([re]) => Math.abs(re)).filter((x) => x > 1e-9), 1);
      const tEnd = stable ? Math.min(1000, 8 / slowest) : 10;
      const { t, y } = stepResponse(closed, tEnd);
      const info = stepInfo(t, y);
      fields.push({ label: 'Step: rise, overshoot, settling', value: `${fmt(info.rise, 4)} s, ${fmt(info.overshoot, 4)} %, ${fmt(info.settling, 4)} s; final ${fmt(info.final, 4)}`, mono: true });
      svg = xyPlot([{ name: 'output', points: t.map((x, i) => [x, y[i] as number]) }], { title: 'Closed-loop step response', xLabel: 'Time (s)', yLabel: 'Output' });
    } else {
      const mag = xyPlot([{ points: w.map((x, i) => [x, data.mag[i] as number]) }], {
        title: 'Magnitude',
        yLabel: 'dB',
        logX: true,
        height: 220,
        hlines: [{ y: 0, color: '#8d99a3' }],
        vlines: Number.isFinite(m.wpm) ? [{ x: m.wpm, label: 'gain crossover' }] : [],
      });
      const phase = xyPlot([{ points: w.map((x, i) => [x, data.phase[i] as number]), color: '#D55E00' }], {
        title: 'Phase',
        xLabel: 'Frequency (rad/s)',
        yLabel: 'degrees',
        logX: true,
        height: 220,
        hlines: [{ y: -180, color: '#8d99a3' }],
      });
      svg = `<svg xmlns='http://www.w3.org/2000/svg' width='640' height='440' viewBox='0 0 640 440'>${mag.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '')}<g transform='translate(0 220)'>${phase
        .replace(/^<svg[^>]*>/, '')
        .replace(/<\/svg>$/, '')
        .replace(/plot-clip/g, 'plot-clip-2')}</g></svg>`;
    }
    return { fields, preview: { kind: 'svg', svg } };
  },
});
