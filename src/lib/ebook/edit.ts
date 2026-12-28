/** Changing a book: files renamed with every address that leads to them, pages split and joined, contents, search and replace. */

import { textContent } from 'domutils';
import { type Book, type Element, type Entry, freePath, type Item, itemAt, newItem, pagesOf, parseXml, relative, resolved, walk, XHTML } from './book';
import { xml } from './epub-write';

/** Tags, and what only looks like tags: comments and character data. */
const TAG = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<[a-zA-Z](?:"[^"]*"|'[^']*'|[^'">])*>/g;
export const eachTag = (text: string, change: (tag: string, at: number) => string): string => text.replace(TAG, (t, at: number) => (t.startsWith('<!') ? t : change(t, at)));
const escapeRegExp = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every address in a file: where it stands, and the change that is made to it. */
export function changeLinks(item: Item, change: (target: string, raw: string) => string | null): string {
  const text = item.text ?? '';
  const one = (raw: string): string => {
    const plain = raw.replace(/&amp;/g, '&');
    if (!plain.trim() || /^(?:data|mailto|tel|javascript|https?|urn|kindle):/i.test(plain)) return raw;
    const to = change(resolved(item.path, plain), plain);
    return to === null ? raw : to.replace(/&/g, '&amp;');
  };
  const css = (t: string) =>
    t
      .replace(/(url\(\s*)(["']?)([^"')]+)\2(\s*\))/g, (_, a: string, q: string, u: string, b: string) => `${a}${q}${one(u)}${q}${b}`)
      .replace(/(@import\s+)(["'])([^"']+)\2/g, (_, a: string, q: string, u: string) => `${a}${q}${one(u)}${q}`);
  if (item.type === 'text/css') return css(text);
  if (!/xml|svg|smil/.test(item.type)) return text;
  return text
    .replace(TAG, (tag) =>
      tag.startsWith('<!')
        ? tag
        : tag.replace(/(\s(?:(?:xlink:)?href|src|poster|data|altimg|epub:textref)\s*=\s*)(?:"([^"]*)"|'([^']*)')/g, (all: string, a: string, d?: string, s?: string) => {
            const v = d ?? s ?? '';
            const to = one(v);
            return to === v ? all : `${a}"${to.replace(/"/g, '&quot;')}"`;
          }),
    )
    .replace(
      /(\ssrcset\s*=\s*")([^"]*)"/g,
      (_, a: string, v: string) =>
        `${a}${v
          .split(',')
          .map((p) => p.trim().replace(/^\S+/, (u) => one(u)))
          .join(', ')}"`,
    )
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, a: string, b: string, c: string) => a + css(b) + c)
    .replace(/(\sstyle\s*=\s*")([^"]*url\([^"]*)"/g, (_, a: string, b: string) => `${a}${css(b)}"`);
}
function relinked(item: Item, change: (target: string) => string | null): Item {
  if (item.text === null) return item;
  const text = changeLinks(item, (t) => change(t));
  return text === item.text ? item : { ...item, text };
}

const moved = (href: string, map: ReadonlyMap<string, string>): string => {
  const [, path, part = ''] = /^([^#]*)(#.*)?$/.exec(href) ?? ['', href, ''];
  return (map.get(path) ?? path) + part;
};
const entries = (list: readonly Entry[], f: (href: string) => string): Entry[] => list.map((e) => ({ ...e, href: f(e.href), inside: entries(e.inside, f) }));

/** Renames or moves files; every address in the book follows. */
export function renamed(book: Book, names: ReadonlyMap<string, string>): Book {
  const map = new Map([...names].filter(([a, b]) => a !== b));
  if (!map.size) return book;
  const items = book.items.map((i): Item => {
    const path = map.get(i.path) ?? i.path;
    const next = relinked(i, (target) => {
      const [, to, part = ''] = /^([^#]*)(#.*)?$/.exec(target) ?? ['', target, ''];
      // Addresses change when either end of them moves.
      if (path === i.path && !map.has(to)) return null;
      if (!book.items.some((x) => x.path === to)) return path === i.path ? null : relative(path, to + part);
      return relative(path, (map.get(to) ?? to) + part);
    });
    return { ...next, path };
  });
  const f = (h: string) => moved(h, map);
  return {
    ...book,
    items,
    toc: entries(book.toc, f),
    landmarks: book.landmarks.map((l) => ({ ...l, href: f(l.href) })),
    pages: book.pages.map((p) => ({ ...p, href: f(p.href) })),
    cover: map.get(book.cover) ?? book.cover,
  };
}

/** Takes files out, with their places in the spine and the contents; what was under an entry moves up. */
export function without(book: Book, ids: ReadonlySet<string>): Book {
  const gone = new Set(book.items.filter((i) => ids.has(i.id)).map((i) => i.path));
  const clean = (list: readonly Entry[]): Entry[] =>
    list.flatMap((e) => {
      const inside = clean(e.inside);
      return gone.has(e.href.replace(/#.*$/, '')) ? inside : [{ ...e, inside }];
    });
  const off = (h: string) => gone.has(h.replace(/#.*$/, ''));
  return {
    ...book,
    items: book.items.filter((i) => !ids.has(i.id)).map((i) => (ids.has(i.overlay) ? { ...i, overlay: '' } : i)),
    spine: book.spine.filter((s) => !ids.has(s.item)),
    toc: clean(book.toc),
    landmarks: book.landmarks.filter((l) => !off(l.href)),
    pages: book.pages.filter((p) => !off(p.href)),
    cover: gone.has(book.cover) ? '' : book.cover,
  };
}

/* ----------------------------------------------------------------- split and join -- */

const BODY = /(<body\b[^>]*>)([\s\S]*?)(<\/body\s*>)/i;
export const bodyOf = (text: string): string => BODY.exec(text)?.[2] ?? text;
export const withBody = (text: string, body: string): string => text.replace(BODY, (_, a: string, _b: string, c: string) => `${a}\n${body.trim()}\n${c}`);
export const titleOf = (text: string): string => {
  const doc = parseXml(text);
  const head = [...walk(doc.children)].find((e) => /^h[1-6]$/i.test(e.name));
  const t = head ? textContent(head) : textContent([...walk(doc.children)].find((e) => e.name.toLowerCase() === 'title') ?? []);
  return t.replace(/\s+/g, ' ').trim();
};
export function idsIn(text: string): Set<string> {
  const out = new Set<string>();
  eachTag(text, (t) => {
    for (const m of t.matchAll(/\s(?:id|name)\s*=\s*["']([^"']+)["']/g)) if (!/\sname/.test(m[0]) || /^<a\b/i.test(t)) out.add(m[1]);
    return t;
  });
  return out;
}

/** Cuts the body at a place between two top elements: open elements are closed before it and opened again after it. */
function cutBody(body: string, at: number): [string, string] {
  const open: string[] = [];
  const names: string[] = [];
  for (const m of body.slice(0, at).matchAll(/<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>/g)) {
    if (!m[2]) continue;
    if (m[1]) {
      const i = names.lastIndexOf(m[2]);
      if (i >= 0) {
        names.length = i;
        open.length = i;
      }
    } else if (!m[4]) {
      names.push(m[2]);
      // A second part must not have the ids of the first.
      open.push(`<${m[2]}${m[3].replace(/\s(?:id|name)\s*=\s*(?:"[^"]*"|'[^']*')/g, '')}>`);
    }
  }
  return [
    `${body.slice(0, at)}${[...names]
      .reverse()
      .map((n) => `</${n}>`)
      .join('')}`,
    `${open.join('')}${body.slice(at)}`,
  ];
}
/** Splits one page at the given places of its text; addresses to parts that moved follow them. */
export function splitAt(book: Book, id: string, places: readonly number[]): Book {
  const page = book.items.find((i) => i.id === id);
  const m = page?.text ? BODY.exec(page.text) : null;
  if (!page?.text || !m) return book;
  const start = m.index + m[1].length;
  const cuts = [...new Set(places.map((p) => p - start))].filter((p) => p > 0 && p < m[2].length && /\S/.test(m[2].slice(0, p).replace(/<[^>]*>/g, 'x'))).sort((a, b) => b - a);
  if (!cuts.length) return book;
  let rest = m[2];
  const parts: string[] = [];
  for (const c of cuts) {
    const [a, b] = cutBody(rest, c);
    parts.unshift(b);
    rest = a;
  }
  const [, stem, ext] = /^(.*?)(\.[^./]+)?$/.exec(page.path) ?? ['', page.path, '.xhtml'];
  let next: Book = { ...book, items: book.items.map((i) => (i.id === id ? { ...i, text: withBody(page.text ?? '', rest) } : i)) };
  const made: Item[] = [];
  for (const body of parts) {
    const text = withBody(page.text, body);
    const item = newItem(next, freePath(next, `${stem}-2${ext ?? '.xhtml'}`), {
      text: text.replace(/(<title\b[^>]*>)[\s\S]*?(<\/title>)/i, (_, a: string, b: string) => `${a}${xml(titleOf(text))}${b}`),
      props: page.props,
    });
    made.push(item);
    next = { ...next, items: [...next.items, item] };
  }
  // Which part has which id now.
  const where = new Map<string, string>();
  for (const i of made) for (const x of idsIn(i.text ?? '')) where.set(x, i.path);
  const f = (h: string): string => {
    const [path, part] = h.split('#');
    return path === page.path && part && where.has(part) ? `${where.get(part)}#${part}` : h;
  };
  const spine = next.spine.flatMap((s) => (s.item === id ? [s, ...made.map((i) => ({ ...s, item: i.id }))] : [s]));
  return {
    ...next,
    spine,
    items: next.items.map((i) =>
      relinked(i, (t) =>
        made.includes(i) && t.startsWith(`${i.path}#`)
          ? f(`${page.path}#${t.split('#')[1]}`) === `${page.path}#${t.split('#')[1]}`
            ? relative(i.path, `${page.path}#${t.split('#')[1]}`)
            : relative(i.path, f(`${page.path}#${t.split('#')[1]}`))
          : f(t) === t
            ? null
            : relative(i.path, f(t)),
      ),
    ),
    toc: entries(next.toc, f),
    landmarks: next.landmarks.map((l) => ({ ...l, href: f(l.href) })),
    pages: next.pages.map((p) => ({ ...p, href: f(p.href) })),
  };
}
/** Places in a page's text where headings of these levels begin. */
export function headingPlaces(text: string, levels: ReadonlySet<number>): number[] {
  const m = BODY.exec(text);
  const start = m ? m.index : 0;
  return [...text.matchAll(/<h([1-6])\b/gi)].filter((h) => h.index > start && levels.has(Number(h[1]))).map((h) => h.index);
}
/** Joins a page with the ones after it, as many as are given; equal ids get new names. */
export function joined(book: Book, ids: readonly string[]): Book {
  const list = ids.map((id) => book.items.find((i) => i.id === id)).filter((i): i is Item => !!i?.text);
  if (list.length < 2) return book;
  const [first, ...others] = list;
  const used = idsIn(first.text ?? '');
  let body = bodyOf(first.text ?? '').trim();
  const where = new Map<string, string>();
  for (const p of others) {
    const own = new Map<string, string>();
    for (const x of idsIn(p.text ?? '')) {
      let n = x;
      for (let k = 2; used.has(n); k++) n = `${x}-${k}`;
      used.add(n);
      own.set(x, n);
    }
    // The beginning of the page needs a place of its own, for addresses that lead to it.
    let head = `part-${p.path.replace(/^.*\//, '').replace(/\W+/g, '-')}`;
    for (let k = 2; used.has(head); k++) head = `${head}-${k}`;
    used.add(head);
    where.set(p.path, head);
    for (const [a, b] of own) where.set(`${p.path}#${a}`, b);
    // Addresses are written as seen from the page they come into.
    const text = relinked(
      { ...p, text: eachTag(bodyOf(p.text ?? ''), (t) => t.replace(/(\s(?:id|name)\s*=\s*)(["'])([^"']+)\2/g, (_, a: string, q: string, x: string) => `${a}${q}${own.get(x) ?? x}${q}`)) },
      (t) => (t.startsWith(`${p.path}#`) ? `#${own.get(t.split('#')[1]) ?? t.split('#')[1]}` : relative(first.path, t)),
    ).text;
    body += `\n<div id="${head}">\n${(text ?? '').trim()}\n</div>`;
  }
  const f = (h: string): string => {
    const [path] = h.split('#');
    const at = where.get(h) ?? where.get(path);
    return at ? `${first.path}#${at}` : h;
  };
  const gone = new Set(others.map((o) => o.id));
  const items = book.items.filter((i) => !gone.has(i.id)).map((i) => (i.id === first.id ? { ...i, text: withBody(first.text ?? '', body) } : i));
  return {
    ...book,
    items: items.map((i) => relinked(i, (t) => (f(t) === t ? null : relative(i.path, f(t))))),
    spine: book.spine.filter((s) => !gone.has(s.item)),
    toc: entries(book.toc, f),
    landmarks: book.landmarks.map((l) => ({ ...l, href: f(l.href) })),
    pages: book.pages.map((p) => ({ ...p, href: f(p.href) })),
  };
}

/* ---------------------------------------------------------------------- contents -- */

export interface Heading {
  readonly item: string;
  readonly level: number;
  readonly title: string;
  readonly id: string;
  /** Place of its < in the page's text. */
  readonly at: number;
}
export function headingsOf(book: Book): Heading[] {
  return pagesOf(book).flatMap((p) =>
    [...(p.text ?? '').matchAll(/<h([1-6])\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/h\1\s*>/gi)].map((m) => ({
      item: p.id,
      level: Number(m[1]),
      title: (/\stitle\s*=\s*"([^"]+)"/.exec(m[2])?.[1] ?? textContent(parseXml(m[3].replace(/<br\s*\/?>/gi, ' ').replace(/<(sup|a)\b[^>]*(?:noteref|footnote)[^>]*>[\s\S]*?<\/\1>/gi, '')).children))
        .replace(/\s+/g, ' ')
        .trim(),
      id: /\sid\s*=\s*["']([^"']+)/.exec(m[2])?.[1] ?? '',
      at: m.index,
    })),
  );
}
/** Contents from the headings; headings without an id get one, unless they are the first thing on their page. */
export function tocFromHeadings(book: Book, levels: ReadonlySet<number>): Book {
  const heads = headingsOf(book).filter((h) => levels.has(h.level) && h.title);
  let n = 0;
  const texts = new Map(book.items.filter((i) => i.type === XHTML).map((i) => [i.id, i.text ?? '']));
  const used = new Set([...texts.values()].flatMap((t) => [...idsIn(t)]));
  const list = heads.map((h) => {
    const text = texts.get(h.item) ?? '';
    const m = BODY.exec(text);
    const before = m ? text.slice(m.index + m[1].length, h.at) : '';
    const first = !/[^\s]/.test(before.replace(/<(?:section|div|article|header|main|body)\b[^>]*>|<!--[\s\S]*?-->/g, ''));
    if (h.id || first) return { ...h, first };
    let id = '';
    do id = `h-${++n}`;
    while (used.has(id));
    used.add(id);
    return { ...h, id, first, fresh: true };
  });
  // From the end, so that places stay right.
  for (const h of [...list].reverse())
    if ('fresh' in h) texts.set(h.item, (texts.get(h.item) ?? '').replace(/^/, '').slice(0, h.at) + (texts.get(h.item) ?? '').slice(h.at).replace(/^<h[1-6]\b/i, (t) => `${t} id="${h.id}"`));
  type Open = { title: string; href: string; inside: Open[] };
  const top: Open[] = [];
  const open: { level: number; list: Open[] }[] = [{ level: 0, list: top }];
  for (const h of list) {
    while (open.length > 1 && open[open.length - 1].level >= h.level) open.pop();
    const path = book.items.find((i) => i.id === h.item)?.path ?? '';
    const e: Open = { title: h.title, href: h.first && !h.id ? path : `${path}#${h.id}`, inside: [] };
    if (h.first) e.href = path;
    open[open.length - 1].list.push(e);
    open.push({ level: h.level, list: e.inside });
  }
  return { ...book, items: book.items.map((i) => (texts.has(i.id) && texts.get(i.id) !== i.text ? { ...i, text: texts.get(i.id) ?? '' } : i)), toc: top };
}
/** An entry in the tree by its place, such as [2, 0]. */
export type At = readonly number[];
export function changeEntry(list: readonly Entry[], at: At, change: (e: Entry) => Entry | null): Entry[] {
  const [i, ...rest] = at;
  return list.flatMap((e, k) => {
    if (k !== i) return [e];
    if (rest.length) return [{ ...e, inside: changeEntry(e.inside, rest, change) }];
    const next = change(e);
    return next ? [next] : [];
  });
}
export const entryAt = (list: readonly Entry[], at: At): Entry | undefined => at.reduce<{ inside: readonly Entry[] } | undefined>((e, i) => e?.inside[i], { inside: list }) as Entry | undefined;
/** Moves an entry up, down, a level in or a level out. */
export function moveEntry(list: readonly Entry[], at: At, how: 'up' | 'down' | 'in' | 'out'): { list: Entry[]; at: At } {
  const own = entryAt(list, at);
  const i = at[at.length - 1];
  const parent = at.slice(0, -1);
  if (!own) return { list: [...list], at };
  const around = parent.length ? (entryAt(list, parent)?.inside ?? []) : list;
  const put = (inside: readonly Entry[]): Entry[] => (parent.length ? changeEntry(list, parent, (e) => ({ ...e, inside })) : [...inside]);
  if (how === 'up' || how === 'down') {
    const to = i + (how === 'up' ? -1 : 1);
    if (to < 0 || to >= around.length) return { list: [...list], at };
    const next = [...around];
    [next[i], next[to]] = [next[to], next[i]];
    return { list: put(next), at: [...parent, to] };
  }
  if (how === 'in') {
    if (!i) return { list: [...list], at };
    const above = around[i - 1];
    return { list: put([...around.slice(0, i - 1), { ...above, inside: [...above.inside, own] }, ...around.slice(i + 1)]), at: [...parent, i - 1, above.inside.length] };
  }
  if (!parent.length) return { list: [...list], at };
  // What came after it on its level becomes its own.
  const raised = { ...own, inside: [...own.inside, ...around.slice(i + 1)] };
  const up = parent.slice(0, -1);
  const k = parent[parent.length - 1];
  const rest = changeEntry(list, parent, (e) => ({ ...e, inside: around.slice(0, i) }));
  const level = up.length ? (entryAt(rest, up)?.inside ?? []) : rest;
  const next = [...level.slice(0, k + 1), raised, ...level.slice(k + 1)];
  return { list: up.length ? changeEntry(rest, up, (e) => ({ ...e, inside: next })) : next, at: [...up, k + 1] };
}

/* ----------------------------------------------------------------- find and replace -- */

export interface Search {
  readonly find: string;
  readonly to: string;
  readonly pattern: boolean;
  readonly exact: boolean;
  /** Whole words only. */
  readonly whole: boolean;
  /** Only the text people read, not the marks. */
  readonly words: boolean;
}
export function searchPattern(s: Search): RegExp {
  const body = s.pattern ? s.find : escapeRegExp(s.find);
  return new RegExp(s.whole ? `(?<![\\p{L}\\p{N}_])(?:${body})(?![\\p{L}\\p{N}_])` : body, `gu${s.exact ? '' : 'i'}${s.pattern ? 'm' : ''}`);
}
/** Stretches of a page between its marks. */
function* stretches(text: string): Generator<[number, number]> {
  const from = BODY.exec(text)?.index ?? 0;
  const marks = /<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<[^>]*>/gi;
  marks.lastIndex = from;
  let at = from;
  for (let m = marks.exec(text); m; m = marks.exec(text)) {
    if (m.index > at) yield [at, m.index];
    at = m.index + m[0].length;
  }
  if (at < text.length) yield [at, text.length];
}
export interface Found {
  readonly item: string;
  readonly from: number;
  readonly to: number;
  readonly around: readonly [string, string, string];
}
export function findAll(items: readonly Item[], s: Search, most = 5000): Found[] {
  const out: Found[] = [];
  if (!s.find) return out;
  const re = searchPattern(s);
  for (const i of items) {
    if (i.text === null) continue;
    const text = i.text;
    const parts: Iterable<[number, number]> = s.words && i.type === XHTML ? stretches(text) : [[0, text.length]];
    for (const [a, b] of parts) {
      const part = text.slice(a, b);
      re.lastIndex = 0;
      for (let m = re.exec(part); m; m = re.exec(part)) {
        if (!m[0]) {
          re.lastIndex++;
          continue;
        }
        const from = a + m.index;
        const plain = (t: string) => t.replace(/\s+/g, ' ');
        out.push({ item: i.id, from, to: from + m[0].length, around: [plain(text.slice(Math.max(0, from - 40), from)), plain(m[0]), plain(text.slice(from + m[0].length, from + m[0].length + 60))] });
        if (out.length >= most) return out;
      }
    }
  }
  return out;
}
export function replaceAll(book: Book, ids: ReadonlySet<string>, s: Search): { book: Book; count: number } {
  const re = searchPattern(s);
  // Without patterns the dollar has no meaning of its own.
  const to = s.pattern ? s.to.replace(/\\n/g, '\n').replace(/\\t/g, '\t') : s.to.replace(/\$/g, '$$$$');
  let count = 0;
  const items = book.items.map((i) => {
    if (!ids.has(i.id) || i.text === null) return i;
    const one = (part: string): string => {
      const n = [...part.matchAll(re)].filter((m) => m[0]).length;
      count += n;
      return n ? part.replace(re, to) : part;
    };
    let text = '';
    if (s.words && i.type === XHTML) {
      let at = 0;
      for (const [a, b] of stretches(i.text)) {
        text += i.text.slice(at, a) + one(i.text.slice(a, b));
        at = b;
      }
      text += i.text.slice(at);
    } else text = one(i.text);
    return text === i.text ? i : { ...i, text };
  });
  return { book: count ? { ...book, items } : book, count };
}

/** Files nothing leads to. */
export function unused(book: Book): Item[] {
  const reached = new Set<string>([book.cover, ...pagesOf(book).map((p) => p.path)]);
  const queue = [...pagesOf(book)];
  const overlays = new Set(book.items.map((i) => i.overlay).filter(Boolean));
  for (const i of book.items) if (overlays.has(i.id)) queue.push(i);
  for (const i of queue) reached.add(i.path);
  while (queue.length) {
    const i = queue.pop() as Item;
    changeLinks(i, (t) => {
      const path = t.replace(/#.*$/, '');
      const to = itemAt(book, path);
      if (to && !reached.has(path)) {
        reached.add(path);
        queue.push(to);
      }
      return null;
    });
  }
  return book.items.filter((i) => !reached.has(i.path));
}
export type { Element };
