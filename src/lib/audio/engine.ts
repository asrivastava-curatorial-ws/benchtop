/** The page's side of the sound worker, and a player that listens to a timeline while it is being edited. */
import type { CleanArgs, MasterResult, MixArgs, MixResult } from './jobs';
import type { Answer, EncodeArgs, PlayArgs, Request } from './jobs.worker';
import type { MixOptions } from './mixer';
import type { SoundStore } from './store';
import { RATE, type Timeline } from './timeline';

export class StoppedError extends Error {
  constructor() {
    super('Stopped.');
    this.name = 'StoppedError';
  }
}

interface Job {
  store: Pick<SoundStore, 'read'>;
  piece?: (piece: Float32Array[] | Uint8Array) => Promise<void> | void;
  /** Lets the page hold the next piece back; without it the worker goes on at once. */
  paced?: boolean;
  progress?: (fraction: number) => void;
  resolve: (result: never) => void;
  reject: (error: Error) => void;
}

let worker: Worker | null = null;
let jobs = 0;
const running = new Map<number, Job>();

function start(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./jobs.worker.ts', import.meta.url), { type: 'module', name: 'studio-sound' });
  w.onmessage = ({ data: m }: MessageEvent<Answer>) => {
    const job = running.get(m.job);
    if (m.t === 'need') {
      const answer = (r: Request, transfer: Transferable[] = []) => w.postMessage(r, transfer);
      if (!job) {
        answer({ t: 'sound', ask: m.ask, sound: null });
        return;
      }
      job.store
        .read(m.sound, m.from, m.count)
        .then((sound) => answer({ t: 'sound', ask: m.ask, sound }))
        .catch((error: unknown) => answer({ t: 'sound', ask: m.ask, sound: null, error: error instanceof Error ? error.message : String(error) }));
      return;
    }
    if (!job) return;
    switch (m.t) {
      case 'piece':
        Promise.resolve(job.piece?.(m.piece))
          .then(() => {
            if (!job.paced) w.postMessage({ t: 'go', job: m.job } satisfies Request);
          })
          .catch((error: unknown) => {
            running.delete(m.job);
            w.postMessage({ t: 'stop', job: m.job } satisfies Request);
            job.reject(error instanceof Error ? error : new Error(String(error)));
          });
        return;
      case 'progress':
        job.progress?.(m.fraction);
        return;
      case 'done':
        running.delete(m.job);
        job.resolve(m.result as never);
        return;
      case 'failed':
        running.delete(m.job);
        job.reject(m.message ? new Error(m.message) : new StoppedError());
    }
  };
  w.onerror = (event) => {
    const error = new Error(event.message || 'The sound engine stopped.');
    for (const job of running.values()) job.reject(error);
    running.clear();
    w.terminate();
    if (worker === w) worker = null;
  };
  worker = w;
  return w;
}

export interface Running<T> {
  readonly result: Promise<T>;
  stop(): void;
}

type Kinds = { mix: [MixArgs, MixResult]; master: [EncodeArgs, MasterResult]; clean: [CleanArgs, { peaks: Uint8Array; frames: number }]; play: [PlayArgs, never] };

function runJob<K extends keyof Kinds>(kind: K, args: Kinds[K][0], how: Omit<Job, 'resolve' | 'reject'>): Running<Kinds[K][1]> & { go(): void } {
  const w = start();
  const id = ++jobs;
  const result = new Promise<Kinds[K][1]>((resolve, reject) => {
    running.set(id, { ...how, resolve: resolve as (r: never) => void, reject });
  });
  w.postMessage({ t: 'run', job: id, kind, args } as Request);
  return {
    result,
    stop: () => {
      const job = running.get(id);
      if (!job) return;
      running.delete(id);
      w.postMessage({ t: 'stop', job: id } satisfies Request);
      job.reject(new StoppedError());
    },
    go: () => w.postMessage({ t: 'go', job: id } satisfies Request),
  };
}

export const startMix = (store: SoundStore, args: MixArgs, piece: (sound: Float32Array[]) => Promise<void>, progress?: (f: number) => void): Running<MixResult> =>
  runJob('mix', args, { store, piece: piece as Job['piece'], progress });
export const startMaster = (store: SoundStore, args: EncodeArgs, piece: (bytes: Uint8Array) => Promise<void> | void, progress?: (f: number) => void): Running<MasterResult> =>
  runJob('master', args, { store, piece: piece as Job['piece'], progress });
export const startClean = (store: SoundStore, args: CleanArgs, piece: (sound: Float32Array[]) => Promise<void>, progress?: (f: number) => void): Running<{ peaks: Uint8Array; frames: number }> =>
  runJob('clean', args, { store, piece: piece as Job['piece'], progress });

/* ------------------------------------------------------------------- listening -- */

const BLOCK = 8192;
/** How far ahead sound is handed to the speakers, in seconds. */
const AHEAD = 0.6;

export interface PlayOptions {
  duck: NonNullable<MixOptions['duck']>;
  sounds: Record<string, number>;
  gain: number;
  ceiling: number;
  bypass: boolean;
  /** Plays from `from` to `to` and starts over. */
  loop?: { from: number; to: number } | null;
  /** Stops here. */
  until?: number;
  speed?: number;
}

let shared: AudioContext | null = null;
/** One audio context for the studio, at the rate its recordings have. */
export function audio(): AudioContext {
  if (typeof AudioContext === 'undefined') throw new Error('This system web view cannot play sound.');
  if (!shared || shared.state === 'closed') shared = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
  if (shared.state === 'suspended') void shared.resume();
  return shared;
}

/** Plays a timeline. The position comes from the sound card's clock, so the picture stays with the sound. */
export class Player {
  private job: ReturnType<typeof runJob<'play'>> | null = null;
  private nodes: AudioBufferSourceNode[] = [];
  private startedAt = 0;
  private from = 0;
  private scheduled = 0;
  private turn = 0;
  private end = Number.POSITIVE_INFINITY;
  private loop: { from: number; to: number } | null = null;
  private meters: { at: number; peak: number; rms: number }[] = [];
  private out: GainNode | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** Called when playing stops by itself. */
  onEnd: (() => void) | null = null;
  onError: ((error: Error) => void) | null = null;

  constructor(private readonly store: SoundStore) {}

  get playing(): boolean {
    return this.job !== null;
  }

  /** The frame being heard now. */
  get position(): number {
    if (!this.job || !shared) return this.from;
    const gone = Math.max(0, Math.round((shared.currentTime - this.startedAt) * RATE));
    if (this.loop) {
      const length = this.loop.to - this.loop.from;
      const at = this.from + gone;
      return at < this.loop.to ? at : this.loop.from + ((at - this.loop.to) % length);
    }
    return Math.min(this.end, this.from + gone);
  }

  /** Level of what is being heard: peak and RMS, 0 to 1. */
  get level(): { peak: number; rms: number } {
    if (!shared || !this.job) return { peak: 0, rms: 0 };
    const now = shared.currentTime;
    while (this.meters.length > 1 && this.meters[1].at <= now) this.meters.shift();
    return this.meters[0] && this.meters[0].at <= now ? this.meters[0] : { peak: 0, rms: 0 };
  }

  play(timeline: Timeline, from: number, options: PlayOptions): void {
    this.stop();
    const ctx = audio();
    const turn = ++this.turn;
    this.from = from;
    this.scheduled = 0;
    this.loop = options.loop && options.loop.to - options.loop.from > RATE / 10 ? options.loop : null;
    this.end = options.until ?? Number.POSITIVE_INFINITY;
    this.startedAt = Number.POSITIVE_INFINITY;
    this.meters = [];
    const out = ctx.createGain();
    out.connect(ctx.destination);
    this.out = out;
    const open = (at: number) =>
      runJob(
        'play',
        { timeline, duck: options.duck, sounds: options.sounds, from: at, block: BLOCK, gain: options.gain, ceiling: options.ceiling, bypass: options.bypass },
        { store: this.store, paced: true, piece: (piece) => this.take(piece as Float32Array[], turn) },
      );
    const begin = (start: number) => {
      const job = open(start);
      this.job = job;
      job.result.catch((error: Error) => {
        if (turn !== this.turn || error instanceof StoppedError) return;
        this.stop();
        this.onError?.(error);
      });
    };
    this.reopen = begin;
    begin(from);
    // Asks for the next block whenever less than AHEAD seconds wait to be heard.
    this.timer = setInterval(() => this.pump(), 60);
  }
  private reopen: ((from: number) => void) | null = null;
  private held = false;

  private take(piece: Float32Array[], turn: number): void {
    if (turn !== this.turn || !shared || !this.out) return;
    const ctx = shared;
    if (this.startedAt === Number.POSITIVE_INFINITY) this.startedAt = ctx.currentTime + 0.05;
    const at = this.from + this.scheduled;
    let n = piece[0].length;
    const stopAt = this.loop ? this.wrapEnd() : this.end;
    if (at + n > stopAt) n = Math.max(0, stopAt - at);
    if (n > 0) {
      const buffer = ctx.createBuffer(2, n, RATE);
      buffer.copyToChannel(piece[0].subarray(0, n) as Float32Array<ArrayBuffer>, 0);
      buffer.copyToChannel(piece[1].subarray(0, n) as Float32Array<ArrayBuffer>, 1);
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(this.out);
      const when = this.startedAt + this.scheduled / RATE;
      node.start(Math.max(when, ctx.currentTime));
      this.nodes.push(node);
      node.onended = () => {
        this.nodes = this.nodes.filter((x) => x !== node);
      };
      for (let i = 0; i < n; i += 2048) {
        let peak = 0;
        let sum = 0;
        const to = Math.min(n, i + 2048);
        for (let k = i; k < to; k++) {
          const v = Math.max(Math.abs(piece[0][k]), Math.abs(piece[1][k]));
          if (v > peak) peak = v;
          sum += v * v;
        }
        this.meters.push({ at: when + i / RATE, peak, rms: Math.sqrt(sum / (to - i)) });
      }
      this.scheduled += n;
    }
    if (n < piece[0].length) {
      if (this.loop) {
        // Back to the loop's start; what is scheduled plays on meanwhile.
        this.job?.stop();
        this.reopen?.(this.loop.from);
        return;
      }
      this.job?.stop();
      const left = this.startedAt + this.scheduled / RATE - ctx.currentTime;
      this.finishing = setTimeout(
        () => {
          if (turn !== this.turn) return;
          this.stop(this.end);
          this.onEnd?.();
        },
        Math.max(0, left * 1000),
      );
      this.held = false;
      return;
    }
    this.held = true;
    this.pump();
  }
  private finishing: ReturnType<typeof setTimeout> | undefined;
  /** Where the running round of the loop ends, counted on from the start. */
  private wrapEnd(): number {
    const l = this.loop as { from: number; to: number };
    const first = l.to - this.from;
    if (this.scheduled < first) return l.to;
    const length = l.to - l.from;
    return l.to + (Math.floor((this.scheduled - first) / length) + 1) * length;
  }

  private pump(): void {
    if (!this.job || !shared || !this.held) return;
    const waiting = this.startedAt + this.scheduled / RATE - shared.currentTime;
    if (waiting > AHEAD) return;
    this.held = false;
    this.job.go();
  }

  /** Stops, and stays at `at` or where it was. */
  stop(at?: number): number {
    const where = at ?? this.position;
    this.turn++;
    clearInterval(this.timer);
    clearTimeout(this.finishing);
    this.job?.stop();
    this.job = null;
    this.held = false;
    const out = this.out;
    this.out = null;
    if (out && shared) {
      // A cut would click; let it fall in a hundredth of a second.
      out.gain.setTargetAtTime(0, shared.currentTime, 0.004);
      const old = this.nodes;
      setTimeout(() => {
        for (const n of old) {
          try {
            n.stop();
          } catch {
            /* it has ended */
          }
        }
        out.disconnect();
      }, 40);
    }
    this.nodes = [];
    this.from = where;
    return where;
  }
}

export type { EncodeArgs };
