/** Values that change along a clip: a number, or keys with a way from one to the next. */

export type Ease = 'line' | 'smooth' | 'in' | 'out' | 'hold' | 'back' | 'bounce' | 'spring';
export interface Key {
  /** Frames of the project, from the clip's beginning. */
  at: number;
  v: number;
  /** How it goes on from here. */
  ease: Ease;
}
export type Num = number | readonly Key[];

export const EASES: readonly (readonly [Ease, string])[] = [
  ['smooth', 'Smooth'],
  ['line', 'Even'],
  ['in', 'Slow at first'],
  ['out', 'Slow at the end'],
  ['back', 'A little too far'],
  ['bounce', 'Bounces'],
  ['spring', 'Springs'],
  ['hold', 'Jumps'],
];

export function eased(ease: Ease, t: number): number {
  const x = Math.max(0, Math.min(1, t));
  switch (ease) {
    case 'line':
      return x;
    case 'smooth':
      return x * x * (3 - 2 * x);
    case 'in':
      return x * x * x;
    case 'out':
      return 1 - (1 - x) ** 3;
    case 'hold':
      return x >= 1 ? 1 : 0;
    case 'back': {
      const c = 1.70158;
      return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2;
    }
    case 'spring':
      return x === 0 || x === 1 ? x : 1 - 2 ** (-8 * x) * Math.cos(x * Math.PI * 4.5);
    default: {
      const [n, d] = [7.5625, 2.75];
      if (x < 1 / d) return n * x * x;
      if (x < 2 / d) return n * (x - 1.5 / d) ** 2 + 0.75;
      if (x < 2.5 / d) return n * (x - 2.25 / d) ** 2 + 0.9375;
      return n * (x - 2.625 / d) ** 2 + 0.984375;
    }
  }
}

export const moving = (n: Num): n is readonly Key[] => typeof n !== 'number';
export function valueAt(n: Num, at: number): number {
  if (!moving(n)) return n;
  if (!n.length) return 0;
  if (at <= n[0].at) return n[0].v;
  const last = n[n.length - 1];
  if (at >= last.at) return last.v;
  let i = 0;
  while (i + 1 < n.length && n[i + 1].at <= at) i++;
  const [a, b] = [n[i], n[i + 1]];
  return a.v + (b.v - a.v) * eased(a.ease, (at - a.at) / (b.at - a.at));
}
/** The largest value on the way, where a curve goes too far as well. */
export function mostOf(n: Num): number {
  if (!moving(n)) return n;
  let most = -Infinity;
  for (let i = 0; i < n.length; i++) {
    most = Math.max(most, n[i].v);
    if (i + 1 < n.length && (n[i].ease === 'back' || n[i].ease === 'spring')) for (let k = 1; k < 24; k++) most = Math.max(most, valueAt(n, n[i].at + ((n[i + 1].at - n[i].at) * k) / 24));
  }
  return most;
}
/** Sets a value at a frame: a plain number changes as a whole, keys get one here. */
export function put(n: Num, at: number, v: number): Num {
  if (!moving(n)) return v;
  const near = n.find((k) => k.at === at);
  const before = [...n].reverse().find((k) => k.at < at);
  return near ? n.map((k) => (k === near ? { ...k, v } : k)) : [...n, { at, v, ease: before?.ease ?? 'smooth' }].sort((a, b) => a.at - b.at);
}
/** Adds a key, or takes the one here away; the last one leaves a plain number behind. */
export function toggle(n: Num, at: number): Num {
  if (!moving(n)) return [{ at, v: n, ease: 'smooth' }];
  if (!n.some((k) => k.at === at)) return put(n, at, valueAt(n, at));
  const rest = n.filter((k) => k.at !== at);
  return rest.length ? rest : valueAt(n, at);
}
export const shiftKeys = (n: Num, by: number): Num => (moving(n) ? n.map((k) => ({ ...k, at: k.at + by })) : n);
export const mapKeys = (n: Num, f: (v: number) => number): Num => (moving(n) ? n.map((k) => ({ ...k, v: f(k.v) })) : f(n));
export const stretchKeys = (n: Num, by: number): Num => (moving(n) ? n.map((k) => ({ ...k, at: Math.round(k.at * by) })) : n);
