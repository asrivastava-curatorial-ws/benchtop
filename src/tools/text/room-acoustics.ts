import { fmt } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Absorption coefficients at 125, 250, 500, 1k, 2k, 4k Hz (typical published values). */
export const MATERIALS: Readonly<Record<string, [string, readonly number[]]>> = {
  concrete: ['Painted concrete or plaster on masonry', [0.01, 0.01, 0.02, 0.02, 0.02, 0.03]],
  plasterboard: ['Plasterboard on studs', [0.29, 0.1, 0.05, 0.04, 0.07, 0.09]],
  glass: ['Window glass', [0.35, 0.25, 0.18, 0.12, 0.07, 0.04]],
  wood: ['Wooden floor on joists', [0.15, 0.11, 0.1, 0.07, 0.06, 0.07]],
  carpet: ['Carpet on underlay', [0.08, 0.24, 0.57, 0.69, 0.71, 0.73]],
  vinyl: ['Vinyl or tiles on concrete', [0.02, 0.03, 0.03, 0.03, 0.03, 0.02]],
  tiles: ['Suspended mineral-fibre ceiling tiles', [0.68, 0.84, 0.82, 0.84, 0.88, 0.88]],
  curtains: ['Heavy curtains, pleated', [0.14, 0.35, 0.55, 0.72, 0.7, 0.65]],
  panel50: ['50 mm acoustic panel', [0.25, 0.75, 1.0, 1.0, 1.0, 1.0]],
  seats: ['Upholstered seats (per m² of seating)', [0.49, 0.66, 0.8, 0.88, 0.82, 0.7]],
};

export const BANDS = [125, 250, 500, 1000, 2000, 4000];

/** Axial, tangential and oblique room modes below fmax (Hz). */
export function roomModes(l: number, w: number, h: number, fmax: number, c = 343) {
  const modes: { f: number; n: [number, number, number]; kind: string }[] = [];
  for (let p = 0; (p * c) / (2 * l) <= fmax; p++)
    for (let q = 0; (q * c) / (2 * w) <= fmax; q++)
      for (let r = 0; (r * c) / (2 * h) <= fmax; r++) {
        if (p + q + r === 0) continue;
        const f = (c / 2) * Math.hypot(p / l, q / w, r / h);
        if (f > fmax) continue;
        const zeros = [p, q, r].filter((x) => x === 0).length;
        modes.push({ f, n: [p, q, r], kind: zeros === 2 ? 'axial' : zeros === 1 ? 'tangential' : 'oblique' });
      }
  return modes.sort((a, b) => a.f - b.f);
}

export default defineTextTool({
  input: false,
  output: { label: 'Room modes (CSV)' },
  options: [
    { key: 'length', label: 'Length', type: 'number', default: 7.2, min: 1, step: 0.1, unit: 'm' },
    { key: 'width', label: 'Width', type: 'number', default: 5.1, min: 1, step: 0.1, unit: 'm' },
    { key: 'height', label: 'Height', type: 'number', default: 3, min: 1, step: 0.1, unit: 'm' },
    { key: 'floor', label: 'Floor', type: 'select', choices: Object.entries(MATERIALS).map(([value, m]) => ({ value, label: m[0] })), default: 'wood' },
    { key: 'ceiling', label: 'Ceiling', type: 'select', choices: Object.entries(MATERIALS).map(([value, m]) => ({ value, label: m[0] })), default: 'plasterboard' },
    { key: 'walls', label: 'Walls', type: 'select', choices: Object.entries(MATERIALS).map(([value, m]) => ({ value, label: m[0] })), default: 'concrete' },
    { key: 'glass', label: 'Window area', type: 'number', default: 6, min: 0, step: 0.5, unit: 'm²' },
    { key: 'fmax', label: 'List modes up to', type: 'number', default: 200, min: 20, max: 500, step: 10, unit: 'Hz' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const V = o.length * o.width * o.height;
    const floor = o.length * o.width;
    const wallArea = 2 * o.height * (o.length + o.width) - o.glass;
    const surfaces: [number, readonly number[]][] = [
      [floor, (MATERIALS[o.floor] as [string, number[]])[1]],
      [floor, (MATERIALS[o.ceiling] as [string, number[]])[1]],
      [Math.max(0, wallArea), (MATERIALS[o.walls] as [string, number[]])[1]],
      [o.glass, (MATERIALS.glass as [string, number[]])[1]],
    ];
    const S = surfaces.reduce((s, [a]) => s + a, 0);
    const air = [0, 0, 0, 0.003, 0.0075, 0.025]; // 4m per m³, 50 % RH, 20 °C (approx.)
    const rt = BANDS.map((_, b) => {
      const A = surfaces.reduce((s, [area, alpha]) => s + area * (alpha[b] as number), 0);
      const mean = A / S;
      const sabine = (0.161 * V) / (A + 4 * (air[b] as number) * V);
      const eyring = (0.161 * V) / (-S * Math.log(1 - Math.min(mean, 0.99)) + 4 * (air[b] as number) * V);
      return { sabine, eyring, A };
    });
    const t500 = ((rt[2]?.eyring ?? 0) + (rt[3]?.eyring ?? 0)) / 2;
    const schroeder = 2000 * Math.sqrt(t500 / V);
    const modes = roomModes(o.length, o.width, o.height, o.fmax);
    const axial = modes.filter((m) => m.kind === 'axial');
    // Coincident axial modes (within 3 %) make peaks.
    const clashes = axial.filter((m, i) => axial.some((n, j) => j !== i && Math.abs(n.f - m.f) / m.f < 0.03));
    const fields: Field[] = [
      { label: 'Volume and surface', value: `${fmt(V, 4)} m³, ${fmt(S, 4)} m²`, mono: true },
      ...BANDS.map((f, b) => ({ label: `RT60 at ${f >= 1000 ? `${f / 1000} k` : f} Hz`, value: `${fmt(rt[b]?.eyring ?? 0, 3)} s (Sabine ${fmt(rt[b]?.sabine ?? 0, 3)} s)`, mono: true })),
      { label: 'Schroeder frequency', value: `${fmt(schroeder, 4)} Hz: below it separate modes dominate`, mono: true },
      {
        label: 'Lowest modes',
        value: modes
          .slice(0, 6)
          .map((m) => `${fmt(m.f, 4)} (${m.n.join(',')})`)
          .join(', '),
        mono: true,
      },
      { label: 'Room ratio', value: `1 : ${fmt(o.width / o.height, 3)} : ${fmt(o.length / o.height, 3)}`, mono: true },
    ];
    const warnings: string[] = [];
    if (clashes.length)
      warnings.push(`Axial modes close together at ${[...new Set(clashes.map((m) => Math.round(m.f)))].join(', ')} Hz will boom; consider bass traps or a different listening position.`);
    const svg = xyPlot(
      [
        { name: 'Eyring', points: BANDS.map((f, b) => [f, rt[b]?.eyring ?? 0] as [number, number]), markers: true },
        { name: 'Sabine', points: BANDS.map((f, b) => [f, rt[b]?.sabine ?? 0] as [number, number]), markers: true, dash: true },
      ],
      { title: 'Reverberation time', xLabel: 'Frequency (Hz)', yLabel: 'RT60 (s)', logX: true, includeZero: true },
    );
    const csv = ['Frequency Hz,Mode (length,width,height),Kind', ...modes.map((m) => `${fmt(m.f, 5)},"${m.n.join(',')}",${m.kind}`)].join('\n');
    return { fields, warnings, output: csv, filename: 'room-modes.csv', preview: { kind: 'svg', svg } };
  },
});
