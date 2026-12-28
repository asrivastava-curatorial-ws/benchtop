/**
 * Benchtop's LanguageTool server (src-tauri/src/languagetool): languages downloaded on request,
 * a Java runtime found or downloaded, and LanguageTool's own HTTP server for this computer or the
 * local network. Desktop app only.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isDesktop } from './index';

export interface LtConfig {
  port: number;
  /** Answer other computers on the local network too. */
  lan: boolean;
  /** Web pages allowed to call the server from a browser ("*" for any). */
  origins: string;
  memoryMb: number;
  /** A folder of LanguageTool n-gram data, or "". */
  ngrams: string;
  /** A Java program to use, or "" to find one. */
  java: string;
  /** A LanguageTool folder of your own (with languagetool-server.jar), or "". */
  folder: string;
  /** A Maven repository to download from first, or "". */
  mirror: string;
  stopOnExit: boolean;
  /** 0 keeps LanguageTool's limit. */
  maxTextLength: number;
}

export interface LtLanguage {
  code: string;
  name: string;
  /** [code, name] of each variant, such as ['en-GB', 'English (GB)']. */
  variants: [string, string][];
  /** Bytes of its own files; the core comes on top, once. */
  size: number;
  /** Chosen, or installed because LanguageTool needs it. */
  installed: boolean;
  /** Chosen by you (and so removable). */
  chosen: boolean;
  /** Installed with any language, because LanguageTool needs it to run. */
  required: boolean;
}

export interface LtJava {
  path: string;
  version: number;
  source: string;
}

export interface LtServer {
  pid: number;
  javaPid: number;
  port: number;
  lan: boolean;
  started: number;
  /** window, login or command. */
  by: string;
  version: string;
  /** It answers (false while LanguageTool is still loading). */
  ready: boolean;
}

export interface LtStatus {
  version: string;
  languages: LtLanguage[];
  /** The core and the languages LanguageTool needs: what the first language brings with it. */
  coreSize: number;
  installed: string[];
  java: LtJava | null;
  javaProblem: string | null;
  javaDownload: number | null;
  javaName: string;
  javaLicence: string;
  server: LtServer | null;
  /** Bytes still to download for the installed languages. */
  missing: number;
  otherServer: boolean;
  config: LtConfig;
  autostart: boolean;
  lanAddress: string | null;
  folder: string;
  log: string;
}

export interface LtProgress {
  stage: 'downloading' | 'unpacking' | 'done' | 'error' | 'cancelled';
  received: number;
  total: number;
  file: string;
  message?: string | null;
}

export class DesktopOnly extends Error {
  constructor() {
    super('The LanguageTool server runs Java on this computer, so it needs the Benchtop desktop app.');
    this.name = 'DesktopOnly';
  }
}

const need = () => {
  if (!isDesktop) throw new DesktopOnly();
};

export async function ltStatus(refresh = false): Promise<LtStatus> {
  need();
  return invoke<LtStatus>('lt_status', { refresh });
}

export async function ltConfigure(config: LtConfig): Promise<LtStatus> {
  need();
  return invoke<LtStatus>('lt_configure', { config });
}

export async function ltInstall(languages: readonly string[], java: boolean): Promise<LtStatus> {
  need();
  return invoke<LtStatus>('lt_install', { languages, java });
}

export async function ltCancel(): Promise<void> {
  if (isDesktop) await invoke('lt_cancel');
}

export async function ltRemove(languages: readonly string[]): Promise<LtStatus> {
  need();
  return invoke<LtStatus>('lt_remove', { languages });
}

export async function ltStart(): Promise<LtStatus> {
  need();
  return invoke<LtStatus>('lt_start');
}

export async function ltStop(): Promise<LtStatus> {
  need();
  return invoke<LtStatus>('lt_stop');
}

export async function ltAutostart(on: boolean): Promise<LtStatus> {
  need();
  return invoke<LtStatus>('lt_autostart', { on });
}

/** LanguageTool's /v2/check, on any server (this computer's, another on the network). */
export async function ltCheck(server: string, params: Record<string, string>): Promise<unknown> {
  need();
  return invoke('lt_check', { server, params });
}

export async function ltLanguages(server: string): Promise<{ name: string; code: string; longCode: string }[]> {
  need();
  return invoke('lt_languages', { server });
}

export function onLtProgress(handler: (progress: LtProgress) => void): Promise<UnlistenFn> {
  if (!isDesktop) return Promise.resolve(() => undefined);
  return listen<LtProgress>('languagetool-download', (event) => handler(event.payload));
}
