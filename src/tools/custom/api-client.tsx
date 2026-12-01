/**
 * API Client: collections of HTTP requests in folders, environments and {{variables}},
 * auth (Basic, Bearer, API key, Digest, OAuth 2.0, AWS Signature), bodies (JSON, forms,
 * multipart with files, binary, GraphQL), pre-request and test scripts with Postman's pm
 * API, a collection runner with data files, history, cookies, code snippets, and import
 * and export for Postman, Insomnia, OpenAPI, HAR and cURL.  Requests go out through the
 * desktop shell, so the web view's cross-origin rules do not apply.
 */

import Papa from 'papaparse';
import { useMemo, useState } from 'preact/hooks';
import { importText, SNIPPET_LANGUAGES, type SnippetLanguage, snippet, toCurl, toInsomnia, toPostman, toPostmanEnvironment } from '../../lib/api/formats';
import {
  addItem,
  type Collection,
  cloneItem,
  type Environment,
  effectiveAuth,
  emptyWorkspace,
  type Folder,
  HISTORY_LIMIT,
  type Item,
  type Located,
  locate,
  METHODS,
  newCollection,
  newFolder,
  newId,
  newRequest,
  queryOf,
  type RequestItem,
  requestsIn,
  syncPathVars,
  updateItem,
  type Workspace,
  withQuery,
} from '../../lib/api/model';
import { applyScopes, type Execution, execute, type RunStep, runCollection, scopesOf } from '../../lib/api/run';
import { headerLines, prepare } from '../../lib/api/send';
import { namesIn, type Scopes } from '../../lib/api/vars';
import { errorMessage } from '../../lib/errors';
import { useDocument } from '../../lib/kv-store';
import { copyText, isDesktop, pickFile, readTextFile, saveFile } from '../../platform';
import { netFor } from '../../platform/net';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool, type Values } from '../types';
import { AuthEditor, BodyEditor, Editor, PairTable, plainPair } from './_api-parts';
import { usePersistentState } from './_shared';

type View = { kind: 'item'; id: string } | { kind: 'scratch' } | { kind: 'environments' } | { kind: 'runner'; id: string } | { kind: 'import' } | { kind: 'cookies' } | { kind: 'none' };

interface Ui {
  readonly view: View;
  readonly side: 'collections' | 'history';
  readonly open: readonly string[];
}

const readUi = (stored: Values | undefined): Ui => {
  const view = stored?.view as View | undefined;
  return {
    view: view && typeof view === 'object' && typeof view.kind === 'string' && view.kind !== 'scratch' && view.kind !== 'import' ? view : { kind: 'none' },
    side: stored?.side === 'history' ? 'history' : 'collections',
    open: Array.isArray(stored?.open) ? (stored.open as unknown[]).filter((v): v is string => typeof v === 'string').slice(-200) : [],
  };
};
const writeUi = (ui: Ui): Values => ({ view: ui.view as unknown as Values[string], side: ui.side, open: [...ui.open] });

function validWorkspace(stored: unknown): Workspace | null {
  if (!stored || typeof stored !== 'object') return null;
  const w = stored as Partial<Workspace>;
  if (w.version !== 1 || !Array.isArray(w.collections)) return null;
  return { ...emptyWorkspace(), ...w } as Workspace;
}

/** A small collection to start from: requests to httpbin-style endpoints, with a test. */
function starter(): Workspace {
  const collection = newCollection({
    name: 'Getting started',
    description: 'A few requests to try. Variables such as {{base}} come from the collection, the environment you choose, or globals.',
    variables: [{ key: 'base', value: 'https://httpbin.org', enabled: true }],
    items: [
      newRequest({
        name: 'Get JSON',
        url: '{{base}}/json',
        headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
        scripts: { pre: '', test: "pm.test('Status is 200', () => pm.response.to.have.status(200));\npm.test('Answer is JSON', () => pm.response.to.be.json);" },
      }),
      newRequest({
        name: 'Post a form',
        method: 'POST',
        url: '{{base}}/post',
        body: { mode: 'json', text: '{\n  "visitor": "{{$randomFullName}}",\n  "id": "{{$guid}}"\n}', form: [], graphql: { query: '', variables: '' } },
      }),
      newRequest({ name: 'Basic auth', url: '{{base}}/basic-auth/curator/vitm', auth: { type: 'basic', username: 'curator', password: 'vitm' } }),
    ],
  });
  return { ...emptyWorkspace(), collections: [collection] };
}

const STATUS_TONE = (status: number) => (status < 300 ? 'pill-ok' : status < 400 ? 'pill-info' : status < 500 ? 'pill-warn' : 'pill-bad');
const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} kB` : `${(n / 1048576).toFixed(1)} MB`);

export function ApiClient({ toolId }: { toolId: string }) {
  const [workspace, setWorkspace, ready] = useDocument<Workspace>('api-client', starter, validWorkspace);
  const [ui, setUi] = usePersistentState<Ui>(toolId, readUi, writeUi);
  const [scratch, setScratch] = useState<RequestItem>(() => newRequest({ name: 'Unsaved request' }));
  const [results, setResults] = useState<Record<string, Execution>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const view = ui.view;
  const setView = (next: View) => setUi((u) => ({ ...u, view: next }));
  const located = view.kind === 'item' ? locate(workspace, view.id) : null;
  const toggle = (id: string) => setUi((u) => ({ ...u, open: u.open.includes(id) ? u.open.filter((x) => x !== id) : [...u.open, id] }));

  const addRequest = (parentId?: string) => {
    let target = parentId;
    let next = workspace;
    if (!target) {
      const first = workspace.collections[0];
      if (first) target = first.id;
      else {
        const created = newCollection({ name: 'My requests' });
        next = { ...next, collections: [created] };
        target = created.id;
      }
    }
    const request = newRequest();
    setWorkspace(addItem(next, target, request));
    setUi((u) => ({ ...u, view: { kind: 'item', id: request.id }, open: [...u.open, target as string] }));
  };

  /** Sends one request (saved or the unsaved one), keeping what scripts changed and the history. */
  const sendRequest = async (request: RequestItem, place: Located | null) => {
    setBusy(request.id);
    try {
      const temporary = place ? null : newCollection({ name: 'Unsaved', items: [request] });
      const base = temporary ? { ...workspace, collections: [...workspace.collections, temporary] } : workspace;
      const where = place ?? (locate(base, request.id) as Located);
      const result = await execute(base, where, { transport: netFor });
      setResults((r) => ({ ...r, [request.id]: result }));
      setWorkspace((w) => {
        let next = applyScopes(w, where.collection.id, result.scopes);
        next = { ...next, cookies: result.cookies };
        if (result.sent) {
          const entry = { id: newId(), at: Date.now(), status: result.sent.response.status, ms: result.sent.ms, size: result.sent.bytes.length, request };
          next = { ...next, history: [entry, ...next.history].slice(0, HISTORY_LIMIT) };
        }
        return next;
      });
      if (result.error) notify(result.error, 'error');
    } finally {
      setBusy(null);
    }
  };

  const environment = workspace.environments.find((e) => e.id === workspace.activeEnvironment);

  return (
    <div class="ws ac" data-testid="api-client">
      <aside class="ws-side ac-side">
        <div class="ws-toolbar">
          <button
            type="button"
            class="button button-small button-primary"
            onClick={() => addRequest(located ? (located.item.kind === 'folder' ? located.item.id : (located.folders.at(-1)?.id ?? located.collection.id)) : undefined)}
            data-testid="ac-new-request"
          >
            New request
          </button>
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              const created = newCollection();
              setWorkspace((w) => ({ ...w, collections: [...w.collections, created] }));
              setView({ kind: 'item', id: created.id });
            }}
            data-testid="ac-new-collection"
          >
            New collection
          </button>
          <button type="button" class="button button-small" onClick={() => setView({ kind: 'import' })} data-testid="ac-import">
            Import
          </button>
        </div>
        <label class="ac-env">
          <span class="control-label">Environment</span>
          <select
            class="input"
            value={workspace.activeEnvironment ?? ''}
            onChange={(e) => setWorkspace((w) => ({ ...w, activeEnvironment: e.currentTarget.value || null }))}
            data-testid="ac-environment"
          >
            <option value="">No environment</option>
            {workspace.environments.map((env) => (
              <option key={env.id} value={env.id}>
                {env.name}
              </option>
            ))}
          </select>
          <button type="button" class="button button-small button-quiet" onClick={() => setView({ kind: 'environments' })} data-testid="ac-manage-environments">
            Manage
          </button>
        </label>
        <div class="segmented segmented-small" role="radiogroup" aria-label="Show">
          {(['collections', 'history'] as const).map((side) => (
            <button
              key={side}
              type="button"
              role="radio"
              aria-checked={ui.side === side}
              class={ui.side === side ? 'is-active' : ''}
              onClick={() => setUi((u) => ({ ...u, side }))}
              data-testid={`ac-side-${side}`}
            >
              {side === 'collections' ? 'Collections' : `History (${workspace.history.length})`}
            </button>
          ))}
        </div>
        {ui.side === 'collections' ? (
          <ul class="ws-tree ac-tree" data-testid="ac-tree">
            {!ready && <li class="ws-muted">Loading…</li>}
            {workspace.collections.map((collection) => (
              <TreeNode
                key={collection.id}
                node={collection}
                isCollection
                open={ui.open}
                toggle={toggle}
                selected={view.kind === 'item' ? view.id : ''}
                onSelect={(id) => setView({ kind: 'item', id })}
                results={results}
              />
            ))}
            {ready && workspace.collections.length === 0 && <li class="ws-muted">No collections yet: make one, or import from Postman, Insomnia, OpenAPI or cURL.</li>}
          </ul>
        ) : (
          <ul class="ac-history" data-testid="ac-history">
            {workspace.history.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => {
                    setScratch({ ...entry.request, id: newId(), name: entry.request.name });
                    setView({ kind: 'scratch' });
                  }}
                >
                  <span class={`ac-method m-${entry.request.method.toLowerCase()}`}>{entry.request.method}</span>
                  <span class="ac-history-url">{entry.request.url || '(no address)'}</span>
                  <span class={`pill ${STATUS_TONE(entry.status)}`}>{entry.status}</span>
                  <span class="ws-muted">{new Date(entry.at).toLocaleTimeString()}</span>
                </button>
              </li>
            ))}
            {workspace.history.length === 0 && <li class="ws-muted">Requests you send are listed here.</li>}
            {workspace.history.length > 0 && (
              <li>
                <button type="button" class="button button-small button-quiet" onClick={() => setWorkspace((w) => ({ ...w, history: [] }))}>
                  Clear history
                </button>
              </li>
            )}
          </ul>
        )}
        <div class="ws-toolbar">
          <button type="button" class="button button-small button-quiet" onClick={() => setView({ kind: 'cookies' })} data-testid="ac-cookies">
            Cookies ({workspace.cookies.length})
          </button>
        </div>
      </aside>
      <section class="ws-main ac-main">
        {view.kind === 'item' && located && located.item.kind === 'request' && (
          <RequestView
            key={located.item.id}
            request={located.item}
            located={located}
            workspace={workspace}
            onChange={(next) => setWorkspace((w) => updateItem(w, next.id, () => next))}
            onSend={(r) => sendRequest(r, locate(workspace, r.id))}
            onDelete={() => {
              setWorkspace((w) => updateItem(w, located.item.id, () => null));
              setView({ kind: 'none' });
            }}
            onDuplicate={() => {
              const copy = { ...cloneItem(located.item as RequestItem), name: `${located.item.name} copy` };
              setWorkspace((w) => addItem(w, located.folders.at(-1)?.id ?? located.collection.id, copy));
              setView({ kind: 'item', id: copy.id });
            }}
            busy={busy === located.item.id}
            result={results[located.item.id]}
          />
        )}
        {view.kind === 'item' && located && located.item.kind === 'folder' && (
          <ContainerView
            key={located.item.id}
            node={located.item}
            workspace={workspace}
            collection={located.collection}
            onChange={(next) => setWorkspace((w) => updateItem(w, next.id, () => next as Folder))}
            onDelete={() => {
              setWorkspace((w) => updateItem(w, located.item.id, () => null));
              setView({ kind: 'none' });
            }}
            onAdd={(item) => {
              setWorkspace((w) => addItem(w, located.item.id, item));
              setUi((u) => ({ ...u, open: [...u.open, located.item.id], view: { kind: 'item', id: item.id } }));
            }}
            onRun={() => setView({ kind: 'runner', id: located.item.id })}
          />
        )}
        {view.kind === 'item' && !located && workspace.collections.some((c) => c.id === view.id) && (
          <ContainerView
            key={view.id}
            node={workspace.collections.find((c) => c.id === view.id) as Collection}
            workspace={workspace}
            collection={workspace.collections.find((c) => c.id === view.id) as Collection}
            onChange={(next) => setWorkspace((w) => ({ ...w, collections: w.collections.map((c) => (c.id === next.id ? (next as Collection) : c)) }))}
            onDelete={() => {
              setWorkspace((w) => ({ ...w, collections: w.collections.filter((c) => c.id !== view.id) }));
              setView({ kind: 'none' });
            }}
            onAdd={(item) => {
              setWorkspace((w) => addItem(w, view.id, item));
              setUi((u) => ({ ...u, open: [...u.open, view.id], view: { kind: 'item', id: item.id } }));
            }}
            onRun={() => setView({ kind: 'runner', id: view.id })}
          />
        )}
        {view.kind === 'scratch' && (
          <RequestView
            key={scratch.id}
            request={scratch}
            located={null}
            workspace={workspace}
            onChange={setScratch}
            onSend={(r) => sendRequest(r, null)}
            busy={busy === scratch.id}
            result={results[scratch.id]}
            onSave={(collectionId) => {
              const saved = { ...scratch, id: newId() };
              setWorkspace((w) => addItem(w, collectionId, saved));
              setView({ kind: 'item', id: saved.id });
            }}
          />
        )}
        {view.kind === 'environments' && <EnvironmentsView workspace={workspace} onChange={setWorkspace} />}
        {view.kind === 'runner' && <RunnerView workspace={workspace} targetId={view.id} onWorkspace={setWorkspace} />}
        {view.kind === 'import' && (
          <ImportView
            onImport={(imported) => {
              setWorkspace((w) => ({ ...w, collections: [...w.collections, ...imported.collections], environments: [...w.environments, ...imported.environments] }));
              const first = imported.collections[0];
              setView(first ? { kind: 'item', id: first.id } : { kind: 'environments' });
            }}
          />
        )}
        {view.kind === 'cookies' && <CookiesView workspace={workspace} onChange={setWorkspace} />}
        {(view.kind === 'none' || (view.kind === 'item' && !located && !workspace.collections.some((c) => c.id === view.id))) && (
          <div class="ac-empty">
            <p>Choose a request on the left, or start a new one.</p>
            <div class="ws-toolbar">
              <button type="button" class="button button-primary" onClick={() => addRequest()}>
                New request
              </button>
              <button type="button" class="button" onClick={() => setView({ kind: 'import' })}>
                Import a collection
              </button>
            </div>
            {!isDesktop && <p class="ws-muted">Sending requests needs the Benchtop desktop app; here you can build collections, import and export them, and write code from them.</p>}
            {environment && <p class="ws-muted">Environment: {environment.name}</p>}
          </div>
        )}
      </section>
    </div>
  );
}

/* --------------------------------------------------------------------- tree -- */

function TreeNode({
  node,
  isCollection = false,
  open,
  toggle,
  selected,
  onSelect,
  results,
}: {
  node: Collection | Item;
  isCollection?: boolean;
  open: readonly string[];
  toggle: (id: string) => void;
  selected: string;
  onSelect: (id: string) => void;
  results: Record<string, Execution>;
}) {
  if (!isCollection && (node as Item).kind === 'request') {
    const request = node as RequestItem;
    const result = results[request.id];
    return (
      <li>
        <button type="button" class={selected === request.id ? 'is-active' : ''} onClick={() => onSelect(request.id)} data-testid="ac-tree-request">
          <span class={`ac-method m-${request.method.toLowerCase()}`}>{request.method}</span> {request.name}
          {result?.sent && <span class="ws-muted"> {result.sent.response.status}</span>}
        </button>
      </li>
    );
  }
  const container = node as Collection | Folder;
  const isOpen = open.includes(container.id);
  return (
    <li>
      <div class="ac-tree-row">
        <button type="button" class="ac-caret" aria-expanded={isOpen} aria-label={`${isOpen ? 'Close' : 'Open'} ${container.name}`} onClick={() => toggle(container.id)}>
          {isOpen ? '▾' : '▸'}
        </button>
        <button type="button" class={selected === container.id ? 'is-active' : ''} onClick={() => onSelect(container.id)} data-testid={isCollection ? 'ac-tree-collection' : 'ac-tree-folder'}>
          {isCollection ? '' : '📁 '}
          {container.name}
          <span class="ws-muted"> {requestsIn(container.items).length}</span>
        </button>
      </div>
      {isOpen && container.items.length > 0 && (
        <ul>
          {container.items.map((child) => (
            <TreeNode key={child.id} node={child} open={open} toggle={toggle} selected={selected} onSelect={onSelect} results={results} />
          ))}
        </ul>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ request -- */

type RequestTab = 'params' | 'headers' | 'body' | 'auth' | 'scripts' | 'settings' | 'docs';

function RequestView({
  request,
  located,
  workspace,
  onChange,
  onSend,
  onDelete,
  onDuplicate,
  onSave,
  busy,
  result,
}: {
  request: RequestItem;
  located: Located | null;
  workspace: Workspace;
  onChange: (request: RequestItem) => void;
  onSend: (request: RequestItem) => Promise<void>;
  onDelete?: () => void;
  onDuplicate?: () => void;
  onSave?: (collectionId: string) => void;
  busy: boolean;
  result: Execution | undefined;
}) {
  const [tab, setTab] = useState<RequestTab>(request.body.mode !== 'none' ? 'body' : 'params');
  const [code, setCode] = useState<SnippetLanguage | null>(null);
  const set = (patch: Partial<RequestItem>) => onChange({ ...request, ...patch });
  const collection = located?.collection;
  const scopes: Scopes = useMemo(() => scopesOf(workspace, collection ?? newCollection()), [workspace, collection]);
  const params = queryOf(request.url);
  const missing = useMemo(() => {
    const names = new Set([...namesIn(request.url), ...request.headers.filter((h) => h.enabled).flatMap((h) => namesIn(`${h.key}${h.value}`)), ...namesIn(request.body.text)]);
    return [...names].filter((n) => !(n in scopes.environment || n in scopes.collection || n in scopes.globals));
  }, [request, scopes]);
  const counts: Record<RequestTab, number> = {
    params: params.length + request.paramsOff.length + request.pathVars.length,
    headers: request.headers.length,
    body: request.body.mode === 'none' ? 0 : 1,
    auth: request.auth.type === 'inherit' || request.auth.type === 'none' ? 0 : 1,
    scripts: (request.scripts.pre.trim() ? 1 : 0) + (request.scripts.test.trim() ? 1 : 0),
    settings: 0,
    docs: request.description ? 1 : 0,
  };
  const codeText = useMemo(() => {
    if (!code) return '';
    try {
      const auth = located ? effectiveAuth(located) : request.auth.type === 'inherit' ? { type: 'none' as const } : request.auth;
      const p = prepare(request, auth, scopes, workspace.cookies);
      return snippet(toCurl({ method: p.method, url: p.url, headers: p.headers, body: p.body, insecure: request.settings.insecure, follow: request.settings.follow }), code);
    } catch (error) {
      return `// ${errorMessage(error)}`;
    }
  }, [code, request, located, scopes, workspace.cookies]);

  return (
    <div class="ac-request" data-testid="ac-request">
      <div class="ws-toolbar">
        <input class="ws-title grow" value={request.name} aria-label="Request name" onInput={(e) => set({ name: e.currentTarget.value })} data-testid="ac-request-name" />
        {onSave && workspace.collections.length > 0 && (
          <select
            class="input"
            value=""
            aria-label="Save into a collection"
            onChange={(e) => {
              if (e.currentTarget.value) onSave(e.currentTarget.value);
            }}
          >
            <option value="">Save to…</option>
            {workspace.collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        {onDuplicate && (
          <button type="button" class="button button-small" onClick={onDuplicate}>
            Duplicate
          </button>
        )}
        {onDelete && (
          <button type="button" class="button button-small button-quiet" onClick={onDelete} data-testid="ac-request-delete">
            Delete
          </button>
        )}
      </div>
      {located && (
        <p class="ws-muted ac-crumbs">
          {[located.collection.name, ...located.folders.map((f) => f.name)].join(' / ')}
          {located.collection.scriptsAllowed ? '' : ' · scripts off for this collection'}
        </p>
      )}
      <form
        class="ac-urlbar"
        onSubmit={(e) => {
          e.preventDefault();
          void onSend(request);
        }}
      >
        <select
          class={`input ac-method-select m-${request.method.toLowerCase()}`}
          value={METHODS.includes(request.method as (typeof METHODS)[number]) ? request.method : 'other'}
          aria-label="Method"
          onChange={(e) => set({ method: e.currentTarget.value === 'other' ? 'PROPFIND' : e.currentTarget.value })}
          data-testid="ac-method"
        >
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
          <option value="other">Other…</option>
        </select>
        {!METHODS.includes(request.method as (typeof METHODS)[number]) && (
          <input class="input mono ac-custom-method" value={request.method} aria-label="Method name" onInput={(e) => set({ method: e.currentTarget.value.toUpperCase() })} />
        )}
        <input
          class="input mono grow"
          value={request.url}
          placeholder="https://api.example.org/items?page=1 or {{base}}/items/:id"
          aria-label="Address"
          spellcheck={false}
          onInput={(e) => {
            const url = e.currentTarget.value;
            set({ url, pathVars: syncPathVars(url, request.pathVars) });
          }}
          data-testid="ac-url"
        />
        <button type="submit" class="button button-primary" disabled={busy} data-testid="ac-send">
          {busy ? 'Sending…' : 'Send'}
        </button>
        <button type="button" class="button" aria-pressed={code !== null} onClick={() => setCode(code ? null : 'curl')} data-testid="ac-code">
          Code
        </button>
      </form>
      {missing.length > 0 && <p class="ws-muted ac-missing">{`No value for {{${missing.join('}}, {{')}}} in the collection, the environment or globals.`}</p>}
      {code && (
        <div class="ac-code" data-testid="ac-code-panel">
          <div class="ws-toolbar">
            <select class="input" value={code} aria-label="Language" onChange={(e) => setCode(e.currentTarget.value as SnippetLanguage)} data-testid="ac-code-language">
              {SNIPPET_LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
            <button type="button" class="button button-small" onClick={() => attempt(() => copyText(codeText))}>
              Copy
            </button>
            <span class="ws-muted">Variables are filled in from the current environment.</span>
          </div>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
          <pre class="mono ac-code-text" tabIndex={0} data-testid="ac-code-text">
            {codeText}
          </pre>
        </div>
      )}
      <div class="tabs" role="tablist" aria-label="Request parts">
        {(['params', 'headers', 'body', 'auth', 'scripts', 'settings', 'docs'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} class={tab === t ? 'is-active' : ''} onClick={() => setTab(t)} data-testid={`ac-tab-${t}`}>
            {{ params: 'Params', headers: 'Headers', body: 'Body', auth: 'Auth', scripts: 'Scripts', settings: 'Settings', docs: 'Docs' }[t]}
            {counts[t] > 0 && <span class="ac-count">{counts[t]}</span>}
          </button>
        ))}
      </div>
      <div class="ac-tabpanel" role="tabpanel">
        {tab === 'params' && (
          <>
            <PairTable
              rows={[...params, ...request.paramsOff]}
              onChange={(rows) =>
                set({
                  url: withQuery(
                    request.url,
                    rows.filter((r) => r.enabled),
                  ),
                  paramsOff: rows.filter((r) => !r.enabled),
                })
              }
              label="Query parameters"
              keyLabel="Parameter"
              make={plainPair}
              testId="ac-params"
            />
            {request.pathVars.length > 0 && (
              <>
                <h3 class="ac-subhead">Path variables</h3>
                <PairTable
                  rows={request.pathVars}
                  onChange={(rows) => set({ pathVars: syncPathVars(request.url, rows) })}
                  label="Path variables"
                  keyLabel="Variable"
                  make={plainPair}
                  testId="ac-path-vars"
                />
              </>
            )}
          </>
        )}
        {tab === 'headers' && <PairTable rows={request.headers} onChange={(headers) => set({ headers })} label="Headers" keyLabel="Header" make={plainPair} testId="ac-headers" />}
        {tab === 'body' && <BodyEditor body={request.body} onChange={(body) => set({ body })} />}
        {tab === 'auth' && <AuthEditor auth={request.auth} onChange={(auth) => set({ auth })} scopes={scopes} />}
        {tab === 'scripts' && <ScriptsEditor scripts={request.scripts} onChange={(scripts) => set({ scripts })} />}
        {tab === 'settings' && (
          <div class="ac-settings">
            <label class="check">
              <input type="checkbox" checked={request.settings.follow} onChange={(e) => set({ settings: { ...request.settings, follow: e.currentTarget.checked } })} />
              <span>Follow redirects</span>
            </label>
            <label class="check">
              <input type="checkbox" checked={request.settings.insecure} onChange={(e) => set({ settings: { ...request.settings, insecure: e.currentTarget.checked } })} />
              <span>Ignore certificate errors (your own test servers only)</span>
            </label>
            <label class="ac-inline">
              <span class="control-label">Give up after (seconds)</span>
              <input
                class="input"
                type="number"
                min={1}
                max={600}
                value={request.settings.timeout}
                onInput={(e) => set({ settings: { ...request.settings, timeout: Math.max(1, Math.min(600, Number(e.currentTarget.value) || 30)) } })}
              />
            </label>
          </div>
        )}
        {tab === 'docs' && (
          <textarea class="ws-text" value={request.description} placeholder="Notes on this request (Markdown)" aria-label="Description" onInput={(e) => set({ description: e.currentTarget.value })} />
        )}
      </div>
      <ResponseView result={result} busy={busy} />
    </div>
  );
}

const SNIPPETS: readonly [string, 'pre' | 'test', string][] = [
  ['Status code is 200', 'test', "pm.test('Status code is 200', () => {\n  pm.response.to.have.status(200);\n});"],
  ['Response time under 500 ms', 'test', "pm.test('Response time is under 500 ms', () => {\n  pm.expect(pm.response.responseTime).to.be.below(500);\n});"],
  ['Check a JSON value', 'test', "pm.test('Has the expected value', () => {\n  const data = pm.response.json();\n  pm.expect(data.id).to.eql(1);\n});"],
  ['Save a value from the answer', 'test', "pm.environment.set('token', pm.response.json().token);"],
  ['Header is present', 'test', "pm.test('Content-Type is set', () => {\n  pm.response.to.have.header('Content-Type');\n});"],
  ['Set a variable before sending', 'pre', "pm.environment.set('timestamp', Date.now().toString());"],
  ['Add a header', 'pre', "pm.request.headers.upsert({ key: 'X-Request-Id', value: pm.variables.replaceIn('{{$guid}}') });"],
  ['Fetch a token first', 'pre', "const res = await pm.sendRequest({\n  url: pm.variables.replaceIn('{{base}}/token'),\n  method: 'POST',\n});\npm.environment.set('token', res.json().access_token);"],
];

function ScriptsEditor({ scripts, onChange }: { scripts: { pre: string; test: string }; onChange: (scripts: { pre: string; test: string }) => void }) {
  const [which, setWhich] = useState<'pre' | 'test'>(scripts.pre.trim() && !scripts.test.trim() ? 'pre' : 'test');
  return (
    <div class="ac-scripts">
      <div class="ws-toolbar">
        <div class="segmented segmented-small" role="radiogroup" aria-label="Script">
          {(['pre', 'test'] as const).map((w) => (
            <button key={w} type="button" role="radio" aria-checked={which === w} class={which === w ? 'is-active' : ''} onClick={() => setWhich(w)} data-testid={`ac-script-${w}`}>
              {w === 'pre' ? 'Before sending' : 'After the answer (tests)'}
            </button>
          ))}
        </div>
        <select
          class="input"
          value=""
          aria-label="Insert a snippet"
          onChange={(e) => {
            const found = SNIPPETS.find(([name]) => name === e.currentTarget.value);
            if (found) {
              const [, kind, text] = found;
              onChange({ ...scripts, [kind]: `${scripts[kind] ? `${scripts[kind].replace(/\s+$/, '')}\n\n` : ''}${text}\n` });
              setWhich(kind);
            }
          }}
        >
          <option value="">Insert a snippet…</option>
          {SNIPPETS.map(([name, kind]) => (
            <option key={name} value={name}>
              {kind === 'pre' ? 'Before: ' : 'Test: '}
              {name}
            </option>
          ))}
        </select>
      </div>
      <Editor
        value={scripts[which]}
        onChange={(text) => onChange({ ...scripts, [which]: text })}
        language="javascript"
        label={which === 'pre' ? 'Pre-request script' : 'Test script'}
        testId={`ac-script-${which}-editor`}
      />
      <p class="ws-muted">
        JavaScript with Postman’s <code>pm</code> object (also <code>insomnia</code>): pm.environment, pm.variables, pm.request, pm.response, pm.test, pm.expect, pm.sendRequest, pm.setNextRequest;
        crypto-js and uuid with require(). Scripts run in a sandbox with no network of its own.
      </p>
    </div>
  );
}

/* ----------------------------------------------------------------- response -- */

type ResponseTab = 'body' | 'headers' | 'cookies' | 'tests' | 'console' | 'timeline';

function ResponseView({ result, busy }: { result: Execution | undefined; busy: boolean }) {
  const [tab, setTab] = useState<ResponseTab>('body');
  const [mode, setMode] = useState<'pretty' | 'raw' | 'preview'>('pretty');
  const sent = result?.sent;
  const passed = result?.tests.filter((t) => t.passed && !t.skipped).length ?? 0;
  const failed = result?.tests.filter((t) => !t.passed).length ?? 0;
  const pretty = useMemo(() => {
    if (!sent?.text) return '';
    if (/json/i.test(sent.contentType) || /^\s*[[{]/.test(sent.text)) {
      try {
        return JSON.stringify(JSON.parse(sent.text), null, 2);
      } catch {
        return sent.text;
      }
    }
    return sent.text;
  }, [sent]);
  const language = sent
    ? /json/i.test(sent.contentType) || pretty.startsWith('{') || pretty.startsWith('[')
      ? 'json'
      : /html/i.test(sent.contentType)
        ? 'html'
        : /xml/i.test(sent.contentType)
          ? 'xml'
          : /javascript/i.test(sent.contentType)
            ? 'javascript'
            : 'text'
    : 'text';
  const imageUrl = useMemo(() => (sent && /^image\//i.test(sent.contentType) ? URL.createObjectURL(new Blob([sent.bytes as BlobPart], { type: sent.contentType })) : ''), [sent]);
  if (busy && !result) return <p class="tool-loading">Sending…</p>;
  if (!result) return <p class="ws-muted ac-response-empty">The answer appears here.</p>;
  return (
    <div class="ac-response" data-testid="ac-response">
      <div class="ws-toolbar ac-status">
        {sent ? (
          <>
            <span class={`pill ${STATUS_TONE(sent.response.status)}`} data-testid="ac-status">
              {sent.response.status} {sent.response.reason}
            </span>
            <span class="ws-muted" data-testid="ac-time">
              {sent.ms} ms
            </span>
            <span class="ws-muted">{formatBytes(sent.bytes.length)}</span>
            {sent.response.truncated && <span class="pill pill-warn">Cut off at 8 MB</span>}
          </>
        ) : result.skipped ? (
          <span class="pill pill-muted">Skipped by a script</span>
        ) : (
          <span class="pill pill-bad" data-testid="ac-error">
            {result.error}
          </span>
        )}
        {result.tests.length > 0 && (
          <span class={`pill ${failed ? 'pill-bad' : 'pill-ok'}`} data-testid="ac-test-summary">
            {failed ? `${failed} of ${passed + failed} tests failed` : `${passed} tests passed`}
          </span>
        )}
        {result.scriptErrors.length > 0 && <span class="pill pill-bad">Script error</span>}
        <span class="grow" />
        {sent && (
          <button
            type="button"
            class="button button-small"
            onClick={() => attempt(() => saveFile(`response.${language === 'text' ? 'txt' : language}`, sent.bytes, sent.contentType || 'application/octet-stream').then(() => undefined))}
          >
            Save answer
          </button>
        )}
      </div>
      {result.scriptErrors.map((e) => (
        <p key={`${e.source}${e.message}`} class="recipe-error" data-testid="ac-script-error">
          {`Script in “${e.source}”${e.line ? `, line ${e.line}` : ''}: ${e.message}`}
        </p>
      ))}
      <div class="tabs" role="tablist" aria-label="Answer parts">
        {(['body', 'headers', 'cookies', 'tests', 'console', 'timeline'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} class={tab === t ? 'is-active' : ''} onClick={() => setTab(t)} data-testid={`ac-rtab-${t}`}>
            {{ body: 'Body', headers: 'Headers', cookies: 'Cookies', tests: 'Tests', console: 'Console', timeline: 'Timeline' }[t]}
            {t === 'tests' && result.tests.length > 0 && <span class="ac-count">{result.tests.length}</span>}
            {t === 'console' && result.logs.length > 0 && <span class="ac-count">{result.logs.length}</span>}
          </button>
        ))}
      </div>
      <div class="ac-tabpanel" role="tabpanel">
        {tab === 'body' && sent && (
          <>
            <div class="segmented segmented-small" role="radiogroup" aria-label="Show the body">
              {(['pretty', 'raw', 'preview'] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} class={mode === m ? 'is-active' : ''} onClick={() => setMode(m)}>
                  {{ pretty: 'Pretty', raw: 'Raw', preview: 'Preview' }[m]}
                </button>
              ))}
            </div>
            {mode === 'preview' ? (
              imageUrl ? (
                <img class="ac-preview-image" src={imageUrl} alt="The answer" />
              ) : /html/i.test(sent.contentType) && sent.text ? (
                <iframe class="ac-preview" title="Preview of the answer" sandbox="" srcdoc={sent.text} />
              ) : (
                <p class="ws-muted">A preview is shown for HTML pages and pictures.</p>
              )
            ) : sent.text !== null ? (
              <Editor value={mode === 'pretty' ? pretty : sent.text} language={mode === 'pretty' ? language : 'text'} readOnly wrap label="Answer body" testId="ac-response-body" />
            ) : (
              <p class="ws-muted">{`The answer is binary (${sent.contentType || 'no content type'}, ${formatBytes(sent.bytes.length)}). Save it to open it in another program.`}</p>
            )}
          </>
        )}
        {tab === 'body' && !sent && <p class="ws-muted">{result.error ?? 'No answer.'}</p>}
        {tab === 'headers' && sent && (
          <table class="kv-table" data-testid="ac-response-headers">
            <tbody>
              {sent.response.headers.map(([k, v], i) => (
                <tr key={`${k}${i}`}>
                  <th class="mono">{k}</th>
                  <td class="mono">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'cookies' &&
          (sent?.cookies.length ? (
            <table class="kv-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Value</th>
                  <th>Domain</th>
                  <th>Path</th>
                  <th>Expires</th>
                </tr>
              </thead>
              <tbody>
                {sent.cookies.map((c) => (
                  <tr key={`${c.domain}${c.path}${c.name}`}>
                    <td class="mono">{c.name}</td>
                    <td class="mono">{c.value}</td>
                    <td>{c.domain}</td>
                    <td>{c.path}</td>
                    <td>{c.expires ? new Date(c.expires).toLocaleString() : 'Session'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p class="ws-muted">This answer set no cookies.</p>
          ))}
        {tab === 'tests' &&
          (result.tests.length ? (
            <ul class="ac-tests" data-testid="ac-tests">
              {result.tests.map((t, i) => (
                <li key={`${t.name}${i}`} class={t.skipped ? 'is-skipped' : t.passed ? 'is-ok' : 'is-bad'}>
                  <span class={`pill ${t.skipped ? 'pill-muted' : t.passed ? 'pill-ok' : 'pill-bad'}`}>{t.skipped ? 'Skipped' : t.passed ? 'Pass' : 'Fail'}</span> {t.name}
                  {t.error && <span class="ws-muted"> — {t.error}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p class="ws-muted">No tests ran. Write them in the Scripts tab, under “After the answer”.</p>
          ))}
        {tab === 'console' &&
          (result.logs.length ? (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard
            <pre class="mono ac-console" tabIndex={0}>
              {result.logs.map((l) => `${l.level === 'log' ? '' : `[${l.level}] `}${l.text}`).join('\n')}
            </pre>
          ) : (
            <p class="ws-muted">console.log() in scripts writes here.</p>
          ))}
        {tab === 'timeline' && sent && (
          <div class="ac-timeline">
            <h3 class="ac-subhead">Request</h3>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
            <pre class="mono" tabIndex={0}>{`${sent.request.method} ${sent.request.url}\n${headerLines(sent.request.headers)}`}</pre>
            {sent.hops.map((hop, i) => (
              <div key={`${hop.url}${i}`}>
                <h3 class="ac-subhead">
                  {i === 0 ? 'Answer' : `Redirect ${i}`}: {hop.status} {hop.reason} ({hop.ms} ms)
                </h3>
                {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
                <pre class="mono" tabIndex={0}>{`${hop.url}\n${headerLines(hop.headers)}`}</pre>
              </div>
            ))}
            {sent.problem && <p class="recipe-error">{sent.problem}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------- collection, folder -- */

function ContainerView({
  node,
  workspace,
  collection,
  onChange,
  onDelete,
  onAdd,
  onRun,
}: {
  node: Collection | Folder;
  workspace: Workspace;
  collection: Collection;
  onChange: (node: Collection | Folder) => void;
  onDelete: () => void;
  onAdd: (item: Item) => void;
  onRun: () => void;
}) {
  const isCollection = !('kind' in node);
  const [tab, setTab] = useState<'overview' | 'variables' | 'auth' | 'scripts'>('overview');
  const scopes = scopesOf(workspace, collection);
  const download = (name: string, text: string) => attempt(() => saveFile(name, text, 'application/json').then(() => undefined));
  const fileName = node.name.replace(/[^\w.-]+/g, '_') || 'collection';
  return (
    <div class="ac-container" data-testid="ac-container">
      <div class="ws-toolbar">
        <input
          class="ws-title grow"
          value={node.name}
          aria-label={isCollection ? 'Collection name' : 'Folder name'}
          onInput={(e) => onChange({ ...node, name: e.currentTarget.value })}
          data-testid="ac-container-name"
        />
        <button type="button" class="button button-small" onClick={() => onAdd(newRequest())} data-testid="ac-add-request">
          Add request
        </button>
        <button type="button" class="button button-small" onClick={() => onAdd(newFolder())} data-testid="ac-add-folder">
          Add folder
        </button>
        <button type="button" class="button button-small button-primary" onClick={onRun} disabled={requestsIn(node.items).length === 0} data-testid="ac-run">
          Run
        </button>
        <button type="button" class="button button-small button-quiet" onClick={onDelete} data-testid="ac-container-delete">
          Delete
        </button>
      </div>
      <div class="tabs" role="tablist" aria-label="Settings">
        {(isCollection ? (['overview', 'variables', 'auth', 'scripts'] as const) : (['overview', 'auth', 'scripts'] as const)).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} class={tab === t ? 'is-active' : ''} onClick={() => setTab(t)}>
            {{ overview: 'Overview', variables: 'Variables', auth: 'Auth', scripts: 'Scripts' }[t]}
          </button>
        ))}
      </div>
      <div class="ac-tabpanel" role="tabpanel">
        {tab === 'overview' && (
          <>
            <textarea
              class="ws-text"
              value={node.description}
              placeholder="What this collection is for (Markdown)"
              aria-label="Description"
              onInput={(e) => onChange({ ...node, description: e.currentTarget.value })}
            />
            <p class="ws-muted">{`${requestsIn(node.items).length} requests.`}</p>
            {isCollection && (
              <>
                <div class={`ac-scripts-switch${(node as Collection).scriptsAllowed ? '' : ' is-warning'}`}>
                  <label class="check">
                    <input
                      type="checkbox"
                      checked={(node as Collection).scriptsAllowed}
                      onChange={(e) => onChange({ ...(node as Collection), scriptsAllowed: e.currentTarget.checked })}
                      data-testid="ac-scripts-allowed"
                    />
                    <span>Run this collection’s scripts</span>
                  </label>
                  <span class="ws-muted">
                    Scripts are JavaScript that can read your variables and send requests. Scripts in an imported collection start switched off: read them before turning this on.
                  </span>
                </div>
                <div class="ws-toolbar">
                  <button type="button" class="button button-small" onClick={() => download(`${fileName}.postman_collection.json`, toPostman(node as Collection))} data-testid="ac-export-postman">
                    Export for Postman
                  </button>
                  <button
                    type="button"
                    class="button button-small"
                    onClick={() => download(`${fileName}.insomnia.json`, toInsomnia(node as Collection, workspace.environments))}
                    data-testid="ac-export-insomnia"
                  >
                    Export for Insomnia
                  </button>
                </div>
              </>
            )}
          </>
        )}
        {tab === 'variables' && isCollection && (
          <PairTable
            rows={(node as Collection).variables}
            onChange={(variables) => onChange({ ...(node as Collection), variables })}
            label="Collection variables"
            keyLabel="Variable"
            secrets
            make={plainPair}
            testId="ac-collection-vars"
          />
        )}
        {tab === 'auth' && <AuthEditor auth={node.auth} onChange={(auth) => onChange({ ...node, auth })} scopes={scopes} topLevel={isCollection} />}
        {tab === 'scripts' && <ScriptsEditor scripts={node.scripts} onChange={(scripts) => onChange({ ...node, scripts })} />}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- environments -- */

function EnvironmentsView({ workspace, onChange }: { workspace: Workspace; onChange: (next: Workspace | ((w: Workspace) => Workspace)) => void }) {
  const [current, setCurrent] = useState<string>(workspace.activeEnvironment ?? workspace.environments[0]?.id ?? 'globals');
  const env = workspace.environments.find((e) => e.id === current);
  const setEnv = (next: Environment) => onChange((w) => ({ ...w, environments: w.environments.map((e) => (e.id === next.id ? next : e)) }));
  return (
    <div class="ac-envs" data-testid="ac-environments">
      <div class="ws-toolbar">
        <select class="input" value={current} aria-label="Environment to edit" onChange={(e) => setCurrent(e.currentTarget.value)} data-testid="ac-env-edit">
          <option value="globals">Globals (every collection)</option>
          {workspace.environments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          class="button button-small"
          onClick={() => {
            const created: Environment = { id: newId(), name: `Environment ${workspace.environments.length + 1}`, variables: [] };
            onChange((w) => ({ ...w, environments: [...w.environments, created], activeEnvironment: w.activeEnvironment ?? created.id }));
            setCurrent(created.id);
          }}
          data-testid="ac-env-new"
        >
          New environment
        </button>
        {env && (
          <>
            <button type="button" class="button button-small" onClick={() => onChange((w) => ({ ...w, activeEnvironment: env.id }))} disabled={workspace.activeEnvironment === env.id}>
              {workspace.activeEnvironment === env.id ? 'In use' : 'Use this one'}
            </button>
            <button
              type="button"
              class="button button-small"
              onClick={() => attempt(() => saveFile(`${env.name.replace(/[^\w.-]+/g, '_')}.postman_environment.json`, toPostmanEnvironment(env), 'application/json').then(() => undefined))}
            >
              Export
            </button>
            <button
              type="button"
              class="button button-small button-quiet"
              onClick={() => {
                onChange((w) => ({ ...w, environments: w.environments.filter((e) => e.id !== env.id), activeEnvironment: w.activeEnvironment === env.id ? null : w.activeEnvironment }));
                setCurrent('globals');
              }}
            >
              Delete
            </button>
          </>
        )}
      </div>
      {env && <input class="ws-title" value={env.name} aria-label="Environment name" onInput={(e) => setEnv({ ...env, name: e.currentTarget.value })} data-testid="ac-env-name" />}
      {env ? (
        <PairTable rows={env.variables} onChange={(variables) => setEnv({ ...env, variables })} label={`Variables of ${env.name}`} keyLabel="Variable" secrets make={plainPair} testId="ac-env-vars" />
      ) : (
        <PairTable rows={workspace.globals} onChange={(globals) => onChange((w) => ({ ...w, globals }))} label="Global variables" keyLabel="Variable" secrets make={plainPair} testId="ac-globals" />
      )}
      <p class="ws-muted">
        {
          'Use them as {{name}} in addresses, headers, bodies and auth. The nearest wins: values a script set, the runner’s data row, the environment, the collection, then globals. They are kept on this computer only.'
        }
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------- runner -- */

function RunnerView({ workspace, targetId, onWorkspace }: { workspace: Workspace; targetId: string; onWorkspace: (next: Workspace) => void }) {
  const [iterations, setIterations] = useState(1);
  const [delay, setDelay] = useState(0);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [dataName, setDataName] = useState('');
  const [steps, setSteps] = useState<RunStep[]>([]);
  const [running, setRunning] = useState<{ stopped: boolean } | null>(null);
  const collection = workspace.collections.find((c) => c.id === targetId) ?? locate(workspace, targetId)?.collection;
  const target = workspace.collections.find((c) => c.id === targetId) ?? (locate(workspace, targetId)?.item as Folder | undefined);
  if (!collection || !target) return <p class="ws-muted">That collection is gone.</p>;
  const total = requestsIn(target.items).length;
  const tests = steps.flatMap((s) => s.tests);
  const failedTests = tests.filter((t) => !t.passed).length;
  const failedRequests = steps.filter((s) => s.error || (s.status ?? 0) >= 400).length;
  const loadData = async () => {
    const file = await pickFile('.csv,.json,text/csv,application/json');
    if (!file) return;
    const text = await readTextFile(file);
    let parsed: Record<string, string>[];
    if (/\.json$/i.test(file.name) || /^\s*\[/.test(text)) {
      const data = JSON.parse(text) as unknown;
      if (!Array.isArray(data)) throw new Error('A JSON data file is a list of objects, one per iteration.');
      parsed = data.map((row) => Object.fromEntries(Object.entries(row as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])));
    } else {
      const result = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true });
      parsed = result.data;
    }
    setRows(parsed);
    setDataName(file.name);
    setIterations(Math.max(1, parsed.length));
  };
  return (
    <div class="ac-runner" data-testid="ac-runner">
      <h2 class="ac-subhead">Run “{target.name}”</h2>
      <p class="ws-muted">{`${total} requests in order, once per iteration. Variables and cookies carry from one request to the next; pm.setNextRequest() jumps.`}</p>
      {!collection.scriptsAllowed && <p class="recipe-error">This collection’s scripts are switched off, so its tests will not run. Turn them on in the collection’s overview.</p>}
      <div class="ws-toolbar">
        <label class="ac-inline">
          <span class="control-label">Iterations</span>
          <input
            class="input"
            type="number"
            min={1}
            max={1000}
            value={iterations}
            onInput={(e) => setIterations(Math.max(1, Math.min(1000, Number(e.currentTarget.value) || 1)))}
            data-testid="ac-run-iterations"
          />
        </label>
        <label class="ac-inline">
          <span class="control-label">Delay (ms)</span>
          <input class="input" type="number" min={0} max={60000} value={delay} onInput={(e) => setDelay(Math.max(0, Math.min(60000, Number(e.currentTarget.value) || 0)))} />
        </label>
        <button type="button" class="button button-small" onClick={() => attempt(loadData)}>
          {dataName ? `Data: ${dataName} (${rows.length} rows)` : 'Data file (CSV or JSON)…'}
        </button>
        {dataName && (
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() => {
              setRows([]);
              setDataName('');
            }}
          >
            No data
          </button>
        )}
        <span class="grow" />
        {running ? (
          <button
            type="button"
            class="button"
            onClick={() => {
              running.stopped = true;
            }}
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            class="button button-primary"
            data-testid="ac-run-start"
            onClick={() => {
              const signal = { stopped: false };
              setRunning(signal);
              setSteps([]);
              void runCollection(workspace, {
                collectionId: collection.id,
                folderId: 'kind' in target ? target.id : undefined,
                iterations,
                data: rows,
                delay,
                transport: netFor,
                signal,
                onStep: (step) => setSteps((s) => [...s, step]),
              })
                .then(({ workspace: after }) => onWorkspace(after))
                .catch((error: unknown) => notify(errorMessage(error), 'error'))
                .finally(() => setRunning(null));
            }}
          >
            Run {iterations > 1 ? `${iterations} iterations` : ''}
          </button>
        )}
      </div>
      {steps.length > 0 && (
        <>
          <p data-testid="ac-run-summary">
            <span class={`pill ${failedRequests ? 'pill-warn' : 'pill-ok'}`}>{`${steps.length} requests, ${failedRequests} failed`}</span>{' '}
            <span class={`pill ${failedTests ? 'pill-bad' : 'pill-ok'}`}>{`${tests.length - failedTests} of ${tests.length} tests passed`}</span>{' '}
            <button type="button" class="button button-small" onClick={() => attempt(() => saveFile('run-results.json', JSON.stringify(steps, null, 2), 'application/json').then(() => undefined))}>
              Save results
            </button>
          </p>
          <table class="ws-table ac-run-table" data-testid="ac-run-steps">
            <thead>
              <tr>
                <th>#</th>
                <th>Request</th>
                <th>Status</th>
                <th>Time</th>
                <th>Tests</th>
              </tr>
            </thead>
            <tbody>
              {steps.map((s, i) => (
                <tr key={`${s.requestId}${i}`}>
                  <td>{s.iteration + 1}</td>
                  <td>
                    <span class={`ac-method m-${s.method.toLowerCase()}`}>{s.method}</span> {s.name}
                    <div class="ws-muted mono">{s.url}</div>
                    {s.error && <div class="is-bad">{s.error}</div>}
                    {s.scriptErrors.map((e) => (
                      <div key={e.message} class="is-bad">{`Script in “${e.source}”: ${e.message}`}</div>
                    ))}
                  </td>
                  <td>{s.skipped ? 'Skipped' : s.status ? <span class={`pill ${STATUS_TONE(s.status)}`}>{s.status}</span> : '—'}</td>
                  <td>{s.ms !== undefined ? `${s.ms} ms` : ''}</td>
                  <td>
                    {s.tests.map((t, j) => (
                      <div key={`${t.name}${j}`} class={t.passed ? 'is-ok' : 'is-bad'}>
                        {t.passed ? '✓' : '✗'} {t.name}
                        {t.error ? ` — ${t.error}` : ''}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------- import -- */

function ImportView({ onImport }: { onImport: (imported: ReturnType<typeof importText>) => void }) {
  const [text, setText] = useState('');
  const [notes, setNotes] = useState<string[]>([]);
  const take = (source: string) => {
    try {
      const imported = importText(source);
      setNotes(imported.notes);
      const count = imported.collections.reduce((n, c) => n + requestsIn(c.items).length, 0);
      notify(
        `Imported ${imported.collections.length} collection${imported.collections.length === 1 ? '' : 's'} (${count} requests) and ${imported.environments.length} environment${imported.environments.length === 1 ? '' : 's'}.`,
      );
      onImport(imported);
    } catch (error) {
      notify(errorMessage(error), 'error');
    }
  };
  return (
    <div class="ac-import" data-testid="ac-import-view">
      <h2 class="ac-subhead">Import</h2>
      <p class="ws-muted">A Postman collection (v2.0 or v2.1) or environment, an Insomnia export (v4 JSON or v5 YAML), an OpenAPI 3 or Swagger 2 document, a HAR file, or a cURL command.</p>
      <div class="ws-toolbar">
        <button
          type="button"
          class="button"
          onClick={() =>
            attempt(async () => {
              const file = await pickFile('.json,.yaml,.yml,.har,.txt');
              if (file) take(await readTextFile(file));
            })
          }
          data-testid="ac-import-file"
        >
          Choose a file…
        </button>
      </div>
      <Editor
        value={text}
        onChange={setText}
        language="json"
        label="Paste a collection or a cURL command"
        placeholder="curl https://api.example.org/items -H 'Accept: application/json'"
        testId="ac-import-text"
      />
      <div class="ws-toolbar">
        <button type="button" class="button button-primary" disabled={!text.trim()} onClick={() => take(text)} data-testid="ac-import-go">
          Import
        </button>
      </div>
      {notes.length > 0 && (
        <ul class="ac-notes">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ cookies -- */

function CookiesView({ workspace, onChange }: { workspace: Workspace; onChange: (next: Workspace | ((w: Workspace) => Workspace)) => void }) {
  return (
    <div class="ac-cookies" data-testid="ac-cookies-view">
      <div class="ws-toolbar">
        <h2 class="ac-subhead grow">Cookies</h2>
        <button type="button" class="button button-small button-quiet" disabled={!workspace.cookies.length} onClick={() => onChange((w) => ({ ...w, cookies: [] }))}>
          Remove all
        </button>
      </div>
      {workspace.cookies.length ? (
        <table class="ws-table">
          <thead>
            <tr>
              <th>Domain</th>
              <th>Name</th>
              <th>Value</th>
              <th>Path</th>
              <th>Expires</th>
              <th>
                <span class="visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {workspace.cookies.map((c) => (
              <tr key={`${c.domain}${c.path}${c.name}`}>
                <td>{c.domain}</td>
                <td class="mono">{c.name}</td>
                <td class="mono ac-cookie-value">{c.value}</td>
                <td>{c.path}</td>
                <td>{c.expires ? new Date(c.expires).toLocaleString() : 'Session'}</td>
                <td>
                  <button type="button" class="button button-small button-quiet" aria-label={`Remove ${c.name}`} onClick={() => onChange((w) => ({ ...w, cookies: w.cookies.filter((x) => x !== c) }))}>
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p class="ws-muted">Cookies servers set are kept here and sent back to them, as a browser would.</p>
      )}
    </div>
  );
}

export default defineWorkspaceTool(ApiClient);
