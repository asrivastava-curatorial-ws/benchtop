/** Writes a tree as text: XML, XHTML, HTML or plain text, indented or not. */
import type { Comment, ProcessingInstruction, Text } from 'slimdom';
import { attrsOf, CDATA, COMMENT, DOCUMENT, ELEMENT, escapeAttr, escapeText, FRAGMENT, isElement, PI, stringValue, TEXT, type XElement, type XNode } from './dom';

export interface SerializeOptions {
  method?: 'xml' | 'html' | 'xhtml' | 'text';
  indent?: boolean;
  omitDeclaration?: boolean;
  standalone?: string;
  encoding?: string;
  version?: string;
  doctypePublic?: string;
  doctypeSystem?: string;
  /** Elements whose text is written as CDATA, by {uri}local. */
  cdata?: ReadonlySet<string>;
  /** Characters written as other text, unescaped. */
  characters?: ReadonlyMap<string, string>;
  /** Leave out the Content-Type meta that HTML output adds. */
  noMeta?: boolean;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'basefont', 'frame', 'isindex']);
const RAW = new Set(['script', 'style']);
const INLINE = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'br',
  'button',
  'cite',
  'code',
  'data',
  'dfn',
  'em',
  'i',
  'img',
  'input',
  'kbd',
  'label',
  'mark',
  'q',
  's',
  'samp',
  'select',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
  'wbr',
  'font',
  'tt',
]);
const BOOLEAN = new Set([
  'checked',
  'compact',
  'declare',
  'defer',
  'disabled',
  'ismap',
  'multiple',
  'nohref',
  'noresize',
  'noshade',
  'nowrap',
  'readonly',
  'selected',
  'autoplay',
  'controls',
  'hidden',
  'loop',
  'required',
  'open',
]);
const XHTML = 'http://www.w3.org/1999/xhtml';

/** Text nodes the stylesheet asked to write as they are (disable-output-escaping). */
export const RAW_TEXT = new WeakSet<XNode>();

export function serializeXml(root: XNode, options: SerializeOptions = {}): string {
  const method = options.method ?? 'xml';
  const { characters } = options;
  const mapped = (text: string, safe: (t: string) => string) => (characters?.size ? [...text].map((c) => characters.get(c) ?? safe(c)).join('') : safe(text));
  if (method === 'text') return mapped(stringValue(root), (t) => t);
  const html = method === 'html';
  const xhtml = method === 'xhtml';
  const out: string[] = [];
  const isHtml = (el: XElement) => !el.namespaceURI || el.namespaceURI === XHTML;
  const top = root.nodeType === DOCUMENT || root.nodeType === FRAGMENT;
  if (top && !html && options.omitDeclaration === false) {
    out.push(
      `<?xml version="${options.version ?? '1.0'}" encoding="${options.encoding ?? 'UTF-8'}"${options.standalone && options.standalone !== 'omit' ? ` standalone="${options.standalone}"` : ''}?>`,
    );
    out.push('\n');
  }
  let typed = false;
  const doctype = (name: string) => {
    if (typed) return;
    typed = true;
    const { doctypePublic: pub, doctypeSystem: sys } = options;
    if (html && (pub || sys)) out.push(`<!DOCTYPE ${name}${pub ? ` PUBLIC "${pub}"` : ' SYSTEM'}${sys ? ` "${sys}"` : ''}>\n`);
    else if (sys) out.push(`<!DOCTYPE ${name}${pub ? ` PUBLIC "${pub}"` : ' SYSTEM'} "${sys}">\n`);
  };
  const cdataText = (text: string) => `<![CDATA[${text.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
  const write = (n: XNode, depth: number, known: ReadonlyMap<string, string>, within: { html: string; space: boolean }) => {
    switch (n.nodeType) {
      case DOCUMENT:
      case FRAGMENT:
        writeKids(n, depth, known, within);
        return;
      case TEXT:
      case CDATA: {
        const text = (n as Text).data;
        const parent = n.parentNode;
        if (RAW_TEXT.has(n) || (html && RAW.has(within.html))) out.push(text);
        else if (parent && isElement(parent) && options.cdata?.has(`{${parent.namespaceURI ?? ''}}${parent.localName}`)) out.push(cdataText(text));
        else out.push(mapped(text, (t) => (html ? escapeText(t).replace(/\u00a0/g, '&nbsp;') : escapeText(t).replace(/\r/g, '&#13;'))));
        return;
      }
      case COMMENT:
        out.push(`<!--${(n as Comment).data}-->`);
        return;
      case PI:
        out.push(`<?${(n as ProcessingInstruction).target}${(n as ProcessingInstruction).data ? ` ${(n as ProcessingInstruction).data}` : ''}${html ? '>' : '?>'}`);
        return;
      case ELEMENT:
        writeElement(n as XElement, depth, known, within);
    }
  };
  const writeElement = (el: XElement, depth: number, known: ReadonlyMap<string, string>, within: { html: string; space: boolean }) => {
    const plain = isHtml(el);
    const name = html && plain ? el.localName : el.nodeName;
    const lower = plain ? el.localName.toLowerCase() : '';
    if (depth === 0) doctype(name);
    let scope = known;
    const declare = (prefix: string, uri: string): string => {
      if (scope === known) scope = new Map(known);
      (scope as Map<string, string>).set(prefix, uri);
      return ` xmlns${prefix ? `:${prefix}` : ''}="${escapeAttr(uri)}"`;
    };
    let head = `<${name}`;
    // Declarations the author wrote, then any the names still need.
    const own: string[] = [];
    if (!(html && plain)) {
      for (const a of el.attributes) {
        if (a.name !== 'xmlns' && a.prefix !== 'xmlns') continue;
        const prefix = a.name === 'xmlns' ? '' : a.localName;
        if (prefix === '' && !el.prefix && (el.namespaceURI ?? '') !== a.value) continue;
        if ((scope.get(prefix) ?? '') !== a.value) own.push(declare(prefix, a.value));
      }
      const prefix = el.prefix ?? '';
      if ((scope.get(prefix) ?? '') !== (el.namespaceURI ?? '') && prefix !== 'xml') own.unshift(declare(prefix, el.namespaceURI ?? ''));
    }
    const attrs: string[] = [];
    for (const a of attrsOf(el)) {
      let label = a.name;
      if (a.namespaceURI && a.prefix !== 'xml' && !html) {
        let prefix = a.prefix ?? '';
        if (!prefix || (scope.get(prefix) !== undefined && scope.get(prefix) !== a.namespaceURI)) {
          prefix = [...scope].find(([p, u]) => p && u === a.namespaceURI)?.[0] ?? '';
          for (let i = 0; !prefix; i++) if (!scope.has(`ns${i}`)) prefix = `ns${i}`;
        }
        if (scope.get(prefix) !== a.namespaceURI) own.push(declare(prefix, a.namespaceURI));
        label = `${prefix}:${a.localName}`;
      }
      if (html && plain && BOOLEAN.has(a.localName.toLowerCase()) && a.value.toLowerCase() === a.localName.toLowerCase()) attrs.push(` ${label}`);
      else
        attrs.push(
          ` ${label}="${mapped(a.value, (t) =>
            html
              ? t
                  .replace(/&(?!\{)/g, '&amp;')
                  .replace(/"/g, '&quot;')
                  .replace(/\u00a0/g, '&nbsp;')
              : escapeAttr(t).replace(/>/g, '&gt;'),
          )}"`,
        );
    }
    head += own.join('') + attrs.join('');
    out.push(head);
    const space = el.getAttributeNS('http://www.w3.org/XML/1998/namespace', 'space');
    const inner = { html: lower, space: space ? space === 'preserve' : within.space || (html && (lower === 'pre' || lower === 'textarea')) };
    if (html && plain) {
      out.push('>');
      if (
        lower === 'head' &&
        !options.noMeta &&
        !el.childNodes.some((c) => isElement(c) && c.localName.toLowerCase() === 'meta' && (c.hasAttribute('charset') || c.getAttribute('http-equiv')?.toLowerCase() === 'content-type'))
      )
        out.push(`${options.indent ? `\n${'  '.repeat(depth + 1)}` : ''}<meta http-equiv="Content-Type" content="text/html; charset=${options.encoding ?? 'UTF-8'}">`);
      if (VOID.has(lower)) return;
      writeKids(el, depth + 1, scope, inner);
      out.push(`</${name}>`);
      return;
    }
    if (el.childNodes.length === 0) {
      if (xhtml && plain && !VOID.has(lower)) out.push(`></${name}>`);
      else out.push(xhtml ? ' />' : '/>');
      return;
    }
    out.push('>');
    writeKids(el, depth + 1, scope, inner);
    out.push(`</${name}>`);
  };
  const writeKids = (n: XNode, depth: number, known: ReadonlyMap<string, string>, within: { html: string; space: boolean }) => {
    const list = n.childNodes;
    // Blank space is only added where there is no text to change.
    const mixed = list.some((c) => (c.nodeType === TEXT || c.nodeType === CDATA) && (c as Text).data.trim() !== '');
    const inline = (html || xhtml) && list.some((c) => isElement(c) && isHtml(c) && INLINE.has(c.localName.toLowerCase()));
    const pretty = !!options.indent && !mixed && !within.space && !inline && !RAW.has(within.html) && list.length > 0;
    const pad = (d: number) => `\n${'  '.repeat(d)}`;
    let first = true;
    for (const c of list) {
      if (pretty) {
        if (c.nodeType === TEXT || c.nodeType === CDATA) continue;
        if (n.nodeType === ELEMENT) out.push(pad(depth));
        else if (!first) out.push('\n');
      }
      first = false;
      write(c, depth, known, within);
    }
    if (pretty && n.nodeType === ELEMENT && !first) out.push(pad(depth - 1));
  };
  const known = new Map<string, string>([['xml', 'http://www.w3.org/XML/1998/namespace']]);
  write(root, 0, known, { html: '', space: false });
  if (top && options.indent && !html && out.length) out.push('\n');
  return out.join('');
}

/** An element on its own, with the namespaces it needs from around it. */
export const serializeAlone = (el: XNode): string => serializeXml(el);
