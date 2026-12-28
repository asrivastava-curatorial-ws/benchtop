/**
 * XML & JSON Studio: a project of XML, XSD, XSLT, XQuery, Schematron, WSDL, JSON and JSON Schema
 * files. Text with checking and completion, grids, schema diagrams, a stylesheet debugger, data
 * maps, web services, documentation, code, and files of any size, all on this computer.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { useDocument } from '../../lib/kv-store';
import { decodeText } from '../../lib/xj/decode';
import { EXAMPLES, STARTS } from '../../lib/xj/examples';
import { type FileKind, KIND_NAMES } from '../../lib/xj/kinds';
import { pickFiles, saveFile } from '../../platform';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { Sure } from './_shared';
import { BigView } from './_xj-big';
import { DiagramView } from './_xj-diagram';
import { GridView } from './_xj-grid';
import { MakeView } from './_xj-make';
import { MapView } from './_xj-map';
import { QueryView } from './_xj-query';
import { RulesView, XQueryView, XsltView } from './_xj-run';
import { ServiceView } from './_xj-service';
import { type Checked, emptyProject, type Jump, kindIn, newId, type Project, type StudioApi, type StudioFile, schemaFor, useProblems, type View, validProject } from './_xj-state';
import { TextView } from './_xj-text';

const BIG = 20_000_000;

/** What can be done with each kind of file, the usual one first. */
function viewsFor(kind: FileKind): { view: View; name: string }[] {
  const text = { view: 'text' as const, name: 'Text' };
  const make = { view: 'make' as const, name: 'Make' };
  const grid = { view: 'grid' as const, name: 'Grid' };
  const query = { view: 'query' as const, name: 'Query' };
  switch (kind) {
    case 'xml':
    case 'json':
      return [text, grid, query, make];
    case 'xsd':
    case 'json-schema':
      return [text, { view: 'diagram', name: 'Diagram' }, make, query];
    case 'xslt':
      return [{ view: 'run', name: 'Run and debug' }, text, query, make];
    case 'xquery':
      return [{ view: 'run', name: 'Run' }, text];
    case 'schematron':
      return [{ view: 'run', name: 'Check a document' }, text];
    case 'wsdl':
      return [{ view: 'service', name: 'Requests' }, text, grid, query];
    case 'map':
      return [{ view: 'map', name: 'Map' }, text];
    case 'rng':
      return [text, grid, query, make];
    case 'csv':
      return [text, make];
    default:
      return [text];
  }
}
const ICONS: Record<FileKind, string> = { xml: '<>', xsd: 'S', xslt: 'T', schematron: 'R', wsdl: 'W', rng: 'S', dtd: 'S', xquery: 'Q', json: '{}', 'json-schema': 'S', map: 'M', csv: ',', text: '…' };

function XmlStudio() {
  const [project, setProject, ready] = useDocument<Project>('xml-studio', emptyProject, validProject);
  const [big, setBig] = useState<File | null>(null);
  const [jump, setJump] = useState<Jump | null>(null);
  const [home, setHome] = useState(false);
  const [renaming, setRenaming] = useState('');
  const past = useRef(new Map<string, { back: string[]; ahead: string[] }>());
  const latest = useRef(project);
  latest.current = project;
  const change = (f: (p: Project) => Project) => {
    latest.current = f(latest.current);
    setProject(latest.current);
  };
  const file = project.files.find((f) => f.id === project.active) ?? null;
  const checked = useProblems(project, file);

  const open = (id: string, view?: View) => {
    setHome(false);
    setBig(null);
    change((p) => ({ ...p, active: id, tabs: p.tabs.includes(id) ? p.tabs : [...p.tabs, id], views: view ? { ...p.views, [id]: view } : p.views }));
  };
  const freeName = (name: string, files = latest.current.files) => {
    if (!files.some((f) => f.name === name)) return name;
    const m = /^(.*?)((?:\.schema|\.map)?\.[^.]*)?$/.exec(name);
    for (let i = 2; ; i++) {
      const next = `${m?.[1] ?? name}-${i}${m?.[2] ?? ''}`;
      if (!files.some((f) => f.name === next)) return next;
    }
  };
  const add: StudioApi['add'] = (name, text, options = {}) => {
    // Only what was made here before is replaced, never a file someone wrote.
    const have = options.replace ? latest.current.files.find((f) => f.name === name && f.made) : undefined;
    const id = have?.id ?? newId();
    if (have) {
      edit(id, text);
      change((p) => ({ ...p, files: p.files.map((f) => (f.id === id ? { ...f, made: true } : f)) }));
    } else change((p) => ({ ...p, files: [...p.files, { id, name: freeName(name, p.files), text, source: options.source, made: options.replace }] }));
    if (options.open !== false) open(id, options.view);
    else notify(`${name} is in the project.`);
    return id;
  };
  const edit: StudioApi['edit'] = (id, text) => {
    const own = latest.current.files.find((f) => f.id === id);
    if (!own || own.text === text) return;
    const h = past.current.get(id) ?? { back: [], ahead: [] };
    h.back.push(own.text);
    if (h.back.length > 200) h.back.shift();
    h.ahead = [];
    past.current.set(id, h);
    change((p) => ({ ...p, files: p.files.map((f) => (f.id === id ? { ...f, text, made: false } : f)) }));
  };
  const step = (id: string, back: boolean) => {
    const h = past.current.get(id);
    const own = latest.current.files.find((f) => f.id === id);
    const text = (back ? h?.back : h?.ahead)?.pop();
    if (!h || !own || text === undefined) return;
    (back ? h.ahead : h.back).push(own.text);
    change((p) => ({ ...p, files: p.files.map((f) => (f.id === id ? { ...f, text } : f)) }));
  };
  const goTo: StudioApi['goTo'] = (name, offset) => {
    const f = latest.current.files.find((x) => x.name === name) ?? latest.current.files.find((x) => x.name.split('/').pop() === name.split('/').pop());
    if (!f) return notify(`"${name}" is not in the project.`, 'error');
    const kind = kindIn(f);
    // Views with the text beside them keep it in view.
    const now = latest.current.views[f.id] ?? viewsFor(kind)[0].view;
    open(f.id, f.id === latest.current.active && now === 'run' ? 'run' : 'text');
    setJump({ id: f.id, offset, n: Date.now() });
  };

  const take = async (list: readonly File[]) => {
    let first = '';
    for (const f of list) {
      if (f.size > BIG && !/\.zip$/i.test(f.name)) {
        setBig(f);
        setHome(false);
        continue;
      }
      if (/\.zip$/i.test(f.name)) {
        const inside = unzipSync(new Uint8Array(await f.arrayBuffer()), {
          filter: (x) => x.originalSize < BIG && /\.(xml|xsd|xslt?|sch|wsdl|rng|dtd|json|xq|xquery|xqm|csv|svg|txt)$/i.test(x.name) && !x.name.includes('__MACOSX'),
        });
        const names = Object.keys(inside);
        if (!names.length) throw new Error(`There are no XML or JSON files in ${f.name}.`);
        const made = names.map((name): StudioFile => ({ id: newId(), name, text: strFromU8(inside[name]) }));
        change((p) => ({ ...p, files: [...p.files, ...made.map((m) => ({ ...m, name: freeName(m.name, p.files) }))] }));
        first ||= made[0].id;
        continue;
      }
      const text = decodeText(new Uint8Array(await f.arrayBuffer()));
      const id = newId();
      change((p) => ({ ...p, files: [...p.files, { id, name: freeName(f.name, p.files), text }] }));
      first ||= id;
    }
    if (first) open(first);
  };
  useIncomingFiles((files) => void attempt(() => take(files)));
  const pick = () => attempt(async () => take(await pickFiles('.xml,.xsd,.xsl,.xslt,.sch,.wsdl,.rng,.dtd,.json,.jsonl,.ndjson,.xq,.xquery,.xqm,.csv,.svg,.zip,text/xml,application/json')));
  const example = (i: number) => {
    const made = EXAMPLES[i].files.map((f): StudioFile => ({ id: newId(), name: freeName(f.name), text: f.text }));
    change((p) => ({ ...p, files: [...p.files, ...made] }));
    open(made[0].id);
  };
  const remove = (id: string) =>
    change((p) => {
      const tabs = p.tabs.filter((t) => t !== id);
      return { ...p, files: p.files.filter((f) => f.id !== id), tabs, active: p.active === id ? (tabs[tabs.length - 1] ?? '') : p.active };
    });
  const closeTab = (id: string) =>
    change((p) => {
      const i = p.tabs.indexOf(id);
      const tabs = p.tabs.filter((t) => t !== id);
      return { ...p, tabs, active: p.active === id ? (tabs[Math.min(i, tabs.length - 1)] ?? '') : p.active };
    });
  const saveAll = () =>
    attempt(async () => {
      const out: Record<string, Uint8Array> = {};
      for (const f of project.files) out[f.name] = strToU8(f.text);
      await saveFile('xml-json-project.zip', zipSync(out, { level: 6 }), 'application/zip');
    });

  /* Undo where the text editor's own does not reach. */
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !file || (e.target as HTMLElement | null)?.closest('.cm-editor, input, textarea')) return;
      const key = e.key.toLowerCase();
      if (key === 'z' || key === 'y') {
        e.preventDefault();
        step(file.id, key === 'z' && !e.shiftKey);
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [file?.id]);

  const kind = file ? kindIn(file) : 'text';
  const views = viewsFor(kind);
  const view = file ? (views.find((v) => v.view === project.views[file.id])?.view ?? views[0].view) : 'text';
  const api: StudioApi | null = file && {
    project,
    file,
    kind,
    checked,
    jump,
    edit,
    add,
    open,
    set: (id, patch) => change((p) => ({ ...p, files: p.files.map((f) => (f.id === id ? { ...f, ...patch } : f)) })),
    goTo,
  };
  const history = file ? past.current.get(file.id) : undefined;
  const atHome = home || (!file && !big);
  if (!ready) return <p class="is-muted">Opening…</p>;
  return (
    <div
      class="xj"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void attempt(() => take(files));
      }}
    >
      <aside class="xj-files" aria-label="Files">
        <div class="xj-bar">
          <button type="button" class="button button-small button-primary" onClick={pick}>
            <Icon name="open" size={14} /> Open
          </button>
          <button type="button" class="button button-small" onClick={() => setHome(true)}>
            <Icon name="plus" size={14} /> New
          </button>
          <button type="button" class="button button-small" disabled={!project.files.length} onClick={saveAll} title="Every file, as a ZIP">
            Save all
          </button>
        </div>
        <ul>
          {project.files.map((f) => (
            <li key={f.id} class={f.id === file?.id && !atHome && !big ? 'is-active' : ''}>
              {renaming === f.id ? (
                <input
                  class="input"
                  type="text"
                  aria-label={`New name for ${f.name}`}
                  value={f.name}
                  ref={(el) => el?.focus()}
                  onBlur={(e) => {
                    const name = e.currentTarget.value.trim();
                    setRenaming('');
                    if (name && name !== f.name) change((p) => ({ ...p, files: p.files.map((x) => (x.id === f.id ? { ...x, name: freeName(name, p.files) } : x)) }));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                      e.currentTarget.value = f.name;
                      e.currentTarget.blur();
                    }
                  }}
                />
              ) : (
                <>
                  <button type="button" class="xj-file-name" title={KIND_NAMES[kindIn(f)]} aria-current={f.id === file?.id} onClick={() => open(f.id)} onDblClick={() => setRenaming(f.id)}>
                    <span class={`xj-badge is-${kindIn(f)}`} aria-hidden="true">
                      {ICONS[kindIn(f)]}
                    </span>
                    {f.name}
                  </button>
                  <button type="button" class="xj-mini" aria-label={`Rename ${f.name}`} title="Rename" onClick={() => setRenaming(f.id)}>
                    <Icon name="text" size={13} />
                  </button>
                  <Sure class="xj-mini" sure="Sure?" onConfirm={() => remove(f.id)}>
                    <Icon name="trash" size={13} title={`Remove ${f.name}`} />
                  </Sure>
                </>
              )}
            </li>
          ))}
        </ul>
        {!project.files.length && <p class="is-muted">Files you open or make are kept here, on this computer.</p>}
      </aside>
      <div class="xj-main">
        {big ? (
          <BigView file={big} close={() => setBig(null)} keep={(name, text) => add(name, text)} />
        ) : atHome ? (
          <Home start={(s) => add(s.file, s.text)} example={example} pick={pick} back={file ? () => setHome(false) : null} />
        ) : (
          api &&
          file && (
            <>
              <div class="xj-tabs" role="group" aria-label="Open files">
                {project.tabs
                  .map((t) => project.files.find((f) => f.id === t))
                  .filter((f) => f !== undefined)
                  .map((f) => (
                    <span key={f.id} class={f.id === file.id ? 'is-active' : ''}>
                      <button type="button" aria-current={f.id === file.id} onClick={() => open(f.id)}>
                        {f.name}
                      </button>
                      <button type="button" class="xj-mini" aria-label={`Close ${f.name}`} onClick={() => closeTab(f.id)}>
                        <Icon name="close" size={12} />
                      </button>
                    </span>
                  ))}
              </div>
              <div class="xj-bar xj-top">
                <div class="segmented" role="radiogroup" aria-label="View">
                  {views.map((v) => (
                    <button key={v.view} type="button" role="radio" aria-checked={v.view === view} class={v.view === view ? 'is-active' : ''} onClick={() => open(file.id, v.view)}>
                      {v.name}
                    </button>
                  ))}
                </div>
                <SchemaChoice api={api} />
                <span class="xj-gap" />
                <button type="button" class="button button-small" disabled={!history?.back.length} onClick={() => step(file.id, true)} aria-label="Undo" title="Undo">
                  <Icon name="undo" size={14} />
                </button>
                <button type="button" class="button button-small" disabled={!history?.ahead.length} onClick={() => step(file.id, false)} aria-label="Redo" title="Redo">
                  <Icon name="redo" size={14} />
                </button>
                <button type="button" class="button button-small" onClick={() => attempt(async () => void (await saveFile(file.name.split('/').pop() ?? file.name, file.text, 'text/plain')))}>
                  <Icon name="save" size={14} /> Save
                </button>
              </div>
              <div class="xj-view" data-view={view}>
                <ViewOf api={api} view={view} />
              </div>
              <Problems api={api} checked={checked} />
            </>
          )
        )}
      </div>
    </div>
  );
}

function ViewOf({ api, view }: { api: StudioApi; view: View }) {
  const key = api.file.id;
  switch (view) {
    case 'grid':
      return <GridView key={key} api={api} />;
    case 'diagram':
      return <DiagramView key={key} api={api} />;
    case 'make':
      return <MakeView key={key} api={api} />;
    case 'query':
      return <QueryView key={key} api={api} />;
    case 'run':
      return api.kind === 'xslt' ? <XsltView key={key} api={api} /> : api.kind === 'xquery' ? <XQueryView key={key} api={api} /> : <RulesView key={key} api={api} />;
    case 'service':
      return <ServiceView key={key} api={api} />;
    case 'map':
      return <MapView key={key} api={api} />;
    default:
      return <TextView key={key} api={api} />;
  }
}

function SchemaChoice({ api }: { api: StudioApi }) {
  const { kind, file, project } = api;
  if (kind !== 'xml' && kind !== 'json') return null;
  const used = schemaFor(project, file);
  const list = project.files.filter((f) => (kind === 'xml' ? ['xsd', 'dtd', 'rng'] : ['json-schema']).includes(kindIn(f)));
  return (
    <label class="xj-field">
      Schema
      <select class="input" value={file.schema ?? ''} onChange={(e) => api.set(file.id, { schema: e.currentTarget.value || undefined })}>
        <option value="">{file.schema ? 'find it' : used.file ? `${used.file.name} (${used.how})` : used.how || 'none found'}</option>
        <option value="none">none</option>
        {list.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Problems({ api, checked }: { api: StudioApi; checked: Checked }) {
  const { problems, said, busy } = checked;
  const wrong = problems.filter((p) => p.level === 'error').length;
  const [open, setOpen] = useState(true);
  if (!problems.length && !said) return <div class="xj-problems" />;
  return (
    <section class="xj-problems" aria-label="Problems">
      <button type="button" class="xj-verdict" aria-expanded={open} disabled={!problems.length} onClick={() => setOpen(!open)} data-testid="xj-verdict">
        <span class={`xj-lamp ${busy ? '' : wrong ? 'is-bad' : problems.some((p) => p.level === 'warning') ? 'is-warn' : 'is-good'}`} aria-hidden="true" />
        <span role="status">{busy ? 'Checking…' : problems.length ? `${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}` : said}</span>
      </button>
      {open && problems.length > 0 && (
        <ul>
          {problems.slice(0, 200).map((p, i) => (
            <li key={i} class={`is-${p.level}`}>
              <button type="button" onClick={() => api.goTo(p.file, p.offset)}>
                <span class="xj-where">
                  {p.file === api.file.name ? '' : `${p.file}, `}line {p.line}
                </span>
                {p.message}
              </button>
            </li>
          ))}
          {problems.length > 200 && <li class="is-muted">These are the first 200.</li>}
        </ul>
      )}
    </section>
  );
}

function Home({ start, example, pick, back }: { start: (s: (typeof STARTS)[number]) => void; example: (i: number) => void; pick: () => void; back: (() => void) | null }) {
  const files = useMemo(() => EXAMPLES.map((e) => e.files.map((f) => f.name).join(', ')), []);
  return (
    <div class="xj-home">
      <button type="button" class="xj-drop" onClick={pick}>
        <strong>Open files, or drop them here</strong>
        <span>XML, XSD, XSLT, XQuery, Schematron, WSDL, RELAX NG, DTD, JSON, JSON Schema, CSV, or a ZIP of them. Files over 20 MB are read in pieces, whatever their size.</span>
      </button>
      <h2>New file</h2>
      <div class="xj-starts">
        {STARTS.map((s) => (
          <button key={s.name} type="button" class="button" onClick={() => start(s)}>
            {s.name}
          </button>
        ))}
      </div>
      <h2>Examples</h2>
      <div class="xj-examples">
        {EXAMPLES.map((e, i) => (
          <button key={e.name} type="button" onClick={() => example(i)}>
            <strong>{e.name}</strong>
            <span>{e.about}</span>
            <span class="is-muted">{files[i]}</span>
          </button>
        ))}
      </div>
      {back && (
        <button type="button" class="button" onClick={back}>
          Back to the file
        </button>
      )}
    </div>
  );
}

export default defineWorkspaceTool(XmlStudio);
