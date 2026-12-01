/**
 * Finite automata: NFAs with ε-moves, Thompson construction from regular
 * expressions, subset construction, minimisation and state elimination.
 */
import { ToolError } from './errors';

export const EPSILON = 'ε';

export interface Automaton {
  readonly states: string[];
  readonly alphabet: string[];
  readonly start: string;
  readonly accept: Set<string>;
  /** state → symbol (or ε) → next states */
  readonly delta: Map<string, Map<string, Set<string>>>;
}

const add = (delta: Automaton['delta'], from: string, symbol: string, to: string): void => {
  let row = delta.get(from);
  if (!row) {
    row = new Map();
    delta.set(from, row);
  }
  let set = row.get(symbol);
  if (!set) {
    set = new Set();
    row.set(symbol, set);
  }
  set.add(to);
};

/** "start: q0", "accept: q2 q3", then "q0 a -> q1" lines (ε, eps or _ for empty moves; "a,b" for several symbols). */
export function parseAutomaton(text: string): Automaton {
  let start = '';
  const accept = new Set<string>();
  const delta: Automaton['delta'] = new Map();
  const states: string[] = [];
  const alphabet = new Set<string>();
  const note = (s: string): void => {
    if (!states.includes(s)) states.push(s);
  };
  text.split('\n').forEach((raw, index) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const meta = /^(start|initial|accept|accepting|final)\s*[:=]\s*(.+)$/i.exec(line);
    if (meta?.[1] && meta[2]) {
      const names = meta[2].split(/[\s,]+/).filter(Boolean);
      if (/^(start|initial)$/i.test(meta[1])) {
        start = names[0] ?? '';
        note(start);
      } else
        for (const n of names) {
          accept.add(n);
          note(n);
        }
      return;
    }
    const m = /^(\S+)\s+(\S+)\s*(?:->|→)\s*(.+)$/.exec(line) ?? /^(\S+)\s*--\s*(\S+)\s*-->\s*(.+)$/.exec(line);
    if (!m?.[1] || !m[2] || !m[3]) throw new ToolError(`Line ${index + 1}: write transitions as "from symbol -> to", for example "q0 a -> q1".`);
    note(m[1]);
    for (const target of m[3].split(/[\s,]+/).filter(Boolean)) {
      note(target);
      for (const symbolRaw of m[2].split(',')) {
        const symbol = /^(ε|eps|epsilon|_|λ)$/i.test(symbolRaw) ? EPSILON : symbolRaw;
        if (symbol !== EPSILON) alphabet.add(symbol);
        add(delta, m[1], symbol, target);
      }
    }
  });
  if (!start) start = states[0] ?? '';
  if (!start) throw new ToolError('The automaton has no states.');
  return { states, alphabet: [...alphabet].sort(), start, accept, delta };
}

export function isDeterministic(a: Automaton): boolean {
  for (const row of a.delta.values()) {
    if (row.has(EPSILON)) return false;
    for (const set of row.values()) if (set.size > 1) return false;
  }
  return true;
}

export function closure(a: Automaton, states: Iterable<string>): Set<string> {
  const out = new Set(states);
  const stack = [...out];
  while (stack.length) {
    const s = stack.pop() ?? '';
    for (const t of a.delta.get(s)?.get(EPSILON) ?? []) {
      if (!out.has(t)) {
        out.add(t);
        stack.push(t);
      }
    }
  }
  return out;
}

export function step(a: Automaton, states: Set<string>, symbol: string): Set<string> {
  const next = new Set<string>();
  for (const s of states) for (const t of a.delta.get(s)?.get(symbol) ?? []) next.add(t);
  return closure(a, next);
}

export interface RunTrace {
  readonly accepted: boolean;
  readonly path: { symbol: string; states: string[] }[];
}

export function runAutomaton(a: Automaton, word: string[]): RunTrace {
  let current = closure(a, [a.start]);
  const path = [{ symbol: '', states: [...current].sort() }];
  for (const symbol of word) {
    current = step(a, current, symbol);
    path.push({ symbol, states: [...current].sort() });
    if (current.size === 0) break;
  }
  return { accepted: path.length === word.length + 1 && [...current].some((s) => a.accept.has(s)), path };
}

/** Subset construction; set names read like {q0,q1}.  `complete` adds a dead state. */
export function toDfa(a: Automaton, complete = false): Automaton {
  const name = (set: Set<string>): string => (set.size ? `{${[...set].sort().join(',')}}` : '∅');
  const first = closure(a, [a.start]);
  const delta: Automaton['delta'] = new Map();
  const states = [name(first)];
  const accept = new Set<string>();
  const queue = [first];
  const seen = new Map([[name(first), first]]);
  while (queue.length) {
    const set = queue.shift() ?? new Set<string>();
    const from = name(set);
    if ([...set].some((s) => a.accept.has(s))) accept.add(from);
    for (const symbol of a.alphabet) {
      const next = step(a, set, symbol);
      if (next.size === 0 && !complete) continue;
      const to = name(next);
      add(delta, from, symbol, to);
      if (!seen.has(to)) {
        seen.set(to, next);
        states.push(to);
        queue.push(next);
      }
    }
    if (states.length > 2000) throw new ToolError('The DFA would have more than 2000 states.');
  }
  return { states, alphabet: a.alphabet, start: name(first), accept, delta };
}

/** Moore's partition refinement on a complete DFA; unreachable states are dropped first. */
export function minimise(input: Automaton): Automaton {
  const dfa = isDeterministic(input) ? complete(input) : toDfa(input, true);
  const reachable = new Set([dfa.start]);
  const stack = [dfa.start];
  while (stack.length) {
    const s = stack.pop() ?? '';
    for (const set of dfa.delta.get(s)?.values() ?? [])
      for (const t of set)
        if (!reachable.has(t)) {
          reachable.add(t);
          stack.push(t);
        }
  }
  const states = dfa.states.filter((s) => reachable.has(s));
  const target = (s: string, symbol: string): string => [...(dfa.delta.get(s)?.get(symbol) ?? [])][0] ?? '';
  let block = new Map(states.map((s) => [s, dfa.accept.has(s) ? 1 : 0]));
  for (;;) {
    const signature = new Map<string, string>();
    for (const s of states) signature.set(s, JSON.stringify([block.get(s), ...dfa.alphabet.map((symbol) => block.get(target(s, symbol)) ?? -1)]));
    const ids = new Map<string, number>();
    const next = new Map<string, number>();
    for (const s of states) {
      const sig = signature.get(s) ?? '';
      if (!ids.has(sig)) ids.set(sig, ids.size);
      next.set(s, ids.get(sig) ?? 0);
    }
    const before = new Set(block.values()).size;
    block = next;
    if (new Set(next.values()).size === before) break;
  }
  const groups = new Map<number, string[]>();
  for (const s of states) groups.set(block.get(s) ?? 0, [...(groups.get(block.get(s) ?? 0) ?? []), s]);
  const label = (n: number): string => `S${n}`;
  const order = [block.get(dfa.start) ?? 0, ...[...groups.keys()].filter((g) => g !== block.get(dfa.start))];
  const rename = new Map(order.map((g, i) => [g, label(i)]));
  const delta: Automaton['delta'] = new Map();
  const accept = new Set<string>();
  for (const [g, members] of groups) {
    const rep = members[0] ?? '';
    const from = rename.get(g) ?? '';
    if (dfa.accept.has(rep)) accept.add(from);
    for (const symbol of dfa.alphabet) {
      const t = target(rep, symbol);
      if (t) add(delta, from, symbol, rename.get(block.get(t) ?? 0) ?? '');
    }
  }
  return { states: order.map((g) => rename.get(g) ?? ''), alphabet: dfa.alphabet, start: rename.get(block.get(dfa.start) ?? 0) ?? '', accept, delta };
}

function complete(a: Automaton): Automaton {
  const delta: Automaton['delta'] = new Map([...a.delta].map(([s, row]) => [s, new Map([...row].map(([k, v]) => [k, new Set(v)]))]));
  let needsDead = false;
  for (const s of a.states)
    for (const symbol of a.alphabet)
      if (!delta.get(s)?.get(symbol)?.size) {
        add(delta, s, symbol, '∅');
        needsDead = true;
      }
  if (!needsDead) return { ...a, delta };
  for (const symbol of a.alphabet) add(delta, '∅', symbol, '∅');
  return { ...a, states: [...a.states, '∅'], delta };
}

/* ---------- regular expressions ---------- */

type Re = { k: 'sym'; s: string } | { k: 'eps' } | { k: 'cat'; a: Re; b: Re } | { k: 'alt'; a: Re; b: Re } | { k: 'star'; a: Re };

export function parseRe(text: string, plusIsUnion: boolean): Re {
  const src = text.replace(/\s+/g, '');
  let i = 0;
  const atom = (): Re => {
    const c = src.charAt(i);
    if (c === '(') {
      i++;
      if (src.charAt(i) === ')') {
        i++;
        return { k: 'eps' };
      }
      const inner = alt();
      if (src.charAt(i) !== ')') throw new ToolError(`A "(" is not closed (at ${i + 1}).`);
      i++;
      return inner;
    }
    if (c === 'ε' || c === 'λ') {
      i++;
      return { k: 'eps' };
    }
    if (c === '\\') {
      i += 2;
      return { k: 'sym', s: src.charAt(i - 1) };
    }
    if (!c || '|)*+?'.includes(c)) throw new ToolError(`Unexpected "${c || 'end'}" at ${i + 1}.`);
    i++;
    return { k: 'sym', s: c };
  };
  const postfix = (): Re => {
    let r = atom();
    for (;;) {
      const c = src.charAt(i);
      if (c === '*') r = { k: 'star', a: r };
      else if (c === '+' && !plusIsUnion) r = { k: 'cat', a: r, b: { k: 'star', a: r } };
      else if (c === '?') r = { k: 'alt', a: r, b: { k: 'eps' } };
      else return r;
      i++;
    }
  };
  const cat = (): Re => {
    let r = postfix();
    while (i < src.length && !'|)'.includes(src.charAt(i)) && !(plusIsUnion && src.charAt(i) === '+')) r = { k: 'cat', a: r, b: postfix() };
    return r;
  };
  function alt(): Re {
    let r = cat();
    while (src.charAt(i) === '|' || (plusIsUnion && src.charAt(i) === '+')) {
      i++;
      r = { k: 'alt', a: r, b: cat() };
    }
    return r;
  }
  if (!src) return { k: 'eps' };
  const r = alt();
  if (i < src.length) throw new ToolError(`Unexpected "${src.charAt(i)}" at ${i + 1}.`);
  return r;
}

/** Thompson's construction. */
export function fromRegex(text: string, plusIsUnion = false): Automaton {
  const re = parseRe(text, plusIsUnion);
  const delta: Automaton['delta'] = new Map();
  const alphabet = new Set<string>();
  let n = 0;
  const fresh = (): string => `q${n++}`;
  const build = (r: Re): [string, string] => {
    const s = fresh();
    const f = fresh();
    switch (r.k) {
      case 'sym':
        alphabet.add(r.s);
        add(delta, s, r.s, f);
        break;
      case 'eps':
        add(delta, s, EPSILON, f);
        break;
      case 'cat': {
        const [as, af] = build(r.a);
        const [bs, bf] = build(r.b);
        add(delta, s, EPSILON, as);
        add(delta, af, EPSILON, bs);
        add(delta, bf, EPSILON, f);
        break;
      }
      case 'alt': {
        const [as, af] = build(r.a);
        const [bs, bf] = build(r.b);
        add(delta, s, EPSILON, as);
        add(delta, s, EPSILON, bs);
        add(delta, af, EPSILON, f);
        add(delta, bf, EPSILON, f);
        break;
      }
      case 'star': {
        const [as, af] = build(r.a);
        add(delta, s, EPSILON, as);
        add(delta, s, EPSILON, f);
        add(delta, af, EPSILON, as);
        add(delta, af, EPSILON, f);
        break;
      }
    }
    return [s, f];
  };
  const [start, end] = build(re);
  const states = Array.from({ length: n }, (_, i) => `q${i}`);
  return { states, alphabet: [...alphabet].sort(), start, accept: new Set([end]), delta };
}

/** State elimination: a regular expression for the language (| for union). */
export function toRegex(a: Automaton): string {
  const S = '__start';
  const F = '__final';
  const edges = new Map<string, Map<string, string>>();
  const put = (from: string, to: string, label: string): void => {
    const row = edges.get(from) ?? new Map<string, string>();
    const old = row.get(to);
    row.set(to, old === undefined ? label : old === label ? old : `${old}|${label}`);
    edges.set(from, row);
  };
  for (const [from, row] of a.delta) for (const [symbol, targets] of row) for (const to of targets) put(from, to, symbol === EPSILON ? 'ε' : symbol);
  put(S, a.start, 'ε');
  for (const f of a.accept) put(f, F, 'ε');
  const wrap = (r: string): string => (r.length <= 1 || (/^\(.*\)$/.test(r) && balanced(r.slice(1, -1))) ? r : `(${r})`);
  const cat = (x: string, y: string): string => (x === 'ε' ? y : y === 'ε' ? x : `${x.includes('|') && !/^\(.*\)$/.test(x) ? `(${x})` : x}${y.includes('|') && !/^\(.*\)$/.test(y) ? `(${y})` : y}`);
  for (const q of a.states) {
    const loop = edges.get(q)?.get(q);
    const ins = [...edges].filter(([from, row]) => from !== q && row.has(q)).map(([from, row]) => [from, row.get(q) ?? ''] as const);
    const outs = [...(edges.get(q) ?? new Map<string, string>())].filter(([to]) => to !== q);
    for (const [from, inLabel] of ins) {
      for (const [to, outLabel] of outs) {
        const middle = loop ? `${wrap(loop)}*` : 'ε';
        put(from, to, cat(cat(inLabel, middle), outLabel));
      }
      edges.get(from)?.delete(q);
    }
    edges.delete(q);
  }
  return edges.get(S)?.get(F) ?? '∅';
}

function balanced(text: string): boolean {
  let depth = 0;
  for (const c of text) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (depth < 0) return false;
  }
  return depth === 0;
}

export function transitionTable(a: Automaton): string {
  const symbols = [...a.alphabet, ...([...a.delta.values()].some((row) => row.has(EPSILON)) ? [EPSILON] : [])];
  const cell = (s: string, symbol: string): string => {
    const set = a.delta.get(s)?.get(symbol);
    return set?.size ? [...set].sort().join(',') : '—';
  };
  const rows = a.states.map((s) => [`${s === a.start ? '→' : ' '}${a.accept.has(s) ? '*' : ' '}${s}`, ...symbols.map((symbol) => cell(s, symbol))]);
  const header = ['state', ...symbols];
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (cells: string[]): string => cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ');
  return [line(header), line(widths.map((w) => '─'.repeat(w))), ...rows.map(line)].join('\n');
}

export function toText(a: Automaton): string {
  const lines = [`start: ${a.start}`, `accept: ${[...a.accept].join(' ')}`];
  for (const [from, row] of a.delta) for (const [symbol, targets] of row) lines.push(`${from} ${symbol} -> ${[...targets].join(' ')}`);
  return lines.join('\n');
}
