/**
 * The long jobs of the studio: mixing a timeline into one sound, mastering that sound into a finished
 * file, and cleaning a recording. They read and give sound in pieces, so length does not matter, and
 * they run in a worker (jobs.worker.ts); nothing here touches the page.
 */
import { fromDb, Limiter } from './dsp';
import { type Loudness, LoudnessMeter } from './loudness';
import { Mixer, type MixOptions, type Reader } from './mixer';
import { floorLevel, PeakBuilder, type Peaks, packPeaks, soundingParts } from './peaks';
import { Resampler } from './resample';
import { duration, RATE, type Timeline } from './timeline';
import { encodePcm } from './wav';

/** Hands over a piece and waits until it is dealt with. */
export type Emit<T> = (piece: T) => Promise<void>;
export type Progress = (fraction: number) => void;

const BLOCK = 1 << 15;

const toMono = (l: Float32Array, r: Float32Array): Float32Array => {
  const out = new Float32Array(l.length);
  for (let i = 0; i < l.length; i++) out[i] = (l[i] + r[i]) / 2;
  return out;
};

export interface MixArgs {
  timeline: Timeline;
  duck: NonNullable<MixOptions['duck']>;
  /** Channels of each sound. */
  sounds: Record<string, number>;
  /** Channels of the result. */
  channels: 1 | 2;
}
export interface MixResult {
  loudness: Loudness;
  peaks: Uint8Array;
  frames: number;
}

/** Plays the whole timeline into one sound, before any mastering. */
export async function mixDown(args: MixArgs, read: Reader, emit: Emit<Float32Array[]>, progress: Progress): Promise<MixResult> {
  const total = duration(args.timeline);
  if (!total) throw new Error('There is nothing on the timeline yet.');
  const mixer = new Mixer(args.timeline, read, { channels: (s) => args.sounds[s] ?? 1, duck: args.duck });
  await mixer.seek(0);
  const meter = new LoudnessMeter(RATE, args.channels);
  const peaks = new PeakBuilder();
  for (let at = 0; at < total; at += BLOCK) {
    const [l, r] = await mixer.next(Math.min(BLOCK, total - at));
    const out = args.channels === 1 ? [toMono(l, r)] : [l, r];
    meter.push(out);
    peaks.push(out);
    await emit(out);
    progress(Math.min(1, (at + BLOCK) / total));
  }
  return { loudness: meter.result(), peaks: packPeaks(peaks.finish(args.channels)), frames: total };
}

/* ------------------------------------------------------------------- mastering -- */

export interface Target {
  /** What the level is measured in: loudness for podcasts, plain RMS for ACX. */
  measure: 'lufs' | 'rms';
  level: number;
  /** Highest true peak, in dB. */
  ceiling: number;
}

/** Where the talking starts and ends, and a stretch with only the room in it to fill pauses with. */
export function layOut(peaks: Peaks, total: number, head: number, tail: number): { from: number; to: number; padStart: number; padEnd: number; tone: { from: number; to: number } | null } {
  const level = Math.max(-58, floorLevel(peaks) + 9);
  const parts = soundingParts(peaks, 0, total, Math.min(-34, level), RATE * 0.2, RATE * 0.04);
  const first = parts[0]?.from ?? 0;
  const last = parts[parts.length - 1]?.to ?? total;
  const from = Math.max(0, first - head);
  const to = Math.min(total, last + tail);
  return { from, to, padStart: head - (first - from), padEnd: tail - (to - last), tone: quietest(peaks, total) };
}

/** The quietest 0.7 seconds that are not digital silence. */
export function quietest(peaks: Peaks, total: number): { from: number; to: number } | null {
  const { rms, step } = peaks.levels[0];
  const n = Math.ceil((RATE * 0.7) / step);
  const last = Math.min(rms.length, Math.floor(total / step));
  if (last < n) return null;
  const power = (b: number) => (b === 0 ? 0 : 10 ** ((b - 255) / 20));
  let sum = 0;
  let silent = 0;
  let best: { at: number; sum: number } | null = null;
  for (let i = 0; i < last; i++) {
    sum += power(rms[i]);
    silent += rms[i] === 0 ? 1 : 0;
    if (i >= n) {
      sum -= power(rms[i - n]);
      silent -= rms[i - n] === 0 ? 1 : 0;
    }
    if (i < n - 1 || silent > 0) continue;
    if (!best || sum < best.sum) best = { at: i - n + 1, sum };
  }
  // Louder than a room is: speech all the way through, nothing to fill with.
  if (!best || best.sum / n > 10 ** (-45 / 10)) return null;
  return { from: best.at * step, to: (best.at + n) * step };
}

export interface MasterArgs {
  /** The mix, from mixDown(). */
  mix: string;
  frames: number;
  channels: 1 | 2;
  loudness: Loudness;
  target: Target | null;
  /** From layOut(). */
  from: number;
  to: number;
  padStart: number;
  padEnd: number;
  tone: { from: number; to: number } | null;
  /** Only this much of the finished sound, in frames, with a fade out: for a sample. */
  limit?: number;
}
export interface MasterResult {
  loudness: Loudness;
  /** What was turned up or down, in dB. */
  gain: number;
  frames: number;
}

/** The finished sound in pieces: with its quiet beginning and end, before gain. */
async function* dressed(a: MasterArgs, read: Reader): AsyncGenerator<Float32Array[]> {
  const tone = a.tone ? await read(a.mix, a.tone.from, a.tone.to - a.tone.from) : null;
  const cross = Math.round(RATE * 0.08);
  let toneAt = 0;
  /** Room tone, looped with soft joins. */
  const room = (n: number): Float32Array[] =>
    Array.from({ length: a.channels }, (_, c) => {
      const out = new Float32Array(n);
      if (!tone) return out;
      const x = tone[c] ?? tone[0];
      const turn = x.length - cross;
      for (let i = 0; i < n; i++) {
        const p = (toneAt + i) % turn;
        out[i] = p < cross ? x[p] * Math.sqrt(p / cross) + x[p + turn] * Math.sqrt(1 - p / cross) : x[p];
      }
      return out;
    });
  const pad = async function* (n: number): AsyncGenerator<Float32Array[]> {
    for (let left = n; left > 0; left -= BLOCK) {
      const size = Math.min(BLOCK, left);
      const out = room(size);
      toneAt += size;
      yield out;
    }
  };
  yield* pad(a.padStart);
  const soft = Math.min(Math.round(RATE * 0.02), (a.to - a.from) >> 1);
  for (let at = a.from; at < a.to; at += BLOCK) {
    const n = Math.min(BLOCK, a.to - at);
    const out = (await read(a.mix, at, n)).map((x) => x.slice());
    // A soft edge where room tone meets the recording.
    for (const x of out) {
      if (a.padStart > 0 && at - a.from < soft) for (let i = 0; i < Math.min(n, soft - (at - a.from)); i++) x[i] *= (at - a.from + i) / soft;
      if (a.padEnd > 0) for (let i = Math.max(0, a.to - soft - at); i < n; i++) x[i] *= (a.to - at - i) / soft;
    }
    yield out;
  }
  yield* pad(a.padEnd);
}

/** The gain that brings a sound to its target, trying it out once when the limiter will have work to do. */
async function solve(a: MasterArgs, read: Reader, progress: Progress): Promise<number> {
  const t = a.target;
  if (!t) return 0;
  const now = t.measure === 'rms' ? a.loudness.rms : a.loudness.integrated;
  if (now <= -100) return 0;
  // Quiet added or cut at the ends changes the RMS level of the whole; loudness leaves quiet out.
  const total = a.to - a.from + a.padStart + a.padEnd;
  const share = t.measure === 'rms' ? 10 * Math.log10(a.frames / total) : 0;
  const first = t.level - now - share;
  if (a.loudness.truePeak + first <= t.ceiling) return first;
  const limiter = new Limiter(a.channels, RATE, t.ceiling);
  const meter = new LoudnessMeter(RATE, a.channels);
  const g = fromDb(first);
  let done = 0;
  for await (const piece of dressed(a, read)) {
    for (const x of piece) for (let i = 0; i < x.length; i++) x[i] *= g;
    limiter.process(piece);
    meter.push(piece);
    done += piece[0].length;
    progress(done / total);
  }
  const got = t.measure === 'rms' ? meter.result().rms : meter.result().integrated;
  return first + Math.max(-1, Math.min(3, t.level - got));
}

/** Brings a mix to its level, adds the quiet before and after, and hands over the finished sound. */
export async function master(a: MasterArgs, read: Reader, emit: Emit<Float32Array[]>, progress: Progress): Promise<MasterResult> {
  const whole = a.to - a.from + a.padStart + a.padEnd;
  const total = Math.min(whole, a.limit ?? whole);
  const heavy = !!a.target && a.loudness.truePeak + (a.target.level - (a.target.measure === 'rms' ? a.loudness.rms : a.loudness.integrated)) > a.target.ceiling - 0.5;
  const gain = await solve(a, read, (f) => progress(f * 0.4));
  const base = heavy ? 0.4 : 0;
  const limiter = a.target ? new Limiter(a.channels, RATE, a.target.ceiling) : null;
  const meter = new LoudnessMeter(RATE, a.channels);
  const g = fromDb(gain);
  let skip = limiter?.latency ?? 0;
  let given = 0;
  const fade = a.limit && a.limit < whole ? Math.min(total, RATE * 2) : 0;
  const give = async (piece: Float32Array[]) => {
    let out = piece;
    if (skip > 0) {
      const n = Math.min(skip, piece[0].length);
      skip -= n;
      out = piece.map((x) => x.subarray(n));
    }
    if (given + out[0].length > total) out = out.map((x) => x.subarray(0, total - given));
    if (!out[0].length) return;
    if (fade)
      for (const x of out)
        for (let i = Math.max(0, total - fade - given); i < x.length; i++) {
          x[i] *= (total - given - i) / fade;
        }
    meter.push(out);
    given += out[0].length;
    await emit(out);
    progress(base + (1 - base) * Math.min(1, given / total));
  };
  for await (const piece of dressed(a, read)) {
    if (g !== 1) for (const x of piece) for (let i = 0; i < x.length; i++) x[i] *= g;
    limiter?.process(piece);
    await give(piece);
    if (given >= total) break;
  }
  if (limiter && given < total) {
    const last = Array.from({ length: a.channels }, () => new Float32Array(limiter.latency));
    limiter.process(last);
    await give(last);
  }
  return { loudness: meter.result(), gain, frames: given };
}

/* -------------------------------------------------------------------- encoding -- */

export interface Encoder {
  encode(sound: readonly Float32Array[]): Uint8Array;
  end(): Uint8Array;
}

/** Sound to 16 or 24-bit samples, for WAV files. */
export const pcmEncoder = (bits: 16 | 24): Encoder => ({ encode: (sound) => encodePcm(sound, bits), end: () => new Uint8Array(0) });

/** MP3 with LAME, compiled to WebAssembly; constant bit rate, as audiobook shops ask. */
export async function mp3Encoder(wasm: Uint8Array | WebAssembly.Module, channels: 1 | 2, bitrate: number, rate = RATE): Promise<Encoder> {
  const { createEncoder } = await import('wasm-media-encoders');
  const encoder = await createEncoder('audio/mpeg', wasm as ArrayBuffer | WebAssembly.Module);
  encoder.configure({ sampleRate: rate, channels, bitrate: bitrate as 128 });
  const parts = (sound: readonly Float32Array[]): Uint8Array => {
    // The encoder's own memory holds a few thousand frames at a time.
    const out: Uint8Array[] = [];
    let size = 0;
    for (let at = 0; at < sound[0].length; at += 8192) {
      const piece = encoder.encode(sound.map((x) => x.subarray(at, at + 8192))).slice();
      out.push(piece);
      size += piece.length;
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const p of out) {
      all.set(p, at);
      at += p.length;
    }
    return all;
  };
  return { encode: parts, end: () => encoder.finalize().slice() };
}

/* -------------------------------------------------------------------- cleaning -- */

/** One piece of 480 samples at 48 kHz, changed in place. */
export type FrameCleaner = (frame: Float32Array) => void;

export interface CleanArgs {
  sound: string;
  frames: number;
  channels: number;
  /** 0 keeps the recording as it is, 1 takes all the noise the model finds. */
  amount: number;
}

/** Runs a recording through a noise model that works at 48 kHz, and blends it with the original. */
export async function clean(
  a: CleanArgs,
  make: () => { run: FrameCleaner; delay: number },
  read: Reader,
  emit: Emit<Float32Array[]>,
  progress: Progress,
): Promise<{ peaks: Uint8Array; frames: number }> {
  const FRAME = 480;
  const chains = Array.from({ length: a.channels }, () => {
    const model = make();
    return { model, up: new Resampler(RATE, 48000), down: new Resampler(48000, RATE), wait: new Float32Array(0), out: new Float32Array(0) };
  });
  // The model answers a little late; that much is dropped at the start and flushed at the end.
  const late = Math.round((chains[0].model.delay * RATE) / 48000);
  const peaks = new PeakBuilder();
  let given = 0;
  let skip = late;
  const dry = Array.from({ length: a.channels }, () => new Float32Array(0));
  const join = (x: Float32Array, y: Float32Array) => {
    const out = new Float32Array(x.length + y.length);
    out.set(x);
    out.set(y, x.length);
    return out;
  };
  const drain = async (force: boolean) => {
    let n = Math.min(...chains.map((c) => c.out.length));
    if (skip > 0) {
      const s = Math.min(skip, n);
      for (const c of chains) c.out = c.out.subarray(s);
      skip -= s;
      n -= s;
    }
    n = Math.min(n, dry[0].length, a.frames - given);
    if (n <= 0 || (!force && n < 4096)) return;
    const out = chains.map((c, i) => {
      const x = c.out.slice(0, n);
      const d = dry[i];
      if (a.amount < 1) for (let k = 0; k < n; k++) x[k] = x[k] * a.amount + d[k] * (1 - a.amount);
      c.out = c.out.slice(n);
      dry[i] = d.slice(n);
      return x;
    });
    peaks.push(out);
    given += n;
    await emit(out);
    progress(given / a.frames);
  };
  for (let at = 0; at < a.frames + late + 4096; at += BLOCK) {
    const n = Math.min(BLOCK, a.frames + late + 4096 - at);
    const last = at + n >= a.frames + late + 4096;
    const got = await read(a.sound, at, n);
    chains.forEach((c, i) => {
      dry[i] = join(dry[i], got[i]);
      const x = join(c.wait, c.up.push(got[i], last));
      const whole = Math.floor(x.length / FRAME) * FRAME;
      for (let p = 0; p < whole; p += FRAME) {
        const f = x.subarray(p, p + FRAME);
        for (let k = 0; k < FRAME; k++) f[k] *= 32767;
        c.model.run(f);
        for (let k = 0; k < FRAME; k++) f[k] /= 32767;
      }
      c.wait = x.slice(whole);
      c.out = join(c.out, c.down.push(x.slice(0, whole), last));
    });
    await drain(last);
  }
  return { peaks: packPeaks(peaks.finish(a.channels)), frames: given };
}

/* ------------------------------------------------------------------- stretching -- */

/** Faster or slower without changing the pitch (WSOLA): `speed` 1.1 is a tenth faster. */
export function stretch(channels: readonly Float32Array[], speed: number): Float32Array[] {
  if (Math.abs(speed - 1) < 0.001) return channels.map((x) => x.slice());
  const win = 1764;
  const hop = win / 2;
  const reach = 400;
  const n = channels[0].length;
  const count = Math.floor(n / speed);
  const out = channels.map(() => new Float32Array(count + win));
  const w = new Float32Array(win);
  for (let i = 0; i < win; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / win);
  const guide = channels[0];
  let natural = 0;
  for (let at = 0; at < count; at += hop) {
    const ideal = Math.round(at * speed);
    let best = ideal;
    if (at > 0) {
      // Start where the wave continues the last piece best.
      let top = Number.NEGATIVE_INFINITY;
      for (let s = Math.max(0, ideal - reach); s <= Math.min(n - win, ideal + reach); s += 4) {
        let sum = 0;
        for (let i = 0; i < hop; i += 8) sum += (guide[s + i] ?? 0) * (guide[natural + i] ?? 0);
        if (sum > top) {
          top = sum;
          best = s;
        }
      }
    }
    for (let c = 0; c < channels.length; c++) {
      const x = channels[c];
      const o = out[c];
      for (let i = 0; i < win; i++) o[at + i] += (x[best + i] ?? 0) * (at === 0 && i < hop ? 1 : w[i]);
    }
    natural = best + hop;
  }
  return out.map((x) => x.slice(0, count));
}
