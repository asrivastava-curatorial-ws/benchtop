/** Mixes to files and makes long changes, away from the page. */
import mp3Url from 'wasm-media-encoders/wasm/mp3?url';
import { mp3Encoder, pcmEncoder } from '../audio/jobs';
import { fromDb, LoudnessMeter } from '../audio/loudness';
import { Engine, PIECE, type RunOptions } from './engine';
import { fxInfo } from './fx';
import { type FxSlot, type Project, RATE } from './model';
import { declick, declip, findTempo, repitched, respeed, spectralGain, stretched } from './process';

export interface MixArgs {
  project: Project;
  from: number;
  to: number;
  options: RunOptions;
  sounds: Record<string, { channels: number; frames: number }>;
  /** Pieces as numbers, or finished bytes. */
  as: 'sound' | 'pcm16' | 'pcm24' | 'float' | 'mp3';
  bitrate: number;
  /** Louder or quieter at the end, in dB. */
  gain: number;
}
export type Change =
  | { kind: 'stretch'; by: number }
  | { kind: 'speed'; by: number }
  | { kind: 'pitch'; steps: number }
  | { kind: 'declick'; sensitivity: number }
  | { kind: 'declip' }
  | { kind: 'spectral'; low: number; high: number; gain: number }
  | { kind: 'fx'; slots: FxSlot[]; tempo: number; tail: number };
export type Ask =
  | { t: 'mix'; args: MixArgs }
  | { t: 'change'; change: Change; sound: Float32Array[] }
  | { t: 'tempo'; sound: Float32Array }
  | { t: 'data'; ask: number; data: Float32Array[] | null; error?: string }
  | { t: 'taken' };
export type Tell =
  | { t: 'need'; ask: number; sound: string; index: number }
  | { t: 'piece'; sound?: Float32Array[]; bytes?: Uint8Array }
  | { t: 'progress'; part: number }
  | { t: 'done'; result: unknown }
  | { t: 'failed'; message: string };

const scope = self as unknown as { postMessage(m: Tell, move?: Transferable[]): void; onmessage: ((e: MessageEvent<Ask>) => void) | null };
const asked = new Map<number, (d: Float32Array[]) => void>();
let asks = 0;
let taken: (() => void) | null = null;
let failed: ((e: Error) => void) | null = null;

export interface MixResult {
  frames: number;
  /** LUFS, dBTP. */
  loudness: number;
  truePeak: number;
  range: number;
}
async function mix(a: MixArgs): Promise<MixResult> {
  const e = new Engine(a.project);
  e.options = a.options;
  for (const [id, s] of Object.entries(a.sounds)) e.sounds.know(id, s.channels, s.frames);
  e.sounds.pinned = new Set(a.project.tracks.flatMap((t) => (t.instrument?.kind === 'sampler' && typeof t.instrument.values.sound === 'string' ? [t.instrument.values.sound] : [])));
  const load = async (from: number, to: number) => {
    const need = e.needs(from, to);
    await Promise.all(
      need
        .filter((p) => !e.sounds.has(p.sound, p.index))
        .map(
          (p) =>
            new Promise<void>((resolve) => {
              const ask = ++asks;
              asked.set(ask, (data) => {
                e.sounds.put(p.sound, p.index, data);
                resolve();
              });
              scope.postMessage({ t: 'need', ask, sound: p.sound, index: p.index });
            }),
        ),
    );
    e.sounds.keep(new Set(need.map((p) => `${p.sound}:${p.index}`)));
  };
  const meter = new LoudnessMeter(RATE, 2);
  const encoder =
    a.as === 'mp3'
      ? await mp3Encoder(new Uint8Array(await (await fetch(mp3Url)).arrayBuffer()), 2, a.bitrate, RATE)
      : a.as === 'pcm16' || a.as === 'pcm24'
        ? pcmEncoder(a.as === 'pcm16' ? 16 : 24)
        : null;
  const step = PIECE / 2;
  const total = a.to - a.from;
  const g = fromDb(a.gain);
  await load(a.from, a.from + step + e.latency);
  e.seek(a.from);
  for (let done = 0; done < total; done += step) {
    const n = Math.min(step, total - done);
    await load(a.from + done, a.from + done + n + e.latency + 256);
    const [l, r] = [new Float32Array(n), new Float32Array(n)];
    e.render(l, r);
    if (g !== 1)
      for (let i = 0; i < n; i++) {
        l[i] *= g;
        r[i] *= g;
      }
    meter.push([l, r]);
    let m: Tell;
    let move: Transferable[];
    if (encoder) {
      const bytes = encoder.encode([l, r]).slice();
      [m, move] = [{ t: 'piece', bytes }, [bytes.buffer]];
    } else if (a.as === 'float') {
      const both = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        both[i * 2] = l[i];
        both[i * 2 + 1] = r[i];
      }
      const bytes = new Uint8Array(both.buffer);
      [m, move] = [{ t: 'piece', bytes }, [bytes.buffer]];
    } else [m, move] = [{ t: 'piece', sound: [l, r] }, [l.buffer, r.buffer]];
    const ok = new Promise<void>((resolve) => {
      taken = resolve;
    });
    scope.postMessage(m, move);
    await ok;
    scope.postMessage({ t: 'progress', part: (done + n) / total });
  }
  const rest = encoder?.end().slice();
  if (rest?.length) scope.postMessage({ t: 'piece', bytes: rest }, [rest.buffer]);
  const res = meter.result();
  return { frames: total, loudness: res.integrated, truePeak: res.truePeak, range: res.range };
}

function change(c: Change, x: Float32Array[]): { sound: Float32Array[]; count?: number } {
  const report = (part: number) => scope.postMessage({ t: 'progress', part });
  switch (c.kind) {
    case 'stretch':
      return { sound: stretched(x, c.by, report) };
    case 'speed':
      return { sound: respeed(x, c.by) };
    case 'pitch':
      return { sound: repitched(x, c.steps, report) };
    case 'declick':
      return declick(x, c.sensitivity);
    case 'declip':
      return declip(x);
    case 'spectral':
      return { sound: spectralGain(x, c.low, c.high, c.gain) };
    default: {
      // Effects run to the end of their echo; what they are late by is cut from the front.
      const run = c.slots.flatMap((s) => {
        const info = s.on ? fxInfo(s.fx) : undefined;
        if (!info) return [];
        const fx = info.build(RATE);
        fx.set(s.values, c.tempo);
        return [fx];
      });
      const late = run.reduce((n, f) => n + f.latency, 0);
      const n = x[0].length + c.tail;
      const [l, r] = [new Float32Array(n + late), new Float32Array(n + late)];
      l.set(x[0]);
      r.set(x[1] ?? x[0]);
      for (let i = 0; i < l.length; i += 512) {
        const [a, b] = [l.subarray(i, i + 512), r.subarray(i, i + 512)];
        for (const f of run) f.process(a, b);
        if (i % 51200 === 0) report(i / l.length);
      }
      return { sound: [l.slice(late), r.slice(late)] };
    }
  }
}

scope.onmessage = ({ data }) => {
  const fail = (e: unknown) => scope.postMessage({ t: 'failed', message: e instanceof Error ? e.message : String(e) });
  switch (data.t) {
    case 'data':
      if (data.data) asked.get(data.ask)?.(data.data);
      else failed?.(new Error(data.error ?? 'A sound could not be read.'));
      asked.delete(data.ask);
      return;
    case 'taken':
      taken?.();
      return;
    case 'mix': {
      const broken = new Promise<never>((_, reject) => {
        failed = reject;
      });
      Promise.race([mix(data.args), broken]).then((result) => scope.postMessage({ t: 'done', result }), fail);
      return;
    }
    case 'tempo':
      try {
        scope.postMessage({ t: 'done', result: findTempo(data.sound) });
      } catch (e) {
        fail(e);
      }
      return;
    case 'change':
      try {
        const r = change(data.change, data.sound);
        scope.postMessage(
          { t: 'done', result: r },
          r.sound.map((c) => c.buffer),
        );
      } catch (e) {
        fail(e);
      }
  }
};
