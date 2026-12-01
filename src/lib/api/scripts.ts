/**
 * Running pre-request and test scripts: each in a worker of its own (sandbox.js), with no
 * network of its own and a time limit.  pm.sendRequest comes back here to be sent.
 */
import cryptoJs from 'crypto-js/crypto-js.js?raw';
import SANDBOX from './sandbox.js?raw';

export interface ScriptScopes {
  local: Record<string, string>;
  data: Record<string, string>;
  environment: Record<string, string>;
  collection: Record<string, string>;
  globals: Record<string, string>;
}

export interface ScriptRequest {
  readonly id: string;
  readonly name: string;
  method: string;
  url: string;
  headers: [string, string][];
  body: string;
}

export interface ScriptResponse {
  readonly code: number;
  readonly status: string;
  readonly headers: readonly (readonly [string, string])[];
  readonly body: string;
  readonly responseTime: number;
  readonly responseSize: number;
}

export interface TestResult {
  readonly name: string;
  readonly passed: boolean;
  readonly skipped: boolean;
  readonly error?: string;
  /** Which script it came from (collection, a folder, the request). */
  readonly source?: string;
}

export interface LogLine {
  readonly level: 'log' | 'info' | 'warn' | 'error';
  readonly text: string;
  readonly source?: string;
}

export interface ScriptRun {
  readonly scopes: ScriptScopes;
  readonly request: ScriptRequest;
  readonly tests: readonly TestResult[];
  readonly logs: readonly LogLine[];
  /** Set by pm.setNextRequest: a name, null to stop, undefined when not called. */
  readonly nextRequest?: string | null;
  readonly skip: boolean;
  readonly error?: { readonly source: string; readonly message: string; readonly line: number };
}

export interface ScriptContext {
  readonly event: 'prerequest' | 'test';
  readonly scopes: ScriptScopes;
  readonly request: ScriptRequest;
  readonly response?: ScriptResponse;
  readonly info: { readonly iteration: number; readonly iterationCount: number; readonly requestName: string; readonly requestId: string; readonly environmentName: string };
  readonly cookies: readonly { readonly name: string; readonly value: string }[];
}

/** Sends a request a script asked for (pm.sendRequest). */
export type ScriptSender = (request: { url: string; method: string; headers: [string, string][]; body: string }) => Promise<ScriptResponse>;

const HEADER =
  '__start(async function (pm, insomnia, postman, tests, require, CryptoJS, responseBody, responseCode, responseTime, responseHeaders, request, environment, globals, data, iteration, expect) {\n';
const lines = (text: string) => text.split('\n').length - 1;

/** The worker's source for one script, and the line the script starts on. */
export function workerSource(script: string): { source: string; offset: number } {
  const crypto = /CryptoJS|crypto-js/.test(script) ? `${cryptoJs}\n` : '';
  const prefix = `${crypto}${SANDBOX}\n${HEADER}`;
  return { source: `${prefix}${script}\n});\n`, offset: lines(prefix) };
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Runs one script; the context's scopes and request come back changed by it. */
export function runScript(script: string, source: string, context: ScriptContext, sender: ScriptSender, timeoutMs = 30000): Promise<ScriptRun> {
  const built = workerSource(script);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([built.source], { type: 'text/javascript' }));
    const worker = new Worker(url, { name: 'benchtop-api-script' });
    let done = false;
    const finish = (run: ScriptRun) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(run);
    };
    const failed = (message: string, line = 0): ScriptRun => ({ scopes: context.scopes, request: context.request, tests: [], logs: [], skip: false, error: { source, message, line } });
    const timer = setTimeout(() => finish(failed(`The script was stopped after ${Math.round(timeoutMs / 1000)} seconds.`)), timeoutMs);
    worker.onerror = (event) => {
      event.preventDefault();
      finish(failed(event.message || 'The script could not run.', Math.max(0, (event.lineno || 0) - built.offset)));
    };
    worker.onmessage = (event: MessageEvent) => {
      const m = event.data as Record<string, unknown>;
      if (m.type === 'send') {
        const id = m.id as number;
        sender(m.request as Parameters<ScriptSender>[0]).then(
          (response) => worker.postMessage({ type: 'sent', id, response }),
          (error: unknown) => worker.postMessage({ type: 'sent', id, error: error instanceof Error ? error.message : String(error) }),
        );
        return;
      }
      if (m.type !== 'done') return;
      const error = m.error as { message: string; line: number; name: string } | null;
      finish({
        scopes: m.scopes as ScriptScopes,
        request: { ...context.request, ...(m.request as Partial<ScriptRequest>) },
        tests: (m.tests as TestResult[]).map((t) => ({ ...t, source })),
        logs: (m.logs as LogLine[]).map((l) => ({ ...l, source })),
        nextRequest: m.nextRequest as string | null | undefined,
        skip: m.skip === true,
        error: error ? { source, message: `${error.name && error.name !== 'Error' ? `${error.name}: ` : ''}${error.message}`, line: error.line } : undefined,
      });
    };
    worker.postMessage({ type: 'context', ...clone(context), offset: built.offset });
  });
}

export interface Chained {
  readonly scopes: ScriptScopes;
  readonly request: ScriptRequest;
  readonly tests: TestResult[];
  readonly logs: LogLine[];
  readonly errors: { readonly source: string; readonly message: string; readonly line: number }[];
  nextRequest?: string | null;
  skip: boolean;
}

/** Runs scripts one after another (collection, folders, request), each seeing what the last changed. */
export async function runScripts(scripts: readonly { readonly source: string; readonly script: string }[], context: ScriptContext, sender: ScriptSender): Promise<Chained> {
  const out: Chained = { scopes: clone(context.scopes), request: clone(context.request), tests: [], logs: [], errors: [], skip: false };
  for (const { source, script } of scripts) {
    if (!script.trim()) continue;
    const run = await runScript(script, source, { ...context, scopes: out.scopes, request: out.request }, sender);
    Object.assign(out.scopes, run.scopes);
    Object.assign(out.request, run.request);
    out.tests.push(...run.tests);
    out.logs.push(...run.logs);
    if (run.error) out.errors.push(run.error);
    if (run.nextRequest !== undefined) out.nextRequest = run.nextRequest;
    if (run.skip) out.skip = true;
  }
  return out;
}
