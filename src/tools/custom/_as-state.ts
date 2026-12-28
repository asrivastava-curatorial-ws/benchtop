/** Audio Studio's project at work: its sounds, what is chosen, its history, recording, and everything that can be done. */

import { spectrumOf } from '../../lib/audio/dsp';
import { audio } from '../../lib/audio/engine';
import { PeakBuilder, type Peaks, packPeaks, unpackPeaks } from '../../lib/audio/peaks';
import { Input, type Take, TakeWriter } from '../../lib/audio/recorder';
import { resample } from '../../lib/audio/resample';
import type { SoundStore } from '../../lib/audio/store';
import { fxDefaults, RACKS } from '../../lib/audio-studio/fx';
import { readMidi, writeMidi } from '../../lib/audio-studio/midi';
import {
  beatFrames,
  type Clip,
  COLOURS,
  changeClip,
  changeTrack,
  clipFrom,
  clipTo,
  copyRange,
  cutRange,
  type FxSlot,
  type FxValues,
  findClip,
  lengthOf,
  type NoteClip,
  newId,
  newProject,
  newTrack,
  noteClip,
  type Project,
  pushFrom,
  RATE,
  removeClips,
  type SoundClip,
  shifted,
  soundClip,
  soundsOf,
  splitClips,
  type Track,
  type TrackKind,
  toBeats,
  toFrames,
} from '../../lib/audio-studio/model';
import { Player } from '../../lib/audio-studio/player';
import { centred, fadedSound, generated, peakOf, scaled, type ToneArgs } from '../../lib/audio-studio/process';
import { type Running, Stopped, startChange, startTempo } from '../../lib/audio-studio/render';
import type { Change } from '../../lib/audio-studio/render.worker';
import { instrumentDefaults } from '../../lib/audio-studio/synth';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { isDesktop } from '../../platform';
import { stageFile } from '../../platform/ai';
import { cancelSound, importSound, soundsFor } from '../../platform/sounds';
import { notify } from '../../ui/toast';

export interface SoundInfo {
  name: string;
  channels: number;
  frames: number;
}
interface Kept {
  v: 1;
  project: Project;
  sounds: Record<string, SoundInfo>;
}
export interface Listed {
  id: string;
  name: string;
  changed: number;
  length: number;
}
export interface Range {
  from: number;
  to: number;
  tracks: string[];
}
export interface Work {
  id: string;
  text: string;
  part: number;
  stop: () => void;
}
const LIST = 'audio-studio:projects';
const keyOf = (id: string) => `audio-studio:project:${id}`;
const HISTORY = 200;

export const listProjects = async (): Promise<Listed[]> => ((await loadDocument<Listed[]>(LIST)) ?? []).filter((x) => typeof x?.id === 'string').sort((a, b) => b.changed - a.changed);

export type GridStep = 'off' | 'bar' | '1' | '0.5' | '0.25' | '0.125' | '0.3333' | 'second';

export class Desk {
  project: Project;
  sounds: Record<string, SoundInfo>;
  readonly store: SoundStore;
  readonly player: Player;
  readonly peaks = new Map<string, Peaks>();
  /** What is chosen on the time line. */
  range: Range | null = null;
  chosen = new Set<string>();
  track = '';
  /** Pixels for a second, and the second at the left edge. */
  zoom = 60;
  left = 0;
  grid: GridStep = '1';
  snap = true;
  follow = true;
  click = false;
  countIn = false;
  works: Work[] = [];
  clipboard: { length: number; tracks: { kind: TrackKind; clips: Clip[] }[]; sounds: Record<string, SoundInfo>; from: string } | null = null;
  recording: { takes: { writer: TakeWriter; input: Input; track: string; sound: string }[]; from: number; startedAt: number } | null = null;
  /** The lane that is shown on a track: its setting. */
  lanes: Record<string, string> = {};
  private past: { project: Project; name: string }[] = [];
  private future: { project: Project; name: string }[] = [];
  private lastKey = '';
  private listeners = new Set<() => void>();
  private timer = 0;
  private closed = false;
  private notice = 0;

  constructor(kept: Kept) {
    this.project = kept.project;
    this.sounds = kept.sounds;
    this.store = soundsFor(`audio-${kept.project.id}`);
    this.player = new Player(this.store, kept.project, (id) => this.sounds[id] ?? null);
    this.player.onChange = () => this.tell();
    this.track = kept.project.tracks[0]?.id ?? '';
    for (const id of soundsOf(kept.project)) void this.loadPeaks(id);
  }
  static async open(id: string): Promise<Desk | null> {
    const kept = await loadDocument<Kept>(keyOf(id));
    return kept?.v === 1 && kept.project?.v === 1 ? new Desk(kept) : null;
  }
  static fresh(name: string): Desk {
    const d = new Desk({ v: 1, project: newProject(name), sounds: {} });
    d.keepSoon();
    return d;
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.recording) await this.stopRecording();
    this.player.stop();
    this.player.close();
    for (const w of this.works) w.stop();
    clearTimeout(this.timer);
    await this.keep();
    this.listeners.clear();
  }
  listen(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  tell(): void {
    if (this.notice) return;
    this.notice = 1;
    queueMicrotask(() => {
      this.notice = 0;
      for (const f of this.listeners) f();
    });
  }
  private keepSoon(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.keep(), 700);
  }
  async keep(): Promise<void> {
    await saveDocument(keyOf(this.project.id), { v: 1, project: this.project, sounds: this.sounds } satisfies Kept);
    const list = await listProjects();
    const own: Listed = { id: this.project.id, name: this.project.name, changed: Date.now(), length: lengthOf(this.project) };
    await saveDocument(LIST, [own, ...list.filter((x) => x.id !== own.id)]);
  }
  static async remove(id: string): Promise<void> {
    await soundsFor(`audio-${id}`)
      .forget()
      .catch(() => {});
    await saveDocument(keyOf(id), null);
    await saveDocument(
      LIST,
      (await listProjects()).filter((x) => x.id !== id),
    );
  }

  /* -------------------------------------------------------------------- history -- */

  /** Changes the project as one step; steps with the same `key` in a row are one. */
  edit(name: string, change: (p: Project) => Project, key = ''): void {
    const next = change(this.project);
    if (next === this.project) return;
    if (!key || key !== this.lastKey) {
      this.past.push({ project: this.project, name });
      if (this.past.length > HISTORY) this.past.shift();
    }
    this.lastKey = key;
    this.future = [];
    this.take(next);
  }
  private take(p: Project): void {
    this.project = p;
    this.player.use(p);
    if (!p.tracks.some((t) => t.id === this.track)) this.track = p.tracks[0]?.id ?? '';
    const ids = new Set(p.tracks.flatMap((t) => t.clips.map((c) => c.id)));
    if ([...this.chosen].some((c) => !ids.has(c))) this.chosen = new Set([...this.chosen].filter((c) => ids.has(c)));
    this.keepSoon();
    this.tell();
  }
  get undoName(): string {
    return this.past[this.past.length - 1]?.name ?? '';
  }
  get redoName(): string {
    return this.future[this.future.length - 1]?.name ?? '';
  }
  undo(): void {
    const s = this.past.pop();
    if (!s) return;
    this.future.push({ project: this.project, name: s.name });
    this.lastKey = '';
    this.take(s.project);
  }
  redo(): void {
    const s = this.future.pop();
    if (!s) return;
    this.past.push({ project: this.project, name: s.name });
    this.lastKey = '';
    this.take(s.project);
  }

  /* --------------------------------------------------------------------- sounds -- */

  async loadPeaks(id: string): Promise<void> {
    if (this.peaks.has(id)) return;
    const bytes = await this.store.get(`${id}.peaks`).catch(() => null);
    const p = bytes && unpackPeaks(bytes);
    if (p) this.peaks.set(id, p);
    else {
      // Made anew when the picture of the sound is missing.
      const s = this.sounds[id];
      if (!s) return;
      const b = new PeakBuilder();
      for (let at = 0; at < s.frames; at += RATE * 4) b.push(await this.store.read(id, at, Math.min(RATE * 4, s.frames - at)));
      const made = b.finish(s.channels);
      this.peaks.set(id, made);
      await this.store.put(`${id}.peaks`, packPeaks(made));
    }
    this.tell();
  }
  async keepSound(sound: readonly Float32Array[], name: string): Promise<string> {
    const id = `s-${newId()}`;
    await this.store.create(id, sound.length, 24);
    const b = new PeakBuilder();
    for (let at = 0; at < sound[0].length; at += RATE * 2) {
      const piece = sound.map((x) => x.slice(at, at + RATE * 2));
      b.push(piece);
      await this.store.append(id, piece);
    }
    await this.store.finish(id);
    const p = b.finish(sound.length);
    await this.store.put(`${id}.peaks`, packPeaks(p));
    this.peaks.set(id, p);
    this.sounds = { ...this.sounds, [id]: { name, channels: sound.length, frames: sound[0].length } };
    this.keepSoon();
    return id;
  }
  async work<T>(text: string, run: (report: (part: number) => void, onStop: (f: () => void) => void) => Promise<T>): Promise<T> {
    const id = newId();
    let stop = () => {};
    this.works = [...this.works, { id, text, part: 0, stop: () => stop() }];
    this.tell();
    try {
      return await run(
        (part) => {
          this.works = this.works.map((w) => (w.id === id ? { ...w, part } : w));
          this.tell();
        },
        (f) => {
          stop = f;
        },
      );
    } finally {
      this.works = this.works.filter((w) => w.id !== id);
      this.tell();
    }
  }
  async bringIn(given: { name: string; token: string } | File): Promise<string> {
    const name = given.name.replace(/\.[^.]+$/, '');
    // The desktop app reads far more kinds of sound than the web view: what was dropped goes to the disk first.
    const file = isDesktop && given instanceof File ? await stageFile(given) : given;
    if (!(file instanceof File)) {
      const id = `s-${newId()}`;
      const shape = await this.work(`Reading ${file.name}`, (report, onStop) => {
        onStop(() => void cancelSound(id));
        return importSound(`audio-${this.project.id}`, id, file.token, report);
      });
      this.sounds = { ...this.sounds, [id]: { name, channels: shape.channels, frames: shape.frames } };
      await this.loadPeaks(id);
      this.keepSoon();
      return id;
    }
    return this.work(`Reading ${file.name}`, async () => {
      const buffer = await audio()
        .decodeAudioData(await file.arrayBuffer())
        .catch(() => {
          throw new Error(`${file.name} is not a sound this browser can read.${isDesktop ? '' : ' The desktop app reads more formats, and films too.'}`);
        });
      return this.keepSound(
        Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => resample(buffer.getChannelData(c), buffer.sampleRate, RATE)),
        name,
      );
    });
  }
  /** Lays a sound on the time line: on this track, or on a new one. */
  place(sound: string, at: number, track?: string): void {
    const s = this.sounds[sound];
    if (!s) return;
    const clip = soundClip(sound, s.frames, { at: Math.max(0, Math.round(at)), name: s.name });
    this.edit('Place sound', (p) => {
      const t = p.tracks.find((x) => x.id === track && x.kind === 'sound');
      if (t) return changeTrack(p, t.id, (x) => ({ ...x, clips: [...x.clips, clip] }));
      const made = newTrack('sound', s.name.slice(0, 40), { clips: [clip], colour: COLOURS[p.tracks.length % COLOURS.length] });
      this.track = made.id;
      return { ...p, tracks: [...p.tracks, made] };
    });
    this.chosen = new Set([clip.id]);
  }
  /** Sounds that no step of the history needs any more. */
  async tidy(): Promise<number> {
    const used = new Set<string>();
    for (const s of [{ project: this.project }, ...this.past, ...this.future]) for (const id of soundsOf(s.project)) used.add(id);
    const gone = Object.keys(this.sounds).filter((id) => !used.has(id));
    await this.store.remove(gone);
    this.sounds = Object.fromEntries(Object.entries(this.sounds).filter(([id]) => used.has(id)));
    this.keepSoon();
    return gone.length;
  }

  /* --------------------------------------------------------------------- tracks -- */

  addTrack(kind: TrackKind, instrument = 'analog'): Track {
    const count = this.project.tracks.filter((t) => t.kind === kind).length + 1;
    const made = newTrack(kind, `${{ sound: 'Track', notes: 'Notes', bus: 'Bus' }[kind]} ${count}`, {
      colour: COLOURS[this.project.tracks.length % COLOURS.length],
      instrument: kind === 'notes' ? { kind: instrument, values: instrumentDefaults(instrument) } : null,
      ...(kind === 'notes' && instrument === 'drums' ? { name: `Drums ${count}` } : {}),
    });
    this.track = made.id;
    this.edit('New track', (p) => ({ ...p, tracks: [...p.tracks, made] }));
    return made;
  }
  setTrack(id: string, name: string, change: Partial<Track>, key = ''): void {
    this.edit(name, (p) => changeTrack(p, id, (t) => ({ ...t, ...change })), key && `${key} ${id}`);
  }
  get current(): Track | null {
    return this.project.tracks.find((t) => t.id === this.track) ?? null;
  }
  removeTrack(id: string): void {
    this.edit('Delete track', (p) => ({ ...p, tracks: p.tracks.filter((t) => t.id !== id).map((t) => ({ ...t, out: t.out === id ? '' : t.out, sends: t.sends.filter((s) => s.to !== id) })) }));
  }
  moveTrack(id: string, by: number): void {
    this.edit('Move track', (p) => {
      const at = p.tracks.findIndex((t) => t.id === id);
      const to = Math.max(0, Math.min(p.tracks.length - 1, at + by));
      if (at === to) return p;
      const list = [...p.tracks];
      list.splice(to, 0, ...list.splice(at, 1));
      return { ...p, tracks: list };
    });
  }
  copyTrack(id: string): void {
    const t = this.project.tracks.find((x) => x.id === id);
    if (!t) return;
    const made: Track = { ...t, id: newId(), name: `${t.name} copy`, clips: t.clips.map((c) => ({ ...c, id: newId() })), fx: t.fx.map((f) => ({ ...f, id: newId() })), lanes: [], armed: false };
    this.track = made.id;
    this.edit('Duplicate track', (p) => ({ ...p, tracks: p.tracks.flatMap((x) => (x.id === id ? [x, made] : [x])) }));
  }

  /* -------------------------------------------------------------------- effects -- */

  /** Effects of a track, or of the master with an empty name. */
  rack(track: string): FxSlot[] {
    return track ? (this.project.tracks.find((t) => t.id === track)?.fx ?? []) : this.project.master.fx;
  }
  setRack(track: string, name: string, change: (list: FxSlot[]) => FxSlot[], key = ''): void {
    this.edit(name, (p) => (track ? changeTrack(p, track, (t) => ({ ...t, fx: change(t.fx) })) : { ...p, master: { ...p.master, fx: change(p.master.fx) } }), key);
  }
  addFx(track: string, fx: string): void {
    this.setRack(track, 'Add effect', (l) => [...l, { id: newId(), fx, on: true, values: fxDefaults(fx) }]);
  }
  useRack(track: string, name: string): void {
    const r = RACKS.find((x) => x.name === name);
    if (r) this.setRack(track, r.name, (l) => [...l, ...r.slots.map(([fx, values]) => ({ id: newId(), fx, on: true, values: { ...fxDefaults(fx), ...values } }))]);
  }
  setFx(track: string, id: string, values: FxValues, key: string): void {
    this.setRack(track, 'Effect', (l) => l.map((s) => (s.id === id ? { ...s, values: { ...s.values, ...values } } : s)), `${id} ${key}`);
  }

  /* ---------------------------------------------------------------------- places -- */

  get at(): number {
    return this.player.at;
  }
  goTo(frame: number): void {
    this.player.at = frame;
    this.tell();
  }
  /** Pixels from a frame, and back. */
  x(frame: number): number {
    return (frame / RATE - this.left) * this.zoom;
  }
  frame(x: number): number {
    return Math.round((x / this.zoom + this.left) * RATE);
  }
  private step(): number {
    const beat = beatFrames(this.project);
    if (this.grid === 'off') return 0;
    if (this.grid === 'bar') return beat * this.project.beats * (4 / this.project.unit);
    if (this.grid === 'second') return RATE;
    return beat * Number(this.grid);
  }
  /** To the grid, or to an edge that is nearer. */
  snapped(frame: number, but: ReadonlySet<string> = new Set()): number {
    if (!this.snap) return Math.max(0, frame);
    const near = (8 / this.zoom) * RATE;
    let best = frame;
    let least = near;
    const see = (f: number) => {
      if (Math.abs(f - frame) < least) {
        least = Math.abs(f - frame);
        best = f;
      }
    };
    see(0);
    see(this.at);
    for (const m of this.project.marks) {
      see(m.at);
      if (m.length) see(m.at + m.length);
    }
    for (const t of this.project.tracks)
      for (const c of t.clips) {
        if (but.has(c.id)) continue;
        see(clipFrom(this.project, c));
        see(clipTo(this.project, c));
      }
    const s = this.step();
    if (s) {
      const g = Math.round(Math.round(frame / s) * s);
      // The grid draws everything to it; an edge only what is near.
      if (Math.abs(g - frame) < least || (least === near && s * (this.zoom / RATE) > 6)) return Math.max(0, g);
    }
    return Math.max(0, Math.round(best));
  }

  /* --------------------------------------------------------------------- editing -- */

  /** The stretch and tracks that commands work on: the range, or the chosen clips. */
  scope(): Range | null {
    if (this.range && this.range.to > this.range.from) return this.range;
    const list = [...this.chosen].map((id) => findClip(this.project, id)).filter((x) => x !== null);
    if (!list.length) return null;
    return { from: Math.min(...list.map((x) => clipFrom(this.project, x.clip))), to: Math.max(...list.map((x) => clipTo(this.project, x.clip))), tracks: [...new Set(list.map((x) => x.track.id))] };
  }
  split(): void {
    const at = this.at;
    const only =
      this.chosen.size &&
      [...this.chosen].some((id) => {
        const f = findClip(this.project, id);
        return f && clipFrom(this.project, f.clip) < at && clipTo(this.project, f.clip) > at;
      });
    if (this.range && this.range.to > this.range.from) {
      const r = this.range;
      this.edit('Split', (p) =>
        splitClips(
          splitClips(p, r.from, (t) => r.tracks.includes(t.id)),
          r.to,
          (t) => r.tracks.includes(t.id),
        ),
      );
    } else this.edit('Split', (p) => splitClips(p, at, (t, c) => (only ? this.chosen.has(c.id) : t.id === this.track)));
  }
  remove(close = false): void {
    if (this.range && this.range.to > this.range.from) {
      const r = this.range;
      this.edit(close ? 'Delete and close the gap' : 'Delete', (p) => cutRange(p, r.from, r.to, new Set(r.tracks), close));
      this.range = null;
      this.goTo(r.from);
    } else if (this.chosen.size) {
      const s = this.scope();
      if (close && s) this.edit('Delete and close the gap', (p) => cutRange(p, s.from, s.to, new Set(s.tracks), true));
      else this.edit('Delete', (p) => removeClips(p, this.chosen));
      this.chosen = new Set();
    }
  }
  copy(): boolean {
    const s = this.scope();
    if (!s) return false;
    const clips =
      this.range && this.range.to > this.range.from
        ? copyRange(this.project, s.from, s.to, new Set(s.tracks))
        : s.tracks.map((track) => ({
            track,
            clips: (this.project.tracks.find((t) => t.id === track)?.clips ?? []).filter((c) => this.chosen.has(c.id)).map((c) => shifted(this.project, c, -s.from)),
          }));
    this.clipboard = {
      length: s.to - s.from,
      tracks: clips.map((c) => ({ kind: this.project.tracks.find((t) => t.id === c.track)?.kind ?? 'sound', clips: c.clips })),
      sounds: this.sounds,
      from: this.project.id,
    };
    return true;
  }
  paste(push = false): void {
    const b = this.clipboard;
    if (!b || b.from !== this.project.id) return;
    const at = this.at;
    const made: string[] = [];
    this.edit('Paste', (p) => {
      let next = p;
      let index = Math.max(
        0,
        p.tracks.findIndex((t) => t.id === this.track),
      );
      if (push) next = pushFrom(next, at, b.length, new Set(b.tracks.map((_, i) => p.tracks[index + i]?.id).filter(Boolean)));
      for (const t of b.tracks) {
        const clips = t.clips.map((c) => shifted(p, { ...c, id: newId() }, at));
        made.push(...clips.map((c) => c.id));
        let to = next.tracks.findIndex((x, i) => i >= index && x.kind === t.kind);
        if (to < 0) {
          next = {
            ...next,
            tracks: [
              ...next.tracks,
              newTrack(t.kind, 'Track', { colour: COLOURS[next.tracks.length % COLOURS.length], instrument: t.kind === 'notes' ? { kind: 'analog', values: instrumentDefaults('analog') } : null }),
            ],
          };
          to = next.tracks.length - 1;
        }
        next = changeTrack(next, next.tracks[to].id, (x) => ({ ...x, clips: [...x.clips, ...clips] }));
        index = to + 1;
      }
      return next;
    });
    this.chosen = new Set(made);
    this.range = null;
    this.goTo(at + b.length);
  }
  duplicate(): void {
    const s = this.scope();
    if (!s || !this.copy()) return;
    this.player.at = s.to;
    this.track = s.tracks[0];
    this.paste();
    if (this.range) this.range = { ...this.range, from: s.to, to: s.to + s.to - s.from };
  }
  selectAll(): void {
    this.range = null;
    this.chosen = new Set(this.project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
    this.tell();
  }
  setClip(id: string, name: string, change: Partial<SoundClip> | Partial<NoteClip>, key = ''): void {
    this.edit(name, (p) => changeClip(p, id, (c) => ({ ...c, ...change }) as Clip), key && `${key} ${id}`);
  }
  eachClip(name: string, change: (c: Clip, p: Project) => Clip): void {
    const ids = this.chosen;
    this.edit(name, (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (ids.has(c.id) ? change(c, p) : c)) })) }));
  }
  mark(name = ''): void {
    const s = this.range && this.range.to > this.range.from ? this.range : null;
    const m = { id: newId(), at: s?.from ?? this.at, length: s ? s.to - s.from : 0, name: name || `Mark ${this.project.marks.length + 1}` };
    this.edit('Mark', (p) => ({ ...p, marks: [...p.marks, m].sort((a, b) => a.at - b.at) }));
  }
  loopRange(): void {
    const s = this.scope();
    this.edit('Loop', (p) => ({ ...p, loop: s ? { from: s.from, to: s.to, on: true } : { ...p.loop, on: !p.loop.on && p.loop.to > p.loop.from } }), 'loop');
  }

  /* ------------------------------------------------------------- changes for good -- */

  /** What is on one track in a stretch, as it is before its effects. */
  async readRange(track: string, from: number, to: number): Promise<Float32Array[]> {
    const t = this.project.tracks.find((x) => x.id === track);
    const { Engine, PIECE } = await import('../../lib/audio-studio/engine');
    const p: Project = { ...this.project, tracks: t ? [{ ...t, fx: [], lanes: [], gain: 0, pan: 0, mute: false, solo: false, sends: [], out: '' }] : [], master: { gain: 0, fx: [] } };
    const e = new Engine(p);
    for (const [id, s] of Object.entries(this.sounds)) e.sounds.know(id, s.channels, s.frames);
    if (t?.instrument?.kind === 'sampler') e.sounds.pinned = new Set([String(t.instrument.values.sound)]);
    const out = [new Float32Array(to - from), new Float32Array(to - from)];
    e.seek(from);
    for (let at = from; at < to; at += PIECE) {
      const end = Math.min(to, at + PIECE);
      const need = e.needs(at, end + 256);
      for (const n of need) if (!e.sounds.has(n.sound, n.index)) e.sounds.put(n.sound, n.index, await this.store.read(n.sound, n.index * PIECE, PIECE));
      e.sounds.keep(new Set(need.map((n) => `${n.sound}:${n.index}`)));
      e.render(out[0].subarray(at - from, end - from), out[1].subarray(at - from, end - from));
    }
    // One channel stays one channel.
    const mono = t?.kind === 'sound' && t.clips.every((c) => c.kind !== 'sound' || clipTo(this.project, c) <= from || clipFrom(this.project, c) >= to || this.sounds[c.sound]?.channels === 1);
    return mono ? [out[0]] : out;
  }
  /** The finished mix between two places, kept in memory: for short stretches. */
  async mixDown(from: number, to: number): Promise<{ sound: Float32Array[]; loudness: number }> {
    const { startMix } = await import('../../lib/audio-studio/render');
    const sound = [new Float32Array(to - from), new Float32Array(to - from)];
    let done = 0;
    const got = await startMix(this.store, { project: this.project, from, to, options: {}, sounds: this.sounds, as: 'sound', bitrate: 0, gain: 0 }, (p) => {
      p.sound?.forEach((x, c) => {
        sound[c].set(x, done);
      });
      done += p.sound?.[0].length ?? 0;
    }).result;
    return { sound, loudness: got.loudness };
  }
  /** Puts a new sound where the range was; a change of length moves what follows when `push` is on. */
  private replace(name: string, track: string, from: number, to: number, sound: string, frames: number, push: boolean): void {
    const clip = soundClip(sound, frames, { at: from, name });
    this.edit(name, (p) => {
      let next = cutRange(p, from, to, new Set([track]), false);
      const by = frames - (to - from);
      if (push && by) next = changeTrack(next, track, (t) => ({ ...t, clips: t.clips.map((c) => (clipFrom(p, c) >= to ? shifted(p, c, by) : c)) }));
      return changeTrack(next, track, (t) => ({ ...t, clips: [...t.clips, clip] }));
    });
    this.chosen = new Set([clip.id]);
  }
  /** Runs a change over the chosen stretch of every chosen sound track. */
  async process(name: string, change: Change | ((x: Float32Array[]) => Float32Array[]), push = false): Promise<number> {
    const s = this.scope();
    if (!s) {
      notify('First choose a clip, or drag over a stretch of a track.');
      return 0;
    }
    let count = 0;
    for (const id of s.tracks) {
      const t = this.project.tracks.find((x) => x.id === id);
      if (t?.kind !== 'sound') continue;
      const has = t.clips.some((c) => clipFrom(this.project, c) < s.to && clipTo(this.project, c) > s.from);
      if (!has) continue;
      await this.work(name, async (report, onStop) => {
        const x = await this.readRange(id, s.from, s.to);
        let sound: Float32Array[];
        if (typeof change === 'function') sound = change(x);
        else {
          const run: Running<{ sound: Float32Array[]; count?: number }> = startChange(change, x, report);
          onStop(run.stop);
          const got = await run.result;
          sound = got.sound;
          count += got.count ?? 0;
        }
        const made = await this.keepSound(sound, `${t.name}, ${name.toLowerCase()}`);
        this.replace(name, id, s.from, s.to, made, sound[0].length, push);
      });
    }
    if (this.range) this.range = null;
    return count;
  }
  normalise(peak: number): Promise<number> {
    return this.process('Normalise', (x) => scaled(x, 10 ** (peak / 20) / Math.max(1e-6, peakOf(x))));
  }
  fade(out: boolean): void {
    const s = this.range && this.range.to > this.range.from ? this.range : null;
    if (s) {
      void this.process(out ? 'Fade out' : 'Fade in', (x) => fadedSound(x, 'round', out)).catch((e: Error) => notify(e.message, 'error'));
      return;
    }
    // On whole clips it stays a handle that can be pulled.
    this.eachClip(out ? 'Fade out' : 'Fade in', (c) => (c.kind === 'sound' ? { ...c, [out ? 'fadeOut' : 'fadeIn']: Math.min(c.length, RATE) } : c));
  }
  centre = (): Promise<number> => this.process('Remove offset', centred);
  silence(): void {
    const s = this.scope();
    if (s) this.edit('Silence', (p) => cutRange(p, s.from, s.to, new Set(s.tracks), false));
  }
  /** Room for silence: what follows moves on. */
  insertSilence(seconds: number): void {
    const at = this.at;
    this.edit('Insert silence', (p) => pushFrom(p, at, Math.round(seconds * RATE), new Set(p.tracks.map((t) => t.id))));
  }
  async generate(args: ToneArgs): Promise<void> {
    const x = generated(args);
    if (!x.length) return;
    const names: Record<string, string> = {
      sine: 'Sine',
      square: 'Square wave',
      saw: 'Saw wave',
      triangle: 'Triangle wave',
      sweep: 'Sweep',
      white: 'White noise',
      pink: 'Pink noise',
      brown: 'Brown noise',
      click: 'Click track',
      dtmf: 'Telephone keys',
      silence: 'Silence',
    };
    const id = await this.keepSound([x], names[args.kind]);
    this.place(id, this.at, this.current?.kind === 'sound' ? this.track : undefined);
  }
  /** Remembers what the noise alone sounds like. */
  async notePrint(): Promise<number[] | null> {
    const s = this.range && this.range.to > this.range.from ? this.range : null;
    if (!s) {
      notify('Drag over a place where only the noise is heard, half a second or more.');
      return null;
    }
    const track = s.tracks[0] ?? this.track;
    const x = await this.readRange(track, s.from, s.to);
    if (x[0].length < 6000) {
      notify('This place is too short: half a second or more is needed.');
      return null;
    }
    return spectrumOf(x);
  }
  /** Writes a track with its effects into one plain clip. */
  async freeze(id: string): Promise<void> {
    const t = this.project.tracks.find((x) => x.id === id);
    if (!t || t.kind === 'bus') return;
    const from = Math.min(...t.clips.map((c) => clipFrom(this.project, c)));
    const to = Math.max(...t.clips.map((c) => clipTo(this.project, c))) + RATE * 3;
    if (!Number.isFinite(from)) return;
    const { startMix } = await import('../../lib/audio-studio/render');
    const p: Project = {
      ...this.project,
      tracks: this.project.tracks.map((x) => (x.id === id ? { ...x, gain: 0, pan: 0, mute: false, sends: [], out: '', lanes: x.lanes.filter((l) => l.param !== 'gain' && l.param !== 'pan') } : x)),
    };
    await this.work(`Writing ${t.name}`, async (report, onStop) => {
      const sound = `s-${newId()}`;
      await this.store.create(sound, 2, 24);
      const b = new PeakBuilder();
      const run = startMix(
        this.store,
        { project: p, from, to, options: { only: new Set([id]), bare: true }, sounds: this.sounds, as: 'sound', bitrate: 0, gain: 0 },
        async (piece) => {
          if (!piece.sound) return;
          b.push(piece.sound);
          await this.store.append(sound, piece.sound);
        },
        report,
      );
      onStop(run.stop);
      await run.result;
      await this.store.finish(sound);
      const made = b.finish(2);
      await this.store.put(`${sound}.peaks`, packPeaks(made));
      this.peaks.set(sound, made);
      this.sounds = { ...this.sounds, [sound]: { name: t.name, channels: 2, frames: to - from } };
      const clip = soundClip(sound, to - from, { at: from, name: t.name });
      this.edit('To sound', (q) =>
        changeTrack(q, id, (x) => ({ ...x, kind: 'sound', instrument: null, fx: [], clips: [clip], lanes: x.lanes.filter((l) => l.param === 'gain' || l.param === 'pan') })),
      );
    });
  }
  async hearTempo(): Promise<void> {
    const s = this.scope();
    if (!s) {
      notify('First choose a clip with a clear beat.');
      return;
    }
    const x = await this.readRange(s.tracks[0], s.from, Math.min(s.to, s.from + RATE * 60));
    const mono = x[1] ? x[0].map((v, i) => (v + x[1][i]) / 2) : x[0];
    const got = await this.work('Listening for the beat', async (_, onStop) => {
      const r = startTempo(mono);
      onStop(r.stop);
      return r.result;
    });
    if (!got || got.sure < 0.25) {
      notify('No steady beat was found here.');
      return;
    }
    this.edit('Tempo', (p) => ({ ...p, tempo: got.tempo }));
    notify(`${got.tempo} beats a minute. The first beat is ${(got.first / RATE).toFixed(2)} s into the clip.`);
  }

  /* ------------------------------------------------------------------------ notes -- */

  newNotes(track = this.track): NoteClip | null {
    const t = this.project.tracks.find((x) => x.id === track);
    if (t?.kind !== 'notes') return null;
    const bar = this.project.beats * (4 / this.project.unit);
    const at = Math.floor(toBeats(this.project, this.at) / bar + 1e-6) * bar;
    const clip = noteClip(at, bar * (t.instrument?.kind === 'drums' ? 1 : 2), [], { name: t.name });
    this.edit('New clip', (p) => changeTrack(p, track, (x) => ({ ...x, clips: [...x.clips, clip] })));
    this.chosen = new Set([clip.id]);
    return clip;
  }
  bringMidi(name: string, bytes: Uint8Array): void {
    const f = readMidi(bytes);
    if (!f.tracks.length) {
      notify('There are no notes in this file.');
      return;
    }
    const first = this.project.tracks.length === 0;
    const guess = (program: number) =>
      program < 8
        ? ['strings', 'Piano-like']
        : program < 16
          ? ['fm', 'Bell']
          : program < 24
            ? ['organ', 'Church']
            : program < 32
              ? ['strings', 'Steel guitar']
              : program < 40
                ? ['analog', 'Bass']
                : program < 56
                  ? ['analog', 'Warm pad']
                  : program < 64
                    ? ['analog', 'Brass']
                    : program < 88
                      ? ['analog', 'Lead']
                      : program < 104
                        ? ['analog', 'Warm pad']
                        : ['strings', 'Sitar-like'];
    void import('../../lib/audio-studio/synth').then(({ instrumentInfo }) => {
      this.edit('Open MIDI file', (p) => ({
        ...p,
        ...(first ? { tempo: f.tempo, beats: f.beats, unit: f.unit, name: p.name === 'Untitled' ? name.replace(/\.[^.]+$/, '') : p.name } : {}),
        tracks: [
          ...p.tracks,
          ...f.tracks.map((t, i) => {
            const [kind, preset] = t.channel === 9 ? ['drums', 'Drum kit'] : guess(t.program);
            const end = Math.ceil(Math.max(...t.notes.map((n) => n.at + n.length)) / f.beats) * f.beats;
            return newTrack('notes', t.name.slice(0, 40), {
              colour: COLOURS[(p.tracks.length + i) % COLOURS.length],
              instrument: { kind, values: { ...instrumentDefaults(kind), ...(instrumentInfo(kind)?.presets.find((x) => x.name === preset)?.values ?? {}) } },
              clips: [noteClip(0, end, t.notes, { name: t.name })],
            });
          }),
        ],
      }));
    });
  }
  midiFile(): Uint8Array {
    const p = this.project;
    let channel = 0;
    return writeMidi({
      tempo: p.tempo,
      beats: p.beats,
      unit: p.unit,
      tracks: p.tracks
        .filter((t) => t.kind === 'notes')
        .map((t) => {
          const drums = t.instrument?.kind === 'drums' && t.instrument.values.kit !== 'tabla';
          const c = drums ? 9 : channel++ % 16 === 9 ? channel++ % 16 : (channel - 1) % 16;
          return {
            name: t.name,
            channel: c,
            program: { analog: 81, fm: 4, organ: 16, strings: 24, drums: 0, sampler: 0 }[t.instrument?.kind ?? 'analog'] ?? 0,
            notes: t.clips.flatMap((k) => (k.kind === 'notes' && !k.muted ? (k.loop ? unrolledNotes(k) : k.notes).map((n) => ({ ...n, at: n.at + k.at })) : [])),
          };
        }),
    });
  }

  /* -------------------------------------------------------------------- recording -- */

  get armed(): Track[] {
    return this.project.tracks.filter((t) => t.armed && t.kind === 'sound');
  }
  async record(): Promise<void> {
    if (this.recording) {
      await this.stopRecording();
      return;
    }
    if (!this.armed.length) {
      const t = this.current?.kind === 'sound' ? this.current : this.addTrack('sound');
      this.setTrack(t.id, 'Arm', { armed: true });
    }
    await this.player.wake();
    const takes: NonNullable<Desk['recording']>['takes'] = [];
    try {
      const inputs = new Map<string, Input>();
      for (const t of this.armed) {
        const key = `${t.input.device}:${t.input.channel}`;
        // The same microphone on two tracks is opened twice, once for each.
        const input = await Input.open({ device: t.input.device, channel: t.input.channel, label: '' });
        inputs.set(key + t.id, input);
        const sound = `s-${newId()}`;
        takes.push({ writer: new TakeWriter(this.store, t.id, sound, input), input, track: t.id, sound });
      }
    } catch (e) {
      for (const t of takes) t.input.close();
      throw e;
    }
    const from = this.at;
    for (const t of takes)
      t.writer.onError = (e) => {
        notify(e.message, 'error');
        void this.stopRecording();
      };
    const lead = this.countIn ? toFrames(this.project, this.project.beats * (4 / this.project.unit)) : 0;
    this.recording = { takes, from, startedAt: 0 };
    this.player.setOptions({ click: this.click || this.countIn });
    if (this.project.loop.on) this.edit('Loop', (p) => ({ ...p, loop: { ...p.loop, on: false } }), 'loop');
    await this.player.play(from - lead >= 0 ? from - lead : from, Math.max(lengthOf(this.project), from) + RATE * 3600 * 6);
    this.recording = { takes, from, startedAt: audio().currentTime };
    this.tell();
  }
  async stopRecording(): Promise<void> {
    const r = this.recording;
    if (!r) return;
    this.recording = null;
    const ctx = audio();
    // The frame that was heard at a moment of the sound clock.
    const heardAt = this.player.at;
    const now = ctx.currentTime;
    this.player.stop();
    this.player.setOptions({ click: this.click });
    const made: { take: Take; from: number }[] = [];
    for (const t of r.takes) {
      const latency = t.input.latency;
      const take = await t.writer.stop();
      t.input.close();
      if (take.frames < 256) continue;
      // Where its first sample belongs: heard then, and arriving as late as the way in and out takes.
      const first = heardAt - (now - take.startedAt) * RATE - latency * RATE;
      made.push({ take, from: Math.round(first) });
    }
    for (const { take } of made) {
      const p = unpackPeaks(take.peaks);
      if (p) this.peaks.set(take.sound, p);
      this.sounds = { ...this.sounds, [take.sound]: { name: this.project.tracks.find((t) => t.id === take.track)?.name ?? 'Recording', channels: take.channels, frames: take.frames } };
    }
    if (!made.length) {
      this.tell();
      return;
    }
    const ids: string[] = [];
    this.edit('Record', (p) => {
      let next = p;
      for (const { take, from } of made) {
        // What came before the starting place is kept in the sound, but not shown.
        const skip = Math.max(0, r.from - from);
        const n = (this.project.tracks.find((t) => t.id === take.track)?.clips.length ?? 0) + 1;
        const clip = soundClip(take.sound, Math.max(256, take.frames - skip), { from: skip, at: Math.max(0, from + skip), name: `Take ${n}`, fadeIn: 200, fadeOut: 200 });
        ids.push(clip.id);
        next = changeTrack(next, take.track, (t) => ({ ...t, clips: [...t.clips, clip] }));
      }
      return next;
    });
    this.chosen = new Set(ids);
    this.goTo(r.from);
  }

  async toggle(): Promise<void> {
    if (this.recording) await this.stopRecording();
    else if (this.player.playing) this.player.stop(true);
    else {
      const r = this.range && this.range.to > this.range.from ? this.range : null;
      await this.player.play(r ? r.from : this.at, r ? r.to : undefined);
    }
    this.tell();
  }
}
const unrolledNotes = (c: NoteClip) => {
  const out = [];
  for (let k = 0; k * c.loop < c.length - 1e-9; k++) for (const n of c.notes) if (n.at < c.loop && n.at + k * c.loop < c.length) out.push({ ...n, at: n.at + k * c.loop });
  return out;
};

export { Stopped };
