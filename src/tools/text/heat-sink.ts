import { fmt } from '../../lib/eng/num';
import { figure, label } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

export const PACKAGES = {
  to220: { name: 'TO-220 (θjc ≈ 1.5 °C/W, θja ≈ 62 °C/W)', jc: 1.5, ja: 62 },
  to247: { name: 'TO-247 (0.5 / 40 °C/W)', jc: 0.5, ja: 40 },
  dpak: { name: 'DPAK / TO-252 (2.5 / 90 °C/W on minimum pads)', jc: 2.5, ja: 90 },
  d2pak: { name: 'D²PAK / TO-263 (1.0 / 60 °C/W)', jc: 1.0, ja: 60 },
  to92: { name: 'TO-92 (≈ 83 / 200 °C/W)', jc: 83, ja: 200 },
  sot23: { name: 'SOT-23 (— / 250 °C/W)', jc: 100, ja: 250 },
  custom: { name: 'From the data sheet…', jc: 1, ja: 50 },
} as const;

export const INTERFACES = {
  grease: { name: 'Thermal grease (≈ 0.2 °C/W on TO-220)', cs: 0.2 },
  pad: { name: 'Silicone pad, insulating (≈ 0.5–1.0)', cs: 0.8 },
  mica: { name: 'Mica with grease, insulating (≈ 0.4–0.6)', cs: 0.5 },
  dry: { name: 'Dry metal contact (≈ 0.5–1.5)', cs: 1.0 },
} as const;

/** Thermal resistance of a plate-fin heat sink in still air (rough correlation, °C/W). */
export function finnedSink(length: number, width: number, height: number, fins: number, rise: number): number {
  // Effective area of base and fins (m²), natural convection h ≈ 1.32 (ΔT/L)^0.25 plus radiation ≈ 5 W/m²K.
  const area = (width * length + 2 * fins * height * length) / 1e6;
  const h = 1.32 * (Math.max(rise, 1) / (height / 1000)) ** 0.25 + 5;
  // Fin efficiency drops as fins crowd: below ~6 mm spacing the boundary layers merge.
  const spacing = width / Math.max(1, fins) - 1.5;
  const crowding = spacing < 6 ? Math.max(0.3, spacing / 6) : 1;
  return 1 / (h * area * crowding * 0.85);
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'power', label: 'Power dissipated', type: 'number', default: 8, min: 0.01, step: 0.5, unit: 'W' },
    { key: 'tj', label: 'Maximum junction temperature (with margin)', type: 'number', default: 125, min: 30, step: 5, unit: '°C' },
    { key: 'ta', label: 'Ambient (inside the enclosure)', type: 'number', default: 40, min: -40, step: 1, unit: '°C' },
    { key: 'pack', label: 'Package', type: 'select', choices: Object.entries(PACKAGES).map(([value, p]) => ({ value, label: p.name })), default: 'to220' },
    { key: 'jc', label: 'θjc junction to case', type: 'number', default: 1.5, min: 0, step: 0.1, unit: '°C/W', showIf: (v) => v.pack === 'custom' },
    { key: 'iface', label: 'Mounting', type: 'select', choices: Object.entries(INTERFACES).map(([value, p]) => ({ value, label: p.name })), default: 'grease' },
    {
      key: 'airflow',
      label: 'Air',
      type: 'select',
      choices: [
        { value: '1', label: 'Still air (natural convection)' },
        { value: '0.55', label: '1 m/s (gentle fan)' },
        { value: '0.4', label: '2 m/s' },
        { value: '0.3', label: '4 m/s (strong fan)' },
      ],
      default: '1',
    },
    { key: 'length', label: 'Heat sink length', type: 'number', default: 50, min: 5, step: 5, unit: 'mm' },
    { key: 'width', label: 'Heat sink width', type: 'number', default: 40, min: 5, step: 5, unit: 'mm' },
    { key: 'height', label: 'Fin height', type: 'number', default: 25, min: 2, step: 1, unit: 'mm' },
    { key: 'fins', label: 'Fins', type: 'number', default: 6, min: 1, step: 1 },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const pack = PACKAGES[o.pack as keyof typeof PACKAGES];
    const jc = o.pack === 'custom' ? o.jc : pack.jc;
    const cs = INTERFACES[o.iface as keyof typeof INTERFACES].cs;
    const budget = (o.tj - o.ta) / o.power;
    const needed = budget - jc - cs;
    const bare = o.ta + o.power * pack.ja;
    const sink = finnedSink(o.length, o.width, o.height, o.fins, Math.max(10, needed * o.power)) * Number(o.airflow);
    const tj = o.ta + o.power * (jc + cs + sink);
    const fields: Field[] = [
      { label: 'Without a heat sink', value: `Tj ≈ ${fmt(bare, 4)} °C`, mono: true, tone: bare > o.tj ? 'bad' : 'ok' },
      { label: 'Total thermal resistance allowed', value: `${fmt(budget, 4)} °C/W`, mono: true },
      { label: 'Heat sink needed θsa', value: needed > 0 ? `${fmt(needed, 4)} °C/W or less` : 'impossible: the package and mounting alone run too hot', mono: true, tone: needed > 0 ? 'ok' : 'bad' },
      { label: 'This heat sink (estimate)', value: `${fmt(sink, 4)} °C/W`, mono: true, tone: sink <= needed ? 'ok' : 'warn' },
      { label: 'Junction with this heat sink', value: `${fmt(tj, 4)} °C`, mono: true, tone: tj <= o.tj ? 'ok' : 'bad' },
      { label: 'Heat sink temperature', value: `${fmt(o.ta + o.power * sink, 4)} °C`, mono: true, tone: o.ta + o.power * sink > 70 ? 'warn' : undefined },
    ];
    const warnings = ['The heat-sink figure is a rough natural-convection estimate; use the maker’s θsa curve for the actual profile and orientation (fins vertical).'];
    if (o.ta + o.power * sink > 70) warnings.push('The heat sink will be too hot to touch comfortably (over 70 °C); guard it or add airflow.');
    const svg = figure(
      560,
      120,
      [
        label(20, 40, `Tj ${fmt(tj, 3)} °C`, { size: 12, weight: 600 }),
        label(130, 40, `θjc ${fmt(jc, 3)}`, { size: 11 }),
        label(230, 40, `θcs ${fmt(cs, 3)}`, { size: 11 }),
        label(330, 40, `θsa ${fmt(sink, 3)}`, { size: 11 }),
        label(450, 40, `Ta ${fmt(o.ta, 3)} °C`, { size: 12, weight: 600 }),
        "<path d='M20 70H540' stroke='#19222a' stroke-width='2'/>",
        ...[110, 210, 310].map((x) => `<rect x='${x}' y='62' width='70' height='16' fill='#fff' stroke='#b3261e' stroke-width='2'/>`),
        label(20, 105, `${fmt(o.power, 4)} W flows from the junction to the air through the three resistances in series.`, { size: 11 }),
      ].join(''),
    );
    return { fields, warnings, preview: { kind: 'svg', svg } };
  },
});
