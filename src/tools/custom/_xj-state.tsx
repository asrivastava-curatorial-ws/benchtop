/** The XML & JSON Studio's project: its files, what they mean to each other, and what is wrong in them. */

import type { Node as JsonNode } from 'jsonc-parser';
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { lineColumn, ToolError } from '../../lib/errors';
import { attrsOf, type ReadXml, readXml, type XElement } from '../../lib/xj/dom';
import { JobError, startJob } from '../../lib/xj/jobs';
import { type JSchema, JsonSchemas, looksLikeSchema, readJson } from '../../lib/xj/jschema';
import { type FileKind, isJsonKind, isXmlKind, kindOf, rootOfText } from '../../lib/xj/kinds';
import type { Problem as Found } from '../../lib/xj/libxml';
import { runSchematron } from '../../lib/xj/schematron';
import { findFile, Schema, type TextFile } from '../../lib/xj/xsd';
import { Stylesheet, XsltError } from '../../lib/xj/xslt/engine';
import { copyText } from '../../platform';
import { attempt, notify } from '../../ui/toast';

export interface StudioFile extends TextFile {
  id: string;
  /** The schema to check against: a file's id, "none", or nothing for the one it names itself. */
  schema?: string;
  /** For stylesheets, queries and rules: the document they run on. */
  source?: string;
  /** Made here and not changed by hand since: making it again may replace it. */
  made?: boolean;
}
export type View = 'text' | 'grid' | 'diagram' | 'make' | 'query' | 'run' | 'service' | 'map';
export interface Project {
  v: 1;
  files: StudioFile[];
  tabs: string[];
  active: string;
  views: Record<string, View>;
}
export const emptyProject = (): Project => ({ v: 1, files: [], tabs: [], active: '', views: {} });

let made = 0;
export const newId = () => `f${Date.now().toString(36)}${(made++).toString(36)}`;

export function validProject(stored: unknown): Project | null {
  const p = stored as Project;
  if (p?.v !== 1 || !Array.isArray(p.files)) return null;
  const files = p.files.filter((f) => typeof f?.id === 'string' && typeof f.name === 'string' && typeof f.text === 'string');
  const ids = new Set(files.map((f) => f.id));
  const tabs = (p.tabs ?? []).filter((t) => ids.has(t));
  return { v: 1, files, tabs, active: ids.has(p.active) ? p.active : (tabs[0] ?? ''), views: p.views ?? {} };
}

/* ------------------------------------------------------------- what a file holds -- */

export interface Mistake {
  message: string;
  line: number;
  column: number;
  offset: number;
}
export interface Parsed {
  kind: FileKind;
  read?: ReadXml;
  json?: { value: unknown; tree: JsonNode };
  mistake?: Mistake;
}
const parsedTexts = new Map<string, Parsed>();

const offsetOf = (text: string, line: number, column: number): number => {
  let at = 0;
  for (let i = 1; i < line; i++) {
    const next = text.indexOf('\n', at);
    if (next < 0) break;
    at = next + 1;
  }
  return Math.min(text.length, at + Math.max(0, column - 1));
};

/** Reads a file once per text. */
export function parsed(f: TextFile): Parsed {
  const key = `${f.name}\u0000${f.text}`;
  let p = parsedTexts.get(key);
  if (!p) {
    p = { kind: kindOf(f.name, f.text) };
    try {
      if (isXmlKind(p.kind)) p.read = readXml(f.text);
      else if (isJsonKind(p.kind)) p.json = readJson(f.text, f.name);
    } catch (error) {
      const at = error instanceof ToolError ? error : undefined;
      const line = at?.line ?? 1;
      const column = at?.column ?? 1;
      p.mistake = {
        message: (error as Error).message.replace(/ \(line \d+, column \d+\)\.?$/, '.').replace(/ at line \d+, column \d+\.?$/, '.'),
        line,
        column,
        offset: offsetOf(f.text, line, column),
      };
    }
    parsedTexts.set(key, p);
    if (parsedTexts.size > 40) parsedTexts.delete(parsedTexts.keys().next().value as string);
  }
  return p;
}
export const kindIn = (f: TextFile): FileKind => parsed(f).kind;

/* --------------------------------------------------------------- schemas in use -- */

export interface Against {
  file: StudioFile | null;
  kind: 'none' | 'xsd' | 'dtd' | 'rng' | 'json-schema';
  /** How it was found, in words. */
  how: string;
}

export function schemaFor(p: Project, f: StudioFile): Against {
  const none: Against = { file: null, kind: 'none', how: '' };
  if (f.schema === 'none') return none;
  const as = (file: StudioFile, how: string): Against => {
    const k = kindIn(file);
    return k === 'xsd' || k === 'dtd' || k === 'rng' || k === 'json-schema' ? { file, kind: k, how } : none;
  };
  const chosen = f.schema && p.files.find((x) => x.id === f.schema);
  if (chosen) return as(chosen, 'chosen');
  const own = parsed(f);
  const others = p.files.filter((x) => x.id !== f.id);
  if (own.kind === 'json') {
    const named = own.json && typeof own.json.value === 'object' && own.json.value ? (own.json.value as Record<string, unknown>).$schema : undefined;
    const found = typeof named === 'string' ? (findFile(others, named) as StudioFile | undefined) : undefined;
    if (found) return as(found, 'named in the file');
    const base = f.name.replace(/\.json$/i, '').toLowerCase();
    const beside = others.find((x) => x.name.toLowerCase() === `${base}.schema.json`);
    return beside ? as(beside, 'by its name') : none;
  }
  if (own.kind !== 'xml') return none;
  // The text is looked at, not the document, so this also works while it is being written.
  const root = rootOfText(f.text);
  if (!root) return none;
  const head = f.text.slice(0, 50_000);
  const xsi = [...root.attributes].find(([k, v]) => k.startsWith('xmlns:') && v === 'http://www.w3.org/2001/XMLSchema-instance')?.[0].slice(6);
  const locations = (root.attributes.get(`${xsi}:schemaLocation`) ?? '')
    .trim()
    .split(/\s+/)
    .filter((_, i) => i % 2 === 1);
  const plain = root.attributes.get(`${xsi}:noNamespaceSchemaLocation`);
  for (const href of [...(plain ? [plain] : []), ...locations]) {
    const found = findFile(others, href) as StudioFile | undefined;
    if (found) return as(found, 'named in the file');
  }
  const model = /<\?xml-model[^>]*href\s*=\s*["']([^"']+)/.exec(head)?.[1];
  const byModel = model ? (findFile(others, model) as StudioFile | undefined) : undefined;
  if (byModel && kindIn(byModel) !== 'schematron') return as(byModel, 'named in the file');
  const system = /<!DOCTYPE\s+[^\s[>]+\s+(?:PUBLIC\s+(?:"[^"]*"|'[^']*')|SYSTEM)\s+["']([^"']+)/.exec(head)?.[1];
  const byDoctype = system ? (findFile(others, system) as StudioFile | undefined) : undefined;
  if (byDoctype) return as(byDoctype, 'named in the file');
  if (/<!DOCTYPE[^>[]*\[/.test(head) && /<!ELEMENT/.test(f.text.slice(0, 200_000))) return { file: null, kind: 'dtd', how: 'its own DTD' };
  // A schema here whose namespace and element fit.
  for (const x of others) {
    const s = parsed(x);
    if (s.kind !== 'xsd' || !s.read) continue;
    const top = s.read.doc.documentElement as XElement;
    if ((top.getAttribute('targetNamespace') ?? '') !== root.ns) continue;
    if (top.childNodes.some((n) => n.nodeType === 1 && (n as XElement).localName === 'element' && (n as XElement).getAttribute('name') === root.name)) return as(x, 'it fits');
  }
  return none;
}

const models = new Map<string, Schema | Error>();
/** The model of an XSD, with the files it includes. */
export function xsdModel(p: Project, f: StudioFile): Schema {
  const files = p.files.filter((x) => kindIn(x) === 'xsd');
  const key = `${f.name}\u0000${files.map((x) => `${x.name}\u0001${x.text}`).join('\u0002')}`;
  let m = models.get(key);
  if (!m) {
    try {
      m = new Schema(files, f.name);
    } catch (error) {
      m = error as Error;
    }
    models.set(key, m);
    if (models.size > 12) models.delete(models.keys().next().value as string);
  }
  if (m instanceof Schema) return m;
  throw m;
}
const jsonModels = new Map<string, JsonSchemas | Error>();
export function jsonModel(p: Project, f: StudioFile): JsonSchemas {
  const files = p.files.filter((x) => isJsonKind(kindIn(x)));
  const key = `${f.name}\u0000${files.map((x) => `${x.name}\u0001${x.text}`).join('\u0002')}`;
  let m = jsonModels.get(key);
  if (!m) {
    try {
      m = new JsonSchemas(files, f.name);
    } catch (error) {
      m = error as Error;
    }
    jsonModels.set(key, m);
    if (jsonModels.size > 12) jsonModels.delete(jsonModels.keys().next().value as string);
  }
  if (m instanceof JsonSchemas) return m;
  throw m;
}
export function modelsFor(p: Project, f: StudioFile): { xsd: Schema | null; json: JSchema | null } {
  const a = schemaFor(p, f);
  try {
    if (a.kind === 'xsd' && a.file) return { xsd: xsdModel(p, a.file), json: null };
    if (a.kind === 'json-schema' && a.file) return { xsd: null, json: jsonModel(p, a.file).root };
  } catch {
    // The schema's own problems are shown in the schema.
  }
  return { xsd: null, json: null };
}

/* ------------------------------------------------------------------- what is wrong -- */

export interface Problem {
  message: string;
  level: 'error' | 'warning' | 'info';
  /** The file it is in, when that is another one. */
  file: string;
  line: number;
  column: number;
  offset: number;
}
export interface Checked {
  problems: Problem[];
  /** What was checked, in words: "It fits order.xsd." */
  said: string;
  busy: boolean;
}

const at = (f: TextFile, offset: number): Pick<Problem, 'line' | 'column' | 'offset'> => ({ ...lineColumn(f.text, offset), offset });

function ofLib(p: Project, f: StudioFile, list: readonly Found[]): Problem[] {
  return list.map((x) => {
    const file = p.files.find((o) => o.name === x.file || o.name.split('/').pop() === x.file) ?? f;
    // libxml2 points past the start tag; the line is what counts.
    const start = offsetOf(file.text, Math.max(1, x.line), 1);
    const own = file.text.slice(start, file.text.indexOf('\n', start) < 0 ? undefined : file.text.indexOf('\n', start));
    const lead = own.length - own.trimStart().length;
    return { message: x.message, level: x.level, file: file.name, line: Math.max(1, x.line), column: lead + 1, offset: start + lead };
  });
}

/** Checks a file, whatever kind it is. */
export async function checkFile(p: Project, f: StudioFile): Promise<Omit<Checked, 'busy'>> {
  const own = parsed(f);
  if (own.mistake) return { problems: [{ ...own.mistake, level: 'error', file: f.name }], said: '' };
  const files: TextFile[] = p.files.map(({ name, text }) => ({ name, text }));
  const fine = (what: string) => ({ problems: [], said: what });
  switch (own.kind) {
    case 'xml':
    case 'wsdl':
    case 'rng': {
      const a = schemaFor(p, f);
      const kind = a.kind === 'json-schema' ? 'none' : a.kind;
      const r = await startJob({ task: 'check', file: { name: f.name, text: f.text }, kind, schema: a.file?.name, files });
      const problems = ofLib(p, f, r.problems);
      if (r.schemaBroken) return { problems: problems.map((x) => ({ ...x, message: `The schema cannot be used: ${x.message}` })), said: '' };
      return { problems, said: problems.length ? '' : a.file ? `It fits ${a.file.name}.` : kind === 'dtd' ? 'It fits its own DTD.' : 'It is well-formed.' };
    }
    case 'xsd': {
      const problems: Problem[] = [];
      try {
        const m = xsdModel(p, f);
        for (const e of m.topElements()) e.type();
        for (const el of m.list('type')) m.typeOf(el);
        for (const x of m.problems) {
          const file = p.files.find((o) => o.name === x.file) ?? f;
          problems.push({ message: x.message, level: 'warning', file: file.name, ...at(file, x.offset ?? 0) });
        }
      } catch (error) {
        problems.push({ message: (error as Error).message, level: 'error', file: f.name, line: 1, column: 1, offset: 0 });
      }
      const r = await startJob({ task: 'check', file: { name: 'nothing.xml', text: '<nothing-here/>' }, kind: 'xsd', schema: f.name, files });
      const lib = r.schemaBroken ? ofLib(p, f, r.problems) : [];
      const newer = /<(?:[\w.-]+:)?(assert|alternative|openContent|override|defaultOpenContent)\b/.exec(f.text);
      if (newer) problems.push({ message: `xs:${newer[1]} is from XSD 1.1, which is not checked here.`, level: 'info', file: f.name, ...at(f, newer.index) });
      const all = [...lib, ...problems.filter((x) => !lib.some((l) => l.line === x.line))];
      return { problems: all, said: all.some((x) => x.level === 'error') ? '' : 'The schema can be used.' };
    }
    case 'xslt': {
      const problems = stylesheetProblems(p, f);
      return { problems, said: problems.some((x) => x.level === 'error') ? '' : 'The stylesheet can be used.' };
    }
    case 'schematron': {
      try {
        runSchematron(f.text, readXml('<nothing-here/>'));
        return fine('The rules can be used.');
      } catch (error) {
        const line = error instanceof ToolError ? (error.line ?? 1) : 1;
        return { problems: [{ message: (error as Error).message.replace(/ \(schema, line \d+\)$/, ''), level: 'error', file: f.name, line, column: 1, offset: offsetOf(f.text, line, 1) }], said: '' };
      }
    }
    case 'json':
    case 'json-schema':
      return checkJson(p, f, own);
    default:
      return fine('');
  }
}

function stylesheetProblems(p: Project, f: StudioFile): Problem[] {
  const place = (file: string, offset: number | undefined) => {
    const own = p.files.find((o) => o.name === file) ?? f;
    return { file: own.name, ...at(own, offset ?? 0) };
  };
  try {
    const sheet = new Stylesheet(f.text, f.name, (href) => {
      const found = findFile(p.files, href);
      if (!found) throw new ToolError(`"${href}" is not among the files here.`);
      return { text: found.text, file: found.name };
    });
    return [
      ...sheet.warnings.map((w) => ({ message: w.text, level: 'warning' as const, ...place(w.file, w.offset) })),
      ...sheet
        .checkExpressions()
        .map((e) => ({ message: e.message, level: e.code === 'XPST0017' && /function [\w.-]+:/.test(e.message) ? ('warning' as const) : ('error' as const), ...place(e.file, e.offset) })),
    ];
  } catch (error) {
    if (error instanceof XsltError) return [{ message: error.message, level: 'error', ...place(error.file, error.offset) }];
    return [{ message: (error as Error).message, level: 'error', file: f.name, line: 1, column: 1, offset: 0 }];
  }
}

async function checkJson(p: Project, f: StudioFile, own: Parsed): Promise<Omit<Checked, 'busy'>> {
  const { findNodeAtLocation } = await import('jsonc-parser');
  if (!own.json) return { problems: [], said: '' };
  const { value, tree } = own.json;
  const doubles: Problem[] = [];
  const walk = (n: JsonNode) => {
    if (n.type === 'object') {
      const seen = new Set<string>();
      for (const c of n.children ?? []) {
        const key = c.children?.[0];
        if (!key) continue;
        if (seen.has(String(key.value))) doubles.push({ message: `"${key.value}" is there twice; most programs keep only the last.`, level: 'warning', file: f.name, ...at(f, key.offset) });
        seen.add(String(key.value));
      }
    }
    n.children?.forEach(walk);
  };
  walk(tree);
  const isSchema = own.kind === 'json-schema';
  const a = isSchema ? null : schemaFor(p, f);
  if (isSchema) {
    const set = jsonModel(p, f);
    const problems = [...doubles];
    const visit = (raw: unknown, path: (string | number)[], depth: number) => {
      if (typeof raw !== 'object' || raw === null || depth > 200) return;
      const place = () => at(f, findNodeAtLocation(tree, path)?.offset ?? 0);
      const o = raw as Record<string, unknown>;
      const inEnum = ['enum', 'const', 'default', 'examples'].includes(String(path[path.length - 1]));
      if (inEnum) return;
      if (typeof o.$ref === 'string' && !set.follow(o.$ref, set.at(f.name, path))) problems.push({ message: `"${o.$ref}" leads nowhere.`, level: 'error', file: f.name, ...place() });
      if (typeof o.pattern === 'string' && path[path.length - 1] !== 'properties') {
        try {
          new RegExp(o.pattern, 'u');
        } catch (error) {
          problems.push({ message: `The pattern cannot be read: ${(error as Error).message.replace(/^.*: /, '')}`, level: 'error', file: f.name, ...place() });
        }
      }
      const types = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'];
      if (path[path.length - 1] !== 'properties')
        for (const t of Array.isArray(o.type) ? o.type : o.type !== undefined ? [o.type] : [])
          if (typeof t !== 'object' && !types.includes(String(t))) problems.push({ message: `There is no type "${t}".`, level: 'error', file: f.name, ...place() });
      if (Array.isArray(o.required) && typeof o.properties === 'object' && o.properties && o.additionalProperties === false)
        for (const r of o.required)
          if (!Object.hasOwn(o.properties, String(r)) && !o.patternProperties)
            problems.push({ message: `"${r}" has to be there but may not be: it is not among the properties.`, level: 'warning', file: f.name, ...place() });
      for (const [k, v] of Object.entries(o)) visit(v, [...path, Array.isArray(raw) ? Number(k) : k], depth + 1);
    };
    visit(value, [], 0);
    return { problems, said: problems.some((x) => x.level === 'error') ? '' : 'The schema can be used.' };
  }
  if (!a?.file) return { problems: doubles, said: doubles.length ? '' : 'It is JSON.' };
  const schemaText = parsed(a.file);
  if (!schemaText.json)
    return {
      problems: [
        {
          message: `The schema cannot be used: ${schemaText.mistake?.message ?? ''}`,
          level: 'error',
          file: a.file.name,
          line: schemaText.mistake?.line ?? 1,
          column: 1,
          offset: schemaText.mistake?.offset ?? 0,
        },
      ],
      said: '',
    };
  const { validateJson } = await import('../../lib/xj/json-check');
  const wrong = validateJson(value, a.file, p.files);
  const problems = [
    ...doubles,
    ...wrong.map((w) => {
      const node = findNodeAtLocation(tree, w.path);
      const key = w.onName && node?.parent?.type === 'property' ? node.parent.children?.[0] : undefined;
      return { message: w.message, level: 'error' as const, file: f.name, ...at(f, (key ?? node ?? tree).offset) };
    }),
  ];
  return { problems, said: problems.length ? '' : `It fits ${a.file.name}.` };
}

/** Problems of the file on screen, looked for again a moment after each change. */
export function useProblems(p: Project, f: StudioFile | null): Checked {
  const [state, setState] = useState<Checked>({ problems: [], said: '', busy: false });
  const turn = useRef(0);
  useEffect(() => {
    if (!f) return;
    const mine = ++turn.current;
    setState((s) => (s.busy ? s : { ...s, busy: true }));
    const timer = setTimeout(
      () => {
        checkFile(p, f)
          .catch(
            (error): Omit<Checked, 'busy'> => ({
              problems:
                error instanceof Error && error.name === 'AbortError'
                  ? []
                  : [{ message: (error as Error).message, level: 'error', file: f.name, line: 1, column: 1, offset: error instanceof JobError ? (error.offset ?? 0) : 0 }],
              said: '',
            }),
          )
          .then((r) => {
            if (mine === turn.current) setState({ ...r, busy: false });
          });
      },
      f.text.length > 500_000 ? 900 : 350,
    );
    return () => clearTimeout(timer);
  }, [p.files, f?.id, f?.text, f?.schema]);
  return state;
}

/* ------------------------------------------------------------- what the parts share -- */

export interface Jump {
  id: string;
  offset: number;
  n: number;
}
export interface StudioApi {
  project: Project;
  file: StudioFile;
  kind: FileKind;
  checked: Checked;
  jump: Jump | null;
  edit: (id: string, text: string) => void;
  /** Adds a file, or replaces one that was made before under the same name. */
  add: (name: string, text: string, options?: { open?: boolean; view?: View; replace?: boolean; source?: string }) => string;
  open: (id: string, view?: View) => void;
  set: (id: string, patch: Partial<StudioFile>) => void;
  goTo: (name: string, offset: number) => void;
}

/** Copies, and says so. */
export const copyOut = (text: string, said = 'Copied.') =>
  attempt(async () => {
    await copyText(text);
    notify(said);
  });

export function Empty({ children }: { children: ComponentChildren }) {
  return <div class="xj-empty">{children}</div>;
}

/** What to show in place of a view when the file cannot be read. */
export function Broken({ api }: { api: StudioApi }) {
  const { mistake } = parsed(api.file);
  if (!mistake) return null;
  return (
    <Empty>
      <p>
        <strong>{api.file.name} has a mistake in it.</strong>
      </p>
      <p>
        {mistake.message} (line {mistake.line}, column {mistake.column})
      </p>
      <button type="button" class="button" onClick={() => api.goTo(api.file.name, mistake.offset)}>
        Go there
      </button>
    </Empty>
  );
}

export const useParsed = (f: StudioFile): Parsed => useMemo(() => parsed(f), [f.name, f.text]);
export const attributeText = (el: XElement): string =>
  attrsOf(el)
    .map((a) => `${a.name}="${a.value}"`)
    .join(' ');
export { looksLikeSchema };
