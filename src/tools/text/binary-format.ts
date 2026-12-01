import { esc, figure, INK, MUTED } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { interpretKsy, type KsyNode, toPlain } from '../../lib/kaitai';
import { defineTextTool, type Field } from '../types';

export const KSY = `meta:
  id: sensor_log
  endian: le
seq:
  - id: magic
    contents: "SLOG"
  - id: version
    type: u1
  - id: unit
    type: u1
    enum: units
  - id: name_len
    type: u1
  - id: name
    type: str
    size: name_len
    encoding: ASCII
  - id: count
    type: u2
  - id: readings
    type: reading
    repeat: expr
    repeat-expr: count
types:
  reading:
    seq:
      - id: seconds
        type: u4
      - id: value
        type: s2
    instances:
      celsius:
        value: value / 10.0
enums:
  units:
    1: celsius
    2: fahrenheit
`;

export const SAMPLE_HEX = '53 4c 4f 47 01 01 04 47 32 2d 4e 03 00 00 00 00 00 d7 00 3c 00 00 00 da 00 78 00 00 00 dc 00';

const TINTS = ['#dbe8f6', '#fde2cc', '#d9f0e1', '#f6d9dd', '#e6dcf3', '#f3ecd0', '#d5eef0', '#eadfd6'];

function leaves(node: KsyNode, out: KsyNode[] = []): KsyNode[] {
  if (node.children?.length) for (const child of node.children) leaves(child, out);
  else if (node.size > 0) out.push(node);
  return out;
}

function hexMap(bytes: Uint8Array, fields: readonly KsyNode[], limit: number): string {
  const shown = Math.min(bytes.length, limit);
  const rows = Math.ceil(shown / 16);
  const owner = new Int32Array(shown).fill(-1);
  fields.forEach((field, index) => {
    for (let i = field.offset; i < Math.min(field.offset + field.size, shown); i++) owner[i] = index;
  });
  const cellW = 24;
  const cellH = 20;
  const left = 64;
  const top = 34;
  let body = '';
  for (let r = 0; r < rows; r++) {
    body += `<text x='${left - 8}' y='${top + r * cellH + 14}' text-anchor='end' font-size='11' fill='${MUTED}' font-family='JetBrains Mono, monospace'>${(r * 16).toString(16).padStart(6, '0')}</text>`;
    for (let c = 0; c < 16; c++) {
      const i = r * 16 + c;
      if (i >= shown) break;
      const who = owner[i] ?? -1;
      const fill = who >= 0 ? (TINTS[who % TINTS.length] ?? '#eee') : '#ffffff';
      body += `<rect x='${left + c * cellW}' y='${top + r * cellH}' width='${cellW - 1}' height='${cellH - 1}' fill='${fill}' stroke='${who >= 0 ? 'none' : '#d0d7de'}'/><text x='${left + c * cellW + cellW / 2}' y='${top + r * cellH + 14}' text-anchor='middle' font-size='11' fill='${INK}' font-family='JetBrains Mono, monospace'>${(bytes[i] ?? 0).toString(16).padStart(2, '0')}</text>`;
    }
  }
  const legendTop = top + rows * cellH + 18;
  const legend = fields
    .slice(0, 24)
    .map((field, index) => {
      const x = 14 + (index % 3) * 150;
      const y = legendTop + Math.floor(index / 3) * 18;
      return `<rect x='${x}' y='${y - 10}' width='12' height='12' fill='${TINTS[index % TINTS.length]}'/><text x='${x + 18}' y='${y}' font-size='11' fill='${INK}' font-family='Barlow, system-ui, sans-serif'>${esc(field.name.length > 20 ? `${field.name.slice(0, 19)}…` : field.name)}</text>`;
    })
    .join('');
  const height = legendTop + Math.ceil(Math.min(fields.length, 24) / 3) * 18 + 8;
  return figure(Math.max(left + 16 * cellW + 12, 470), height, body + legend, shown < bytes.length ? `First ${shown} of ${bytes.length} bytes` : `${bytes.length} bytes`);
}

function show(node: KsyNode): string {
  if (node.enumName) return `${node.enumName} (${String(node.value)})`;
  if (node.value instanceof Uint8Array) return Array.from(node.value.slice(0, 24), (b) => b.toString(16).padStart(2, '0')).join(' ') + (node.value.length > 24 ? ' …' : '');
  if (typeof node.value === 'string') return JSON.stringify(node.value);
  if (Array.isArray(node.value) && node.type === 'contents') return node.value.map((b) => Number(b).toString(16).padStart(2, '0')).join(' ');
  if (typeof node.value === 'bigint') return node.value.toString();
  if (typeof node.value === 'number') return Number.isInteger(node.value) ? `${node.value} (0x${node.value.toString(16)})` : String(node.value);
  return String(node.value);
}

function tree(node: KsyNode, depth: number, lines: string[]): void {
  const at = `${node.offset.toString(16).padStart(6, '0')}  ${String(node.size).padStart(6)}  `;
  if (node.kind) {
    lines.push(`${at}${'  '.repeat(depth)}${node.name}: ${node.type}`);
    for (const child of node.children ?? []) tree(child, depth + 1, lines);
  } else lines.push(`${at}${'  '.repeat(depth)}${node.name}: ${node.type} = ${show(node)}`);
}

export default defineTextTool({
  input: { label: 'Binary file (or hex bytes)', binary: true, sample: SAMPLE_HEX, placeholder: 'Open a file, or paste hex bytes' },
  output: { label: 'Parsed structure' },
  options: [
    { key: 'ksy', label: 'Format description (.ksy YAML)', type: 'text', multiline: true, mono: true, wide: true, default: KSY },
    {
      key: 'view',
      label: 'Show',
      type: 'segmented',
      choices: [
        { value: 'tree', label: 'Offsets and values' },
        { value: 'json', label: 'JSON' },
      ],
      default: 'tree',
    },
    { key: 'mapBytes', label: 'Bytes in the map', type: 'number', default: 512, min: 16, max: 4096, step: 16 },
  ],
  async run(input, o, ctx) {
    let bytes: Uint8Array;
    if (ctx.file) bytes = ctx.file.bytes;
    else {
      const hex = input.replace(/0x/gi, '').replace(/[\s,:]/g, '');
      if (!/^([0-9a-fA-F]{2})*$/.test(hex)) throw new ToolError('Typed input is read as hex bytes; open a file to parse binary data directly.');
      bytes = Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
    }
    const { parse } = await import('yaml');
    let spec: unknown;
    try {
      spec = parse(o.ksy);
    } catch (error) {
      throw new ToolError(`The .ksy description is not valid YAML: ${error instanceof Error ? error.message : String(error)}`);
    }
    const result = interpretKsy(spec, bytes);
    const fields: Field[] = [
      { label: 'Format', value: result.id },
      { label: 'Bytes read', value: `${result.consumed.toLocaleString('en')} of ${bytes.length.toLocaleString('en')}` },
      { label: 'Fields', value: String(leaves(result.root).length) },
    ];
    const warnings = result.consumed < bytes.length ? [`${(bytes.length - result.consumed).toLocaleString('en')} bytes after offset ${result.consumed} are not described.`] : [];
    const preview = { kind: 'svg' as const, svg: hexMap(bytes, leaves(result.root), o.mapBytes) };
    if (o.view === 'json') return { output: JSON.stringify(toPlain(result.root), (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2), language: 'json', fields, warnings, preview };
    const lines = ['offset    size  field'];
    tree(result.root, 0, lines);
    return { output: lines.join('\n'), fields, warnings, preview };
  },
});
