/**
 * A grammar playground engine: reads PEG (Peggy syntax), W3C EBNF and ANTLR
 * grammars into one model and parses text with a memoising (packrat)
 * interpreter that builds a parse tree.  Grammar actions are not run.
 */
import { ToolError } from './errors';
import type { Rail } from './railroad';

export type G =
  | { k: 'lit'; v: string; ci: boolean }
  | { k: 'class'; ranges: [number, number][]; inv: boolean; ci: boolean; text: string }
  | { k: 'any' }
  | { k: 'ref'; name: string }
  | { k: 'seq'; items: G[] }
  | { k: 'alt'; items: G[] }
  | { k: 'rep'; min: number; max: number; e: G }
  | { k: 'and' | 'not'; e: G }
  | { k: 'named'; name: string; e: G }
  | { k: 'pred' };

export interface Grammar {
  readonly rules: Map<string, G>;
  readonly order: string[];
  readonly notes: string[];
}

/* ---------- Peggy ---------- */

type PeggyNode = { type: string; [key: string]: unknown };

function fromPeggy(node: PeggyNode, notes: Set<string>): G {
  const e = (key = 'expression'): G => fromPeggy(node[key] as PeggyNode, notes);
  switch (node.type) {
    case 'choice':
      return { k: 'alt', items: (node.alternatives as PeggyNode[]).map((n) => fromPeggy(n, notes)) };
    case 'sequence':
      return { k: 'seq', items: (node.elements as PeggyNode[]).map((n) => fromPeggy(n, notes)) };
    case 'action':
      notes.add('Actions ({ … }) are not run; the playground shows the parse tree instead.');
      return e();
    case 'labeled':
    case 'text':
    case 'group':
      return e();
    case 'named':
      return { k: 'named', name: String(node.name), e: e() };
    case 'simple_and':
      return { k: 'and', e: e() };
    case 'simple_not':
      return { k: 'not', e: e() };
    case 'optional':
      return { k: 'rep', min: 0, max: 1, e: e() };
    case 'zero_or_more':
      return { k: 'rep', min: 0, max: Number.POSITIVE_INFINITY, e: e() };
    case 'one_or_more':
      return { k: 'rep', min: 1, max: Number.POSITIVE_INFINITY, e: e() };
    case 'repeated': {
      const bound = (b: unknown, fallback: number): number => (b && typeof b === 'object' && (b as { type?: string }).type === 'constant' ? Number((b as { value: unknown }).value) : fallback);
      const max = bound(node.max, Number.POSITIVE_INFINITY);
      const min = node.min === null || node.min === undefined ? max : bound(node.min, 0);
      if (node.delimiter) {
        const item = e();
        const delim = fromPeggy(node.delimiter as PeggyNode, notes);
        return {
          k: 'rep',
          min: Math.min(1, min),
          max: max === 0 ? 0 : 1,
          e: { k: 'seq', items: [item, { k: 'rep', min: Math.max(0, min - 1), max: max - 1, e: { k: 'seq', items: [delim, item] } }] },
        };
      }
      return { k: 'rep', min, max, e: e() };
    }
    case 'semantic_and':
    case 'semantic_not':
      notes.add('Semantic predicates (&{ … } and !{ … }) are treated as always true.');
      return { k: 'pred' };
    case 'rule_ref':
      return { k: 'ref', name: String(node.name) };
    case 'library_ref':
      throw new ToolError('Imported grammar rules are not supported in the playground.');
    case 'literal':
      return { k: 'lit', v: String(node.value), ci: Boolean(node.ignoreCase) };
    case 'class': {
      const ranges: [number, number][] = [];
      for (const part of node.parts as unknown[]) {
        if (typeof part === 'string') ranges.push([part.codePointAt(0) ?? 0, part.codePointAt(0) ?? 0]);
        else if (Array.isArray(part)) ranges.push([String(part[0]).codePointAt(0) ?? 0, String(part[1]).codePointAt(0) ?? 0]);
        else notes.add('Unicode property classes are not supported and were left out.');
      }
      return { k: 'class', ranges, inv: Boolean(node.inverted), ci: Boolean(node.ignoreCase), text: classText(ranges, Boolean(node.inverted)) };
    }
    case 'any':
      return { k: 'any' };
    default:
      throw new ToolError(`Unsupported grammar element: ${node.type}.`);
  }
}

const classText = (ranges: [number, number][], inv: boolean): string =>
  `[${inv ? '^' : ''}${ranges.map(([a, b]) => (a === b ? String.fromCodePoint(a) : `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`)).join('')}]`;

export async function parsePeggy(text: string): Promise<Grammar> {
  const peggy = (await import('peggy')) as unknown as {
    parser: { parse(text: string, options?: object): { rules: { name: string; expression: PeggyNode }[]; initializer?: unknown } };
    default?: unknown;
  };
  const parser = peggy.parser ?? (peggy.default as typeof peggy | undefined)?.parser;
  if (!parser) throw new ToolError('The Peggy grammar reader could not be loaded.');
  let ast: { rules: { name: string; expression: PeggyNode }[]; initializer?: unknown; topLevelInitializer?: unknown };
  try {
    ast = parser.parse(text, { grammarSource: 'grammar', reservedWords: [] });
  } catch (error) {
    const e = error as { message?: string; location?: { start?: { line: number; column: number } } };
    const at = e.location?.start ? ` (line ${e.location.start.line}, column ${e.location.start.column})` : '';
    throw new ToolError(`${e.message ?? String(error)}${at}`);
  }
  const notes = new Set<string>();
  if (ast.initializer || ast.topLevelInitializer) notes.add('Initializer code is not run.');
  const rules = new Map<string, G>();
  for (const rule of ast.rules) rules.set(rule.name, fromPeggy(rule.expression, notes));
  return { rules, order: ast.rules.map((r) => r.name), notes: [...notes] };
}

/* ---------- W3C EBNF and ANTLR ---------- */

function tokenize(text: string): string[] {
  const out: string[] = [];
  const re = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|~?\[(?:[^\]\\]|\\.)*\]|#x[0-9a-fA-F]+|::=|->|\.\.|[A-Za-z_][\w]*|\{[^{}]*\}\??|[()|*+?;:.,~=#\-!&]|./gy;
  let m: RegExpExecArray | null = re.exec(text);
  while (m) {
    const t = m[0];
    if (!/^\s+$|^\/\/|^\/\*/.test(t)) out.push(t);
    if (re.lastIndex >= text.length) break;
    m = re.exec(text);
  }
  return out;
}

const unescapeText = (body: string): string =>
  body.replace(/\\u\{?([0-9a-fA-F]+)\}?|\\(.)/g, (_, hex: string | undefined, c: string | undefined) =>
    hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : (({ n: '\n', r: '\r', t: '\t', f: '\f', b: '\b' } as Record<string, string>)[c ?? ''] ?? c ?? ''),
  );

function classFrom(token: string): G {
  const inv = token.startsWith('~') || token.startsWith('[^');
  const body = token.replace(/^~?\[\^?/, '').replace(/\]$/, '');
  const chars: number[] = [];
  const raw = unescapeText(body.replace(/#x([0-9a-fA-F]+)/g, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16))));
  for (const c of raw) chars.push(c.codePointAt(0) ?? 0);
  const ranges: [number, number][] = [];
  for (let i = 0; i < chars.length; i++) {
    const a = chars[i] ?? 0;
    if (chars[i + 1] === 45 && i + 2 < chars.length) {
      ranges.push([a, chars[i + 2] ?? a]);
      i += 2;
    } else ranges.push([a, a]);
  }
  return { k: 'class', ranges, inv, ci: false, text: token };
}

export function parseEbnfOrAntlr(text: string, flavour: 'ebnf' | 'antlr'): Grammar {
  const notes = new Set<string>();
  let source = text;
  if (flavour === 'antlr') {
    source = source
      .replace(/^\s*(lexer\s+|parser\s+)?grammar\s+\w+\s*;/m, '')
      .replace(/^\s*(options|tokens|channels)\s*\{[^}]*\}/gm, '')
      .replace(/^\s*@\w+(::\w+)?\s*\{[\s\S]*?\}\s*$/gm, '')
      .replace(/^\s*(import|mode)\s+[^;]*;/gm, '');
  }
  const tokens = tokenize(source);
  let p = 0;
  const rules = new Map<string, G>();
  const order: string[] = [];
  const skip = new Set<string>();
  const peek = (o = 0): string => tokens[p + o] ?? '';
  const endOfAlt = (): boolean => {
    const t = peek();
    if (t === '' || t === '|' || t === ')' || t === ';') return true;
    if (flavour === 'ebnf' && /^[A-Za-z_]\w*$/.test(t) && peek(1) === '::=') return true;
    if (flavour === 'antlr' && t === '->') return true;
    return false;
  };
  const primary = (): G => {
    const t = tokens[p++] ?? '';
    if (t === '(') {
      const inner = alt();
      if (tokens[p++] !== ')') throw new ToolError('A "(" is not closed.');
      return inner;
    }
    if (t.startsWith('"') || t.startsWith("'")) {
      const lit = { k: 'lit' as const, v: unescapeText(t.slice(1, -1)), ci: false };
      if (flavour === 'antlr' && peek() === '..') {
        p++;
        const end = unescapeText((tokens[p++] ?? "''").slice(1, -1));
        return { k: 'class', ranges: [[lit.v.codePointAt(0) ?? 0, end.codePointAt(0) ?? 0]], inv: false, ci: false, text: `${t}..'${end}'` };
      }
      return lit;
    }
    if (t.startsWith('[') || t.startsWith('~[')) return classFrom(t);
    if (t === '~') {
      const inner = primary();
      if (inner.k === 'class') return { ...inner, inv: !inner.inv };
      if (inner.k === 'lit') return { k: 'class', ranges: [[inner.v.codePointAt(0) ?? 0, inner.v.codePointAt(0) ?? 0]], inv: true, ci: false, text: `~${inner.v}` };
      return { k: 'seq', items: [{ k: 'not', e: inner }, { k: 'any' }] };
    }
    if (t.startsWith('#x')) {
      const code = Number.parseInt(t.slice(2), 16);
      return { k: 'lit', v: String.fromCodePoint(code), ci: false };
    }
    if (t === '.') return { k: 'any' };
    if (t === 'EOF') return { k: 'not', e: { k: 'any' } };
    if (t.startsWith('{')) {
      notes.add('Embedded actions and predicates were ignored.');
      return { k: 'seq', items: [] };
    }
    if (/^[A-Za-z_]\w*$/.test(t)) {
      if ((peek() === '=' || peek() === '+=') && flavour === 'antlr') {
        p++;
        return primary();
      }
      return { k: 'ref', name: t };
    }
    throw new ToolError(`Unexpected "${t}" in the grammar.`);
  };
  const postfix = (): G => {
    let g = primary();
    for (;;) {
      const t = peek();
      if (t === '*' || t === '+' || t === '?') {
        p++;
        const lazy = peek() === '?' && flavour === 'antlr';
        if (lazy) {
          p++;
          notes.add('Non-greedy ANTLR loops (*? and +?) are treated as greedy.');
        }
        g = { k: 'rep', min: t === '+' ? 1 : 0, max: t === '?' ? 1 : Number.POSITIVE_INFINITY, e: g };
      } else return g;
    }
  };
  const sequence = (): G => {
    const items: G[] = [];
    while (!endOfAlt()) {
      if (peek() === '#' && flavour === 'antlr') {
        p += 2;
        continue;
      }
      if (flavour === 'ebnf' && peek() === '-') {
        p++;
        const except = postfix();
        const last = items.pop();
        if (last) items.push({ k: 'seq', items: [{ k: 'not', e: except }, last] });
        continue;
      }
      items.push(postfix());
    }
    return items.length === 1 && items[0] ? items[0] : { k: 'seq', items };
  };
  function alt(): G {
    const items = [sequence()];
    while (peek() === '|') {
      p++;
      items.push(sequence());
    }
    return items.length === 1 && items[0] ? items[0] : { k: 'alt', items };
  }
  while (p < tokens.length) {
    if (peek() === 'fragment') p++;
    const name = tokens[p++] ?? '';
    if (!/^[A-Za-z_]\w*$/.test(name)) throw new ToolError(`Expected a rule name but found "${name}".`);
    const sep = tokens[p++];
    if (flavour === 'ebnf' ? sep !== '::=' : sep !== ':') throw new ToolError(`Rule ${name} should be followed by "${flavour === 'ebnf' ? '::=' : ':'}".`);
    const body = alt();
    if (flavour === 'antlr' && peek() === '->') {
      p++;
      const command = tokens[p++] ?? '';
      if (/skip|channel/.test(command)) skip.add(name);
      while (peek() && peek() !== ';') p++;
    }
    if (flavour === 'antlr') {
      if (tokens[p] !== ';') throw new ToolError(`Rule ${name} should end with ";".`);
      p++;
    }
    rules.set(name, body);
    order.push(name);
  }
  if (flavour === 'antlr' && skip.size) {
    // ANTLR's lexer drops skipped tokens; here the parser rules skip them before each token.
    const skipper: G = { k: 'rep', min: 0, max: Number.POSITIVE_INFINITY, e: { k: 'alt', items: [...skip].map((name) => ({ k: 'ref' as const, name })) } };
    const isToken = (g: G): boolean => g.k === 'lit' || (g.k === 'ref' && /^[A-Z]/.test(g.name) && !skip.has(g.name)) || (g.k === 'not' && g.e.k === 'any');
    const wrap = (g: G): G => {
      if (isToken(g)) return { k: 'seq', items: [skipper, g] };
      switch (g.k) {
        case 'seq':
        case 'alt':
          return { ...g, items: g.items.map(wrap) };
        case 'rep':
        case 'and':
        case 'not':
        case 'named':
          return { ...g, e: wrap(g.e) };
        default:
          return g;
      }
    };
    for (const name of order) if (/^[a-z]/.test(name)) rules.set(name, wrap(rules.get(name) ?? { k: 'seq', items: [] }));
    notes.add(`Tokens marked -> skip (${[...skip].join(', ')}) are skipped before each token in parser rules.`);
  }
  if (flavour === 'antlr') notes.add('ANTLR alternatives are tried in order (PEG semantics), so ambiguous grammars may parse differently from ANTLR.');
  return { rules, order, notes: [...notes] };
}

/* ---------- interpreter ---------- */

export interface ParseNode {
  readonly rule: string;
  readonly start: number;
  readonly end: number;
  readonly children: ParseNode[];
}

export interface ParseOutcome {
  readonly ok: boolean;
  readonly tree?: ParseNode;
  readonly end: number;
  readonly failAt: number;
  readonly expected: string[];
  readonly steps: number;
}

export function parseWith(grammar: Grammar, start: string, input: string, maxSteps = 2_000_000): ParseOutcome {
  if (!grammar.rules.has(start)) throw new ToolError(`There is no rule called ${start}.`);
  for (const [name, rule] of grammar.rules) checkRefs(rule, grammar, name);
  const memo = new Map<string, { end: number; nodes: ParseNode[] } | null>();
  const active = new Set<string>();
  let failAt = 0;
  const expected = new Set<string>();
  let silent = 0;
  let steps = 0;
  const expect = (pos: number, what: string): void => {
    if (silent > 0) return;
    if (pos > failAt) {
      failAt = pos;
      expected.clear();
    }
    if (pos === failAt) expected.add(what);
  };
  const lower = (c: string): string => c.toLowerCase();
  const match = (g: G, pos: number): { end: number; nodes: ParseNode[] } | null => {
    if (++steps > maxSteps) throw new ToolError(`Parsing stopped after ${maxSteps.toLocaleString('en')} steps.`);
    switch (g.k) {
      case 'lit': {
        const part = input.slice(pos, pos + g.v.length);
        if (part === g.v || (g.ci && lower(part) === lower(g.v))) return { end: pos + g.v.length, nodes: [] };
        expect(pos, JSON.stringify(g.v));
        return null;
      }
      case 'class': {
        const cp = input.codePointAt(pos);
        if (cp !== undefined) {
          const test = (c: number): boolean => g.ranges.some(([a, b]) => c >= a && c <= b);
          let hit = test(cp);
          if (!hit && g.ci) {
            const ch = String.fromCodePoint(cp);
            hit = test(ch.toLowerCase().codePointAt(0) ?? cp) || test(ch.toUpperCase().codePointAt(0) ?? cp);
          }
          if (hit !== g.inv) return { end: pos + (cp > 0xffff ? 2 : 1), nodes: [] };
        }
        expect(pos, g.text);
        return null;
      }
      case 'any':
        if (pos < input.length) return { end: pos + ((input.codePointAt(pos) ?? 0) > 0xffff ? 2 : 1), nodes: [] };
        expect(pos, 'any character');
        return null;
      case 'pred':
        return { end: pos, nodes: [] };
      case 'seq': {
        let at = pos;
        const nodes: ParseNode[] = [];
        for (const item of g.items) {
          const r = match(item, at);
          if (!r) return null;
          at = r.end;
          nodes.push(...r.nodes);
        }
        return { end: at, nodes };
      }
      case 'alt':
        for (const item of g.items) {
          const r = match(item, pos);
          if (r) return r;
        }
        return null;
      case 'rep': {
        let at = pos;
        let count = 0;
        const nodes: ParseNode[] = [];
        while (count < g.max) {
          const r = match(g.e, at);
          if (!r || (r.end === at && count >= g.min)) break;
          nodes.push(...r.nodes);
          count++;
          if (r.end === at) break;
          at = r.end;
        }
        return count >= g.min ? { end: at, nodes } : null;
      }
      case 'and':
      case 'not': {
        silent++;
        const r = match(g.e, pos);
        silent--;
        if (g.k === 'and' ? r : !r) return { end: pos, nodes: [] };
        expect(pos, g.k === 'not' ? 'something else' : 'lookahead');
        return null;
      }
      case 'named': {
        silent++;
        const r = match(g.e, pos);
        silent--;
        if (!r) expect(pos, g.name);
        return r;
      }
      case 'ref': {
        const key = `${g.name}@${pos}`;
        if (memo.has(key)) return memo.get(key) ?? null;
        if (active.has(key)) throw new ToolError(`Rule ${g.name} is left-recursive (it calls itself without consuming input). PEG needs it rewritten with repetition.`);
        active.add(key);
        const body = grammar.rules.get(g.name);
        const r = body ? match(body, pos) : null;
        active.delete(key);
        const result = r ? { end: r.end, nodes: [{ rule: g.name, start: pos, end: r.end, children: r.nodes }] } : null;
        memo.set(key, result);
        return result;
      }
    }
  };
  const r = match({ k: 'ref', name: start }, 0);
  const ok = Boolean(r && r.end === input.length);
  if (r && r.end < input.length) expect(r.end, 'end of input');
  return { ok, ...(r?.nodes[0] ? { tree: r.nodes[0] } : {}), end: r?.end ?? 0, failAt, expected: [...expected], steps };
}

function checkRefs(g: G, grammar: Grammar, rule: string): void {
  switch (g.k) {
    case 'ref':
      if (!grammar.rules.has(g.name)) throw new ToolError(`Rule ${rule} refers to ${g.name}, which is not defined.`);
      return;
    case 'seq':
    case 'alt':
      for (const item of g.items) checkRefs(item, grammar, rule);
      return;
    case 'rep':
    case 'and':
    case 'not':
    case 'named':
      checkRefs(g.e, grammar, rule);
      return;
    default:
      return;
  }
}

export function toRail(g: G): Rail {
  switch (g.k) {
    case 'lit':
      return { t: 'term', text: g.v, kind: 'literal' };
    case 'class':
      return { t: 'term', text: g.text, kind: 'class' };
    case 'any':
      return { t: 'term', text: 'any character', kind: 'class' };
    case 'pred':
      return { t: 'term', text: 'predicate', kind: 'assert' };
    case 'ref':
      return { t: 'ref', name: g.name };
    case 'seq':
      return { t: 'seq', items: g.items.map(toRail) };
    case 'alt':
      return { t: 'choice', items: g.items.map(toRail) };
    case 'rep':
      if (g.min === 0 && g.max === 1) return { t: 'opt', item: toRail(g.e) };
      if (g.min === 0) return { t: 'opt', item: { t: 'loop', item: toRail(g.e), note: Number.isFinite(g.max) ? `up to ${g.max}` : '' } };
      return { t: 'loop', item: toRail(g.e), note: g.min > 1 || Number.isFinite(g.max) ? `${g.min}–${Number.isFinite(g.max) ? g.max : '∞'} times` : '' };
    case 'and':
      return { t: 'frame', item: toRail(g.e), title: 'followed by' };
    case 'not':
      return { t: 'frame', item: toRail(g.e), title: 'not followed by' };
    case 'named':
      return { t: 'frame', item: toRail(g.e), title: g.name };
  }
}

export function lineCol(text: string, offset: number): string {
  const before = text.slice(0, offset);
  const line = (before.match(/\n/g) ?? []).length + 1;
  return `line ${line}, column ${offset - before.lastIndexOf('\n')}`;
}
