import { fmt } from '../../lib/eng/num';
import { COLORS, figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# name, width, height, quantity, can turn (yes/no)
Side, 560, 720, 2, no
Shelf, 764, 540, 3, yes
Top, 800, 580, 1, no
Back, 764, 700, 1, yes
Door, 396, 716, 2, no
Drawer front, 396, 180, 4, no`;

export interface Part {
  name: string;
  w: number;
  h: number;
  rotate: boolean;
}

export interface Placed extends Part {
  x: number;
  y: number;
  turned: boolean;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function parseParts(text: string): Part[] {
  const out: Part[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const cells = line.split(/\s*[,;\t]\s*/);
    const [name, w, h, qty, turn] = cells;
    const width = Number(w);
    const height = Number(h);
    const count = qty === undefined || qty === '' ? 1 : Number(qty);
    if (!(width > 0 && height > 0 && count >= 1)) throw new Error(`Each line needs a name, width, height and quantity: “${line}”`);
    for (let i = 0; i < Math.min(1000, Math.round(count)); i++) out.push({ name: name ?? '', w: width, h: height, rotate: !/^(n|no|false|0)$/i.test((turn ?? 'yes').trim()) });
  }
  if (!out.length) throw new Error('List the parts to cut.');
  return out;
}

/** Packs parts on sheets.  Guillotine keeps every cut straight across (panel saws); free packing suits CNC routers. */
export function pack(parts: readonly Part[], sheetW: number, sheetH: number, kerf: number, mode: 'guillotine' | 'free'): Placed[][] {
  const order = [...parts].sort((a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h);
  const sheets: { free: Rect[]; placed: Placed[] }[] = [];
  const fits = (r: Rect, w: number, h: number) => w <= r.w + 1e-9 && h <= r.h + 1e-9;
  for (const part of order) {
    if ((part.w > sheetW || part.h > sheetH) && (!part.rotate || part.h > sheetW || part.w > sheetH)) throw new Error(`${part.name} (${part.w} × ${part.h}) does not fit on the sheet.`);
    let done = false;
    for (const sheet of [...sheets, null]) {
      const target = sheet ?? { free: [{ x: 0, y: 0, w: sheetW + kerf, h: sheetH + kerf }], placed: [] };
      // Best short-side fit among free rectangles, both ways round.
      let best: { r: Rect; w: number; h: number; turned: boolean; score: number } | null = null;
      for (const r of target.free) {
        for (const turned of part.rotate ? [false, true] : [false]) {
          const w = (turned ? part.h : part.w) + kerf;
          const h = (turned ? part.w : part.h) + kerf;
          if (!fits(r, w, h)) continue;
          const score = Math.min(r.w - w, r.h - h);
          if (!best || score < best.score) best = { r, w, h, turned, score };
        }
      }
      if (!best) continue;
      const placed: Placed = { ...part, x: best.r.x, y: best.r.y, turned: best.turned };
      target.placed.push(placed);
      const used: Rect = { x: best.r.x, y: best.r.y, w: best.w, h: best.h };
      if (mode === 'guillotine') {
        // Split the leftover along the shorter leftover axis.
        target.free = target.free.filter((r) => r !== best?.r);
        const right = best.r.w - best.w;
        const below = best.r.h - best.h;
        if (right < below) {
          target.free.push({ x: used.x + used.w, y: used.y, w: right, h: used.h }, { x: used.x, y: used.y + used.h, w: best.r.w, h: below });
        } else {
          target.free.push({ x: used.x + used.w, y: used.y, w: right, h: best.r.h }, { x: used.x, y: used.y + used.h, w: used.w, h: below });
        }
        target.free = target.free.filter((r) => r.w > 0 && r.h > 0);
      } else {
        // Maximal rectangles: split every free rectangle the part overlaps, then prune contained ones.
        const next: Rect[] = [];
        for (const r of target.free) {
          if (used.x >= r.x + r.w || used.x + used.w <= r.x || used.y >= r.y + r.h || used.y + used.h <= r.y) {
            next.push(r);
            continue;
          }
          if (used.x > r.x) next.push({ x: r.x, y: r.y, w: used.x - r.x, h: r.h });
          if (used.x + used.w < r.x + r.w) next.push({ x: used.x + used.w, y: r.y, w: r.x + r.w - used.x - used.w, h: r.h });
          if (used.y > r.y) next.push({ x: r.x, y: r.y, w: r.w, h: used.y - r.y });
          if (used.y + used.h < r.y + r.h) next.push({ x: r.x, y: used.y + used.h, w: r.w, h: r.y + r.h - used.y - used.h });
        }
        target.free = next.filter(
          (a, i) =>
            !next.some((b, j) => j !== i && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h && (j < i || a.w !== b.w || a.h !== b.h || a.x !== b.x || a.y !== b.y)),
        );
      }
      if (!sheet) sheets.push(target);
      done = true;
      break;
    }
    if (!done) throw new Error(`${part.name} could not be placed.`);
  }
  return sheets.map((s) => s.placed);
}

export default defineTextTool({
  input: { label: 'Parts', sample: SAMPLE, placeholder: SAMPLE },
  output: { label: 'Cutting list (CSV)' },
  options: [
    { key: 'sheetW', label: 'Sheet length', type: 'number', default: 2440, min: 10, step: 10, unit: 'mm' },
    { key: 'sheetH', label: 'Sheet width', type: 'number', default: 1220, min: 10, step: 10, unit: 'mm' },
    { key: 'kerf', label: 'Saw kerf', type: 'number', default: 3.2, min: 0, step: 0.1, unit: 'mm' },
    { key: 'trim', label: 'Edge trim on each side', type: 'number', default: 5, min: 0, step: 1, unit: 'mm' },
    {
      key: 'mode',
      label: 'Cuts',
      type: 'segmented',
      choices: [
        { value: 'guillotine', label: 'Straight through (panel saw)' },
        { value: 'free', label: 'Any (CNC)' },
      ],
      default: 'guillotine',
    },
  ],
  run(input, o) {
    const parts = parseParts(input);
    const usableW = o.sheetW - 2 * o.trim;
    const usableH = o.sheetH - 2 * o.trim;
    const sheets = pack(parts, usableW, usableH, o.kerf, o.mode as 'guillotine' | 'free');
    const partArea = parts.reduce((s, p) => s + p.w * p.h, 0);
    const sheetArea = o.sheetW * o.sheetH;
    const fields: Field[] = [
      { label: 'Sheets', value: String(sheets.length), mono: true },
      { label: 'Parts', value: String(parts.length), mono: true },
      { label: 'Material used', value: `${fmt((100 * partArea) / (sheets.length * sheetArea), 3)} %`, mono: true },
      { label: 'Offcut and waste', value: `${fmt((sheets.length * sheetArea - partArea) / 1e6, 4)} m²`, mono: true },
    ];
    const names = [...new Set(parts.map((p) => p.name))];
    const rows = ['Sheet,Part,Length,Width,x,y,Turned'];
    const drawings: string[] = [];
    const scale = 600 / o.sheetW;
    const sheetPx = o.sheetH * scale;
    sheets.forEach((placed, s) => {
      const top = 30 + s * (sheetPx + 34);
      drawings.push(label(10, top - 8, `Sheet ${s + 1}`, { size: 12, weight: 600 }));
      drawings.push(`<rect x='10' y='${r2(top)}' width='${r2(o.sheetW * scale)}' height='${r2(sheetPx)}' fill='#f3efe4' stroke='#5f6b75'/>`);
      for (const p of placed) {
        const w = p.turned ? p.h : p.w;
        const h = p.turned ? p.w : p.h;
        const x = 10 + (o.trim + p.x) * scale;
        const y = top + (o.trim + p.y) * scale;
        const colour = COLORS[names.indexOf(p.name) % COLORS.length] as string;
        drawings.push(`<rect x='${r2(x)}' y='${r2(y)}' width='${r2(w * scale)}' height='${r2(h * scale)}' fill='${colour}' fill-opacity='0.35' stroke='${colour}'/>`);
        if (w * scale > 40 && h * scale > 14) drawings.push(label(x + 3, y + 12, `${p.name} ${p.w}×${p.h}`, { size: 9 }));
        rows.push([s + 1, `"${p.name.replace(/"/g, '""')}"`, p.w, p.h, fmt(o.trim + p.x, 6), fmt(o.trim + p.y, 6), p.turned ? 'yes' : 'no'].join(','));
      }
    });
    const svg = figure(620, 30 + sheets.length * (sheetPx + 34), drawings.join(''));
    return { fields, output: rows.join('\n'), preview: { kind: 'svg', svg }, filename: 'cutting-list.csv' };
  },
});
