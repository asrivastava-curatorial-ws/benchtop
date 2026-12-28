/** Ways in and out of the Storyboard Studio: files with everything, pictures, cutting lists, slides, a page, and the Video Studio. */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import type { Surface } from '../../lib/storyboard/ink';
import { type Board, FRAME, filesOf, newBoard, newId, newLayer, newPanel, type Panel, panelLabel, placesOf, readBoard, type View, wideOf } from '../../lib/storyboard/model';
import { captionsOf, fileName, inFrames, type PageSound, playerPage, readStoryboarder, writeEdl, writeOtio, writeXmeml } from '../../lib/storyboard/out';
import { drawMoment, momentAt, plainPainter, stagePixels } from '../../lib/storyboard/play';
import { type Heard, heard, laid, lengthOf, same, viewAt } from '../../lib/storyboard/time';
import type { Clip, Media, Track } from '../../lib/video-studio/model';
import { makeCanvas } from './_sb-easel';
import { blobOf, Desk, withFiles } from './_sb-state';
import type { Desk as FilmDesk } from './_vd-state';

type Report = (part: number) => void;
const bytes = async (b: Blob): Promise<Uint8Array> => new Uint8Array(await b.arrayBuffer());
const rest = (): Promise<void> => new Promise((ok) => setTimeout(ok, 0));
const endOf = (type: string): string =>
  ({
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/wave': 'wav',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/aac': 'aac',
    'audio/flac': 'flac',
    'audio/webm': 'webm',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
  })[type.split(';')[0]] ?? 'bin';

/* --------------------------------------------------------------------- one file with all -- */

export async function packBoard(desk: Desk): Promise<Uint8Array> {
  const types: Record<string, string> = {};
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  for (const id of filesOf(desk.board)) {
    const b = await desk.files.blob(id);
    if (!b) continue;
    types[id] = b.type;
    files[`files/${id}`] = [await bytes(b), { level: 0 }];
  }
  files['board.json'] = strToU8(JSON.stringify({ kind: 'benchtop-storyboard', board: desk.board, types }));
  return zipSync(files);
}
/** Opens a board from a file: ours, or one of Storyboarder with its pictures beside it or in an archive. */
async function fromParts(name: string, parts: Record<string, Uint8Array>): Promise<Desk> {
  const names = Object.keys(parts);
  const { saveDocument } = await import('../../lib/kv-store');
  const { fileKey } = await import('./_sb-state');
  const put = async (data: Uint8Array, type: string): Promise<string> => {
    const id = newId();
    await saveDocument(fileKey(id), new Blob([data as BlobPart], { type }));
    return id;
  };
  const own = names.find((n) => /(^|\/)board\.json$/.test(n));
  if (own) {
    const o = JSON.parse(strFromU8(parts[own])) as { kind?: string; board?: unknown; types?: Record<string, string> };
    if (o.kind !== 'benchtop-storyboard') throw new Error(`${name} is not a storyboard of this studio.`);
    const root = own.slice(0, -'board.json'.length);
    const kept = new Map<string, string>();
    const board = readBoard(o.board);
    for (const f of filesOf(board)) {
      const data = parts[`${root}files/${f}`];
      if (data) kept.set(f, await put(data, o.types?.[f] ?? ''));
    }
    return Desk.add({ ...withFiles(board, (f) => kept.get(f) ?? ''), id: newId() }, [...kept.values()]);
  }
  const theirs = names.find((n) => /\.storyboarder$/i.test(n));
  if (!theirs) throw new Error(`There is no storyboard in ${name}.`);
  const found = new Map(names.map((n) => [n.replace(/^.*\//, '').toLowerCase(), n]));
  const wanted: string[] = [];
  const first = readStoryboarder(strFromU8(parts[theirs]), theirs.replace(/^.*\//, '').replace(/\.storyboarder$/i, ''), (path) => {
    const n = found.get(path.replace(/^.*\//, '').toLowerCase());
    if (n) wanted.push(n);
    return n ?? null;
  });
  const kept = new Map<string, string>();
  for (const n of new Set(wanted)) kept.set(n, await put(parts[n], /\.jpe?g$/i.test(n) ? 'image/jpeg' : /\.png$/i.test(n) ? 'image/png' : 'audio/wav'));
  const d = await Desk.add(
    withFiles(first.board, (f) => kept.get(f) ?? ''),
    [...kept.values()],
  );
  // How long its sounds are is not written in the file.
  for (const h of heard(d.board)) {
    const b = await d.files.hear(h.sound.file);
    if (b) d.setPanel('Open', (p) => ({ ...p, sounds: p.sounds.map((s) => (s.id === h.sound.id ? { ...s, seconds: b.duration } : s)) }), 'open', new Set([h.panel]));
  }
  if (first.missing)
    throw Object.assign(
      new Error(`${first.missing} ${first.missing === 1 ? 'picture was' : 'pictures were'} not found. Choose the .storyboarder file together with everything in its folder “images”.`),
      { desk: d },
    );
  return d;
}
export const BOARDS = '.benchtop-board,.storyboarder,.zip,.fountain,.fdx,.txt,image/*,.pdf';
export const isBoard = (f: File): boolean => /\.(benchtop-board|storyboarder|zip)$/i.test(f.name);
export async function openBoard(files: readonly File[]): Promise<Desk> {
  const main = files.find((f) => /\.(benchtop-board|zip)$/i.test(f.name));
  if (main) {
    let parts: Record<string, Uint8Array>;
    try {
      parts = unzipSync(await bytes(main));
    } catch {
      throw new Error(`${main.name} cannot be read. It may not have been copied to its end.`);
    }
    return fromParts(main.name, parts);
  }
  const parts: Record<string, Uint8Array> = {};
  for (const f of files) parts[f.name] = await bytes(f);
  return fromParts(files[0]?.name ?? 'the file', parts);
}
/** Pictures and pages of PDFs become panels. */
export async function panelsFrom(desk: Desk, files: readonly File[]): Promise<Panel[]> {
  const wide = wideOf(desk.board);
  const out: Panel[] = [];
  const put = async (blob: Blob, name: string) => {
    const b = await createImageBitmap(blob).catch(() => null);
    if (!b) throw new Error(`${name} is no picture this window can read.`);
    const s = Math.min(wide / b.width, FRAME / b.height);
    const l = newLayer({ name, kind: 'picture', file: await desk.bring(blob), x: wide / 2, y: FRAME / 2, w: b.width * s, h: b.height * s });
    out.push(newPanel(wide, { layers: [l, newLayer()] }));
  };
  for (const f of files) {
    const name = f.name.replace(/\.[^.]+$/, '');
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') {
      await put(f, name);
      continue;
    }
    const { openPdf, renderPage } = await import('../../lib/pdf-render');
    const { doc, close } = await openPdf(await bytes(f));
    try {
      for (let n = 1; n <= doc.numPages; n++) await put(await blobOf(await renderPage(doc, n, 2), 'image/jpeg', 0.9), `${name}, page ${n}`);
    } finally {
      await close();
    }
  }
  return out;
}

/* ----------------------------------------------------------------- pictures and lists -- */

export async function picturesOf(desk: Desk, height: number, type: 'image/png' | 'image/jpeg', report: Report): Promise<{ name: string; data: Uint8Array }[]> {
  const list = laid(desk.board);
  const out: { name: string; data: Uint8Array }[] = [];
  for (const [i, p] of list.entries()) {
    out.push({ name: fileName(desk.board, i).replace(/png$/, type === 'image/png' ? 'png' : 'jpg'), data: await bytes(await desk.pictureOf(p.panel, height, type, 0.88)) });
    report((i + 1) / list.length);
    await rest();
  }
  return out;
}
interface Kept {
  heard: Heard;
  name: string;
  data: Uint8Array;
  type: string;
}
async function soundsOf(desk: Desk): Promise<Kept[]> {
  const out: Kept[] = [];
  const known = new Map<string, { name: string; data: Uint8Array; type: string }>();
  for (const h of heard(desk.board)) {
    let k = known.get(h.sound.file);
    if (!k) {
      const b = await desk.files.blob(h.sound.file);
      if (!b) continue;
      k = { name: `${String(known.size + 1).padStart(2, '0')}_${h.sound.name.replace(/[^\p{L}\p{M}\p{N}-]+/gu, '_').slice(0, 40)}.${endOf(b.type)}`, data: await bytes(b), type: b.type };
      known.set(h.sound.file, k);
    }
    out.push({ heard: h, ...k });
  }
  return out;
}
const pixels = (b: Board, height: number): [number, number] => {
  const r = b.aspect[0] / b.aspect[1];
  const even = (n: number) => Math.max(16, Math.round(n / 2) * 2);
  return r >= 1 ? [even(height * r), even(height)] : [even(height), even(height / r)];
};
/** Pictures, sounds and cutting lists in one archive, for other programs. */
export async function cuttingZip(desk: Desk, height: number, report: Report): Promise<Uint8Array> {
  const b = desk.board;
  const [w, h] = pixels(b, height);
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  for (const p of await picturesOf(desk, h, 'image/png', report)) files[`pictures/${p.name}`] = [p.data, { level: 0 }];
  const sounds = await soundsOf(desk);
  for (const s of sounds) files[`sounds/${s.name}`] = [s.data, { level: 0 }];
  const list = sounds.map((s) => ({ file: s.name, name: s.heard.sound.name, from: s.heard.from, seconds: s.heard.sound.seconds }));
  files['storyboard.otio'] = strToU8(writeOtio(b, list));
  files['storyboard.xml'] = strToU8(writeXmeml(b, w, h, list));
  files['storyboard.edl'] = strToU8(writeEdl(b));
  const srt = captionsOf(b);
  if (srt.trim()) files['storyboard.srt'] = strToU8(srt);
  files['read me.txt'] = strToU8(
    [
      `${b.name}: ${laid(b).length} panels, ${b.fps} frames a second.`,
      '',
      'storyboard.otio  OpenTimelineIO: DaVinci Resolve, Kdenlive and others',
      'storyboard.xml   Final Cut Pro 7 XML: Premiere Pro, DaVinci Resolve',
      'storyboard.edl   CMX 3600: every cutting program',
      'storyboard.srt   What is said, as captions',
      '',
      'Keep the folders “pictures” and “sounds” beside these files. If a program asks where the pictures are, show it the folder.',
      'Camera movements are not in these lists; the Video Studio and the exported film have them.',
      '',
    ].join('\r\n'),
  );
  return zipSync(files);
}

/* ------------------------------------------------------------------------------ GIF -- */

export async function gifOf(desk: Desk, width: number, report: Report, stopped: () => boolean): Promise<Uint8Array> {
  const b = desk.board;
  await desk.files.ready(placesOf(b).map((p) => p.panel));
  const h = Math.max(2, Math.round((width * b.aspect[1]) / b.aspect[0]));
  const c = makeCanvas(width, h);
  const g = c.getContext('2d', { willReadFrequently: true }) as unknown as Surface;
  const paint = plainPainter(b, desk.files.picture);
  const long = lengthOf(b);
  const step = 0.1;
  const gif = GIFEncoder();
  let first = true;
  let t = 0;
  while (t < long - 0.001) {
    if (stopped()) throw new Error('Stopped.');
    const m = momentAt(b, t);
    // While nothing moves one picture stands for the whole time.
    let until = t + step;
    if (!m.two && same(m.one.panel.from, m.one.panel.to)) {
      while (until < m.one.to - 0.001 && !momentAt(b, until).two) until += step;
      until = Math.min(until, m.one.to);
    }
    drawMoment(g, b, t, width, h, paint);
    const data = (g as CanvasRenderingContext2D).getImageData(0, 0, width, h).data;
    const palette = quantize(data, 256, { format: 'rgb444' });
    gif.writeFrame(applyPalette(data, palette, 'rgb444'), width, h, { palette, delay: Math.max(20, Math.round((until - t) * 100) * 10), repeat: first ? 0 : undefined });
    first = false;
    t = until;
    report(t / long);
    await rest();
  }
  gif.finish();
  return gif.bytes();
}

/* --------------------------------------------------------------------------- slides -- */

export async function slidesOf(desk: Desk, report: Report): Promise<Uint8Array> {
  const { default: Pptx } = await import('pptxgenjs');
  const b = desk.board;
  const deck = new Pptx();
  const [W, H] = [13.333, 7.5];
  deck.defineLayout({ name: 'wide', width: W, height: H });
  deck.layout = 'wide';
  deck.title = b.name;
  if (b.author) deck.author = b.author;
  const head = deck.addSlide();
  head.addText(b.name, { x: 0.8, y: 2.5, w: W - 1.6, h: 1.2, fontSize: 40, bold: true });
  head.addText([b.author, b.version && `Version ${b.version}`].filter(Boolean).join(', '), { x: 0.8, y: 3.8, w: W - 1.6, h: 0.6, fontSize: 18, color: '5A665F' });
  const list = laid(b);
  const r = b.aspect[0] / b.aspect[1];
  for (const [i, p] of list.entries()) {
    const s = deck.addSlide();
    const words: { text: string; options: { italic?: boolean; breakLine?: boolean; color?: string } }[] = [];
    if (p.panel.action) words.push({ text: p.panel.action, options: { breakLine: true } });
    if (p.panel.dialogue) words.push({ text: `${p.panel.speaker ? `${p.panel.speaker}: ` : ''}${p.panel.dialogue}`, options: { italic: true, breakLine: true } });
    if (p.panel.sound) words.push({ text: `Sound: ${p.panel.sound}`, options: { color: '12543C' } });
    // Wide pictures lie over their words, upright ones stand beside them.
    const beside = r < 1.2;
    const w = beside ? Math.min(6.4, 6.6 * r) : Math.min(W - 1, 5.4 * r);
    const h = w / r;
    const x = beside ? 0.5 : (W - w) / 2;
    s.addImage({ data: `image/jpeg;base64,${await base64(await desk.pictureOf(p.panel, 900, 'image/jpeg', 0.85))}`, x, y: 0.5, w, h, altText: p.panel.action || `Panel ${panelLabel(b, p)}` });
    s.addText(`${panelLabel(b, p)}   ${p.shotAt === 0 && p.panelAt === 0 ? p.scene.heading : ''}`, { x: 0.5, y: 0.08, w: W - 1, h: 0.36, fontSize: 12, color: '5A665F' });
    if (words.length)
      s.addText(
        words as Parameters<typeof s.addText>[0],
        beside
          ? { x: w + 1, y: 0.5, w: W - w - 1.5, h: 6.4, fontSize: 18, valign: 'top' }
          : { x: 0.8, y: h + 0.6, w: W - 1.6, h: Math.max(0.6, H - h - 0.8), fontSize: 16, valign: 'top', align: 'center' },
      );
    if (p.panel.notes) s.addNotes(p.panel.notes);
    report((i + 1) / list.length);
    await rest();
  }
  const out = await deck.write({ outputType: 'uint8array' });
  return out as Uint8Array;
}
async function base64(b: Blob): Promise<string> {
  const url = await new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(new Error('The picture could not be read.'));
    r.readAsDataURL(b);
  });
  return url.slice(url.indexOf(',') + 1);
}

/* ------------------------------------------------------------------------- a web page -- */

export async function pageOf(desk: Desk, report: Report): Promise<string> {
  const b = desk.board;
  const pictures = await picturesOf(desk, 720, 'image/jpeg', report);
  const url = async (d: Uint8Array, type: string) => `data:${type};base64,${await base64(new Blob([d as BlobPart]))}`;
  const sounds: PageSound[] = [];
  for (const s of await soundsOf(desk)) sounds.push({ src: await url(s.data, s.type || 'audio/wav'), from: s.heard.from, gain: s.heard.sound.gain });
  const logo = b.logo ? await desk.files.blob(b.logo) : null;
  return playerPage(b, await Promise.all(pictures.map((p) => url(p.data, 'image/jpeg'))), sounds, false, logo ? await url(await bytes(logo), logo.type) : '');
}
/** The same page as a folder for the Benchtop server, which takes remarks. */
export async function siteOf(desk: Desk, ask: boolean, report: Report): Promise<{ path: string; data: Uint8Array | string }[]> {
  const b = desk.board;
  const pictures = await picturesOf(desk, 720, 'image/jpeg', report);
  const sounds = await soundsOf(desk);
  const logo = b.logo ? await desk.files.blob(b.logo) : null;
  const names = new Map(sounds.map((s) => [s.name, s]));
  // Names of its own for every version, so that nobody sees an old picture under a new number.
  const v = Date.now().toString(36);
  const where = (n: string) => `${v}/${n.replace(/[^\w.-]+/g, '_')}`;
  return [
    ...pictures.map((p) => ({ path: where(p.name), data: p.data })),
    ...[...names.values()].map((s) => ({ path: where(s.name), data: s.data })),
    ...(logo ? [{ path: where(`logo.${endOf(logo.type)}`), data: await bytes(logo) }] : []),
    {
      path: 'index.html',
      data: playerPage(
        b,
        pictures.map((p) => where(p.name)),
        sounds.map((s) => ({ src: where(s.name), from: s.heard.from, gain: s.heard.sound.gain })),
        ask,
        logo ? where(`logo.${endOf(logo.type)}`) : '',
      ),
    },
  ];
}

/* --------------------------------------------------------------------- the Video Studio -- */

export interface FilmParts {
  readonly captions: boolean;
  readonly numbers: boolean;
  readonly height: number;
}
/** Where the stage's picture lies in the film while the camera looks at it like this. */
export function placed(v: View, wide: number, size: readonly [number, number], base: number): { x: number; y: number; scale: number; turn: number } {
  const [dx, dy] = [(wide * size[0]) / 2 - v.x, (FRAME * size[1]) / 2 - v.y];
  const a = (-v.turn * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return { x: (dx * c - dy * s) / (wide * v.scale), y: (dx * s + dy * c) / (FRAME * v.scale), scale: size[0] / v.scale / base, turn: -v.turn };
}
const KINDS: Record<string, string> = { dissolve: 'dissolve', fade: 'black', white: 'white', wipe: 'wipe-right', slide: 'push-left' };

/** Makes a project of the Video Studio: every panel a clip with its camera, sounds on their tracks, words as captions. */
export async function toFilm(desk: Desk, o: FilmParts, report: Report): Promise<FilmDesk> {
  const [{ Desk: Film }, m] = await Promise.all([import('./_vd-state'), import('../../lib/video-studio/model')]);
  const b = desk.board;
  const wide = wideOf(b);
  const [width, height] = pixels(b, o.height);
  const rate = m.RATES.map(([r]) => r.split('/').map(Number)).sort((x, y) => Math.abs(x[0] / x[1] - b.fps) - Math.abs(y[0] / y[1] - b.fps))[0];
  const film = Film.fresh(b.name, { width, height, rate: [rate[0], rate[1]], tags: { title: b.name, artist: b.author, comment: '' } });
  const list = inFrames({ ...b, fps: rate[0] / rate[1] });
  const pictures: File[] = [];
  const still = (p: Panel) => same(p.from, p.to);
  for (const [i, p] of list.entries()) {
    const blob = still(p.panel) ? await desk.pictureOf(p.panel, height) : await desk.stageOf(p.panel, ...stagePixels(b, p.panel, height));
    pictures.push(new File([blob], p.file, { type: 'image/png' }));
    report((0.8 * (i + 1)) / list.length);
    await rest();
  }
  const media = await film.bringIn(pictures);
  if (media.length !== list.length) throw new Error('Not every picture reached the Video Studio.');
  const sounds = await soundsOf(desk);
  const files = [...new Map(sounds.map((s) => [s.name, s])).values()].map((s) => new File([s.data as BlobPart], s.name, { type: s.type }));
  const tones = files.length ? await film.bringIn(files) : [];
  // Their sound is read on its own; the clips need it.
  for (let k = 0; k < 1200 && tones.some((t) => film.project.media[t.id]?.audio && !film.project.media[t.id]?.sound); k++) await new Promise((ok) => setTimeout(ok, 50));
  report(0.95);

  const clips = list.map((p, i): Clip => {
    const length = p.to - p.from;
    const look = { ...m.LOOK };
    if (!still(p.panel)) {
      const pic = media[i];
      const base = (pic.width * Math.min(width / pic.width, height / pic.height)) / width;
      const at = [...new Set([...Array.from({ length: Math.ceil(length / 5) }, (_, k) => k * 5), length - 1])].filter((k) => k < length);
      const keys = at.map((k) => ({ k, ...placed(viewAt(p.panel, k / Math.max(1, length - 1)), wide, p.panel.size, base) }));
      const of = (f: 'x' | 'y' | 'scale' | 'turn') => (keys.every((q) => Math.abs(q[f] - keys[0][f]) < 1e-6) ? keys[0][f] : keys.map((q) => ({ at: q.k, v: q[f], ease: 'line' as const })));
      Object.assign(look, { x: of('x'), y: of('y'), scale: of('scale'), turn: of('turn') });
    }
    return m.newClip('picture', { media: media[i].id, name: p.label, at: p.from, length, look });
  });
  film.edit('Storyboard', (q) => {
    const fps = m.fpsOf(q);
    const rows = q.tracks.filter((t) => t.kind === 'picture');
    const picture = rows.find((t) => t.name === 'Film') ?? rows[rows.length - 1];
    const over = rows.find((t) => t.name === 'Over it') ?? rows[0];
    const cuts = clips.flatMap((c, i) => {
      const { enter } = list[i].panel;
      const kind = KINDS[enter.kind];
      const length = Math.min(Math.round(enter.seconds * fps), c.length, i ? clips[i - 1].length : Infinity);
      if (!kind || length < 2) return [];
      return i || enter.kind === 'fade' || enter.kind === 'white' ? [{ id: m.newId(), left: i ? clips[i - 1].id : '', right: c.id, kind, length, soft: 0 }] : [];
    });
    const labels =
      o.numbers && over && over !== picture
        ? clips.map((c, i) =>
            m.newClip('title', {
              name: list[i].label,
              text: list[i].label,
              at: c.at,
              length: c.length,
              look: { ...m.LOOK, x: -0.455, y: -0.44 },
              title: { ...m.TITLE, size: 0.036, weight: 600, box: '#000000a0', shadow: 0, width: 0.2 },
            }),
          )
        : [];
    const lanes: Record<'voice' | 'music' | 'effect', Clip[][]> = { voice: [], music: [], effect: [] };
    const byName = new Map(files.map((f, i): [string, Media | undefined] => [f.name, tones[i]]));
    for (const s of sounds) {
      const t = byName.get(s.name);
      if (!t) continue;
      const c = m.newClip('sound', {
        media: t.id,
        name: s.heard.sound.name,
        at: Math.round(s.heard.from * fps),
        length: Math.max(1, Math.round(Math.min(s.heard.sound.seconds || t.seconds, t.seconds) * fps)),
        gain: s.heard.sound.gain,
      });
      const all = lanes[s.heard.sound.kind];
      const lane = all.find((l) => l[l.length - 1].at + l[l.length - 1].length <= c.at);
      if (lane) lane.push(c);
      else all.push([c]);
    }
    const others = q.tracks.filter((t) => t.kind === 'sound');
    const made: Track[] = [];
    const names = { voice: 'Voice', music: 'Music', effect: 'Effects' };
    for (const k of ['voice', 'effect', 'music'] as const) for (const [i, l] of lanes[k].entries()) made.push(m.newTrack('sound', `${names[k]}${i ? ` ${i + 1}` : ''}`, { clips: l }));
    return {
      ...q,
      tracks: [
        ...q.tracks.filter((t) => t.kind === 'picture').map((t) => (t.id === picture.id ? { ...t, clips, cuts } : t.id === over.id ? { ...t, clips: labels } : t)),
        ...(made.length ? made : others),
      ],
      marks: placesOf(b)
        .filter((p) => p.shotAt === 0 && p.panelAt === 0 && p.scene.heading)
        .map((p) => ({ id: m.newId(), at: list[p.index].from, name: p.scene.heading })),
      captions: o.captions
        ? {
            ...q.captions,
            on: true,
            lines: list.flatMap((p) =>
              p.panel.dialogue
                ? [
                    {
                      id: m.newId(),
                      at: p.from,
                      to: p.to,
                      text: p.panel.dialogue
                        .replace(/\([^)]*\)/g, '')
                        .replace(/\s+/g, ' ')
                        .trim(),
                    },
                  ]
                : [],
            ),
          }
        : q.captions,
    };
  });
  film.goTo(0);
  await film.keep();
  report(1);
  return film;
}
export const emptyBoard = (name: string, more: Partial<Board>): Board => newBoard(name, more);
