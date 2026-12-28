/** Runs the studio's long jobs away from the page. The page answers its questions for sound, and takes the pieces it makes. */
import mp3Url from 'wasm-media-encoders/wasm/mp3?url';
import { type CleanArgs, clean, type Emit, type Encoder, type MasterArgs, type MixArgs, master, mixDown, mp3Encoder, pcmEncoder } from './jobs';
import { Mixer, type MixOptions } from './mixer';
import { cachedReader } from './store';
import type { Timeline } from './timeline';

export interface PlayArgs {
  timeline: Timeline;
  duck: NonNullable<MixOptions['duck']>;
  sounds: Record<string, number>;
  from: number;
  block: number;
  gain: number;
  ceiling: number;
  bypass: boolean;
}
export interface EncodeArgs extends MasterArgs {
  format: 'mp3' | 'pcm16' | 'pcm24' | 'none';
  bitrate: number;
}

export type Request =
  | { t: 'run'; job: number; kind: 'mix'; args: MixArgs }
  | { t: 'run'; job: number; kind: 'master'; args: EncodeArgs }
  | { t: 'run'; job: number; kind: 'clean'; args: CleanArgs }
  | { t: 'run'; job: number; kind: 'play'; args: PlayArgs }
  | { t: 'sound'; ask: number; sound: Float32Array[] | null; error?: string }
  | { t: 'go'; job: number }
  | { t: 'stop'; job: number };

export type Answer =
  | { t: 'need'; job: number; ask: number; sound: string; from: number; count: number }
  | { t: 'piece'; job: number; piece: Float32Array[] | Uint8Array }
  | { t: 'progress'; job: number; fraction: number }
  | { t: 'done'; job: number; result: unknown }
  | { t: 'failed'; job: number; message: string };

const scope = self as unknown as { postMessage(m: Answer, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<Request>) => void) | null };

const asked = new Map<number, { resolve: (s: Float32Array[]) => void; reject: (e: Error) => void }>();
const waiting = new Map<number, () => void>();
const stopped = new Set<number>();
let asks = 0;

class Stopped extends Error {}

const readerFor = (job: number) =>
  cachedReader({
    read: (sound, from, count) =>
      new Promise((resolve, reject) => {
        if (stopped.has(job)) {
          reject(new Stopped());
          return;
        }
        const ask = ++asks;
        asked.set(ask, { resolve, reject });
        scope.postMessage({ t: 'need', job, ask, sound, from, count });
      }),
  });

const emitter =
  (job: number): Emit<Float32Array[] | Uint8Array> =>
  (piece) =>
    new Promise((resolve, reject) => {
      if (stopped.has(job)) {
        reject(new Stopped());
        return;
      }
      waiting.set(job, () => (stopped.has(job) ? reject(new Stopped()) : resolve()));
      const own = piece instanceof Uint8Array ? piece : piece.map((x) => (x.byteLength === x.buffer.byteLength ? x : x.slice()));
      scope.postMessage({ t: 'piece', job, piece: own }, own instanceof Uint8Array ? [own.buffer] : own.map((x) => x.buffer));
    });

let mp3: Promise<WebAssembly.Module> | null = null;
const lame = () => {
  mp3 ??= fetch(mp3Url)
    .then((r) => r.arrayBuffer())
    .then((b) => WebAssembly.compile(b));
  return mp3;
};

async function run(m: Extract<Request, { t: 'run' }>): Promise<unknown> {
  const { job } = m;
  const read = readerFor(job);
  const emit = emitter(job);
  let last = 0;
  const progress = (fraction: number) => {
    const now = performance.now();
    if (now - last < 80 && fraction < 1) return;
    last = now;
    scope.postMessage({ t: 'progress', job, fraction });
  };
  switch (m.kind) {
    case 'mix':
      return mixDown(m.args, read, emit, progress);
    case 'master': {
      const { format, bitrate, channels } = m.args;
      const encoder: Encoder | null = format === 'mp3' ? await mp3Encoder(await lame(), channels, bitrate) : format === 'none' ? null : pcmEncoder(format === 'pcm16' ? 16 : 24);
      const result = await master(
        m.args,
        read,
        async (sound) => {
          const bytes = encoder?.encode(sound);
          if (bytes?.length) await emit(bytes);
        },
        progress,
      );
      const rest = encoder?.end();
      if (rest?.length) await emit(rest);
      return result;
    }
    case 'clean': {
      const { Rnnoise } = await import('@shiguredo/rnnoise-wasm');
      const noise = await Rnnoise.load();
      const states: { destroy(): void }[] = [];
      try {
        return await clean(
          m.args,
          () => {
            const state = noise.createDenoiseState();
            states.push(state);
            // RNNoise gives each frame back two frames late.
            return { run: (f) => void state.processFrame(f), delay: noise.frameSize * 2 };
          },
          read,
          emit,
          progress,
        );
      } finally {
        for (const s of states) s.destroy();
      }
    }
    case 'play': {
      const a = m.args;
      const mixer = new Mixer(a.timeline, read, { channels: (s) => a.sounds[s] ?? 1, duck: a.duck, gain: a.gain, ceiling: a.ceiling, bypass: a.bypass });
      await mixer.seek(a.from);
      for (;;) await emit(await mixer.next(a.block));
    }
  }
}

scope.onmessage = ({ data: m }) => {
  switch (m.t) {
    case 'run':
      run(m)
        .then((result) => scope.postMessage({ t: 'done', job: m.job, result }))
        .catch((error: unknown) => {
          if (error instanceof Stopped) scope.postMessage({ t: 'failed', job: m.job, message: '' });
          else scope.postMessage({ t: 'failed', job: m.job, message: error instanceof Error ? error.message : String(error) });
        })
        .finally(() => {
          waiting.delete(m.job);
          stopped.delete(m.job);
        });
      return;
    case 'sound': {
      const w = asked.get(m.ask);
      asked.delete(m.ask);
      if (m.sound) w?.resolve(m.sound);
      else w?.reject(new Error(m.error || 'A recording could not be read.'));
      return;
    }
    case 'go': {
      const next = waiting.get(m.job);
      waiting.delete(m.job);
      next?.();
      return;
    }
    case 'stop': {
      stopped.add(m.job);
      const next = waiting.get(m.job);
      waiting.delete(m.job);
      next?.();
    }
  }
};
