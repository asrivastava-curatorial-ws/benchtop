/** DOSBox-X as a program of its own (src-tauri/src/dosbox_x.rs). Desktop app only. */
import { invoke } from '@tauri-apps/api/core';
import type { DosFile } from '../lib/dos/machine';
import { isDesktop } from './index';

export interface DosXStatus {
  /** The program, or null when there is none. */
  path: string | null;
  /** It came with Benchtop. */
  bundled: boolean;
  running: string[];
  folder: string;
}
type Call = <T>(command: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>) => Promise<T>;
declare global {
  /** Tests put a stand-in here. */
  var __benchtopDosX: Call | undefined;
}
const call: Call = (command, args, headers) => {
  if (globalThis.__benchtopDosX) return globalThis.__benchtopDosX(command, args, headers);
  return args instanceof Uint8Array ? invoke(command, args, { headers: headers ?? {} }) : invoke(command, args);
};
export const dosXAvailable = (): boolean => isDesktop || !!globalThis.__benchtopDosX;
export const dosXStatus = () => call<DosXStatus>('dosx_status');
export const dosXPick = (folder: boolean) => call<string[]>('dosx_pick', { folder });
export async function dosXPut(id: string, files: readonly DosFile[]): Promise<void> {
  for (const f of files) await call<void>('dosx_put', f.contents, { 'x-id': id, 'x-name': encodeURIComponent(f.path) });
}
/** {{files}} in the settings stands for the folder with the files that were put there. */
export const dosXStart = (id: string, conf: string) => call<void>('dosx_start', { id, conf });
export const dosXStop = (id: string) => call<void>('dosx_stop', { id });
export const dosXMessages = (id: string) => call<string>('dosx_messages', { id });
export const dosXRemove = (id: string) => call<void>('dosx_remove', { id });
