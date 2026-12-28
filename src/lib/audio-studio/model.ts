/** Audio Studio's projects: tracks with sounds or notes on them, effects, sends and moving settings. */
import { newId } from '../audio/timeline';

export const RATE = 44100;
export type FadeCurve = 'line' | 'round' | 'slow' | 'fast' | 'soft';

export interface SoundClip {
  kind: 'sound';
  id: string;
  name: string;
  sound: string;
  /** First frame used of the sound. */
  from: number;
  /** Place on the time line, in frames. */
  at: number;
  length: number;
  /** dB. */
  gain: number;
  fadeIn: number;
  fadeOut: number;
  curveIn: FadeCurve;
  curveOut: FadeCurve;
  muted: boolean;
  reverse: boolean;
  /** Repeats a part of this many frames; 0 plays through. */
  loop: number;
  /** Clips with the same mark move together. */
  group: string;
}
export interface Note {
  /** In beats, from the clip's start. */
  at: number;
  length: number;
  /** As MIDI counts: 60 is middle C. */
  pitch: number;
  /** 0 to 1. */
  force: number;
}
export interface NoteClip {
  kind: 'notes';
  id: string;
  name: string;
  /** In beats, so that a new tempo moves everything. */
  at: number;
  length: number;
  notes: Note[];
  /** Repeats after so many beats; 0 plays through. */
  loop: number;
  muted: boolean;
  group: string;
}
export type Clip = SoundClip | NoteClip;

export type FxValue = number | string | boolean | number[] | readonly BandSetting[] | null;
export type FxValues = Readonly<Record<string, FxValue>>;
export interface BandSetting {
  kind: 'highpass' | 'lowpass' | 'peak' | 'lowshelf' | 'highshelf' | 'notch';
  f: number;
  g: number;
  q: number;
  on: boolean;
}
export interface FxSlot {
  id: string;
  /** Which effect: see fx.ts. */
  fx: string;
  on: boolean;
  values: FxValues;
}
export interface Point {
  /** Frames. */
  at: number;
  value: number;
}
/** One setting that changes along the time line. */
export interface Lane {
  id: string;
  /** 'gain', 'pan', or an effect's id and one of its numbers: 'id.name'. */
  param: string;
  on: boolean;
  points: Point[];
}
export interface InstrumentSlot {
  /** Which instrument: see synth.ts. */
  kind: string;
  values: FxValues;
}
export type TrackKind = 'sound' | 'notes' | 'bus';
export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  colour: string;
  /** dB; -120 is silence. */
  gain: number;
  /** -1 left to 1 right. */
  pan: number;
  mute: boolean;
  solo: boolean;
  armed: boolean;
  /** Microphone and which of its channels. */
  input: { device: string; channel: 0 | 1 | 2 };
  fx: FxSlot[];
  /** Copies of the sound for shared effects on a bus, after the fader. */
  sends: { to: string; gain: number }[];
  /** A bus, or empty for the master. */
  out: string;
  clips: Clip[];
  lanes: Lane[];
  instrument: InstrumentSlot | null;
  height: number;
  view: 'wave' | 'spectrum';
}
export interface Mark {
  id: string;
  at: number;
  /** For a stretch rather than a place. */
  length: number;
  name: string;
}
export interface Project {
  v: 1;
  id: string;
  name: string;
  tempo: number;
  /** Beats in a bar, and what a beat is. */
  beats: number;
  unit: number;
  tracks: Track[];
  master: { gain: number; fx: FxSlot[] };
  marks: Mark[];
  loop: { from: number; to: number; on: boolean };
  /** Titles for exported files. */
  tags: { title: string; artist: string; album: string; year: string; comment: string };
}

export const COLOURS = ['#4c8df6', '#46a758', '#e5534b', '#d29922', '#986ee2', '#1fa6b8', '#e275ad', '#a3b13a'];
export const newProject = (name: string): Project => ({
  v: 1,
  id: newId(),
  name,
  tempo: 120,
  beats: 4,
  unit: 4,
  tracks: [],
  master: { gain: 0, fx: [] },
  marks: [],
  loop: { from: 0, to: 0, on: false },
  tags: { title: '', artist: '', album: '', year: '', comment: '' },
});
export const newTrack = (kind: TrackKind, name: string, more: Partial<Track> = {}): Track => ({
  id: newId(),
  kind,
  name,
  colour: COLOURS[0],
  gain: 0,
  pan: 0,
  mute: false,
  solo: false,
  armed: false,
  input: { device: '', channel: 0 },
  fx: [],
  sends: [],
  out: '',
  clips: [],
  lanes: [],
  instrument: null,
  height: 84,
  view: 'wave',
  ...more,
});
export const soundClip = (sound: string, length: number, more: Partial<SoundClip> = {}): SoundClip => ({
  kind: 'sound',
  id: newId(),
  name: 'Sound',
  sound,
  from: 0,
  at: 0,
  length,
  gain: 0,
  fadeIn: 0,
  fadeOut: 0,
  curveIn: 'round',
  curveOut: 'round',
  muted: false,
  reverse: false,
  loop: 0,
  group: '',
  ...more,
});
export const noteClip = (at: number, length: number, notes: Note[] = [], more: Partial<NoteClip> = {}): NoteClip => ({
  kind: 'notes',
  id: newId(),
  name: 'Notes',
  at,
  length,
  notes,
  loop: 0,
  muted: false,
  group: '',
  ...more,
});

/* ------------------------------------------------------------------------- time -- */

/** Frames of one beat. */
export const beatFrames = (p: Pick<Project, 'tempo'>): number => (60 / p.tempo) * RATE;
export const toBeats = (p: Pick<Project, 'tempo'>, frames: number): number => frames / beatFrames(p);
export const toFrames = (p: Pick<Project, 'tempo'>, beats: number): number => Math.round(beats * beatFrames(p));
export const clipFrom = (p: Pick<Project, 'tempo'>, c: Clip): number => (c.kind === 'sound' ? c.at : toFrames(p, c.at));
export const clipTo = (p: Pick<Project, 'tempo'>, c: Clip): number => (c.kind === 'sound' ? c.at + c.length : toFrames(p, c.at + c.length));
export const lengthOf = (p: Project): number => Math.max(0, ...p.tracks.flatMap((t) => t.clips.map((c) => clipTo(p, c))), ...p.marks.map((m) => m.at + m.length));

/** "1:02:03.456" */
export function clock(frames: number, digits = 3): string {
  const s = Math.max(0, frames) / RATE;
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const rest = (s % 60).toFixed(digits).padStart(digits ? 3 + digits : 2, '0');
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${rest}`;
}
/** "12.3.50": bar, beat, hundredths of a beat. */
export function barsOf(p: Pick<Project, 'tempo' | 'beats' | 'unit'>, frames: number): string {
  const b = (Math.max(0, frames) / beatFrames(p)) * (p.unit / 4);
  const bar = Math.floor(b / p.beats + 1e-9);
  const beat = b - bar * p.beats;
  return `${bar + 1}.${Math.floor(beat + 1e-9) + 1}.${String(Math.floor((beat % 1) * 100 + 1e-6)).padStart(2, '0')}`;
}
/** Reads "1:02.5", "90", "2.3.1" (bars) or "1h 2m". */
export function readClock(p: Pick<Project, 'tempo' | 'beats' | 'unit'>, text: string): number | null {
  const t = text.trim();
  const bars = /^(\d+)\.(\d+)\.(\d+)$/.exec(t);
  if (bars) return Math.round(((Number(bars[1]) - 1) * p.beats + Number(bars[2]) - 1 + Number(bars[3]) / 100) * beatFrames(p) * (4 / p.unit));
  const parts = t.split(':').map((x) => Number(x.replace(',', '.')));
  if (!t || parts.some((x) => !Number.isFinite(x)) || parts.length > 3) return null;
  return Math.round(parts.reduce((n, x) => n * 60 + x, 0) * RATE);
}

/* ------------------------------------------------------------------------ fades -- */

/** How loud a fade is at a part (0 to 1) of its way up. */
export function fadeAt(curve: FadeCurve, x: number): number {
  const t = Math.max(0, Math.min(1, x));
  switch (curve) {
    case 'line':
      return t;
    case 'round':
      return Math.sin((t * Math.PI) / 2);
    case 'slow':
      return t * t * t;
    case 'fast':
      return 1 - (1 - t) ** 3;
    default:
      return t * t * (3 - 2 * t);
  }
}
export interface Faded {
  clip: SoundClip;
  fadeIn: number;
  fadeOut: number;
}
/** Clips in order with the fades they are played with: where two overlap, one goes over into the other. */
export function faded(clips: readonly Clip[]): Faded[] {
  const list = clips
    .filter((c): c is SoundClip => c.kind === 'sound' && !c.muted && c.length > 0)
    .sort((a, b) => a.at - b.at || a.length - b.length)
    .map((clip) => ({ clip, fadeIn: Math.min(clip.fadeIn, clip.length), fadeOut: Math.min(clip.fadeOut, clip.length) }));
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1];
    const b = list[i];
    const over = a.clip.at + a.clip.length - b.clip.at;
    if (over <= 0 || over >= b.clip.length) continue;
    a.fadeOut = Math.max(a.fadeOut, Math.min(over, a.clip.length));
    b.fadeIn = Math.max(b.fadeIn, over);
  }
  return list;
}

/* ---------------------------------------------------------------------- editing -- */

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
export const removeClips = (p: Project, ids: ReadonlySet<string>): Project => ({
  ...p,
  tracks: p.tracks.map((t) => (t.clips.some((c) => ids.has(c.id)) ? { ...t, clips: t.clips.filter((c) => !ids.has(c.id)) } : t)),
});

/** The part of a clip between two frames of the time line, or null. */
export function partOf(p: Pick<Project, 'tempo'>, c: Clip, from: number, to: number): Clip | null {
  const a = Math.max(from, clipFrom(p, c));
  const b = Math.min(to, clipTo(p, c));
  if (b <= a) return null;
  if (c.kind === 'sound') {
    const skip = a - c.at;
    const left = c.at + c.length - b;
    // A reversed clip loses its start at the sound's end.
    const start = c.reverse ? c.from + left : c.from + skip;
    return {
      ...c,
      id: skip || left ? newId() : c.id,
      at: a,
      length: b - a,
      from: c.loop ? c.from : start,
      fadeIn: skip ? 0 : Math.min(c.fadeIn, b - a),
      fadeOut: left ? 0 : Math.min(c.fadeOut, b - a),
      ...(c.loop && skip ? { from: c.from, loop: c.loop, shift: ((c as LoopedClip).shift ?? 0) + skip } : {}),
    } as SoundClip;
  }
  const at = toBeats(p, a);
  const end = toBeats(p, b);
  const [cut, length] = [at - c.at, end - at];
  if (cut < 1e-6 && c.at + c.length - end < 1e-6) return c;
  const all = c.loop ? unrolled(c) : c.notes;
  return {
    ...c,
    id: newId(),
    at,
    length,
    loop: 0,
    notes: all
      .filter((n) => n.at + n.length > cut + 1e-6 && n.at < cut + length - 1e-6)
      .map((n) => ({ ...n, at: Math.max(0, n.at - cut), length: Math.min(n.at + n.length, cut + length) - Math.max(n.at, cut) })),
  };
}
/** Where in its repeated part a cut clip begins. */
export interface LoopedClip extends SoundClip {
  shift?: number;
}
/** Every repetition of a looped pattern written out. */
export function unrolled(c: NoteClip): Note[] {
  if (!c.loop) return c.notes.filter((n) => n.at < c.length);
  const out: Note[] = [];
  for (let k = 0; k * c.loop < c.length - 1e-9; k++) for (const n of c.notes) if (n.at < c.loop && n.at + k * c.loop < c.length) out.push({ ...n, at: n.at + k * c.loop });
  return out;
}
export function splitClips(p: Project, at: number, only: (t: Track, c: Clip) => boolean): Project {
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      if (!t.clips.some((c) => only(t, c) && clipFrom(p, c) < at && clipTo(p, c) > at)) return t;
      return {
        ...t,
        clips: t.clips.flatMap((c) => {
          if (!only(t, c) || clipFrom(p, c) >= at || clipTo(p, c) <= at) return [c];
          const a = partOf(p, c, clipFrom(p, c), at);
          const b = partOf(p, c, at, clipTo(p, c));
          return [a && { ...a, id: c.id }, b].filter((x): x is Clip => !!x);
        }),
      };
    }),
  };
}
/** Takes a stretch out of some tracks; `close` moves what follows up to it. */
export function cutRange(p: Project, from: number, to: number, tracks: ReadonlySet<string>, close: boolean): Project {
  const by = to - from;
  return {
    ...p,
    tracks: p.tracks.map((t) => {
      if (!tracks.has(t.id)) return t;
      const clips = t.clips.flatMap((c) => {
        const [a, b] = [clipFrom(p, c), clipTo(p, c)];
        if (b <= from) return [c];
        if (a >= to) return [close ? shifted(p, c, -by) : c];
        const left = partOf(p, c, a, from);
        const right = partOf(p, c, to, b);
        return [left && { ...left, id: c.id }, right && (close ? shifted(p, right, -by) : right)].filter((x): x is Clip => !!x);
      });
      const lanes = close ? t.lanes.map((l) => ({ ...l, points: l.points.filter((q) => q.at < from || q.at >= to).map((q) => (q.at >= to ? { ...q, at: q.at - by } : q)) })) : t.lanes;
      return { ...t, clips, lanes };
    }),
    marks: close && tracks.size === p.tracks.length ? p.marks.filter((m) => m.at < from || m.at >= to).map((m) => (m.at >= to ? { ...m, at: m.at - by } : m)) : p.marks,
  };
}
export const shifted = (p: Pick<Project, 'tempo'>, c: Clip, by: number): Clip => (c.kind === 'sound' ? { ...c, at: Math.max(0, c.at + by) } : { ...c, at: Math.max(0, c.at + toBeats(p, by)) });
/** What lies in a stretch, as clips that begin at 0. */
export function copyRange(p: Project, from: number, to: number, tracks: ReadonlySet<string>): { track: string; clips: Clip[] }[] {
  return p.tracks
    .filter((t) => tracks.has(t.id))
    .map((t) => ({
      track: t.id,
      clips: t.clips.flatMap((c) => {
        const part = partOf(p, c, from, to);
        return part ? [shifted(p, { ...part, id: newId() }, -from)] : [];
      }),
    }));
}
/** Makes room: everything from a place on moves on. */
export function pushFrom(p: Project, at: number, by: number, tracks: ReadonlySet<string>): Project {
  const cut = splitClips(p, at, (t) => tracks.has(t.id));
  return {
    ...cut,
    tracks: cut.tracks.map((t) =>
      tracks.has(t.id)
        ? {
            ...t,
            clips: t.clips.map((c) => (clipFrom(p, c) >= at ? shifted(p, c, by) : c)),
            lanes: t.lanes.map((l) => ({ ...l, points: l.points.map((q) => (q.at >= at ? { ...q, at: q.at + by } : q)) })),
          }
        : t,
    ),
  };
}
/** Pulls an edge; a sound cannot be longer than it is, unless it repeats. */
export function trimClip(p: Project, id: string, edge: 'start' | 'end', to: number, soundLength: (sound: string) => number): Project {
  return changeClip(p, id, (c) => {
    if (c.kind === 'notes') {
      const b = Math.max(0, toBeats(p, to));
      if (edge === 'end') return { ...c, length: Math.max(0.0625, b - c.at) };
      const at = Math.min(c.at + c.length - 0.0625, b);
      const by = at - c.at;
      return { ...c, at, length: c.length - by, notes: c.loop ? c.notes : c.notes.map((n) => ({ ...n, at: n.at - by })).filter((n) => n.at + n.length > 0) };
    }
    const all = soundLength(c.sound);
    if (edge === 'end') {
      const room = c.loop ? Infinity : c.reverse ? c.from + c.length : all - c.from;
      const length = Math.max(64, Math.min(room, to - c.at));
      return { ...c, length, from: c.reverse && !c.loop ? c.from + c.length - length : c.from, fadeOut: Math.min(c.fadeOut, length), fadeIn: Math.min(c.fadeIn, length) };
    }
    const room = c.loop ? c.at : c.reverse ? all - c.from - c.length : c.from;
    const by = Math.max(-Math.min(room, c.at), Math.min(c.length - 64, to - c.at));
    const length = c.length - by;
    return { ...c, at: c.at + by, length, from: c.loop || c.reverse ? c.from : c.from + by, fadeIn: Math.min(c.fadeIn, length), fadeOut: Math.min(c.fadeOut, length) };
  });
}

/** The value of a lane at a frame. */
export function laneAt(points: readonly Point[], at: number): number {
  if (!points.length) return 0;
  if (at <= points[0].at) return points[0].value;
  let [a, b] = [0, points.length - 1];
  if (at >= points[b].at) return points[b].value;
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (points[m].at <= at) a = m;
    else b = m;
  }
  const [p, q] = [points[a], points[b]];
  return p.value + ((q.value - p.value) * (at - p.at)) / Math.max(1, q.at - p.at);
}
export const soundsOf = (p: Project): Set<string> => {
  const out = new Set<string>();
  for (const t of p.tracks) {
    for (const c of t.clips) if (c.kind === 'sound') out.add(c.sound);
    const s = t.instrument?.values.sound;
    if (typeof s === 'string' && s) out.add(s);
  }
  return out;
};
export { newId };

/* ------------------------------------------------------------------------ music -- */

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const pitchName = (pitch: number): string => `${NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`;
export const hertz = (pitch: number): number => 440 * 2 ** ((pitch - 69) / 12);
export const isBlack = (pitch: number): boolean => [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12);
export const SCALES: readonly (readonly [string, readonly number[]])[] = [
  ['All notes', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
  ['Major', [0, 2, 4, 5, 7, 9, 11]],
  ['Minor', [0, 2, 3, 5, 7, 8, 10]],
  ['Harmonic minor', [0, 2, 3, 5, 7, 8, 11]],
  ['Major pentatonic', [0, 2, 4, 7, 9]],
  ['Minor pentatonic', [0, 3, 5, 7, 10]],
  ['Blues', [0, 3, 5, 6, 7, 10]],
  ['Dorian', [0, 2, 3, 5, 7, 9, 10]],
  ['Mixolydian', [0, 2, 4, 5, 7, 9, 10]],
  ['Mayamalavagowla (Bhairav)', [0, 1, 4, 5, 7, 8, 11]],
  ['Kharaharapriya (Kafi)', [0, 2, 3, 5, 7, 9, 10]],
  ['Shankarabharanam (Bilaval)', [0, 2, 4, 5, 7, 9, 11]],
  ['Kalyani (Yaman)', [0, 2, 4, 6, 7, 9, 11]],
  ['Hanumatodi (Bhairavi)', [0, 1, 3, 5, 7, 8, 10]],
  ['Mohanam (Bhupali)', [0, 2, 4, 7, 9]],
  ['Hamsadhwani', [0, 2, 4, 7, 11]],
];
