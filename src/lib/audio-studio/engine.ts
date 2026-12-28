/**
 * Puts a project together, block by block: clips and instruments, effects, faders, sends, buses and the
 * master. The same code runs behind the loudspeakers (in the sound card's own thread) and when a mix is
 * written to a file, so both sound alike.
 */
import { fromDb } from '../audio/loudness';
import { type Fx, fxInfo } from './fx';
import { beatFrames, type Faded, type FxSlot, fadeAt, faded, type Lane, type LoopedClip, laneAt, type Point, type Project, RATE, type Track, toFrames, unrolled } from './model';
import { type Instrument, instrumentInfo } from './synth';

/** Sounds arrive in pieces of so many frames. */
export const PIECE = 65536;
export const BLOCK = 128;

interface Sound {
  channels: number;
  frames: number;
  pieces: Map<number, Float32Array[]>;
}
/** The pieces of sounds that are at hand. */
export class Sounds {
  readonly all = new Map<string, Sound>();
  /** Kept whatever happens: the sounds of samplers. */
  pinned = new Set<string>();
  /** Set when something was needed that had not arrived. */
  missed = false;
  know(id: string, channels: number, frames: number): void {
    const s = this.all.get(id);
    if (s && s.frames === frames && s.channels === channels) return;
    this.all.set(id, { channels, frames, pieces: s?.pieces ?? new Map() });
  }
  put(id: string, index: number, data: Float32Array[]): void {
    this.all.get(id)?.pieces.set(index, data);
  }
  has = (id: string, index: number): boolean => !!this.all.get(id)?.pieces.has(index);
  /** Forgets pieces that are not in the list. */
  keep(wanted: ReadonlySet<string>): void {
    for (const [id, s] of this.all) if (!this.pinned.has(id)) for (const k of [...s.pieces.keys()]) if (!wanted.has(`${id}:${k}`)) s.pieces.delete(k);
  }
  /** Adds nothing; silence where there is no sound. */
  read(id: string, from: number, l: Float32Array, r: Float32Array, at: number, count: number, back: boolean): void {
    const s = this.all.get(id);
    if (!s) {
      l.fill(0, at, at + count);
      r.fill(0, at, at + count);
      return;
    }
    for (let i = 0; i < count; ) {
      const f = back ? from - i : from + i;
      if (f < 0 || f >= s.frames) {
        l[at + i] = 0;
        r[at + i] = 0;
        i++;
        continue;
      }
      const k = Math.floor(f / PIECE);
      const o = f - k * PIECE;
      const p = s.pieces.get(k);
      const n = Math.min(count - i, back ? o + 1 : Math.min(PIECE - o, s.frames - f));
      if (!p) {
        this.missed = true;
        l.fill(0, at + i, at + i + n);
        r.fill(0, at + i, at + i + n);
        i += n;
        continue;
      }
      const [a, b] = [p[0], p[1] ?? p[0]];
      if (back)
        for (let j = 0; j < n; j++) {
          l[at + i + j] = a[o - j];
          r[at + i + j] = b[o - j];
        }
      else
        for (let j = 0; j < n; j++) {
          l[at + i + j] = a[o + j];
          r[at + i + j] = b[o + j];
        }
      i += n;
    }
  }
}

interface Event {
  at: number;
  on: boolean;
  pitch: number;
  force: number;
}
interface Slot {
  id: string;
  kind: string;
  fx: Fx;
  on: boolean;
  values: FxSlot['values'];
  lanes: { name: string; points: readonly Point[] }[];
}
/** Makes what is early wait. */
class Hold {
  private l = new Float32Array(1);
  private r = new Float32Array(1);
  private at = 0;
  n = 0;
  size(n: number): void {
    if (n === this.n) return;
    this.n = n;
    this.l = new Float32Array(Math.max(1, n));
    this.r = new Float32Array(Math.max(1, n));
    this.at = 0;
  }
  clear(): void {
    this.l.fill(0);
    this.r.fill(0);
  }
  run(l: Float32Array, r: Float32Array, count: number): void {
    if (!this.n) return;
    for (let i = 0; i < count; i++) {
      const [a, b] = [this.l[this.at], this.r[this.at]];
      this.l[this.at] = l[i];
      this.r[this.at] = r[i];
      l[i] = a;
      r[i] = b;
      this.at = this.at + 1 === this.n ? 0 : this.at + 1;
    }
  }
}
class Channel {
  l = new Float32Array(BLOCK);
  r = new Float32Array(BLOCK);
  slots: Slot[] = [];
  clips: Faded[] = [];
  events: Event[] = [];
  next = 0;
  instrument: Instrument | null = null;
  kind = '';
  values: unknown = null;
  gain = 0;
  left = 0;
  right = 0;
  fresh = true;
  peak = [0, 0];
  readonly wait = new Hold();
  latency = 0;
  /** Notes that are played by hand now. */
  live = 0;
  track: Track;
  constructor(track: Track) {
    this.track = track;
  }
}

export interface RunOptions {
  /** Tracks alone, or null for all that can be heard. */
  only?: ReadonlySet<string> | null;
  /** Without the master's effects and fader. */
  bare?: boolean;
  /** A click on every beat. */
  click?: boolean;
}

export class Engine {
  readonly sounds = new Sounds();
  private channels = new Map<string, Channel>();
  private order: Channel[] = [];
  private master: Slot[] = [];
  private project: Project;
  private at = 0;
  /** Frames still to be thrown away after a jump, until the slowest effect has something to say. */
  private skip = 0;
  latency = 0;
  masterPeak = [0, 0];
  private masterGain = 1;
  private readonly nothing = new Float32Array(BLOCK);
  options: RunOptions = {};
  private clickPhase = 0;
  private clickLeft = 0;
  private clickHigh = false;

  constructor(
    project: Project,
    readonly rate = RATE,
  ) {
    this.project = project;
    this.use(project);
  }

  /** Takes over a changed project without stopping. */
  use(project: Project): void {
    this.project = project;
    const seen = new Map<string, Channel>();
    for (const t of project.tracks) {
      const c = this.channels.get(t.id) ?? new Channel(t);
      const before = c.track;
      c.track = t;
      c.slots = this.slots(c.slots, t.fx, t.lanes);
      if (t.kind === 'sound') c.clips = faded(t.clips);
      if (t.kind === 'notes') {
        if (c.kind !== (t.instrument?.kind ?? '')) {
          c.kind = t.instrument?.kind ?? '';
          c.instrument = instrumentInfo(c.kind)?.build(this.rate, (id) => this.sample(id)) ?? null;
          c.values = null;
        }
        if (c.instrument && c.values !== t.instrument?.values) {
          c.values = t.instrument?.values;
          c.instrument.set(t.instrument?.values ?? {}, project.tempo);
        }
        if (before.clips !== t.clips || !c.events.length || this.tempo !== project.tempo) this.score(c);
      }
      seen.set(t.id, c);
    }
    this.tempo = project.tempo;
    this.channels = seen;
    this.master = this.slots(this.master, project.master.fx, []);
    // Buses last, and a bus after those that lead into it.
    const list = [...seen.values()];
    const done = new Set<string>();
    this.order = list.filter((c) => c.track.kind !== 'bus');
    let buses = list.filter((c) => c.track.kind === 'bus');
    while (buses.length) {
      const ready = buses.filter((b) => !buses.some((o) => o !== b && !done.has(o.track.id) && (o.track.out === b.track.id || o.track.sends.some((s) => s.to === b.track.id))));
      const take = ready.length ? ready : [buses[0]];
      for (const b of take) done.add(b.track.id);
      this.order.push(...take);
      buses = buses.filter((b) => !take.includes(b));
    }
    this.level();
  }
  private tempo = 0;
  private slots(old: Slot[], list: readonly FxSlot[], lanes: readonly Lane[]): Slot[] {
    return list.flatMap((s) => {
      const info = fxInfo(s.fx);
      if (!info) return [];
      const own = old.find((o) => o.id === s.id && o.kind === s.fx) ?? { id: s.id, kind: s.fx, fx: info.build(this.rate), on: s.on, values: null as unknown as FxSlot['values'], lanes: [] };
      if (own.values !== s.values) own.fx.set(s.values, this.project.tempo);
      own.values = s.values;
      own.on = s.on;
      own.lanes = lanes.filter((l) => l.on && l.points.length && l.param.startsWith(`${s.id}.`)).map((l) => ({ name: l.param.slice(s.id.length + 1), points: l.points }));
      return [own];
    });
  }
  /** Sets how long each track waits, so that all come out together. */
  private level(): void {
    const own = (c: Channel) => c.slots.reduce((n, s) => n + (s.on ? s.fx.latency : 0), 0);
    // How late a channel's sound reaches the master, along the longest way.
    const inTo = new Map<string, number>();
    let most = 0;
    for (const c of this.order) {
      c.latency = (inTo.get(c.track.id) ?? 0) + own(c);
      for (const to of [c.track.out, ...c.track.sends.map((s) => s.to)]) if (to && this.channels.has(to)) inTo.set(to, Math.max(inTo.get(to) ?? 0, c.latency));
      if (!this.channels.has(c.track.out)) most = Math.max(most, c.latency);
    }
    for (const c of this.order) {
      const goal = this.channels.has(c.track.out) ? (inTo.get(c.track.out) ?? 0) : most;
      c.wait.size(c.live > 0 ? 0 : Math.max(0, goal - c.latency));
    }
    const all = most + this.master.reduce((n, s) => n + (s.on ? s.fx.latency : 0), 0);
    if (all !== this.latency) {
      this.skip += Math.max(0, all - this.latency);
      this.latency = all;
    }
  }
  private score(c: Channel): void {
    const events: Event[] = [];
    for (const clip of c.track.clips) {
      if (clip.kind !== 'notes' || clip.muted) continue;
      const end = clip.at + clip.length;
      for (const n of unrolled(clip)) {
        const at = toFrames(this.project, clip.at + n.at);
        const off = Math.max(at + 64, toFrames(this.project, Math.min(end, clip.at + n.at + n.length)) - 32);
        events.push({ at, on: true, pitch: n.pitch, force: n.force }, { at: off, on: false, pitch: n.pitch, force: 0 });
      }
    }
    c.events = events.sort((a, b) => a.at - b.at || Number(a.on) - Number(b.on));
    c.next = c.events.findIndex((e) => e.at >= this.at);
    if (c.next < 0) c.next = c.events.length;
    c.instrument?.quiet(false);
  }
  private sample(id: string) {
    const s = this.sounds.all.get(id);
    if (!s) return null;
    return {
      channels: s.channels,
      frames: s.frames,
      at: (c: number, i: number) => {
        const p = s.pieces.get(Math.floor(i / PIECE));
        return p ? ((p[c] ?? p[0])[i % PIECE] ?? 0) : 0;
      },
    };
  }

  /** Where the next frame that comes out lies. */
  get position(): number {
    return this.at - this.latency + this.skip;
  }
  /** Goes to a frame; nothing of what was before is heard. */
  seek(frame: number, soft = false): void {
    this.at = frame;
    this.skip = this.latency;
    for (const c of this.order) {
      c.next = c.events.findIndex((e) => e.at >= frame);
      if (c.next < 0) c.next = c.events.length;
      c.instrument?.quiet(!soft);
      c.fresh = true;
      if (!soft) {
        c.wait.clear();
        c.slots = c.slots.map((s) => this.renewed(s));
      }
    }
    if (!soft) this.master = this.master.map((s) => this.renewed(s));
    // Notes that have begun already go on sounding.
    for (const c of this.order) {
      const held = new Map<number, Event>();
      for (let i = 0; i < c.next; i++) {
        const e = c.events[i];
        if (e.on) held.set(e.pitch, e);
        else held.delete(e.pitch);
      }
      for (const e of held.values()) if (!c.track.mute && c.kind !== 'drums') c.instrument?.on(e.pitch, e.force);
    }
    this.clickLeft = 0;
  }
  private renewed(s: Slot): Slot {
    const info = fxInfo(s.kind);
    if (!info) return s;
    const fx = info.build(this.rate);
    fx.set(s.values, this.project.tempo);
    return { ...s, fx };
  }
  /** A key pressed by hand. */
  play(track: string, pitch: number, force: number): void {
    const c = this.channels.get(track);
    if (!c?.instrument) return;
    if (force > 0) {
      c.instrument.on(pitch, force);
      c.live++;
    } else {
      c.instrument.off(pitch);
      c.live = Math.max(0, c.live - 1);
    }
  }
  /** Anything still sounding, though nothing plays. */
  get ringing(): boolean {
    return this.order.some((c) => c.instrument?.busy);
  }

  /** Pieces that will be needed between two frames. */
  needs(from: number, to: number): { sound: string; index: number }[] {
    const out = new Map<string, { sound: string; index: number }>();
    const add = (sound: string, a: number, b: number) => {
      const s = this.sounds.all.get(sound);
      if (!s) return;
      for (let k = Math.max(0, Math.floor(a / PIECE)); k <= Math.floor((Math.min(s.frames, b) - 1) / PIECE); k++) out.set(`${sound}:${k}`, { sound, index: k });
    };
    for (const c of this.order) {
      for (const { clip } of c.clips) {
        const a = Math.max(from, clip.at);
        const b = Math.min(to, clip.at + clip.length);
        if (b <= a) continue;
        if (clip.loop) add(clip.sound, clip.from, clip.from + clip.loop);
        else if (clip.reverse) add(clip.sound, clip.from + clip.at + clip.length - b, clip.from + clip.at + clip.length - a);
        else add(clip.sound, clip.from + a - clip.at, clip.from + b - clip.at);
      }
    }
    for (const id of this.sounds.pinned) add(id, 0, Infinity);
    return [...out.values()];
  }

  /** The next frames into two arrays; `rolling` is off when only hand-played notes sound. */
  render(l: Float32Array, r: Float32Array, rolling = true): void {
    let done = 0;
    while (done < l.length) {
      const n = Math.min(BLOCK, l.length - done, this.skip > 0 && rolling ? this.skip : BLOCK);
      const [a, b] = this.block(n, rolling);
      if (this.skip > 0 && rolling) {
        this.skip -= n;
        continue;
      }
      l.set(a.subarray(0, n), done);
      r.set(b.subarray(0, n), done);
      done += n;
    }
  }
  private readonly ml = new Float32Array(BLOCK);
  private readonly mr = new Float32Array(BLOCK);
  private block(n: number, rolling: boolean): [Float32Array, Float32Array] {
    const { project: p, ml, mr } = this;
    ml.fill(0);
    mr.fill(0);
    const soloed = p.tracks.some((t) => t.solo);
    const only = this.options.only ?? null;
    for (const c of this.order)
      if (c.track.kind === 'bus') {
        c.l.fill(0);
        c.r.fill(0);
      }
    for (const c of this.order) {
      const t = c.track;
      const heard = only
        ? only.has(t.id) || t.kind === 'bus'
        : !t.mute && (!soloed || t.solo || (t.kind === 'bus' && p.tracks.some((x) => x.solo && this.leads(x, t.id))) || (t.kind !== 'bus' && this.intoSolo(t)));
      if (t.kind === 'sound') this.clips(c, n, rolling);
      else if (t.kind === 'notes') this.notes(c, n, rolling);
      const [l, r] = [n === BLOCK ? c.l : c.l.subarray(0, n), n === BLOCK ? c.r : c.r.subarray(0, n)];
      for (const s of c.slots) {
        if (!s.on) continue;
        if (s.lanes.length) s.fx.set({ ...s.values, ...Object.fromEntries(s.lanes.map((x) => [x.name, laneAt(x.points, this.at)])) }, p.tempo);
        s.fx.process(l, r);
      }
      c.wait.run(l, r, n);
      this.fader(c, l, r, n, heard);
      const out = this.channels.get(t.out);
      const [ol, or] = out ? [out.l, out.r] : [ml, mr];
      for (let i = 0; i < n; i++) {
        ol[i] += l[i];
        or[i] += r[i];
      }
      for (const s of t.sends) {
        const to = this.channels.get(s.to);
        if (!to || to === c || s.gain <= -100) continue;
        const g = fromDb(s.gain);
        for (let i = 0; i < n; i++) {
          to.l[i] += l[i] * g;
          to.r[i] += r[i] * g;
        }
      }
    }
    const [l, r] = [ml.subarray(0, n), mr.subarray(0, n)];
    if (!this.options.bare) {
      for (const s of this.master) if (s.on) s.fx.process(l, r);
      const to = fromDb(p.master.gain);
      for (let i = 0; i < n; i++) {
        this.masterGain += (to - this.masterGain) * 0.004;
        l[i] *= this.masterGain;
        r[i] *= this.masterGain;
      }
    }
    if (this.options.click && rolling) this.tick(l, r, n);
    for (let i = 0; i < n; i++) {
      this.masterPeak[0] = Math.max(this.masterPeak[0], Math.abs(l[i]));
      this.masterPeak[1] = Math.max(this.masterPeak[1], Math.abs(r[i]));
    }
    if (rolling) this.at += n;
    return [ml, mr];
  }
  private leads(t: Track, to: string): boolean {
    if (t.out === to || t.sends.some((s) => s.to === to)) return true;
    const next = this.channels.get(t.out)?.track;
    return !!next && next !== t && this.leads(next, to);
  }
  /** A track is heard when the bus it goes to is soloed. */
  private intoSolo(t: Track): boolean {
    const out = this.channels.get(t.out)?.track;
    return !!out && (out.solo || this.intoSolo(out));
  }
  private readonly cl = new Float32Array(BLOCK);
  private readonly cr = new Float32Array(BLOCK);
  private clips(c: Channel, n: number, rolling: boolean): void {
    c.l.fill(0);
    c.r.fill(0);
    if (!rolling) return;
    const [from, to] = [this.at, this.at + n];
    for (const { clip, fadeIn, fadeOut } of c.clips) {
      const a = Math.max(from, clip.at);
      const b = Math.min(to, clip.at + clip.length);
      if (b <= a) continue;
      const count = b - a;
      const off = a - from;
      const rel = a - clip.at;
      if (clip.loop > 0) {
        const shift = (clip as LoopedClip).shift ?? 0;
        for (let i = 0; i < count; ) {
          const k = (rel + i + shift) % clip.loop;
          const m = Math.min(count - i, clip.loop - k);
          this.sounds.read(clip.sound, clip.reverse ? clip.from + clip.loop - 1 - k : clip.from + k, this.cl, this.cr, i, m, clip.reverse);
          i += m;
        }
      } else this.sounds.read(clip.sound, clip.reverse ? clip.from + clip.length - 1 - rel : clip.from + rel, this.cl, this.cr, 0, count, clip.reverse);
      const g = fromDb(clip.gain);
      const [inTill, outFrom] = [fadeIn, clip.length - fadeOut];
      if (rel >= inTill && rel + count <= outFrom)
        for (let i = 0; i < count; i++) {
          c.l[off + i] += this.cl[i] * g;
          c.r[off + i] += this.cr[i] * g;
        }
      else
        for (let i = 0; i < count; i++) {
          const x = rel + i;
          let k = g;
          if (x < inTill) k *= fadeAt(clip.curveIn, (x + 0.5) / inTill);
          if (x >= outFrom) k *= fadeAt(clip.curveOut, (clip.length - x - 0.5) / fadeOut);
          c.l[off + i] += this.cl[i] * k;
          c.r[off + i] += this.cr[i] * k;
        }
    }
  }
  private notes(c: Channel, n: number, rolling: boolean): void {
    c.l.fill(0);
    c.r.fill(0);
    const { instrument } = c;
    if (!instrument) return;
    let done = 0;
    if (rolling)
      while (c.next < c.events.length && c.events[c.next].at < this.at + n) {
        const e = c.events[c.next++];
        const at = Math.max(0, e.at - this.at);
        if (at > done) {
          if (instrument.busy) instrument.render(c.l, c.r, done, at);
          done = at;
        }
        if (e.on) instrument.on(e.pitch, e.force);
        else instrument.off(e.pitch);
      }
    if (done < n && instrument.busy) instrument.render(c.l, c.r, done, n);
  }
  /** Volume and place between left and right, gliding; equal power, so that the middle is not louder. */
  private fader(c: Channel, l: Float32Array, r: Float32Array, n: number, heard: boolean): void {
    const t = c.track;
    const lane = (name: string) => t.lanes.find((x) => x.on && x.param === name && x.points.length)?.points;
    const [gains, pans] = [lane('gain'), lane('pan')];
    // Settings that move along the time line belong to the place that is heard, not to the one that is read.
    const at = this.at + n - c.latency - c.wait.n;
    const db = gains ? laneAt(gains, at) : t.gain;
    const pan = Math.max(-1, Math.min(1, pans ? laneAt(pans, at) : t.pan));
    const g = heard && db > -100 ? fromDb(db) : 0;
    const a = ((pan + 1) * Math.PI) / 4;
    const [tl, tr] = [g * Math.cos(a) * Math.SQRT2, g * Math.sin(a) * Math.SQRT2];
    if (c.fresh) {
      c.left = tl;
      c.right = tr;
      c.fresh = false;
    }
    const [dl, dr] = [(tl - c.left) / n, (tr - c.right) / n];
    let [pl, pr] = [c.peak[0], c.peak[1]];
    for (let i = 0; i < n; i++) {
      c.left += dl;
      c.right += dr;
      l[i] *= c.left;
      r[i] *= c.right;
      const [x, y] = [l[i] < 0 ? -l[i] : l[i], r[i] < 0 ? -r[i] : r[i]];
      if (x > pl) pl = x;
      if (y > pr) pr = y;
    }
    c.left = tl;
    c.right = tr;
    c.peak[0] = pl;
    c.peak[1] = pr;
  }
  private tick(l: Float32Array, r: Float32Array, n: number): void {
    const beat = beatFrames(this.project) * (4 / this.project.unit);
    const from = this.at - this.latency;
    const next = Math.ceil(from / beat - 1e-9);
    const start = Math.round(next * beat) - from;
    for (let i = 0; i < n; i++) {
      if (i === start && from + i >= 0) {
        this.clickLeft = this.rate * 0.04;
        this.clickHigh = next % this.project.beats === 0;
        this.clickPhase = 0;
      }
      if (this.clickLeft > 0) {
        this.clickLeft--;
        this.clickPhase += (this.clickHigh ? 1760 : 1175) / this.rate;
        const x = Math.sin(this.clickPhase * Math.PI * 2) * 0.35 * Math.exp((this.clickLeft - this.rate * 0.04) / (this.rate * 0.008));
        l[i] += x;
        r[i] += x;
      }
    }
  }

  /** The highest values since they were last asked for: master first, then the tracks in their order. */
  meters(): Float32Array {
    const out = new Float32Array(2 + this.project.tracks.length * 2);
    out.set(this.masterPeak);
    this.masterPeak = [0, 0];
    this.project.tracks.forEach((t, i) => {
      const c = this.channels.get(t.id);
      if (!c) return;
      out.set(c.peak, 2 + i * 2);
      c.peak = [0, 0];
    });
    return out;
  }
  /** What an effect takes away now, for its meter. */
  reduction(slot: string): number {
    for (const list of [this.master, ...this.order.map((c) => c.slots)]) for (const s of list) if (s.id === slot) return s.fx.reduction?.() ?? 0;
    return 0;
  }
  get silence(): Float32Array {
    return this.nothing;
  }
}
