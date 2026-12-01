import { brent, fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const OZ = 0.0348; // mm of copper per ounce

/** Microstrip by Hammerstad and Jensen (1980), including their correction for trace thickness. */
export function microstrip(w: number, h: number, t: number, er: number): { z0: number; eeff: number } {
  const z01 = (u: number) => 60 * Math.log((6 + (2 * Math.PI - 6) * Math.exp(-((30.666 / u) ** 0.7528))) / u + Math.sqrt(1 + (2 / u) ** 2));
  const eps = (u: number) => {
    const a = 1 + (1 / 49) * Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) + (1 / 18.7) * Math.log(1 + (u / 18.1) ** 3);
    const b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053;
    return (er + 1) / 2 + ((er - 1) / 2) * (1 + 10 / u) ** (-a * b);
  };
  const u = w / h;
  const tn = t / h;
  let u1 = u;
  let ur = u;
  if (tn > 0) {
    const coth = 1 / Math.tanh(Math.sqrt(6.517 * u));
    const du1 = (tn / Math.PI) * Math.log(1 + (4 * Math.E) / (tn * coth * coth));
    u1 = u + du1;
    ur = u + 0.5 * (1 + 1 / Math.cosh(Math.sqrt(er - 1))) * du1;
  }
  const eeff = eps(ur) * (z01(u1) / z01(ur)) ** 2;
  return { z0: z01(ur) / Math.sqrt(eps(ur)), eeff };
}

/** Symmetric stripline (trace centred between planes b apart), Cohn's formula with thickness correction. */
export function stripline(w: number, b: number, t: number, er: number): number {
  const x = t / b;
  const m = 6 / (3 + (2 * x) / (1 - x));
  const dw = (x / (Math.PI * (1 - x))) * (1 - 0.5 * Math.log((x / (2 - x)) ** 2 + ((0.0796 * x) / (w / b + 1.1 * x)) ** m));
  const wp = w / (b - t) + dw;
  const z = (30 / Math.sqrt(er)) * Math.log(1 + (4 / (Math.PI * wp)) * (8 / (Math.PI * wp) + Math.sqrt((8 / (Math.PI * wp)) ** 2 + 6.27)));
  return z;
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'layers', label: 'Copper layers', type: 'select', choices: ['2', '4', '6', '8'], default: '4' },
    { key: 'board', label: 'Board thickness', type: 'number', default: 1.6, min: 0.2, max: 6, step: 0.1, unit: 'mm' },
    {
      key: 'outer',
      label: 'Outer copper',
      type: 'select',
      choices: [
        { value: '0.5', label: '½ oz (18 µm)' },
        { value: '1', label: '1 oz (35 µm)' },
        { value: '2', label: '2 oz (70 µm)' },
      ],
      default: '1',
    },
    {
      key: 'inner',
      label: 'Inner copper',
      type: 'select',
      choices: [
        { value: '0.5', label: '½ oz (18 µm)' },
        { value: '1', label: '1 oz (35 µm)' },
        { value: '2', label: '2 oz (70 µm)' },
      ],
      default: '0.5',
    },
    { key: 'prepreg', label: 'Outer prepreg (to the first plane)', type: 'number', default: 0.21, min: 0.04, step: 0.01, unit: 'mm' },
    { key: 'er', label: 'Dielectric constant εr', type: 'number', default: 4.2, min: 1, max: 12, step: 0.05, help: 'FR-4 is about 4.2–4.5 at 1 GHz; low-loss laminates 3.0–3.7.' },
    { key: 'trace', label: 'Trace width', type: 'number', default: 0.36, min: 0.02, step: 0.01, unit: 'mm' },
    { key: 'gap', label: 'Differential pair gap', type: 'number', default: 0.2, min: 0.02, step: 0.01, unit: 'mm' },
    { key: 'target', label: 'Target single-ended impedance', type: 'number', default: 50, min: 10, max: 150, step: 1, unit: 'Ω' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const n = Number(o.layers);
    const tOuter = Number(o.outer) * OZ;
    const tInner = Number(o.inner) * OZ;
    const copper = 2 * tOuter + (n - 2) * tInner;
    const dielectrics = n - 1;
    // Outer prepregs fixed; the cores and inner prepregs share the rest equally.
    const middle = n > 2 ? (o.board - copper - 2 * o.prepreg) / (dielectrics - 2) : o.board - copper;
    const warnings: string[] = [];
    if (middle <= 0.04) warnings.push('The layers do not fit in this board thickness: make the board thicker or the outer prepreg thinner.');
    const stack: { kind: 'copper' | 'dielectric'; t: number; name: string }[] = [];
    for (let i = 0; i < n; i++) {
      stack.push({ kind: 'copper', t: i === 0 || i === n - 1 ? tOuter : tInner, name: `L${i + 1}${i === 0 ? ' top' : i === n - 1 ? ' bottom' : i % 2 ? ' plane' : ' signal'}` });
      if (i < n - 1)
        stack.push({ kind: 'dielectric', t: n === 2 ? middle : i === 0 || i === n - 2 ? o.prepreg : middle, name: n === 2 ? 'core' : i === 0 || i === n - 2 ? 'prepreg' : i % 2 ? 'core' : 'prepreg' });
    }
    const h = n === 2 ? middle : o.prepreg;
    const ms = microstrip(o.trace, h, tOuter, o.er);
    const diffMs = 2 * ms.z0 * (1 - 0.48 * Math.exp((-0.96 * o.gap) / h));
    const widthFor = (target: number) => {
      try {
        return brent((w) => microstrip(w, h, tOuter, o.er).z0 - target, 0.01 * h, 30 * h);
      } catch {
        return Number.NaN;
      }
    };
    const fields: Field[] = [
      { label: 'Stack-up', value: `${n} layers, ${fmt(o.board, 4)} mm; cores and inner prepregs ${fmt(middle, 4)} mm each`, mono: true },
      { label: 'Outer microstrip Z₀', value: `${fmt(ms.z0, 4)} Ω (εeff ${fmt(ms.eeff, 4)})`, mono: true, tone: Math.abs(ms.z0 - o.target) / o.target < 0.1 ? 'ok' : 'warn' },
      { label: 'Width for the target on the outer layer', value: `${fmt(widthFor(o.target), 4)} mm`, mono: true },
      { label: 'Edge-coupled differential (outer)', value: `${fmt(diffMs, 4)} Ω`, mono: true },
      { label: 'Propagation delay (outer)', value: `${fmt(3.3356 * Math.sqrt(ms.eeff), 4)} ps/mm`, mono: true },
    ];
    if (n >= 4) {
      const b = 2 * middle + tInner;
      const sl = stripline(o.trace, b, tInner, o.er);
      const diffSl = 2 * sl * (1 - 0.347 * Math.exp((-2.9 * o.gap) / b));
      let inner = Number.NaN;
      try {
        inner = brent((w) => stripline(w, b, tInner, o.er) - o.target, 0.02, Math.max(0.05, b * 2));
      } catch {
        // stays NaN
      }
      fields.push(
        { label: 'Inner stripline Z₀ (between planes)', value: `${fmt(sl, 4)} Ω`, mono: true },
        { label: 'Width for the target on an inner layer', value: `${fmt(inner, 4)} mm`, mono: true },
        { label: 'Edge-coupled differential (inner)', value: `${fmt(diffSl, 4)} Ω`, mono: true },
        { label: 'Propagation delay (inner)', value: `${fmt(3.3356 * Math.sqrt(o.er), 4)} ps/mm`, mono: true },
      );
    }
    // Cross-section drawing.
    const scale = 260 / o.board;
    let y = 40;
    const parts: string[] = [];
    for (const layer of stack) {
      const hpx = Math.max(layer.kind === 'copper' ? 4 : 6, layer.t * scale);
      parts.push(`<rect x='40' y='${r2(y)}' width='300' height='${r2(hpx)}' fill='${layer.kind === 'copper' ? '#c87533' : '#b9cf9c'}'/>`);
      parts.push(label(350, y + hpx / 2 + 4, `${layer.name} ${fmt(layer.t * 1000, 3)} µm`, { size: 10 }));
      y += hpx;
    }
    const svg = figure(520, y + 30, parts.join(''), 'Stack-up (not to scale for copper)');
    warnings.push('Closed-form estimates (Hammerstad-Jensen, Cohn, IPC-2141 coupling); fabricators quote ±10 %. Ask the board house for their stack-up and impedance results before ordering.');
    return { fields, warnings, preview: { kind: 'svg', svg } };
  },
});
