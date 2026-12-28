/** The games of the Game Studio, kept on this computer, and Phaser's reference when it is asked for. */
import { type DocsFile, Reference } from '../../lib/game/docs';
import { type Game, PHASER, type Version } from '../../lib/game/project';
import type { Starter } from '../../lib/game/starters';
import { loadDocument, saveDocument, uid } from '../../lib/kv-store';
import { phaserParts } from '../../platform/phaser';

export interface Kept {
  readonly id: string;
  readonly name: string;
  readonly phaser: Version;
  readonly changed: number;
}
const LIST = 'game:list';
const AT = 'game:at';
const key = (id: string) => `game:project:${id}`;
const store = (id: string) => `game:storage:${id}`;

export const newGame = (g: Omit<Game, 'id' | 'changed'>): Game => ({ ...g, id: uid(), changed: Date.now() });
export const fromStarter = (s: Starter): Game => newGame(s.game());
export const loadList = async (): Promise<Kept[]> => ((await loadDocument<Kept[]>(LIST)) ?? []).filter((k) => typeof k?.id === 'string');
export async function loadGame(id: string): Promise<Game | null> {
  const g = await loadDocument<Game | null>(key(id));
  return g && Array.isArray(g.files) ? g : null;
}
export async function saveGame(g: Game): Promise<Kept[]> {
  await saveDocument(key(g.id), g);
  await saveDocument(AT, g.id);
  const list = [{ id: g.id, name: g.name, phaser: g.phaser, changed: g.changed }, ...(await loadList()).filter((k) => k.id !== g.id)];
  await saveDocument(LIST, list);
  return list;
}
export async function removeGame(id: string): Promise<Kept[]> {
  await saveDocument(key(id), null);
  await saveDocument(store(id), null);
  const list = (await loadList()).filter((k) => k.id !== id);
  await saveDocument(LIST, list);
  return list;
}
export async function lastGame(): Promise<Game | null> {
  const id = await loadDocument<string>(AT);
  return id ? loadGame(id) : null;
}
/** What a game has written into its localStorage. */
export const loadStorage = async (id: string): Promise<Record<string, string>> => (await loadDocument<Record<string, string> | null>(store(id))) ?? {};
export const saveStorage = (id: string, data: Record<string, string> | null): Promise<void> => saveDocument(store(id), data);

const libraries = new Map<string, Promise<Uint8Array>>();
/** Phaser as a game's page loads it. */
export async function library(name: string | null): Promise<Uint8Array | null> {
  if (!name) return null;
  let l = libraries.get(name);
  if (!l) {
    l = phaserParts([name]).then((f) => f[name]);
    l.catch(() => libraries.delete(name));
    libraries.set(name, l);
  }
  return l;
}
const references = new Map<Version, Promise<Reference>>();
export function reference(v: Version): Promise<Reference> {
  let r = references.get(v);
  if (!r) {
    const name = PHASER[v].docs;
    r = phaserParts([name]).then((f) => new Reference(JSON.parse(new TextDecoder().decode(f[name])) as DocsFile));
    r.catch(() => references.delete(v));
    references.set(v, r);
  }
  return r;
}
