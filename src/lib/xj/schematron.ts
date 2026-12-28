/**
 * Schematron (ISO/IEC 19757-3) run directly with the XPath engine: patterns, rules, abstract
 * rules and patterns, phases, variables, diagnostics, and messages with values in them.
 */
import { ToolError } from '../errors';
import { inOrder, isElement, isTextNode, order, pathTo, type ReadXml, readXml, scopeOf, stringValue, type XElement, type XNode } from './dom';
import { envFor } from './query';
import { type Compiled, compileText, type Env, FN, type Impl, truth } from './xpath/eval';
import { type Ctx, isNode, itemText, type Scope } from './xpath/types';
import { type Pattern, parsePattern } from './xslt/pattern';

const ISO = new Set(['http://purl.oclc.org/dsdl/schematron', 'http://www.ascc.net/xml/schematron']);

export interface Finding {
  kind: 'assert' | 'report';
  text: string;
  test: string;
  role: string;
  id: string;
  /** Where in the document. */
  path: string;
  start?: number;
  /** The rule's context and the pattern's name. */
  rule: string;
  pattern: string;
  diagnostics: string[];
}
export interface SchematronResult {
  title: string;
  phases: { id: string; text: string }[];
  phase: string;
  findings: Finding[];
  /** Rules that applied, and checks made. */
  fired: number;
  checks: number;
}

const kids = (el: XElement, name?: string) => el.childNodes.filter((n): n is XElement => isElement(n) && ISO.has(n.namespaceURI ?? '') && (name === undefined || n.localName === name));

export const isSchematron = (root: XElement | null): boolean => !!root && root.localName === 'schema' && ISO.has(root.namespaceURI ?? '');

export function phasesOf(source: string): { id: string; text: string }[] {
  const root = readXml(source).doc.documentElement as XElement;
  return kids(root, 'phase').map((p) => ({ id: p.getAttribute('id') ?? '', text: kids(p, 'p').map(stringValue).join(' ').trim() }));
}

export function runSchematron(source: string, read: ReadXml, options: { phase?: string; load?: Ctx['load'] } = {}): SchematronResult {
  const schema = readXml(source);
  const root = schema.doc.documentElement as XElement;
  if (!isSchematron(root)) throw new ToolError(`This is not a Schematron schema: its root is <${root.nodeName}>.`);
  const binding = (root.getAttribute('queryBinding') ?? 'xslt').toLowerCase();
  if (!/^(xslt|xslt1|xslt2|xslt3|xpath|xpath2|xpath3|xpath31)$/.test(binding)) throw new ToolError(`Tests written in "${binding}" cannot be run here; XPath and XSLT can.`);
  const names = scopeOf(root);
  for (const ns of kids(root, 'ns')) names.set(ns.getAttribute('prefix') ?? '', ns.getAttribute('uri') ?? '');
  names.delete('');
  const base0 = envFor(names, /^(xslt|xslt1|xpath)$/.test(binding) ? '1.0' : '3.1');
  /* The functions XSLT adds, which rules may use too. */
  const keys = new Map<string, { match: Pattern[]; use: Compiled; index?: Map<string, XNode[]> }>();
  const added: Record<string, Impl> = {
    'current/0': (_, c) => (c.host?.current === undefined ? [] : [c.host.current]),
    'generate-id/0': (_, c) => [isNode(c.item) ? `d${order(c.item)}` : ''],
    'generate-id/1': ([v]) => [v.length && isNode(v[0]) ? `d${order(v[0])}` : ''],
    'document/1': ([v], c) => v.flatMap((i) => options.load?.(itemText(i, c.compat), 'xml').doc ?? []),
    'key/2': ([name, values], c) => {
      const k = keys.get(itemText(name[0]));
      if (!k) throw new ToolError(`There is no key called "${itemText(name[0])}".`);
      if (!k.index) {
        k.index = new Map();
        for (const n of nodes) if (k.match.some((m) => m.test(n, base(n, null)))) for (const v of k.use(base(n, null))) k.index.set(itemText(v), [...(k.index.get(itemText(v)) ?? []), n]);
      }
      return inOrder(values.flatMap((v) => k.index?.get(itemText(v, c.compat)) ?? []));
    },
  };
  const env: Env = { ...base0, strict: true, functions: (uri, local, arity) => (uri === FN ? added[`${local}/${arity}`] : undefined) ?? base0.functions(uri, local, arity) };
  const fail = (el: XElement, message: string): never => {
    const at = schema.at.get(el)?.start ?? 0;
    const line = source.slice(0, at).split('\n').length;
    throw new ToolError(`${message} (schema, line ${line})`, { line });
  };
  const cache = new Map<string, Compiled>();
  const compiled = (text: string, el: XElement): Compiled => {
    let run = cache.get(text);
    if (!run) {
      try {
        run = compileText(text, env);
      } catch (error) {
        return fail(el, `${el.localName === 'let' ? `$${el.getAttribute('name')}` : 'The test'} "${text}" cannot be read: ${(error as Error).message}`);
      }
      cache.set(text, run);
    }
    return run;
  };
  const run = (text: string, el: XElement, c: Ctx) => {
    try {
      return compiled(text, el)(c);
    } catch (error) {
      if (error instanceof ToolError && /\(schema, line/.test(error.message)) throw error;
      return fail(el, `"${text}" stopped: ${(error as Error).message}`);
    }
  };
  const base = (item: XNode, vars: Scope): Ctx => ({ item, pos: 1, size: 1, vars, compat: env.compat, now: new Date(), load: options.load, host: { current: item } });

  /* Abstract patterns stand in for the ones that name them, with $parameters filled in. */
  const patterns = kids(root, 'pattern');
  const abstract = new Map(patterns.filter((p) => p.getAttribute('abstract') === 'true').map((p) => [p.getAttribute('id') ?? '', p]));
  const byId = new Map<string, XElement>();
  for (const p of patterns) for (const r of kids(p, 'rule')) if (r.getAttribute('abstract') === 'true') byId.set(r.getAttribute('id') ?? '', r);
  const rulesBox = kids(root, 'rules');
  for (const b of rulesBox) for (const r of kids(b, 'rule')) byId.set(r.getAttribute('id') ?? '', r);
  const diagnostics = new Map(kids(root, 'diagnostics').flatMap((d) => kids(d, 'diagnostic').map((x) => [x.getAttribute('id') ?? '', x] as const)));

  const phases = kids(root, 'phase');
  let phase = options.phase || root.getAttribute('defaultPhase') || '#ALL';
  if (phase === '#DEFAULT') phase = root.getAttribute('defaultPhase') || '#ALL';
  const chosen = phases.find((p) => p.getAttribute('id') === phase);
  if (phase !== '#ALL' && !chosen) throw new ToolError(`There is no phase "${phase}".`);
  const active = chosen && new Set(kids(chosen, 'active').map((a) => a.getAttribute('pattern')));

  const result: SchematronResult = {
    title: kids(root, 'title').map(stringValue).join(' ').trim(),
    phases: phases.map((p) => ({ id: p.getAttribute('id') ?? '', text: kids(p, 'p').map(stringValue).join(' ').trim() })),
    phase,
    findings: [],
    fired: 0,
    checks: 0,
  };

  const lets = (el: XElement, item: XNode, vars: Scope, fill: (t: string) => string): Scope => {
    let scope = vars;
    for (const l of kids(el, 'let')) {
      const v = l.getAttribute('value');
      const name = l.getAttribute('name') ?? '';
      if (v === null) {
        const holder = readXml('<x/>').doc.createDocumentFragment();
        for (const n of l.childNodes) holder.appendChild(holder.ownerDocument?.importNode(n, true) as XNode as never);
        scope = { name, value: [holder], up: scope };
      } else scope = { name, value: run(fill(v), l, base(item, scope)), up: scope };
    }
    return scope;
  };

  const message = (el: XElement, item: XNode, vars: Scope, fill: (t: string) => string): string => {
    const go = (n: XNode): string => {
      if (isTextNode(n)) return stringValue(n);
      if (!isElement(n)) return '';
      if (n.localName === 'value-of')
        return run(fill(n.getAttribute('select') ?? '.'), n, base(item, vars))
          .map((i) => itemText(i, env.compat))
          .slice(0, env.compat ? 1 : undefined)
          .join(' ');
      if (n.localName === 'name') {
        const path = n.getAttribute('path');
        const of = path ? run(fill(path), n, base(item, vars))[0] : item;
        return of && isNode(of) ? of.nodeName : '';
      }
      return n.childNodes.map(go).join('');
    };
    return el.childNodes.map(go).join('').replace(/\s+/g, ' ').trim();
  };

  const nodes: XNode[] = [];
  const collect = (n: XNode) => {
    nodes.push(n);
    if (isElement(n)) for (const a of n.attributes) if (a.prefix !== 'xmlns' && a.name !== 'xmlns') nodes.push(a);
    n.childNodes.forEach(collect);
  };
  collect(read.doc);

  for (const k of root.childNodes.filter(isElement).filter((e) => e.localName === 'key' && e.namespaceURI === 'http://www.w3.org/1999/XSL/Transform')) {
    const [name, match, use] = ['name', 'match', 'use'].map((a) => k.getAttribute(a) ?? fail(k, `xsl:key needs "${a}".`));
    keys.set(name, { match: parsePattern(match, env), use: compiled(use, k) });
  }
  // Every test is read before anything runs, so mistakes show up at once.
  for (const p of patterns)
    for (const r of kids(p, 'rule'))
      for (const c of kids(r)) {
        const test = c.getAttribute('test');
        // Abstract patterns only make sense with their parameters filled in.
        if (test !== null && p.getAttribute('abstract') !== 'true') compiled(test, c);
      }

  let globals: Scope = lets(root, read.doc, null, (t) => t);
  if (chosen) globals = lets(chosen, read.doc, globals, (t) => t);

  for (const p of patterns) {
    if (p.getAttribute('abstract') === 'true') continue;
    if (active && !active.has(p.getAttribute('id'))) continue;
    const isA = p.getAttribute('is-a');
    const from = isA ? (abstract.get(isA) ?? fail(p, `There is no abstract pattern "${isA}".`)) : p;
    const params = new Map(kids(p, 'param').map((x) => [x.getAttribute('name') ?? '', x.getAttribute('value') ?? '']));
    for (const x of kids(from, 'param')) if (!params.has(x.getAttribute('name') ?? '')) params.set(x.getAttribute('name') ?? '', x.getAttribute('value') ?? '');
    const longest = [...params.keys()].sort((a, b) => b.length - a.length);
    const fill = (text: string) => longest.reduce((t, k) => t.replaceAll(new RegExp(`\\$${k}(?![\\w.-])`, 'g'), () => params.get(k) ?? ''), text);
    const patternName = kids(p, 'title').map(stringValue).join(' ').trim() || kids(from, 'title').map(stringValue).join(' ').trim() || p.getAttribute('name') || p.getAttribute('id') || '';
    const vars = lets(p, read.doc, from === p ? globals : lets(from, read.doc, globals, fill), fill);
    const rules = kids(from, 'rule')
      .filter((r) => r.getAttribute('abstract') !== 'true')
      .map((el) => {
        const context = fill(el.getAttribute('context') ?? fail(el, 'A rule needs a context.'));
        let match: Pattern[];
        try {
          match = parsePattern(context, env);
        } catch (error) {
          return fail(el, `The context "${context}" cannot be read: ${(error as Error).message}`);
        }
        return { el, context, match };
      });
    for (const n of nodes) {
      const rule = rules.find((r) => r.match.some((m) => m.test(n, base(n, vars))));
      if (!rule) continue;
      result.fired++;
      const place = read.at.get(n) ?? (n === read.doc ? { start: 0, end: 0 } : undefined);
      const check = (el: XElement, scope0: Scope, depth: number): void => {
        const scope = lets(el, n, scope0, fill);
        for (const c of kids(el)) {
          if (c.localName === 'extends') {
            const id = c.getAttribute('rule') ?? '';
            const to = byId.get(id) ?? fail(c, `There is no abstract rule "${id}".`);
            if (depth > 20) fail(c, `The rule "${id}" extends itself.`);
            check(to, scope, depth + 1);
            continue;
          }
          if (c.localName !== 'assert' && c.localName !== 'report') continue;
          const test = fill(c.getAttribute('test') ?? fail(c, 'A check needs a test.'));
          result.checks++;
          if (truth(run(test, c, base(n, scope))) !== (c.localName === 'report')) continue;
          result.findings.push({
            kind: c.localName,
            text: message(c, n, scope, fill) || `${c.localName === 'assert' ? 'Not so' : 'So'}: ${test}`,
            test,
            role: c.getAttribute('role') ?? rule.el.getAttribute('role') ?? '',
            id: c.getAttribute('id') ?? '',
            path: pathTo(n),
            start: place?.start,
            rule: rule.context,
            pattern: patternName,
            diagnostics: (c.getAttribute('diagnostics') ?? '')
              .split(/\s+/)
              .filter(Boolean)
              .map((id) => diagnostics.get(id))
              .filter((d): d is XElement => !!d)
              .map((d) => message(d, n, scope, fill)),
          });
        }
      };
      check(rule.el, vars, 0);
    }
  }
  result.findings.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  return result;
}
