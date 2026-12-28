/** Other kinds of books and documents into an e-book: Kindle, FictionBook, comics, Word, OpenDocument, web pages, Markdown and text. */
import { getOuterHTML, textContent } from 'domutils';
import { strFromU8, unzipSync } from 'fflate';
import { parseDocument } from 'htmlparser2';
import { markdownLines, textLines, toChapters } from '../podcast/manuscript';
import {
  type Book,
  bookOf,
  decodeText,
  type Element,
  type Entry,
  extension,
  freePath,
  type Item,
  newItem,
  newMeta,
  openEpub,
  parseXml,
  relative,
  resolved,
  STYLE,
  typeOf,
  walk,
  withCover,
  XHTML,
} from './book';
import { docxHtml } from './docx-html';
import { bodyOf, headingPlaces, headingsOf, splitAt, tocFromHeadings } from './edit';
import { letters, xhtml, xml } from './epub-write';
import { isMobi, readMobi } from './mobi';

type Node = Element['children'][number];
const isEl = (n: Node): n is Element => 'attribs' in n;
const stem = (name: string): string =>
  name
    .replace(/^.*[\\/]/, '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .trim() || 'Book';
const tidy = (t: string): string => t.replace(/\s+/g, ' ').trim();

/** Which headings begin a page of their own: the highest kind that is there more than once. */
export function chapterLevels(levels: readonly number[]): Set<number> {
  const count = (l: number) => levels.filter((x) => x === l).length;
  for (let l = 1; l <= 4; l++) if (count(l) > 1) return new Set(Array.from({ length: l }, (_, i) => i + 1));
  return new Set([1]);
}
/** One long page becomes a book: cut at its headings, with contents. */
export function longPage(meta: Book['meta'], html: string, files: readonly { path: string; type: string; data: Uint8Array }[] = [], css = STYLE): Book {
  const items = files.map((f): Item => ({ id: '', path: f.path, type: f.type, text: null, data: f.data, props: [], overlay: '' }));
  const path = 'text/page-001.xhtml';
  // Pictures lie beside the pages' folder.
  const own = new Set(files.map((f) => f.path));
  const body = xhtml(html).replace(/(\ssrc=")([^"]+)"/g, (all, a: string, h: string) => (own.has(h) ? `${a}${relative(path, h)}"` : all));
  let book = bookOf(meta, [{ path, title: meta.title, body }], items, css);
  const levels = headingsOf(book).map((h) => h.level);
  const page = book.items.find((i) => i.path === path);
  if (levels.length && page) {
    const cut = chapterLevels(levels);
    book = splitAt(book, page.id, headingPlaces(page.text ?? '', cut));
    // Two levels of contents are enough to find the way.
    const deep = Math.max(...cut);
    book = tocFromHeadings(book, new Set([...cut, deep + 1]));
  }
  // Pages get numbers in the order they are read.
  const names = new Map(book.spine.map((s, i) => [book.items.find((x) => x.id === s.item)?.path ?? '', `text/page-${String(i + 1).padStart(3, '0')}.xhtml`]));
  return renumbered(book, names);
}
function renumbered(book: Book, names: ReadonlyMap<string, string>): Book {
  const to = (h: string): string => {
    const [p, part] = h.split('#');
    return (names.get(p) ?? p) + (part ? `#${part}` : '');
  };
  const entries = (l: readonly Entry[]): Entry[] => l.map((e) => ({ ...e, href: to(e.href), inside: entries(e.inside) }));
  return {
    ...book,
    items: book.items.map((i) => ({
      ...i,
      path: names.get(i.path) ?? i.path,
      // All pages lie in one folder, so only the names in addresses change.
      text:
        i.type === XHTML && i.text
          ? i.text.replace(/(\shref=")([^"#:]+\.xhtml)(#[^"]*)?"/g, (all, a: string, p: string, part = '') =>
              names.has(resolved(i.path, p)) ? `${a}${(names.get(resolved(i.path, p)) ?? '').replace(/^.*\//, '')}${part}"` : all,
            )
          : i.text,
    })),
    toc: entries(book.toc),
  };
}
const linesHtml = (chapters: ReturnType<typeof toChapters>): { title: string; body: string }[] =>
  chapters.map((c) => ({ title: c.title, body: c.blocks.map((b, i) => (b.kind === 'heading' ? `<h${i ? 2 : 1}>${xml(b.text)}</h${i ? 2 : 1}>` : `<p>${xml(b.text)}</p>`)).join('\n') }));

export function fromText(name: string, text: string): Book {
  const chapters = toChapters(textLines(text), stem(name));
  const meta = newMeta({ title: stem(name), language: guessLanguage(text) });
  return bookOf(meta, linesHtml(chapters.length ? chapters : [{ title: meta.title, blocks: [] }]));
}
/** Lines of a PDF or another source without marks. */
export const fromLines = fromText;

export async function fromMarkdown(name: string, text: string): Promise<Book> {
  const { marked } = await import('marked');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text.replace(/\r\n?/g, '\n'));
  const of = (k: string) => new RegExp(`^${k}:\\s*["']?(.+?)["']?\\s*$`, 'im').exec(front?.[1] ?? '')?.[1] ?? '';
  const body = front ? text.replace(/\r\n?/g, '\n').slice(front[0].length) : text;
  const lines = markdownLines(body);
  const first = lines.filter((l) => l.level === 1);
  const author = of('author');
  return longPage(
    newMeta({
      title: of('title') || (first.length === 1 ? first[0].text : stem(name)),
      language: of('lang(?:uage)?') || guessLanguage(body),
      people: author ? [{ name: author, role: 'aut', fileAs: '' }] : [],
    }),
    await marked.parse(body),
  );
}
export function fromHtml(name: string, html: string, files: readonly { path: string; type: string; data: Uint8Array }[] = []): Book {
  const doc = parseDocument(html, { decodeEntities: true });
  const all = [...walk(doc.children)];
  const meta = (n: string) => all.find((e) => e.name === 'meta' && (e.attribs.name ?? e.attribs.property ?? '').toLowerCase() === n)?.attribs.content ?? '';
  const author = meta('author');
  // What a page has around its text does not belong into a book.
  const main = all.find((e) => e.name === 'article') ?? all.find((e) => e.name === 'main') ?? all.find((e) => e.name === 'body');
  const drop = (nodes: Node[]): Node[] =>
    nodes.filter((n) => {
      if (n.type === 'comment') return false;
      if (!isEl(n)) return true;
      if (/^(script|style|nav|noscript|iframe|form|button|input|select|template|link|meta|title)$/.test(n.name)) return false;
      n.children = drop(n.children as Node[]) as typeof n.children;
      return true;
    });
  const body = getOuterHTML(drop([...((main?.children ?? doc.children) as Node[])]));
  // Pictures that are written into the page itself become files.
  const own = [...files];
  const out = body.replace(/src="data:(image\/[\w+.-]+);base64,([^"]+)"/g, (_, type: string, b: string) => {
    const path = `images/picture-${own.length + 1}.${{ 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' }[type] ?? type.slice(6)}`;
    own.push({ path, type, data: Uint8Array.from(atob(b.replace(/\s/g, '')), (c) => c.charCodeAt(0)) });
    return `src="${path}"`;
  });
  const title = tidy(textContent(all.find((e) => e.name === 'title') ?? [])) || meta('og:title');
  return longPage(
    newMeta({
      title: title || stem(name),
      language: all.find((e) => e.name === 'html')?.attribs.lang || guessLanguage(body),
      description: meta('description'),
      people: author ? [{ name: author, role: 'aut', fileAs: '' }] : [],
    }),
    out,
    own,
  );
}
export function fromDocx(name: string, files: Record<string, Uint8Array>): Book {
  const d = docxHtml(files);
  return longPage(newMeta({ title: d.title || stem(name), language: d.language || guessLanguage(d.html), people: d.author ? [{ name: d.author, role: 'aut', fileAs: '' }] : [] }), d.html, d.files);
}
export function fromOdt(name: string, files: Record<string, Uint8Array>): Book {
  if (!files['content.xml']) throw new Error('This file has no text document inside.');
  const doc = parseXml(strFromU8(files['content.xml']));
  const styles = new Map<string, Element>();
  for (const src of [files['styles.xml'], files['content.xml']]) if (src) for (const e of walk(parseXml(strFromU8(src)).children)) if (e.name === 'style:style') styles.set(e.attribs['style:name'], e);
  const look = (n: string): { b: boolean; i: boolean; up: string; center: boolean; quote: boolean } => {
    const e = styles.get(n);
    const t = e && [...walk(e.children as Node[])].find((x) => x.name === 'style:text-properties')?.attribs;
    const p = e && [...walk(e.children as Node[])].find((x) => x.name === 'style:paragraph-properties')?.attribs;
    return {
      b: t?.['fo:font-weight'] === 'bold',
      i: t?.['fo:font-style'] === 'italic',
      up: /^super|^\d/.test(t?.['style:text-position'] ?? '') ? 'sup' : /^sub|^-/.test(t?.['style:text-position'] ?? '') ? 'sub' : '',
      center: p?.['fo:text-align'] === 'center',
      quote: /quot/i.test(`${n} ${e?.attribs['style:parent-style-name'] ?? ''}`),
    };
  };
  const pictures = new Map<string, { path: string; type: string; data: Uint8Array }>();
  const notes: string[] = [];
  const go = (nodes: readonly Node[]): string =>
    nodes
      .map((n): string => {
        if (n.type === 'text') return xml(n.data);
        if (!isEl(n)) return '';
        const inner = () => go(n.children as Node[]);
        switch (n.name) {
          case 'text:h': {
            const l = Math.min(6, Number(n.attribs['text:outline-level']) || 1);
            return `<h${l}>${inner()}</h${l}>`;
          }
          case 'text:p': {
            const s = look(n.attribs['text:style-name'] ?? '');
            const t = inner();
            if (!t.trim()) return '';
            if (/^<img\b[^>]*\/>$/.test(t.trim())) return `<figure>${t}</figure>`;
            const p = `<p${s.center ? ' style="text-align: center; text-indent: 0"' : ''}>${s.b ? `<strong>${t}</strong>` : s.i ? `<em>${t}</em>` : t}</p>`;
            return s.quote ? `<blockquote>${p}</blockquote>` : p;
          }
          case 'text:span': {
            const s = look(n.attribs['text:style-name'] ?? '');
            let t = inner();
            if (s.up) t = `<${s.up}>${t}</${s.up}>`;
            if (s.i) t = `<em>${t}</em>`;
            return s.b ? `<strong>${t}</strong>` : t;
          }
          case 'text:a':
            return `<a href="${xml(n.attribs['xlink:href'] ?? '')}">${inner()}</a>`;
          case 'text:s':
            return ' '.repeat(Number(n.attribs['text:c']) || 1);
          case 'text:tab':
            return ' ';
          case 'text:line-break':
            return '<br/>';
          case 'text:list': {
            const e = [...styles.values(), ...walk(doc.children)].find((x) => x.name === 'text:list-style' && x.attribs['style:name'] === n.attribs['text:style-name']);
            const tag = e && (e.children as Node[]).filter(isEl)[0]?.name === 'text:list-level-style-number' ? 'ol' : 'ul';
            return `<${tag}>${(n.children as Node[])
              .filter(isEl)
              .map((i) => `<li>${go(i.children as Node[]).replace(/^<p>([\s\S]*?)<\/p>/, '$1')}</li>`)
              .join('')}</${tag}>`;
          }
          case 'table:table':
            return `<table>${[...walk(n.children as Node[])]
              .filter((r) => r.name === 'table:table-row')
              .map(
                (r) =>
                  `<tr>${(r.children as Node[])
                    .filter(isEl)
                    .filter((c) => c.name === 'table:table-cell')
                    .map(
                      (c) =>
                        `<td${Number(c.attribs['table:number-columns-spanned']) > 1 ? ` colspan="${c.attribs['table:number-columns-spanned']}"` : ''}${Number(c.attribs['table:number-rows-spanned']) > 1 ? ` rowspan="${c.attribs['table:number-rows-spanned']}"` : ''}>${go(c.children as Node[])}</td>`,
                    )
                    .join('')}</tr>`,
              )
              .join('')}</table>`;
          case 'text:note': {
            const body = [...walk(n.children as Node[])].find((x) => x.name === 'text:note-body');
            notes.push(go((body?.children ?? []) as Node[]));
            const k = notes.length;
            return `<sup><a epub:type="noteref" role="doc-noteref" id="ref-${k}" href="#note-${k}">${k}</a></sup>`;
          }
          case 'draw:frame': {
            const img = [...walk(n.children as Node[])].find((x) => x.name === 'draw:image');
            const path = img?.attribs['xlink:href']?.replace(/^\.\//, '') ?? '';
            const words = textContent([...walk(n.children as Node[])].find((x) => x.name === 'svg:desc' || x.name === 'svg:title') ?? []).trim();
            const data = files[path];
            if (!data || !typeOf(path).startsWith('image/')) return inner();
            const own = `images/${path.replace(/^.*\//, '')}`;
            pictures.set(own, { path: own, type: typeOf(path), data });
            return `<img src="${own}" alt="${xml(words)}"/>`;
          }
          case 'text:table-of-content':
          case 'text:tracked-changes':
          case 'text:sequence-decls':
          case 'office:annotation':
            return '';
          default:
            return inner();
        }
      })
      .join('');
  const root = [...walk(doc.children)].find((e) => e.name === 'office:text');
  let html = go((root?.children ?? []) as Node[]);
  if (notes.length)
    html += `<section class="footnotes">${notes.map((t, i) => `<aside epub:type="footnote" role="doc-footnote" id="note-${i + 1}">${t.replace(/^<p([^>]*)>/, `<p$1>${i + 1}. `)}</aside>`).join('')}</section>`;
  const about = files['meta.xml'] ? parseXml(strFromU8(files['meta.xml'])) : null;
  const of = (n: string) => (about ? textContent([...walk(about.children)].find((e) => e.name === n) ?? []).trim() : '');
  const author = of('meta:initial-creator') || of('dc:creator');
  return longPage(newMeta({ title: of('dc:title') || stem(name), language: of('dc:language') || guessLanguage(html), people: author ? [{ name: author, role: 'aut', fileAs: '' }] : [] }), html, [
    ...pictures.values(),
  ]);
}

/* ---------------------------------------------------------------- FictionBook -- */

export function fromFb2(name: string, text: string): Book {
  const doc = parseXml(text);
  const all = [...walk(doc.children)];
  const info = all.find((e) => e.name === 'title-info');
  const inInfo = info ? [...walk(info.children as Node[])] : [];
  const publish = all.find((e) => e.name === 'publish-info');
  const say = (list: readonly Element[], n: string) => tidy(textContent(list.find((e) => e.name === n) ?? []));
  const href = (e: Element | undefined) => (Object.entries(e?.attribs ?? {}).find(([k]) => k === 'href' || k.endsWith(':href'))?.[1] ?? '').replace(/^#/, '');
  const files = new Map<string, Item>();
  for (const b of all.filter((e) => e.name === 'binary')) {
    const id = b.attribs.id ?? '';
    const type = (b.attribs['content-type'] ?? 'image/jpeg').replace('image/jpg', 'image/jpeg');
    let data: Uint8Array;
    try {
      data = Uint8Array.from(atob(textContent(b).replace(/\s/g, '')), (c) => c.charCodeAt(0));
    } catch {
      continue;
    }
    files.set(id, {
      id: '',
      path: `images/${id.replace(/[^\w.-]+/g, '-').replace(/\.\w+$/, '')}.${{ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' }[type] ?? 'jpg'}`,
      type,
      text: null,
      data,
      props: [],
      overlay: '',
    });
  }
  const person = (e: Element, role: string) => {
    const of = (n: string) => tidy(textContent((e.children as Node[]).filter(isEl).find((x) => x.name === n) ?? []));
    const full = tidy([of('first-name'), of('middle-name'), of('last-name')].join(' ')) || of('nickname');
    return { name: full, role, fileAs: of('last-name') && of('first-name') ? `${of('last-name')}, ${tidy(`${of('first-name')} ${of('middle-name')}`)}` : '' };
  };
  const seq = inInfo.find((e) => e.name === 'sequence');
  const meta = newMeta({
    title: say(inInfo, 'book-title') || stem(name),
    language: say(inInfo, 'lang') || 'ru',
    people: [...inInfo.filter((e) => e.name === 'author').map((e) => person(e, 'aut')), ...inInfo.filter((e) => e.name === 'translator').map((e) => person(e, 'trl'))].filter((p) => p.name),
    description: tidy(textContent(inInfo.find((e) => e.name === 'annotation') ?? [])),
    subjects: inInfo.filter((e) => e.name === 'genre').map((e) => tidy(textContent(e)).replace(/_/g, ' ')),
    publisher: publish ? say([...walk(publish.children as Node[])], 'publisher') : '',
    isbn: publish ? say([...walk(publish.children as Node[])], 'isbn') : '',
    date: inInfo.find((e) => e.name === 'date')?.attribs.value ?? '',
    series: seq?.attribs.name ?? '',
    number: seq?.attribs.number ?? '',
  });
  const NOTES = 'text/notes.xhtml';
  const pages: { path: string; title: string; body: string; level: number; type?: string }[] = [];
  const at = new Map<string, string>();
  const TAGS: Record<string, string> = {
    p: 'p',
    emphasis: 'em',
    strong: 'strong',
    strikethrough: 's',
    sub: 'sub',
    sup: 'sup',
    code: 'code',
    poem: 'div class="poem"',
    stanza: 'div class="stanza"',
    v: 'p class="verse"',
    epigraph: 'blockquote class="epigraph"',
    cite: 'blockquote',
    'text-author': 'p class="author"',
    subtitle: 'h4',
    table: 'table',
    tr: 'tr',
    td: 'td',
    th: 'th',
    date: 'p',
    annotation: 'div',
  };
  const inline = (nodes: readonly Node[], page: string, level: number): string =>
    nodes
      .map((n): string => {
        if (n.type === 'text') return xml(n.data);
        if (!isEl(n)) return '';
        const id = n.attribs.id ? ` id="${xml(n.attribs.id)}"` : '';
        if (n.attribs.id) at.set(n.attribs.id, page);
        const inner = () => inline(n.children as Node[], page, level);
        if (n.name === 'image') {
          const f = files.get(href(n));
          return f ? `<img${id} src="../${f.path}" alt="${xml(n.attribs.alt ?? n.attribs.title ?? '')}"/>` : '';
        }
        if (n.name === 'a')
          return `<a${id} href="@${xml(href(n))}"${n.attribs.type === 'note' ? ' epub:type="noteref" role="doc-noteref"' : ''}>${n.attribs.type === 'note' ? `<sup>${inner()}</sup>` : inner()}</a>`;
        if (n.name === 'empty-line') return '<br/>';
        if (n.name === 'title')
          return `<h${Math.min(6, level)}${id}>${(n.children as Node[])
            .filter(isEl)
            .filter((c) => c.name === 'p')
            .map((c) => inline(c.children as Node[], page, level))
            .join('<br/>')}</h${Math.min(6, level)}>`;
        if (n.name === 'section') return `<section${id}>${inline(n.children as Node[], page, level + 1)}</section>`;
        const tag = TAGS[n.name];
        return tag ? `<${tag}${id}>${inner()}</${tag.split(' ')[0]}>` : inner();
      })
      .join('');
  const titleOf = (e: Element): string => {
    const t = (e.children as Node[]).filter(isEl).find((c) => c.name === 'title');
    return t
      ? tidy(
          (t.children as Node[])
            .filter(isEl)
            .map((p) => textContent(p))
            .join(' '),
        )
      : '';
  };
  const bodies = all.filter((e) => e.name === 'body');
  for (const b of bodies) {
    const notes = /note|comment/i.test(b.attribs.name ?? '');
    if (notes) {
      pages.push({
        path: NOTES,
        title: titleOf(b) || 'Notes',
        body: `<h1>${xml(titleOf(b) || 'Notes')}</h1>${(b.children as Node[])
          .filter(isEl)
          .filter((c) => c.name === 'section')
          .map((s) => {
            if (s.attribs.id) at.set(s.attribs.id, NOTES);
            return `<aside epub:type="footnote" role="doc-footnote"${s.attribs.id ? ` id="${xml(s.attribs.id)}"` : ''}>${inline(
              (s.children as Node[]).filter((c) => !isEl(c) || c.name !== 'title'),
              NOTES,
              3,
            ).replace(/^\s*<p>/, `<p>${xml(titleOf(s))}. `)}</aside>`;
          })
          .join('')}`,
        level: 0,
      });
      continue;
    }
    const page = () => `text/page-${String(pages.length + 1).padStart(3, '0')}.xhtml`;
    // A section with sections in it is a part: its beginning is a page, and so is every chapter.
    const take = (e: Element, level: number) => {
      const kids = (e.children as Node[]).filter((c) => !isEl(c) || c.name !== 'section');
      const subs = (e.children as Node[]).filter(isEl).filter((c) => c.name === 'section');
      const deep = level < 3 && subs.length > 0 && subs.some((s) => textContent(s).length > 3000);
      const path = page();
      if (e.attribs.id) at.set(e.attribs.id, path);
      const inner = inline(deep ? kids : (e.children as Node[]), path, 1);
      const own = inner.trim() && e.attribs.id ? `<section id="${xml(e.attribs.id)}">${inner}</section>` : inner;
      if (own.trim()) pages.push({ path, title: titleOf(e) || (e === b ? meta.title : ''), body: own, level });
      if (deep) for (const s of subs) take(s, level + (own.trim() && e !== b ? 1 : 0));
    };
    const subs = (b.children as Node[]).filter(isEl).filter((c) => c.name === 'section');
    if (subs.length) {
      const before = (b.children as Node[]).filter((c) => !isEl(c) || c.name !== 'section');
      const path = page();
      const own = inline(before, path, 1);
      if (own.trim()) pages.push({ path, title: titleOf(b) || meta.title, body: own, level: 1, type: 'titlepage' });
      for (const s of subs) take(s, 1);
    } else take(b, 1);
  }
  const done = pages.map((p) => ({
    ...p,
    body: p.body.replace(/href="@([^"]*)"/g, (_, id: string) => {
      const to = at.get(id);
      return to ? `href="${relative(p.path, `${to}#${id}`)}"` : /^https?:/.test(id) ? `href="${id}"` : 'href="#"';
    }),
  }));
  const cover = files.get(
    href(
      inInfo
        .filter((e) => e.name === 'coverpage')
        .flatMap((e) => [...walk(e.children as Node[])])
        .find((e) => e.name === 'image'),
    ),
  );
  const css = `${STYLE}.verse { text-indent: 0; margin-left: 2em; }\n.stanza { margin: 0.8em 0; }\n.author { text-align: right; font-style: italic; }\n.epigraph { margin-left: 40%; font-size: 0.9em; }\n`;
  const book = bookOf(
    meta,
    done,
    [...files.values()].filter((f) => f !== cover),
    css,
  );
  return cover?.data ? withCover(book, cover.data, cover.type) : book;
}

/* --------------------------------------------------------------------- comics -- */

/** Width and height of a picture, from its first bytes. */
export function sizeOf(b: Uint8Array): [number, number] | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const s = String.fromCharCode(...b.subarray(0, 16));
  if (s.startsWith('\u0089PNG')) return [v.getUint32(16), v.getUint32(20)];
  if (s.startsWith('GIF8')) return [v.getUint16(6, true), v.getUint16(8, true)];
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') {
    const kind = s.slice(12, 16);
    if (kind === 'VP8X') return [1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))];
    if (kind === 'VP8 ') return [v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff];
    if (kind === 'VP8L') return [1 + (((b[22] & 0x3f) << 8) | b[21]), 1 + (((b[24] & 0xf) << 10) | (b[23] << 2) | (b[22] >> 6))];
  }
  if (b[0] === 0xff && b[1] === 0xd8)
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [v.getUint16(i + 7), v.getUint16(i + 5)];
      i += m === 0xff ? 1 : 2 + (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) ? 0 : v.getUint16(i + 2));
    }
  return null;
}
const natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export function fromComic(name: string, files: Record<string, Uint8Array>): Book {
  const pictures = Object.keys(files)
    .filter((n) => /\.(jpe?g|png|gif|webp)$/i.test(n) && !/(^|\/)(__MACOSX|\.)/.test(n))
    .sort(natural.compare);
  if (!pictures.length) throw new Error('There are no pictures in this file.');
  const about = Object.keys(files).find((n) => /(^|\/)comicinfo\.xml$/i.test(n));
  const doc = about ? parseXml(decodeText(files[about])) : null;
  const of = (n: string) => (doc ? tidy(textContent([...walk(doc.children)].find((e) => e.name.toLowerCase() === n) ?? [])) : '');
  const people = (['writer:aut', 'penciller:art', 'inker:art', 'colorist:clr', 'letterer:ill', 'coverartist:cov', 'editor:edt', 'translator:trl'] as const).flatMap((p) => {
    const [n, role] = p.split(':');
    return of(n)
      .split(/\s*,\s*/)
      .filter(Boolean)
      .map((x) => ({ name: x, role, fileAs: '' }));
  });
  const [series, number] = [of('series'), of('number')];
  const meta = newMeta({
    title: of('title') || (series ? `${series}${number ? ` ${number}` : ''}` : stem(name)),
    series,
    number,
    people,
    publisher: of('publisher'),
    description: of('summary'),
    language: of('languageiso') || 'en',
    date: of('year') ? [of('year'), of('month').padStart(2, '0'), of('day').padStart(2, '0')].filter((x) => x && x !== '00').join('-') : '',
    subjects: of('genre')
      .split(/\s*,\s*/)
      .filter(Boolean),
  });
  let book: Book = { items: [], spine: [], toc: [], landmarks: [], pages: [], meta, cover: '', rtl: /RightToLeft/i.test(of('manga')), fixed: true, version: '3.0' };
  const digits = String(pictures.length).length;
  for (const [i, n] of pictures.entries()) {
    const k = String(i + 1).padStart(Math.max(3, digits), '0');
    const [w, h] = sizeOf(files[n]) ?? [1000, 1500];
    const picture = newItem(book, `images/${k}.${extension(n).replace('jpeg', 'jpg')}`, { data: files[n], text: null });
    book = { ...book, items: [...book.items, picture] };
    const path = `text/${k}.xhtml`;
    const page = newItem(book, path, {
      text: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" lang="${xml(meta.language)}" xml:lang="${xml(meta.language)}">\n<head>\n<meta charset="utf-8"/>\n<title>${i + 1}</title>\n<meta name="viewport" content="width=${w}, height=${h}"/>\n<style>html, body { margin: 0; padding: 0; } img { display: block; width: ${w}px; height: ${h}px; }</style>\n</head>\n<body><img src="../${picture.path}" alt="Page ${i + 1}"/></body>\n</html>\n`,
    });
    book = { ...book, items: [...book.items, page], spine: [...book.spine, { item: page.id, linear: true, props: w > h ? ['rendition:page-spread-center'] : [] }] };
    if (!i) book = { ...book, cover: picture.path };
  }
  // Folders are chapters; without folders the beginning is all there is.
  const chapters = new Map<string, number>();
  pictures.forEach((p, i) => {
    const f = p.split('/').slice(0, -1).join(' / ');
    if (!chapters.has(f)) chapters.set(f, i);
  });
  const path = (i: number) => book.items.find((x) => x.id === book.spine[i].item)?.path ?? '';
  return { ...book, toc: chapters.size > 1 ? [...chapters].map(([t, i]) => ({ title: t || meta.title, href: path(i), inside: [] })) : [{ title: meta.title, href: path(0), inside: [] }] };
}

/* --------------------------------------------------------------------- Kindle -- */

export function fromMobi(bytes: Uint8Array): Book {
  const m = readMobi(bytes);
  const meta = newMeta({
    title: m.title,
    people: m.authors.map((a) => ({ name: /^[^,]+, [^,]+$/.test(a) ? a.split(', ').reverse().join(' ') : a, role: 'aut', fileAs: /^[^,]+, [^,]+$/.test(a) ? a : '' })),
    publisher: m.publisher,
    description: m.description,
    isbn: m.isbn,
    subjects: m.subjects,
    date: m.date,
    rights: m.rights,
    language: m.language,
  });
  let book: Book = { items: [], spine: [], toc: [], landmarks: [], pages: [], meta, cover: m.cover, rtl: m.rtl, fixed: m.fixed, version: '3.0' };
  const css = m.kf8 ? '' : 'styles/style.css';
  if (css) book = { ...book, items: [newItem(book, css, { text: STYLE })] };
  for (const f of m.files) {
    const text = f.type === 'text/css' || f.type === 'image/svg+xml' ? decodeText(f.data) : null;
    book = { ...book, items: [...book.items, newItem(book, f.path, { type: f.type, text, data: text === null ? f.data : null })] };
  }
  m.pages.forEach((p, i) => {
    let text = p.text;
    if (m.kf8) {
      const doc = parseDocument(text, { decodeEntities: true });
      const html = [...walk(doc.children)].find((e) => e.name === 'html');
      if (html) {
        html.attribs.xmlns = 'http://www.w3.org/1999/xhtml';
        html.attribs['xmlns:epub'] = 'http://www.idpf.org/2007/ops';
        text = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n${xhtml(letters(getOuterHTML(html, { xmlMode: true, encodeEntities: 'utf8' })))}\n`;
      }
    } else {
      const title = m.toc.find((e) => e.href.startsWith(p.path))?.title ?? m.title;
      text = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${xml(m.language)}" xml:lang="${xml(m.language)}">\n<head>\n<meta charset="utf-8"/>\n<title>${xml(title || `Part ${i + 1}`)}</title>\n<link rel="stylesheet" type="text/css" href="${relative(p.path, css)}"/>\n</head>\n<body>\n${wrapped(xhtml(text))}\n</body>\n</html>\n`;
    }
    const item = newItem(book, freePath(book, p.path), { text });
    book = { ...book, items: [...book.items, item], spine: [...book.spine, { item: item.id, linear: true, props: [] }] };
  });
  type Open = { title: string; href: string; inside: Open[] };
  const top: Open[] = [];
  const open: { level: number; list: Open[] }[] = [{ level: 0, list: top }];
  for (const e of m.toc) {
    while (open.length > 1 && open[open.length - 1].level >= e.level) open.pop();
    const x: Open = { title: e.title, href: e.href, inside: [] };
    open[open.length - 1].list.push(x);
    open.push({ level: e.level, list: x.inside });
  }
  book = { ...book, toc: top };
  return top.length ? book : tocFromHeadings(book, new Set([1, 2]));
}
/** Words that stand alone in the body belong into a paragraph. */
function wrapped(body: string): string {
  const doc = parseXml(`<x>${body}</x>`);
  const root = doc.children.find(isEl);
  if (!root) return body;
  const BLOCK = /^(address|blockquote|div|dl|h[1-6]|hr|ol|p|pre|table|ul|section|aside|figure)$/i;
  let out = '';
  let line = '';
  const flush = () => {
    if (line.replace(/<[^>]*>|\s/g, '') || /<img/i.test(line)) out += `<p>${line.trim()}</p>\n`;
    else out += line.trim();
    line = '';
  };
  for (const n of root.children as Node[]) {
    const html = letters(getOuterHTML(n, { xmlMode: true, encodeEntities: 'utf8' }));
    if (isEl(n) && BLOCK.test(n.name)) {
      flush();
      out += `${html}\n`;
    } else line += html;
  }
  flush();
  return out;
}

/* ------------------------------------------------------------------------ any -- */

/** The language by its letters; Latin letters count as English until somebody says otherwise. */
export function guessLanguage(text: string): string {
  const t = text.replace(/<[^>]+>/g, '').slice(0, 20000);
  const n = (re: RegExp) => t.match(re)?.length ?? 0;
  const list: [string, number][] = [
    ['hi', n(/[\u0900-\u097f]/g)],
    ['bn', n(/[\u0980-\u09ff]/g)],
    ['pa', n(/[\u0a00-\u0a7f]/g)],
    ['gu', n(/[\u0a80-\u0aff]/g)],
    ['or', n(/[\u0b00-\u0b7f]/g)],
    ['ta', n(/[\u0b80-\u0bff]/g)],
    ['te', n(/[\u0c00-\u0c7f]/g)],
    ['kn', n(/[\u0c80-\u0cff]/g)],
    ['ml', n(/[\u0d00-\u0d7f]/g)],
    ['ur', n(/[\u0600-\u06ff]/g)],
    ['ru', n(/[\u0400-\u04ff]/g)],
    ['ja', n(/[\u3040-\u30ff]/g) * 3],
    ['zh', n(/[\u4e00-\u9fff]/g)],
    ['ko', n(/[\uac00-\ud7af]/g)],
    ['en', n(/[a-z]/gi) * 0.6],
  ];
  return list.sort((a, b) => b[1] - a[1])[0][1] > 0 ? list[0][0] : 'en';
}
export const ACCEPT = '.epub,.kepub,.mobi,.azw,.azw3,.prc,.fb2,.cbz,.docx,.odt,.html,.htm,.xhtml,.md,.markdown,.txt,.zip';
/** Any book or document as an e-book.  Copy-protected books are refused. */
export async function toBook(name: string, bytes: Uint8Array): Promise<Book> {
  if (isMobi(bytes)) return fromMobi(bytes);
  const ext = extension(name);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(bytes);
    } catch {
      throw new Error(`${name} cannot be unpacked; it may be damaged.`);
    }
    const names = Object.keys(files);
    if (files['META-INF/container.xml'] || names.some((n) => n.endsWith('.opf'))) return openEpub(bytes);
    if (names.some((n) => n.startsWith('word/'))) return fromDocx(name, files);
    if (files['content.xml']) return fromOdt(name, files);
    const fb2 = names.find((n) => n.toLowerCase().endsWith('.fb2'));
    if (fb2) return fromFb2(fb2, decodeText(files[fb2]));
    const page = names.find((n) => /(^|\/)index\.html?$/i.test(n)) ?? names.find((n) => /\.html?$/i.test(n));
    if (page && ext !== 'cbz')
      return fromHtml(
        name,
        decodeText(files[page]),
        names
          .filter((n) => typeOf(n).startsWith('image/'))
          .map((n) => ({ path: n.startsWith(page.replace(/[^/]*$/, '')) ? n.slice(page.replace(/[^/]*$/, '').length) : n, type: typeOf(n), data: files[n] })),
      );
    return fromComic(name, files);
  }
  const text = decodeText(bytes);
  if (ext === 'fb2' || /<FictionBook\b/.test(text.slice(0, 2000))) return fromFb2(name, text);
  if (/^(x?html?)$/.test(ext) || /^\s*(<!doctype html|<html)/i.test(text)) return fromHtml(name, text);
  if (/^(md|markdown)$/.test(ext)) return fromMarkdown(name, text);
  if (text.includes('\0')) throw new Error(`${name} is no book or document that can be opened here.`);
  return fromText(name, text);
}
export { bodyOf };
