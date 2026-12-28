/** A book as one web page, as text, as Markdown, and as a shelf that e-readers can open over the network (OPDS). */
import { type Book, type Entry, itemAt, pagesOf, plainText, relative, resolved, XHTML } from './book';
import { bodyOf, changeLinks } from './edit';
import { xml } from './epub-write';

const base64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const partOf = (path: string): string =>
  `p-${path
    .replace(/^.*\//, '')
    .replace(/\.[^.]+$/, '')
    .replace(/[^\w-]+/g, '-')}`;

/** Everything on one page that needs no other file.  Ids get the name of their page in front, so that they stay single. */
export function toOnePage(book: Book, how: { contents?: boolean; cover?: boolean } = {}): string {
  const names = new Map<string, string>();
  const used = new Set<string>();
  for (const p of pagesOf(book)) {
    let n = partOf(p.path);
    while (used.has(n)) n += '-x';
    used.add(n);
    names.set(p.path, n);
  }
  const files = new Map<string, string>();
  const inline = (path: string): string => {
    if (!files.has(path)) {
      const i = itemAt(book, path);
      files.set(path, i ? `data:${i.type};base64,${base64(i.data ?? new TextEncoder().encode(i.text ?? ''))}` : '');
    }
    return files.get(path) ?? '';
  };
  const link = (t: string): string | null => {
    const [path, part] = t.split('#');
    if (names.has(path)) return `#${names.get(path)}${part ? `-${part}` : ''}`;
    return itemAt(book, path) ? inline(path) : null;
  };
  const styles = new Set<string>();
  for (const p of pagesOf(book))
    for (const m of (p.text ?? '').matchAll(/<link\b[^>]*rel\s*=\s*["']stylesheet["'][^>]*>/gi)) styles.add(resolved(p.path, /href\s*=\s*["']([^"']+)/i.exec(m[0])?.[1] ?? ''));
  // Rules for the page as a whole hold for every part here.
  const css = [...styles]
    .map((s) => itemAt(book, s))
    .filter((i) => i?.text)
    .map((i) => (i ? changeLinks(i, (t) => (itemAt(book, t) ? inline(t) : null)) : ''))
    .join('\n')
    .replace(/@charset[^;]*;/gi, '')
    .replace(/(^|[}\s,])body(?=[\s,{.:#])/g, '$1.book-part');
  const parts = pagesOf(book).map((p) => {
    const name = names.get(p.path) ?? '';
    const own = { ...p, text: bodyOf(p.text ?? '') };
    const text = changeLinks(own, link).replace(/(\sid\s*=\s*["'])([^"']+)/g, (_, a: string, id: string) => `${a}${name}-${id}`);
    return `<section class="book-part" id="${name}">\n${text.trim()}\n</section>`;
  });
  const list = (l: readonly Entry[]): string =>
    `<ol>${l.map((e) => `<li>${e.href ? `<a href="${xml(link(e.href) ?? '#')}">${xml(e.title)}</a>` : xml(e.title)}${e.inside.length ? list(e.inside) : ''}</li>`).join('')}</ol>`;
  const m = book.meta;
  return `<!DOCTYPE html>
<html lang="${xml(m.language)}"${book.rtl ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${xml(m.title)}</title>
${m.people.length ? `<meta name="author" content="${xml(m.people.map((p) => p.name).join(', '))}">\n` : ''}<style>
${css}
.book-part { max-width: 42em; margin: 0 auto 3em; }
.book-toc { max-width: 42em; margin: 2em auto; }
img, svg { max-width: 100%; height: auto; }
@media print { .book-part { break-before: page; max-width: none; } }
</style>
</head>
<body>
${how.contents !== false && book.toc.length > 1 ? `<nav class="book-toc" aria-label="Contents"><h1>${xml(m.title)}</h1>${list(book.toc)}</nav>\n` : ''}${parts.join('\n')}
</body>
</html>
`;
}
export function toText(book: Book): string {
  const m = book.meta;
  return `${[
    m.title,
    m.people
      .filter((p) => p.role === 'aut')
      .map((p) => p.name)
      .join(', '),
  ]
    .filter(Boolean)
    .join('\n')}\n\n${pagesOf(book)
    .filter((p) => p.type === XHTML)
    .map((p) => plainText(p.text ?? '').replace(/\n/g, '\n\n'))
    .filter(Boolean)
    .join('\n\n\n')}\n`;
}
export const wordsIn = (book: Book): number => pagesOf(book).reduce((n, p) => n + (plainText(p.text ?? '').match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu)?.length ?? 0), 0);

/* ---------------------------------------------------------------- the shelf -- */

export interface Shelved {
  readonly id: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly language: string;
  readonly description: string;
  readonly subjects: readonly string[];
  readonly series: string;
  readonly number: string;
  readonly changed: number;
  readonly bytes: number;
  /** Names of the files that lie beside the catalogue. */
  readonly file: string;
  readonly cover: string;
  readonly coverType: string;
}
const KIND = 'application/atom+xml;profile=opds-catalog';
/** OPDS 1.2: what KOReader, Moon+ Reader, Foliate, Thorium and other readers open as a catalogue. */
export function opdsFeed(title: string, list: readonly Shelved[], now: Date): string {
  const time = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/terms/" xmlns:opds="http://opds-spec.org/2010/catalog">
<id>urn:benchtop:shelf</id>
<title>${xml(title)}</title>
<updated>${time(now.getTime())}</updated>
<author><name>Benchtop Ebook Studio</name></author>
<link rel="self" href="opds.xml" type="${KIND};kind=acquisition"/>
<link rel="start" href="opds.xml" type="${KIND};kind=acquisition"/>
${list
  .map(
    (b) => `<entry>
<title>${xml(b.title)}</title>
<id>${xml(b.id)}</id>
<updated>${time(b.changed)}</updated>
${b.authors.map((a) => `<author><name>${xml(a)}</name></author>\n`).join('')}<dc:language>${xml(b.language)}</dc:language>
${b.subjects.map((s) => `<category term="${xml(s)}" label="${xml(s)}"/>\n`).join('')}${
  b.description
    ? `<summary type="text">${xml(
        b.description
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      )}</summary>\n`
    : ''
}${b.cover ? `<link rel="http://opds-spec.org/image" href="${xml(encodeURI(b.cover))}" type="${b.coverType}"/>\n<link rel="http://opds-spec.org/image/thumbnail" href="${xml(encodeURI(b.cover))}" type="${b.coverType}"/>\n` : ''}<link rel="http://opds-spec.org/acquisition/open-access" href="${xml(encodeURI(b.file))}" type="application/epub+zip" length="${b.bytes}"/>
</entry>`,
  )
  .join('\n')}
</feed>
`;
}
/** The shelf as a page, for a telephone or a computer. */
export function shelfPage(title: string, list: readonly Shelved[]): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${xml(title)}</title>
<link rel="alternate" type="${KIND};kind=acquisition" title="${xml(title)}" href="opds.xml">
<style>
body { margin: 0; padding: 24px 20px 60px; background: #f4f5f1; color: #1c231f; font: 17px/1.45 system-ui, "Noto Sans", sans-serif; }
main { max-width: 1000px; margin: 0 auto; }
h1 { margin: 0 0 6px; font-size: 28px; line-height: 1.2; }
p { margin: 0 0 22px; color: #56615b; }
input { width: 100%; max-width: 420px; margin: 0 0 24px; padding: 11px 13px; border: 1.5px solid #bcc5bf; border-radius: 8px; background: #fff; font: inherit; }
ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 26px 20px; margin: 0; padding: 0; list-style: none; }
a { display: block; color: inherit; text-decoration: none; }
a:focus-visible, input:focus-visible { outline: 3px solid #17694a; outline-offset: 3px; }
img, .none { display: grid; width: 100%; aspect-ratio: 2 / 3; margin: 0 0 8px; object-fit: cover; border-radius: 3px; background: #dfe5df; box-shadow: 0 1px 0 #aab4ad; }
.none { place-items: center; padding: 12px; box-sizing: border-box; text-align: center; font-weight: 600; }
strong { display: block; font-size: 15px; line-height: 1.3; }
span { color: #56615b; font-size: 14px; }
@media (prefers-color-scheme: dark) { body { background: #141816; color: #e6ebe7; } p, span { color: #a2aea6; } input { border-color: #46504a; background: #1d2320; color: inherit; } img, .none { background: #262e2a; box-shadow: none; } }
</style>
</head>
<body>
<main>
<h1>${xml(title)}</h1>
<p>Tap a book to load it. An e-reader app can open this shelf as a catalogue: add this page’s address with <code>opds.xml</code> at the end.</p>
${list.length > 12 ? '<input type="search" placeholder="Search" aria-label="Search the shelf">\n' : ''}<ul>
${list
  .map(
    (b) =>
      `<li><a href="${xml(encodeURI(b.file))}" download>${b.cover ? `<img src="${xml(encodeURI(b.cover))}" alt="" loading="lazy">` : `<div class="none">${xml(b.title)}</div>`}<strong>${xml(b.title)}</strong><span>${xml(b.authors.join(', '))}</span></a></li>`,
  )
  .join('\n')}
</ul>
</main>
${
  list.length > 12
    ? `<script>
(function () {
var field = document.querySelector('input');
field.oninput = function () {
var words = field.value.toLowerCase().split(/\\s+/).filter(Boolean);
document.querySelectorAll('li').forEach(function (li) {
var text = li.textContent.toLowerCase();
li.hidden = !words.every(function (w) { return text.indexOf(w) >= 0; });
});
};
})();
</script>
`
    : ''
}</body>
</html>
`;
}
export { relative };
