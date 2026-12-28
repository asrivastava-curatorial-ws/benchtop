/** Computer voices for the studio: reads the paragraphs of a script with Piper and lays them on the timeline. */

import { resample } from '../../lib/audio/resample';
import { type Clip, clipEnd, frames, newId, newTrack, RATE, type Timeline } from '../../lib/audio/timeline';
import { decodeWav, voiceSpeaks } from '../../lib/dubbing';
import { sayAs } from '../../lib/podcast/manuscript';
import type { Block, Item, VoiceRole, Word } from '../../lib/podcast/model';
import { untranscribed } from '../../lib/podcast/transcript';
import type { Cue } from '../../lib/subtitles';
import { type AiStatus, cancelJob, onJobProgress, runJob } from '../../platform/ai';
import { soundToken } from '../../platform/sounds';
import { itemsOf } from './_ai';
import type { Studio } from './_aps-state';

/** The Piper voice a role speaks with: its own, or the first one here that knows the language. */
export function modelFor(role: VoiceRole | undefined, language: string, status: AiStatus | null): string {
  const all = itemsOf(status, 'voice');
  if (role?.model && all.some((v) => v.id === role.model)) return role.model;
  const code = language.toLowerCase().split('-')[0];
  const fits = all.filter((v) => voiceSpeaks(v.id, code));
  return (fits.find((v) => v.installed) ?? fits[0] ?? all.find((v) => v.installed) ?? all[0])?.id ?? '';
}

const keyOf = (text: string, model: string, role: VoiceRole | undefined): string => {
  let h = 5381;
  for (const c of `${model}|${role?.rate ?? 1}|${role?.speaker ?? 0}|${text}`) h = (Math.imul(h, 33) ^ (c.codePointAt(0) ?? 0)) >>> 0;
  return `say ${h.toString(36)}`;
};

/** Without the quiet that voices leave at both ends. */
export function trimQuiet(x: Float32Array, rate: number, limit = 0.004): Float32Array {
  let a = 0;
  let b = x.length;
  while (a < b && Math.abs(x[a]) < limit) a++;
  while (b > a && Math.abs(x[b - 1]) < limit) b--;
  const edge = Math.round(rate * 0.025);
  return x.slice(Math.max(0, a - edge), Math.min(x.length, b + edge));
}

/** Seconds of quiet after a paragraph. */
const pauseAfter = (b: Block, next: Block | undefined): number => (b.kind === 'heading' ? 1.1 : next?.kind === 'heading' ? 1.4 : 0.65);

export const readable = (blocks: readonly Block[]): Block[] => blocks.filter((b) => b.kind !== 'note' && b.text.trim() !== '');

/** Reads an item aloud: all of it, or only the paragraphs whose text or voice has changed since. */
export async function speakItem(s: Studio, item: Item, status: AiStatus | null, again: boolean): Promise<number> {
  const blocks = readable(item.script);
  if (!blocks.length) throw new Error(`“${item.title}” has no text to read. Write it first, or bring in a manuscript.`);
  const roles = s.project.voices;
  const made = new Map<string, string>();
  const old = new Map<string, Clip[]>();
  for (const k of item.timeline.tracks) if (k.kind === 'voice') for (const c of k.clips) if (c.block) old.set(c.block, [...(old.get(c.block) ?? []), c]);
  let spoken = 0;
  await s.work(`Reading ${item.title} aloud`, async (report, onStop) => {
    let stopped = false;
    onStop(() => {
      stopped = true;
      void cancelJob();
    });
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const role = roles.find((r) => r.id === b.voice) ?? roles[0];
      const model = modelFor(role, s.project.language, status);
      if (!model) throw new Error('No computer voice is here. Download one first.');
      const text = sayAs(b.text, s.project.sayAs);
      const did = keyOf(text, model, role);
      const now = old.get(b.id);
      const same = now?.length === 1 && s.project.sounds[now[0].sound]?.did === did;
      const human = now?.some((c) => s.project.sounds[c.sound]?.how !== 'spoken');
      // Paragraphs read by a person stay as they are.
      if (human || (same && !again)) continue;
      const out = await runJob<{ seconds: number; sampleRate?: number }>({ op: 'speak', model, options: { text, rate: role?.rate ?? 1, speaker: role?.speaker ?? 0, pause: 0.32 } });
      if (stopped) throw new Error('Stopped.');
      const wav = decodeWav(out.bytes);
      const x = resample(trimQuiet(wav.samples, wav.rate), wav.rate, RATE);
      made.set(b.id, await s.keepSound([x], { name: b.text.slice(0, 48), how: 'spoken', did }));
      spoken++;
      report((i + 1) / blocks.length);
    }
  });
  if (!made.size) return 0;
  const order = new Map(item.script.map((b, i) => [b.id, i]));
  s.edit((t) => layBlocks(t, blocks, made, s, order), undefined, item.id);
  return spoken;
}

/** Puts the paragraphs after each other in the order of the script, with their pauses. */
function layBlocks(t: Timeline, blocks: readonly Block[], made: ReadonlyMap<string, string>, s: Studio, order: ReadonlyMap<string, number>): Timeline {
  // Recordings that belong to no paragraph keep their track; the voice gets one of its own beside them.
  let home = t.tracks.find((k) => k.kind === 'voice' && k.clips.every((c) => c.block && order.has(c.block)));
  let tracks = t.tracks;
  if (!home) {
    home = newTrack('voice', 'Computer voice', { preset: 'plain', armed: false });
    tracks = [...tracks, home];
  }
  const groups = new Map<string, Clip[]>();
  for (const c of home.clips) if (c.block) groups.set(c.block, [...(groups.get(c.block) ?? []), c]);
  const clips: Clip[] = [];
  let at = 0;
  blocks.forEach((b, i) => {
    const fresh = made.get(b.id);
    const kept = groups.get(b.id);
    if (fresh) {
      const info = s.project.sounds[fresh];
      clips.push({ id: newId(), sound: fresh, at, from: 0, length: info.frames, gain: s.levelGain(fresh), fadeIn: 0, fadeOut: 0, block: b.id });
      at += info.frames;
    } else if (kept?.length) {
      const first = Math.min(...kept.map((c) => c.at));
      for (const c of kept) clips.push({ ...c, at: at + c.at - first });
      at += Math.max(...kept.map(clipEnd)) - first;
    } else return;
    at += frames(pauseAfter(b, blocks[i + 1]));
  });
  const id = home.id;
  return { ...t, tracks: tracks.map((k) => (k.id === id ? { ...k, clips } : k)) };
}

/* ------------------------------------------------------------- what was said -- */

interface Heard {
  spoken: string;
  segments: { words?: [string, number, number, number][] }[];
}

/** Writes down every word of the voices of an item, with its time. Each recording is heard once. */
export async function transcribeItem(s: Studio, item: Item, model: string, language: string): Promise<number> {
  const list = untranscribed(item.timeline, s.project.transcripts);
  await s.work(`Listening to ${item.title}`, async (report, onStop) => {
    let stopped = false;
    onStop(() => {
      stopped = true;
      void cancelJob();
    });
    let n = 0;
    const off = await onJobProgress((p) => report((n + p.value) / list.length));
    try {
      for (const sound of list) {
        const file = await soundToken(s.project.id, sound);
        const out = await runJob<Heard>({ op: 'transcribe', model, file: file.token, name: file.name, options: { language, words: true } });
        if (stopped) throw new Error('Stopped.');
        const words: Word[] = out.header.segments.flatMap((g) => (g.words ?? []).map(([text, a, b, sure]): Word => [text, Math.round(a * RATE), Math.round(b * RATE), sure]));
        await s.keepWords(sound, { language: out.header.spoken, words });
        n++;
      }
    } finally {
      off();
    }
  });
  return list.length;
}

/** Subtitles made elsewhere, as the words of the recordings under them. */
export async function wordsFromCues(s: Studio, item: Item, cues: readonly Cue[]): Promise<number> {
  const found = new Map<string, Word[]>();
  let count = 0;
  for (const cue of cues) {
    const words = cue.text
      .replace(/<[^>]+>/g, '')
      .split(/\s+/)
      .filter(Boolean);
    const letters = words.reduce((n, w) => n + w.length + 1, 0);
    let at = (cue.start / 1000) * RATE;
    const each = ((cue.end - cue.start) / 1000) * RATE;
    for (const w of words) {
      const to = at + (each * (w.length + 1)) / letters;
      const mid = (at + to) / 2;
      for (const k of item.timeline.tracks) {
        if (k.kind !== 'voice') continue;
        const c = k.clips.find((q) => mid >= q.at && mid < clipEnd(q));
        if (!c) continue;
        const shift = c.from - c.at;
        found.set(c.sound, [...(found.get(c.sound) ?? []), [w, Math.round(at + shift), Math.round(to + shift), 1]]);
        count++;
        break;
      }
      at = to;
    }
  }
  for (const [sound, words] of found) await s.keepWords(sound, { language: s.project.language, words: words.sort((a, b) => a[1] - b[1]) });
  return count;
}
