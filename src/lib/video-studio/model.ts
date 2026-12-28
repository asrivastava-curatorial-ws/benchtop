/** The Video Studio's projects: tracks with films, pictures, titles and sounds on them. */

import { newId } from '../audio/timeline';
import type { FxSlot } from '../audio-studio/model';
import { type Num, shiftKeys, stretchKeys } from './keys';

export { newId };
export type ClipKind = 'film' | 'picture' | 'colour' | 'title' | 'adjust' | 'sound';
export type Blend =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'add'
  | 'subtract'
  | 'difference'
  | 'exclusion'
  | 'hard-light'
  | 'soft-light'
  | 'colour-dodge'
  | 'colour-burn';
export const BLENDS: readonly (readonly [Blend, string])[] = [
  ['normal', 'Normal'],
  ['multiply', 'Multiply'],
  ['screen', 'Screen'],
  ['overlay', 'Overlay'],
  ['darken', 'Darker'],
  ['lighten', 'Lighter'],
  ['add', 'Add'],
  ['subtract', 'Subtract'],
  ['difference', 'Difference'],
  ['exclusion', 'Exclusion'],
  ['hard-light', 'Hard light'],
  ['soft-light', 'Soft light'],
  ['colour-dodge', 'Colour dodge'],
  ['colour-burn', 'Colour burn'],
];

/** A file that the project uses. */
export interface Media {
  id: string;
  name: string;
  kind: 'film' | 'picture' | 'sound';
  width: number;
  height: number;
  seconds: number;
  fps: number;
  audio: boolean;
  alpha: boolean;
  /** Its sound, kept with the project. */
  sound: string;
}

/** Place and shape of a clip in the frame.  Lengths are parts of the frame's width or height. */
export interface Look {
  /** Off the middle: 0.5 is the right or the lower edge. */
  x: Num;
  y: Num;
  /** 1 fits the frame as `fit` says. */
  scale: Num;
  /** Degrees. */
  turn: Num;
  /** 0 to 1. */
  opacity: Num;
  cropL: Num;
  cropT: Num;
  cropR: Num;
  cropB: Num;
  /** Corners, as a part of the frame's height. */
  round: Num;
}
export const LOOK: Look = { x: 0, y: 0, scale: 1, turn: 0, opacity: 1, cropL: 0, cropT: 0, cropR: 0, cropB: 0, round: 0 };

export type FxValue = Num | string | boolean;
export interface Effect {
  id: string;
  fx: string;
  on: boolean;
  values: Readonly<Record<string, FxValue>>;
}

export interface Wheel {
  /** -1 to 1 towards a colour, and up or down. */
  x: number;
  y: number;
  level: number;
}
export interface Grade {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  temperature: number;
  tint: number;
  saturation: number;
  vibrance: number;
  hue: number;
  fade: number;
  lift: Wheel;
  gamma: Wheel;
  gain: Wheel;
  /** Curves as points from 0 to 1: all, red, green, blue. */
  curves: readonly (readonly (readonly [number, number])[])[];
  /** A table of colours from a file: its name in the project, and how much of it. */
  table: string;
  amount: number;
}
const REST: Wheel = { x: 0, y: 0, level: 0 };
export const STRAIGHT: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 1],
];
export const GRADE: Grade = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  vibrance: 0,
  hue: 0,
  fade: 0,
  lift: REST,
  gamma: REST,
  gain: REST,
  curves: [STRAIGHT, STRAIGHT, STRAIGHT, STRAIGHT],
  table: '',
  amount: 100,
};

export interface Mask {
  kind: 'box' | 'ellipse' | 'path';
  /** Middle and size, as parts of the clip's picture; for a path its points. */
  x: Num;
  y: Num;
  w: Num;
  h: Num;
  turn: Num;
  points: readonly (readonly [number, number])[];
  /** Part of the frame's height. */
  feather: Num;
  invert: boolean;
}

export interface TitleLook {
  font: string;
  weight: number;
  italic: boolean;
  /** Part of the frame's height. */
  size: number;
  colour: string;
  align: 'left' | 'center' | 'right';
  /** Height of a line, 1 is as tall as the letters. */
  leading: number;
  /** Between letters, in parts of their size. */
  spacing: number;
  /** The width it may take, as a part of the frame's; longer lines wrap. */
  width: number;
  caps: boolean;
  outline: number;
  outlineColour: string;
  /** 0 to 1. */
  shadow: number;
  /** Colour of the box behind it; '' for none. */
  box: string;
  boxPad: number;
  boxRound: number;
  /** A line in this colour at a side; '' for none. */
  bar: string;
  barSide: 'left' | 'below' | 'above';
}
export const TITLE: TitleLook = {
  font: 'Barlow',
  weight: 700,
  italic: false,
  size: 0.1,
  colour: '#ffffff',
  align: 'center',
  leading: 1.15,
  spacing: 0,
  width: 0.86,
  caps: false,
  outline: 0,
  outlineColour: '#000000',
  shadow: 0.5,
  box: '',
  boxPad: 0.35,
  boxRound: 0.2,
  bar: '',
  barSide: 'left',
};

/** How a clip comes or goes. */
export interface Move {
  kind: string;
  /** Frames. */
  length: number;
}

export interface Clip {
  id: string;
  kind: ClipKind;
  name: string;
  media: string;
  /** Frames of the project. */
  at: number;
  length: number;
  /** Seconds into the file at which its part begins. */
  from: number;
  speed: number;
  reverse: boolean;
  /** Shows the one frame at `from`. */
  still: boolean;
  /** At another speed the voice keeps its pitch. */
  keepPitch: boolean;
  off: boolean;
  /** Clips with the same mark are chosen and moved together. */
  group: string;

  look: Look;
  fit: 'fit' | 'fill' | 'stretch' | 'own';
  flipX: boolean;
  flipY: boolean;
  blend: Blend;
  /** What fills the sides that stay empty: nothing, or the picture itself, blurred. */
  behind: 'none' | 'blur';
  fx: Effect[];
  grade: Grade | null;
  mask: Mask | null;
  /** Parts of the frame's height; colour with alpha. */
  shadow: { x: number; y: number; blur: number; colour: string } | null;
  border: { width: number; colour: string } | null;
  enter: Move | null;
  leave: Move | null;
  /** Of colour clips; two make a gradient. */
  colour: string;
  colour2: string;
  angle: number;
  text: string;
  title: TitleLook | null;

  /** dB. */
  gain: Num;
  /** Frames. */
  fadeIn: number;
  fadeOut: number;
  mute: boolean;
}

/** A transition where two clips meet, or where one begins or ends (then the other is ''). */
export interface Cut {
  id: string;
  left: string;
  right: string;
  kind: string;
  length: number;
  soft: number;
}

export interface Track {
  id: string;
  kind: 'picture' | 'sound';
  name: string;
  clips: Clip[];
  cuts: Cut[];
  /** Not seen, or not heard. */
  off: boolean;
  solo: boolean;
  locked: boolean;
  gain: number;
  pan: number;
  fx: FxSlot[];
  height: number;
}

export interface Caption {
  id: string;
  /** Frames. */
  at: number;
  to: number;
  text: string;
  /** Times of its words, when they are known. */
  words?: readonly { at: number; to: number; text: string }[];
}
export interface Captions {
  on: boolean;
  lines: Caption[];
  look: TitleLook;
  /** Middle of the lines, from the top: 0 to 1. */
  y: number;
  /** Plain lines, the word that is spoken in another colour, or one word at a time. */
  mode: 'lines' | 'word' | 'single';
  colour: string;
}

export interface Mark {
  id: string;
  at: number;
  name: string;
}
export interface Project {
  v: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  /** Frames a second as a fraction. */
  rate: readonly [number, number];
  back: string;
  tracks: Track[];
  marks: Mark[];
  captions: Captions;
  media: Readonly<Record<string, Media>>;
  /** Tables of colours from files: name and values are kept with the project. */
  tables: Readonly<Record<string, string>>;
  master: { gain: number; fx: FxSlot[] };
  tags: { title: string; artist: string; comment: string };
}

export const RATES: readonly (readonly [string, string])[] = [
  ['24000/1001', '23.976'],
  ['24/1', '24 (cinema)'],
  ['25/1', '25 (India, Europe)'],
  ['30000/1001', '29.97'],
  ['30/1', '30'],
  ['50/1', '50'],
  ['60000/1001', '59.94'],
  ['60/1', '60'],
];
export const SIZES: readonly { name: string; width: number; height: number }[] = [
  { name: 'Wide, Full HD', width: 1920, height: 1080 },
  { name: 'Wide, 4K', width: 3840, height: 2160 },
  { name: 'Wide, HD', width: 1280, height: 720 },
  { name: 'Upright: Reels, Shorts, Stories', width: 1080, height: 1920 },
  { name: 'Square', width: 1080, height: 1080 },
  { name: 'Portrait post, 4:5', width: 1080, height: 1350 },
  { name: 'Old television, 4:3', width: 1440, height: 1080 },
  { name: 'Cinema, 21:9', width: 2560, height: 1080 },
  { name: 'LED wall, 4K wide 32:9', width: 3840, height: 1080 },
  { name: 'Dome or fulldome, 4K', width: 4096, height: 4096 },
];

export const COLOURS: Record<ClipKind, string> = { film: '#3f7fd4', picture: '#8a63c9', colour: '#7d8a3c', title: '#c0762b', adjust: '#6b7480', sound: '#3b9464' };

export const fpsOf = (p: Pick<Project, 'rate'>): number => p.rate[0] / p.rate[1];
export const newTrack = (kind: Track['kind'], name: string, more: Partial<Track> = {}): Track => ({
  id: newId(),
  kind,
  name,
  clips: [],
  cuts: [],
  off: false,
  solo: false,
  locked: false,
  gain: 0,
  pan: 0,
  fx: [],
  height: kind === 'picture' ? 64 : 48,
  ...more,
});
export const newClip = (kind: ClipKind, more: Partial<Clip> = {}): Clip => ({
  id: newId(),
  kind,
  name: { film: 'Film', picture: 'Picture', colour: 'Colour', title: 'Title', adjust: 'Adjustment', sound: 'Sound' }[kind],
  media: '',
  at: 0,
  length: 125,
  from: 0,
  speed: 1,
  reverse: false,
  still: false,
  keepPitch: true,
  off: false,
  group: '',
  look: LOOK,
  fit: 'fit',
  flipX: false,
  flipY: false,
  blend: 'normal',
  behind: 'none',
  fx: [],
  grade: null,
  mask: null,
  shadow: null,
  border: null,
  enter: null,
  leave: null,
  colour: '#2f6f5e',
  colour2: '',
  angle: 0,
  text: kind === 'title' ? 'Your title' : '',
  title: kind === 'title' ? TITLE : null,
  gain: 0,
  fadeIn: 0,
  fadeOut: 0,
  mute: false,
  ...more,
});
export const newProject = (name: string, more: Partial<Project> = {}): Project => ({
  v: 1,
  id: newId(),
  name,
  width: 1920,
  height: 1080,
  rate: [25, 1],
  back: '#000000',
  tracks: [newTrack('picture', 'Over it'), newTrack('picture', 'Film'), newTrack('sound', 'Sound'), newTrack('sound', 'Music')],
  marks: [],
  captions: { on: true, lines: [], look: { ...TITLE, size: 0.052, weight: 600, box: '#000000b3', shadow: 0, width: 0.8 }, y: 0.88, mode: 'lines', colour: '#ffd54a' },
  media: {},
  tables: {},
  master: { gain: 0, fx: [] },
  tags: { title: '', artist: '', comment: '' },
  ...more,
});

/* ------------------------------------------------------------------------- time -- */

/** "1:02:03.04": the last number counts frames. */
export function clock(p: Pick<Project, 'rate'>, frame: number): string {
  const fps = Math.round(fpsOf(p));
  const f = Math.max(0, Math.round(frame));
  const s = Math.floor(f / fps);
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${two(s % 60)}.${two(f % fps)}`;
}
/** Reads "1:02.05", "90" (seconds) or "250f" (frames). */
export function readClock(p: Pick<Project, 'rate'>, text: string): number | null {
  const t = text.trim();
  const own = /^(\d+)\s*f$/i.exec(t);
  if (own) return Number(own[1]);
  const m = /^(?:(\d+):)?(?:(\d+):)?(\d+)(?:[.;](\d+))?$/.exec(t);
  if (!m) return null;
  const [a, b] = m[2] === undefined ? [0, Number(m[1] ?? 0)] : [Number(m[1]), Number(m[2])];
  const fps = Math.round(fpsOf(p));
  return (a * 3600 + b * 60 + Number(m[3])) * fps + Number(m[4] ?? 0);
}
export const endOf = (c: Clip): number => c.at + c.length;
export const lengthOf = (p: Project): number => Math.max(0, ...p.tracks.flatMap((t) => t.clips.map(endOf)), ...p.captions.lines.map((l) => l.to));
/** Seconds of the file that a clip shows. */
export const spanOf = (p: Pick<Project, 'rate'>, c: Clip): number => (c.still ? 0 : (c.length / fpsOf(p)) * c.speed);
/** Seconds into the file at a frame of the project; may lie before or behind its part, for transitions. */
export function secondsAt(p: Pick<Project, 'rate'>, c: Clip, frame: number): number {
  if (c.still) return c.from;
  const k = frame - c.at;
  return c.from + ((c.reverse ? c.length - 1 - k : k) / fpsOf(p)) * c.speed;
}
/** How many frames a clip could be longer at its end or its beginning, by what its file holds. */
export function roomOf(p: Project, c: Clip, side: 'start' | 'end'): number {
  const m = p.media[c.media];
  if ((c.kind !== 'film' && c.kind !== 'sound') || c.still || !m) return side === 'start' ? c.at : Infinity;
  const fps = fpsOf(p);
  const before = Math.floor((c.from / c.speed) * fps + 1e-6);
  const after = Math.max(0, Math.floor(((m.seconds - c.from) / c.speed) * fps + 1e-3) - c.length);
  return (side === 'start') !== c.reverse ? before : after;
}

/* --------------------------------------------------------------------- changes -- */

export const changeTrack = (p: Project, id: string, change: (t: Track) => Track): Project => ({ ...p, tracks: p.tracks.map((t) => (t.id === id ? change(t) : t)) });
export const changeClip = (p: Project, id: string, change: (c: Clip) => Clip): Project => ({
  ...p,
  tracks: p.tracks.map((t) => (t.clips.some((c) => c.id === id) ? { ...t, clips: t.clips.map((c) => (c.id === id ? change(c) : c)) } : t)),
});
export function findClip(p: Project, id: string): { clip: Clip; track: Track } | null {
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { clip, track };
  }
  return null;
}
export const sorted = (clips: readonly Clip[]): Clip[] => [...clips].sort((a, b) => a.at - b.at);

/** Every animated value of a clip, changed by the same rule. */
export function eachNum(c: Clip, f: (n: Num) => Num): Clip {
  const look = Object.fromEntries(Object.entries(c.look).map(([k, v]) => [k, f(v as Num)])) as unknown as Look;
  return {
    ...c,
    look,
    gain: f(c.gain),
    fx: c.fx.map((e) => ({ ...e, values: Object.fromEntries(Object.entries(e.values).map(([k, v]) => [k, typeof v === 'string' || typeof v === 'boolean' ? v : f(v)])) })),
    mask: c.mask && { ...c.mask, x: f(c.mask.x), y: f(c.mask.y), w: f(c.mask.w), h: f(c.mask.h), turn: f(c.mask.turn), feather: f(c.mask.feather) },
  };
}
/** The part of a clip between two frames of the project; keys and the place in the file move along. */
export function partOf(p: Project, c: Clip, from: number, to: number): Clip | null {
  const [a, b] = [Math.max(c.at, from), Math.min(endOf(c), to)];
  if (b <= a) return null;
  if (a === c.at && b === endOf(c)) return c;
  const [cutL, cutR] = [a - c.at, endOf(c) - b];
  const per = c.still ? 0 : c.speed / fpsOf(p);
  const made = {
    ...c,
    at: a,
    length: b - a,
    from: c.from + (c.reverse ? cutR : cutL) * per,
    fadeIn: cutL ? 0 : Math.min(c.fadeIn, b - a),
    fadeOut: cutR ? 0 : Math.min(c.fadeOut, b - a),
    enter: cutL ? null : c.enter,
    leave: cutR ? null : c.leave,
  };
  return cutL ? eachNum(made, (n) => shiftKeys(n, -cutL)) : made;
}
/** Transitions that still have both their clips where they meet. */
export function mendCuts(t: Track): Track {
  const by = new Map(t.clips.map((c) => [c.id, c]));
  const cuts = t.cuts.filter((x) => {
    const [l, r] = [by.get(x.left), by.get(x.right)];
    if (x.left && x.right) return !!l && !!r && endOf(l) === r.at;
    return !!(l ?? r) && !(l && t.clips.some((c) => c.at === endOf(l))) && !(r && t.clips.some((c) => endOf(c) === r.at));
  });
  return cuts.length === t.cuts.length ? t : { ...t, cuts };
}
const mended = (p: Project): Project => ({ ...p, tracks: p.tracks.map(mendCuts) });

/** Makes room on a track: what lies between two frames goes. */
export function cleared(p: Project, clips: readonly Clip[], from: number, to: number, keep: ReadonlySet<string> = new Set()): Clip[] {
  return clips.flatMap((c) => {
    if (keep.has(c.id) || endOf(c) <= from || c.at >= to) return [c];
    const [l, r] = [partOf(p, c, c.at, from), partOf(p, c, to, endOf(c))];
    return [...(l ? [l] : []), ...(r ? [l ? { ...r, id: newId() } : r] : [])];
  });
}
/** Lays clips on their tracks over whatever is there. */
export function place(p: Project, list: readonly { track: string; clip: Clip }[]): Project {
  const ids = new Set(list.map((x) => x.clip.id));
  return mended({
    ...p,
    tracks: p.tracks.map((t) => {
      const mine = list.filter((x) => x.track === t.id).map((x) => x.clip);
      let clips = t.clips.filter((c) => !ids.has(c.id));
      for (const c of mine) clips = cleared(p, clips, c.at, endOf(c));
      return mine.length || clips.length !== t.clips.length ? { ...t, clips: sorted([...clips, ...mine]) } : t;
    }),
  });
}
/** Moves everything from a frame on; tracks that are locked stay. */
export function pushFrom(p: Project, at: number, by: number, only?: ReadonlySet<string>): Project {
  if (!by) return p;
  return mended({
    ...p,
    tracks: p.tracks.map((t) => (t.locked || (only && !only.has(t.id)) ? t : { ...t, clips: t.clips.map((c) => (c.at >= at ? { ...c, at: Math.max(0, c.at + by) } : c)) })),
    marks: only ? p.marks : p.marks.map((m) => (m.at >= at ? { ...m, at: Math.max(0, m.at + by) } : m)),
    captions: only ? p.captions : { ...p.captions, lines: p.captions.lines.map((l) => (l.at >= at ? { ...l, at: Math.max(0, l.at + by), to: Math.max(0, l.to + by) } : l)) },
  });
}
/** Opens room at a place and lays clips there: what follows moves on, on all tracks. */
export function insert(p: Project, at: number, length: number, list: readonly { track: string; clip: Clip }[]): Project {
  return place(pushFrom(splitAll(p, at), at, length), list);
}
export function splitAll(p: Project, at: number, only: (t: Track, c: Clip) => boolean = () => true): Project {
  return mended({
    ...p,
    tracks: p.tracks.map((t) => {
      if (t.locked) return t;
      const groups = new Map<string, string>();
      const clips = t.clips.flatMap((c) => {
        if (c.at >= at || endOf(c) <= at || !only(t, c)) return [c];
        const [l, r] = [partOf(p, c, c.at, at), partOf(p, c, at, endOf(c))];
        if (!l || !r) return [c];
        if (c.group && !groups.has(c.group)) groups.set(c.group, `${c.group}+`);
        return [l, { ...r, id: newId(), group: c.group ? (groups.get(c.group) ?? '') : '' }];
      });
      // A transition at the old end now belongs to the new part.
      const cuts = t.cuts.map((x) => {
        const was = t.clips.find((c) => c.id === x.left);
        const now = was && clips.find((c) => endOf(c) === endOf(was) && c.at >= was.at);
        return now ? { ...x, left: now.id } : x;
      });
      return clips.length === t.clips.length ? t : { ...t, clips, cuts };
    }),
  });
}
export const removeClips = (p: Project, ids: ReadonlySet<string>): Project =>
  mended({ ...p, tracks: p.tracks.map((t) => (t.clips.some((c) => ids.has(c.id)) ? { ...t, clips: t.clips.filter((c) => !ids.has(c.id)) } : t)) });
/** Takes a stretch of time out of all tracks. */
export function cutOut(p: Project, from: number, to: number): Project {
  if (to <= from) return p;
  const lines = p.captions.lines.flatMap((l) => {
    const [a, b] = [Math.min(l.at, from) === l.at ? l.at : Math.max(l.at, to), l.to > to ? l.to : Math.min(l.to, from)];
    const near = (f: number) => (f >= to ? f - (to - from) : Math.min(f, from));
    return b > a ? [{ ...l, at: near(a), to: near(b) }] : [];
  });
  const cut = mended({ ...p, tracks: p.tracks.map((t) => (t.locked ? t : { ...t, clips: cleared(p, t.clips, from, to).map((c) => (c.at >= to ? { ...c, at: c.at - (to - from) } : c)) })) });
  return { ...cut, captions: { ...p.captions, lines }, marks: p.marks.flatMap((m) => (m.at > from && m.at < to ? [] : [{ ...m, at: m.at >= to ? m.at - (to - from) : m.at }])) };
}
/** Removes clips and closes the gaps they leave, on their own tracks. */
export function removeAndClose(p: Project, ids: ReadonlySet<string>): Project {
  let next = p;
  for (const t of p.tracks) {
    if (t.locked) continue;
    const gone = sorted(t.clips.filter((c) => ids.has(c.id))).reverse();
    for (const c of gone) next = changeTrack(next, t.id, (x) => ({ ...x, clips: x.clips.filter((y) => y.id !== c.id).map((y) => (y.at >= endOf(c) ? { ...y, at: y.at - c.length } : y)) }));
  }
  return mended(next);
}
/** Closes the gap at a place of a track. */
export function closeGap(p: Project, track: string, at: number): Project {
  const t = p.tracks.find((x) => x.id === track);
  if (!t || t.clips.some((c) => c.at <= at && endOf(c) > at)) return p;
  const left = Math.max(0, ...t.clips.filter((c) => endOf(c) <= at).map(endOf));
  const right = Math.min(Infinity, ...t.clips.filter((c) => c.at > at).map((c) => c.at));
  return Number.isFinite(right) ? pushFrom(p, right, left - right, new Set([track])) : p;
}

export type TrimMode = 'trim' | 'ripple' | 'roll' | 'slip' | 'slide';
/** Pulls an edge of a clip by so many frames (or its content, or the clip between its neighbours). */
export function trim(p: Project, id: string, edge: 'start' | 'end', by: number, mode: TrimMode): Project {
  const f = findClip(p, id);
  if (!f || f.track.locked) return p;
  const { clip: c, track: t } = f;
  const per = c.still ? 0 : c.speed / fpsOf(p);
  const row = sorted(t.clips);
  const i = row.findIndex((x) => x.id === id);
  const [prev, next] = [row[i - 1], row[i + 1]];
  if (mode === 'slip') {
    const room = [roomOf(p, c, 'start'), roomOf(p, c, 'end')];
    const k = Math.max(-room[1], Math.min(room[0], by)) * (c.reverse ? -1 : 1);
    return c.kind === 'film' || c.kind === 'sound' ? changeClip(p, id, (x) => ({ ...x, from: Math.max(0, x.from - k * per) })) : p;
  }
  if (mode === 'slide') {
    const l = prev && endOf(prev) === c.at ? prev : null;
    const r = next && next.at === endOf(c) ? next : null;
    const low = l ? -(l.length - 1) : -(c.at - (prev ? endOf(prev) : 0));
    const high = r ? r.length - 1 : next ? next.at - endOf(c) : Infinity;
    const k = Math.max(low, r ? -roomOf(p, r, 'start') : -Infinity, Math.min(high, l ? roomOf(p, l, 'end') : Infinity, by));
    let q = p;
    if (l) q = pull(q, l, 'end', k);
    if (r) q = pull(q, r, 'start', k);
    return mended(changeClip(q, id, (x) => ({ ...x, at: x.at + k })));
  }
  const grow = edge === 'end' ? by : -by;
  let k = Math.max(1 - c.length, Math.min(grow, roomOf(p, c, edge)));
  if (mode === 'roll') {
    const other = edge === 'end' ? (next && next.at === endOf(c) ? next : null) : prev && endOf(prev) === c.at ? prev : null;
    if (other) {
      k = Math.max(-roomOf(p, other, edge === 'end' ? 'start' : 'end'), Math.min(k, other.length - 1));
      const move = edge === 'end' ? k : -k;
      return mended(pull(pull(p, other, edge === 'end' ? 'start' : 'end', move), c, edge, move));
    }
  }
  if (mode === 'ripple') {
    if (edge === 'end') return mended(pushFrom(pull(p, c, 'end', k), endOf(c), k, new Set([t.id])));
    // The beginning stays where it is; what follows comes nearer.
    const q = pull(p, c, 'start', -k);
    return mended(
      pushFrom(
        changeClip(q, id, (x) => ({ ...x, at: c.at })),
        endOf(c),
        k,
        new Set([t.id]),
      ),
    );
  }
  // Neighbours are not run over.
  if (edge === 'end') k = Math.min(k, (next ? next.at : Infinity) - endOf(c));
  else k = Math.min(k, c.at - (prev ? endOf(prev) : 0));
  return mended(pull(p, c, edge, edge === 'end' ? k : -k));
}
/** Moves one edge of a clip to the right by so many frames. */
function pull(p: Project, c: Clip, edge: 'start' | 'end', by: number): Project {
  if (!by) return p;
  const per = c.still ? 0 : c.speed / fpsOf(p);
  return changeClip(p, c.id, (x) => {
    if (edge === 'end') {
      const length = x.length + by;
      return { ...x, length, from: x.reverse ? Math.max(0, x.from - by * per) : x.from, fadeOut: Math.min(x.fadeOut, length) };
    }
    return eachNum({ ...x, at: x.at + by, length: x.length - by, from: x.reverse ? x.from : Math.max(0, x.from + by * per), fadeIn: Math.min(x.fadeIn, x.length - by) }, (n) => shiftKeys(n, -by));
  });
}
/** Another speed for the same part of the file: the clip gets longer or shorter. */
export function setSpeed(p: Project, id: string, speed: number, push: boolean): Project {
  const f = findClip(p, id);
  if (!f || f.clip.still || speed <= 0) return p;
  const { clip: c, track: t } = f;
  const length = Math.max(1, Math.round((c.length * c.speed) / speed));
  const by = length - c.length;
  const made = eachNum({ ...c, speed, length, fadeIn: Math.min(c.fadeIn, length), fadeOut: Math.min(c.fadeOut, length) }, (n) => stretchKeys(n, length / c.length));
  let next = p;
  if (push) next = pushFrom(p, endOf(c), by, new Set([t.id]));
  else if (by > 0) {
    // It may only grow into free room.
    const wall = Math.min(Infinity, ...t.clips.filter((x) => x.at >= endOf(c)).map((x) => x.at));
    made.length = Math.min(length, wall - c.at);
  }
  return mended(changeClip(next, id, () => made));
}

/** Puts a transition where a clip ends or begins, no longer than its clips allow. */
export function addCut(p: Project, id: string, side: 'start' | 'end', kind: string, length: number, soft = 0.1): Project {
  const f = findClip(p, id);
  if (!f) return p;
  const { clip: c, track: t } = f;
  const other = t.clips.find((x) => (side === 'end' ? x.at === endOf(c) : endOf(x) === c.at));
  const [left, right] = side === 'end' ? [c, other] : [other, c];
  const most = Math.min(left ? left.length : Infinity, right ? right.length : Infinity) * (left && right ? 1 : 1);
  const cut: Cut = { id: newId(), left: left?.id ?? '', right: right?.id ?? '', kind, length: Math.max(2, Math.min(length, most)), soft };
  return changeTrack(p, t.id, (x) => ({ ...x, cuts: [...x.cuts.filter((y) => !(y.left === cut.left && y.right === cut.right)), cut] }));
}
/** The frames a transition covers. */
export function cutRange(t: Track, x: Cut): { from: number; to: number } | null {
  const [l, r] = [t.clips.find((c) => c.id === x.left), t.clips.find((c) => c.id === x.right)];
  if (l && r) {
    const from = r.at - Math.floor(x.length / 2);
    return { from, to: from + x.length };
  }
  if (r) return { from: r.at, to: r.at + x.length };
  return l ? { from: endOf(l) - x.length, to: endOf(l) } : null;
}
