/** Writes the finished film: its sound first, then every frame, in the order they come. */
import { writeId3 } from '../../lib/audio/id3';
import { wavHeader } from '../../lib/audio/wav';
import { RATE } from '../../lib/audio-studio/model';
import { startMix } from '../../lib/audio-studio/render';
import { fpsOf, lengthOf, newId } from '../../lib/video-studio/model';
import type { Scene } from '../../lib/video-studio/scene';
import { isDesktop, saveFile } from '../../platform';
import { beginFilm, type ExportJob, endFilm, filmFrames, stopFilm } from '../../platform/film';
import { pickOut, writeOut } from '../../platform/sounds';
import { levelled, safe } from './_as-export';
import type { Desk } from './_vd-state';

export interface FilmChoice {
  format: string;
  /** Height in pixels; 0 keeps the size of the film. */
  height: number;
  quality: number;
  /** MB the file may have; 0 leaves it to the quality. */
  size: number;
  encoder: string;
  part: 'all' | 'range';
  /** LUFS; 0 as it is. */
  loudness: number;
  soundRate: number;
  alpha: boolean;
  sound: boolean;
}
export const FORMATS: readonly { id: string; name: string; end: string; what: string; alpha?: boolean; still?: boolean }[] = [
  { id: 'h264', name: 'MP4, H.264', end: 'mp4', what: 'Plays everywhere: phones, WhatsApp, YouTube, televisions, players in a gallery.' },
  { id: 'h265', name: 'MP4, H.265', end: 'mp4', what: 'Half the size for the same picture; needs a device of the last years.' },
  { id: 'av1', name: 'MP4, AV1', end: 'mp4', what: 'The smallest files; new browsers and televisions. Takes long to write.' },
  { id: 'vp9', name: 'WebM, VP9', end: 'webm', what: 'For web pages; can keep empty places empty.', alpha: true },
  { id: 'prores', name: 'MOV, ProRes', end: 'mov', what: 'Large, for going on in another program; can keep empty places empty.', alpha: true },
  { id: 'dnxhr', name: 'MOV, DNxHR', end: 'mov', what: 'Large, for going on in another program.' },
  { id: 'gif', name: 'GIF', end: 'gif', what: 'Short loops without sound.', still: true },
  { id: 'webp', name: 'Animated WebP', end: 'webp', what: 'Short loops without sound, much smaller than GIF.', still: true },
  { id: 'png', name: 'PNG pictures', end: '', what: 'Every frame as a file, in a folder.', alpha: true, still: true },
  { id: 'mp3', name: 'Sound only, MP3', end: 'mp3', what: 'What is heard, without the picture.' },
  { id: 'wav', name: 'Sound only, WAV', end: 'wav', what: 'What is heard, without the picture and without loss.' },
];
export const PRESETS: readonly { name: string; choice: Partial<FilmChoice> }[] = [
  { name: 'For everything', choice: { format: 'h264', height: 0, quality: 2, size: 0, loudness: 0 } },
  { name: 'YouTube', choice: { format: 'h264', height: 0, quality: 3, size: 0, loudness: -14, soundRate: 320 } },
  { name: 'Reels, Shorts, Status', choice: { format: 'h264', height: 0, quality: 2, size: 0, loudness: -14 } },
  { name: 'WhatsApp, under 16 MB', choice: { format: 'h264', height: 720, quality: 1, size: 15, loudness: -16, soundRate: 128 } },
  { name: 'A player in the gallery', choice: { format: 'h264', height: 0, quality: 3, size: 0, loudness: -18 } },
  { name: 'To go on elsewhere', choice: { format: 'prores', height: 0, quality: 3, size: 0, loudness: 0 } },
];

export function sizeOf(desk: Desk, height: number): [number, number] {
  const p = desk.project;
  if (!height) return [p.width, p.height];
  // The shorter side counts: 720 is 1280 × 720 and, upright, 720 × 1280.
  const s = Math.min(1, height / Math.min(p.width, p.height));
  const even = (n: number) => Math.max(2, Math.round((n * s) / 2) * 2);
  return [even(p.width), even(p.height)];
}
export const partOfFilm = (desk: Desk, part: FilmChoice['part']): { from: number; to: number } => (part === 'range' && desk.range ? desk.range : { from: 0, to: lengthOf(desk.project) });

/** Resolves with the place and the size of what was made, or null when no place was chosen. */
export async function exportFilm(desk: Desk, c: FilmChoice): Promise<{ place: string; size: number } | null> {
  const p = desk.project;
  const { from, to } = partOfFilm(desk, c.part);
  const frames = to - from;
  if (frames < 1) throw new Error('There is nothing on the time line yet.');
  const f = FORMATS.find((x) => x.id === c.format) ?? FORMATS[0];
  const title = safe(p.tags.title || p.name);
  const fps = fpsOf(p);
  const seconds = frames / fps;
  const at = (frame: number) => Math.round((frame / fps) * RATE);
  const audio = desk.audio;
  const has = audio.tracks.some((t) => t.kind !== 'bus' && t.clips.length);
  const mix = (project: typeof audio, args: Partial<Parameters<typeof startMix>[1]>, piece: Parameters<typeof startMix>[2], text: string) =>
    desk.work(text, async (report, onStop) => {
      const run = startMix(desk.store, { project, from: at(from), to: at(to), options: {}, sounds: desk.sounds, as: 'sound', bitrate: 0, gain: 0, ...args }, piece, report);
      onStop(run.stop);
      return run.result;
    });

  if (f.id === 'mp3' || f.id === 'wav') {
    if (!has) throw new Error('There is no sound on the time line.');
    const out = isDesktop ? await pickOut(`${title}.${f.end}`, true) : null;
    if (isDesktop && !out) return null;
    const parts: Uint8Array[] = [];
    let size = 0;
    let first = true;
    const put = async (b: Uint8Array) => {
      size += b.length;
      if (out) await writeOut(out.token, '', b, !first);
      else parts.push(b);
      first = false;
    };
    const project = c.loudness ? await levelled(audio, c.loudness, (q) => mix(q, {}, () => {}, 'Measuring the sound')) : audio;
    await put(f.id === 'mp3' ? writeId3({ title: p.tags.title || p.name, artist: p.tags.artist || undefined }) : wavHeader({ rate: RATE, channels: 2, bits: 24, frames: at(to) - at(from) }));
    await mix(project, { as: f.id === 'mp3' ? 'mp3' : 'pcm24', bitrate: c.soundRate }, async (q) => q.bytes && put(q.bytes), 'Writing the sound');
    if (out) return { place: out.path, size };
    const s = await saveFile(`${title}.${f.end}`, new Blob(parts as BlobPart[], { type: f.id === 'mp3' ? 'audio/mpeg' : 'audio/wav' }), '');
    return s.saved ? { place: s.location, size } : null;
  }

  if (!isDesktop) throw new Error('Films are written by the desktop app. The sound alone can be saved here.');
  const out = await pickOut(f.end ? `${title}.${f.end}` : title, f.end !== '');
  if (!out) return null;
  const [width, height] = sizeOf(desk, c.height);
  const sounding = c.sound && has && !f.still;
  const sound = `s-out-${newId()}`;
  try {
    if (sounding) {
      const project = c.loudness ? await levelled(audio, c.loudness, (q) => mix(q, {}, () => {}, 'Measuring the sound')) : audio;
      await desk.store.create(sound, 2, 24);
      await mix(project, {}, async (q) => q.sound && desk.store.append(sound, q.sound), 'Mixing the sound');
      await desk.store.finish(sound);
    }
    // What the sound takes is taken from the size that was asked for; a little stays for the box around it.
    const kbit = c.size ? Math.max(80, Math.floor((c.size * 8000 * 0.96) / seconds - (sounding ? c.soundRate : 0))) : 0;
    const chapters = p.marks.filter((m) => m.at >= from && m.at < to);
    const job: ExportJob = {
      width,
      height,
      rate: p.rate,
      frames,
      format: f.id,
      quality: c.quality,
      bitrate: kbit,
      encoder: c.encoder,
      alpha: c.alpha && !!f.alpha,
      soundRate: c.soundRate,
      tags: (
        [
          ['title', p.tags.title || p.name],
          ['artist', p.tags.artist],
          ['comment', p.tags.comment],
        ] as const
      ).filter(([, v]) => v),
      chapters:
        chapters.length > 1 && !f.still
          ? chapters.map((m, i) => ({ start: Math.round(((m.at - from) / fps) * 1000), end: Math.round((((chapters[i + 1]?.at ?? to) - from) / fps) * 1000), title: m.name }))
          : [],
    };
    const size = await desk.work(`Writing ${title}`, async (report, onStop) => {
      let stopped = false;
      const id = await beginFilm(job, out.token, sounding ? [`video-${p.id}`, sound] : null);
      onStop(() => {
        stopped = true;
        void stopFilm(id);
      });
      const begun = performance.now();
      try {
        for (let n = 0; n < frames; n += 8) {
          const scenes: Scene[] = [];
          for (let k = n; k < Math.min(frames, n + 8); k++) scenes.push(desk.sceneAt(from + k, width, height, job.alpha));
          // Titles and tables that these frames speak of have to be there first.
          await desk.shelf.ready();
          if (stopped) throw new Error('Stopped.');
          await filmFrames(id, n, scenes);
          report((n + scenes.length) / frames);
          pace = ((n + scenes.length) * 1000) / (performance.now() - begun);
        }
        return await endFilm(id);
      } catch (e) {
        void stopFilm(id);
        throw stopped ? new Error('Stopped.') : e;
      }
    });
    return { place: out.path, size };
  } finally {
    pace = 0;
    if (sounding) await desk.store.remove([sound]).catch(() => {});
  }
}
/** Frames a second that are written now. */
export let pace = 0;
