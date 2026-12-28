/** Looks a book over: what e-readers and shops would refuse, what keeps people from reading it, and what can be mended here. */
import { XMLValidator } from 'fast-xml-parser';
import { type Book, extension, freePath, groupOf, type Item, itemAt, pagesOf, resolved, typeOf, XHTML } from './book';
import { changeLinks, eachTag, headingsOf, idsIn, renamed, titleOf, tocFromHeadings, unused, without } from './edit';
import { xml } from './epub-write';

export type Grade = 'error' | 'warning' | 'hint';
export interface Remark {
  readonly kind: string;
  readonly grade: Grade;
  readonly text: string;
  /** Id of the file, and the place in its text. */
  readonly item: string;
  readonly at: number;
}
/** What a kind of remark means, and how it is mended. */
export const FIXES: Record<string, { readonly name: string; readonly fix: (b: Book) => Book }> = {
  entities: { name: 'Write them as characters', fix: (b) => pages(b, plainEntities) },
  doctype: { name: 'Write the HTML5 doctype', fix: (b) => pages(b, modern) },
  outdated: { name: 'Replace what is outdated', fix: (b) => pages(b, modern) },
  language: { name: 'Say the language on every page', fix: (b) => pages(b, (t) => withLanguage(t, b.meta.language)) },
  headtitle: { name: 'Give every page a title', fix: (b) => pages(b, (t) => withTitle(t, b.meta.title)) },
  badid: { name: 'Rename these ids', fix: goodIds },
  twiceid: { name: 'Give the second one another id', fix: (b) => pages(b, singleIds) },
  names: { name: 'Rename the files', fix: goodNames },
  type: { name: 'Correct the types', fix: goodTypes },
  case: { name: 'Correct the addresses', fix: goodCase },
  unused: { name: 'Remove them', fix: (b) => without(b, new Set(unused(b).map((i) => i.id))) },
  toc: { name: 'Make the contents from the headings', fix: (b) => tocFromHeadings(b, new Set([1, 2])) },
  tocgone: { name: 'Take these entries out', fix: goodToc },
  twicespine: { name: 'Keep the first', fix: (b) => ({ ...b, spine: b.spine.filter((s, i) => b.spine.findIndex((x) => x.item === s.item) === i) }) },
  access: { name: 'Describe it from what is in the book', fix: withAccess },
  identifier: { name: 'Make one', fix: (b) => ({ ...b, meta: { ...b.meta, id: `urn:uuid:${crypto.randomUUID()}` } }) },
};

function pages(b: Book, change: (t: string) => string): Book {
  const items = b.items.map((i) => {
    if (i.type !== XHTML || i.text === null) return i;
    const text = change(i.text);
    return text === i.text ? i : { ...i, text };
  });
  return items.every((i, k) => i === b.items[k]) ? b : { ...b, items };
}

const ENTITIES: Record<string, string> = Object.fromEntries(
  'nbsp:00a0 iexcl:00a1 cent:00a2 pound:00a3 curren:00a4 yen:00a5 brvbar:00a6 sect:00a7 uml:00a8 copy:00a9 ordf:00aa laquo:00ab not:00ac shy:00ad reg:00ae macr:00af deg:00b0 plusmn:00b1 sup2:00b2 sup3:00b3 acute:00b4 micro:00b5 para:00b6 middot:00b7 cedil:00b8 sup1:00b9 ordm:00ba raquo:00bb frac14:00bc frac12:00bd frac34:00be iquest:00bf Agrave:00c0 Aacute:00c1 Acirc:00c2 Atilde:00c3 Auml:00c4 Aring:00c5 AElig:00c6 Ccedil:00c7 Egrave:00c8 Eacute:00c9 Ecirc:00ca Euml:00cb Igrave:00cc Iacute:00cd Icirc:00ce Iuml:00cf ETH:00d0 Ntilde:00d1 Ograve:00d2 Oacute:00d3 Ocirc:00d4 Otilde:00d5 Ouml:00d6 times:00d7 Oslash:00d8 Ugrave:00d9 Uacute:00da Ucirc:00db Uuml:00dc Yacute:00dd THORN:00de szlig:00df agrave:00e0 aacute:00e1 acirc:00e2 atilde:00e3 auml:00e4 aring:00e5 aelig:00e6 ccedil:00e7 egrave:00e8 eacute:00e9 ecirc:00ea euml:00eb igrave:00ec iacute:00ed icirc:00ee iuml:00ef eth:00f0 ntilde:00f1 ograve:00f2 oacute:00f3 ocirc:00f4 otilde:00f5 ouml:00f6 divide:00f7 oslash:00f8 ugrave:00f9 uacute:00fa ucirc:00fb uuml:00fc yacute:00fd thorn:00fe yuml:00ff OElig:0152 oelig:0153 Scaron:0160 scaron:0161 Yuml:0178 fnof:0192 circ:02c6 tilde:02dc Alpha:0391 Beta:0392 Gamma:0393 Delta:0394 Epsilon:0395 Zeta:0396 Eta:0397 Theta:0398 Iota:0399 Kappa:039a Lambda:039b Mu:039c Nu:039d Xi:039e Omicron:039f Pi:03a0 Rho:03a1 Sigma:03a3 Tau:03a4 Upsilon:03a5 Phi:03a6 Chi:03a7 Psi:03a8 Omega:03a9 alpha:03b1 beta:03b2 gamma:03b3 delta:03b4 epsilon:03b5 zeta:03b6 eta:03b7 theta:03b8 iota:03b9 kappa:03ba lambda:03bb mu:03bc nu:03bd xi:03be omicron:03bf pi:03c0 rho:03c1 sigmaf:03c2 sigma:03c3 tau:03c4 upsilon:03c5 phi:03c6 chi:03c7 psi:03c8 omega:03c9 ensp:2002 emsp:2003 thinsp:2009 zwnj:200c zwj:200d lrm:200e rlm:200f ndash:2013 mdash:2014 lsquo:2018 rsquo:2019 sbquo:201a ldquo:201c rdquo:201d bdquo:201e dagger:2020 Dagger:2021 bull:2022 hellip:2026 permil:2030 prime:2032 Prime:2033 lsaquo:2039 rsaquo:203a oline:203e frasl:2044 euro:20ac image:2111 weierp:2118 real:211c trade:2122 larr:2190 uarr:2191 rarr:2192 darr:2193 harr:2194 rArr:21d2 hArr:21d4 forall:2200 part:2202 exist:2203 empty:2205 nabla:2207 isin:2208 ni:220b prod:220f sum:2211 minus:2212 lowast:2217 radic:221a prop:221d infin:221e ang:2220 and:2227 or:2228 cap:2229 cup:222a int:222b there4:2234 sim:223c cong:2245 asymp:2248 ne:2260 equiv:2261 le:2264 ge:2265 sub:2282 sup:2283 nsub:2284 sube:2286 supe:2287 oplus:2295 otimes:2297 perp:22a5 sdot:22c5 loz:25ca spades:2660 clubs:2663 hearts:2665 diams:2666'
    .split(' ')
    .map((p) => p.split(':'))
    .map(([n, c]) => [n, String.fromCharCode(Number.parseInt(c, 16))]),
);
const NAMED = /&([a-zA-Z][a-zA-Z0-9]*);/g;
const OWN = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);
export const plainEntities = (t: string): string => t.replace(NAMED, (all, n: string) => (OWN.has(n) ? all : (ENTITIES[n] ?? all)));

const styled = (tag: string, more: string): string => {
  const m = /\sstyle\s*=\s*"([^"]*)"/.exec(tag);
  return m ? tag.replace(m[0], ` style="${m[1].replace(/;?\s*$/, '')}; ${more}"`) : tag.replace(/\s*(\/?>)$/, ` style="${more}"$1`);
};
const OLD_ATTRS =
  /\s(align|valign|bgcolor|border|cellpadding|cellspacing|width|height|clear|noshade|size|color|face|hspace|vspace|compact|nowrap|background|text|link|vlink|alink|name|summary|frame|rules|lang|language)\s*=\s*"([^"]*)"/gi;
const length = (v: string): string => (/^\d+$/.test(v) ? `${v}px` : v);
/** HTML 4 and XHTML 1.1 as HTML5: what EPUB 3 does not know any more is said in styles. */
export function modern(text: string): string {
  let t = text.replace(/<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?[^>]*>/i, '<!DOCTYPE html>');
  if (!/<!DOCTYPE/i.test(t)) t = t.replace(/<html\b/i, '<!DOCTYPE html>\n<html');
  t = t.replace(/<meta\b[^>]*http-equiv\s*=\s*["']content-type["'][^>]*>\s*/gi, '');
  if (/<head\b[^>]*>/i.test(t) && !/<meta\b[^>]*charset/i.test(t)) t = t.replace(/(<head\b[^>]*>)/i, '$1\n<meta charset="utf-8"/>');
  t = t
    .replace(/<center\b([^>]*)>/gi, (_, a: string) => styled(`<div${a}>`, 'text-align: center'))
    .replace(/<\/center>/gi, '</div>')
    .replace(/<(\/?)(?:tt)\b/gi, '<$1code')
    .replace(/<(\/?)acronym\b/gi, '<$1abbr')
    .replace(/<(\/?)strike\b/gi, '<$1s')
    .replace(/<big\b([^>]*)>/gi, (_, a: string) => styled(`<span${a}>`, 'font-size: larger'))
    .replace(/<\/big>/gi, '</span>')
    .replace(/<font\b([^>]*)>/gi, (_, a: string) => {
      const of = (n: string) => new RegExp(`\\s${n}\\s*=\\s*"([^"]*)"`, 'i').exec(a)?.[1];
      const size = of('size');
      const parts = [
        of('color') && `color: ${of('color')}`,
        of('face') && `font-family: ${of('face')}`,
        size &&
          `font-size: ${/^[+-]/.test(size) ? `${100 + Number(size) * 20}%` : ({ 1: 'x-small', 2: 'small', 3: 'medium', 4: 'large', 5: 'x-large', 6: 'xx-large', 7: 'xx-large' }[size] ?? 'medium')}`,
      ].filter(Boolean);
      return `<span${parts.length ? ` style="${parts.join('; ')}"` : ''}>`;
    })
    .replace(/<\/font>/gi, '</span>');
  return t.replace(/<([a-zA-Z][\w]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/g, (all, tag: string) => {
    const name = tag.toLowerCase();
    if (
      /^(meta|param|input|button|select|textarea|form|iframe|map|object|svg|image|rect|video|canvas|math|source|link|script|text|tspan|use|line|circle|ellipse|marker|pattern|filter|mask|foreignobject|symbol)$/.test(
        name,
      ) ||
      !OLD_ATTRS.test(all)
    )
      return all;
    OLD_ATTRS.lastIndex = 0;
    const styles: string[] = [];
    let id = '';
    let out = all.replace(OLD_ATTRS, (one, attr: string, value: string) => {
      const a = attr.toLowerCase();
      if (a === 'lang') return one;
      if (a === 'name') {
        if (name === 'a') id = value;
        return name === 'a' ? '' : one;
      }
      if (a === 'align') {
        if (name === 'img' || name === 'table')
          styles.push(value === 'center' ? 'margin-left: auto; margin-right: auto' : /^(left|right)$/i.test(value) ? `float: ${value.toLowerCase()}` : `vertical-align: ${value.toLowerCase()}`);
        else styles.push(`text-align: ${value.toLowerCase()}`);
      } else if (a === 'valign') styles.push(`vertical-align: ${value.toLowerCase()}`);
      else if (a === 'bgcolor') styles.push(`background-color: ${value}`);
      else if (a === 'color' && name === 'hr') styles.push(`color: ${value}`);
      else if (a === 'border' && name === 'table') styles.push(`border: ${Number(value) ? `${value}px solid` : '0'}`);
      else if (a === 'border') styles.push(`border: ${Number(value) ? `${value}px solid` : '0'}`);
      else if (a === 'cellspacing') styles.push(`border-spacing: ${length(value)}`);
      else if (a === 'width' || a === 'height') {
        // On pictures these are allowed as whole numbers.
        if (name === 'img' && /^\d+$/.test(value)) return one;
        styles.push(`${a}: ${length(value)}`);
      } else if (a === 'clear') styles.push(`clear: ${value === 'all' ? 'both' : value}`);
      else if (a === 'hspace') styles.push(`margin-left: ${length(value)}; margin-right: ${length(value)}`);
      else if (a === 'vspace') styles.push(`margin-top: ${length(value)}; margin-bottom: ${length(value)}`);
      else if (a === 'nowrap') styles.push('white-space: nowrap');
      else if (a === 'size' && name === 'hr') styles.push(`height: ${length(value)}`);
      else if (a === 'text' && name === 'body') styles.push(`color: ${value}`);
      return '';
    });
    if (id && !/\sid\s*=/.test(out)) out = out.replace(/\s*(\/?>)$/, ` id="${id}"$1`);
    return styles.length ? styled(out, styles.join('; ')) : out;
  });
}
const withLanguage = (t: string, lang: string): string =>
  t.replace(/<html\b([^>]*)>/i, (all, a: string) => {
    const has = (n: string) => new RegExp(`\\s${n}\\s*=`).test(a);
    const l = /\s(?:xml:)?lang\s*=\s*["']([^"']+)/.exec(a)?.[1] ?? lang;
    return has('lang') && has('xml:lang') ? all : `<html${a}${has('lang') ? '' : ` lang="${xml(l)}"`}${has('xml:lang') ? '' : ` xml:lang="${xml(l)}"`}>`;
  });
const withTitle = (t: string, book: string): string => {
  if (/<title\b[^>]*>[^<]*\S[^<]*<\/title>/i.test(t)) return t;
  const title = `<title>${xml(titleOf(t.replace(/<title\b[\s\S]*?<\/title>/i, '')) || book || 'Page')}</title>`;
  if (/<title\b/i.test(t)) return t.replace(/<title\b[^>]*(?:\/>|>[\s\S]*?<\/title>)/i, title);
  return t.replace(/(<head\b[^>]*>)/i, `$1\n${title}`);
};
const ID = /(\sid\s*=\s*)(["'])([^"']*)\2/g;
/** Every id, with its place; words that only look like one, in an example for instance, do not count. */
function everyId(text: string): { id: string; at: number }[] {
  const out: { id: string; at: number }[] = [];
  eachTag(text, (t, at) => {
    for (const m of t.matchAll(ID)) out.push({ id: m[3], at: at + m.index });
    return t;
  });
  return out;
}
const goodId = (x: string): boolean => /^[\p{L}_][\p{L}\p{N}\p{M}_.\-·]*$/u.test(x);
function goodIds(b: Book): Book {
  const of = new Map<string, Map<string, string>>();
  for (const i of b.items) {
    if (i.type !== XHTML || !i.text) continue;
    const all = new Set(everyId(i.text).map((x) => x.id));
    const map = new Map<string, string>();
    for (const x of all) {
      if (goodId(x)) continue;
      let n = `id-${x.replace(/[^\p{L}\p{N}_.-]+/gu, '-')}`;
      while (all.has(n)) n += '-';
      all.add(n);
      map.set(x, n);
    }
    if (map.size) of.set(i.path, map);
  }
  const f = (h: string): string => {
    const [path, part] = h.split('#');
    const n = part && of.get(path)?.get(part);
    return n ? `${path}#${n}` : h;
  };
  const toc = (list: Book['toc']): Book['toc'] => list.map((e) => ({ ...e, href: f(e.href), inside: toc(e.inside) }));
  return {
    ...b,
    items: b.items.map((i) => {
      if (i.text === null) return i;
      const own = of.get(i.path);
      const text = own ? eachTag(i.text, (t) => t.replace(ID, (all, a: string, q: string, x: string) => (own.has(x) ? `${a}${q}${own.get(x)}${q}` : all))) : i.text;
      const next = changeLinks({ ...i, text }, (t, raw) => (f(t) === t ? null : `${raw.replace(/#.*$/, '')}#${f(t).split('#')[1]}`));
      return next === i.text ? i : { ...i, text: next };
    }),
    toc: toc(b.toc),
    landmarks: b.landmarks.map((l) => ({ ...l, href: f(l.href) })),
    pages: b.pages.map((p) => ({ ...p, href: f(p.href) })),
  };
}
function singleIds(t: string): string {
  const seen = new Set<string>();
  const all = new Set(everyId(t).map((x) => x.id));
  const one = (all_: string, a: string, q: string, x: string): string => {
    if (!seen.has(x)) {
      seen.add(x);
      return all_;
    }
    let n = 2;
    while (all.has(`${x}-${n}`)) n++;
    all.add(`${x}-${n}`);
    return `${a}${q}${x}-${n}${q}`;
  };
  return eachTag(t, (tag) => tag.replace(ID, one));
}
const plainName = (path: string): string =>
  path
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w./-]+/g, '-')
    .replace(/-+(?=\.|\/|$)/g, '')
    .replace(/(^|\/)[-.]+/g, '$1');
function goodNames(b: Book): Book {
  const map = new Map<string, string>();
  const rest = { items: b.items.filter((i) => plainName(i.path) === i.path) };
  for (const i of b.items) {
    if (plainName(i.path) === i.path) continue;
    const name = freePath(rest, plainName(i.path).replace(/(^|\/)(\.[a-z0-9]+)$/i, '$1file$2') || 'file');
    rest.items.push({ ...i, path: name });
    map.set(i.path, name);
  }
  return renamed(b, map);
}
/** What a file really is, by its first bytes. */
export function sniffed(d: Uint8Array): string {
  const s = String.fromCharCode(...d.subarray(0, 12));
  if (d[0] === 0xff && d[1] === 0xd8) return 'image/jpeg';
  if (s.startsWith('\u0089PNG')) return 'image/png';
  if (s.startsWith('GIF8')) return 'image/gif';
  if (s.startsWith('RIFF') && s.slice(8) === 'WEBP') return 'image/webp';
  if (s.startsWith('OTTO')) return 'font/otf';
  if (s.startsWith('wOFF')) return 'font/woff';
  if (s.startsWith('wOF2')) return 'font/woff2';
  if (s.startsWith('\u0000\u0001\u0000\u0000') || s.startsWith('true')) return 'font/ttf';
  if (s.startsWith('BM')) return 'image/bmp';
  if (s.startsWith('ID3') || (d[0] === 0xff && (d[1] & 0xe6) === 0xe2)) return 'audio/mpeg';
  return '';
}
const SAME: Record<string, string> = {
  'application/vnd.ms-opentype': 'font/otf',
  'application/font-sfnt': 'font/ttf',
  'application/x-font-ttf': 'font/ttf',
  'application/x-font-truetype': 'font/ttf',
  'application/x-font-otf': 'font/otf',
  'application/font-woff': 'font/woff',
  'application/x-font-opentype': 'font/otf',
  'image/jpg': 'image/jpeg',
  'font/opentype': 'font/otf',
  'application/x-font-woff': 'font/woff',
  'audio/mp3': 'audio/mpeg',
};
const rightType = (i: Item): string => {
  if (i.data) {
    const s = sniffed(i.data);
    if (s && !(s === 'font/ttf' && SAME[i.type] === 'font/otf')) return s;
  }
  return SAME[i.type] ?? i.type;
};
function goodTypes(b: Book): Book {
  const items = b.items.map((i) => (rightType(i) === i.type ? i : { ...i, type: rightType(i) }));
  return { ...b, items };
}
function goodCase(b: Book): Book {
  const known = new Map(b.items.map((i) => [i.path.toLowerCase(), i.path]));
  return {
    ...b,
    items: b.items.map((i) => {
      if (i.text === null) return i;
      const text = changeLinks(i, (t, raw) => {
        const path = t.replace(/#.*$/, '');
        const right = known.get(path.toLowerCase());
        if (!right || right === path) return null;
        // Only the letters of the name change; how the address is written stays.
        const own = raw.replace(/[?#].*$/, '');
        const tail = right.slice(-own.replace(/^(?:\.\.?\/)+/, '').length);
        return tail.toLowerCase() === own.replace(/^(?:\.\.?\/)+/, '').toLowerCase() ? raw.replace(own, own.slice(0, own.length - tail.length) + tail) : null;
      });
      return text === i.text ? i : { ...i, text };
    }),
  };
}
const targets = (b: Book): ((href: string) => 'file' | 'part' | '') => {
  const ids = new Map<string, Set<string>>();
  return (href) => {
    const [path, part] = href.split('#');
    const i = itemAt(b, path);
    if (!i) return 'file';
    if (!part || i.type !== XHTML) return '';
    if (!ids.has(path)) ids.set(path, idsIn(i.text ?? ''));
    let name = part;
    try {
      name = decodeURIComponent(part);
    } catch {
      /* It is written as it is. */
    }
    return ids.get(path)?.has(name) || ids.get(path)?.has(part) ? '' : 'part';
  };
};
function goodToc(b: Book): Book {
  const gone = targets(b);
  const clean = (list: Book['toc']): Book['toc'] =>
    list.flatMap((e) => {
      const inside = clean(e.inside);
      const g = e.href ? gone(e.href) : '';
      if (g === 'file') return inside;
      return [{ ...e, href: g === 'part' ? e.href.replace(/#.*$/, '') : e.href, inside }];
    });
  return { ...b, toc: clean(b.toc), landmarks: b.landmarks.filter((l) => !gone(l.href)), pages: b.pages.filter((p) => !gone(p.href)) };
}
const IMG = /<img\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
/** What the book can say about who can read it, by looking at it. */
export function withAccess(b: Book): Book {
  const text = pagesOf(b)
    .map((p) => p.text ?? '')
    .join('\n');
  const pictures = [...text.matchAll(IMG)];
  const described = pictures.every((m) => /\salt\s*=/.test(m[1]));
  const sound = b.items.some((i) => /^(audio|video)\//.test(i.type));
  const film = b.items.some((i) => i.type.startsWith('video/'));
  const seen = pictures.length > 0 || /<svg\b/i.test(text);
  const access: Record<string, readonly string[]> = {
    accessMode: ['textual', ...(seen ? ['visual'] : []), ...(sound ? ['auditory'] : [])],
    accessModeSufficient: [!seen || described ? 'textual' : 'textual,visual'],
    accessibilityFeature: [
      'structuralNavigation',
      'tableOfContents',
      'readingOrder',
      'displayTransformability',
      ...(seen && described ? ['alternativeText'] : []),
      ...(/<math\b/i.test(text) ? ['MathML'] : []),
      ...(b.pages.length ? ['pageBreakMarkers', 'pageNavigation'] : []),
    ],
    accessibilityHazard: film ? ['unknown'] : ['none'],
    accessibilitySummary: [
      `The text can be enlarged, reflowed and read aloud, and has contents and headings to move by.${seen ? (described ? ' Pictures are described in words.' : ' Not all pictures are described in words.') : ''}`,
    ],
  };
  if (b.fixed) access.accessibilityFeature = access.accessibilityFeature.filter((x) => x !== 'displayTransformability');
  return { ...b, meta: { ...b.meta, access } };
}

const lineAt = (text: string, line: number, col = 1): number => {
  let at = 0;
  for (let n = 1; n < line; n++) at = text.indexOf('\n', at) + 1 || text.length;
  return Math.min(text.length, at + Math.max(0, col - 1));
};
const CORE =
  /^(image\/(gif|jpeg|png|svg\+xml|webp)|audio\/(mpeg|mp4|ogg)|text\/(css|javascript)|application\/(xhtml\+xml|javascript|ecmascript|x-dtbncx\+xml|smil\+xml|pls\+xml|vnd\.ms-opentype|font-sfnt|font-woff|x-font-ttf)|font\/(ttf|otf|woff2?|sfnt)|video\/.*)$/;

export function checked(b: Book): Remark[] {
  const out: Remark[] = [];
  const say = (kind: string, grade: Grade, text: string, item = '', at = 0) => out.push({ kind, grade, text, item, at });
  const m = b.meta;
  if (!m.title) say('title', 'error', 'The book has no title.');
  if (!m.id) say('identifier', 'error', 'The book has no identifier.');
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(m.language)) say('booklanguage', 'error', `“${m.language}” is no language code; “en” or “hi” would be one.`);
  if (!m.people.some((p) => p.role === 'aut')) say('author', 'hint', 'No author is named.');
  if (!b.cover) say('cover', 'warning', 'The book has no cover picture.');
  const isbn = m.isbn.replace(/[\s-]/g, '');
  if (
    isbn &&
    !(isbn.length === 13
      ? [...isbn].reduce((s, c, i) => s + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0
      : isbn.length === 10 && [...isbn].reduce((s, c, i) => s + (/x/i.test(c) ? 10 : Number(c)) * (10 - i), 0) % 11 === 0)
  )
    say('isbn', 'warning', `The ISBN ${m.isbn} has a wrong digit.`);
  if (!Object.keys(m.access).length) say('access', 'hint', 'The book does not say how accessible it is. Shops in the EU ask for it.');
  if (!b.spine.length) say('spine', 'error', 'The book has no pages.');
  b.spine.forEach((s, i) => {
    const p = b.items.find((x) => x.id === s.item);
    if (p && p.type !== XHTML && p.type !== 'image/svg+xml') say('spine', 'error', `${p.path} is among the pages, but is none.`, p.id);
    if (b.spine.findIndex((x) => x.item === s.item) < i) say('twicespine', 'error', `${p?.path} is among the pages twice.`, s.item);
  });
  const gone = targets(b);
  const known = new Map(b.items.map((i) => [i.path.toLowerCase(), i.path]));

  for (const i of b.items) {
    if (i.text === null ? !i.data?.length : !i.text.trim()) {
      say('empty', 'error', `${i.path} is empty or missing.`, i.id);
      continue;
    }
    if (plainName(i.path) !== i.path) say('names', 'warning', `${i.path}: spaces and special letters in file names trouble some e-readers.`, i.id);
    const right = rightType(i);
    if (right !== i.type) say('type', SAME[i.type] ? 'hint' : 'error', `${i.path} is listed as ${i.type}, but is ${right}.`, i.id);
    else if (!CORE.test(i.type)) say('foreign', 'warning', `${i.path}: not every e-reader can show ${extension(i.path).toUpperCase() || i.type} files.`, i.id);
    if (i.text === null) {
      if (i.type.startsWith('image/') && (i.data?.length ?? 0) > 5_000_000) say('heavy', 'hint', `${i.path} has ${((i.data?.length ?? 0) / 1e6).toFixed(1)} MB; some shops charge for the size.`, i.id);
      continue;
    }
    const text = i.text;
    const missing = new Set<string>();
    changeLinks(i, (t, raw) => {
      const g = /^[a-z][a-z0-9+.-]*:/i.test(t) ? '' : gone(t);
      if (g && !missing.has(t)) {
        missing.add(t);
        const at = Math.max(0, text.indexOf(raw));
        const path = t.replace(/#.*$/, '');
        const near = known.get(path.toLowerCase());
        if (g === 'file' && near) say('case', 'error', `${raw} is written ${near} in the book.`, i.id, at);
        else if (g === 'file') say('missing', 'error', `${raw} leads to a file that is not in the book.`, i.id, at);
        else say('missingpart', 'error', `${raw} leads to a place that does not exist.`, i.id, at);
      }
      return null;
    });
    if (i.type === 'text/css') {
      if (/position\s*:\s*fixed/i.test(text)) say('css', 'warning', `${i.path}: “position: fixed” does not work on pages that are turned.`, i.id, text.search(/position\s*:\s*fixed/i));
      const count = (c: string) => text.replace(/\/\*[\s\S]*?\*\/|"[^"]*"|'[^']*'/g, '').split(c).length;
      if (count('{') !== count('}')) say('css', 'error', `${i.path}: a brace is not closed.`, i.id);
      continue;
    }
    if (i.type !== XHTML) continue;
    const named = [...text.matchAll(NAMED)].filter((e) => !OWN.has(e[1]));
    if (named.length)
      say('entities', 'error', `${i.path}: ${[...new Set(named.map((e) => e[0]))].slice(0, 5).join(' ')} ${named.length === 1 ? 'is' : 'are'} not known in XHTML.`, i.id, named[0].index);
    const v = XMLValidator.validate(plainEntities(text).replace(/<!DOCTYPE[^>]*>/i, ''), { allowBooleanAttributes: false });
    if (v !== true) {
      say('form', 'error', `${i.path}, line ${v.err.line}: ${v.err.msg}`, i.id, lineAt(text, v.err.line, v.err.col));
      continue;
    }
    const type = /<!DOCTYPE[^>]*>/i.exec(text)?.[0];
    if (type && !/^<!DOCTYPE\s+html\s*>$/i.test(type)) say('doctype', 'error', `${i.path} has the doctype of an older version.`, i.id, text.indexOf(type));
    const old =
      /<(center|font|big|tt|acronym|strike)\b|<(?!(?:meta|param|input|button|select|textarea|form|iframe|map|object|svg|image|rect|video|canvas|source|link|script)\b)[a-z][^>]*\s(align|valign|bgcolor|cellpadding|cellspacing|hspace|vspace|nowrap|noshade)\s*=|<a\b[^>]*\sname\s*=|<meta\b[^>]*http-equiv\s*=\s*["']content-type/i.exec(
        text,
      );
    if (old)
      say(
        'outdated',
        'error',
        `${i.path}: ${old[1] ? `<${old[1]}>` : old[2] ? `the attribute ${old[2]}` : old[0].startsWith('<a') ? '<a name="…">' : 'the old way to name the encoding'} is not allowed in EPUB 3.`,
        i.id,
        old.index,
      );
    const html = /<html\b([^>]*)>/i.exec(text);
    if (html && !/\slang\s*=/.test(html[1])) say('language', 'warning', `${i.path} does not say its language, so it may be read aloud wrongly.`, i.id, html.index);
    if (!/<title\b[^>]*>[^<]*\S[^<]*<\/title>/i.test(text)) say('headtitle', 'error', `${i.path} has no title in its head.`, i.id);
    const seen = new Set<string>();
    for (const { id, at } of everyId(text)) {
      if (seen.has(id)) say('twiceid', 'error', `${i.path}: the id “${id}” is there twice.`, i.id, at);
      if (!goodId(id)) say('badid', 'error', `${i.path}: “${id}” cannot be an id; it has to begin with a letter.`, i.id, at);
      seen.add(id);
    }
    for (const p of text.matchAll(IMG))
      if (!/\salt\s*=/.test(p[1]))
        say(
          'alt',
          'warning',
          `${i.path}: a picture has no words for people who cannot see it (${resolved(i.path, /\ssrc\s*=\s*["']([^"']+)/.exec(p[1])?.[1] ?? '').replace(/^.*\//, '')}).`,
          i.id,
          p.index,
        );
    const far = /<(?:img|audio|source|video|link|script)\b[^>]*\b(?:src|href)\s*=\s*["'](https?:[^"']+)/i.exec(text);
    if (far) say('remote', 'error', `${i.path} loads ${far[1].slice(0, 80)} from the internet.`, i.id, far.index);
    if (/<script\b/i.test(text)) say('script', 'warning', `${i.path} has scripts, which most e-readers do not run.`, i.id, text.search(/<script\b/i));
    if (text.length > 400_000) say('long', 'hint', `${i.path} is very long; older e-readers get slow. Split it at its headings.`, i.id);
  }
  if (!b.toc.length) say('toc', 'error', 'The book has no contents.');
  const order = new Map(pagesOf(b).map((p, n) => [p.path, n]));
  let last = -1;
  let turned = false;
  const look = (list: Book['toc']) => {
    for (const e of list) {
      const g = e.href ? gone(e.href) : '';
      if (g) say('tocgone', 'error', `The contents: “${e.title}” leads ${g === 'file' ? 'to a file that is not there' : 'to a place that does not exist'}.`);
      if (!e.title) say('tocempty', 'warning', 'An entry of the contents has no words.');
      const n = order.get(e.href.replace(/#.*$/, ''));
      if (n !== undefined) {
        if (n < last && !turned) {
          turned = true;
          say('tocorder', 'hint', `The contents: “${e.title}” comes after something that is further on in the book.`);
        }
        last = n;
      }
      look(e.inside);
    }
  };
  look(b.toc);
  let was = 0;
  for (const h of headingsOf(b)) {
    if (h.level > was + 1 && was) say('jump', 'hint', `“${h.title}” is a heading of level ${h.level} below one of level ${was}; people who move by headings miss a step.`, h.item, h.at);
    was = h.level;
  }
  const left = unused(b);
  for (const i of left) say('unused', 'hint', `${i.path}: nothing in the book leads to it.`, i.id);
  const rank = { error: 0, warning: 1, hint: 2 };
  return out.sort((x, y) => rank[x.grade] - rank[y.grade]);
}
/** Mends everything of these kinds; some mends uncover others, so it is looked over again. */
export function mended(b: Book, kinds: readonly string[]): Book {
  let next = b;
  for (const k of ['entities', 'doctype', 'outdated', 'headtitle', 'language', 'badid', 'twiceid', 'case', 'names', 'type', 'identifier', 'twicespine', 'tocgone', 'toc', 'unused', 'access'])
    if (kinds.includes(k)) next = FIXES[k].fix(next);
  return next;
}
export { groupOf, typeOf };
