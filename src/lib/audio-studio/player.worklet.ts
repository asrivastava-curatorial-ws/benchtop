/** The engine in the sound card's own thread. */
import { Engine, type RunOptions } from './engine';
import type { Project } from './model';

declare const currentTime: number;
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

export type ToPlayer =
  | { t: 'project'; project: Project }
  | { t: 'know'; id: string; channels: number; frames: number }
  | { t: 'piece'; id: string; index: number; data: Float32Array[] }
  | { t: 'keep'; wanted: string[]; pinned: string[] }
  | { t: 'play'; at: number; until: number }
  | { t: 'stop' }
  | { t: 'options'; options: RunOptions }
  | { t: 'key'; track: string; pitch: number; force: number }
  | { t: 'watch'; slot: string }
  | { t: 'close' };
export type FromPlayer = { t: 'at'; at: number; time: number; playing: boolean; meters: Float32Array; reduction: number; missed: boolean } | { t: 'ended'; at: number };

class StudioPlayer extends AudioWorkletProcessor {
  private engine: Engine | null = null;
  private project: Project | null = null;
  private playing = false;
  private until = 0;
  private count = 0;
  private live = true;
  private slot = '';
  private fade = 0;
  private options: RunOptions = {};

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<ToPlayer>) => this.hear(data);
  }
  private get e(): Engine | null {
    if (!this.engine && this.project) {
      this.engine = new Engine(this.project, sampleRate);
      this.engine.options = this.options;
    }
    return this.engine;
  }
  private hear(m: ToPlayer): void {
    switch (m.t) {
      case 'project':
        this.project = m.project;
        if (this.engine) this.engine.use(m.project);
        break;
      case 'know':
        this.e?.sounds.know(m.id, m.channels, m.frames);
        break;
      case 'piece':
        this.e?.sounds.put(m.id, m.index, m.data);
        break;
      case 'keep':
        if (!this.e) break;
        this.e.sounds.pinned = new Set(m.pinned);
        this.e.sounds.keep(new Set(m.wanted));
        break;
      case 'play':
        this.e?.seek(m.at);
        this.until = m.until;
        this.playing = true;
        this.fade = 0;
        break;
      case 'stop':
        this.playing = false;
        this.e?.seek(this.engine?.position ?? 0, false);
        break;
      case 'options':
        this.options = m.options;
        if (this.engine) this.engine.options = m.options;
        break;
      case 'key':
        this.e?.play(m.track, m.pitch, m.force);
        break;
      case 'watch':
        this.slot = m.slot;
        break;
      case 'close':
        this.live = false;
    }
  }
  private say(m: FromPlayer): void {
    this.port.postMessage(m);
  }

  process(_in: Float32Array[][], outputs: Float32Array[][]): boolean {
    const [l, r] = [outputs[0][0], outputs[0][1] ?? outputs[0][0]];
    const e = this.engine;
    if (!e || !this.live) return this.live;
    const at = e.position;
    if (this.playing) {
      const loop = this.project?.loop;
      e.render(l, r, true);
      const now = e.position;
      if (loop?.on && loop.to > loop.from + 256 && at < loop.to && now >= loop.to) e.seek(loop.from, true);
      else if (this.until > 0 && now >= this.until) {
        this.playing = false;
        this.say({ t: 'ended', at: this.until });
      }
    } else if (e.ringing) e.render(l, r, false);
    else {
      // Tails of rooms and echoes die away after the stop as well.
      if (this.count % 4 === 0 && this.fade < sampleRate * 6) e.render(l, r, false);
      this.fade += l.length;
    }
    if (++this.count % 12 === 0) {
      this.say({ t: 'at', at: e.position, time: currentTime, playing: this.playing, meters: e.meters(), reduction: this.slot ? e.reduction(this.slot) : 0, missed: e.sounds.missed });
      e.sounds.missed = false;
    }
    return true;
  }
}
registerProcessor('audio-studio', StudioPlayer);
