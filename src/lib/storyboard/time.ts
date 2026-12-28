/** When every panel is on the screen, and what the camera sees then. */
import { type Board, FRAME, type Panel, type Place, placesOf, type Sound, type View, wideOf } from './model';

export interface Laid extends Place {
  readonly from: number;
  readonly to: number;
}
const known = new WeakMap<Board, Laid[]>();
export function laid(b: Board): Laid[] {
  const was = known.get(b);
  if (was) return was;
  let at = 0;
  const out = placesOf(b).map((p): Laid => {
    const from = at;
    at += p.panel.seconds;
    return { ...p, from, to: at };
  });
  known.set(b, out);
  return out;
}
export const lengthOf = (b: Board): number => laid(b).at(-1)?.to ?? 0;
export function laidAt(b: Board, seconds: number): Laid {
  const list = laid(b);
  return list.find((p) => seconds < p.to) ?? list[list.length - 1];
}
export interface Heard {
  readonly sound: Sound;
  readonly from: number;
  readonly panel: string;
}
export const heard = (b: Board): Heard[] => laid(b).flatMap((p) => p.panel.sounds.map((sound) => ({ sound, from: Math.max(0, p.from + sound.at), panel: p.panel.id })));

const smooth = (t: number): number => t * t * (3 - 2 * t);
export const same = (a: View, b: View): boolean => a.x === b.x && a.y === b.y && a.scale === b.scale && a.turn === b.turn;
/** The camera at a part of the panel's time, 0 to 1.  Sizes grow evenly to the eye. */
export function viewAt(p: Pick<Panel, 'from' | 'to' | 'ease'>, part: number): View {
  const t = Math.min(1, Math.max(0, part));
  if (t === 0 || same(p.from, p.to)) return p.from;
  const e = p.ease === 'smooth' ? smooth(t) : t;
  const mix = (a: number, b: number) => a + (b - a) * e;
  const scale = p.from.scale * (p.to.scale / p.from.scale) ** e;
  // While the size changes evenly in ratio, the middle has to follow the size, or the way bends.
  const ratio = p.to.scale / p.from.scale;
  const way = Math.abs(ratio - 1) < 1e-4 ? e : (scale / p.from.scale - 1) / (ratio - 1);
  return { x: p.from.x + (p.to.x - p.from.x) * way, y: p.from.y + (p.to.y - p.from.y) * way, scale, turn: mix(p.from.turn, p.to.turn) };
}
/** Four corners of a view on the stage. */
export function cornersOf(v: View, wide: number): [number, number][] {
  const a = (v.turn * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const [w, h] = [(wide * v.scale) / 2, (FRAME * v.scale) / 2];
  return (
    [
      [-w, -h],
      [w, -h],
      [w, h],
      [-w, h],
    ] as const
  ).map(([x, y]) => [v.x + x * c - y * s, v.y + x * s + y * c]);
}
/** The view that a named move makes, from the one it begins with. */
export function moved(name: string, from: View, wide: number, size: readonly [number, number]): View {
  const [W, H] = [wide * size[0], FRAME * size[1]];
  const half = [(wide * from.scale) / 2, (FRAME * from.scale) / 2];
  const keep = (v: View): View => ({
    ...v,
    x: Math.min(W - Math.min(W, wide * v.scale) / 2, Math.max(Math.min(W, wide * v.scale) / 2, v.x)),
    y: Math.min(H - Math.min(H, FRAME * v.scale) / 2, Math.max(Math.min(H, FRAME * v.scale) / 2, v.y)),
  });
  switch (name) {
    case 'Push in':
    case 'Zoom in':
      return { ...from, scale: from.scale * 0.6 };
    case 'Pull back':
    case 'Zoom out':
      return keep({ ...from, scale: Math.min(from.scale / 0.6, Math.min(size[0], size[1])) });
    case 'Pan right':
    case 'Track right':
      return keep({ ...from, x: size[0] > 1 ? W - half[0] : from.x + half[0] });
    case 'Pan left':
    case 'Track left':
      return keep({ ...from, x: size[0] > 1 ? half[0] : from.x - half[0] });
    case 'Tilt down':
    case 'Crane down':
      return keep({ ...from, y: size[1] > 1 ? H - half[1] : from.y + half[1] });
    case 'Tilt up':
    case 'Crane up':
      return keep({ ...from, y: size[1] > 1 ? half[1] : from.y - half[1] });
    default:
      return from;
  }
}
/** What the time says about the whole. */
export function sumOf(b: Board): { seconds: number; scenes: number; shots: number; panels: number; wide: number } {
  return { seconds: lengthOf(b), scenes: b.scenes.length, shots: b.scenes.reduce((n, s) => n + s.shots.length, 0), panels: placesOf(b).length, wide: wideOf(b) };
}
export const clock = (seconds: number): string => {
  const s = Math.max(0, seconds);
  const whole = Math.floor(s);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${Math.floor((s - whole) * 10 + 1e-6)}`;
};
export const minutes = (seconds: number): string => {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
