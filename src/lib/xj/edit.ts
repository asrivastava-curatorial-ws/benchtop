/**
 * Changes to XML made in the text itself, one slice at a time, so everything else the author
 * wrote (comments, spacing, entities, the order of attributes) stays exactly as it was.
 */

import type { XmlNode } from '../xml-scan';
import { attrsOf, escapeAttr, escapeText, isElement, isTextNode, kidElements, type ReadXml, type XAttr, type XElement, type XNode } from './dom';

export interface Splice {
  start: number;
  end: number;
  text: string;
}

export function splice(source: string, changes: readonly Splice[]): string {
  let out = '';
  let at = 0;
  for (const c of [...changes].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (c.start < at) continue;
    out += source.slice(at, c.start) + c.text;
    at = c.end;
  }
  return out + source.slice(at);
}

/** The step of indentation a document uses. */
export function indentOf(source: string): string {
  const steps = [...source.matchAll(/\n([ \t]+)</g)].slice(0, 200).map((m) => m[1]);
  if (steps.some((s) => s.startsWith('\t'))) return '\t';
  const widths = steps.map((s) => s.length).filter((n) => n > 0);
  return ' '.repeat(widths.length ? Math.min(8, Math.max(1, Math.min(...widths))) : 2);
}
/** The space before a node on its own line, or null when it shares a line. */
function lead(source: string, start: number): string | null {
  const from = source.lastIndexOf('\n', start - 1) + 1;
  const text = source.slice(from, start);
  return /^[ \t]*$/.test(text) ? text : null;
}
const place = (read: ReadXml, n: XNode) => {
  const p = read.at.get(n);
  if (!p) throw new Error('This part has no place in the text.');
  return p;
};

const nameEnd = (read: ReadXml, el: XElement) => place(read, el).start + 1 + el.nodeName.length;
const selfClosing = (read: ReadXml, el: XElement) => {
  const p = place(read, el);
  return p.openEnd === p.end && read.source.slice(p.end - 2, p.end) === '/>';
};

/** Sets, adds (value) or removes (null) an attribute. */
export function setAttribute(read: ReadXml, el: XElement, name: string, value: string | null): Splice[] {
  const own = [...el.attributes].find((a) => a.name === name);
  const at = own && read.at.get(own);
  if (own && at) {
    if (value === null) {
      let start = at.start;
      while (/\s/.test(read.source[start - 1] ?? '')) start--;
      return [{ start, end: at.end, text: '' }];
    }
    const raw = read.source.slice(at.start, at.end);
    const quote = raw[raw.length - 1];
    const text =
      quote === "'"
        ? escapeAttr(value)
            .replace(/&quot;/g, '"')
            .replace(/'/g, '&apos;')
        : escapeAttr(value);
    return [{ start: at.start + raw.indexOf(quote) + 1, end: at.end - 1, text }];
  }
  if (value === null) return [];
  // New ones go after the last attribute.
  const last = [...el.attributes].map((a) => read.at.get(a)?.end ?? 0).reduce((a, b) => Math.max(a, b), nameEnd(read, el));
  return [{ start: last, end: last, text: ` ${name}="${escapeAttr(value)}"` }];
}

export function renameAttribute(read: ReadXml, attr: XAttr, name: string): Splice[] {
  const p = place(read, attr);
  return [{ start: p.start, end: p.start + attr.name.length, text: name }];
}

export function rename(read: ReadXml, el: XElement, name: string): Splice[] {
  const p = place(read, el);
  const out: Splice[] = [{ start: p.start + 1, end: nameEnd(read, el), text: name }];
  if (!selfClosing(read, el)) {
    const close = read.source.lastIndexOf('</', p.end - 1);
    out.push({ start: close + 2, end: close + 2 + el.nodeName.length, text: name });
  }
  return out;
}

/** The text inside an element without child elements (or all of what it holds, when it has some). */
export function setText(read: ReadXml, el: XElement, text: string): Splice[] {
  const p = place(read, el);
  if (selfClosing(read, el)) return text === '' ? [] : [{ start: p.end - 2, end: p.end, text: `>${escapeText(text)}</${el.nodeName}>` }].map((s) => trimmed(read.source, s));
  const close = read.source.lastIndexOf('</', p.end - 1);
  const texts = el.childNodes.filter(isTextNode);
  if (kidElements(el).length === 0) {
    const inside = read.source.slice(p.openEnd, close);
    const keep = /^<!\[CDATA\[[\s\S]*\]\]>$/.test(inside.trim()) && !text.includes(']]>');
    return [{ start: p.openEnd as number, end: close, text: keep ? `<![CDATA[${text}]]>` : escapeText(text) }];
  }
  const first = texts[0] && read.at.get(texts[0]);
  return first ? [{ start: first.start, end: first.end, text: escapeText(text) }] : [{ start: p.openEnd as number, end: p.openEnd as number, text: escapeText(text) }];
}
/** Takes the blanks before "/>" away when the element opens up. */
function trimmed(source: string, s: Splice): Splice {
  let { start } = s;
  while (/\s/.test(source[start - 1] ?? '')) start--;
  return { ...s, start };
}
export function setNodeText(read: ReadXml, n: XNode, text: string): Splice[] {
  const p = place(read, n);
  if (n.nodeType === 8) return [{ start: p.start, end: p.end, text: `<!--${text.replace(/--/g, '- -')}-->` }];
  return [{ start: p.start, end: p.end, text: escapeText(text) }];
}

/** Takes a node out, with its line when it stands alone on it. */
export function remove(read: ReadXml, n: XNode): Splice[] {
  const p = place(read, n);
  const { source } = read;
  const before = lead(source, p.start);
  if (before !== null && /^[ \t]*(\r?\n|$)/.test(source.slice(p.end, p.end + 200))) {
    const lineStart = p.start - before.length;
    const from = lineStart > 0 ? lineStart - (source[lineStart - 2] === '\r' ? 2 : 1) : 0;
    return [{ start: from, end: p.end, text: '' }];
  }
  return [{ start: p.start, end: p.end, text: '' }];
}

/** Lines of new XML, moved in to the depth of where they go. */
const indented = (xml: string, pad: string) =>
  xml
    .trim()
    .split('\n')
    .map((l, i) => (i === 0 ? l : pad + l))
    .join('\n');

/** Puts new XML before another child, or at the end (before = null). */
export function insert(read: ReadXml, parent: XElement, xml: string, before: XNode | null): Splice[] {
  const p = place(read, parent);
  const { source } = read;
  const step = indentOf(source);
  const outer = lead(source, p.start) ?? '';
  if (before) {
    const b = place(read, before);
    const pad = lead(source, b.start);
    return [{ start: b.start, end: b.start, text: pad === null ? xml.trim() : `${indented(xml, pad)}\n${pad}` }];
  }
  if (selfClosing(read, parent)) return [trimmed(source, { start: p.end - 2, end: p.end, text: `>\n${outer}${step}${indented(xml, outer + step)}\n${outer}</${parent.nodeName}>` })];
  const close = source.lastIndexOf('</', p.end - 1);
  const children = parent.childNodes.filter((c) => !isTextNode(c));
  if (!children.length) {
    const words = source.slice(p.openEnd, close);
    if (words.trim()) return [{ start: close, end: close, text: xml.trim() }];
    return [{ start: p.openEnd as number, end: close, text: `\n${outer}${step}${indented(xml, outer + step)}\n${outer}` }];
  }
  const last = place(read, children[children.length - 1]);
  const pad = lead(source, last.start);
  return [{ start: last.end, end: last.end, text: pad === null ? xml.trim() : `\n${pad}${indented(xml, pad)}` }];
}

/** Trades places with the element before (-1) or after (1). */
export function move(read: ReadXml, el: XElement, by: -1 | 1): Splice[] {
  const parent = el.parentNode;
  if (!parent) return [];
  const list = parent.childNodes.filter(isElement);
  const other = list[list.indexOf(el) + by];
  if (!other) return [];
  const [a, b] = [place(read, el), place(read, other)];
  return [
    { start: a.start, end: a.end, text: read.source.slice(b.start, b.end) },
    { start: b.start, end: b.end, text: read.source.slice(a.start, a.end) },
  ];
}

/** Moves a node to another place: before a child of a parent, or to its end. */
export function relocate(read: ReadXml, n: XNode, parent: XElement, before: XNode | null): Splice[] {
  if (before === n) return [];
  for (let p: XNode | null = parent; p; p = p.parentNode) if (p === n) return [];
  const p = place(read, n);
  const old = lead(read.source, p.start) ?? '';
  const text = read.source
    .slice(p.start, p.end)
    .split('\n')
    .map((l, i) => (i && l.startsWith(old) ? l.slice(old.length) : l))
    .join('\n');
  return [...remove(read, n), ...insert(read, parent, text, before)];
}

export const duplicate = (read: ReadXml, el: XElement): Splice[] => {
  const p = place(read, el);
  const pad = lead(read.source, p.start);
  return [{ start: p.end, end: p.end, text: (pad === null ? '' : `\n${pad}`) + read.source.slice(p.start, p.end) }];
};

export const attributeList = (el: XElement): XAttr[] => attrsOf(el);

/** The document set out with one element on a line. Text with elements in it is left as it is. */
export function pretty(read: ReadXml, indent = '  '): string {
  const { source, nodes } = read;
  const out: string[] = [];
  const raw = (n: { start: number; end: number }) => source.slice(n.start, n.end);
  const line = (n: XmlNode, depth: number): void => {
    const pad = indent.repeat(depth);
    if (n.type === 'text') {
      if (n.cdata) out.push(pad + raw(n));
      return;
    }
    if (n.type !== 'element') {
      out.push(pad + raw(n).trim());
      return;
    }
    const attributes = n.attrs.map((a) => raw(a).replace(/\s*=\s*(?=["'])/, '='));
    const head = `${pad}<${n.name}${attributes.map((a) => ` ${a}`).join('')}`;
    if (n.selfClosing) {
      out.push(`${head}/>`);
      return;
    }
    const inside = source.slice(n.openEnd, source.lastIndexOf('</', n.end - 1));
    const mixed = n.children.some((c) => c.type === 'text' && (c.cdata || c.value.trim() !== ''));
    if (mixed || n.children.every((c) => c.type === 'text') || n.attrs.some((a) => a.name === 'xml:space' && a.value === 'preserve')) {
      out.push(`${head}>${mixed ? inside : ''}</${n.name}>`);
      return;
    }
    out.push(`${head}>`);
    for (const c of n.children) line(c, depth + 1);
    out.push(`${pad}</${n.name}>`);
  };
  for (const n of nodes) line(n, 0);
  return `${out.join('\n')}\n`;
}

/** The document without the blanks between elements. */
export function packed(read: ReadXml): string {
  const drop: Splice[] = [];
  const walk = (el: XElement) => {
    const blanks = el.childNodes.filter(isTextNode);
    if (kidElements(el).length && blanks.every((b) => (b as unknown as { data: string }).data.trim() === '')) for (const b of blanks) if (read.at.has(b)) drop.push({ ...place(read, b), text: '' });
    kidElements(el).forEach(walk);
  };
  const root = read.doc.documentElement;
  if (root) walk(root);
  return splice(read.source, drop).trim();
}
