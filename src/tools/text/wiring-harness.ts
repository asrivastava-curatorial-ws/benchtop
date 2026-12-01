import YAML from 'yaml';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# WireViz-style harness: connectors, cables, and what joins what.
connectors:
  X1:
    type: Molex KK 254
    subtype: female
    pinlabels: [GND, 5V, RX, TX]
  X2:
    type: JST XH
    subtype: female
    pinlabels: [GND, 5V, TX, RX]
cables:
  W1:
    wirecount: 4
    gauge: 0.25 mm2
    length: 0.3
    colors: [BK, RD, YE, GN]
connections:
  - - X1: [1-4]
    - W1: [1-4]
    - X2: [1, 2, 4, 3]`;

/** IEC 60757 colour codes. */
export const COLOURS: Record<string, string> = {
  BK: '#000000',
  BN: '#8b4513',
  RD: '#e3242b',
  OG: '#ff8c00',
  YE: '#ffd700',
  GN: '#2e8b57',
  BU: '#1e5eff',
  VT: '#8a2be2',
  GY: '#999999',
  WH: '#ffffff',
  PK: '#ff69b4',
  TQ: '#40e0d0',
  GD: '#d4af37',
  SR: '#c0c0c0',
};

const pins = (value: unknown): number[] => {
  const list = Array.isArray(value) ? value : [value];
  return list.flatMap((item) => {
    const text = String(item);
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(text);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => (a <= b ? a + i : a - i));
    }
    return [Number(text)];
  });
};

interface Harness {
  connectors: Record<string, { type?: string; subtype?: string; pinlabels?: string[]; pincount?: number }>;
  cables: Record<string, { wirecount?: number; gauge?: string; length?: number; colors?: string[]; shield?: boolean }>;
  connections: Record<string, unknown>[][];
}

export function parseHarness(text: string): { harness: Harness; links: { from: [string, number]; wire: [string, number]; to?: [string, number] }[]; problems: string[] } {
  const harness = YAML.parse(text) as Harness;
  if (!harness?.connectors || !harness.connections) throw new Error('Describe connectors, cables and connections (WireViz layout).');
  harness.cables ??= {};
  const problems: string[] = [];
  const links: { from: [string, number]; wire: [string, number]; to?: [string, number] }[] = [];
  for (const chain of harness.connections) {
    const parts = chain.map((step) => {
      const [name, value] = Object.entries(step)[0] ?? ['', []];
      return { name, pins: pins(value) };
    });
    const [a, w, b] = parts;
    if (!a || !w) continue;
    if (!harness.connectors[a.name]) problems.push(`${a.name} is not a connector.`);
    if (!harness.cables[w.name]) problems.push(`${w.name} is not a cable.`);
    if (b && !harness.connectors[b.name]) problems.push(`${b.name} is not a connector.`);
    if (a.pins.length !== w.pins.length || (b && b.pins.length !== w.pins.length)) problems.push(`A connection through ${w.name} lists different numbers of pins and wires.`);
    a.pins.forEach((pin, i) => {
      links.push({ from: [a.name, pin], wire: [w.name, w.pins[i] ?? 0], to: b ? [b.name, b.pins[i] ?? 0] : undefined });
    });
  }
  // Pins used twice and pins that do not exist.
  const used = new Map<string, number>();
  for (const l of links) {
    for (const end of [l.from, l.to]) {
      if (!end) continue;
      const c = harness.connectors[end[0]];
      const count = c?.pincount ?? c?.pinlabels?.length ?? 0;
      if (count && (end[1] < 1 || end[1] > count)) problems.push(`${end[0]} has no pin ${end[1]}.`);
      const key = `${end[0]}:${end[1]}`;
      used.set(key, (used.get(key) ?? 0) + 1);
    }
  }
  for (const [key, n] of used) if (n > 1) problems.push(`${key} has ${n} wires (splices need a splice entry).`);
  return { harness, links, problems: [...new Set(problems)] };
}

export default defineTextTool({
  input: { label: 'Harness (YAML)', sample: SAMPLE, placeholder: SAMPLE, language: 'yaml' },
  output: { label: 'Bill of materials (CSV)' },
  options: [],
  run(input) {
    const { harness, links, problems } = parseHarness(input);
    const names = Object.keys(harness.connectors);
    const left = names[0] ?? '';
    const right = names[1];
    const rowH = 22;
    const parts: string[] = [];
    const pinY = (_connector: string, pin: number) => 60 + (pin - 1) * rowH;
    const box = (name: string, x: number) => {
      const c = harness.connectors[name] ?? {};
      const count = c.pincount ?? c.pinlabels?.length ?? 0;
      parts.push(label(x, 30, `${name} ${c.type ?? ''}`.trim(), { size: 12, weight: 600 }), label(x, 44, c.subtype ?? '', { size: 10, color: '#5f6b75' }));
      for (let p = 1; p <= count; p++) {
        const y = pinY(name, p);
        parts.push(`<rect x='${x}' y='${y - 10}' width='120' height='${rowH}' fill='#f6f8f9' stroke='#b4bec6'/>`, label(x + 6, y + 5, `${p}  ${c.pinlabels?.[p - 1] ?? ''}`, { size: 11 }));
      }
    };
    box(left, 20);
    if (right) box(right, 420);
    links.forEach((l) => {
      const cable = harness.cables[l.wire[0]] ?? {};
      const colourCode = (cable.colors?.[l.wire[1] - 1] ?? 'GY').toUpperCase();
      const colour = COLOURS[colourCode.slice(0, 2)] ?? '#999999';
      const y1 = pinY(l.from[0], l.from[1]);
      const y2 = l.to ? pinY(l.to[0], l.to[1]) : y1;
      const x2 = l.to ? 420 : 300;
      parts.push(
        `<path d='M140 ${r2(y1)}C240 ${r2(y1)} 320 ${r2(y2)} ${x2} ${r2(y2)}' fill='none' stroke='#19222a' stroke-width='5'/><path d='M140 ${r2(y1)}C240 ${r2(y1)} 320 ${r2(y2)} ${x2} ${r2(y2)}' fill='none' stroke='${colour}' stroke-width='3'/>`,
      );
      parts.push(label(270, (y1 + y2) / 2 - 4, `${l.wire[0]}:${l.wire[1]} ${colourCode}`, { size: 9, anchor: 'middle', color: '#5f6b75' }));
    });
    const rows = Math.max(...names.map((n) => harness.connectors[n]?.pincount ?? harness.connectors[n]?.pinlabels?.length ?? 0), 1);
    const svg = figure(560, 80 + rows * rowH, parts.join(''));
    const bom = ['Item,Quantity,Unit,Description'];
    const types = new Map<string, number>();
    for (const name of names) {
      const c = harness.connectors[name] ?? {};
      const key = `${c.type ?? 'connector'}${c.subtype ? ` ${c.subtype}` : ''}, ${c.pincount ?? c.pinlabels?.length ?? '?'} pins`;
      types.set(key, (types.get(key) ?? 0) + 1);
    }
    for (const [key, n] of types) bom.push(`Connector,${n},pcs,"${key}"`);
    for (const [name, cable] of Object.entries(harness.cables)) {
      for (const colour of cable.colors ?? []) bom.push(`Wire,${cable.length ?? 0},m,"${cable.gauge ?? ''} ${colour} (${name})"`);
    }
    const fields: Field[] = [
      { label: 'Connectors', value: names.join(', ') },
      { label: 'Wires', value: String(links.length) },
    ];
    return { fields, warnings: problems, output: bom.join('\n'), filename: 'harness-bom.csv', preview: { kind: 'svg', svg } };
  },
});
