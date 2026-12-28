/**
 * Files too large to hold in memory: read once in pieces to learn what is inside and where every
 * record starts, then only the records asked for are read. Works on XML, JSON and JSON Lines.
 */
import { ToolError } from '../errors';

export interface BigIndex {
  kind: 'xml' | 'json' | 'jsonl';
  source: Blob;
  size: number;
  /** How often each path is there, in the order first met. */
  paths: { path: string; count: number }[];
  deepest: number;
  /** The first mistake, if the file is not whole. */
  mistake: { message: string; at: number } | null;
  /** What stands around the records of XML: the root's start tag, for its namespaces. */
  head: string;
}

export interface Records {
  path: string;
  /** Start and end of each, one after the other. */
  at: Float64Array;
  count: number;
}

interface Watch {
  progress?: (fraction: number) => void;
  signal?: { cancelled: boolean };
}
const CHUNK = 4 * 1024 * 1024;
const decoder = new TextDecoder();

async function* pieces(source: Blob, { progress, signal }: Watch): AsyncGenerator<{ bytes: Uint8Array; at: number }> {
  for (let at = 0; at < source.size; at += CHUNK) {
    if (signal?.cancelled) throw new ToolError('Stopped.');
    const bytes = new Uint8Array(await source.slice(at, at + CHUNK).arrayBuffer());
    yield { bytes, at };
    progress?.(Math.min(1, (at + bytes.length) / source.size));
  }
}

/** A list of places that grows as needed. */
class Places {
  list = new Float64Array(4096);
  length = 0;
  push(a: number, b: number): void {
    if (this.length + 2 > this.list.length) {
      const next = new Float64Array(this.list.length * 2);
      next.set(this.list);
      this.list = next;
    }
    this.list[this.length++] = a;
    this.list[this.length++] = b;
  }
  done(): Float64Array {
    return this.list.slice(0, this.length);
  }
}

export async function kindOfBig(source: Blob, name: string): Promise<BigIndex['kind']> {
  const head = decoder
    .decode(await source.slice(0, 4096).arrayBuffer())
    .replace(/^\ufeff/, '')
    .trimStart();
  if (head.startsWith('<')) return 'xml';
  if (/\.(jsonl|ndjson)$/i.test(name)) return 'jsonl';
  if (/^[{[]/.test(head)) {
    const line = head.split('\n')[0].trim();
    if (head.includes('\n') && /^\{.*\}$/.test(line)) return 'jsonl';
    return 'json';
  }
  throw new ToolError('This is neither XML nor JSON.');
}

export async function indexBig(source: Blob, kind: BigIndex['kind'], watch: Watch = {}): Promise<BigIndex> {
  const { paths, deepest, mistake, root } = await scan(source, kind, null, watch);
  const head = root ? decoder.decode(await source.slice(root[0], root[1]).arrayBuffer()) : '';
  return { kind, source, size: source.size, paths, deepest, mistake, head };
}

export async function findRecords(index: BigIndex, path: string, watch: Watch = {}): Promise<Records> {
  const { places } = await scan(index.source, index.kind, path, watch);
  const at = places.done();
  return { path, at, count: at.length / 2 };
}

interface Scan {
  paths: { path: string; count: number }[];
  deepest: number;
  mistake: BigIndex['mistake'];
  places: Places;
  /** The start tag of the root element of XML. */
  root?: [number, number];
}
const scan = (source: Blob, kind: BigIndex['kind'], wanted: string | null, watch: Watch): Promise<Scan> =>
  kind === 'xml' ? scanXml(source, wanted, watch) : kind === 'json' ? scanJson(source, wanted, watch) : scanLines(source, wanted, watch);

class Counts {
  private readonly ids = new Map<string, number>();
  readonly list: { path: string; count: number }[] = [];
  id(path: string): number {
    let i = this.ids.get(path);
    if (i === undefined) {
      i = this.list.length;
      this.ids.set(path, i);
      this.list.push({ path, count: 0 });
    }
    return i;
  }
}

/* ---------------------------------------------------------------------------- XML -- */

const LT = 60;
const GT = 62;
const isSpace = (c: number) => c === 32 || c === 10 || c === 13 || c === 9;

async function scanXml(source: Blob, wanted: string | null, watch: Watch): Promise<Scan> {
  const counts = new Counts();
  const places = new Places();
  // Each open element: its path's number, the children met under it, and where it began.
  const stack: { id: number; name: string; children: Map<string, number>; start: number }[] = [];
  const known = new Map<number, Map<string, number>>();
  let deepest = 0;
  let mistake: Scan['mistake'] = null;
  let mode: 'text' | 'tag' | 'comment' | 'cdata' | 'pi' | 'doctype' = 'text';
  let quote = 0;
  let depth = 0;
  let tag: number[] = [];
  let start = 0;
  let ended = false;
  let root: [number, number] | undefined;
  const wrong = (message: string, at: number) => {
    mistake ??= { message, at };
  };
  const close = (at: number) => {
    // The tag is whole: read its name and what kind it is.
    const first = tag[0];
    if (first === 47) {
      const name = decoder.decode(Uint8Array.from(tag.slice(1))).trim();
      const top = stack.pop();
      if (!top) wrong(`</${name}> closes nothing`, start);
      else {
        if (top.name !== name) wrong(`<${top.name}> is closed by </${name}>`, start);
        if (wanted !== null && counts.list[top.id].path === wanted) places.push(top.start, at + 1);
        if (stack.length === 0) ended = true;
      }
      return;
    }
    const empty = tag[tag.length - 1] === 47;
    let n = 0;
    while (n < tag.length && !isSpace(tag[n]) && tag[n] !== 47) n++;
    const name = decoder.decode(Uint8Array.from(tag.slice(0, n)));
    if (!name) return wrong('A "<" that starts no tag', start);
    const parent = stack[stack.length - 1];
    root ??= [start, at + 1];
    if (!parent && ended) wrong(`<${name}> stands after the root element`, start);
    const key = parent ? parent.id : -1;
    let under = known.get(key);
    if (!under) {
      under = new Map();
      known.set(key, under);
    }
    let id = under.get(name);
    if (id === undefined) {
      id = counts.id(`${parent ? counts.list[parent.id].path : ''}/${name}`);
      under.set(name, id);
    }
    counts.list[id].count++;
    deepest = Math.max(deepest, stack.length + 1);
    if (empty) {
      if (wanted !== null && counts.list[id].path === wanted) places.push(start, at + 1);
      if (!parent) ended = true;
    } else stack.push({ id, name, children: under, start });
  };
  const tail = [0, 0, 0];
  let seen = 0;
  for await (const { bytes, at } of pieces(source, watch)) {
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes[i];
      switch (mode) {
        case 'text': {
          if (c !== LT) {
            // Long stretches of text are passed over quickly.
            const next = bytes.indexOf(LT, i);
            if (!stack.length && at + i > 2) for (let k = i; k < (next < 0 ? bytes.length : next); k++) if (!isSpace(bytes[k])) wrong('There is text outside the root element', at + k);
            i = next < 0 ? bytes.length : next - 1;
            continue;
          }
          mode = 'tag';
          tag = [];
          quote = 0;
          start = at + i;
          break;
        }
        case 'tag': {
          if (quote) {
            if (c === quote) quote = 0;
            // Values are not needed, only where they end.
            break;
          }
          if (c === GT) {
            close(at + i);
            mode = 'text';
            break;
          }
          if (c === LT) wrong('A tag is not closed', start);
          if ((c === 34 || c === 39) && tag.length) {
            quote = c;
            break;
          }
          tag.push(c);
          if (tag.length === 1 && c === 63) {
            mode = 'pi';
            tail.fill(0);
          } else if (tag[0] === 33) {
            if (tag.length === 3 && tag[1] === 45 && tag[2] === 45) {
              mode = 'comment';
              seen = 0;
              tail.fill(0);
            } else if (tag.length === 8 && tag[1] === 91) {
              mode = 'cdata';
              seen = 0;
              tail.fill(0);
            } else if (tag.length === 8 && tag[1] === 68) {
              mode = 'doctype';
              depth = 0;
            }
          } else if (tag.length > 65536) {
            wrong('A tag goes on without end', start);
            mode = 'text';
          }
          break;
        }
        case 'pi':
          if (c === GT && tail[2] === 63) mode = 'text';
          tail[2] = c;
          break;
        case 'comment':
          seen++;
          if (c === GT && tail[1] === 45 && tail[2] === 45 && seen > 2) mode = 'text';
          tail[1] = tail[2];
          tail[2] = c;
          break;
        case 'cdata':
          seen++;
          if (c === GT && tail[1] === 93 && tail[2] === 93 && seen > 2) mode = 'text';
          tail[1] = tail[2];
          tail[2] = c;
          break;
        case 'doctype':
          if (quote) {
            if (c === quote) quote = 0;
          } else if (c === 34 || c === 39) quote = c;
          else if (c === 91) depth++;
          else if (c === 93) depth--;
          else if (c === GT && depth <= 0) mode = 'text';
          break;
      }
    }
  }
  if (mode !== 'text') wrong('The file stops in the middle of a tag', start);
  else if (stack.length) wrong(`<${stack[stack.length - 1].name}> is never closed`, stack[stack.length - 1].start);
  else if (!ended) wrong('There is no root element', 0);
  return { paths: counts.list, deepest, mistake, places, root };
}

/* --------------------------------------------------------------------------- JSON -- */

async function scanJson(source: Blob, wanted: string | null, watch: Watch): Promise<Scan> {
  const counts = new Counts();
  const places = new Places();
  interface Open {
    list: boolean;
    path: string;
    id: number;
    start: number;
    /** For objects: waiting for a name, a colon, a value or a comma. */
    want: 'name' | 'colon' | 'value' | 'comma';
    key: string;
    items: number;
  }
  const stack: Open[] = [];
  let deepest = 0;
  let mistake: Scan['mistake'] = null;
  let done = false;
  const wrong = (message: string, at: number) => {
    mistake ??= { message, at };
  };
  // The path of the value about to start.
  const ids = new Map<string, Map<string, number>>();
  const idFor = (): number => {
    const top = stack[stack.length - 1];
    const parent = top?.path ?? '';
    const step = top ? (top.list ? '*' : top.key) : '';
    let under = ids.get(parent);
    if (!under) {
      under = new Map();
      ids.set(parent, under);
    }
    let id = under.get(step);
    if (id === undefined) {
      // Objects used as tables of names would give a path for every name.
      id = under.size > 2000 ? counts.id(`${parent}/…`) : counts.id(top ? `${parent}/${step}` : '/');
      under.set(step, id);
    }
    return id;
  };
  const begin = (at: number) => {
    const top = stack[stack.length - 1];
    if (!top) {
      if (done) wrong('There is more after the end of the value', at);
    } else if (top.want !== 'value') wrong(top.want === 'name' ? 'A name in quotes is missing' : top.want === 'colon' ? 'A ":" is missing' : 'A "," is missing', at);
  };
  const end = () => {
    const top = stack[stack.length - 1];
    if (top) {
      top.want = 'comma';
      top.items++;
    } else done = true;
  };
  let text: number[] | null = null;
  let escaped = false;
  let textStart = 0;
  let word: number[] | null = null;
  let wordStart = 0;
  const finishWord = (at: number) => {
    if (!word) return;
    const said = String.fromCharCode(...word);
    if (!/^(true|false|null|-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?)$/.test(said)) wrong(`"${said.slice(0, 30)}" is not a value`, wordStart);
    begin(wordStart);
    const id = idFor();
    counts.list[id].count++;
    if (wanted !== null && counts.list[id].path === wanted) places.push(wordStart, at);
    end();
    word = null;
  };
  for await (const { bytes, at } of pieces(source, watch)) {
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes[i];
      if (text) {
        if (escaped) {
          escaped = false;
          if (text.length < 256) text.push(92, c);
        } else if (c === 92) escaped = true;
        else if (c === 34) {
          const top = stack[stack.length - 1];
          if (top && !top.list && top.want === 'name') {
            const raw = decoder.decode(Uint8Array.from(text));
            top.key = raw.includes('\\') ? safeName(raw) : raw;
            top.want = 'colon';
          } else {
            begin(textStart);
            const id = idFor();
            counts.list[id].count++;
            if (wanted !== null && counts.list[id].path === wanted) places.push(textStart, at + i + 1);
            end();
          }
          text = null;
        } else if (text.length < 256) text.push(c);
        continue;
      }
      if (word) {
        if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 43 || c === 45 || c === 46) {
          if (word.length < 400) word.push(c);
          continue;
        }
        finishWord(at + i);
      }
      if (isSpace(c)) continue;
      const top = stack[stack.length - 1];
      switch (c) {
        case 34:
          text = [];
          textStart = at + i;
          break;
        case 123:
        case 91: {
          begin(at + i);
          const id = idFor();
          counts.list[id].count++;
          stack.push({ list: c === 91, path: counts.list[id].path === '/' ? '' : counts.list[id].path, id, start: at + i, want: c === 91 ? 'value' : 'name', key: '', items: 0 });
          deepest = Math.max(deepest, stack.length);
          break;
        }
        case 125:
        case 93: {
          const own = stack.pop();
          if (!own) wrong(`A "${String.fromCharCode(c)}" closes nothing`, at + i);
          else {
            if (own.list !== (c === 93)) wrong(`"${own.list ? '[' : '{'}" is closed by "${String.fromCharCode(c)}"`, at + i);
            if (own.want === 'colon' || (own.items > 0 && own.want !== 'comma')) wrong('Something is missing before the end', at + i);
            if (wanted !== null && counts.list[own.id].path === wanted) places.push(own.start, at + i + 1);
          }
          end();
          break;
        }
        case 44:
          if (top?.want !== 'comma') wrong('A "," that does not belong here', at + i);
          else top.want = top.list ? 'value' : 'name';
          break;
        case 58:
          if (top?.want !== 'colon') wrong('A ":" that does not belong here', at + i);
          else top.want = 'value';
          break;
        default:
          if (at + i < 3 && c >= 0xbb) break; // A byte order mark.
          word = [c];
          wordStart = at + i;
      }
    }
  }
  finishWord(source.size);
  if (text) wrong('A text is not closed', textStart);
  else if (stack.length) wrong(`A "${stack[stack.length - 1].list ? '[' : '{'}" is never closed`, stack[stack.length - 1].start);
  else if (!done) wrong('The file is empty', 0);
  return { paths: counts.list, deepest, mistake, places };
}
const safeName = (raw: string): string => {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
};

/** One JSON value on every line. */
async function scanLines(source: Blob, wanted: string | null, watch: Watch): Promise<Scan> {
  const counts = new Counts();
  const id = counts.id('/*');
  const places = new Places();
  let start = 0;
  let filled = false;
  const line = (end: number) => {
    if (filled) {
      counts.list[id].count++;
      if (wanted === '/*') places.push(start, end);
    }
    filled = false;
  };
  for await (const { bytes, at } of pieces(source, watch)) {
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 10) {
        line(at + i);
        start = at + i + 1;
      } else if (!filled && !isSpace(bytes[i])) {
        filled = true;
        start = at + i;
      }
    }
  }
  line(source.size);
  return { paths: counts.list, deepest: 1, mistake: null, places };
}

/* ------------------------------------------------------------------ taking records out -- */

export async function readRecord(index: BigIndex, records: Records, i: number): Promise<string> {
  return decoder.decode(await index.source.slice(records.at[i * 2], records.at[i * 2 + 1]).arrayBuffer());
}

/** For reading many records one after another: the file is taken a megabyte at a time. */
export function recordReader(index: BigIndex, records: Records): (i: number) => string | Promise<string> {
  let from = 0;
  let bytes = new Uint8Array();
  const cut = (i: number) => {
    const [a, b] = [records.at[i * 2], records.at[i * 2 + 1]];
    return a >= from && b <= from + bytes.length ? decoder.decode(bytes.subarray(a - from, b - from)) : null;
  };
  const load = async (i: number) => {
    const start = records.at[i * 2];
    bytes = new Uint8Array(await index.source.slice(start, Math.max(start + 1_048_576, records.at[i * 2 + 1])).arrayBuffer());
    from = start;
    return cut(i) ?? '';
  };
  return (i) => cut(i) ?? load(i);
}

/** A piece of the file as text, around a place. */
export async function readAround(index: BigIndex, at: number, size = 4000): Promise<{ text: string; from: number }> {
  const from = Math.max(0, at - Math.floor(size / 2));
  const bytes = new Uint8Array(await index.source.slice(from, from + size).arrayBuffer());
  // Not in the middle of a letter.
  let skip = 0;
  while (skip < 4 && (bytes[skip] & 0xc0) === 0x80) skip++;
  return { text: decoder.decode(bytes.subarray(skip)), from: from + skip };
}

/** A record of XML on its own: with the namespaces the root declares. */
export function standalone(index: BigIndex, record: string): string {
  if (index.kind !== 'xml') return record;
  const own = /^<[^\s/>]+([^>]*)/.exec(record)?.[1] ?? '';
  const spaces = [...index.head.matchAll(/\s(xmlns(?::[\w.-]+)?)\s*=\s*("[^"]*"|'[^']*')/g)].filter((m) => !new RegExp(`\\s${m[1]}\\s*=`).test(own)).map((m) => ` ${m[1]}=${m[2]}`);
  return spaces.length ? record.replace(/^<[^\s/>]+/, (t) => t + spaces.join('')) : record;
}

/** Files with so many records each, every one whole in itself. */
export async function* splitRecords(index: BigIndex, records: Records, each: number, pick?: readonly number[]): AsyncGenerator<{ text: string; first: number; last: number }> {
  const list = pick ?? Array.from({ length: records.count }, (_, i) => i);
  const root = /^<([^\s/>]+)/.exec(index.head)?.[1] ?? 'records';
  const read = recordReader(index, records);
  for (let i = 0; i < list.length; i += each) {
    const part = list.slice(i, i + each);
    const texts: string[] = [];
    for (const r of part) texts.push(await read(r));
    const text =
      index.kind === 'xml'
        ? `<?xml version="1.0" encoding="UTF-8"?>\n${index.head.replace(/\/>$/, '>')}\n${texts.map((t) => `  ${t}`).join('\n')}\n</${root}>\n`
        : index.kind === 'jsonl'
          ? `${texts.join('\n')}\n`
          : `[\n${texts.join(',\n')}\n]\n`;
    yield { text, first: part[0] + 1, last: part[part.length - 1] + 1 };
  }
}
