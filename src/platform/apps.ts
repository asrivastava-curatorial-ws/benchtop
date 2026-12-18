/**
 * Bundled web apps (editors and studios built from their own source, see
 * scripts/vendor-apps.mjs) and Adminer.  The desktop app serves the bundled apps
 * on an origin of their own (benchtopapp://localhost, or http://benchtopapp.localhost
 * on Windows), so they cannot reach Benchtop's pages or its bridge to the
 * computer; the web version serves them from ./apps/.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isDesktop } from './index';

export interface BundledApp {
  readonly id: string;
  readonly name: string;
  readonly licence: string;
  readonly homepage: string;
  readonly entry: string;
  readonly version?: string;
  readonly commit?: string;
  readonly licenceFile?: string;
}

/** Where the bundled apps are served from, ending in "/". */
export function appBase(): string {
  if (isDesktop) {
    const { protocol, hostname } = location;
    if (protocol === 'tauri:') return 'benchtopapp://localhost/';
    if ((protocol === 'http:' || protocol === 'https:') && hostname === 'tauri.localhost') return `${protocol}//benchtopapp.localhost/`;
  }
  // The web version, and the development server (which serves vendor-dist/apps at /apps/).
  return new URL('apps/', document.baseURI).href;
}

export const appUrl = (id: string, entry = 'index.html'): string => `${appBase()}${id}/${entry}`;

let index: Promise<readonly BundledApp[]> | undefined;

/** The bundled apps in this build (empty when it was made without `pnpm vendor`). */
export function bundledApps(): Promise<readonly BundledApp[]> {
  index ??= (async () => {
    try {
      if (isDesktop) return ((await invoke<BundledApp[] | null>('apps_index')) ?? []) as readonly BundledApp[];
      const response = await fetch(new URL('index.json', appBase()));
      return response.ok ? ((await response.json()) as BundledApp[]) : [];
    } catch {
      return [];
    }
  })();
  return index;
}

/** Opens a tool in a window of its own (desktop, maximised if asked), or in a new browser tab. */
export async function openToolWindow(toolId: string, title: string, options: { readonly maximized?: boolean } = {}): Promise<void> {
  if (isDesktop) {
    await invoke('tool_window', { tool: toolId, title, maximized: options.maximized ?? false });
    return;
  }
  window.open(`${location.pathname}${location.search}#/window/${toolId}`, '_blank', 'noopener');
}

/** Files saved by a bundled app go to the Downloads folder; this reports where. */
export function onAppDownload(handler: (path: string | null, success: boolean) => void): Promise<UnlistenFn> {
  if (!isDesktop) return Promise.resolve(() => undefined);
  return listen<{ path: string | null; success: boolean }>('app-download', (event) => handler(event.payload.path, event.payload.success));
}

/* ----------------------------------------------------------------- Adminer -- */

export interface AdminerInfo {
  readonly url: string;
  /** What Adminer accepts as the SQLite password in this session. */
  readonly password: string;
}

export interface PhpInfo {
  readonly php: string | null;
  /** Where that PHP comes from: "bundled" (Benchtop's own), "system" or "BENCHTOP_PHP". */
  readonly source: string | null;
  readonly version: string | null;
  readonly extensions: readonly (readonly [string, boolean])[];
  readonly bundled: boolean;
  readonly running: AdminerInfo | null;
}

export class NeedsDesktop extends Error {
  constructor() {
    super('Adminer runs a PHP program on this computer, so it needs the Benchtop desktop app.');
  }
}

export async function adminerCheck(): Promise<PhpInfo> {
  if (!isDesktop) throw new NeedsDesktop();
  return invoke<PhpInfo>('adminer_check');
}

export async function adminerStart(): Promise<AdminerInfo> {
  if (!isDesktop) throw new NeedsDesktop();
  return invoke<AdminerInfo>('adminer_start');
}

export async function adminerStop(): Promise<void> {
  if (isDesktop) await invoke('adminer_stop');
}

export async function adminerWindow(): Promise<void> {
  if (!isDesktop) throw new NeedsDesktop();
  await invoke('adminer_window');
}
