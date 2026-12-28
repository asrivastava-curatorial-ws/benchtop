/** Everything the Audiobook & Podcast Studio's views share: the project, its recordings, playing, recording and undo. */
import { createContext } from 'preact';
import { useContext, useEffect, useReducer } from 'preact/hooks';
import { SPEECH_LEVEL, spectrumOf } from '../../lib/audio/dsp';
import { audio, Player, type Running, startClean, startMaster, startMix } from '../../lib/audio/engine';
import { bestShift } from '../../lib/audio/fft';
import { layOut, type MasterResult, type MixResult, quietest, type Target } from '../../lib/audio/jobs';
import type { EncodeArgs } from '../../lib/audio/jobs.worker';
import { type Loudness, LoudnessMeter } from '../../lib/audio/loudness';
import { PeakBuilder, type Peaks, packPeaks, speechLevel, unpackPeaks } from '../../lib/audio/peaks';
import { Input, type MicChoice, type Take, TakeWriter } from '../../lib/audio/recorder';
import { resample } from '../../lib/audio/resample';
import type { SoundStore } from '../../lib/audio/store';
import {
  addClip,
  type Clip,
  clipEnd,
  duckCurve,
  duration,
  frames,
  insertTime,
  newId,
  newTrack,
  RATE,
  removeRange,
  replaceRange,
  soundsOf,
  type Timeline,
  type Track,
  updateTrack,
} from '../../lib/audio/timeline';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { type Item, type Project, readProject, type SoundInfo, type Transcript, targetOf } from '../../lib/podcast/model';
import { isDesktop } from '../../platform';
import { cancelSound, importSound, soundsFor } from '../../platform/sounds';

export type View = 'write' | 'record' | 'edit' | 'check' | 'details' | 'publish';

export interface Selection {
  clips: ReadonlySet<string>;
  range: { from: number; to: number } | null;
}
const NOTHING: Selection = { clips: new Set(), range: null };

/** A finished mix kept so that checking and publishing need not make it twice. */
export interface Mixed {
  hash: string;
  sound: string;
  frames: number;
  channels: 1 | 2;
  loudness: Loudness;
}

export interface Work {
  id: string;
  what: string;
  fraction: number | null;
  stop?: () => void;
}

export interface Listed {
  id: string;
  title: string;
  kind: Project['kind'];
  updated: number;
  cover?: string;
}

const INDEX = 'audiobook-podcast';
const DELAYS = 'audiobook-podcast:delays';
const key = (id: string) => `audiobook-podcast:${id}`;

export const listProjects = async (): Promise<Listed[]> => ((await loadDocument<Listed[]>(INDEX)) ?? []).filter((l) => l && typeof l.id === 'string').sort((a, b) => b.updated - a.updated);
export async function keepProject(p: Project): Promise<void> {
  // Transcripts are kept beside the sounds; they would make every save slow.
  await saveDocument(key(p.id), { ...p, transcripts: {} });
  const list = await listProjects();
  await saveDocument(INDEX, [{ id: p.id, title: p.title, kind: p.kind, updated: p.updated, ...(p.cover ? { cover: p.cover } : {}) }, ...list.filter((l) => l.id !== p.id)]);
}
export async function dropProject(id: string): Promise<void> {
  await soundsFor(id).forget();
  await saveDocument(key(id), null);
  await saveDocument(
    INDEX,
    (await listProjects()).filter((l) => l.id !== id),
  );
}
export const openProject = async (id: string): Promise<Project | null> => readProject(await loadDocument(key(id)));

/** A short fingerprint of what a sound is made from. */
export function hashOf(value: unknown): string {
  const text = JSON.stringify(value);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const UNDO = 200;

export class Studio {
  project: Project;
  readonly store: SoundStore;
  itemId: string;
  view: View;
  selection: Selection = NOTHING;
  /** Where playing and recording start, in frames. */
  playhead = 0;
  readonly peaks = new Map<string, Peaks | null>();
  readonly player: Player;
  readonly works: Work[] = [];
  bypass = false;
  loop = false;
  /** Seconds heard before the point where recording starts. */
  preroll = 3;
  overdub = false;
  recording: {
    takes: { writer: TakeWriter; input: Input; track: string; late: number }[];
    at: number;
    cut: number;
    until: number | null;
    marks: { block: string; time: number }[];
    begun: number;
  } | null = null;
  readonly inputs = new Map<string, Input>();
  private mixes: Record<string, Mixed> = {};
  private readonly past = new Map<string, { undo: Timeline[]; redo: Timeline[] }>();
  private readonly listeners = new Set<() => void>();
  private saving: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  problem: ((error: Error) => void) | null = null;

  constructor(project: Project) {
    this.project = project;
    this.store = soundsFor(project.id);
    this.itemId = project.items[0]?.id ?? '';
    this.view = project.kind === 'podcast' ? 'edit' : 'write';
    this.player = new Player(this.store);
    this.player.onEnd = () => {
      this.playhead = this.player.position;
      this.emit();
    };
    this.player.onError = (error) => {
      this.problem?.(error);
      this.emit();
    };
  }

  /* ------------------------------------------------------------- telling views -- */

  subscribe(run: () => void): () => void {
    this.listeners.add(run);
    return () => this.listeners.delete(run);
  }
  emit(): void {
    if (this.closed) return;
    for (const run of this.listeners) run();
  }

  /** Loads what is kept beside the sounds. */
  async begin(): Promise<void> {
    this.delays = (await loadDocument<Record<string, number>>(DELAYS).catch(() => null)) ?? {};
    const kept = await this.store.get('mixes.json').catch(() => null);
    if (kept) {
      try {
        this.mixes = JSON.parse(new TextDecoder().decode(kept)) as Record<string, Mixed>;
      } catch {
        this.mixes = {};
      }
    }
    const ids = new Set(this.project.items.flatMap((i) => [...soundsOf(i.timeline)]));
    const transcripts: Record<string, Transcript> = {};
    await Promise.all(
      [...ids].map(async (id) => {
        const bytes = await this.store.get(`${id}.words`).catch(() => null);
        if (!bytes) return;
        try {
          transcripts[id] = JSON.parse(new TextDecoder().decode(bytes)) as Transcript;
        } catch {
          /* made again when needed */
        }
      }),
    );
    this.project = { ...this.project, transcripts };
    this.needPeaks([...soundsOf(this.item.timeline)]);
    this.emit();
  }

  async close(): Promise<void> {
    this.player.stop();
    if (this.recording) await this.stopRecording().catch(() => {});
    this.closeInputs();
    for (const w of [...this.works]) w.stop?.();
    this.closed = true;
    if (this.saving !== undefined) {
      clearTimeout(this.saving);
      await keepProject(this.project);
    }
  }

  /* ----------------------------------------------------------------- the project -- */

  get item(): Item {
    return this.project.items.find((i) => i.id === this.itemId) ?? this.project.items[0];
  }
  get timeline(): Timeline {
    return this.item.timeline;
  }

  change(next: Project | ((p: Project) => Project)): void {
    const p = typeof next === 'function' ? next(this.project) : next;
    // What ends after the project was closed must not write over it.
    if (p === this.project || this.closed) return;
    this.project = { ...p, updated: Date.now() };
    this.keepSoon();
    this.emit();
  }
  /** Keeps a change at once, and the last of many quick ones shortly after. */
  private keepSoon(): void {
    if (this.saving !== undefined) {
      this.unkept = true;
      return;
    }
    this.unkept = false;
    void keepProject(this.project).catch((error: Error) => this.problem?.(error));
    this.saving = setTimeout(() => {
      this.saving = undefined;
      if (this.unkept) this.keepSoon();
    }, 400);
  }
  private unkept = false;
  changeItem(change: Partial<Item> | ((i: Item) => Item), id = this.itemId): void {
    this.change((p) => ({ ...p, items: p.items.map((i) => (i.id !== id ? i : typeof change === 'function' ? change(i) : { ...i, ...change })) }));
  }

  /** An edit of the timeline that can be undone. Small moves of one drag share a `key`, and are undone together. */
  edit(change: (t: Timeline) => Timeline, together?: string, id = this.itemId): void {
    const item = this.project.items.find((i) => i.id === id);
    if (!item) return;
    const next = change(item.timeline);
    if (next === item.timeline) return;
    const h = this.past.get(id) ?? { undo: [], redo: [] };
    if (!together || together !== this.lastKey) h.undo.push(item.timeline);
    this.lastKey = together ?? '';
    if (h.undo.length > UNDO) h.undo.shift();
    h.redo = [];
    this.past.set(id, h);
    this.changeItem({ timeline: next }, id);
    this.needPeaks([...soundsOf(next)]);
    this.replay();
  }
  private lastKey = '';
  /** Ends a drag, so the next one is undone by itself. */
  settle(): void {
    this.lastKey = '';
  }
  get canUndo(): boolean {
    return !!this.past.get(this.itemId)?.undo.length;
  }
  get canRedo(): boolean {
    return !!this.past.get(this.itemId)?.redo.length;
  }
  undo(back = true): void {
    const h = this.past.get(this.itemId);
    const from = back ? h?.undo : h?.redo;
    const to = back ? h?.redo : h?.undo;
    const t = from?.pop();
    if (!t || !to) return;
    to.push(this.timeline);
    this.lastKey = '';
    this.selection = NOTHING;
    this.changeItem({ timeline: t });
    this.needPeaks([...soundsOf(t)]);
    this.replay();
  }

  open(id: string, view?: View): void {
    if (this.recording) return;
    this.player.stop();
    this.itemId = id;
    if (view) this.view = view;
    this.selection = NOTHING;
    this.playhead = 0;
    this.needPeaks([...soundsOf(this.item.timeline)]);
    this.emit();
  }
  show(view: View): void {
    if (this.recording && view !== 'record') return;
    this.view = view;
    this.emit();
  }
  select(selection: Partial<Selection>): void {
    this.selection = { ...this.selection, ...selection };
    this.emit();
  }

  /* --------------------------------------------------------------------- sounds -- */

  peaksOf = (sound: string): Peaks | undefined => this.peaks.get(sound) ?? undefined;
  needPeaks(ids: readonly string[]): void {
    for (const id of ids) if (!this.peaks.has(id)) void this.loadPeaks(id).catch(() => {});
  }
  private async loadPeaks(id: string): Promise<void> {
    this.peaks.set(id, null);
    const bytes = await this.store.get(`${id}.peaks`);
    const p = (bytes ? unpackPeaks(bytes) : null) ?? (await this.makePeaks(id));
    if (p) this.peaks.set(id, p);
    this.emit();
  }
  private async makePeaks(id: string): Promise<Peaks | null> {
    const info = await this.store.info(id);
    if (!info) return null;
    const b = new PeakBuilder();
    for (let at = 0; at < info.frames; at += RATE * 4) b.push(await this.store.read(id, at, Math.min(RATE * 4, info.frames - at)));
    const p = b.finish(info.channels);
    await this.store.put(`${id}.peaks`, packPeaks(p));
    return p;
  }

  /** Gain that brings speech to the level the processing expects. */
  levelGain(sound: string, from = 0, to?: number): number {
    const p = this.peaksOf(sound);
    if (!p) return 0;
    const now = speechLevel(p, from, to ?? p.frames);
    return now <= -75 ? 0 : Math.round(Math.max(-20, Math.min(26, SPEECH_LEVEL - now)) * 10) / 10;
  }

  addSound(id: string, info: SoundInfo): void {
    this.change((p) => ({ ...p, sounds: { ...p.sounds, [id]: info } }));
  }

  /** Writes a sound made here into the store, with its waveform picture. */
  async keepSound(sound: readonly Float32Array[], info: Omit<SoundInfo, 'channels' | 'frames'>): Promise<string> {
    const id = `s-${newId()}`;
    await this.store.create(id, sound.length);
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
    this.addSound(id, { ...info, channels: sound.length, frames: sound[0].length });
    return id;
  }

  /** Brings in a file: with the desktop app straight from the disk, in a browser through its own decoder. */
  async bringIn(file: { name: string; token: string } | File): Promise<string> {
    const name = file.name.replace(/\.[^.]+$/, '');
    if (!(file instanceof File)) {
      const id = `s-${newId()}`;
      const shape = await this.work(
        `Reading ${file.name}`,
        (report, onStop) => {
          onStop(() => void cancelSound(id));
          return importSound(this.project.id, id, file.token, report);
        },
        id,
      );
      this.addSound(id, { name, channels: shape.channels, frames: shape.frames, how: 'imported' });
      await this.loadPeaks(id);
      return id;
    }
    return this.work(`Reading ${file.name}`, async () => {
      const buffer = await audio()
        .decodeAudioData(await file.arrayBuffer())
        .catch(() => {
          throw new Error(`${file.name} is not a sound this browser can read.${isDesktop ? '' : ' The desktop app reads more formats.'}`);
        });
      const sound = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => resample(buffer.getChannelData(c), buffer.sampleRate, RATE));
      return this.keepSound(sound, { name, how: 'imported' });
    });
  }

  /** Puts a sound on a track, or on a new one, at a moment. */
  place(sound: string, at: number, trackId?: string, itemId = this.itemId): void {
    const info = this.project.sounds[sound];
    const line = this.project.items.find((i) => i.id === itemId)?.timeline;
    if (!info || !line) return;
    const kind = info.how === 'imported' && info.channels === 2 ? 'music' : 'voice';
    // A track of its kind that is still empty takes it; otherwise it gets a new one.
    trackId ??= line.tracks.find((t) => t.kind === kind && !t.clips.length)?.id;
    const voice = line.tracks.find((t) => t.id === trackId)?.kind === 'voice';
    const clip: Clip = { id: newId(), sound, at: Math.max(0, at), from: 0, length: info.frames, gain: voice ? this.levelGain(sound) : 0, fadeIn: 0, fadeOut: 0, name: info.name };
    this.edit(
      (t) => {
        if (trackId && t.tracks.some((k) => k.id === trackId)) return addClip(t, trackId, clip);
        const track = newTrack(kind, info.name.slice(0, 40) || 'Track', { armed: false });
        return { ...t, tracks: [...t.tracks, { ...track, clips: [clip] }] };
      },
      undefined,
      itemId,
    );
    this.learnMissing(itemId);
  }

  /** Noise reduction needs a print of the room; tracks that have none get it from their quietest moment. */
  learnMissing(itemId = this.itemId): void {
    for (const k of this.project.items.find((i) => i.id === itemId)?.timeline.tracks ?? [])
      if (k.kind === 'voice' && k.chain.noise.on && !k.profile && k.clips.length) void this.learnRoom(k.id, undefined, itemId).catch(() => {});
  }

  /* ------------------------------------------------------------------- long jobs -- */

  /** Runs something long with a line of progress that can be stopped. */
  async work<T>(what: string, run: (report: (fraction: number) => void, onStop: (stop: () => void) => void) => Promise<T>, id = newId()): Promise<T> {
    const w: Work = { id, what, fraction: null };
    this.works.push(w);
    this.emit();
    let last = 0;
    try {
      return await run(
        (fraction) => {
          w.fraction = fraction;
          const now = performance.now();
          if (now - last > 90) {
            last = now;
            this.emit();
          }
        },
        (stop) => {
          w.stop = stop;
          this.emit();
        },
      );
    } finally {
      this.works.splice(this.works.indexOf(w), 1);
      this.emit();
    }
  }
  private follow<T>(job: Running<T>, onStop: (stop: () => void) => void): Promise<T> {
    onStop(job.stop);
    return job.result;
  }

  /** Changes a recording into a cleaner copy; the clips use it, and the original stays. */
  async clean(sound: string, amount: number): Promise<void> {
    const info = this.project.sounds[sound];
    const source = info?.of && info.did?.startsWith('noise') ? info.of : sound;
    const base = this.project.sounds[source];
    if (!base) return;
    const id = `s-${newId()}`;
    await this.work(`Cleaning ${base.name}`, async (report, onStop) => {
      await this.store.create(id, base.channels);
      const done = await this.follow(
        startClean(this.store, { sound: source, frames: base.frames, channels: base.channels, amount }, (x) => this.store.append(id, x), report),
        onStop,
      );
      await this.store.finish(id);
      await this.store.put(`${id}.peaks`, done.peaks);
      const p = unpackPeaks(done.peaks);
      if (p) this.peaks.set(id, p);
    });
    const words = this.project.transcripts[source];
    this.addSound(id, { ...base, of: source, did: `noise ${Math.round(amount * 100)}` });
    if (words) await this.keepWords(id, words);
    this.swap(sound, id);
  }
  /** Goes back to the recording as it was made. */
  original(sound: string): void {
    const of = this.project.sounds[sound]?.of;
    if (of) this.swap(sound, of);
  }
  private swap(from: string, to: string): void {
    for (const item of this.project.items) {
      if (!soundsOf(item.timeline).has(from)) continue;
      this.edit((t) => ({ ...t, tracks: t.tracks.map((k) => ({ ...k, clips: k.clips.map((c) => (c.sound === from ? { ...c, sound: to } : c)) })) }), undefined, item.id);
    }
  }

  async keepWords(sound: string, words: Transcript): Promise<void> {
    await this.store.put(`${sound}.words`, new TextEncoder().encode(JSON.stringify(words)));
    this.project = { ...this.project, transcripts: { ...this.project.transcripts, [sound]: words } };
    this.emit();
  }

  /* ---------------------------------------------------------------------- mixing -- */

  private duckOf(t: Timeline): Record<string, { at: number; db: number }[]> {
    return Object.fromEntries(t.tracks.filter((k) => k.duck && k.kind !== 'voice').map((k) => [k.id, duckCurve(t, k, this.peaksOf)]));
  }
  private channelsMap(): Record<string, number> {
    return Object.fromEntries(Object.entries(this.project.sounds).map(([id, s]) => [id, s.channels]));
  }
  hashFor(item: Item): string {
    const t = item.timeline;
    return hashOf([this.project.channels, t.tracks.map(({ armed, input, name, ...k }) => ({ ...k, clips: k.clips.map(({ id, name: n, block, ...c }) => c) }))]);
  }
  /** The kept mix of an item, if nothing has changed since it was made. */
  mixed(item: Item): Mixed | null {
    const m = this.mixes[item.id];
    return m && m.hash === this.hashFor(item) ? m : null;
  }
  /** Mixes an item into one sound, or gives the mix made before. */
  async mix(item: Item): Promise<Mixed> {
    const hash = this.hashFor(item);
    const old = this.mixes[item.id];
    if (old && old.hash === hash && (await this.store.info(old.sound))) return old;
    // Ducking needs to know where people speak.
    this.needPeaks([...soundsOf(item.timeline)]);
    for (let i = 0; i < 200 && [...soundsOf(item.timeline)].some((s) => this.peaks.get(s) === null); i++) await new Promise((r) => setTimeout(r, 50));
    const sound = `mix-${newId()}`;
    const channels = this.project.channels;
    const result = await this.work(`Mixing ${item.title}`, async (report, onStop) => {
      await this.store.create(sound, channels);
      const done: MixResult = await this.follow(
        startMix(this.store, { timeline: item.timeline, duck: this.duckOf(item.timeline), sounds: this.channelsMap(), channels }, (x) => this.store.append(sound, x), report),
        onStop,
      );
      await this.store.finish(sound);
      await this.store.put(`${sound}.peaks`, done.peaks);
      return done;
    });
    const p = unpackPeaks(result.peaks);
    if (p) this.peaks.set(sound, p);
    const mixed: Mixed = { hash, sound, frames: result.frames, channels, loudness: result.loudness };
    this.mixes = { ...this.mixes, [item.id]: mixed };
    if (old) await this.store.remove([old.sound]).catch(() => {});
    await this.store.put('mixes.json', new TextEncoder().encode(JSON.stringify(this.mixes)));
    this.emit();
    return mixed;
  }

  /** Where the finished sound of an item begins and ends inside its mix. */
  async layout(item: Item, head = this.project.head, tail = this.project.tail): Promise<{ mix: Mixed; lay: ReturnType<typeof layOut>; peaks: Peaks }> {
    const mix = await this.mix(item);
    let p = this.peaks.get(mix.sound) ?? null;
    if (!p) {
      const bytes = await this.store.get(`${mix.sound}.peaks`);
      p = (bytes ? unpackPeaks(bytes) : null) ?? (await this.makePeaks(mix.sound));
      if (p) this.peaks.set(mix.sound, p);
    }
    if (!p) throw new Error(`The mix of “${item.title}” is missing. Try again.`);
    return { mix, peaks: p, lay: layOut(p, mix.frames, Math.round(head * RATE), Math.round(tail * RATE)) };
  }

  /** The finished sound of an item: mixed, levelled, with its quiet beginning and end, encoded, in pieces. */
  async finish(
    item: Item,
    how: { format: EncodeArgs['format']; bitrate: number; limit?: number; target?: Target | null; part?: { from: number; to: number }; what?: string },
    piece: (bytes: Uint8Array) => Promise<void> | void,
  ): Promise<MasterResult & { shift: number }> {
    const { mix: m, lay } = await this.layout(item);
    const cut = how.part ? { ...lay, from: how.part.from, to: Math.min(m.frames, how.part.to), padStart: 0, padEnd: 0 } : lay;
    const args: EncodeArgs = {
      mix: m.sound,
      frames: m.frames,
      channels: m.channels,
      loudness: m.loudness,
      target: how.target === undefined ? targetOf(this.project.target) : how.target,
      ...cut,
      limit: how.limit,
      format: how.format,
      bitrate: how.bitrate,
    };
    const done = await this.work(how.what ?? `Finishing ${item.title}`, (report, onStop) => this.follow(startMaster(this.store, args, piece, report), onStop));
    // A moment of the timeline is this much later in the finished file.
    return { ...done, shift: cut.padStart - cut.from };
  }

  /* --------------------------------------------------------------------- playing -- */

  private options(until?: number) {
    const m = this.mixed(this.item);
    const target = targetOf(this.project.target);
    // Heard at its finished level once it is known; a safe guess until then.
    const gain = m && target ? target.level - (target.measure === 'rms' ? m.loudness.rms : m.loudness.integrated) : 0;
    return {
      duck: this.duckOf(this.timeline),
      sounds: this.channelsMap(),
      gain: Math.max(-12, Math.min(18, gain)),
      ceiling: target?.ceiling ?? -0.5,
      bypass: this.bypass,
      loop: this.loop && this.selection.range ? this.selection.range : null,
      until,
    };
  }
  get position(): number {
    return this.player.playing ? this.player.position : this.playhead;
  }
  play(from = this.playhead, until?: number): void {
    const end = duration(this.timeline);
    if (!end || this.recording) return;
    const start = from >= end - 100 ? 0 : from;
    this.player.play(this.timeline, start, this.options(until ?? end));
    this.playhead = start;
    this.emit();
  }
  /** Plays a stretch by itself, with a moment before it. */
  playRange(from: number, to: number, lead = 0.4): void {
    this.play(Math.max(0, from - frames(lead)), to + frames(0.25));
  }
  pause(): void {
    if (!this.player.playing) return;
    this.playhead = this.player.stop();
    this.emit();
  }
  toggle(): void {
    if (this.player.playing) this.pause();
    else this.play();
  }
  seek(frame: number): void {
    const to = Math.max(0, Math.round(frame));
    if (this.player.playing) this.play(to);
    else {
      this.playhead = to;
      this.emit();
    }
  }
  /** After an edit, what is playing goes on with the new sound. */
  private replay(): void {
    if (this.player.playing && !this.recording) this.play(this.player.position);
  }

  /* ------------------------------------------------------------------- recording -- */

  armed(): Track[] {
    const voices = this.timeline.tracks.filter((t) => t.kind === 'voice');
    const armed = voices.filter((t) => t.armed);
    return armed.length ? armed : voices.slice(0, 1);
  }
  private choice(t: Track): MicChoice {
    return t.input ?? { device: '', label: '', channel: 0 };
  }

  /** Opens the microphones of the armed tracks, to show their levels before recording. */
  async listen(): Promise<void> {
    const wanted = new Map(this.armed().map((t) => [t.id, this.choice(t)]));
    for (const [id, input] of this.inputs) {
      const w = wanted.get(id);
      if (!w || w.device !== input.choice.device || w.channel !== input.choice.channel) {
        input.close();
        this.inputs.delete(id);
      }
    }
    for (const [id, choice] of wanted) {
      if (this.inputs.has(id)) continue;
      const input = await Input.open(choice);
      input.onLost(() => {
        input.close();
        if (this.inputs.get(id) === input) this.inputs.delete(id);
        if (this.recording) void this.stopRecording().finally(() => this.problem?.(new Error('The microphone was unplugged. What was recorded until then is kept.')));
        this.emit();
      });
      this.inputs.set(id, input);
    }
    this.emit();
  }
  closeInputs(): void {
    for (const i of this.inputs.values()) i.close();
    this.inputs.clear();
    this.emit();
  }

  /** Where a new take goes: into the selection, over the rest of the clip under the playhead, or at the playhead. */
  target(): { at: number; until: number | null } {
    const range = this.selection.range;
    if (range && range.to > range.from) return { at: range.from, until: range.to };
    const [track] = this.armed();
    const under = track?.clips.find((c) => this.playhead > c.at + 200 && this.playhead < clipEnd(c) - 200);
    return { at: this.playhead, until: under && this.armed().length === 1 ? this.endOfTake(track, under) : null };
  }
  /** Clips cut from one take that follow each other without a gap count as one. */
  private endOfTake(track: Track, clip: Clip): number {
    let last = clip;
    for (const c of [...track.clips].sort((a, b) => a.at - b.at)) if (c.at === clipEnd(last) && c.sound === last.sound && c.from === last.from + last.length && !c.block) last = c;
    return clipEnd(last);
  }

  /** Starts a take; `place` says where it goes when the script knows better than the playhead. */
  async record(firstBlock?: string, place?: { at: number; until: number | null }): Promise<void> {
    if (this.recording) return;
    this.player.stop();
    await this.listen();
    const ctx = audio();
    const { at, until } = place ?? this.target();
    const takes = this.armed().map((t) => {
      const input = this.inputs.get(t.id) as Input;
      input.resetClip();
      const writer = new TakeWriter(this.store, t.id, `s-${newId()}`, input);
      writer.onError = (error) => {
        void this.stopRecording();
        this.problem?.(error);
      };
      return { writer, input, track: t.id, late: this.inDelay(input) };
    });
    this.change((p) => ({ ...p, recording: takes.map((t) => ({ sound: t.writer.sound, item: this.itemId, track: t.track, at, channels: t.input.choice.channel === 2 ? 2 : 1 })) }));
    // The take begins when the end of the pre-roll has been heard.
    let cut = ctx.currentTime;
    const lead = Math.min(at, frames(this.preroll));
    const hears = this.timeline.tracks.some((k) => !k.mute && k.clips.some((c) => c.at < at && clipEnd(c) > at - lead));
    const late = this.outDelay();
    const over = this.overdub && this.timeline.tracks.some((k) => !takes.some((t) => t.track === k.id) && k.clips.some((c) => clipEnd(c) > at));
    if ((lead > 0 && hears) || over) {
      const ids = new Set(takes.map((t) => t.track));
      // What the take replaces is not played while it is being replaced.
      const heard = {
        ...this.timeline,
        tracks: this.timeline.tracks.map((k) => (ids.has(k.id) ? (removeRange({ tracks: [k], markers: [] }, at, Number.MAX_SAFE_INTEGER, false).tracks[0] as Track) : k)),
      };
      const from = hears ? at - lead : at;
      const end = over ? duration(heard) : at;
      this.player.play(heard, from, { ...this.options(end), loop: null, until: end });
      const begun = await this.started(ctx);
      cut = begun + (at - from) / RATE + late;
    }
    this.recording = { takes, at, cut, until, marks: firstBlock ? [{ block: firstBlock, time: cut }] : [], begun: ctx.currentTime };
    this.emit();
  }
  /** When the player's first sample is heard, on the sound clock. */
  private async started(ctx: AudioContext): Promise<number> {
    const from = this.player.position;
    for (let i = 0; i < 400 && this.player.playing; i++) {
      const now = this.player.position;
      if (now > from) return ctx.currentTime - (now - from) / RATE;
      await new Promise((r) => setTimeout(r, 10));
    }
    return ctx.currentTime;
  }
  /** Seconds recorded so far, or below zero during the pre-roll. */
  get recorded(): number {
    return this.recording ? audio().currentTime - this.recording.cut : 0;
  }
  /** The reader goes on to another paragraph. */
  mark(block: string): void {
    if (!this.recording) return;
    this.recording.marks.push({ block, time: audio().currentTime });
    this.emit();
  }

  /** Ends the take and puts it in its place. Gives the clips it became. */
  async stopRecording(keep = true): Promise<Clip[]> {
    const r = this.recording;
    if (!r) return [];
    this.player.stop();
    const takes: (Take & { late: number })[] = [];
    for (const t of r.takes) takes.push({ ...(await t.writer.stop()), late: t.late });
    this.recording = null;
    const made: Clip[] = [];
    if (!keep) {
      await this.store.remove(takes.map((t) => t.sound));
      this.change((p) => ({ ...p, recording: [] }));
      return [];
    }
    const sounds: Record<string, SoundInfo> = {};
    let next = this.timeline;
    const several = takes.length > 1;
    for (const t of takes) {
      const p = unpackPeaks(t.peaks);
      if (p) this.peaks.set(t.sound, p);
      const begun = Math.max(0, Math.round((r.cut + t.late - t.startedAt) * RATE));
      const from = t.place(begun);
      // The last moment holds the click of the key or mouse.
      const length = t.frames - from - frames(0.12);
      if (length < frames(0.15)) continue;
      const track = next.tracks.find((k) => k.id === t.track);
      sounds[t.sound] = {
        name: `Take ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${several && track ? `, ${track.name}` : ''}`,
        channels: t.channels,
        frames: t.frames,
        how: 'recorded',
      };
      const clip: Clip = { id: newId(), sound: t.sound, at: r.at, from, length, gain: this.levelGain(t.sound, from, from + length), fadeIn: 0, fadeOut: 0 };
      next = r.until !== null && !several ? replaceRange(next, t.track, r.at, r.until, clip) : addClip(next, t.track, clip, true);
      // One clip for each paragraph read.
      const marks = r.marks.map((m) => ({ block: m.block, at: r.at + t.place(begun + Math.max(0, Math.round((m.time - r.cut) * RATE))) - from })).filter((m) => m.at < r.at + length - 400);
      const parts = marks.length
        ? marks.map((m, i) => {
            const a = i === 0 ? r.at : m.at;
            const b = marks[i + 1]?.at ?? r.at + length;
            return { ...clip, id: newId(), at: a, from: from + a - r.at, length: b - a, block: m.block };
          })
        : [clip];
      const pieces = parts.filter((c) => c.length > 0);
      if (marks.length) next = { ...next, tracks: next.tracks.map((k) => (k.id !== t.track ? k : { ...k, clips: k.clips.flatMap((c) => (c.id === clip.id ? pieces : [c])) })) };
      made.push(...pieces);
    }
    this.change((p) => ({ ...p, recording: [], sounds: { ...p.sounds, ...sounds } }));
    if (made.length) {
      const result = next;
      this.edit(() => result);
      this.learnMissing();
      this.playhead = Math.max(...made.map(clipEnd));
      this.selection = NOTHING;
    } else await this.store.remove(takes.map((t) => t.sound));
    this.emit();
    return made;
  }

  /** Older clips of paragraphs that were just read again are taken out, and what follows moves up. */
  retire(made: readonly Clip[]): void {
    const fresh = new Set(made.map((c) => c.id));
    const blocks = new Set(made.map((c) => c.block).filter(Boolean));
    if (!blocks.size) return;
    const old = this.timeline.tracks.flatMap((k) => k.clips.filter((c) => c.block && blocks.has(c.block) && !fresh.has(c.id)));
    if (!old.length) return;
    this.edit((t) => [...old].sort((a, b) => b.at - a.at).reduce((x, c) => removeRange(x, c.at, clipEnd(c), true), t));
  }

  /** Learns what the room sounds like from the quietest moment of a track, or from a marked stretch. */
  async learnRoom(trackId: string, range?: { from: number; to: number }, itemId = this.itemId): Promise<boolean> {
    const track = this.project.items.find((i) => i.id === itemId)?.timeline.tracks.find((k) => k.id === trackId);
    if (!track) return false;
    const clips = [...track.clips].sort((a, b) => b.length - a.length);
    for (const c of clips.slice(0, 6)) {
      let from = 0;
      let to = 0;
      if (range) {
        from = c.from + Math.max(0, range.from - c.at);
        to = c.from + Math.min(c.length, range.to - c.at);
      } else {
        const p = this.peaksOf(c.sound);
        const q = p ? quietest(p, p.frames) : null;
        if (q) ({ from, to } = q);
      }
      if (to - from < 4096) continue;
      const sound = await this.store.read(c.sound, from, Math.min(to - from, RATE * 10));
      const profile = spectrumOf(sound).map((v) => Math.round((v + c.gain) * 10) / 10);
      this.edit((t) => updateTrack(t, trackId, { profile }), undefined, itemId);
      return true;
    }
    return false;
  }

  /** Seconds between playing a sound and hearing it through a microphone, measured once for each of them. */
  delays: Record<string, number> = {};
  private outDelay(): number {
    const ctx = audio();
    return (ctx.outputLatency || ctx.baseLatency || 0) + 0.005;
  }
  private inDelay(input: Input): number {
    const both = this.delays[input.label];
    return both === undefined ? input.latency : both - this.outDelay();
  }
  /** Plays a short rising tone three times and finds it in what the microphone hears. */
  async measureDelay(): Promise<number> {
    await this.listen();
    const input = this.inputs.get(this.armed()[0]?.id ?? '');
    if (!input) throw new Error('Turn on the microphone first.');
    const ctx = audio();
    const n = Math.round(RATE * 0.12);
    const tone = Float32Array.from({ length: n }, (_, i) => {
      const t = i / RATE;
      return Math.sin(2 * Math.PI * (400 * t + ((4200 - 400) / 0.24) * t * t)) * Math.sin((Math.PI * i) / n) ** 2 * 0.5;
    });
    const buffer = ctx.createBuffer(1, n, RATE);
    buffer.copyToChannel(tone, 0);
    const parts: Float32Array[] = [];
    let begun = -1;
    input.onSound = ([x], at) => {
      if (begun < 0) begun = at;
      parts.push(x);
    };
    const starts = [0, 1, 2].map((k) => ctx.currentTime + 0.4 + k * 0.8);
    for (const at of starts) {
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(ctx.destination);
      node.start(at);
    }
    await this.work('Measuring the delay', async (report) => {
      for (let i = 0; i <= 28; i++) {
        report(i / 28);
        await new Promise((r) => setTimeout(r, 100));
      }
    });
    input.onSound = null;
    const heard = new Float32Array(parts.reduce((m, x) => m + x.length, 0));
    let at = 0;
    for (const x of parts) {
      heard.set(x, at);
      at += x.length;
    }
    const found = starts
      .map((start) => {
        const from = Math.max(0, Math.round((start - begun) * RATE));
        const { shift, score } = bestShift(heard.slice(from, from + Math.round(RATE * 0.7)), tone);
        return score > 0.15 && shift >= 0 ? shift / RATE : -1;
      })
      .sort((a, b) => a - b);
    // Two that agree are enough.
    const pair = found[1] >= 0 && found[2] - found[1] < 0.006 ? found[1] : found[0] >= 0 && found[1] - found[0] < 0.006 ? found[0] : -1;
    if (pair < 0) throw new Error('The tone was not heard. Turn the speakers up, or hold the headphones to the microphone, and try again.');
    this.delays = { ...this.delays, [input.label]: pair };
    await saveDocument(DELAYS, this.delays);
    this.emit();
    return pair;
  }

  /** Listens to the microphones for a few seconds while nobody speaks. Gives the level of the room in dB. */
  async captureRoom(secs = 5): Promise<number> {
    const { itemId } = this;
    await this.listen();
    const heard = new Map<string, Float32Array[][]>();
    for (const [id, input] of this.inputs) {
      const parts: Float32Array[][] = [];
      heard.set(id, parts);
      input.onSound = (x) => void parts.push(x);
    }
    await this.work('Listening to the room', async (report) => {
      for (let i = 0; i <= secs * 10; i++) {
        report(i / (secs * 10));
        await new Promise((r) => setTimeout(r, 100));
      }
    });
    let level = -120;
    for (const [id, parts] of heard) {
      const input = this.inputs.get(id);
      if (input) input.onSound = null;
      if (!parts.length) continue;
      const sound = parts[0].map((_, c) => {
        const out = new Float32Array(parts.reduce((n, x) => n + x[c].length, 0));
        let at = 0;
        for (const x of parts) {
          out.set(x[c], at);
          at += x[c].length;
        }
        return out;
      });
      const meter = new LoudnessMeter(RATE, sound.length);
      meter.push(sound);
      const got = meter.result();
      level = Math.max(level, got.noiseFloor);
      // The print is taken at the level the voice will have in the processing.
      const track = this.project.items.find((i) => i.id === itemId)?.timeline.tracks.find((k) => k.id === id);
      const gain = track?.clips.length ? track.clips[track.clips.length - 1].gain : 0;
      const profile = spectrumOf(sound).map((v) => Math.round((v + gain) * 10) / 10);
      this.edit((t) => updateTrack(t, id, { profile }), undefined, itemId);
    }
    return level;
  }

  /** Takes that a crash or a closed window left behind, put back where they were being recorded. */
  async recover(): Promise<number> {
    let n = 0;
    for (const r of this.project.recording) {
      const shape = await this.store.finish(r.sound).catch(() => null);
      if (!shape || shape.frames < frames(0.5) || !this.project.items.some((i) => i.id === r.item)) {
        await this.store.remove([r.sound]).catch(() => {});
        continue;
      }
      this.addSound(r.sound, { name: 'Recovered take', channels: shape.channels, frames: shape.frames, how: 'recorded' });
      const p = await this.makePeaks(r.sound);
      if (p) this.peaks.set(r.sound, p);
      this.edit(
        (t) => {
          const track = t.tracks.find((k) => k.id === r.track) ?? t.tracks[0];
          return addClip(insertTime(t, r.at, shape.frames, true), track.id, {
            id: newId(),
            sound: r.sound,
            at: r.at,
            from: 0,
            length: shape.frames,
            gain: this.levelGain(r.sound),
            fadeIn: 0,
            fadeOut: 0,
            name: 'Recovered take',
          });
        },
        undefined,
        r.item,
      );
      n++;
    }
    this.change((p) => ({ ...p, recording: [] }));
    return n;
  }

  /** Recordings that no clip, pad or original uses any more. */
  async unused(): Promise<{ ids: string[]; bytes: number }> {
    const used = new Set<string>(this.project.pads.map((p) => p.sound));
    for (const i of this.project.items) for (const s of soundsOf(i.timeline)) used.add(s);
    for (const h of this.past.values()) for (const t of [...h.undo, ...h.redo]) for (const s of soundsOf(t)) used.add(s);
    for (const s of [...used]) {
      const of = this.project.sounds[s]?.of;
      if (of) used.add(of);
    }
    for (const m of Object.values(this.mixes)) used.add(m.sound);
    const list = (await this.store.list()).filter((k) => !used.has(k.id));
    return { ids: list.map((l) => l.id), bytes: list.reduce((n, l) => n + l.bytes, 0) };
  }
  async removeSounds(ids: readonly string[]): Promise<void> {
    await this.store.remove(ids);
    this.change((p) => ({ ...p, sounds: Object.fromEntries(Object.entries(p.sounds).filter(([id]) => !ids.includes(id))) }));
  }
}

export const StudioContext = createContext<Studio | null>(null);
/** The studio, drawn again whenever it changes. */
export function useStudio(): Studio {
  const studio = useContext(StudioContext);
  if (!studio) throw new Error('No project is open.');
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => studio.subscribe(() => again(0)), [studio]);
  return studio;
}
