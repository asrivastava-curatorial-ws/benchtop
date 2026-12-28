/** RSS Studio: what its views share. */
import type { Recipe } from '../../lib/rss/model';
import type { Choice, Head, Library, Subscription, Text } from '../../lib/rss/reader';
import type { WrittenFeed } from '../../lib/rss/write';
import type { HubPage, HubStatus } from '../../platform/hub';

export type RssView = 'read' | 'make' | 'check' | 'digest' | 'wall' | 'server';

/** A feed made here: mixed from others, taken from a page, or written by hand. */
export interface Made {
  recipe: Recipe;
  /** Written by hand: what is in it. */
  written: WrittenFeed | null;
}

export interface Rss {
  library: Library;
  setLibrary: (next: (l: Library) => Library) => void;
  heads: Head[];
  setHeads: (next: (h: Head[]) => Head[]) => void;
  textsOf: (feed: string) => Promise<Record<string, Text>>;
  setText: (feed: string, id: string, patch: Partial<Text>) => Promise<void>;
  /** Subscribes, without asking twice for the same address; gives back the feed's id. */
  subscribe: (list: readonly (Partial<Subscription> & { url: string })[]) => string[];
  remove: (ids: readonly string[]) => void;
  update: (ids?: readonly string[]) => Promise<void>;
  updating: { done: number; all: number } | null;
  stop: () => void;
  made: Made[];
  setMade: (next: (m: Made[]) => Made[]) => void;
  hub: HubStatus | null;
  setHub: (s: HubStatus) => void;
  go: (view: RssView) => void;
  /** Hands a text to the Check view. */
  check: (what: { name: string; text: string; url?: string; type?: string }) => void;
  checked: { name: string; text: string; url?: string; type?: string } | null;
  choice: Choice;
  setChoice: (c: Choice) => void;
}

export type Fetcher = (url: string, etag?: string, modified?: string) => Promise<HubPage>;

export const ago = (at: number, now = Date.now()): string => {
  const m = Math.round((now - at) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)} h ago`;
  if (m < 7 * 24 * 60) return `${Math.round(m / 1440)} days ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' });
};
export const when = (at: number): string => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
