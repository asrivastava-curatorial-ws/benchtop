/** Changes to a schema made in its text: names, types, how many, notes, limits, and parts added or taken out. */
import { escapeAttr, escapeText, isElement, type ReadXml, scopeOf, type XElement } from './dom';
import { insert, remove, type Splice, setAttribute } from './edit';
import { isXsd, XSD_NS, xsdKids } from './xsd';

/** The prefix a schema gives to XSD's own names: "xs:" as a rule. */
export function xsPrefix(el: XElement): string {
  const p = [...scopeOf(el)].find(([, uri]) => uri === XSD_NS)?.[0];
  return p ? `${p}:` : '';
}

export const setDoc = (read: ReadXml, el: XElement, text: string): Splice[] => {
  const x = xsPrefix(el);
  const note = xsdKids(el, 'annotation')[0];
  const doc = note && xsdKids(note, 'documentation')[0];
  if (doc) {
    if (!text.trim()) return remove(read, xsdKids(note).length === 1 ? note : doc);
    const p = read.at.get(doc);
    if (!p) return [];
    const close = read.source.lastIndexOf('</', p.end - 1);
    return p.openEnd === p.end && read.source.slice(p.end - 2, p.end) === '/>'
      ? [{ start: p.start, end: p.end, text: `<${x}documentation>${escapeText(text.trim())}</${x}documentation>` }]
      : [{ start: p.openEnd as number, end: close, text: escapeText(text.trim()) }];
  }
  if (!text.trim()) return [];
  const said = `<${x}documentation>${escapeText(text.trim())}</${x}documentation>`;
  if (note) return insert(read, note, said, null);
  return insert(read, el, `<${x}annotation>\n  ${said}\n</${x}annotation>`, el.childNodes.find(isElement) ?? null);
};

export const setOccurs = (read: ReadXml, el: XElement, min: number, max: number): Splice[] =>
  [...setAttribute(read, el, 'minOccurs', min === 1 ? null : String(min)), ...setAttribute(read, el, 'maxOccurs', max === 1 ? null : Number.isFinite(max) ? String(max) : 'unbounded')].reduce<
    Splice[]
  >((out, s) => {
    // Two new attributes at one place become one change.
    const same = out.find((o) => o.start === s.start && o.end === s.end && s.start === s.end);
    if (same) same.text += s.text;
    else out.push({ ...s });
    return out;
  }, []);

/** Gives an element or attribute a named type, taking away one written in place. */
export function setType(read: ReadXml, el: XElement, type: string): Splice[] {
  const inner = [...xsdKids(el, 'simpleType'), ...xsdKids(el, 'complexType')];
  return [...setAttribute(read, el, 'type', type || null), ...inner.flatMap((i) => remove(read, i))];
}

/** Where new children of an element or type go, or the text that makes such a place. */
function content(el: XElement): { into: XElement; wrap?: (inner: string) => string } | null {
  if (['sequence', 'choice', 'all'].includes(el.localName)) return { into: el };
  const x = xsPrefix(el);
  const own = el.localName === 'element' ? xsdKids(el, 'complexType')[0] : el;
  if (!own)
    return el.localName === 'element' && !el.getAttribute('type') && !el.getAttribute('ref')
      ? { into: el, wrap: (i) => `<${x}complexType>\n  <${x}sequence>\n    ${i}\n  </${x}sequence>\n</${x}complexType>` }
      : null;
  if (!['complexType', 'extension', 'restriction', 'group'].includes(own.localName)) return null;
  const derived = xsdKids(own, 'complexContent').flatMap((c) => [...xsdKids(c, 'extension'), ...xsdKids(c, 'restriction')])[0];
  const holder = derived ?? own;
  if (xsdKids(own, 'simpleContent').length) return null;
  const group = xsdKids(holder).find((c) => ['sequence', 'choice', 'all'].includes(c.localName));
  return group ? { into: group } : { into: holder, wrap: (i) => `<${x}sequence>\n  ${i}\n</${x}sequence>` };
}

/** Whether elements can be put into this one here (and not in a type declared elsewhere). */
export const canHold = (el: XElement): boolean => content(el) !== null;

export function addChild(read: ReadXml, el: XElement, what: 'element' | 'sequence' | 'choice', name = 'new'): Splice[] {
  const place = content(el);
  if (!place) return [];
  const x = xsPrefix(el);
  const said = what === 'element' ? `<${x}element name="${escapeAttr(name)}" type="${x}string"/>` : `<${x}${what}>\n  <${x}element name="${escapeAttr(name)}" type="${x}string"/>\n</${x}${what}>`;
  const xml = place.wrap ? place.wrap(said) : said;
  // A sequence stands before the attributes.
  const before = place.wrap && place.into.localName !== 'element' ? (xsdKids(place.into).find((c) => ['attribute', 'attributeGroup', 'anyAttribute'].includes(c.localName)) ?? null) : null;
  return insert(read, place.into, xml, before);
}

/** The element of the schema that attributes of this one are written in. */
function attributeHolder(el: XElement): { into: XElement; wrap?: (inner: string) => string } | null {
  const x = xsPrefix(el);
  if (el.localName === 'element') {
    const type = xsdKids(el, 'complexType')[0];
    if (type) return attributeHolder(type);
    return el.getAttribute('type') || el.getAttribute('ref') ? null : { into: el, wrap: (i) => `<${x}complexType>\n  ${i}\n</${x}complexType>` };
  }
  if (el.localName !== 'complexType' && el.localName !== 'attributeGroup') return null;
  const inner = [...xsdKids(el, 'simpleContent'), ...xsdKids(el, 'complexContent')].flatMap((c) => [...xsdKids(c, 'extension'), ...xsdKids(c, 'restriction')])[0];
  return { into: inner ?? el };
}
export const canHaveAttributes = (el: XElement): boolean => attributeHolder(el) !== null;

export function addAttribute(read: ReadXml, el: XElement, name = 'new'): Splice[] {
  const place = attributeHolder(el);
  if (!place) return [];
  const x = xsPrefix(el);
  const said = `<${x}attribute name="${escapeAttr(name)}" type="${x}string"/>`;
  return insert(read, place.into, place.wrap ? place.wrap(said) : said, null);
}

export function addGlobal(read: ReadXml, what: 'element' | 'complexType' | 'simpleType', name: string): Splice[] {
  const root = read.doc.documentElement as XElement;
  const x = xsPrefix(root);
  const said =
    what === 'element'
      ? `<${x}element name="${escapeAttr(name)}">\n  <${x}complexType>\n    <${x}sequence>\n      <${x}element name="name" type="${x}string"/>\n    </${x}sequence>\n  </${x}complexType>\n</${x}element>`
      : what === 'complexType'
        ? `<${x}complexType name="${escapeAttr(name)}">\n  <${x}sequence>\n    <${x}element name="name" type="${x}string"/>\n  </${x}sequence>\n</${x}complexType>`
        : `<${x}simpleType name="${escapeAttr(name)}">\n  <${x}restriction base="${x}string"/>\n</${x}simpleType>`;
  return insert(read, root, said, null);
}

export const FACETS = ['pattern', 'minLength', 'maxLength', 'minInclusive', 'maxInclusive', 'totalDigits', 'fractionDigits'] as const;
export type FacetName = (typeof FACETS)[number];

/** The xs:restriction with the limits of an element, attribute or simple type written in place. */
export function restrictionOf(el: XElement): XElement | null {
  const type = el.localName === 'simpleType' ? el : xsdKids(el, 'simpleType')[0];
  return (type && xsdKids(type, 'restriction')[0]) ?? null;
}

/** Replaces the allowed values and limits, making room for them where there is none yet. */
export function setLimits(read: ReadXml, el: XElement, values: readonly string[], limits: Partial<Record<FacetName, string>>): Splice[] {
  const x = xsPrefix(el);
  const keep = restrictionOf(el);
  const notes = new Map(keep ? xsdKids(keep, 'enumeration').map((e) => [e.getAttribute('value') ?? '', e] as const) : []);
  const lines = [
    ...values.map((v) => {
      const old = notes.get(v);
      const p = old && read.at.get(old);
      return p ? read.source.slice(p.start, p.end) : `<${x}enumeration value="${escapeAttr(v)}"/>`;
    }),
    ...FACETS.filter((f) => limits[f] !== undefined && limits[f] !== '').map((f) => `<${x}${f} value="${escapeAttr(limits[f] ?? '')}"/>`),
  ];
  if (keep) {
    const p = read.at.get(keep);
    if (!p) return [];
    const others = xsdKids(keep).filter((c) => c.localName !== 'enumeration' && !(FACETS as readonly string[]).includes(c.localName));
    const kept = others.map((o) => read.at.get(o)).map((q) => (q ? read.source.slice(q.start, q.end) : ''));
    const type = keep.parentNode as XElement;
    // Without limits an unnamed type is just its base again.
    if (!lines.length && !kept.length && type !== el && keep.getAttribute('base')) return [...setAttribute(read, el, 'type', keep.getAttribute('base')), ...remove(read, type)];
    const all = [...kept, ...lines];
    const from = read.source.lastIndexOf('\n', p.start) + 1;
    const pad = /^[ \t]*/.exec(read.source.slice(from, p.start))?.[0] ?? '';
    const head = read.source.slice(p.start, p.openEnd).replace(/\s*\/>$/, '>');
    return [{ start: p.start, end: p.end, text: all.length ? `${head}\n${all.map((l) => `${pad}  ${l}`).join('\n')}\n${pad}</${keep.nodeName}>` : `${head.replace(/>$/, '')}/>` }];
  }
  if (!lines.length || el.localName === 'simpleType') return [];
  const base = el.getAttribute('type') || `${x}string`;
  const said = `<${x}simpleType>\n  <${x}restriction base="${escapeAttr(base)}">\n${lines.map((l) => `    ${l}`).join('\n')}\n  </${x}restriction>\n</${x}simpleType>`;
  return [...setAttribute(read, el, 'type', null), ...insert(read, el, said, null)];
}

export const isJoint = (el: XElement): boolean => isXsd(el) && ['sequence', 'choice', 'all'].includes(el.localName);

/** Changes one kind of group to another. */
export function setJoint(read: ReadXml, el: XElement, kind: 'sequence' | 'choice' | 'all'): Splice[] {
  const p = read.at.get(el);
  if (!p) return [];
  const name = `${xsPrefix(el)}${kind}`;
  const out: Splice[] = [{ start: p.start + 1, end: p.start + 1 + el.nodeName.length, text: name }];
  if (read.source.slice(p.end - 2, p.end) !== '/>') {
    const close = read.source.lastIndexOf('</', p.end - 1);
    out.push({ start: close + 2, end: close + 2 + el.nodeName.length, text: name });
  }
  return out;
}
