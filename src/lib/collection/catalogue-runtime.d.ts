import type { Public } from './catalogue';

export const STYLE: string;
export const WORDS: Record<string, Record<string, string>>;
export function free(copy: { s: string }): boolean;
export function openCatalogue(root: HTMLElement, how: { data?: Public; url?: string; pictures?: Record<string, string>; server?: boolean; preview?: boolean; on: string }): void;
