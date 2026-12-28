/** Sends work to the studio's worker, and stops it when it is no longer wanted. */
import { ToolError } from '../errors';
import type { JobMessage, JobRequest, JobResults } from './xj.worker';

export class JobError extends ToolError {
  constructor(
    message: string,
    readonly file?: string,
    readonly offset?: number,
  ) {
    super(message);
    this.name = 'JobError';
  }
}
export class Stopped extends Error {
  constructor() {
    super('Stopped.');
    this.name = 'AbortError';
  }
}

let worker: Worker | null = null;
let next = 1;
const waiting = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void }>();

function start(): Worker {
  const w = new Worker(new URL('./xj.worker.ts', import.meta.url), { type: 'module', name: 'benchtop-xml' });
  w.onmessage = (e: MessageEvent<JobMessage>) => {
    const m = e.data;
    const who = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.ok) who?.done(m.value);
    else who?.fail(new JobError(m.error.message, m.error.file, m.error.offset));
  };
  w.onerror = (e) => {
    e.preventDefault?.();
    stopJobs(new Error('The checker could not start.'));
  };
  return w;
}

export function stopJobs(reason: Error = new Stopped()): void {
  worker?.terminate();
  worker = null;
  for (const w of waiting.values()) w.fail(reason);
  waiting.clear();
}

export function startJob<K extends JobRequest['task']>(job: Extract<JobRequest, { task: K }>): Promise<JobResults[K]> {
  worker ??= start();
  const id = next++;
  return new Promise<JobResults[K]>((done, fail) => {
    waiting.set(id, { done: done as (v: unknown) => void, fail });
    worker?.postMessage({ id, job });
  });
}
