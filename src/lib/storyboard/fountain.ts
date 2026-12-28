/** Film scripts in Fountain, the plain-text way of writing them (fountain.io): reading, writing, scenes, people and lengths. */

export type Kind = 'scene' | 'action' | 'character' | 'dialogue' | 'parenthetical' | 'lyrics' | 'transition' | 'centred' | 'section' | 'synopsis' | 'note' | 'break';
export interface Element {
  readonly kind: Kind;
  /** Without the marks that force a kind; words keep their *stars* for emphasis. */
  readonly text: string;
  /** First and last line in the text, from 0. */
  readonly line: number;
  readonly to: number;
  /** Of a scene heading: #12A#. */
  readonly number?: string;
  /** Two people speak at once: this one stands on the right. */
  readonly dual?: boolean;
  /** Of a section: how many hashes. */
  readonly depth?: number;
}
export interface Script {
  readonly title: Readonly<Record<string, string>>;
  readonly elements: readonly Element[];
}

const HEADING = /^(?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|EST|I\/E|E\/I)(?:\.|\s)/i;
const NUMBER = /\s*#([^#\s][^#]*)#\s*$/;
/** The title page's words, as they are written most often. */
export const TITLE_KEYS = ['Title', 'Credit', 'Author', 'Source', 'Draft date', 'Contact', 'Copyright'] as const;

const shouted = (t: string): boolean => {
  const plain = t.replace(/\([^)]*\)/g, '').replace(/\^\s*$/, '');
  return /\p{Lu}/u.test(plain) && !/\p{Ll}/u.test(plain);
};
/** Leaves out what stands between slash-star and star-slash, but keeps every line in its place. */
const withoutBoneyard = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''));

export function parseFountain(source: string): Script {
  const lines = withoutBoneyard(source.replace(/\r\n?/g, '\n')).split('\n');
  const title: Record<string, string> = {};
  let i = 0;
  if (/^[^\s:][^:\n]{0,40}:/.test(lines[0] ?? '') && !HEADING.test(lines[0])) {
    let key = '';
    for (; i < lines.length && lines[i].trim(); i++) {
      const m = /^([^\s:][^:]{0,40}):\s*(.*)$/.exec(lines[i]);
      if (m) {
        key = m[1].trim().replace(/^\p{Ll}/u, (c) => c.toUpperCase());
        title[key] = m[2].trim();
      } else if (key) title[key] = [title[key], lines[i].trim()].filter(Boolean).join('\n');
    }
  }
  const out: Element[] = [];
  const put = (kind: Kind, text: string, line: number, to = line, more: Partial<Element> = {}) => out.push({ kind, text, line, to, ...more });
  const blank = (k: number) => !(lines[k] ?? '').trim();
  while (i < lines.length) {
    const raw = lines[i];
    const t = raw.trim();
    if (!t) {
      i++;
      continue;
    }
    // A note may run over several lines, but not over an empty one.
    if (t.startsWith('[[')) {
      let k = i;
      while (!lines[k].includes(']]') && !blank(k + 1) && k + 1 < lines.length) k++;
      const all = lines
        .slice(i, k + 1)
        .join('\n')
        .trim();
      if (/\]\]$/.test(all)) {
        put('note', all.slice(2, -2).trim(), i, k);
        i = k + 1;
        continue;
      }
    }
    const own = /^(#{1,6})\s*(.*)$/.exec(t);
    if (own && !NUMBER.test(` ${t}`)) {
      put('section', own[2], i, i, { depth: own[1].length });
      i++;
      continue;
    }
    if (/^={3,}$/.test(t)) {
      put('break', '', i);
      i++;
      continue;
    }
    if (t.startsWith('=') && !t.startsWith('==')) {
      put('synopsis', t.slice(1).trim(), i);
      i++;
      continue;
    }
    const before = i === 0 || blank(i - 1) || out[out.length - 1]?.to === i - 1;
    if ((/^\.[^.]/.test(t) || HEADING.test(t)) && before) {
      const n = NUMBER.exec(t);
      const text = (n ? t.slice(0, n.index) : t).replace(/^\./, '').trim();
      put('scene', text, i, i, n ? { number: n[1].trim() } : {});
      i++;
      continue;
    }
    if (/^>.*<$/.test(t)) {
      put('centred', t.slice(1, -1).trim(), i);
      i++;
      continue;
    }
    if (t.startsWith('>')) {
      put('transition', t.slice(1).trim(), i);
      i++;
      continue;
    }
    if (before && blank(i + 1) && shouted(t) && /TO:$/.test(t)) {
      put('transition', t, i);
      i++;
      continue;
    }
    const spoken = !blank(i + 1) || /^ {2,}$/.test(lines[i + 1] ?? '');
    if (before && spoken && i + 1 < lines.length && (t.startsWith('@') || (!t.startsWith('!') && !t.startsWith('~') && shouted(t)))) {
      const dual = /\^\s*$/.test(t);
      put(
        'character',
        t
          .replace(/^@/, '')
          .replace(/\^\s*$/, '')
          .trim(),
        i,
        i,
        dual ? { dual } : {},
      );
      i++;
      let said: string[] = [];
      let from = i;
      const say = () => {
        if (said.length) put('dialogue', said.join('\n'), from, i - 1, dual ? { dual } : {});
        said = [];
      };
      // Two spaces alone on a line keep an empty line in what is said.
      while (i < lines.length && (lines[i].trim() || /^ {2,}$/.test(lines[i]))) {
        const s = lines[i].trim();
        if (/^\(.*\)$/.test(s)) {
          say();
          put('parenthetical', s, i, i, dual ? { dual } : {});
          i++;
          from = i;
          continue;
        }
        if (s.startsWith('~')) {
          say();
          put('lyrics', s.slice(1).trim(), i, i, dual ? { dual } : {});
          i++;
          from = i;
          continue;
        }
        if (!said.length) from = i;
        said.push(s);
        i++;
      }
      say();
      continue;
    }
    if (t.startsWith('~')) {
      put('lyrics', t.slice(1).trim(), i);
      i++;
      continue;
    }
    // Everything else is action; its lines stay as they were typed.
    const from = i;
    const words: string[] = [];
    while (i < lines.length && !blank(i)) {
      const s = lines[i].trim();
      if (i > from && (/^\.[^.]/.test(s) || HEADING.test(s) || /^(>|#|=|\[\[)/.test(s))) break;
      words.push(lines[i].replace(/\t/g, '    ').replace(/\s+$/, '').replace(/^!/, ''));
      i++;
    }
    put('action', words.join('\n'), from, i - 1);
  }
  return { title, elements: out };
}

/** Whether an element goes on with what somebody says; a verse can also stand alone, after an empty line. */
export function goesOn(el: readonly Element[], i: number): boolean {
  const e = el[i];
  if (e?.kind === 'dialogue' || e?.kind === 'parenthetical') return true;
  const before = el[i - 1];
  return e?.kind === 'lyrics' && !!before && e.line === before.to + 1 && ['character', 'dialogue', 'parenthetical', 'lyrics'].includes(before.kind);
}
/** Whether a line would be read as something else without a mark in front of it. */
const asIs = (e: Element, previousIsBlank = true): string => {
  switch (e.kind) {
    case 'scene':
      return `${HEADING.test(e.text) ? '' : '.'}${e.text}${e.number ? ` #${e.number}#` : ''}`;
    case 'character':
      return `${shouted(e.text) ? '' : '@'}${e.text}${e.dual ? ' ^' : ''}`;
    case 'lyrics':
      return `~${e.text}`;
    case 'transition':
      return shouted(e.text) && /TO:$/.test(e.text) ? e.text : `> ${e.text}`;
    case 'centred':
      return `> ${e.text} <`;
    case 'section':
      return `${'#'.repeat(e.depth ?? 1)} ${e.text}`;
    case 'synopsis':
      return `= ${e.text}`;
    case 'note':
      return `[[${e.text}]]`;
    case 'break':
      return '===';
    case 'action': {
      const [first, ...rest] = e.text.split('\n');
      const taken = previousIsBlank && (HEADING.test(first.trim()) || /^([.@~>#=]|\[\[)/.test(first.trim()) || (shouted(first) && (rest.length > 0 || /TO:$/.test(first))));
      return `${taken ? '!' : ''}${e.text}`;
    }
    default:
      return e.text;
  }
};
export function toFountain(s: Script): string {
  const head = Object.entries(s.title)
    .filter(([, v]) => v)
    .map(([k, v]) => (v.includes('\n') ? `${k}:\n${v.replace(/^/gm, '    ')}` : `${k}: ${v}`))
    .join('\n');
  let out = '';
  s.elements.forEach((e, i) => {
    const talk = goesOn(s.elements, i);
    const text = e.kind === 'dialogue' ? e.text.replace(/^$/gm, '  ') : asIs(e);
    out += i === 0 ? text : `${talk ? '\n' : '\n\n'}${text}`;
  });
  return `${head ? `${head}\n\n` : ''}${out}\n`;
}

/* ------------------------------------------------------------------------ emphasis -- */

export interface Run {
  readonly text: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly under: boolean;
}
/** *Italic*, **bold**, ***both***, _underlined_; a backslash keeps the star.  Notes inside a line are left out. */
export function runsOf(text: string): Run[] {
  const t = text.replace(/\s?\[\[[\s\S]*?\]\]/g, '');
  const out: Run[] = [];
  const on = { bold: false, italic: false, under: false };
  let now = '';
  const flush = () => {
    if (now) out.push({ text: now, ...on });
    now = '';
  };
  const closes = (mark: string, from: number) => {
    const line = t.indexOf('\n', from);
    const at = t.indexOf(mark, from);
    return at > from && (line < 0 || at < line) && !/\s/.test(t[at - 1]);
  };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '\\' && /[*_\\]/.test(t[i + 1] ?? '')) {
      now += t[++i];
      continue;
    }
    if (c === '*') {
      const many = /^\*{1,3}/.exec(t.slice(i))?.[0].length ?? 1;
      const both = many === 3;
      const [b, it] = [many >= 2, many === 1 || both];
      const open = (b && !on.bold) || (it && !on.italic);
      // A star between spaces, or without a partner, is a star.
      if (!open || (!/\s/.test(t[i + many] ?? ' ') && closes('*'.repeat(many), i + many))) {
        flush();
        if (b) on.bold = !on.bold;
        if (it) on.italic = !on.italic;
        i += many - 1;
        continue;
      }
    }
    if (c === '_' && (on.under || (!/\s/.test(t[i + 1] ?? ' ') && closes('_', i + 1)))) {
      flush();
      on.under = !on.under;
      continue;
    }
    now += c;
  }
  flush();
  return out;
}
export const plain = (text: string): string =>
  runsOf(text)
    .map((r) => r.text)
    .join('');

/* -------------------------------------------------------------------------- scenes -- */

export interface ScriptScene {
  readonly heading: string;
  readonly number: string;
  /** Inside, outside or both; '' when the heading does not say it. */
  readonly inside: string;
  readonly place: string;
  readonly time: string;
  readonly synopsis: string;
  readonly people: readonly string[];
  readonly elements: readonly Element[];
  readonly line: number;
  readonly to: number;
}
/** The name without (V.O.) or (CONT'D). */
export const nameOf = (character: string): string =>
  plain(character)
    .replace(/\s*\([^)]*\)/g, '')
    .trim();
export function headingParts(heading: string): { inside: string; place: string; time: string } {
  const m = /^((?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|EST|I\/E|E\/I))(?:\.|\s)\s*(.*)$/i.exec(heading);
  const rest = m ? m[2] : heading;
  const cut = Math.max(rest.lastIndexOf(' - '), rest.lastIndexOf(' – '), rest.lastIndexOf(' — '));
  return { inside: m ? m[1].toUpperCase().replace(/\./g, '') : '', place: (cut > 0 ? rest.slice(0, cut) : rest).trim(), time: cut > 0 ? rest.slice(cut + 3).trim() : '' };
}
export function scenesOf(s: Script): ScriptScene[] {
  const out: { scene: Omit<ScriptScene, 'to' | 'people' | 'synopsis'>; elements: Element[] }[] = [];
  let n = 0;
  for (const e of s.elements) {
    if (e.kind === 'scene') {
      n++;
      out.push({ scene: { heading: e.text, number: e.number ?? String(n), ...headingParts(e.text), elements: [], line: e.line }, elements: [] });
    } else if (out.length) out[out.length - 1].elements.push(e);
    // What comes before the first heading, such as FADE IN, belongs to no scene; a script without headings is one.
    else if (e.kind === 'action' || e.kind === 'character') {
      if (s.elements.some((x) => x.kind === 'scene')) continue;
      out.push({ scene: { heading: '', number: '1', inside: '', place: '', time: '', elements: [], line: e.line }, elements: [e] });
    }
  }
  return out.map(({ scene, elements }) => ({
    ...scene,
    elements,
    to: elements[elements.length - 1]?.to ?? scene.line,
    synopsis: elements
      .filter((e) => e.kind === 'synopsis')
      .map((e) => e.text)
      .join(' '),
    people: [...new Set(elements.filter((e) => e.kind === 'character').map((e) => nameOf(e.text)))],
  }));
}

/* ------------------------------------------------------------------------- lengths -- */

const wordsIn = (t: string): number => plain(t).split(/\s+/).filter(Boolean).length;
/** Seconds that it takes to say something calmly: 150 words in a minute, and a breath. */
export const sayingTime = (text: string): number => {
  const n = wordsIn(text);
  return n ? 0.4 + n / 2.5 : 0;
};
/** Seconds that an element takes on the screen, by the words of it. */
export function timeOf(e: Element): number {
  if (e.kind === 'dialogue' || e.kind === 'lyrics') return sayingTime(e.text);
  if (e.kind === 'action') return Math.max(1.5, wordsIn(e.text) / 3.2);
  return 0;
}
export interface Voice {
  readonly name: string;
  readonly lines: number;
  readonly words: number;
  readonly seconds: number;
  readonly scenes: number;
}
export function voicesOf(s: Script): Voice[] {
  const all = new Map<string, { lines: number; words: number; seconds: number; scenes: Set<number> }>();
  let scene = 0;
  let who = '';
  for (const e of s.elements) {
    if (e.kind === 'scene') scene++;
    if (e.kind === 'character') {
      who = nameOf(e.text);
      const v = all.get(who) ?? { lines: 0, words: 0, seconds: 0, scenes: new Set() };
      v.lines++;
      v.scenes.add(scene);
      all.set(who, v);
    }
    const v = all.get(who);
    if (v && (e.kind === 'dialogue' || e.kind === 'lyrics')) {
      v.words += wordsIn(e.text);
      v.seconds += sayingTime(e.text);
    }
  }
  return [...all].map(([name, v]) => ({ name, lines: v.lines, words: v.words, seconds: v.seconds, scenes: v.scenes.size })).sort((a, b) => b.words - a.words);
}

/* -------------------------------------------------------------------- what may come -- */

/** Names and headings that were used before and begin like this. */
export function known(s: Script, kind: 'scene' | 'character', start: string, but = -1): string[] {
  const from = start.trim().toUpperCase().replace(/^[@.]/, '');
  const list = s.elements.filter((e) => e.kind === kind && e.line !== but).map((e) => (kind === 'character' ? nameOf(e.text) : e.text));
  const count = new Map<string, number>();
  for (const x of list) count.set(x, (count.get(x) ?? 0) + 1);
  return [...count]
    .filter(([x]) => x.toUpperCase().startsWith(from) && x.toUpperCase() !== from)
    .sort((a, b) => b[1] - a[1])
    .map(([x]) => x)
    .slice(0, 8);
}
