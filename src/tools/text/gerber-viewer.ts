import { unzipSync } from 'fflate';
import { fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

type Aperture = { shape: 'C' | 'R' | 'O' | 'P'; size: number[] };
export interface Layer {
  name: string;
  kind: 'top' | 'bottom' | 'silk-top' | 'silk-bottom' | 'mask-top' | 'mask-bottom' | 'outline' | 'drill' | 'inner' | 'paste' | 'other';
  paths: string[];
  clear: string[];
  bounds: [number, number, number, number];
  notes: string[];
  apertures: number;
  holes: Map<number, number>;
}

export function layerKind(name: string): Layer['kind'] {
  const n = name.toLowerCase();
  if (/\.(drl|xln|exc|ncd)$|drill|\.txt$/.test(n)) return 'drill';
  if (/edge_cuts|\.gko$|\.gm1$|\.gml$|outline|\.bor$|profile/.test(n)) return 'outline';
  if (/f_silks|\.gto$|silk.*top|top.*silk|\.plc$/.test(n)) return 'silk-top';
  if (/b_silks|\.gbo$|silk.*bot|bot.*silk|\.pls$/.test(n)) return 'silk-bottom';
  if (/f_mask|\.gts$|\.stc$|mask.*top|top.*mask/.test(n)) return 'mask-top';
  if (/b_mask|\.gbs$|\.sts$|mask.*bot|bot.*mask/.test(n)) return 'mask-bottom';
  if (/f_paste|\.gtp$|paste.*top|\.crc$/.test(n)) return 'paste';
  if (/f_cu|\.gtl$|top.*copper|copper.*top|\.cmp$/.test(n)) return 'top';
  if (/b_cu|\.gbl$|bottom.*copper|copper.*bot|\.sol$/.test(n)) return 'bottom';
  if (/in\d+_cu|\.g\d+$|\.gp\d$/.test(n)) return 'inner';
  return 'other';
}

/** Renders a Gerber (RS-274X) file into SVG path data in millimetres. */
export function parseGerber(name: string, text: string): Layer {
  const layer: Layer = { name, kind: layerKind(name), paths: [], clear: [], bounds: [Infinity, Infinity, -Infinity, -Infinity], notes: [], apertures: 0, holes: new Map() };
  let intDigits = 2;
  let decDigits = 4;
  let trailing = false;
  let scale = 1; // to mm
  const apertures = new Map<number, Aperture>();
  let current: Aperture | undefined;
  let x = 0;
  let y = 0;
  let mode: 1 | 2 | 3 = 1;
  let region = false;
  let regionPath: string[] = [];
  let dark = true;
  const out = () => (dark ? layer.paths : layer.clear);
  const grow = (px: number, py: number, r = 0) => {
    layer.bounds[0] = Math.min(layer.bounds[0], px - r);
    layer.bounds[1] = Math.min(layer.bounds[1], py - r);
    layer.bounds[2] = Math.max(layer.bounds[2], px + r);
    layer.bounds[3] = Math.max(layer.bounds[3], py + r);
  };
  const coord = (s: string | undefined, prev: number) => {
    if (s === undefined) return prev;
    if (s.includes('.')) return Number(s) * scale;
    const neg = s.startsWith('-');
    let digits = s.replace(/^[+-]/, '');
    const total = intDigits + decDigits;
    digits = trailing ? digits.padEnd(total, '0') : digits.padStart(total, '0');
    const v = Number(`${digits.slice(0, digits.length - decDigits)}.${digits.slice(digits.length - decDigits)}`);
    return (neg ? -v : v) * scale;
  };
  const flash = (px: number, py: number) => {
    if (!current) return;
    const [a = 0, b = a] = current.size.map((v) => v * scale);
    grow(px, py, Math.max(a, b) / 2);
    if (current.shape === 'C') out().push(`M${r2(px - a / 2)} ${r2(py)}a${r2(a / 2)} ${r2(a / 2)} 0 1 0 ${r2(a)} 0a${r2(a / 2)} ${r2(a / 2)} 0 1 0 ${r2(-a)} 0Z`);
    else if (current.shape === 'R') out().push(`M${r2(px - a / 2)} ${r2(py - b / 2)}h${r2(a)}v${r2(b)}h${r2(-a)}Z`);
    else if (current.shape === 'O') {
      const r = Math.min(a, b) / 2;
      out().push(`M${r2(px - a / 2 + r)} ${r2(py - b / 2)}h${r2(a - 2 * r)}a${r2(r)} ${r2(r)} 0 0 1 0 ${r2(2 * r)}h${r2(-(a - 2 * r))}a${r2(r)} ${r2(r)} 0 0 1 0 ${r2(-2 * r)}Z`);
    } else {
      const n = Math.max(3, Math.round(current.size[1] ?? 6));
      const rot = ((current.size[2] ?? 0) * Math.PI) / 180;
      const pts = Array.from({ length: n }, (_, k) => [px + (a / 2) * Math.cos(rot + (2 * Math.PI * k) / n), py + (a / 2) * Math.sin(rot + (2 * Math.PI * k) / n)]);
      out().push(`M${pts.map((p) => p.map(r2).join(' ')).join('L')}Z`);
    }
  };
  const stroke = (x0: number, y0: number, x1: number, y1: number, i: number, j: number) => {
    const w = current ? (current.size[0] ?? 0) * scale : 0.1;
    let d: string;
    if (mode === 1) d = `M${r2(x0)} ${r2(y0)}L${r2(x1)} ${r2(y1)}`;
    else {
      const cx = x0 + i;
      const cy = y0 + j;
      const r = Math.hypot(i, j);
      const a0 = Math.atan2(y0 - cy, x0 - cx);
      let a1 = Math.atan2(y1 - cy, x1 - cx);
      const ccw = mode === 3;
      if (ccw && a1 <= a0) a1 += 2 * Math.PI;
      if (!ccw && a1 >= a0) a1 -= 2 * Math.PI;
      const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0;
      // SVG's y axis points down; the drawing is flipped later, so sweep follows the Gerber sense.
      d = `M${r2(x0)} ${r2(y0)}A${r2(r)} ${r2(r)} 0 ${large} ${ccw ? 1 : 0} ${r2(x1)} ${r2(y1)}`;
      grow(cx, cy, r);
    }
    grow(x0, y0, w / 2);
    grow(x1, y1, w / 2);
    if (region) regionPath.push(regionPath.length ? d.replace(/^M[^LA]+/, '') : d);
    else out().push(`${d}|${r2(w)}`);
  };
  const commands = text.replace(/\r/g, '').split('*');
  for (const rawCommand of commands) {
    const cmd = rawCommand.replace(/\n/g, '').trim().replace(/^%+/, '').replace(/%+$/, '');
    if (!cmd) continue;
    if (cmd.startsWith('FS')) {
      const m = /FS([LT])([AI])X(\d)(\d)Y(\d)(\d)/.exec(cmd);
      if (m) {
        trailing = m[1] === 'T';
        intDigits = Number(m[3]);
        decDigits = Number(m[4]);
      }
    } else if (cmd.startsWith('MOIN')) scale = 25.4;
    else if (cmd.startsWith('MOMM')) scale = 1;
    else if (cmd.startsWith('ADD')) {
      const m = /^ADD(\d+)([A-Za-z_][\w.]*),?(.*)$/.exec(cmd);
      if (m) {
        const shape = m[2] as string;
        const size = (m[3] ?? '').split('X').map(Number).filter(Number.isFinite);
        if (['C', 'R', 'O', 'P'].includes(shape)) apertures.set(Number(m[1]), { shape: shape as Aperture['shape'], size });
        else {
          apertures.set(Number(m[1]), { shape: 'C', size: [size[0] ?? 0.2] });
          if (!layer.notes.includes('macro')) layer.notes.push('macro');
        }
        layer.apertures++;
      }
    } else if (cmd.startsWith('LPD')) dark = true;
    else if (cmd.startsWith('LPC')) dark = false;
    else if (
      cmd.startsWith('AM') ||
      cmd.startsWith('TF') ||
      cmd.startsWith('TA') ||
      cmd.startsWith('TO') ||
      cmd.startsWith('TD') ||
      cmd.startsWith('IP') ||
      cmd.startsWith('LN') ||
      cmd.startsWith('SR')
    )
      continue;
    else {
      let rest = cmd;
      const g = /^G0?(\d+)/.exec(rest);
      if (g) {
        const code = Number(g[1]);
        if (code === 1 || code === 2 || code === 3) mode = code as 1 | 2 | 3;
        if (code === 36) {
          region = true;
          regionPath = [];
        }
        if (code === 37) {
          region = false;
          if (regionPath.length) out().push(`${regionPath.join('')}Z|fill`);
          regionPath = [];
        }
        if (code === 4) continue;
        rest = rest.slice(g[0].length);
      }
      const d = /D0?(\d+)$/.exec(rest);
      if (d && Number(d[1]) >= 10 && !/[XY]/.test(rest)) {
        current = apertures.get(Number(d[1]));
        continue;
      }
      const xm = /X([+-]?[\d.]+)/.exec(rest);
      const ym = /Y([+-]?[\d.]+)/.exec(rest);
      const im = /I([+-]?[\d.]+)/.exec(rest);
      const jm = /J([+-]?[\d.]+)/.exec(rest);
      const nx = coord(xm?.[1], x);
      const ny = coord(ym?.[1], y);
      const op = d ? Number(d[1]) : xm || ym ? 1 : 0;
      if (op === 1) stroke(x, y, nx, ny, coord(im?.[1], 0), coord(jm?.[1], 0));
      else if (op === 2 && region && regionPath.length) {
        out().push(`${regionPath.join('')}Z|fill`);
        regionPath = [];
      } else if (op === 3) flash(nx, ny);
      if (op === 1 && region && regionPath.length === 0) regionPath.push(`M${r2(x)} ${r2(y)}L${r2(nx)} ${r2(ny)}`);
      x = nx;
      y = ny;
    }
  }
  return layer;
}

/** Excellon drill files: tool sizes and hit positions, as circles. */
export function parseExcellon(name: string, text: string): Layer {
  const layer: Layer = { name, kind: 'drill', paths: [], clear: [], bounds: [Infinity, Infinity, -Infinity, -Infinity], notes: [], apertures: 0, holes: new Map() };
  let scale = 1;
  let leadingZeros = true;
  const tools = new Map<number, number>();
  let tool = 0;
  let intDigits = 3;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^INCH/.test(line)) {
      scale = 25.4;
      intDigits = 2;
    }
    if (/^METRIC/.test(line)) scale = 1;
    if (/TZ/.test(line) && /^(INCH|METRIC)/.test(line)) leadingZeros = true;
    if (/LZ/.test(line) && /^(INCH|METRIC)/.test(line)) leadingZeros = false;
    const def = /^T(\d+)(?:F\d+S\d+)?C([\d.]+)/.exec(line);
    if (def) {
      tools.set(Number(def[1]), Number(def[2]) * scale);
      layer.apertures++;
      continue;
    }
    const sel = /^T(\d+)$/.exec(line);
    if (sel) {
      tool = Number(sel[1]);
      continue;
    }
    const hit = /^X([+-]?[\d.]+)Y([+-]?[\d.]+)/.exec(line);
    if (hit) {
      const value = (s: string) => {
        if (s.includes('.')) return Number(s) * scale;
        const neg = s.startsWith('-');
        const digits = s.replace(/^[+-]/, '');
        const dec = scale === 1 ? 3 : 4;
        const full = leadingZeros ? digits.padEnd(intDigits + dec, '0') : digits.padStart(intDigits + dec, '0');
        const v = Number(`${full.slice(0, full.length - dec)}.${full.slice(full.length - dec)}`);
        return (neg ? -v : v) * scale;
      };
      const px = value(hit[1] as string);
      const py = value(hit[2] as string);
      const d = tools.get(tool) ?? 0.8;
      layer.holes.set(d, (layer.holes.get(d) ?? 0) + 1);
      layer.paths.push(`M${r2(px - d / 2)} ${r2(py)}a${r2(d / 2)} ${r2(d / 2)} 0 1 0 ${r2(d)} 0a${r2(d / 2)} ${r2(d / 2)} 0 1 0 ${r2(-d)} 0Z|fill`);
      layer.bounds = [Math.min(layer.bounds[0], px), Math.min(layer.bounds[1], py), Math.max(layer.bounds[2], px), Math.max(layer.bounds[3], py)];
    }
  }
  return layer;
}

const STYLE: Record<Layer['kind'], { colour: string; opacity: number; order: number }> = {
  outline: { colour: '#19222a', opacity: 1, order: 9 },
  bottom: { colour: '#1e5eff', opacity: 0.5, order: 1 },
  inner: { colour: '#b7861b', opacity: 0.35, order: 2 },
  top: { colour: '#d55e00', opacity: 0.7, order: 3 },
  'mask-bottom': { colour: '#2e8b57', opacity: 0.15, order: 0 },
  'mask-top': { colour: '#2e8b57', opacity: 0.2, order: 4 },
  paste: { colour: '#999999', opacity: 0.4, order: 5 },
  'silk-bottom': { colour: '#7a7a7a', opacity: 0.6, order: 5 },
  'silk-top': { colour: '#222222', opacity: 0.9, order: 6 },
  drill: { colour: '#ffffff', opacity: 1, order: 8 },
  other: { colour: '#8d99a3', opacity: 0.5, order: 7 },
};

export default defineTextTool({
  input: {
    label: 'Gerber, Excellon, or a ZIP of a board',
    binary: true,
    accept: '.zip,.gbr,.ger,.gtl,.gbl,.gto,.gbo,.gts,.gbs,.gko,.gm1,.drl,.xln,.txt',
    placeholder: 'Choose the ZIP the CAD program made for the board house.',
  },
  output: false,
  options: [
    {
      key: 'side',
      label: 'Show',
      type: 'segmented',
      choices: [
        { value: 'all', label: 'All layers' },
        { value: 'top', label: 'Top side' },
        { value: 'bottom', label: 'Bottom side' },
      ],
      default: 'all',
    },
  ],
  run(input, o, ctx) {
    const files: [string, string][] = [];
    if (ctx.file && ctx.file.bytes[0] === 0x50 && ctx.file.bytes[1] === 0x4b) {
      const entries = unzipSync(ctx.file.bytes);
      for (const [name, data] of Object.entries(entries)) if (!name.endsWith('/') && data.length) files.push([name, new TextDecoder().decode(data)]);
    } else files.push([ctx.file?.name ?? 'board.gbr', ctx.file ? new TextDecoder().decode(ctx.file.bytes) : input]);
    const layers = files
      .map(([name, text]) => (/^\s*(M48|;)/.test(text) || layerKind(name) === 'drill' ? parseExcellon(name, text) : /%FS|G04|%MO/.test(text) ? parseGerber(name, text) : null))
      .filter((l): l is Layer => l !== null)
      .filter((l) => o.side === 'all' || (o.side === 'top' ? !/bottom/.test(l.kind) : !/top/.test(l.kind)))
      .sort((a, b) => STYLE[a.kind].order - STYLE[b.kind].order);
    if (!layers.length) throw new ToolError('No Gerber or Excellon files were found.');
    const bounds = layers.reduce(
      (b, l) => [Math.min(b[0], l.bounds[0]), Math.min(b[1], l.bounds[1]), Math.max(b[2], l.bounds[2]), Math.max(b[3], l.bounds[3])],
      [Infinity, Infinity, -Infinity, -Infinity],
    );
    const outline = layers.find((l) => l.kind === 'outline');
    const board = outline && Number.isFinite(outline.bounds[0]) ? outline.bounds : bounds;
    const w = Math.max(1, (bounds[2] as number) - (bounds[0] as number));
    const h = Math.max(1, (bounds[3] as number) - (bounds[1] as number));
    const scale = Math.min(640 / w, 480 / h);
    const draw = (l: Layer) => {
      const style = STYLE[l.kind];
      const strokes = (list: string[], colour: string) =>
        list
          .map((p) => {
            const [d, how] = p.split('|');
            return how === 'fill' || !how
              ? `<path d='${d}' fill='${colour}'/>`
              : `<path d='${d}' fill='none' stroke='${colour}' stroke-width='${how}' stroke-linecap='round' stroke-linejoin='round'/>`;
          })
          .join('');
      return `<g opacity='${style.opacity}'>${strokes(l.paths, style.colour)}${strokes(l.clear, '#ffffff')}</g>`;
    };
    const body = `<rect x='${r2(board[0] as number)}' y='${r2(board[1] as number)}' width='${r2((board[2] as number) - (board[0] as number))}' height='${r2((board[3] as number) - (board[1] as number))}' fill='#0f3d2b' opacity='0.85'/>${layers.map(draw).join('')}`;
    const svg = figure(
      w * scale + 40,
      h * scale + 40,
      `<g transform='translate(20 ${r2(h * scale + 20)}) scale(${r2(scale)} ${r2(-scale)}) translate(${r2(-(bounds[0] as number))} ${r2(-(bounds[1] as number))})'>${body}</g>${label(22, 14, `${fmt(w, 4)} × ${fmt(h, 4)} mm`, { size: 10 })}`,
    );
    const fields: Field[] = [
      { label: 'Board size', value: `${fmt((board[2] as number) - (board[0] as number), 5)} × ${fmt((board[3] as number) - (board[1] as number), 5)} mm`, mono: true },
      ...layers.map((l) => ({
        label: l.name,
        value: `${l.kind}${l.kind === 'drill' ? `: ${[...l.holes].map(([d, n]) => `${n} × Ø${fmt(d, 3)}`).join(', ')}` : `, ${l.apertures} apertures, ${l.paths.length} objects`}`,
      })),
    ];
    const warnings = layers.some((l) => l.notes.includes('macro')) ? ['Aperture macros are drawn as small circles; pad shapes from macros look approximate.'] : [];
    return { fields, warnings, preview: { kind: 'svg', svg } };
  },
});
