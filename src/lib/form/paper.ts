/**
 * The form on paper: sheets with circles to fill in, and reading them back from a scan or a photograph.
 * Four black squares tell where the sheet lies; a row of small ones tells which sheet it is.
 */
import { type Colour, type Grey, greyOf, inkOf, type Point, type Quad, smaller, things } from '../scan/pix';
import { flatten, through, type View, viewOf } from '../scan/warp';
import type { Form, Question, Rule } from './model';
import { WORDS } from './runtime';

/** Everything in millimetres, from the top left corner of an A4 sheet. */
export type Mark =
  | { readonly t: 'text'; readonly x: number; readonly y: number; readonly size: number; readonly bold: boolean; readonly text: string; readonly middle?: boolean }
  | { readonly t: 'box'; readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly full: boolean }
  | { readonly t: 'ring'; readonly x: number; readonly y: number; readonly r: number };
export interface Bubble {
  readonly q: string;
  /** Row of a grid. */
  readonly row: string;
  readonly value: string;
  readonly x: number;
  readonly y: number;
}
export interface Area {
  readonly q: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export interface Sheet {
  readonly page: number;
  readonly marks: readonly Mark[];
  readonly bubbles: readonly Bubble[];
  readonly areas: readonly Area[];
}
/** Width of a text in millimetres. */
export type Measure = (text: string, size: number, bold: boolean) => number;

export const PAGE = { w: 210, h: 297 } as const;
const LEFT = 16;
const WIDE = 178;
const TOP = 27;
const FOOT = 272;
export const R = 2.3;
/** Middles of the four squares. */
const CORNERS: readonly Point[] = [
  [13, 13],
  [197, 13],
  [197, 284],
  [13, 284],
];
const CODE = { x: 62, y: 11, step: 5, size: 4, bits: 17 } as const;

const PAPER: Record<string, { fill: string; one: string; many: string; only: string; page: string }> = {
  en: { fill: 'Please fill the circles in completely, with a dark pen.', one: 'one', many: 'as many as fit', only: 'Only if “{q}”: {a}', page: 'Page {n} of {of}' },
  hi: { fill: 'कृपया गोले गहरे पेन से पूरे भरें।', one: 'एक', many: 'जितने सही हों', only: 'केवल तब जब “{q}”: {a}', page: 'पृष्ठ {n} / {of}' },
  kn: { fill: 'ದಯವಿಟ್ಟು ವೃತ್ತಗಳನ್ನು ಗಾಢ ಪೆನ್ನಿನಿಂದ ಪೂರ್ಣವಾಗಿ ತುಂಬಿ.', one: 'ಒಂದು', many: 'ಸರಿಯಾದವೆಲ್ಲ', only: '“{q}”: {a} ಆಗಿದ್ದರೆ ಮಾತ್ರ', page: 'ಪುಟ {n} / {of}' },
};

/** Eight bits that tell this form from others. */
function mixOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h ^ (h >>> 8) ^ (h >>> 16) ^ (h >>> 24)) & 255;
}
/** Which cells of the row are black: one that always is, four for the page, eight for the form, four to check them. */
export function codeOf(form: string, page: number): boolean[] {
  const value = ((page & 15) << 8) | mixOf(form);
  let check = 0b1011;
  for (let i = 0; i < 3; i++) check ^= (value >> (i * 4)) & 15;
  const bits = (value << 4) | (check & 15);
  return Array.from({ length: CODE.bits }, (_, i) => i === 0 || ((bits >> (16 - i)) & 1) === 1);
}

/** The squares that tell where a sheet lies and which it is. */
export const squaresOf = (id: string, page: number): Mark[] => [
  ...CORNERS.map(([x, y]): Mark => ({ t: 'box', x: x - 3, y: y - 3, w: 6, h: 6, full: true })),
  ...codeOf(id, page).flatMap((on, k): Mark[] => (on ? [{ t: 'box', x: CODE.x + k * CODE.step, y: CODE.y, w: CODE.size, h: CODE.size, full: true }] : [])),
];

function wrapped(text: string, size: number, bold: boolean, width: number, measure: Measure): string[] {
  return text.split('\n').flatMap((p) => {
    const out: string[] = [];
    let line = '';
    for (const word of p.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, size, bold) > width) {
        out.push(line);
        line = word;
      } else line = next;
    }
    return line ? [...out, line] : out;
  });
}

/** The sheets of a form.  What cannot be given on paper (files, hidden values) is left out. */
export function sheetsOf(f: Form, lang: string, measure: Measure): Sheet[] {
  const say = (key: string, text: string) => (lang !== f.languages[0] && f.tr[lang]?.[key]) || text;
  const word = (key: string) => WORDS[lang]?.[key] ?? WORDS.en[key];
  const own = PAPER[lang] ?? PAPER.en;
  interface Open {
    marks: Mark[];
    bubbles: Bubble[];
    areas: Area[];
  }
  const pages: Open[] = [];
  let now: Open = { marks: [], bubbles: [], areas: [] };
  let y = TOP;
  const fresh = () => {
    now = { marks: [], bubbles: [], areas: [] };
    pages.push(now);
    y = TOP;
  };
  fresh();
  const text = (x: number, at: number, t: string, size: number, bold = false, middle = false) => now.marks.push({ t: 'text', x, y: at, size, bold, text: t, middle });
  const bubble = (q: Question, row: string, value: string, x: number, at: number) => {
    now.marks.push({ t: 'ring', x, y: at, r: R });
    now.bubbles.push({ q: q.id, row, value, x, y: at });
  };
  for (const l of wrapped(say('title', f.title), 6.5, true, WIDE, measure)) {
    text(LEFT, y + 5, l, 6.5, true);
    y += 8.5;
  }
  for (const l of [...(f.intro ? wrapped(say('intro', f.intro), 4, false, WIDE, measure) : []), ...wrapped(own.fill, 4, false, WIDE, measure)]) {
    text(LEFT, y + 3.5, l, 4);
    y += 5.4;
  }
  y += 5;
  const condition = (r: Rule): string => {
    const q = f.items.find((x) => x.id === r.q);
    if (!q) return '';
    const value = r.value === 'yes' || r.value === 'no' ? word(r.value) : say(`${q.id}.c.${r.value}`, q.choices.find((c) => c.id === r.value)?.text ?? r.value);
    const a = { is: value, not: `≠ ${value}`, more: `> ${value}`, less: `< ${value}`, filled: '…', empty: '–' }[r.how];
    return own.only.replace('{q}', say(`${q.id}.title`, q.title)).replace('{a}', a);
  };
  let number = 0;
  /** How high a question gets, and how to draw it from there. */
  const plan = (q: Question): { high: number; draw: () => void } | null => {
    if (['hidden', 'file', 'page'].includes(q.kind)) return null;
    const title = q.kind === 'agree' ? [] : wrapped(say(`${q.id}.title`, q.title), 4.4, true, WIDE - 9, measure);
    const only = (q.show?.rules ?? []).map(condition).filter(Boolean);
    const help = [...(q.help ? wrapped(say(`${q.id}.help`, q.help), 3.7, false, WIDE - 9, measure) : []), ...only.flatMap((o) => wrapped(o, 3.7, false, WIDE - 9, measure))];
    const head = title.length * 5.8 + help.length * 4.9 + (title.length || help.length ? 1.5 : 0);
    const n = q.kind === 'note' ? 0 : ++number;
    const heading = () => {
      const x = q.kind === 'note' ? LEFT : LEFT + 9;
      title.forEach((l, i) => {
        text(x, y + 4.2 + i * 5.8, l, 4.4, true);
      });
      if (n && title.length) text(LEFT, y + 4.2, `${n}.`, 4.4, true);
      help.forEach((l, i) => {
        text(x, y + 3.8 + title.length * 5.8 + i * 4.9, l, 3.7);
      });
      y += head;
    };
    const X = LEFT + 9;
    const W = WIDE - 9;
    if (q.kind === 'note')
      return {
        high: head + 3,
        draw: () => {
          heading();
          y += 3;
        },
      };
    if (['one', 'many', 'yesno', 'agree'].includes(q.kind)) {
      const list =
        q.kind === 'yesno'
          ? [
              { id: 'yes', text: word('yes') },
              { id: 'no', text: word('no') },
            ]
          : q.kind === 'agree'
            ? [{ id: 'yes', text: say(`${q.id}.title`, q.title) }]
            : [...q.choices.map((c) => ({ id: c.id, text: say(`${q.id}.c.${c.id}`, c.text) })), ...(q.other ? [{ id: 'other:', text: `${word('other')}:` }] : [])];
      const longest = Math.max(...list.map((c) => measure(c.text, 4, false)));
      const across = q.kind === 'agree' ? 1 : Math.max(1, Math.min(list.length, q.kind === 'yesno' ? 2 : 3, Math.floor(W / (longest + 14))));
      const wide = q.kind === 'yesno' ? 40 : W / across;
      const lines = list.map((c) => wrapped(c.text, 4, false, wide - 9, measure));
      const rows: number[] = [];
      for (let i = 0; i < list.length; i += across) rows.push(Math.max(...lines.slice(i, i + across).map((l) => l.length)) * 5 + 2.6);
      return {
        high: head + rows.reduce((a, b) => a + b, 0) + 5,
        draw: () => {
          heading();
          list.forEach((c, i) => {
            const [col, row] = [i % across, Math.floor(i / across)];
            const [x, at] = [X + col * wide, y + rows.slice(0, row).reduce((a, b) => a + b, 0) + 3];
            bubble(q, '', c.id, x + R, at);
            lines[i].forEach((l, k) => {
              text(x + 7, at + 1.4 + k * 5, l, 4);
            });
            if (c.id === 'other:') {
              const from = x + 9 + measure(c.text, 4, false);
              const w = Math.max(28, x + wide - from - 4);
              now.marks.push({ t: 'box', x: from, y: at - 3.4, w, h: 7, full: false });
              now.areas.push({ q: `${q.id}:other`, x: from, y: at - 3.4, w, h: 7 });
            }
          });
          y += rows.reduce((a, b) => a + b, 0) + 5;
        },
      };
    }
    if (q.kind === 'stars' || q.kind === 'scale') {
      const [a, b] = q.kind === 'stars' ? [1, 5] : [Number(q.min || 0), Number(q.max || 10)];
      const step = Math.min(14, (W - 6) / Math.max(1, b - a));
      const ends = q.kind === 'scale' && (q.low || q.high);
      return {
        high: head + (ends ? 18 : 13),
        draw: () => {
          heading();
          for (let v = a; v <= b; v++) {
            text(X + 3 + (v - a) * step, y + 3.4, String(v), 3.6, false, true);
            bubble(q, '', String(v), X + 3 + (v - a) * step, y + 7.4);
          }
          if (ends) {
            text(X, y + 14.4, say(`${q.id}.low`, q.low), 3.6);
            const high = say(`${q.id}.high`, q.high);
            text(Math.max(X + 40, X + 6 + (b - a) * step - measure(high, 3.6, false)), y + 14.4, high, 3.6);
          }
          y += ends ? 18 : 13;
        },
      };
    }
    if (q.kind === 'grid' || q.kind === 'order') {
      const rows = q.kind === 'grid' ? q.rows.map((r) => ({ id: r.id, text: say(`${q.id}.r.${r.id}`, r.text) })) : q.choices.map((c) => ({ id: c.id, text: say(`${q.id}.c.${c.id}`, c.text) }));
      const columns = q.kind === 'grid' ? q.choices.map((c) => ({ id: c.id, text: say(`${q.id}.c.${c.id}`, c.text) })) : q.choices.map((_, i) => ({ id: String(i + 1), text: String(i + 1) }));
      const first = Math.min(76, Math.max(30, ...rows.map((r) => measure(r.text, 4, false) + 4)));
      const step = (W - first) / columns.length;
      const heads = columns.map((c) => wrapped(c.text, 3.4, false, step - 1.5, measure));
      const top = Math.max(...heads.map((h) => h.length)) * 4.2 + 2;
      const lines = rows.map((r) => wrapped(r.text, 4, false, first - 3, measure));
      const highs = lines.map((l) => Math.max(7.2, l.length * 5 + 2));
      return {
        high: head + top + highs.reduce((a, b) => a + b, 0) + 5,
        draw: () => {
          heading();
          heads.forEach((h, i) => {
            h.forEach((l, k) => {
              text(X + first + (i + 0.5) * step, y + top - 2 - (h.length - 1 - k) * 4.2, l, 3.4, false, true);
            });
          });
          y += top;
          rows.forEach((r, i) => {
            now.marks.push({ t: 'box', x: X, y: y - 0.1, w: W, h: 0, full: false });
            const at = y + highs[i] / 2;
            lines[i].forEach((l, k) => {
              text(X, at + 1.4 + (k - (lines[i].length - 1) / 2) * 5, l, 4);
            });
            columns.forEach((c, j) => {
              bubble(q, r.id, c.id, X + first + (j + 0.5) * step, at);
            });
            y += highs[i];
          });
          y += 5;
        },
      };
    }
    const high = q.kind === 'long' ? 27 : q.kind === 'sign' ? 24 : 9;
    const unit = q.unit && q.kind !== 'sign' ? say(`${q.id}.unit`, q.unit) : '';
    return {
      high: head + high + 6,
      draw: () => {
        heading();
        const w = q.kind === 'long' || q.kind === 'sign' ? W : ['number', 'date', 'time'].includes(q.kind) ? 60 : 120;
        now.marks.push({ t: 'box', x: X, y, w, h: high, full: false });
        now.areas.push({ q: q.id, x: X, y, w, h: high });
        if (unit) text(X + w + 3, y + high / 2 + 1.5, unit, 4);
        y += high + 6;
      },
    };
  };
  for (const q of f.items) {
    if (q.kind === 'page') {
      const title = wrapped(say(`${q.id}.title`, q.title), 5.2, true, WIDE, measure);
      if (y + title.length * 7 + 30 > FOOT) fresh();
      title.forEach((l) => {
        text(LEFT, y + 5, l, 5.2, true);
        y += 7;
      });
      y += 3;
      continue;
    }
    const p = plan(q);
    if (!p) continue;
    if (y + p.high > FOOT && y > TOP) fresh();
    p.draw();
  }
  return pages.map((p, i) => ({
    page: i,
    bubbles: p.bubbles,
    areas: p.areas,
    marks: [...squaresOf(f.id, i), { t: 'text', x: 105, y: 285, size: 3.4, bold: false, text: own.page.replace('{n}', String(i + 1)).replace('{of}', String(pages.length)), middle: true }, ...p.marks],
  }));
}

/** Draws a sheet; `dots` is how many pixels a millimetre has. */
export function drawSheet(g: CanvasRenderingContext2D, s: Sheet, dots: number, font: string): void {
  g.fillStyle = '#fff';
  g.fillRect(0, 0, PAGE.w * dots, PAGE.h * dots);
  g.fillStyle = '#000';
  g.strokeStyle = '#000';
  g.lineWidth = 0.25 * dots;
  for (const m of s.marks) {
    if (m.t === 'text') {
      g.font = `${m.bold ? 700 : 400} ${m.size * dots}px ${font}`;
      g.textAlign = m.middle ? 'center' : 'left';
      g.fillText(m.text, m.x * dots, m.y * dots);
    } else if (m.t === 'ring') {
      g.beginPath();
      g.arc(m.x * dots, m.y * dots, m.r * dots, 0, Math.PI * 2);
      g.stroke();
    } else if (m.full) g.fillRect(m.x * dots, m.y * dots, m.w * dots, m.h * dots);
    else if (m.h) g.strokeRect(m.x * dots, m.y * dots, m.w * dots, m.h * dots);
    else g.fillRect(m.x * dots, m.y * dots, m.w * dots, 0.12 * dots);
  }
}

/* -------------------------------------------------------------------- reading -- */

/** How dark it is about a place, 0 for the paper beside it and 1 for black. */
function dark(g: Grey, v: View, x: number, y: number, r: number): number {
  const at = (mx: number, my: number): number => {
    const [px, py] = through(v, (mx - 13) / 184, (my - 13) / 271);
    const [i, j] = [Math.round(px - 0.5), Math.round(py - 0.5)];
    return i < 0 || j < 0 || i >= g.w || j >= g.h ? 255 : g.data[j * g.w + i];
  };
  let [sum, n] = [0, 0];
  for (let a = -4; a <= 4; a++)
    for (let b = -4; b <= 4; b++) {
      if (a * a + b * b > 16.5) continue;
      sum += at(x + (a / 4) * r * 0.62, y + (b / 4) * r * 0.62);
      n++;
    }
  const about: number[] = [];
  for (let k = 0; k < 24; k++) about.push(at(x + Math.cos((k / 24) * Math.PI * 2) * r * 1.45, y + Math.sin((k / 24) * Math.PI * 2) * r * 1.45));
  about.sort((p, q) => p - q);
  const paper = Math.max(30, about[17]);
  return Math.max(0, 1 - sum / n / paper);
}
export interface ReadSheet {
  readonly page: number;
  readonly data: Record<string, unknown>;
  /** Questions a person should look at: two circles where one is allowed, or a faint mark. */
  readonly unsure: readonly string[];
  /** What was written by hand, cut out. */
  readonly areas: readonly { readonly q: string; readonly picture: Colour; readonly used: boolean }[];
}
/** Where a sheet with the four squares lies in a picture, whichever way up, and which of the rows of small squares it carries. */
export function lying(picture: Colour, codes: readonly (readonly boolean[])[]): { readonly view: View; readonly index: number; readonly grey: Grey } | null {
  const small = smaller(picture, 1700);
  const g = greyOf(small);
  const long = Math.max(g.w, g.h);
  const { list } = things(inkOf(g, Math.round(long / 28), 0.12), g.w, g.h);
  const squares = list.filter((b) => {
    const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
    return w > long * 0.008 && h > long * 0.008 && w < long * 0.06 && h < long * 0.06 && w / h > 0.55 && w / h < 1.8 && b.n > w * h * 0.62;
  });
  if (squares.length < 4) return null;
  const middle = squares.map((b): Point => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]);
  /** The three outermost in each direction. */
  const outer = (worth: (p: Point) => number) => [...middle].sort((a, b) => worth(a) - worth(b)).slice(0, 3);
  const sets = [outer(([x, y]) => x + y), outer(([x, y]) => y - x), outer(([x, y]) => -x - y), outer(([x, y]) => x - y)];
  for (const a of sets[0])
    for (const b of sets[1])
      for (const c of sets[2])
        for (const d of sets[3]) {
          const q = [a, b, c, d];
          if (new Set(q).size < 4) continue;
          for (let turn = 0; turn < 4; turn++) {
            const v = viewOf([0, 1, 2, 3].map((i) => q[(i + turn) % 4]));
            const row = Array.from({ length: CODE.bits }, (_, k) => {
              const [px, py] = through(v, (CODE.x + k * CODE.step + CODE.size / 2 - 13) / 184, (CODE.y + CODE.size / 2 - 13) / 271);
              const [i, j] = [Math.round(px - 0.5), Math.round(py - 0.5)];
              return i < 0 || j < 0 || i >= g.w || j >= g.h ? 255 : g.data[j * g.w + i];
            });
            const [low, high] = [Math.min(...row), Math.max(...row)];
            if (high - low < 60) continue;
            const bits = row.map((x) => x < (low + high) / 2);
            const i = codes.findIndex((code) => code.every((x, k) => x === bits[k]));
            if (i >= 0) return { view: v, index: i, grey: g };
          }
        }
  return null;
}
/** Cuts a part of a sheet, given in millimetres, out of the picture. */
export function cut(picture: Colour, grey: Grey, v: View, a: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }, most: number): Colour {
  const s = picture.w / grey.w;
  const quad = [
    [a.x, a.y],
    [a.x + a.w, a.y],
    [a.x + a.w, a.y + a.h],
    [a.x, a.y + a.h],
  ].map(([x, y]) => {
    const [px, py] = through(v, (x - 13) / 184, (y - 13) / 271);
    return [(px * s) / picture.w, (py * s) / picture.h] as const;
  }) as unknown as Quad;
  return flatten(picture, { quad, turn: 0, fine: 0, bend: null, ratio: a.w / a.h }, most);
}
/** Reads one sheet from a picture, whichever way it lies.  Null when it is no sheet of this form. */
export function readSheet(picture: Colour, form: Form, sheets: readonly Sheet[]): ReadSheet | null {
  const found = lying(
    picture,
    sheets.map((s) => codeOf(form.id, s.page)),
  );
  if (!found) return null;
  const { view: v, grey: g } = found;
  const sheet = sheets[found.index];
  const data: Record<string, unknown> = {};
  const unsure = new Set<string>();
  const groups = new Map<string, { b: Bubble; dark: number }[]>();
  for (const b of sheet.bubbles) {
    const key = `${b.q}|${b.row}`;
    groups.set(key, [...(groups.get(key) ?? []), { b, dark: dark(g, v, b.x, b.y, R) }]);
  }
  for (const list of groups.values()) {
    const { q: id, row } = list[0].b;
    const q = form.items.find((x) => x.id === id);
    if (!q) continue;
    const many = q.kind === 'many' || (q.kind === 'grid' && q.several);
    const sorted = [...list].sort((a, b) => b.dark - a.dark);
    const most = sorted[0].dark;
    if (most < 0.09) continue;
    if (most < 0.16) unsure.add(id);
    let picked: string[];
    if (many) {
      picked = list.filter((x) => x.dark > 0.11 && x.dark > most * 0.3).map((x) => x.b.value);
      if (list.some((x) => x.dark > 0.07 && x.dark <= Math.max(0.11, most * 0.3))) unsure.add(id);
    } else {
      picked = [sorted[0].b.value];
      if (sorted[1] && sorted[1].dark > most * 0.55 && sorted[1].dark > 0.11) unsure.add(id);
    }
    if (q.kind === 'grid') data[id] = { ...(data[id] as object | undefined), [row]: many ? picked : picked[0] };
    else if (q.kind === 'order') {
      const places = (data[id] as Record<string, number> | undefined) ?? {};
      data[id] = { ...places, [row]: Number(picked[0]) };
    } else data[id] = many ? picked : picked[0];
  }
  // Places become a list from first to last; two on one place are a matter for a person.
  for (const q of form.items)
    if (q.kind === 'order' && data[q.id]) {
      const places = data[q.id] as Record<string, number>;
      if (new Set(Object.values(places)).size < q.choices.length) unsure.add(q.id);
      data[q.id] = Object.entries(places)
        .sort((a, b) => a[1] - b[1])
        .map(([c]) => c);
    }
  const areas = sheet.areas.map((a) => {
    const part = cut(picture, g, v, { x: a.x + 0.5, y: a.y + 0.5, w: a.w - 1, h: a.h - 1 }, 1400);
    const own = greyOf(part);
    const ink = inkOf(own, Math.max(5, Math.round(own.h / 3)), 0.25);
    let n = 0;
    for (const x of ink) n += x;
    return { q: a.q, picture: part, used: n > own.w * own.h * 0.004 };
  });
  return { page: sheet.page, data, unsure: [...unsure], areas };
}
