/** The list of setups for DOSBox-X, shared by its tool and the DOS Player. */
import type { DosFile } from '../../lib/dos/machine';
import { toX, type XSetup, xConf } from '../../lib/dos/setup-x';
import { loadDocument, saveDocument, uid } from '../../lib/kv-store';
import { dosXPut, dosXStart, dosXStatus } from '../../platform/dosboxx';
import { notify } from '../../ui/toast';
import type { Program } from './_dos-state';

const LIST = 'dos:x-setups';
export const loadX = async (): Promise<XSetup[]> => ((await loadDocument<XSetup[]>(LIST)) ?? []).filter((x) => typeof x?.id === 'string');
export const saveX = (list: readonly XSetup[]): Promise<void> => saveDocument(LIST, list);

/** Puts a program of the shelf into a folder of its own, adds it to DOSBox-X's list, and starts it. */
export async function openInDosboxX(p: Program, files: readonly DosFile[]): Promise<void> {
  const status = await dosXStatus();
  if (!status.path) throw new Error('DOSBox-X is not on this computer. The tool “DOSBox-X” says how to get it.');
  const list = await loadX();
  const id = `p-${p.id}`;
  const known = list.find((x) => x.id === id);
  const setup = known ?? toX(id || uid(), p.name, p.setup);
  // Files that are there already have been played on: they stay as they are.
  if (!known) {
    await dosXPut(id, files);
    await saveX([setup, ...list]);
  }
  await dosXStart(id, xConf(setup));
  notify(known ? 'Started with what was saved there.' : 'It is in the list of the tool “DOSBox-X” now, with files of its own.');
}
