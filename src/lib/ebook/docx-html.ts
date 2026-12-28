/** A Word document as clean HTML: headings, lists, tables, pictures, links and footnotes, without the clutter of its styles. */
import { textContent } from 'domutils';
import { strFromU8 } from 'fflate';
import { type Element, parseXml, resolved, typeOf, walk } from './book';
import { xml } from './epub-write';

type Node = Element['children'][number];
export interface Converted {
  readonly html: string;
  readonly files: readonly { readonly path: string; readonly type: string; readonly data: Uint8Array }[];
  readonly title: string;
  readonly author: string;
  readonly language: string;
}
const isEl = (n: Node): n is Element => 'attribs' in n;
const kids = (e: { children: readonly Node[] } | undefined, name?: string): Element[] => ((e?.children ?? []) as Node[]).filter(isEl).filter((c) => !name || c.name === name);
const kid = (e: { children: readonly Node[] } | undefined, name: string): Element | undefined => kids(e, name)[0];
const val = (e: Element | undefined): string => e?.attribs['w:val'] ?? '';
/** <w:b/> is on, <w:b w:val="0"/> is off. */
const on = (e: Element | undefined): boolean => !!e && !/^(0|false|none|off)$/.test(e.attribs['w:val'] ?? '');

interface Style {
  readonly level: number;
  readonly kind: '' | 'quote' | 'list' | 'toc' | 'code' | 'caption';
  readonly bold: boolean;
  readonly italic: boolean;
  readonly num: string;
}
export function docxHtml(files: Record<string, Uint8Array>): Converted {
  const text = (n: string) => (files[n] ? strFromU8(files[n]) : '');
  const main = Object.keys(files).find((n) => /^word\/document\d*\.xml$/.test(n)) ?? '';
  if (!main) throw new Error('This file has no Word document inside.');
  const rels = (of: string): Map<string, { target: string; away: boolean }> => {
    const map = new Map<string, { target: string; away: boolean }>();
    const path = of.replace(/([^/]+)$/, '_rels/$1.rels');
    for (const e of walk(parseXml(text(path)).children))
      if (e.name === 'Relationship')
        map.set(e.attribs.Id, { target: e.attribs.TargetMode === 'External' ? e.attribs.Target : resolved(of, e.attribs.Target), away: e.attribs.TargetMode === 'External' });
    return map;
  };
  // Styles: what they mean, also through the ones they are based on.
  const raw = new Map<string, Element>();
  for (const s of walk(parseXml(text('word/styles.xml')).children)) if (s.name === 'w:style') raw.set(s.attribs['w:styleId'], s);
  const known = new Map<string, Style>();
  const styleOf = (id: string, depth = 0): Style => {
    const got = known.get(id);
    if (got) return got;
    const s = raw.get(id);
    const under = val(kid(s, 'w:basedOn'));
    const below: Style = under && depth < 12 ? styleOf(under, depth + 1) : { level: 0, kind: '', bold: false, italic: false, num: '' };
    const name = val(kid(s, 'w:name')).toLowerCase();
    const [p, r] = [kid(s, 'w:pPr'), kid(s, 'w:rPr')];
    const outline = kid(p, 'w:outlineLvl');
    const heading = /^heading (\d)$/.exec(name);
    const own: Style = {
      level: heading ? Math.min(6, Number(heading[1])) : name === 'title' ? 1 : outline && Number(val(outline)) < 6 ? Number(val(outline)) + 1 : below.level,
      kind: /^toc( |$)|table of contents|toc heading/.test(name)
        ? 'toc'
        : /quote|block text/.test(name)
          ? 'quote'
          : /^(html )?(code|preformatted|source)/.test(name)
            ? 'code'
            : /caption/.test(name)
              ? 'caption'
              : below.kind,
      bold: kid(r, 'w:b') ? on(kid(r, 'w:b')) : below.bold,
      italic: kid(r, 'w:i') ? on(kid(r, 'w:i')) : below.italic,
      num: val(kid(kid(p, 'w:numPr'), 'w:numId')) || below.num,
    };
    known.set(id, own);
    return own;
  };
  // Lists: bullets or numbers, by level.
  const abstract = new Map<string, Map<string, string>>();
  const lists = new Map<string, Map<string, string>>();
  for (const e of walk(parseXml(text('word/numbering.xml')).children)) {
    if (e.name === 'w:abstractNum') abstract.set(e.attribs['w:abstractNumId'], new Map(kids(e, 'w:lvl').map((l) => [l.attribs['w:ilvl'], val(kid(l, 'w:numFmt'))])));
    else if (e.name === 'w:num') lists.set(e.attribs['w:numId'], abstract.get(val(kid(e, 'w:abstractNumId'))) ?? new Map());
  }
  const pictures = new Map<string, { path: string; type: string; data: Uint8Array }>();
  const picture = (path: string): string => {
    const data = files[path];
    // Drawings for Windows and Mac only cannot be shown in a book.
    if (!data || /\.(emf|wmf|pict?|tiff?)$/i.test(path)) return '';
    if (!pictures.has(path)) pictures.set(path, { path: `images/${path.replace(/^.*\//, '')}`, type: typeOf(path), data });
    return pictures.get(path)?.path ?? '';
  };
  const notes = new Map<string, Element>();
  for (const [file, kind] of [
    ['word/footnotes.xml', 'f'],
    ['word/endnotes.xml', 'e'],
  ])
    for (const e of walk(parseXml(text(file)).children))
      if (e.name === 'w:footnote' || e.name === 'w:endnote') if (!e.attribs['w:type'] || e.attribs['w:type'] === 'normal') notes.set(kind + e.attribs['w:id'], e);
  const asked: string[] = [];

  /** Runs, links and pictures of a paragraph.  Equal neighbours become one. */
  const inside = (p: Element, rel: ReturnType<typeof rels>, base: Style): string => {
    const parts: { tags: string; html: string }[] = [];
    const put = (tags: string, html: string) => {
      const last = parts[parts.length - 1];
      if (last && last.tags === tags) last.html += html;
      else parts.push({ tags, html });
    };
    let field: string | null = null;
    let link = '';
    const run = (r: Element, extra: string) => {
      const pr = kid(r, 'w:rPr');
      const st = styleOf(val(kid(pr, 'w:rStyle')));
      const [b, i] = [kid(pr, 'w:b') ? on(kid(pr, 'w:b')) : st.bold, kid(pr, 'w:i') ? on(kid(pr, 'w:i')) : st.italic];
      const up = val(kid(pr, 'w:vertAlign'));
      if (on(kid(pr, 'w:vanish'))) return;
      const tags = [
        extra,
        // A heading is bold already.
        b && !base.level && !base.bold ? 'strong' : '',
        i && !base.italic ? 'em' : '',
        on(kid(pr, 'w:strike')) || on(kid(pr, 'w:dstrike')) ? 's' : '',
        kid(pr, 'w:u') && on(kid(pr, 'w:u')) && !extra ? 'u' : '',
        up === 'superscript' ? 'sup' : up === 'subscript' ? 'sub' : '',
        on(kid(pr, 'w:smallCaps')) ? 'span style="font-variant: small-caps"' : '',
        st.kind === 'code' ? 'code' : '',
      ]
        .filter(Boolean)
        .join('\n');
      for (const c of kids(r)) {
        if (c.name === 'w:t') put(tags, xml(textContent(c)));
        else if (c.name === 'w:tab') put(tags, ' ');
        else if (c.name === 'w:br' || c.name === 'w:cr') put(tags, c.attribs['w:type'] === 'page' || c.attribs['w:type'] === 'column' ? '' : '<br/>');
        else if (c.name === 'w:noBreakHyphen') put(tags, '\u2011');
        else if (c.name === 'w:softHyphen') put(tags, '\u00ad');
        else if (c.name === 'w:sym') put(tags, symbol(c.attribs['w:font'] ?? '', c.attribs['w:char'] ?? ''));
        else if (c.name === 'w:footnoteReference' || c.name === 'w:endnoteReference') {
          const key = (c.name === 'w:footnoteReference' ? 'f' : 'e') + c.attribs['w:id'];
          if (!notes.has(key)) continue;
          asked.push(key);
          const n = asked.length;
          put('', `<sup><a epub:type="noteref" role="doc-noteref" id="ref-${n}" href="#note-${n}">${n}</a></sup>`);
        } else if (c.name === 'w:fldChar') {
          const t = c.attribs['w:fldCharType'];
          if (t === 'begin') field = '';
          else if (t === 'separate') {
            const m = /HYPERLINK\s+(?:\\l\s+)?"([^"]+)"/.exec(field ?? '');
            link = m ? (/\\l/.test(field ?? '') ? `#${m[1]}` : m[1]) : '';
            field = null;
          } else if (t === 'end') {
            field = null;
            link = '';
          }
        } else if (c.name === 'w:instrText') field = (field ?? '') + textContent(c);
        else if (c.name === 'w:drawing' || c.name === 'w:pict' || c.name === 'w:object' || c.name === 'mc:AlternateContent') draw(c, rel, tags);
      }
    };
    const draw = (e: Element, r: ReturnType<typeof rels>, tags: string) => {
      const seen = new Set<string>();
      let words = '';
      for (const x of walk([e])) {
        if (x.name === 'wp:docPr') words = x.attribs.descr || '';
        const id = x.name === 'a:blip' ? x.attribs['r:embed'] : x.name === 'v:imagedata' ? x.attribs['r:id'] : '';
        const target = id ? r.get(id)?.target : '';
        if (!target || seen.has(target)) continue;
        seen.add(target);
        const src = picture(target);
        if (src) put(tags, `<img src="${xml(src)}" alt="${xml(words)}"/>`);
      }
    };
    const go = (list: readonly Element[], extra: string) => {
      for (const c of list) {
        if (c.name === 'w:r') {
          const to = extra || (link ? `a href="${xml(link)}"` : '');
          run(c, to);
        } else if (c.name === 'w:hyperlink') {
          const target = c.attribs['r:id'] ? rel.get(c.attribs['r:id'])?.target : '';
          const href = target ? target + (c.attribs['w:anchor'] ? `#${c.attribs['w:anchor']}` : '') : c.attribs['w:anchor'] ? `#${c.attribs['w:anchor']}` : '';
          go(kids(c), href ? `a href="${xml(href)}"` : extra);
        } else if (c.name === 'w:bookmarkStart') {
          const name = c.attribs['w:name'] ?? '';
          if (name && !name.startsWith('_GoBack')) put('', `<a id="${xml(name)}"></a>`);
        } else if (['w:ins', 'w:smartTag', 'w:sdtContent', 'w:moveTo', 'w:fldSimple'].includes(c.name)) go(kids(c), extra);
        else if (c.name === 'w:sdt') go(kids(kid(c, 'w:sdtContent')), extra);
        else if (c.name === 'm:oMath' || c.name === 'm:oMathPara')
          put(
            'em',
            xml(
              [...walk([c])]
                .filter((x) => x.name === 'm:t')
                .map((x) => textContent(x))
                .join(''),
            ),
          );
      }
    };
    go(kids(p), '');
    return parts
      .map(({ tags, html }) => {
        if (!tags || !html) return html;
        const list = tags.split('\n');
        return `${list.map((t) => `<${t}>`).join('')}${html}${[...list]
          .reverse()
          .map((t) => `</${t.split(' ')[0]}>`)
          .join('')}`;
      })
      .join('')
      .trim();
  };

  const blocks = (list: readonly Element[], rel: ReturnType<typeof rels>): string => {
    const out: string[] = [];
    /** Lists that are open: their kind, and whether an item is open in them. */
    const open: { tag: string; level: number }[] = [];
    const close = (to: number) => {
      while (open.length && open[open.length - 1].level >= to) out.push(`</li></${open.pop()?.tag}>`);
    };
    let quote = false;
    const endQuote = () => {
      if (quote) out.push('</blockquote>');
      quote = false;
    };
    for (const e of list) {
      if (e.name === 'w:sdt') {
        close(0);
        endQuote();
        // Contents made by Word are made anew here.
        if ([...walk([kid(e, 'w:sdtPr') ?? e])].some((x) => x.name === 'w:docPartGallery' && /table of contents/i.test(val(x)))) continue;
        out.push(blocks(kids(kid(e, 'w:sdtContent')), rel));
        continue;
      }
      if (e.name === 'w:tbl') {
        close(0);
        endQuote();
        out.push(table(e, rel));
        continue;
      }
      if (e.name !== 'w:p') continue;
      const pr = kid(e, 'w:pPr');
      const st = styleOf(val(kid(pr, 'w:pStyle')));
      if (st.kind === 'toc') continue;
      const own = kid(pr, 'w:outlineLvl');
      const level = own && Number(val(own)) < 6 ? Number(val(own)) + 1 : st.level;
      const html = inside(e, rel, { ...st, level });
      const num = kid(pr, 'w:numPr');
      const numId = num ? val(kid(num, 'w:numId')) : st.num;
      if (numId && numId !== '0' && !level) {
        endQuote();
        const depth = Number(val(kid(num, 'w:ilvl')) || 0) + 1;
        const tag = /^(bullet|none|)$/.test(lists.get(numId)?.get(String(depth - 1)) ?? 'bullet') ? 'ul' : 'ol';
        close(depth + 1);
        const last = open[open.length - 1];
        if (last?.level === depth && last.tag === tag) out.push('</li><li>');
        else {
          close(depth);
          open.push({ tag, level: depth });
          out.push(`<${tag}><li>`);
        }
        out.push(html);
        continue;
      }
      close(0);
      if (!html.replace(/<a id="[^"]*"><\/a>/g, '')) {
        if (html) out.push(html.replace(/^/, '<p>').concat('</p>'));
        continue;
      }
      if (st.kind === 'quote' && !level) {
        if (!quote) out.push('<blockquote>');
        quote = true;
        out.push(`<p>${html}</p>`);
        continue;
      }
      endQuote();
      const align = val(kid(pr, 'w:jc'));
      const look = align === 'center' || align === 'right' || align === 'end' ? ` style="text-align: ${align === 'end' ? 'right' : align}${level ? '' : '; text-indent: 0'}"` : '';
      if (level) out.push(`<h${level}${look}>${html}</h${level}>`);
      else if (st.kind === 'code') out.push(`<pre>${html}</pre>`);
      else if (/^(?:<a id="[^"]*"><\/a>)*<img\b[^>]*\/>$/.test(html)) out.push(`<figure>${html}</figure>`);
      else out.push(`<p${st.kind === 'caption' ? ' class="caption"' : ''}${look}>${html}</p>`);
    }
    close(0);
    endQuote();
    return out
      .join('\n')
      .replace(/<\/pre>\n<pre>/g, '\n')
      .replace(/<\/figure>\n<p class="caption"[^>]*>([\s\S]*?)<\/p>/g, '<figcaption>$1</figcaption></figure>');
  };
  const table = (e: Element, rel: ReturnType<typeof rels>): string => {
    interface Cell {
      html: string;
      span: number;
      rows: number;
      from: number;
      on: boolean;
    }
    const rows: Cell[][] = [];
    const heads: boolean[] = [];
    for (const r of kids(e, 'w:tr')) {
      let col = 0;
      const row: Cell[] = [];
      heads.push(!!kid(kid(r, 'w:trPr'), 'w:tblHeader'));
      const cells = kids(r).flatMap((c) => (c.name === 'w:tc' ? [c] : c.name === 'w:sdt' ? kids(kid(c, 'w:sdtContent'), 'w:tc') : []));
      for (const c of cells) {
        const pr = kid(c, 'w:tcPr');
        const span = Number(val(kid(pr, 'w:gridSpan'))) || 1;
        const merge = kid(pr, 'w:vMerge');
        const goes = !!merge && val(merge) !== 'restart';
        if (goes)
          for (const above of [...rows].reverse()) {
            const x = above.find((y) => y.from === col);
            if (x?.on) {
              x.rows++;
              break;
            }
          }
        row.push({ html: goes ? '' : blocks(kids(c), rel).replace(/^<p>([\s\S]*)<\/p>$/, (all, t: string) => (t.includes('<p') ? all : t)), span, rows: 1, from: col, on: !goes });
        col += span;
      }
      rows.push(row);
    }
    // A table with one cell is a frame about a text.
    if (rows.length === 1 && rows[0].length === 1) return `<div class="box">${rows[0][0].html}</div>`;
    const tr = (r: Cell[], tag: string) =>
      `<tr>${r
        .filter((c) => c.on)
        .map((c) => `<${tag}${c.span > 1 ? ` colspan="${c.span}"` : ''}${c.rows > 1 ? ` rowspan="${c.rows}"` : ''}>${c.html}</${tag}>`)
        .join('')}</tr>`;
    const n = heads.findIndex((h) => !h);
    const top = Math.max(0, n);
    return `<table>${
      top
        ? `<thead>${rows
            .slice(0, top)
            .map((r) => tr(r, 'th'))
            .join('')}</thead>`
        : ''
    }<tbody>${rows
      .slice(top)
      .map((r) => tr(r, 'td'))
      .join('')}</tbody></table>`;
  };
  const doc = parseXml(text(main));
  const body = [...walk(doc.children)].find((e) => e.name === 'w:body');
  let html = blocks(kids(body), rels(main));
  if (asked.length) {
    // Notes can have notes of their own nowhere, so the list stands still here.
    const list = asked.map((key, i) => {
      const e = notes.get(key);
      const rel = rels(key[0] === 'f' ? 'word/footnotes.xml' : 'word/endnotes.xml');
      const inner = blocks(kids(e), rel).trim();
      const back = ` <a href="#ref-${i + 1}" role="doc-backlink">↩</a>`;
      return `<aside epub:type="footnote" role="doc-footnote" id="note-${i + 1}">${/<\/p>$/.test(inner) ? inner.replace(/^<p([^>]*)>/, `<p$1>${i + 1}. `).replace(/<\/p>$/, `${back}</p>`) : `<p>${i + 1}. ${inner}${back}</p>`}</aside>`;
    });
    html += `\n<section class="footnotes">\n${list.join('\n')}\n</section>`;
  }
  // Addresses to places that are not there would be mistakes; places nobody asks for are clutter.
  const places = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const used = new Set([...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]));
  html = html
    .replace(/<a href="#([^"]+)">([\s\S]*?)<\/a>/g, (all, id: string, t: string) => (places.has(id) ? all : t))
    .replace(/<a id="([^"]+)"><\/a>/g, (all, id: string) => (used.has(id) ? all : ''))
    .replace(/<p><\/p>\n?/g, '');
  const core = parseXml(text('docProps/core.xml'));
  const about = (n: string) => textContent([...walk(core.children)].find((e) => e.name === n) ?? []).trim();
  const lang = [...walk(parseXml(text('word/styles.xml')).children)].find((e) => e.name === 'w:lang');
  return { html, files: [...pictures.values()], title: about('dc:title'), author: about('dc:creator'), language: about('dc:language') || lang?.attribs['w:val'] || '' };
}
const symbol = (font: string, code: string): string => {
  const c = Number.parseInt(code, 16) & 0xff;
  if (/wingdings/i.test(font)) return { 224: '→', 223: '←', 252: '✓', 251: '✗', 167: '▪', 216: '➢', 74: '☺', 76: '☹' }[c] ?? '•';
  if (/symbol/i.test(font))
    return (
      { 183: '•', 174: '→', 97: 'α', 98: 'β', 103: 'γ', 100: 'δ', 108: 'λ', 109: 'μ', 112: 'π', 115: 'σ', 119: 'ω', 68: 'Δ', 87: 'Ω', 176: '°', 177: '±', 163: '≤', 179: '≥', 185: '≠', 165: '∞' }[c] ??
      '•'
    );
  return Number.parseInt(code, 16) >= 0xf000 ? '•' : String.fromCodePoint(Number.parseInt(code, 16) || 0x2022);
};
