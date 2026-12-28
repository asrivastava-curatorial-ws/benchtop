/** Documentation of a schema as one HTML page: diagrams, tables, and links between the parts. */
import { diagramSvg, type Shape, shapeOfElement, shapeOfJson, shapeOfType } from './diagram';
import { escapeAttr, escapeText } from './dom';
import type { JSchema, JsonSchemas } from './jschema';
import { SAMPLE_OPTIONS, sampleJson, sampleXml } from './samples';
import { type ComplexType, type ElementDecl, elementsIn, facetText, occurs, type Schema, type SchemaType, typeLabel, XSD_NS } from './xsd';

const h = escapeText;
const paragraphs = (doc: string) =>
  doc
    .split(/\n\s*\n/)
    .filter((p) => p.trim())
    .map((p) => `<p>${h(p.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('');
const slug = (kind: string, ns: string, name: string) =>
  `${kind}-${name.replace(/[^\w.-]/g, '_')}${ns ? `-${[...ns].reduce((n, c) => (n * 31 + (c.codePointAt(0) ?? 0)) >>> 0, 7).toString(36)}` : ''}`;

const CSS = `
:root{color-scheme:light dark;--text:#1f2328;--faint:#59636e;--line:#d1d9e0;--back:#fff;--panel:#f6f8fa;--accent:#0969da}
@media (prefers-color-scheme:dark){:root{--text:#e6edf3;--faint:#9198a1;--line:#3d444d;--back:#0d1117;--panel:#151b23;--accent:#58a6ff}figure{background:#fff;border-radius:6px}}
*{box-sizing:border-box}body{margin:0;font:15px/1.55 system-ui,sans-serif;color:var(--text);background:var(--back);display:grid;grid-template-columns:260px minmax(0,1fr)}
nav{position:sticky;top:0;height:100vh;overflow:auto;padding:20px 16px;border-right:1px solid var(--line);background:var(--panel);font-size:14px}
nav h2{font-size:13px;color:var(--faint);margin:18px 0 6px}nav ul{list-style:none;margin:0;padding:0}nav a{display:block;padding:2px 0;overflow-wrap:anywhere}
main{padding:28px 36px 80px;max-width:1100px}a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
h1{font-size:28px;margin:0 0 4px}section{border-top:1px solid var(--line);margin-top:34px;padding-top:18px}section>h2{font-size:20px;margin:0 0 6px}section>h2 small{font-weight:400;color:var(--faint);font-size:14px}
h3{font-size:15px;margin:18px 0 6px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;vertical-align:top;padding:6px 10px 6px 0;border-bottom:1px solid var(--line)}th{color:var(--faint);font-weight:500}
code,pre{font:13px/1.5 ui-monospace,Consolas,monospace}pre{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:12px;overflow:auto;max-height:420px}
figure{margin:12px 0;overflow:auto;padding:8px 0}.faint{color:var(--faint)}td p{margin:0 0 4px}
@media (max-width:800px){body{display:block}nav{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line)}main{padding:20px 16px 60px}}
@media print{body{display:block}nav{display:none}section{break-inside:avoid}pre{max-height:none}}
`;

const page = (title: string, nav: string, main: string) =>
  `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${h(title)}</title>\n<style>${CSS}</style>\n</head>\n<body>\n<nav>${nav}</nav>\n<main>\n${main}\n</main>\n</body>\n</html>\n`;

export interface DocOptions {
  title?: string;
  diagrams: boolean;
  samples: boolean;
}

export function documentXsd(schema: Schema, options: DocOptions = { diagrams: true, samples: true }): string {
  const elements = schema.topElements();
  const types = schema.list('type').map((el) => schema.typeOf(el));
  const typeId = (t: SchemaType) => slug('type', t.ns, t.name);
  const elementId = (e: ElementDecl) => slug('element', e.ns, e.name);
  const link = (t: SchemaType): string => {
    if (t.ns === XSD_NS || !t.name) return `<code>${h(typeLabel(t))}</code>`;
    return `<a href="#${typeId(t)}">${h(t.name)}</a>`;
  };
  const shapeLink = (s: Shape): string | null => {
    if (s.kind !== 'element' || !s.decl) return null;
    const e = schema.elementOf(s.decl);
    if (e.global) return `#${elementId(e)}`;
    const t = e.type();
    return t.name && t.ns !== XSD_NS ? `#${typeId(t)}` : null;
  };
  // Who uses what.
  const users = new Map<string, Set<string>>();
  const use = (id: string, by: string) => users.set(id, new Set([...(users.get(id) ?? []), by]));
  const visit = (t: SchemaType, by: string) => {
    if (t.kind !== 'complex') return;
    for (const a of t.attributes) if (a.type.name && a.type.ns !== XSD_NS) use(typeId(a.type), by);
    if (t.text?.name && t.text.ns !== XSD_NS) use(typeId(t.text), by);
    for (const { decl } of elementsIn(t.content)) {
      if (decl.global) use(elementId(decl), by);
      const own = decl.type();
      if (own.name && own.ns !== XSD_NS) use(typeId(own), by);
      else if (!decl.global && own !== t) visit(own, by);
    }
  };
  for (const e of elements) {
    const t = e.type();
    const by = `<a href="#${elementId(e)}">&lt;${h(e.name)}&gt;</a>`;
    if (t.name && t.ns !== XSD_NS) use(typeId(t), by);
    else visit(t, by);
  }
  for (const t of types) visit(t, `<a href="#${typeId(t)}">${h(t.name)}</a>`);

  const inside = (t: ComplexType): string => {
    const out: string[] = [];
    if (t.attributes.length)
      out.push(
        `<h3>Attributes</h3><table><thead><tr><th>Name</th><th>Type</th><th>Needed</th><th>About</th></tr></thead><tbody>${t.attributes
          .map(
            (a) =>
              `<tr><td><code>${h(a.name)}</code></td><td>${link(a.type)}</td><td>${a.required ? 'yes' : 'no'}</td><td>${paragraphs([a.doc, ...facetText(a.type.facets), a.default !== undefined ? `${a.default} unless given` : '', a.fixed !== undefined ? `always ${a.fixed}` : ''].filter(Boolean).join('\n'))}</td></tr>`,
          )
          .join('')}</tbody></table>`,
      );
    const children = elementsIn(t.content);
    if (children.length)
      out.push(
        `<h3>Elements inside</h3><table><thead><tr><th>Name</th><th>Type</th><th>How many</th><th>About</th></tr></thead><tbody>${children
          .map(({ decl, particle }) => {
            const own = decl.type();
            const name = decl.global ? `<a href="#${elementId(decl)}"><code>${h(decl.name)}</code></a>` : `<code>${h(decl.name)}</code>`;
            return `<tr><td>${name}</td><td>${link(own)}</td><td>${occurs(particle) || '1'}</td><td>${paragraphs([decl.doc, ...(own.kind === 'simple' && !own.name ? facetText(own.facets) : [])].filter(Boolean).join('\n'))}</td></tr>`;
          })
          .join('')}</tbody></table>`,
      );
    if (t.text) out.push(`<p>Its text is ${link(t.text)}${facetText(t.text.facets).length ? `: ${h(facetText(t.text.facets).join('; '))}` : ''}.</p>`);
    if (t.mixed) out.push('<p>Text may stand between the elements.</p>');
    return out.join('');
  };
  const usedBy = (id: string) => (users.get(id)?.size ? `<p class="faint">Used by ${[...(users.get(id) ?? [])].join(', ')}</p>` : '');
  const main: string[] = [];
  const title = options.title || schema.main.file;
  main.push(`<h1>${h(title)}</h1>`, schema.main.target ? `<p class="faint">Namespace <code>${h(schema.main.target)}</code></p>` : '', paragraphs(rootDoc(schema)));
  for (const e of elements) {
    const t = e.type();
    main.push(
      `<section id="${elementId(e)}"><h2>&lt;${h(e.name)}&gt; <small>element</small></h2>${paragraphs(e.doc)}${usedBy(elementId(e))}<p>Type: ${t.name ? link(t) : h(t.kind === 'complex' ? 'its own' : typeLabel(t))}</p>`,
    );
    if (options.diagrams && t.kind === 'complex') main.push(`<figure>${diagramSvg(shapeOfElement(schema, e), { depth: 4, link: shapeLink })}</figure>`);
    if (t.kind === 'complex' && !t.name) main.push(inside(t));
    if (options.samples && !e.abstract && t.kind === 'complex') {
      const sample = sampleXml(schema, e, { ...SAMPLE_OPTIONS, repeat: 1 });
      if (sample.length < 60000) main.push(`<h3>Example</h3><pre>${h(sample)}</pre>`);
    }
    main.push('</section>');
  }
  for (const t of types) {
    main.push(`<section id="${typeId(t)}"><h2>${h(t.name)} <small>${t.kind === 'complex' ? 'complex type' : 'simple type'}</small></h2>${paragraphs(t.doc)}${usedBy(typeId(t))}`);
    if (t.kind === 'complex') {
      if (t.base) main.push(`<p>${t.derivation === 'restriction' ? 'Restricts' : 'Extends'} <code>${h(t.base)}</code>.</p>`);
      if (options.diagrams) main.push(`<figure>${diagramSvg(shapeOfType(schema, t), { depth: 3, link: shapeLink })}</figure>`);
      main.push(inside(t));
    } else {
      main.push(
        `<p>${t.variety === 'list' ? 'A list of' : t.variety === 'union' ? 'One of' : 'Rests on'} <code>${h(t.variety === 'atomic' ? t.from || `xs:${t.base}` : typeLabel({ ...t, name: '' }))}</code>.</p>`,
      );
      const { enumeration, ...rest } = t.facets;
      if (facetText(rest).length)
        main.push(
          `<ul>${facetText(rest)
            .map((f) => `<li>${h(f)}</li>`)
            .join('')}</ul>`,
        );
      if (enumeration)
        main.push(
          `<table><thead><tr><th>Value</th><th>About</th></tr></thead><tbody>${enumeration.map((v) => `<tr><td><code>${h(v.value)}</code></td><td>${paragraphs(v.doc)}</td></tr>`).join('')}</tbody></table>`,
        );
    }
    main.push('</section>');
  }
  const list = (name: string, items: string[]) => (items.length ? `<h2>${name}</h2><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>` : '');
  const nav = `<strong>${h(title)}</strong>${list(
    'Elements',
    elements.map((e) => `<a href="#${elementId(e)}">${h(e.name)}</a>`),
  )}${list(
    'Types',
    types.map((t) => `<a href="#${typeId(t)}">${h(t.name)}</a>`),
  )}`;
  return page(title, nav, main.join('\n'));
}

const rootDoc = (schema: Schema): string =>
  schema.main.root.childNodes
    .filter((n) => n.nodeType === 1 && (n as unknown as { localName: string }).localName === 'annotation')
    .map((n) => n.textContent?.trim() ?? '')
    .join('\n\n');

export function documentJsonSchema(set: JsonSchemas, options: DocOptions = { diagrams: true, samples: true }): string {
  const { root } = set;
  const title = options.title || root.title || set.main;
  // Reading the whole schema first brings in the files it refers to.
  shapeOfJson(root, title);
  const defs = set.definitions();
  const idOf = new Map<string, string>();
  for (const d of defs) idOf.set(d.schema.id, slug('def', d.schema.file === set.main ? '' : d.schema.file, d.name));
  const label = (s: JSchema): string => {
    if (s.ref) {
      const id = idOf.get(s.ref.target?.id ?? '');
      return id ? `<a href="#${escapeAttr(id)}">${h(s.ref.name)}</a>` : s.ref.target === root ? '<a href="#whole">the whole schema</a>' : h(s.ref.name);
    }
    if (s.items && s.types[0] === 'array') return `array of ${label(s.items)}`;
    if (s.choices) return s.choices.of.map(label).join(s.choices.word === 'oneOf' ? ' or ' : ' and/or ');
    return `<code>${h(s.label)}</code>`;
  };
  const table = (s: JSchema, depth = 0): string => {
    const list = s.properties;
    if (!list.length) return '';
    return `<table><thead><tr><th>Property</th><th>Type</th><th>Needed</th><th>About</th></tr></thead><tbody>${list
      .map((p) => {
        const own = p.schema.resolved;
        const nested = !p.schema.ref && depth < 4 ? (own.items && !own.items.ref ? own.items : own) : null;
        return `<tr><td><code>${h(p.pattern ? `/${p.name}/` : p.name)}</code></td><td>${label(p.schema)}</td><td>${p.required ? 'yes' : 'no'}</td><td>${paragraphs([p.schema.description || own.description, ...p.schema.limits].filter(Boolean).join('\n'))}${nested?.properties.length ? table(nested, depth + 1) : ''}</td></tr>`;
      })
      .join('')}</tbody></table>${s.additional === false ? '<p class="faint">No other properties.</p>' : ''}`;
  };
  const link = (s: Shape) => {
    const id = s.node?.ref ? idOf.get(s.node.ref.target?.id ?? '') : undefined;
    return id ? `#${id}` : null;
  };
  const section = (id: string, name: string, s: JSchema, small: string) => {
    const out = [`<section id="${escapeAttr(id)}"><h2>${h(name)} <small>${small}</small></h2>${paragraphs(s.description)}<p>${label(s)}${s.limits.length ? `: ${h(s.limits.join('; '))}` : ''}</p>`];
    const shape = shapeOfJson(s, name);
    if (options.diagrams && shape.more) out.push(`<figure>${diagramSvg(shape, { depth: 3, link })}</figure>`);
    out.push(table(s.resolved.items && !s.resolved.properties.length ? s.resolved.items.resolved : s));
    if (options.samples && shape.more) out.push(`<h3>Example</h3><pre>${h(JSON.stringify(sampleJson(s, { ...SAMPLE_OPTIONS, repeat: 1 }), null, 2))}</pre>`);
    out.push('</section>');
    return out.join('');
  };
  const main = [`<h1>${h(title)}</h1>`, section('whole', title, root, 'the whole schema'), ...defs.map((d) => section(idOf.get(d.schema.id) ?? '', d.name, d.schema, 'definition'))].join('\n');
  const nav = `<strong>${h(title)}</strong><h2>Schema</h2><ul><li><a href="#whole">${h(title)}</a></li></ul>${defs.length ? `<h2>Definitions</h2><ul>${defs.map((d) => `<li><a href="#${escapeAttr(idOf.get(d.schema.id) ?? '')}">${h(d.name)}</a></li>`).join('')}</ul>` : ''}`;
  return page(title, nav, main);
}
