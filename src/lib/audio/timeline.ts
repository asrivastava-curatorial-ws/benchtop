/**
 * A timeline of clips on tracks, and the edits made to it. Nothing here touches the recordings: a clip
 * says which part of which sound plays where, so every cut can be undone. Times are whole frames.
 */
import { PLAIN, type VoiceChain } from './dsp';
import { type Peaks, soundingParts } from './peaks';

/** Every sound is kept at this rate; other rates are converted as they come in. */
export const RATE = 44100;

export interface Clip {
  id: string;
  sound: string;
  /** Start on the timeline. */
  at: number;
  /** Start inside the sound. */
  from: number;
  length: number;
  /** dB. */
  gain: number;
  fadeIn: number;
  fadeOut: number;
  name?: string;
  /** The paragraph of the script it reads. */
  block?: string;
}

export type TrackKind = 'voice' | 'music' | 'effects';

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  clips: Clip[];
  gain: number;
  /** -1 left to 1 right. */
  pan: number;
  mute: boolean;
  solo: boolean;
  preset: string;
  chain: VoiceChain;
  /** The room's noise print, and a match curve, from dsp.ts. */
  profile: number[] | null;
  match: number[] | null;
  /** Volume over time, in dB. */
  volume: { at: number; db: number }[];
  /** How far music goes down under speech, in dB; 0 leaves it. */
  duck: number;
  /** Which microphone records onto it. */
  input: { device: string; label: string; channel: number } | null;
  armed: boolean;
}

export interface Marker {
  id: string;
  at: number;
  title: string;
  /** Chapters go into the finished file; notes are for you. */
  kind: 'chapter' | 'note';
  url?: string;
}

export interface Timeline {
  tracks: Track[];
  markers: Marker[];
}

export const newId = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);

export const newTrack = (kind: TrackKind, name: string, more: Partial<Track> = {}): Track => ({
  id: newId(),
  name,
  kind,
  clips: [],
  gain: 0,
  pan: 0,
  mute: false,
  solo: false,
  preset: 'plain',
  chain: PLAIN,
  profile: null,
  match: null,
  volume: [],
  duck: kind === 'music' ? 14 : 0,
  input: null,
  armed: kind === 'voice',
  ...more,
});

export const clipEnd = (c: Clip): number => c.at + c.length;
export const trackEnd = (t: Track): number => t.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
export const duration = (t: Timeline): number => t.tracks.reduce((m, k) => Math.max(m, trackEnd(k)), 0);
export const seconds = (frames: number): number => frames / RATE;
export const frames = (s: number): number => Math.round(s * RATE);

const sorted = (clips: Clip[]): Clip[] => [...clips].sort((a, b) => a.at - b.at || a.length - b.length);
const mapTracks = (t: Timeline, f: (k: Track) => Track, only?: ReadonlySet<string>): Timeline => ({ ...t, tracks: t.tracks.map((k) => (only && !only.has(k.id) ? k : f(k))) });

/** The part of a clip from `a` to `b` on the timeline, or null when nothing is left. */
function slice(c: Clip, a: number, b: number, fresh: boolean): Clip | null {
  const from = Math.max(a, c.at);
  const to = Math.min(b, clipEnd(c));
  if (to <= from) return null;
  return {
    ...c,
    id: fresh ? newId() : c.id,
    at: from,
    from: c.from + (from - c.at),
    length: to - from,
    fadeIn: from === c.at ? Math.min(c.fadeIn, to - from) : 0,
    fadeOut: to === clipEnd(c) ? Math.min(c.fadeOut, to - from) : 0,
  };
}

export function splitAt(t: Timeline, at: number, only?: ReadonlySet<string>): Timeline {
  return mapTracks(
    t,
    (k) => ({
      ...k,
      clips: k.clips.flatMap((c) => (at > c.at && at < clipEnd(c) ? [slice(c, c.at, at, false) as Clip, slice(c, at, clipEnd(c), true) as Clip] : [c])),
    }),
    only,
  );
}

const shift = (points: { at: number; db: number }[], from: number, by: number) => points.map((p) => (p.at >= from ? { ...p, at: p.at + by } : p));

/**
 * Takes out everything between two moments; with `ripple` what follows moves up, on every track.
 * Music under speech is not cut with it: it plays on, and ends that much earlier.
 */
export function removeRange(t: Timeline, from: number, to: number, ripple: boolean, only?: ReadonlySet<string>, whole = false): Timeline {
  if (to <= from) return t;
  const by = to - from;
  const speech = whole || (ripple && t.tracks.some((k) => k.kind === 'voice' && k.clips.some((c) => c.at < to && clipEnd(c) > from)));
  const moved = (at: number) => (at <= from ? at : at < to ? from : at - by);
  const cut = mapTracks(
    t,
    (k) => {
      if (speech && k.kind !== 'voice')
        return {
          ...k,
          clips: k.clips.flatMap((c) => {
            const at = moved(c.at);
            const length = moved(clipEnd(c)) - at;
            return length > 0 ? [{ ...c, at, length, fadeIn: Math.min(c.fadeIn, length), fadeOut: Math.min(c.fadeOut, length) }] : [];
          }),
          volume: k.volume.map((p) => ({ ...p, at: moved(p.at) })),
        };
      return {
        ...k,
        clips: k.clips.flatMap((c) => {
          const left = slice(c, c.at, from, false);
          const right = slice(c, to, clipEnd(c), !!left);
          if (c.at >= to) return [ripple ? { ...c, at: c.at - by } : c];
          return [left, right && ripple ? { ...right, at: right.at - by } : right].filter((x): x is Clip => !!x);
        }),
        volume: ripple ? k.volume.filter((p) => p.at < from || p.at >= to).map((p) => (p.at >= to ? { ...p, at: p.at - by } : p)) : k.volume,
      };
    },
    ripple ? undefined : only,
  );
  if (!ripple) return cut;
  return { ...cut, markers: cut.markers.filter((m) => m.at < from || m.at >= to).map((m) => (m.at >= to ? { ...m, at: m.at - by } : m)) };
}

/** Opens a gap: everything from `at` on moves later. With `whole`, music that plays across that moment plays on. */
export function insertTime(t: Timeline, at: number, by: number, whole = false): Timeline {
  if (by <= 0) return t;
  const split = splitAt(t, at, whole ? new Set(t.tracks.filter((k) => k.kind === 'voice').map((k) => k.id)) : undefined);
  return {
    tracks: split.tracks.map((k) => ({ ...k, clips: k.clips.map((c) => (c.at >= at ? { ...c, at: c.at + by } : c)), volume: shift(k.volume, at, by) })),
    markers: split.markers.map((m) => (m.at >= at ? { ...m, at: m.at + by } : m)),
  };
}

export const updateTrack = (t: Timeline, id: string, change: Partial<Track> | ((k: Track) => Track)): Timeline =>
  mapTracks(t, (k) => (typeof change === 'function' ? change(k) : { ...k, ...change }), new Set([id]));

export const updateClip = (t: Timeline, id: string, change: Partial<Clip>): Timeline =>
  mapTracks(t, (k) => (k.clips.some((c) => c.id === id) ? { ...k, clips: sorted(k.clips.map((c) => (c.id === id ? { ...c, ...change } : c))) } : k));

export function findClip(t: Timeline, id: string): { clip: Clip; track: Track } | null {
  for (const track of t.tracks) for (const clip of track.clips) if (clip.id === id) return { clip, track };
  return null;
}

export function removeClips(t: Timeline, ids: ReadonlySet<string>): Timeline {
  return mapTracks(t, (k) => (k.clips.some((c) => ids.has(c.id)) ? { ...k, clips: k.clips.filter((c) => !ids.has(c.id)) } : k));
}

/** Puts a clip on a track; with `over`, whatever was in its place is cut away. */
export function addClip(t: Timeline, track: string, clip: Clip, over = false): Timeline {
  const base = over ? removeRange(t, clip.at, clipEnd(clip), false, new Set([track])) : t;
  return updateTrack(base, track, (k) => ({ ...k, clips: sorted([...k.clips, clip]) }));
}

/** Moves clips by the same time, and to another track when `track` is given. */
export function moveClips(t: Timeline, ids: ReadonlySet<string>, by: number, track?: string): Timeline {
  const picked = t.tracks.flatMap((k) => k.clips.filter((c) => ids.has(c.id)).map((c) => ({ c, home: k.id })));
  if (!picked.length) return t;
  const step = Math.max(by, -Math.min(...picked.map((p) => p.c.at)));
  const rest = removeClips(t, ids);
  return {
    ...rest,
    tracks: rest.tracks.map((k) => {
      const here = picked.filter((p) => (track ?? p.home) === k.id).map((p) => ({ ...p.c, at: p.c.at + step }));
      return here.length ? { ...k, clips: sorted([...k.clips, ...here]) } : k;
    }),
  };
}

/** Drags one end of a clip; it can grow back as far as its sound goes. */
export function trimClip(t: Timeline, id: string, edge: 'start' | 'end', to: number, soundFrames: number): Timeline {
  const found = findClip(t, id);
  if (!found) return t;
  const { clip: c } = found;
  if (edge === 'start') {
    const at = Math.max(c.at - c.from, 0, Math.min(to, clipEnd(c) - 64));
    return updateClip(t, id, { at, from: c.from + (at - c.at), length: clipEnd(c) - at, fadeIn: Math.min(c.fadeIn, clipEnd(c) - at) });
  }
  const end = Math.max(c.at + 64, Math.min(to, c.at + soundFrames - c.from));
  return updateClip(t, id, { length: end - c.at, fadeOut: Math.min(c.fadeOut, end - c.at) });
}

/**
 * Puts a new take in place of the stretch from `from` to `to` on its track; everything after it, on every
 * track, moves so that it follows the take as it followed the old stretch.
 */
export function replaceRange(t: Timeline, track: string, from: number, to: number, clip: Clip): Timeline {
  const cut = removeRange(t, from, to, false, new Set([track]));
  const longer = clip.length - (to - from);
  const open = longer > 0 ? insertTime(cut, to, longer, true) : removeRange(cut, to + longer, to, true, undefined, true);
  return addClip(open, track, { ...clip, at: from });
}

/* ----------------------------------------------------------- fades between clips -- */

/** So short that nobody hears it, long enough that a cut does not click. */
const EDGE = 132;

/** Fades as they play: overlapping clips cross-fade, and cuts get a tiny fade unless the sound runs on across them. */
export function playedFades(clips: readonly Clip[]): { clip: Clip; fadeIn: number; fadeOut: number }[] {
  const list = sorted([...clips]);
  const out = list.map((clip) => ({ clip, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut }));
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const next = list[i + 1];
    if (next && next.at < clipEnd(c)) {
      const overlap = Math.min(clipEnd(c) - next.at, next.length);
      out[i].fadeOut = Math.max(out[i].fadeOut, Math.min(clipEnd(c) - next.at, c.length));
      out[i + 1].fadeIn = Math.max(out[i + 1].fadeIn, overlap);
    }
    const runsOn = next && next.at === clipEnd(c) && next.sound === c.sound && next.from === c.from + c.length && next.gain === c.gain;
    if (!runsOn) {
      out[i].fadeOut = Math.max(out[i].fadeOut, Math.min(EDGE, c.length >> 1));
      if (next) out[i + 1].fadeIn = Math.max(out[i + 1].fadeIn, Math.min(EDGE, next.length >> 1));
    }
    if (i === 0) out[i].fadeIn = Math.max(out[i].fadeIn, Math.min(EDGE, c.length >> 1));
  }
  return out;
}

/* ------------------------------------------------------------- pauses and ducking -- */

export type PeaksOf = (sound: string) => Peaks | undefined;

/** Stretches of the timeline where any of the voice tracks speaks. `db` is the level that counts as speech. */
export function speechParts(t: Timeline, peaksOf: PeaksOf, db: number, join: number, least = frames(0.05)): { from: number; to: number }[] {
  const all: { from: number; to: number }[] = [];
  for (const k of t.tracks) {
    if (k.kind !== 'voice' || k.mute) continue;
    for (const c of k.clips) {
      const p = peaksOf(c.sound);
      if (!p) {
        all.push({ from: c.at, to: clipEnd(c) });
        continue;
      }
      for (const s of soundingParts(p, c.from, c.from + c.length, db - c.gain, 0, least)) all.push({ from: c.at + s.from - c.from, to: c.at + s.to - c.from });
    }
  }
  all.sort((a, b) => a.from - b.from);
  const out: { from: number; to: number }[] = [];
  for (const s of all) {
    const last = out[out.length - 1];
    if (last && s.from - last.to <= join) last.to = Math.max(last.to, s.to);
    else out.push({ ...s });
  }
  return out;
}

/** Pauses clearly longer than `longest`: the part of each to cut so that `longest` is left. */
export function longPauses(t: Timeline, peaksOf: PeaksOf, db: number, longest: number): { from: number; to: number }[] {
  const parts = speechParts(t, peaksOf, db, 0);
  const out: { from: number; to: number }[] = [];
  for (let i = 1; i < parts.length; i++) {
    const a = parts[i - 1].to;
    const b = parts[i].from;
    if (b - a < longest + frames(0.25)) continue;
    const half = Math.floor(longest / 2);
    out.push({ from: a + half, to: b - (longest - half) });
  }
  return out;
}

/** Cuts many stretches at once, last first so that the others keep their places. */
export const removeRanges = (t: Timeline, ranges: readonly { from: number; to: number }[]): Timeline =>
  [...ranges].sort((a, b) => b.from - a.from).reduce((x, r) => removeRange(x, r.from, r.to, true), t);

/** The volume curve that takes music down while somebody speaks, as points in dB. */
export function duckCurve(t: Timeline, track: Track, peaksOf: PeaksOf): { at: number; db: number }[] {
  if (!track.duck) return [];
  const down = -Math.abs(track.duck);
  const attack = frames(0.35);
  const release = frames(0.9);
  // Pauses shorter than 1.6 s are bridged, which leaves room for one curve to end before the next begins.
  return speechParts(t, peaksOf, -42, frames(1.6), frames(0.12)).flatMap((s) => [
    { at: Math.max(0, s.from - attack), db: s.from > attack ? 0 : down },
    { at: s.from, db: down },
    { at: s.to, db: down },
    { at: s.to + release, db: 0 },
  ]);
}

/** The value of a volume curve at a moment, in dB. */
export function curveAt(points: readonly { at: number; db: number }[], at: number): number {
  if (!points.length) return 0;
  if (at <= points[0].at) return points[0].db;
  let lo = 0;
  let hi = points.length - 1;
  if (at >= points[hi].at) return points[hi].db;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].at <= at) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  return b.at === a.at ? b.db : a.db + ((b.db - a.db) * (at - a.at)) / (b.at - a.at);
}

/** Every sound a timeline uses. */
export const soundsOf = (t: Timeline): Set<string> => new Set(t.tracks.flatMap((k) => k.clips.map((c) => c.sound)));
