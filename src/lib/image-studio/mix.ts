/** Blend modes in plain numbers, for brushes: colours from 0 to 1. */
import type { Blend } from './model';

const burn = (b: number, s: number) => (b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s));
const dodge = (b: number, s: number) => (b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s)));
const hard = (b: number, s: number) => (s <= 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s));
const soft = (b: number, s: number) => {
  const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
  return s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (d - b);
};
const EACH: Partial<Record<Blend, (b: number, s: number) => number>> = {
  darken: Math.min,
  multiply: (b, s) => b * s,
  'colour-burn': burn,
  'linear-burn': (b, s) => Math.max(0, b + s - 1),
  lighten: Math.max,
  screen: (b, s) => b + s - b * s,
  'colour-dodge': dodge,
  add: (b, s) => Math.min(1, b + s),
  overlay: (b, s) => hard(s, b),
  'soft-light': soft,
  'hard-light': hard,
  'vivid-light': (b, s) => (s <= 0.5 ? burn(b, 2 * s) : dodge(b, 2 * s - 1)),
  'linear-light': (b, s) => Math.max(0, Math.min(1, b + 2 * s - 1)),
  'pin-light': (b, s) => (s < 0.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 1)),
  'hard-mix': (b, s) => (b + s >= 1 ? 1 : 0),
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
  subtract: (b, s) => Math.max(0, b - s),
  divide: (b, s) => Math.min(1, b / Math.max(s, 1e-4)),
};
type Three = [number, number, number];
export const lum = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;
const setLum = (c: Three, l: number): Three => {
  const d = l - lum(c[0], c[1], c[2]);
  let o: Three = [c[0] + d, c[1] + d, c[2] + d];
  const y = lum(o[0], o[1], o[2]);
  const n = Math.min(...o);
  const x = Math.max(...o);
  if (n < 0) o = o.map((v) => y + ((v - y) * y) / Math.max(y - n, 1e-6)) as Three;
  if (x > 1) o = o.map((v) => y + ((v - y) * (1 - y)) / Math.max(x - y, 1e-6)) as Three;
  return o;
};
const sat = (c: Three): number => Math.max(...c) - Math.min(...c);
const setSat = (c: Three, s: number): Three => {
  const a = Math.min(...c);
  const d = Math.max(...c) - a;
  return d < 1e-6 ? [0, 0, 0] : (c.map((v) => ((v - a) * s) / d) as Three);
};
/** The colour where both layers are; null for normal, where it is simply the upper one. */
export function mixer(mode: Blend): ((b: Three, s: Three) => Three) | null {
  const each = EACH[mode];
  if (each) return (b, s) => [each(b[0], s[0]), each(b[1], s[1]), each(b[2], s[2])];
  switch (mode) {
    case 'hue':
      return (b, s) => setLum(setSat(s, sat(b)), lum(...b));
    case 'saturation':
      return (b, s) => setLum(setSat(b, sat(s)), lum(...b));
    case 'colour':
      return (b, s) => setLum(s, lum(...b));
    case 'luminosity':
      return (b, s) => setLum(b, lum(...s));
    case 'darker-colour':
      return (b, s) => (lum(...s) < lum(...b) ? s : b);
    case 'lighter-colour':
      return (b, s) => (lum(...s) > lum(...b) ? s : b);
    default:
      return null;
  }
}
