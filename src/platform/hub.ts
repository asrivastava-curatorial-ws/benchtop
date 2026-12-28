/**
 * The Benchtop server (src-tauri/src/hub): feeds, forms and catalogues for this computer or the
 * local network, in a process of its own that keeps answering after the window closes. Desktop app only.
 */
import { invoke } from '@tauri-apps/api/core';
import type { Built, Recipe } from '../lib/rss/model';
import { isDesktop } from './index';

export interface HubConfig {
  port: number;
  /** Answer other computers and phones on the local network too. */
  lan: boolean;
  /** Shown on the server's front page. */
  title: string;
  stopOnExit: boolean;
}

export interface HubSite {
  slug: string;
  kind: 'form' | 'catalogue' | 'files';
  title: string;
  description: string;
  listed: boolean;
  /** Visitors can send something. */
  inbox: boolean;
  open: boolean;
  /** Milliseconds since 1970; 0 for no limit. */
  opens: number;
  closes: number;
  limit: number;
  code: string;
  maxMb: number;
  at: number;
}

export interface HubServer {
  pid: number;
  port: number;
  lan: boolean;
  started: number;
  /** window, login or command. */
  by: string;
  /** It answers (false for a moment while it starts). */
  ready: boolean;
}

export interface HubStatus {
  config: HubConfig;
  server: HubServer | null;
  autostart: boolean;
  lanAddress: string | null;
  sites: (HubSite & { entries: number })[];
  feeds: { slug: string; at: number; items: number; problems: string[] }[];
  log: string;
  folder: string;
}

export interface HubEntry {
  id: string;
  received: number;
  token: string;
  data: Record<string, unknown>;
  files: { field: string; name: string; kind: string; size: number }[];
}

export interface HubPage {
  url: string;
  status: number;
  kind: string;
  text: string;
  etag: string;
  modified: string;
}

export const newSite = (more: Partial<HubSite> & Pick<HubSite, 'slug' | 'kind' | 'title'>): HubSite => ({
  description: '',
  listed: true,
  inbox: false,
  open: true,
  opens: 0,
  closes: 0,
  limit: 0,
  code: '',
  maxMb: 20,
  at: 0,
  ...more,
});

/** Tests put a stand-in here, as there is no desktop app in a browser. */
type Call = <T>(command: string, args?: Record<string, unknown> | Uint8Array, headers?: Record<string, string>) => Promise<T>;
declare global {
  var __benchtopHub: Call | undefined;
}
const call: Call = (command, args, headers) => {
  if (globalThis.__benchtopHub) return globalThis.__benchtopHub(command, args, headers);
  if (args instanceof Uint8Array) return invoke(command, args, { headers: headers ?? {} });
  return invoke(command, args);
};
export const hubAvailable = (): boolean => isDesktop || !!globalThis.__benchtopHub;

export const hubStatus = () => call<HubStatus>('hub_status');
export const hubConfigure = (config: HubConfig) => call<HubStatus>('hub_configure', { config });
export const hubStart = () => call<HubStatus>('hub_start');
export const hubStop = () => call<HubStatus>('hub_stop');
export const hubAutostart = (on: boolean) => call<HubStatus>('hub_autostart', { on });

export const hubRecipes = () => call<Recipe[]>('hub_recipes');
export const hubSaveRecipes = (recipes: readonly Recipe[]) => call<void>('hub_save_recipes', { recipes });
/** Makes a feed now, as the server would; `keep` leaves the result for the server. */
export const hubMake = (recipe: Recipe, keep = false) => call<Built>('hub_make', { recipe, keep });
/** The files of a feed written by hand, by format (xml, atom, json); {{base}} stands for the server's address. */
export const hubWriteFeed = (slug: string, files: Record<string, string>) => call<void>('hub_write_feed', { slug, files });
/** The text at a web address, decoded. */
export const hubFetch = (url: string, etag = '', modified = '') => call<HubPage>('hub_fetch', { url, etag, modified });

export interface HubFile {
  path: string;
  data: Uint8Array | string | (() => Promise<Uint8Array | string>);
  /** A file of this name never changes: when it is published already it is not sent again. */
  same?: boolean;
}
/** Publishes a folder of files as one site: all of it, or nothing. */
export async function hubPublish(site: HubSite, files: Iterable<HubFile>, progress?: (done: number) => void): Promise<HubStatus> {
  const id = await call<string>('hub_stage', { site });
  let done = 0;
  for (const f of files) {
    const headers = { 'x-id': id, 'x-name': encodeURIComponent(f.path) };
    const there =
      f.same &&
      (await call<void>('hub_put', new Uint8Array(), { ...headers, 'x-same': '1' }).then(
        () => true,
        () => false,
      ));
    if (!there) {
      const data = typeof f.data === 'function' ? await f.data() : f.data;
      await call<void>('hub_put', typeof data === 'string' ? new TextEncoder().encode(data) : data, headers);
    }
    progress?.(++done);
  }
  return call<HubStatus>('hub_publish', { id });
}
export const hubSetSite = (site: HubSite) => call<HubStatus>('hub_set_site', { site });
export const hubUnpublish = (slug: string, entries: boolean) => call<HubStatus>('hub_unpublish', { slug, entries });
export const hubInbox = (slug: string) => call<HubEntry[]>('hub_inbox', { slug });
export const hubInboxFile = async (slug: string, id: string, n: number): Promise<Uint8Array> => new Uint8Array(await call<ArrayBuffer>('hub_inbox_file', { slug, id, index: n }));
export const hubInboxRemove = (slug: string, ids: readonly string[]) => call<number>('hub_inbox_remove', { slug, ids });

/** Where the server answers: this computer, then the network. */
export function hubAddresses(s: HubStatus): string[] {
  const port = s.server?.port ?? s.config.port;
  const lan = s.server ? s.server.lan : s.config.lan;
  return [...(lan && s.lanAddress ? [`http://${s.lanAddress}:${port}`] : []), `http://127.0.0.1:${port}`];
}
