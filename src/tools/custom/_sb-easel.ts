/** The paper one draws on: pens with pressure, shapes, choosing and moving what was drawn, the camera's frames, and the film while it plays. */
import { type Box, boxAround, caught, drawLayer, drawStroke, lookThrough, type Surface, shifted, strokeAt, thinned, towards } from '../../lib/storyboard/ink';
import { FRAME, type InkTool, type Layer, type Panel, placesOf, type Stroke, type View, wideOf } from '../../lib/storyboard/model';
import { drawMoment, type Painter, stagePixels } from '../../lib/storyboard/play';
import { cornersOf, same } from '../../lib/storyboard/time';
import { notify } from '../../ui/toast';
import { type Desk, drawStage } from './_sb-state';

type Pt = [number, number];
export const makeCanvas = (w: number, h: number): HTMLCanvasElement => Object.assign(document.createElement('canvas'), { width: Math.max(1, w), height: Math.max(1, h) });
interface Drag {
  kind: 'pan' | 'ink' | 'shape' | 'loop' | 'move' | 'size' | 'turn' | 'view' | 'view-size' | 'view-turn' | 'point';
  id: number;
  from: Pt;
  at: Pt;
  screen: Pt;
  /** Which corner, or which view, or which vanishing point. */
  which: string;
  views?: { from: View; to: View };
  layer?: Layer;
  box?: Box;
}
interface Chosen {
  corners: Pt[];
  turn: Pt;
  middle: Pt;
}
/** Where words are being written. */
export interface Writing {
  stroke: Stroke;
  /** Place in the layer, or -1 for new words. */
  index: number;
}
const COLOURS = { from: '#0f9d6c', to: '#d2452f', soft: 'rgba(20, 110, 190, 0.9)' };

export class Easel {
  /** The stage's place in the middle of the window, and pixels for a unit. */
  x = 0;
  y = 0;
  s = 0.5;
  private own = true;
  private raf = 0;
  private dead = false;
  private drag: Drag | null = null;
  private points: number[] = [];
  private live: Stroke | null = null;
  private loop: Pt[] = [];
  private readonly touches = new Map<number, Pt>();
  private pinch: { long: number; s: number; middle: Pt } | null = null;
  private pen = false;
  private hover: Pt | null = null;
  private last = { x: 0, y: 0, t: 0, p: 0.5 };
  private readonly cache = new Map<string, { key: unknown[]; canvas: HTMLCanvasElement }>();
  private readonly flats = new Map<Panel, HTMLCanvasElement>();
  private shownPanel = '';
  private shape = '';
  /** Which of the camera's two frames is moved. */
  view: 'from' | 'to' | 'both' = 'both';
  space = false;
  writing: Writing | null = null;
  onChange: () => void = () => {};

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly desk: Desk,
  ) {
    const c = canvas;
    c.addEventListener('pointerdown', this.down);
    c.addEventListener('pointermove', this.move);
    c.addEventListener('pointerup', this.up);
    c.addEventListener('pointercancel', this.cancel);
    c.addEventListener('pointerleave', this.leave);
    c.addEventListener('wheel', this.wheel, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  }
  dispose(): void {
    this.dead = true;
    cancelAnimationFrame(this.raf);
  }

  /* ------------------------------------------------------------------- the window -- */

  private get size(): [number, number] {
    return [this.canvas.clientWidth || 1, this.canvas.clientHeight || 1];
  }
  private get stage(): [number, number] {
    const p = this.desk.panel;
    return [wideOf(this.desk.board) * p.size[0], FRAME * p.size[1]];
  }
  fit(): void {
    const [w, h] = this.size;
    const [W, H] = this.stage;
    this.x = W / 2;
    this.y = H / 2;
    this.s = Math.max(0.01, Math.min((w - 36) / W, (h - 36) / H));
    this.own = true;
    this.ask();
  }
  resize(): void {
    const r = Math.min(2.5, devicePixelRatio || 1);
    const [w, h] = this.size;
    const [cw, ch] = [Math.round(w * r), Math.round(h * r)];
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    if (this.own) this.fit();
    this.ask();
  }
  zoom(by: number, at?: Pt): void {
    const [w, h] = this.size;
    const p = at ?? [w / 2, h / 2];
    const before = this.toStage(p);
    this.s = Math.min(20, Math.max(0.05, this.s * by));
    const after = this.toStage(p);
    this.x += before[0] - after[0];
    this.y += before[1] - after[1];
    this.own = false;
    this.ask();
  }
  /** A place in the window, in pixels from its corner, as a place on the stage. */
  toStage([px, py]: Pt): Pt {
    const [w, h] = this.size;
    return [this.x + (px - w / 2) / this.s, this.y + (py - h / 2) / this.s];
  }
  toScreen([x, y]: Pt): Pt {
    const [w, h] = this.size;
    return [w / 2 + (x - this.x) * this.s, h / 2 + (y - this.y) * this.s];
  }
  private spot(e: { clientX: number; clientY: number }): Pt {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /* ------------------------------------------------------------------- the picture -- */

  ask(): void {
    if (this.raf || this.dead) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (!this.dead) this.render();
    });
  }
  /** Looks at the desk again: another panel, another size of the stage. */
  look(): void {
    const p = this.desk.panel;
    const shape = `${wideOf(this.desk.board)} ${p.size.join()}`;
    if (shape !== this.shape) {
      this.shape = shape;
      this.fit();
    }
    if (p.id !== this.shownPanel) {
      this.shownPanel = p.id;
      this.finishWriting();
    }
    this.ask();
  }
  private setUp(g: Surface): void {
    const r = this.canvas.width / this.size[0];
    const s = this.s * r;
    g.setTransform(s, 0, 0, s, this.canvas.width / 2 - this.x * s, this.canvas.height / 2 - this.y * s);
  }
  /** Something that is drawn once and used until it changes. */
  private kept(name: string, key: unknown[], draw: (g: Surface) => void): HTMLCanvasElement {
    const all = [...key, this.x, this.y, this.s, this.canvas.width, this.canvas.height];
    const was = this.cache.get(name);
    if (was && was.key.length === all.length && was.key.every((k, i) => k === all[i])) return was.canvas;
    const canvas = was?.canvas ?? makeCanvas(1, 1);
    canvas.width = this.canvas.width;
    canvas.height = this.canvas.height;
    const g = canvas.getContext('2d') as Surface;
    this.setUp(g);
    draw(g);
    this.cache.set(name, { key: all, canvas });
    return canvas;
  }
  private pictured(list: readonly Layer[]): (ImageBitmap | null)[] {
    return list.filter((l) => l.file && !l.hidden).map((l) => this.desk.files.picture(l.file) as ImageBitmap | null);
  }
  /** Paints from whole stages that were drawn once: fast enough for a film. */
  painter = (height: number): Painter => {
    const { desk } = this;
    const wide = wideOf(desk.board);
    return (g, p, v, w, h) => {
      let flat = this.flats.get(p);
      if (!flat) {
        const [fw, fh] = stagePixels(desk.board, p, height, 3000);
        flat = makeCanvas(fw, fh);
        drawStage(flat.getContext('2d') as Surface, p, wide, desk.files.picture);
        if (this.pictured(p.layers).every(Boolean)) {
          if (this.flats.size > 6) this.flats.delete(this.flats.keys().next().value as Panel);
          this.flats.set(p, flat);
        }
      }
      g.save();
      g.resetTransform();
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, w, h);
      lookThrough(g, v, wide, w, h);
      g.drawImage(flat, 0, 0, wide * p.size[0], FRAME * p.size[1]);
      g.restore();
    };
  };
  private film(g: CanvasRenderingContext2D): void {
    const { desk, canvas } = this;
    const [W, H] = [canvas.width, canvas.height];
    const wide = wideOf(desk.board);
    const s = Math.min(W / wide, H / FRAME);
    const [w, h] = [Math.max(2, Math.round(wide * s)), Math.max(2, Math.round(FRAME * s))];
    const c = this.cache.get('film')?.canvas ?? makeCanvas(w, h);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    this.cache.set('film', { key: [], canvas: c });
    drawMoment(c.getContext('2d') as Surface, desk.board, desk.time, w, h, this.painter(h));
    g.resetTransform();
    g.fillStyle = '#000000';
    g.fillRect(0, 0, W, H);
    g.drawImage(c, (W - w) >> 1, (H - h) >> 1);
  }

  private render(): void {
    const g = this.canvas.getContext('2d');
    if (!g) return;
    const { desk } = this;
    if (desk.playing) {
      this.film(g);
      return;
    }
    const p = desk.panel;
    const [W, H] = this.stage;
    const css = getComputedStyle(this.canvas);
    g.resetTransform();
    g.fillStyle = css.getPropertyValue('--panel-2') || '#eef1ef';
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.setUp(g);
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, W, H);
    this.onions(g);
    const at = p.layers.findIndex((l) => l.id === desk.layer);
    const [below, own, above] = at < 0 ? [p.layers, null, []] : [p.layers.slice(0, at), p.layers[at], p.layers.slice(at + 1)];
    const lay = (name: string, list: readonly Layer[]) => {
      if (!list.length) return;
      const c = this.kept(name, [...list, ...this.pictured(list)], (q) => {
        for (const l of list) drawLayer(q, l, desk.files.picture);
      });
      g.save();
      g.resetTransform();
      g.drawImage(c, 0, 0);
      g.restore();
    };
    lay('below', below);
    if (own) {
      const moving = this.drag?.kind === 'move' || this.drag?.kind === 'size' || this.drag?.kind === 'turn';
      if (moving && this.drag?.layer && desk.picked.size) {
        // What is moved hangs over what stays.
        const still = { ...own, strokes: own.strokes.filter((_, i) => !desk.picked.has(i)) };
        drawLayer(g, still, desk.files.picture);
        const m = this.shift;
        drawLayer(g, { ...own, file: '', kind: 'draw', strokes: own.strokes.filter((_, i) => desk.picked.has(i)).map((s) => shifted(s, m)) }, desk.files.picture);
      } else if (moving && this.drag?.layer && own.kind !== 'draw') drawLayer(g, { ...own, ...this.placed(own) }, desk.files.picture);
      else if (this.live?.t === 'eraser' && !own.hidden) {
        const c = makeCanvas(this.canvas.width, this.canvas.height);
        const q = c.getContext('2d') as Surface;
        q.drawImage(
          this.kept('own', [own, ...this.pictured([own])], (k) => drawLayer(k, own, desk.files.picture)),
          0,
          0,
        );
        this.setUp(q);
        drawStroke(q, this.live);
        g.save();
        g.resetTransform();
        g.drawImage(c, 0, 0);
        g.restore();
      } else lay('own', [own]);
      const writes = this.writing?.index ?? -1;
      if (writes >= 0 && own.strokes[writes]) {
        // The words under the pen are in the field above.
        g.save();
        g.globalAlpha = 0.85;
        g.fillStyle = '#ffffff';
        const b = boxAround([own.strokes[writes]]);
        if (b) g.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
        g.restore();
      }
      if (this.live && this.live.t !== 'eraser') {
        g.save();
        g.globalAlpha = own.opacity;
        drawStroke(g, this.live);
        g.restore();
      }
    }
    lay('above', above);
    this.guides(g, p);
    this.frames(g, p);
    this.marks(g);
  }
  private onions(g: CanvasRenderingContext2D): void {
    const { desk } = this;
    if (desk.onion === 'none') return;
    const list = placesOf(desk.board);
    const i = desk.place.index;
    for (const [on, q, colour] of [
      [desk.onion !== 'after', list[i - 1], '#d2452f'],
      [desk.onion !== 'before', list[i + 1], '#1f6fbf'],
    ] as const) {
      if (!on || !q) continue;
      const c = this.kept(`onion ${colour}`, [q.panel, ...this.pictured(q.panel.layers)], (k) => {
        for (const l of q.panel.layers) drawLayer(k, l, desk.files.picture);
        k.globalCompositeOperation = 'source-atop';
        k.resetTransform();
        k.globalAlpha = 0.75;
        k.fillStyle = colour;
        k.fillRect(0, 0, k.canvas.width, k.canvas.height);
      });
      g.save();
      g.resetTransform();
      g.globalAlpha = 0.22;
      g.drawImage(c, 0, 0);
      g.restore();
    }
  }
  private guides(g: CanvasRenderingContext2D, p: Panel): void {
    const { guide } = this.desk.board;
    if (guide.kind === 'none' && !guide.safe) return;
    const [a, b, c, d] = cornersOf(p.from, wideOf(this.desk.board));
    const at = (u: number, v: number): Pt => {
      const [x0, y0, x1, y1] = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, d[0] + (c[0] - d[0]) * u, d[1] + (c[1] - d[1]) * u];
      return [x0 + (x1 - x0) * v, y0 + (y1 - y0) * v];
    };
    const line = (u0: number, v0: number, u1: number, v1: number) => {
      g.moveTo(...at(u0, v0));
      g.lineTo(...at(u1, v1));
    };
    g.save();
    g.lineWidth = 1 / this.s;
    g.strokeStyle = COLOURS.soft;
    g.globalAlpha = 0.55;
    g.beginPath();
    if (guide.kind === 'thirds')
      for (const t of [1 / 3, 2 / 3]) {
        line(t, 0, t, 1);
        line(0, t, 1, t);
      }
    if (guide.kind === 'cross') {
      line(0.5, 0, 0.5, 1);
      line(0, 0.5, 1, 0.5);
      line(0, 0, 1, 1);
      line(1, 0, 0, 1);
    }
    if (guide.safe)
      for (const m of [0.035, 0.05]) {
        line(m, m, 1 - m, m);
        line(1 - m, m, 1 - m, 1 - m);
        line(1 - m, 1 - m, m, 1 - m);
        line(m, 1 - m, m, m);
      }
    g.stroke();
    if (guide.points.length) {
      g.beginPath();
      g.moveTo(...a);
      for (const q of [b, c, d]) g.lineTo(...q);
      g.closePath();
      g.save();
      g.clip();
      g.globalAlpha = 0.3;
      g.beginPath();
      for (const [vx, vy] of guide.points)
        for (let i = 0; i < 48; i++) {
          const t = (i / 48) * Math.PI * 2;
          g.moveTo(vx, vy);
          g.lineTo(vx + Math.cos(t) * 9000, vy + Math.sin(t) * 9000);
        }
      g.stroke();
      g.restore();
      g.globalAlpha = 1;
      g.fillStyle = '#ffffff';
      for (const [vx, vy] of guide.points) {
        g.beginPath();
        g.arc(vx, vy, 7 / this.s, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
    }
    g.restore();
  }
  private frames(g: CanvasRenderingContext2D, p: Panel): void {
    const camera = this.desk.tool === 'camera';
    const moves = !same(p.from, p.to);
    const wide = wideOf(this.desk.board);
    const plain = !moves && p.size[0] === 1 && p.size[1] === 1 && p.from.scale === 1 && !p.from.turn && Math.abs(p.from.x - wide / 2) < 0.01 && Math.abs(p.from.y - FRAME / 2) < 0.01;
    if (!camera && plain) return;
    const frame = (v: View, colour: string, name: string) => {
      const c = cornersOf(v, wide);
      g.beginPath();
      g.moveTo(...c[0]);
      for (const q of c.slice(1)) g.lineTo(...q);
      g.closePath();
      g.lineWidth = (camera ? 2.4 : 1.4) / this.s;
      g.strokeStyle = colour;
      g.stroke();
      g.fillStyle = colour;
      g.font = `600 ${12 / this.s}px Barlow, sans-serif`;
      if (name) g.fillText(name, c[0][0] + 6 / this.s, c[0][1] + 15 / this.s);
      if (!camera) return;
      const mark = (q: Pt, round = false) => {
        const r = 5.5 / this.s;
        g.beginPath();
        if (round) g.arc(...q, r, 0, Math.PI * 2);
        else g.rect(q[0] - r, q[1] - r, r * 2, r * 2);
        g.fillStyle = '#ffffff';
        g.fill();
        g.stroke();
      };
      for (const q of c) mark(q);
      mark(this.turnMark(v), true);
    };
    g.save();
    if (moves) {
      frame(p.to, COLOURS.to, 'End');
      g.setLineDash([6 / this.s, 5 / this.s]);
      g.beginPath();
      g.moveTo(p.from.x, p.from.y);
      g.lineTo(p.to.x, p.to.y);
      g.stroke();
      g.setLineDash([]);
    }
    frame(p.from, COLOURS.from, moves ? 'Start' : '');
    g.restore();
  }
  private turnMark(v: View): Pt {
    const a = (v.turn * Math.PI) / 180;
    const up = (FRAME * v.scale) / 2 - 26 / this.s;
    return [v.x + Math.sin(a) * up, v.y - Math.cos(a) * up];
  }
  /** Choosing: the loop, the box with its handles, and the size of the pen. */
  private marks(g: CanvasRenderingContext2D): void {
    g.save();
    g.lineWidth = 1.4 / this.s;
    g.strokeStyle = COLOURS.soft;
    if (this.loop.length > 1) {
      g.setLineDash([5 / this.s, 4 / this.s]);
      g.beginPath();
      g.moveTo(...this.loop[0]);
      for (const q of this.loop) g.lineTo(...q);
      g.stroke();
      g.setLineDash([]);
    }
    const frame = this.chosen;
    if (frame) {
      const m = this.drag && ['move', 'size', 'turn'].includes(this.drag.kind) ? this.shift : [1, 0, 0, 1, 0, 0];
      const on = ([x, y]: Pt): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      const c = frame.corners.map(on);
      g.beginPath();
      g.moveTo(...c[0]);
      for (const q of c.slice(1)) g.lineTo(...q);
      g.closePath();
      g.stroke();
      g.fillStyle = '#ffffff';
      const r = 5 / this.s;
      for (const q of c) {
        g.beginPath();
        g.rect(q[0] - r, q[1] - r, r * 2, r * 2);
        g.fill();
        g.stroke();
      }
      const t = on(frame.turn);
      g.beginPath();
      g.arc(...t, r, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    const pen = this.desk.pens[this.desk.tool as InkTool];
    if (this.hover && pen && !this.drag && ['pencil', 'pen', 'brush', 'marker', 'eraser'].includes(this.desk.tool)) {
      g.lineWidth = 1 / this.s;
      g.strokeStyle = 'rgba(60, 70, 66, 0.7)';
      g.beginPath();
      g.arc(...this.hover, Math.max(1.5 / this.s, pen.size / 2), 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
  }

  /* -------------------------------------------------------------------- choosing -- */

  /** The box around what is chosen: strokes, or the picture of the layer. */
  private get chosen(): Chosen | null {
    const { desk } = this;
    const own = desk.own;
    if (desk.tool !== 'select' || !own || own.hidden) return null;
    if (desk.picked.size) {
      const b = boxAround([...desk.picked].map((i) => own.strokes[i]).filter(Boolean));
      if (!b) return null;
      return {
        corners: [
          [b.x0, b.y0],
          [b.x1, b.y0],
          [b.x1, b.y1],
          [b.x0, b.y1],
        ],
        turn: [(b.x0 + b.x1) / 2, b.y0 - 22 / this.s],
        middle: [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2],
      };
    }
    if (own.kind === 'draw' || !own.file) return null;
    const a = (own.turn * Math.PI) / 180;
    const at = (x: number, y: number): Pt => [own.x + x * Math.cos(a) - y * Math.sin(a), own.y + x * Math.sin(a) + y * Math.cos(a)];
    const [w, h] = [own.w / 2, own.h / 2];
    return { corners: [at(-w, -h), at(w, -h), at(w, h), at(-w, h)], turn: at(0, -h - 22 / this.s), middle: [own.x, own.y] };
  }
  /** What the drag does to the things that are chosen. */
  private get shift(): number[] {
    const d = this.drag;
    const f = d && this.start;
    if (!d || !f) return [1, 0, 0, 1, 0, 0];
    if (d.kind === 'move') return [1, 0, 0, 1, d.at[0] - d.from[0], d.at[1] - d.from[1]];
    const [cx, cy] = d.kind === 'turn' ? f.middle : f.corners[(Number(d.which) + 2) % 4];
    if (d.kind === 'turn') {
      let a = Math.atan2(d.at[1] - cy, d.at[0] - cx) - Math.atan2(d.from[1] - cy, d.from[0] - cx);
      if (this.shiftKey) a = (Math.round((a * 180) / Math.PI / 15) * 15 * Math.PI) / 180;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
    }
    // From a corner the shape is kept: what is drawn is never pulled out of form.
    const [ax, ay] = [d.from[0] - cx, d.from[1] - cy];
    const k = Math.max(0.05, ((d.at[0] - cx) * ax + (d.at[1] - cy) * ay) / (ax * ax + ay * ay || 1));
    return [k, 0, 0, k, cx * (1 - k), cy * (1 - k)];
  }
  private start: Chosen | null = null;
  private shiftKey = false;
  private placed(l: Layer): Partial<Layer> {
    const m = this.shift;
    return {
      x: m[0] * l.x + m[2] * l.y + m[4],
      y: m[1] * l.x + m[3] * l.y + m[5],
      w: l.w * Math.hypot(m[0], m[1]),
      h: l.h * Math.hypot(m[0], m[1]),
      turn: l.turn + (Math.atan2(m[1], m[0]) * 180) / Math.PI,
    };
  }
  pickAll(): void {
    const own = this.desk.own;
    if (!own) return;
    this.desk.tool = 'select';
    this.desk.picked = new Set(own.strokes.flatMap((s, i) => (s.t === 'eraser' ? [] : [i])));
    this.desk.tell();
  }

  /* --------------------------------------------------------------------- pointers -- */

  private pressure(e: PointerEvent, at: Pt): number {
    if (e.pointerType === 'pen' && e.pressure > 0) return Math.min(1, e.pressure);
    // A mouse has no pressure: quick lines are thin, slow ones thick.
    const now = e.timeStamp;
    const l = this.last;
    const quick = l.t ? (Math.hypot(at[0] - l.x, at[1] - l.y) * this.s) / Math.max(1, now - l.t) : 0;
    const p = l.t ? l.p + (Math.min(0.72, Math.max(0.28, 0.72 - quick * 0.16)) - l.p) * 0.25 : 0.5;
    this.last = { x: at[0], y: at[1], t: now, p };
    return p;
  }
  private down = (e: PointerEvent): void => {
    const { desk } = this;
    const screen = this.spot(e);
    if (e.pointerType === 'pen') this.pen = true;
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, screen);
      if (this.touches.size === 2) {
        // Two fingers move and size the paper; what the first began is dropped.
        this.drop();
        const [a, b] = [...this.touches.values()];
        this.pinch = { long: Math.hypot(a[0] - b[0], a[1] - b[1]), s: this.s, middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
        return;
      }
    }
    if (this.drag) return;
    this.finishWriting();
    if (desk.playing) {
      desk.stop();
      return;
    }
    this.canvas.setPointerCapture(e.pointerId);
    const at = this.toStage(screen);
    this.shiftKey = e.shiftKey;
    const begin = (kind: Drag['kind'], which = '', more: Partial<Drag> = {}) => {
      this.drag = { kind, id: e.pointerId, from: at, at, screen, which, ...more };
      this.ask();
    };
    const tool = desk.tool;
    // With a pen in use the hand on the glass moves the paper.
    if (e.button === 1 || this.space || tool === 'hand' || (e.pointerType === 'touch' && this.pen)) {
      begin('pan');
      return;
    }
    if (e.button === 2) return;
    if (tool === 'pick' || e.altKey) {
      this.pick(screen);
      return;
    }
    const near = 9 / this.s;
    const close = (p: Pt) => Math.hypot(p[0] - at[0], p[1] - at[1]) < near;
    const vanishing = desk.board.guide.points.findIndex((p) => close(p as Pt));
    if (vanishing >= 0 && desk.board.guide.kind !== 'none') {
      begin('point', String(vanishing));
      return;
    }
    if (tool === 'camera') {
      this.camera(at, begin);
      return;
    }
    const own = desk.own;
    if (tool === 'select') {
      const f = this.chosen;
      this.start = f;
      if (f && own && !own.locked) {
        if (close(f.turn)) {
          begin('turn', '', { layer: own });
          return;
        }
        const corner = f.corners.findIndex(close);
        if (corner >= 0) {
          begin('size', String(corner), { layer: own });
          return;
        }
      }
      if (own && !own.hidden) {
        const i = strokeAt(own.strokes, at[0], at[1], near * 0.7);
        if (i >= 0) {
          if (e.shiftKey) {
            const next = new Set(desk.picked);
            if (next.has(i)) next.delete(i);
            else next.add(i);
            desk.picked = next;
          } else if (!desk.picked.has(i)) desk.picked = new Set([i]);
          desk.tell();
          this.start = this.chosen;
          if (own.locked) return;
          begin('move', '', { layer: own });
          return;
        }
        const inside = f && this.within(f.corners, at);
        if (inside && !e.shiftKey && !own.locked) {
          begin('move', '', { layer: own });
          return;
        }
      }
      this.loop = [at];
      if (!e.shiftKey && desk.picked.size) {
        desk.picked = new Set();
        desk.tell();
      }
      begin('loop');
      return;
    }
    if (!own) return;
    if (own.locked || own.hidden) {
      notify(own.locked ? `The layer “${own.name}” is locked.` : `The layer “${own.name}” is hidden.`);
      return;
    }
    if (tool === 'text') {
      const i = own.strokes.findLastIndex((s, k) => s.t === 'text' && strokeAt(own.strokes.slice(0, k + 1), at[0], at[1], 0) === k);
      this.write(
        i >= 0
          ? { stroke: own.strokes[i], index: i }
          : {
              stroke: {
                t: 'text',
                c: desk.colour,
                s: desk.pens.text.size,
                o: desk.pens.text.opacity,
                p: desk.bubble === 'speech' || desk.bubble === 'thought' ? [at[0], at[1], 0, at[0], at[1], 0, at[0] - 30, at[1] + desk.pens.text.size * 3.4, 0] : [at[0], at[1], 0],
                text: '',
                ...(desk.bubble ? { bubble: desk.bubble } : {}),
              },
              index: -1,
            },
      );
      e.preventDefault();
      return;
    }
    this.last = { x: at[0], y: at[1], t: 0, p: 0.5 };
    const p = this.pressure(e, at);
    const pen = desk.pens[tool as InkTool];
    const shape = tool === 'line' || tool === 'arrow' || tool === 'box' || tool === 'ellipse';
    this.points = [at[0], at[1], p];
    this.live = {
      t: tool as InkTool,
      c: desk.colour,
      s: pen.size,
      o: pen.opacity,
      p: shape ? [...this.points, ...this.points] : this.points,
      ...(desk.fill && (tool === 'box' || tool === 'ellipse') ? { fill: desk.fill } : {}),
    };
    begin(shape ? 'shape' : 'ink');
  };
  private within(shape: readonly Pt[], [x, y]: Pt): boolean {
    let on = false;
    for (let i = 0, k = shape.length - 1; i < shape.length; k = i++) {
      const [[ax, ay], [bx, by]] = [shape[i], shape[k]];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) on = !on;
    }
    return on;
  }
  private camera(at: Pt, begin: (kind: Drag['kind'], which?: string, more?: Partial<Drag>) => void): void {
    const p = this.desk.panel;
    const views = { from: p.from, to: p.to };
    const near = 11 / this.s;
    const close = (q: Pt) => Math.hypot(q[0] - at[0], q[1] - at[1]) < near;
    const wide = wideOf(this.desk.board);
    // The frame that is meant comes first where both lie on each other.
    const order: ('from' | 'to')[] = this.view === 'to' ? ['to', 'from'] : ['from', 'to'];
    for (const k of order) {
      const which = same(p.from, p.to) ? this.view : k;
      if (close(this.turnMark(p[k]))) {
        begin('view-turn', which, { views });
        return;
      }
      if (cornersOf(p[k], wide).some(close)) {
        begin('view-size', which, { views });
        return;
      }
    }
    for (const k of order)
      if (this.within(cornersOf(p[k], wide), at)) {
        begin('view', same(p.from, p.to) ? this.view : k, { views });
        return;
      }
    begin('pan');
  }
  private move = (e: PointerEvent): void => {
    const screen = this.spot(e);
    if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, screen);
    if (this.pinch && this.touches.size >= 2) {
      const [a, b] = [...this.touches.values()];
      const middle: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const before = this.toStage(this.pinch.middle);
      this.s = Math.min(20, Math.max(0.05, (this.pinch.s * Math.hypot(a[0] - b[0], a[1] - b[1])) / Math.max(1, this.pinch.long)));
      const after = this.toStage(middle);
      this.x += before[0] - after[0];
      this.y += before[1] - after[1];
      this.pinch.middle = middle;
      this.own = false;
      this.ask();
      return;
    }
    const at = this.toStage(screen);
    this.hover = e.pointerType === 'touch' ? null : at;
    const d = this.drag;
    if (!d || d.id !== e.pointerId) {
      this.cursor(at);
      this.ask();
      return;
    }
    this.shiftKey = e.shiftKey;
    d.at = at;
    const { desk } = this;
    switch (d.kind) {
      case 'pan':
        this.x -= (screen[0] - d.screen[0]) / this.s;
        this.y -= (screen[1] - d.screen[1]) / this.s;
        d.screen = screen;
        this.own = false;
        break;
      case 'ink': {
        if (!this.live) break;
        const all = e.getCoalescedEvents?.() ?? [];
        for (const q of all.length ? all : [e]) {
          const [x, y] = this.toStage(this.spot(q));
          this.points.push(x, y, this.pressure(q, [x, y]));
        }
        let points = this.points;
        if (e.shiftKey && this.live.t !== 'fill') {
          const [x, y] = towards([points[0], points[1]], at, desk.board.guide.points);
          points = [points[0], points[1], 0.5, (points[0] + x) / 2, (points[1] + y) / 2, 0.5, x, y, 0.5];
        }
        this.live = { ...this.live, p: points.slice() };
        break;
      }
      case 'shape': {
        if (!this.live) break;
        let to = at;
        const [x0, y0] = d.from;
        if (e.shiftKey) {
          if (this.live.t === 'line' || this.live.t === 'arrow') to = towards([x0, y0], at, desk.board.guide.points);
          else {
            const m = Math.max(Math.abs(at[0] - x0), Math.abs(at[1] - y0));
            to = [x0 + Math.sign(at[0] - x0 || 1) * m, y0 + Math.sign(at[1] - y0 || 1) * m];
          }
        }
        this.live = { ...this.live, p: [x0, y0, 0.5, to[0], to[1], 0.5] };
        break;
      }
      case 'loop':
        this.loop.push(at);
        break;
      case 'view':
      case 'view-size':
      case 'view-turn':
        this.moveView(d);
        break;
      case 'point':
        desk.edit(
          'Move the vanishing point',
          (b) => ({ ...b, guide: { ...b.guide, points: b.guide.points.map((q, i) => (i === Number(d.which) ? ([Math.round(at[0]), Math.round(at[1])] as const) : q)) } }),
          'vanishing',
        );
        break;
      default:
    }
    this.ask();
  };
  private moveView(d: Drag): void {
    const { desk } = this;
    const v0 = d.views;
    if (!v0) return;
    const wide = wideOf(desk.board);
    const [W, H] = this.stage;
    const change = (v: View): View => {
      if (d.kind === 'view') {
        let [x, y] = [v.x + d.at[0] - d.from[0], v.y + d.at[1] - d.from[1]];
        // It holds on to the stage's edges, and to its middle.
        if (!v.turn) {
          const [w, h] = [(wide * v.scale) / 2, (FRAME * v.scale) / 2];
          const near = 8 / this.s;
          for (const t of [w, W - w, W / 2]) if (Math.abs(x - t) < near) x = t;
          for (const t of [h, H - h, H / 2]) if (Math.abs(y - t) < near) y = t;
        }
        return { ...v, x, y };
      }
      if (d.kind === 'view-turn') {
        const a = (Math.atan2(d.at[0] - v.x, -(d.at[1] - v.y)) * 180) / Math.PI;
        const turn = this.shiftKey ? Math.round(a / 15) * 15 : Math.abs(a) < 1.5 ? 0 : Math.round(a * 10) / 10;
        return { ...v, turn };
      }
      const r0 = Math.hypot(d.from[0] - v.x, d.from[1] - v.y) || 1;
      let scale = v.scale * (Math.hypot(d.at[0] - v.x, d.at[1] - v.y) / r0);
      if (Math.abs(scale - 1) < 0.015) scale = 1;
      return { ...v, scale: Math.min(20, Math.max(0.03, scale)) };
    };
    desk.setPanel('Move the camera', (p) => ({ ...p, from: d.which === 'to' ? p.from : change(v0.from), to: d.which === 'from' ? p.to : change(v0.to) }), 'camera');
  }
  private up = (e: PointerEvent): void => {
    this.touches.delete(e.pointerId);
    if (this.pinch) {
      if (this.touches.size < 2) this.pinch = null;
      return;
    }
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const { desk } = this;
    const own = desk.own;
    if (d.kind === 'ink' && this.live) {
      const p = thinned(this.live.p, 1.1 / Math.max(0.4, this.s));
      // A tap makes a dot.
      if (p.length < 6 && this.live.t !== 'fill') p.push(p[0] + 0.6, p[1] + 0.6, p[2]);
      const s = { ...this.live, p };
      const enough = s.t !== 'fill' || p.length >= 9;
      if (enough) desk.setLayer(NAMES[s.t] ?? 'Draw', (l) => ({ ...l, strokes: [...l.strokes, s] }));
    } else if (d.kind === 'shape' && this.live) {
      const s = this.live;
      const [x0, y0, , x1, y1] = s.p;
      if (Math.hypot(x1 - x0, y1 - y0) * this.s > 3) desk.setLayer(NAMES[s.t] ?? 'Draw', (l) => ({ ...l, strokes: [...l.strokes, { ...s, p: s.p.map((n) => Math.round(n * 10) / 10) }] }));
    } else if (d.kind === 'loop' && own) {
      if (this.loop.length > 4) {
        const got = caught(own.strokes, this.loop);
        desk.picked = new Set([...desk.picked, ...got]);
      }
      desk.tell();
    } else if ((d.kind === 'move' || d.kind === 'size' || d.kind === 'turn') && d.layer) {
      const m = this.shift;
      if (Math.hypot(d.at[0] - d.from[0], d.at[1] - d.from[1]) * this.s > 1.5) {
        const name = { move: 'Move', size: 'Resize', turn: 'Turn' }[d.kind];
        const picked = desk.picked;
        const place = own ? this.placed(own) : {};
        this.drag = null;
        desk.setLayer(name, (l) => (picked.size ? { ...l, strokes: l.strokes.map((s, i) => (picked.has(i) ? shifted(s, m) : s)) } : { ...l, ...place }));
      }
    } else if (d.kind.startsWith('view') || d.kind === 'point') desk.pause();
    this.drop();
  };
  private drop(): void {
    this.drag = null;
    this.live = null;
    this.loop = [];
    this.points = [];
    this.start = null;
    this.ask();
  }
  private cancel = (e: PointerEvent): void => {
    this.touches.delete(e.pointerId);
    this.pinch = null;
    this.drop();
  };
  private leave = (): void => {
    this.hover = null;
    this.ask();
  };
  private wheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (this.desk.playing) return;
    if (e.ctrlKey || e.metaKey || (e.deltaMode === 1 && !e.shiftKey)) this.zoom(Math.exp(-(e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY) * (e.ctrlKey ? 0.006 : 0.0025)), this.spot(e));
    else {
      this.x += (e.shiftKey ? e.deltaY : e.deltaX) / this.s;
      this.y += (e.shiftKey ? 0 : e.deltaY) / this.s;
      this.own = false;
      this.ask();
    }
  };
  private cursor(at: Pt): void {
    const { tool } = this.desk;
    let c = 'crosshair';
    if (this.space || tool === 'hand') c = 'grab';
    else if (tool === 'text') c = 'text';
    else if (tool === 'select') {
      const f = this.chosen;
      const near = 9 / this.s;
      const close = (p: Pt) => Math.hypot(p[0] - at[0], p[1] - at[1]) < near;
      c = f?.corners.some(close) ? 'nwse-resize' : f && close(f.turn) ? 'grab' : f && this.within(f.corners, at) ? 'move' : 'default';
    } else if (tool === 'camera') c = 'move';
    else if (['pencil', 'pen', 'brush', 'marker', 'eraser'].includes(tool)) c = 'none';
    if (this.canvas.style.cursor !== c) this.canvas.style.cursor = c;
  }
  /** Takes the colour that is seen there. */
  private pick([x, y]: Pt): void {
    const r = this.canvas.width / this.size[0];
    const d = this.canvas.getContext('2d')?.getImageData(Math.round(x * r), Math.round(y * r), 1, 1).data;
    if (!d) return;
    this.desk.colour = `#${[...d.slice(0, 3)].map((n) => n.toString(16).padStart(2, '0')).join('')}`;
    if (this.desk.tool === 'pick') this.desk.tool = 'pencil';
    this.desk.tell();
  }

  /* ------------------------------------------------------------------------ words -- */

  write(w: Writing): void {
    this.writing = w;
    this.onChange();
    this.ask();
  }
  /** Changes what is being written; an empty text takes it away. */
  finishWriting(text = this.typed): void {
    const w = this.writing;
    if (!w) return;
    this.writing = null;
    this.typed = '';
    const t = text.replace(/\s+$/, '');
    const { desk } = this;
    if (w.index < 0 && t) desk.setLayer('Text', (l) => ({ ...l, strokes: [...l.strokes, { ...w.stroke, text: t }] }));
    else if (w.index >= 0 && t !== w.stroke.text)
      desk.setLayer(t ? 'Change text' : 'Remove text', (l) => ({ ...l, strokes: t ? l.strokes.map((s, i) => (i === w.index ? { ...s, text: t } : s)) : l.strokes.filter((_, i) => i !== w.index) }));
    this.onChange();
    this.ask();
  }
  typed = '';
}
export const NAMES: Partial<Record<InkTool, string>> = {
  pencil: 'Pencil',
  pen: 'Pen',
  brush: 'Brush',
  marker: 'Marker',
  eraser: 'Eraser',
  fill: 'Tone',
  line: 'Line',
  arrow: 'Arrow',
  box: 'Box',
  ellipse: 'Ellipse',
  text: 'Text',
};
