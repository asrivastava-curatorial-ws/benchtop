import { fmt } from '../../lib/eng/num';
import { defineTextTool, type Field } from '../types';

/** Deep groove ball bearings (ISO 76/281): e and Y against f0·Fa/C0, interpolated. */
const DGBB = [
  [0.172, 0.19, 2.3],
  [0.345, 0.22, 1.99],
  [0.689, 0.26, 1.71],
  [1.03, 0.28, 1.55],
  [1.38, 0.3, 1.45],
  [2.07, 0.34, 1.31],
  [3.45, 0.38, 1.15],
  [5.17, 0.42, 1.04],
  [6.89, 0.44, 1.0],
] as const;

const TYPES = {
  dgbb: { name: 'Deep groove ball', p: 3, X: 0.56, staticX: 0.6, staticY: 0.5 },
  acbb: { name: 'Angular contact ball, 40° (single)', p: 3, X: 0.35, Y: 0.57, e: 1.14, staticX: 0.5, staticY: 0.26 },
  crb: { name: 'Cylindrical roller (radial load only)', p: 10 / 3, X: 1, Y: 0, e: Number.POSITIVE_INFINITY, staticX: 1, staticY: 0 },
  trb: { name: 'Tapered roller (e = 0.37 typical)', p: 10 / 3, X: 0.4, Y: 1.6, e: 0.37, staticX: 0.5, staticY: 0.88 },
  srb: { name: 'Spherical roller (e = 0.25 typical)', p: 10 / 3, X: 0.67, Y: 4.0, e: 0.25, staticX: 1, staticY: 2.9 },
} as const;

/** Life adjustment factor a1 for reliability (ISO 281:2007). */
const A1: Record<string, number> = { '90': 1, '95': 0.64, '96': 0.55, '97': 0.47, '98': 0.37, '99': 0.25 };

export function deepGrooveFactors(fa: number, fr: number, c0: number, f0 = 14): { X: number; Y: number; e: number } {
  const ratio = c0 > 0 ? (f0 * fa) / c0 : 0;
  let e = DGBB[0][1] as number;
  let y = DGBB[0][2] as number;
  for (let i = 0; i < DGBB.length - 1; i++) {
    const [r1, e1, y1] = DGBB[i] as readonly [number, number, number];
    const [r2v, e2, y2] = DGBB[i + 1] as readonly [number, number, number];
    if (ratio <= r1) break;
    const t = Math.min(1, (ratio - r1) / (r2v - r1));
    e = e1 + (e2 - e1) * t;
    y = y1 + (y2 - y1) * t;
  }
  return fr > 0 && fa / fr > e ? { X: 0.56, Y: y, e } : { X: 1, Y: 0, e };
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'type', label: 'Bearing type', type: 'select', choices: Object.entries(TYPES).map(([value, t]) => ({ value, label: t.name })), default: 'dgbb' },
    { key: 'fr', label: 'Radial load Fr', type: 'number', default: 3.2, min: 0, step: 0.1, unit: 'kN' },
    { key: 'fa', label: 'Axial load Fa', type: 'number', default: 1.1, min: 0, step: 0.1, unit: 'kN' },
    { key: 'rpm', label: 'Speed', type: 'number', default: 1450, min: 1, step: 10, unit: 'rpm' },
    { key: 'hours', label: 'Life wanted', type: 'number', default: 20000, min: 1, step: 1000, unit: 'h' },
    { key: 'reliability', label: 'Reliability', type: 'select', choices: Object.keys(A1).map((k) => ({ value: k, label: `${k} %` })), default: '90' },
    {
      key: 'aiso',
      label: 'Lubrication and cleanliness factor a_ISO',
      type: 'number',
      default: 1,
      min: 0.1,
      max: 50,
      step: 0.1,
      help: 'From the bearing maker’s chart: below 1 for poor lubrication or dirt, up to 50 for very clean, well-lubricated bearings.',
    },
    {
      key: 'shock',
      label: 'Load factor (shock)',
      type: 'select',
      choices: [
        { value: '1', label: '1.0 smooth (electric motors, fans)' },
        { value: '1.3', label: '1.3 light shock (gearboxes, pumps)' },
        { value: '1.8', label: '1.8 moderate shock (crushers, compressors)' },
        { value: '2.5', label: '2.5 heavy shock (hammer mills)' },
      ],
      default: '1',
    },
    { key: 's0', label: 'Static safety s0', type: 'number', default: 2, min: 0.5, step: 0.5 },
    { key: 'c', label: 'A candidate’s C (catalogue)', type: 'number', default: 0, min: 0, step: 0.1, unit: 'kN', help: 'Optional: the dynamic load rating of a bearing you have in mind.' },
    { key: 'c0', label: 'A candidate’s C0 (catalogue)', type: 'number', default: 0, min: 0, step: 0.1, unit: 'kN' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const type = TYPES[o.type as keyof typeof TYPES];
    const shock = Number(o.shock);
    // Deep groove: X and Y depend on Fa/C0; use the candidate's C0 or a typical C0 ≈ C/1.8 by iteration.
    let X = 1;
    let Y = 0;
    let e = Number.POSITIVE_INFINITY;
    let c0Guess = Math.max(o.c0, 0);
    let required = 0;
    for (let pass = 0; pass < 6; pass++) {
      if (o.type === 'dgbb') ({ X, Y, e } = deepGrooveFactors(o.fa, o.fr, c0Guess > 0 ? c0Guess : (o.fr + o.fa) * 10));
      else {
        e = (type as { e: number }).e;
        const heavy = o.fr > 0 && o.fa / o.fr > e;
        X = heavy ? type.X : 1;
        Y = heavy ? (type as { Y: number }).Y : 0;
      }
      const P = shock * (X * o.fr + Y * o.fa);
      const l10 = (60 * o.rpm * o.hours) / 1e6 / ((A1[o.reliability] ?? 1) * o.aiso);
      required = P * l10 ** (1 / type.p);
      if (o.c0 > 0 || o.type !== 'dgbb') break;
      c0Guess = required / 1.8;
    }
    const P = shock * (X * o.fr + Y * o.fa);
    const P0 = Math.max(o.fr, type.staticX * o.fr + type.staticY * o.fa);
    const fields: Field[] = [
      { label: 'Equivalent dynamic load P', value: `${fmt(P, 4)} kN (X ${fmt(X, 3)}, Y ${fmt(Y, 3)}, e ${Number.isFinite(e) ? fmt(e, 3) : '—'})`, mono: true },
      { label: 'Life wanted in revolutions', value: `${fmt((60 * o.rpm * o.hours) / 1e6, 5)} million`, mono: true },
      { label: 'Dynamic rating needed C', value: `${fmt(required, 4)} kN or more`, mono: true, tone: 'ok' },
      { label: 'Equivalent static load P0', value: `${fmt(P0, 4)} kN`, mono: true },
      { label: 'Static rating needed C0', value: `${fmt(o.s0 * P0, 4)} kN or more`, mono: true, tone: 'ok' },
    ];
    if (o.c > 0) {
      const life = (A1[o.reliability] ?? 1) * o.aiso * (o.c / P) ** type.p * (1e6 / (60 * o.rpm));
      fields.push({ label: 'Candidate’s life', value: `${fmt(life, 5)} h`, mono: true, tone: life >= o.hours ? 'ok' : 'bad' });
    }
    if (o.c0 > 0) fields.push({ label: 'Candidate’s static safety', value: fmt(o.c0 / P0, 3), mono: true, tone: o.c0 / P0 >= o.s0 ? 'ok' : 'bad' });
    const warnings = ['Pick the bearing from the maker’s catalogue with these ratings, then check its speed limit, fit, lubrication and the minimum load it needs.'];
    if (o.type === 'crb' && o.fa > 0) warnings.push('Ordinary cylindrical roller bearings carry little or no axial load; use a type with ribs on both rings, or another bearing for the thrust.');
    return { fields, warnings };
  },
});
