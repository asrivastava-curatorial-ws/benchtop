/** The hands of the Image Studio: what each tool does with the pointer, and what is drawn over the picture. */
import { bestSource, Stroke, type StrokeKind, type StrokeOptions } from '../../lib/image-studio/brush';
import { textBox, tracePath } from '../../lib/image-studio/draw';
import { Warp } from '../../lib/image-studio/liquify';
import { apply, boundsOf, chain, corners, invert, shift, times, toQuad, turned, type XY, zoom } from '../../lib/image-studio/matrix';
import { type Anchor, changeLayer, findLayer, insertAbove, type Layer, type Matrix, type SubPath, shapeLayer, textLayer } from '../../lib/image-studio/model';
import { rgb } from '../../lib/image-studio/params';
import { type Bitmap, bitmap, contentBox, copyIn, copyOut, intersect, isEmpty, newBitmap, Painting, type Rect, rect, reframe } from '../../lib/image-studio/pixels';
import { type Combine, pathMask, quickSelect, wand } from '../../lib/image-studio/select';
import { wire } from '../../lib/image-studio/wire';
import { notify } from '../../ui/toast';
import { type Desk, isDark, type ToolId } from './_is-desk';

export interface ToolInfo {
  id: ToolId;
  name: string;
  /** Pressed alone; tools with the same key take turns with Shift. */
  key: string;
  help: string;
}
export const TOOLS: readonly ToolInfo[] = [
  { id: 'move', name: 'Move', key: 'V', help: 'Drag a layer. Drag its corners to size it, outside them to turn it.' },
  { id: 'marquee', name: 'Box selection', key: 'M', help: 'Drag a box or an ellipse. Shift adds, Alt takes away.' },
  { id: 'lasso', name: 'Lasso', key: 'L', help: 'Draw around something, corner by corner or freely; the magnetic one keeps to edges.' },
  { id: 'quick', name: 'Quick selection', key: 'W', help: 'Brush over a thing: the selection grows to its edges.' },
  { id: 'wand', name: 'Magic wand', key: 'W', help: 'Selects what has nearly the colour of the place you click.' },
  { id: 'crop', name: 'Crop', key: 'C', help: 'Drag the frame, turn it from outside, then press Enter.' },
  { id: 'pick', name: 'Colour picker', key: 'I', help: 'Takes a colour from the picture; with Alt it becomes the second colour.' },
  { id: 'ruler', name: 'Ruler', key: 'I', help: 'Measures a length and an angle, and makes a slanting horizon level.' },
  { id: 'brush', name: 'Brush', key: 'B', help: 'Paints. Shift and a click draws a straight line; Alt picks a colour.' },
  { id: 'pencil', name: 'Pencil', key: 'B', help: 'Paints whole pixels, with no soft edge.' },
  { id: 'eraser', name: 'Eraser', key: 'E', help: 'Makes pixels transparent.' },
  { id: 'clone', name: 'Clone stamp', key: 'S', help: 'Alt and a click sets where to copy from; then paint.' },
  { id: 'spot', name: 'Spot healing', key: 'J', help: 'Paint over a blemish or a speck: it is filled from beside it.' },
  { id: 'heal', name: 'Healing brush', key: 'J', help: 'Copies texture from where you Alt-click, in the colour and light of the place.' },
  { id: 'redeye', name: 'Red eye', key: 'J', help: 'Click on a red pupil.' },
  { id: 'history', name: 'History brush', key: 'Y', help: 'Brings back what was there at an earlier step.' },
  { id: 'gradient', name: 'Gradient', key: 'G', help: 'Drag from the first colour to the last.' },
  { id: 'bucket', name: 'Paint bucket', key: 'G', help: 'Fills an area of one colour.' },
  { id: 'focus', name: 'Blur and sharpen', key: 'R', help: 'Softens or sharpens where you paint.' },
  { id: 'smudge', name: 'Smudge', key: 'R', help: 'Pulls colour along, like a finger on wet paint.' },
  { id: 'warp', name: 'Push and pull', key: 'R', help: 'Pushes, swells, shrinks or twists the picture under the brush.' },
  { id: 'tone', name: 'Dodge and burn', key: 'O', help: 'Lightens, darkens, or changes how strong colours are.' },
  { id: 'recolour', name: 'Recolour', key: 'O', help: 'Gives like-coloured places another hue and keeps their light.' },
  { id: 'pen', name: 'Pen', key: 'P', help: 'Click for corners, drag for curves; click the first point to close.' },
  { id: 'text', name: 'Text', key: 'T', help: 'Click and type, or drag a box for longer text.' },
  { id: 'shape', name: 'Shape', key: 'U', help: 'Drag a shape. Shift keeps it even, Alt draws from the middle.' },
  { id: 'hand', name: 'Hand', key: 'H', help: 'Drags the view; Space does so at any time.' },
  { id: 'zoom', name: 'Zoom', key: 'Z', help: 'Click to come nearer, with Alt to go away.' },
];
const BRUSHES: Partial<Record<ToolId, (d: Desk) => StrokeKind>> = {
  brush: () => 'paint',
  pencil: () => 'pencil',
  eraser: () => 'erase',
  clone: () => 'clone',
  heal: () => 'heal',
  spot: () => 'heal',
  history: () => 'restore',
  tone: (d) => d.set.tone,
  focus: (d) => d.set.focus,
  smudge: () => 'smudge',
  recolour: () => 'recolour',
};
export const hasTip = (t: ToolId): boolean => t in BRUSHES || t === 'quick' || t === 'warp';

type Press = { x: number; y: number; shift: boolean; alt: boolean; ctrl: boolean };
interface Drag {
  /** Going on: a place of the document, and of the screen. */
  move: (p: XY, s: Press, e: PointerEvent) => void;
  up: (p: XY, s: Press) => void;
  cancel?: () => void;
}
const far = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: XY, b: XY): XY => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
/** Eight places to take hold of: corners first, then sides. */
const holds = (q: readonly XY[]): XY[] => [...q, mid(q[0], q[1]), mid(q[1], q[2]), mid(q[2], q[3]), mid(q[3], q[0])];
const inside = (q: readonly XY[], p: XY): boolean => {
  let on = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (q[i].y > p.y !== q[j].y > p.y && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) on = !on;
  return on;
};

export class Hands {
  private drag: Drag | null = null;
  /** The view is dragged whatever the tool. */
  panning = false;
  space = false;
  private touches = new Map<number, XY>();
  private pinch: { d: number; at: XY; scale: number } | null = null;
  /** Lines to snap to that are shown now. */
  private lines: { axis: 'x' | 'y'; at: number }[] = [];
  /** What a selection tool draws while it is used. */
  private rough: XY[] | null = null;
  private roughClosed = false;
  private ellipse: Rect | null = null;
  private corners: XY[] = [];
  private wirePart: XY[] = [];
  private looked: ReturnType<Desk['look']> | null = null;
  private last: XY | null = null;
  private warp: { of: Warp; step: number } | null = null;
  private pull: { a: XY; b: XY } | null = null;
  private dash = 0;
  private timer = 0;
  how: Combine = 'new';
  placeMode: 'free' | 'distort' | 'perspective' = 'free';

  constructor(
    readonly desk: Desk,
    readonly canvas: HTMLCanvasElement,
  ) {
    desk.studio.overlay = () => this.draw();
    // The ants march only while there is a selection.
    this.timer = window.setInterval(() => {
      if (!desk.studio.selection || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      this.dash = (this.dash + 1) % 8;
      this.draw();
    }, 120);
  }
  dispose(): void {
    clearInterval(this.timer);
  }

  private place(e: { clientX: number; clientY: number }): XY {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  private combine(s: Press): Combine {
    return s.shift && s.alt ? 'intersect' : s.shift ? 'add' : s.alt ? 'subtract' : this.how;
  }

  /* -------------------------------------------------------------------- pointer -- */

  readonly onDown = (e: PointerEvent): void => {
    const { desk } = this;
    const st = desk.studio;
    if (!st.now) return;
    this.canvas.setPointerCapture(e.pointerId);
    // A number that is still being typed counts from here on.
    const field = document.activeElement;
    if (field instanceof HTMLElement) field.blur();
    this.canvas.parentElement?.focus({ preventScroll: true });
    const s = this.place(e);
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, s);
      if (this.touches.size === 2) {
        this.drag?.cancel?.();
        this.drag = null;
        const [a, b] = [...this.touches.values()];
        this.pinch = { d: far(a, b), at: mid(a, b), scale: st.now.view.scale };
        return;
      }
    }
    if (e.button === 1 || this.space || desk.tool === 'hand') {
      e.preventDefault();
      this.panning = true;
      let last = s;
      this.drag = {
        move: (_, now) => {
          st.pan(now.x - last.x, now.y - last.y);
          last = now;
        },
        up: () => {
          this.panning = false;
        },
      };
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    const press: Press = { ...s, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey };
    this.drag = this.start(desk.tool, st.toDoc(s.x, s.y), press, e);
    this.draw();
  };
  readonly onMove = (e: PointerEvent): void => {
    const st = this.desk.studio;
    if (!st.now) return;
    const s = this.place(e);
    if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, s);
    if (this.pinch && this.touches.size === 2) {
      const [a, b] = [...this.touches.values()];
      const at = mid(a, b);
      st.pan(at.x - this.pinch.at.x, at.y - this.pinch.at.y);
      st.zoomTo((this.pinch.scale * far(a, b)) / Math.max(1, this.pinch.d), at.x, at.y);
      this.pinch.at = at;
      return;
    }
    const p = st.toDoc(s.x, s.y);
    this.desk.pointer = p;
    if (this.drag) {
      const many = this.desk.stroke ? (e.getCoalescedEvents?.() ?? []) : [];
      for (const one of many.length ? many : [e]) {
        const q = this.place(one);
        this.drag.move(st.toDoc(q.x, q.y), { ...q, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey }, one);
      }
    } else if (this.corners.length && this.desk.set.lasso === 'magnetic' && this.looked) this.wirePart = wire(this.looked, this.corners[this.corners.length - 1], p);
    this.canvas.style.cursor = this.cursor(s, e);
    this.onPointer?.(p);
    this.draw();
  };
  onPointer: ((p: XY | null) => void) | null = null;
  readonly onUp = (e: PointerEvent): void => {
    this.touches.delete(e.pointerId);
    if (this.pinch) {
      if (!this.touches.size) this.pinch = null;
      return;
    }
    const s = this.place(e);
    const d = this.drag;
    this.drag = null;
    if (e.type === 'pointercancel') d?.cancel?.();
    else d?.up(this.desk.studio.toDoc(s.x, s.y), { ...s, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey });
    this.panning = false;
    this.lines = [];
    this.draw();
  };
  readonly onLeave = (): void => {
    this.desk.pointer = null;
    this.onPointer?.(null);
    this.draw();
  };
  readonly onDouble = (): void => {
    if (this.desk.tool === 'lasso' && this.corners.length > 2) this.closeLasso(this.combine({ x: 0, y: 0, shift: false, alt: false, ctrl: false }));
    else if (this.desk.tool === 'crop') this.desk.doCrop();
  };
  readonly onWheel = (e: WheelEvent): void => {
    const st = this.desk.studio;
    if (!st.now) return;
    e.preventDefault();
    const s = this.place(e);
    const k = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 400 : 1;
    if (e.ctrlKey || e.metaKey || e.altKey) st.zoomTo(st.now.view.scale * Math.exp(-(e.deltaY || e.deltaX) * k * (e.ctrlKey && Math.abs(e.deltaY) < 30 ? 0.01 : 0.002)), s.x, s.y);
    else st.pan(-(e.shiftKey ? e.deltaY || e.deltaX : e.deltaX) * k, e.shiftKey ? 0 : -e.deltaY * k);
  };

  /** Keys for what is under way. True when the key was used. */
  key(e: KeyboardEvent): boolean {
    const { desk } = this;
    const by = e.shiftKey ? 10 : 1;
    const go: Record<string, [number, number]> = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] };
    if (e.key === 'Enter') {
      if (desk.placing) desk.place();
      else if (desk.crop) desk.doCrop();
      else if (this.corners.length > 2) this.closeLasso(this.how);
      else if (desk.trial) desk.applyTrial(desk.set.keep ? 'layer-filter' : 'pixels');
      else if (desk.tool === 'pen' && desk.path.length) this.endPath();
      else return false;
      return true;
    }
    if (e.key === 'Escape') {
      if (this.corners.length || this.rough) {
        this.dropLasso();
        return true;
      }
      return desk.leave();
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      if (this.corners.length) {
        this.corners.pop();
        if (!this.corners.length) this.dropLasso();
        this.draw();
        return true;
      }
      if (desk.tool === 'pen' && desk.path.length) {
        this.dropAnchor();
        return true;
      }
      return false;
    }
    const step = go[e.key];
    if (!step || !desk.open || e.ctrlKey || e.metaKey || e.altKey) return false;
    const st = desk.studio;
    if (desk.placing) desk.changeQuad(shift(step[0], step[1]));
    else if (desk.tool === 'move') {
      if (st.selection && desk.startPlacing()) {
        desk.changeQuad(shift(step[0], step[1]));
        desk.place();
      } else st.commit('Nudge', st.move(step[0], step[1], this.movable()), { merge: 'nudge' });
    } else if (st.selection && ['marquee', 'lasso', 'wand', 'quick'].includes(desk.tool)) {
      const s = st.selection;
      const moved = reframe(s, step[0], step[1], s.width, s.height);
      st.commit('Move selection', st.doc, { selection: contentBox(moved) ? moved : null, merge: 'nudge-selection', changed: rect(0, 0, 1, 1) });
    } else return false;
    return true;
  }
  private movable(): string[] {
    const d = this.desk.studio.doc;
    return d.active.filter((id) => !findLayer(d.layers, id)?.locked);
  }

  /* --------------------------------------------------------------------- places -- */

  /** The box that has handles now, in the document. */
  private box(): XY[] | null {
    const { desk } = this;
    if (desk.placing) return desk.placing.quad;
    if (desk.crop) return desk.crop.quad;
    if (desk.tool !== 'move' || !desk.set.box || !desk.open) return null;
    const st = desk.studio;
    const list = st.doc.active.map((id) => findLayer(st.doc.layers, id)).flatMap((l) => (l?.visible ? [st.boxOf(l)] : []));
    const boxes = list.filter((b) => b !== null);
    if (!boxes.length) return null;
    if (boxes.length === 1) return corners(boxes[0].matrix, boxes[0].width, boxes[0].height);
    const b = boundsOf(boxes.flatMap((x) => corners(x.matrix, x.width, x.height)));
    return corners(shift(b.x, b.y), b.w, b.h);
  }
  private onScreen(q: readonly XY[]): XY[] {
    const m = this.desk.studio.toScreen();
    return q.map((p) => apply(m, p.x, p.y));
  }
  /** Which part of the box is under the pointer: 0–3 corners, 4–7 sides, 'in', 'turn', or nothing. */
  private hold(s: XY, q: readonly XY[]): number | 'in' | 'turn' | null {
    const all = holds(this.onScreen(q));
    for (let i = 0; i < 8; i++) if (far(all[i], s) < 9) return i;
    if (inside(all.slice(0, 4), s)) return 'in';
    for (let i = 0; i < 4; i++) if (far(all[i], s) < 34) return 'turn';
    return null;
  }
  private cursor(s: XY, e: PointerEvent): string {
    const { desk } = this;
    if (this.panning) return 'grabbing';
    if (this.space || desk.tool === 'hand') return 'grab';
    const q = this.box();
    if (q) {
      const h = this.hold(s, q);
      if (typeof h === 'number') {
        const all = holds(this.onScreen(q));
        const c = mid(all[0], all[2]);
        const a = ((Math.atan2(all[h].y - c.y, all[h].x - c.x) * 180) / Math.PI + 360) % 180;
        return a < 22.5 || a > 157.5 ? 'ew-resize' : a < 67.5 ? 'nwse-resize' : a < 112.5 ? 'ns-resize' : 'nesw-resize';
      }
      if (h === 'turn') return 'alias';
      if (h === 'in' || desk.tool === 'crop') return 'move';
    }
    if (desk.tool === 'move') return 'default';
    if (desk.tool === 'text') return 'text';
    if (desk.tool === 'zoom') return e.altKey ? 'zoom-out' : 'zoom-in';
    if (hasTip(desk.tool)) return e.altKey && desk.tool === 'brush' ? 'crosshair' : this.desk.tip.size * (desk.studio.now?.view.scale ?? 1) > 6 ? 'none' : 'crosshair';
    return 'crosshair';
  }

  /** Brings an edge or the middle of a moved box to one of the lines nearby. */
  private snap(q: readonly XY[], dx: number, dy: number, but: readonly string[]): [number, number] {
    const { desk } = this;
    const st = desk.studio;
    this.lines = [];
    if (!desk.set.snap) return [dx, dy];
    const near = 6 / (st.now?.view.scale ?? 1);
    const b = boundsOf(q);
    const d = st.doc;
    const xs = [0, d.width / 2, d.width];
    const ys = [0, d.height / 2, d.height];
    if (desk.set.guides) for (const g of d.guides) (g.axis === 'x' ? xs : ys).push(g.at);
    for (const l of d.layers) {
      if (!l.visible || but.includes(l.id)) continue;
      const o = st.boxOf(l);
      if (!o) continue;
      const r = boundsOf(corners(o.matrix, o.width, o.height));
      xs.push(r.x, r.x + r.w / 2, r.x + r.w);
      ys.push(r.y, r.y + r.h / 2, r.y + r.h);
    }
    if (desk.set.grid) {
      const g = desk.set.gridStep;
      for (const v of [b.x + dx, b.x + b.w + dx]) xs.push(Math.round(v / g) * g);
      for (const v of [b.y + dy, b.y + b.h + dy]) ys.push(Math.round(v / g) * g);
    }
    const one = (own: number[], lines: number[], by: number, axis: 'x' | 'y') => {
      let best = near;
      let out = by;
      let line = 0;
      for (const v of own)
        for (const l of lines)
          if (Math.abs(v + by - l) < best) {
            best = Math.abs(v + by - l);
            out = l - v;
            line = l;
          }
      if (best < near) this.lines.push({ axis, at: line });
      return out;
    };
    return [one([b.x, b.x + b.w / 2, b.x + b.w], xs, dx, 'x'), one([b.y, b.y + b.h / 2, b.y + b.h], ys, dy, 'y')];
  }

  /* ---------------------------------------------------------------------- tools -- */

  private start(tool: ToolId, p: XY, s: Press, e: PointerEvent): Drag | null {
    const { desk } = this;
    if (desk.placing) return this.dragBox(p, s) ?? this.finishFirst();
    if (s.alt && ['brush', 'pencil', 'bucket', 'gradient', 'recolour'].includes(tool)) return this.takeColour(p, false);
    if (tool in BRUSHES) return this.brush(p, s, e);
    switch (tool) {
      case 'move':
        return this.moveLayer(p, s);
      case 'marquee':
        return this.marquee(p, s);
      case 'lasso':
        return this.lasso(p, s);
      case 'quick':
        return this.quick(p, s);
      case 'wand': {
        const l = desk.look();
        if (p.x < 0 || p.y < 0 || p.x >= l.width || p.y >= l.height) return null;
        desk.choose(wand(l, p.x, p.y, desk.set.tolerance, desk.set.joined, desk.set.soft), this.combine(s), 'Magic wand');
        return null;
      }
      case 'crop':
        return this.dragCrop(p, s);
      case 'pick':
        return this.takeColour(p, s.alt);
      case 'ruler':
        return this.measure(p);
      case 'gradient':
        return this.pullGradient(p);
      case 'bucket': {
        const l = desk.look();
        if (p.x < 0 || p.y < 0 || p.x >= l.width || p.y >= l.height) return null;
        desk.spill(wand(l, p.x, p.y, desk.set.tolerance, desk.set.joined, desk.set.soft));
        return null;
      }
      case 'redeye':
        this.redEye(p);
        return null;
      case 'warp':
        return this.pushPull(p);
      case 'pen':
        return this.pen(p, s);
      case 'text':
        return this.text(p);
      case 'shape':
        return this.shape(p);
      case 'zoom': {
        const from = desk.studio.now?.view.scale ?? 1;
        return {
          move: (_, now) => {
            if (Math.abs(now.x - s.x) > 3) desk.studio.zoomTo(from * Math.exp((now.x - s.x) * 0.01), s.x, s.y);
          },
          up: (_, now) => {
            if (Math.abs(now.x - s.x) <= 3) desk.studio.zoomTo(from * (s.alt ? 0.5 : 2), s.x, s.y);
          },
        };
      }
      default:
        return null;
    }
  }
  private finishFirst(): null {
    this.desk.place();
    return null;
  }

  private moveLayer(p: XY, s: Press): Drag | null {
    const { desk } = this;
    const st = desk.studio;
    const q = this.box();
    const hold = q ? this.hold(s, q) : null;
    if (typeof hold === 'number' || hold === 'turn') return desk.startPlacing() ? this.dragBox(p, s) : null;
    if (desk.set.autoSelect && !st.selection && !s.ctrl) {
      const hit = desk.pickLayerAt(p);
      if (hit && !st.doc.active.includes(hit)) {
        if (s.shift) st.activate([...st.doc.active, hit]);
        else st.activate([hit]);
      } else if (hit && s.shift) st.activate(st.doc.active.filter((id) => id !== hit));
    }
    const ids = this.movable();
    if (!ids.length) {
      notify('This layer is locked.');
      return null;
    }
    if (st.selection || s.alt) {
      // Selected pixels are taken along; with Alt a copy of them, or of the layer.
      if (s.alt && !st.selection) {
        st.duplicate();
        return this.shiftLayers(p, st.doc.active);
      }
      if (!desk.startPlacing()) return null;
      const from = desk.placing?.quad ?? [];
      return {
        move: (now) => {
          const [dx, dy] = this.snap(from, Math.round(now.x - p.x), Math.round(now.y - p.y), []);
          desk.setQuad(from.map((c) => ({ x: c.x + Math.round(dx), y: c.y + Math.round(dy) })));
        },
        up: () => desk.place('Move'),
        cancel: () => desk.leave(),
      };
    }
    return this.shiftLayers(p, ids);
  }
  private shiftLayers(p: XY, ids: readonly string[]): Drag {
    const st = this.desk.studio;
    const q = this.box() ?? [p];
    let by: [number, number] = [0, 0];
    return {
      move: (now, k) => {
        let [dx, dy] = [now.x - p.x, now.y - p.y];
        if (k.shift) [dx, dy] = Math.abs(dx) > Math.abs(dy) ? [dx, 0] : [0, dy];
        [dx, dy] = this.snap(q, dx, dy, ids);
        by = [Math.round(dx), Math.round(dy)];
        st.try(by[0] || by[1] ? st.move(by[0], by[1], ids) : null);
      },
      up: () => {
        if (by[0] || by[1]) st.commit('Move', st.move(by[0], by[1], ids));
        else st.try(null);
      },
      cancel: () => st.try(null),
    };
  }
  /** Drags a handle, the inside or the outside of the box that is being placed. */
  private dragBox(p: XY, s: Press): Drag | null {
    const { desk } = this;
    const from = desk.placing?.quad;
    if (!from) return null;
    const hold = this.hold(s, from);
    if (hold === null) return null;
    const centre = mid(from[0], from[2]);
    const move = (now: XY, k: Press) => {
      if (hold === 'in') {
        const [dx, dy] = this.snap(from, Math.round(now.x - p.x), Math.round(now.y - p.y), desk.placing?.ids ?? []);
        desk.setQuad(from.map((c) => ({ x: c.x + dx, y: c.y + dy })));
        return;
      }
      if (hold === 'turn') {
        let a = ((Math.atan2(now.y - centre.y, now.x - centre.x) - Math.atan2(p.y - centre.y, p.x - centre.x)) * 180) / Math.PI;
        if (k.shift) a = Math.round(a / 15) * 15;
        const m = chain(shift(centre.x, centre.y), turned(a), shift(-centre.x, -centre.y));
        desk.setQuad(from.map((c) => apply(m, c.x, c.y)));
        return;
      }
      const all = holds(from);
      const [dx, dy] = [now.x - p.x, now.y - p.y];
      const mode = k.ctrl ? 'distort' : this.placeMode;
      if (mode !== 'free' && hold < 4) {
        const next = from.map((c, i) => (i === hold ? { x: c.x + dx, y: c.y + dy } : c));
        if (mode === 'perspective') {
          // The corner beside it goes the other way along the same side.
          const flat = Math.abs(dx) > Math.abs(dy);
          const other = flat ? [1, 0, 3, 2][hold] : [3, 2, 1, 0][hold];
          next[hold] = { x: from[hold].x + (flat ? dx : 0), y: from[hold].y + (flat ? 0 : dy) };
          next[other] = { x: from[other].x - (flat ? dx : 0), y: from[other].y - (flat ? 0 : dy) };
        }
        desk.setQuad(next);
        return;
      }
      if (mode !== 'free' && hold >= 4) {
        const [i, j] = [
          [0, 1],
          [1, 2],
          [2, 3],
          [3, 0],
        ][hold - 4];
        desk.setQuad(from.map((c, n) => (n === i || n === j ? { x: c.x + dx, y: c.y + dy } : c)));
        return;
      }
      // Sizing in the box's own directions, from the handle opposite or from the middle.
      const pivot = k.alt ? centre : all[hold < 4 ? (hold + 2) % 4 : ((hold - 4 + 2) % 4) + 4];
      const u = { x: from[1].x - from[0].x, y: from[1].y - from[0].y };
      const v = { x: from[3].x - from[0].x, y: from[3].y - from[0].y };
      const det = u.x * v.y - u.y * v.x || 1;
      const local = (q: XY): [number, number] => {
        const [x, y] = [q.x - pivot.x, q.y - pivot.y];
        return [(x * v.y - y * v.x) / det, (u.x * y - u.y * x) / det];
      };
      const [ax, ay] = local(all[hold]);
      const [bx, by] = local({ x: all[hold].x + dx, y: all[hold].y + dy });
      let kx = Math.abs(ax) > 1e-6 ? bx / ax : 1;
      let ky = Math.abs(ay) > 1e-6 ? by / ay : 1;
      if (hold < 4 && !k.shift) {
        // Along the diagonal, so that nothing is stretched.
        const [lu, lv] = [Math.hypot(u.x, u.y), Math.hypot(v.x, v.y)];
        const t = (bx * ax * lu * lu + by * ay * lv * lv) / (ax * ax * lu * lu + ay * ay * lv * lv);
        kx = t;
        ky = t;
      }
      if (hold >= 4) [kx, ky] = hold % 2 === 0 ? [1, ky] : [kx, 1];
      const least = (n: number) => (Math.abs(n) < 0.002 ? 0.002 * (n < 0 ? -1 : 1) : n);
      [kx, ky] = [least(kx), least(ky)];
      desk.setQuad(
        from.map((c) => {
          const [x, y] = local(c);
          return { x: pivot.x + x * kx * u.x + y * ky * v.x, y: pivot.y + x * kx * u.y + y * ky * v.y };
        }),
      );
    };
    return { move, up: () => {}, cancel: () => desk.setQuad(from) };
  }

  private marquee(p: XY, s: Press): Drag | null {
    const { desk } = this;
    const st = desk.studio;
    const how = this.combine(s);
    const sel = st.selection;
    const [px, py] = [Math.floor(p.x), Math.floor(p.y)];
    if (how === 'new' && sel && px >= 0 && py >= 0 && px < sel.width && py < sel.height && sel.data[py * sel.width + px] > 127) return this.moveSelection(p, sel);
    const start = { x: Math.round(p.x), y: Math.round(p.y) };
    let r = rect(start.x, start.y, 0, 0);
    const round = desk.set.marquee === 'ellipse';
    return {
      move: (now, k) => {
        let [w, h] = [Math.round(now.x) - start.x, Math.round(now.y) - start.y];
        const { marqueeStyle: style, marqueeW, marqueeH } = desk.set;
        if (style === 'fixed') {
          r = rect(Math.round(now.x), Math.round(now.y), marqueeW, marqueeH);
        } else {
          const ratio = style === 'ratio' ? marqueeW / marqueeH : k.shift && how === 'new' ? 1 : 0;
          if (ratio) {
            const m = Math.max(Math.abs(w), Math.abs(h) * ratio);
            w = Math.round(m * Math.sign(w || 1));
            h = Math.round((m / ratio) * Math.sign(h || 1));
          }
          const middle = k.alt && how === 'new';
          r = middle
            ? rect(start.x - Math.abs(w), start.y - Math.abs(h), Math.abs(w) * 2, Math.abs(h) * 2)
            : rect(Math.min(start.x, start.x + w), Math.min(start.y, start.y + h), Math.abs(w), Math.abs(h));
        }
        this.ellipse = round ? r : null;
        this.rough = round ? null : corners(shift(r.x, r.y), r.w, r.h);
        this.roughClosed = true;
      },
      up: () => {
        this.rough = null;
        this.ellipse = null;
        if (desk.set.marqueeStyle === 'fixed' && !r.w) r = rect(start.x, start.y, desk.set.marqueeW, desk.set.marqueeH);
        if (r.w < 1 || r.h < 1) {
          if (how === 'new') st.select(null);
          return;
        }
        const { width, height } = st.doc;
        const mask = pathMask(width, height, (c) => (round ? c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2) : c.rect(r.x, r.y, r.w, r.h)), round && desk.set.soft);
        desk.choose(mask, how, round ? 'Ellipse selection' : 'Box selection');
      },
      cancel: () => {
        this.rough = null;
        this.ellipse = null;
      },
    };
  }
  private moveSelection(p: XY, sel: Bitmap): Drag {
    const st = this.desk.studio;
    let by: [number, number] = [0, 0];
    const lines = st.antLines();
    return {
      move: (now) => {
        by = [Math.round(now.x - p.x), Math.round(now.y - p.y)];
        this.shifted = { lines, by };
      },
      up: () => {
        this.shifted = null;
        if (!by[0] && !by[1]) {
          st.select(null);
          return;
        }
        const moved = reframe(sel, by[0], by[1], sel.width, sel.height);
        st.commit('Move selection', st.doc, { selection: contentBox(moved) ? moved : null, changed: rect(0, 0, 1, 1) });
      },
      cancel: () => {
        this.shifted = null;
      },
    };
  }
  private shifted: { lines: [number, number][][]; by: [number, number] } | null = null;

  private lasso(p: XY, s: Press): Drag | null {
    const { desk } = this;
    const how = this.combine(s);
    if (desk.set.lasso !== 'free') {
      if (desk.set.lasso === 'magnetic') this.looked ??= desk.look();
      const first = this.corners[0];
      if (first && this.corners.length > 2 && far(this.onScreen([first])[0], s) < 9) {
        this.closeLasso(how);
        return null;
      }
      if (this.wirePart.length > 1) {
        // Not every pixel of the way has to be kept.
        this.corners.push(...this.wirePart.filter((_, i) => i % 3 === 0 && i > 0));
      }
      this.corners.push(p);
      this.wirePart = [];
      return null;
    }
    const points = [p];
    this.rough = points;
    this.roughClosed = false;
    return {
      move: (now) => {
        if (far(now, points[points.length - 1]) > 0.5) points.push(now);
      },
      up: () => {
        this.rough = null;
        if (points.length < 3) {
          if (how === 'new') desk.studio.select(null);
          return;
        }
        this.choosePoints(points, how);
      },
      cancel: () => {
        this.rough = null;
      },
    };
  }
  private choosePoints(points: readonly XY[], how: Combine): void {
    const { width, height } = this.desk.studio.doc;
    const mask = pathMask(
      width,
      height,
      (c) => {
        points.forEach((q, i) => {
          if (i) c.lineTo(q.x, q.y);
          else c.moveTo(q.x, q.y);
        });
        c.closePath();
      },
      this.desk.set.soft,
    );
    this.desk.choose(mask, how, 'Lasso');
  }
  private closeLasso(how: Combine): void {
    const points = this.corners;
    this.dropLasso();
    if (points.length > 2) this.choosePoints(points, how);
  }
  dropLasso(): void {
    this.corners = [];
    this.wirePart = [];
    this.looked = null;
    this.rough = null;
    this.draw();
  }

  private quick(p: XY, s: Press): Drag {
    const { desk } = this;
    const st = desk.studio;
    const how = this.combine(s);
    const look = desk.look();
    const before = st.selection;
    const seeds: XY[] = [p];
    let waiting = 0;
    let mask: Uint8ClampedArray | null = null;
    const grow = () => {
      waiting = 0;
      mask = quickSelect(look, seeds, desk.tip.size, null);
      this.trialMask = mask;
      this.draw();
    };
    grow();
    return {
      move: (now) => {
        if (far(now, seeds[seeds.length - 1]) < desk.tip.size / 6) return;
        seeds.push(now);
        waiting ||= window.setTimeout(grow, 40);
      },
      up: () => {
        clearTimeout(waiting);
        grow();
        this.trialMask = null;
        if (mask) desk.choose(mask, how === 'new' && before ? 'add' : how, 'Quick selection');
      },
      cancel: () => {
        clearTimeout(waiting);
        this.trialMask = null;
      },
    };
  }
  private trialMask: Uint8ClampedArray | null = null;

  private takeColour(p: XY, second: boolean): Drag {
    const take = (q: XY) => {
      const c = this.desk.colourAt(q);
      if (c) this.desk.put(second ? { back: c } : { fore: c });
    };
    take(p);
    return { move: (now) => take(now), up: () => {} };
  }
  private measure(p: XY): Drag {
    const { desk } = this;
    desk.ruler = { a: p, b: p };
    desk.tell();
    return {
      move: (now, k) => {
        let b = now;
        if (k.shift) b = even(p, now);
        desk.ruler = { a: p, b };
        desk.tell();
      },
      up: () => {
        if (desk.ruler && far(desk.ruler.a, desk.ruler.b) < 1) desk.ruler = null;
        desk.tell();
      },
    };
  }
  private pullGradient(p: XY): Drag {
    this.pull = { a: p, b: p };
    return {
      move: (now, k) => {
        this.pull = { a: p, b: k.shift ? even(p, now) : now };
      },
      up: () => {
        const g = this.pull;
        this.pull = null;
        if (g && far(g.a, g.b) > 1) this.desk.pour(g.a, g.b);
      },
      cancel: () => {
        this.pull = null;
      },
    };
  }

  /** The pixels to paint on, wherever painting goes now. */
  private paper(): { bitmap: Bitmap; x: number; y: number; lockAlpha: boolean } | null {
    const { desk } = this;
    const st = desk.studio;
    const l = st.active;
    if (desk.target === 'selection' && st.now) {
      st.now.selection ??= newBitmap(st.doc.width, st.doc.height, 1);
      return { bitmap: st.now.selection, x: 0, y: 0, lockAlpha: false };
    }
    if (!l) {
      notify('Choose a layer first.');
      return null;
    }
    if (l.locked) {
      notify(`The layer “${l.name}” is locked.`);
      return null;
    }
    if (desk.target === 'mask' && l.mask) return { bitmap: bitmap(l.mask.bitmap), x: 0, y: 0, lockAlpha: false };
    const p = st.paintable();
    if (!p) {
      notify(
        l.kind === 'raster'
          ? 'This is a smart layer. Layer > To pixels makes it one to paint on.'
          : l.kind === 'adjust'
            ? 'This layer changes what is below it and has no pixels. Choose another layer, or paint on its mask.'
            : 'This layer has no pixels of its own. Add an empty layer above it, or use Layer > To pixels.',
      );
      return null;
    }
    return { bitmap: p.bitmap, x: p.layer.x, y: p.layer.y, lockAlpha: p.layer.lockAlpha };
  }
  private brush(p: XY, s: Press, e: PointerEvent): Drag | null {
    const { desk } = this;
    const st = desk.studio;
    const tool = desk.tool;
    if (s.alt && (tool === 'clone' || tool === 'heal')) {
      desk.source = { at: p, layer: st.active?.id ?? null, shift: null };
      desk.tell();
      return null;
    }
    if ((tool === 'clone' || tool === 'heal') && !desk.source) {
      notify('First hold Alt and click where to copy from.');
      return null;
    }
    const paper = this.paper();
    if (!paper) return null;
    const kind = (BRUSHES[tool] as (d: Desk) => StrokeKind)(desk);
    let source: StrokeOptions['source'] = null;
    let by: XY = { x: 0, y: 0 };
    if (tool === 'clone' || tool === 'heal' || tool === 'spot') source = desk.look();
    if ((tool === 'clone' || tool === 'heal') && desk.source) {
      by = desk.set.aligned && desk.source.shift ? desk.source.shift : { x: Math.round(desk.source.at.x - p.x), y: Math.round(desk.source.at.y - p.y) };
      desk.source = { ...desk.source, shift: by };
    }
    if (tool === 'history') {
      source = st.active ? st.pixelsAt(desk.historyFrom, st.active.id) : null;
      if (!source) {
        notify('At that step this layer had no pixels. Choose another step in the History panel.');
        return null;
      }
    }
    const colour = desk.target === 'selection' ? (kind === 'erase' ? '#000000' : '#ffffff') : desk.set.fore;
    const options: StrokeOptions = {
      tip: desk.tip,
      kind,
      colour,
      blend: desk.target === 'layer' ? desk.set.blend : 'normal',
      range: desk.set.range,
      selection: desk.target === 'selection' ? null : st.selection,
      lockAlpha: paper.lockAlpha,
      source,
      shift: { ...by },
      tolerance: desk.set.tolerance,
    };
    const stroke = new Stroke(paper.bitmap, paper.x, paper.y, options);
    desk.stroke = stroke;
    const force = (q: PointerEvent) => (q.pointerType === 'pen' ? Math.max(0.02, q.pressure) : 1);
    const go = (q: XY, power: number) => {
      const changed = stroke.to(q.x, q.y, power);
      if (tool === 'spot') this.spots.push({ ...q, r: desk.tip.size / 2 });
      if (changed) st.refresh(changed);
    };
    if (s.shift && this.last) go(this.last, force(e));
    go(p, force(e));
    let at = p;
    return {
      move: (now, _, q) => {
        at = now;
        go(now, force(q));
      },
      up: () => {
        // The steadied hand catches up.
        for (let i = 0; i < 12 && desk.tip.smooth > 0; i++) go(at, 1);
        this.last = at;
        this.spots = [];
        desk.stroke = null;
        if (tool === 'spot' && stroke.box && source) {
          const from = bestSource(source, stroke.box);
          options.shift.x = from.x;
          options.shift.y = from.y;
        }
        const { patches, changed } = stroke.finish();
        const name = TOOLS.find((t) => t.id === tool)?.name ?? 'Paint';
        if (desk.target === 'selection' && st.now) {
          st.commit('Paint selection', st.doc, { patches, selection: st.now.selection, changed });
          return;
        }
        st.commit(name, st.doc, { patches, changed });
      },
      cancel: () => {
        this.spots = [];
        stroke.cancel();
        desk.stroke = null;
        st.refresh();
      },
    };
  }
  private spots: { x: number; y: number; r: number }[] = [];

  private redEye(p: XY): void {
    const paper = this.paper();
    if (!paper) return;
    const { desk } = this;
    const b = paper.bitmap;
    const r = Math.max(6, desk.set.tips.spot?.size ?? 30);
    const [cx, cy] = [p.x - paper.x, p.y - paper.y];
    const area = intersect(rect(Math.floor(cx - r), Math.floor(cy - r), Math.ceil(r * 2), Math.ceil(r * 2)), rect(0, 0, b.width, b.height));
    if (isEmpty(area) || b.channels !== 4) return;
    const painting = new Painting(b);
    painting.about(area);
    let n = 0;
    for (let y = area.y; y < area.y + area.h; y++)
      for (let x = area.x; x < area.x + area.w; x++) {
        const i = (y * b.width + x) * 4;
        const [R, G, B] = [b.data[i], b.data[i + 1], b.data[i + 2]];
        const cool = Math.max(G, B, 1);
        const red = Math.max(0, Math.min(1, (R / cool - 1.45) * 2.2)) * (R > 50 ? 1 : 0);
        const k = red * Math.max(0, Math.min(1, (1 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / r) * 4));
        if (k <= 0) continue;
        const dark = ((G + B) / 2) * 0.75;
        for (let z = 0; z < 3; z++) b.data[i + z] += (dark - b.data[i + z]) * k;
        n++;
      }
    if (!n) {
      notify('There is nothing red here. Click in the middle of the pupil.');
      return;
    }
    copyIn(b, area, copyOut(b, area));
    desk.studio.commit('Red eye', desk.studio.doc, { patches: painting.done(), changed: { ...area, x: area.x + paper.x, y: area.y + paper.y } });
  }
  private pushPull(p: XY): Drag | null {
    const { desk } = this;
    const st = desk.studio;
    const paper = this.paper();
    if (!paper || !st.now) return null;
    // The field goes on from stroke to stroke, as long as nothing else changed the pixels.
    if (!this.warp || this.warp.of.target.id !== paper.bitmap.id || this.warp.step !== st.now.at) this.warp = { of: new Warp(paper.bitmap, paper.x, paper.y), step: st.now.at };
    const w = this.warp.of;
    w.begin();
    let last = p;
    let timer = 0;
    const dab = (q: XY) => {
      const changed = w.dab(desk.set.warp, q.x, q.y, q.x - last.x, q.y - last.y, desk.tip.size, desk.tip.opacity / 100, st.selection);
      last = q;
      if (changed) st.refresh(changed);
    };
    // Swelling and twisting go on while the button is held.
    if (desk.set.warp !== 'push') timer = window.setInterval(() => dab(last), 30);
    return {
      move: (now) => {
        const n = Math.max(1, Math.ceil(far(now, last) / Math.max(1, desk.tip.size / 12)));
        const from = last;
        for (let i = 1; i <= n; i++) dab({ x: from.x + ((now.x - from.x) * i) / n, y: from.y + ((now.y - from.y) * i) / n });
      },
      up: () => {
        clearInterval(timer);
        const { patches, changed } = w.end();
        st.commit('Push and pull', st.doc, { patches, changed });
        if (this.warp && st.now) this.warp.step = st.now.at;
      },
    };
  }

  private text(p: XY): Drag | null {
    const { desk } = this;
    const st = desk.studio;
    const hit = desk.pickLayerAt(p);
    const l = hit ? findLayer(st.doc.layers, hit) : null;
    if (l?.kind === 'text') {
      st.activate([l.id]);
      desk.typing = l.id;
      desk.tell();
      return null;
    }
    let width = 0;
    return {
      move: (now) => {
        width = Math.max(0, Math.round(now.x - p.x));
        this.rough = width > 10 ? corners(shift(p.x, p.y), width, Math.max(10, now.y - p.y)) : null;
        this.roughClosed = true;
      },
      up: () => {
        this.rough = null;
        const style = { ...desk.set.text, text: '', colour: desk.set.fore, width: width > 10 ? width : 0 };
        const made = textLayer(style, { name: st.fresh('Text'), x: Math.round(p.x), y: Math.round(p.y - (width > 10 ? 0 : style.size * 0.8)) });
        st.add(made, 'Text');
        desk.typing = made.id;
        desk.tell();
      },
    };
  }
  private shape(p: XY): Drag {
    const { desk } = this;
    const st = desk.studio;
    const s = desk.set.shape;
    const name = { rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', star: 'Star', line: 'Line', arrow: 'Arrow', path: 'Path' }[s.form];
    let made: Layer | null = null;
    const line = s.form === 'line' || s.form === 'arrow';
    const start = { x: Math.round(p.x), y: Math.round(p.y) };
    const id = shapeLayer({}).id;
    return {
      move: (now, k) => {
        let [w, h] = [Math.round(now.x) - start.x, Math.round(now.y) - start.y];
        if (line) {
          const e = k.shift ? even(start, now) : now;
          const long = Math.max(1, Math.hypot(e.x - start.x, e.y - start.y));
          const a = (Math.atan2(e.y - start.y, e.x - start.x) * 180) / Math.PI;
          const base = shapeLayer({ ...s, width: long, height: Math.max(s.strokeWidth, 1), stroke: s.stroke ?? s.fill ?? desk.set.fore }, { name });
          made = { ...base, id, matrix: chain(shift(start.x, start.y), turned(a), shift(0, -Math.max(s.strokeWidth, 1) / 2)), x: 0, y: 0 } as Layer;
        } else {
          if (k.shift) {
            const m = Math.max(Math.abs(w), Math.abs(h));
            w = m * Math.sign(w || 1);
            h = m * Math.sign(h || 1);
          }
          const r = k.alt
            ? rect(start.x - Math.abs(w), start.y - Math.abs(h), Math.abs(w) * 2, Math.abs(h) * 2)
            : rect(Math.min(start.x, start.x + w), Math.min(start.y, start.y + h), Math.abs(w), Math.abs(h));
          made = r.w && r.h ? { ...shapeLayer({ ...s, width: r.w, height: r.h }, { name, x: r.x, y: r.y }), id } : null;
        }
        st.try(made ? insertAbove(st.doc, made, st.active?.id ?? null) : null);
      },
      up: () => {
        if (made) st.add(made, name);
        else st.try(null);
      },
      cancel: () => st.try(null),
    };
  }

  /* ----------------------------------------------------------------------- crop -- */

  private dragCrop(p: XY, s: Press): Drag | null {
    const { desk } = this;
    if (!desk.crop) desk.startCrop();
    const from = desk.crop;
    if (!from) return null;
    const hold = this.hold(s, from.quad);
    const q0 = from.quad;
    const centre = mid(q0[0], q0[2]);
    const put = (quad: XY[], turn = from.turn) => {
      desk.crop = { quad, turn };
      desk.tell();
    };
    if (desk.set.cropFree && typeof hold === 'number' && hold < 4) return { move: (now) => put(q0.map((c, i) => (i === hold ? now : c))), up: () => {} };
    const a = (from.turn * Math.PI) / 180;
    const back = chain(turned(-from.turn), shift(-centre.x, -centre.y));
    const forth = invert(back);
    void a;
    return {
      move: (now, k) => {
        if (hold === null || hold === 'turn') {
          let by = ((Math.atan2(now.y - centre.y, now.x - centre.x) - Math.atan2(p.y - centre.y, p.x - centre.x)) * 180) / Math.PI;
          if (k.shift) by = Math.round((from.turn + by) / 15) * 15 - from.turn;
          const turn = from.turn + by;
          const m = chain(shift(centre.x, centre.y), turned(by), shift(-centre.x, -centre.y));
          put(
            q0.map((c) => apply(m, c.x, c.y)),
            Math.abs(turn) < 0.05 ? 0 : turn,
          );
          return;
        }
        if (hold === 'in') {
          const [dx, dy] = this.snap(q0, Math.round(now.x - p.x), Math.round(now.y - p.y), []);
          put(q0.map((c) => ({ x: c.x + dx, y: c.y + dy })));
          return;
        }
        // In the box's own upright frame.
        const l = q0.map((c) => apply(back, c.x, c.y));
        const n = apply(back, now.x, now.y);
        let [x0, y0, x1, y1] = [l[0].x, l[0].y, l[2].x, l[2].y];
        const [left, right] = [hold === 0 || hold === 3 || hold === 7, hold === 1 || hold === 2 || hold === 5];
        const [top, bottom] = [hold === 0 || hold === 1 || hold === 4, hold === 2 || hold === 3 || hold === 6];
        if (left) x0 = Math.min(x1 - 1, n.x);
        if (right) x1 = Math.max(x0 + 1, n.x);
        if (top) y0 = Math.min(y1 - 1, n.y);
        if (bottom) y1 = Math.max(y0 + 1, n.y);
        const ratio = desk.ratio() ?? (k.shift ? (l[2].x - l[0].x) / (l[2].y - l[0].y) : null);
        if (ratio) {
          let [w, h] = [x1 - x0, y1 - y0];
          if (hold === 4 || hold === 6) w = h * ratio;
          else if (hold === 5 || hold === 7) h = w / ratio;
          else if (w / h > ratio) h = w / ratio;
          else w = h * ratio;
          if (left) x0 = x1 - w;
          else if (right) x1 = x0 + w;
          else [x0, x1] = [(x0 + x1 - w) / 2, (x0 + x1 + w) / 2];
          if (top) y0 = y1 - h;
          else if (bottom) y1 = y0 + h;
          else [y0, y1] = [(y0 + y1 - h) / 2, (y0 + y1 + h) / 2];
        }
        let quad = [
          { x: x0, y: y0 },
          { x: x1, y: y0 },
          { x: x1, y: y1 },
          { x: x0, y: y1 },
        ].map((c) => apply(forth, c.x, c.y));
        if (!from.turn) quad = quad.map((c) => ({ x: Math.round(c.x), y: Math.round(c.y) }));
        put(quad);
      },
      up: () => {},
    };
  }

  /* ------------------------------------------------------------------------ pen -- */

  private nearAnchor(s: XY): { path: number; at: number; part: 'point' | 'in' | 'out' } | null {
    const { desk } = this;
    const m = desk.studio.toScreen();
    // The handles of the chosen point lie on top.
    const c = desk.anchor && desk.path[desk.anchor.path]?.anchors[desk.anchor.at];
    if (c && desk.anchor) {
      if ((c.outX || c.outY) && far(apply(m, c.x + c.outX, c.y + c.outY), s) < 8) return { ...desk.anchor, part: 'out' };
      if ((c.inX || c.inY) && far(apply(m, c.x + c.inX, c.y + c.inY), s) < 8) return { ...desk.anchor, part: 'in' };
    }
    for (let i = 0; i < desk.path.length; i++)
      for (let j = 0; j < desk.path[i].anchors.length; j++) {
        const a = desk.path[i].anchors[j];
        if (far(apply(m, a.x, a.y), s) < 8) return { path: i, at: j, part: 'point' };
      }
    return null;
  }
  private setAnchor(path: number, at: number, change: (a: Anchor) => Anchor): void {
    this.desk.path = this.desk.path.map((q, i) => (i === path ? { ...q, anchors: q.anchors.map((a, j) => (j === at ? change(a) : a)) } : q));
  }
  private pen(p: XY, s: Press): Drag | null {
    const { desk } = this;
    const hit = this.nearAnchor(s);
    const current = desk.path[desk.path.length - 1];
    const drawing = current && !current.closed;
    if (hit?.part === 'point' && drawing && hit.path === desk.path.length - 1 && hit.at === 0 && current.anchors.length > 1 && !s.ctrl) {
      desk.path = desk.path.map((q, i) => (i === hit.path ? { ...q, closed: true } : q));
      desk.anchor = { path: hit.path, at: 0 };
      desk.tell();
      if (desk.set.penMakes === 'shape') desk.shapeFromPath();
      return null;
    }
    if (hit) {
      desk.anchor = { path: hit.path, at: hit.at };
      desk.tell();
      const was = desk.path[hit.path].anchors[hit.at];
      if (s.alt && hit.part === 'point') {
        // Alt makes a corner of a curve, and a curve of a corner.
        this.setAnchor(hit.path, hit.at, (a) => ({ ...a, inX: 0, inY: 0, outX: 0, outY: 0 }));
        return {
          move: (now) => this.setAnchor(hit.path, hit.at, (a) => ({ ...a, outX: now.x - was.x, outY: now.y - was.y, inX: was.x - now.x, inY: was.y - now.y })),
          up: () => {},
        };
      }
      const smooth = Math.abs(was.inX * was.outY - was.inY * was.outX) < 1 && (was.inX || was.inY) !== 0;
      return {
        move: (now, k) =>
          this.setAnchor(hit.path, hit.at, (a) => {
            if (hit.part === 'point') return { ...a, x: was.x + now.x - p.x, y: was.y + now.y - p.y };
            const [hx, hy] = [now.x - a.x, now.y - a.y];
            const own = hit.part === 'out' ? { outX: hx, outY: hy } : { inX: hx, inY: hy };
            if (!smooth || k.alt) return { ...a, ...own };
            const n = hit.part === 'out' ? Math.hypot(was.inX, was.inY) : Math.hypot(was.outX, was.outY);
            const l = Math.hypot(hx, hy) || 1;
            return hit.part === 'out' ? { ...a, ...own, inX: (-hx / l) * n, inY: (-hy / l) * n } : { ...a, ...own, outX: (-hx / l) * n, outY: (-hy / l) * n };
          }),
        up: () => desk.tell(),
      };
    }
    // A click on a line that is there puts a new point into it.
    const on = drawing ? null : nearest(desk.path, p, 7 / (desk.studio.now?.view.scale ?? 1));
    if (on) {
      desk.path = desk.path.map((q, i) => (i === on.path ? split(q, on.at, on.t) : q));
      desk.anchor = { path: on.path, at: on.at + 1 };
      desk.tell();
      return null;
    }
    const a: Anchor = { x: p.x, y: p.y, inX: 0, inY: 0, outX: 0, outY: 0 };
    if (drawing) desk.path = desk.path.map((q, i) => (i === desk.path.length - 1 ? { ...q, anchors: [...q.anchors, a] } : q));
    else desk.path = [...desk.path, { anchors: [a], closed: false }];
    const path = desk.path.length - 1;
    const at = desk.path[path].anchors.length - 1;
    desk.anchor = { path, at };
    desk.tell();
    return {
      move: (now) => this.setAnchor(path, at, (q) => ({ ...q, outX: now.x - q.x, outY: now.y - q.y, inX: q.x - now.x, inY: q.y - now.y })),
      up: () => desk.tell(),
    };
  }
  private endPath(): void {
    const { desk } = this;
    if (desk.set.penMakes === 'shape') desk.shapeFromPath();
    else {
      // The next click begins a new line.
      desk.path = desk.path.filter((q) => q.anchors.length > 1).map((q) => ({ ...q }));
      if (desk.path.length && !desk.path[desk.path.length - 1].closed) desk.path = [...desk.path, { anchors: [], closed: false }];
      desk.anchor = null;
      desk.tell();
    }
    this.draw();
  }
  private dropAnchor(): void {
    const { desk } = this;
    const c = desk.anchor ?? { path: desk.path.length - 1, at: desk.path[desk.path.length - 1].anchors.length - 1 };
    desk.path = desk.path.map((q, i) => (i === c.path ? { ...q, anchors: q.anchors.filter((_, j) => j !== c.at) } : q)).filter((q) => q.anchors.length);
    desk.anchor = null;
    desk.tell();
    this.draw();
  }

  /* -------------------------------------------------------------------- overlay -- */

  draw(): void {
    const { canvas, desk } = this;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = canvas.width / Math.max(1, canvas.clientWidth);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    const st = desk.studio;
    if (!st.now) return;
    const m = st.toScreen();
    const d = st.doc;
    const style = getComputedStyle(canvas);
    const accent = style.getPropertyValue('--accent').trim() || '#2f81f7';
    const scale = st.now.view.scale;
    if (scale >= 8) this.pixelLines(ctx, m, scale);
    if (desk.set.grid) this.gridLines(ctx, m, desk.set.gridStep, scale);
    if (desk.set.guides) for (const g of d.guides) this.guide(ctx, m, g.axis, g.at, '#20b8cd');
    for (const g of this.lines) this.guide(ctx, m, g.axis, g.at, '#ff3ea5');

    if (st.selection && !st.veil && !this.trialMask) this.ants(ctx, times(m, this.shifted ? shift(this.shifted.by[0], this.shifted.by[1]) : [1, 0, 0, 0, 1, 0, 0, 0, 1]), st.antLines());
    if (this.trialMask) this.veil(ctx, m, this.trialMask);
    if (this.rough && this.rough.length > 1) this.twoTone(ctx, () => this.line(ctx, this.onScreen(this.rough as XY[]), this.roughClosed));
    if (this.ellipse) {
      const r = this.ellipse;
      this.twoTone(ctx, () => {
        ctx.beginPath();
        for (let i = 0; i <= 90; i++) {
          const p = apply(m, r.x + r.w / 2 + (Math.cos((i / 45) * Math.PI) * r.w) / 2, r.y + r.h / 2 + (Math.sin((i / 45) * Math.PI) * r.h) / 2);
          if (i) ctx.lineTo(p.x, p.y);
          else ctx.moveTo(p.x, p.y);
        }
      });
    }
    if (this.corners.length) {
      const all = [...this.corners, ...this.wirePart.slice(1)];
      if (desk.set.lasso === 'polygon' && desk.pointer) all.push(desk.pointer);
      const s = this.onScreen(all);
      this.twoTone(ctx, () => this.line(ctx, s, false));
      this.dot(ctx, s[0], accent, 4);
    }
    if (desk.crop) this.drawCrop(ctx, desk.crop.quad);
    const q = desk.crop ? null : this.box();
    if (q) this.drawBox(ctx, q, accent, !!desk.placing);
    if (desk.path.length) this.drawPath(ctx, m, accent);
    if (this.pull) {
      const [a, b] = this.onScreen([this.pull.a, this.pull.b]);
      this.twoTone(ctx, () => this.line(ctx, [a, b], false));
      this.dot(ctx, a, desk.set.gradient.stops[0]?.colour ?? '#000', 6);
      this.dot(ctx, b, desk.set.gradient.stops[desk.set.gradient.stops.length - 1]?.colour ?? '#fff', 6);
    }
    if (desk.ruler) {
      const [a, b] = this.onScreen([desk.ruler.a, desk.ruler.b]);
      this.twoTone(ctx, () => this.line(ctx, [a, b], false));
      this.dot(ctx, a, accent, 4);
      this.dot(ctx, b, accent, 4);
    }
    if (desk.typing) {
      const l = findLayer(d.layers, desk.typing);
      if (l?.kind === 'text') {
        const b = textBox(l.style);
        const matrix = times(l.matrix ?? shift(l.x, l.y), shift(b.left, 0));
        const c = this.onScreen(corners(matrix, Math.max(b.width, l.style.size * 0.4), Math.max(b.height, l.style.size)));
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.5;
        this.line(ctx, c, true);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    for (const s of this.spots) {
      const p = apply(m, s.x, s.y);
      ctx.fillStyle = 'rgba(20, 20, 20, 0.18)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, s.r * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    if (desk.source && (desk.tool === 'clone' || desk.tool === 'heal')) {
      const from = desk.source.shift && desk.pointer && (desk.stroke || desk.set.aligned) ? { x: desk.pointer.x + desk.source.shift.x, y: desk.pointer.y + desk.source.shift.y } : desk.source.at;
      const p = apply(m, from.x, from.y);
      this.twoTone(ctx, () => {
        ctx.beginPath();
        ctx.moveTo(p.x - 8, p.y);
        ctx.lineTo(p.x + 8, p.y);
        ctx.moveTo(p.x, p.y - 8);
        ctx.lineTo(p.x, p.y + 8);
      });
    }
    if (desk.pointer && hasTip(desk.tool) && !this.panning && !this.space && !desk.placing) this.drawTip(ctx, m, desk.pointer, scale);
    if (desk.set.rulers) this.rulers(ctx, m, scale, style);
  }

  private line(ctx: CanvasRenderingContext2D, points: readonly XY[], closed: boolean): void {
    ctx.beginPath();
    points.forEach((p, i) => {
      if (i) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
    });
    if (closed) ctx.closePath();
  }
  /** Seen on light and on dark. */
  private twoTone(ctx: CanvasRenderingContext2D, path: () => void): void {
    path();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.stroke();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }
  private dot(ctx: CanvasRenderingContext2D, p: XY, colour: string, r: number): void {
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }
  private ants(ctx: CanvasRenderingContext2D, m: Matrix, lines: readonly (readonly [number, number])[][]): void {
    ctx.beginPath();
    for (const l of lines) {
      l.forEach(([x, y], i) => {
        const p = apply(m, x, y);
        if (i) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
      });
      ctx.closePath();
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -this.dash;
    ctx.strokeStyle = '#000';
    ctx.stroke();
    ctx.setLineDash([]);
  }
  private veil(ctx: CanvasRenderingContext2D, m: Matrix, mask: Uint8ClampedArray): void {
    const { width, height } = this.desk.studio.doc;
    if (!this.trialPicture || this.trialPicture.of !== mask) {
      const c = document.createElement('canvas');
      const k = Math.min(1, 1200 / Math.max(width, height));
      c.width = Math.max(1, Math.round(width * k));
      c.height = Math.max(1, Math.round(height * k));
      const o = c.getContext('2d');
      const image = o?.createImageData(c.width, c.height);
      if (!o || !image) return;
      for (let y = 0; y < c.height; y++)
        for (let x = 0; x < c.width; x++) {
          const i = (y * c.width + x) * 4;
          image.data[i] = 47;
          image.data[i + 1] = 129;
          image.data[i + 2] = 247;
          image.data[i + 3] = mask[Math.min(height - 1, Math.floor(y / k)) * width + Math.min(width - 1, Math.floor(x / k))] * 0.45;
        }
      o.putImageData(image, 0, 0);
      this.trialPicture = { of: mask, canvas: c, k };
    }
    const { canvas, k } = this.trialPicture;
    ctx.save();
    ctx.transform(m[0] / k, m[3] / k, m[1] / k, m[4] / k, m[2], m[5]);
    ctx.drawImage(canvas, 0, 0);
    ctx.restore();
  }
  private trialPicture: { of: Uint8ClampedArray; canvas: HTMLCanvasElement; k: number } | null = null;

  private drawBox(ctx: CanvasRenderingContext2D, q: readonly XY[], accent: string, busy: boolean): void {
    const s = this.onScreen(q);
    this.line(ctx, s, true);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
    ctx.stroke();
    ctx.lineWidth = busy ? 1.75 : 1.25;
    ctx.strokeStyle = accent;
    ctx.stroke();
    const small = Math.min(far(s[0], s[1]), far(s[1], s[2])) < 28;
    holds(s).forEach((h, i) => {
      if (small && i >= 4) return;
      ctx.beginPath();
      ctx.rect(h.x - 4, h.y - 4, 8, 8);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = accent;
      ctx.stroke();
    });
  }
  private drawCrop(ctx: CanvasRenderingContext2D, q: readonly XY[]): void {
    const s = this.onScreen(q);
    ctx.beginPath();
    ctx.rect(0, 0, this.canvas.clientWidth, this.canvas.clientHeight);
    s.forEach((p, i) => {
      if (i) ctx.lineTo(p.x, p.y);
      else ctx.moveTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.fill('evenodd');
    const grid = { none: [], thirds: [1 / 3, 2 / 3], golden: [0.382, 0.618], fine: [1, 2, 3, 4, 5, 6, 7].map((n) => n / 8) }[this.desk.set.cropGrid];
    const m = toQuad(1, 1, s);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    for (const t of grid) {
      this.line(ctx, [apply(m, t, 0), apply(m, t, 1)], false);
      ctx.stroke();
      this.line(ctx, [apply(m, 0, t), apply(m, 1, t)], false);
      ctx.stroke();
    }
    this.line(ctx, s, true);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    for (const h of holds(s)) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(h.x - 4.5, h.y - 4.5, 9, 9);
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 1;
      ctx.strokeRect(h.x - 4.5, h.y - 4.5, 9, 9);
    }
  }
  private drawPath(ctx: CanvasRenderingContext2D, m: Matrix, accent: string): void {
    const { desk } = this;
    const on = (x: number, y: number) => apply(m, x, y);
    const paths = desk.path.map((p) => ({
      ...p,
      anchors: p.anchors.map((a) => {
        const c = on(a.x, a.y);
        const i = on(a.x + a.inX, a.y + a.inY);
        const o = on(a.x + a.outX, a.y + a.outY);
        return { x: c.x, y: c.y, inX: i.x - c.x, inY: i.y - c.y, outX: o.x - c.x, outY: o.y - c.y };
      }),
    }));
    this.twoTone(ctx, () => {
      ctx.beginPath();
      tracePath(ctx, paths);
    });
    const last = paths[paths.length - 1];
    if (desk.tool === 'pen' && last && !last.closed && last.anchors.length && desk.pointer && !this.drag) {
      const a = last.anchors[last.anchors.length - 1];
      const p = on(desk.pointer.x, desk.pointer.y);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.bezierCurveTo(a.x + a.outX, a.y + a.outY, p.x, p.y, p.x, p.y);
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = accent;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    paths.forEach((p, i) => {
      p.anchors.forEach((a, j) => {
        const chosen = desk.anchor?.path === i && desk.anchor.at === j;
        if (chosen)
          for (const [x, y] of [
            [a.inX, a.inY],
            [a.outX, a.outY],
          ]) {
            if (!x && !y) continue;
            ctx.lineWidth = 1;
            ctx.strokeStyle = accent;
            this.line(ctx, [a, { x: a.x + x, y: a.y + y }], false);
            ctx.stroke();
            this.dot(ctx, { x: a.x + x, y: a.y + y }, accent, 3.5);
          }
        ctx.beginPath();
        ctx.rect(a.x - 3.5, a.y - 3.5, 7, 7);
        ctx.fillStyle = chosen ? accent : '#fff';
        ctx.fill();
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = accent;
        ctx.stroke();
      });
    });
  }
  private drawTip(ctx: CanvasRenderingContext2D, m: Matrix, p: XY, scale: number): void {
    const { tip, tool } = this.desk;
    const c = apply(m, p.x, p.y);
    const r = (tip.size * scale) / 2;
    if (r < 2) return;
    const flat = tool === 'quick' || tool === 'warp' ? 1 : Math.max(0.05, tip.roundness / 100);
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate((-tip.angle * Math.PI) / 180);
    const path = () => {
      ctx.beginPath();
      if (tip.form === 'square') ctx.rect(-r, -r * flat, r * 2, r * 2 * flat);
      else ctx.ellipse(0, 0, r, r * flat, 0, 0, Math.PI * 2);
    };
    this.twoTone(ctx, path);
    ctx.restore();
  }
  private guide(ctx: CanvasRenderingContext2D, m: Matrix, axis: 'x' | 'y', at: number, colour: string): void {
    const big = 100_000;
    const [a, b] = axis === 'x' ? [apply(m, at, -big), apply(m, at, big)] : [apply(m, -big, at), apply(m, big, at)];
    ctx.lineWidth = 1;
    ctx.strokeStyle = colour;
    this.line(ctx, [a, b], false);
    ctx.stroke();
  }
  private gridLines(ctx: CanvasRenderingContext2D, m: Matrix, step: number, scale: number): void {
    const { width, height } = this.desk.studio.doc;
    if (step * scale < 5) return;
    ctx.beginPath();
    for (let x = step; x < width; x += step) {
      const [a, b] = [apply(m, x, 0), apply(m, x, height)];
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    for (let y = step; y < height; y += step) {
      const [a, b] = [apply(m, 0, y), apply(m, width, y)];
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(128, 128, 128, 0.5)';
    ctx.stroke();
  }
  /** From far in, a thin line around every pixel. */
  private pixelLines(ctx: CanvasRenderingContext2D, m: Matrix, scale: number): void {
    const { width, height } = this.desk.studio.doc;
    const back = invert(m);
    const seen = boundsOf([apply(back, 0, 0), apply(back, this.canvas.clientWidth, 0), apply(back, this.canvas.clientWidth, this.canvas.clientHeight), apply(back, 0, this.canvas.clientHeight)]);
    const [x0, x1] = [Math.max(0, Math.floor(seen.x)), Math.min(width, Math.ceil(seen.x + seen.w))];
    const [y0, y1] = [Math.max(0, Math.floor(seen.y)), Math.min(height, Math.ceil(seen.y + seen.h))];
    ctx.beginPath();
    for (let x = x0; x <= x1; x++) {
      const [a, b] = [apply(m, x, y0), apply(m, x, y1)];
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    for (let y = y0; y <= y1; y++) {
      const [a, b] = [apply(m, x0, y), apply(m, x1, y)];
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(128, 128, 128, ${Math.min(0.4, scale / 60)})`;
    ctx.stroke();
  }
  private rulers(ctx: CanvasRenderingContext2D, m: Matrix, scale: number, style: CSSStyleDeclaration): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const T = 18;
    ctx.fillStyle = style.getPropertyValue('--panel').trim() || '#222';
    ctx.fillRect(0, 0, w, T);
    ctx.fillRect(0, 0, T, h);
    ctx.fillStyle = style.getPropertyValue('--muted').trim() || '#999';
    ctx.strokeStyle = ctx.fillStyle;
    ctx.font = '9px "JetBrains Mono Variable", "JetBrains Mono", monospace';
    ctx.lineWidth = 1;
    const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    const step = steps.find((s) => s * scale >= 50) ?? 10_000;
    const o = apply(m, 0, 0);
    ctx.beginPath();
    for (let v = Math.ceil((T - o.x) / scale / step) * step; o.x + v * scale < w; v += step) {
      const x = Math.round(o.x + v * scale) + 0.5;
      ctx.moveTo(x, 9);
      ctx.lineTo(x, T);
      ctx.fillText(String(v), x + 2, 9);
    }
    for (let v = Math.ceil((T - o.y) / scale / step) * step; o.y + v * scale < h; v += step) {
      const y = Math.round(o.y + v * scale) + 0.5;
      ctx.moveTo(9, y);
      ctx.lineTo(T, y);
      ctx.save();
      ctx.translate(9, y + 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(String(v), -ctx.measureText(String(v)).width - 2, 0);
      ctx.restore();
    }
    const p = this.desk.pointer && apply(m, this.desk.pointer.x, this.desk.pointer.y);
    if (p) {
      ctx.moveTo(p.x, 0);
      ctx.lineTo(p.x, T);
      ctx.moveTo(0, p.y);
      ctx.lineTo(T, p.y);
    }
    ctx.stroke();
  }
}

/** Turns a direction to the nearest eighth of a turn. */
function even(a: XY, b: XY): XY {
  const n = Math.hypot(b.x - a.x, b.y - a.y);
  const t = (Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) * Math.PI) / 4;
  return { x: a.x + Math.cos(t) * n, y: a.y + Math.sin(t) * n };
}
const bezier = (a: Anchor, b: Anchor, t: number): XY => {
  const u = 1 - t;
  const f = (p: number, q: number, r: number, s: number) => u * u * u * p + 3 * u * u * t * q + 3 * u * t * t * r + t * t * t * s;
  return { x: f(a.x, a.x + a.outX, b.x + b.inX, b.x), y: f(a.y, a.y + a.outY, b.y + b.inY, b.y) };
};
function nearest(paths: readonly SubPath[], p: XY, most: number): { path: number; at: number; t: number } | null {
  let best: { path: number; at: number; t: number } | null = null;
  let least = most;
  paths.forEach((q, i) => {
    const n = q.anchors.length;
    for (let j = 0; j < (q.closed ? n : n - 1); j++)
      for (let k = 1; k < 40; k++) {
        const c = bezier(q.anchors[j], q.anchors[(j + 1) % n], k / 40);
        const d = far(c, p);
        if (d < least) {
          least = d;
          best = { path: i, at: j, t: k / 40 };
        }
      }
  });
  return best;
}
/** A point more on a curve, whose form stays the same. */
function split(q: SubPath, at: number, t: number): SubPath {
  const a = q.anchors[at];
  const b = q.anchors[(at + 1) % q.anchors.length];
  const mix = (p: XY, r: XY): XY => ({ x: p.x + (r.x - p.x) * t, y: p.y + (r.y - p.y) * t });
  const [p0, p1, p2, p3] = [
    { x: a.x, y: a.y },
    { x: a.x + a.outX, y: a.y + a.outY },
    { x: b.x + b.inX, y: b.y + b.inY },
    { x: b.x, y: b.y },
  ];
  const [q0, q1, q2] = [mix(p0, p1), mix(p1, p2), mix(p2, p3)];
  const [r0, r1] = [mix(q0, q1), mix(q1, q2)];
  const c = mix(r0, r1);
  const anchors = q.anchors.map((x, i) => (i === at ? { ...x, outX: q0.x - p0.x, outY: q0.y - p0.y } : i === (at + 1) % q.anchors.length ? { ...x, inX: q2.x - p3.x, inY: q2.y - p3.y } : x));
  anchors.splice(at + 1, 0, { x: c.x, y: c.y, inX: r0.x - c.x, inY: r0.y - c.y, outX: r1.x - c.x, outY: r1.y - c.y });
  return { ...q, anchors };
}

export { changeLayer, isDark, rgb, zoom };
