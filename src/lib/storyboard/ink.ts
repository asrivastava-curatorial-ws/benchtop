/** Puts what was drawn on a canvas, at any size: strokes with pressure, shapes, words, pictures. */
import getStroke from 'perfect-freehand';
import { FRAME, type Layer, type Panel, type Stroke, type View, wideOf } from './model';

export type Surface = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type Picture = CanvasImageSource & { readonly width: number; readonly height: number };
export type Pictures = (file: string) => Picture | null;

export const FONT = '"Kalam", "Noto Sans Kannada", "Noto Sans Devanagari", "Segoe Print", cursive, sans-serif';
interface Shape {
  thinning: number;
  smoothing: number;
  streamline: number;
  taper: number;
}
const PENS: Partial<Record<Stroke['t'], Shape>> = {
  pencil: { thinning: 0.45, smoothing: 0.4, streamline: 0.35, taper: 0 },
  pen: { thinning: 0.6, smoothing: 0.5, streamline: 0.42, taper: 0 },
  brush: { thinning: 0.85, smoothing: 0.6, streamline: 0.5, taper: 1 },
  marker: { thinning: 0, smoothing: 0.5, streamline: 0.4, taper: 0 },
  eraser: { thinning: 0.2, smoothing: 0.5, streamline: 0.35, taper: 0 },
};

const outlines = new WeakMap<Stroke, Path2D>();
/** The outline of a stroke of a pen, as a path in stage units. */
export function outlineOf(s: Stroke): number[][] {
  const pen = PENS[s.t] ?? (PENS.pen as Shape);
  const points: [number, number, number][] = [];
  for (let i = 0; i + 2 < s.p.length; i += 3) points.push([s.p[i], s.p[i + 1], s.p[i + 2]]);
  const end = pen.taper ? { taper: s.s * 2.5, cap: true } : { cap: true };
  return getStroke(points, {
    size: s.s * (s.t === 'brush' ? 1.6 : 1.15),
    thinning: pen.thinning,
    smoothing: pen.smoothing,
    streamline: pen.streamline,
    simulatePressure: false,
    last: true,
    start: end,
    end,
  });
}
function pathOf(points: readonly number[][], closed = true): Path2D {
  const p = new Path2D();
  if (!points.length) return p;
  const n = points.length;
  if (n < 3) {
    p.moveTo(points[0][0], points[0][1]);
    for (const q of points) p.lineTo(q[0], q[1]);
    return p;
  }
  // Curves through the middles between the points.
  const mid = (a: number[], b: number[]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const first = closed ? mid(points[n - 1], points[0]) : points[0];
  p.moveTo(first[0], first[1]);
  for (let i = 0; i < n - (closed ? 0 : 1); i++) {
    const m = mid(points[i], points[(i + 1) % n]);
    p.quadraticCurveTo(points[i][0], points[i][1], m[0], m[1]);
  }
  if (closed) p.closePath();
  else p.lineTo(points[n - 1][0], points[n - 1][1]);
  return p;
}

const canvas = (w: number, h: number): HTMLCanvasElement | OffscreenCanvas => {
  if (typeof document === 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};
const tiles = new Map<string, HTMLCanvasElement | OffscreenCanvas>();
/** Paper that a pencil runs over: the lead stays on the high places. */
function grain(colour: string): HTMLCanvasElement | OffscreenCanvas {
  const known = tiles.get(colour);
  if (known) return known;
  const n = 192;
  const c = canvas(n, n);
  const g = c.getContext('2d') as Surface;
  g.fillStyle = colour;
  g.fillRect(0, 0, n, n);
  const d = g.getImageData(0, 0, n, n);
  let seed = 7;
  const rough = new Float32Array(n * n).map(() => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  });
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      // Neighbours are alike, across the tile's edges too.
      const at = (dx: number, dy: number) => rough[((y + dy + n) % n) * n + ((x + dx + n) % n)];
      const v = (at(0, 0) * 2 + at(1, 0) + at(0, 1) + at(-1, 0) + at(0, -1)) / 6;
      d.data[(y * n + x) * 4 + 3] = Math.max(70, Math.min(255, 255 * (0.62 + (v - 0.5) * 2.4)));
    }
  g.putImageData(d, 0, 0);
  if (tiles.size > 24) tiles.clear();
  tiles.set(colour, c);
  return c;
}

/** Lines of a text, at most this wide. */
export function linesOf(g: Surface, text: string, width: number): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    let now = '';
    for (const word of line.split(/(?<=\s)/)) {
      if (now && g.measureText((now + word).trimEnd()).width > width) {
        out.push(now.trimEnd());
        now = word;
      } else now += word;
    }
    out.push(now.trimEnd());
  }
  return out;
}
interface Words {
  lines: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
}
function wordsOf(g: Surface, s: Stroke): Words {
  const size = s.s;
  g.font = `${size}px ${FONT}`;
  const width = s.p.length >= 6 && s.p[3] - s.p[0] > size ? s.p[3] - s.p[0] : Infinity;
  const lines = linesOf(g, s.text ?? '', width);
  const w = Math.max(1, ...lines.map((l) => g.measureText(l).width));
  return { lines, x: s.p[0], y: s.p[1], w, h: lines.length * size * 1.25, size };
}

function drawText(g: Surface, s: Stroke): void {
  const t = wordsOf(g, s);
  const pad = t.size * 0.7;
  if (s.bubble) {
    const [cx, cy] = [t.x + t.w / 2, t.y + t.h / 2];
    const [rx, ry] = s.bubble === 'box' ? [t.w / 2 + pad, t.h / 2 + pad * 0.6] : [(t.w / 2) * 1.25 + pad, (t.h / 2) * 1.3 + pad];
    g.fillStyle = s.fill || '#ffffff';
    g.strokeStyle = s.c;
    g.lineWidth = Math.max(1.5, t.size * 0.07);
    g.lineJoin = 'round';
    // The third point says where it comes from.
    const tail = s.p.length >= 9 ? [s.p[6], s.p[7]] : null;
    const p = new Path2D();
    if (s.bubble === 'box') p.roundRect(cx - rx, cy - ry, rx * 2, ry * 2, t.size * 0.2);
    else if (s.bubble === 'speech') {
      if (tail && Math.hypot((tail[0] - cx) / rx, (tail[1] - cy) / ry) > 1.05) {
        const a = Math.atan2((tail[1] - cy) / ry, (tail[0] - cx) / rx);
        p.ellipse(cx, cy, rx, ry, 0, a + 0.16, a - 0.16 + Math.PI * 2);
        p.lineTo(tail[0], tail[1]);
        p.closePath();
      } else p.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    } else {
      const n = 11;
      for (let i = 0; i < n; i++) {
        const [a, b] = [(i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2];
        const [x0, y0, x1, y1] = [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, cx + Math.cos(b) * rx, cy + Math.sin(b) * ry];
        if (!i) p.moveTo(x0, y0);
        const m = [(x0 + x1) / 2 - cx, (y0 + y1) / 2 - cy];
        p.quadraticCurveTo(cx + m[0] * 1.32, cy + m[1] * 1.32, x1, y1);
      }
      p.closePath();
      if (tail)
        for (const [k, r] of [
          [0.45, 0.34],
          [0.8, 0.2],
        ]) {
          const a = Math.atan2(tail[1] - cy, tail[0] - cx);
          const [ex, ey] = [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
          p.moveTo(ex + (tail[0] - ex) * k + r * t.size, ey + (tail[1] - ey) * k);
          p.arc(ex + (tail[0] - ex) * k, ey + (tail[1] - ey) * k, r * t.size, 0, Math.PI * 2);
        }
    }
    g.fill(p);
    g.stroke(p);
  }
  g.fillStyle = s.c;
  g.textBaseline = 'alphabetic';
  g.textAlign = s.bubble ? 'center' : 'left';
  t.lines.forEach((l, i) => {
    g.fillText(l, s.bubble ? t.x + t.w / 2 : t.x, t.y + t.size * (0.95 + i * 1.25));
  });
  g.textAlign = 'left';
}

export function drawStroke(g: Surface, s: Stroke): void {
  g.save();
  g.globalAlpha *= s.o;
  if (s.t === 'text') drawText(g, s);
  else if (s.t === 'line' || s.t === 'arrow' || s.t === 'box' || s.t === 'ellipse') {
    const [x0, y0, , x1, y1] = s.p;
    g.strokeStyle = s.c;
    g.lineWidth = s.s;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const p = new Path2D();
    if (s.t === 'box') p.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    else if (s.t === 'ellipse') p.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2);
    else {
      const a = Math.atan2(y1 - y0, x1 - x0);
      const long = Math.min(Math.hypot(x1 - x0, y1 - y0), s.s * 5 + 14);
      const back = s.t === 'arrow' ? long * 0.8 : 0;
      p.moveTo(x0, y0);
      p.lineTo(x1 - Math.cos(a) * back, y1 - Math.sin(a) * back);
      if (s.t === 'arrow') {
        const head = new Path2D();
        head.moveTo(x1, y1);
        for (const side of [-1, 1]) head.lineTo(x1 - Math.cos(a + side * 0.42) * long, y1 - Math.sin(a + side * 0.42) * long);
        head.closePath();
        g.fillStyle = s.c;
        g.fill(head);
      }
    }
    if (s.fill && (s.t === 'box' || s.t === 'ellipse')) {
      g.fillStyle = s.fill;
      g.fill(p);
    }
    g.stroke(p);
  } else {
    let p = outlines.get(s);
    if (!p) {
      if (s.t === 'fill') {
        const points: number[][] = [];
        for (let i = 0; i + 2 < s.p.length; i += 3) points.push([s.p[i], s.p[i + 1]]);
        p = pathOf(points);
      } else p = pathOf(outlineOf(s));
      outlines.set(s, p);
    }
    if (s.t === 'eraser') {
      g.globalCompositeOperation = 'destination-out';
      g.globalAlpha = s.o;
    }
    if (s.t === 'pencil') {
      const pattern = g.createPattern(grain(s.c), 'repeat');
      pattern?.setTransform(new DOMMatrix().scale(1.35));
      g.fillStyle = pattern ?? s.c;
    } else g.fillStyle = s.c;
    g.fill(p, 'nonzero');
  }
  g.restore();
}

function drawPicture(g: Surface, l: Layer, picture: Picture | null): void {
  g.save();
  g.translate(l.x, l.y);
  g.rotate((l.turn * Math.PI) / 180);
  if (picture) g.drawImage(picture, -l.w / 2, -l.h / 2, l.w, l.h);
  else {
    g.fillStyle = 'rgba(128, 128, 128, 0.18)';
    g.fillRect(-l.w / 2, -l.h / 2, l.w, l.h);
  }
  g.restore();
}

/** One layer, over what is there.  The surface is set up in stage units. */
export function drawLayer(g: Surface, l: Layer, pictures: Pictures): void {
  if (l.hidden || l.opacity <= 0) return;
  const pictured = l.kind !== 'draw' && l.file;
  // An eraser takes away from its own layer alone, and a pale layer is pale as a whole.
  const apart = l.strokes.some((s) => s.t === 'eraser') || (l.opacity < 1 && l.strokes.length + (pictured ? 1 : 0) > 1);
  if (!apart) {
    g.save();
    g.globalAlpha *= l.opacity;
    if (pictured) drawPicture(g, l, pictures(l.file));
    for (const s of l.strokes) drawStroke(g, s);
    g.restore();
    return;
  }
  const c = canvas(g.canvas.width, g.canvas.height);
  const own = c.getContext('2d') as Surface;
  own.setTransform(g.getTransform());
  if (pictured) drawPicture(own, l, pictures(l.file));
  for (const s of l.strokes) drawStroke(own, s);
  g.save();
  g.resetTransform();
  g.globalAlpha *= l.opacity;
  g.drawImage(c, 0, 0);
  g.restore();
}

/** Sets a surface of w by h pixels up so that it shows what a view sees. */
export function lookThrough(g: Surface, v: View, wide: number, w: number, h: number): void {
  const s = w / (wide * v.scale);
  g.setTransform(s, 0, 0, s, w / 2, h / 2);
  g.rotate((-v.turn * Math.PI) / 180);
  g.translate(-v.x, -v.y);
}
/** A panel as the camera sees it. */
export function drawPanel(g: Surface, p: Panel, view: View, wide: number, w: number, h: number, pictures: Pictures, paper = '#ffffff'): void {
  g.save();
  g.resetTransform();
  g.fillStyle = paper;
  g.fillRect(0, 0, w, h);
  lookThrough(g, view, wide, w, h);
  for (const l of p.layers) drawLayer(g, l, pictures);
  g.restore();
}
/** The whole stage of a panel, with the paths of the camera. */
export const stageOf = (p: Panel, wide: number): [number, number] => [wide * p.size[0], FRAME * p.size[1]];

/* --------------------------------------------------------------- choosing what is drawn -- */

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export function boxOf(s: Stroke): Box {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let i = 0; i + 1 < s.p.length; i += 3) {
    b.x0 = Math.min(b.x0, s.p[i]);
    b.x1 = Math.max(b.x1, s.p[i]);
    b.y0 = Math.min(b.y0, s.p[i + 1]);
    b.y1 = Math.max(b.y1, s.p[i + 1]);
  }
  if (s.t === 'text') {
    // About as wide as it will be: the true width needs a canvas.
    const lines = (s.text ?? '').split('\n');
    b.x1 = Math.max(s.p[0] + Math.max(...lines.map((l) => l.length)) * s.s * 0.5, s.p.length >= 6 && s.p[3] > s.p[0] ? s.p[3] : 0);
    b.y1 = Math.max(s.p[1] + lines.length * s.s * 1.25, s.p.length >= 6 ? s.p[4] : 0);
    [b.x0, b.y0] = [s.p[0], s.p[1]];
  }
  const r = s.t === 'fill' || s.t === 'text' ? 0 : s.s / 2;
  return { x0: b.x0 - r, y0: b.y0 - r, x1: b.x1 + r, y1: b.y1 + r };
}
export function boxAround(list: readonly Stroke[]): Box | null {
  if (!list.length) return null;
  return list.map(boxOf).reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));
}
const inside = (x: number, y: number, shape: readonly (readonly [number, number])[]): boolean => {
  let on = false;
  for (let i = 0, k = shape.length - 1; i < shape.length; k = i++) {
    const [[ax, ay], [bx, by]] = [shape[i], shape[k]];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) on = !on;
  }
  return on;
};
/** Strokes that lie mostly within a drawn loop. */
export function caught(strokes: readonly Stroke[], loop: readonly (readonly [number, number])[]): number[] {
  return strokes.flatMap((s, i) => {
    if (s.t === 'eraser') return [];
    const b = boxOf(s);
    const points: [number, number][] = [];
    if (s.t === 'text' || s.t === 'box' || s.t === 'ellipse') points.push([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]);
    else for (let k = 0; k + 1 < s.p.length; k += 3) points.push([s.p[k], s.p[k + 1]]);
    return points.filter(([x, y]) => inside(x, y, loop)).length > points.length * 0.6 ? [i] : [];
  });
}
/** The uppermost stroke at a place, or -1. */
export function strokeAt(strokes: readonly Stroke[], x: number, y: number, near: number): number {
  for (let i = strokes.length - 1; i >= 0; i--) {
    const s = strokes[i];
    if (s.t === 'eraser') continue;
    const b = boxOf(s);
    if (x < b.x0 - near || x > b.x1 + near || y < b.y0 - near || y > b.y1 + near) continue;
    if (s.t === 'text' || ((s.t === 'box' || s.t === 'ellipse') && s.fill)) return i;
    const pts: [number, number][] = [];
    for (let k = 0; k + 1 < s.p.length; k += 3) pts.push([s.p[k], s.p[k + 1]]);
    if (s.t === 'fill') {
      if (inside(x, y, pts)) return i;
      continue;
    }
    if (s.t === 'box') {
      const [[ax, ay], [bx, by]] = pts;
      pts.splice(0, 2, [ax, ay], [bx, ay], [bx, by], [ax, by], [ax, ay]);
    } else if (s.t === 'ellipse') {
      const [cx, cy, rx, ry] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.x1 - b.x0) / 2, (b.y1 - b.y0) / 2];
      pts.splice(0, 2, ...Array.from({ length: 33 }, (_, k): [number, number] => [cx + Math.cos((k / 16) * Math.PI) * rx, cy + Math.sin((k / 16) * Math.PI) * ry]));
    }
    const reach = near + s.s / 2;
    for (let k = 0; k < Math.max(1, pts.length - 1); k++) {
      const [ax, ay] = pts[k];
      const [bx, by] = pts[Math.min(k + 1, pts.length - 1)];
      const long = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = long ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long)) : 0;
      if (Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t) <= reach) return i;
    }
  }
  return -1;
}
/** Moves, sizes and turns strokes: a, b, c, d, e, f as a canvas takes them. */
export function shifted(s: Stroke, m: readonly number[]): Stroke {
  const by = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const p = s.p.slice();
  for (let i = 0; i + 1 < p.length; i += 3) {
    const [x, y] = [p[i], p[i + 1]];
    p[i] = m[0] * x + m[2] * y + m[4];
    p[i + 1] = m[1] * x + m[3] * y + m[5];
  }
  return { ...s, p, s: s.s * by };
}
/** Drops points that say nothing: a drawing stays small. */
export function thinned(p: readonly number[], least = 1.2): number[] {
  const out = p.slice(0, 3);
  for (let i = 3; i + 2 < p.length; i += 3) {
    const n = out.length;
    if (i + 5 < p.length && Math.hypot(p[i] - out[n - 3], p[i + 1] - out[n - 2]) < least) continue;
    out.push(Math.round(p[i] * 10) / 10, Math.round(p[i + 1] * 10) / 10, Math.round(p[i + 2] * 100) / 100);
  }
  return out;
}
/** A line that is drawn towards a vanishing point, or along the level or upright: the nearest of them. */
export function towards(from: readonly [number, number], to: readonly [number, number], points: readonly (readonly [number, number])[]): [number, number] {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const long = Math.hypot(dx, dy);
  if (!long) return [to[0], to[1]];
  let best = { off: Infinity, x: dx, y: dy };
  for (const [vx, vy] of [
    ...points.map(([x, y]) => [x - from[0], y - from[1]]),
    [1, 0],
    [0, 1],
    ...(points.length
      ? []
      : [
          [1, 1],
          [1, -1],
        ]),
  ]) {
    const l = Math.hypot(vx, vy);
    if (l < 1e-6) continue;
    const along = (dx * vx + dy * vy) / l;
    const off = Math.abs(dx * vy - dy * vx) / l;
    if (off < best.off) best = { off, x: (vx / l) * along, y: (vy / l) * along };
  }
  return [from[0] + best.x, from[1] + best.y];
}
export { wideOf };
