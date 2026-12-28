/** Plays a timeline into one stereo sound, in order, piece by piece: the same for listening and for the finished file. */
import { buildChain, chainLatency, type Effect, fromDb, Limiter } from './dsp';
import { curveAt, playedFades, RATE, type Timeline, type Track } from './timeline';

/** Reads part of a sound: one array per channel, always `count` long. */
export type Reader = (sound: string, from: number, count: number) => Promise<Float32Array[]>;

export interface MixOptions {
  /** Volume curves for music under speech, by track, from duckCurve(). */
  readonly duck?: Readonly<Record<string, readonly { at: number; db: number }[]>>;
  /** How many channels each sound has. */
  readonly channels: (sound: string) => number;
  /** Final gain in dB, and the ceiling for peaks; without a ceiling nothing is limited. */
  readonly gain?: number;
  readonly ceiling?: number;
  /** Leaves out what each track's processing does, to compare. */
  readonly bypass?: boolean;
}

const BLOCK = 4096;

class TrackRun {
  private readonly effects: Effect[];
  readonly latency: number;
  private readonly channels: number;
  private readonly clips: ReturnType<typeof playedFades>;
  private at = 0;
  private readonly curves: (readonly { at: number; db: number }[])[];

  constructor(
    private readonly track: Track,
    private readonly read: Reader,
    options: MixOptions,
  ) {
    this.channels = track.clips.some((c) => options.channels(c.sound) > 1) ? 2 : 1;
    this.effects = options.bypass ? [] : buildChain(track.chain, { channels: this.channels, rate: RATE, profile: track.profile, match: track.match });
    this.latency = chainLatency(this.effects);
    this.clips = playedFades(track.clips);
    this.curves = [track.volume, options.duck?.[track.id] ?? []].filter((c) => c.length);
  }

  /** Runs the processing up to `frame`, starting a little earlier so that it has settled. */
  async seek(frame: number): Promise<void> {
    if (!this.effects.length) {
      this.at = frame;
      return;
    }
    const lead = Math.max(RATE / 2, this.latency * 2);
    this.at = frame - Math.min(frame, lead);
    let left = frame + this.latency - this.at;
    while (left > 0) {
      const n = Math.min(BLOCK, left);
      const block = await this.source(this.at, n);
      for (const e of this.effects) e.process(block);
      this.at += n;
      left -= n;
    }
  }

  /** The clips themselves, before any processing. */
  private async source(from: number, n: number): Promise<Float32Array[]> {
    const out = Array.from({ length: this.channels }, () => new Float32Array(n));
    for (const { clip: c, fadeIn, fadeOut } of this.clips) {
      const a = Math.max(from, c.at);
      const b = Math.min(from + n, c.at + c.length);
      if (b <= a) continue;
      const got = await this.read(c.sound, c.from + (a - c.at), b - a);
      const gain = fromDb(c.gain);
      const into = a - from;
      const start = a - c.at;
      const plain = start >= fadeIn && b - c.at <= c.length - fadeOut;
      for (let ch = 0; ch < this.channels; ch++) {
        const x = got[ch] ?? got[0];
        const o = out[ch];
        if (plain) for (let i = 0; i < b - a; i++) o[into + i] += x[i] * gain;
        else
          for (let i = 0; i < b - a; i++) {
            const p = start + i;
            let g = gain;
            if (p < fadeIn) g *= Math.sin(((p + 0.5) / fadeIn) * (Math.PI / 2));
            const left = c.length - p;
            if (left <= fadeOut) g *= Math.sin(((left - 0.5) / fadeOut) * (Math.PI / 2));
            o[into + i] += x[i] * g;
          }
      }
    }
    return out;
  }

  /** The next `n` frames, added to the mix. `t` is where on the timeline they are. */
  async addTo(l: Float32Array, r: Float32Array, t: number, n: number): Promise<void> {
    const block = await this.source(this.at, n);
    this.at += n;
    for (const e of this.effects) e.process(block);
    const { pan, gain } = this.track;
    const left = pan > 0 ? 1 - pan : 1;
    const right = pan < 0 ? 1 + pan : 1;
    const [a] = block;
    const b = block[1] ?? a;
    const step = 128;
    let g0 = fromDb(gain + this.volumeAt(t));
    for (let i = 0; i < n; i += step) {
      const end = Math.min(n, i + step);
      const g1 = this.curves.length ? fromDb(gain + this.volumeAt(t + end)) : g0;
      const d = (g1 - g0) / (end - i);
      let g = g0;
      for (let j = i; j < end; j++, g += d) {
        l[j] += a[j] * g * left;
        r[j] += b[j] * g * right;
      }
      g0 = g1;
    }
  }
  private volumeAt(t: number): number {
    let sum = 0;
    for (const c of this.curves) sum += curveAt(c, t);
    return sum;
  }
  get idle(): boolean {
    return !this.track.clips.length;
  }
}

export class Mixer {
  private readonly runs: TrackRun[];
  private readonly limiter: Limiter | null;
  private readonly gain: number;
  /** Where the next frames are read; the limiter looks ahead, so this runs a little before what comes out. */
  private feed = 0;

  constructor(timeline: Timeline, read: Reader, options: MixOptions) {
    const solo = timeline.tracks.some((k) => k.solo);
    this.runs = timeline.tracks
      .filter((k) => !k.mute && (!solo || k.solo))
      .map((k) => new TrackRun(k, read, options))
      .filter((r) => !r.idle);
    this.limiter = options.ceiling === undefined ? null : new Limiter(2, RATE, options.ceiling);
    this.gain = fromDb(options.gain ?? 0);
  }

  async seek(frame: number): Promise<void> {
    const lead = this.limiter?.latency ?? 0;
    this.feed = Math.max(0, frame - lead * 8);
    for (const r of this.runs) await r.seek(this.feed);
    if (this.limiter) await this.next(frame + lead - this.feed);
  }

  /** The next `n` frames. Call seek() first. */
  async next(n: number): Promise<[Float32Array, Float32Array]> {
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    for (const run of this.runs) await run.addTo(l, r, this.feed, n);
    this.feed += n;
    if (this.gain !== 1)
      for (let i = 0; i < n; i++) {
        l[i] *= this.gain;
        r[i] *= this.gain;
      }
    this.limiter?.process([l, r]);
    return [l, r];
  }
}
