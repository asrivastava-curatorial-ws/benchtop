/** Android binary XML (AXML) and plain XML into one small element tree. */
import { ToolError } from './errors';

export interface XmlElement {
  readonly name: string;
  readonly attrs: Record<string, string>;
  readonly children: XmlElement[];
}

const TYPE_NAMES: Record<number, (data: number) => string> = {
  1: (d) => `@0x${(d >>> 0).toString(16).padStart(8, '0')}`,
  2: (d) => `?0x${(d >>> 0).toString(16).padStart(8, '0')}`,
  4: (d) => String(new Float32Array(new Uint32Array([d]).buffer)[0]),
  16: (d) => String(d | 0),
  17: (d) => `0x${(d >>> 0).toString(16)}`,
  18: (d) => (d !== 0 ? 'true' : 'false'),
  28: (d) => `#${(d >>> 0).toString(16).padStart(8, '0')}`,
  29: (d) => `#${(d >>> 0).toString(16).padStart(6, '0')}`,
};

export function parseAxml(bytes: Uint8Array): XmlElement {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0, true) !== 0x0003) throw new ToolError('This is not Android binary XML.');
  let strings: string[] = [];
  const root: XmlElement = { name: '#document', attrs: {}, children: [] };
  const stack: XmlElement[] = [root];
  let at = view.getUint16(2, true);
  while (at + 8 <= bytes.length) {
    const type = view.getUint16(at, true);
    const headerSize = view.getUint16(at + 2, true);
    const size = view.getUint32(at + 4, true);
    if (size < 8 || at + size > bytes.length) break;
    if (type === 0x0001) {
      const count = view.getUint32(at + 8, true);
      const flags = view.getUint32(at + 16, true);
      const stringsStart = view.getUint32(at + 20, true);
      const utf8 = (flags & 0x100) !== 0;
      strings = [];
      for (let i = 0; i < count; i++) {
        let p = at + stringsStart + view.getUint32(at + headerSize + i * 4, true);
        if (utf8) {
          const skip = (bytes[p] ?? 0) & 0x80 ? 2 : 1;
          p += skip;
          let len = bytes[p] ?? 0;
          if (len & 0x80) {
            len = ((len & 0x7f) << 8) | (bytes[p + 1] ?? 0);
            p += 2;
          } else p += 1;
          strings.push(new TextDecoder().decode(bytes.subarray(p, p + len)));
        } else {
          let len = view.getUint16(p, true);
          if (len & 0x8000) {
            len = ((len & 0x7fff) << 16) | view.getUint16(p + 2, true);
            p += 4;
          } else p += 2;
          strings.push(new TextDecoder('utf-16le').decode(bytes.subarray(p, p + len * 2)));
        }
      }
    } else if (type === 0x0102) {
      const name = strings[view.getUint32(at + 20, true)] ?? '?';
      const attrStart = view.getUint16(at + 24, true);
      const attrSize = view.getUint16(at + 26, true) || 20;
      const attrCount = view.getUint16(at + 28, true);
      const attrs: Record<string, string> = {};
      for (let i = 0; i < attrCount; i++) {
        const a = at + 16 + attrStart + i * attrSize;
        const nsIndex = view.getInt32(a, true);
        const attrName = strings[view.getUint32(a + 4, true)] ?? `attr${i}`;
        const raw = view.getInt32(a + 8, true);
        const dataType = bytes[a + 15] ?? 0;
        const data = view.getInt32(a + 16, true);
        const ns = nsIndex >= 0 ? strings[nsIndex] : undefined;
        const prefix = ns === 'http://schemas.android.com/apk/res/android' ? 'android:' : ns ? `${ns.split('/').pop()}:` : '';
        attrs[`${prefix}${attrName}`] = raw >= 0 ? (strings[raw] ?? '') : dataType === 0x03 ? (strings[data] ?? '') : (TYPE_NAMES[dataType]?.(data) ?? `(type 0x${dataType.toString(16)}) ${data}`);
      }
      const element: XmlElement = { name, attrs, children: [] };
      stack[stack.length - 1]?.children.push(element);
      stack.push(element);
    } else if (type === 0x0103) {
      if (stack.length > 1) stack.pop();
    }
    at += size;
  }
  const top = root.children[0];
  if (!top) throw new ToolError('The binary XML has no elements.');
  return top;
}

/** A forgiving XML reader for manifests and similar files (no DTDs or entities beyond the basic five). */
export function parseXml(text: string): XmlElement {
  const root: XmlElement = { name: '#document', attrs: {}, children: [] };
  const stack: XmlElement[] = [root];
  const entity = (s: string): string =>
    s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  for (const m of text.matchAll(re)) {
    if (m[1]) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (!m[2]) continue;
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) if (a[1]) attrs[a[1]] = entity(a[2] ?? a[3] ?? '');
    const element: XmlElement = { name: m[2], attrs, children: [] };
    stack[stack.length - 1]?.children.push(element);
    if (!m[4]) stack.push(element);
  }
  const top = root.children[0];
  if (!top) throw new ToolError('No XML elements were found.');
  return top;
}

export function toXmlText(el: XmlElement, depth = 0): string {
  const pad = '  '.repeat(depth);
  const attrs = Object.entries(el.attrs).map(([k, v]) => `${k}="${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`);
  const open = attrs.length > 2 ? `<${el.name}\n${attrs.map((a) => `${pad}    ${a}`).join('\n')}` : `<${el.name}${attrs.length ? ` ${attrs.join(' ')}` : ''}`;
  if (el.children.length === 0) return `${pad}${open} />`;
  return `${pad}${open}>\n${el.children.map((c) => toXmlText(c, depth + 1)).join('\n')}\n${pad}</${el.name}>`;
}

export function findAll(el: XmlElement, name: string): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (e: XmlElement): void => {
    if (e.name === name) out.push(e);
    e.children.forEach(walk);
  };
  walk(el);
  return out;
}
