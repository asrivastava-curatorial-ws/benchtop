/** Video Studio's project at work: its files, what is chosen, its history, the picture that is shown and what is heard. */
import { audio } from '../../lib/audio/engine';
import { PeakBuilder, type Peaks, packPeaks, unpackPeaks } from '../../lib/audio/peaks';
import { resample } from '../../lib/audio/resample';
import type { SoundStore } from '../../lib/audio/store';
import { type Project as AudioProject, newProject as audioProject, RATE } from '../../lib/audio-studio/model';
import { Player } from '../../lib/audio-studio/player';
import { Stopped, startChange } from '../../lib/audio-studio/render';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { type Cube, tableOf } from '../../lib/video-studio/grade';
import {
  type Clip,
  type Cut,
  changeClip,
  changeTrack,
  closeGap,
  cutOut,
  endOf,
  findClip,
  fpsOf,
  type Grade,
  insert,
  lengthOf,
  type Media,
  newClip,
  newId,
  newProject,
  newTrack,
  type Project,
  place,
  RATES,
  removeAndClose,
  removeClips,
  splitAll,
  type TitleLook,
  type Track,
} from '../../lib/video-studio/model';
import { type Scene, sceneAt, type Tools } from '../../lib/video-studio/scene';
import { audioOf, type Changed, changedKey, partFor } from '../../lib/video-studio/sound';
import { BrowserStage, type Stage } from '../../lib/video-studio/stage';
import { drawTitle, type Extra } from '../../lib/video-studio/titles';
import { isDesktop } from '../../platform';
import { type PickedFile, stageFile } from '../../platform/ai';
import { addFilms, dropFilms, type FilmFile, filmFrame, filmThumb, filmToken, forgetThings, lightCopy, openFilms, putStill, putTable, restFilms, stopFilm } from '../../platform/film';
import { cancelSound, importSound, soundsFor } from '../../platform/sounds';
import { notify } from '../../ui/toast';

export { Stopped };
export interface SoundInfo {
  name: string;
  channels: number;
  frames: number;
}
interface Kept {
  v: 1;
  project: Project;
  sounds: Record<string, SoundInfo>;
  changed: Record<string, Changed>;
}
export interface Listed {
  id: string;
  name: string;
  changed: number;
  seconds: number;
}
export interface Work {
  id: string;
  text: string;
  part: number;
  stop: () => void;
}
export type Tool = 'select' | 'blade' | 'slip' | 'slide';
/** A project as it was, and what was chosen then. */
interface Step {
  project: Project;
  name: string;
  chosen: ReadonlySet<string>;
}
const LIST = 'video-studio:projects';
const keyOf = (id: string) => `video-studio:project:${id}`;
export const listProjects = async (): Promise<Listed[]> => ((await loadDocument<Listed[]>(LIST)) ?? []).filter((x) => typeof x?.id === 'string').sort((a, b) => b.changed - a.changed);

/** A short name for anything that can be written down. */
function hash(value: unknown): string {
  const text = JSON.stringify(value);
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const desktopStage: Stage = {
  full: true,
  frame: filmFrame,
  still: putStill,
  table: putTable,
  forget: forgetThings,
  rest: restFilms,
  thumb: filmThumb,
};

/** Things that are drawn or worked out here once and then only named. */
class Shelf implements Tools {
  private readonly titles = new Map<string, { id: string; w: number; h: number }>();
  private readonly known = new Set<string>();
  private readonly waiting = new Set<Promise<void>>();
  cubes = new Map<string, Cube>();
  constructor(
    private readonly stage: Stage,
    private readonly done: () => void,
  ) {}
  private send(id: string, work: () => Promise<void>): void {
    this.known.add(id);
    const p = work()
      .catch(() => {
        this.known.delete(id);
      })
      .then(() => {
        this.waiting.delete(p);
        this.done();
      });
    this.waiting.add(p);
  }
  /** Until everything that was asked for has arrived. */
  async ready(): Promise<void> {
    while (this.waiting.size) await Promise.all(this.waiting);
  }
  table(g: Grade): string {
    const id = `t-${hash([g, g.table ? this.cubes.has(g.table) : 0])}`;
    if (!this.known.has(id))
      this.send(id, async () => {
        const t = tableOf(g, this.cubes.get(g.table) ?? null);
        await this.stage.table(id, t.size, t.data);
      });
    return id;
  }
  title(text: string, look: TitleLook, w: number, h: number, extra: Extra = {}): { id: string; w: number; h: number } {
    const id = `s-${hash([text, look, w, h, extra])}`;
    const held = this.titles.get(id);
    if (held) {
      // The ones used last are kept.
      this.titles.delete(id);
      this.titles.set(id, held);
      return held;
    }
    const d = drawTitle(text, look, w, h, extra);
    const made = { id, w: d.w, h: d.h };
    this.titles.set(id, made);
    this.send(id, () => this.stage.still(id, d.w, d.h, d.data));
    if (this.titles.size > 500) {
      const old = [...this.titles.keys()].slice(0, 100);
      for (const k of old) {
        this.titles.delete(k);
        this.known.delete(k);
      }
      void this.stage.forget(old);
    }
    return made;
  }
  gradient(a: string, b: string, angle: number, w: number, h: number): string {
    const s = Math.min(1, 1024 / Math.max(w, h));
    const [gw, gh] = [Math.max(2, Math.round(w * s)), Math.max(2, Math.round(h * s))];
    const id = `g-${hash([a, b, angle, gw, gh])}`;
    if (this.known.has(id)) return id;
    const c = document.createElement('canvas');
    c.width = gw;
    c.height = gh;
    const g = c.getContext('2d');
    if (!g) return id;
    const t = (angle * Math.PI) / 180;
    const far = (Math.abs(Math.sin(t)) * gw + Math.abs(Math.cos(t)) * gh) / 2;
    const [dx, dy] = [Math.sin(t) * far, -Math.cos(t) * far];
    const fill = g.createLinearGradient(gw / 2 - dx, gh / 2 - dy, gw / 2 + dx, gh / 2 + dy);
    fill.addColorStop(0, a);
    fill.addColorStop(1, b);
    g.fillStyle = fill;
    g.fillRect(0, 0, gw, gh);
    this.send(id, () => this.stage.still(id, gw, gh, g.getImageData(0, 0, gw, gh).data));
    return id;
  }
  /** Fonts have arrived, or a table was read: everything is drawn anew. */
  renew(): void {
    void this.stage.forget([...this.titles.keys()]);
    for (const k of this.titles.keys()) this.known.delete(k);
    this.titles.clear();
    this.done();
  }
}

/** A small picture of a film, for the time line and the list. */
class Thumbs {
  private readonly made = new Map<string, ImageBitmap | null>();
  private queue: { key: string; id: string; at: number }[] = [];
  private busy = 0;
  constructor(
    private readonly stage: Stage,
    private readonly done: () => void,
  ) {}
  /** The nearest one that is there; asks for the right one. */
  get(id: string, seconds: number, every: number): ImageBitmap | null {
    const at = Math.max(0, Math.round(seconds / every) * every);
    const key = `${id}:${at.toFixed(2)}`;
    const got = this.made.get(key);
    if (got !== undefined) return got;
    if (!this.queue.some((q) => q.key === key)) {
      this.queue.push({ key, id, at });
      // What was asked for long ago has scrolled away.
      if (this.queue.length > 60) this.queue.splice(0, this.queue.length - 60);
      void this.run();
    }
    return null;
  }
  private async run(): Promise<void> {
    if (this.busy >= 1) return;
    this.busy++;
    try {
      while (this.queue.length) {
        const q = this.queue.pop();
        if (!q || this.made.has(q.key)) continue;
        const b = await this.stage.thumb(q.id, q.at, 96).catch(() => null);
        this.made.set(q.key, b && (await createImageBitmap(b).catch(() => null)));
        if (this.made.size > 1500) this.made.delete(this.made.keys().next().value as string);
        this.done();
      }
    } finally {
      this.busy--;
    }
  }
  forget(id: string): void {
    for (const k of [...this.made.keys()]) if (k.startsWith(`${id}:`)) this.made.delete(k);
  }
}

export class Desk {
  project: Project;
  sounds: Record<string, SoundInfo>;
  changed: Record<string, Changed>;
  /** How the files are now. */
  files: Record<string, { missing: boolean; light: boolean; folder: string }> = {};
  readonly store: SoundStore;
  readonly player: Player;
  readonly stage: Stage;
  readonly shelf: Shelf;
  readonly thumbs: Thumbs;
  readonly peaks = new Map<string, Peaks>();

  chosen = new Set<string>();
  /** A transition that is chosen. */
  cut = '';
  track = '';
  range: { from: number; to: number } | null = null;
  tool: Tool = 'select';
  /** What follows moves along. */
  ripple = false;
  snap = true;
  /** Pixels for a second, and the frame at the left edge. */
  zoom = 40;
  left = 0;
  works: Work[] = [];
  clipboard: { clips: { row: number; kind: Track['kind']; clip: Clip }[] } | null = null;
  /** Half, or less, of the size when it is hard to keep up. */
  quality = 1;
  /** Frames a second that were shown lately. */
  pace = 0;

  /** The size of the viewer in pixels, and who is told about a new picture. */
  view = { width: 640, height: 360 };
  onPicture: (data: Uint8ClampedArray, width: number, height: number) => void = () => {};
  /** The last picture, for the scopes and for picking a colour. */
  picture: { data: Uint8ClampedArray; width: number; height: number; frame: number } | null = null;
  trouble = '';

  private past: Step[] = [];
  private future: Step[] = [];
  private lastKey = '';
  private readonly listeners = new Set<() => void>();
  private readonly painters = new Set<() => void>();
  private timer = 0;
  private notice = 0;
  private closed = false;
  private heard: AudioProject;
  private dirty = true;
  private busy = false;
  private late = 0.05;
  private changing = false;

  constructor(kept: Kept) {
    this.project = kept.project;
    this.sounds = kept.sounds;
    this.changed = kept.changed ?? {};
    this.store = soundsFor(`video-${kept.project.id}`);
    this.stage = isDesktop ? desktopStage : new BrowserStage(async (id) => (await loadDocument<File>(`video-studio:file:${id}`)) ?? null);
    this.shelf = new Shelf(this.stage, () => this.refresh());
    this.thumbs = new Thumbs(this.stage, () => {
      for (const f of this.painters) f();
    });
    this.heard = audioProject('');
    this.player = new Player(this.store, this.heard, (id) => this.sounds[id] ?? null);
    this.player.onChange = () => {
      if (this.player.playing) this.loop();
      this.tell();
    };
    this.track = kept.project.tracks.find((t) => t.kind === 'picture' && t.name === 'Film')?.id ?? kept.project.tracks[0]?.id ?? '';
    this.hear();
    void this.openFiles();
  }
  static async open(id: string): Promise<Desk | null> {
    const kept = await loadDocument<Kept>(keyOf(id));
    return kept?.v === 1 && kept.project?.v === 1 ? new Desk(kept) : null;
  }
  static fresh(name: string, more: Partial<Project> = {}): Desk {
    const d = new Desk({ v: 1, project: newProject(name, more), sounds: {}, changed: {} });
    d.keepSoon();
    return d;
  }
  static async remove(id: string): Promise<void> {
    await soundsFor(`video-${id}`)
      .forget()
      .catch(() => {});
    const gone = await loadDocument<Kept>(keyOf(id));
    const left = (await listProjects()).filter((x) => x.id !== id);
    await saveDocument(keyOf(id), null);
    await saveDocument(LIST, left);
    // Copies that were kept for this project alone go with it.
    const others = await Promise.all(left.map((x) => loadDocument<Kept>(keyOf(x.id))));
    const used = new Set(others.flatMap((k) => Object.keys(k?.project?.media ?? {})));
    const files = Object.keys(gone?.project?.media ?? {}).filter((m) => !used.has(m));
    if (isDesktop) await dropFilms(files);
    else for (const m of files) await saveDocument(`video-studio:file:${m}`, null);
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.player.stop();
    this.player.close();
    for (const w of this.works) w.stop();
    clearTimeout(this.timer);
    await this.keep();
    await this.stage.rest().catch(() => {});
    this.listeners.clear();
    this.painters.clear();
  }
  listen(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  /** Told when only small pictures have arrived. */
  paint(f: () => void): () => void {
    this.painters.add(f);
    return () => this.painters.delete(f);
  }
  tell(): void {
    if (this.notice) return;
    this.notice = 1;
    queueMicrotask(() => {
      this.notice = 0;
      for (const f of this.listeners) f();
    });
  }
  keepSoon(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.keep(), 700);
  }
  async keep(): Promise<void> {
    await saveDocument(keyOf(this.project.id), { v: 1, project: this.project, sounds: this.sounds, changed: this.changed } satisfies Kept);
    const list = await listProjects();
    const own: Listed = { id: this.project.id, name: this.project.name, changed: Date.now(), seconds: lengthOf(this.project) / this.fps };
    await saveDocument(LIST, [own, ...list.filter((x) => x.id !== own.id)]);
  }
  get fps(): number {
    return fpsOf(this.project);
  }

  /* -------------------------------------------------------------------- history -- */

  /** Changes the project as one step; steps with the same `key` in a row are one. */
  edit(name: string, change: (p: Project) => Project, key = ''): void {
    const next = change(this.project);
    if (next === this.project) return;
    if (!key || key !== this.lastKey) {
      this.past.push({ project: this.project, name, chosen: this.chosen });
      if (this.past.length > 300) this.past.shift();
    }
    this.lastKey = key;
    this.future = [];
    this.take(next);
  }
  private take(p: Project): void {
    this.project = p;
    if (!p.tracks.some((t) => t.id === this.track)) this.track = p.tracks[0]?.id ?? '';
    const ids = new Set(p.tracks.flatMap((t) => t.clips.map((c) => c.id)));
    if ([...this.chosen].some((c) => !ids.has(c))) this.chosen = new Set([...this.chosen].filter((c) => ids.has(c)));
    if (this.cut && !p.tracks.some((t) => t.cuts.some((c) => c.id === this.cut))) this.cut = '';
    this.hear();
    this.keepSoon();
    this.refresh();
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
    this.future.push({ project: this.project, name: s.name, chosen: this.chosen });
    this.lastKey = '';
    this.chosen = new Set(s.chosen);
    this.take(s.project);
  }
  redo(): void {
    const s = this.future.pop();
    if (!s) return;
    this.past.push({ project: this.project, name: s.name, chosen: this.chosen });
    this.lastKey = '';
    this.chosen = new Set(s.chosen);
    this.take(s.project);
  }

  /* ----------------------------------------------------------------- the picture -- */

  /** The frame under the line. */
  get frame(): number {
    return Math.max(0, Math.floor((this.player.at / RATE) * this.fps + 0.02));
  }
  goTo(frame: number): void {
    // A sample past the frame's start, so that rounding never shows the one before.
    this.player.at = Math.ceil((Math.max(0, Math.round(frame)) / this.fps) * RATE);
    this.refresh();
    this.tell();
  }
  /** Size of the preview: as large as it is seen, not larger than the film. */
  previewSize(): [number, number] {
    const p = this.project;
    const s = Math.min(1, this.view.width / p.width, this.view.height / p.height, 1280 / Math.max(p.width, p.height)) * this.quality;
    const even = (n: number) => Math.max(16, Math.round((n * s) / 2) * 2);
    return [even(p.width), even(p.height)];
  }
  sceneAt(frame: number, w: number, h: number, clear = false): Scene {
    return sceneAt(this.project, frame, w, h, this.shelf, clear);
  }
  refresh(): void {
    this.dirty = true;
    void this.pump();
  }
  /** One picture after another, always the newest that is wanted. */
  private async pump(): Promise<void> {
    if (this.busy || this.closed) return;
    this.busy = true;
    try {
      while (this.dirty && !this.closed) {
        this.dirty = false;
        const [w, h] = this.previewSize();
        const last = Math.max(0, lengthOf(this.project) - 1);
        const ahead = this.player.playing ? Math.round(this.late * this.fps) : 0;
        const f = this.player.playing ? Math.min(last, this.frame + ahead) : this.frame;
        const begun = performance.now();
        try {
          const data = await this.stage.frame(this.sceneAt(f, w, h), f);
          this.late = this.late * 0.8 + Math.min(0.5, (performance.now() - begun) / 1000) * 0.2;
          if (this.closed) return;
          this.picture = { data, width: w, height: h, frame: f };
          this.trouble = '';
          this.onPicture(data, w, h);
        } catch (e) {
          const text = (e as Error)?.message ?? String(e);
          if (text !== this.trouble) {
            this.trouble = text;
            this.tell();
          }
        }
      }
    } finally {
      this.busy = false;
    }
  }
  private looping = false;
  private loop(): void {
    if (this.looping) return;
    this.looping = true;
    let shown = 0;
    let since = performance.now();
    let last = -1;
    const step = () => {
      if (!this.player.playing || this.closed) {
        this.looping = false;
        this.pace = 0;
        this.refresh();
        return;
      }
      const f = this.frame;
      if (f !== last && !this.busy) {
        last = f;
        shown++;
        this.refresh();
      }
      const now = performance.now();
      if (now - since > 1000) {
        this.pace = Math.round((shown * 1000) / (now - since));
        shown = 0;
        since = now;
      }
      requestAnimationFrame(step);
    };
    step();
  }
  async toggle(): Promise<void> {
    if (this.player.playing) this.player.stop(false);
    else {
      const end = Math.ceil((lengthOf(this.project) / this.fps) * RATE);
      const from = this.player.at >= end - 10 ? 0 : this.player.at;
      if (end > 0) await this.player.play(from, end);
    }
    this.tell();
  }

  /* ------------------------------------------------------------------ the sound -- */

  /** Tells the player what is to be heard now. */
  private hear(): void {
    const next = audioOf(this.project, (k) => this.changed[k]);
    if (JSON.stringify(next) !== JSON.stringify(this.heard)) {
      this.heard = next;
      this.player.use(next);
    }
    void this.makeChanged();
  }
  get audio(): AudioProject {
    return audioOf(this.project, (k) => this.changed[k]);
  }
  /** Sounds at another speed are made once, in the background. */
  private async makeChanged(): Promise<void> {
    if (this.changing) return;
    this.changing = true;
    try {
      for (;;) {
        const c = this.project.tracks
          .flatMap((t) => t.clips)
          .find((x) => (x.kind === 'film' || x.kind === 'sound') && !x.mute && changedKey(this.project, x) && !this.changed[changedKey(this.project, x)]);
        if (!c) return;
        const key = changedKey(this.project, c);
        const m = this.project.media[c.media];
        const [a, b] = partFor(this.project, c);
        await this.work(`Changing the speed of ${c.name}`, async (report, onStop) => {
          const x = await this.store.read(m.sound, a, b - a);
          const run = startChange(c.keepPitch ? { kind: 'stretch', by: 1 / c.speed } : { kind: 'speed', by: c.speed }, x, report);
          onStop(run.stop);
          const { sound } = await run.result;
          const id = await this.keepSound(sound, `${m.name}, ${c.speed} times`);
          this.changed = { ...this.changed, [key]: { sound: id, frames: sound[0].length } };
        });
        this.heard = audioOf(this.project, (k) => this.changed[k]);
        this.player.use(this.heard);
        this.keepSoon();
      }
    } catch (e) {
      if (!(e instanceof Stopped)) notify((e as Error).message, 'error');
    } finally {
      this.changing = false;
    }
  }
  async keepSound(sound: readonly Float32Array[], name: string): Promise<string> {
    const id = `s-${newId()}`;
    await this.store.create(id, sound.length, 16);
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
    return id;
  }
  private async loadPeaks(id: string): Promise<void> {
    if (this.peaks.has(id)) return;
    const bytes = await this.store.get(`${id}.peaks`).catch(() => null);
    const p = bytes && unpackPeaks(bytes);
    if (p) {
      this.peaks.set(id, p);
      this.tell();
    }
  }

  /* ------------------------------------------------------------------ long work -- */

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

  /* ---------------------------------------------------------------------- files -- */

  private async openFiles(): Promise<void> {
    const ids = Object.keys(this.project.media);
    if (ids.length && isDesktop) this.takeFiles(await openFilms(ids).catch(() => []));
    for (const [id, name] of Object.entries(this.project.tables)) {
      const c = await loadDocument<Cube>(`video-studio:table:${id}`);
      if (c) this.shelf.cubes.set(id, c);
      else notify(`The colour table “${name}” is missing.`);
    }
    for (const id of Object.keys(this.sounds)) void this.loadPeaks(id);
    const lost = Object.values(this.files).filter((f) => f.missing).length;
    if (lost)
      notify(lost === 1 ? 'A file of this project is not where it was. Find it in the list of files.' : `${lost} files of this project are not where they were. Find them in the list of files.`);
    this.refresh();
    this.tell();
  }
  takeFiles(list: readonly FilmFile[]): void {
    this.files = { ...this.files, ...Object.fromEntries(list.map((f) => [f.id, { missing: f.missing, light: f.light, folder: f.folder }])) };
    this.tell();
  }
  /** Takes files into the project.  Gives the media, in the order they came. */
  async bringIn(list: readonly (PickedFile | File)[]): Promise<Media[]> {
    // The desktop app reads files from the disk; what was dropped on the window goes there first.
    const picked = isDesktop ? await Promise.all(list.map((f) => (f instanceof File ? stageFile(f) : f))) : list.filter((f): f is PickedFile => !(f instanceof File));
    const own = isDesktop ? [] : list.filter((f): f is File => f instanceof File);
    const made: Media[] = [];
    if (picked.length) {
      const got = await this.work(picked.length === 1 ? `Looking at ${picked[0].name}` : `Looking at ${picked.length} files`, () => addFilms(picked.map((f) => f.token)));
      for (const f of got) {
        if ('error' in f) notify(f.error, 'error');
        else
          made.push({
            id: f.id,
            name: f.name,
            kind: f.shape.kind,
            width: f.shape.width,
            height: f.shape.height,
            seconds: f.shape.kind === 'picture' ? 0 : f.shape.seconds,
            fps: f.shape.fps,
            audio: f.shape.audio,
            alpha: f.shape.alpha,
            sound: '',
          });
      }
      this.takeFiles(await openFilms(made.map((m) => m.id)));
    }
    for (const f of own) made.push(await this.fromBrowser(f));
    if (!made.length) return [];
    const first = !Object.values(this.project.media).some((m) => m.kind === 'film') && !this.project.tracks.some((t) => t.clips.length);
    this.edit('Open files', (p) => ({ ...p, media: { ...p.media, ...Object.fromEntries(made.map((m) => [m.id, p.media[m.id] ?? m])) } }), 'media');
    const film = made.find((m) => m.kind === 'film');
    if (first && film) this.adopt(film);
    for (const m of made)
      if (m.audio && !this.project.media[m.id].sound)
        void this.takeSound(
          m,
          own.find((f) => f.name === m.name),
        );
    return made;
  }
  /** The project takes the shape of its first film. */
  private adopt(m: Media): void {
    const rate = RATES.map(([r]) => r.split('/').map(Number)).sort((a, b) => Math.abs(a[0] / a[1] - m.fps) - Math.abs(b[0] / b[1] - m.fps))[0];
    const even = (n: number) => Math.max(16, Math.round(n / 2) * 2);
    const [width, height] = [even(m.width), even(m.height)];
    this.edit('Size of the first film', (p) => ({ ...p, width, height, rate: [rate[0], rate[1]], name: p.name === 'Untitled' ? m.name.replace(/\.[^.]+$/, '') : p.name }), 'media');
    notify(`The project now has the size and speed of ${m.name}: ${width} × ${height}, ${(rate[0] / rate[1]).toFixed(2).replace(/\.?0+$/, '')} frames a second.`);
  }
  private async fromBrowser(f: File): Promise<Media> {
    const id = newId();
    await saveDocument(`video-studio:file:${id}`, f);
    this.files = { ...this.files, [id]: { missing: false, light: false, folder: '' } };
    if (f.type.startsWith('image/')) {
      const b = await createImageBitmap(f);
      return { id, name: f.name, kind: 'picture', width: b.width, height: b.height, seconds: 0, fps: 0, audio: false, alpha: false, sound: '' };
    }
    const v = document.createElement(f.type.startsWith('audio/') ? 'audio' : 'video');
    const url = URL.createObjectURL(f);
    try {
      await new Promise<void>((resolve, reject) => {
        v.onloadedmetadata = () => resolve();
        v.onerror = () => reject(new Error(`${f.name} cannot be read by this browser. The desktop app reads more formats.`));
        v.src = url;
      });
      const film = v instanceof HTMLVideoElement && v.videoWidth > 0;
      return { id, name: f.name, kind: film ? 'film' : 'sound', width: film ? v.videoWidth : 0, height: film ? v.videoHeight : 0, seconds: v.duration, fps: 25, audio: true, alpha: false, sound: '' };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  /** Reads the sound of a file into the project, so that it can be cut, mixed and drawn. */
  private async takeSound(m: Media, file?: File): Promise<void> {
    const id = `s-${newId()}`;
    try {
      const shape = await this.work(`Reading the sound of ${m.name}`, async (report, onStop) => {
        if (isDesktop) {
          onStop(() => void cancelSound(id));
          const t = await filmToken(m.id);
          const s = await importSound(`video-${this.project.id}`, id, t.token, report);
          return { channels: s.channels, frames: s.frames };
        }
        const bytes = await file?.arrayBuffer();
        if (!bytes) throw new Error('The file is gone.');
        const buffer = await audio()
          .decodeAudioData(bytes)
          .catch(() => null);
        if (!buffer) return null;
        const sound = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => resample(buffer.getChannelData(c), buffer.sampleRate, RATE));
        const own = await this.keepSound(sound, m.name);
        return { channels: sound.length, frames: sound[0].length, own };
      });
      if (this.closed) return;
      const sound = shape && 'own' in shape ? (shape.own as string) : id;
      if (shape) this.sounds = { ...this.sounds, [sound]: { name: m.name, channels: shape.channels, frames: shape.frames } };
      // No step of the history: the sound belongs to the file.
      const put = (p: Project): Project => (p.media[m.id] ? { ...p, media: { ...p.media, [m.id]: { ...p.media[m.id], sound: shape ? sound : '', audio: !!shape } } } : p);
      this.past = this.past.map((s) => ({ ...s, project: put(s.project) }));
      this.future = this.future.map((s) => ({ ...s, project: put(s.project) }));
      this.take(put(this.project));
      if (shape) await this.loadPeaks(sound);
    } catch (e) {
      const text = (e as Error)?.message ?? String(e);
      if (text !== 'Stopped.') notify(`The sound of ${m.name} could not be read: ${text}`, 'error');
    }
  }
  async light(id: string, on: boolean): Promise<void> {
    const m = this.project.media[id];
    if (!m || !isDesktop) return;
    const done = await this.work(on ? `Making a light copy of ${m.name}` : `Removing the light copy of ${m.name}`, (report, onStop) => {
      onStop(() => void stopFilm(id));
      return lightCopy(id, on, report);
    });
    this.files = { ...this.files, [id]: { ...this.files[id], light: done } };
    this.thumbs.forget(id);
    this.refresh();
    this.tell();
  }

  /* ----------------------------------------------------------------- the time line -- */

  x(frame: number): number {
    return ((frame - this.left) / this.fps) * this.zoom;
  }
  frameAt(x: number): number {
    return Math.round((x / this.zoom) * this.fps + this.left);
  }
  /** To an edge, a mark or the line, when one is near. */
  snapped(frame: number, but: ReadonlySet<string> = new Set()): number {
    const f = Math.max(0, Math.round(frame));
    if (!this.snap) return f;
    const near = (9 / this.zoom) * this.fps;
    let [best, least] = [f, near];
    const see = (g: number) => {
      const d = Math.abs(g - f);
      if (d < least) {
        least = d;
        best = g;
      }
    };
    see(0);
    see(this.frame);
    for (const m of this.project.marks) see(m.at);
    if (this.range) {
      see(this.range.from);
      see(this.range.to);
    }
    for (const t of this.project.tracks)
      for (const c of t.clips)
        if (!but.has(c.id)) {
          see(c.at);
          see(endOf(c));
        }
    return best;
  }
  get current(): Clip | null {
    if (!this.chosen.size) return null;
    return findClip(this.project, [...this.chosen][this.chosen.size - 1])?.clip ?? null;
  }
  get chosenCut(): { cut: Cut; track: Track } | null {
    for (const track of this.project.tracks) {
      const cut = track.cuts.find((c) => c.id === this.cut);
      if (cut) return { cut, track };
    }
    return null;
  }
  /** All that belong together with these clips. */
  whole(ids: Iterable<string>): Set<string> {
    const list = new Set(ids);
    const groups = new Set(this.project.tracks.flatMap((t) => t.clips.filter((c) => list.has(c.id) && c.group).map((c) => c.group)));
    for (const t of this.project.tracks) for (const c of t.clips) if (c.group && groups.has(c.group)) list.add(c.id);
    return list;
  }
  /** A track of this kind on which a stretch is free, from the wanted one upward; made when there is none. */
  private free(p: Project, kind: Track['kind'], from: number, to: number, wanted: string): [Project, string] {
    const list = p.tracks.filter((t) => t.kind === kind && !t.locked);
    const first = list.find((t) => t.id === wanted) ?? (kind === 'picture' ? list[list.length - 1] : list[0]);
    const i = list.indexOf(first);
    // Pictures go over the others, sounds below them.
    const order = kind === 'picture' ? [...list.slice(0, i + 1).reverse()] : list.slice(i);
    for (const t of order) if (t && !t.clips.some((c) => c.at < to && endOf(c) > from)) return [p, t.id];
    const made = newTrack(kind, kind === 'picture' ? `Pictures ${list.length + 1}` : `Sound ${list.length + 1}`);
    const at = kind === 'picture' ? p.tracks.findIndex((t) => t.kind === 'picture') : p.tracks.length;
    return [{ ...p, tracks: [...p.tracks.slice(0, Math.max(0, at)), made, ...p.tracks.slice(Math.max(0, at))] }, made.id];
  }
  clipOf(m: Media, at: number): Clip {
    const length = m.kind === 'picture' ? Math.round(this.fps * 5) : Math.max(1, Math.floor(m.seconds * this.fps + 0.02));
    return newClip(m.kind, { media: m.id, name: m.name.replace(/\.[^.]+$/, ''), at, length });
  }
  /** Lays media one after the other: at the end of a track, or at a place. */
  lay(list: readonly Media[], how: 'append' | 'insert' | 'over', at = this.frame, track = ''): void {
    if (!list.length) return;
    const ids: string[] = [];
    this.edit('Add to the film', (p) => {
      let q = p;
      let where = at;
      for (const m of list) {
        const kind = m.kind === 'sound' ? 'sound' : 'picture';
        const wanted =
          q.tracks.find((t) => t.id === (track || this.track) && t.kind === kind && !t.locked)?.id ??
          q.tracks.find((t) => t.kind === kind && !t.locked && (kind === 'sound' || t.name === 'Film'))?.id ??
          '';
        const row = q.tracks.find((t) => t.id === wanted);
        const c = this.clipOf(m, how === 'append' ? Math.max(0, ...(row?.clips.map(endOf) ?? [0])) : where);
        ids.push(c.id);
        if (how === 'insert') {
          const [r, id] = wanted ? [q, wanted] : this.free(q, kind, c.at, endOf(c), '');
          q = insert(r, c.at, c.length, [{ track: id, clip: c }]);
        } else if (how === 'over' && wanted) q = place(q, [{ track: wanted, clip: c }]);
        else {
          const [r, id] = this.free(q, kind, c.at, endOf(c), wanted);
          q = place(r, [{ track: id, clip: c }]);
        }
        where = endOf(c);
      }
      return q;
    });
    this.chosen = new Set(ids);
    this.cut = '';
    this.tell();
  }
  /** Lays a clip that was made here (a title, a colour) over the film at the line. */
  add(c: Clip): void {
    this.edit(`Add ${c.kind === 'title' ? 'title' : 'clip'}`, (p) => {
      const upper = p.tracks.filter((t) => t.kind === 'picture' && !t.locked);
      // Over what is there: the lowest free track above it.
      const [q, id] = this.free(p, c.kind === 'sound' ? 'sound' : 'picture', c.at, endOf(c), upper.find((t) => t.name === 'Over it')?.id ?? upper[0]?.id ?? '');
      return place(q, [{ track: id, clip: c }]);
    });
    this.chosen = new Set([c.id]);
    this.tell();
  }

  set(id: string, name: string, change: Partial<Clip> | ((c: Clip) => Clip), key = ''): void {
    this.edit(name, (p) => changeClip(p, id, (c) => (typeof change === 'function' ? change(c) : { ...c, ...change })), key && `${key} ${id}`);
  }
  /** The same change on every chosen clip. */
  each(name: string, change: (c: Clip) => Clip, key = ''): void {
    const ids = this.chosen;
    this.edit(name, (p) => ({ ...p, tracks: p.tracks.map((t) => (t.locked ? t : { ...t, clips: t.clips.map((c) => (ids.has(c.id) ? change(c) : c)) })) }), key && `${key} ${[...ids].join()}`);
  }
  setTrack(id: string, name: string, change: Partial<Track>, key = ''): void {
    this.edit(name, (p) => changeTrack(p, id, (t) => ({ ...t, ...change })), key && `${key} ${id}`);
  }
  split(): void {
    const at = this.frame;
    const only = [...this.chosen].some((id) => {
      const c = findClip(this.project, id)?.clip;
      return c && c.at < at && endOf(c) > at;
    });
    const ids = this.whole(this.chosen);
    this.edit('Split', (p) => splitAll(p, at, (_, c) => !only || ids.has(c.id)));
  }
  remove(close = this.ripple): void {
    if (this.cut) {
      this.edit('Remove transition', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, cuts: t.cuts.filter((c) => c.id !== this.cut) })) }));
      return;
    }
    if (this.chosen.size) {
      const locked = new Set(this.project.tracks.filter((t) => t.locked).flatMap((t) => t.clips.map((c) => c.id)));
      const ids = new Set([...this.whole(this.chosen)].filter((id) => !locked.has(id)));
      this.edit(close ? 'Delete and close the gap' : 'Delete', (p) => (close ? removeAndClose(p, ids) : removeClips(p, ids)));
    } else if (this.range) {
      const { from, to } = this.range;
      this.edit('Cut out', (p) => cutOut(p, from, to));
      this.range = null;
      this.goTo(from);
    } else this.edit('Close the gap', (p) => closeGap(p, this.track, this.frame));
  }
  copy(): boolean {
    const ids = this.whole(this.chosen);
    if (!ids.size) return false;
    const clips = this.project.tracks.flatMap((t, row) => t.clips.filter((c) => ids.has(c.id)).map((clip) => ({ row, kind: t.kind, clip })));
    const first = Math.min(...clips.map((c) => c.clip.at));
    this.clipboard = { clips: clips.map((c) => ({ ...c, clip: { ...c.clip, at: c.clip.at - first } })) };
    return true;
  }
  paste(push = false): void {
    const b = this.clipboard;
    if (!b) return;
    const at = this.frame;
    const groups = new Map<string, string>();
    const made: string[] = [];
    const length = Math.max(...b.clips.map((c) => endOf(c.clip)));
    this.edit('Paste', (p) => {
      let q = p;
      const list = b.clips.map((c) => {
        if (c.clip.group && !groups.has(c.clip.group)) groups.set(c.clip.group, `g-${newId()}`);
        const clip = { ...c.clip, id: newId(), at: c.clip.at + at, group: groups.get(c.clip.group) ?? '' };
        made.push(clip.id);
        let track = q.tracks[c.row]?.kind === c.kind && !q.tracks[c.row].locked ? q.tracks[c.row].id : '';
        if (!track || !push) [q, track] = this.free(q, c.kind, clip.at, endOf(clip), track);
        return { track, clip };
      });
      return push ? insert(q, at, length, list) : place(q, list);
    });
    this.chosen = new Set(made);
    this.goTo(at + length);
  }
  mark(name = ''): void {
    const at = this.frame;
    this.edit('Mark', (p) =>
      p.marks.some((m) => m.at === at)
        ? { ...p, marks: p.marks.filter((m) => m.at !== at) }
        : { ...p, marks: [...p.marks, { id: newId(), at, name: name || `Mark ${p.marks.length + 1}` }].sort((a, b) => a.at - b.at) },
    );
  }
  /** The sound of a film as a clip of its own. */
  detach(): void {
    const c = this.current;
    const f = c && findClip(this.project, c.id);
    if (!c || !f || c.kind !== 'film' || !this.project.media[c.media]?.audio) return;
    const group = c.group || `g-${newId()}`;
    this.edit('Take the sound off', (p) => {
      const own = newClip('sound', {
        media: c.media,
        name: c.name,
        at: c.at,
        length: c.length,
        from: c.from,
        speed: c.speed,
        reverse: c.reverse,
        keepPitch: c.keepPitch,
        gain: c.gain,
        fadeIn: c.fadeIn,
        fadeOut: c.fadeOut,
        group,
      });
      const [q, id] = this.free(
        changeClip(p, c.id, (x) => ({ ...x, mute: true, group })),
        'sound',
        own.at,
        endOf(own),
        '',
      );
      return place(q, [{ track: id, clip: own }]);
    });
  }
  /** Files that nothing in the project uses any more. */
  unused(): string[] {
    const used = new Set([this.project, ...this.past.map((s) => s.project), ...this.future.map((s) => s.project)].flatMap((p) => p.tracks.flatMap((t) => t.clips.map((c) => c.media))));
    return Object.keys(this.project.media).filter((id) => !used.has(id));
  }
  forgetFile(id: string): void {
    this.edit('Remove file', (p) => {
      const { [id]: _, ...media } = p.media;
      return { ...p, media, tracks: p.tracks.map((t) => (t.clips.some((c) => c.media === id) ? { ...t, clips: t.clips.filter((c) => c.media !== id) } : t)) };
    });
  }
}
