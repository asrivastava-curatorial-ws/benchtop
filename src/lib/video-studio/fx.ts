/** Effects on pictures: their settings, and the numbers src-tauri/src/film/effects.rs works with. */
import { newId } from '../audio/timeline';
import { type Num, valueAt } from './keys';
import type { Effect, FxValue } from './model';

export type VideoParam =
  | { kind: 'range'; id: string; name: string; min: number; max: number; value: number; step: number; unit: string; curve?: boolean }
  | { kind: 'pick'; id: string; name: string; value: string; options: readonly (readonly [string, string])[] }
  | { kind: 'check'; id: string; name: string; value: boolean }
  | { kind: 'colour'; id: string; name: string; value: string };
export interface VideoFx {
  id: string;
  name: string;
  group: 'Blur' | 'Light' | 'Take away' | 'Style' | 'Bend' | 'Move';
  what: string;
  params: readonly VideoParam[];
  /** Numbers for the engine at a time (seconds into the clip); null when nothing is left to do. */
  args: (v: (id: string) => number, c: (id: string) => string, seconds: number) => { n: string; a: number[] } | null;
}
const R = (id: string, name: string, min: number, max: number, value: number, step = 1, unit = '%', curve = false): VideoParam => ({ kind: 'range', id, name, min, max, value, step, unit, curve });
export const rgbOf = (hex: string): [number, number, number, number] => {
  const h = hex.replace('#', '');
  const n = (i: number) => Number.parseInt(h.slice(i, i + 2) || (i === 6 ? 'ff' : '00'), 16);
  return [n(0), n(2), n(4), n(6)];
};

export const VIDEO_FX: readonly VideoFx[] = [
  {
    id: 'blur',
    name: 'Blur',
    group: 'Blur',
    what: 'Soft all over.',
    params: [R('amount', 'Amount', 0, 100, 20, 0.5, '%', true)],
    args: (v) => (v('amount') > 0 ? { n: 'blur', a: [v('amount') / 500] } : null),
  },
  {
    id: 'streak',
    name: 'Motion blur',
    group: 'Blur',
    what: 'Drawn out in one direction.',
    params: [R('amount', 'Length', 0, 100, 25, 0.5), R('angle', 'Direction', -180, 180, 0, 1, '°')],
    args: (v) => (v('amount') > 0 ? { n: 'streak', a: [v('amount') / 250, v('angle')] } : null),
  },
  {
    id: 'rush',
    name: 'Zoom blur',
    group: 'Blur',
    what: 'Streaks run towards a place.',
    params: [R('amount', 'Amount', 0, 100, 30), R('x', 'Across', 0, 100, 50), R('y', 'Down', 0, 100, 50)],
    args: (v) => (v('amount') > 0 ? { n: 'rush', a: [v('amount') / 200, v('x') / 100, v('y') / 100] } : null),
  },
  {
    id: 'tilt',
    name: 'Model world',
    group: 'Blur',
    what: 'Sharp only in a band, as if everything were tiny.',
    params: [R('middle', 'Band at', 0, 100, 55), R('wide', 'Its height', 0, 100, 22), R('amount', 'Blur', 0, 100, 35)],
    args: (v) => ({ n: 'tilt', a: [v('middle') / 100, v('wide') / 100, v('amount') / 800] }),
  },
  {
    id: 'sharpen',
    name: 'Sharpen',
    group: 'Blur',
    what: 'Clearer edges.',
    params: [R('amount', 'Amount', 0, 200, 60), R('radius', 'Width', 0.05, 2, 0.2, 0.05)],
    args: (v) => (v('amount') > 0 ? { n: 'sharpen', a: [v('amount') / 100, v('radius') / 100] } : null),
  },
  {
    id: 'glow',
    name: 'Glow',
    group: 'Light',
    what: 'Bright places shine out.',
    params: [R('amount', 'Amount', 0, 200, 70), R('radius', 'Reach', 0.5, 30, 6, 0.5), R('from', 'Brighter than', 0, 100, 60)],
    args: (v) => (v('amount') > 0 ? { n: 'glow', a: [v('amount') / 100, v('radius') / 100, v('from') / 100] } : null),
  },
  {
    id: 'vignette',
    name: 'Dark corners',
    group: 'Light',
    what: 'Darker, or lighter, towards the edge.',
    params: [R('amount', 'Amount', -100, 100, 50), R('size', 'Begins at', 0, 140, 60), R('soft', 'Softness', 1, 150, 70)],
    args: (v) => ({ n: 'vignette', a: [v('amount') / 100, v('size') / 100, v('soft') / 100] }),
  },
  {
    id: 'grain',
    name: 'Film grain',
    group: 'Light',
    what: 'Fine noise that is new in every frame.',
    params: [R('amount', 'Amount', 0, 100, 18), R('size', 'Size', 0.05, 1, 0.12, 0.01)],
    args: (v) => (v('amount') > 0 ? { n: 'grain', a: [v('amount') / 100, v('size') / 100] } : null),
  },
  {
    id: 'key',
    name: 'Green screen',
    group: 'Take away',
    what: 'Takes one colour away, so that the track below is seen.',
    params: [
      { kind: 'colour', id: 'colour', name: 'Colour', value: '#2ab34a' },
      R('near', 'How much of it', 0, 100, 22, 0.5),
      R('soft', 'Soft edge', 0, 60, 10, 0.5),
      R('spill', 'Tint taken off the rest', 0, 100, 60),
    ],
    args: (v, c) => ({ n: 'key', a: [...rgbOf(c('colour')).slice(0, 3), v('near') / 100, v('soft') / 100, v('spill') / 100] }),
  },
  {
    id: 'lightkey',
    name: 'By brightness',
    group: 'Take away',
    what: 'Keeps only what is as bright as you say: for smoke, fire or a drawing on paper.',
    params: [R('low', 'From', 0, 100, 20), R('high', 'To', 0, 100, 100), R('soft', 'Soft edge', 0, 60, 12)],
    args: (v) => ({ n: 'lightkey', a: [v('low') / 100, v('high') / 100, v('soft') / 100] }),
  },
  {
    id: 'mosaic',
    name: 'Mosaic',
    group: 'Style',
    what: 'Large squares; with a mask it hides a face or a number plate.',
    params: [R('size', 'Size', 0.5, 25, 3, 0.1)],
    args: (v) => ({ n: 'mosaic', a: [v('size') / 100] }),
  },
  {
    id: 'edges',
    name: 'Drawing',
    group: 'Style',
    what: 'Only the edges, as light lines or as a pencil drawing.',
    params: [R('amount', 'Amount', 0, 100, 100), { kind: 'check', id: 'paper', name: 'Dark lines on white', value: true }],
    args: (v) => ({ n: 'edges', a: [v('amount') / 100, v('paper')] }),
  },
  { id: 'steps', name: 'Few tones', group: 'Style', what: 'Flat areas, as on a poster.', params: [R('levels', 'Tones', 2, 24, 5, 1, '')], args: (v) => ({ n: 'steps', a: [v('levels')] }) },
  {
    id: 'dots',
    name: 'Newspaper dots',
    group: 'Style',
    what: 'Dots as in print.',
    params: [R('size', 'Size', 0.4, 8, 1.4, 0.1), R('amount', 'Amount', 0, 100, 100)],
    args: (v) => ({ n: 'dots', a: [v('size') / 100, v('amount') / 100] }),
  },
  {
    id: 'lines',
    name: 'Screen lines',
    group: 'Style',
    what: 'Dark lines as on an old monitor.',
    params: [R('size', 'Distance', 0.3, 6, 0.7, 0.1), R('amount', 'Amount', 0, 100, 40)],
    args: (v) => ({ n: 'lines', a: [v('size') / 100, v('amount') / 100] }),
  },
  {
    id: 'old',
    name: 'Old film',
    group: 'Style',
    what: 'Scratches, dust, flicker and a warm tone.',
    params: [R('amount', 'Amount', 0, 100, 60)],
    args: (v) => (v('amount') > 0 ? { n: 'old', a: [v('amount') / 100] } : null),
  },
  {
    id: 'glitch',
    name: 'Disturbed signal',
    group: 'Style',
    what: 'Bands jump, colours come apart.',
    params: [R('amount', 'Amount', 0, 100, 45)],
    args: (v) => (v('amount') > 0 ? { n: 'glitch', a: [v('amount') / 100] } : null),
  },
  {
    id: 'split',
    name: 'Colours apart',
    group: 'Style',
    what: 'Red and blue are shifted against each other.',
    params: [R('amount', 'Amount', 0, 100, 12, 0.5), R('angle', 'Direction', -180, 180, 0, 1, '°')],
    args: (v) => ({ n: 'split', a: [(v('amount') / 1000) * Math.cos((v('angle') * Math.PI) / 180), (v('amount') / 1000) * Math.sin((v('angle') * Math.PI) / 180)] }),
  },
  {
    id: 'mirror',
    name: 'Mirror',
    group: 'Bend',
    what: 'One half is shown again on the other side.',
    params: [
      {
        kind: 'pick',
        id: 'kind',
        name: 'Keeps',
        value: '0',
        options: [
          ['0', 'The left half'],
          ['1', 'The right half'],
          ['2', 'The upper half'],
          ['3', 'The lower half'],
          ['4', 'A quarter'],
        ],
      },
    ],
    args: (_, c) => ({ n: 'mirror', a: [Number(c('kind'))] }),
  },
  {
    id: 'kaleidoscope',
    name: 'Kaleidoscope',
    group: 'Bend',
    what: 'A star of mirrors.',
    params: [R('parts', 'Mirrors', 2, 24, 6, 1, ''), R('turn', 'Turned by', -180, 180, 0, 1, '°'), R('spin', 'Turns', -120, 120, 0, 1, '° a second')],
    args: (v, _, s) => ({ n: 'kaleidoscope', a: [v('parts'), v('turn') + v('spin') * s] }),
  },
  {
    id: 'lens',
    name: 'Lens',
    group: 'Bend',
    what: 'Bent outward or inward; also straightens wide pictures.',
    params: [R('amount', 'Amount', -80, 100, 30)],
    args: (v) => (v('amount') ? { n: 'lens', a: [v('amount') / 100] } : null),
  },
  {
    id: 'wave',
    name: 'Waves',
    group: 'Bend',
    what: 'Sways as if under water.',
    params: [
      R('high', 'Height', 0, 20, 1.5, 0.1),
      R('long', 'Length', 2, 100, 25),
      R('speed', 'Speed', -3, 3, 0.5, 0.05, 'a second'),
      { kind: 'check', id: 'down', name: 'Up and down', value: false },
    ],
    args: (v, _, s) => ({ n: 'wave', a: [v('high') / 100, v('long') / 100, v('speed') * s, v('down')] }),
  },
  {
    id: 'ripple',
    name: 'Ripples',
    group: 'Bend',
    what: 'Rings run from a place.',
    params: [R('high', 'Height', 0, 10, 1, 0.1), R('long', 'Length', 2, 60, 12), R('speed', 'Speed', -4, 4, 1, 0.05, 'a second'), R('x', 'Across', 0, 100, 50), R('y', 'Down', 0, 100, 50)],
    args: (v, _, s) => ({ n: 'ripple', a: [v('high') / 100, v('long') / 100, v('speed') * s, v('x') / 100, v('y') / 100] }),
  },
  {
    id: 'shake',
    name: 'Shaking camera',
    group: 'Move',
    what: 'As held in a hand, or in an earthquake.',
    params: [R('amount', 'Amount', 0, 100, 20), R('speed', 'Speed', 0.2, 12, 2, 0.1, 'a second')],
    args: () => null,
  },
];
export const videoFx = (id: string): VideoFx | undefined => VIDEO_FX.find((f) => f.id === id);
export const newEffect = (fx: string, values: Record<string, FxValue> = {}): Effect => ({
  id: newId(),
  fx,
  on: true,
  values: { ...Object.fromEntries((videoFx(fx)?.params ?? []).map((p) => [p.id, p.value])), ...values },
});

const numberOf = (v: FxValue | undefined, at: number): number => (typeof v === 'boolean' ? (v ? 1 : 0) : typeof v === 'string' ? Number(v) || 0 : v === undefined ? 0 : valueAt(v as Num, at));
/** What the engine is told about a clip's effects at a frame of the clip. */
export function effectsAt(list: readonly Effect[], at: number, fps: number): { n: string; a: number[] }[] {
  return list.flatMap((e) => {
    const info = e.on ? videoFx(e.fx) : undefined;
    const made = info?.args(
      (id) => numberOf(e.values[id], at),
      (id) => String(e.values[id] ?? ''),
      at / fps,
    );
    return made ? [made] : [];
  });
}
/** Three slow waves that never quite repeat: how a hand shakes. */
const sway = (t: number, k: number): number => (Math.sin(t * 6.283 + k) + Math.sin(t * 6.283 * 1.73 + k * 2.1) * 0.6 + Math.sin(t * 6.283 * 2.91 + k * 3.7) * 0.35) / 1.95;
/** By how much a shaking camera is off: across, down (parts of the frame) and turned (degrees). */
export function shakeAt(list: readonly Effect[], at: number, fps: number): { x: number; y: number; turn: number; scale: number } | null {
  const e = list.find((x) => x.on && x.fx === 'shake');
  const amount = e ? numberOf(e.values.amount, at) / 100 : 0;
  if (!e || amount <= 0) return null;
  const t = (at / fps) * numberOf(e.values.speed, at);
  return { x: sway(t, 1) * amount * 0.05, y: sway(t, 4) * amount * 0.05, turn: sway(t * 0.8, 9) * amount * 4, scale: 1 + amount * 0.16 };
}

/* --------------------------------------------------------------- transitions -- */

export const TRANSITIONS: readonly { group: string; items: readonly (readonly [string, string])[] }[] = [
  {
    group: 'Fade',
    items: [
      ['dissolve', 'Dissolve'],
      ['black', 'Through black'],
      ['white', 'Through white'],
      ['flash', 'Flash'],
      ['blur', 'Through blur'],
    ],
  },
  {
    group: 'Wipe',
    items: [
      ['wipe-right', 'To the right'],
      ['wipe-left', 'To the left'],
      ['wipe-down', 'Down'],
      ['wipe-up', 'Up'],
      ['diagonal', 'Across the corner'],
      ['clock', 'Clock hand'],
      ['iris', 'Circle opens'],
      ['iris-in', 'Circle closes'],
      ['box', 'Box opens'],
      ['diamond', 'Diamond opens'],
      ['doors', 'Doors open'],
      ['blinds', 'Blinds'],
      ['blinds-up', 'Upright blinds'],
      ['checker', 'Chessboard'],
      ['crumbs', 'Crumbles'],
    ],
  },
  {
    group: 'Move',
    items: [
      ['push-left', 'Push to the left'],
      ['push-right', 'Push to the right'],
      ['push-up', 'Push up'],
      ['push-down', 'Push down'],
      ['slide-left', 'Slide over, to the left'],
      ['slide-right', 'Slide over, to the right'],
      ['slide-up', 'Slide over, up'],
      ['slide-down', 'Slide over, down'],
      ['zoom', 'Zoom through'],
      ['spin', 'Spin'],
      ['flip', 'Flip'],
    ],
  },
];
export const transitionName = (kind: string): string => TRANSITIONS.flatMap((g) => g.items).find(([id]) => id === kind)?.[1] ?? kind;

/** How a title or a picture comes and goes. */
export const MOVES: readonly (readonly [string, string])[] = [
  ['fade', 'Fade'],
  ['rise', 'Rises'],
  ['fall', 'Falls'],
  ['from-left', 'From the left'],
  ['from-right', 'From the right'],
  ['grow', 'Grows'],
  ['shrink', 'Shrinks'],
  ['pop', 'Pops up'],
  ['spin', 'Spins'],
  ['blur', 'Out of a blur'],
  ['wipe', 'Drawn from the left'],
  ['type', 'Typed letter by letter'],
];
