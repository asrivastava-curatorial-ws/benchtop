/** Railroad (syntax) diagrams as SVG, built from a regular-expression tree. */
import { esc, figure, INK, MUTED } from './eng/plot';
import { describeNode, type RNode } from './regex-engine';

interface Box {
  readonly w: number;
  readonly up: number;
  readonly down: number;
  /** Draws the item with its entry at (x, y) and its exit at (x + w, y). */
  readonly draw: (x: number, y: number) => string;
}

const CHAR_W = 7.2;
const LINE = `stroke='${INK}' stroke-width='1.5' fill='none'`;
const FONT = "font-family='JetBrains Mono, ui-monospace, monospace' font-size='12'";
const hline = (x1: number, x2: number, y: number): string => (x2 > x1 ? `<path d='M${x1} ${y}H${x2}' ${LINE}/>` : '');

function terminal(text: string, kind: 'literal' | 'class' | 'assert'): Box {
  const shown = text.length > 40 ? `${text.slice(0, 39)}…` : text;
  const w = Math.max(28, shown.length * CHAR_W + 18);
  const fill = kind === 'literal' ? '#e8f3ec' : kind === 'class' ? '#e7eef8' : '#f6efe0';
  const rx = kind === 'literal' ? 11 : kind === 'class' ? 3 : 0;
  return {
    w,
    up: 12,
    down: 12,
    draw: (x, y) =>
      `<rect x='${x}' y='${y - 11}' width='${w}' height='22' rx='${rx}' fill='${fill}' stroke='${INK}' stroke-width='1.2'/><text x='${x + w / 2}' y='${y + 4}' text-anchor='middle' fill='${INK}' ${FONT}>${esc(shown)}</text>`,
  };
}

function sequence(items: readonly Box[]): Box {
  if (items.length === 0) return { w: 20, up: 0, down: 0, draw: (x, y) => hline(x, x + 20, y) };
  const gap = 14;
  const w = items.reduce((sum, item) => sum + item.w, 0) + gap * (items.length - 1);
  return {
    w,
    up: Math.max(...items.map((item) => item.up)),
    down: Math.max(...items.map((item) => item.down)),
    draw: (x, y) => {
      let out = '';
      let at = x;
      items.forEach((item, index) => {
        out += item.draw(at, y);
        at += item.w;
        if (index < items.length - 1) {
          out += hline(at, at + gap, y);
          at += gap;
        }
      });
      return out;
    },
  };
}

function choice(items: readonly Box[]): Box {
  const inner = Math.max(...items.map((item) => item.w));
  const w = inner + 40;
  const first = items[0] ?? sequence([]);
  const offsets: number[] = [0];
  let down = first.down;
  for (let index = 1; index < items.length; index++) {
    const item = items[index] ?? first;
    const offset = down + 12 + item.up;
    offsets.push(offset);
    down = offset + item.down;
  }
  return {
    w,
    up: first.up,
    down,
    draw: (x, y) => {
      let out = '';
      items.forEach((item, index) => {
        const yy = y + (offsets[index] ?? 0);
        const left = x + 20;
        const pad = inner - item.w;
        if (index === 0) {
          out += hline(x, left, y) + item.draw(left, y) + hline(left + item.w, x + w, y);
        } else {
          out += `<path d='M${x} ${y}Q${x + 10} ${y} ${x + 10} ${y + 10}V${yy - 10}Q${x + 10} ${yy} ${left} ${yy}' ${LINE}/>`;
          out += item.draw(left, yy) + hline(left + item.w, left + item.w + pad, yy);
          out += `<path d='M${x + w - 20} ${yy}Q${x + w - 10} ${yy} ${x + w - 10} ${yy - 10}V${y + 10}Q${x + w - 10} ${y} ${x + w} ${y}' ${LINE}/>`;
        }
      });
      return out;
    },
  };
}

function loop(item: Box, note: string): Box {
  const w = item.w + 40;
  const back = item.down + 12;
  const label = note ? 16 : 0;
  return {
    w,
    up: item.up,
    down: back + label,
    draw: (x, y) => {
      const left = x + 20;
      let out = hline(x, left, y) + item.draw(left, y) + hline(left + item.w, x + w, y);
      out += `<path d='M${left + item.w} ${y}Q${left + item.w + 10} ${y} ${left + item.w + 10} ${y + 10}V${y + back - 10}Q${left + item.w + 10} ${y + back} ${left + item.w} ${y + back}H${left}Q${left - 10} ${y + back} ${left - 10} ${y + back - 10}V${y + 10}Q${left - 10} ${y} ${left} ${y}' ${LINE}/>`;
      if (note) out += `<text x='${x + w / 2}' y='${y + back + 13}' text-anchor='middle' fill='${MUTED}' font-size='11' font-family='Barlow, system-ui, sans-serif'>${esc(note)}</text>`;
      return out;
    },
  };
}

function frame(item: Box, title: string): Box {
  const w = item.w + 24;
  return {
    w,
    up: item.up + 22,
    down: item.down + 8,
    draw: (x, y) =>
      `<rect x='${x}' y='${y - item.up - 18}' width='${w}' height='${item.up + item.down + 26}' rx='6' fill='none' stroke='${MUTED}' stroke-dasharray='4 3'/><text x='${x + 6}' y='${y - item.up - 6}' fill='${MUTED}' font-size='11' font-family='Barlow, system-ui, sans-serif'>${esc(title)}</text>${hline(x, x + 12, y)}${item.draw(x + 12, y)}${hline(x + 12 + item.w, x + w, y)}`,
  };
}

function times(min: number, max: number, lazy: boolean): string {
  const lazyNote = lazy ? ', as few as possible' : '';
  if (max === Number.POSITIVE_INFINITY) return min <= 1 ? (lazy ? 'as few as possible' : '') : `at least ${min} times${lazyNote}`;
  if (min === max) return `${min} times`;
  return `${min}–${max} times${lazyNote}`;
}

function build(node: RNode, source: string): Box {
  switch (node.t) {
    case 'char':
      return terminal(node.ch, 'literal');
    case 'class':
    case 'any':
      return terminal(describeNode(node, source), 'class');
    case 'bol':
    case 'eol':
    case 'wordb':
    case 'backref':
      return terminal(describeNode(node, source), 'assert');
    case 'seq': {
      const boxes: Box[] = [];
      let run = '';
      const flush = (): void => {
        if (run) boxes.push(terminal(run, 'literal'));
        run = '';
      };
      for (const item of node.items) {
        if (item.t === 'char') run += item.ch;
        else {
          flush();
          boxes.push(build(item, source));
        }
      }
      flush();
      return sequence(boxes);
    }
    case 'alt':
      return choice(node.alts.map((alt) => build(alt, source)));
    case 'group': {
      const body = build(node.body, source);
      if (node.index === null) return body;
      return frame(body, node.name ? `group ${node.index} “${node.name}”` : `group ${node.index}`);
    }
    case 'look': {
      const title = `${node.neg ? 'not ' : ''}${node.behind ? 'preceded by' : 'followed by'}`;
      return frame(build(node.body, source), title);
    }
    case 'repeat': {
      const body = build(node.body, source);
      if (node.max === 1 && node.min === 0) return choice([sequence([]), body]);
      if (node.max === 1 && node.min === 1) return body;
      const repeated = loop(body, times(node.min, node.max, node.lazy));
      return node.min === 0 ? choice([sequence([]), repeated]) : repeated;
    }
  }
}

/** A syntax-diagram tree for any grammar notation. */
export type Rail =
  | { readonly t: 'term'; readonly text: string; readonly kind: 'literal' | 'class' | 'assert' }
  | { readonly t: 'ref'; readonly name: string }
  | { readonly t: 'seq'; readonly items: readonly Rail[] }
  | { readonly t: 'choice'; readonly items: readonly Rail[] }
  | { readonly t: 'loop'; readonly item: Rail; readonly note: string }
  | { readonly t: 'opt'; readonly item: Rail }
  | { readonly t: 'frame'; readonly item: Rail; readonly title: string };

function ref(name: string): Box {
  const w = Math.max(28, name.length * CHAR_W + 18);
  return {
    w,
    up: 12,
    down: 12,
    draw: (x, y) =>
      `<rect x='${x}' y='${y - 11}' width='${w}' height='22' fill='#ffffff' stroke='${INK}' stroke-width='1.2'/><text x='${x + w / 2}' y='${y + 4}' text-anchor='middle' fill='${INK}' font-style='italic' ${FONT}>${esc(name)}</text>`,
  };
}

function buildRail(rail: Rail): Box {
  switch (rail.t) {
    case 'term':
      return terminal(rail.text, rail.kind);
    case 'ref':
      return ref(rail.name);
    case 'seq':
      return sequence(rail.items.map(buildRail));
    case 'choice':
      return choice(rail.items.map(buildRail));
    case 'loop':
      return loop(buildRail(rail.item), rail.note);
    case 'opt':
      return choice([sequence([]), buildRail(rail.item)]);
    case 'frame':
      return frame(buildRail(rail.item), rail.title);
  }
}

/** Several named rules, one diagram per row. */
export function railroadRules(rules: readonly { name: string; rail: Rail }[], title?: string): string {
  const boxes = rules.map((rule) => ({ name: rule.name, box: buildRail(rule.rail) }));
  let y = title ? 34 : 10;
  let width = 200;
  let body = '';
  for (const { name, box } of boxes) {
    body += `<text x='12' y='${y + 12}' font-size='13' font-weight='600' fill='${INK}' font-family='Barlow, system-ui, sans-serif'>${esc(name)}</text>`;
    y += 20;
    const base = y + box.up;
    body += `<path d='M12 ${base - 9}V${base + 9}M17 ${base - 9}V${base + 9}' stroke='${INK}' stroke-width='2'/>${hline(17, 30, base)}${box.draw(30, base)}${hline(30 + box.w, 30 + box.w + 13, base)}<path d='M${30 + box.w + 13} ${base - 9}V${base + 9}M${30 + box.w + 18} ${base - 9}V${base + 9}' stroke='${INK}' stroke-width='2'/>`;
    width = Math.max(width, box.w + 60);
    y = base + box.down + 18;
  }
  return figure(width, y, body, title);
}

/** The whole pattern as a railroad diagram, with start and end markers. */
export function railroad(root: RNode, source: string, title?: string): string {
  const diagram = build(root, source);
  const top = title ? 34 : 14;
  const width = diagram.w + 60;
  const height = top + diagram.up + diagram.down + 20;
  const y = top + diagram.up;
  const marker = (x: number): string => `<path d='M${x} ${y - 9}V${y + 9}M${x + 5} ${y - 9}V${y + 9}' stroke='${INK}' stroke-width='2'/>`;
  const body = `${marker(12)}${hline(17, 30, y)}${diagram.draw(30, y)}${hline(30 + diagram.w, width - 17, y)}${marker(width - 17)}`;
  return figure(Math.max(width, 160), height, body, title);
}
