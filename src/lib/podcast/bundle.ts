/**
 * A whole project in one file, to keep or to take to another computer: a ZIP with project.json, the
 * recordings as WAV files and the pictures. Any ZIP program opens it, so nothing is ever locked in.
 */
import type { SoundStore } from '../audio/store';
import { newId, RATE, soundsOf } from '../audio/timeline';
import { decodePcm, encodePcm, readWavHeader, wavHeader } from '../audio/wav';
import { type Project, readProject, type Transcript } from './model';
import { openZip, ZipWriter } from './zip';

export const PROJECT_FILE = '.bookcast';
const CHUNK = RATE * 10;

/** Everything a project uses, and the originals of what was made from them. */
export function soundsUsed(p: Project): string[] {
  const ids = new Set<string>(p.pads.map((q) => q.sound));
  for (const i of p.items) for (const s of soundsOf(i.timeline)) ids.add(s);
  for (const id of [...ids]) {
    const of = p.sounds[id]?.of;
    if (of) ids.add(of);
  }
  return [...ids].filter((id) => p.sounds[id]);
}
const picturesOf = (p: Project): string[] => [...new Set([p.cover, p.design?.picture, ...p.items.map((i) => i.picture)])].filter((n): n is string => !!n);

export async function writeBundle(
  p: Project,
  store: SoundStore,
  write: (bytes: Uint8Array) => Promise<void> | void,
  report: (fraction: number) => void = () => {},
  stopped: () => boolean = () => false,
): Promise<void> {
  const zip = new ZipWriter(write);
  const sounds = soundsUsed(p);
  const kept = Object.fromEntries(sounds.map((id) => [id, p.sounds[id]]));
  await zip.add('project.json', JSON.stringify({ ...p, sounds: kept, transcripts: Object.fromEntries(Object.entries(p.transcripts).filter(([id]) => kept[id])), recording: [] }));
  for (const name of picturesOf(p)) {
    const bytes = await store.get(name);
    if (bytes) await zip.add(`pictures/${name}`, bytes);
  }
  const all = sounds.reduce((n, id) => n + p.sounds[id].frames, 0);
  let done = 0;
  for (const id of sounds) {
    const shape = await store.info(id);
    if (!shape) continue;
    const bits = shape.bits === 16 ? 16 : 24;
    const header = wavHeader({ rate: RATE, channels: shape.channels, bits, frames: shape.frames });
    await zip.begin(`sounds/${id}.wav`, header.length + (shape.frames * shape.channels * bits) / 8 + 1);
    await zip.piece(header);
    for (let at = 0; at < shape.frames; at += CHUNK) {
      if (stopped()) return;
      const n = Math.min(CHUNK, shape.frames - at);
      await zip.piece(encodePcm(await store.read(id, at, n), bits));
      done += n;
      report(done / Math.max(1, all));
    }
    if ((shape.frames * shape.channels * bits) % 16) await zip.piece(new Uint8Array(1));
    await zip.end();
  }
  await zip.close();
}

/**
 * Opens a project file into a store of its own. A project that is here already is never written over:
 * `taken` says which ids are in use, and the opened copy then gets a new one.
 */
export async function readBundle(
  file: Blob,
  storeFor: (project: string) => SoundStore,
  taken: (id: string) => boolean,
  report: (fraction: number) => void = () => {},
  stopped: () => boolean = () => false,
): Promise<Project> {
  const entries = await openZip(file);
  const main = entries.find((e) => e.name === 'project.json');
  const read = main ? readProject(JSON.parse(new TextDecoder().decode(await main.bytes()))) : null;
  if (!read) throw new Error('This is not a project of the Audiobook & Podcast Studio.');
  const p: Project = { ...read, id: taken(read.id) || !/^[\w-]{4,64}$/.test(read.id) ? newId() : read.id, recording: [], updated: Date.now() };
  const store = storeFor(p.id);
  try {
    const all = entries.reduce((n, e) => n + (e.name.startsWith('sounds/') ? e.size : 0), 0);
    let done = 0;
    for (const e of entries) {
      const name = e.name.slice(e.name.indexOf('/') + 1);
      if (!/^[\w.-]{1,96}$/.test(name) || name.startsWith('.')) continue;
      if (e.name.startsWith('pictures/')) await store.put(name, await e.bytes());
      if (!e.name.startsWith('sounds/') || !name.endsWith('.wav')) continue;
      const id = name.slice(0, -4);
      if (!p.sounds[id]) continue;
      const data = await e.data();
      const info = readWavHeader(new Uint8Array(await data.slice(0, 4096).arrayBuffer()), data.size);
      if (info.rate !== RATE || info.channels > 2) throw new Error(`The recording “${p.sounds[id].name}” in this file has the wrong shape.`);
      const align = (info.channels * info.bits) / 8;
      await store.create(id, info.channels, info.bits === 16 ? 16 : 24);
      for (let at = 0; at < info.frames; at += CHUNK) {
        if (stopped()) throw new Error('Stopped.');
        const n = Math.min(CHUNK, info.frames - at);
        const from = info.dataAt + at * align;
        await store.append(id, decodePcm(new Uint8Array(await data.slice(from, from + n * align).arrayBuffer()), info.channels, info.bits, info.float));
        done += n * align;
        report(Math.min(1, done / Math.max(1, all)));
      }
      await store.finish(id);
    }
    // Words are kept beside the sounds.
    for (const [id, words] of Object.entries(p.transcripts as Record<string, Transcript>)) if (p.sounds[id]) await store.put(`${id}.words`, new TextEncoder().encode(JSON.stringify(words)));
    for (const id of soundsUsed(p)) if (!(await store.info(id))) throw new Error(`The recording “${p.sounds[id].name}” is missing from this file.`);
  } catch (error) {
    await store.forget().catch(() => {});
    throw error;
  }
  return p;
}
