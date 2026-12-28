/** The words of a timeline: found through the clips, so that every cut and move keeps the text with the sound. */
import { frames, RATE, type Timeline } from '../audio/timeline';
import type { Transcript, Word } from './model';

export interface LineWord {
  text: string;
  /** Frames on the timeline. */
  from: number;
  to: number;
  sure: number;
  track: string;
  speaker: string;
  clip: string;
  sound: string;
  /** Which word of the sound's transcript. */
  index: number;
}

/** Every word heard on the voice tracks, in order. A word belongs to a clip when its middle does. */
export function timelineWords(t: Timeline, transcripts: Readonly<Record<string, Transcript>>, only?: string): LineWord[] {
  const out: LineWord[] = [];
  for (const k of t.tracks) {
    if (k.kind !== 'voice' || k.mute || (only && k.id !== only)) continue;
    for (const c of k.clips) {
      const list = transcripts[c.sound]?.words;
      if (!list) continue;
      const end = c.from + c.length;
      for (let i = firstAfter(list, c.from); i < list.length; i++) {
        const [text, a, b, sure] = list[i];
        const mid = (a + b) / 2;
        if (mid >= end) break;
        if (mid < c.from) continue;
        out.push({ text, from: c.at + Math.max(a, c.from) - c.from, to: c.at + Math.min(b, end) - c.from, sure, track: k.id, speaker: k.name, clip: c.id, sound: c.sound, index: i });
      }
    }
  }
  return out.sort((x, y) => x.from - y.from);
}
function firstAfter(list: readonly Word[], frame: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid][2] < frame) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The sounds on voice tracks that nobody has transcribed yet. */
export const untranscribed = (t: Timeline, transcripts: Readonly<Record<string, Transcript>>): string[] =>
  [...new Set(t.tracks.filter((k) => k.kind === 'voice').flatMap((k) => k.clips.map((c) => c.sound)))].filter((s) => !transcripts[s]);

export interface Paragraph {
  speaker: string;
  track: string;
  from: number;
  to: number;
  words: LineWord[];
}

/** Words into paragraphs: a new one when somebody else speaks, after a long pause, or when it gets long and a sentence ends. */
export function paragraphs(list: readonly LineWord[], pause = frames(1.5), longest = 90): Paragraph[] {
  const out: Paragraph[] = [];
  for (const w of list) {
    const last = out[out.length - 1];
    const before = last?.words[last.words.length - 1];
    const ends = before && /[.!?…।॥]["'”’)]*$/.test(before.text);
    if (last && before && last.track === w.track && w.from - last.to < pause && !(ends && last.words.length >= longest)) {
      last.words.push(w);
      last.to = Math.max(last.to, w.to);
    } else out.push({ speaker: w.speaker, track: w.track, from: w.from, to: w.to, words: [w] });
  }
  return out;
}

const bare = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{M}\p{N} ]/gu, '');

/** Words that are only hesitation, from a list like "um, uh, you know". Gives runs of word numbers. */
export function findFillers(list: readonly LineWord[], fillers: string): [number, number][] {
  const wanted = fillers
    .split(/[,\n;]+/)
    .map((f) => bare(f).trim().split(/\s+/))
    .filter((f) => f[0]);
  const out: [number, number][] = [];
  for (let i = 0; i < list.length; i++) {
    const hit = wanted.filter((f) => f.every((w, k) => list[i + k]?.track === list[i].track && bare(list[i + k].text) === w)).sort((a, b) => b.length - a.length)[0];
    if (!hit) continue;
    out.push([i, i + hit.length]);
    i += hit.length - 1;
  }
  return out;
}

/** A word said twice in a row ("the the"), as word numbers of the first. */
export function findStumbles(list: readonly LineWord[]): [number, number][] {
  const out: [number, number][] = [];
  const allowed = new Set(['that', 'had', 'very', 'bye', 'no', 'yes', 'so', 'ha', 'many', 'long', 'far']);
  for (let i = 0; i + 1 < list.length; i++) {
    const a = bare(list[i].text);
    if (a && a === bare(list[i + 1].text) && list[i].track === list[i + 1].track && list[i + 1].from - list[i].to < frames(1) && !allowed.has(a) && !/[.!?,]$/.test(list[i].text)) out.push([i, i + 1]);
  }
  return out;
}

/** The stretch of the timeline to take out with words `a` to `b` (not including `b`), so that one natural pause stays. */
export function cutFor(list: readonly LineWord[], a: number, b: number): { from: number; to: number } {
  const first = list[a];
  const last = list[b - 1];
  const start = list[a - 1]?.to ?? 0;
  const end = list[b]?.from ?? last.to + frames(0.06);
  const before = Math.max(0, first.from - start);
  const after = Math.max(0, end - last.to);
  const pause = Math.min(frames(0.35), Math.max(before, after));
  let left = Math.min(before, pause / 2);
  const right = Math.min(after, pause - left);
  left = Math.min(before, pause - right);
  return { from: Math.round(Math.min(first.from, start + left)), to: Math.round(Math.max(last.to, end - right)) };
}

/* ------------------------------------------------------------------ formats -- */

const stamp = (frame: number, comma: boolean): string => {
  const ms = Math.max(0, Math.round((frame / RATE) * 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(ms / 3600000))}:${two(Math.floor(ms / 60000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${comma ? ',' : '.'}${String(ms % 1000).padStart(3, '0')}`;
};

export interface Caption {
  from: number;
  to: number;
  speaker: string;
  text: string;
}

const SENTENCE = /[.!?…।]["'”’)]*$/;
const JOINS = /^(?:and|but|or|nor|so|because|that|which|who|when|while|where|if|as|than|to|with)$/i;
const sizeOf = (list: readonly LineWord[]): number => list.reduce((n, w) => n + w.text.length + 1, -1);
const longOf = (list: readonly LineWord[]): number => list[list.length - 1].to - list[0].from;

/** Shares a long sentence out evenly, breaking at its commas where that is not far from even. */
function shareOut(run: LineWord[], most: number): LineWord[][] {
  const parts = Math.max(Math.ceil(sizeOf(run) / most), Math.ceil(longOf(run) / frames(6.5)));
  if (parts < 2 || run.length < 2) return [run];
  const total = sizeOf(run);
  const target = Math.floor(parts / 2) / parts;
  let best = 1;
  let least = Number.POSITIVE_INFINITY;
  let size = 0;
  for (let i = 1; i < run.length; i++) {
    size += run[i - 1].text.length + 1;
    const cost = Math.abs(size / total - target) + (/[,;:—–]$/.test(run[i - 1].text) ? 0 : JOINS.test(run[i].text) ? 0.08 : 0.25);
    if (cost < least) {
      least = cost;
      best = i;
    }
  }
  return [...shareOut(run.slice(0, best), most), ...shareOut(run.slice(best), most)];
}

/** Words into captions of at most two short lines, broken where a sentence, a clause or a breath ends. */
export function captions(list: readonly LineWord[], most = 74): Caption[] {
  const runs: LineWord[][] = [];
  for (const w of list) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    if (!last || w.track !== last.track || w.from - last.to > frames(0.8) || SENTENCE.test(last.text)) runs.push([w]);
    else run.push(w);
  }
  const cut: LineWord[][] = [];
  for (const run of runs) {
    const before = cut[cut.length - 1];
    const last = before?.[before.length - 1];
    // Short sentences share a caption with the one beside them.
    const near = last && last.track === run[0].track && run[0].from - last.to <= frames(0.8);
    if (near && Math.min(sizeOf(before), sizeOf(run)) <= most * 0.35 && sizeOf(before) + 1 + sizeOf(run) <= most && run[run.length - 1].to - before[0].from <= frames(6)) before.push(...run);
    else cut.push(...shareOut(run, most));
  }
  const out = cut.map((c): Caption => ({ from: c[0].from, to: Math.max(c[c.length - 1].to, c[0].from + frames(0.7)), speaker: c[0].speaker, text: c.map((w) => w.text).join(' ') }));
  for (let i = 0; i + 1 < out.length; i++) if (out[i].to > out[i + 1].from) out[i].to = Math.max(out[i].from + 1, out[i + 1].from);
  return out;
}

const twoLines = (text: string): string => {
  if (text.length <= 38) return text;
  const mid = text.length / 2;
  let best = -1;
  for (let i = text.indexOf(' '); i >= 0; i = text.indexOf(' ', i + 1)) if (best < 0 || Math.abs(i - mid) < Math.abs(best - mid)) best = i;
  return best < 0 ? text : `${text.slice(0, best)}\n${text.slice(best + 1)}`;
};
const many = (list: readonly Caption[]) => new Set(list.map((c) => c.speaker)).size > 1;
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const toSrt = (list: readonly Caption[]): string =>
  `${list.map((c, i) => `${i + 1}\n${stamp(c.from, true)} --> ${stamp(c.to, true)}\n${many(list) && c.speaker !== list[i - 1]?.speaker ? `${c.speaker}: ` : ''}${twoLines(c.text)}`).join('\n\n')}\n`;
export const toVtt = (list: readonly Caption[]): string =>
  `WEBVTT\n\n${list.map((c) => `${stamp(c.from, false)} --> ${stamp(c.to, false)}\n${many(list) ? `<v ${esc(c.speaker).replace(/\s+/g, ' ')}>` : ''}${esc(twoLines(c.text))}`).join('\n\n')}\n`;
/** The JSON transcript of the podcast namespace, version 1.0.0. */
export const toTranscriptJson = (list: readonly Caption[]): string =>
  JSON.stringify(
    {
      version: '1.0.0',
      segments: list.map((c) => ({
        ...(many(list) ? { speaker: c.speaker } : {}),
        startTime: Math.round((c.from / RATE) * 1000) / 1000,
        endTime: Math.round((c.to / RATE) * 1000) / 1000,
        body: c.text,
      })),
    },
    null,
    1,
  );

const clock = (frame: number): string => {
  const s = Math.floor(frame / RATE);
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${h ? String(Math.floor(s / 60) % 60).padStart(2, '0') : Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const toText = (list: readonly LineWord[], times = true): string => {
  const parts = paragraphs(list);
  const several = new Set(parts.map((p) => p.speaker)).size > 1;
  return `${parts.map((p) => `${times ? `[${clock(p.from)}] ` : ''}${several ? `${p.speaker}: ` : ''}${p.words.map((w) => w.text).join(' ')}`).join('\n\n')}\n`;
};
export { clock };
