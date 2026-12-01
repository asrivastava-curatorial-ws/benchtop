import { fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

export const CHEMISTRIES = {
  liion: { name: 'Li-ion NMC (18650, 21700)', nominal: 3.6, max: 4.2, min: 3.0, storage: 3.8 },
  lfp: { name: 'LiFePO₄ (LFP)', nominal: 3.2, max: 3.65, min: 2.5, storage: 3.3 },
  lto: { name: 'Lithium titanate (LTO)', nominal: 2.4, max: 2.8, min: 1.8, storage: 2.4 },
  nimh: { name: 'NiMH', nominal: 1.2, max: 1.45, min: 1.0, storage: 1.2 },
  lead: { name: 'Lead-acid (per 2 V cell)', nominal: 2.0, max: 2.4, min: 1.75, storage: 2.15 },
} as const;

export function packFor(target: number, capacity: number, cellV: number, cellAh: number): { s: number; p: number } {
  return { s: Math.max(1, Math.round(target / cellV)), p: Math.max(1, Math.ceil(capacity / cellAh - 1e-9)) };
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'chemistry', label: 'Cell chemistry', type: 'select', choices: Object.entries(CHEMISTRIES).map(([value, c]) => ({ value, label: c.name })), default: 'liion' },
    { key: 'cellAh', label: 'Cell capacity', type: 'number', default: 3.0, min: 0.01, step: 0.1, unit: 'Ah' },
    { key: 'cellA', label: 'Cell continuous discharge', type: 'number', default: 10, min: 0.01, step: 0.5, unit: 'A' },
    { key: 'cellR', label: 'Cell internal resistance', type: 'number', default: 25, min: 0, step: 1, unit: 'mΩ' },
    { key: 'cellG', label: 'Cell mass', type: 'number', default: 47, min: 0.1, step: 1, unit: 'g' },
    { key: 'volts', label: 'Pack voltage wanted', type: 'number', default: 36, min: 1, step: 1, unit: 'V' },
    { key: 'ah', label: 'Pack capacity wanted', type: 'number', default: 12, min: 0.01, step: 0.5, unit: 'Ah' },
    { key: 'load', label: 'Peak load current', type: 'number', default: 25, min: 0, step: 1, unit: 'A' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const chem = CHEMISTRIES[o.chemistry as keyof typeof CHEMISTRIES];
    const { s, p } = packFor(o.volts, o.ah, chem.nominal, o.cellAh);
    const cells = s * p;
    const packR = (s * (o.cellR / 1000)) / p;
    const sag = o.load * packR;
    const cellCurrent = o.load / p;
    const fields: Field[] = [
      { label: 'Configuration', value: `${s}S${p}P (${cells} cells)`, mono: true, tone: 'ok' },
      { label: 'Voltage: nominal, full, empty', value: `${fmt(s * chem.nominal, 4)} V, ${fmt(s * chem.max, 4)} V, ${fmt(s * chem.min, 4)} V`, mono: true },
      { label: 'Capacity and energy', value: `${fmt(p * o.cellAh, 4)} Ah, ${fmt((s * chem.nominal * p * o.cellAh) / 1000, 4)} kWh`, mono: true },
      { label: 'Continuous current (cell limit)', value: `${fmt(p * o.cellA, 4)} A`, mono: true, tone: o.load > p * o.cellA ? 'bad' : 'ok' },
      { label: 'Current per cell at the peak load', value: `${fmt(cellCurrent, 4)} A (${fmt(cellCurrent / o.cellAh, 3)} C)`, mono: true },
      { label: 'Pack resistance and voltage sag', value: `${fmt(packR * 1000, 4)} mΩ, ${fmt(sag, 4)} V at ${fmt(o.load, 4)} A`, mono: true },
      { label: 'Heat at the peak load', value: `${fmt(o.load * o.load * packR, 4)} W`, mono: true },
      { label: 'Cell mass (no enclosure, BMS or wiring)', value: `${fmt((cells * o.cellG) / 1000, 4)} kg`, mono: true },
      {
        label: 'BMS',
        value: `${s} series groups to balance; charge to ${fmt(s * chem.max, 4)} V, cut off at ${fmt(s * chem.min, 4)} V; overcurrent above ${fmt(Math.min(p * o.cellA, o.load * 1.2), 3)} A`,
        mono: true,
      },
    ];
    const warnings = [
      'Planning only. Match cells (same make, batch and charge), fuse every parallel group or the pack output, and use a BMS rated for the pack; lithium packs need protection against overcharge, overdischarge, short circuit and overheating.',
    ];
    if (o.load > p * o.cellA) warnings.push('The peak load exceeds what the cells can supply continuously: add parallel cells or choose high-drain cells.');
    // Layout sketch: s columns × p rows.
    const size = Math.min(28, 520 / Math.max(s, 1), 240 / Math.max(p, 1));
    const parts: string[] = [];
    for (let i = 0; i < s; i++) {
      for (let j = 0; j < p; j++)
        parts.push(`<circle cx='${r2(30 + i * size + size / 2)}' cy='${r2(40 + j * size + size / 2)}' r='${r2(size * 0.42)}' fill='${i % 2 ? '#dbe9f8' : '#e1f0ea'}' stroke='#5f6b75'/>`);
      parts.push(label(30 + i * size + size / 2, 34, String(i + 1), { size: 9, anchor: 'middle' }));
    }
    return { fields, warnings, preview: { kind: 'svg', svg: figure(Math.max(300, 60 + s * size), 70 + p * size, parts.join(''), `${s}S${p}P`) } };
  },
});
