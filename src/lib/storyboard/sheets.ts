/** Storyboards on paper: pages drawn at any size, with their words kept so that a PDF can be searched. */
import type { Picture, Surface } from './ink';
import { linesOf } from './ink';
import { type Board, type Panel, panelLabel, sceneNumber } from './model';
import { type ShotRow, shotRows, sizeName } from './out';
import { eighths, PAPER, type PageLine, type ScriptPage } from './pages';
import { type Laid, laid, lengthOf, minutes } from './time';

export type Layout = 'cards' | 'rows' | 'pictures' | 'av' | 'list';
export const LAYOUTS: readonly (readonly [Layout, string, string])[] = [
  ['cards', 'Pictures with words below', 'The classic sheet: a grid of panels, what happens and what is said below each.'],
  ['rows', 'Pictures with words beside', 'One panel after the other, with room for all that is written about it.'],
  ['pictures', 'Pictures only', 'As many as fit, for the wall.'],
  ['av', 'Two-column script', 'Picture on the left, sound on the right: for films in a gallery, advertisements and documentaries.'],
  ['list', 'Shot list', 'A line for every shot, for the day of filming.'],
];
export interface SheetChoice {
  readonly layout: Layout;
  readonly paper: 'a4' | 'a3' | 'letter';
  readonly upright: boolean;
  /** Panels side by side, and below each other. */
  readonly across: number;
  readonly down: number;
  readonly action: boolean;
  readonly dialogue: boolean;
  readonly sound: boolean;
  readonly notes: boolean;
  readonly shot: boolean;
  readonly times: boolean;
  /** Every scene begins a page. */
  readonly parted: boolean;
  /** Empty lines for writing by hand. */
  readonly lines: boolean;
}
export const SHEET: SheetChoice = {
  layout: 'cards',
  paper: 'a4',
  upright: false,
  across: 3,
  down: 2,
  action: true,
  dialogue: true,
  sound: true,
  notes: false,
  shot: true,
  times: true,
  parted: false,
  lines: false,
};
/** Millimetres. */
export function paperOf(c: Pick<SheetChoice, 'paper' | 'upright' | 'layout'>): [number, number] {
  const [a, b] = { a4: [210, 297], a3: [297, 420], letter: [215.9, 279.4] }[c.paper];
  return c.upright ? [a, b] : [b, a];
}

/** A word or line where it stands, in parts of the page. */
export interface Said {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export type DrawPicture = (g: Surface, p: Panel, x: number, y: number, w: number, h: number) => void;
const SANS = '"Barlow", "Noto Sans", "Noto Sans Kannada", "Noto Sans Devanagari", sans-serif';
const MONO = '"Courier Prime", "Courier New", Courier, "Liberation Mono", "Noto Sans Mono", "Noto Sans Devanagari", "Noto Sans Kannada", monospace';

/** Writes in millimetres on a surface of any size. */
class Sheet {
  readonly said: Said[] = [];
  constructor(
    readonly g: Surface,
    readonly w: number,
    readonly h: number,
  ) {
    g.resetTransform();
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, g.canvas.width, g.canvas.height);
    const s = g.canvas.width / w;
    g.setTransform(s, 0, 0, s, 0, 0);
    g.textBaseline = 'alphabetic';
  }
  /** Points. */
  font(size: number, bold = false, italic = false, face = SANS): number {
    const mm = (size / 72) * 25.4;
    this.g.font = `${italic ? 'italic ' : ''}${bold ? 600 : 400} ${mm}px ${face}`;
    return mm;
  }
  width = (t: string): number => this.g.measureText(t).width;
  text(t: string, x: number, y: number, mm: number, colour = '#17211c', align: 'left' | 'right' | 'center' = 'left'): void {
    if (!t) return;
    const w = this.width(t);
    const x0 = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.g.fillStyle = colour;
    this.g.fillText(t, x0, y);
    this.said.push({ text: t, x: x0 / this.w, y: (y - mm * 0.8) / this.h, w: w / this.w, h: mm / this.h });
  }
  /** A text in lines; gives the height that it took.  What does not fit ends with dots. */
  block(t: string, x: number, y: number, width: number, most: number, size: number, more: { bold?: boolean; italic?: boolean; colour?: string } = {}): number {
    if (!t) return 0;
    const mm = this.font(size, more.bold, more.italic);
    const high = mm * 1.32;
    let list = linesOf(this.g, t, width);
    const room = Math.floor((most + 0.01) / high);
    if (room <= 0) return 0;
    if (list.length > room) {
      list = list.slice(0, room);
      let last = list[room - 1];
      while (last && this.width(`${last} …`) > width) last = last.replace(/\s*\S+$/, '');
      list[room - 1] = `${last} …`;
    }
    list.forEach((l, i) => {
      this.text(l, x, y + mm + i * high, mm, more.colour);
    });
    return list.length * high;
  }
  /** How high a text is at this width. */
  tall(t: string, width: number, size: number): number {
    if (!t) return 0;
    const mm = this.font(size);
    return linesOf(this.g, t, width).length * mm * 1.32;
  }
  rect(x: number, y: number, w: number, h: number, stroke = '#17211c', weight = 0.25, fill = ''): void {
    if (fill) {
      this.g.fillStyle = fill;
      this.g.fillRect(x, y, w, h);
    }
    if (!stroke) return;
    this.g.strokeStyle = stroke;
    this.g.lineWidth = weight;
    this.g.strokeRect(x, y, w, h);
  }
  line(x0: number, y0: number, x1: number, y1: number, colour = '#aab4ae', weight = 0.2): void {
    this.g.strokeStyle = colour;
    this.g.lineWidth = weight;
    this.g.beginPath();
    this.g.moveTo(x0, y0);
    this.g.lineTo(x1, y1);
    this.g.stroke();
  }
}

const MARGIN = 10;
const HEAD = 11;
/** A sheet that is laid out but not drawn yet. */
export interface Planned {
  readonly number: number;
  readonly draw: (s: Sheet) => void;
}
const speech = (p: Panel): string => (p.dialogue ? `${p.speaker ? `${p.speaker}: ` : ''}${p.dialogue}` : '');
const about = (r: Pick<ShotRow, 'shot'>): string => [sizeName(r.shot.size), r.shot.angle, r.shot.move && r.shot.move !== 'Still' ? r.shot.move : '', r.shot.lens].filter(Boolean).join(', ');

/** Lays the board out on sheets.  `measure` is any surface: only its letters' widths count. */
export function plan(b: Board, c: SheetChoice, picture: DrawPicture, measure: Surface): Planned[] {
  const [W, H] = paperOf(c);
  const ratio = b.aspect[0] / b.aspect[1];
  const list = laid(b);
  const out: Planned[] = [];
  const add = (draw: (s: Sheet) => void) => out.push({ number: out.length + 1, draw });
  const top = MARGIN + HEAD;
  const inner = W - 2 * MARGIN;
  const room = H - MARGIN - 5 - top;
  const heading = (p: Laid) => `${sceneNumber(p.scene, p.sceneAt)}  ${p.scene.heading}`.trim();
  const first = (p: Laid) => p.shotAt === 0 && p.panelAt === 0;
  const ruler = new Sheet(measure, W, H);

  if (c.layout === 'cards' || c.layout === 'pictures') {
    const words = c.layout === 'cards' && (c.action || c.dialogue || c.sound || c.notes || c.shot || c.lines);
    const gap = words ? 6 : 4;
    const across = Math.max(1, c.across);
    const wide = (inner - gap * (across - 1)) / across;
    // The pictures get what the words leave, but the words get a third at least.
    let down = Math.max(1, c.down);
    const label = 5.2;
    const least = words ? 13 : 0;
    while (down > 1 && (room - gap * (down - 1)) / down < label + least + 14) down--;
    const high = (room - gap * (down - 1)) / down;
    const ph = Math.min(wide / ratio, words ? Math.max(high * 0.45, Math.min(high - label - 24, high * 0.72)) : high - label);
    const pw = Math.min(wide, ph * ratio);
    const pages: Laid[][] = [[]];
    for (const p of list) {
      const full = pages[pages.length - 1].length >= across * down;
      if (full || (c.parted && first(p) && pages[pages.length - 1].length)) pages.push([]);
      pages[pages.length - 1].push(p);
    }
    for (const page of pages)
      add((s) => {
        page.forEach((p, i) => {
          const x = MARGIN + (i % across) * (wide + gap);
          const y = top + Math.floor(i / across) * (high + gap);
          const mm = s.font(8.5, true);
          s.text(panelLabel(b, p), x, y + mm, mm);
          const after = x + s.width(`${panelLabel(b, p)}   `);
          const small = s.font(7.5);
          const time = c.times ? `${Math.round(p.panel.seconds * 10) / 10} s` : '';
          if (time) s.text(time, x + pw, y + mm, small, '#5a665f', 'right');
          if (first(p) && p.scene.heading) {
            const mostly = x + pw - s.width(`${time}  `) - after;
            let t = p.scene.heading;
            while (t && s.width(t) > mostly) t = t.slice(0, -2).trimEnd();
            s.text(t === p.scene.heading ? t : `${t}…`, after, y + mm, small, '#12543c');
          }
          picture(s.g, p.panel, x, y + label, pw, ph);
          s.rect(x, y + label, pw, ph);
          if (!words) return;
          let at = y + label + ph + 1.2;
          const end = y + high;
          const put = (t: string, more: Parameters<Sheet['block']>[6] = {}) => {
            at += s.block(t, x, at, pw, end - at, 8.2, more) + (t ? 0.7 : 0);
          };
          if (c.shot && p.panelAt === 0) put(about(p), { colour: '#5a665f' });
          if (c.action) put(p.panel.action);
          if (c.dialogue) put(speech(p.panel), { italic: true });
          if (c.sound && p.panel.sound) put(`Sound: ${p.panel.sound}`, { colour: '#12543c' });
          if (c.notes) put(p.panel.notes, { colour: '#8a4b10' });
          if (c.lines) for (let l = at + 6; l < end; l += 6) s.line(x, l, x + pw, l);
        });
      });
  } else if (c.layout === 'rows') {
    const pw = Math.min(inner * 0.46, 118);
    const ph = pw / ratio;
    const tx = MARGIN + pw + 6;
    const tw = inner - pw - 6;
    const parts = (p: Laid): [string, string][] => {
      const q = p.panel;
      const all: [string, string][] = [
        [c.shot && p.panelAt === 0 ? 'Shot' : '', about(p)],
        [c.action ? 'Action' : '', q.action],
        [c.dialogue ? 'Dialogue' : '', speech(q)],
        [c.sound ? 'Sound' : '', q.sound],
        [c.notes ? 'Notes' : '', q.notes],
      ];
      return all.filter(([k, t]) => k && t);
    };
    const need = (p: Laid) =>
      Math.max(
        ph + 6,
        parts(p).reduce((n, [, t]) => n + 3.4 + ruler.tall(t, tw, 9) + 1.4, 7),
      );
    const pages: { p: Laid; y: number; h: number }[][] = [[]];
    let y = top;
    for (const p of list) {
      const lead = first(p) && p.scene.heading ? 8 : 0;
      const h = Math.min(room, need(p) + lead);
      if (pages[pages.length - 1].length && (y + h > top + room || (c.parted && first(p)))) {
        pages.push([]);
        y = top;
      }
      pages[pages.length - 1].push({ p, y, h });
      y += h + 4;
    }
    for (const page of pages)
      add((s) => {
        for (const { p, y: y0, h } of page) {
          let at = y0;
          if (first(p) && p.scene.heading) {
            const mm = s.font(10.5, true);
            s.text(heading(p), MARGIN, at + mm, mm, '#12543c');
            at += 8;
          }
          const mm = s.font(9.5, true);
          s.text(panelLabel(b, p), MARGIN, at + mm, mm);
          const small = s.font(8);
          if (c.times) s.text(`${minutes(p.from)}, ${Math.round(p.panel.seconds * 10) / 10} s`, MARGIN + pw, at + mm, small, '#5a665f', 'right');
          picture(s.g, p.panel, MARGIN, at + 5, pw, ph);
          s.rect(MARGIN, at + 5, pw, ph);
          let ty = at + 1.4;
          const end = y0 + h;
          for (const [k, t] of parts(p)) {
            const tiny = s.font(7, true);
            if (ty + 7 > end) break;
            s.text(k, tx, ty + tiny, tiny, '#5a665f');
            ty += 3.4;
            ty += s.block(t, tx, ty, tw, end - ty, 9, { italic: k === 'Dialogue' }) + 1.4;
          }
          if (c.lines) for (let l = ty + 7; l < end; l += 7) s.line(tx, l, tx + tw, l);
        }
      });
  } else if (c.layout === 'av') {
    const half = (inner - 8) / 2;
    const pw = Math.min(46, half * 0.42);
    const ph = pw / ratio;
    const rows: { p: Laid; h: number; lead: number }[] = list.map((p) => {
      const left = Math.max(ph, ruler.tall([about(p), p.panel.action].filter(Boolean).join('\n'), half - pw - 4, 9.5));
      const right = ruler.tall([speech(p.panel), p.panel.sound ? `Sound: ${p.panel.sound}` : ''].filter(Boolean).join('\n'), half, 9.5);
      return { p, h: Math.max(left, right, ph) + 5, lead: first(p) && p.scene.heading ? 9 : 0 };
    });
    const pages: { p: Laid; y: number; h: number; lead: number }[][] = [[]];
    let y = top + 7;
    for (const r of rows) {
      if (pages[pages.length - 1].length && (y + r.h + r.lead > top + room || (c.parted && r.lead))) {
        pages.push([]);
        y = top + 7;
      }
      pages[pages.length - 1].push({ ...r, y });
      y += r.h + r.lead;
    }
    for (const page of pages)
      add((s) => {
        const mm = s.font(9.5, true);
        s.text('Picture', MARGIN, top + mm, mm, '#5a665f');
        s.text('Sound', MARGIN + half + 8, top + mm, mm, '#5a665f');
        s.line(MARGIN, top + 5, W - MARGIN, top + 5, '#17211c', 0.3);
        for (const r of page) {
          let at = r.y;
          if (r.lead) {
            const big = s.font(10.5, true);
            s.text(heading(r.p), MARGIN, at + big + 1, big, '#12543c');
            at += r.lead;
          }
          picture(s.g, r.p.panel, MARGIN, at, pw, ph);
          s.rect(MARGIN, at, pw, ph, '#17211c', 0.2);
          const x = MARGIN + pw + 4;
          let ty = at;
          const end = at + r.h - 2;
          if (c.shot && about(r.p)) ty += s.block(about(r.p), x, ty, half - pw - 4, end - ty, 9.5, { colour: '#5a665f' });
          s.block(r.p.panel.action, x, ty, half - pw - 4, end - ty, 9.5);
          const rx = MARGIN + half + 8;
          const said = s.block(speech(r.p.panel), rx, at, half, end - at, 9.5);
          if (r.p.panel.sound) s.block(`Sound: ${r.p.panel.sound}`, rx, at + said, half, end - at - said, 9.5, { colour: '#12543c' });
          if (c.times) {
            const tiny = s.font(7);
            s.text(minutes(r.p.from), W - MARGIN, at + r.h - 3.2, tiny, '#5a665f', 'right');
          }
          s.line(MARGIN, at + r.h - 2, W - MARGIN, at + r.h - 2);
        }
      });
  } else {
    const rows = shotRows(b);
    const cols: { name: string; part: number; of: (r: ShotRow) => string }[] = [
      { name: '', part: 0.03, of: () => '' },
      { name: 'Shot', part: 0.06, of: (r) => r.label },
      { name: 'Scene', part: 0.15, of: (r) => r.heading },
      { name: 'Size', part: 0.09, of: (r) => sizeName(r.shot.size) },
      { name: 'Angle, movement', part: 0.13, of: (r) => [r.shot.angle, r.shot.move].filter(Boolean).join(', ') },
      { name: 'What happens', part: 0.25, of: (r) => r.what || r.said },
      { name: 'People, props', part: 0.13, of: (r) => [r.shot.people, r.shot.props].filter(Boolean).join('; ') },
      { name: 'Day', part: 0.06, of: (r) => r.shot.day },
      { name: 'Min.', part: 0.05, of: (r) => (r.shot.minutes ? String(r.shot.minutes) : '') },
      { name: 'Sec.', part: 0.05, of: (r) => String(Math.round(r.seconds * 10) / 10) },
    ];
    const pad = 1.2;
    const high = (r: ShotRow) => Math.max(6.4, ...cols.map((k) => ruler.tall(k.of(r), inner * k.part - 2 * pad, 8))) + 1.6;
    const pages: { r: ShotRow; y: number; h: number }[][] = [[]];
    let y = top + 6;
    for (const r of rows) {
      const h = Math.min(high(r), room - 8);
      if (y + h > top + room) {
        pages.push([]);
        y = top + 6;
      }
      pages[pages.length - 1].push({ r, y, h });
      y += h;
    }
    for (const page of pages)
      add((s) => {
        let x = MARGIN;
        const mm = s.font(8, true);
        s.rect(MARGIN, top, inner, 6, '', 0, '#e6ece8');
        for (const k of cols) {
          s.text(k.name, x + pad, top + 4.2, mm);
          x += inner * k.part;
        }
        for (const { r, y: y0, h } of page) {
          x = MARGIN;
          for (const [i, k] of cols.entries()) {
            const w = inner * k.part;
            if (!i) s.rect(x + 1.2, y0 + 1.5, 3, 3, '#17211c', 0.2, r.shot.state === 'done' ? '#12543c' : '');
            else s.block(k.of(r), x + pad, y0 + 0.9, w - 2 * pad, h - 1.6, 8, { bold: i === 1, colour: r.shot.state === 'dropped' ? '#97a1a9' : undefined });
            x += w;
          }
          s.line(MARGIN, y0 + h, W - MARGIN, y0 + h);
        }
      });
  }
  return out;
}
/** Draws a planned sheet with its head and foot. */
export function drawSheet(g: Surface, b: Board, c: SheetChoice, page: Planned, of: number, logo: Picture | null, date: string): Said[] {
  const [W, H] = paperOf(c);
  const s = new Sheet(g, W, H);
  const mm = s.font(12, true);
  let x = MARGIN;
  if (logo) {
    const h = 8;
    const w = Math.min(40, (logo.width / logo.height) * h);
    g.drawImage(logo, x, MARGIN - 2.5, w, h);
    x += w + 3;
  }
  s.text(b.name, x, MARGIN + mm * 0.8, mm);
  const after = x + s.width(`${b.name}   `);
  const small = s.font(8);
  s.text([b.author, b.version ? `Version ${b.version}` : '', date].filter(Boolean).join(', '), after, MARGIN + mm * 0.8, small, '#5a665f');
  s.text(`${minutes(lengthOf(b))} min, page ${page.number} of ${of}`, W - MARGIN, MARGIN + mm * 0.8, small, '#5a665f', 'right');
  s.line(MARGIN, MARGIN + 6.4, W - MARGIN, MARGIN + 6.4, '#17211c', 0.3);
  page.draw(s);
  return s.said;
}

/* ------------------------------------------------------------------- the script on paper -- */

export function drawScriptPage(g: Surface, page: ScriptPage, paper: 'a4' | 'letter'): Said[] {
  const { w, h } = PAPER[paper];
  const s = new Sheet(g, w * 25.4, h * 25.4);
  const cell = 2.54;
  const row = 25.4 / 6;
  const left = 1.5 * 25.4;
  const top = 25.4;
  const mm = s.font(12, false, false, MONO);
  if (page.number > 1) s.text(`${page.number}.`, s.w - 25.4, top - row * 2, mm, '#000000', 'right');
  page.lines.forEach((l, i) => {
    if (l) drawLine(s, l, top + i * row + mm, left, cell, mm);
  });
  return s.said;
}
function drawLine(s: Sheet, l: PageLine, y: number, left: number, cell: number, mm: number): void {
  const whole = l.runs.reduce((n, r) => {
    s.font(12, r.bold, r.italic, MONO);
    return n + s.width(r.text);
  }, 0);
  const right = left + 60 * cell;
  let x = l.right ? right - whole : l.middle ? left + (60 * cell - whole) / 2 : left + l.at * cell;
  for (const r of l.runs) {
    s.font(12, r.bold, r.italic, MONO);
    const w = s.width(r.text);
    s.text(r.text, x, y, mm, '#000000');
    if (r.under) s.line(x, y + 0.6, x + w, y + 0.6, '#000000', 0.25);
    x += w;
  }
  if (l.number) {
    s.font(12, true, false, MONO);
    s.text(l.number, left - 4 * cell, y, mm, '#000000', 'right');
    s.text(l.number, right + 2 * cell, y, mm, '#000000');
  }
}
/** The page before the first: title, author and who to ask. */
export function drawTitlePage(g: Surface, title: Readonly<Record<string, string>>, paper: 'a4' | 'letter'): Said[] {
  const { w, h } = PAPER[paper];
  const s = new Sheet(g, w * 25.4, h * 25.4);
  const row = 25.4 / 6;
  const mm = s.font(12, false, false, MONO);
  let y = s.h * 0.34;
  const middle = (t: string | undefined, gap = 2) => {
    for (const l of (t ?? '').split('\n').filter(Boolean)) {
      s.text(l.replace(/[*_]/g, ''), s.w / 2 + 6, y, mm, '#000000', 'center');
      y += row;
    }
    if (t) y += row * gap;
  };
  s.font(12, true, false, MONO);
  middle(title.Title?.toUpperCase());
  s.font(12, false, false, MONO);
  middle(title.Credit ?? (title.Author || title.Authors ? 'Written by' : ''), 1);
  middle(title.Author ?? title.Authors);
  middle(title.Source);
  y = s.h - 25.4 - row * ((title.Contact ?? '').split('\n').length + 1);
  for (const l of (title.Contact ?? '').split('\n')) {
    s.text(l, 1.5 * 25.4, y, mm, '#000000');
    y += row;
  }
  y = s.h - 25.4 - row * 2;
  for (const l of [title['Draft date'], title.Copyright].filter(Boolean)) {
    s.text(l, s.w - 25.4, y, mm, '#000000', 'right');
    y += row;
  }
  return s.said;
}
export { eighths };
