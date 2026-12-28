/** A stack of scanned pages: where each picture came from, how it is cut and cleaned, and what is written on it. */
import { LOOKS, type Look } from './clean';
import { type Quad, WHOLE } from './pix';
import type { Bend, Pose } from './warp';

/** A word that was read, in parts of the finished page. */
export interface Word {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** 0 to 100. */
  readonly sure: number;
  readonly line: number;
  readonly paragraph: number;
}
export interface Wipe {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export interface Page {
  readonly id: string;
  /** The document that holds the picture as it came. */
  readonly file: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Dots per inch when a scanner told; 0 for photographs. */
  readonly dpi: number;
  readonly quad: Quad;
  readonly turn: 0 | 1 | 2 | 3;
  /** Degrees it is straightened by. */
  readonly fine: number;
  /** The bend that was measured, and whether it is taken out. */
  readonly bend: Bend | null;
  readonly flat: boolean;
  /** Paper: its id, or '' for the shape the corners give. */
  readonly paper: string;
  readonly look: Look;
  readonly wipes: readonly Wipe[];
  readonly words: readonly Word[] | null;
  /** The settings the words were read with; another cut or turn makes them wrong. */
  readonly read: string;
}
export interface Scan {
  readonly v: 1;
  readonly id: string;
  readonly name: string;
  readonly pages: readonly Page[];
  readonly made: number;
}
export const newId = (): string => Math.random().toString(36).slice(2, 11) + Date.now().toString(36).slice(-3);
export const newScan = (name: string): Scan => ({ v: 1, id: newId(), name, pages: [], made: Date.now() });
export const newPage = (more: Partial<Page> & Pick<Page, 'file' | 'width' | 'height'>): Page => ({
  id: newId(),
  name: '',
  dpi: 0,
  quad: WHOLE,
  turn: 0,
  fine: 0,
  bend: null,
  flat: true,
  paper: '',
  look: LOOKS[0].look,
  wipes: [],
  words: null,
  read: '',
  ...more,
});

export const PAPER_MM: Record<string, readonly [number, number]> = {
  a3: [297, 420],
  a4: [210, 297],
  a5: [148, 210],
  a6: [105, 148],
  letter: [215.9, 279.4],
  legal: [215.9, 355.6],
  foolscap: [215.9, 342.9],
  card: [85.6, 54],
};
/** Width by height before the quarter turns, or 0 for what the corners tell. */
export function ratioOf(p: Page): number {
  const mm = PAPER_MM[p.paper];
  if (!mm) return 0;
  const [q0, q1, , q3] = p.quad;
  // The paper lies as the page in the picture lies.
  const wide = Math.hypot((q1[0] - q0[0]) * p.width, (q1[1] - q0[1]) * p.height) > Math.hypot((q3[0] - q0[0]) * p.width, (q3[1] - q0[1]) * p.height);
  const [a, b] = [Math.min(...mm), Math.max(...mm)];
  return wide ? b / a : a / b;
}
export const poseOf = (p: Page): Pose => ({ quad: p.quad, turn: p.turn, fine: p.fine, bend: p.flat ? p.bend : null, ratio: ratioOf(p) });
/** What decides where a word lies on the finished page. */
export const shapeKey = (p: Page): string => JSON.stringify([p.quad, p.turn, p.fine, p.flat && p.bend, p.paper]);

/** Quarter turns to the right for a page and for all that lies on it. */
export function turned(p: Page, by: 1 | -1 | 2): Page {
  const n = (((p.turn + by) % 4) + 4) % 4;
  const go = <T extends Wipe>(b: T): T =>
    by === 2 ? { ...b, x: 1 - b.x - b.w, y: 1 - b.y - b.h } : by === 1 ? { ...b, x: 1 - b.y - b.h, y: b.x, w: b.h, h: b.w } : { ...b, x: b.y, y: 1 - b.x - b.w, w: b.h, h: b.w };
  const next = { ...p, turn: n as Page['turn'], wipes: p.wipes.map(go) };
  return { ...next, words: null, read: '' };
}

/** Parts of a page's width that belong to the left and to the right half of a book. */
export function halves(p: Page, at: number): [Page, Page] {
  const [a, b, c, d] = p.quad;
  const mid = (u: readonly [number, number], v: readonly [number, number]) => [u[0] + (v[0] - u[0]) * at, u[1] + (v[1] - u[1]) * at] as const;
  const [top, foot] = [mid(a, b), mid(d, c)];
  const plain = { bend: null, fine: 0, wipes: [], words: null, read: '', paper: '' };
  return [
    { ...p, ...plain, id: newId(), quad: [a, top, foot, d] },
    { ...p, ...plain, id: newId(), quad: [top, b, c, foot] },
  ];
}

/** The finished size in millimetres: the paper that was chosen, else what the scanner's dots tell, else as if A4 were as wide. */
export function millimetres(p: Page, w: number, h: number, fallback: string): [number, number] {
  const mm = PAPER_MM[p.paper] ?? (p.dpi ? null : PAPER_MM[fallback]);
  if (mm) {
    const [a, b] = [Math.min(...mm), Math.max(...mm)];
    const ratio = Math.max(w, h) / Math.min(w, h);
    // The page keeps its shape and fits into the paper.
    const long = Math.min(b, a * ratio);
    return w > h ? [long, long / ratio] : [long / ratio, long];
  }
  const dpi = p.dpi || 200;
  return [(w / dpi) * 25.4, (h / dpi) * 25.4];
}

/** What a reader takes for letters although it is a rule, a fold or the edge of the paper. */
export function withoutDirt(words: readonly Word[]): Word[] {
  const mark = (w: Word) => !/[\p{L}\p{N}]/u.test(w.text);
  const written = new Set(words.filter((w) => !mark(w)).map((w) => w.line));
  return words.filter((w) => !mark(w) || (written.has(w.line) && w.x > 0.008 && w.x + w.w < 0.992 && !(/^[|¦_~]+$/.test(w.text) && w.sure < 80)));
}

interface Line {
  text: string;
  paragraph: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Width of its first word. */
  first: number;
}
/** Whether a line goes on where the one before ended: its first word would not have found room there. */
function goesOn(a: Line, b: Line, edge: number): boolean {
  const [ha, hb] = [a.y1 - a.y0, b.y1 - b.y0];
  return Math.abs(a.x0 - b.x0) < 0.02 && Math.max(ha, hb) < Math.min(ha, hb) * 1.45 && b.y0 - a.y1 > -ha && b.y0 - a.y1 < ha * 1.6 && edge - a.x1 < b.first + 0.012;
}
/** Text of a page in lines and paragraphs; words broken at the end of a line are joined again. */
export function textOf(words: readonly Word[]): string {
  const lines: Line[] = [];
  let at = -1;
  for (const w of words) {
    const now = lines[lines.length - 1];
    if (now && w.line === at && w.paragraph === now.paragraph) {
      now.text += ` ${w.text}`;
      now.x1 = Math.max(now.x1, w.x + w.w);
      now.y0 = Math.min(now.y0, w.y);
      now.y1 = Math.max(now.y1, w.y + w.h);
    } else lines.push({ text: w.text, paragraph: w.paragraph, x0: w.x, x1: w.x + w.w, y0: w.y, y1: w.y + w.h, first: w.w });
    at = w.line;
  }
  const paragraphs: string[][] = [];
  lines.forEach((l, i) => {
    const before = lines[i - 1];
    // The right edge of the column that both lines stand in.
    const edge = Math.max(...lines.filter((o) => Math.abs(o.x0 - l.x0) < 0.02).map((o) => o.x1));
    if (before && (before.paragraph === l.paragraph || goesOn(before, l, edge))) paragraphs[paragraphs.length - 1].push(l.text);
    else paragraphs.push([l.text]);
  });
  return paragraphs.map((lines) => lines.reduce((all, line) => (!all ? line : /[A-Za-z]-$/.test(all) && /^[a-z]/.test(line) ? all.slice(0, -1) + line : `${all} ${line}`), '')).join('\n\n');
}
/** Changed text is spread over the places of the old words, line by line. */
export function rewritten(words: readonly Word[], line: number, text: string): Word[] {
  const old = words.filter((w) => w.line === line);
  if (!old.length) return [...words];
  const parts = text.trim().split(/\s+/).filter(Boolean);
  const [x0, x1] = [Math.min(...old.map((w) => w.x)), Math.max(...old.map((w) => w.x + w.w))];
  const [y0, y1] = [Math.min(...old.map((w) => w.y)), Math.max(...old.map((w) => w.y + w.h))];
  const long = parts.reduce((n, t) => n + t.length + 1, -1);
  let at = 0;
  const made = parts.map((t, i): Word => {
    // As many words as before: each keeps its place.
    if (parts.length === old.length) return { ...old[i], text: t, sure: t === old[i].text ? old[i].sure : 100 };
    const x = x0 + ((x1 - x0) * at) / long;
    at += t.length + 1;
    return { text: t, x, y: y0, w: ((x1 - x0) * t.length) / long, h: y1 - y0, sure: 100, line, paragraph: old[0].paragraph };
  });
  const first = words.indexOf(old[0]);
  return [...words.slice(0, first), ...made, ...words.slice(first).filter((w) => w.line !== line)];
}

/** Names for files: {name}, {date}, {time}, {n} and {n:3}. */
export function named(pattern: string, name: string, n: number, now = new Date()): string {
  const two = (v: number) => String(v).padStart(2, '0');
  const text = pattern
    .replace(/\{name\}/g, name)
    .replace(/\{date\}/g, `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`)
    .replace(/\{time\}/g, `${two(now.getHours())}-${two(now.getMinutes())}`)
    .replace(/\{n(?::(\d))?\}/g, (_, w) => String(n).padStart(Number(w ?? 1), '0'));
  return (
    text
      .replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 150) || 'Scan'
  );
}
/** Where one document ends and the next begins: at empty pages, or after so many pages. */
export function documentsOf(pages: readonly Page[], how: 'one' | 'empty' | 'every', every: number, empty: ReadonlySet<string>): Page[][] {
  if (how === 'one') return pages.length ? [[...pages]] : [];
  const out: Page[][] = [[]];
  for (const p of pages) {
    if (how === 'empty' && empty.has(p.id)) {
      if (out[out.length - 1].length) out.push([]);
      continue;
    }
    if (how === 'every' && out[out.length - 1].length >= Math.max(1, every)) out.push([]);
    out[out.length - 1].push(p);
  }
  return out.filter((d) => d.length);
}
