import { fmt } from '../../lib/eng/num';
import { figure, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

export interface DxfEntity {
  type: string;
  layer: string;
  codes: [number, string][];
}

export interface Dxf {
  header: Map<string, string[]>;
  layers: string[];
  entities: DxfEntity[];
}

/** Reads an ASCII DXF file into header variables, layer names and entities. */
export function parseDxf(text: string): Dxf {
  const lines = text.split(/\r?\n/);
  const pairs: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number((lines[i] as string).trim());
    if (!Number.isInteger(code)) throw new Error(`Line ${i + 1} should be a group code. Is this an ASCII DXF file (not binary)?`);
    pairs.push([code, (lines[i + 1] as string).trim()]);
  }
  const header = new Map<string, string[]>();
  const layers: string[] = [];
  const entities: DxfEntity[] = [];
  let section = '';
  let i = 0;
  while (i < pairs.length) {
    const [code, value] = pairs[i] as [number, string];
    if (code === 0 && value === 'SECTION') {
      section = (pairs[i + 1] as [number, string] | undefined)?.[1] ?? '';
      i += 2;
      continue;
    }
    if (code === 0 && value === 'ENDSEC') {
      section = '';
      i++;
      continue;
    }
    if (section === 'HEADER' && code === 9) {
      const values: string[] = [];
      i++;
      while (i < pairs.length && (pairs[i] as [number, string])[0] !== 9 && (pairs[i] as [number, string])[0] !== 0) values.push((pairs[i++] as [number, string])[1]);
      header.set(value, values);
      continue;
    }
    if (section === 'TABLES' && code === 0 && value === 'LAYER') {
      i++;
      while (i < pairs.length && (pairs[i] as [number, string])[0] !== 0) {
        if ((pairs[i] as [number, string])[0] === 2) layers.push((pairs[i] as [number, string])[1]);
        i++;
      }
      continue;
    }
    if (section === 'ENTITIES' && code === 0) {
      const entity: DxfEntity = { type: value, layer: '0', codes: [] };
      i++;
      while (i < pairs.length && (pairs[i] as [number, string])[0] !== 0) {
        const pair = pairs[i] as [number, string];
        if (pair[0] === 8) entity.layer = pair[1];
        entity.codes.push(pair);
        i++;
      }
      entities.push(entity);
      continue;
    }
    i++;
  }
  return { header, layers, entities };
}

const UNITS: Record<string, string> = { '0': 'unitless', '1': 'inches', '2': 'feet', '4': 'millimetres', '5': 'centimetres', '6': 'metres' };

const first = (e: DxfEntity, code: number): number => Number(e.codes.find(([c]) => c === code)?.[1] ?? Number.NaN);
const all = (e: DxfEntity, code: number): number[] => e.codes.filter(([c]) => c === code).map(([, v]) => Number(v));

export default defineTextTool({
  input: { label: 'DXF drawing (ASCII)', accept: '.dxf', placeholder: '0\nSECTION\n2\nHEADER…' },
  output: false,
  options: [
    {
      key: 'units',
      label: 'Expected units',
      type: 'select',
      choices: [
        { value: '4', label: 'Millimetres' },
        { value: '1', label: 'Inches' },
        { value: '6', label: 'Metres' },
        { value: 'any', label: 'Any' },
      ],
      default: '4',
    },
    { key: 'tiny', label: 'Shortest sensible line or arc', type: 'number', default: 0.01, min: 0, step: 0.001 },
  ],
  run(input, o) {
    const dxf = parseDxf(input);
    const findings: Field[] = [];
    const add = (label: string, value: string, tone: Field['tone']) => findings.push({ label, value, tone });
    const insunits = dxf.header.get('$INSUNITS')?.[0];
    if (insunits === undefined) add('Units', 'Not set ($INSUNITS missing): the receiver must guess the scale.', 'warn');
    else if (o.units !== 'any' && insunits !== o.units) add('Units', `The drawing says ${UNITS[insunits] ?? `code ${insunits}`}, expected ${UNITS[o.units]}.`, 'bad');
    else add('Units', UNITS[insunits] ?? `code ${insunits}`, 'ok');
    const version = dxf.header.get('$ACADVER')?.[0];
    if (version) add('DXF version', version, 'muted');
    const dimscale = Number(dxf.header.get('$DIMSCALE')?.[0] ?? 1);
    const ltscale = Number(dxf.header.get('$LTSCALE')?.[0] ?? 1);
    if (dimscale !== ltscale) add('Scales', `Dimension scale ${dimscale} differs from linetype scale ${ltscale}; check that one of them is not left from another drawing.`, 'warn');
    const counts = new Map<string, number>();
    for (const e of dxf.entities) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
    add('Entities', [...counts].map(([k, v]) => `${v} ${k}`).join(', ') || 'none', 'muted');
    const used = new Set(dxf.entities.map((e) => e.layer));
    const undefinedLayers = [...used].filter((l) => !dxf.layers.includes(l) && l !== '0');
    if (undefinedLayers.length) add('Layers', `Used but not defined: ${undefinedLayers.join(', ')}`, 'warn');
    const empty = dxf.layers.filter((l) => !used.has(l) && l !== '0' && l.toLowerCase() !== 'defpoints');
    if (empty.length) add('Empty layers', empty.join(', '), 'muted');
    const onZero = dxf.entities.filter((e) => e.layer === '0').length;
    if (onZero) add('Layer 0', `${onZero} entities sit on layer 0; drawing standards usually keep geometry on named layers.`, 'warn');
    const onDefpoints = dxf.entities.filter((e) => e.layer.toLowerCase() === 'defpoints' && e.type !== 'POINT').length;
    if (onDefpoints) add('Defpoints', `${onDefpoints} entities on Defpoints will not plot.`, 'warn');
    // Geometry checks.
    const lines = dxf.entities.filter((e) => e.type === 'LINE');
    const tinyLines = lines.filter((e) => Math.hypot(first(e, 11) - first(e, 10), first(e, 21) - first(e, 20)) < o.tiny).length;
    if (tinyLines) add('Zero-length lines', `${tinyLines} lines are shorter than ${o.tiny}.`, 'bad');
    const keyOf = (e: DxfEntity) => {
      const a = [first(e, 10), first(e, 20)].map((v) => v.toFixed(6)).join(',');
      const b = [first(e, 11), first(e, 21)].map((v) => v.toFixed(6)).join(',');
      return a < b ? `${a}|${b}` : `${b}|${a}`;
    };
    const seen = new Map<string, number>();
    for (const l of lines) seen.set(keyOf(l), (seen.get(keyOf(l)) ?? 0) + 1);
    const duplicates = [...seen.values()].reduce((s, v) => s + (v > 1 ? v - 1 : 0), 0);
    if (duplicates) add('Duplicate lines', `${duplicates} lines lie exactly on top of another (they cut twice on CNC and lasers).`, 'bad');
    const open = dxf.entities
      .filter((e) => e.type === 'LWPOLYLINE' && !(first(e, 70) & 1))
      .filter((e) => {
        const xs = all(e, 10);
        const ys = all(e, 20);
        return Math.hypot((xs[0] as number) - (xs[xs.length - 1] as number), (ys[0] as number) - (ys[ys.length - 1] as number)) > o.tiny;
      }).length;
    if (open) add('Open polylines', `${open} polylines are not closed; profiles for cutting usually should be.`, 'warn');
    const overridden = dxf.entities
      .filter((e) => e.type === 'DIMENSION')
      .filter((e) => {
        const textValue = e.codes.find(([c]) => c === 1)?.[1] ?? '';
        return textValue !== '' && textValue !== '<>' && !textValue.includes('<>');
      }).length;
    if (overridden) add('Dimension overrides', `${overridden} dimensions show typed text instead of the measured value.`, 'bad');
    const heights = [
      ...new Set(
        dxf.entities
          .filter((e) => e.type === 'TEXT' || e.type === 'MTEXT')
          .map((e) => first(e, 40))
          .filter(Number.isFinite),
      ),
    ];
    if (heights.length > 4)
      add(
        'Text heights',
        `${heights.length} different heights (${heights
          .slice(0, 8)
          .map((h) => fmt(h, 3))
          .join(', ')}…): standards allow only a few.`,
        'warn',
      );
    else if (heights.length) add('Text heights', heights.map((h) => fmt(h, 3)).join(', '), 'ok');
    if (findings.every((f) => f.tone !== 'bad' && f.tone !== 'warn')) findings.push({ label: 'Result', value: 'No problems found by these checks.', tone: 'ok' });

    // A quick picture of lines, arcs, circles and polylines.
    const segs: [number, number, number, number][] = [];
    for (const e of dxf.entities) {
      if (e.type === 'LINE') segs.push([first(e, 10), first(e, 20), first(e, 11), first(e, 21)]);
      else if (e.type === 'LWPOLYLINE') {
        const xs = all(e, 10);
        const ys = all(e, 20);
        for (let i = 0; i + 1 < xs.length; i++) segs.push([xs[i] as number, ys[i] as number, xs[i + 1] as number, ys[i + 1] as number]);
        if (first(e, 70) & 1 && xs.length > 2) segs.push([xs[xs.length - 1] as number, ys[ys.length - 1] as number, xs[0] as number, ys[0] as number]);
      } else if (e.type === 'CIRCLE' || e.type === 'ARC') {
        const cx = first(e, 10);
        const cy = first(e, 20);
        const r = first(e, 40);
        const a0 = e.type === 'ARC' ? (first(e, 50) * Math.PI) / 180 : 0;
        let a1 = e.type === 'ARC' ? (first(e, 51) * Math.PI) / 180 : 2 * Math.PI;
        if (a1 <= a0) a1 += 2 * Math.PI;
        const n = 24;
        for (let k = 0; k < n; k++) {
          const t0 = a0 + ((a1 - a0) * k) / n;
          const t1 = a0 + ((a1 - a0) * (k + 1)) / n;
          segs.push([cx + r * Math.cos(t0), cy + r * Math.sin(t0), cx + r * Math.cos(t1), cy + r * Math.sin(t1)]);
        }
      }
    }
    const finite = segs.filter((s) => s.every(Number.isFinite));
    let preview: { kind: 'svg'; svg: string } | undefined;
    if (finite.length) {
      const xs = finite.flatMap((s) => [s[0], s[2]]);
      const ys = finite.flatMap((s) => [s[1], s[3]]);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY, 1e-9);
      const s = 560 / span;
      const h = (Math.max(...ys) - minY) * s + 40;
      const d = finite.map(([x1, y1, x2, y2]) => `M${r2(20 + (x1 - minX) * s)} ${r2(h - 20 - (y1 - minY) * s)}L${r2(20 + (x2 - minX) * s)} ${r2(h - 20 - (y2 - minY) * s)}`).join('');
      preview = { kind: 'svg', svg: figure(600, h, `<path d='${d}' fill='none' stroke='#19222a' stroke-width='1'/>`) };
    }
    return { fields: findings, preview, warnings: ['These checks catch common drawing mistakes; they are not a certification of the drawing.'] };
  },
});
