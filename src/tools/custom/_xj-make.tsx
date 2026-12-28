/** Making one thing from another: samples, schemas, conversions, code, documentation and comparisons. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { parseJson } from '../../lib/json';
import { describeChanges, diffJson } from '../../lib/json-diff';
import { LANGUAGES, modelOfJson, modelOfXsd } from '../../lib/xj/codegen';
import { JSON_XML, jsonMlToXml, jsonSchemaToXsd, jsonToXml, tablesIn, XML_JSON, xmlTable, xmlToJson, xsdToJsonSchema } from '../../lib/xj/convert';
import { parseCsv, writeCsv } from '../../lib/xj/csv';
import { diffReport, diffXml, XML_DIFF } from '../../lib/xj/diff';
import { documentJsonSchema, documentXsd } from '../../lib/xj/docs';
import { readXml } from '../../lib/xj/dom';
import { packed, pretty } from '../../lib/xj/edit';
import { inferJsonSchema, inferXsd } from '../../lib/xj/infer';
import { startJob } from '../../lib/xj/jobs';
import { formatJson } from '../../lib/xj/json-edit';
import { type FileKind, isXmlKind } from '../../lib/xj/kinds';
import { SAMPLE_OPTIONS, sampleJson, sampleXml } from '../../lib/xj/samples';
import { saveFile } from '../../platform';
import { CodeEditor } from '../../ui/CodeEditor';
import { attempt } from '../../ui/toast';
import type { Lang } from '../types';
import { PreviewFrame, Segmented } from './_shared';
import { Broken, copyOut, jsonModel, kindIn, modelsFor, type Project, type StudioApi, useParsed, xsdModel } from './_xj-state';

interface Made {
  text: string;
  name: string;
  language: Lang;
  page?: boolean;
  note?: string;
  /** More files that belong to it. */
  more?: { name: string; text: string }[];
}
type Task = 'sample' | 'schema' | 'json' | 'xml' | 'table' | 'jsonschema' | 'xsd' | 'code' | 'docs' | 'compare' | 'tidy' | 'canonical';

const NAMES: Record<Task, string> = {
  sample: 'Sample document',
  schema: 'Schema from this',
  json: 'As JSON',
  xml: 'As XML',
  table: 'As a table (CSV)',
  jsonschema: 'As JSON Schema',
  xsd: 'As XML Schema',
  code: 'Classes in code',
  docs: 'Documentation',
  compare: 'Compare with…',
  tidy: 'Tidy or pack',
  canonical: 'Canonical form',
};

export function tasksFor(kind: FileKind): Task[] {
  if (kind === 'xsd') return ['sample', 'code', 'docs', 'jsonschema', 'compare', 'tidy'];
  if (kind === 'json-schema') return ['sample', 'code', 'docs', 'xsd', 'compare', 'tidy'];
  if (kind === 'json') return ['schema', 'xml', 'table', 'code', 'compare', 'tidy'];
  if (kind === 'xml') return ['schema', 'json', 'table', 'compare', 'tidy', 'canonical'];
  if (kind === 'csv') return ['json', 'xml'];
  return ['compare', 'tidy'];
}

const base = (name: string) => name.replace(/(\.schema)?\.[a-z0-9]+$/i, '');

export function MakeView({ api }: { api: StudioApi }) {
  const tasks = tasksFor(api.kind);
  const [chosen, setTask] = useState<Task>(tasks[0]);
  const task = tasks.includes(chosen) ? chosen : tasks[0];
  const [o, setO] = useState({
    root: '',
    requiredOnly: false,
    repeat: 2,
    choice: 'first' as 'first' | 'varied',
    seed: 1,
    style: 'plain' as 'plain' | 'parker' | 'badgerfish' | 'jsonml',
    typed: true,
    strip: false,
    prefix: '@',
    rootName: 'root',
    wrap: false,
    xsdStyle: 'named' as 'named' | 'nested',
    enums: true,
    draft: '2020-12' as '2020-12' | '2019-09' | '7' | '4',
    closed: false,
    language: 'typescript',
    pack: 'shop',
    other: '',
    ignoreOrder: false,
    ignoreSpace: true,
    ignoreComments: true,
    table: '',
    indent: 2,
    also: [] as string[],
    comments: false,
  });
  const set = (patch: Partial<typeof o>) => setO({ ...o, ...patch });
  const p = useParsed(api.file);
  const [canonical, setCanonical] = useState<Made | { error: string } | null>(null);
  const made = useMemo((): Made | { error: string } | null => {
    if (p.mistake || task === 'canonical') return null;
    try {
      return make(api.project, api, task, o);
    } catch (error) {
      return { error: (error as Error).message };
    }
  }, [api.project.files, api.file.id, task, o]);
  useEffect(() => {
    if (task !== 'canonical' || p.mistake) return;
    let live = true;
    startJob({ task: 'canonical', text: api.file.text, comments: o.comments })
      .then(
        (text) => live && setCanonical({ text, name: `${base(api.file.name)}.c14n.xml`, language: 'xml', note: 'Canonical XML 1.0: attributes in order, no declaration, empty elements written out.' }),
      )
      .catch((error: Error) => live && setCanonical({ error: error.message }));
    return () => {
      live = false;
    };
  }, [task, api.file.text, o.comments]);
  const result = task === 'canonical' ? canonical : made;
  const others = api.project.files.filter((f) => f.id !== api.file.id && (isXmlKind(api.kind) ? isXmlKind(kindIn(f)) : !isXmlKind(kindIn(f)) && kindIn(f) !== 'text'));
  const done = result && !('error' in result) ? result : null;
  const check = (key: 'requiredOnly' | 'typed' | 'strip' | 'wrap' | 'enums' | 'closed' | 'ignoreOrder' | 'ignoreSpace' | 'ignoreComments' | 'comments', label: string) => (
    <label class="xj-check">
      <input type="checkbox" checked={o[key]} onChange={(e) => set({ [key]: e.currentTarget.checked })} /> {label}
    </label>
  );
  const keep = () => {
    if (!done) return;
    for (const f of done.more ?? []) api.add(f.name, f.text, { open: false, replace: true });
    api.add(done.name, done.text, { open: true, replace: true });
  };
  return (
    <div class="xj-make">
      <aside class="xj-options" aria-label="What to make">
        <div class="xj-tasks" role="radiogroup" aria-label="What to make">
          {tasks.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={t === task} class={t === task ? 'is-active' : ''} onClick={() => setTask(t)}>
              {NAMES[t]}
            </button>
          ))}
        </div>
        {(task === 'sample' || task === 'code' || task === 'jsonschema') && api.kind === 'xsd' && !p.mistake && <RootChoice api={api} value={o.root} onChange={(root) => set({ root })} />}
        {task === 'sample' && (
          <>
            {check('requiredOnly', 'Only what has to be there')}
            <label class="xj-prop">
              How many of what may repeat
              <input class="input" type="number" min={1} max={50} value={o.repeat} onChange={(e) => set({ repeat: Math.min(50, Math.max(1, Number(e.currentTarget.value) || 1)) })} />
            </label>
            <label class="xj-prop">
              Where there is a choice
              <select class="input" value={o.choice} onChange={(e) => set({ choice: e.currentTarget.value as 'first' })}>
                <option value="first">take the first</option>
                <option value="varied">take turns</option>
              </select>
            </label>
            <button type="button" class="button" onClick={() => set({ seed: o.seed + 1 })}>
              Other values
            </button>
          </>
        )}
        {task === 'schema' && api.kind === 'xml' && (
          <>
            <label class="xj-prop">
              Types
              <select class="input" value={o.xsdStyle} onChange={(e) => set({ xsdStyle: e.currentTarget.value as 'named' })}>
                <option value="named">with names of their own</option>
                <option value="nested">inside their elements</option>
              </select>
            </label>
            {check('enums', 'Lists of values that repeat')}
            <More api={api} kind="xml" chosen={o.also} set={(also) => set({ also })} />
          </>
        )}
        {task === 'schema' && api.kind === 'json' && (
          <>
            <label class="xj-prop">
              Draft
              <select class="input" value={o.draft} onChange={(e) => set({ draft: e.currentTarget.value as '7' })}>
                {['2020-12', '2019-09', '7', '4'].map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            {check('enums', 'Lists of values that repeat')}
            {check('closed', 'No other properties')}
            <More api={api} kind="json" chosen={o.also} set={(also) => set({ also })} />
          </>
        )}
        {task === 'json' && api.kind === 'xml' && (
          <>
            <label class="xj-prop">
              Written as
              <select class="input" value={o.style} onChange={(e) => set({ style: e.currentTarget.value as 'plain' })}>
                <option value="plain">plain: "@id", "#text"</option>
                <option value="parker">values only (Parker)</option>
                <option value="badgerfish">BadgerFish: "@id", "$"</option>
                <option value="jsonml">JsonML: nothing lost</option>
              </select>
            </label>
            {o.style !== 'jsonml' && check('typed', 'Numbers and true/false as such')}
            {o.style !== 'jsonml' && check('strip', 'Names without prefixes')}
            {o.style === 'plain' && (
              <label class="xj-prop">
                Before attribute names
                <input class="input input-mono" type="text" maxLength={4} value={o.prefix} onInput={(e) => set({ prefix: e.currentTarget.value })} />
              </label>
            )}
          </>
        )}
        {task === 'xml' && (
          <>
            <label class="xj-prop">
              Root element
              <input class="input input-mono" type="text" value={o.rootName} onInput={(e) => set({ rootName: e.currentTarget.value })} />
            </label>
            {check('wrap', 'An element around every list')}
          </>
        )}
        {task === 'table' && api.kind === 'xml' && p.read && (
          <label class="xj-prop">
            One row for each
            <select class="input" value={o.table} onChange={(e) => set({ table: e.currentTarget.value })}>
              {tablesIn(p.read).map((t) => (
                <option key={t.path} value={t.path}>
                  {t.path} ({t.rows})
                </option>
              ))}
            </select>
          </label>
        )}
        {task === 'code' && (
          <>
            <label class="xj-prop">
              Language
              <select class="input" value={o.language} onChange={(e) => set({ language: e.currentTarget.value })}>
                {LANGUAGES.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            {['java', 'csharp', 'go', 'kotlin'].includes(o.language) && (
              <label class="xj-prop">
                Package or namespace
                <input class="input input-mono" type="text" value={o.pack} onInput={(e) => set({ pack: e.currentTarget.value.replace(/[^\w.]/g, '') })} />
              </label>
            )}
          </>
        )}
        {task === 'compare' && (
          <>
            <label class="xj-prop">
              With
              <select class="input" value={o.other} onChange={(e) => set({ other: e.currentTarget.value })}>
                <option value="">Choose a file</option>
                {others.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            {check('ignoreOrder', 'Order does not matter')}
            {isXmlKind(api.kind) && check('ignoreSpace', 'Spaces do not matter')}
            {isXmlKind(api.kind) && check('ignoreComments', 'Comments do not matter')}
          </>
        )}
        {task === 'tidy' && (
          <div class="xj-prop">
            Indent
            <Segmented
              label="Indent"
              value={String(o.indent)}
              choices={[
                { value: '2', label: '2' },
                { value: '4', label: '4' },
                { value: '0', label: 'packed' },
              ]}
              onChange={(v) => set({ indent: Number(v) })}
            />
          </div>
        )}
        {task === 'canonical' && check('comments', 'Keep comments')}
      </aside>
      <div class="xj-result">
        {p.mistake ? (
          <Broken api={api} />
        ) : result && 'error' in result ? (
          <p class="tool-note is-error">{result.error}</p>
        ) : done ? (
          <>
            <div class="xj-bar">
              <strong class="xj-madename">{done.name}</strong>
              <span class="xj-gap" />
              {task === 'tidy' ? (
                <button type="button" class="button button-small button-primary" onClick={() => api.edit(api.file.id, done.text)}>
                  Put it in the file
                </button>
              ) : (
                !done.page && (
                  <button type="button" class="button button-small button-primary" onClick={keep}>
                    Keep in the project
                  </button>
                )
              )}
              <button type="button" class="button button-small" onClick={() => copyOut(done.text)}>
                Copy
              </button>
              <button
                type="button"
                class={`button button-small${done.page ? ' button-primary' : ''}`}
                onClick={() => attempt(async () => void (await saveFile(done.name, done.text, done.page ? 'text/html' : 'text/plain')))}
              >
                Save
              </button>
            </div>
            {done.note && <p class="is-muted xj-note">{done.note}</p>}
            {done.more?.map((f) => (
              <p key={f.name} class="is-muted xj-note">
                It needs {f.name} too; Keep in the project keeps both.
              </p>
            ))}
            {done.page ? (
              <PreviewFrame html={done.text} title="Documentation" testId="xj-page" />
            ) : (
              <CodeEditor value={done.text} language={done.language} readOnly label={done.name} testId="xj-made" />
            )}
          </>
        ) : (
          <p class="is-muted">{task === 'compare' ? 'Choose a file to compare with. Add one on the left if it is not here yet.' : 'Working…'}</p>
        )}
      </div>
    </div>
  );
}

function RootChoice({ api, value, onChange }: { api: StudioApi; value: string; onChange: (v: string) => void }) {
  let names: string[] = [];
  try {
    names = xsdModel(api.project, api.file)
      .topElements()
      .filter((e) => !e.abstract)
      .map((e) => e.name);
  } catch {
    // The problem list says why.
  }
  return (
    <label class="xj-prop">
      For the element
      <select class="input" value={value || names[0]} onChange={(e) => onChange(e.currentTarget.value)}>
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Other files that have to fit the same schema. */
function More({ api, kind, chosen, set }: { api: StudioApi; kind: FileKind; chosen: string[]; set: (ids: string[]) => void }) {
  const files = api.project.files.filter((f) => f.id !== api.file.id && kindIn(f) === kind);
  if (!files.length) return null;
  return (
    <fieldset class="xj-more-files">
      <legend>These have to fit too</legend>
      {files.map((f) => (
        <label key={f.id} class="xj-check">
          <input type="checkbox" checked={chosen.includes(f.id)} onChange={(e) => set(e.currentTarget.checked ? [...chosen, f.id] : chosen.filter((x) => x !== f.id))} /> {f.name}
        </label>
      ))}
    </fieldset>
  );
}

function make(
  p: Project,
  api: StudioApi,
  task: Task,
  o: {
    root: string;
    requiredOnly: boolean;
    repeat: number;
    choice: 'first' | 'varied';
    seed: number;
    style: 'plain' | 'parker' | 'badgerfish' | 'jsonml';
    typed: boolean;
    strip: boolean;
    prefix: string;
    rootName: string;
    wrap: boolean;
    xsdStyle: 'named' | 'nested';
    enums: boolean;
    draft: '2020-12' | '2019-09' | '7' | '4';
    closed: boolean;
    language: string;
    pack: string;
    other: string;
    ignoreOrder: boolean;
    ignoreSpace: boolean;
    ignoreComments: boolean;
    table: string;
    indent: number;
    also: string[];
  },
): Made | null {
  const { file, kind } = api;
  const name = base(file.name);
  const rootOf = () => {
    const s = xsdModel(p, file);
    const all = s.topElements().filter((e) => !e.abstract);
    const root = all.find((e) => e.name === o.root) ?? all[0];
    if (!root) throw new Error('This schema declares no element at its top level.');
    return { s, root };
  };
  const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
  switch (task) {
    case 'sample': {
      const options = { ...SAMPLE_OPTIONS, requiredOnly: o.requiredOnly, repeat: o.repeat, choice: o.choice, seed: o.seed };
      if (kind === 'xsd') {
        const { s, root } = rootOf();
        return { text: sampleXml(s, root, options), name: `${name}-sample.xml`, language: 'xml' };
      }
      return { text: json(sampleJson(jsonModel(p, file).root, options)), name: `${name}-sample.json`, language: 'json' };
    }
    case 'schema': {
      const samples = [file, ...p.files.filter((f) => o.also.includes(f.id))];
      if (kind === 'json')
        return {
          text: json(
            inferJsonSchema(
              samples.map((f) => parseJson(f.text)),
              { draft: o.draft, formats: true, enumerations: o.enums, closed: o.closed, title: name },
            ),
          ),
          name: `${name}.schema.json`,
          language: 'json',
        };
      const made = inferXsd(
        samples.map((f) => f.text),
        { enumerations: o.enums, style: o.xsdStyle },
      );
      const rename = new Map(made.map((f, i) => [f.name, i === 0 ? `${name}.xsd` : f.name]));
      const text = (t: string) => [...rename].reduce((x, [from, to]) => x.replaceAll(`schemaLocation="${from}"`, `schemaLocation="${to}"`), t);
      return { text: text(made[0].text), name: `${name}.xsd`, language: 'xml', more: made.slice(1).map((f) => ({ name: f.name, text: text(f.text) })) };
    }
    case 'json': {
      if (kind === 'csv') {
        const [header = [], ...rows] = parseCsv(file.text);
        return { text: json(rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])))), name: `${name}.json`, language: 'json' };
      }
      const { xsd } = modelsFor(p, file);
      const value = xmlToJson(readXml(file.text), { ...XML_JSON, style: o.style, typed: o.typed, stripPrefixes: o.strip, attributePrefix: o.prefix, ...(o.typed && xsd ? { schema: xsd } : {}) });
      return { text: json(value), name: `${name}.json`, language: 'json', note: o.typed && xsd && o.style === 'plain' ? 'Lists and types follow the schema.' : undefined };
    }
    case 'xml': {
      if (kind === 'csv') {
        const [header = [], ...rows] = parseCsv(file.text);
        return { text: jsonToXml({ [o.rootName || 'rows']: { row: rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? '']))) } }), name: `${name}.xml`, language: 'xml' };
      }
      const value = parseJson(file.text);
      if (Array.isArray(value) && typeof value[0] === 'string') return { text: jsonMlToXml(value), name: `${name}.xml`, language: 'xml', note: 'Read as JsonML.' };
      return { text: jsonToXml(value, { ...JSON_XML, root: o.rootName || 'root', wrap: o.wrap }), name: `${name}.xml`, language: 'xml' };
    }
    case 'table': {
      if (kind === 'json') {
        const value = parseJson(file.text);
        const list = Array.isArray(value) ? value : (Object.values((value ?? {}) as object).find(Array.isArray) as unknown[] | undefined);
        if (!list?.length) throw new Error('There is no list in this file to make rows of.');
        const flat = (v: unknown, at: string, into: Record<string, string>) => {
          if (typeof v === 'object' && v !== null && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) flat(x, at ? `${at}.${k}` : k, into);
          else into[at || 'value'] = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
          return into;
        };
        const rows = list.map((x) => flat(x, '', {}));
        const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
        return { text: writeCsv([columns, ...rows.map((r) => columns.map((c) => r[c] ?? ''))]), name: `${name}.csv`, language: 'text' };
      }
      const read = readXml(file.text);
      const tables = tablesIn(read);
      if (!tables.length) throw new Error('Nothing in this file repeats, so there are no rows to make.');
      const t = xmlTable(read, tables.some((x) => x.path === o.table) ? o.table : tables[0].path);
      return { text: writeCsv([t.columns, ...t.rows]), name: `${name}.csv`, language: 'text' };
    }
    case 'jsonschema': {
      const { s, root } = rootOf();
      return { text: json(xsdToJsonSchema(s, root)), name: `${name}.schema.json`, language: 'json', note: 'For the JSON that "As JSON" (plain) makes of such a document.' };
    }
    case 'xsd':
      return {
        text: jsonSchemaToXsd(jsonModel(p, file).root, { root: 'root', item: 'item', attributePrefix: '@', textKey: '#text' }),
        name: `${name}.xsd`,
        language: 'xml',
        note: 'For the XML that "As XML" makes of such data.',
      };
    case 'code': {
      const l = LANGUAGES.find((x) => x.id === o.language) ?? LANGUAGES[0];
      let m: ReturnType<typeof modelOfJson>;
      if (kind === 'xsd') {
        const { s, root } = rootOf();
        m = modelOfXsd(s, root);
      } else if (kind === 'json-schema') m = modelOfJson(jsonModel(p, file).root);
      else {
        const schema = JSON.stringify(inferJsonSchema([parseJson(file.text)], { draft: '2020-12', formats: true, enumerations: false, closed: false, title: name }));
        const own = { id: 'inferred', name: `${name}.schema.json`, text: schema };
        m = modelOfJson(jsonModel({ ...p, files: [own] }, own).root);
      }
      return { text: l.write(m, o.pack), name: l.id === 'java' ? `${m.root}Classes.java` : `${name.replace(/\W+/g, '_')}.${l.extension}`, language: l.syntax, note: `Needs: ${l.needs(m.format)}` };
    }
    case 'docs':
      return {
        text: kind === 'xsd' ? documentXsd(xsdModel(p, file), { title: name, diagrams: true, samples: true }) : documentJsonSchema(jsonModel(p, file), { diagrams: true, samples: true }),
        name: `${name}-documentation.html`,
        language: 'html',
        page: true,
      };
    case 'compare': {
      const other = p.files.find((f) => f.id === o.other);
      if (!other) return null;
      if (isXmlKind(kind)) {
        const changes = diffXml(readXml(file.text), readXml(other.text), { ...XML_DIFF, ignoreOrder: o.ignoreOrder, ignoreSpace: o.ignoreSpace, ignoreComments: o.ignoreComments });
        return {
          text: changes.length ? diffReport(changes) : 'The two documents say the same.\n',
          name: `${name}-changes.txt`,
          language: 'text',
          note: changes.length ? `${changes.length} ${changes.length === 1 ? 'difference' : 'differences'} from ${file.name} to ${other.name}: + added, - removed, ~ changed, > moved.` : undefined,
        };
      }
      const changes = diffJson(parseJson(file.text), parseJson(other.text), { arrays: o.ignoreOrder ? 'unordered' : 'lcs' });
      return {
        text: changes.length ? describeChanges(changes) : 'The two files say the same.\n',
        name: `${name}-changes.txt`,
        language: 'text',
        note: changes.length ? `${changes.length} ${changes.length === 1 ? 'difference' : 'differences'} from ${file.name} to ${other.name}.` : undefined,
      };
    }
    case 'tidy':
      if (isXmlKind(kind)) return { text: o.indent ? pretty(readXml(file.text), ' '.repeat(o.indent)) : packed(readXml(file.text)), name: file.name, language: 'xml' };
      return { text: o.indent ? `${formatJson(file.text, o.indent)}\n` : JSON.stringify(parseJson(file.text)), name: file.name, language: 'json' };
    default:
      return null;
  }
}
