/** Long work on pixels, away from the page: filling holes, packing WebP and AVIF, joining exposures. */
import { type EncodeRequest, encodeRgba } from '../image-codecs';
import { type Frame, fuse, type StackHow, stack } from './combine';
import { inpaint } from './inpaint';

export type Job =
  | { kind: 'inpaint'; rgba: Uint8ClampedArray; mask: Uint8ClampedArray; width: number; height: number; seed: number }
  | ({ kind: 'encode' } & EncodeRequest)
  | { kind: 'stack'; how: StackHow; frames: Frame[]; width: number; height: number }
  | { kind: 'fuse'; frames: Frame[]; width: number; height: number };

self.onmessage = async (e: MessageEvent<Job>) => {
  const job = e.data;
  const report = (part: number) => self.postMessage({ part });
  try {
    let out: Uint8ClampedArray | Uint8Array;
    if (job.kind === 'inpaint') out = inpaint(job.rgba, job.mask, job.width, job.height, report, job.seed);
    else if (job.kind === 'stack') out = stack(job.frames, job.width, job.height, job.how);
    else if (job.kind === 'fuse') out = fuse(job.frames, job.width, job.height, report);
    else out = await encodeRgba(job);
    self.postMessage({ out }, { transfer: [out.buffer as ArrayBuffer] });
  } catch (error) {
    self.postMessage({ error: (error as Error).message });
  }
};
