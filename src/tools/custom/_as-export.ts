/** Writes the finished files: the whole project, a stretch of it, every track or every mark, in the formats people ask for. */
import { writeId3 } from '../../lib/audio/id3';
import { wavHeader, wavMarkers } from '../../lib/audio/wav';
import { fxDefaults } from '../../lib/audio-studio/fx';
import { lengthOf, newId, type Project, RATE } from '../../lib/audio-studio/model';
import { startMix } from '../../lib/audio-studio/render';
import type { MixArgs, MixResult } from '../../lib/audio-studio/render.worker';
import { ZipWriter } from '../../lib/podcast/zip';
import { isDesktop, saveFile } from '../../platform';
import { cancelSound, encodeOut, pickOut, writeOut } from '../../platform/sounds';
import type { Desk } from './_as-state';

export type Format = 'wav16' | 'wav24' | 'wav32' | 'mp3' | 'flac' | 'ogg' | 'opus' | 'm4a';
export type What = 'all' | 'range' | 'loop' | 'tracks' | 'marks';
export interface ExportChoice {
  what: What;
  format: Format;
  bitrate: number;
  /** LUFS the file shall have, 0 leaves it, 1 brings the peak to -1 dB. */
  target: number;
  /** Seconds after the last clip, for echoes. */
  tail: number;
  tags: Project['tags'];
}
export const FORMATS: readonly { id: Format; name: string; end: string; mime: string; rates?: readonly number[]; desktop?: boolean }[] = [
  { id: 'wav16', name: 'WAV, 16 bits', end: 'wav', mime: 'audio/wav' },
  { id: 'wav24', name: 'WAV, 24 bits', end: 'wav', mime: 'audio/wav' },
  { id: 'wav32', name: 'WAV, 32 bits floating', end: 'wav', mime: 'audio/wav' },
  { id: 'mp3', name: 'MP3', end: 'mp3', mime: 'audio/mpeg', rates: [320, 256, 192, 160, 128, 96, 64] },
  { id: 'flac', name: 'FLAC, nothing lost', end: 'flac', mime: 'audio/flac', desktop: true },
  { id: 'ogg', name: 'OGG Vorbis', end: 'ogg', mime: 'audio/ogg', rates: [320, 256, 192, 160, 128, 96, 64], desktop: true },
  { id: 'opus', name: 'Opus', end: 'opus', mime: 'audio/ogg', rates: [256, 192, 160, 128, 96, 64, 48, 32], desktop: true },
  { id: 'm4a', name: 'M4A (AAC)', end: 'm4a', mime: 'audio/mp4', rates: [320, 256, 192, 160, 128, 96, 64], desktop: true },
];
export const TARGETS: readonly (readonly [string, string])[] = [
  ['0', 'As it is'],
  ['1', 'Highest peak at −1 dB'],
  ['-14', 'Streaming, −14 LUFS'],
  ['-16', 'Podcast, −16 LUFS'],
  ['-19', 'Speech in one channel, −19 LUFS'],
  ['-23', 'Broadcast in Europe, −23 LUFS'],
  ['-24', 'Broadcast in America, −24 LUFS'],
];

export interface Part {
  name: string;
  from: number;
  to: number;
  options: MixArgs['options'];
}
export const safe = (t: string): string =>
  t
    .replace(/[<>:"/\\|?*]|\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 100) || 'Untitled';

export function partsOf(desk: Desk, c: Pick<ExportChoice, 'what' | 'tail'>): Part[] {
  const p = desk.project;
  const end = lengthOf(p) + Math.round(c.tail * RATE);
  switch (c.what) {
    case 'range': {
      const s = desk.scope();
      return s ? [{ name: p.name, from: s.from, to: s.to, options: {} }] : [];
    }
    case 'loop':
      return p.loop.to > p.loop.from ? [{ name: p.name, from: p.loop.from, to: p.loop.to, options: {} }] : [];
    case 'tracks':
      return p.tracks.filter((t) => t.clips.length && !t.mute).map((t) => ({ name: t.name, from: 0, to: end, options: { only: new Set([t.id]) } }));
    case 'marks': {
      const m = p.marks;
      return m.flatMap((x, i) => {
        const to = x.length ? x.at + x.length : (m.slice(i + 1).find((y) => !y.length)?.at ?? end);
        return to > x.at ? [{ name: x.name, from: x.at, to, options: {} }] : [];
      });
    }
    default:
      return end > 0 ? [{ name: p.name, from: 0, to: end, options: {} }] : [];
  }
}

/** The same project, made louder or quieter at its end until it has the loudness that is wanted; a limiter keeps the peaks. */
export async function levelled(start: Project, target: number, measure: (p: Project) => Promise<MixResult>): Promise<Project> {
  const base = start.master;
  let project = start;
  let gain = 0;
  for (let turn = 0; turn < 2; turn++) {
    const got = await measure(project);
    if (target === 1) return got.truePeak > -100 ? { ...start, master: { ...base, gain: base.gain - 1 - got.truePeak } } : start;
    if (got.loudness <= -70) return start;
    const by = target - got.loudness;
    if (Math.abs(by) < 0.3 && turn) break;
    gain += by;
    project = {
      ...start,
      master: {
        gain: 0,
        fx: [
          ...base.fx,
          { id: 'level', fx: 'utility', on: true, values: { ...fxDefaults('utility'), gain: Math.max(-60, Math.min(24, base.gain + gain)) } },
          { id: 'ceiling', fx: 'limiter', on: true, values: { ...fxDefaults('limiter'), ceiling: -1 } },
        ],
      },
    };
    // Quieter, or far from its peaks: the limiter had nothing to do and the first measure holds.
    if (gain <= 0 || got.truePeak + by < -1.5) break;
  }
  return project;
}

export interface Made {
  name: string;
  size: number;
  mix: MixResult;
}
interface Way {
  place: string;
  token: string;
  begin(name: string): Promise<{ piece(b: Uint8Array): Promise<void>; end(): Promise<void> }>;
  close(): Promise<string>;
}
/** One file, or several in a folder; a browser gets one file or one ZIP. */
async function open(name: string, end: string, mime: string, several: boolean): Promise<Way | null> {
  if (isDesktop) {
    const out = await pickOut(several ? name : `${name}.${end}`, !several);
    if (!out) return null;
    return {
      place: out.path,
      token: out.token,
      begin: async (file) => {
        const path = several ? file : '';
        await writeOut(out.token, path, new Uint8Array(0));
        return { piece: (b) => writeOut(out.token, path, b, true), end: async () => {} };
      },
      close: async () => out.path,
    };
  }
  const parts: BlobPart[] = [];
  if (!several)
    return {
      place: `${name}.${end}`,
      token: '',
      begin: async () => ({
        piece: async (b) => {
          parts.push(b as BlobPart);
        },
        end: async () => {},
      }),
      close: async () => {
        const s = await saveFile(`${name}.${end}`, new Blob(parts, { type: mime }), mime);
        return s.saved ? s.location : '';
      },
    };
  const zip = new ZipWriter((b) => {
    parts.push(b as BlobPart);
  });
  return {
    place: `${name}.zip`,
    token: '',
    begin: async (file) => {
      await zip.begin(`${name}/${file}`);
      return { piece: (b) => zip.piece(b), end: () => zip.end() };
    },
    close: async () => {
      await zip.close();
      const s = await saveFile(`${name}.zip`, new Blob(parts, { type: 'application/zip' }), 'application/zip');
      return s.saved ? s.location : '';
    },
  };
}

/** Makes the files. Resolves with where they are, or null when nothing was chosen. */
export async function exportFiles(desk: Desk, c: ExportChoice): Promise<{ place: string; made: Made[] } | null> {
  const parts = partsOf(desk, c);
  if (!parts.length)
    throw new Error(
      c.what === 'range'
        ? 'Nothing is selected on the time line.'
        : c.what === 'loop'
          ? 'There is no loop. Drag along the top of the ruler to make one.'
          : c.what === 'marks'
            ? 'There are no marks yet. Press M where a part begins.'
            : 'There is nothing to write yet.',
    );
  const f = FORMATS.find((x) => x.id === c.format) ?? FORMATS[0];
  const several = parts.length > 1 || c.what === 'tracks' || c.what === 'marks';
  const title = safe(c.tags.title || desk.project.name);
  const way = await open(title, f.end, f.mime, several);
  if (!way) return null;
  const made: Made[] = [];
  let count = 0;
  for (const part of parts) {
    count++;
    const name = several ? `${String(count).padStart(2, '0')} ${safe(part.name)}` : title;
    const text = `Writing ${parts.length > 1 ? `${name} (${count} of ${parts.length})` : name}`;
    let project = desk.project;
    const mixTo = async (args: Partial<MixArgs>, piece: Parameters<typeof startMix>[2], what: string) =>
      desk.work(what, async (report, onStop) => {
        const run = startMix(desk.store, { project, from: part.from, to: part.to, options: part.options, sounds: desk.sounds, as: 'sound', bitrate: 0, gain: 0, ...args }, piece, report);
        onStop(run.stop);
        return run.result;
      });
    if (c.target)
      project = await levelled(desk.project, c.target, (p) => {
        project = p;
        return mixTo({}, () => {}, `Measuring ${name}`);
      });
    const marks = desk.project.marks.filter((m) => m.at >= part.from && m.at < part.to).map((m) => ({ frame: m.at - part.from, label: m.name }));
    const seconds = (part.to - part.from) / RATE;
    const chapters = marks.length > 1 && !several ? marks.map((m, i) => ({ title: m.label, start: m.frame / RATE, end: marks[i + 1] ? marks[i + 1].frame / RATE : seconds })) : [];
    const tags = { ...c.tags, title: several ? part.name : c.tags.title || desk.project.name, track: several ? String(count) : '' };
    let size = 0;
    let mix: MixResult;
    if (f.desktop) {
      if (!isDesktop) throw new Error('This format is made by the desktop app. WAV and MP3 work here.');
      // FFmpeg reads the finished mix from the disk.
      const sound = `s-out-${newId()}`;
      await desk.store.create(sound, 2, 24);
      try {
        mix = await mixTo({}, async (piece) => piece.sound && desk.store.append(sound, piece.sound), text);
        await desk.store.finish(sound);
        size = await desk.work(`Packing ${name}`, async (report, onStop) => {
          const id = newId();
          onStop(() => void cancelSound(id));
          return encodeOut(
            {
              id,
              project: `audio-${desk.project.id}`,
              sound,
              token: way.token,
              path: several ? `${name}.${f.end}` : '',
              format: f.id as 'flac' | 'ogg' | 'opus' | 'm4a',
              bitrate: c.bitrate,
              tags: (
                [
                  ['title', tags.title],
                  ['artist', tags.artist],
                  ['album', tags.album],
                  ['date', tags.year],
                  ['comment', tags.comment],
                  ['track', tags.track],
                ] as const
              ).filter(([, v]) => v),
              chapters: chapters.map((x) => ({ start: Math.round(x.start * 1000), end: Math.round(x.end * 1000), title: x.title })),
            },
            report,
          );
        });
      } finally {
        await desk.store.remove([sound]).catch(() => {});
      }
    } else {
      const file = await way.begin(`${name}.${f.end}`);
      const put = async (b: Uint8Array) => {
        size += b.length;
        await file.piece(b);
      };
      if (f.id === 'mp3') {
        await put(
          writeId3({
            title: tags.title,
            artist: tags.artist || undefined,
            album: tags.album || undefined,
            year: tags.year || undefined,
            comment: tags.comment || undefined,
            track: tags.track || undefined,
            chapters: chapters.map((x) => ({ title: x.title, start: Math.round(x.start * 1000), end: Math.round(x.end * 1000) })),
          }),
        );
        mix = await mixTo({ as: 'mp3', bitrate: c.bitrate }, async (p) => p.bytes && put(p.bytes), text);
      } else {
        const bits = f.id === 'wav16' ? 16 : f.id === 'wav24' ? 24 : 32;
        const cues = wavMarkers(marks);
        const head = wavHeader({ rate: RATE, channels: 2, bits, frames: part.to - part.from });
        // The size in the header counts the marks that follow the sound.
        const v = new DataView(head.buffer);
        if (head.length === 44) v.setUint32(4, v.getUint32(4, true) + cues.length, true);
        await put(head);
        mix = await mixTo({ as: bits === 16 ? 'pcm16' : bits === 24 ? 'pcm24' : 'float' }, async (p) => p.bytes && put(p.bytes), text);
        if (cues.length) await put(cues);
      }
      await file.end();
    }
    made.push({ name: `${name}.${f.end}`, size, mix });
  }
  const place = await way.close();
  return place ? { place, made } : null;
}
