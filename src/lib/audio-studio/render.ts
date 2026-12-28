/** Starts the long jobs of render.worker.ts; each has a worker of its own, so stopping one stops it at once. */
import type { SoundStore } from '../audio/store';
import { PIECE } from './engine';
import type { Ask, Change, MixArgs, MixResult, Tell } from './render.worker';

export interface Running<T> {
  result: Promise<T>;
  stop: () => void;
}
export class Stopped extends Error {
  constructor() {
    super('Stopped.');
  }
}
function run<T>(
  first: Ask,
  move: Transferable[],
  how: { store?: SoundStore; piece?: (p: { sound?: Float32Array[]; bytes?: Uint8Array }) => Promise<void> | void; progress?: (part: number) => void },
): Running<T> {
  const w = new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' });
  let stop = () => {};
  const result = new Promise<T>((resolve, reject) => {
    const end = (f: () => void) => {
      w.terminate();
      f();
    };
    stop = () => end(() => reject(new Stopped()));
    // One piece after another, in their order.
    let chain: Promise<void> = Promise.resolve();
    w.onmessage = ({ data }: MessageEvent<Tell>) => {
      switch (data.t) {
        case 'need':
          how.store?.read(data.sound, data.index * PIECE, PIECE).then(
            (d) =>
              w.postMessage(
                { t: 'data', ask: data.ask, data: d } satisfies Ask,
                d.map((x) => x.buffer),
              ),
            (e: Error) => w.postMessage({ t: 'data', ask: data.ask, data: null, error: e.message } satisfies Ask),
          );
          return;
        case 'piece':
          chain = chain.then(() => how.piece?.(data));
          chain.then(
            () => w.postMessage({ t: 'taken' } satisfies Ask),
            (e: Error) => end(() => reject(e)),
          );
          return;
        case 'progress':
          how.progress?.(data.part);
          return;
        case 'failed':
          end(() => reject(new Error(data.message)));
          return;
        case 'done':
          chain.then(() => end(() => resolve(data.result as T)), reject);
      }
    };
    w.onerror = (e) => end(() => reject(new Error(e.message || 'The sound engine stopped.')));
    w.postMessage(first, move);
  });
  return { result, stop: () => stop() };
}
export const startMix = (store: SoundStore, args: MixArgs, piece: (p: { sound?: Float32Array[]; bytes?: Uint8Array }) => Promise<void> | void, progress?: (part: number) => void): Running<MixResult> =>
  run<MixResult>({ t: 'mix', args }, [], { store, piece, progress });
export const startChange = (change: Change, sound: Float32Array[], progress?: (part: number) => void): Running<{ sound: Float32Array[]; count?: number }> =>
  run(
    { t: 'change', change, sound },
    sound.map((x) => x.buffer),
    { progress },
  );
export const startTempo = (sound: Float32Array): Running<{ tempo: number; first: number; sure: number } | null> => run({ t: 'tempo', sound }, [sound.buffer], {});
