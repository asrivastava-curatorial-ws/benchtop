/** An e-book as its files: what is in it, in which order it is read, and who wrote it.  Opens and writes EPUB 2 and 3. */
import { getOuterHTML, textContent } from 'domutils';
import { strFromU8, strToU8, unzipSync, type Zippable, zipSync } from 'fflate';
import { parseDocument } from 'htmlparser2';
import { letters, xml } from './epub-write';

type Node = ReturnType<typeof parseDocument>['children'][number];
export type Element = Extract<Node, { attribs: Record<string, string> }>;

export interface Item {
  readonly id: string;
  /** Under the book's folder. */
  readonly path: string;
  readonly type: string;
  /** Pages, styles and other written files. */
  readonly text: string | null;
  readonly data: Uint8Array | null;
  /** Properties of the manifest that are not found out by themselves. */
  readonly props: readonly string[];
  /** Id of the file with its narration (SMIL). */
  readonly overlay: string;
  /** How long a narration is, as its file is listed. */
  readonly duration?: string;
}
export interface Place {
  /** Id of the page. */
  readonly item: string;
  readonly linear: boolean;
  readonly props: readonly string[];
}
export interface Entry {
  readonly title: string;
  /** Path, and #part. */
  readonly href: string;
  readonly inside: readonly Entry[];
}
export interface Mark {
  readonly type: string;
  readonly title: string;
  readonly href: string;
}
export interface Person {
  readonly name: string;
  /** MARC relator: aut, edt, trl, ill, nrt … */
  readonly role: string;
  readonly fileAs: string;
}
export interface Meta {
  readonly title: string;
  readonly subtitle: string;
  readonly people: readonly Person[];
  readonly language: string;
  /** Unique: a UUID, an ISBN or whatever the publisher gave. */
  readonly id: string;
  readonly isbn: string;
  readonly publisher: string;
  readonly description: string;
  readonly subjects: readonly string[];
  readonly rights: string;
  readonly date: string;
  readonly series: string;
  readonly number: string;
  readonly source: string;
  /** schema.org accessibility: name of the property, then its values. */
  readonly access: Readonly<Record<string, readonly string[]>>;
  /** What the book says besides, as it stands, and the prefixes it uses for that. */
  readonly more: readonly string[];
  readonly prefix: string;
}
export interface Book {
  readonly items: readonly Item[];
  readonly spine: readonly Place[];
  readonly toc: readonly Entry[];
  readonly landmarks: readonly Mark[];
  /** Pages of the printed book. */
  readonly pages: readonly { readonly label: string; readonly href: string }[];
  readonly meta: Meta;
  /** Path of the cover picture. */
  readonly cover: string;
  readonly rtl: boolean;
  /** Every page has a fixed size, as in picture books and comics. */
  readonly fixed: boolean;
  /** 2.0 or 3.x, as it was opened. */
  readonly version: string;
}

export const XHTML = 'application/xhtml+xml';
export const NCX = 'application/x-dtbncx+xml';
const TYPES: Record<string, string> = {
  xhtml: XHTML,
  html: XHTML,
  htm: XHTML,
  css: 'text/css',
  js: 'text/javascript',
  ncx: NCX,
  smil: 'application/smil+xml',
  pls: 'application/pls+xml',
  svg: 'image/svg+xml',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  webm: 'video/webm',
  opus: 'audio/ogg',
  ogg: 'audio/ogg',
  pdf: 'application/pdf',
  xml: 'application/xml',
  json: 'application/json',
  txt: 'text/plain',
};
export const extension = (path: string): string => /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
export const typeOf = (path: string): string => TYPES[extension(path)] ?? 'application/octet-stream';
export const written = (type: string): boolean => /^text\/|xml|javascript|json|smil/.test(type);
export type Group = 'Pages' | 'Styles' | 'Pictures' | 'Fonts' | 'Sound and film' | 'Other';
export function groupOf(i: Item): Group {
  if (i.type === XHTML) return 'Pages';
  if (i.type === 'text/css') return 'Styles';
  if (i.type.startsWith('image/')) return 'Pictures';
  if (/font|opentype|woff/.test(i.type)) return 'Fonts';
  if (/^(audio|video)\//.test(i.type)) return 'Sound and film';
  return 'Other';
}

/* ------------------------------------------------------------------ addresses -- */

const folder = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1);
const decoded = (t: string): string => {
  try {
    return decodeURIComponent(t);
  } catch {
    return t;
  }
};
/** Where an address in a file leads: the path in the book with its #part, or the address itself when it leads out of the book. */
export function resolved(base: string, href: string): string {
  const h = href.trim();
  if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(h)) return h;
  const [, path, part] = /^([^#]*)(#.*)?$/.exec(h) ?? ['', h, ''];
  if (!path) return base + (part ?? '');
  const out: string[] = [];
  for (const p of `${path.startsWith('/') ? '' : folder(base)}${decoded(path.replace(/\?.*$/, ''))}`.split('/'))
    if (p === '..') out.pop();
    else if (p && p !== '.') out.push(p);
  return out.join('/') + (part ?? '');
}
const encoded = (path: string): string =>
  path
    .split('/')
    .map((p) => encodeURIComponent(p).replace(/%(2C|3B|3D|40|24|26|2B|21|27|28|29)/g, (c) => decodeURIComponent(c)))
    .join('/');
/** The address of a file of the book, as it is written in another one. */
export function relative(from: string, to: string): string {
  const [, path, part = ''] = /^([^#]*)(#.*)?$/.exec(to) ?? ['', to, ''];
  if (path === from && part) return part;
  const a = folder(from).split('/').filter(Boolean);
  const b = path.split('/');
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same++;
  return encoded([...a.slice(same).map(() => '..'), ...b.slice(same)].join('/')) + part;
}

/* --------------------------------------------------------------------- reading -- */

const tidy = (t: string): string => t.replace(/\s+/g, ' ').trim();
/** Names without their prefix: opf:item is an item. */
const local = (e: Element): string => e.name.replace(/^.*:/, '').toLowerCase();
const isElement = (n: Node): n is Element => 'attribs' in n;
export function* walk(nodes: readonly Node[]): Generator<Element> {
  for (const n of nodes)
    if (isElement(n)) {
      yield n;
      yield* walk(n.children as Node[]);
    }
}
export const parseXml = (text: string) => parseDocument(text, { xmlMode: true, decodeEntities: true, withStartIndices: true, withEndIndices: true });
const all = (root: { children: readonly Node[] }, name: string): Element[] => [...walk(root.children)].filter((e) => local(e) === name);
const attr = (e: Element, name: string): string => e.attribs[name] ?? Object.entries(e.attribs).find(([k]) => k.replace(/^.*:/, '') === name)?.[1] ?? '';
const words = (t: string): string[] => t.split(/\s+/).filter(Boolean);

/** A text file, whatever its encoding says. */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  const head = strFromU8(b.subarray(0, 1200), true);
  const named = /<\?xml[^>]*encoding=["']([\w-]+)/i.exec(head)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  try {
    return new TextDecoder(named || 'utf-8', { fatal: true }).decode(b).replace(/^\uFEFF/, '');
  } catch {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^\uFEFF/, '');
    } catch {
      return new TextDecoder('windows-1252').decode(b);
    }
  }
}

/** Fonts whose beginning was mixed with the book's identifier (IDPF and Adobe): undone, so that they can be used. */
async function clearFonts(files: Record<string, Uint8Array>, id: string): Promise<void> {
  const enc = files['META-INF/encryption.xml'];
  if (!enc) return;
  for (const e of all(parseXml(decodeText(enc)), 'encrypteddata')) {
    const method = attr([...walk(e.children as Node[])].find((x) => local(x) === 'encryptionmethod') ?? e, 'Algorithm');
    const path = decoded(attr([...walk(e.children as Node[])].find((x) => local(x) === 'cipherreference') ?? e, 'URI'));
    const data = files[path];
    if (!data) continue;
    if (/idpf\.org\/2008\/embedding/.test(method)) {
      const key = new Uint8Array(await crypto.subtle.digest('SHA-1', strToU8(id.replace(/\s/g, '')) as BufferSource));
      files[path] = data.map((v, i) => (i < 1040 ? v ^ key[i % 20] : v));
    } else if (/ns\.adobe\.com\/pdf\/enc#RC/.test(method)) {
      const hex = id.replace(/^urn:uuid:/i, '').replace(/[^0-9a-f]/gi, '');
      if (hex.length === 32) files[path] = data.map((v, i) => (i < 1024 ? v ^ Number.parseInt(hex.slice((i % 16) * 2, (i % 16) * 2 + 2), 16) : v));
    } else throw new Error('This book is copy-protected, so it cannot be opened here.');
  }
}

function navEntries(list: Element, base: string): Entry[] {
  return (list.children as Node[])
    .filter(isElement)
    .filter((e) => local(e) === 'li')
    .map((li): Entry => {
      const kids = (li.children as Node[]).filter(isElement);
      const inner = kids.find((k) => local(k) === 'ol' || local(k) === 'ul');
      const head = kids.find((k) => k !== inner);
      const a = head ? [head, ...walk(head.children as Node[])].find((k) => local(k) === 'a') : undefined;
      return { title: tidy(head ? textContent(head) : ''), href: a && attr(a, 'href') ? resolved(base, attr(a, 'href')) : '', inside: inner ? navEntries(inner, base) : [] };
    });
}
function ncxEntries(parent: Element, base: string): Entry[] {
  return (parent.children as Node[])
    .filter(isElement)
    .filter((e) => local(e) === 'navpoint')
    .map((p) => {
      const kids = (p.children as Node[]).filter(isElement);
      const label = kids.find((k) => local(k) === 'navlabel');
      const content = kids.find((k) => local(k) === 'content');
      return { title: tidy(label ? textContent(label) : ''), href: content ? resolved(base, attr(content, 'src')) : '', inside: ncxEntries(p, base) };
    });
}

export const emptyMeta: Meta = {
  title: '',
  subtitle: '',
  people: [],
  language: 'en',
  id: '',
  isbn: '',
  publisher: '',
  description: '',
  subjects: [],
  rights: '',
  date: '',
  series: '',
  number: '',
  source: '',
  access: {},
  more: [],
  prefix: '',
};
const KNOWN = new Set(['title', 'creator', 'contributor', 'language', 'identifier', 'publisher', 'description', 'subject', 'rights', 'date', 'source']);
function readMeta(root: { children: readonly Node[] }, unique: string, prefix: string): Meta {
  const box = all(root, 'metadata')[0];
  if (!box) return emptyMeta;
  const prefixes = [...prefix.matchAll(/([\w.-]+):\s+(\S+)/g)].filter((p) => p[1] !== 'rendition' && p[1] !== 'schema').map((p) => `${p[1]}: ${p[2]}`);
  // Older books keep them one level further down, in dc-metadata.
  const list = [...walk(box.children as Node[])].filter((e) => !['dc-metadata', 'x-metadata'].includes(local(e)));
  const about = new Map<string, Record<string, string>>();
  for (const m of list)
    if (local(m) === 'meta' && attr(m, 'refines')) {
      const id = attr(m, 'refines').replace(/^#/, '');
      about.set(id, { ...about.get(id), [attr(m, 'property')]: tidy(textContent(m)) });
    }
  const of = (name: string) => list.filter((e) => local(e) === name && e.name.includes(':') === true && name !== 'meta');
  const text = (name: string) => tidy(of(name).map((e) => textContent(e))[0] ?? '');
  const extra = (e: Element) => about.get(attr(e, 'id')) ?? {};
  const titles = of('title');
  const main = titles.find((t) => extra(t)['title-type'] === 'main') ?? titles.find((t) => !['subtitle', 'collection', 'edition'].includes(extra(t)['title-type'] ?? '')) ?? titles[0];
  const sub = titles.find((t) => extra(t)['title-type'] === 'subtitle');
  const ids = of('identifier');
  const own = ids.find((i) => attr(i, 'id') === unique) ?? ids[0];
  const isbn = ids
    .map((i) => tidy(textContent(i)).replace(/^urn:isbn:/i, ''))
    .find((t, k) => /isbn/i.test(attr(ids[k], 'scheme')) || /^urn:isbn:/i.test(tidy(textContent(ids[k]))) || /^97[89][\d-]{10,14}$/.test(t));
  const named = (n: string) => tidy(attr(list.find((e) => local(e) === 'meta' && attr(e, 'name') === n) ?? box, 'content'));
  const collection = list.find((e) => local(e) === 'meta' && attr(e, 'property') === 'belongs-to-collection' && !attr(e, 'refines'));
  const access: Record<string, string[]> = {};
  const more: string[] = [];
  for (const e of list) {
    const [name, property] = [local(e), attr(e, 'property')];
    if (name === 'meta' && /^schema:access/.test(property)) access[property.slice(7)] = [...(access[property.slice(7)] ?? []), tidy(textContent(e))];
    else if (name === 'meta' && /^(schema:)?access/.test(attr(e, 'name')))
      access[attr(e, 'name').replace(/^schema:/, '')] = [...(access[attr(e, 'name').replace(/^schema:/, '')] ?? []), attr(e, 'content')];
    else if (
      name === 'meta' &&
      (attr(e, 'refines') ||
        e === collection ||
        /^(dcterms:modified|rendition:.*)$/.test(property) ||
        /^(cover|calibre:series|calibre:series_index|calibre:timestamp|calibre:title_sort|generator|Sigil version|fixed-layout|original-resolution)$/i.test(attr(e, 'name')))
    )
      continue;
    else if (name !== 'meta' && name !== 'link' && KNOWN.has(name)) continue;
    else more.push(letters(getOuterHTML(e, { xmlMode: true, encodeEntities: 'utf8' })).trim());
  }
  const date = of('date').find((d) => !/modif/i.test(attr(d, 'event')));
  return {
    title: main ? tidy(textContent(main)) : '',
    subtitle: sub && sub !== main ? tidy(textContent(sub)) : '',
    people: [...of('creator').map((e) => [e, 'aut'] as const), ...of('contributor').map((e) => [e, 'ctb'] as const)]
      .map(([e, usual]) => ({ name: tidy(textContent(e)), role: extra(e).role || attr(e, 'role') || usual, fileAs: extra(e)['file-as'] || attr(e, 'file-as') }))
      .filter((p) => p.name && p.role !== 'bkp'),
    language: text('language') || 'en',
    id: own ? tidy(textContent(own)) : '',
    isbn: isbn ?? '',
    publisher: text('publisher'),
    description: of('description').length ? textContent(of('description')[0]).trim() : '',
    subjects: of('subject')
      .map((e) => tidy(textContent(e)))
      .filter(Boolean),
    rights: text('rights'),
    date: date ? tidy(textContent(date)).slice(0, 10) : '',
    series: collection ? tidy(textContent(collection)) : named('calibre:series'),
    number: collection ? (about.get(attr(collection, 'id'))?.['group-position'] ?? '') : named('calibre:series_index').replace(/\.0+$/, ''),
    source: text('source'),
    access,
    more,
    prefix: prefixes.join(' '),
  };
}

export async function openEpub(bytes: Uint8Array): Promise<Book> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('This file is no EPUB: it cannot be unpacked.');
  }
  const container = files['META-INF/container.xml'] ? decodeText(files['META-INF/container.xml']) : '';
  const root = all(parseXml(container), 'rootfile').map((e) => attr(e, 'full-path'));
  const opfPath = root.find((p) => files[p]) ?? Object.keys(files).find((n) => n.endsWith('.opf')) ?? '';
  if (!files[opfPath]) throw new Error('This EPUB has no package file, so its pages cannot be found.');
  const opf = parseXml(decodeText(files[opfPath]));
  const pack = all(opf, 'package')[0];
  const version = pack ? attr(pack, 'version') || '2.0' : '2.0';
  const meta = readMeta(opf, pack ? attr(pack, 'unique-identifier') : '', pack ? attr(pack, 'prefix') : '');
  await clearFonts(files, meta.id);
  const base = folder(opfPath);
  const inside = (href: string) => {
    const full = resolved(opfPath, href);
    // Paths are kept as seen from the package's own folder.
    return full.startsWith(base) ? full.slice(base.length) : `../${full}`;
  };
  const known = new Map(Object.keys(files).map((n) => [n.toLowerCase(), n]));
  const find = (href: string): Uint8Array | undefined => {
    const full = resolved(opfPath, href);
    return files[full] ?? files[known.get(full.toLowerCase()) ?? ''];
  };
  const items: Item[] = [];
  let nav: Item | undefined;
  let ncx: Item | undefined;
  const used = new Set<string>();
  const durations = new Map(
    all(opf, 'meta')
      .filter((e) => attr(e, 'property') === 'media:duration' && attr(e, 'refines'))
      .map((e) => [attr(e, 'refines').slice(1), tidy(textContent(e))]),
  );
  for (const e of all(opf, 'item')) {
    const href = attr(e, 'href');
    const data = find(href);
    const path = inside(href);
    if (!href || used.has(path)) continue;
    used.add(path);
    let type = attr(e, 'media-type') || typeOf(path);
    if (type === 'text/html' || type === 'text/x-oeb1-document') type = XHTML;
    if (type === 'text/x-oeb1-css') type = 'text/css';
    const props = words(attr(e, 'properties'));
    const item: Item = {
      id: attr(e, 'id'),
      path,
      type,
      text: data && written(type) ? decodeText(data) : null,
      data: data ? (written(type) ? null : data) : new Uint8Array(0),
      props: props.filter((p) => !['nav', 'cover-image', 'svg', 'scripted', 'mathml', 'remote-resources', 'switch'].includes(p)),
      overlay: attr(e, 'media-overlay'),
      ...(durations.has(attr(e, 'id')) ? { duration: durations.get(attr(e, 'id')) } : {}),
    };
    if (props.includes('nav')) nav = item;
    if (type === NCX) ncx = item;
    items.push(!data && written(type) ? { ...item, text: '', data: null } : item);
  }
  const spineTag = all(opf, 'spine')[0];
  const ids = new Set(items.map((i) => i.id));
  const spine = all(opf, 'itemref')
    .map((e): Place => ({ item: attr(e, 'idref'), linear: attr(e, 'linear') !== 'no', props: words(attr(e, 'properties')) }))
    .filter((p) => ids.has(p.item));

  let toc: Entry[] = [];
  let landmarks: Mark[] = [];
  let pages: { label: string; href: string }[] = [];
  if (nav?.text) {
    for (const n of all(parseXml(nav.text), 'nav')) {
      const list = [...walk(n.children as Node[])].find((e) => local(e) === 'ol');
      const type = attr(n, 'type') || attr(n, 'role');
      if (!list) continue;
      if (/landmarks/.test(type))
        landmarks = [...walk(list.children as Node[])]
          .filter((e) => local(e) === 'a')
          .map((a) => ({ type: attr(a, 'type'), title: tidy(textContent(a)), href: resolved(nav?.path ?? '', attr(a, 'href')) }));
      else if (/page-?list/.test(type))
        pages = [...walk(list.children as Node[])].filter((e) => local(e) === 'a').map((a) => ({ label: tidy(textContent(a)), href: resolved(nav?.path ?? '', attr(a, 'href')) }));
      else if (/toc/.test(type) || !toc.length) toc = navEntries(list, nav.path);
    }
  }
  if (ncx?.text) {
    const doc = parseXml(ncx.text);
    const map = all(doc, 'navmap')[0];
    if (!toc.length && map) toc = ncxEntries(map, ncx.path);
    if (!pages.length)
      pages = all(doc, 'pagetarget').map((p) => {
        const kids = [...walk(p.children as Node[])];
        return { label: tidy(textContent(kids.find((k) => local(k) === 'navlabel') ?? p)), href: resolved(ncx?.path ?? '', attr(kids.find((k) => local(k) === 'content') ?? p, 'src')) };
      });
  }
  const guide = all(opf, 'reference').map((e) => ({ type: attr(e, 'type'), title: attr(e, 'title'), href: inside(attr(e, 'href')) }));
  if (!landmarks.length) landmarks = guide.map((g) => ({ ...g, type: { text: 'bodymatter', 'title-page': 'titlepage' }[g.type] ?? g.type }));
  // The cover: said by the manifest, by an old meta, or the first picture of the cover page.
  const byProp = all(opf, 'item').find((e) => words(attr(e, 'properties')).includes('cover-image'));
  const byMeta = attr(all(opf, 'meta').find((e) => attr(e, 'name') === 'cover') ?? opf.children.find(isElement) ?? ({ attribs: {} } as unknown as Element), 'content');
  let cover = byProp ? inside(attr(byProp, 'href')) : (items.find((i) => i.id === byMeta && i.type.startsWith('image/'))?.path ?? '');
  if (!cover) {
    const page = items.find((i) => i.path === landmarks.find((l) => l.type === 'cover')?.href.replace(/#.*/, '')) ?? items.find((i) => i.id === spine[0]?.item);
    const src = page?.text ? /<(?:img\b[^>]*?\bsrc|image\b[^>]*?\bhref)\s*=\s*["']([^"']+)/i.exec(page.text)?.[1] : '';
    const path = src && page ? resolved(page.path, src) : '';
    if (path && /cover/i.test(`${page?.path} ${path}`) && items.some((i) => i.path === path)) cover = path;
  }
  const layout = all(opf, 'meta').some(
    (e) => (attr(e, 'property') === 'rendition:layout' && tidy(textContent(e)) === 'pre-paginated') || (attr(e, 'name') === 'fixed-layout' && attr(e, 'content') === 'true'),
  );
  // The contents and the old NCX are made anew when the book is written; a contents page that is read stays a page.
  const read = nav && spine.some((s) => s.item === nav?.id);
  return {
    items: items.filter((i) => i.type !== NCX && (i !== nav || read)),
    spine,
    toc,
    landmarks,
    pages,
    meta,
    cover,
    rtl: attr(spineTag ?? ({ attribs: {} } as unknown as Element), 'page-progression-direction') === 'rtl',
    fixed: layout,
    version,
  };
}

/* --------------------------------------------------------------------- writing -- */

export const newItem = (book: Pick<Book, 'items'>, path: string, more: Partial<Item> = {}): Item => {
  const type = more.type ?? typeOf(path);
  const stem =
    path
      .replace(/^.*\//, '')
      .replace(/[^\w.-]+/g, '-')
      .replace(/^[^a-z_]+/i, 'x-') || 'x';
  const ids = new Set(book.items.map((i) => i.id));
  let id = stem;
  for (let n = 2; ids.has(id); n++) id = `${stem}-${n}`;
  return { id, path, type, text: written(type) ? '' : null, data: null, props: [], overlay: '', ...more };
};
/** A path nobody uses yet. */
export function freePath(book: Pick<Book, 'items'>, wanted: string): string {
  const own = new Set(book.items.map((i) => i.path.toLowerCase()));
  if (!own.has(wanted.toLowerCase())) return wanted;
  const [, stem, ext] = /^(.*?)(\.[^.]+)?$/.exec(wanted) ?? ['', wanted, ''];
  for (let n = 2; ; n++) if (!own.has(`${stem}-${n}${ext ?? ''}`.toLowerCase())) return `${stem}-${n}${ext ?? ''}`;
}
/** What the manifest has to say of a page. */
function pageProps(text: string): string[] {
  return [
    /<svg\b/i.test(text) && 'svg',
    /<math\b/i.test(text) && 'mathml',
    /<epub:switch\b/i.test(text) && 'switch',
    (/<script\b/i.test(text) || /<form\b/i.test(text)) && 'scripted',
    /<(?:img|audio|video|source|link)\b[^>]*\b(?:src|href)\s*=\s*["']https?:/i.test(text) && 'remote-resources',
  ].filter((x): x is string => !!x);
}
const depthOf = (list: readonly Entry[]): number => (list.length ? 1 + Math.max(...list.map((e) => depthOf(e.inside))) : 0);
const PEOPLE = new Set(['aut', 'cre']);

export function navPage(book: Book, path: string, css: string): string {
  const { meta: m } = book;
  const href = (h: string) => xml(relative(path, h));
  const list = (l: readonly Entry[]): string =>
    `<ol>${l.map((e) => `<li>${e.href ? `<a href="${href(e.href)}">${xml(e.title)}</a>` : `<span>${xml(e.title)}</span>`}${e.inside.length ? list(e.inside) : ''}</li>`).join('\n')}</ol>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${xml(m.language)}" xml:lang="${xml(m.language)}"${book.rtl ? ' dir="rtl"' : ''}>
<head>
<meta charset="utf-8"/>
<title>${xml(m.title || 'Contents')}</title>
${css ? `<link rel="stylesheet" type="text/css" href="${href(css)}"/>\n` : ''}</head>
<body>
<nav epub:type="toc" role="doc-toc" id="toc"><h1>Contents</h1>
${list(book.toc.length ? book.toc : [{ title: m.title || 'Beginning', href: book.items.find((i) => i.id === book.spine[0]?.item)?.path ?? '', inside: [] }])}
</nav>
${book.landmarks.length ? `<nav epub:type="landmarks" hidden="hidden"><h2>Guide</h2><ol>${book.landmarks.map((l) => `<li><a epub:type="${xml(l.type)}" href="${href(l.href)}">${xml(l.title || l.type)}</a></li>`).join('')}</ol></nav>\n` : ''}${book.pages.length ? `<nav epub:type="page-list" hidden="hidden"><h2>Pages</h2><ol>${book.pages.map((p) => `<li><a href="${href(p.href)}">${xml(p.label)}</a></li>`).join('')}</ol></nav>\n` : ''}</body>
</html>
`;
}

/** Writes EPUB 3; with `old` also the contents that readers of EPUB 2 need. */
export function packEpub(book: Book, how: { old?: boolean; now?: Date } = {}): Uint8Array {
  const { meta: m } = book;
  const e = xml;
  const old = how.old !== false;
  const lang = e(m.language || 'en');
  const id = m.id || `urn:uuid:${crypto.randomUUID()}`;
  const navPath = freePath(book, 'nav.xhtml');
  const ncxPath = freePath(book, 'toc.ncx');
  const styles = book.items.find((i) => i.type === 'text/css')?.path ?? '';
  const taken = new Set(book.items.map((i) => i.id));
  const own = (want: string) => {
    let x = want;
    for (let n = 2; taken.has(x); n++) x = `${want}-${n}`;
    taken.add(x);
    return x;
  };
  const [navId, ncxId] = [own('nav'), own('ncx')];
  const cover = book.items.find((i) => i.path === book.cover);
  let order = 0;
  const points = (list: readonly Entry[]): string =>
    list
      // An entry that leads nowhere is not allowed there; what is under it moves up.
      .map((x) =>
        x.href
          ? `<navPoint id="np${++order}" playOrder="${order}"><navLabel><text>${e(x.title)}</text></navLabel><content src="${e(relative(ncxPath, x.href))}"/>${points(x.inside)}</navPoint>`
          : points(x.inside),
      )
      .join('\n');
  const people = m.people.map((p, i) => {
    const [tag, k] = [PEOPLE.has(p.role) ? 'creator' : 'contributor', `person${i + 1}`];
    return `    <dc:${tag} id="${k}">${e(p.name)}</dc:${tag}>\n    <meta refines="#${k}" property="role" scheme="marc:relators">${e(p.role || 'aut')}</meta>\n${p.fileAs ? `    <meta refines="#${k}" property="file-as">${e(p.fileAs)}</meta>\n` : ''}`;
  });
  const isbn = m.isbn.replace(/[^\dXx]/g, '');
  const overlays = new Map(book.items.map((i) => [i.id, i]));
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="${lang}" prefix="rendition: http://www.idpf.org/vocab/rendition/# schema: http://schema.org/${m.prefix ? ` ${e(m.prefix)}` : ''}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier id="book-id">${e(id)}</dc:identifier>
${isbn && !id.replace(/[^\dXx]/g, '').endsWith(isbn) ? `    <dc:identifier>urn:isbn:${e(isbn)}</dc:identifier>\n` : ''}    <dc:title id="title">${e(m.title || 'Untitled')}</dc:title>
${m.subtitle ? `    <meta refines="#title" property="title-type">main</meta>\n    <dc:title id="subtitle">${e(m.subtitle)}</dc:title>\n    <meta refines="#subtitle" property="title-type">subtitle</meta>\n` : ''}    <dc:language>${lang}</dc:language>
${people.join('')}${m.publisher ? `    <dc:publisher>${e(m.publisher)}</dc:publisher>\n` : ''}${m.description ? `    <dc:description>${e(m.description)}</dc:description>\n` : ''}${m.subjects.map((s) => `    <dc:subject>${e(s)}</dc:subject>\n`).join('')}${m.rights ? `    <dc:rights>${e(m.rights)}</dc:rights>\n` : ''}${m.source ? `    <dc:source>${e(m.source)}</dc:source>\n` : ''}${m.date ? `    <dc:date>${e(m.date)}</dc:date>\n` : ''}${m.series ? `    <meta property="belongs-to-collection" id="series">${e(m.series)}</meta>\n    <meta refines="#series" property="collection-type">series</meta>\n${m.number ? `    <meta refines="#series" property="group-position">${e(m.number)}</meta>\n` : ''}    <meta name="calibre:series" content="${e(m.series)}"/>\n${m.number ? `    <meta name="calibre:series_index" content="${e(m.number)}"/>\n` : ''}` : ''}    <meta property="dcterms:modified">${(how.now ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z')}</meta>
${book.fixed ? '    <meta property="rendition:layout">pre-paginated</meta>\n    <meta property="rendition:spread">landscape</meta>\n' : ''}${Object.entries(m.access)
  .flatMap(([k, v]) => v.map((x) => `    <meta property="schema:${e(k)}">${e(x)}</meta>\n`))
  .join(
    '',
  )}${cover ? `    <meta name="cover" content="${e(cover.id)}"/>\n` : ''}${book.items.map((i) => (i.duration ? `    <meta property="media:duration" refines="#${e(i.id)}">${e(i.duration)}</meta>\n` : '')).join('')}${m.more.map((x) => `    ${x}\n`).join('')}  </metadata>
  <manifest>
    <item id="${navId}" href="${navPath}" media-type="${XHTML}" properties="nav"/>
${old ? `    <item id="${ncxId}" href="${ncxPath}" media-type="${NCX}"/>\n` : ''}${book.items
  .map((i) => {
    const props = [...i.props, ...(i.type === XHTML ? pageProps(i.text ?? '') : []), ...(i === cover ? ['cover-image'] : [])];
    return `    <item id="${e(i.id)}" href="${e(relative('', i.path))}" media-type="${e(i.type)}"${props.length ? ` properties="${e([...new Set(props)].join(' '))}"` : ''}${i.overlay && overlays.has(i.overlay) ? ` media-overlay="${e(i.overlay)}"` : ''}/>`;
  })
  .join('\n')}
  </manifest>
  <spine${old ? ` toc="${ncxId}"` : ''}${book.rtl ? ' page-progression-direction="rtl"' : ''}>
${book.spine.map((s) => `    <itemref idref="${e(s.item)}"${s.linear ? '' : ' linear="no"'}${s.props.length ? ` properties="${e(s.props.join(' '))}"` : ''}/>`).join('\n')}
  </spine>
${old && book.landmarks.length ? `  <guide>\n${book.landmarks.map((l) => `    <reference type="${e({ bodymatter: 'text', titlepage: 'title-page' }[l.type] ?? l.type)}" title="${e(l.title || l.type)}" href="${e(relative('', l.href))}"/>`).join('\n')}\n  </guide>\n` : ''}</package>
`;
  const files: Zippable = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n',
    ),
    'OEBPS/content.opf': strToU8(opf),
    [`OEBPS/${navPath}`]: strToU8(navPage(book, navPath, styles)),
  };
  if (old)
    files[`OEBPS/${ncxPath}`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="${lang}"><head><meta name="dtb:uid" content="${e(id)}"/><meta name="dtb:depth" content="${Math.max(1, depthOf(book.toc))}"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>${e(m.title || 'Untitled')}</text></docTitle><navMap>${points(book.toc) || points([{ title: m.title || 'Beginning', href: book.items.find((i) => i.id === book.spine[0]?.item)?.path ?? '', inside: [] }])}</navMap></ncx>\n`,
    );
  for (const i of book.items) {
    // What lay beside the package's folder comes into it.
    const path = `OEBPS/${i.path}`.replace(/^OEBPS\/(\.\.\/)+/, '');
    files[path] = i.text !== null ? strToU8(i.text) : [i.data ?? new Uint8Array(0), { level: /^(image\/(jpeg|png|webp|gif|avif)|audio|video)/.test(i.type) ? 0 : 6 }];
  }
  return zipSync(files, { level: 6 });
}

/* --------------------------------------------------------------------- helpers -- */

export const itemAt = (book: Pick<Book, 'items'>, path: string): Item | undefined => book.items.find((i) => i.path === path.replace(/#.*$/, ''));
export const pagesOf = (book: Book): Item[] => book.spine.map((s) => book.items.find((i) => i.id === s.item)).filter((i): i is Item => !!i);
export const putItem = (book: Book, item: Item): Book => ({ ...book, items: book.items.map((i) => (i.id === item.id ? item : i)) });
/** The words of a page, without its marks. */
export function plainText(page: string): string {
  const doc = parseXml(page.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' '));
  const BLOCK = /^(address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|h[1-6]|hr|li|ol|p|pre|section|table|td|th|tr|ul)$/;
  let out = '';
  const go = (nodes: readonly Node[]): void => {
    for (const n of nodes) {
      if (n.type === 'text') out += n.data.replace(/\s+/g, ' ');
      else if (isElement(n)) {
        const block = BLOCK.test(local(n));
        if (block) out += '\n';
        go(n.children as Node[]);
        if (block) out += '\n';
      }
    }
  };
  go(doc.children);
  return out
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}
export const pageShell = (title: string, body: string, how: { language?: string; css?: string; type?: string; head?: string } = {}): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${xml(how.language ?? 'en')}" xml:lang="${xml(how.language ?? 'en')}">
<head>
<meta charset="utf-8"/>
<title>${xml(title)}</title>
${how.css ? `<link rel="stylesheet" type="text/css" href="${xml(how.css)}"/>\n` : ''}${how.head ?? ''}</head>
<body${how.type ? ` epub:type="${xml(how.type)}"` : ''}>
${body}
</body>
</html>
`;
export const STYLE = `body { margin: 0 5%; line-height: 1.45; }
h1, h2, h3, h4 { line-height: 1.2; margin: 1.6em 0 0.7em; page-break-after: avoid; break-after: avoid; }
h1 { font-size: 1.7em; }
h2 { font-size: 1.35em; }
p { margin: 0; text-indent: 1.3em; orphans: 2; widows: 2; }
h1 + p, h2 + p, h3 + p, h4 + p, hr + p, blockquote p, li p, figure + p { text-indent: 0; }
blockquote { margin: 1em 1.5em; }
figure { margin: 1em 0; text-align: center; page-break-inside: avoid; break-inside: avoid; }
figcaption { font-size: 0.9em; }
img, svg { max-width: 100%; height: auto; }
hr { width: 20%; margin: 1.5em auto; border: 0; border-top: 1px solid; }
table { border-collapse: collapse; margin: 1em 0; }
th, td { border: 1px solid; padding: 0.3em 0.5em; vertical-align: top; }
pre { white-space: pre-wrap; }
.footnotes { margin-top: 2em; font-size: 0.9em; }
`;
export const newMeta = (more: Partial<Meta> = {}): Meta => ({ ...emptyMeta, id: `urn:uuid:${crypto.randomUUID()}`, date: new Date().toISOString().slice(0, 10), ...more });
/** A book made of pages, with the contents that their titles give. */
export function bookOf(meta: Meta, pages: readonly { path?: string; title: string; body: string; level?: number; type?: string }[], files: readonly Item[] = [], css = STYLE): Book {
  let book: Book = { items: [], spine: [], toc: [], landmarks: [], pages: [], meta, cover: '', rtl: false, fixed: false, version: '3.0' };
  const add = (i: Item) => {
    book = { ...book, items: [...book.items, i] };
    return i;
  };
  add(newItem(book, 'style.css', { text: css }));
  for (const f of files) add({ ...f, id: newItem(book, f.path).id });
  const top: { title: string; href: string; inside: Entry[] }[] = [];
  const open: { level: number; list: { title: string; href: string; inside: Entry[] }[] }[] = [{ level: 0, list: top }];
  pages.forEach((p, n) => {
    const path = freePath(book, p.path ?? `text/page-${String(n + 1).padStart(3, '0')}.xhtml`);
    const i = add(newItem(book, path, { text: pageShell(p.title, p.body, { language: meta.language, css: relative(path, 'style.css'), type: p.type }) }));
    book = { ...book, spine: [...book.spine, { item: i.id, linear: true, props: [] }] };
    const level = p.level ?? 1;
    if (!level || !p.title) return;
    while (open.length > 1 && open[open.length - 1].level >= level) open.pop();
    const entry = { title: p.title, href: path, inside: [] as Entry[] };
    open[open.length - 1].list.push(entry);
    open.push({ level, list: entry.inside as typeof top });
  });
  return { ...book, toc: top };
}
/** Puts a picture on the cover and makes a page of it at the beginning. */
export function withCover(book: Book, data: Uint8Array, type: string): Book {
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' }[type] ?? 'jpg';
  const was = itemAt(book, book.cover);
  let next = book;
  let path = book.cover;
  if (was && was.type === type) next = putItem(book, { ...was, data, text: null });
  else {
    path = freePath(book, `images/cover.${ext}`);
    next = { ...book, items: [...book.items.filter((i) => i !== was), newItem(book, path, { type, data, text: null })] };
    // The page of the old picture shows the new one.
    if (was)
      next = {
        ...next,
        items: next.items.map((i) =>
          i.type === XHTML && i.text
            ? { ...i, text: i.text.replace(/((?:src|href)\s*=\s*["'])([^"']+)/g, (all, a: string, h: string) => (resolved(i.path, h) === was.path ? `${a}${relative(i.path, path)}` : all)) }
            : i,
        ),
      };
  }
  next = { ...next, cover: path };
  if (pagesOf(next).some((p, n) => n < 3 && p.text && new RegExp(`(?:src|href)\\s*=\\s*["'][^"']*${path.replace(/^.*\//, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(p.text))) return next;
  const page = freePath(next, 'text/cover.xhtml');
  const item = newItem(next, page, {
    text: pageShell('Cover', `<div style="text-align: center"><img src="${xml(relative(page, path))}" alt="${xml(`Cover of ${book.meta.title}`)}" style="max-width: 100%; max-height: 100vh"/></div>`, {
      language: book.meta.language,
      type: 'cover',
    }),
  });
  return {
    ...next,
    items: [...next.items, item],
    spine: [{ item: item.id, linear: true, props: [] }, ...next.spine],
    landmarks: [{ type: 'cover', title: 'Cover', href: page }, ...next.landmarks.filter((l) => l.type !== 'cover')],
  };
}
