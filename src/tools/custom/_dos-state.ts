/** The shelf of DOS programs, kept on this computer, for the DOS Player and the DOS Workshop. */
import type { DosFile } from '../../lib/dos/machine';
import { newSetup, type Setup } from '../../lib/dos/setup';
import { loadDocument, saveDocument, uid } from '../../lib/kv-store';

export interface Program {
  readonly id: string;
  readonly name: string;
  readonly setup: Setup;
  readonly added: number;
  /** Last time it ran. */
  readonly ran?: number;
  readonly size: number;
  /** A picture of its screen, as a data address. */
  readonly picture?: string;
}
const LIST = 'dos:programs';
const filesKey = (id: string) => `dos:files:${id}`;
export const loadShelf = async (): Promise<Program[]> => ((await loadDocument<Program[]>(LIST)) ?? []).filter((p) => typeof p?.id === 'string').map((p) => ({ ...p, setup: newSetup(p.setup) }));
export const loadFiles = async (id: string): Promise<DosFile[]> => (await loadDocument<DosFile[] | null>(filesKey(id))) ?? [];
export const saveFiles = (id: string, files: readonly DosFile[]): Promise<void> => saveDocument(filesKey(id), files);
export const saveShelf = (list: readonly Program[]): Promise<void> => saveDocument(LIST, list);
export async function addProgram(name: string, files: readonly DosFile[], setup: Setup): Promise<Program> {
  const p: Program = { id: uid(), name, setup, added: Date.now(), size: files.reduce((n, f) => n + f.contents.length, 0) };
  await saveFiles(p.id, files);
  await saveShelf([p, ...(await loadShelf())]);
  return p;
}
export async function removeProgram(id: string): Promise<void> {
  await saveDocument(filesKey(id), null);
  await saveShelf((await loadShelf()).filter((p) => p.id !== id));
}
export async function changeProgram(id: string, patch: Partial<Program>): Promise<Program[]> {
  const next = (await loadShelf()).map((p) => (p.id === id ? { ...p, ...patch } : p));
  await saveShelf(next);
  return next;
}
export const sizeText = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} kB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
