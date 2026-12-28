/** What the Image Studio has at hand: the picture's studio, the tool in use and how it is set, and every command. */
import { ADJUSTMENTS } from '../../lib/image-studio/adjust';
import { type Stroke, TIP, type Tip } from '../../lib/image-studio/brush';
import { filterOf } from '../../lib/image-studio/filters';
import { boundsOf, corners, invert, isShift, ONE, shift, times, toQuad, type XY } from '../../lib/image-studio/matrix';
import {
  type Blend,
  changeLayer,
  type Doc,
  fillLayer,
  findLayer,
  type Gradient,
  type GradientKindOnly,
  type Layer,
  type Matrix,
  mapLayers,
  newId,
  rasterLayer,
  SHAPE,
  type ShapeStyle,
  type SubPath,
  shapeLayer,
  TEXT,
  type TextStyle,
  textLayer,
  walk,
} from '../../lib/image-studio/model';
import { defaults, gradientTable, rgb, type Values } from '../../lib/image-studio/params';
import { type Bitmap, bitmap, cloneBitmap, contentBox, copyOut, newBitmap, putBitmap, rect, reframe } from '../../lib/image-studio/pixels';
import type { Turn } from '../../lib/image-studio/resample';
import { warpMask } from '../../lib/image-studio/resample';
import { type Combine, combine } from '../../lib/image-studio/select';
import { Studio } from '../../lib/image-studio/studio';
import { notify } from '../../ui/toast';

export type ToolId =
  | 'move'
  | 'marquee'
  | 'lasso'
  | 'quick'
  | 'wand'
  | 'crop'
  | 'pick'
  | 'ruler'
  | 'brush'
  | 'pencil'
  | 'eraser'
  | 'clone'
  | 'heal'
  | 'spot'
  | 'history'
  | 'tone'
  | 'focus'
  | 'smudge'
  | 'recolour'
  | 'redeye'
  | 'gradient'
  | 'bucket'
  | 'pen'
  | 'text'
  | 'shape'
  | 'warp'
  | 'hand'
  | 'zoom';
export type Target = 'layer' | 'mask' | 'selection';

export interface Settings {
  fore: string;
  back: string;
  swatches: string[];
  tips: Record<string, Tip>;
  blend: Blend;
  marquee: 'rect' | 'ellipse';
  marqueeStyle: 'free' | 'ratio' | 'fixed';
  marqueeW: number;
  marqueeH: number;
  lasso: 'free' | 'polygon' | 'magnetic';
  feather: number;
  soft: boolean;
  tolerance: number;
  joined: boolean;
  /** Tools look at everything that is seen, not at the layer alone. */
  all: boolean;
  tone: 'dodge' | 'burn' | 'saturate' | 'desaturate';
  range: 'shadows' | 'midtones' | 'highlights';
  focus: 'blur' | 'sharpen';
  gradient: Gradient;
  gradientOpacity: number;
  shape: ShapeStyle;
  text: TextStyle;
  cropRatio: string;
  cropGrid: 'none' | 'thirds' | 'golden' | 'fine';
  cropDrop: boolean;
  cropFree: boolean;
  pickSize: number;
  penMakes: 'path' | 'shape';
  warp: 'push' | 'grow' | 'shrink' | 'twist' | 'untwist' | 'restore';
  autoSelect: boolean;
  box: boolean;
  rulers: boolean;
  guides: boolean;
  grid: boolean;
  gridStep: number;
  snap: boolean;
  board: 'light' | 'dark';
  /** Filters stay changeable on the layer. */
  keep: boolean;
  aligned: boolean;
  /** The colour panel is open. */
  colours: boolean;
}
const tip = (more: Partial<Tip>): Tip => ({ ...TIP, ...more });
export const SETTINGS: Settings = {
  fore: '#000000',
  back: '#ffffff',
  swatches: ['#000000', '#ffffff', '#7f7f7f', '#c0392b', '#e67e22', '#f1c40f', '#2ecc71', '#1abc9c', '#3498db', '#2c3e85', '#8e44ad', '#ec407a', '#795548', '#ffccbc', '#b2dfdb', '#c5cae9'],
  tips: {
    brush: tip({ size: 24 }),
    pencil: tip({ size: 1, hardness: 100, smooth: 0 }),
    eraser: tip({ size: 40 }),
    clone: tip({ size: 60, hardness: 50 }),
    heal: tip({ size: 40, hardness: 70 }),
    spot: tip({ size: 30, hardness: 80 }),
    history: tip({ size: 60, hardness: 40 }),
    tone: tip({ size: 80, hardness: 0, opacity: 50 }),
    focus: tip({ size: 60, hardness: 20, opacity: 60 }),
    smudge: tip({ size: 40, hardness: 40, opacity: 70, spacing: 5 }),
    recolour: tip({ size: 40, hardness: 60 }),
    quick: tip({ size: 40 }),
    warp: tip({ size: 160, hardness: 0, opacity: 50, smooth: 0 }),
  },
  blend: 'normal',
  marquee: 'rect',
  marqueeStyle: 'free',
  marqueeW: 16,
  marqueeH: 9,
  lasso: 'free',
  feather: 0,
  soft: true,
  tolerance: 32,
  joined: true,
  all: true,
  tone: 'dodge',
  range: 'midtones',
  focus: 'blur',
  gradient: {
    kind: 'linear',
    stops: [
      { at: 0, colour: '#000000' },
      { at: 1, colour: '#ffffff' },
    ],
  },
  gradientOpacity: 100,
  shape: SHAPE,
  text: TEXT,
  cropRatio: 'free',
  cropGrid: 'thirds',
  cropDrop: true,
  cropFree: false,
  pickSize: 1,
  penMakes: 'path',
  warp: 'push',
  autoSelect: true,
  box: true,
  rulers: false,
  guides: true,
  grid: false,
  gridStep: 64,
  snap: true,
  board: 'light',
  keep: false,
  aligned: true,
  colours: true,
};
export function validSettings(stored: unknown): Settings {
  const s = stored as Partial<Settings> | null;
  if (!s || typeof s !== 'object') return SETTINGS;
  return {
    ...SETTINGS,
    ...s,
    tips: Object.fromEntries(Object.entries({ ...SETTINGS.tips, ...s.tips }).map(([k, t]) => [k, { ...TIP, ...t, own: null, form: t.form === 'own' ? 'round' : t.form }])),
    text: { ...TEXT, ...s.text, text: '' },
    shape: { ...SHAPE, ...s.shape, paths: [] },
  };
}

/** Something that is being put in its place: moved, sized, turned, bent. */
export interface Placing {
  ids: string[];
  base: Doc;
  width: number;
  height: number;
  from: XY[];
  quad: XY[];
  /** The layer that the lifted pixels go back to. */
  into: string | null;
  selection: Bitmap | null;
  /** The outline of the selection alone. */
  outline: boolean;
}
export interface Crop {
  quad: XY[];
  /** Degrees the box is turned. */
  turn: number;
}
/** One thing done, to be done again on other pictures. */
export interface Act {
  id: string;
  args: Record<string, unknown>;
}
export interface Script {
  id: string;
  name: string;
  acts: Act[];
}

export const blankPath = (): SubPath => ({ anchors: [], closed: false });
const clean = (m: Matrix): Matrix => {
  const k = m[8] || 1;
  const n = m.map((v) => v / k);
  for (const i of [6, 7]) if (Math.abs(n[i]) < 1e-9) n[i] = 0;
  for (const i of [0, 1, 2, 3, 4, 5]) if (Math.abs(n[i] - Math.round(n[i])) < 1e-7) n[i] = Math.round(n[i]);
  return n as unknown as Matrix;
};

export class Desk {
  readonly studio: Studio;
  set: Settings;
  tool: ToolId = 'brush';
  target: Target = 'layer';
  placing: Placing | null = null;
  crop: Crop | null = null;
  /** The path that is drawn or changed. */
  path: SubPath[] = [];
  anchor: { path: number; at: number } | null = null;
  ruler: { a: XY; b: XY } | null = null;
  /** Where clone and heal take from. */
  source: { at: XY; layer: string | null; shift: XY | null } | null = null;
  stroke: Stroke | null = null;
  /** The step the history brush brings back. */
  historyFrom = 0;
  /** A text layer whose words are typed. */
  typing: string | null = null;
  /** An effect that is tried before it is applied. */
  trial: { effect: string; values: Values; layer: string; whole?: boolean } | null = null;
  recording: Act[] | null = null;
  pointer: XY | null = null;
  under: string | null = null;
  private keepSettings: (s: Settings) => void;

  constructor(canvas: HTMLCanvasElement, settings: Settings, keep: (s: Settings) => void) {
    this.studio = new Studio(canvas);
    this.set = settings;
    this.keepSettings = keep;
  }
  tell(): void {
    this.studio.tell();
  }
  put(change: Partial<Settings>): void {
    this.set = { ...this.set, ...change };
    this.keepSettings(this.set);
    this.tell();
    this.studio.overlay();
  }
  get tip(): Tip {
    return this.set.tips[this.tool] ?? TIP;
  }
  putTip(change: Partial<Tip>, tool: string = this.tool): void {
    this.put({ tips: { ...this.set.tips, [tool]: { ...(this.set.tips[tool] ?? TIP), ...change } } });
  }
  get open(): boolean {
    return !!this.studio.now;
  }

  /* --------------------------------------------------------------------- tools -- */

  use(tool: ToolId): void {
    if (tool === this.tool) return;
    this.settle();
    this.tool = tool;
    if (tool === 'crop' && this.open) this.startCrop();
    this.tell();
    this.studio.draw();
  }
  /** Finishes what is under way, as Enter does. */
  settle(): void {
    if (this.placing) this.place();
    if (this.trial) this.stopTrial();
    this.crop = null;
    this.typing = null;
    if (this.tool !== 'pen') this.anchor = null;
    this.ruler = null;
  }
  /** Leaves what is under way undone, as Escape does. */
  leave(): boolean {
    if (this.stroke) {
      this.stroke.cancel();
      this.stroke = null;
      this.studio.refresh();
      return true;
    }
    if (this.placing) {
      this.placing = null;
      this.studio.try(null);
      this.tell();
      return true;
    }
    if (this.trial) {
      this.stopTrial();
      return true;
    }
    if (this.crop) {
      this.startCrop();
      this.tell();
      return true;
    }
    if (this.typing) {
      this.typing = null;
      this.tell();
      return true;
    }
    if (this.path.length) {
      this.path = [];
      this.anchor = null;
      this.tell();
      this.studio.overlay();
      return true;
    }
    return false;
  }

  /* -------------------------------------------------------------------- placing -- */

  /** Takes the active layers (or the selected pixels) into the hand. */
  startPlacing(outline = false): boolean {
    const st = this.studio;
    if (!st.now || this.placing) return !!this.placing;
    const d = st.doc;
    if (outline) {
      const box = st.selection && contentBox(st.selection);
      if (!box) return false;
      const from = corners(shift(box.x, box.y), box.w, box.h);
      this.placing = { ids: [], base: d, width: box.w, height: box.h, from, quad: from, into: null, selection: st.selection, outline: true };
      this.tell();
      return true;
    }
    let ids = d.active.filter((id) => {
      const l = findLayer(d.layers, id);
      return l && !l.locked;
    });
    let base = d;
    let into: string | null = null;
    const l = st.active;
    if (!ids.length || !l) {
      notify('This layer is locked, or there is none.');
      return false;
    }
    if (st.selection && l.kind === 'raster' && !l.matrix && ids.length === 1) {
      const got = st.lift(true);
      if (!got) return false;
      base = got.doc;
      ids = [got.id];
      into = l.id;
    }
    const boxes = ids
      .map((id) => findLayer(base.layers, id))
      .flatMap((x) => (x ? [st.boxOf(x)] : []))
      .filter((b) => b !== null);
    if (!boxes.length) return false;
    let from: XY[];
    let [width, height] = [boxes[0].width, boxes[0].height];
    if (boxes.length === 1) from = corners(boxes[0].matrix, width, height);
    else {
      const b = boundsOf(boxes.flatMap((x) => corners(x.matrix, x.width, x.height)));
      [width, height] = [b.w, b.h];
      from = corners(shift(b.x, b.y), width, height);
    }
    this.placing = { ids, base, width, height, from, quad: from, into, selection: into ? st.selection : null, outline: false };
    if (into) st.try(base);
    this.tell();
    return true;
  }
  /** What the hand does to the picture so far. */
  get hand(): Matrix {
    const p = this.placing;
    if (!p) return ONE;
    return clean(times(toQuad(p.width, p.height, p.quad), invert(toQuad(p.width, p.height, p.from))));
  }
  setQuad(quad: XY[]): void {
    if (!this.placing) return;
    this.placing = { ...this.placing, quad };
    if (this.placing.outline) this.studio.overlay();
    else this.studio.try(this.studio.transformed(this.hand, this.placing.ids, false, this.placing.base));
    this.tell();
  }
  changeQuad(m: Matrix): void {
    const p = this.placing;
    if (!p) return;
    this.setQuad(
      p.quad.map((q) => {
        const w = m[6] * q.x + m[7] * q.y + m[8];
        return { x: (m[0] * q.x + m[1] * q.y + m[2]) / w, y: (m[3] * q.x + m[4] * q.y + m[5]) / w };
      }),
    );
  }
  /** It stays where it is now. */
  place(name = 'Transform'): void {
    const p = this.placing;
    if (!p) return;
    const m = this.hand;
    this.placing = null;
    const st = this.studio;
    const moved = m.some((v, i) => Math.abs(v - ONE[i]) > 1e-9);
    if (!moved) {
      st.try(null);
      this.tell();
      return;
    }
    const { width, height } = st.doc;
    const over = (s: Bitmap) => (isShift(m) ? reframe(s, m[2], m[5], width, height) : warpMask(s, invert(m), width, height));
    if (p.outline) {
      const s = p.selection && over(p.selection);
      st.commit('Transform selection', st.doc, { selection: s && contentBox(s) ? s : null });
      return;
    }
    let doc = st.transformed(m, p.ids, true, p.base);
    let selection: Bitmap | null | undefined;
    if (p.into) {
      doc = { ...st.sink(doc, p.ids[0], p.into), active: [p.into] };
      if (p.selection) {
        selection = over(p.selection);
        if (!contentBox(selection)) selection = null;
      }
    }
    st.commit(isShift(m) ? 'Move' : name, doc, { selection });
  }

  /* ----------------------------------------------------------------------- crop -- */

  startCrop(): void {
    const { width, height } = this.studio.doc;
    const sel = this.studio.selection && contentBox(this.studio.selection);
    let r = sel ?? rect(0, 0, width, height);
    const ratio = this.ratio();
    if (ratio && !sel) {
      const w = Math.min(width, height * ratio);
      const h = w / ratio;
      r = rect(Math.round((width - w) / 2), Math.round((height - h) / 2), Math.round(w), Math.round(h));
    }
    this.crop = { quad: corners(shift(r.x, r.y), r.w, r.h), turn: 0 };
  }
  ratio(): number | null {
    const m = /^([\d.]+):([\d.]+)$/.exec(this.set.cropRatio);
    if (m) return Number(m[1]) / Number(m[2]);
    return this.set.cropRatio === 'as-is' ? this.studio.doc.width / this.studio.doc.height : null;
  }
  doCrop(): void {
    const c = this.crop;
    if (!c) return;
    const q = c.quad;
    const far = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
    const w = Math.max(1, Math.round((far(q[0], q[1]) + far(q[3], q[2])) / 2));
    const h = Math.max(1, Math.round((far(q[0], q[3]) + far(q[1], q[2])) / 2));
    const straight = c.turn === 0 && !this.set.cropFree;
    this.crop = null;
    if (straight) this.studio.recanvas(Math.round(q[0].x), Math.round(q[0].y), w, h, 'Crop', this.set.cropDrop);
    else this.studio.cropTo(q, w, h);
    this.startCrop();
    this.tell();
  }

  /* --------------------------------------------------------------------- effects -- */

  tryEffect(effect: string, values?: Values, whole = false): void {
    const st = this.studio;
    const l = st.active;
    if (!l) return;
    const f = filterOf(effect) ?? ADJUSTMENTS.find((a) => a.id === effect);
    if (!f) return;
    this.settle();
    this.trial = { effect, values: values ?? defaults(f.params), layer: l.id, whole };
    st.try(st.withFilter(effect, this.trial.values, l.id));
    this.tell();
  }
  changeTrial(values: Values): void {
    if (!this.trial) return;
    this.trial = { ...this.trial, values };
    this.studio.try(this.studio.withFilter(this.trial.effect, values, this.trial.layer));
    this.tell();
  }
  /** Shows the picture without it, while a button is held. */
  peek(off: boolean): void {
    if (this.trial) this.studio.try(off ? this.studio.doc : this.studio.withFilter(this.trial.effect, this.trial.values, this.trial.layer));
  }
  stopTrial(): void {
    this.trial = null;
    this.studio.try(null);
    this.tell();
  }
  applyTrial(as: 'pixels' | 'layer-filter' | 'layer'): void {
    const t = this.trial;
    if (!t) return;
    this.trial = null;
    this.lastEffect = { effect: t.effect, values: t.values };
    this.act(as === 'layer' ? 'effect-layer' : 'effect', { effect: t.effect, values: t.values, keep: as === 'layer-filter' });
  }
  lastEffect: { effect: string; values: Values } | null = null;

  /* -------------------------------------------------------------------- commands -- */

  /** Does something by its name, and notes it down when an action is recorded. */
  act(id: string, args: Record<string, unknown> = {}): void {
    if (!this.open) return;
    const st = this.studio;
    const d = st.doc;
    const n = (k: string, usual = 0) => (typeof args[k] === 'number' ? (args[k] as number) : usual);
    const s = (k: string, usual = '') => (typeof args[k] === 'string' ? (args[k] as string) : usual);
    if (this.placing) this.place();
    this.recording?.push({ id, args });
    switch (id) {
      case 'effect': {
        const name = nameOf(s('effect'));
        st.filter(s('effect'), args.values as Values, name, !!args.keep);
        break;
      }
      case 'effect-layer':
        st.adjust(s('effect'), (args.values as Values) ?? defaults((filterOf(s('effect')) ?? ADJUSTMENTS.find((a) => a.id === s('effect')))?.params ?? []), nameOf(s('effect')), !!args.clip);
        break;
      case 'fill':
        st.fill(s('colour') ? { colour: s('colour') } : { colour: this.set.fore }, 'Fill', { opacity: n('opacity', 1), mask: this.target === 'mask', keepAlpha: !!args.keepAlpha });
        break;
      case 'clear':
        st.clear();
        break;
      case 'size': {
        // Kept as a rule, so that it fits pictures of any size.
        const how = s('how', 'exact');
        let [w, h] = [n('width', d.width), n('height', d.height)];
        if (how === 'percent') [w, h] = [(d.width * n('percent', 100)) / 100, (d.height * n('percent', 100)) / 100];
        else if (how === 'fit') {
          const k = Math.min(w / d.width, h / d.height, args.enlarge ? Infinity : 1);
          [w, h] = [d.width * k, d.height * k];
        } else if (how === 'width') h = (d.height * w) / d.width;
        else if (how === 'height') w = (d.width * h) / d.height;
        st.resizeImage(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), s('method', 'smooth') as 'smooth', n('dpi', d.dpi));
        break;
      }
      case 'canvas': {
        const [w, h] = s('how') === 'add' ? [d.width + n('width'), d.height + n('height')] : [n('width', d.width), n('height', d.height)];
        const x = Math.round((d.width - w) * n('ax', 0.5));
        const y = Math.round((d.height - h) * n('ay', 0.5));
        st.recanvas(x, y, Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
        if (s('colour')) {
          const under = fillLayer('Background colour', s('colour'));
          st.commit('Canvas size', { ...st.doc, layers: [under, ...st.doc.layers] }, { merge: 'canvas' });
        }
        break;
      }
      case 'turn':
        st.turnImage(s('how', 'right') as Turn);
        break;
      case 'trim':
        if (!st.trim()) notify('There is no empty border to cut away.');
        break;
      case 'flatten':
        st.stamp(true);
        break;
      case 'stamp':
        st.stamp(false);
        break;
      case 'new-layer':
        st.addEmpty();
        break;
      case 'fill-layer':
        st.add(fillLayer(st.fresh('Fill'), s('colour', this.set.fore), args.gradient ? { gradient: this.set.gradient } : {}), 'Fill layer');
        break;
      case 'duplicate':
        st.duplicate();
        break;
      case 'delete':
        st.remove();
        break;
      case 'merge':
        st.merge();
        break;
      case 'group':
        st.group();
        break;
      case 'ungroup':
        st.ungroup();
        break;
      case 'rasterise':
        st.rasterise();
        break;
      case 'smart':
        st.toSmart();
        break;
      case 'mask':
        st.addMask(s('how', 'show') as 'show');
        this.target = 'mask';
        break;
      case 'unmask':
        st.dropMask(!!args.apply);
        this.target = 'layer';
        break;
      case 'invert-mask':
        this.onMask('Invert mask', (m) => m.data.map((v) => 255 - v));
        break;
      case 'select-all':
        st.selectAll();
        break;
      case 'deselect':
        st.select(null);
        break;
      case 'invert-selection':
        st.invertSelection();
        break;
      case 'reshape':
        st.reshape(s('how') as 'grow', n('by', 4));
        break;
      case 'select-layer':
        if (st.active) st.selectLayer(st.active);
        break;
      case 'opacity':
        if (st.active) st.change(st.active.id, 'Opacity', (l) => ({ ...l, opacity: n('value', 1) }), 'opacity');
        break;
      case 'blend':
        if (st.active) st.change(st.active.id, 'Blend mode', (l) => ({ ...l, blend: s('value', 'normal') as Blend }));
        break;
      case 'text':
        st.add(this.placedText(args), 'Text');
        break;
      case 'copy-layer': {
        const got = st.lift(!!args.cut);
        if (got) st.commit(args.cut ? 'Layer from cut' : 'Layer from copy', got.doc, { selection: null });
        else st.duplicate();
        break;
      }
      default:
    }
  }
  /** A line of text at one of nine places: for signing many pictures at once. */
  private placedText(args: Record<string, unknown>): Layer {
    const st = this.studio;
    const d = st.doc;
    const style: TextStyle = { ...TEXT, ...(args.style as Partial<TextStyle>) };
    const size = Math.max(4, (Math.min(d.width, d.height) * Number(args.part ?? 5)) / 100);
    const l = textLayer({ ...style, size }, { name: style.text.slice(0, 40) || 'Text', opacity: Number(args.opacity ?? 1) });
    const b = st.boxOf(l);
    const [w, h] = [b?.width ?? 0, b?.height ?? 0];
    const gap = size * 0.6;
    const [ax, ay] = [Number(args.ax ?? 1), Number(args.ay ?? 1)];
    const align = l.kind === 'text' ? (b?.matrix[2] ?? 0) : 0;
    return { ...l, x: Math.round(gap + (d.width - w - gap * 2) * ax - align), y: Math.round(gap + (d.height - h - gap * 2) * ay) };
  }
  onMask(name: string, change: (m: Bitmap) => Uint8ClampedArray): void {
    const st = this.studio;
    const l = st.active;
    if (!l?.mask) return;
    const m = bitmap(l.mask.bitmap);
    const made = putBitmap({ width: m.width, height: m.height, channels: 1, data: change(m) });
    st.change(l.id, name, (x) => ({ ...x, mask: x.mask && { ...x.mask, bitmap: made.id } }));
  }
  /** Colours where tools look: what is seen, or the layer alone. */
  look(): { width: number; height: number; data: Uint8ClampedArray; x: number; y: number } {
    const st = this.studio;
    const { width, height } = st.doc;
    const l = st.active;
    if (this.set.all || !l || l.kind === 'adjust') return { width, height, data: st.flat(), x: 0, y: 0 };
    return { width, height, data: st.render([{ ...l, visible: true, opacity: 1, blend: 'normal', clip: false }]), x: 0, y: 0 };
  }
  /** New selections go through here, softened as the options say. */
  choose(mask: Uint8ClampedArray, how: Combine, name = 'Select'): void {
    this.studio.select(mask, how, name);
    if (this.set.feather > 0 && how === 'new') this.studio.reshape('feather', this.set.feather);
  }
  shapeFromPath(): void {
    if (!this.path.some((p) => p.anchors.length > 1)) return;
    const all = this.path.flatMap((p) => p.anchors);
    const b = boundsOf(all);
    const paths = this.path.map((p) => ({ ...p, anchors: p.anchors.map((a) => ({ ...a, x: a.x - b.x, y: a.y - b.y })) }));
    const l = shapeLayer({ ...this.set.shape, form: 'path', width: Math.max(1, b.w), height: Math.max(1, b.h), paths }, { name: this.studio.fresh('Path'), x: Math.round(b.x), y: Math.round(b.y) });
    this.path = [];
    this.anchor = null;
    this.studio.add(l, 'Shape');
  }
  /** Fills the active layer with a gradient between two places. */
  pour(a: XY, b: XY): void {
    const g = this.set.gradient;
    const table = gradientTable(g.stops);
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const long = Math.hypot(dx, dy) || 1;
    const at = placeIn(g.kind, a, dx, dy, long);
    const st = this.studio;
    const l = st.active;
    if (l?.kind === 'fill') {
      st.change(l.id, 'Gradient', (x) => ({ ...x, gradient: g, angle: Math.round((Math.atan2(-dy, dx) * 180) / Math.PI) }) as Layer);
      return;
    }
    if (this.target === 'mask' && l?.mask) {
      const m = bitmap(l.mask.bitmap);
      const sel = st.selection;
      this.onMask('Gradient', () => {
        const data = m.data.slice();
        for (let y = 0; y < m.height; y++)
          for (let x = 0; x < m.width; x++) {
            const i = y * m.width + x;
            const k = Math.round(Math.max(0, Math.min(1, at(x + 0.5, y + 0.5))) * 255) * 4;
            const v = (0.299 * table[k] + 0.587 * table[k + 1] + 0.114 * table[k + 2]) * 255;
            data[i] += (v - data[i]) * (sel ? sel.data[i] / 255 : 1);
          }
        return data;
      });
      return;
    }
    const pixels = (x: number, y: number): readonly [number, number, number, number] => {
      const t = Math.max(0, Math.min(1, at(x + 0.5, y + 0.5))) * 255;
      const i = Math.floor(t);
      const f = t - i;
      const j = Math.min(255, i + 1) * 4;
      const k = i * 4;
      // A little noise keeps soft gradients free of bands.
      const grain = ((Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 24) / 255 - 0.5) * 0.9;
      const c = (z: number) => (table[k + z] * (1 - f) + table[j + z] * f) * 255 + (z < 3 ? grain : 0);
      return [c(0), c(1), c(2), c(3)];
    };
    if (!st.fill({ pixels }, 'Gradient', { opacity: this.set.gradientOpacity / 100 })) notify('Choose a layer with pixels first, or add an empty one.');
  }
  /** Fills what the paint reaches from one place. */
  spill(area: Uint8ClampedArray): void {
    const st = this.studio;
    const was = st.selection;
    const inside = was ? combine(was, area, 'intersect', st.doc.width, st.doc.height) : putBitmap({ width: st.doc.width, height: st.doc.height, channels: 1, data: area });
    if (!inside || !st.now) return;
    st.now.selection = inside;
    const ok = st.fill({ colour: this.set.fore }, 'Bucket', { opacity: this.tip.opacity / 100, mask: this.target === 'mask' });
    // The selection itself did not change.
    st.now.selection = was;
    const step = st.now.steps[st.now.at];
    if (ok) st.now.steps[st.now.at] = { ...step, selection: was?.id ?? null };
    else notify('Choose a layer with pixels first, or add an empty one.');
    st.draw();
    st.tell();
  }

  /** Everything seen of a part of the document, for the AI and the hole filler. */
  piece(part = rect(0, 0, this.studio.doc.width, this.studio.doc.height)): Uint8ClampedArray {
    return this.studio.flat(part);
  }
  addPixels(name: string, data: Uint8ClampedArray, x: number, y: number, width: number, height: number, step = name): void {
    this.studio.add(rasterLayer(name, putBitmap({ width, height, channels: 4, data }).id, { x, y }), step);
  }
  /** Keeps the selection by a name. */
  keepSelection(name: string): void {
    const st = this.studio;
    if (!st.selection) return;
    const b = cloneBitmap(st.selection);
    st.commit('Keep selection', { ...st.doc, channels: [...st.doc.channels, { id: newId(), name, bitmap: b.id }] });
  }
  pickLayerAt(p: XY): string | null {
    const st = this.studio;
    const list: Layer[] = [];
    walk(st.doc.layers, (l, parent) => {
      if (l.visible && (!parent || parent.visible) && l.kind !== 'group' && l.kind !== 'adjust' && l.kind !== 'fill') list.push(l);
    });
    for (const l of list.reverse()) {
      if (l.kind === 'raster' && !l.matrix) {
        const b = bitmap(l.bitmap);
        const [x, y] = [Math.floor(p.x) - l.x, Math.floor(p.y) - l.y];
        if (x >= 0 && y >= 0 && x < b.width && y < b.height && b.data[(y * b.width + x) * 4 + 3] > 20) return l.id;
        continue;
      }
      const got = st.drawn(l);
      if (!got) continue;
      const q = got.matrix ? apply2(invert(got.matrix), p) : { x: p.x - got.x, y: p.y - got.y };
      const [x, y] = [Math.floor(q.x), Math.floor(q.y)];
      if (x >= 0 && y >= 0 && x < got.bitmap.width && y < got.bitmap.height && got.bitmap.data[(y * got.bitmap.width + x) * 4 + 3] > 20) return l.id;
      // Text is easy to miss: its box counts as well.
      const box = l.kind === 'text' ? st.boxOf(l) : null;
      if (box) {
        const r = apply2(invert(box.matrix), p);
        if (r.x >= 0 && r.y >= 0 && r.x <= box.width && r.y <= box.height) return l.id;
      }
    }
    return null;
  }
  colourAt(p: XY, size = this.set.pickSize): string | null {
    const { width, height } = this.studio.doc;
    const half = (size - 1) / 2;
    const [x, y] = [Math.floor(p.x), Math.floor(p.y)];
    if (x < 0 || y < 0 || x >= width || y >= height) return null;
    const c = this.studio.gl.colourAt(x, y);
    if (!half) return c && c[3] > 0 ? `#${[c[0], c[1], c[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}` : null;
    const sum = [0, 0, 0, 0];
    for (let v = -half; v <= half; v++)
      for (let u = -half; u <= half; u++) {
        if (x + u < 0 || y + v < 0 || x + u >= width || y + v >= height) continue;
        const q = this.studio.gl.colourAt(x + u, y + v);
        if (!q) continue;
        for (let z = 0; z < 3; z++) sum[z] += q[z] * q[3];
        sum[3] += q[3];
      }
    return sum[3]
      ? `#${sum
          .slice(0, 3)
          .map((v) =>
            Math.round(v / sum[3])
              .toString(16)
              .padStart(2, '0'),
          )
          .join('')}`
      : null;
  }
}

const apply2 = (m: Matrix, p: XY): XY => {
  const w = m[6] * p.x + m[7] * p.y + m[8];
  return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w };
};
/** How far along a gradient a place is, 0 to 1. */
export function placeIn(kind: GradientKindOnly, a: XY, dx: number, dy: number, long: number): (x: number, y: number) => number {
  const along = (x: number, y: number) => ((x - a.x) * dx + (y - a.y) * dy) / (long * long);
  const beside = (x: number, y: number) => ((x - a.x) * -dy + (y - a.y) * dx) / (long * long);
  switch (kind) {
    case 'radial':
      return (x, y) => Math.hypot(x - a.x, y - a.y) / long;
    case 'reflected':
      return (x, y) => Math.abs(along(x, y));
    case 'diamond':
      return (x, y) => Math.abs(along(x, y)) + Math.abs(beside(x, y));
    case 'angle': {
      const from = Math.atan2(dy, dx);
      return (x, y) => ((Math.atan2(y - a.y, x - a.x) - from) / (2 * Math.PI) + 2) % 1;
    }
    default:
      return along;
  }
}
export const nameOf = (effect: string): string => ADJUSTMENTS.find((a) => a.id === effect)?.name ?? filterOf(effect)?.name ?? effect;
export const isDark = (colour: string): boolean => {
  const [r, g, b] = rgb(colour);
  return r * 0.3 + g * 0.59 + b * 0.11 < 0.5;
};
export { changeLayer, copyOut, mapLayers, newBitmap };
