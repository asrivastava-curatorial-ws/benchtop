/** One worker for each long job; closing it stops the job. */
import type { Job } from './jobs.worker';

type Without<T> = T extends unknown ? T : never;
export interface Running<T> {
  done: Promise<T>;
  stop: () => void;
}
export function pixelJob(job: Without<Job>, report?: (part: number) => void): Running<Uint8ClampedArray> {
  const worker = new Worker(new URL('./jobs.worker.ts', import.meta.url), { type: 'module' });
  let stop = () => {};
  const done = new Promise<Uint8ClampedArray>((resolve, reject) => {
    stop = () => {
      worker.terminate();
      reject(new Error('Stopped.'));
    };
    worker.onmessage = (e: MessageEvent<{ part?: number; out?: Uint8ClampedArray; error?: string }>) => {
      if (e.data.part !== undefined) return report?.(e.data.part);
      worker.terminate();
      if (e.data.out) resolve(e.data.out);
      else reject(new Error(e.data.error ?? 'This did not work.'));
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || 'This did not work.'));
    };
    worker.postMessage(job);
  });
  return { done, stop: () => stop() };
}
