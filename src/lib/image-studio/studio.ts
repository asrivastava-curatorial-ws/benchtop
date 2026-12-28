/** The studio behind the screen: open documents, their history, and everything that can be done to them. */
import { ADJUSTMENTS } from './adjust';
import { DrawCache, textBox } from './draw';
import { filterOf } from './filters';
import { Compositor, type Drawn } from './gl';
import { apply, boundsOf, chain, corners, invert, isShift, ONE, shift, times, toQuad, type XY, zoom } from './matrix';
import {
  adjustLayer,
  bitmapsOf,
  changeLayer,
  type Doc,
  fillLayer,
  findLayer,
  type Gradient,
  groupLayer,
  insertAbove,
  type Layer,
  type LayerFilter,
  type Matrix,
  mapLayers,
  newId,
  placeOf,
  rasterLayer,
  removeLayers,
  walk,
} from './model';
import { rgb, type Values } from './params';
import {
  applyPatches,
  type Bitmap,
  bitmap,
  cloneBitmap,
  contentBox,
  copyIn,
  copyOut,
  grow,
  hasBitmap,
  intersect,
  isEmpty,
  keepOnly,
  memoryUsed,
  newBitmap,
  Painting,
  type Patch,
  patchSize,
  putBitmap,
  type Rect,
  rect,
  reframe,
  union,
  whole,
} from './pixels';
import { type Method, resize, type Turn, turn, turnMatrix, warpMask } from './resample';
import { alphaOf, borderMask, type Combine, combine, distances, everything, feather, inverted, outline, resizeMask, smoothMask } from './select';

export interface Step {
  name: string;
  doc: Doc;
  patches: Patch[];
  selection: string | null;
}
export interface View {
  /** Screen pixels for each of the picture's. */
  scale: number;
  /** Where the picture's middle is on the screen, from the middle of the canvas, in CSS pixels. */
  x: number;
  y: number;
  turn: number;
}
export interface Session {
  id: string;
  doc: Doc;
  steps: Step[];
  at: number;
  selection: Bitmap | null;
  view: View;
  /** The step that was last saved. */
  saved: number;
  /** Where it came from. */
  file: string;
}

const HISTORY = 100;
const HISTORY_BYTES = 700_000_000;

export class Studio {
  sessions: Session[] = [];
  now: Session | null = null;
  readonly gl: Compositor;
  readonly cache = new DrawCache();
  /** Shown instead of the document, while something is being tried. */
  private trial: Doc | null = null;
  private listeners = new Set<() => void>();
  private dirty: Rect | null | 'all' = 'all';
  private frame = 0;
  private notice = 0;
  /** Drawn over the picture after each frame. */
  overlay: () => void = () => {};
  /** Show the selection as a red veil. */
  veil = false;
  clipboard: { bitmap: string; x: number; y: number } | null = null;
  look = { board: [0.5, 0.5, 0.5] as readonly [number, number, number], light: [1, 1, 1] as readonly [number, number, number], dark: [0.8, 0.8, 0.8] as readonly [number, number, number] };
  private ants: { of: Bitmap; lines: [number, number][][] } | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.gl = new Compositor(canvas);
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => {
      this.gl.forget();
      this.refresh();
    });
  }
  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.gl.dispose();
    this.listeners.clear();
  }
  listen(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  /** Tells the panels, once for all changes of a moment. */
  tell(): void {
    if (this.notice) return;
    this.notice = 1;
    queueMicrotask(() => {
      this.notice = 0;
      for (const f of this.listeners) f();
    });
  }

  /* ------------------------------------------------------------------ documents -- */

  open(doc: Doc, file = ''): Session {
    const s: Session = { id: doc.id, doc, steps: [{ name: 'Open', doc, patches: [], selection: null }], at: 0, selection: null, view: { scale: 1, x: 0, y: 0, turn: 0 }, saved: 0, file };
    this.sessions = [...this.sessions, s];
    this.show(s);
    this.fitView();
    return s;
  }
  show(s: Session | null): void {
    this.trial = null;
    this.now = s;
    this.refresh();
    this.tell();
  }
  close(s: Session): void {
    this.sessions = this.sessions.filter((x) => x !== s);
    if (this.now === s) this.show(this.sessions[this.sessions.length - 1] ?? null);
    this.clean();
    this.tell();
  }
  get doc(): Doc {
    if (!this.now) throw new Error('No picture is open.');
    return this.now.doc;
  }
  get selection(): Bitmap | null {
    return this.now?.selection ?? null;
  }
  get active(): Layer | null {
    const d = this.now?.doc;
    return d ? findLayer(d.layers, d.active[d.active.length - 1] ?? '') : null;
  }
  get changed(): boolean {
    return !!this.now && this.now.saved !== this.now.at;
  }

  /** Lets go of pixels that no step, selection or clipboard uses. */
  private clean(): void {
    const live = new Set<string>(this.cache.ids());
    const layers = new Set<string>();
    for (const s of this.sessions) {
      if (s.selection) live.add(s.selection.id);
      for (const step of s.steps) {
        for (const id of bitmapsOf(step.doc)) live.add(id);
        if (step.selection) live.add(step.selection);
        walk(step.doc.layers, (l) => layers.add(l.id));
      }
      for (const id of bitmapsOf(s.doc)) live.add(id);
    }
    if (this.trial) for (const id of bitmapsOf(this.trial)) live.add(id);
    if (this.clipboard) live.add(this.clipboard.bitmap);
    this.cache.forget(layers);
    keepOnly(live);
  }

  /**
   * The document becomes this one, as a step with a name. `merge`: goes on with the last step when
   * that has the same key (dragging a slider is one step).
   */
  private lastKey = '';
  commit(name: string, doc: Doc, more: { patches?: Patch[]; selection?: Bitmap | null; changed?: Rect | null; merge?: string } = {}): void {
    const s = this.now;
    if (!s) return;
    this.trial = null;
    const selection = more.selection === undefined ? s.selection : more.selection;
    const last = s.steps[s.at];
    s.doc = doc;
    s.selection = selection;
    const step: Step = { name, doc, patches: more.patches ?? [], selection: selection?.id ?? null };
    if (more.merge && more.merge === this.lastKey && s.at > 0 && s.at === s.steps.length - 1 && last.name === name) {
      s.steps[s.at] = { ...step, patches: [...last.patches, ...step.patches] };
    } else {
      s.steps = [...s.steps.slice(0, s.at + 1), step];
      if (s.saved > s.at) s.saved = -1;
      s.at++;
    }
    this.lastKey = more.merge ?? '';
    // Old steps go when there are many, or when they need much memory.
    let bytes = s.steps.reduce((n, x) => n + patchSize(x.patches), 0);
    while (s.steps.length > HISTORY + 1 || (s.steps.length > 3 && bytes > HISTORY_BYTES)) {
      bytes -= patchSize(s.steps[1].patches);
      s.steps = [{ ...s.steps[1], patches: [] }, ...s.steps.slice(2)];
      s.at--;
      s.saved = Math.max(-1, s.saved - 1);
    }
    this.clean();
    this.refresh(more.changed);
    this.tell();
  }
  /** Goes to any step. */
  jump(to: number): void {
    const s = this.now;
    if (!s || to < 0 || to >= s.steps.length || to === s.at) return;
    this.trial = null;
    if (to < s.at) for (let i = s.at; i > to; i--) applyPatches(s.steps[i].patches, 'before');
    else for (let i = s.at + 1; i <= to; i++) applyPatches(s.steps[i].patches, 'after');
    s.at = to;
    s.doc = s.steps[to].doc;
    const sel = s.steps[to].selection;
    s.selection = sel && hasBitmap(sel) ? bitmap(sel) : null;
    this.lastKey = '';
    this.refresh();
    this.tell();
  }
  undo(): void {
    if (this.now) this.jump(this.now.at - 1);
  }
  redo(): void {
    if (this.now) this.jump(this.now.at + 1);
  }
  /** Which layers are worked on is no step. */
  activate(ids: readonly string[]): void {
    const s = this.now;
    if (!s) return;
    s.doc = { ...s.doc, active: [...ids] };
    s.steps[s.at] = { ...s.steps[s.at], doc: { ...s.steps[s.at].doc, active: [...ids] } };
    this.lastKey = '';
    this.tell();
    this.overlay();
  }

  /* --------------------------------------------------------------------- screen -- */

  /** Shows this instead of the document until something is committed; null goes back. */
  try(doc: Doc | null, changed?: Rect | null): void {
    this.trial = doc;
    this.refresh(changed);
  }
  get shown(): Doc | null {
    return this.trial ?? this.now?.doc ?? null;
  }
  readonly drawn: Drawn = (l) => {
    if (l.kind === 'raster') return hasBitmap(l.bitmap) ? { bitmap: bitmap(l.bitmap), matrix: l.matrix, x: l.x, y: l.y } : null;
    if (l.kind === 'text' || l.kind === 'shape') return this.cache.get(l);
    return null;
  };
  refresh(r?: Rect | null): void {
    this.dirty = this.dirty === 'all' || !r ? 'all' : union(this.dirty, r);
    this.draw();
  }
  /** The next frame, whatever asked for it. */
  draw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }
  private composed: Doc | null = null;
  paint(): void {
    const s = this.now;
    const doc = this.shown;
    if (!s || !doc) return;
    if (this.dirty) {
      this.gl.compose(doc, this.drawn, this.dirty === 'all' || this.composed?.width !== doc.width || this.composed?.height !== doc.height ? null : this.dirty);
      this.composed = doc;
      this.dirty = null;
    }
    const dpr = this.canvas.width / Math.max(1, this.canvas.clientWidth);
    const back = times(invert(this.toScreen()), zoom(1 / dpr));
    this.gl.present(back, s.view.scale * dpr, this.look, this.veil && s.selection ? { bitmap: s.selection, colour: [0.9, 0.1, 0.1, 0.5] } : null);
    this.overlay();
  }
  /** From the document to CSS pixels of the canvas. */
  toScreen(): Matrix {
    const s = this.now;
    if (!s) return ONE;
    const { view, doc } = s;
    const a = (view.turn * Math.PI) / 180;
    return chain(
      shift(this.canvas.clientWidth / 2 + view.x, this.canvas.clientHeight / 2 + view.y),
      [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1],
      zoom(view.scale),
      shift(-doc.width / 2, -doc.height / 2),
    );
  }
  toDoc(x: number, y: number): XY {
    return apply(invert(this.toScreen()), x, y);
  }
  fitView(most = 1): void {
    const s = this.now;
    if (!s) return;
    const [w, h] = [Math.max(50, this.canvas.clientWidth - 48), Math.max(50, this.canvas.clientHeight - 48)];
    const a = (s.view.turn * Math.PI) / 180;
    const [dw, dh] = [Math.abs(Math.cos(a)) * s.doc.width + Math.abs(Math.sin(a)) * s.doc.height, Math.abs(Math.sin(a)) * s.doc.width + Math.abs(Math.cos(a)) * s.doc.height];
    s.view = { ...s.view, scale: Math.min(most, w / dw, h / dh), x: 0, y: 0 };
    this.draw();
    this.tell();
  }
  /** Larger or smaller around a place of the screen (the middle by itself). */
  zoomTo(scale: number, x = this.canvas.clientWidth / 2, y = this.canvas.clientHeight / 2): void {
    const s = this.now;
    if (!s) return;
    const next = Math.max(0.01, Math.min(64, scale));
    const k = next / s.view.scale;
    const [cx, cy] = [x - this.canvas.clientWidth / 2, y - this.canvas.clientHeight / 2];
    s.view = { ...s.view, scale: next, x: cx - (cx - s.view.x) * k, y: cy - (cy - s.view.y) * k };
    this.draw();
    this.tell();
  }
  pan(dx: number, dy: number): void {
    const s = this.now;
    if (!s) return;
    s.view = { ...s.view, x: s.view.x + dx, y: s.view.y + dy };
    this.draw();
  }
  /** The lines around the selection. */
  antLines(): [number, number][][] {
    const s = this.selection;
    if (!s) return [];
    if (this.ants?.of !== s) this.ants = { of: s, lines: outline(s, contentBox(s) ?? undefined) };
    return this.ants.lines;
  }

  /* --------------------------------------------------------------------- pixels -- */

  /** What some layers look like together, at the size of the document. */
  render(layers: readonly Layer[], part?: Rect, size: { width: number; height: number } = this.doc): Uint8ClampedArray {
    const out = this.gl.render(size, layers, this.drawn, part);
    this.dirty = 'all';
    this.draw();
    return out;
  }
  /** Everything as one picture. */
  flat(part?: Rect): Uint8ClampedArray {
    return this.render(this.doc.layers, part);
  }
  /** A layer's look by itself, cut to where it has something. */
  private solo(l: Layer, size: { width: number; height: number } = this.doc, more: Partial<Layer> = {}): { bitmap: Bitmap; x: number; y: number } | null {
    const data = this.render([{ ...l, visible: true, opacity: 1, blend: 'normal', clip: false, ...more } as Layer], undefined, size);
    const all = putBitmap({ width: size.width, height: size.height, channels: 4, data });
    const box = contentBox(all);
    if (!box) return null;
    if (box.w === size.width && box.h === size.height) return { bitmap: all, x: 0, y: 0 };
    return { bitmap: putBitmap({ width: box.w, height: box.h, channels: 4, data: copyOut(all, box) }), x: box.x, y: box.y };
  }

  /**
   * The active layer ready to be painted on: with room for the whole picture, no matrix. A layer
   * that is no picture gives null.
   */
  paintable(id = this.active?.id): { layer: Layer; bitmap: Bitmap } | null {
    const l = id ? findLayer(this.doc.layers, id) : null;
    if (l?.kind !== 'raster' || l.matrix) return null;
    const b = bitmap(l.bitmap);
    const { width, height } = this.doc;
    if (l.x <= 0 && l.y <= 0 && l.x + b.width >= width && l.y + b.height >= height) return { layer: l, bitmap: b };
    // Grown to cover the picture; this is part of the stroke's own step.
    const r = union(rect(l.x, l.y, b.width, b.height), rect(0, 0, width, height)) as Rect;
    const grown = reframe(b, l.x - r.x, l.y - r.y, r.w, r.h);
    const s = this.now as Session;
    const layer = { ...l, bitmap: grown.id, x: r.x, y: r.y };
    s.doc = changeLayer(s.doc, l.id, () => layer);
    return { layer, bitmap: grown };
  }

  /** Lays a colour or another picture over the selected part of a layer (or its mask). */
  fill(
    what: { colour: string } | { pixels: (x: number, y: number) => readonly [number, number, number, number] } | null,
    name: string,
    options: { opacity?: number; mask?: boolean; keepAlpha?: boolean } = {},
  ): boolean {
    const s = this.now;
    const l = this.active;
    if (!s || !l) return false;
    const toMask = options.mask && l.mask;
    const target = toMask
      ? { bitmap: bitmap(toMask.bitmap), x: 0, y: 0 }
      : (() => {
          const p = this.paintable();
          return p ? { bitmap: p.bitmap, x: p.layer.x, y: p.layer.y } : null;
        })();
    if (!target) return false;
    const b = target.bitmap;
    const sel = s.selection;
    const area = intersect(sel ? (contentBox(sel) as Rect) : rect(0, 0, s.doc.width, s.doc.height), rect(target.x, target.y, b.width, b.height));
    if (isEmpty(area)) return false;
    const own = { ...area, x: area.x - target.x, y: area.y - target.y };
    const painting = new Painting(b);
    painting.about(own);
    const solid = what && 'colour' in what ? rgb(what.colour).map((v) => v * 255) : null;
    const k = options.opacity ?? 1;
    for (let y = 0; y < own.h; y++)
      for (let x = 0; x < own.w; x++) {
        const [dx, dy] = [area.x + x, area.y + y];
        const m = (sel ? sel.data[dy * sel.width + dx] / 255 : 1) * k;
        if (m <= 0) continue;
        const i = ((own.y + y) * b.width + own.x + x) * b.channels;
        if (b.channels === 1) {
          const c = solid ?? (what && 'pixels' in what ? what.pixels(dx, dy) : [0, 0, 0, 255]);
          const v = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
          b.data[i] += (v - b.data[i]) * m;
          continue;
        }
        if (!what) {
          b.data[i + 3] *= 1 - m;
          continue;
        }
        const c = solid ?? ((what as { pixels: (x: number, y: number) => readonly number[] }).pixels(dx, dy) as readonly number[]);
        const sa = ((solid ? 255 : c[3]) / 255) * m;
        const pa = b.data[i + 3] / 255;
        if (options.keepAlpha || l.lockAlpha) {
          if (pa > 0) for (let z = 0; z < 3; z++) b.data[i + z] += (c[z] - b.data[i + z]) * sa;
          continue;
        }
        const na = sa + pa - sa * pa;
        if (na > 0) for (let z = 0; z < 3; z++) b.data[i + z] = (c[z] * sa + b.data[i + z] * pa * (1 - sa)) / na;
        b.data[i + 3] = na * 255;
      }
    copyIn(b, own, copyOut(b, own));
    this.commit(name, s.doc, { patches: painting.done(), changed: area });
    return true;
  }
  clear(): boolean {
    return this.fill(null, 'Clear');
  }

  /* --------------------------------------------------------------------- layers -- */

  add(layer: Layer, name: string): void {
    const d = insertAbove(this.doc, layer, this.active?.id ?? null);
    this.commit(name, { ...d, active: [layer.id] });
  }
  addEmpty(): void {
    this.add(rasterLayer(this.fresh('Layer'), newBitmap(this.doc.width, this.doc.height).id), 'New layer');
  }
  fresh(word: string): string {
    let n = 1;
    const names = new Set<string>();
    walk(this.doc.layers, (l) => names.add(l.name));
    while (names.has(`${word} ${n}`)) n++;
    return `${word} ${n}`;
  }
  change(id: string, name: string, change: (l: Layer) => Layer, merge?: string): void {
    this.commit(name, changeLayer(this.doc, id, change), { merge: merge && `${merge} ${id}` });
  }
  remove(ids: readonly string[] = this.doc.active): void {
    const d = this.doc;
    const place = placeOf(d.layers, ids[0] ?? '');
    const next = removeLayers(d, new Set(ids));
    if (!place || next.layers === d.layers) return;
    const beside = place.list[place.at - 1] ?? place.list[place.at + 1] ?? place.parent;
    const active = beside && !ids.includes(beside.id) ? [beside.id] : next.layers.length ? [next.layers[next.layers.length - 1].id] : [];
    this.commit(ids.length > 1 ? 'Delete layers' : 'Delete layer', { ...next, active, frames: next.frames.filter((f) => !ids.includes(f.layer)) });
  }
  /** A copy with pixels of its own. */
  private copyOf(l: Layer, name = l.name): Layer {
    const mask = l.mask ? { ...l.mask, bitmap: cloneBitmap(bitmap(l.mask.bitmap)).id } : null;
    const base = { ...l, id: newId(), name, mask };
    if (base.kind === 'raster') return { ...base, bitmap: cloneBitmap(bitmap(base.bitmap)).id };
    if (base.kind === 'group') return { ...base, layers: base.layers.map((x) => this.copyOf(x)) };
    return base;
  }
  duplicate(): void {
    const d = this.doc;
    const list = d.active.map((id) => findLayer(d.layers, id)).filter((l): l is Layer => !!l);
    let next = d;
    const made: string[] = [];
    for (const l of list) {
      const copy = this.copyOf(l, `${l.name} copy`);
      made.push(copy.id);
      next = insertAbove(next, copy, l.id);
    }
    if (made.length) this.commit('Duplicate', { ...next, active: made });
  }
  group(): void {
    const d = this.doc;
    const ids = new Set(d.active);
    const list: Layer[] = [];
    walk(d.layers, (l, p) => {
      if (ids.has(l.id) && !(p && ids.has(p.id))) list.push(l);
    });
    if (!list.length) {
      this.add(groupLayer(this.fresh('Group')), 'New group');
      return;
    }
    const own = groupLayer(this.fresh('Group'), list);
    const top = list[list.length - 1].id;
    const layers = mapLayers(d.layers, (l) => (l.id === top ? own : ids.has(l.id) ? null : l));
    this.commit('Group', { ...d, layers, active: [own.id] });
  }
  ungroup(): void {
    const l = this.active;
    if (l?.kind !== 'group') return;
    this.commit('Ungroup', { ...this.doc, layers: mapLayers(this.doc.layers, (x) => (x.id === l.id ? l.layers : x)), active: l.layers.map((x) => x.id) });
  }
  /** One layer from several: the chosen ones, or the active with the one below it. */
  merge(): void {
    const d = this.doc;
    let list = d.active.map((id) => findLayer(d.layers, id)).filter((l): l is Layer => !!l);
    if (list.length === 1 && list[0].kind !== 'group') {
      const place = placeOf(d.layers, list[0].id);
      const below = place?.list[place.at - 1];
      if (!below) return;
      list = [below, list[0]];
    }
    if (!list.length) return;
    const ids = new Set(list.map((l) => l.id));
    const order: Layer[] = [];
    walk(d.layers, (l) => {
      if (ids.has(l.id)) order.push(l);
    });
    const data = this.render(order);
    const all = putBitmap({ width: d.width, height: d.height, channels: 4, data });
    const box = contentBox(all) ?? rect(0, 0, 1, 1);
    const made = rasterLayer(order[0].name, putBitmap({ width: box.w, height: box.h, channels: 4, data: copyOut(all, box) }).id, { x: box.x, y: box.y });
    this.commit('Merge', { ...d, layers: mapLayers(d.layers, (l) => (l.id === order[0].id ? made : ids.has(l.id) ? null : l)), active: [made.id] });
  }
  /** Everything that is seen as a new layer on top, or in place of the rest. */
  stamp(replace: boolean): void {
    const d = this.doc;
    const made = rasterLayer(replace ? 'Background' : this.fresh('Merged'), putBitmap({ width: d.width, height: d.height, channels: 4, data: this.flat() }).id);
    this.commit(replace ? 'Flatten' : 'Merged copy', { ...d, layers: replace ? [made] : [...d.layers, made], active: [made.id], frames: replace ? [] : d.frames });
  }
  /** Text, shapes, smart layers and layer filters become plain pixels. */
  rasterise(id = this.active?.id): void {
    const l = id ? findLayer(this.doc.layers, id) : null;
    if (!l || l.kind === 'adjust') return;
    const got = this.solo(l, this.doc, { mask: null, effects: [] });
    const made = rasterLayer(l.name, got?.bitmap.id ?? newBitmap(1, 1).id, {
      visible: l.visible,
      opacity: l.opacity,
      blend: l.blend === 'pass' ? 'normal' : l.blend,
      clip: l.clip,
      mask: l.mask,
      effects: l.effects,
      x: got?.x ?? 0,
      y: got?.y ?? 0,
    });
    this.commit('To pixels', { ...this.doc, layers: mapLayers(this.doc.layers, (x) => (x.id === l.id ? made : x)), active: [made.id] });
  }
  /** A smart layer keeps its pixels whatever is done to its size and place. */
  toSmart(id = this.active?.id): void {
    const l = id ? findLayer(this.doc.layers, id) : null;
    if (!l) return;
    if (l.kind === 'raster') {
      if (!l.matrix) this.change(l.id, 'Smart layer', (x) => ({ ...x, matrix: shift(l.x, l.y), x: 0, y: 0 }) as Layer);
      return;
    }
    const got = this.solo(l, this.doc, { mask: null, effects: [], filters: [] });
    if (!got) return;
    const made = rasterLayer(l.name, got.bitmap.id, {
      visible: l.visible,
      opacity: l.opacity,
      blend: l.blend === 'pass' ? 'normal' : l.blend,
      clip: l.clip,
      mask: l.mask,
      effects: l.effects,
      filters: l.filters,
      matrix: shift(got.x, got.y),
    });
    this.commit('Smart layer', { ...this.doc, layers: mapLayers(this.doc.layers, (x) => (x.id === l.id ? made : x)), active: [made.id] });
  }

  /** The box of a layer in the document, before its filters and effects. */
  boxOf(l: Layer): { matrix: Matrix; width: number; height: number } | null {
    if (l.kind === 'raster') {
      const b = bitmap(l.bitmap);
      if (l.matrix) return { matrix: l.matrix, width: b.width, height: b.height };
      const box = contentBox(b);
      return box ? { matrix: shift(l.x + box.x, l.y + box.y), width: box.w, height: box.h } : null;
    }
    if (l.kind === 'text' || l.kind === 'shape') {
      const box =
        l.kind === 'text'
          ? (() => {
              const t = textBox(l.style);
              return { x: t.left, y: 0, w: t.width, h: t.height };
            })()
          : DrawCache.box(l);
      return { matrix: chain(l.matrix ?? shift(l.x, l.y), shift(box.x, box.y)), width: Math.max(1, box.w), height: Math.max(1, box.h) };
    }
    if (l.kind === 'group') {
      const points: XY[] = [];
      walk(l.layers, (x) => {
        const b = x.kind === 'group' || !x.visible ? null : this.boxOf(x);
        if (b) points.push(...corners(b.matrix, b.width, b.height));
      });
      if (!points.length) return null;
      const r = boundsOf(points);
      return { matrix: shift(r.x, r.y), width: Math.max(1, r.w), height: Math.max(1, r.h) };
    }
    return null;
  }
  move(dx: number, dy: number, ids: readonly string[] = this.doc.active, doc = this.doc): Doc {
    return this.transformed(shift(Math.round(dx), Math.round(dy)), ids, false, doc);
  }
  /** A layer after a matrix is laid over it; `bake` turns plain pixels into new ones. */
  private placed(l: Layer, m: Matrix, bake: boolean): Layer {
    const { width, height } = this.doc;
    const mask =
      l.mask?.linked && !isShift(m)
        ? { ...l.mask, bitmap: warpMask(bitmap(l.mask.bitmap), invert(m), width, height).id }
        : l.mask?.linked
          ? { ...l.mask, bitmap: reframe(bitmap(l.mask.bitmap), m[2], m[5], width, height).id }
          : l.mask;
    if (l.kind === 'group') return { ...l, mask, layers: l.layers.map((x) => this.placed(x, m, bake)) };
    if (l.kind === 'raster') {
      if (l.matrix) return { ...l, mask, matrix: times(m, l.matrix) };
      if (isShift(m)) return { ...l, mask, x: l.x + m[2], y: l.y + m[5] };
      const own = { ...l, mask, matrix: times(m, shift(l.x, l.y)), x: 0, y: 0 };
      if (!bake) return own;
      return this.baked(own, l);
    }
    if (l.kind === 'text' || l.kind === 'shape') {
      if (!l.matrix && isShift(m)) return { ...l, mask, x: l.x + m[2], y: l.y + m[5] };
      return { ...l, mask, matrix: times(m, l.matrix ?? shift(l.x, l.y)), x: 0, y: 0 };
    }
    return { ...l, mask };
  }
  /** The pixels a matrix gives, with everything that hangs over the picture's edge kept. */
  private baked(l: Layer & { kind: 'raster' }, plain: Layer & { kind: 'raster' }): Layer {
    const b = bitmap(l.bitmap);
    const box = whole(boundsOf(corners(l.matrix ?? ONE, b.width, b.height)));
    const most = this.gl.maxSize;
    const room = intersect(box, rect(-most / 4, -most / 4, this.doc.width + most / 2, this.doc.height + most / 2));
    const size = { width: Math.max(1, Math.min(most, room.w)), height: Math.max(1, Math.min(most, room.h)) };
    const data = this.gl.render(size, [{ ...rasterLayer('', l.bitmap), matrix: times(shift(-room.x, -room.y), l.matrix ?? ONE) }], this.drawn);
    this.dirty = 'all';
    this.composed = null;
    const all = putBitmap({ width: size.width, height: size.height, channels: 4, data });
    const cut = contentBox(all);
    if (!cut) return { ...plain, bitmap: newBitmap(1, 1).id, x: 0, y: 0 };
    return { ...plain, mask: l.mask, bitmap: putBitmap({ width: cut.w, height: cut.h, channels: 4, data: copyOut(all, cut) }).id, x: room.x + cut.x, y: room.y + cut.y };
  }
  /** Layers with a matrix over them: tried while dragging, or for good. */
  transformed(m: Matrix, ids: readonly string[], bake: boolean, doc = this.doc): Doc {
    const chosen = new Set(ids);
    return { ...doc, layers: mapLayers(doc.layers, (l) => (chosen.has(l.id) ? this.placed(l, m, bake) : l)) };
  }
  /** Lays one plain picture on another and takes it out of the list: pixels that were lifted come down again. */
  sink(doc: Doc, from: string, into: string): Doc {
    const a = findLayer(doc.layers, from);
    const b = findLayer(doc.layers, into);
    if (a?.kind !== 'raster' || b?.kind !== 'raster' || a.matrix || b.matrix) return doc;
    const [up, low] = [bitmap(a.bitmap), bitmap(b.bitmap)];
    const box = union(rect(a.x, a.y, up.width, up.height), rect(b.x, b.y, low.width, low.height)) as Rect;
    const out = reframe(low, b.x - box.x, b.y - box.y, box.w, box.h);
    for (let y = 0; y < up.height; y++)
      for (let x = 0; x < up.width; x++) {
        const i = (y * up.width + x) * 4;
        const sa = up.data[i + 3] / 255;
        if (!sa) continue;
        const o = ((a.y - box.y + y) * box.w + a.x - box.x + x) * 4;
        const pa = out.data[o + 3] / 255;
        const na = sa + pa - sa * pa;
        for (let z = 0; z < 3; z++) out.data[o + z] = (up.data[i + z] * sa + out.data[o + z] * pa * (1 - sa)) / na;
        out.data[o + 3] = na * 255;
      }
    return changeLayer(removeLayers(doc, new Set([from])), into, (l) => ({ ...l, bitmap: out.id, x: box.x, y: box.y }) as Layer);
  }

  /** Selected pixels on a layer of their own; `cut` takes them out of the old one. */
  lift(cut: boolean): { doc: Doc; id: string } | null {
    const s = this.now;
    const l = this.active;
    if (!s?.selection || !l || l.kind === 'adjust' || l.kind === 'group') return null;
    const got = this.solo(l, this.doc, { mask: null, effects: [], filters: [] });
    if (!got) return null;
    const sel = s.selection;
    const b = got.bitmap;
    for (let y = 0; y < b.height; y++)
      for (let x = 0; x < b.width; x++) {
        const [dx, dy] = [got.x + x, got.y + y];
        b.data[(y * b.width + x) * 4 + 3] *= dx < 0 || dy < 0 || dx >= sel.width || dy >= sel.height ? 0 : sel.data[dy * sel.width + dx] / 255;
      }
    const box = contentBox(b);
    if (!box) return null;
    const made = rasterLayer(this.fresh('Layer'), putBitmap({ width: box.w, height: box.h, channels: 4, data: copyOut(b, box) }).id, { x: got.x + box.x, y: got.y + box.y });
    let doc = this.doc;
    if (cut && l.kind === 'raster' && !l.matrix) {
      const left = cloneBitmap(bitmap(l.bitmap));
      for (let y = 0; y < left.height; y++)
        for (let x = 0; x < left.width; x++) {
          const [dx, dy] = [l.x + x, l.y + y];
          if (dx >= 0 && dy >= 0 && dx < sel.width && dy < sel.height) left.data[(y * left.width + x) * 4 + 3] *= 1 - sel.data[dy * sel.width + dx] / 255;
        }
      doc = changeLayer(doc, l.id, (x) => ({ ...x, bitmap: left.id }) as Layer);
    }
    return { doc: { ...insertAbove(doc, made, l.id), active: [made.id] }, id: made.id };
  }
  copy(merged = false): boolean {
    const s = this.now;
    if (!s) return false;
    const l = this.active;
    let b: Bitmap;
    let at: XY = { x: 0, y: 0 };
    if (merged || !l || l.kind === 'adjust') b = putBitmap({ width: s.doc.width, height: s.doc.height, channels: 4, data: this.flat() });
    else {
      const got = this.solo(l, this.doc, { mask: l.mask });
      if (!got) return false;
      b = got.bitmap;
      at = got;
    }
    if (s.selection) {
      const sel = s.selection;
      const own = cloneBitmap(b);
      for (let y = 0; y < b.height; y++)
        for (let x = 0; x < b.width; x++) {
          const [dx, dy] = [at.x + x, at.y + y];
          own.data[(y * b.width + x) * 4 + 3] *= dx < 0 || dy < 0 || dx >= sel.width || dy >= sel.height ? 0 : sel.data[dy * sel.width + dx] / 255;
        }
      b = own;
    }
    const box = contentBox(b);
    if (!box) return false;
    this.clipboard = { bitmap: putBitmap({ width: box.w, height: box.h, channels: 4, data: copyOut(b, box) }).id, x: at.x + box.x, y: at.y + box.y };
    return true;
  }
  paste(b?: Bitmap): void {
    const from = b ? { bitmap: b.id, x: Math.round((this.doc.width - b.width) / 2), y: Math.round((this.doc.height - b.height) / 2) } : this.clipboard;
    if (!from || !hasBitmap(from.bitmap)) return;
    this.add(rasterLayer(this.fresh('Layer'), cloneBitmap(bitmap(from.bitmap)).id, { x: from.x, y: from.y }), 'Paste');
  }

  /* ---------------------------------------------------------------------- masks -- */

  addMask(how: 'show' | 'hide' | 'selection' | 'selection-out'): void {
    const l = this.active;
    if (!l || l.mask) return;
    const { width, height } = this.doc;
    const s = this.selection;
    const m = (how === 'selection' || how === 'selection-out') && s ? (how === 'selection' ? cloneBitmap(s) : inverted(s)) : how === 'hide' ? newBitmap(width, height, 1) : everything(width, height);
    this.commit(
      'Add mask',
      changeLayer(this.doc, l.id, (x) => ({ ...x, mask: { bitmap: m.id, on: true, linked: true } })),
      { selection: how.startsWith('selection') ? null : undefined },
    );
  }
  dropMask(apply: boolean): void {
    const l = this.active;
    if (!l?.mask) return;
    if (apply && l.kind === 'raster' && !l.matrix) {
      const b = cloneBitmap(bitmap(l.bitmap));
      const m = bitmap(l.mask.bitmap);
      for (let y = 0; y < b.height; y++)
        for (let x = 0; x < b.width; x++) {
          const [dx, dy] = [l.x + x, l.y + y];
          b.data[(y * b.width + x) * 4 + 3] *= dx < 0 || dy < 0 || dx >= m.width || dy >= m.height ? 0 : m.data[dy * m.width + dx] / 255;
        }
      this.change(l.id, 'Apply mask', (x) => ({ ...x, mask: null, bitmap: b.id }) as Layer);
    } else this.change(l.id, 'Delete mask', (x) => ({ ...x, mask: null }));
  }

  /* ----------------------------------------------------------- adjustments, filters -- */

  /** An adjustment or filter as a layer above the active one, showing only where something is selected. */
  adjust(effect: string, values: Values, name: string, clip = false): void {
    const s = this.selection;
    const l = adjustLayer(name, effect, values, { clip, mask: s ? { bitmap: cloneBitmap(s).id, on: true, linked: true } : null });
    const d = insertAbove(this.doc, l, this.active?.id ?? null);
    this.commit(name, { ...d, active: [l.id] }, { selection: null });
  }
  /** The document with the effect on the active layer, still to be decided on. */
  withFilter(effect: string, values: Values, id: string): Doc {
    const s = this.selection;
    const f: LayerFilter = { id: 'trial', effect, values, on: true, mask: s?.id ?? null };
    return changeLayer(this.doc, id, (l) => ({ ...l, filters: [...l.filters, f] }));
  }
  /** Works an effect into the active layer's pixels, or keeps it there as something changeable. */
  filter(effect: string, values: Values, name: string, keep: boolean): void {
    const l = this.active;
    if (!l) return;
    if (keep || l.kind !== 'raster' || l.matrix) {
      const s = this.selection;
      this.change(l.id, name, (x) => ({ ...x, filters: [...x.filters, { id: newId(), effect, values, on: true, mask: s ? cloneBitmap(s).id : null }] }));
      return;
    }
    // Room for what spreads beyond the layer's old edge.
    const reach = filterOf(effect)?.reach(values) ?? 0;
    const { width, height } = this.doc;
    const b = bitmap(l.bitmap);
    const s = this.selection;
    const all = union(rect(l.x, l.y, b.width, b.height), rect(0, 0, width, height)) as Rect;
    const room = Number.isFinite(reach) ? intersect(grow(rect(l.x, l.y, b.width, b.height), reach), all) : all;
    void room;
    const data = this.render([
      { ...l, visible: true, opacity: 1, blend: 'normal', clip: false, mask: null, effects: [], filters: [...l.filters, { id: 't', effect, values, on: true, mask: s?.id ?? null }] },
    ]);
    const made = putBitmap({ width, height, channels: 4, data });
    this.commit(
      name,
      changeLayer(this.doc, l.id, (x) => ({ ...x, bitmap: made.id, x: 0, y: 0, filters: [] }) as Layer),
    );
  }
  /** Brightness counts of each channel, for the levels and the histogram panel. */
  histogram(data: Uint8ClampedArray = this.flat()): { all: Uint32Array; red: Uint32Array; green: Uint32Array; blue: Uint32Array } {
    const h = { all: new Uint32Array(256), red: new Uint32Array(256), green: new Uint32Array(256), blue: new Uint32Array(256) };
    const step = Math.max(1, Math.floor(data.length / 4 / 2_000_000)) * 4;
    for (let i = 0; i < data.length; i += step) {
      if (data[i + 3] < 8) continue;
      h.red[data[i]]++;
      h.green[data[i + 1]]++;
      h.blue[data[i + 2]]++;
      h.all[((data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000) | 0]++;
    }
    return h;
  }

  /* ------------------------------------------------------------------ selections -- */

  select(mask: Uint8ClampedArray | null, how: Combine = 'new', name = 'Select'): void {
    const { width, height } = this.doc;
    const next = mask ? combine(this.selection, mask, how, width, height) : null;
    if (!next && !this.selection) return;
    this.commit(next ? name : 'Deselect', this.doc, { selection: next, changed: rect(0, 0, 1, 1) });
  }
  selectAll(): void {
    this.commit('Select all', this.doc, { selection: everything(this.doc.width, this.doc.height), changed: rect(0, 0, 1, 1) });
  }
  invertSelection(): void {
    const s = this.selection;
    const next = s ? inverted(s) : everything(this.doc.width, this.doc.height);
    this.commit('Invert selection', this.doc, { selection: contentBox(next) ? next : null, changed: rect(0, 0, 1, 1) });
  }
  reshape(how: 'grow' | 'shrink' | 'feather' | 'smooth' | 'border', by: number): void {
    const s = this.selection;
    if (!s) return;
    const { width: w, height: h, data } = s;
    const m =
      how === 'feather' ? feather(data, w, h, by) : how === 'smooth' ? smoothMask(data, w, h, by) : how === 'border' ? borderMask(data, w, h, by) : resizeMask(data, w, h, how === 'grow' ? by : -by);
    this.select(m, 'new', { grow: 'Grow selection', shrink: 'Shrink selection', feather: 'Feather', smooth: 'Smooth selection', border: 'Border' }[how]);
  }
  /** Where a layer has something. */
  selectLayer(l: Layer, how: Combine = 'new'): void {
    if (l.mask && l.kind === 'adjust') this.select(bitmap(l.mask.bitmap).data, how, 'Select mask');
    else this.select(alphaOf(this.render([{ ...l, visible: true, opacity: 1, blend: 'normal', clip: false, effects: [] }])), how, 'Select layer');
  }

  /* --------------------------------------------------------------- the whole picture -- */

  private everyMask(change: (b: Bitmap) => Bitmap, doc: Doc): Pick<Doc, 'layers' | 'channels'> {
    const m = (id: string) => change(bitmap(id)).id;
    return {
      channels: doc.channels.map((c) => ({ ...c, bitmap: m(c.bitmap) })),
      layers: mapLayers(doc.layers, (l) => {
        if (!l.mask && !l.filters.some((f) => f.mask)) return l;
        const next = { ...l, mask: l.mask ? { ...l.mask, bitmap: m(l.mask.bitmap) } : null, filters: l.filters.map((f) => (f.mask ? { ...f, mask: m(f.mask) } : f)) };
        // Marked as new, so that the layers inside are visited as well.
        return next.kind === 'group' ? { ...next, layers: this.everyMask(change, { ...doc, layers: next.layers, channels: [] }).layers } : next;
      }),
    };
  }
  resizeImage(width: number, height: number, method: Method, dpi = this.doc.dpi): void {
    const d = this.doc;
    const [kx, ky] = [width / d.width, height / d.height];
    if (kx === 1 && ky === 1) {
      this.commit('Resolution', { ...d, dpi });
      return;
    }
    const m = zoom(kx, ky);
    const with1 = this.everyMask((b) => resize(b, width, height, method), d);
    const one = (l: Layer): Layer => {
      if (l.kind === 'group') return { ...l, layers: l.layers.map(one) };
      const effects = l.effects.map((e) => ('size' in e ? { ...e, size: e.size * Math.sqrt(kx * ky), ...('distance' in e ? { distance: e.distance * Math.sqrt(kx * ky) } : {}) } : e));
      if (l.kind === 'raster') {
        if (l.matrix) return { ...l, effects, matrix: times(m, l.matrix) };
        const b = bitmap(l.bitmap);
        const [x0, y0] = [Math.round(l.x * kx), Math.round(l.y * ky)];
        const [w, h] = [Math.max(1, Math.round((l.x + b.width) * kx) - x0), Math.max(1, Math.round((l.y + b.height) * ky) - y0)];
        return { ...l, effects, bitmap: resize(b, w, h, method).id, x: x0, y: y0 };
      }
      if (l.kind === 'text' || l.kind === 'shape') return { ...l, effects, matrix: times(m, l.matrix ?? shift(l.x, l.y)), x: 0, y: 0 };
      return { ...l, effects };
    };
    this.commit(
      'Image size',
      { ...d, ...with1, layers: with1.layers.map(one), width, height, dpi, guides: d.guides.map((g) => ({ ...g, at: g.at * (g.axis === 'x' ? kx : ky) })) },
      { selection: null },
    );
    this.fitView();
  }
  /** Another frame around the same picture. */
  recanvas(x: number, y: number, width: number, height: number, name = 'Canvas size', drop = false): void {
    const d = this.doc;
    const m = shift(-x, -y);
    const masks = this.everyMask((b) => reframe(b, -x, -y, width, height), d);
    const one = (l: Layer): Layer => {
      if (l.kind === 'group') return { ...l, layers: l.layers.map(one) };
      if (l.kind === 'raster') {
        if (l.matrix) return { ...l, matrix: times(m, l.matrix) };
        if (!drop) return { ...l, x: l.x - x, y: l.y - y };
        return { ...l, bitmap: reframe(bitmap(l.bitmap), l.x - x, l.y - y, width, height).id, x: 0, y: 0 };
      }
      if (l.kind === 'text' || l.kind === 'shape') return l.matrix ? { ...l, matrix: times(m, l.matrix) } : { ...l, x: l.x - x, y: l.y - y };
      return l;
    };
    this.commit(name, { ...d, ...masks, layers: masks.layers.map(one), width, height, guides: d.guides.map((g) => ({ ...g, at: g.at - (g.axis === 'x' ? x : y) })) }, { selection: null });
    this.fitView();
  }
  turnImage(how: Turn): void {
    const d = this.doc;
    const side = how === 'right' || how === 'left';
    const m = turnMatrix(how, d.width, d.height);
    const masks = this.everyMask((b) => turn(b, how), d);
    const one = (l: Layer): Layer => {
      if (l.kind === 'group') return { ...l, layers: l.layers.map(one) };
      if (l.kind === 'raster') {
        if (l.matrix) return { ...l, matrix: times(m, l.matrix) };
        const b = bitmap(l.bitmap);
        const c = boundsOf([apply(m, l.x, l.y), apply(m, l.x + b.width, l.y + b.height)]);
        return { ...l, bitmap: turn(b, how).id, x: Math.round(c.x), y: Math.round(c.y) };
      }
      if (l.kind === 'text' || l.kind === 'shape') return { ...l, matrix: times(m, l.matrix ?? shift(l.x, l.y)), x: 0, y: 0 };
      return l;
    };
    this.commit(
      how === 'across' || how === 'down' ? 'Flip picture' : 'Turn picture',
      { ...d, ...masks, layers: masks.layers.map(one), width: side ? d.height : d.width, height: side ? d.width : d.height, guides: [] },
      { selection: null },
    );
    this.fitView();
  }
  /** Cuts to a box that may be turned (the crop tool) or to four corners seen at an angle. */
  cropTo(quad: readonly XY[], width: number, height: number): void {
    const straight =
      quad[0].y === quad[1].y &&
      quad[0].x === quad[3].x &&
      quad[1].x === quad[2].x &&
      quad.every((p) => Number.isInteger(p.x) && Number.isInteger(p.y)) &&
      quad[1].x - quad[0].x === width &&
      quad[3].y - quad[0].y === height;
    if (straight) {
      this.recanvas(quad[0].x, quad[0].y, width, height, 'Crop');
      return;
    }
    const d = this.doc;
    const m = invert(toQuad(width, height, quad));
    const masks = this.everyMask((b) => warpMask(b, invert(m), width, height), d);
    const one = (l: Layer): Layer => {
      if (l.kind === 'group') return { ...l, layers: l.layers.map(one) };
      if (l.kind === 'raster') {
        const own = { ...l, matrix: times(m, l.matrix ?? shift(l.x, l.y)), x: 0, y: 0 };
        return l.matrix ? own : this.baked(own, { ...l, mask: l.mask });
      }
      if (l.kind === 'text' || l.kind === 'shape') return { ...l, matrix: times(m, l.matrix ?? shift(l.x, l.y)), x: 0, y: 0 };
      return l;
    };
    this.commit('Crop', { ...d, ...masks, layers: masks.layers.map(one), width, height, guides: [] }, { selection: null });
    this.fitView();
  }
  /** Cuts away empty borders: transparent ones, or of the corner's colour. */
  trim(): boolean {
    const d = this.doc;
    const data = this.flat();
    const own = putBitmap({ width: d.width, height: d.height, channels: 4, data });
    let box = contentBox(own);
    if (box && box.w === d.width && box.h === d.height) {
      const [r, g, b, a] = data;
      const m = newBitmap(d.width, d.height, 1);
      for (let i = 0; i < m.data.length; i++) {
        const j = i * 4;
        m.data[i] = Math.abs(data[j] - r) + Math.abs(data[j + 1] - g) + Math.abs(data[j + 2] - b) + Math.abs(data[j + 3] - a) > 12 ? 255 : 0;
      }
      box = contentBox(m);
    }
    if (!box || (box.w === d.width && box.h === d.height)) return false;
    this.recanvas(box.x, box.y, box.w, box.h, 'Trim');
    return true;
  }

  /** A plain layer's pixels as they were at an earlier step. */
  pixelsAt(step: number, id: string): { data: Uint8ClampedArray; width: number; height: number; x: number; y: number } | null {
    const s = this.now;
    const l = s?.steps[step] ? findLayer(s.steps[step].doc.layers, id) : null;
    if (!s || l?.kind !== 'raster' || l.matrix || !hasBitmap(l.bitmap)) return null;
    const b = bitmap(l.bitmap);
    const own = { ...b, data: b.data.slice() };
    for (let i = s.at; i > step; i--)
      for (const p of [...s.steps[i].patches].reverse()) {
        if (p.bitmap !== b.id) continue;
        for (let y = 0; y < p.at.h; y++) own.data.set(p.before.subarray(y * p.at.w * 4, (y + 1) * p.at.w * 4), ((p.at.y + y) * b.width + p.at.x) * 4);
      }
    for (let i = s.at + 1; i <= step; i++)
      for (const p of s.steps[i].patches) {
        if (p.bitmap !== b.id) continue;
        for (let y = 0; y < p.at.h; y++) own.data.set(p.after.subarray(y * p.at.w * 4, (y + 1) * p.at.w * 4), ((p.at.y + y) * b.width + p.at.x) * 4);
      }
    return { data: own.data, width: b.width, height: b.height, x: l.x, y: l.y };
  }

  memory(): number {
    return memoryUsed() + (this.now?.steps.reduce((n, s) => n + patchSize(s.patches), 0) ?? 0);
  }
}

export const effectName = (id: string): string => ADJUSTMENTS.find((a) => a.id === id)?.name ?? filterOf(id)?.name ?? id;
export { distances, fillLayer, type Gradient };
