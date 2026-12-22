/**
 * Briefcase: copies of files and folders linked to their originals, updated
 * both ways as Windows Briefcase did.  This module holds the briefcase's list
 * (stored in the briefcase as .benchtop-briefcase/briefcase.json) and works out
 * what to do for each file from how its copy and its original compare with
 * how both were at the last update.  The desktop side (src-tauri/src/briefcase.rs)
 * looks at the files and copies them.
 */

export const BRIEFCASE_FORMAT = 'benchtop-briefcase';

/** How a file was, on both sides, when it was last updated. */
export interface FileRecord {
  readonly size: number;
  /** The original's modified time then (ms). */
  readonly modified: number;
  /** The copy's modified time then (ms); file systems keep times differently. */
  readonly copyModified: number;
  /** BLAKE3 of the contents. */
  readonly hash: string;
}

export interface Item {
  readonly id: string;
  readonly kind: 'file' | 'folder';
  /** Its name in the briefcase. */
  readonly name: string;
  /** The original's full path on the computer it came from. */
  readonly original: string;
  /** That computer's name. */
  readonly host: string;
  readonly added: number;
  readonly synced: number;
  /** Files by their path inside the item ("" for a file item). */
  readonly files: Readonly<Record<string, FileRecord>>;
}

export interface Briefcase {
  readonly format: typeof BRIEFCASE_FORMAT;
  readonly version: 1;
  readonly id: string;
  readonly name: string;
  readonly created: number;
  readonly items: readonly Item[];
}

export const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

export function newBriefcase(name: string): Briefcase {
  return { format: BRIEFCASE_FORMAT, version: 1, id: newId(), name: name || 'Briefcase', created: Date.now(), items: [] };
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A briefcase's list from its JSON, checked; damaged entries are dropped. */
export function readBriefcase(text: string): Briefcase {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This briefcase’s list is damaged (it is not JSON).');
  }
  if (!isObj(data) || data.format !== BRIEFCASE_FORMAT) throw new Error('This folder holds something else’s list, not a briefcase’s.');
  if (num(data.version) > 1) throw new Error('This briefcase was made by a newer Benchtop. Update Benchtop to open it.');
  const id = str(data.id);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) throw new Error('This briefcase’s list is damaged (its id is not valid).');
  const items: Item[] = [];
  for (const raw of Array.isArray(data.items) ? data.items : []) {
    if (!isObj(raw)) continue;
    const name = str(raw.name);
    const original = str(raw.original);
    if (!name || name.includes('/') || name.includes('\\') || !original) continue;
    const files: Record<string, FileRecord> = {};
    if (isObj(raw.files))
      for (const [rel, r] of Object.entries(raw.files)) {
        if (!isObj(r) || rel.split('/').some((part) => part === '..' || part === '.') || rel.startsWith('/')) continue;
        files[rel] = { size: num(r.size), modified: num(r.modified), copyModified: num(r.copyModified), hash: str(r.hash) };
      }
    items.push({ id: str(raw.id) || newId(), kind: raw.kind === 'folder' ? 'folder' : 'file', name, original, host: str(raw.host), added: num(raw.added), synced: num(raw.synced), files });
  }
  return { format: BRIEFCASE_FORMAT, version: 1, id, name: str(data.name) || 'Briefcase', created: num(data.created), items };
}

export const writeBriefcase = (b: Briefcase) => JSON.stringify(b, null, 1);

/* ---------------------------------------------------------- comparing -- */

export interface Stat {
  readonly size: number;
  readonly modified: number;
}

/** How an item's copy and original are now (from the desktop side). */
export interface Scan {
  readonly copy: { readonly exists: boolean; readonly files: Readonly<Record<string, Stat>> };
  readonly original: { readonly allowed: boolean; readonly available: boolean; readonly exists: boolean; readonly files: Readonly<Record<string, Stat>> };
}

type Side = 'copy' | 'original';

/** What happened to one side of a file since the last update. */
export type Change = 'same' | 'changed' | 'maybe' | 'deleted' | 'new' | 'absent';

export function sideChange(now: Stat | undefined, record: FileRecord | undefined, side: Side): Change {
  if (!now) return record ? 'deleted' : 'absent';
  if (!record) return 'new';
  if (now.size !== record.size) return 'changed';
  return now.modified === (side === 'copy' ? record.copyModified : record.modified) ? 'same' : 'maybe';
}

export const hashKey = (side: Side, item: string, rel: string) => `${side}\u0000${item}\u0000${rel}`;

export interface HashNeed {
  readonly side: Side;
  readonly item: Item;
  readonly rel: string;
}

const relsOf = (item: Item, scan: Scan) => [...new Set([...Object.keys(item.files), ...Object.keys(scan.copy.files), ...Object.keys(scan.original.files)])].sort();

const comparable = (scan: Scan) => scan.original.allowed && scan.original.available && scan.copy.exists && scan.original.exists;

/**
 * The files whose contents must be hashed before deciding: a modified time
 * that moved with the size unchanged, and files changed or new on both sides
 * with the same size (they may have changed the same way).
 */
export function hashesNeeded(b: Briefcase, scans: ReadonlyMap<string, Scan>): HashNeed[] {
  const out: HashNeed[] = [];
  for (const item of b.items) {
    const scan = scans.get(item.id);
    if (!scan || !comparable(scan)) continue;
    for (const rel of relsOf(item, scan)) {
      const rec = item.files[rel];
      const c = scan.copy.files[rel];
      const o = scan.original.files[rel];
      const cc = sideChange(c, rec, 'copy');
      const oc = sideChange(o, rec, 'original');
      if (cc === 'maybe') out.push({ side: 'copy', item, rel });
      if (oc === 'maybe') out.push({ side: 'original', item, rel });
      const both = (cc === 'changed' || cc === 'new') && (oc === 'changed' || oc === 'new');
      if (both && c && o && c.size === o.size) {
        out.push({ side: 'copy', item, rel }, { side: 'original', item, rel });
      }
    }
  }
  return out;
}

export type Action = 'none' | 'to-original' | 'to-copy' | 'trash-original' | 'trash-copy' | 'record' | 'forget' | 'unlink' | 'restore-copy' | 'restore-original' | 'skip';

export type Status =
  | 'same'
  | 'copy-changed'
  | 'original-changed'
  | 'both-changed'
  | 'copy-deleted'
  | 'original-deleted'
  | 'copy-deleted-original-changed'
  | 'original-deleted-copy-changed'
  | 'both-deleted'
  | 'new-in-copy'
  | 'new-in-original'
  | 'new-on-both'
  | 'copy-missing'
  | 'original-missing'
  | 'unavailable'
  | 'not-allowed';

export const STATUS_TEXT: Record<Status, string> = {
  same: 'Up to date',
  'copy-changed': 'Copy changed',
  'original-changed': 'Original changed',
  'both-changed': 'Both changed',
  'copy-deleted': 'Deleted from the briefcase',
  'original-deleted': 'Original deleted',
  'copy-deleted-original-changed': 'Deleted from the briefcase; original changed',
  'original-deleted-copy-changed': 'Original deleted; copy changed',
  'both-deleted': 'Deleted on both sides',
  'new-in-copy': 'New in the briefcase',
  'new-in-original': 'New beside the original',
  'new-on-both': 'New on both sides',
  'copy-missing': 'Copy missing from the briefcase',
  'original-missing': 'Original missing',
  unavailable: 'Original not here',
  'not-allowed': 'Needs your permission',
};

export const ACTION_TEXT: Record<Action, string> = {
  none: 'Nothing to do',
  'to-original': 'Replace the original with the copy',
  'to-copy': 'Replace the copy with the original',
  'trash-original': 'Move the original to the trash',
  'trash-copy': 'Move the copy to the trash',
  record: 'Note that they match',
  forget: 'Forget the file',
  unlink: 'Stop keeping it in step (split from the original)',
  'restore-copy': 'Put a fresh copy in the briefcase',
  'restore-original': 'Put the copy back where the original was',
  skip: 'Skip for now',
};

/** Whether an action changes files (rather than only the briefcase's list). */
export const touchesFiles = (a: Action) => a === 'to-original' || a === 'to-copy' || a === 'trash-original' || a === 'trash-copy' || a === 'restore-copy' || a === 'restore-original';

export interface Row {
  readonly item: string;
  /** The file inside the item ("" for the item as a whole). */
  readonly rel: string;
  readonly status: Status;
  readonly action: Action;
  readonly choices: readonly Action[];
  readonly copy?: Stat;
  readonly original?: Stat;
  /** The contents' hash, when known to be the same on both sides. */
  readonly hash?: string;
}

const decide = (status: Status, base: Omit<Row, 'status' | 'action' | 'choices'>, action: Action, choices: readonly Action[]): Row => ({ ...base, status, action, choices });

/**
 * What to do with every file: the copy's change and the original's change
 * since the last update decide it, as Windows Briefcase did.  A file changed
 * on both sides (differently) is skipped until the person chooses.
 */
export function plan(b: Briefcase, scans: ReadonlyMap<string, Scan>, hashes: ReadonlyMap<string, string | null>): Row[] {
  const rows: Row[] = [];
  for (const item of b.items) {
    const scan = scans.get(item.id);
    if (!scan) continue;
    const whole = { item: item.id, rel: '' };
    if (!scan.original.allowed) {
      rows.push(decide(scan.original.available ? 'not-allowed' : 'unavailable', whole, 'none', []));
      continue;
    }
    if (!scan.original.available) {
      rows.push(decide('unavailable', whole, 'none', []));
      continue;
    }
    if (!scan.copy.exists && !scan.original.exists) {
      rows.push(decide('both-deleted', whole, 'unlink', ['unlink', 'skip']));
      continue;
    }
    if (!scan.copy.exists) {
      rows.push(decide('copy-missing', whole, 'unlink', ['unlink', 'restore-copy', 'skip']));
      continue;
    }
    if (!scan.original.exists) {
      rows.push(decide('original-missing', whole, 'skip', ['restore-original', 'unlink', 'skip']));
      continue;
    }
    for (const rel of relsOf(item, scan)) {
      const rec = item.files[rel];
      const c = scan.copy.files[rel];
      const o = scan.original.files[rel];
      const resolve = (side: Side, change: Change): Change => {
        if (change !== 'maybe') return change;
        const h = hashes.get(hashKey(side, item.id, rel));
        return h && rec && h === rec.hash ? 'same' : 'changed';
      };
      const cc = resolve('copy', sideChange(c, rec, 'copy'));
      const oc = resolve('original', sideChange(o, rec, 'original'));
      const base = { item: item.id, rel, ...(c ? { copy: c } : {}), ...(o ? { original: o } : {}) };
      const hc = hashes.get(hashKey('copy', item.id, rel));
      const ho = hashes.get(hashKey('original', item.id, rel));
      const sameContents = !!hc && hc === ho;
      if (cc === 'same' && oc === 'same') {
        // Unchanged; a moved modified time is written down so the file is not hashed again.
        const moved = !!rec && ((c && c.modified !== rec.copyModified) || (o && o.modified !== rec.modified));
        rows.push(decide('same', { ...base, ...(rec ? { hash: rec.hash } : {}) }, moved ? 'record' : 'none', []));
      } else if (cc === 'changed' && oc === 'same') rows.push(decide('copy-changed', base, 'to-original', ['to-original', 'to-copy', 'skip']));
      else if (cc === 'same' && oc === 'changed') rows.push(decide('original-changed', base, 'to-copy', ['to-copy', 'to-original', 'skip']));
      else if (cc === 'changed' && oc === 'changed') {
        if (sameContents) rows.push(decide('same', { ...base, hash: hc }, 'record', []));
        else rows.push(decide('both-changed', base, 'skip', ['to-original', 'to-copy', 'skip']));
      } else if (cc === 'deleted' && oc === 'same') rows.push(decide('copy-deleted', base, 'trash-original', ['trash-original', 'to-copy', 'skip']));
      else if (cc === 'same' && oc === 'deleted') rows.push(decide('original-deleted', base, 'trash-copy', ['trash-copy', 'to-original', 'skip']));
      else if (cc === 'deleted' && oc === 'changed') rows.push(decide('copy-deleted-original-changed', base, 'skip', ['to-copy', 'trash-original', 'skip']));
      else if (cc === 'changed' && oc === 'deleted') rows.push(decide('original-deleted-copy-changed', base, 'skip', ['to-original', 'trash-copy', 'skip']));
      else if (cc === 'deleted' && oc === 'deleted') rows.push(decide('both-deleted', base, 'forget', ['forget']));
      else if (cc === 'new' && oc === 'absent') rows.push(decide('new-in-copy', base, 'to-original', ['to-original', 'trash-copy', 'skip']));
      else if (cc === 'absent' && oc === 'new') rows.push(decide('new-in-original', base, 'to-copy', ['to-copy', 'trash-original', 'skip']));
      else if (cc === 'new' && oc === 'new') {
        if (sameContents) rows.push(decide('same', { ...base, hash: hc }, 'record', []));
        else rows.push(decide('new-on-both', base, 'skip', ['to-original', 'to-copy', 'skip']));
      }
    }
  }
  return rows;
}

/** The steps the desktop side carries out for a row, as [kind, path inside the item]. */
export function stepsFor(row: Row, scan: Scan | undefined): [string, string][] {
  switch (row.action) {
    case 'to-original':
      return [['toOriginal', row.rel]];
    case 'to-copy':
      return [['toCopy', row.rel]];
    case 'trash-original':
      return [['trashOriginal', row.rel]];
    case 'trash-copy':
      return [['trashCopy', row.rel]];
    case 'restore-copy':
      return Object.keys(scan?.original.files ?? {}).map((rel) => ['toCopy', rel]);
    case 'restore-original':
      return Object.keys(scan?.copy.files ?? {}).map((rel) => ['toOriginal', rel]);
    default:
      return [];
  }
}

/** What the desktop side reported for one step. */
export interface Done {
  readonly ok: boolean;
  readonly error?: string | null;
  readonly size: number;
  readonly modified: number;
  readonly copyModified: number;
  readonly hash: string;
}

/**
 * The briefcase's list after the updates: each copied file is written down as
 * it now is on both sides, trashed and forgotten files are dropped, and items
 * the person split from their originals are removed.
 */
export function afterUpdate(b: Briefcase, rows: readonly Row[], done: ReadonlyMap<string, readonly { kind: string; rel: string; result: Done }[]>, host: string, now = Date.now()): Briefcase {
  const byItem = new Map<string, Row[]>();
  for (const r of rows) byItem.set(r.item, [...(byItem.get(r.item) ?? []), r]);
  const items: Item[] = [];
  for (const item of b.items) {
    const list = byItem.get(item.id) ?? [];
    if (list.some((r) => r.rel === '' && r.action === 'unlink')) continue;
    const files: Record<string, FileRecord> = { ...item.files };
    let touched = false;
    for (const r of list) {
      if (r.action === 'record' && r.copy && r.original && r.hash) {
        files[r.rel] = { size: r.copy.size, modified: r.original.modified, copyModified: r.copy.modified, hash: r.hash };
        touched = true;
      }
      if (r.action === 'forget') {
        delete files[r.rel];
        touched = true;
      }
    }
    for (const step of done.get(item.id) ?? []) {
      if (!step.result.ok) continue;
      touched = true;
      if (step.kind === 'trashOriginal' || step.kind === 'trashCopy') delete files[step.rel];
      else files[step.rel] = { size: step.result.size, modified: step.result.modified, copyModified: step.result.copyModified, hash: step.result.hash };
    }
    items.push(touched ? { ...item, files, synced: now, host: host || item.host } : item);
  }
  return { ...b, items };
}

/** A path as people read it (without Windows' long-path prefix). */
export const shownPath = (p: string) => p.replace(/^\\\\\?\\UNC\\/, '\\\\').replace(/^\\\\\?\\/, '');

/** The folder that holds an original. */
export const folderOf = (p: string) => shownPath(p).replace(/[\\/][^\\/]*$/, '') || shownPath(p);
