/** The studio's recordings on the disk (src-tauri/src/sounds.rs), and the finished files it writes. */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { KeptSound, SoundShape, SoundStore } from '../lib/audio/store';
import { BrowserSounds } from '../lib/audio/store';
import { RATE } from '../lib/audio/timeline';
import { decodePcm, encodePcm } from '../lib/audio/wav';
import type { PickedFile } from './ai';
import { isDesktop } from './index';

const head = (value: unknown) => encodeURIComponent(JSON.stringify(value));

class DiskSounds implements SoundStore {
  private readonly shapes = new Map<string, { channels: number; bits: 16 | 24; frames: number }>();
  constructor(private readonly project: string) {}

  async create(id: string, channels: number, bits: 16 | 24 = 24): Promise<void> {
    await invoke('sound_create', { project: this.project, id, channels, bits });
    this.shapes.set(id, { channels, bits, frames: 0 });
  }
  async append(id: string, sound: readonly Float32Array[]): Promise<void> {
    const shape = this.shapes.get(id);
    if (!shape) throw new Error('This recording is no longer open.');
    await invoke('sound_append', encodePcm(sound, shape.bits), { headers: { 'x-sound': head({ project: this.project, id }) } });
    shape.frames += sound[0]?.length ?? 0;
  }
  async finish(id: string): Promise<SoundShape> {
    const shape = await invoke<SoundShape>('sound_finish', { project: this.project, id });
    this.shapes.set(id, shape as SoundShape & { bits: 16 | 24 });
    return shape;
  }
  async info(id: string): Promise<SoundShape | null> {
    const shape = await invoke<SoundShape | null>('sound_info', { project: this.project, id });
    if (shape) this.shapes.set(id, shape as SoundShape & { bits: 16 | 24 });
    return shape;
  }
  async read(id: string, from: number, count: number): Promise<Float32Array[]> {
    const shape = this.shapes.get(id) ?? ((await this.info(id)) as { channels: number; bits: 16 | 24; frames: number } | null);
    if (!shape) throw new Error('A recording this project uses is missing.');
    const out = Array.from({ length: shape.channels }, () => new Float32Array(count));
    const a = Math.max(0, from);
    if (from + count <= 0 || a >= shape.frames) return out;
    const bytes = new Uint8Array(await invoke<ArrayBuffer>('sound_read', { project: this.project, id, from: a, count: from + count - a }));
    decodePcm(bytes, shape.channels, shape.bits).forEach((x, c) => {
      out[c].set(x, a - from);
    });
    return out;
  }
  async remove(ids: readonly string[]): Promise<void> {
    await invoke('sound_remove', { project: this.project, ids });
    for (const id of ids) this.shapes.delete(id);
  }
  list(): Promise<KeptSound[]> {
    return invoke<KeptSound[]>('sound_list', { project: this.project });
  }
  async put(name: string, bytes: Uint8Array): Promise<void> {
    await invoke('sound_side_put', bytes, { headers: { 'x-sound': head({ project: this.project, name }) } });
  }
  async get(name: string): Promise<Uint8Array | null> {
    const bytes = new Uint8Array(await invoke<ArrayBuffer>('sound_side_get', { project: this.project, name }));
    return bytes.length ? bytes : null;
  }
  async forget(): Promise<void> {
    await invoke('sound_forget', { project: this.project });
    this.shapes.clear();
  }
}

/** Adds samples that are bytes already, 16 bits each, to a sound made with 16 bits (the desktop app only). */
export const appendBytes = (project: string, id: string, bytes: Uint8Array): Promise<void> => invoke('sound_append', bytes, { headers: { 'x-sound': head({ project, id }) } });

export const soundsFor = (project: string): SoundStore => (isDesktop ? new DiskSounds(project) : new BrowserSounds(project));

/** Follows what the desktop side says about a long job, by its id. */
async function followed<T>(id: string, report: ((fraction: number) => void) | undefined, work: () => Promise<T>): Promise<T> {
  const off = report
    ? await listen<{ id: string; fraction: number }>('sound-progress', (event) => {
        if (event.payload.id === id) report(event.payload.fraction);
      })
    : null;
  try {
    return await work();
  } finally {
    off?.();
  }
}

/** Reads any sound or video file into the project; the waveform picture comes with it. */
export const importSound = (project: string, id: string, token: string, report?: (fraction: number) => void): Promise<SoundShape> =>
  followed(id, report, () => invoke<SoundShape>('sound_import', { token, project, id }));

/** Stops an import or an encoding. */
export const cancelSound = (id: string): Promise<void> => invoke('sound_cancel', { id });

/** A recording as a file for the transcriber. */
export const soundToken = (project: string, id: string): Promise<PickedFile> => invoke<PickedFile>('sound_token', { project, id });

export const revealSounds = (project: string): Promise<void> => invoke('sound_reveal', { project });

/* -------------------------------------------------------------- finished files -- */

export interface OutPlace {
  readonly token: string;
  readonly path: string;
}
/** Asks for a folder (a new one called `name` is made in it) or, with `file`, for one file. */
export const pickOut = (name: string, file = false): Promise<OutPlace | null> => invoke<OutPlace | null>('sound_out_pick', { name, file });
export const writeOut = (token: string, path: string, bytes: Uint8Array, append = false): Promise<void> => invoke('sound_out_write', bytes, { headers: { 'x-out': head({ token, path, append }) } });
/** The size of a file that is in the folder already, or null. */
export const sizeOut = (token: string, path: string): Promise<number | null> => invoke<number | null>('sound_out_size', { token, path });
export const revealOut = (token: string): Promise<void> => invoke('sound_out_reveal', { token });

export interface EncodeJob {
  readonly id: string;
  readonly project: string;
  readonly sound: string;
  readonly token: string;
  readonly path: string;
  readonly format: 'm4b' | 'm4a' | 'opus' | 'ogg' | 'flac';
  readonly bitrate: number;
  readonly tags: readonly (readonly [string, string])[];
  readonly chapters: readonly { readonly start: number; readonly end: number; readonly title: string }[];
  readonly cover?: string;
}
/** Encodes a finished mix with FFmpeg; resolves with the file's size. */
export const encodeOut = (job: EncodeJob, report?: (fraction: number) => void): Promise<number> => followed(job.id, report, () => invoke<number>('sound_encode', { job }));

export { RATE };
