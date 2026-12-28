/** What people answered: as a table, in numbers and charts, and compared with each other. */
import { answers as answered, type Form, kindInfo, newId, type Question } from './model';

export interface AnswerFile {
  readonly field: string;
  readonly name: string;
  readonly type: string;
  /** A data address; or where the server keeps it. */
  readonly data: string;
}
export interface Answer {
  readonly id: string;
  /** Milliseconds since 1970. */
  readonly at: number;
  readonly source: 'server' | 'file' | 'paper' | 'typed';
  readonly data: Readonly<Record<string, unknown>>;
  readonly files: readonly AnswerFile[];
  readonly lang: string;
  readonly seconds: number;
  readonly score: number | null;
}
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v === undefined || v === null || v === '' ? [] : [String(v)]);
const pairs = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** An entry as the server or a device kept it. */
export function answerFrom(entry: { token?: string; id?: string; at?: number; received?: number; data: Record<string, unknown>; files?: readonly AnswerFile[] }, source: Answer['source']): Answer {
  const { _, ...data } = entry.data;
  const more = pairs(_);
  return {
    id: String(entry.token || entry.id || newId() + newId()),
    at: Number(entry.at ?? entry.received ?? Date.now()),
    source,
    data,
    files: entry.files ?? [],
    lang: String(more.lang ?? ''),
    seconds: Number(more.seconds) || 0,
    score: more.score === undefined ? null : Number(more.score),
  };
}
export const nameOf = (q: Question): string => q.name.trim() || q.title.trim() || kindInfo(q.kind).name;
export function choiceText(q: Question, id: string): string {
  if (q.kind === 'yesno') return id === 'yes' ? 'Yes' : id === 'no' ? 'No' : id;
  if (id.startsWith('other:')) return id.slice(6).trim() || 'Other';
  return q.choices.find((c) => c.id === id)?.text ?? id;
}
/** An answer in words. */
export function said(q: Question, v: unknown): string {
  if (q.kind === 'grid') {
    const g = pairs(v);
    return q.rows
      .filter((r) => listOf(g[r.id]).length)
      .map(
        (r) =>
          `${r.text}: ${listOf(g[r.id])
            .map((x) => choiceText(q, x))
            .join(', ')}`,
      )
      .join('; ');
  }
  if (q.kind === 'agree') return v === 'yes' ? 'Yes' : '';
  const list = listOf(v);
  if (['one', 'many', 'order', 'yesno'].includes(q.kind)) return list.map((x) => choiceText(q, x)).join(q.kind === 'order' ? ' > ' : ', ');
  return list.join(', ');
}

export interface Column {
  readonly name: string;
  readonly q: Question;
  readonly row: string;
  /** One choice of several, as a column of ones and zeros. */
  readonly choice: string;
}
/** Columns of the table; with `apart` each of several choices has its own. */
export function columnsOf(f: Form, apart: boolean): Column[] {
  return f.items.filter(answered).flatMap((q): Column[] => {
    const own = { name: nameOf(q), q, row: '', choice: '' };
    if (q.kind === 'grid') return q.rows.map((r) => ({ ...own, name: `${nameOf(q)}: ${r.text}`, row: r.id }));
    if (q.kind === 'many' && apart)
      return [...q.choices.map((c) => ({ ...own, name: `${nameOf(q)}: ${c.text}`, choice: c.id })), ...(q.other ? [{ ...own, name: `${nameOf(q)}: Other`, choice: 'other:' }] : [])];
    return [own];
  });
}
export function cell(c: Column, a: Answer): string | number {
  const v = c.row ? pairs(a.data[c.q.id])[c.row] : a.data[c.q.id];
  if (c.choice) {
    const list = listOf(v);
    if (!list.length) return '';
    if (c.choice === 'other:') return list.find((x) => x.startsWith('other:'))?.slice(6) ?? '';
    return list.includes(c.choice) ? 1 : 0;
  }
  if (c.row)
    return listOf(v)
      .map((x) => choiceText(c.q, x))
      .join(', ');
  if (['number', 'scale', 'stars'].includes(c.q.kind)) return v === undefined || v === '' ? '' : Number(v);
  return said(c.q, v);
}
export function tableOf(f: Form, list: readonly Answer[], apart: boolean): { head: string[]; rows: (string | number)[][] } {
  const cols = columnsOf(f, apart);
  const quiz = f.quiz ? ['Points'] : [];
  return {
    head: ['Time', ...cols.map((c) => c.name), ...quiz, 'Language', 'Seconds', 'Came by'],
    rows: list.map((a) => [
      stamp(a.at),
      ...cols.map((c) => cell(c, a)),
      ...(f.quiz ? [a.score ?? ''] : []),
      a.lang,
      a.seconds || '',
      { server: 'Server', file: 'File', paper: 'Paper', typed: 'Typed in' }[a.source],
    ]),
  };
}
export const stamp = (at: number): string => {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};
export function toCsv(t: { head: readonly string[]; rows: readonly (readonly (string | number)[])[] }): string {
  // A cell that begins like a formula would be run by a spreadsheet.
  const one = (v: string | number) => {
    const s = typeof v === 'number' ? String(v) : /^[=+\-@\t\r]/.test(v) && !/^[+-]?[\d\s().-]+$/.test(v) ? `'${v}` : v;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\uFEFF${[t.head, ...t.rows].map((r) => r.map(one).join(',')).join('\r\n')}\r\n`;
}

/* --------------------------------------------------------------------- numbers -- */

export interface Bar {
  readonly id: string;
  readonly text: string;
  readonly n: number;
  /** Part of those who answered. */
  readonly part: number;
}
export interface Numbers {
  readonly mean: number;
  readonly median: number;
  readonly sd: number;
  readonly min: number;
  readonly max: number;
}
export interface Stats {
  readonly q: Question;
  /** How many answered. */
  readonly n: number;
  readonly bars: readonly Bar[];
  readonly numbers: Numbers | null;
  /** Net Promoter Score, for a scale from 0 to 10. */
  readonly nps: { score: number; for: number; between: number; against: number } | null;
  readonly rows: readonly { id: string; text: string; bars: readonly Bar[]; mean: number }[];
  readonly texts: readonly { id: string; text: string }[];
  readonly words: readonly { word: string; n: number }[];
}
export function numbersOf(list: readonly number[]): Numbers | null {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const mid = s.length >> 1;
  return {
    mean,
    median: s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2,
    sd: s.length > 1 ? Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / (s.length - 1)) : 0,
    min: s[0],
    max: s[s.length - 1],
  };
}
const STOP = new Set(
  'a about all also am an and any are as at be because been but by can could did do does for from had has have he her here him his how i if in into is it its just me more most my no not now of on one only or our out she so some than that the their them there they this to too up us very was we were what when where which who will with would you your का की के को है हैं में से और भी यह वह था थी थे नहीं हम आप पर एक तो ही कि जो या इस उस कर'.split(
    ' ',
  ),
);
export function wordsIn(texts: readonly string[]): { word: string; n: number }[] {
  const count = new Map<string, number>();
  for (const t of texts) {
    const seen = new Set<string>();
    for (const w of t.toLowerCase().match(/[\p{L}\p{M}][\p{L}\p{M}'’-]*/gu) ?? []) {
      if (w.length < 3 || STOP.has(w) || seen.has(w)) continue;
      seen.add(w);
      count.set(w, (count.get(w) ?? 0) + 1);
    }
  }
  return [...count.entries()]
    .map(([word, n]) => ({ word, n }))
    .filter((x) => x.n > 1)
    .sort((a, b) => b.n - a.n || a.word.localeCompare(b.word))
    .slice(0, 40);
}
export function statsOf(q: Question, list: readonly Answer[]): Stats {
  const given = list.filter((a) => (q.kind === 'grid' ? Object.values(pairs(a.data[q.id])).some((v) => listOf(v).length) : listOf(a.data[q.id]).length > 0));
  const n = given.length;
  const base: Stats = { q, n, bars: [], numbers: null, nps: null, rows: [], texts: [], words: [] };
  const bar = (id: string, text: string, k: number, of = n): Bar => ({ id, text, n: k, part: of ? k / of : 0 });
  if (['one', 'many', 'yesno', 'agree'].includes(q.kind)) {
    const ids = q.kind === 'yesno' ? ['yes', 'no'] : q.kind === 'agree' ? ['yes'] : q.choices.map((c) => c.id);
    const bars = ids.map((id) => bar(id, q.kind === 'agree' ? 'Agreed' : choiceText(q, id), given.filter((a) => listOf(a.data[q.id]).includes(id)).length));
    const own = given.flatMap((a) =>
      listOf(a.data[q.id])
        .filter((x) => x.startsWith('other:'))
        .map((x) => ({ id: a.id, text: x.slice(6).trim() })),
    );
    if (q.other || own.length) bars.push(bar('other:', 'Other', own.length));
    return { ...base, bars, texts: own.filter((t) => t.text) };
  }
  if (q.kind === 'stars' || q.kind === 'scale' || q.kind === 'number') {
    const values = given.map((a) => Number(a.data[q.id])).filter(Number.isFinite);
    const [from, to] = q.kind === 'stars' ? [1, 5] : q.kind === 'scale' ? [Number(q.min || 0), Number(q.max || 10)] : [0, 0];
    let bars: Bar[];
    if (q.kind === 'number') {
      const all = numbersOf(values);
      bars = all ? histogram(values).map((h) => bar(h.text, h.text, h.n)) : [];
    } else bars = Array.from({ length: to - from + 1 }, (_, i) => bar(String(from + i), String(from + i), values.filter((v) => v === from + i).length));
    const nps =
      q.kind === 'scale' && from === 0 && to === 10 && values.length
        ? (() => {
            const [good, bad] = [values.filter((v) => v >= 9).length, values.filter((v) => v <= 6).length];
            return { score: Math.round(((good - bad) / values.length) * 100), for: good, against: bad, between: values.length - good - bad };
          })()
        : null;
    return { ...base, bars, numbers: numbersOf(values), nps };
  }
  if (q.kind === 'grid') {
    const rows = q.rows.map((r) => {
      const all = given.map((a) => listOf(pairs(a.data[q.id])[r.id])).filter((v) => v.length);
      const places = all.flat().map((id) => q.choices.findIndex((c) => c.id === id) + 1);
      return {
        id: r.id,
        text: r.text,
        bars: q.choices.map((c) => bar(c.id, c.text, all.filter((v) => v.includes(c.id)).length, all.length)),
        mean: places.length ? places.reduce((x, y) => x + y, 0) / places.length : 0,
      };
    });
    return { ...base, rows };
  }
  if (q.kind === 'order') {
    const rows = q.choices
      .map((c) => {
        const places = given.map((a) => listOf(a.data[q.id]).indexOf(c.id) + 1).filter((p) => p > 0);
        return {
          id: c.id,
          text: c.text,
          bars: q.choices.map((_, i) => bar(String(i + 1), `Place ${i + 1}`, places.filter((p) => p === i + 1).length, places.length)),
          mean: places.length ? places.reduce((x, y) => x + y, 0) / places.length : 0,
        };
      })
      .sort((a, b) => (a.mean || 99) - (b.mean || 99));
    return { ...base, rows };
  }
  const texts = given.map((a) => ({ id: a.id, text: listOf(a.data[q.id]).join(', ') }));
  if (q.kind === 'date' || q.kind === 'time') {
    const count = new Map<string, number>();
    for (const t of texts) {
      const k = q.kind === 'time' ? `${t.text.slice(0, 2)}:00` : t.text;
      count.set(k, (count.get(k) ?? 0) + 1);
    }
    return { ...base, bars: [...count.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => bar(k, k, v)) };
  }
  return { ...base, texts, words: q.kind === 'long' || q.kind === 'text' ? wordsIn(texts.map((t) => t.text)) : [] };
}
/** Five to ten steps with round borders. */
export function histogram(values: readonly number[]): { from: number; to: number; text: string; n: number }[] {
  const [min, max] = [Math.min(...values), Math.max(...values)];
  if (min === max) return [{ from: min, to: max, text: String(min), n: values.length }];
  const raw = (max - min) / 7;
  const ten = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * ten).find((s) => s >= raw) ?? raw;
  const whole = values.every(Number.isInteger);
  const by = whole ? Math.max(1, Math.round(step)) : step;
  const first = Math.floor(min / by) * by;
  const out: { from: number; to: number; text: string; n: number }[] = [];
  const show = (v: number) => String(Number(v.toFixed(6)));
  for (let a = first; a <= max + by * 1e-9; a += by) {
    const b = a + by;
    out.push({
      from: a,
      to: b,
      text: whole && by === 1 ? show(a) : whole ? `${show(a)} to ${show(b - 1)}` : `${show(a)} to ${show(b)}`,
      n: values.filter((v) => v >= a - by * 1e-9 && v < b - by * 1e-9).length,
    });
  }
  return out;
}

/** Upper tail of the chi-square distribution, by the incomplete gamma function. */
export function chiUpper(x: number, df: number): number {
  if (x <= 0 || df <= 0) return 1;
  const [a, z] = [df / 2, x / 2];
  const lnGamma = (v: number): number => {
    const g = [76.18009172947146, -86.50532032941678, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953];
    const t = v + 5.5 - (v + 0.5) * Math.log(v + 5.5);
    return -t + Math.log((Math.sqrt(2 * Math.PI) * g.reduce((s, c, i) => s + c / (v + 1 + i), 1.00000000019)) / v);
  };
  const front = Math.exp(-z + a * Math.log(z) - lnGamma(a));
  if (z < a + 1) {
    let [sum, term] = [1 / a, 1 / a];
    for (let n = 1; n < 500; n++) {
      term *= z / (a + n);
      sum += term;
      if (term < sum * 1e-12) break;
    }
    return Math.max(0, 1 - sum * front);
  }
  let b = z + 1 - a;
  let c = 1e300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = 1 / (an * d + b || 1e-300);
    c = b + an / c || 1e-300;
    const by = d * c;
    h *= by;
    if (Math.abs(by - 1) < 1e-12) break;
  }
  return Math.min(1, h * front);
}
export interface Crossed {
  readonly rows: readonly string[];
  readonly columns: readonly string[];
  readonly counts: readonly (readonly number[])[];
  readonly n: number;
  readonly chi: number;
  readonly df: number;
  readonly p: number;
  /** Cramér's V: 0 nothing in common, 1 one tells the other. */
  readonly v: number;
  /** Too few answers for the test to be believed. */
  readonly few: boolean;
}
/** Which answers to one question go with which answers to another. */
export function crossed(a: Question, b: Question, list: readonly Answer[]): Crossed {
  const ids = (q: Question) =>
    q.kind === 'yesno'
      ? ['yes', 'no']
      : q.kind === 'stars'
        ? ['1', '2', '3', '4', '5']
        : q.kind === 'scale'
          ? Array.from({ length: Number(q.max || 10) - Number(q.min || 0) + 1 }, (_, i) => String(Number(q.min || 0) + i))
          : [...q.choices.map((c) => c.id), ...(q.other ? ['other:'] : [])];
  const has = (q: Question, x: Answer, id: string) => listOf(x.data[q.id]).some((v) => (id === 'other:' ? v.startsWith('other:') : v === id));
  const [ra, cb] = [ids(a), ids(b)];
  const all = ra.map((r) => cb.map((c) => list.filter((x) => has(a, x, r) && has(b, x, c)).length));
  // Lines without any answer say nothing.
  const rows = ra.map((_, i) => i).filter((i) => all[i].some((v) => v > 0));
  const columns = cb.map((_, j) => j).filter((j) => all.some((r) => r[j] > 0));
  const counts = rows.map((i) => columns.map((j) => all[i][j]));
  const sums = counts.map((r) => r.reduce((x, y) => x + y, 0));
  const feet = columns.map((_, j) => counts.reduce((x, r) => x + r[j], 0));
  const n = sums.reduce((x, y) => x + y, 0);
  let chi = 0;
  let few = false;
  counts.forEach((r, i) => {
    r.forEach((v, j) => {
      const e = (sums[i] * feet[j]) / (n || 1);
      if (e < 5) few = true;
      if (e > 0) chi += (v - e) ** 2 / e;
    });
  });
  const df = Math.max(0, rows.length - 1) * Math.max(0, columns.length - 1);
  const name = (q: Question, id: string) => (id === 'other:' ? 'Other' : choiceText(q, id));
  return {
    rows: rows.map((i) => name(a, ra[i])),
    columns: columns.map((j) => name(b, cb[j])),
    counts,
    n,
    chi,
    df,
    p: df ? chiUpper(chi, df) : 1,
    v: df && n ? Math.sqrt(chi / (n * Math.min(rows.length - 1, columns.length - 1))) : 0,
    few,
  };
}
export const canCross = (q: Question): boolean => ['one', 'many', 'yesno', 'stars', 'scale'].includes(q.kind);

/** Only answers that fit all filters. */
export interface Filter {
  readonly q: string;
  readonly value: string;
}
export const filtered = (list: readonly Answer[], filters: readonly Filter[], from: number, to: number): Answer[] =>
  list.filter((a) => (!from || a.at >= from) && (!to || a.at < to) && filters.every((f) => listOf(a.data[f.q]).some((v) => (f.value === 'other:' ? v.startsWith('other:') : v === f.value))));

/** How many came on each day. */
export function byDay(list: readonly Answer[]): { day: string; n: number }[] {
  const count = new Map<string, number>();
  for (const a of list) {
    const day = stamp(a.at).slice(0, 10);
    count.set(day, (count.get(day) ?? 0) + 1);
  }
  const days = [...count.keys()].sort();
  if (days.length < 2) return days.map((day) => ({ day, n: count.get(day) ?? 0 }));
  const out: { day: string; n: number }[] = [];
  const end = new Date(`${days[days.length - 1]}T12:00:00`).getTime();
  // Days without answers are seen as well, as long as the row stays readable.
  for (let t = new Date(`${days[0]}T12:00:00`).getTime(); t <= end && out.length < 400; t += 86_400_000) {
    const day = stamp(t).slice(0, 10);
    out.push({ day, n: count.get(day) ?? 0 });
  }
  return out;
}
