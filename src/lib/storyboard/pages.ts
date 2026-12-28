/** A script as pages: twelve point, ten letters to the inch, six lines to the inch, one page for about a minute. */
import { type Element, goesOn, type Run, runsOf, type Script, scenesOf } from './fountain';

export type Paper = 'a4' | 'letter';
export const PAPER: Record<Paper, { readonly w: number; readonly h: number; readonly lines: number }> = {
  // Inches.  An inch and a half is left for the holes, one at the other sides.
  a4: { w: 8.268, h: 11.693, lines: 57 },
  letter: { w: 8.5, h: 11, lines: 54 },
};
export interface PageLine {
  readonly runs: readonly Run[];
  /** Letters from the left edge of the writing. */
  readonly at: number;
  readonly kind: Element['kind'] | 'more' | 'title';
  /** Ends at the right edge. */
  readonly right?: boolean;
  /** Stands in the middle of the page. */
  readonly middle?: boolean;
  /** Written in both margins. */
  readonly number?: string;
  /** Line of the text that it came from, or -1. */
  readonly line: number;
}
export interface ScriptPage {
  readonly number: number;
  readonly lines: readonly (PageLine | null)[];
}
export interface PageChoice {
  readonly paper: Paper;
  readonly numbers: boolean;
  /** Headings in bold. */
  readonly bold: boolean;
  /** Sections, synopses and notes are printed too. */
  readonly notes: boolean;
}
export const PAGES: PageChoice = { paper: 'a4', numbers: true, bold: true, notes: false };
const WIDTH = 60;
const SHAPE: Partial<Record<Element['kind'], { at: number; width: number }>> = {
  scene: { at: 0, width: 58 },
  action: { at: 0, width: WIDTH },
  character: { at: 22, width: 33 },
  parenthetical: { at: 16, width: 26 },
  dialogue: { at: 10, width: 35 },
  lyrics: { at: 10, width: 35 },
  section: { at: 0, width: WIDTH },
  synopsis: { at: 0, width: WIDTH },
  note: { at: 0, width: WIDTH },
};
const DUAL: Partial<Record<Element['kind'], { at: number; width: number }>> = {
  character: { at: 9, width: 19 },
  parenthetical: { at: 5, width: 20 },
  dialogue: { at: 0, width: 28 },
  lyrics: { at: 0, width: 28 },
};

/** Letters as one sees them: signs that stand on a letter take no room of their own. */
export const lettersIn = (t: string): number => {
  let n = 0;
  for (const c of t) if (!/\p{M}|\u200c|\u200d/u.test(c)) n++;
  return n;
};
/** Breaks runs into lines that are at most this wide. */
export function broken(runs: readonly Run[], width: number): Run[][] {
  const lines: Run[][] = [[]];
  let long = 0;
  const put = (text: string, r: Run) => {
    const line = lines[lines.length - 1];
    const last = line[line.length - 1];
    if (last && last.bold === r.bold && last.italic === r.italic && last.under === r.under) line[line.length - 1] = { ...last, text: last.text + text };
    else line.push({ ...r, text });
  };
  const next = () => {
    const line = lines[lines.length - 1];
    const last = line[line.length - 1];
    if (last) line[line.length - 1] = { ...last, text: last.text.replace(/ +$/, '') };
    lines.push([]);
    long = 0;
  };
  // Words may run through several styles: they are measured whole.
  const parts: { text: string; r: Run }[] = runs.flatMap((r) => (r.text.match(/\n| +|[^ \n]+/g) ?? []).map((text) => ({ text, r })));
  for (let i = 0; i < parts.length; i++) {
    const { text, r } = parts[i];
    if (text === '\n') {
      next();
      continue;
    }
    if (/^ /.test(text)) {
      if (long === 0 && lines.length > 1 && lines[lines.length - 1].length === 0 && parts[i - 1]?.text !== '\n') continue;
      put(text, r);
      long += text.length;
      continue;
    }
    let whole = lettersIn(text);
    if (!i || / $|\n/.test(parts[i - 1].text)) for (let k = i + 1; k < parts.length && !/^[ \n]/.test(parts[k].text); k++) whole += lettersIn(parts[k].text);
    if (long > 0 && long + whole > width && (!i || /[ \n]$/.test(parts[i - 1].text))) next();
    // A word longer than the line is cut.
    if (whole > width && lettersIn(text) > width) {
      let rest = [...text];
      while (rest.length > width) {
        put(rest.slice(0, width).join(''), r);
        next();
        rest = rest.slice(width);
      }
      put(rest.join(''), r);
      long += rest.length;
      continue;
    }
    put(text, r);
    long += lettersIn(text);
  }
  const line = lines[lines.length - 1];
  const last = line[line.length - 1];
  if (last) line[line.length - 1] = { ...last, text: last.text.replace(/ +$/, '') };
  return lines.map((l) => l.filter((r) => r.text));
}

interface Block {
  lines: (PageLine | null)[];
  /** Empty lines before it, when it does not begin a page. */
  gap: number;
  kind: Element['kind'];
  /** Who speaks, for going on after a page. */
  who: string;
  /** Stays with the next block. */
  holds: boolean;
}
const styled = (runs: readonly Run[], more: Partial<Run>): Run[] => runs.map((r) => ({ ...r, ...more }));

function blocksOf(s: Script, c: PageChoice): Block[] {
  const out: Block[] = [];
  let n = 0;
  let who = '';
  const el = s.elements;
  for (let i = 0; i < el.length; i++) {
    const e = el[i];
    if (!c.notes && (e.kind === 'section' || e.kind === 'synopsis' || e.kind === 'note')) continue;
    if (e.kind === 'scene') n++;
    if (e.kind === 'character') who = e.text;
    // Two who speak at once stand side by side.
    if (e.kind === 'character' && el.slice(i + 1).find((x) => x.kind === 'character' || !['dialogue', 'parenthetical', 'lyrics'].includes(x.kind))?.dual) {
      const side = (from: number, shift: number): [PageLine[], number] => {
        const lines: PageLine[] = [];
        let k = from;
        do {
          const p = el[k];
          const shape = DUAL[p.kind] ?? { at: 0, width: 28 };
          for (const l of broken(runsOf(p.text), shape.width)) lines.push({ runs: l, at: shape.at + shift, kind: p.kind, line: p.line });
          k++;
        } while (goesOn(el, k));
        return [lines, k];
      };
      const [left, middle] = side(i, 0);
      const [right, end] = side(middle, 32);
      const lines: PageLine[] = [];
      for (let k = 0; k < Math.max(left.length, right.length); k++) {
        const [a, b] = [left[k], right[k]];
        if (!a || !b) {
          lines.push(a ?? b);
          continue;
        }
        const pad = Math.max(1, b.at - a.at - a.runs.reduce((m, r) => m + lettersIn(r.text), 0));
        lines.push({ ...a, runs: [...a.runs, { text: ' '.repeat(pad), bold: false, italic: false, under: false }, ...b.runs] });
      }
      out.push({ lines, gap: 1, kind: 'dialogue', who, holds: false });
      i = end - 1;
      continue;
    }
    const shape = SHAPE[e.kind] ?? { at: 0, width: WIDTH };
    let runs = runsOf(e.kind === 'note' ? `[ ${e.text} ]` : e.text);
    if (e.kind === 'scene') runs = styled(runs, { text: undefined, bold: c.bold } as Partial<Run>).map((r, k) => ({ ...r, text: runsOf(e.text)[k].text.toUpperCase() }));
    if (e.kind === 'lyrics' || e.kind === 'synopsis') runs = runs.map((r) => ({ ...r, italic: true }));
    if (e.kind === 'section') runs = runs.map((r) => ({ ...r, bold: true, under: (e.depth ?? 1) === 1 }));
    const lines = broken(runs, shape.width).map(
      (l, k): PageLine => ({
        runs: l,
        at: shape.at,
        kind: e.kind,
        line: e.line,
        ...(e.kind === 'transition' ? { right: true } : {}),
        ...(e.kind === 'centred' ? { middle: true } : {}),
        ...(e.kind === 'scene' && c.numbers && k === 0 ? { number: e.number ?? String(n) } : {}),
      }),
    );
    if (e.kind === 'break') {
      out.push({ lines: [], gap: 0, kind: 'break', who: '', holds: false });
      continue;
    }
    const near = goesOn(el, i);
    out.push({ lines, gap: near ? 0 : e.kind === 'scene' ? 2 : 1, kind: e.kind, who, holds: ['scene', 'character', 'parenthetical', 'section', 'synopsis'].includes(e.kind) });
  }
  return out;
}

/** Lays the script on pages: a heading or a name never stands alone at the foot of one. */
export function pagesOf(s: Script, c: PageChoice = PAGES): ScriptPage[] {
  const room = PAPER[c.paper].lines;
  const pages: (PageLine | null)[][] = [[]];
  const page = () => pages[pages.length - 1];
  const turn = () => {
    if (page().length) pages.push([]);
  };
  const note = (text: string, at: number): PageLine => ({ runs: [{ text, bold: false, italic: false, under: false }], at, kind: 'more', line: -1 });
  const blocks = blocksOf(s, c);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind === 'break') {
      turn();
      continue;
    }
    // A heading or a name goes with what follows it: at least two lines of that.
    let need = b.lines.length;
    for (let k = i; blocks[k]?.holds && blocks[k + 1]; k++) {
      const next = blocks[k + 1];
      need += next.gap + (next.holds ? next.lines.length : Math.min(2, next.lines.length));
    }
    const gap = page().length ? b.gap : 0;
    const left = room - page().length - gap;
    if (b.lines.length <= left && need <= left) {
      for (let k = 0; k < gap; k++) page().push(null);
      page().push(...b.lines);
      continue;
    }
    const talk = b.kind === 'dialogue' && !!b.who;
    const spare = left - (talk ? 1 : 0);
    // Long pieces are parted, with two lines at least on either side.
    if (!b.holds && b.lines.length >= 4 && spare >= 2) {
      const take = Math.min(spare, b.lines.length - 2);
      for (let k = 0; k < gap; k++) page().push(null);
      page().push(...b.lines.slice(0, take));
      if (talk) page().push(note('(MORE)', 22));
      turn();
      if (talk) page().push(note(`${b.who.replace(/\s*\(CONT'D\)/i, '')} (CONT'D)`, 22));
      let rest = b.lines.slice(take);
      while (rest.length > room - page().length) {
        const n = room - page().length;
        page().push(...rest.slice(0, n));
        turn();
        rest = rest.slice(n);
      }
      page().push(...rest);
      continue;
    }
    turn();
    let rest = b.lines;
    while (rest.length > room) {
      page().push(...rest.slice(0, room));
      turn();
      rest = rest.slice(room);
    }
    page().push(...rest);
  }
  return pages.filter((p, i) => p.length || i === 0).map((lines, i) => ({ number: i + 1, lines }));
}

/** Lengths of the scenes in eighths of a page, as schedules count them. */
export function eighthsOf(s: Script, c: PageChoice = PAGES): number[] {
  const room = PAPER[c.paper].lines;
  const scenes = scenesOf(s);
  const count = scenes.map(() => 0);
  for (const p of pagesOf(s, { ...c, notes: false }))
    for (const l of p.lines) {
      if (!l || l.line < 0) continue;
      const i = scenes.findIndex((x) => l.line >= x.line && l.line <= x.to);
      if (i >= 0) count[i] += l.kind === 'scene' ? 3 : 1.25;
    }
  return count.map((n) => Math.max(1, Math.round((n / room) * 8)));
}
export const eighths = (n: number): string => `${n >= 8 ? Math.floor(n / 8) : ''}${n % 8 ? `${n >= 8 ? ' ' : ''}${n % 8}/8` : ''}` || '0';
