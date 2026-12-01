import { fmt } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';
import { BANDS, MATERIALS } from './room-acoustics';

/** Recommended reverberation times (s) for a room use, at 500 Hz–1 kHz. */
export const TARGETS: Readonly<Record<string, [string, number]>> = {
  studio: ['Recording or mixing room', 0.3],
  home: ['Home cinema', 0.4],
  classroom: ['Classroom (DIN 18041, ANSI S12.60 ≈ 0.6 s)', 0.6],
  office: ['Office or meeting room', 0.5],
  speech: ['Lecture hall', 0.8],
  worship: ['Place of worship (speech and music)', 1.4],
  concert: ['Concert hall', 1.9],
};

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'use', label: 'Room use', type: 'select', choices: Object.entries(TARGETS).map(([value, t]) => ({ value, label: `${t[0]}: about ${t[1]} s` })), default: 'classroom' },
    { key: 'length', label: 'Length', type: 'number', default: 9, min: 1, step: 0.5, unit: 'm' },
    { key: 'width', label: 'Width', type: 'number', default: 7, min: 1, step: 0.5, unit: 'm' },
    { key: 'height', label: 'Height', type: 'number', default: 3.2, min: 1, step: 0.1, unit: 'm' },
    { key: 'current', label: 'Room as it is: surfaces mostly', type: 'select', choices: Object.entries(MATERIALS).map(([value, m]) => ({ value, label: m[0] })), default: 'concrete' },
    { key: 'treatment', label: 'Treatment to add', type: 'select', choices: Object.entries(MATERIALS).map(([value, m]) => ({ value, label: m[0] })), default: 'panel50' },
    { key: 'people', label: 'People present', type: 'number', default: 30, min: 0, step: 1 },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const V = o.length * o.width * o.height;
    const S = 2 * (o.length * o.width + o.length * o.height + o.width * o.height);
    const base = (MATERIALS[o.current] as [string, number[]])[1];
    const added = (MATERIALS[o.treatment] as [string, number[]])[1];
    const person = [0.25, 0.35, 0.42, 0.46, 0.5, 0.5];
    const target = (TARGETS[o.use] as [string, number])[1];
    const existing = BANDS.map((_, b) => S * (base[b] as number) + o.people * (person[b] as number));
    const needA = (0.161 * V) / target;
    // Area of treatment (replacing the base surface) needed at 500 Hz and 1 kHz.
    const area = Math.max(0, ...[2, 3].map((b) => (needA - (existing[b] as number)) / ((added[b] as number) - (base[b] as number) || 1e-9)));
    const capped = Math.min(area, S * 0.6);
    const after = BANDS.map((_, b) => (0.161 * V) / ((existing[b] as number) + capped * ((added[b] as number) - (base[b] as number))));
    const before = BANDS.map((_, b) => (0.161 * V) / (existing[b] as number));
    const fields: Field[] = [
      { label: 'Target RT60', value: `${target} s`, mono: true },
      { label: 'RT60 now at 500 Hz – 1 kHz', value: `${fmt(((before[2] as number) + (before[3] as number)) / 2, 3)} s`, mono: true, tone: (before[2] as number) > target * 1.2 ? 'bad' : 'ok' },
      { label: 'Absorption needed (Sabine)', value: `${fmt(needA, 4)} m² equivalent`, mono: true },
      {
        label: 'Treatment to add',
        value: area > S * 0.6 ? `${fmt(area, 4)} m² — more than the room has room for; use a more absorbent product` : `${fmt(area, 4)} m² (${fmt((100 * area) / S, 3)} % of all surfaces)`,
        mono: true,
        tone: area > S * 0.6 ? 'warn' : 'ok',
      },
      { label: 'RT60 after, 125 Hz to 4 kHz', value: after.map((t) => fmt(t, 3)).join(', ') + ' s', mono: true },
    ];
    const warnings = ['Thin panels absorb little below 250 Hz: add bass traps (thick, in corners) if the low end stays long. Spread treatment over different walls rather than one.'];
    const svg = xyPlot(
      [
        { name: 'now', points: BANDS.map((f, b) => [f, before[b] as number] as [number, number]), markers: true },
        { name: 'with treatment', points: BANDS.map((f, b) => [f, after[b] as number] as [number, number]), markers: true },
      ],
      { title: 'Reverberation time', xLabel: 'Frequency (Hz)', yLabel: 'RT60 (s)', logX: true, includeZero: true, hlines: [{ y: target, label: 'target' }] },
    );
    return { fields, warnings, preview: { kind: 'svg', svg } };
  },
});
