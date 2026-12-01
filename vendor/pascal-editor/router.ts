/**
 * The pages of the standalone app, kept in the location hash (#/ and #/project/<id>) so the
 * editor works from files in any folder, as Benchtop serves it.
 */
import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
let version = 0;

const emit = () => {
  version++;
  for (const listener of listeners) listener();
};
window.addEventListener('hashchange', emit);

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current page as a path with its query, such as "/project/abc?view=2d". */
export function currentHref(): string {
  return location.hash.replace(/^#/, '') || '/';
}

type Href = string | { pathname?: string | null; query?: Record<string, string | number | boolean | undefined> | null; search?: string | null; hash?: string | null };

/** An app-relative path for a Next.js href, a relative "?query" or an object. */
export function toPath(href: Href): string {
  if (typeof href !== 'string') {
    const query = href.query
      ? `?${new URLSearchParams(Object.entries(href.query).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]]))).toString()}`
      : (href.search ?? '');
    return `${href.pathname ?? currentHref().split('?')[0]}${query}`;
  }
  if (href.startsWith('#')) return currentHref();
  if (href.startsWith('?')) return `${currentHref().split('?')[0]}${href}`;
  return href.startsWith('/') ? href : `/${href}`;
}

export function navigate(href: Href, replace = false): void {
  const target = `#${toPath(href)}`;
  if (replace) history.replaceState(null, '', target);
  else history.pushState(null, '', target);
  emit();
}

export const refresh = emit;

/** The current path and query, re-rendering on every change (and on refresh). */
export function useHref(): { path: string; search: string; version: number } {
  const snapshot = useSyncExternalStore(subscribe, () => `${version}\n${currentHref()}`);
  const [count, href] = snapshot.split('\n') as [string, string];
  const [path = '/', search = ''] = href.split('?');
  return { path, search, version: Number(count) };
}
