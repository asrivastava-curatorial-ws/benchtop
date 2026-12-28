/** Running things: stylesheets (with a debugger and a profile), queries, and Schematron rules. */
import type { EditorView } from '@codemirror/view';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { lineColumn } from '../../lib/errors';
import { readXml, type XElement } from '../../lib/xj/dom';
import { JobError, startJob, stopJobs } from '../../lib/xj/jobs';
import { nameOfPart, type ProfileRow, prepare, stopPlaces } from '../../lib/xj/run';
import { type Finding, phasesOf, runSchematron, type SchematronResult } from '../../lib/xj/schematron';
import { compileText } from '../../lib/xj/xpath/eval';
import { describe, type Item, type Scope } from '../../lib/xj/xpath/types';
import { type Frame, type Results, type Run, Steps, type Stop, XsltError } from '../../lib/xj/xslt/engine';
import { saveFile } from '../../platform';
import { CodeEditor } from '../../ui/CodeEditor';
import { attempt } from '../../ui/toast';
import { PreviewFrame, Segmented } from './_shared';
import { copyOut, kindIn, parsed, type StudioApi, type StudioFile } from './_xj-state';
import { breakpointGutter, showBreakpoints, TextView } from './_xj-text';

/** The documents a stylesheet, query or set of rules can run on. */
export function SourceChoice({ api, empty }: { api: StudioApi; empty?: string }) {
  const docs = api.project.files.filter((f) => f.id !== api.file.id && ['xml', 'xsd', 'xslt', 'wsdl', 'rng', 'schematron'].includes(kindIn(f)));
  return (
    <label class="xj-field">
      Run on
      <select class="input" value={sourceOf(api)?.id ?? ''} onChange={(e) => api.set(api.file.id, { source: e.currentTarget.value || 'none' })}>
        <option value="">{empty ?? 'nothing'}</option>
        {docs.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
    </label>
  );
}
/** The document chosen, or the first XML file there is. */
export function sourceOf(api: StudioApi): StudioFile | null {
  if (api.file.source === 'none') return null;
  return api.project.files.find((f) => f.id === api.file.source) ?? api.project.files.find((f) => kindIn(f) === 'xml') ?? null;
}

type Out = Results & { milliseconds: number; profile: ProfileRow[] };
interface Params {
  [name: string]: string;
}

/** What a stylesheet can be told from outside. */
function globalParams(f: StudioFile): { name: string; usual: string }[] {
  const { read } = parsed(f);
  if (!read) return [];
  return (read.doc.documentElement as XElement).childNodes
    .filter((n): n is XElement => n.nodeType === 1 && (n as XElement).localName === 'param')
    .map((p) => ({ name: p.getAttribute('name') ?? '', usual: p.getAttribute('select') ?? p.textContent ?? '' }));
}

export function XsltView({ api }: { api: StudioApi }) {
  const [out, setOut] = useState<Out | null>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<{ message: string; file?: string; offset?: number } | null>(null);
  const [tab, setTab] = useState<'result' | 'page' | 'files' | 'messages' | 'profile' | 'debug'>('result');
  const [params, setParams] = useState<Params>({});
  const [auto, setAuto] = useState(true);
  const [stops, setStops] = useState<number[]>([]);
  const view = useRef<EditorView | null>(null);
  const source = sourceOf(api);
  const files = useMemo(() => api.project.files.map(({ name, text }) => ({ name, text })), [api.project.files]);
  const known = globalParams(api.file);
  const turn = useRef(0);
  const debug = useDebugger(api, view, stops);

  const run = async () => {
    const mine = ++turn.current;
    setBusy(true);
    try {
      const r = await startJob({
        task: 'transform',
        xml: source && { name: source.name, text: source.text },
        xslt: api.file.name,
        files,
        params: Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '')),
      });
      if (mine !== turn.current) return;
      setOut(r);
      setWrong(null);
    } catch (error) {
      if (mine !== turn.current || (error as Error).name === 'AbortError') return;
      setWrong({ message: (error as Error).message, file: error instanceof JobError ? error.file : undefined, offset: error instanceof JobError ? error.offset : undefined });
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (!auto || debug.run) return;
    const timer = setTimeout(() => void run(), 500);
    return () => clearTimeout(timer);
  }, [files, source?.id, JSON.stringify(params), auto]);
  useEffect(() => {
    if (view.current) showBreakpoints(view.current, stops);
  }, [stops, api.file.id]);

  /* A stop on a line without an instruction goes to the next line that has one. */
  const toggle = useRef((_: number) => {});
  toggle.current = (line: number) => {
    const { read } = parsed(api.file);
    const lines = read ? [...new Set(stopPlaces(read).map((o) => lineColumn(api.file.text, o).line))] : [];
    const at = stops.includes(line) ? line : (lines.find((l) => l >= line) ?? lines[lines.length - 1]);
    if (at !== undefined) setStops((s) => (s.includes(at) ? s.filter((x) => x !== at) : [...s, at]));
  };
  const gutter = useMemo(() => breakpointGutter((line) => toggle.current(line)), [api.file.id]);
  const html = out?.method === 'html' || out?.method === 'xhtml';
  const ext = html ? 'html' : out?.method === 'text' ? 'txt' : 'xml';
  const tabs = [
    { value: 'result' as const, label: 'Result' },
    ...(html ? [{ value: 'page' as const, label: 'As a page' }] : []),
    ...(out?.others.length ? [{ value: 'files' as const, label: `Files (${out.others.length})` }] : []),
    { value: 'messages' as const, label: `Messages${out?.messages.length ? ` (${out.messages.length})` : ''}` },
    { value: 'profile' as const, label: 'Time' },
    { value: 'debug' as const, label: 'Debugger' },
  ];
  const now = tabs.some((t) => t.value === tab) ? tab : 'result';
  return (
    <div class="xj-run">
      <div class="xj-bar">
        <SourceChoice api={api} empty="no document" />
        <button type="button" class="button button-small button-primary" onClick={() => void run()} disabled={busy}>
          {busy ? 'Running…' : 'Run'}
        </button>
        {busy && (
          <button type="button" class="button button-small" onClick={() => stopJobs()}>
            Stop
          </button>
        )}
        <label class="xj-check">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.currentTarget.checked)} /> Run as I type
        </label>
        {known.map((p) => (
          <label key={p.name} class="xj-field">
            ${p.name}
            <input class="input xj-param" type="text" placeholder={p.usual} value={params[p.name] ?? ''} onInput={(e) => setParams({ ...params, [p.name]: e.currentTarget.value })} />
          </label>
        ))}
        <span class="xj-gap" />
        {out && <span class="is-muted">{Math.max(1, Math.round(out.milliseconds))} ms</span>}
      </div>
      <div class="xj-two">
        <TextView api={api} extra={gutter} viewRef={view} />
        <div class="xj-out">
          <div class="xj-bar">
            <Segmented label="Show" value={now} choices={tabs} onChange={setTab} />
            <span class="xj-gap" />
            {out && now === 'result' && (
              <>
                <button type="button" class="button button-small" onClick={() => api.add(`${api.file.name.replace(/\.[^.]*$/, '')}-result.${ext}`, out.text, { open: true, replace: true })}>
                  Keep
                </button>
                <button type="button" class="button button-small" onClick={() => copyOut(out.text)}>
                  Copy
                </button>
                <button type="button" class="button button-small" onClick={() => attempt(async () => void (await saveFile(`result.${ext}`, out.text, 'text/plain')))}>
                  Save
                </button>
              </>
            )}
          </div>
          {wrong && now !== 'debug' && (
            <p class="tool-note is-error" role="alert">
              {wrong.message}{' '}
              {wrong.file && wrong.offset !== undefined && (
                <button type="button" class="xj-link" onClick={() => api.goTo(wrong.file ?? '', wrong.offset ?? 0)}>
                  {wrong.file}, line {lineColumn(api.project.files.find((f) => f.name === wrong.file)?.text ?? '', wrong.offset).line}
                </button>
              )}
            </p>
          )}
          {now === 'result' && out && <CodeEditor value={out.text} language={html ? 'html' : out.method === 'text' ? 'text' : 'xml'} readOnly label="Result" testId="xj-result" />}
          {now === 'page' && out && <PreviewFrame html={out.text} title="The result as a page" testId="xj-page" />}
          {now === 'files' &&
            out?.others.map((f) => (
              <details key={f.href} class="xj-file" open={out.others.length === 1}>
                <summary>
                  {f.href} <span class="is-muted">{f.text.length} characters</span>
                </summary>
                <button type="button" class="button button-small" onClick={() => api.add(f.href, f.text, { replace: true, open: false })}>
                  Keep in the project
                </button>
                <pre>{f.text}</pre>
              </details>
            ))}
          {now === 'messages' && (
            <ul class="xj-messages">
              {out?.messages.map((m, i) => (
                <li key={i} class={`is-${m.kind}`}>
                  <span>{m.text}</span>
                  {m.offset !== undefined && (
                    <button type="button" class="xj-link" onClick={() => api.goTo(m.file, m.offset ?? 0)}>
                      {m.file}
                    </button>
                  )}
                </li>
              ))}
              {!out?.messages.length && <li class="is-muted">The stylesheet said nothing. xsl:message and trace() write here.</li>}
            </ul>
          )}
          {now === 'profile' && <Profile api={api} rows={out?.profile ?? []} />}
          {now === 'debug' && <DebugPanel api={api} debug={debug} stops={stops} source={source} params={params} />}
        </div>
      </div>
    </div>
  );
}

function Profile({ api, rows }: { api: StudioApi; rows: ProfileRow[] }) {
  const all = rows.reduce((n, r) => n + r.ms, 0) || 1;
  if (!rows.length) return <p class="is-muted">Run the stylesheet to see where its time goes.</p>;
  return (
    <table class="xj-list">
      <thead>
        <tr>
          <th scope="col">Template or function</th>
          <th scope="col">Runs</th>
          <th scope="col">Steps</th>
          <th scope="col">Time of its own</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={`${r.file}${r.offset}`}>
            <td>
              <button type="button" class="xj-link" onClick={() => api.goTo(r.file, r.offset)}>
                {r.what}
              </button>
            </td>
            <td>{r.calls}</td>
            <td>{r.steps}</td>
            <td>
              <span class="xj-share" style={{ '--share': `${(r.ms / all) * 100}%` }}>
                {r.ms.toFixed(1)} ms
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* -------------------------------------------------------------------- the debugger -- */

interface Debug {
  run: Run | null;
  stop: Stop | null;
  done: Results | null;
  error: string;
  busy: boolean;
  start: (source: StudioFile | null, params: Params, toFirst: boolean) => void;
  go: (how: 'into' | 'over' | 'out' | 'run') => void;
  end: () => void;
}

function useDebugger(api: StudioApi, view: { current: EditorView | null }, breakpoints: number[]): Debug {
  const [state, setState] = useState<{ run: Run | null; stop: Stop | null; done: Results | null; error: string; busy: boolean }>({ run: null, stop: null, done: null, error: '', busy: false });
  const steps = useRef<Steps | null>(null);
  const live = useRef(0);
  const last = useRef<{ line: number; file: string } | null>(null);
  const files = useRef(api.project.files);
  files.current = api.project.files;
  const text = (name: string) => files.current.find((f) => f.name === name)?.text ?? '';
  const lineOf = (s: Stop) => lineColumn(text(s.file), s.offset).line;
  const inside = (outer: XElement, el: XElement) => {
    for (let n: XElement | null = el; n; n = n.parentNode as XElement | null) if (n === outer) return true;
    return false;
  };
  const marks = useRef(breakpoints);
  marks.current = breakpoints;

  const go = (how: 'into' | 'over' | 'out' | 'run', run = state.run, from = state.stop) => {
    const s = steps.current;
    if (!s || !run) return;
    const mine = ++live.current;
    const began = Date.now();
    // Frames change as it runs, so where it stood is kept.
    const depth = from?.depth ?? 0;
    const at = from?.el ?? null;
    setState((x) => ({ ...x, busy: true }));
    const slice = () => {
      if (mine !== live.current) return;
      const until = performance.now() + 25;
      try {
        for (;;) {
          const stop = s.next();
          if (!stop) {
            setState({ run: null, stop: null, done: run.results(), error: '', busy: false });
            steps.current = null;
            return;
          }
          const line = lineOf(stop);
          const newLine = last.current?.line !== line || last.current.file !== stop.file || stop.el === at;
          const hit = stop.file === api.file.name && marks.current.includes(line) && newLine;
          last.current = { line, file: stop.file };
          const there =
            how === 'into' || (how === 'over' && (stop.depth < depth || (stop.depth === depth && (!at || !inside(at, stop.el) || stop.el === at)))) || (how === 'out' && stop.depth < depth);
          if (there || hit) {
            const kept: Stop = { ...stop, frames: stop.frames.map((f): Frame => ({ ...f })) };
            setState({ run, stop: kept, done: null, error: '', busy: false });
            if (stop.file === api.file.name) show(view.current, stop.offset);
            return;
          }
          if (performance.now() > until) break;
        }
      } catch (error) {
        steps.current = null;
        setState({ run: null, stop: null, done: null, error: (error as Error).message, busy: false });
        if (error instanceof XsltError && error.file === api.file.name && error.offset !== undefined) show(view.current, error.offset);
        return;
      }
      if (Date.now() - began > 60_000) {
        setState({ run: null, stop: null, done: null, error: 'It ran for a minute without reaching a stop.', busy: false });
        return;
      }
      setTimeout(slice, 0);
    };
    slice();
  };
  return {
    ...state,
    start: (source, params, toFirst) => {
      try {
        last.current = null;
        const run = prepare({ xml: source, xslt: api.file.name, files: files.current, params: Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '')) });
        run.until = Date.now() + 60_000;
        steps.current = new Steps(run.go());
        setState({ run, stop: null, done: null, error: '', busy: true });
        go(toFirst ? 'into' : 'run', run, null);
      } catch (error) {
        setState({ run: null, stop: null, done: null, error: (error as Error).message, busy: false });
      }
    },
    go: (how) => go(how),
    end: () => {
      live.current++;
      steps.current = null;
      setState({ run: null, stop: null, done: null, error: '', busy: false });
    },
  };
}
function show(view: EditorView | null, offset: number) {
  if (!view) return;
  const line = view.state.doc.lineAt(Math.min(offset, view.state.doc.length));
  const word = /^<[^\s>]+/.exec(view.state.sliceDoc(offset, line.to))?.[0].length ?? 1;
  view.dispatch({ selection: { anchor: Math.min(offset + word, line.to), head: offset }, scrollIntoView: true });
}

const said = (items: Item[]): string => {
  if (!items.length) return 'nothing';
  const text = items.slice(0, 20).map(describe).join(', ');
  return items.length > 20 ? `${text}, … (${items.length})` : text.length > 400 ? `${text.slice(0, 397)}...` : text;
};
const variablesOf = (vars: Scope): { name: string; value: string }[] => {
  const out: { name: string; value: string }[] = [];
  for (let s = vars; s; s = s.up) {
    if (out.some((o) => o.name === s?.name)) continue;
    let value = '';
    try {
      value = said(s.value);
    } catch (error) {
      value = (error as Error).message;
    }
    out.push({ name: s.name.replace(/^\{[^}]*\}/, ''), value });
  }
  return out;
};

function DebugPanel({ api, debug, stops, source, params }: { api: StudioApi; debug: Debug; stops: number[]; source: StudioFile | null; params: Params }) {
  const [watch, setWatch] = useState('');
  const { stop, run } = debug;
  const line = stop ? lineColumn(api.project.files.find((f) => f.name === stop.file)?.text ?? '', stop.offset).line : 0;
  const watched = useMemo(() => {
    if (!stop || !run || !watch.trim()) return '';
    try {
      const env = run.sheet.env(stop.el);
      return said(
        compileText(
          watch,
          env,
        )({ item: stop.item, pos: stop.pos, size: stop.size, vars: stop.vars, host: { run, current: stop.item, mode: '', tunnel: new Map(), trace: () => {} }, compat: env.compat, now: new Date() }),
      );
    } catch (error) {
      return (error as Error).message;
    }
  }, [stop, watch]);
  return (
    <div class="xj-debug">
      <div class="xj-bar">
        {!run ? (
          <>
            <button type="button" class="button button-small button-primary" onClick={() => debug.start(source, params, true)}>
              Start, step by step
            </button>
            <button type="button" class="button button-small" disabled={!stops.length} onClick={() => debug.start(source, params, false)}>
              Run to the first stop
            </button>
          </>
        ) : (
          <>
            <button type="button" class="button button-small button-primary" disabled={debug.busy} onClick={() => debug.go('into')}>
              Next step
            </button>
            <button type="button" class="button button-small" disabled={debug.busy} onClick={() => debug.go('over')}>
              Step over
            </button>
            <button type="button" class="button button-small" disabled={debug.busy} onClick={() => debug.go('out')}>
              Step out
            </button>
            <button type="button" class="button button-small" disabled={debug.busy} onClick={() => debug.go('run')}>
              Run on
            </button>
            <button type="button" class="button button-small button-danger" onClick={debug.end}>
              End
            </button>
          </>
        )}
      </div>
      <p class="is-muted">{stops.length ? `Stops at line ${[...stops].sort((a, b) => a - b).join(', ')}.` : 'Click beside a line number in the stylesheet to stop there.'}</p>
      {debug.error && <p class="tool-note is-error">{debug.error}</p>}
      {debug.done && (
        <>
          <p>It has finished. This is the result:</p>
          <pre data-testid="xj-debug-result">{debug.done.text}</pre>
        </>
      )}
      {stop && run && (
        <>
          <p data-testid="xj-stopped">
            Stopped before <code>&lt;{stop.el.nodeName}&gt;</code> at line {line}
            {stop.file !== api.file.name ? ` of ${stop.file}` : ''}.
          </p>
          <h4>At</h4>
          <p>
            <code>{stop.item === undefined ? 'nothing' : describe(stop.item)}</code> <span class="is-muted">{stop.size > 1 ? `${stop.pos} of ${stop.size}` : ''}</span>
          </p>
          <h4>Variables</h4>
          <table class="xj-list">
            <tbody>
              {variablesOf(stop.vars).map((v) => (
                <tr key={v.name}>
                  <th scope="row">${v.name}</th>
                  <td>
                    <code>{v.value}</code>
                  </td>
                </tr>
              ))}
              {!stop.vars && (
                <tr>
                  <td class="is-muted">None here.</td>
                </tr>
              )}
            </tbody>
          </table>
          <label class="xj-prop">
            Work out an XPath here
            <input class="input input-mono" type="text" placeholder="count(*)" value={watch} onInput={(e) => setWatch(e.currentTarget.value)} />
          </label>
          {watched && <code>{watched}</code>}
          <h4>Called from</h4>
          <ol class="xj-stack">
            {[...stop.frames].reverse().map((f, i) => (
              <li key={i}>
                {f.what || nameOfPart(f.el)}
                {f.item !== undefined && <span class="is-muted"> for {describe(f.item)}</span>}
              </li>
            ))}
          </ol>
          <h4>Result so far</h4>
          <pre>{soFar(run)}</pre>
        </>
      )}
    </div>
  );
}
function soFar(run: Run): string {
  try {
    return run.results().text.trim() || 'Nothing yet.';
  } catch {
    return 'Nothing yet.';
  }
}

/* --------------------------------------------------------------------------- XQuery -- */

export function XQueryView({ api }: { api: StudioApi }) {
  const [out, setOut] = useState<{ items: string[]; changed: string | null; milliseconds: number } | null>(null);
  const [wrong, setWrong] = useState('');
  const [busy, setBusy] = useState(false);
  const source = sourceOf(api);
  const turn = useRef(0);
  const run = async () => {
    const mine = ++turn.current;
    setBusy(true);
    try {
      const r = await startJob({ task: 'xquery', query: api.file.text, file: source && { name: source.name, text: source.text }, files: api.project.files.map(({ name, text }) => ({ name, text })) });
      if (mine !== turn.current) return;
      setOut(r);
      setWrong('');
    } catch (error) {
      if (mine === turn.current && (error as Error).name !== 'AbortError') setWrong((error as Error).message);
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  };
  useEffect(() => {
    const timer = setTimeout(() => void run(), 600);
    return () => clearTimeout(timer);
  }, [api.file.text, source?.id, source?.text]);
  const text = out ? (out.changed ?? out.items.join('\n')) : '';
  return (
    <div class="xj-run">
      <div class="xj-bar">
        <SourceChoice api={api} empty="no document" />
        <button type="button" class="button button-small button-primary" disabled={busy} onClick={() => void run()}>
          {busy ? 'Running…' : 'Run'}
        </button>
        {busy && (
          <button type="button" class="button button-small" onClick={() => stopJobs()}>
            Stop
          </button>
        )}
        <span class="xj-gap" />
        {out && (
          <span class="is-muted">
            {out.changed === null ? `${out.items.length} ${out.items.length === 1 ? 'result' : 'results'}, ` : ''}
            {Math.max(1, Math.round(out.milliseconds))} ms
          </span>
        )}
      </div>
      <div class="xj-two">
        <TextView api={api} />
        <div class="xj-out">
          <div class="xj-bar">
            <strong>{out?.changed !== null && out ? 'The document after the changes' : 'Result'}</strong>
            <span class="xj-gap" />
            {out?.changed && source && (
              <button type="button" class="button button-small button-primary" onClick={() => api.edit(source.id, out.changed ?? '')}>
                Put it in {source.name}
              </button>
            )}
            <button type="button" class="button button-small" disabled={!text} onClick={() => api.add(`${api.file.name.replace(/\.[^.]*$/, '')}-result.xml`, text, { open: true, replace: true })}>
              Keep
            </button>
            <button type="button" class="button button-small" disabled={!text} onClick={() => copyOut(text)}>
              Copy
            </button>
          </div>
          {wrong && (
            <pre class="tool-note is-error" role="alert">
              {wrong}
            </pre>
          )}
          {out && <CodeEditor value={text} language="xml" readOnly label="Result" testId="xj-result" />}
        </div>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------------- Schematron -- */

export function RulesView({ api }: { api: StudioApi }) {
  const source = sourceOf(api);
  const [phase, setPhase] = useState('');
  const result = useMemo((): SchematronResult | string | null => {
    if (!source) return null;
    const p = parsed(source);
    if (!p.read) return `${source.name}: ${p.mistake?.message ?? 'this is not XML.'}`;
    try {
      return runSchematron(api.file.text, p.read, { phase: phase || undefined, load: (href) => ({ doc: readXml(api.project.files.find((f) => f.name === href)?.text ?? '').doc }) });
    } catch (error) {
      return (error as Error).message;
    }
  }, [api.file.text, source?.text, source?.id, phase]);
  const phases = useMemo(() => {
    try {
      return phasesOf(api.file.text);
    } catch {
      return [];
    }
  }, [api.file.text]);
  const lines = (f: Finding) => (source && f.start !== undefined ? lineColumn(source.text, f.start).line : 0);
  const failed = typeof result === 'object' && result ? result.findings.filter((f) => f.kind === 'assert' || /error|fatal/i.test(f.role)) : [];
  const report = () => {
    if (typeof result !== 'object' || !result || !source) return;
    const body = result.findings.map((f) => `${source.name}:${lines(f)}  ${f.kind === 'assert' ? 'FAILED' : 'NOTE'}  ${f.text}  (${f.path})`).join('\n');
    void attempt(async () => void (await saveFile(`${source.name}-report.txt`, `${result.title}\n${result.checks} checks, ${result.findings.length} findings\n\n${body}\n`, 'text/plain')));
  };
  return (
    <div class="xj-run">
      <div class="xj-bar">
        <SourceChoice api={api} empty="Choose a document" />
        {phases.length > 0 && (
          <label class="xj-field">
            Phase
            <select class="input" value={phase} onChange={(e) => setPhase(e.currentTarget.value)}>
              <option value="">usual</option>
              <option value="#ALL">all rules</option>
              {phases.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.id}
                </option>
              ))}
            </select>
          </label>
        )}
        <span class="xj-gap" />
        {typeof result === 'object' && result && (
          <button type="button" class="button button-small" onClick={report}>
            Save report
          </button>
        )}
      </div>
      <div class="xj-two">
        <TextView api={api} />
        <div class="xj-out" aria-live="polite">
          {typeof result === 'string' && <p class="tool-note is-error">{result}</p>}
          {!result && <p class="is-muted">Choose the document these rules are for.</p>}
          {typeof result === 'object' && result && (
            <>
              <p data-testid="xj-rules">
                <strong class={failed.length ? 'is-bad' : 'is-ok'}>{failed.length ? `${failed.length} ${failed.length === 1 ? 'check fails' : 'checks fail'}.` : 'Every check holds.'}</strong>{' '}
                <span class="is-muted">
                  {result.checks} {result.checks === 1 ? 'check' : 'checks'} in {result.fired} {result.fired === 1 ? 'place' : 'places'}
                  {result.title ? `, ${result.title}` : ''}
                </span>
              </p>
              <ul class="xj-findings">
                {result.findings.map((f, i) => (
                  <li key={i} class={`is-${f.kind}${f.role ? ` role-${f.role.toLowerCase().replace(/[^a-z]/g, '')}` : ''}`}>
                    <p>{f.text}</p>
                    {f.diagnostics.map((d) => (
                      <p key={d} class="is-muted">
                        {d}
                      </p>
                    ))}
                    <p class="is-muted">
                      <button type="button" class="xj-link" onClick={() => source && api.goTo(source.name, f.start ?? 0)}>
                        {source?.name}, line {lines(f)}
                      </button>{' '}
                      {f.path}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
