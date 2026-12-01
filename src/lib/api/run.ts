/**
 * Sending one request the way Postman does (pre-request scripts from the collection down,
 * the request, then test scripts), and running a whole collection or folder with data rows.
 */

import type { NetTransport } from '../../platform/net';
import { utf8Decode } from '../bytes';
import { errorMessage } from '../errors';
import { bodyBytes, header as headerOf } from '../net/http';
import { type Collection, type Cookie, effectiveAuth, type Item, type Located, locate, type RequestItem, requestsIn, type Workspace } from './model';
import { type Chained, type LogLine, runScripts, type ScriptContext, type ScriptRequest, type ScriptResponse, type ScriptScopes, type TestResult } from './scripts';
import { mergeCookies, type Prepared, prepare, type Sent, send } from './send';
import { fromRecord, toRecord } from './vars';

export interface Execution {
  readonly prepared?: Prepared;
  readonly sent?: Sent;
  /** Why the request could not be made or sent. */
  readonly error?: string;
  readonly tests: readonly TestResult[];
  readonly logs: readonly LogLine[];
  readonly scriptErrors: readonly { readonly source: string; readonly message: string; readonly line: number }[];
  readonly scopes: ScriptScopes;
  readonly cookies: readonly Cookie[];
  readonly nextRequest?: string | null;
  /** A pre-request script called pm.execution.skipRequest(). */
  readonly skipped: boolean;
}

export interface ExecuteOptions {
  readonly data?: Record<string, string>;
  readonly iteration?: number;
  readonly iterationCount?: number;
  /** Where to send (the desktop shell, or a stand-in in tests). */
  readonly transport: (url: string) => NetTransport;
}

/** The variables as they stand: globals, the collection's, the active environment's. */
export function scopesOf(workspace: Workspace, collection: Collection, data: Record<string, string> = {}): ScriptScopes {
  const environment = workspace.environments.find((e) => e.id === workspace.activeEnvironment);
  return { local: {}, data: { ...data }, environment: environment ? toRecord(environment.variables) : {}, collection: toRecord(collection.variables), globals: toRecord(workspace.globals) };
}

/** The workspace with the variables scripts changed written back (environment, collection, globals). */
export function applyScopes(workspace: Workspace, collectionId: string, scopes: ScriptScopes): Workspace {
  return {
    ...workspace,
    globals: fromRecord(workspace.globals, scopes.globals),
    environments: workspace.environments.map((e) => (e.id === workspace.activeEnvironment ? { ...e, variables: fromRecord(e.variables, scopes.environment) } : e)),
    collections: workspace.collections.map((c) => (c.id === collectionId ? { ...c, variables: fromRecord(c.variables, scopes.collection) } : c)),
  };
}

const scriptBody = (item: RequestItem): string =>
  item.body.mode === 'json' || item.body.mode === 'text' || item.body.mode === 'xml' ? item.body.text : item.body.mode === 'graphql' ? JSON.stringify({ query: item.body.graphql.query }) : '';

/** The request with what a pre-request script changed (method, address, headers, raw body). */
function changed(item: RequestItem, request: ScriptRequest, before: ScriptRequest): RequestItem {
  let next = item;
  if (request.method !== before.method) next = { ...next, method: request.method };
  if (request.url !== before.url) next = { ...next, url: request.url };
  if (JSON.stringify(request.headers) !== JSON.stringify(before.headers)) next = { ...next, headers: request.headers.map(([key, value]) => ({ key, value, enabled: true })) };
  if (request.body !== before.body && (item.body.mode === 'json' || item.body.mode === 'text' || item.body.mode === 'xml' || item.body.mode === 'none'))
    next = { ...next, body: { ...item.body, mode: item.body.mode === 'none' ? 'text' : item.body.mode, text: request.body } };
  return next;
}

/** Sends a request a script asked for (pm.sendRequest): no auth, scripts or cookies of its own. */
function scriptSender(transport: (url: string) => NetTransport) {
  return async (request: { url: string; method: string; headers: [string, string][]; body: string }): Promise<ScriptResponse> => {
    const started = performance.now();
    const response = await transport(request.url).http({
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: request.body || undefined,
      timeoutMs: 30000,
      maxBody: 8 * 1024 * 1024,
    });
    const bytes = bodyBytes(response);
    return { code: response.status, status: response.reason, headers: response.headers, body: utf8Decode(bytes), responseTime: Math.round(performance.now() - started), responseSize: bytes.length };
  };
}

/** Pre-request scripts, the request, test scripts: one request, start to finish. */
export async function execute(workspace: Workspace, located: Located, options: ExecuteOptions): Promise<Execution> {
  const item = located.item as RequestItem;
  const { collection, folders } = located;
  const allowed = collection.scriptsAllowed;
  const levels = [{ source: collection.name, scripts: collection.scripts }, ...folders.map((f) => ({ source: f.name, scripts: f.scripts })), { source: item.name, scripts: item.scripts }];
  const environment = workspace.environments.find((e) => e.id === workspace.activeEnvironment);
  const base: Omit<ScriptContext, 'event' | 'scopes' | 'request'> = {
    info: { iteration: options.iteration ?? 0, iterationCount: options.iterationCount ?? 1, requestName: item.name, requestId: item.id, environmentName: environment?.name ?? '' },
    cookies: [],
  };
  const sender = scriptSender(options.transport);
  const requestBefore: ScriptRequest = {
    id: item.id,
    name: item.name,
    method: item.method,
    url: item.url,
    headers: item.headers.filter((h) => h.enabled).map((h) => [h.key, h.value]),
    body: scriptBody(item),
  };
  let scopes = scopesOf(workspace, collection, options.data);
  const tests: TestResult[] = [];
  const logs: LogLine[] = [];
  const scriptErrors: { source: string; message: string; line: number }[] = [];
  let nextRequest: string | null | undefined;
  let request = item;
  const keep = (run: Chained) => {
    scopes = run.scopes;
    tests.push(...run.tests);
    logs.push(...run.logs);
    scriptErrors.push(...run.errors);
    if (run.nextRequest !== undefined) nextRequest = run.nextRequest;
  };
  if (allowed && levels.some((l) => l.scripts.pre.trim())) {
    const pre = await runScripts(
      levels.map((l) => ({ source: l.source, script: l.scripts.pre })),
      { ...base, event: 'prerequest', scopes, request: requestBefore, cookies: workspace.cookies.map((c) => ({ name: c.name, value: c.value })) },
      sender,
    );
    keep(pre);
    request = changed(item, pre.request, requestBefore);
    if (pre.skip) return { tests, logs, scriptErrors, scopes, cookies: workspace.cookies, nextRequest, skipped: true };
  }
  const variables = { local: scopes.local, data: scopes.data, environment: scopes.environment, collection: scopes.collection, globals: scopes.globals };
  let prepared: Prepared;
  let sent: Sent;
  const auth = effectiveAuth({ ...located, item: request });
  try {
    prepared = prepare(request, auth, variables, workspace.cookies);
    sent = await send(options.transport(prepared.url), prepared, { settings: request.settings, auth, scopes: variables, jar: workspace.cookies });
  } catch (error) {
    return { tests, logs, scriptErrors, scopes, cookies: workspace.cookies, nextRequest, skipped: false, error: errorMessage(error) };
  }
  const cookies = mergeCookies(workspace.cookies, sent.cookies);
  if (allowed && levels.some((l) => l.scripts.test.trim())) {
    const response: ScriptResponse = {
      code: sent.response.status,
      status: sent.response.reason,
      headers: sent.response.headers,
      body: sent.text ?? '',
      responseTime: sent.ms,
      responseSize: sent.bytes.length,
    };
    const after = await runScripts(
      levels.map((l) => ({ source: l.source, script: l.scripts.test })),
      {
        ...base,
        event: 'test',
        scopes,
        request: { ...requestBefore, method: sent.request.method, url: sent.request.url, headers: [...sent.request.headers] as [string, string][] },
        response,
        cookies: cookies.map((c) => ({ name: c.name, value: c.value })),
      },
      sender,
    );
    keep(after);
  }
  return { prepared, sent, tests, logs, scriptErrors, scopes, cookies, nextRequest, skipped: false };
}

/* --------------------------------------------------------------------- runner -- */

export interface RunStep {
  readonly iteration: number;
  readonly requestId: string;
  readonly name: string;
  readonly method: string;
  readonly url: string;
  readonly status?: number;
  readonly ms?: number;
  readonly error?: string;
  readonly skipped: boolean;
  readonly tests: readonly TestResult[];
  readonly scriptErrors: readonly { readonly source: string; readonly message: string }[];
}

export interface RunOptions {
  readonly collectionId: string;
  /** Only the requests in this folder (default: the whole collection). */
  readonly folderId?: string;
  readonly iterations: number;
  /** One data row per iteration (rows run out: the last is used again). */
  readonly data: readonly Record<string, string>[];
  /** Wait between requests, in milliseconds. */
  readonly delay: number;
  readonly transport: (url: string) => NetTransport;
  readonly onStep?: (step: RunStep, workspace: Workspace) => void;
  readonly signal?: { readonly stopped: boolean };
}

/**
 * Runs every request in a collection (or folder) in order, once per iteration, carrying
 * variable and cookie changes from one request to the next.  pm.setNextRequest(name) jumps,
 * and pm.setNextRequest(null) ends the iteration.
 */
export async function runCollection(start: Workspace, options: RunOptions): Promise<{ steps: RunStep[]; workspace: Workspace }> {
  let workspace = start;
  const steps: RunStep[] = [];
  const collection = workspace.collections.find((c) => c.id === options.collectionId);
  if (!collection) throw new Error('The collection is gone.');
  const scope: readonly Item[] = options.folderId ? ((locate(workspace, options.folderId)?.item as { items?: Item[] } | undefined)?.items ?? []) : collection.items;
  const order = requestsIn(scope);
  const iterations = Math.max(1, Math.min(1000, Math.floor(options.iterations)));
  for (let iteration = 0; iteration < iterations && !options.signal?.stopped; iteration++) {
    const data = options.data.length ? (options.data[Math.min(iteration, options.data.length - 1)] ?? {}) : {};
    let index = 0;
    let guard = 0;
    while (index < order.length && !options.signal?.stopped && guard++ < order.length * 20) {
      const request = order[index] as RequestItem;
      const located = locate(workspace, request.id);
      if (!located) {
        index++;
        continue;
      }
      const result = await execute(workspace, located, { data, iteration, iterationCount: iterations, transport: options.transport });
      workspace = { ...applyScopes(workspace, located.collection.id, result.scopes), cookies: result.cookies };
      const step: RunStep = {
        iteration,
        requestId: request.id,
        name: request.name,
        method: result.sent?.request.method ?? request.method,
        url: result.sent?.request.url ?? request.url,
        status: result.sent?.response.status,
        ms: result.sent?.ms,
        error: result.error,
        skipped: result.skipped,
        tests: result.tests,
        scriptErrors: result.scriptErrors,
      };
      steps.push(step);
      options.onStep?.(step, workspace);
      if (result.nextRequest === null) break;
      if (typeof result.nextRequest === 'string') {
        const target = order.findIndex((r) => r.name === result.nextRequest || r.id === result.nextRequest);
        index = target >= 0 ? target : index + 1;
      } else index++;
      if (options.delay > 0) await new Promise((resolve) => setTimeout(resolve, options.delay));
    }
  }
  return { steps, workspace };
}

/** The content type of a response, for choosing how to show it. */
export const contentTypeOf = (sent: Sent): string => headerOf(sent.response, 'content-type') ?? sent.contentType;
