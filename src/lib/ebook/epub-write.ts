/** Writes EPUB 3 books that EPUB 2 readers open too: pages, pictures, contents, cover. */
import { getOuterHTML } from 'domutils';
import { strToU8, type Zippable, zipSync } from 'fflate';
import { parseDocument } from 'htmlparser2';

export interface BookPage {
  /** File name without folder, such as page-1.xhtml. */
  file: string;
  title: string;
  /** The inside of <body>, HTML. */
  html: string;
  /** Its level in the contents, 1 being the top; 0 to leave it out of them. */
  level?: number;
  /** epub:type of the body, such as chapter or titlepage. */
  type?: string;
}
export interface BookFile {
  /** Under the book's folder, such as images/a.jpg. */
  file: string;
  type: string;
  data: Uint8Array;
}
export interface BookData {
  id: string;
  title: string;
  subtitle?: string;
  authors: readonly string[];
  language: string;
  publisher?: string;
  description?: string;
  rights?: string;
  subjects?: readonly string[];
  /** 2026-12-26 */
  date?: string;
  css: string;
  /** Right to left reading. */
  rtl?: boolean;
  pages: readonly BookPage[];
  files: readonly BookFile[];
  /** The file of the cover picture, one of `files`. */
  cover?: string;
  /** Further <meta> of the package, ready made. */
  extra?: string;
}

export const xml = (t: string): string =>
  t
    // biome-ignore lint/suspicious/noControlCharactersInRegex: XML allows none of these characters
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** The serialiser writes every letter outside of ASCII as a number in XML; here they stay letters. */
export const letters = (t: string): string => t.replace(/&#x([0-9a-f]+);/gi, (all, h: string) => (Number.parseInt(h, 16) > 0x9f ? String.fromCodePoint(Number.parseInt(h, 16)) : all));

/** HTML as well-formed XHTML: closed tags, quoted attributes, no HTML entities. */
export function xhtml(html: string): string {
  const doc = parseDocument(html, { decodeEntities: true });
  const walk = (nodes: typeof doc.children): void => {
    for (const n of nodes) {
      if (!('attribs' in n)) continue;
      for (const [k, v] of Object.entries(n.attribs)) {
        // Attribute names XML does not allow, and scripts in attributes.
        if (!/^[a-zA-Z_][\w.-]*(:[a-zA-Z_][\w.-]*)?$/.test(k) || /^on/i.test(k)) delete n.attribs[k];
        else if (v === '' && /^(hidden|controls|disabled|checked|reversed)$/.test(k)) n.attribs[k] = k;
      }
      walk(n.children as typeof doc.children);
    }
  };
  walk(doc.children);
  return (
    letters(getOuterHTML(doc.children, { xmlMode: true, encodeEntities: 'utf8', selfClosingTags: false }))
      .replace(/<(area|br|col|embed|hr|img|input|link|meta|source|track|wbr)\b([^>]*)><\/\1>/g, '<$1$2/>')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: XML allows none of these characters
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  );
}

export const pageFile = (p: BookPage, lang: string, rtl = false, css = 'style.css'): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${xml(lang)}" xml:lang="${xml(lang)}"${rtl ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8"/>
<title>${xml(p.title)}</title>
<link rel="stylesheet" type="text/css" href="${css}"/>
</head>
<body${p.type ? ` epub:type="${xml(p.type)}"` : ''}>
${xhtml(p.html)}
</body>
</html>
`;

interface Entry {
  title: string;
  href: string;
  inside: Entry[];
}
/** The contents as a tree, from the levels of the pages. */
export function contentsOf(pages: readonly BookPage[]): Entry[] {
  const top: Entry[] = [];
  const path: { level: number; list: Entry[] }[] = [{ level: 0, list: top }];
  for (const p of pages) {
    const level = p.level ?? 1;
    if (level < 1) continue;
    while (path.length > 1 && path[path.length - 1].level >= level) path.pop();
    const e: Entry = { title: p.title, href: p.file, inside: [] };
    path[path.length - 1].list.push(e);
    path.push({ level, list: e.inside });
  }
  return top;
}

export function writeEpub(book: BookData): Uint8Array {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const contents = contentsOf(book.pages);
  const nav = (list: readonly Entry[]): string => `<ol>${list.map((e) => `<li><a href="${xml(e.href)}">${xml(e.title)}</a>${e.inside.length ? nav(e.inside) : ''}</li>`).join('')}</ol>`;
  let order = 0;
  const points = (list: readonly Entry[]): string =>
    list.map((e) => `<navPoint id="n${++order}" playOrder="${order}"><navLabel><text>${xml(e.title)}</text></navLabel><content src="${xml(e.href)}"/>${points(e.inside)}</navPoint>`).join('');
  const cover = book.files.find((f) => f.file === book.cover);
  const hasCoverPage = !!cover && !book.pages.some((p) => p.type === 'cover');
  const depth = (list: readonly Entry[]): number => (list.length ? 1 + Math.max(...list.map((e) => depth(e.inside))) : 0);
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="${xml(book.language)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier id="id">${xml(book.id)}</dc:identifier>
    <dc:title id="title">${xml(book.title)}</dc:title>
${book.subtitle ? `    <dc:title id="subtitle">${xml(book.subtitle)}</dc:title>\n    <meta refines="#title" property="title-type">main</meta>\n    <meta refines="#subtitle" property="title-type">subtitle</meta>\n` : ''}    <dc:language>${xml(book.language)}</dc:language>
${book.authors.map((a, i) => `    <dc:creator id="a${i + 1}">${xml(a)}</dc:creator>\n    <meta refines="#a${i + 1}" property="role" scheme="marc:relators">aut</meta>\n`).join('')}${book.publisher ? `    <dc:publisher>${xml(book.publisher)}</dc:publisher>\n` : ''}${book.description ? `    <dc:description>${xml(book.description)}</dc:description>\n` : ''}${book.rights ? `    <dc:rights>${xml(book.rights)}</dc:rights>\n` : ''}${(book.subjects ?? []).map((s) => `    <dc:subject>${xml(s)}</dc:subject>\n`).join('')}${book.date ? `    <dc:date>${xml(book.date)}</dc:date>\n` : ''}    <meta property="dcterms:modified">${now}</meta>
${cover ? '    <meta name="cover" content="cover-image"/>\n' : ''}${book.extra ?? ''}  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>
${hasCoverPage ? '    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>\n' : ''}${book.pages.map((p, i) => `    <item id="p${i + 1}" href="${xml(p.file)}" media-type="application/xhtml+xml"${/<svg\b/i.test(p.html) ? ' properties="svg"' : ''}/>`).join('\n')}
${book.files.map((f, i) => `    <item id="${f === cover ? 'cover-image' : `f${i + 1}`}" href="${xml(f.file)}" media-type="${xml(f.type)}"${f === cover ? ' properties="cover-image"' : ''}/>`).join('\n')}
  </manifest>
  <spine toc="ncx"${book.rtl ? ' page-progression-direction="rtl"' : ''}>
${hasCoverPage ? '    <itemref idref="cover" linear="no"/>\n' : ''}${book.pages.map((_, i) => `    <itemref idref="p${i + 1}"/>`).join('\n')}
  </spine>
  <guide>
${hasCoverPage ? '    <reference type="cover" title="Cover" href="cover.xhtml"/>\n' : ''}    <reference type="toc" title="Contents" href="nav.xhtml"/>
  </guide>
</package>
`;
  const files: Zippable = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n',
    ),
    'OEBPS/content.opf': strToU8(opf),
    'OEBPS/nav.xhtml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${xml(book.language)}" xml:lang="${xml(book.language)}">\n<head><meta charset="utf-8"/><title>${xml(book.title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>\n<body><nav epub:type="toc" id="toc"><h1>${xml(book.title)}</h1>${nav(contents)}</nav></body>\n</html>\n`,
    ),
    'OEBPS/toc.ncx': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${xml(book.id)}"/><meta name="dtb:depth" content="${Math.max(1, depth(contents))}"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>${xml(book.title)}</text></docTitle><navMap>${points(contents)}</navMap></ncx>\n`,
    ),
    'OEBPS/style.css': strToU8(book.css),
  };
  if (hasCoverPage && cover)
    files['OEBPS/cover.xhtml'] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${xml(book.language)}" xml:lang="${xml(book.language)}"><head><meta charset="utf-8"/><title>Cover</title><style>body{margin:0;text-align:center}img{max-width:100%;max-height:100vh}</style></head><body epub:type="cover"><div><img src="${xml(cover.file)}" alt="${xml(`Cover of ${book.title}`)}"/></div></body></html>\n`,
    );
  for (const p of book.pages) files[`OEBPS/${p.file}`] = strToU8(pageFile(p, book.language, book.rtl));
  // Pictures are packed already.
  for (const f of book.files) files[`OEBPS/${f.file}`] = [f.data, { level: /^(image\/(jpeg|png|webp|gif)|audio|video|font)/.test(f.type) ? 0 : 6 }];
  return zipSync(files, { level: 6 });
}
