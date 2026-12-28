/** One moment of the film: the panel that is on, seen by its camera, and the way from one panel to the next. */
import { drawPanel, type Pictures, type Surface } from './ink';
import { type Board, FRAME, type Panel, type View, wideOf } from './model';
import { type Laid, laid, laidAt, viewAt } from './time';

export interface Moment {
  readonly one: Laid;
  readonly view: View;
  /** The panel that comes, and how much of the way is done. */
  readonly two?: Laid;
  readonly view2?: View;
  readonly part: number;
}
const part = (p: Laid, t: number): number => (t - p.from) / Math.max(1e-6, p.to - p.from);
/** A change lies half before and half after the moment at which the new panel begins. */
export function momentAt(b: Board, t: number): Moment {
  const list = laid(b);
  const now = laidAt(b, t);
  const change = (p: Laid | undefined): Moment | null => {
    if (!p || p.panel.enter.kind === 'cut') return null;
    const before = list[p.index - 1];
    const long = Math.min(p.panel.enter.seconds, p.panel.seconds, before ? before.panel.seconds * 2 : Infinity);
    if (long <= 0) return null;
    // The film's first panel comes out of the dark from its beginning on.
    const from = before ? p.from - long / 2 : p.from;
    const q = (t - from) / long;
    if (q <= 0 || q >= 1) return null;
    return before ? { one: before, view: viewAt(before.panel, part(before, t)), two: p, view2: viewAt(p.panel, part(p, t)), part: q } : { one: p, view: viewAt(p.panel, part(p, t)), two: p, part: q };
  };
  return change(now) ?? change(list[now.index + 1]) ?? { one: now, view: viewAt(now.panel, part(now, t)), part: 0 };
}

/** Draws panels: the plain way, stroke by stroke. */
export type Painter = (g: Surface, p: Panel, v: View, w: number, h: number) => void;
export const plainPainter =
  (b: Board, pictures: Pictures): Painter =>
  (g, p, v, w, h) =>
    drawPanel(g, p, v, wideOf(b), w, h, pictures);

export function drawMoment(g: Surface, b: Board, t: number, w: number, h: number, paint: Painter): Moment {
  const m = momentAt(b, t);
  const { one, two, view2 } = m;
  if (!two) {
    paint(g, one.panel, m.view, w, h);
    return m;
  }
  const kind = two.panel.enter.kind;
  if (kind === 'fade' || kind === 'white' || !view2) {
    // Without a panel before it there is only the second half of the way.
    const q = view2 ? m.part : 0.5 + m.part / 2;
    const second = q >= 0.5;
    paint(g, second ? two.panel : one.panel, second && view2 ? view2 : m.view, w, h);
    g.save();
    g.resetTransform();
    g.globalAlpha = 1 - Math.abs(q - 0.5) * 2;
    g.fillStyle = kind === 'white' ? '#ffffff' : '#000000';
    g.fillRect(0, 0, w, h);
    g.restore();
    return m;
  }
  paint(g, one.panel, m.view, w, h);
  const c = typeof document === 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  paint(c.getContext('2d') as Surface, two.panel, view2, w, h);
  g.save();
  g.resetTransform();
  const e = m.part * m.part * (3 - 2 * m.part);
  if (kind === 'dissolve') g.globalAlpha = m.part;
  if (kind === 'wipe') {
    g.beginPath();
    g.rect(0, 0, w * e, h);
    g.clip();
  }
  if (kind === 'slide') {
    // The old panel is pushed out while the new one comes.
    const was = typeof document === 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    (was.getContext('2d') as Surface).drawImage(g.canvas as CanvasImageSource, 0, 0);
    g.drawImage(was, -w * e, 0);
    g.drawImage(c, w * (1 - e), 0);
  } else g.drawImage(c, 0, 0);
  g.restore();
  return m;
}
/** Pixels for the whole stage so that its closest view is as sharp as the film, within reason. */
export function stagePixels(b: Board, p: Panel, filmHeight: number, most = 4096): [number, number] {
  const wide = wideOf(b);
  const near = Math.min(p.from.scale, p.to.scale, 1);
  const s = Math.min(filmHeight / FRAME / near, most / (wide * p.size[0]), most / (FRAME * p.size[1]), (filmHeight / FRAME) * 3);
  return [Math.max(2, Math.round(wide * p.size[0] * s)), Math.max(2, Math.round(FRAME * p.size[1] * s))];
}
