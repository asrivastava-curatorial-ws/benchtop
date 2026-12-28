/** The Video Studio's engine (src-tauri/src/film): films by an id, whole frames, and the finished film. */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { Scene } from '../lib/video-studio/scene';
import type { PickedFile } from './ai';

export interface FilmShape {
  kind: 'film' | 'picture' | 'sound';
  width: number;
  height: number;
  seconds: number;
  fps: number;
  audio: boolean;
  alpha: boolean;
  hdr: boolean;
  codec: string;
}
export interface FilmFile {
  id: string;
  name: string;
  folder: string;
  missing: boolean;
  /** A light copy for editing is there. */
  light: boolean;
  shape: FilmShape;
}
const head = (value: unknown) => encodeURIComponent(JSON.stringify(value));

export const addFilms = (tokens: readonly string[]): Promise<(FilmFile | { error: string })[]> => invoke('film_add', { tokens });
export const openFilms = (ids: readonly string[]): Promise<FilmFile[]> => invoke('film_open', { ids });
export const findFilm = (id: string, token: string): Promise<FilmFile> => invoke('film_find', { id, token });
/** No project uses these any more: what the studio kept for them goes. */
export const dropFilms = (ids: readonly string[]): Promise<void> => invoke('film_drop', { ids });
export const filmToken = (id: string): Promise<PickedFile> => invoke('film_token', { id });

export const putStill = (id: string, width: number, height: number, rgba: Uint8ClampedArray): Promise<void> =>
  invoke('film_thing', new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength), { headers: { 'x-thing': head({ id, kind: 'still', width, height }) } });
export const putTable = (id: string, size: number, data: Float32Array): Promise<void> =>
  invoke('film_thing', new Uint8Array(data.buffer, data.byteOffset, data.byteLength), { headers: { 'x-thing': head({ id, kind: 'table', width: size, height: 0 }) } });
export const forgetThings = (ids: readonly string[]): Promise<void> => invoke('film_forget', { ids });
export const restFilms = (): Promise<void> => invoke('film_rest');

export const filmFrame = async (scene: Scene, seed: number): Promise<Uint8ClampedArray> => new Uint8ClampedArray(await invoke<ArrayBuffer>('film_frame', { scene, seed }));
export const filmThumb = async (id: string, at: number, height: number): Promise<Blob> => new Blob([await invoke<ArrayBuffer>('film_thumb', { id, at, height })], { type: 'image/jpeg' });

/** Follows what is said about a long job. */
async function followed<T>(id: string, report: (part: number) => void, work: () => Promise<T>): Promise<T> {
  const off = await listen<{ id: string; fraction: number }>('film-progress', (e) => {
    if (e.payload.id === id) report(e.payload.fraction);
  });
  try {
    return await work();
  } finally {
    off();
  }
}
export const lightCopy = (id: string, on: boolean, report: (part: number) => void = () => {}): Promise<boolean> => followed(id, report, () => invoke('film_light', { id, on }));
export type Making = { kind: 'steady'; smooth: number } | { kind: 'smooth'; times: number };
export const makeFilm = (id: string, how: Making, report: (part: number) => void): Promise<FilmFile> => followed(id, report, () => invoke('film_make', { id, how }));
export const findCuts = (id: string, from: number, to: number, sharp: number): Promise<number[]> => invoke('film_cuts', { id, from, to, sharp });
export interface Spot {
  at: number;
  step: number;
  count: number;
  x: number;
  y: number;
  w: number;
  h: number;
}
export const followSpot = (job: string, id: string, spot: Spot, report: (part: number) => void): Promise<[number, number, number][]> =>
  followed(job, report, () => invoke('film_follow', { job, id, spot }));
/** Stops a long job, or an export. */
export const stopFilm = (id: string): Promise<void> => invoke('film_stop', { id });

export interface ExportJob {
  width: number;
  height: number;
  rate: readonly [number, number];
  frames: number;
  format: string;
  quality: number;
  bitrate: number;
  encoder: string;
  alpha: boolean;
  soundRate: number;
  tags: readonly (readonly [string, string])[];
  chapters: readonly { start: number; end: number; title: string }[];
}
export const filmWays = (): Promise<{ formats: string[]; cards: [string, string][] }> => invoke('film_ways');
export const beginFilm = (job: ExportJob, token: string, sound: readonly [string, string] | null): Promise<string> => invoke('film_export_begin', { job, place: { token, sound } });
export const filmFrames = (id: string, first: number, scenes: readonly Scene[]): Promise<void> => invoke('film_export_frames', { id, first, scenes });
export const endFilm = (id: string): Promise<number> => invoke('film_export_end', { id });
