/** Briefcase on the desktop side (src-tauri/src/briefcase.rs). */
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { Done, Scan, Stat } from '../lib/briefcase';
import { isDesktop } from './index';

const need = () => {
  if (!isDesktop) throw new Error('Briefcase works with folders on this computer, so it needs the desktop app.');
};

export interface Added {
  readonly name: string;
  readonly original: string;
  readonly kind: 'file' | 'folder';
  readonly files: Readonly<Record<string, { size: number; modified: number; copyModified: number; hash: string }>>;
}

export interface AddReport {
  readonly added: readonly Added[];
  readonly failed: readonly (readonly [string, string])[];
}

export interface FileRef {
  readonly side: 'copy' | 'original';
  readonly name: string;
  readonly original: string;
  readonly rel: string;
}

export interface Op {
  readonly kind: string;
  readonly name: string;
  readonly original: string;
  readonly rel: string;
}

export async function loadList(token: string): Promise<string | null> {
  need();
  return invoke<string | null>('briefcase_load', { token });
}

export async function saveList(token: string, json: string): Promise<void> {
  need();
  await invoke('briefcase_save', { token, json });
}

export async function addToBriefcase(token: string, id: string, folder: boolean): Promise<AddReport> {
  need();
  return invoke<AddReport>('briefcase_add', { token, id, folder });
}

export async function allowOriginal(id: string, folder: boolean): Promise<string | null> {
  need();
  return invoke<string | null>('briefcase_grant', { id, folder });
}

export async function scanBriefcase(token: string, id: string, items: readonly { name: string; original: string; kind: string }[]): Promise<Scan[]> {
  need();
  const raw = await invoke<{ copy: { exists: boolean; files: Record<string, Stat> }; original: Scan['original'] }[]>('briefcase_scan', { token, id, items });
  return raw;
}

export async function hashFiles(token: string, id: string, files: readonly FileRef[]): Promise<(string | null)[]> {
  need();
  return invoke<(string | null)[]>('briefcase_hash', { token, id, files });
}

export async function applySteps(token: string, id: string, ops: readonly Op[]): Promise<Done[]> {
  need();
  return invoke<Done[]>('briefcase_apply', { token, id, ops });
}

export async function revealInBriefcase(token: string, id: string, file: FileRef): Promise<void> {
  need();
  await invoke('briefcase_reveal', { token, id, file });
}

export async function computerName(): Promise<string> {
  return isDesktop ? invoke<string>('briefcase_host') : 'this computer';
}

export function onBriefcaseProgress(handler: (p: { done: number; total: number; name: string }) => void): Promise<UnlistenFn> {
  if (!isDesktop) return Promise.resolve(() => undefined);
  return listen<{ done: number; total: number; name: string }>('briefcase-progress', (e) => handler(e.payload));
}
