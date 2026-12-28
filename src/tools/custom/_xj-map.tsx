/** The data mapper: source on the left, target on the right, lines between, and the rule for what is chosen. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { kindOf } from '../../lib/xj/kinds';
import {
  allFields,
  connect,
  contextOf,
  type DataKind,
  type Field,
  fieldAt,
  type Mapping,
  type MapResult,
  type MapSide,
  matchNames,
  newMapping,
  RECIPES,
  type Rule,
  runMapping,
  type Structure,
  structureOfCsv,
  structureOfJson,
  structureOfJsonSchema,
  structureOfXml,
  structureOfXsd,
  toXslt,
  usedIn,
} from '../../lib/xj/mapper';
import { saveFile } from '../../platform';
import { CodeEditor } from '../../ui/CodeEditor';
import { attempt, notify } from '../../ui/toast';
import { Segmented } from './_shared';
import { Broken, copyOut, jsonModel, kindIn, type Project, parsed, type StudioApi, type StudioFile, useParsed, xsdModel } from './_xj-state';

/** What a file looks like inside, from its schema or from the file itself. */
function structure(p: Project, side: MapSide): Structure | string {
  const f = p.files.find((x) => x.name === side.file);
  if (!f) return side.file ? `"${side.file}" is not among the files here.` : 'Choose a file.';
  try {
    const own = parsed(f);
    if (own.mistake) return `${f.name}: ${own.mistake.message}`;
    if (own.kind === 'xsd') {
      const s = xsdModel(p, f);
      const root = s.topElements().find((e) => e.name === side.root) ?? s.roots()[0];
      return root ? structureOfXsd(s, root) : `${f.name} declares no element.`;
    }
    if (own.kind === 'json-schema') return structureOfJsonSchema(jsonModel(p, f).root);
    if (own.json) return structureOfJson(own.json.value);
    if (own.kind === 'csv') return structureOfCsv(f.text);
    if (own.read) return structureOfXml(own.read);
    return `${f.name} is neither XML, JSON nor CSV.`;
  } catch (error) {
    return (error as Error).message;
  }
}
const kindFor = (f: StudioFile): DataKind => {
  const k = kindOf(f.name, f.text);
  return k === 'json' || k === 'json-schema' ? 'json' : k === 'csv' ? 'csv' : 'xml';
};

export function MapView({ api }: { api: StudioApi }) {
  const p = useParsed(api.file);
  const map = useMemo((): Mapping | null => {
    const v = p.json?.value as Mapping | undefined;
    return v && typeof v === 'object' && v.format === 'benchtop-map'
      ? { ...newMapping(), ...v, source: { ...newMapping().source, ...v.source }, target: { ...newMapping().target, ...v.target }, rules: v.rules ?? {} }
      : null;
  }, [p]);
  const [chosen, setChosen] = useState('');
  const [held, setHeld] = useState('');
  const [tab, setTab] = useState<'result' | 'xslt' | 'problems'>('result');
  const [input, setInput] = useState('');
  const source = useMemo(() => (map ? structure(api.project, map.source) : ''), [api.project.files, map?.source.file, map?.source.root]);
  const target = useMemo(() => (map ? structure(api.project, map.target) : ''), [api.project.files, map?.target.file, map?.target.root]);
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const middle = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<{ d: string; to: string; each: boolean }[]>([]);
  const ready = typeof source !== 'string' && typeof target !== 'string' && map !== null;

  const write = (next: Mapping) => api.edit(api.file.id, `${JSON.stringify(next, null, 2)}\n`);
  /* Data to try it on: the source file itself, or a document that fits its schema. */
  const inputs = map ? api.project.files.filter((f) => f.id !== api.file.id && kindFor(f) === map.source.kind && ['xml', 'json', 'csv'].includes(kindIn(f))) : [];
  const wanted = ready ? (source as Structure).root.name : '';
  const fits = (f: StudioFile) => {
    const own = parsed(f);
    return map?.source.kind !== 'xml' || own.read?.doc.documentElement?.localName === wanted;
  };
  const data = inputs.find((f) => f.id === input) ?? inputs.find((f) => f.name === map?.source.file) ?? inputs.find(fits) ?? null;

  const outcome = useMemo((): MapResult | string | null => {
    if (!ready || !map) return null;
    try {
      if (!data) return { text: '', ...toXslt(map, source as Structure, target as Structure) };
      return runMapping(map, source as Structure, target as Structure, data.text, 8000);
    } catch (error) {
      return (error as Error).message;
    }
  }, [map, source, target, data?.text]);

  /** Draws the lines again: after a change, on scrolling, and when the window changes. */
  const draw = () => {
    const box = middle.current;
    if (!box || !left.current || !right.current || !map) return;
    const at = box.getBoundingClientRect();
    const place = (host: HTMLDivElement, path: string): number | null => {
      let on = path;
      // A field that is folded away is shown at the nearest one that is not.
      while (on) {
        const el = host.querySelector<HTMLElement>(`[data-path="${CSS.escape(on)}"]`);
        if (el) {
          const r = el.getBoundingClientRect();
          const h = host.getBoundingClientRect();
          return Math.min(h.bottom - 4, Math.max(h.top + 4, r.top + r.height / 2)) - at.top;
        }
        on = on.slice(0, on.lastIndexOf('/'));
      }
      return null;
    };
    const made: { d: string; to: string; each: boolean }[] = [];
    for (const [to, r] of Object.entries(map.rules)) {
      const y2 = place(right.current, to);
      if (y2 === null) continue;
      for (const [from, each] of [...(r.each ? [[r.each, true] as const] : []), ...usedIn(r.value).map((u) => [u, false] as const)]) {
        const y1 = place(left.current, from);
        if (y1 !== null) made.push({ d: `M0 ${y1}C${at.width / 2} ${y1} ${at.width / 2} ${y2} ${at.width} ${y2}`, to, each });
      }
    }
    setLines((old) => (JSON.stringify(old) === JSON.stringify(made) ? old : made));
  };
  useLayoutEffect(draw, [map, source, target, chosen]);
  useEffect(() => {
    const boxes = [left.current, right.current].filter((b) => b !== null);
    const watch = new ResizeObserver(draw);
    for (const b of boxes) {
      b.addEventListener('scroll', draw);
      watch.observe(b);
    }
    return () => {
      watch.disconnect();
      for (const b of boxes) b.removeEventListener('scroll', draw);
    };
  });

  if (!map) return p.mistake ? <Broken api={api} /> : <p class="tool-note is-error">This file is not a data map.</p>;
  const link = (from: string, to: string) => {
    if (typeof source === 'string' || typeof target === 'string') return;
    write(connect(map, source, target, from, to));
    setChosen(to);
    setHeld('');
  };
  const side = (which: 'source' | 'target') => {
    const own = map[which];
    const f = api.project.files.find((x) => x.name === own.file);
    let roots: string[] = [];
    if (f && kindIn(f) === 'xsd') {
      try {
        roots = xsdModel(api.project, f)
          .topElements()
          .filter((e) => !e.abstract)
          .map((e) => e.name);
      } catch {
        // The problem is shown below.
      }
    }
    const files = api.project.files.filter((x) => x.id !== api.file.id && ['xml', 'xsd', 'json', 'json-schema', 'csv'].includes(kindIn(x)));
    return (
      <div class="xj-bar">
        <label class="xj-field">
          {which === 'source' ? 'From' : 'To'}
          <select
            class="input"
            value={own.file}
            onChange={(e) => {
              const next = api.project.files.find((x) => x.name === e.currentTarget.value);
              write({ ...map, [which]: { kind: next ? kindFor(next) : 'xml', file: e.currentTarget.value } });
            }}
          >
            <option value="">Choose a file</option>
            {files.map((x) => (
              <option key={x.id} value={x.name}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        {roots.length > 1 && (
          <select class="input" aria-label={`Root element of the ${which}`} value={own.root ?? ''} onChange={(e) => write({ ...map, [which]: { ...own, root: e.currentTarget.value || undefined } })}>
            <option value="">the usual root</option>
            {roots.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  };
  const used = new Set(Object.values(map.rules).flatMap((r) => [...(r.each ? [r.each] : []), ...usedIn(r.value)]));
  const problems = outcome && typeof outcome === 'object' ? outcome.problems : [];
  const ext = map.target.kind === 'json' ? 'json' : map.target.kind === 'csv' ? 'csv' : 'xml';
  return (
    <div class="xj-map">
      <div class="xj-map-top">
        {side('source')}
        <div class="xj-bar">
          <button
            type="button"
            class="button button-small"
            disabled={!ready}
            onClick={() => {
              if (typeof source === 'string' || typeof target === 'string') return;
              const { mapping, made } = matchNames(map, source, target);
              if (made) write(mapping);
              notify(made ? `${made} ${made === 1 ? 'field was' : 'fields were'} matched by name.` : 'No more fields share a name.');
            }}
          >
            Match names
          </button>
          <button type="button" class="button button-small" disabled={!Object.keys(map.rules).length} onClick={() => write({ ...map, rules: {} })}>
            Clear
          </button>
        </div>
        {side('target')}
      </div>
      <div class="xj-map-body">
        <div class="xj-tree" ref={left} aria-label="Source" role="group">
          {typeof source === 'string' ? (
            <p class="is-muted">{source}</p>
          ) : (
            <Tree
              f={source.root}
              depth={0}
              row={(f, fold) => (
                <div class="xj-leaf" key={f.path}>
                  {fold}
                  <button
                    type="button"
                    class={`xj-pick${held === f.path ? ' is-held' : ''}${used.has(f.path) ? ' is-used' : ''}`}
                    data-path={f.path}
                    aria-pressed={held === f.path}
                    draggable
                    title={f.doc || f.path}
                    onDragStart={(e) => {
                      e.dataTransfer?.setData('text/x-benchtop-field', f.path);
                      setHeld(f.path);
                    }}
                    onClick={() => setHeld(held === f.path ? '' : f.path)}
                  >
                    <FieldName f={f} />
                  </button>
                </div>
              )}
              onFold={draw}
            />
          )}
        </div>
        <div class="xj-lines" ref={middle} aria-hidden="true">
          <svg width="100%" height="100%" aria-hidden="true">
            {lines.map((l, i) => (
              <path key={i} d={l.d} class={`${l.each ? 'is-each' : ''}${l.to === chosen ? ' is-chosen' : ''}`} />
            ))}
          </svg>
        </div>
        <div class="xj-tree" ref={right} aria-label="Target" role="group">
          {typeof target === 'string' ? (
            <p class="is-muted">{target}</p>
          ) : (
            <Tree
              f={target.root}
              depth={0}
              row={(f, fold) => {
                const r = map.rules[f.path];
                const bad = problems.some((x) => x.target === f.path);
                return (
                  <div class="xj-leaf" key={f.path}>
                    {fold}
                    <button
                      type="button"
                      class={`xj-pick${chosen === f.path ? ' is-chosen' : ''}${r?.value || r?.each ? ' is-used' : ''}${bad ? ' is-wrong' : ''}`}
                      data-path={f.path}
                      aria-pressed={chosen === f.path}
                      title={f.doc || f.path}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const from = e.dataTransfer?.getData('text/x-benchtop-field');
                        if (from) link(from, f.path);
                      }}
                      onClick={() => (held ? link(held, f.path) : setChosen(f.path))}
                    >
                      <FieldName f={f} />
                      {r?.value && <span class="xj-rule">{r.value.replace(/\{[^{}]*\/([^/{}]+)\}/g, '$1')}</span>}
                    </button>
                  </div>
                );
              }}
              onFold={draw}
            />
          )}
        </div>
      </div>
      <p class="is-muted xj-note">
        {held ? 'Now choose the field on the right that it fills.' : 'Drag a field from left to right, or choose one on the left and then one on the right. Lists follow by themselves.'}
      </p>
      {ready && chosen && fieldAt(target as Structure, chosen) && <RuleEditor map={map} write={write} source={source as Structure} target={target as Structure} path={chosen} />}
      <div class="xj-out">
        <div class="xj-bar">
          <Segmented
            label="Show"
            value={tab}
            choices={[
              { value: 'result', label: 'Result' },
              { value: 'xslt', label: 'Stylesheet' },
              { value: 'problems', label: `Problems (${problems.length})` },
            ]}
            onChange={setTab}
          />
          <label class="xj-field">
            Try it on
            <select class="input" value={data?.id ?? ''} onChange={(e) => setInput(e.currentTarget.value)}>
              {!inputs.length && <option value="">no file yet</option>}
              {inputs.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <span class="xj-gap" />
          {outcome && typeof outcome === 'object' && tab !== 'problems' && (
            <>
              <button
                type="button"
                class="button button-small"
                onClick={() =>
                  api.add(
                    tab === 'xslt' ? `${api.file.name.replace(/(\.map)?\.json$/, '')}.xsl` : `${api.file.name.replace(/(\.map)?\.json$/, '')}-result.${ext}`,
                    tab === 'xslt' ? outcome.xslt : outcome.text,
                    { open: true, replace: true },
                  )
                }
              >
                Keep
              </button>
              <button type="button" class="button button-small" onClick={() => copyOut(tab === 'xslt' ? outcome.xslt : outcome.text)}>
                Copy
              </button>
              <button
                type="button"
                class="button button-small"
                onClick={() => attempt(async () => void (await saveFile(tab === 'xslt' ? 'map.xsl' : `result.${ext}`, tab === 'xslt' ? outcome.xslt : outcome.text, 'text/plain')))}
              >
                Save
              </button>
            </>
          )}
        </div>
        {typeof outcome === 'string' && <p class="tool-note is-error">{outcome}</p>}
        {outcome &&
          typeof outcome === 'object' &&
          tab === 'result' &&
          (data ? (
            <CodeEditor value={outcome.text} language={ext === 'json' ? 'json' : ext === 'xml' ? 'xml' : 'text'} readOnly label="Result" testId="xj-result" />
          ) : (
            <p class="is-muted">Add a file that fits the source to see the result.</p>
          ))}
        {outcome && typeof outcome === 'object' && tab === 'xslt' && (
          <>
            {map.source.kind !== 'xml' && <p class="is-muted xj-note">For {map.source.kind.toUpperCase()} the stylesheet works on an XML form of the file, which is made here first.</p>}
            <CodeEditor value={outcome.xslt} language="xml" readOnly label="Stylesheet" testId="xj-xslt" />
          </>
        )}
        {tab === 'problems' && (
          <ul class="xj-messages">
            {problems.map((x, i) => (
              <li key={i} class="is-warning">
                <button type="button" class="xj-link" onClick={() => setChosen(x.target)}>
                  {x.target}
                </button>
                <span>{x.message}</span>
              </li>
            ))}
            {!problems.length && <li class="is-muted">Nothing is missing.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}

function FieldName({ f }: { f: Field }) {
  return (
    <>
      <span class={f.kind === 'attribute' ? 'is-attribute' : ''}>{f.kind === 'attribute' ? `@${f.name}` : f.key}</span>
      {f.many && (
        <span class="xj-many" title="May be there many times">
          many
        </span>
      )}
      {!f.optional && <span class="xj-need">*</span>}
      <span class="xj-kind">{f.label}</span>
    </>
  );
}

function Tree({ f, depth, row, onFold }: { f: Field; depth: number; row: (f: Field, fold: preact.ComponentChildren) => preact.ComponentChildren; onFold: () => void }) {
  const [open, setOpen] = useState(depth < 5);
  useLayoutEffect(onFold, [open]);
  return (
    <div class="xj-branch">
      {row(
        f,
        f.children.length ? (
          <button type="button" class="xj-fold" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${f.name}`} onClick={() => setOpen(!open)}>
            {open ? '−' : '+'}
          </button>
        ) : (
          <span class="xj-fold" />
        ),
      )}
      {open && f.children.length > 0 && (
        <div class="xj-inside">
          {f.children.map((c) => (
            <Tree key={c.path} f={c} depth={depth + 1} row={row} onFold={onFold} />
          ))}
        </div>
      )}
    </div>
  );
}

function RuleEditor({ map, write, source, target, path }: { map: Mapping; write: (m: Mapping) => void; source: Structure; target: Structure; path: string }) {
  const f = fieldAt(target, path) as Field;
  const rule = map.rules[path] ?? {};
  /** What is being typed counts until the rule itself changes. */
  const [typed, setTyped] = useState<{ of: string; text: string } | null>(null);
  const now = `${path} ${rule.value ?? ''}`;
  const text = typed?.of === now ? typed.text : (rule.value ?? '');
  const setText = (t: string) => setTyped({ of: now, text: t });
  const box = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Rule>) => {
    const next: Rule = { ...rule, ...patch };
    for (const k of Object.keys(next) as (keyof Rule)[]) if (next[k] === undefined || next[k] === '' || next[k] === false) delete next[k];
    const rules = { ...map.rules };
    if (Object.keys(next).length) rules[path] = next;
    else delete rules[path];
    write({ ...map, rules });
  };
  const lists = allFields(source.root).filter((x) => x.many);
  const around = contextOf(map, path);
  const context = around ? map.rules[around]?.each : undefined;
  const values = allFields(source.root).filter((x) => x.value !== null);
  const recipe = (write1: string) => {
    const own = text.trim() || (context ? `{${context}}` : "''");
    const next = write1.replaceAll('$', () => own);
    setText(next);
    set({ value: next });
    box.current?.focus();
  };
  return (
    <section class="xj-ruling" aria-label={`Rule for ${f.name}`}>
      <h3>
        {f.kind === 'attribute' ? '@' : ''}
        {f.key} <span class="is-muted">{f.label}</span>
      </h3>
      {f.doc && <p class="is-muted">{f.doc}</p>}
      {f.value !== null && (
        <>
          <label class="xj-prop">
            What stands in it
            <input
              ref={box}
              class="input input-mono"
              type="text"
              spellcheck={false}
              placeholder="'a text', or a field from the left"
              value={text}
              onInput={(e) => setText(e.currentTarget.value)}
              onChange={(e) => set({ value: e.currentTarget.value })}
            />
          </label>
          <div class="xj-bar">
            <select
              class="input"
              aria-label="Add a source field"
              value=""
              onChange={(e) => {
                const add = `{${e.currentTarget.value}}`;
                const at = box.current?.selectionStart ?? text.length;
                const next = text.slice(0, at) + add + text.slice(at);
                setText(next);
                set({ value: next });
              }}
            >
              <option value="" disabled>
                Add a field
              </option>
              {values.map((x) => (
                <option key={x.path} value={x.path}>
                  {x.path}
                </option>
              ))}
            </select>
            <select class="input" aria-label="Work it out" value="" onChange={(e) => recipe(e.currentTarget.value)}>
              <option value="" disabled>
                Work it out
              </option>
              {RECIPES.map((r) => (
                <option key={r.name} value={r.write} title={r.info}>
                  {r.name}
                </option>
              ))}
            </select>
            <button type="button" class="button button-small" disabled={!rule.value} onClick={() => set({ value: undefined })}>
              Empty
            </button>
          </div>
        </>
      )}
      {(f.many || rule.each) && (
        <div class="xj-pair">
          <label class="xj-prop">
            One for each
            <select class="input" value={rule.each ?? ''} onChange={(e) => set({ each: e.currentTarget.value || undefined })}>
              <option value="">(just one)</option>
              {lists.map((x) => (
                <option key={x.path} value={x.path}>
                  {x.path}
                </option>
              ))}
            </select>
          </label>
          {rule.each && (
            <>
              <Late label="Only where" placeholder={`{${rule.each}/…} > 0`} value={rule.where ?? ''} set={(where) => set({ where })} />
              <Late label="In the order of" placeholder={`{${rule.each}/…}`} value={rule.sort ?? ''} set={(sort) => set({ sort })} />
              <label class="xj-check">
                <input type="checkbox" checked={!!rule.descending} onChange={(e) => set({ descending: e.currentTarget.checked })} /> Largest first
              </label>
            </>
          )}
        </div>
      )}
      {context && f.path !== around && <p class="is-muted">Filled once for each {context}.</p>}
    </section>
  );
}
function Late({ label, placeholder, value, set }: { label: string; placeholder: string; value: string; set: (v: string) => void }) {
  return (
    <label class="xj-prop">
      {label}
      <input class="input input-mono" type="text" spellcheck={false} placeholder={placeholder} value={value} onChange={(e) => set(e.currentTarget.value.trim())} />
    </label>
  );
}
