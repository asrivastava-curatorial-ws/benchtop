/**
 * A small backtracking regular-expression engine that records what it does,
 * so the Regex Debugger can show every step, count backtracking and draw the
 * pattern.  It follows JavaScript's syntax and semantics for the common
 * features: classes, anchors, groups (named too), lookaround, lazy and
 * counted quantifiers, and back-references.
 */

interface Span {
  readonly s: number;
  readonly e: number;
}

export type RNode = Span &
  (
    | { readonly t: 'char'; readonly ch: string }
    | { readonly t: 'any' }
    | { readonly t: 'class'; readonly neg: boolean; readonly ranges: readonly (readonly [number, number])[]; readonly classes: readonly string[] }
    | { readonly t: 'bol' }
    | { readonly t: 'eol' }
    | { readonly t: 'wordb'; readonly neg: boolean }
    | { readonly t: 'group'; readonly index: number | null; readonly name?: string; readonly body: RNode }
    | { readonly t: 'look'; readonly behind: boolean; readonly neg: boolean; readonly body: RNode }
    | { readonly t: 'repeat'; readonly min: number; readonly max: number; readonly lazy: boolean; readonly body: RNode }
    | { t: 'backref'; index: number; readonly name?: string }
    | { readonly t: 'seq'; readonly items: readonly RNode[] }
    | { readonly t: 'alt'; readonly alts: readonly RNode[] }
  );

export interface ParsedRegex {
  readonly root: RNode;
  readonly groups: number;
  readonly names: ReadonlyMap<string, number>;
  readonly source: string;
}

export class RegexSyntaxError extends Error {
  constructor(
    message: string,
    readonly at: number,
  ) {
    super(`${message} (at character ${at + 1})`);
  }
}

const CLASS_ESCAPES = 'dDwWsS';

export function parseRegex(source: string): ParsedRegex {
  let i = 0;
  let groups = 0;
  const names = new Map<string, number>();
  const backrefs: Extract<RNode, { t: 'backref' }>[] = [];
  const fail = (message: string, at = i): never => {
    throw new RegexSyntaxError(message, at);
  };

  const escapeChar = (): string => {
    const c = source.charAt(i++);
    switch (c) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'v':
        return '\v';
      case 'f':
        return '\f';
      case '0':
        return '\0';
      case 'x': {
        const hex = /^[0-9a-fA-F]{2}/.exec(source.slice(i));
        if (!hex) return 'x';
        i += 2;
        return String.fromCharCode(Number.parseInt(hex[0], 16));
      }
      case 'u': {
        const braced = /^\{([0-9a-fA-F]{1,6})\}/.exec(source.slice(i));
        if (braced?.[1]) {
          i += braced[0].length;
          return String.fromCodePoint(Number.parseInt(braced[1], 16));
        }
        const hex = /^[0-9a-fA-F]{4}/.exec(source.slice(i));
        if (!hex) return 'u';
        i += 4;
        return String.fromCharCode(Number.parseInt(hex[0], 16));
      }
      case 'c': {
        const letter = source.charAt(i);
        if (/[A-Za-z]/.test(letter)) {
          i++;
          return String.fromCharCode(letter.charCodeAt(0) % 32);
        }
        return '\\';
      }
      case '':
        return fail('The pattern ends with a lone backslash', i - 1);
      default:
        return c;
    }
  };

  const parseClass = (): RNode => {
    const s = i;
    i++;
    const neg = source.charAt(i) === '^';
    if (neg) i++;
    const ranges: [number, number][] = [];
    const classes: string[] = [];
    const atom = (): number | string => {
      if (source.charAt(i) === '\\') {
        i++;
        const c = source.charAt(i);
        if (CLASS_ESCAPES.includes(c) && c !== '') {
          i++;
          return c;
        }
        if (c === 'b') {
          i++;
          return 8;
        }
        return escapeChar().charCodeAt(0);
      }
      if (i >= source.length) fail('A character class is not closed', s);
      return source.charCodeAt(i++);
    };
    while (source.charAt(i) !== ']') {
      if (i >= source.length) fail('A character class is not closed', s);
      const from = atom();
      if (typeof from === 'string') {
        classes.push(from);
        continue;
      }
      if (source.charAt(i) === '-' && source.charAt(i + 1) !== ']' && i + 1 < source.length) {
        i++;
        const to = atom();
        if (typeof to === 'string') {
          ranges.push([from, from], [45, 45]);
          classes.push(to);
          continue;
        }
        if (to < from) fail('A class range is out of order', i - 1);
        ranges.push([from, to]);
      } else {
        ranges.push([from, from]);
      }
    }
    i++;
    return { t: 'class', neg, ranges, classes, s, e: i };
  };

  const parseAtom = (): RNode => {
    const s = i;
    const c = source.charAt(i);
    if (c === '(') {
      i++;
      let index: number | null = null;
      let name: string | undefined;
      let look: { behind: boolean; neg: boolean } | null = null;
      if (source.startsWith('?:', i)) i += 2;
      else if (source.startsWith('?=', i) || source.startsWith('?!', i)) {
        look = { behind: false, neg: source.charAt(i + 1) === '!' };
        i += 2;
      } else if (source.startsWith('?<=', i) || source.startsWith('?<!', i)) {
        look = { behind: true, neg: source.charAt(i + 2) === '!' };
        i += 3;
      } else if (source.startsWith('?<', i)) {
        const match = /^\?<([A-Za-z_$][\w$]*)>/.exec(source.slice(i));
        if (!match?.[1]) return fail('A group name is not valid');
        name = match[1];
        if (names.has(name)) fail(`The group name "${name}" is used twice`);
        i += match[0].length;
        index = ++groups;
        names.set(name, index);
      } else if (source.charAt(i) === '?') {
        return fail('This group syntax is not supported');
      } else {
        index = ++groups;
      }
      const body = parseAlt();
      if (source.charAt(i) !== ')') fail('A group is not closed', s);
      i++;
      if (look) return { t: 'look', behind: look.behind, neg: look.neg, body, s, e: i };
      return name === undefined ? { t: 'group', index, body, s, e: i } : { t: 'group', index, name, body, s, e: i };
    }
    if (c === '[') return parseClass();
    if (c === '.') {
      i++;
      return { t: 'any', s, e: i };
    }
    if (c === '^') {
      i++;
      return { t: 'bol', s, e: i };
    }
    if (c === '$') {
      i++;
      return { t: 'eol', s, e: i };
    }
    if (c === '*' || c === '+' || c === '?') return fail('Nothing to repeat');
    if (c === '{' && /^\{\d+(,\d*)?\}/.test(source.slice(i))) return fail('Nothing to repeat');
    if (c === '\\') {
      i++;
      const d = source.charAt(i);
      if (d === 'b' || d === 'B') {
        i++;
        return { t: 'wordb', neg: d === 'B', s, e: i };
      }
      if (d !== '' && CLASS_ESCAPES.includes(d)) {
        i++;
        return { t: 'class', neg: false, ranges: [], classes: [d], s, e: i };
      }
      if (/[1-9]/.test(d)) {
        const digits = /^\d+/.exec(source.slice(i))?.[0] ?? d;
        i += digits.length;
        const node: Extract<RNode, { t: 'backref' }> = { t: 'backref', index: Number(digits), s, e: i };
        backrefs.push(node);
        return node;
      }
      if (d === 'k' && source.charAt(i + 1) === '<') {
        const match = /^k<([A-Za-z_$][\w$]*)>/.exec(source.slice(i));
        if (!match?.[1]) return fail('A named back-reference is not valid');
        i += match[0].length;
        const node: Extract<RNode, { t: 'backref' }> = { t: 'backref', index: 0, name: match[1], s, e: i };
        backrefs.push(node);
        return node;
      }
      return { t: 'char', ch: escapeChar(), s, e: i };
    }
    const ch = String.fromCodePoint(source.codePointAt(i) ?? 0);
    i += ch.length;
    return { t: 'char', ch, s, e: i };
  };

  const parseQuantifier = (atom: RNode): RNode => {
    const s = atom.s;
    let min: number;
    let max: number;
    const c = source.charAt(i);
    if (c === '*') [min, max] = [0, Number.POSITIVE_INFINITY];
    else if (c === '+') [min, max] = [1, Number.POSITIVE_INFINITY];
    else if (c === '?') [min, max] = [0, 1];
    else if (c === '{') {
      const match = /^\{(\d+)(,(\d*))?\}/.exec(source.slice(i));
      if (!match?.[1]) return atom;
      min = Number(match[1]);
      max = match[2] === undefined ? min : match[3] ? Number(match[3]) : Number.POSITIVE_INFINITY;
      if (max < min) fail('The numbers in a {min,max} quantifier are out of order');
      i += match[0].length - 1;
    } else return atom;
    if (atom.t === 'bol' || atom.t === 'eol' || atom.t === 'wordb') fail('An anchor cannot be repeated', s);
    i++;
    const lazy = source.charAt(i) === '?';
    if (lazy) i++;
    const node: RNode = { t: 'repeat', min, max, lazy, body: atom, s, e: i };
    const next = source.charAt(i);
    if (next === '*' || next === '+' || next === '?' || (next === '{' && /^\{\d+(,\d*)?\}/.test(source.slice(i)))) fail('Nothing to repeat');
    return node;
  };

  const parseSeq = (): RNode => {
    const s = i;
    const items: RNode[] = [];
    while (i < source.length && source.charAt(i) !== '|' && source.charAt(i) !== ')') items.push(parseQuantifier(parseAtom()));
    const only = items[0];
    return items.length === 1 && only ? only : { t: 'seq', items, s, e: i };
  };

  function parseAlt(): RNode {
    const s = i;
    const alts = [parseSeq()];
    while (source.charAt(i) === '|') {
      i++;
      alts.push(parseSeq());
    }
    const only = alts[0];
    return alts.length === 1 && only ? only : { t: 'alt', alts, s, e: i };
  }

  const root = parseAlt();
  if (i < source.length) fail('There is a ")" without a matching "("');
  for (const ref of backrefs) {
    if (ref.name !== undefined) {
      const index = names.get(ref.name);
      if (index === undefined) fail(`There is no group named "${ref.name}"`, ref.s);
      ref.index = index ?? 0;
    } else if (ref.index > groups) {
      fail(`There is no group ${ref.index}`, ref.s);
    }
  }
  return { root, groups, names, source };
}

export interface Step {
  readonly node: RNode;
  readonly pos: number;
  readonly ev: 'start' | 'match' | 'fail' | 'backtrack';
}

export interface RegexMatch {
  readonly index: number;
  readonly end: number;
  readonly groups: readonly ([number, number] | undefined)[];
  /** Steps spent from the previous match (or the start) to this one. */
  readonly steps: number;
}

export interface RunResult {
  readonly matches: readonly RegexMatch[];
  readonly steps: number;
  readonly trace: readonly Step[];
  readonly traceCut: boolean;
  readonly gaveUp: boolean;
}

class StepLimit extends Error {}

const isLineEnd = (code: number): boolean => code === 10 || code === 13 || code === 0x2028 || code === 0x2029;
const isWord = (code: number): boolean => (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
const isSpace = (code: number): boolean => /\s/.test(String.fromCharCode(code));

function classHas(node: Extract<RNode, { t: 'class' }>, code: number, ignoreCase: boolean): boolean {
  const test = (c: number): boolean => {
    for (const [from, to] of node.ranges) if (c >= from && c <= to) return true;
    for (const k of node.classes) {
      const hit = k.toLowerCase() === 'd' ? c >= 48 && c <= 57 : k.toLowerCase() === 'w' ? isWord(c) : isSpace(c);
      if (hit === (k === k.toLowerCase())) return true;
    }
    return false;
  };
  let hit = test(code);
  if (!hit && ignoreCase) {
    const ch = String.fromCharCode(code);
    const lower = ch.toLowerCase().charCodeAt(0);
    const upper = ch.toUpperCase().charCodeAt(0);
    hit = test(lower) || test(upper);
  }
  return hit !== node.neg;
}

export interface RunOptions {
  readonly flags: string;
  readonly maxSteps?: number;
  readonly traceLimit?: number;
  readonly maxMatches?: number;
}

export function runRegex(parsed: ParsedRegex, input: string, options: RunOptions): RunResult {
  const ignoreCase = options.flags.includes('i');
  const multiline = options.flags.includes('m');
  const dotAll = options.flags.includes('s');
  const global = options.flags.includes('g');
  const maxSteps = options.maxSteps ?? 250_000;
  const traceLimit = options.traceLimit ?? 2000;
  const maxMatches = options.maxMatches ?? 1000;
  const n = input.length;
  const trace: Step[] = [];
  let traceCut = false;
  let steps = 0;
  let caps: ([number, number] | undefined)[] = [];

  const record = (node: RNode, pos: number, ev: Step['ev']): void => {
    if (++steps > maxSteps) throw new StepLimit();
    if (trace.length < traceLimit) trace.push({ node, pos, ev });
    else traceCut = true;
  };
  const same = (a: string, b: string): boolean => a === b || (ignoreCase && a.toLowerCase() === b.toLowerCase());
  const leaf = (node: RNode, ok: boolean, pos: number, next: number, k: (i: number) => boolean): boolean => {
    record(node, pos, ok ? 'match' : 'fail');
    return ok && k(next);
  };

  const seq = (items: readonly RNode[], index: number, i: number, k: (i: number) => boolean): boolean => {
    const item = items[index];
    if (!item) return k(i);
    return m(item, i, (j) => seq(items, index + 1, j, k));
  };

  const repeat = (node: Extract<RNode, { t: 'repeat' }>, i: number, count: number, k: (i: number) => boolean): boolean => {
    const more = (): boolean => count < node.max && m(node.body, i, (j) => (j === i && count >= node.min ? false : repeat(node, j, count + 1, k)));
    if (node.lazy) {
      if (count >= node.min && k(i)) return true;
      if (more()) return true;
    } else {
      if (more()) return true;
      if (count >= node.min && k(i)) return true;
    }
    record(node, i, 'backtrack');
    return false;
  };

  function m(node: RNode, i: number, k: (i: number) => boolean): boolean {
    switch (node.t) {
      case 'char': {
        const ch = input.slice(i, i + node.ch.length);
        return leaf(node, ch.length === node.ch.length && same(ch, node.ch), i, i + node.ch.length, k);
      }
      case 'any':
        return leaf(node, i < n && (dotAll || !isLineEnd(input.charCodeAt(i))), i, i + 1, k);
      case 'class':
        return leaf(node, i < n && classHas(node, input.charCodeAt(i), ignoreCase), i, i + 1, k);
      case 'bol':
        return leaf(node, i === 0 || (multiline && isLineEnd(input.charCodeAt(i - 1))), i, i, k);
      case 'eol':
        return leaf(node, i === n || (multiline && isLineEnd(input.charCodeAt(i))), i, i, k);
      case 'wordb': {
        const before = i > 0 && isWord(input.charCodeAt(i - 1));
        const after = i < n && isWord(input.charCodeAt(i));
        return leaf(node, (before !== after) !== node.neg, i, i, k);
      }
      case 'backref': {
        const cap = caps[node.index];
        if (!cap) return leaf(node, true, i, i, k);
        const text = input.slice(cap[0], cap[1]);
        return leaf(node, same(input.slice(i, i + text.length), text), i, i + text.length, k);
      }
      case 'seq':
        return seq(node.items, 0, i, k);
      case 'alt': {
        for (const [index, alt] of node.alts.entries()) {
          if (m(alt, i, k)) return true;
          if (index < node.alts.length - 1) record(node, i, 'backtrack');
        }
        return false;
      }
      case 'group': {
        const index = node.index;
        if (index === null) return m(node.body, i, k);
        return m(node.body, i, (j) => {
          const previous = caps[index];
          caps[index] = [i, j];
          if (k(j)) return true;
          caps[index] = previous;
          return false;
        });
      }
      case 'look': {
        const saved = caps.slice();
        let found = false;
        if (node.behind) {
          for (let j = i; j >= 0 && !found; j--) found = m(node.body, j, (e) => e === i);
        } else {
          found = m(node.body, i, () => true);
        }
        if (node.neg) {
          caps = saved;
          return leaf(node, !found, i, i, k);
        }
        if (!found) {
          caps = saved;
          return leaf(node, false, i, i, k);
        }
        if (k(i)) return true;
        caps = saved;
        return false;
      }
      case 'repeat':
        return repeat(node, i, 0, k);
    }
  }

  const matches: RegexMatch[] = [];
  let gaveUp = false;
  let from = 0;
  let stepsBefore = 0;
  try {
    while (from <= n && matches.length < maxMatches) {
      let found: RegexMatch | null = null;
      for (let start = from; start <= n; start++) {
        caps = [];
        record(parsed.root, start, 'start');
        let end = -1;
        const done = (j: number): boolean => {
          end = j;
          return true;
        };
        if (m(parsed.root, start, done)) {
          const groups = Array.from({ length: parsed.groups }, (_, g) => caps[g + 1]);
          found = { index: start, end, groups, steps: steps - stepsBefore };
          stepsBefore = steps;
          break;
        }
      }
      if (!found) break;
      matches.push(found);
      if (!global) break;
      from = found.end > found.index ? found.end : found.end + 1;
    }
  } catch (error) {
    if (error instanceof StepLimit) gaveUp = true;
    else if (error instanceof RangeError) gaveUp = true;
    else throw error;
  }
  return { matches, steps, trace, traceCut, gaveUp };
}

/** A readable name for a node, for traces and diagrams. */
export function describeNode(node: RNode, source: string): string {
  switch (node.t) {
    case 'char':
      return JSON.stringify(node.ch);
    case 'any':
      return 'any character';
    case 'bol':
      return 'start of line';
    case 'eol':
      return 'end of line';
    case 'wordb':
      return node.neg ? 'not a word boundary' : 'word boundary';
    case 'backref':
      return `same text as group ${node.name ?? node.index}`;
    default:
      return source.slice(node.s, node.e);
  }
}
