/** What lies where in one frame, told in the words of src-tauri/src/film/scene.rs. */
import { effectsAt, rgbOf, shakeAt } from './fx';
import { isPlain } from './grade';
import { eased, mostOf, type Num, valueAt } from './keys';
import { type Blend, type Clip, cutRange, endOf, fpsOf, type Grade, type Media, type Project, secondsAt, type TitleLook, type Track } from './model';
import { type Extra, lettersIn, spoken } from './titles';

type Matrix = [number, number, number, number, number, number];
export type Source =
  | { t: 'film'; id: string; clip: string; at: number; step: number; size: [number, number] }
  | { t: 'still'; id: string }
  | { t: 'colour'; c: [number, number, number, number] }
  | { t: 'below' }
  | { t: 'group'; layers: Layer[] }
  | { t: 'mix'; a: Layer[]; b: Layer[]; kind: string; p: number; soft: number };
export interface Layer {
  from: Source;
  m?: Matrix;
  opacity?: number;
  blend?: Blend;
  crop?: [number, number, number, number];
  round?: number;
  fx?: { n: string; a: number[]; id?: string }[];
  mask?: { points: [number, number][]; feather: number; invert: boolean };
  shadow?: { dx: number; dy: number; blur: number; c: [number, number, number, number] };
  border?: { width: number; c: [number, number, number, number] };
}
export interface Scene {
  width: number;
  height: number;
  back: [number, number, number, number];
  layers: Layer[];
}
/** Things that are made once and then known by their name. */
export interface Tools {
  table(g: Grade): string;
  title(text: string, look: TitleLook, frameW: number, frameH: number, extra?: Extra): { id: string; w: number; h: number };
  gradient(a: string, b: string, angle: number, w: number, h: number): string;
}

/** Where a clip's picture lies: its middle, size and turn in pixels of the frame. */
export interface Place {
  cx: number;
  cy: number;
  w: number;
  h: number;
  turn: number;
}
/** What coming and going adds at a frame. */
interface Moved {
  x: number;
  y: number;
  scale: number;
  turn: number;
  opacity: number;
  blur: number;
  /** How much is drawn already, from the left. */
  wipe: number;
  /** How much is typed already. */
  type: number;
}
const STILL: Moved = { x: 0, y: 0, scale: 1, turn: 0, opacity: 1, blur: 0, wipe: 1, type: 1 };
function movedBy(kind: string, t: number, away: boolean): Partial<Moved> {
  // t runs from 0 (not there) to 1 (there).
  const e = eased('out', t);
  const far = (1 - e) * (away ? -1 : 1);
  switch (kind) {
    case 'rise':
      return { y: far * 0.12, opacity: e };
    case 'fall':
      return { y: -far * 0.12, opacity: e };
    case 'from-left':
      return { x: -far * 1.1 };
    case 'from-right':
      return { x: far * 1.1 };
    case 'grow':
      return { scale: 0.6 + 0.4 * e, opacity: e };
    case 'shrink':
      return { scale: 1.6 - 0.6 * e, opacity: e };
    case 'pop':
      return { scale: Math.max(0.001, eased('back', t)), opacity: Math.min(1, t * 4) };
    case 'spin':
      return { turn: -far * 180, scale: Math.max(0.001, e), opacity: Math.min(1, t * 2) };
    case 'blur':
      return { blur: (1 - e) * 0.05, opacity: e };
    case 'wipe':
      return { wipe: eased('smooth', t) };
    case 'type':
      return { type: t };
    default:
      return { opacity: eased('smooth', t) };
  }
}
export function movedAt(c: Clip, k: number): Moved {
  let m = STILL;
  const add = (x: Partial<Moved>) => {
    m = {
      x: m.x + (x.x ?? 0),
      y: m.y + (x.y ?? 0),
      scale: m.scale * (x.scale ?? 1),
      turn: m.turn + (x.turn ?? 0),
      opacity: m.opacity * (x.opacity ?? 1),
      blur: m.blur + (x.blur ?? 0),
      wipe: Math.min(m.wipe, x.wipe ?? 1),
      type: Math.min(m.type, x.type ?? 1),
    };
  };
  if (c.enter && k < c.enter.length) add(movedBy(c.enter.kind, Math.max(0, (k + 1) / (c.enter.length + 1)), false));
  if (c.leave && k >= c.length - c.leave.length) add(movedBy(c.leave.kind, Math.max(0, (c.length - k) / (c.leave.length + 1)), true));
  return m;
}

/** The size of what a clip shows, in its own pixels. */
function ownSize(p: Project, c: Clip): [number, number] {
  const m: Media | undefined = p.media[c.media];
  return m?.width && m.height ? [m.width, m.height] : [p.width, p.height];
}
/** The size at scale 1 in a frame of this size. */
export function fitted(p: Project, c: Clip, W: number, H: number): [number, number] {
  const [w, h] = ownSize(p, c);
  if (c.kind === 'colour' || c.fit === 'stretch') return [W, H];
  if (c.fit === 'own') return [(w * W) / p.width, (h * H) / p.height];
  const s = c.fit === 'fill' ? Math.max(W / w, H / h) : Math.min(W / w, H / h);
  return [w * s, h * s];
}
export function placeAt(p: Project, c: Clip, k: number, W: number, H: number, size: [number, number], m: Moved = STILL): Place {
  const v = (n: Num) => valueAt(n, k);
  const shake = shakeAt(c.fx, k, fpsOf(p));
  const s = v(c.look.scale) * m.scale * (shake?.scale ?? 1);
  return {
    cx: W * (0.5 + v(c.look.x) + m.x + (shake?.x ?? 0)),
    cy: H * (0.5 + v(c.look.y) + m.y + (shake?.y ?? 0)),
    w: size[0] * s,
    h: size[1] * s,
    turn: v(c.look.turn) + m.turn + (shake?.turn ?? 0),
  };
}
export function matrixOf(q: Place, flipX = false, flipY = false): Matrix {
  const a = (q.turn * Math.PI) / 180;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  const [w, h] = [flipX ? -q.w : q.w, flipY ? -q.h : q.h];
  return [cos * w, sin * w, -sin * h, cos * h, q.cx - (cos * w - sin * h) / 2, q.cy - (sin * w + cos * h) / 2];
}
const apply = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** The outline of a clip's mask, in parts of its picture. */
export function maskPoints(c: Clip, k: number, wide: number): [number, number][] {
  const m = c.mask;
  if (!m) return [];
  if (m.kind === 'path') return m.points.map(([x, y]) => [x + valueAt(m.x, k) - 0.5, y + valueAt(m.y, k) - 0.5]);
  const [x, y, w, h] = [m.x, m.y, m.w, m.h].map((n) => valueAt(n, k));
  const a = (valueAt(m.turn, k) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(a), Math.sin(a)];
  const shape: [number, number][] =
    m.kind === 'box'
      ? [
          [-0.5, -0.5],
          [0.5, -0.5],
          [0.5, 0.5],
          [-0.5, 0.5],
        ]
      : Array.from({ length: 72 }, (_, i) => [Math.cos((i / 72) * Math.PI * 2) / 2, Math.sin((i / 72) * Math.PI * 2) / 2]);
  // Turned as it is seen: the picture may be wider than high.
  return shape.map(([u, v]) => {
    const [px, py] = [u * w * wide, v * h];
    return [x + (px * cos - py * sin) / wide, y + px * sin + py * cos];
  });
}
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
/** The size a film is read in: as large as it is ever seen in this clip, but no larger than it is. */
function readSize(p: Project, c: Clip, fit: [number, number]): [number, number] {
  const [w, h] = ownSize(p, c);
  const s = Math.min(1, Math.max(0.02, (Math.max(0.05, mostOf(c.look.scale)) * fit[0]) / w));
  return s > 0.97 ? [w, h] : [even(w * s), even(h * s)];
}

function layersOf(p: Project, c: Clip, frame: number, W: number, H: number, tools: Tools): Layer[] {
  if (c.off || c.kind === 'sound') return [];
  const fps = fpsOf(p);
  const k = frame - c.at;
  const v = (n: Num) => valueAt(n, k);
  const moved = movedAt(c, k);
  const opacity = Math.max(0, Math.min(1, v(c.look.opacity) * moved.opacity));
  if (opacity <= 0) return [];
  const fx: NonNullable<Layer['fx']> = effectsAt(c.fx, k, fps);
  // The colour that is taken away is looked for before the colours are changed.
  if (c.grade && !isPlain(c.grade)) fx.splice(fx.findLastIndex((f) => f.n === 'key' || f.n === 'lightkey') + 1, 0, { n: 'table', id: tools.table(c.grade), a: [1] });
  if (moved.blur > 0) fx.push({ n: 'blur', a: [moved.blur] });
  const crop: Layer['crop'] = [v(c.look.cropL), v(c.look.cropT), Math.max(v(c.look.cropR), 1 - moved.wipe), v(c.look.cropB)];
  const extras = (m: Matrix, wide: number): Partial<Layer> => ({
    m,
    opacity,
    blend: c.blend,
    crop,
    round: v(c.look.round) * H,
    ...(fx.length ? { fx } : {}),
    ...(c.mask ? { mask: { points: maskPoints(c, k, wide).map(([x, y]) => apply(m, x, y)), feather: v(c.mask.feather) * H, invert: c.mask.invert } } : {}),
    ...(c.shadow ? { shadow: { dx: c.shadow.x * H, dy: c.shadow.y * H, blur: c.shadow.blur * H, c: rgbOf(c.shadow.colour) } } : {}),
    ...(c.border && c.border.width > 0 ? { border: { width: c.border.width * H, c: rgbOf(c.border.colour) } } : {}),
  });
  switch (c.kind) {
    case 'adjust':
      return [{ from: { t: 'below' }, ...extras([W, 0, 0, H, 0, 0], W / H), blend: c.blend, shadow: undefined, border: undefined }];
    case 'colour': {
      const place = placeAt(p, c, k, W, H, [W, H], moved);
      const from: Source = c.colour2 ? { t: 'still', id: tools.gradient(c.colour, c.colour2, c.angle, W, H) } : { t: 'colour', c: rgbOf(c.colour) };
      return [{ from, ...extras(matrixOf(place, c.flipX, c.flipY), W / H) }];
    }
    case 'title': {
      if (!c.title) return [];
      const text = spoken(c.text, k, c.length, fps);
      if (!text.trim()) return [];
      const letters = moved.type < 1 ? Math.floor(lettersIn(text) * moved.type) : undefined;
      if (letters === 0) return [];
      const got = tools.title(text, c.title, W, H, letters === undefined ? {} : { letters });
      return [{ from: { t: 'still', id: got.id }, ...extras(matrixOf(placeAt(p, c, k, W, H, [got.w, got.h], moved), c.flipX, c.flipY), got.w / got.h) }];
    }
    default: {
      const m = p.media[c.media];
      if (!m) return [];
      const fit = fitted(p, c, W, H);
      const at = Math.max(0, Math.min(Math.max(0, m.seconds - 0.5 / Math.max(1, m.fps)), secondsAt(p, c, frame)));
      const film = c.kind === 'film' && !c.still;
      const step = film ? (c.reverse ? -1 : 1) * (c.speed / fps) : 0;
      const read = (size: [number, number], clip: string): Source => ({ t: 'film', id: c.media, clip, at: c.kind === 'film' ? at : 0, step, size });
      const main: Layer = { from: read(readSize(p, c, fit), c.id), ...extras(matrixOf(placeAt(p, c, k, W, H, fit, moved), c.flipX, c.flipY), fit[0] / fit[1]) };
      if (c.behind !== 'blur') return [main];
      // The same picture, large and soft, fills what is left free at the sides.
      const s = Math.max(W / m.width, H / m.height) * 1.08;
      const [bw, bh] = [m.width * s, m.height * s];
      const less = Math.min(1, 270 / m.height);
      const under: Layer = {
        from: read([even(m.width * less), even(m.height * less)], `${c.id}~`),
        m: matrixOf({ cx: W / 2, cy: H / 2, w: bw, h: bh, turn: 0 }, c.flipX, c.flipY),
        opacity,
        fx: [...fx.filter((f) => f.n === 'table'), { n: 'blur', a: [0.07] }, { n: 'vignette', a: [0.35, 0.2, 1.3] }],
      };
      return [under, main];
    }
  }
}

function captionLayer(p: Project, frame: number, W: number, H: number, tools: Tools): Layer | null {
  const c = p.captions;
  if (!c.on) return null;
  const line = c.lines.find((l) => frame >= l.at && frame < l.to);
  if (!line) return null;
  let text = line.text;
  let extra: Extra = {};
  if (c.mode !== 'lines') {
    const words = line.words?.length ? line.words : evenWords(line.text, line.at, line.to);
    let i = words.findLastIndex((w) => frame >= w.at);
    if (i < 0) i = 0;
    if (c.mode === 'single') text = words[i]?.text ?? text;
    else extra = { word: i, colour: c.colour };
  }
  const t = tools.title(text, c.look, W, H, extra);
  return { from: { t: 'still', id: t.id }, m: matrixOf({ cx: W / 2, cy: c.y * H, w: t.w, h: t.h, turn: 0 }) };
}
/** Times for words nobody has measured: long ones take longer. */
export function evenWords(text: string, at: number, to: number): { at: number; to: number; text: string }[] {
  const words = text.split(/\s+/).filter(Boolean);
  const all = words.reduce((n, w) => n + w.length + 2, 0) || 1;
  let done = 0;
  return words.map((w) => {
    const from = at + ((to - at) * done) / all;
    done += w.length + 2;
    return { at: Math.round(from), to: Math.round(at + ((to - at) * done) / all), text: w };
  });
}

export const shownTracks = (p: Project): Track[] => {
  const list = p.tracks.filter((t) => t.kind === 'picture' && !t.off);
  return list.some((t) => t.solo) ? list.filter((t) => t.solo) : list;
};
/** The whole frame.  The first track of the list lies over the others. */
export function sceneAt(p: Project, frame: number, W: number, H: number, tools: Tools, clear = false): Scene {
  const layers: Layer[] = [];
  for (const t of [...shownTracks(p)].reverse()) {
    const cut = t.cuts.find((x) => {
      const r = cutRange(t, x);
      return r && frame >= r.from && frame < r.to;
    });
    const range = cut && cutRange(t, cut);
    if (cut && range) {
      const side = (id: string) => {
        const c = t.clips.find((x) => x.id === id);
        return c ? layersOf(p, c, frame, W, H, tools) : [];
      };
      layers.push({ from: { t: 'mix', a: side(cut.left), b: side(cut.right), kind: cut.kind, p: (frame - range.from + 0.5) / cut.length, soft: cut.soft } });
      continue;
    }
    const c = t.clips.find((x) => frame >= x.at && frame < endOf(x));
    if (c) layers.push(...layersOf(p, c, frame, W, H, tools));
  }
  const said = captionLayer(p, frame, W, H, tools);
  if (said) layers.push(said);
  const back = rgbOf(p.back);
  return { width: W, height: H, back: clear ? [0, 0, 0, 0] : back, layers };
}
