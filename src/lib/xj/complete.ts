/**
 * What may come next at the cursor: elements, attributes and values from the schema in use, and
 * the words of XSLT, XSD, Schematron and XPath. Works on unfinished documents.
 */
import { getLocation, type JSONPath } from 'jsonc-parser';
import type { JSchema } from './jschema';
import { functionNames } from './xpath/functions';
import { type AttributeUse, BUILT_IN, type ElementDecl, elementsIn, facetText, occurs, type Schema, typeLabel, XSD_NS } from './xsd';

export interface Suggestion {
  label: string;
  /** What is put in, when that is not the label; "|" marks where the cursor goes. */
  insert?: string;
  kind: 'element' | 'attribute' | 'value' | 'function' | 'close' | 'property';
  detail?: string;
  info?: string;
  /** Higher ones come first. */
  boost?: number;
}
export interface Suggestions {
  /** Where the word being written begins. */
  from: number;
  items: Suggestion[];
}

export interface Step {
  name: string;
  ns: string;
  prefix: string;
  /** Elements already in it before the cursor. */
  before: string[];
}
export interface At {
  kind: 'tag' | 'attribute' | 'value' | 'text' | 'close' | 'other';
  /** Open elements around the cursor, outermost first. */
  chain: Step[];
  /** The element whose tag the cursor is in. */
  element?: string;
  attribute?: string;
  /** Attributes the tag has already. */
  has: string[];
  from: number;
  scope: Map<string, string>;
}

const TAG = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)|<!(?:[^<>[]|\[[\s\S]*?\])*>?|<\/([^\s>]*)\s*>?|<([^\s<>/!?]+)((?:"[^"]*"|'[^']*'|[^"'<>])*)(>|$)/g;

/** Reads as far as the cursor, forgiving what is not finished. */
export function contextAt(text: string, pos: number): At {
  const stack: (Step & { scope: Map<string, string> })[] = [];
  const base = new Map<string, string>([['xml', 'http://www.w3.org/XML/1998/namespace']]);
  const scopeNow = () => stack[stack.length - 1]?.scope ?? base;
  const at = (kind: At['kind'], from: number, more: Partial<At> = {}): At => ({ kind, chain: stack, has: [], from, scope: scopeNow(), ...more });
  const open = (name: string, attributes: string, own: Map<string, string>): void => {
    const [prefix, local] = name.includes(':') ? name.split(':') : ['', name];
    stack[stack.length - 1]?.before.push(name);
    stack.push({ name: local, prefix, ns: own.get(prefix) ?? '', before: [], scope: own });
    void attributes;
  };
  const declared = (attributes: string): Map<string, string> => {
    let own = scopeNow();
    for (const m of attributes.matchAll(/\sxmlns(?::([\w.-]+))?\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      if (own === scopeNow()) own = new Map(own);
      own.set(m[1] ?? '', m[2] ?? m[3] ?? '');
    }
    return own;
  };
  TAG.lastIndex = 0;
  for (;;) {
    const m = TAG.exec(text);
    if (!m || m.index >= pos) break;
    const end = m.index + m[0].length;
    if (m[2] === undefined && m[1] === undefined) {
      if (end > pos || (end === pos && !/(-->|\]\]>|\?>|>)$/.test(m[0]))) return at('other', pos);
      continue;
    }
    if (m[1] !== undefined) {
      if (end >= pos && !(m[0].endsWith('>') && end === pos)) return at('close', m.index + 2);
      const local = m[1].replace(/^.*:/, '');
      const i = stack.map((s) => s.name).lastIndexOf(local);
      if (i >= 0) stack.length = i;
      continue;
    }
    const nameEnd = m.index + 1 + m[2].length;
    if (pos <= nameEnd) return at('tag', m.index + 1, { element: m[2] });
    const own = declared(m[3]);
    if (pos < end || (pos === end && m[4] !== '>')) {
      const inside = text.slice(nameEnd, pos);
      const has = [...text.slice(nameEnd, end).matchAll(/([^\s=<>"'/]+)\s*=/g)].map((x) => x[1]);
      const quoted = /([^\s=<>"'/]+)\s*=\s*(["'])([^"']*)$/.exec(inside.replace(/"[^"]*"|'[^']*'/g, (q, i: number) => (i + q.length === inside.length ? q : ' '.repeat(q.length))));
      const open2 = /=\s*(?:"[^"]*|'[^']*)$/.test(inside.replace(/=\s*("[^"]*"|'[^']*')/g, (q) => ' '.repeat(q.length)));
      if (open2 && quoted) return { ...at('value', pos - quoted[3].length, { element: m[2], attribute: quoted[1], has }), scope: own };
      const word = /[^\s=<>"'/]*$/.exec(inside)?.[0] ?? '';
      return { ...at('attribute', pos - word.length, { element: m[2], has: has.filter((h) => h !== word) }), scope: own };
    }
    if (m[4] === '>' && !m[3].endsWith('/')) open(m[2], m[3], own);
    else if (stack.length) stack[stack.length - 1].before.push(m[2]);
  }
  const word = /<([^\s<>]*)$/.exec(text.slice(Math.max(0, pos - 200), pos));
  if (word) return at('tag', pos - word[1].length);
  return at('text', pos - (/[^\s<>]*$/.exec(text.slice(Math.max(0, pos - 200), pos))?.[0].length ?? 0));
}

const nsOf = (name: string, scope: Map<string, string>) => scope.get(name.includes(':') ? name.split(':')[0] : '') ?? '';
const localOf = (name: string) => name.replace(/^.*:/, '');

/** A start and end tag, or an empty one, with the attributes that have to be there. */
function tagFor(e: ElementDecl, name: string): string {
  const t = e.type();
  const need = t.kind === 'complex' ? t.attributes.filter((a) => a.required).map((a) => ` ${a.name}="${a.fixed ?? a.default ?? ''}"`) : [];
  const empty = t.kind === 'complex' && !t.text && !t.mixed && !t.content;
  const first = need.join('');
  if (empty) return first ? `${name}${first.replace('""', '"|"')}/>` : `${name}/>`;
  return first.includes('""') ? `${name}${first.replace('""', '"|"')}></${name}>` : `${name}${first}>|</${name}>`;
}

function valuesOf(a: { type: AttributeUse['type'] }): Suggestion[] {
  const t = a.type;
  const list = t.facets.enumeration ?? (t.variety === 'union' ? (t.members ?? []).flatMap((m) => m.facets.enumeration ?? []) : []);
  if (list.length) return list.map((e) => ({ label: e.value, kind: 'value', info: e.doc }));
  return t.base === 'boolean' ? ['true', 'false'].map((label) => ({ label, kind: 'value' as const })) : [];
}

export function suggestXml(text: string, pos: number, schema: Schema | null): Suggestions | null {
  const at = contextAt(text, pos);
  const top = at.chain[at.chain.length - 1];
  const close: Suggestion[] = top ? [{ label: `/${top.prefix ? `${top.prefix}:` : ''}${top.name}`, insert: `/${top.prefix ? `${top.prefix}:` : ''}${top.name}>`, kind: 'close', boost: -1 }] : [];
  if (at.kind === 'close')
    return top ? { from: at.from, items: [{ label: `${top.prefix ? `${top.prefix}:` : ''}${top.name}`, insert: `${top.prefix ? `${top.prefix}:` : ''}${top.name}>`, kind: 'close' }] } : null;
  if (at.kind === 'other') return null;
  const language = suggestLanguage(text, at);
  if (language) return language.length || at.kind !== 'tag' ? { from: at.from, items: at.kind === 'tag' ? [...language, ...close] : language } : null;
  if (!schema) return at.kind === 'tag' && close.length ? { from: at.from, items: close } : null;
  const written = (e: { ns: string; name: string }) => {
    const p = [...at.scope].find(([, uri]) => uri === e.ns)?.[0];
    return p ? `${p}:${e.name}` : e.name;
  };
  const chain = at.chain.map((s) => ({ ns: s.ns, name: s.name }));
  if (at.kind === 'tag') {
    if (!chain.length)
      return {
        from: at.from,
        items: schema
          .topElements()
          .filter((e) => !e.abstract)
          .map((e) => ({ label: written(e), insert: tagFor(e, written(e)), kind: 'element' as const, detail: typeLabel(e.type()), info: e.doc })),
      };
    const parent = schema.declarationOf(chain);
    const type = parent?.type();
    if (type?.kind !== 'complex') return close.length ? { from: at.from, items: close } : null;
    const all = elementsIn(type.content);
    // What comes after the last child already there is the likely one.
    const last = top?.before.length ? all.map((x) => x.decl.name).lastIndexOf(localOf(top.before[top.before.length - 1])) : -1;
    const items = all.flatMap((x, i) =>
      [x.decl, ...schema.substitutes(x.decl)]
        .filter((d) => !d.abstract)
        .map((d) => {
          const times = top?.before.filter((b) => localOf(b) === d.name).length ?? 0;
          return {
            label: written(d),
            insert: tagFor(d, written(d)),
            kind: 'element' as const,
            detail: [typeLabel(d.type()), occurs(x.particle)].filter(Boolean).join(' '),
            info: d.doc,
            boost: times >= x.particle.max ? -2 : i > last ? 3 - Math.min(2, i - last - 1) : i === last ? 1 : 0,
          };
        }),
    );
    return { from: at.from, items: [...items, ...close] };
  }
  const own = at.element ? schema.declarationOf([...chain, { ns: nsOf(at.element, at.scope), name: localOf(at.element) }]) : undefined;
  if (at.kind === 'attribute') {
    const type = own?.type();
    if (type?.kind !== 'complex') return null;
    return {
      from: at.from,
      items: type.attributes
        .filter((a) => !at.has.includes(a.name))
        .map((a) => ({
          label: a.ns === 'http://www.w3.org/XML/1998/namespace' ? `xml:${a.name}` : a.name,
          insert: `${a.ns === 'http://www.w3.org/XML/1998/namespace' ? 'xml:' : ''}${a.name}="${a.fixed ?? '|'}"`,
          kind: 'attribute' as const,
          detail: `${typeLabel(a.type)}${a.required ? ', required' : ''}`,
          info: [a.doc, ...facetText(a.type.facets)].filter(Boolean).join('\n'),
          boost: a.required ? 1 : 0,
        })),
    };
  }
  if (at.kind === 'value') {
    const type = own?.type();
    const use = type?.kind === 'complex' ? type.attributes.find((a) => a.name === localOf(at.attribute ?? '')) : undefined;
    const items = use ? valuesOf(use) : [];
    return items.length ? { from: at.from, items } : null;
  }
  const type = chain.length ? schema.declarationOf(chain)?.type() : undefined;
  const simple = type?.kind === 'simple' ? type : type?.text;
  const items = simple ? valuesOf({ type: simple }) : [];
  return items.length ? { from: at.from, items } : null;
}

/* ------------------------------------------------------ XSLT, XSD and Schematron -- */

const XSL = 'http://www.w3.org/1999/XSL/Transform';
const SCH = 'http://purl.oclc.org/dsdl/schematron';

type Words = Record<string, { attributes: string; inside?: string; info: string }>;
const BODY =
  'apply-templates call-template for-each if choose value-of copy-of copy element attribute text variable comment processing-instruction message number sequence for-each-group analyze-string apply-imports next-match result-document perform-sort try iterate where-populated on-empty on-non-empty map map-entry assert namespace document fallback';
const XSLT_WORDS: Words = {
  stylesheet: {
    attributes: 'version exclude-result-prefixes extension-element-prefixes default-mode expand-text xpath-default-namespace id',
    inside: 'import include output template variable param key function strip-space preserve-space decimal-format attribute-set namespace-alias character-map mode',
    info: 'The stylesheet itself.',
  },
  transform: {
    attributes: 'version exclude-result-prefixes extension-element-prefixes default-mode expand-text xpath-default-namespace id',
    inside: 'import include output template variable param key function strip-space preserve-space decimal-format attribute-set namespace-alias character-map mode',
    info: 'The stylesheet itself.',
  },
  template: { attributes: '=match name mode priority as', inside: `param ${BODY}`, info: 'What to write for the nodes that match, or when called by name.' },
  'apply-templates': { attributes: '=select mode', inside: 'sort with-param', info: 'Finds the template that fits each chosen node.' },
  'call-template': { attributes: '=name', inside: 'with-param', info: 'Runs a template by its name.' },
  'for-each': { attributes: '=select', inside: `sort ${BODY}`, info: 'Repeats for each chosen node or value.' },
  if: { attributes: '=test', inside: BODY, info: 'Only when the test is true.' },
  choose: { attributes: '', inside: 'when otherwise', info: 'The first way whose test is true.' },
  when: { attributes: '=test', inside: BODY, info: 'One way of xsl:choose.' },
  otherwise: { attributes: '', inside: BODY, info: 'When no other way fits.' },
  'value-of': { attributes: '=select separator disable-output-escaping', info: 'Writes a value as text.' },
  'copy-of': { attributes: '=select copy-namespaces', info: 'Copies nodes with all they hold.' },
  copy: { attributes: 'select use-attribute-sets copy-namespaces', inside: BODY, info: 'Copies this node without what it holds.' },
  element: { attributes: '=name namespace use-attribute-sets', inside: BODY, info: 'Writes an element whose name is worked out.' },
  attribute: { attributes: '=name select namespace separator', inside: BODY, info: 'Writes an attribute.' },
  text: { attributes: 'disable-output-escaping', info: 'Writes this text as it stands.' },
  variable: { attributes: '=name select as', inside: BODY, info: 'A value with a name.' },
  param: { attributes: '=name select as required tunnel', inside: BODY, info: 'A value the caller may give.' },
  'with-param': { attributes: '=name select as tunnel', inside: BODY, info: 'Gives a value to a template.' },
  sort: { attributes: 'select order data-type lang case-order', info: 'The order to go in.' },
  key: { attributes: '=name =match =use composite', info: 'An index, for key().' },
  output: {
    attributes: 'method indent encoding omit-xml-declaration doctype-public doctype-system standalone cdata-section-elements media-type name use-character-maps',
    info: 'How the result is written.',
  },
  import: { attributes: '=href', info: 'Another stylesheet, whose templates give way to these.' },
  include: { attributes: '=href', info: 'Another stylesheet, as if written here.' },
  function: { attributes: '=name as', inside: `param ${BODY}`, info: 'A function to call in XPath (2.0).' },
  sequence: { attributes: '=select', info: 'Gives nodes or values as they are (2.0).' },
  'for-each-group': { attributes: '=select group-by group-adjacent group-starting-with group-ending-with composite', inside: `sort ${BODY}`, info: 'Repeats for each group (2.0).' },
  'analyze-string': { attributes: '=select =regex flags', inside: 'matching-substring non-matching-substring', info: 'Goes through a text by a pattern (2.0).' },
  'matching-substring': { attributes: '', inside: BODY, info: 'For the parts that match.' },
  'non-matching-substring': { attributes: '', inside: BODY, info: 'For the parts between.' },
  'result-document': { attributes: '=href method format indent', inside: BODY, info: 'Writes another file (2.0).' },
  'strip-space': { attributes: '=elements', info: 'Elements whose blank text does not count.' },
  'preserve-space': { attributes: '=elements', info: 'Elements whose blank text counts.' },
  'decimal-format': { attributes: 'name decimal-separator grouping-separator percent zero-digit digit pattern-separator minus-sign infinity NaN', info: 'How format-number() writes numbers.' },
  'attribute-set': { attributes: '=name use-attribute-sets', inside: 'attribute', info: 'Attributes to use together.' },
  'namespace-alias': { attributes: '=stylesheet-prefix =result-prefix', info: 'A namespace that becomes another in the result.' },
  'character-map': { attributes: '=name use-character-maps', inside: 'output-character', info: 'Characters written as other text (2.0).' },
  'output-character': { attributes: '=character =string', info: 'One character and its text.' },
  mode: { attributes: 'name on-no-match on-multiple-match', info: 'How a mode treats nodes without a template (3.0).' },
  number: { attributes: 'value select level count from format lang grouping-separator grouping-size ordinal', info: 'Writes a number, or counts.' },
  message: { attributes: 'select terminate', inside: BODY, info: 'Says something while it runs.' },
  comment: { attributes: 'select', inside: BODY, info: 'Writes a comment.' },
  'processing-instruction': { attributes: '=name select', inside: BODY, info: 'Writes a processing instruction.' },
  'apply-imports': { attributes: '', inside: 'with-param', info: 'Runs the imported template this one stands before.' },
  'next-match': { attributes: '', inside: 'with-param', info: 'Runs the next template that fits (2.0).' },
  'perform-sort': { attributes: 'select', inside: `sort ${BODY}`, info: 'Sorts a sequence (2.0).' },
  try: { attributes: 'select', inside: `${BODY} catch`, info: 'Goes on when something fails (3.0).' },
  catch: { attributes: 'errors select', inside: BODY, info: 'What to do instead.' },
  iterate: { attributes: '=select', inside: `param on-completion next-iteration break ${BODY}`, info: 'Goes on step by step, passing values along (3.0).' },
  map: { attributes: '', inside: 'map-entry', info: 'Makes a map (3.0).' },
  'map-entry': { attributes: '=key select', inside: BODY, info: 'One entry of a map.' },
};
const DEFS = 'annotation element complexType simpleType group attributeGroup attribute';
const XSD_WORDS: Words = {
  schema: { attributes: 'targetNamespace elementFormDefault attributeFormDefault version', inside: `import include redefine ${DEFS}`, info: 'The schema itself.' },
  element: {
    attributes: 'name ref type minOccurs maxOccurs default fixed nillable abstract substitutionGroup form',
    inside: 'annotation complexType simpleType key keyref unique',
    info: 'An element.',
  },
  attribute: { attributes: 'name ref type use default fixed form', inside: 'annotation simpleType', info: 'An attribute.' },
  complexType: {
    attributes: 'name mixed abstract',
    inside: 'annotation sequence choice all group simpleContent complexContent attribute attributeGroup anyAttribute',
    info: 'A type with children or attributes.',
  },
  simpleType: { attributes: 'name', inside: 'annotation restriction list union', info: 'A type of text.' },
  sequence: { attributes: 'minOccurs maxOccurs', inside: 'element choice sequence group any', info: 'These, in this order.' },
  choice: { attributes: 'minOccurs maxOccurs', inside: 'element choice sequence group any', info: 'One of these.' },
  all: { attributes: 'minOccurs', inside: 'element', info: 'These, in any order.' },
  group: { attributes: 'name ref minOccurs maxOccurs', inside: 'annotation sequence choice all', info: 'Elements to use together.' },
  attributeGroup: { attributes: 'name ref', inside: 'annotation attribute attributeGroup anyAttribute', info: 'Attributes to use together.' },
  any: { attributes: 'namespace processContents minOccurs maxOccurs', info: 'Any element.' },
  anyAttribute: { attributes: 'namespace processContents', info: 'Any attribute.' },
  simpleContent: { attributes: '', inside: 'extension restriction', info: 'Text, with attributes.' },
  complexContent: { attributes: 'mixed', inside: 'extension restriction', info: 'Made from another type.' },
  extension: { attributes: '=base', inside: 'annotation sequence choice all group attribute attributeGroup anyAttribute', info: 'A type with more added.' },
  restriction: {
    attributes: '=base',
    inside: 'enumeration pattern length minLength maxLength minInclusive maxInclusive minExclusive maxExclusive totalDigits fractionDigits whiteSpace simpleType sequence choice all attribute',
    info: 'A type with less allowed.',
  },
  list: { attributes: 'itemType', inside: 'simpleType', info: 'Several values, separated by spaces.' },
  union: { attributes: 'memberTypes', inside: 'simpleType', info: 'One type or another.' },
  annotation: { attributes: '', inside: 'documentation appinfo', info: 'Notes.' },
  documentation: { attributes: 'xml:lang source', info: 'A note for people.' },
  appinfo: { attributes: 'source', info: 'A note for programs.' },
  import: { attributes: 'namespace schemaLocation', info: 'A schema of another namespace.' },
  include: { attributes: '=schemaLocation', info: 'A schema of the same namespace.' },
  key: { attributes: '=name', inside: 'selector field', info: 'Values that have to be there, once each.' },
  unique: { attributes: '=name', inside: 'selector field', info: 'Values that may not repeat.' },
  keyref: { attributes: '=name =refer', inside: 'selector field', info: 'Values that have to be in a key.' },
  selector: { attributes: '=xpath', info: 'Which elements.' },
  field: { attributes: '=xpath', info: 'Which value of them.' },
  ...Object.fromEntries(
    'enumeration pattern length minLength maxLength minInclusive maxInclusive minExclusive maxExclusive totalDigits fractionDigits whiteSpace'
      .split(' ')
      .map((n) => [n, { attributes: '=value', inside: 'annotation', info: `Limits the value: ${n}.` }]),
  ),
};
const SCH_WORDS: Words = {
  schema: { attributes: 'queryBinding defaultPhase schemaVersion', inside: 'title ns let phase pattern diagnostics p', info: 'The rules.' },
  title: { attributes: '', info: 'A name.' },
  ns: { attributes: '=prefix =uri', info: 'A prefix to use in tests.' },
  let: { attributes: '=name value', info: 'A value with a name.' },
  phase: { attributes: '=id', inside: 'active let p', info: 'Which patterns to check together.' },
  active: { attributes: '=pattern', info: 'A pattern of this phase.' },
  pattern: { attributes: 'id abstract is-a', inside: 'title let param rule p', info: 'Rules that belong together: each node meets the first that fits.' },
  param: { attributes: '=name =value', info: 'What stands for a name in an abstract pattern.' },
  rule: { attributes: 'context id abstract role', inside: 'let assert report extends', info: 'Checks for the nodes its context finds.' },
  extends: { attributes: '=rule', info: 'The checks of an abstract rule.' },
  assert: { attributes: '=test role id diagnostics', inside: 'value-of name emph', info: 'Says its text when the test is false.' },
  report: { attributes: '=test role id diagnostics', inside: 'value-of name emph', info: 'Says its text when the test is true.' },
  'value-of': { attributes: '=select', info: 'A value in the message.' },
  name: { attributes: 'path', info: 'The name of the node.' },
  diagnostics: { attributes: '', inside: 'diagnostic', info: 'More to say about failures.' },
  diagnostic: { attributes: '=id', inside: 'value-of name', info: 'One explanation.' },
};
const FIXED: Record<string, string[]> = {
  'output@method': ['xml', 'html', 'xhtml', 'text', 'json'],
  'output@indent': ['yes', 'no'],
  'output@omit-xml-declaration': ['yes', 'no'],
  'sort@order': ['ascending', 'descending'],
  'sort@data-type': ['text', 'number'],
  'number@level': ['single', 'multiple', 'any'],
  'mode@on-no-match': ['shallow-copy', 'deep-copy', 'shallow-skip', 'deep-skip', 'text-only-copy', 'fail'],
  'stylesheet@version': ['1.0', '2.0', '3.0'],
  'message@terminate': ['yes', 'no'],
  'schema@elementFormDefault': ['qualified', 'unqualified'],
  'schema@attributeFormDefault': ['qualified', 'unqualified'],
  'schema@queryBinding': ['xslt', 'xslt2', 'xslt3'],
  'attribute@use': ['required', 'optional', 'prohibited'],
  '*@minOccurs': ['0', '1'],
  '*@maxOccurs': ['1', 'unbounded'],
  'any@processContents': ['lax', 'skip', 'strict'],
  'whiteSpace@value': ['collapse', 'replace', 'preserve'],
  '*@nillable': ['true', 'false'],
  '*@abstract': ['true', 'false'],
  'complexType@mixed': ['true', 'false'],
};
const XPATH_IN = new Set(['select', 'test', 'match', 'use', 'count', 'from', 'group-by', 'group-adjacent', 'group-starting-with', 'group-ending-with', 'value', 'context', 'xpath', 'path']);

function suggestLanguage(text: string, at: At): Suggestion[] | null {
  const chain = at.chain;
  const isXsl = (ns: string) => ns === XSL;
  const ns = at.element ? nsOf(at.element, at.scope) : '';
  const known = [...at.scope.values()];
  const words = (uri: string): Words | null => (uri === XSL ? XSLT_WORDS : uri === XSD_NS ? XSD_WORDS : uri === SCH ? SCH_WORDS : null);
  const p = (uri: string) => {
    const prefix = [...at.scope].find(([, u]) => u === uri)?.[0];
    return prefix ? `${prefix}:` : '';
  };
  if (at.kind === 'tag') {
    // The nearest element of the language above says what may stand here.
    for (let i = chain.length - 1; i >= 0; i--) {
      const list = words(chain[i].ns);
      if (!list) {
        if (known.some(isXsl)) continue;
        return null;
      }
      const inside = i === chain.length - 1 ? list[chain[i].name]?.inside : BODY;
      if (inside === undefined) return [];
      return inside.split(' ').map((name, n) => {
        const w = list[name];
        const need = (w?.attributes ?? '')
          .split(' ')
          .filter((a) => a.startsWith('='))
          .map((a) => ` ${a.slice(1)}="|"`);
        const label = p(chain[i].ns) + name;
        const attributes = need.map((a, k) => (k ? a.replace('|', '') : a)).join('');
        const holds = w?.inside !== undefined || ['text', 'documentation', 'title', 'assert', 'report'].includes(name);
        return {
          label,
          insert: holds ? (attributes ? `${label}${attributes}></${label}>` : `${label}>|</${label}>`) : `${label}${attributes}/>`,
          kind: 'element' as const,
          info: w?.info,
          boost: n < 6 ? 1 : 0,
        };
      });
    }
    return null;
  }
  const list = words(ns);
  if (at.kind === 'attribute') {
    if (!list) return null;
    const own = list[localOf(at.element ?? '')];
    return (own?.attributes ?? '')
      .split(' ')
      .filter(Boolean)
      .map((a) => ({ name: a.replace('=', ''), need: a.startsWith('=') }))
      .filter((a) => !at.has.includes(a.name))
      .map((a) => ({ label: a.name, insert: `${a.name}="|"`, kind: 'attribute' as const, detail: a.need ? 'required' : '', boost: a.need ? 1 : 0 }));
  }
  if (at.kind === 'value' && list) {
    const own = localOf(at.element ?? '');
    const fixed = FIXED[`${own === 'transform' ? 'stylesheet' : own}@${at.attribute}`] ?? FIXED[`*@${at.attribute}`];
    if (fixed) return fixed.map((label) => ({ label, kind: 'value' }));
    if (list === XSD_WORDS && ['type', 'base', 'itemType', 'memberTypes'].includes(at.attribute ?? '')) {
      const named = [...text.matchAll(/<(?:[\w.-]+:)?(?:complexType|simpleType)\s[^>]*?\bname\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]);
      const target = /\btargetNamespace\s*=\s*["']([^"']+)["']/.exec(text)?.[1] ?? '';
      const mine = p(target);
      return [
        ...named.map((n) => ({ label: `${target ? mine : ''}${n}`, kind: 'value' as const, detail: 'from this schema', boost: 2 })),
        ...BUILT_IN.map((n) => ({ label: `${p(XSD_NS)}${n}`, kind: 'value' as const, detail: 'built in' })),
      ];
    }
    if (list === XSLT_WORDS && own === 'call-template') return [...text.matchAll(/<(?:[\w.-]+:)?template\s[^>]*?\bname\s*=\s*["']([^"']+)["']/g)].map((m) => ({ label: m[1], kind: 'value' as const }));
    if (list === XSD_WORDS && at.attribute === 'ref') {
      const kind = own;
      return [...text.matchAll(new RegExp(`<(?:[\\w.-]+:)?${kind}\\s[^>]*?\\bname\\s*=\\s*["']([^"']+)["']`, 'g'))].map((m) => ({ label: m[1], kind: 'value' as const }));
    }
    if (XPATH_IN.has(at.attribute ?? '') && !(list === XSD_WORDS && at.attribute === 'value')) return suggestXPath(text);
    return [];
  }
  return at.kind === 'text' && list ? [] : null;
}

/** Functions, and the variables the stylesheet declares. */
export function suggestXPath(text = ''): Suggestion[] {
  const vars = [...new Set([...text.matchAll(/<(?:[\w.-]+:)?(?:variable|param|let)\s[^>]*?\bname\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]))];
  const own = [...text.matchAll(/<(?:[\w.-]+:)?function\s[^>]*?\bname\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]);
  return [
    ...vars.map((n) => ({ label: `$${n}`, kind: 'value' as const, boost: 2 })),
    ...own.map((n) => ({ label: `${n}()`, insert: `${n}(|)`, kind: 'function' as const, boost: 1 })),
    ...functionNames().map((f) => ({
      label: `${f.name}()`,
      insert: f.max === 0 ? `${f.name}()` : `${f.name}(|)`,
      kind: 'function' as const,
      detail: f.max === 0 ? '' : f.min === f.max ? `${f.min} argument${f.min === 1 ? '' : 's'}` : `${f.min} to ${f.max > 20 ? 'any number of' : f.max} arguments`,
    })),
  ];
}

/* --------------------------------------------------------------------------- JSON -- */

const JSON_WORDS = new Map<string, string>([
  ['$schema', 'Which draft this schema follows.'],
  ['$id', 'The address of this schema.'],
  ['$ref', 'The schema that stands here.'],
  ['$defs', 'Schemas to refer to.'],
  ['title', 'A short name.'],
  ['description', 'What it is.'],
  ['type', 'object, array, string, number, integer, boolean or null.'],
  ['properties', 'The properties of an object.'],
  ['required', 'Properties that have to be there.'],
  ['additionalProperties', 'Whether others may be there.'],
  ['patternProperties', 'Properties by a pattern of their names.'],
  ['items', 'The schema of every item.'],
  ['prefixItems', 'The schemas of the first items.'],
  ['minItems', 'The fewest items.'],
  ['maxItems', 'The most items.'],
  ['uniqueItems', 'No item twice.'],
  ['enum', 'The values allowed.'],
  ['const', 'The only value allowed.'],
  ['default', 'The value when none is given.'],
  ['examples', 'Values to show.'],
  ['format', 'date, date-time, email, uri, uuid…'],
  ['pattern', 'A regular expression the text matches.'],
  ['minLength', 'The shortest text.'],
  ['maxLength', 'The longest text.'],
  ['minimum', 'The smallest number.'],
  ['maximum', 'The largest number.'],
  ['exclusiveMinimum', 'Larger than this.'],
  ['exclusiveMaximum', 'Smaller than this.'],
  ['multipleOf', 'A multiple of this.'],
  ['allOf', 'All of these.'],
  ['anyOf', 'At least one of these.'],
  ['oneOf', 'Exactly one of these.'],
  ['not', 'Not this.'],
  ['if', 'When this fits…'],
  ['then', '…then this too.'],
  ['else', '…otherwise this.'],
]);
/** How the value of a keyword or type begins. */
const STARTS = new Map<string, string>([
  ...'object properties patternProperties $defs items not if then else'.split(' ').map((k) => [k, '{|}'] as const),
  ...'array required prefixItems enum examples allOf anyOf oneOf'.split(' ').map((k) => [k, '[|]'] as const),
  ...'string type format title description $ref $id pattern'.split(' ').map((k) => [k, '"|"'] as const),
]);

/** The schema a value at a path has to fit. */
export function schemaAt(root: JSchema, path: JSONPath): JSchema | null {
  let at: JSchema | null = root;
  for (const p of path) {
    if (!at) return null;
    const r: JSchema = at.resolved;
    const ways: JSchema[] = [r, ...(r.choices?.of ?? []).map((c) => c.resolved)];
    let next: JSchema | null = null;
    for (const w of ways) {
      if (typeof p === 'number') next = w.tuple[p] ?? w.items;
      else {
        next = w.properties.find((x) => (x.pattern ? new RegExp(x.name, 'u').test(p) : x.name === p))?.schema ?? null;
        if (!next && typeof w.additional === 'object') next = w.additional;
      }
      if (next) break;
    }
    at = next;
  }
  return at;
}

export function suggestJson(text: string, pos: number, schema: JSchema | null, isSchema: boolean): Suggestions | null {
  const at = getLocation(text, pos);
  const from =
    at.previousNode && at.previousNode.offset <= pos && at.previousNode.offset + at.previousNode.length >= pos
      ? at.previousNode.offset
      : pos - (/[\w$"-]*$/.exec(text.slice(Math.max(0, pos - 100), pos))?.[0].length ?? 0);
  if (at.isAtPropertyKey) {
    const parent = at.path.slice(0, -1);
    const colon = !/^\s*:/.test(text.slice(at.previousNode && from < pos ? from + at.previousNode.length : pos));
    const entry = (name: string, start: string) => (colon ? `${JSON.stringify(name)}: ${start}` : JSON.stringify(name));
    if (schema) {
      const r = schemaAt(schema, parent)?.resolved;
      const list = r ? [...r.properties, ...(r.choices?.of ?? []).flatMap((c) => c.resolved.properties)] : [];
      if (list.length)
        return {
          from,
          items: list
            .filter((p) => !p.pattern)
            .map((p) => ({
              label: p.name,
              insert: entry(p.name, STARTS.get(p.schema.resolved.types[0] ?? '') ?? '|'),
              kind: 'property' as const,
              detail: `${p.schema.label}${p.required ? ', required' : ''}`,
              info: [p.schema.description || p.schema.resolved.description, ...p.schema.resolved.limits].filter(Boolean).join('\n'),
              boost: p.required ? 1 : 0,
            })),
        };
    }
    const last = parent[parent.length - 1];
    if (isSchema && last !== 'properties' && last !== '$defs' && last !== 'definitions' && last !== 'patternProperties')
      return { from, items: [...JSON_WORDS].map(([name, info]) => ({ label: name, insert: entry(name, STARTS.get(name) ?? '|'), kind: 'property' as const, info })) };
    return null;
  }
  const quoted = (v: unknown): Suggestion => ({ label: JSON.stringify(v), kind: 'value' });
  if (schema) {
    const r = schemaAt(schema, at.path)?.resolved;
    if (r?.enum) return { from, items: r.enum.map(quoted) };
    if (r?.types.length === 1 && r.types[0] === 'boolean') return { from, items: [quoted(true), quoted(false)] };
    if (r?.raw.default !== undefined) return { from, items: [{ ...quoted(r.raw.default), detail: 'usual value' }] };
  }
  if (isSchema) {
    const key = at.path[at.path.length - 1];
    if (key === 'type' && at.path[at.path.length - 2] !== 'properties') return { from, items: ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].map(quoted) };
    if (key === 'format') return { from, items: ['date', 'date-time', 'time', 'duration', 'email', 'hostname', 'ipv4', 'ipv6', 'uri', 'uri-reference', 'uuid', 'regex', 'json-pointer'].map(quoted) };
    if (key === '$ref') return { from, items: [...text.matchAll(/"(\$defs|definitions)"\s*:/g)].slice(0, 1).flatMap((m) => definitionNames(text, m[1]).map((n) => quoted(`#/${m[1]}/${n}`))) };
    if (['additionalProperties', 'uniqueItems', 'readOnly', 'writeOnly', 'deprecated'].includes(String(key))) return { from, items: [quoted(true), quoted(false)] };
  }
  return null;
}
function definitionNames(text: string, word: string): string[] {
  try {
    const all = (JSON.parse(text) as Record<string, unknown>)[word];
    return typeof all === 'object' && all ? Object.keys(all) : [];
  } catch {
    return [];
  }
}
