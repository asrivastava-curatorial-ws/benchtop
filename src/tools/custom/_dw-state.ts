/** The programs of the DOS Workshop, kept on this computer. */
import { EMPTY, type Lang, langOf, mainOf, type Project, type Source, type Starter } from '../../lib/dos/project';
import { loadDocument, saveDocument, uid } from '../../lib/kv-store';

export interface Kept {
  readonly id: string;
  readonly name: string;
  readonly lang: Lang;
  readonly changed: number;
}
const LIST = 'dosw:list';
const AT = 'dosw:at';
const key = (id: string) => `dosw:project:${id}`;
export const newProject = (name: string, files: readonly Source[], more: Partial<Project> = {}): Project => ({
  id: uid(),
  name,
  files,
  main: mainOf(files),
  model: 'large',
  data: [],
  speed: 'auto',
  changed: Date.now(),
  ...more,
});
export const fromStarter = (s: Starter): Project => newProject(s.name, s.files, { ...(s.model ? { model: s.model } : {}), ...(s.speed ? { speed: s.speed } : {}) });
export const emptyProject = (lang: Lang): Project => newProject('My program', [EMPTY[lang]]);

export const loadList = async (): Promise<Kept[]> => ((await loadDocument<Kept[]>(LIST)) ?? []).filter((k) => typeof k?.id === 'string');
export const loadProject = async (id: string): Promise<Project | null> => {
  const p = await loadDocument<Project | null>(key(id));
  return p && Array.isArray(p.files) && p.files.length ? p : null;
};
export async function saveProject(p: Project): Promise<Kept[]> {
  await saveDocument(key(p.id), p);
  await saveDocument(AT, p.id);
  const list = [{ id: p.id, name: p.name, lang: langOf(p.main) ?? 'c', changed: p.changed }, ...(await loadList()).filter((k) => k.id !== p.id)];
  await saveDocument(LIST, list);
  return list;
}
export async function removeProject(id: string): Promise<Kept[]> {
  await saveDocument(key(id), null);
  const list = (await loadList()).filter((k) => k.id !== id);
  await saveDocument(LIST, list);
  return list;
}
export const lastProject = async (): Promise<Project | null> => {
  const id = await loadDocument<string>(AT);
  return id ? loadProject(id) : null;
};
