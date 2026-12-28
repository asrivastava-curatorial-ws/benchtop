/**
 * Lines up what was written with what was heard. From that come the time of every paragraph (for
 * read-along books) and the list of words that were left out, added, said twice or misread.
 */
import type { Block } from './model';

export interface Token {
  /** As compared: lower case, no accents marks that differ in typing, no punctuation. */
  norm: string;
  /** Where it stands in the text. */
  start: number;
  end: number;
}

export function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*/gu)) out.push({ norm: plain(m[0]), start: m.index, end: m.index + m[0].length });
  return out;
}
const plain = (w: string): string =>
  w
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['’\u200c\u200d]/g, '')
    // Digits of any script read the same.
    .replace(/\p{Nd}/gu, (d) => {
      const code = d.codePointAt(0) as number;
      let zero = code;
      while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1)) && code - zero < 9) zero--;
      return String(code - zero);
    });

/* ----------------------------------------------------------- numbers and sounds -- */

const SMALL: Record<string, number> = {
  zero: 0,
  oh: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  twelfth: 12,
  twentieth: 20,
};
const BIG: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 1e5, million: 1e6, crore: 1e7, billion: 1e9 };

/** The number a few English words or digits say, or null: "nineteen forty seven" and "1947" are the same. */
export function numberSaid(list: readonly string[]): number | null {
  if (!list.length) return null;
  let total = 0;
  let part = 0;
  let any = false;
  for (const [i, w] of list.entries()) {
    if (w === 'and') continue;
    // "A hundred and nine" is one hundred and nine.
    if (w === 'a' && BIG[list[i + 1]] !== undefined) continue;
    const digits = /^(\d+)(?:st|nd|rd|th|s)?$/.exec(w);
    const v = digits ? Number(digits[1]) : (SMALL[w.replace(/s$/, '')] ?? SMALL[w]);
    if (v !== undefined) {
      // "nineteen forty seven": two pairs of a year.
      if (part >= 10 && part < 100 && (v >= 10 || v === 0) && part % 10 !== 0 ? true : part >= 10 && part < 100 && v >= 10) part = part * 100 + v;
      else part += v;
      any = true;
      continue;
    }
    const big = BIG[w];
    if (big === undefined) return null;
    any = true;
    if (big === 100) part = Math.max(1, part) * 100;
    else {
      total += Math.max(1, part) * big;
      part = 0;
    }
  }
  return any ? total + part : null;
}

/** How an English word sounds, roughly: words that sound the same get the same key. */
export function soundKey(word: string): string {
  if (!/^[a-z]+$/.test(word)) return word;
  return word
    .replace(/^(?:kn|gn|pn|wr|ps)/, (m) => m[1])
    .replace(/^x/, 's')
    .replace(/^wh/, 'w')
    .replace(/mb$/, 'm')
    .replace(/(?:tch|sch|ch)/g, 'C')
    .replace(/(?:tio|sio|cio|cia|sh)/g, 'S')
    .replace(/ph/g, 'f')
    .replace(/(?:igh|eigh)/g, 'y')
    .replace(/th/g, 'T')
    .replace(/dg/g, 'j')
    .replace(/g(?=[eiy])/g, 'j')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/(?:ck|c|q|k)/g, 'k')
    .replace(/gh/g, '')
    .replace(/z/g, 's')
    .replace(/(.)\1+/g, '$1')
    .replace(/(?!^)[aeiouyhw]/g, '')
    .replace(/^[aeiouy]+/, 'a');
}

const joinOf = (list: readonly string[]) => list.join('');

/** Whether two short stretches are the same speech written differently. */
export function sameSpeech(a: readonly string[], b: readonly string[]): boolean {
  if (!a.length || !b.length) return false;
  const x = joinOf(a);
  const y = joinOf(b);
  if (x === y) return true;
  const n = numberSaid(a);
  if (n !== null && n === numberSaid(b)) return true;
  if (a.length > 4 || b.length > 4) return false;
  const p = a.map(soundKey).join('');
  if (/[^a-z]/i.test(x + y) || p.length < 2) return near(x, y) >= 0.86;
  return p === b.map(soundKey).join('') && near(x, y) >= 0.45;
}

/** 1 for equal words, 0 for words with nothing in common (edit distance over length). */
export function near(a: string, b: string): number {
  if (a === b) return 1;
  const n = a.length;
  const m = b.length;
  if (!n || !m || Math.abs(n - m) > Math.max(n, m) * 0.6) return 0;
  let row = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const next = [i];
    for (let j = 1; j <= m; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return 1 - row[m] / Math.max(n, m);
}

/* ---------------------------------------------------------------- lining up -- */

/** For every written word, the heard word it was matched with, or -1. */
export function lineUp(written: readonly string[], heard: readonly string[]): Int32Array {
  const out = new Int32Array(written.length).fill(-1);
  const pairs = anchors(written, heard);
  let a = 0;
  let b = 0;
  for (const [i, j] of [...pairs, [written.length, heard.length] as const]) {
    fill(written, heard, a, i, b, j, out);
    if (i < written.length) out[i] = j;
    a = i + 1;
    b = j + 1;
  }
  return out;
}

/** Words inside runs of four that stand only once in both texts: safe places to split the work at. */
function anchors(a: readonly string[], b: readonly string[]): [number, number][] {
  const N = 4;
  if (a.length < 40 || b.length < 40) return [];
  const index = (x: readonly string[]) => {
    const map = new Map<string, number>();
    for (let i = 0; i + N <= x.length; i++) {
      const key = x.slice(i, i + N).join(' ');
      map.set(key, map.has(key) ? -1 : i);
    }
    return map;
  };
  const q = index(b);
  const pairs: [number, number][] = [];
  for (const [key, i] of index(a)) {
    const j = q.get(key);
    if (i >= 0 && j !== undefined && j >= 0) pairs.push([i, j]);
  }
  pairs.sort((x, y) => x[0] - y[0]);
  // The longest list of pairs that goes forward in both.
  const tails: number[] = [];
  const before = new Int32Array(pairs.length).fill(-1);
  pairs.forEach(([, j], k) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]][1] < j) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) before[k] = tails[lo - 1];
    tails[lo] = k;
  });
  const out: [number, number][] = [];
  for (let k = tails[tails.length - 1] ?? -1; k >= 0; k = before[k]) out.push(pairs[k]);
  return out.reverse();
}

/** Best match of one stretch, by the usual table. Very long stretches without anchors are compared only near the diagonal. */
function fill(a: readonly string[], b: readonly string[], a0: number, a1: number, b0: number, b1: number, out: Int32Array): void {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n <= 0 || m <= 0) return;
  const band = n * m > 4_000_000 ? Math.max(300, Math.abs(n - m) + 200) : Math.max(n, m) + 1;
  const width = m + 1;
  const cost = new Float32Array((n + 1) * width).fill(1e9);
  const from = new Uint8Array((n + 1) * width);
  for (let j = 0; j <= m; j++) {
    cost[j] = j * 0.7;
    from[j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    const mid = Math.round((i * m) / n);
    cost[i * width] = i * 0.7;
    from[i * width] = 1;
    for (let j = Math.max(1, mid - band); j <= Math.min(m, mid + band); j++) {
      const w = a[a0 + i - 1];
      const h = b[b0 + j - 1];
      const alike = w === h ? 1 : near(w, h);
      // Unlike words stand for each other only a little more gladly than one missing and one extra.
      const swap = cost[(i - 1) * width + j - 1] + (alike === 1 ? 0 : alike > 0.55 || soundKey(w) === soundKey(h) ? 0.35 + (1 - alike) * 0.5 : 1.3);
      const drop = cost[(i - 1) * width + j] + 0.7;
      const extra = cost[i * width + j - 1] + 0.7;
      const best = Math.min(swap, drop, extra);
      cost[i * width + j] = best;
      from[i * width + j] = best === swap ? 0 : best === drop ? 1 : 2;
    }
  }
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const step = from[i * width + j];
    if (step === 0) {
      out[a0 + i - 1] = b0 + j - 1;
      i--;
      j--;
    } else if (step === 1) i--;
    else j--;
  }
}

/* ---------------------------------------------------------------- comparing -- */

export interface Heard {
  text: string;
  /** Frames on the timeline. */
  from: number;
  to: number;
  sure: number;
}

export interface Issue {
  kind: 'missing' | 'extra' | 'different' | 'twice';
  /** The words of the script, and what was heard. */
  written: string;
  heard: string;
  block: string | null;
  /** Characters of the block that are meant. */
  start: number;
  end: number;
  from: number;
  to: number;
}

export interface Proof {
  issues: Issue[];
  /** When each block is read: frames, or null when it was not heard. */
  times: Record<string, { from: number; to: number } | null>;
  /** When each word of each block is read. */
  words: Record<string, { start: number; end: number; from: number; to: number }[]>;
  /** Share of the script that was heard as written. */
  match: number;
}

export function compare(blocks: readonly Block[], heard: readonly Heard[]): Proof {
  const list: { block: Block; token: Token }[] = [];
  for (const block of blocks) if (block.kind !== 'note') for (const token of tokens(block.text)) list.push({ block, token });
  // A heard "word" can hold several (e-mail, 3:30); each keeps its share of the time.
  const said: { norm: string; from: number; to: number; text: string }[] = [];
  for (const h of heard) {
    const parts = tokens(h.text);
    const size = parts.reduce((n, p) => n + p.end - p.start, 0) || 1;
    let at = h.from;
    for (const p of parts) {
      const to = at + ((h.to - h.from) * (p.end - p.start)) / size;
      said.push({ norm: p.norm, from: Math.round(at), to: Math.round(to), text: h.text.slice(p.start, p.end) });
      at = to;
    }
  }
  const a = list.map((l) => l.token.norm);
  const b = said.map((s) => s.norm);
  const match = lineUp(a, b);

  const issues: Issue[] = [];
  let good = 0;
  let i = 0;
  let j = 0;
  const flush = (i1: number, j1: number) => {
    // Words that repeat the ones just heard are a restart, whatever else is wrong here.
    if (i1 > i)
      for (let n = Math.min(j1 - j, j); n > 0; n--) {
        if (!same(b.slice(j, j + n), b.slice(j - n, j))) continue;
        const stop = j1;
        gap(i, j + n);
        j += n;
        gap(i1, stop);
        return;
      }
    gap(i1, j1);
  };
  const gap = (i1: number, j1: number) => {
    const w = list.slice(i, i1);
    const h = said.slice(j, j1);
    const wn = w.map((x) => x.token.norm);
    const hn = h.map((x) => x.norm);
    if (!w.length && !h.length) return;
    if (w.length && h.length && sameSpeech(wn, hn)) {
      good += w.length;
      return;
    }
    const heardText = h.map((x) => x.text).join(' ');
    const at = h.length ? { from: h[0].from, to: h[h.length - 1].to } : { from: said[j - 1]?.to ?? 0, to: said[j]?.from ?? said[j - 1]?.to ?? 0 };
    if (!w.length) {
      // Extra words that repeat what stands just before or after are a second take left in.
      const next = b.slice(j1, j1 + h.length);
      const last = b.slice(Math.max(0, j - h.length), j);
      const twice = same(hn, next) || same(hn, last) || (h.length > 2 && (starts(hn, b.slice(j1)) || starts(hn, last)));
      const home = list[Math.min(i, list.length - 1)];
      issues.push({ kind: twice ? 'twice' : 'extra', written: '', heard: heardText, block: home?.block.id ?? null, start: home?.token.start ?? 0, end: home?.token.start ?? 0, ...at });
      return;
    }
    // One issue per block, so each can be shown in its paragraph.
    let k = 0;
    while (k < w.length) {
      let e = k + 1;
      while (e < w.length && w[e].block === w[k].block) e++;
      const part = w.slice(k, e);
      issues.push({
        kind: h.length ? 'different' : 'missing',
        written: part[0].block.text.slice(part[0].token.start, part[part.length - 1].token.end),
        heard: k === 0 ? heardText : '',
        block: part[0].block.id,
        start: part[0].token.start,
        end: part[part.length - 1].token.end,
        ...at,
      });
      k = e;
    }
  };
  for (let k = 0; k < list.length; k++) {
    const m = match[k];
    if (m < 0 || a[k] !== b[m]) continue;
    flush(k, m);
    good++;
    i = k + 1;
    j = m + 1;
  }
  flush(list.length, said.length);

  const times: Proof['times'] = {};
  const words: Proof['words'] = {};
  list.forEach(({ block, token }, k) => {
    const m = match[k];
    if (!(block.id in times)) times[block.id] = null;
    words[block.id] ??= [];
    if (m < 0) return;
    const s = said[m];
    const t = times[block.id];
    times[block.id] = t ? { from: Math.min(t.from, s.from), to: Math.max(t.to, s.to) } : { from: s.from, to: s.to };
    words[block.id].push({ start: token.start, end: token.end, from: s.from, to: s.to });
  });
  return { issues, times, words, match: list.length ? good / list.length : 1 };
}
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((w, i) => w === b[i]);
const starts = (a: readonly string[], b: readonly string[]) => a.length > 0 && a.filter((w, i) => w === b[i]).length >= a.length * 0.75;

/** Times for blocks that were not heard: shared out between the neighbours that were. */
export function fillTimes(blocks: readonly Block[], times: Proof['times'], end: number): { id: string; from: number; to: number }[] {
  const read = blocks.filter((b) => b.kind !== 'note');
  const out = read.map((b) => ({ id: b.id, size: Math.max(1, b.text.length), t: times[b.id] ?? null }));
  const result: { id: string; from: number; to: number }[] = [];
  let i = 0;
  while (i < out.length) {
    const t = out[i].t;
    if (t) {
      const last = result[result.length - 1];
      const from = Math.max(t.from, last?.to ?? 0);
      result.push({ id: out[i].id, from, to: Math.max(from + 1, t.to) });
      i++;
      continue;
    }
    let k = i;
    while (k < out.length && !out[k].t) k++;
    const from = result[result.length - 1]?.to ?? 0;
    const to = Math.max(from, out[k]?.t?.from ?? end);
    const size = out.slice(i, k).reduce((n, x) => n + x.size, 0);
    let at = from;
    for (let x = i; x < k; x++) {
      const step = ((to - from) * out[x].size) / size;
      result.push({ id: out[x].id, from: Math.round(at), to: Math.round(at + step) });
      at += step;
    }
    i = k;
  }
  // Each runs on to the start of the next, so a reading app never falls silent between two.
  return result.map((r, n) => ({ ...r, to: n + 1 < result.length ? Math.max(r.to, result[n + 1].from) : Math.max(r.to, Math.min(end, r.to + 22050)) }));
}
