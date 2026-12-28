/** The Storyboard Studio's boards: kept files, the history, what is chosen, the tools, and the player. */
import { audio } from '../../lib/audio/engine';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { drawLayer, drawPanel, lookThrough, type Pictures, type Surface } from '../../lib/storyboard/ink';
import {
  type Board,
  changePanels,
  changeShots,
  copyPanel,
  FRAME,
  filesOf,
  type InkTool,
  type Layer,
  newBoard,
  newId,
  type Panel,
  type Place,
  placeOf,
  placesOf,
  readBoard,
  type Shot,
  wideOf,
} from '../../lib/storyboard/model';
import { heard, laid, laidAt, lengthOf } from '../../lib/storyboard/time';
import { notify } from '../../ui/toast';

export interface Listed {
  readonly id: string;
  readonly name: string;
  readonly changed: number;
  readonly panels: number;
  readonly seconds: number;
  readonly cover: string;
}
interface Kept {
  readonly v: 1;
  readonly board: Board;
  /** Every file that was ever put into it. */
  readonly files: readonly string[];
}
const LIST = 'storyboard-studio:list';
const boardKey = (id: string) => `storyboard-studio:board:${id}`;
export const fileKey = (id: string) => `storyboard-studio:file:${id}`;
export const LAST = 'storyboard-studio:last';
export const listBoards = async (): Promise<Listed[]> => ((await loadDocument<Listed[]>(LIST)) ?? []).filter((x) => typeof x?.id === 'string').sort((a, b) => b.changed - a.changed);

export type ToolId = InkTool | 'select' | 'camera' | 'hand' | 'pick';
export interface Pen {
  size: number;
  opacity: number;
}
export const PENS: Record<InkTool, Pen> = {
  pencil: { size: 5, opacity: 1 },
  pen: { size: 5, opacity: 1 },
  brush: { size: 14, opacity: 1 },
  marker: { size: 46, opacity: 0.45 },
  eraser: { size: 40, opacity: 1 },
  fill: { size: 1, opacity: 0.6 },
  line: { size: 5, opacity: 1 },
  arrow: { size: 9, opacity: 1 },
  box: { size: 5, opacity: 1 },
  ellipse: { size: 5, opacity: 1 },
  text: { size: 44, opacity: 1 },
};

/** Pictures and sounds of the boards, read once and kept at hand. */
class Files {
  private readonly pictures = new Map<string, ImageBitmap | null>();
  private readonly sounds = new Map<string, AudioBuffer | null>();
  constructor(private readonly told: () => void) {}
  async put(blob: Blob): Promise<string> {
    const id = newId();
    await saveDocument(fileKey(id), blob);
    return id;
  }
  blob = async (id: string): Promise<Blob | null> => (await loadDocument<Blob>(fileKey(id))) ?? null;
  picture: Pictures = (id) => {
    const known = this.pictures.get(id);
    if (known !== undefined) return known;
    this.pictures.set(id, null);
    void this.blob(id)
      .then((b) => (b ? createImageBitmap(b) : null))
      .then(
        (p) => {
          if (!p) return;
          this.pictures.set(id, p);
          this.told();
        },
        () => {
          /* Not a picture this web view can draw: its place stays grey. */
        },
      );
    return null;
  };
  /** All pictures of these panels are there. */
  async ready(panels: readonly Panel[]): Promise<void> {
    const ids = new Set(panels.flatMap((p) => p.layers.map((l) => l.file).filter(Boolean)));
    for (const id of ids) {
      if (this.pictures.get(id)) continue;
      const b = await this.blob(id);
      if (b) this.pictures.set(id, await createImageBitmap(b).catch(() => null));
    }
  }
  sound(id: string): AudioBuffer | null {
    const known = this.sounds.get(id);
    if (known !== undefined) return known;
    this.sounds.set(id, null);
    void this.hear(id).then((b) => b && this.told());
    return null;
  }
  async hear(id: string): Promise<AudioBuffer | null> {
    const known = this.sounds.get(id);
    if (known) return known;
    const b = await this.blob(id);
    if (!b) return null;
    try {
      const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
      const buffer = await new Offline(1, 1, 44100).decodeAudioData(await b.arrayBuffer());
      this.sounds.set(id, buffer);
      return buffer;
    } catch {
      return null;
    }
  }
}

interface Step {
  board: Board;
  name: string;
  at: string;
}
let shelf: Panel[] = [];

export class Desk {
  board: Board;
  /** The panel that is shown, and those that are chosen. */
  at: string;
  chosen: Set<string>;
  layer = '';
  /** Strokes of the layer that are chosen. */
  picked = new Set<number>();
  tool: ToolId = 'pencil';
  pens: Record<InkTool, Pen> = structuredClone(PENS);
  colour = '#1d2226';
  fill = '';
  bubble: '' | 'speech' | 'thought' | 'box' = '';
  /** Panels before and after shine through. */
  onion: 'none' | 'before' | 'after' | 'both' = 'none';
  /** Seconds from the beginning. */
  time = 0;
  playing = false;
  /** Pixels for a second on the time line. */
  zoom = 48;
  readonly files: Files;
  private known: Set<string>;
  private past: Step[] = [];
  private future: Step[] = [];
  private lastKey = '';
  private readonly listeners = new Set<() => void>();
  private readonly watchers = new Set<() => void>();
  private asked = false;
  private timer = 0;
  private closed = false;
  private raf = 0;
  private sources: AudioBufferSourceNode[] = [];
  private fresh: boolean;

  private constructor(kept: Kept, fresh: boolean) {
    this.board = kept.board;
    this.known = new Set([...kept.files, ...filesOf(kept.board)]);
    this.files = new Files(() => this.tell());
    this.at = placesOf(kept.board)[0].panel.id;
    this.chosen = new Set([this.at]);
    this.fresh = fresh;
    this.top();
  }
  static async open(id: string): Promise<Desk | null> {
    const kept = await loadDocument<Kept>(boardKey(id));
    if (kept?.v !== 1) return null;
    return new Desk({ ...kept, board: readBoard(kept.board) }, false);
  }
  static async add(board: Board, files: readonly string[] = []): Promise<Desk> {
    const d = new Desk({ v: 1, board, files }, true);
    await d.keep();
    return d;
  }
  static start = (name: string, more: Partial<Board> = {}): Promise<Desk> => Desk.add(newBoard(name, more));
  static async remove(id: string): Promise<void> {
    const gone = await loadDocument<Kept>(boardKey(id));
    await saveDocument(boardKey(id), null);
    await saveDocument(
      LIST,
      (await listBoards()).filter((x) => x.id !== id),
    );
    for (const f of gone?.files ?? []) await saveDocument(fileKey(f), null);
  }
  /** Another board with the same content and files of its own. */
  static async copy(id: string): Promise<void> {
    const kept = await loadDocument<Kept>(boardKey(id));
    if (!kept) return;
    const names = new Map<string, string>();
    for (const f of filesOf(kept.board)) {
      const b = await loadDocument<Blob>(fileKey(f));
      const n = newId();
      if (b) await saveDocument(fileKey(n), b);
      names.set(f, n);
    }
    const board = withFiles({ ...kept.board, id: newId(), name: `${kept.board.name}, copy` }, (f) => names.get(f) ?? '');
    const d = await Desk.add(board);
    await d.close();
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.stop();
    clearTimeout(this.timer);
    // What only the history still knew goes now.
    const used = filesOf(this.board);
    for (const f of this.known) if (!used.has(f)) await saveDocument(fileKey(f), null);
    this.known = used;
    await this.keep();
    this.listeners.clear();
    this.watchers.clear();
  }
  listen(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  /** Told of every moment while it plays. */
  watch(f: () => void): () => void {
    this.watchers.add(f);
    return () => this.watchers.delete(f);
  }
  tell(): void {
    if (this.asked) return;
    this.asked = true;
    queueMicrotask(() => {
      this.asked = false;
      for (const f of this.listeners) f();
    });
  }
  async keep(): Promise<void> {
    const { board } = this;
    await saveDocument(boardKey(board.id), { v: 1, board, files: [...this.known] } satisfies Kept);
    const list = await listBoards();
    const own: Listed = {
      id: board.id,
      name: board.name,
      changed: this.fresh || this.past.length || this.future.length ? Date.now() : (list.find((x) => x.id === board.id)?.changed ?? Date.now()),
      panels: placesOf(board).length,
      seconds: lengthOf(board),
      cover: this.cover(),
    };
    await saveDocument(LIST, [own, ...list.filter((x) => x.id !== board.id)]);
  }
  private keepSoon(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.keep(), 700);
  }
  private cover(): string {
    const p = placesOf(this.board).find((x) => x.panel.layers.some((l) => l.strokes.length || l.file))?.panel;
    if (!p) return '';
    const h = 135;
    const c = Object.assign(document.createElement('canvas'), { width: Math.round((h * wideOf(this.board)) / FRAME), height: h });
    drawPanel(c.getContext('2d') as Surface, p, p.from, wideOf(this.board), c.width, h, this.files.picture);
    return c.toDataURL('image/jpeg', 0.7);
  }

  /* -------------------------------------------------------------------- history -- */

  edit(name: string, change: (b: Board) => Board, key = ''): void {
    const next = change(this.board);
    if (next === this.board) return;
    if (!key || key !== this.lastKey) {
      this.past.push({ board: this.board, name, at: this.at });
      if (this.past.length > 300) this.past.shift();
    }
    this.lastKey = key;
    this.future = [];
    this.take(next);
  }
  private take(b: Board): void {
    this.board = b;
    const ids = new Set(placesOf(b).map((p) => p.panel.id));
    if (!ids.has(this.at)) {
      // The one that has taken its place.
      this.at = laidAt(b, Math.min(this.time, lengthOf(b) - 0.01)).panel.id;
      this.chosen = new Set([this.at]);
      this.picked = new Set();
      this.top();
    } else if ([...this.chosen].some((c) => !ids.has(c))) this.chosen = new Set([...this.chosen].filter((c) => ids.has(c)));
    if (!this.panel.layers.some((l) => l.id === this.layer)) this.top();
    if (this.picked.size && [...this.picked].some((i) => i >= (this.own?.strokes.length ?? 0))) this.picked = new Set();
    this.keepSoon();
    this.tell();
  }
  get undoName(): string {
    return this.past[this.past.length - 1]?.name ?? '';
  }
  get redoName(): string {
    return this.future[this.future.length - 1]?.name ?? '';
  }
  private step(from: Step[], to: Step[]): void {
    const s = from.pop();
    if (!s) return;
    this.stop();
    to.push({ board: this.board, name: s.name, at: this.at });
    this.lastKey = '';
    this.picked = new Set();
    this.board = s.board;
    this.show(s.at);
    this.take(s.board);
  }
  undo = (): void => this.step(this.past, this.future);
  redo = (): void => this.step(this.future, this.past);
  /** The next change is a step of its own. */
  pause(): void {
    this.lastKey = '';
  }

  /* --------------------------------------------------------------- where one is -- */

  get place(): Place {
    return placeOf(this.board, this.at) ?? placesOf(this.board)[0];
  }
  get panel(): Panel {
    return this.place.panel;
  }
  get own(): Layer | undefined {
    return this.panel.layers.find((l) => l.id === this.layer);
  }
  /** The uppermost layer one can draw on. */
  private top(): void {
    const list = this.panel.layers;
    this.layer = (list.findLast((l) => !l.locked && !l.hidden && l.kind === 'draw') ?? list.at(-1))?.id ?? '';
  }
  show(id: string, how: 'one' | 'add' | 'to' = 'one'): void {
    const list = placesOf(this.board);
    const to = list.findIndex((p) => p.panel.id === id);
    if (to < 0) return;
    if (how === 'to') {
      const from = list.findIndex((p) => p.panel.id === this.at);
      this.chosen = new Set(list.slice(Math.min(from, to), Math.max(from, to) + 1).map((p) => p.panel.id));
    } else if (how === 'add') {
      const next = new Set(this.chosen);
      if (next.has(id) && next.size > 1) next.delete(id);
      else next.add(id);
      this.chosen = next;
      if (!next.has(id)) id = [...next][0];
    } else this.chosen = new Set([id]);
    if (id !== this.at && how !== 'to') {
      this.at = id;
      this.picked = new Set();
      this.top();
    }
    if (!this.playing) this.time = laid(this.board).find((p) => p.panel.id === this.at)?.from ?? 0;
    this.lastKey = '';
    this.tell();
  }
  next(by: number): void {
    const list = placesOf(this.board);
    const i = this.place.index + by;
    if (list[i]) this.show(list[i].panel.id);
  }
  setPanel(name: string, change: Partial<Panel> | ((p: Panel) => Panel), key = '', ids: ReadonlySet<string> = new Set([this.at])): void {
    this.edit(name, (b) => changePanels(b, ids, (p) => (typeof change === 'function' ? change(p) : { ...p, ...change })), key && `${key} ${[...ids].join()}`);
  }
  setShot(name: string, change: Partial<Shot>, key = '', ids: ReadonlySet<string> = this.shots): void {
    this.edit(name, (b) => changeShots(b, ids, (s) => ({ ...s, ...change })), key && `${key} ${[...ids].join()}`);
  }
  /** The shots of all chosen panels. */
  get shots(): Set<string> {
    return new Set(
      placesOf(this.board)
        .filter((p) => this.chosen.has(p.panel.id))
        .map((p) => p.shot.id),
    );
  }
  setLayer(name: string, change: Partial<Layer> | ((l: Layer) => Layer), key = '', id = this.layer): void {
    this.setPanel(name, (p) => ({ ...p, layers: p.layers.map((l) => (l.id === id ? (typeof change === 'function' ? change(l) : { ...l, ...change }) : l)) }), key && `${key} ${id}`);
  }
  /** Remembers that a file belongs to this board. */
  async bring(blob: Blob): Promise<string> {
    const id = await this.files.put(blob);
    this.known.add(id);
    return id;
  }

  /* ------------------------------------------------------------------ clipboard -- */

  copyPanels(): number {
    shelf = placesOf(this.board)
      .filter((p) => this.chosen.has(p.panel.id))
      .map((p) => p.panel);
    return shelf.length;
  }
  get shelf(): Panel[] {
    return shelf.map(copyPanel);
  }

  /* -------------------------------------------------------------------- playing -- */

  toggle = (): void => {
    if (this.playing) this.stop();
    else void this.play();
  };
  async play(from = this.time): Promise<void> {
    const long = lengthOf(this.board);
    let at = from >= long - 0.05 ? 0 : from;
    const list = heard(this.board).filter((h) => h.from + (h.sound.seconds || 1e9) > at);
    const ctx = list.length ? audio() : null;
    const buffers = await Promise.all(list.map((h) => this.files.hear(h.sound.file)));
    await ctx?.resume().catch(() => {});
    if (this.closed || this.playing) return;
    this.playing = true;
    const begun = ctx ? ctx.currentTime + 0.06 : performance.now() / 1000;
    list.forEach((h, i) => {
      const buffer = buffers[i];
      if (!buffer || !ctx) return;
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      const g = ctx.createGain();
      g.gain.value = 10 ** (h.sound.gain / 20);
      s.connect(g).connect(ctx.destination);
      const late = at - h.from;
      if (late < buffer.duration) s.start(begun + Math.max(0, -late), Math.max(0, late));
      this.sources.push(s);
    });
    const first = at;
    const run = () => {
      if (!this.playing) return;
      at = first + Math.max(0, (ctx ? ctx.currentTime : performance.now() / 1000) - begun);
      if (at >= long) {
        this.time = long;
        this.stop();
        return;
      }
      this.time = at;
      const p = laidAt(this.board, at);
      if (p.panel.id !== this.at) {
        this.at = p.panel.id;
        this.chosen = new Set([this.at]);
        this.picked = new Set();
        this.top();
        this.tell();
      }
      for (const f of this.watchers) f();
      this.raf = requestAnimationFrame(run);
    };
    this.tell();
    run();
  }
  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // It had not begun.
      }
      s.disconnect();
    }
    this.sources = [];
    this.tell();
    for (const f of this.watchers) f();
  }
  seek(t: number): void {
    const was = this.playing;
    this.stop();
    this.time = Math.min(lengthOf(this.board), Math.max(0, t));
    const p = laidAt(this.board, this.time);
    if (p.panel.id !== this.at) {
      this.at = p.panel.id;
      this.chosen = new Set([this.at]);
      this.picked = new Set();
      this.top();
    }
    this.tell();
    for (const f of this.watchers) f();
    if (was) void this.play();
  }

  /* --------------------------------------------------------------- pictures of it -- */

  /** A panel as the camera sees it first, as a file. */
  async pictureOf(p: Panel, height: number, type = 'image/png', quality = 0.9, view = p.from): Promise<Blob> {
    await this.files.ready([p]);
    const wide = wideOf(this.board);
    const c = Object.assign(document.createElement('canvas'), { width: Math.round((height * wide) / FRAME), height });
    drawPanel(c.getContext('2d') as Surface, p, view, wide, c.width, height, this.files.picture);
    return blobOf(c, type, quality);
  }
  /** The whole stage of a panel. */
  async stageOf(p: Panel, w: number, h: number): Promise<Blob> {
    await this.files.ready([p]);
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    drawStage(c.getContext('2d') as Surface, p, wideOf(this.board), this.files.picture);
    return blobOf(c, 'image/png');
  }
}
export const blobOf = (c: HTMLCanvasElement, type = 'image/png', quality = 0.9): Promise<Blob> =>
  new Promise((ok, no) => {
    c.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be made.'))), type, quality);
  });
export function drawStage(g: Surface, p: Panel, wide: number, pictures: Pictures): void {
  const { width, height } = g.canvas;
  g.resetTransform();
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, width, height);
  lookThrough(g, { x: (wide * p.size[0]) / 2, y: (FRAME * p.size[1]) / 2, scale: p.size[0], turn: 0 }, wide, width, height);
  for (const l of p.layers) drawLayer(g, l, pictures);
  g.resetTransform();
}
/** The same board with other names for its files. */
export const withFiles = (b: Board, name: (f: string) => string): Board => {
  const all = new Set(placesOf(b).map((p) => p.panel.id));
  return {
    ...changePanels(b, all, (p) => ({
      ...p,
      layers: p.layers.map((l) => (l.file ? { ...l, file: name(l.file) } : l)),
      sounds: p.sounds.map((s) => ({ ...s, file: name(s.file) })).filter((s) => s.file),
    })),
    logo: b.logo ? name(b.logo) : '',
  };
};
export const missing = (e: unknown): void => notify(e instanceof Error ? e.message : String(e), 'error');
