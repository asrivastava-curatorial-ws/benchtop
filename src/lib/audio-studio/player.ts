/** The page's side of the player: keeps the engine supplied with sound, and says where it is. */
import { audio } from '../audio/engine';
import type { SoundStore } from '../audio/store';
import { PIECE, type RunOptions } from './engine';
import { clipFrom, clipTo, type LoopedClip, lengthOf, type Project, RATE, soundsOf } from './model';
import type { FromPlayer, ToPlayer } from './player.worklet';
import workletUrl from './player.worklet.ts?worker&url';

/** Seconds that are read ahead. */
const AHEAD = 6;

export class Player {
  private node: AudioWorkletNode | null = null;
  private starting: Promise<void> | null = null;
  private readonly sent = new Map<string, number>();
  private readonly known = new Set<string>();
  private busy = new Set<string>();
  private timer = 0;
  private project: Project;
  private options: RunOptions = {};
  /** Where the engine was, and when that was. */
  private last = { at: 0, time: 0 };
  playing = false;
  private place = 0;
  meters: Float32Array = new Float32Array(2);
  reduction = 0;
  analyser: AnalyserNode | null = null;
  split: [AnalyserNode, AnalyserNode] | null = null;
  onChange: () => void = () => {};
  onMissed: () => void = () => {};
  private serial = 0;

  constructor(
    private readonly store: SoundStore,
    project: Project,
    private readonly shape: (sound: string) => { channels: number; frames: number } | null,
  ) {
    this.project = project;
  }

  private post(m: ToPlayer, move: Transferable[] = []): void {
    this.node?.port.postMessage(m, move);
  }
  private start(): Promise<void> {
    this.starting ??= (async () => {
      const ctx = audio();
      if (!ctx.audioWorklet) throw new Error('This system web view cannot run the sound engine (no AudioWorklet).');
      await ctx.audioWorklet.addModule(workletUrl);
      const node = new AudioWorkletNode(ctx, 'audio-studio', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      node.port.onmessage = ({ data }: MessageEvent<FromPlayer>) => {
        if (data.t === 'ended') {
          this.playing = false;
          this.place = data.at;
          clearInterval(this.timer);
          this.onChange();
          return;
        }
        this.last = { at: data.at, time: data.time };
        this.meters = data.meters;
        this.reduction = data.reduction;
        if (data.missed && data.playing) this.onMissed();
      };
      const look = ctx.createAnalyser();
      look.fftSize = 4096;
      look.smoothingTimeConstant = 0.75;
      const two = ctx.createChannelSplitter(2);
      this.split = [ctx.createAnalyser(), ctx.createAnalyser()];
      node.connect(look).connect(ctx.destination);
      node.connect(two);
      this.split.forEach((a, i) => {
        a.fftSize = 1024;
        two.connect(a, i);
      });
      this.analyser = look;
      this.node = node;
      this.post({ t: 'project', project: this.project });
      this.post({ t: 'options', options: this.options });
    })();
    return this.starting;
  }
  /** Lets the browser start its sound on a click, and the engine be ready. */
  async wake(): Promise<void> {
    await this.start();
    const ctx = audio();
    if (ctx.state === 'suspended') await ctx.resume();
  }
  use(project: Project): void {
    this.project = project;
    this.post({ t: 'project', project });
    if (this.playing) void this.feed(this.at);
  }
  setOptions(o: RunOptions): void {
    this.options = o;
    this.post({ t: 'options', options: o });
  }
  watch(slot: string): void {
    this.post({ t: 'watch', slot });
  }

  /** Where the sound that is heard now lies. */
  get at(): number {
    if (!this.playing) return this.place;
    const ctx = audio();
    const heard = this.last.at + (ctx.currentTime - this.last.time - (ctx.outputLatency || ctx.baseLatency || 0)) * RATE;
    const { loop } = this.project;
    if (loop.on && heard > loop.to && this.last.at <= loop.to) return loop.from + ((heard - loop.to) % Math.max(1, loop.to - loop.from));
    return Math.max(0, Math.round(heard));
  }
  set at(frame: number) {
    this.place = Math.max(0, Math.round(frame));
    if (this.playing) void this.play(this.place);
    else this.onChange();
  }

  /** Pieces for a stretch of time, those first that are needed first. */
  private wanted(from: number, to: number): { id: string; index: number }[] {
    const out = new Map<string, { id: string; index: number; at: number }>();
    const add = (id: string, a: number, b: number, at: number) => {
      const s = this.shape(id);
      if (!s) return;
      for (let k = Math.max(0, Math.floor(a / PIECE)); k <= Math.floor((Math.min(s.frames, b) - 1) / PIECE); k++)
        if (!out.has(`${id}:${k}`)) out.set(`${id}:${k}`, { id, index: k, at: at + Math.max(0, k * PIECE - a) });
    };
    for (const t of this.project.tracks) {
      for (const c of t.clips) {
        if (c.kind !== 'sound' || c.muted) continue;
        const a = Math.max(from, clipFrom(this.project, c));
        const b = Math.min(to, clipTo(this.project, c));
        if (b <= a) continue;
        const end = c.from + c.at + c.length;
        if (c.loop) add(c.sound, c.from, c.from + c.loop, a);
        else if (c.reverse) add(c.sound, end - b, end - a, a);
        else add(c.sound, c.from + a - c.at, c.from + b - c.at, a);
        void (c as LoopedClip).shift;
      }
    }
    return [...out.values()].sort((a, b) => a.at - b.at);
  }
  private pinned(): string[] {
    return this.project.tracks.flatMap((t) => (t.instrument?.kind === 'sampler' && typeof t.instrument.values.sound === 'string' ? [t.instrument.values.sound] : []));
  }
  /** Sends what is missing for the next seconds. */
  private async feed(at: number, first = 0): Promise<void> {
    const { loop } = this.project;
    const list = this.wanted(at, at + AHEAD * RATE);
    if (loop.on && at < loop.to && at + AHEAD * RATE > loop.to) list.push(...this.wanted(loop.from, loop.from + AHEAD * RATE));
    const pinned = this.pinned();
    for (const id of pinned) {
      const s = this.shape(id);
      if (s) for (let k = 0; k * PIECE < s.frames; k++) list.unshift({ id, index: k });
    }
    for (const id of soundsOf(this.project)) {
      if (this.known.has(id)) continue;
      const s = this.shape(id);
      if (!s) continue;
      this.known.add(id);
      this.post({ t: 'know', id, channels: s.channels, frames: s.frames });
    }
    const keys = new Set(list.map((p) => `${p.id}:${p.index}`));
    const now = Date.now();
    for (const k of keys) if (this.sent.has(k)) this.sent.set(k, now);
    // What was not needed for a while goes, so that long projects do not fill the memory.
    const old = [...this.sent].filter(([k, t]) => !keys.has(k) && now - t > 8000 && !pinned.includes(k.slice(0, k.lastIndexOf(':'))));
    if (old.length) {
      for (const [k] of old) this.sent.delete(k);
      this.post({ t: 'keep', wanted: [...this.sent.keys(), ...this.busy], pinned });
    }
    const jobs: Promise<void>[] = [];
    for (const p of list) {
      const key = `${p.id}:${p.index}`;
      if (this.sent.has(key) || this.busy.has(key)) continue;
      this.busy.add(key);
      const job = this.store
        .read(p.id, p.index * PIECE, PIECE)
        .then((data) => {
          this.post(
            { t: 'piece', id: p.id, index: p.index, data },
            data.map((x) => x.buffer),
          );
          this.sent.set(key, Date.now());
        })
        .finally(() => this.busy.delete(key));
      jobs.push(job);
      if (jobs.length >= (first || 8)) break;
    }
    await Promise.all(jobs);
  }
  async play(from = this.place, until?: number): Promise<void> {
    const mine = ++this.serial;
    await this.wake();
    // The first second has to be there before the start.
    for (let i = 0; i < 20; i++) {
      const missing = this.wanted(from, from + RATE).filter((p) => !this.sent.has(`${p.id}:${p.index}`));
      if (!missing.length && i) break;
      await this.feed(from, 24);
    }
    if (mine !== this.serial) return;
    this.place = from;
    const end = until ?? (this.project.loop.on && from < this.project.loop.to ? 0 : lengthOf(this.project) + RATE * 2);
    this.last = { at: from, time: audio().currentTime };
    this.post({ t: 'play', at: from, until: end && end <= from ? 0 : end });
    this.playing = true;
    clearInterval(this.timer);
    this.timer = window.setInterval(() => void this.feed(this.at).catch(() => {}), 400);
    this.onChange();
  }
  stop(back = true): void {
    this.serial++;
    if (!this.playing) return;
    const now = this.at;
    this.playing = false;
    if (!back) this.place = now;
    clearInterval(this.timer);
    this.post({ t: 'stop' });
    this.onChange();
  }
  async key(track: string, pitch: number, force: number): Promise<void> {
    await this.wake();
    if (force > 0) await this.feed(this.place);
    this.post({ t: 'key', track, pitch, force });
  }
  /** After a sound was written anew. */
  forget(sound: string): void {
    this.known.delete(sound);
    for (const k of [...this.sent.keys()]) if (k.startsWith(`${sound}:`)) this.sent.delete(k);
  }
  close(): void {
    this.serial++;
    clearInterval(this.timer);
    this.post({ t: 'close' });
    this.node?.disconnect();
    this.node = null;
  }
}
