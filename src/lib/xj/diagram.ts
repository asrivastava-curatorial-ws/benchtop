/** Schemas as a picture: what holds what, drawn left to right. One layout serves the editor and the documentation. */
import { escapeAttr, escapeText, type XElement } from './dom';
import type { JSchema } from './jschema';
import { type ElementDecl, facetText, occurs, type Particle, type Schema, type SchemaType, typeLabel } from './xsd';

export type ShapeKind = 'element' | 'attribute' | 'sequence' | 'choice' | 'all' | 'any' | 'value' | 'object' | 'array' | 'type';

export interface Shape {
  /** Stays the same while the schema is edited elsewhere. */
  id: string;
  kind: ShapeKind;
  name: string;
  type: string;
  occurs: string;
  optional: boolean;
  doc: string;
  limits: string[];
  /** Whether there is anything to open. */
  more: boolean;
  children: () => Shape[];
  /** The part of the schema it shows. */
  el?: XElement;
  /** Where it is declared, when el only refers to it. */
  decl?: XElement;
  node?: JSchema;
  property?: string;
}

/* --------------------------------------------------------------------------- XSD -- */

export function shapeOfElement(schema: Schema, e: ElementDecl, id = e.name, p?: Particle): Shape {
  const t = e.type();
  return {
    id,
    kind: 'element',
    name: e.name,
    type: typeLabel(t),
    occurs: p ? occurs(p) : '',
    optional: p?.min === 0,
    doc: e.doc || (t.name && t.kind === 'complex' ? t.doc : ''),
    limits: [
      ...(t.kind === 'simple' ? facetText(t.facets) : t.text ? facetText(t.text.facets) : []),
      ...(e.fixed !== undefined ? [`always ${e.fixed}`] : []),
      ...(e.default !== undefined ? [`${e.default} unless given`] : []),
      ...(e.abstract ? ['abstract'] : []),
      ...(e.nillable ? ['may be nil'] : []),
    ],
    more: t.kind === 'complex' && (t.attributes.length > 0 || t.content !== null),
    children: () => inside(schema, t, id),
    el: p?.el ?? e.el,
    decl: e.el,
  };
}
export function shapeOfType(schema: Schema, t: SchemaType, id = t.name): Shape {
  return {
    id,
    kind: 'type',
    name: t.name,
    type: t.kind === 'complex' ? (t.base ? `${t.derivation === 'restriction' ? 'restricts' : 'extends'} ${t.base}` : 'complex type') : typeLabel({ ...t, name: '' }),
    occurs: '',
    optional: false,
    doc: t.doc,
    limits: t.kind === 'simple' ? facetText(t.facets) : [],
    more: t.kind === 'complex' && (t.attributes.length > 0 || t.content !== null),
    children: () => inside(schema, t, id),
    el: t.el,
  };
}
function inside(schema: Schema, t: SchemaType, id: string): Shape[] {
  if (t.kind !== 'complex') return [];
  const out: Shape[] = t.attributes.map((a) => ({
    id: `${id}/@${a.name}`,
    kind: 'attribute' as const,
    name: a.name,
    type: typeLabel(a.type),
    occurs: '',
    optional: !a.required,
    doc: a.doc,
    limits: [...facetText(a.type.facets), ...(a.fixed !== undefined ? [`always ${a.fixed}`] : []), ...(a.default !== undefined ? [`${a.default} unless given`] : [])],
    more: false,
    children: () => [],
    el: a.el,
  }));
  if (t.content) out.push(shapeOfParticle(schema, t.content, `${id}/0`));
  return out;
}
function shapeOfParticle(schema: Schema, p: Particle, id: string): Shape {
  const { term } = p;
  if (term.kind === 'element') return shapeOfElement(schema, term, `${id}:${term.name}`, p);
  if (term.kind === 'any')
    return { id, kind: 'any', name: 'any element', type: term.ns === '##any' ? '' : term.ns, occurs: occurs(p), optional: p.min === 0, doc: '', limits: [], more: false, children: () => [], el: p.el };
  return {
    id,
    kind: term.kind,
    name: term.name ?? '',
    type: '',
    occurs: occurs(p),
    optional: p.min === 0,
    doc: '',
    limits: [],
    more: term.items.length > 0,
    children: () => term.items.map((i, n) => shapeOfParticle(schema, i, `${id}.${n}`)),
    el: p.el,
    decl: term.el,
  };
}

/* ------------------------------------------------------------------- JSON Schema -- */

export function shapeOfJson(s: JSchema, name: string, required = true, id = name, property?: string): Shape {
  const r = s.resolved;
  const kinds = r.types;
  const isObject = kinds.includes('object') || r.properties.length > 0;
  const isArray = !isObject && kinds.includes('array');
  const choices = r.choices;
  return {
    id,
    kind: isObject ? 'object' : isArray ? 'array' : 'value',
    name,
    type: s.label,
    occurs: isArray ? `${Number(r.raw.minItems ?? 0)}..${r.raw.maxItems ?? '∞'}` : '',
    optional: !required,
    doc: s.description || r.description,
    limits: s.limits.length || s === r ? s.limits : r.limits,
    more: r.properties.length > 0 || !!r.items || r.tuple.length > 0 || !!choices || typeof r.additional === 'object',
    children: () => {
      const out: Shape[] = r.properties.map((p) => shapeOfJson(p.schema, p.pattern ? `/${p.name}/` : p.name, p.required, `${id}/${p.name}`, p.name));
      for (const [i, t] of r.tuple.entries()) out.push(shapeOfJson(t, `item ${i + 1}`, true, `${id}/[${i}]`));
      if (r.items) out.push(shapeOfJson(r.items, r.tuple.length ? 'every other item' : 'every item', true, `${id}/[]`));
      if (typeof r.additional === 'object') out.push(shapeOfJson(r.additional, 'any other property', false, `${id}/*`));
      if (choices)
        out.push({
          id: `${id}/${choices.word}`,
          kind: 'choice',
          name: choices.word === 'oneOf' ? 'one of' : 'any of',
          type: '',
          occurs: '',
          optional: false,
          doc: '',
          limits: [],
          more: true,
          children: () => choices.of.map((c, i) => shapeOfJson(c, c.ref?.name ?? (c.title || `way ${i + 1}`), true, `${id}/${choices.word}/${i}`)),
          node: r,
        });
      return out;
    },
    node: s,
    property,
  };
}

/* ------------------------------------------------------------------------ layout -- */

export interface Placed {
  shape: Shape;
  x: number;
  y: number;
  w: number;
  h: number;
  open: boolean;
  children: Placed[];
}
const GAP_X = 34;
const GAP_Y = 10;
const isJoint = (k: ShapeKind) => k === 'sequence' || k === 'choice' || k === 'all';

/** About how wide a text is, in the interface's font. */
export const textWidth = (text: string, size = 13): number =>
  [...text].reduce((n, c) => n + (/[ilj.,:;'|!()[\]]/.test(c) ? 0.3 : /[mwMW@∞]/.test(c) ? 0.85 : /[A-Z0-9]/.test(c) ? 0.6 : (c.codePointAt(0) ?? 0) > 0x2ff ? 0.75 : 0.52), 0) * size;

export function layout(root: Shape, isOpen: (s: Shape, depth: number) => boolean, attributes = true): { root: Placed; width: number; height: number } {
  let bottom = 0;
  let right = 0;
  const place = (shape: Shape, x: number, depth: number): Placed => {
    const joint = isJoint(shape.kind);
    const w = joint
      ? shape.name
        ? Math.ceil(textWidth(shape.name, 12)) + 44
        : 34
      : Math.ceil(Math.max(textWidth(shape.name, 13.5) + 20, textWidth(shape.type.slice(0, 40), 11.5) + 16, 64)) + (shape.kind === 'attribute' ? 8 : 0);
    const h = joint ? 24 : shape.type ? 38 : 26;
    const open = shape.more && depth < 60 && isOpen(shape, depth);
    const node: Placed = { shape, x, y: 0, w, h, open, children: [] };
    right = Math.max(right, x + w + (shape.more ? 14 : 0) + (shape.occurs ? textWidth(shape.occurs, 11) : 0));
    if (open)
      node.children = shape
        .children()
        .filter((c) => attributes || c.kind !== 'attribute')
        .map((c) => place(c, x + w + GAP_X, depth + 1));
    if (node.children.length) {
      const first = node.children[0];
      const last = node.children[node.children.length - 1];
      node.y = Math.round((first.y + first.h / 2 + last.y + last.h / 2) / 2 - h / 2);
      // A tall parent beside one small child pushes what follows down.
      bottom = Math.max(bottom, node.y + h + GAP_Y);
      if (node.y < first.y && node.children.length === 1) {
        const down = first.y - node.y;
        shift(node, down);
        bottom = Math.max(bottom, node.y + h + GAP_Y);
      }
    } else {
      node.y = bottom;
      bottom += h + (shape.occurs && !joint ? 14 : 0) + GAP_Y;
    }
    return node;
  };
  const shift = (n: Placed, by: number) => {
    n.y += by;
    for (const c of n.children) shift(c, by);
    bottom = Math.max(bottom, n.y + n.h + GAP_Y);
  };
  const placed = place(root, 0, 0);
  return { root: placed, width: Math.ceil(right + 4), height: Math.ceil(bottom + 6) };
}

/** Every box, parents first. */
export function flat(p: Placed): Placed[] {
  return [p, ...p.children.flatMap(flat)];
}

/** The line from a box to one of its children. */
export function wire(p: Placed, c: Placed): string {
  const x1 = p.x + p.w + (p.shape.more ? 12 : 0);
  const y1 = p.y + p.h / 2;
  const y2 = c.y + c.h / 2;
  const mid = c.x - 10;
  return Math.abs(y1 - y2) < 0.5 ? `M${x1} ${y1}H${c.x}` : `M${x1} ${y1}H${mid}V${y2}H${c.x}`;
}

/** The mark inside a joint: dots in a row, a switch, or a ring. */
export function jointMark(kind: ShapeKind, x: number, y: number): string {
  if (kind === 'sequence') return `<path d="M${x + 7} ${y}h20"/><circle cx="${x + 10}" cy="${y}" r="2.2"/><circle cx="${x + 17}" cy="${y}" r="2.2"/><circle cx="${x + 24}" cy="${y}" r="2.2"/>`;
  if (kind === 'choice') return `<path d="M${x + 7} ${y}h6l7 -5M${x + 20} ${y}h7M${x + 20} ${y - 6}h7M${x + 20} ${y + 6}h7"/>`;
  return `<path d="M${x + 7} ${y}h4M${x + 23} ${y}h4M${x + 11} ${y - 6}h12M${x + 11} ${y}h12M${x + 11} ${y + 6}h12M${x + 11} ${y - 6}v12M${x + 23} ${y - 6}v12"/>`;
}

/** The picture on its own, for documentation and downloads. */
export function diagramSvg(root: Shape, options: { depth?: number; attributes?: boolean; link?: (s: Shape) => string | null; dark?: boolean } = {}): string {
  const depth = options.depth ?? 3;
  const { root: placed, width, height } = layout(root, (_, d) => d < depth, options.attributes ?? true);
  const ink = options.dark
    ? { text: '#e6edf3', faint: '#8b949e', line: '#484f58', box: '#161b22', element: '#58a6ff', attribute: '#d29922', joint: '#3fb950' }
    : { text: '#1f2328', faint: '#59636e', line: '#9aa4af', box: '#ffffff', element: '#0969da', attribute: '#9a6700', joint: '#1a7f37' };
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width + 8}" height="${height + 8}" viewBox="-4 -4 ${width + 8} ${height + 8}" font-family="system-ui, sans-serif">`];
  const all = flat(placed);
  for (const p of all) for (const c of p.children) out.push(`<path d="${wire(p, c)}" fill="none" stroke="${ink.line}"/>`);
  for (const p of all) {
    const { shape: s, x, y, w, h } = p;
    const title = [s.doc, ...s.limits].filter(Boolean).join('\n');
    const href = options.link?.(s);
    if (href) out.push(`<a href="${escapeAttr(href)}">`);
    out.push(`<g>${title ? `<title>${escapeText(title)}</title>` : ''}`);
    const dash = s.optional ? ' stroke-dasharray="4 3"' : '';
    if (isJoint(s.kind)) {
      out.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${ink.box}" stroke="${ink.joint}"${dash}/><g fill="none" stroke="${ink.joint}">${jointMark(s.kind, x, y + h / 2)}</g>`,
      );
      if (s.name) out.push(`<text x="${x + 34}" y="${y + 16}" font-size="12" fill="${ink.faint}">${escapeText(s.name)}</text>`);
    } else {
      const colour = s.kind === 'attribute' ? ink.attribute : ink.element;
      out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${s.kind === 'attribute' ? 0 : 4}" fill="${ink.box}" stroke="${colour}"${dash}/>`);
      out.push(`<text x="${x + 9}" y="${y + 17}" font-size="13.5" font-weight="600" fill="${ink.text}">${s.kind === 'attribute' ? '@' : ''}${escapeText(s.name)}</text>`);
      if (s.type) out.push(`<text x="${x + 9}" y="${y + 31}" font-size="11.5" fill="${ink.faint}">${escapeText(s.type.length > 40 ? `${s.type.slice(0, 39)}…` : s.type)}</text>`);
    }
    if (s.occurs) out.push(`<text x="${x + (isJoint(s.kind) ? w + 3 : 2)}" y="${isJoint(s.kind) ? y - 2 : y + h + 11}" font-size="11" fill="${ink.faint}">${s.occurs}</text>`);
    out.push('</g>');
    if (href) out.push('</a>');
    if (s.more)
      out.push(
        `<circle cx="${x + w + 6}" cy="${y + h / 2}" r="6" fill="${ink.box}" stroke="${ink.line}"/><path d="M${x + w + 3} ${y + h / 2}h6${p.open ? '' : `M${x + w + 6} ${y + h / 2 - 3}v6`}" stroke="${ink.faint}" fill="none"/>`,
      );
  }
  out.push('</svg>');
  return out.join('');
}
