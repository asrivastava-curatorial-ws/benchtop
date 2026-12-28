/** Heavy work for the XML & JSON Studio, away from the window: checking, transforming and querying. */
import { type CheckRequest, type CheckResult, canonical, check } from './libxml';
import { type ProfileRow, type TransformRequest, transformFiles } from './run';
import { runXQuery } from './xquery';
import type { TextFile } from './xsd';
import type { Results } from './xslt/engine';

export type JobRequest =
  | ({ task: 'check' } & CheckRequest)
  | { task: 'canonical'; text: string; comments: boolean }
  | ({ task: 'transform' } & TransformRequest)
  | { task: 'xquery'; query: string; file: TextFile | null; files: TextFile[] };

export interface JobResults {
  check: CheckResult;
  canonical: string;
  transform: Results & { milliseconds: number; profile: ProfileRow[] };
  xquery: { items: string[]; changed: string | null; milliseconds: number };
}

export type JobMessage = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: { message: string; file?: string; offset?: number; code?: string } };

const scope = self as unknown as { onmessage: ((e: MessageEvent<{ id: number; job: JobRequest }>) => void) | null; postMessage(m: JobMessage): void };

async function run(job: JobRequest): Promise<unknown> {
  switch (job.task) {
    case 'check':
      return check(job);
    case 'canonical':
      return canonical(job.text, job.comments);
    case 'transform':
      return transformFiles(job);
    case 'xquery':
      return runXQuery(job.query, job.file, job.files);
  }
}

let queue: Promise<void> = Promise.resolve();
scope.onmessage = (e) => {
  const { id, job } = e.data;
  queue = queue.then(async () => {
    try {
      scope.postMessage({ id, ok: true, value: await run(job) });
    } catch (error) {
      const x = error as { message?: string; file?: string; offset?: number; code?: string };
      scope.postMessage({ id, ok: false, error: { message: x.message ?? String(error), file: x.file, offset: x.offset, code: x.code } });
    }
  });
};
