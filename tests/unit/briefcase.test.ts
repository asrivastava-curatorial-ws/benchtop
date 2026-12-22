import { describe, expect, it } from 'vitest';
import {
  afterUpdate,
  type Briefcase,
  type FileRecord,
  folderOf,
  hashesNeeded,
  hashKey,
  type Item,
  newBriefcase,
  plan,
  readBriefcase,
  type Scan,
  type Stat,
  shownPath,
  sideChange,
  stepsFor,
  writeBriefcase,
} from '../../src/lib/briefcase';

const rec = (size: number, modified: number, copyModified = modified, hash = `h${size}-${modified}`): FileRecord => ({ size, modified, copyModified, hash });
const st = (size: number, modified: number): Stat => ({ size, modified });

function briefcase(items: Item[]): Briefcase {
  return { ...newBriefcase('Test'), id: 'case-0001', items };
}

const fileItem = (id: string, record: FileRecord): Item => ({ id, kind: 'file', name: `${id}.txt`, original: `/home/a/${id}.txt`, host: 'desk', added: 1, synced: 1, files: { '': record } });

const scanOf = (copy: Record<string, Stat> | null, original: Record<string, Stat> | null, opts: { allowed?: boolean; available?: boolean } = {}): Scan => ({
  copy: { exists: copy !== null, files: copy ?? {} },
  original: { allowed: opts.allowed ?? true, available: opts.available ?? true, exists: original !== null, files: original ?? {} },
});

describe('the briefcase list', () => {
  it('reads back what it writes and refuses what is not a briefcase', () => {
    const b = briefcase([fileItem('a', rec(5, 100))]);
    expect(readBriefcase(writeBriefcase(b))).toEqual(b);
    expect(() => readBriefcase('nope')).toThrow(/not JSON/);
    expect(() => readBriefcase('{"format":"other"}')).toThrow(/not a briefcase/);
    expect(() => readBriefcase(JSON.stringify({ ...b, version: 2 }))).toThrow(/newer Benchtop/);
    expect(() => readBriefcase(JSON.stringify({ ...b, id: '../x' }))).toThrow(/id/);
  });

  it('drops damaged entries rather than trusting them', () => {
    const text = JSON.stringify({
      format: 'benchtop-briefcase',
      version: 1,
      id: 'case-0001',
      items: [
        { id: 'x', kind: 'folder', name: 'Docs', original: '/home/a/Docs', files: { 'a.txt': rec(1, 1), '../escape': rec(1, 1), '/abs': rec(1, 1), 'sub/./b': rec(1, 1) } },
        { id: 'y', kind: 'file', name: 'a/b', original: '/x' },
        { id: 'z', kind: 'file', name: 'c.txt', original: '' },
        'junk',
      ],
    });
    const b = readBriefcase(text);
    expect(b.items).toHaveLength(1);
    expect(Object.keys(b.items[0]?.files ?? {})).toEqual(['a.txt']);
  });

  it('shows Windows long paths plainly', () => {
    expect(shownPath('\\\\?\\C:\\Users\\a\\Report.docx')).toBe('C:\\Users\\a\\Report.docx');
    expect(shownPath('\\\\?\\UNC\\server\\share\\x')).toBe('\\\\server\\share\\x');
    expect(folderOf('/home/a/Docs/Report.docx')).toBe('/home/a/Docs');
  });
});

describe('what changed', () => {
  it('compares each side with how it was', () => {
    const r = rec(10, 1000, 2000);
    expect(sideChange(st(10, 1000), r, 'original')).toBe('same');
    expect(sideChange(st(10, 2000), r, 'copy')).toBe('same');
    expect(sideChange(st(10, 1000), r, 'copy')).toBe('maybe');
    expect(sideChange(st(11, 2000), r, 'copy')).toBe('changed');
    expect(sideChange(undefined, r, 'copy')).toBe('deleted');
    expect(sideChange(st(1, 1), undefined, 'copy')).toBe('new');
    expect(sideChange(undefined, undefined, 'copy')).toBe('absent');
  });

  it('updates whichever side changed, and holds back a file changed on both', () => {
    const b = briefcase([fileItem('a', rec(5, 100)), fileItem('b', rec(5, 100)), fileItem('c', rec(5, 100)), fileItem('d', rec(5, 100))]);
    const scans = new Map([
      ['a', scanOf({ '': st(6, 300) }, { '': st(5, 100) })],
      ['b', scanOf({ '': st(5, 100) }, { '': st(7, 400) })],
      ['c', scanOf({ '': st(6, 300) }, { '': st(7, 400) })],
      ['d', scanOf({ '': st(5, 100) }, { '': st(5, 100) })],
    ]);
    const rows = plan(b, scans, new Map());
    const by = (id: string) => rows.find((r) => r.item === id);
    expect(by('a')).toMatchObject({ status: 'copy-changed', action: 'to-original' });
    expect(by('b')).toMatchObject({ status: 'original-changed', action: 'to-copy' });
    expect(by('c')).toMatchObject({ status: 'both-changed', action: 'skip' });
    expect(by('c')?.choices).toEqual(['to-original', 'to-copy', 'skip']);
    expect(by('d')).toMatchObject({ status: 'same', action: 'none' });
  });

  it('hashes a touched file and calls it unchanged when its contents are', () => {
    const item = fileItem('a', rec(5, 100, 100, 'H'));
    const b = briefcase([item]);
    const scans = new Map([['a', scanOf({ '': st(5, 999) }, { '': st(5, 100) })]]);
    const need = hashesNeeded(b, scans);
    expect(need.map((n) => n.side)).toEqual(['copy']);
    const same = plan(b, scans, new Map([[hashKey('copy', 'a', ''), 'H']]));
    expect(same[0]).toMatchObject({ status: 'same', action: 'record', hash: 'H' });
    const changed = plan(b, scans, new Map([[hashKey('copy', 'a', ''), 'other']]));
    expect(changed[0]).toMatchObject({ status: 'copy-changed', action: 'to-original' });
  });

  it('notes files changed the same way on both sides without copying', () => {
    const b = briefcase([fileItem('a', rec(5, 100))]);
    const scans = new Map([['a', scanOf({ '': st(8, 300) }, { '': st(8, 400) })]]);
    const need = hashesNeeded(b, scans);
    expect(need.map((n) => n.side).sort()).toEqual(['copy', 'original']);
    const rows = plan(
      b,
      scans,
      new Map([
        [hashKey('copy', 'a', ''), 'X'],
        [hashKey('original', 'a', ''), 'X'],
      ]),
    );
    expect(rows[0]).toMatchObject({ status: 'same', action: 'record', hash: 'X' });
  });

  it('follows new and deleted files inside a folder', () => {
    const folder: Item = {
      id: 'f',
      kind: 'folder',
      name: 'Docs',
      original: '/home/a/Docs',
      host: 'desk',
      added: 1,
      synced: 1,
      files: { 'gone-copy.txt': rec(1, 1), 'gone-original.txt': rec(1, 1), 'gone-both.txt': rec(1, 1), 'del-chg.txt': rec(1, 1), 'chg-del.txt': rec(1, 1), 'same.txt': rec(1, 1) },
    };
    const b = briefcase([folder]);
    const scans = new Map([
      [
        'f',
        scanOf(
          { 'gone-original.txt': st(1, 1), 'chg-del.txt': st(2, 5), 'same.txt': st(1, 1), 'new-copy.txt': st(3, 3), 'new-both.txt': st(4, 4) },
          { 'gone-copy.txt': st(1, 1), 'del-chg.txt': st(9, 9), 'same.txt': st(1, 1), 'new-original.txt': st(3, 3), 'new-both.txt': st(5, 5) },
        ),
      ],
    ]);
    const rows = plan(b, scans, new Map());
    const by = (rel: string) => rows.find((r) => r.rel === rel);
    expect(by('gone-copy.txt')).toMatchObject({ status: 'copy-deleted', action: 'trash-original' });
    expect(by('gone-original.txt')).toMatchObject({ status: 'original-deleted', action: 'trash-copy' });
    expect(by('gone-both.txt')).toMatchObject({ status: 'both-deleted', action: 'forget' });
    expect(by('del-chg.txt')).toMatchObject({ status: 'copy-deleted-original-changed', action: 'skip' });
    expect(by('chg-del.txt')).toMatchObject({ status: 'original-deleted-copy-changed', action: 'skip' });
    expect(by('new-copy.txt')).toMatchObject({ status: 'new-in-copy', action: 'to-original' });
    expect(by('new-original.txt')).toMatchObject({ status: 'new-in-original', action: 'to-copy' });
    expect(by('new-both.txt')).toMatchObject({ status: 'new-on-both', action: 'skip' });
    expect(by('same.txt')).toMatchObject({ status: 'same', action: 'none' });
  });

  it('waits for originals that are not here or not allowed, and handles missing items', () => {
    const b = briefcase([fileItem('a', rec(1, 1)), fileItem('b', rec(1, 1)), fileItem('c', rec(1, 1)), fileItem('d', rec(1, 1))]);
    const scans = new Map([
      ['a', scanOf({ '': st(2, 2) }, null, { allowed: true, available: false })],
      ['b', scanOf({ '': st(2, 2) }, null, { allowed: false, available: true })],
      ['c', scanOf(null, { '': st(1, 1) })],
      ['d', scanOf({ '': st(1, 1) }, null)],
    ]);
    const rows = plan(b, scans, new Map());
    const by = (id: string) => rows.find((r) => r.item === id);
    expect(by('a')).toMatchObject({ status: 'unavailable', action: 'none' });
    expect(by('b')).toMatchObject({ status: 'not-allowed', action: 'none' });
    expect(by('c')).toMatchObject({ status: 'copy-missing', action: 'unlink' });
    expect(by('d')).toMatchObject({ status: 'original-missing', action: 'skip' });
    expect(by('d')?.choices).toContain('restore-original');
    expect(stepsFor({ ...(by('d') as NonNullable<ReturnType<typeof by>>), action: 'restore-original' }, scans.get('d'))).toEqual([['toOriginal', '']]);
    expect(stepsFor({ ...(by('c') as NonNullable<ReturnType<typeof by>>), action: 'restore-copy' }, scans.get('c'))).toEqual([['toCopy', '']]);
    expect(hashesNeeded(b, scans)).toEqual([]);
  });
});

describe('after updating', () => {
  it('writes down copied files, drops trashed ones and splits items off', () => {
    const folder: Item = {
      id: 'f',
      kind: 'folder',
      name: 'Docs',
      original: '/home/a/Docs',
      host: 'laptop',
      added: 1,
      synced: 1,
      files: { 'a.txt': rec(1, 1), 'b.txt': rec(1, 1), 'c.txt': rec(1, 1) },
    };
    const b = briefcase([folder, fileItem('x', rec(1, 1))]);
    const rows = [
      { item: 'f', rel: 'a.txt', status: 'copy-changed' as const, action: 'to-original' as const, choices: [] },
      { item: 'f', rel: 'b.txt', status: 'copy-deleted' as const, action: 'trash-original' as const, choices: [] },
      { item: 'f', rel: 'c.txt', status: 'same' as const, action: 'record' as const, choices: [], copy: st(1, 50), original: st(1, 60), hash: 'C' },
      { item: 'x', rel: '', status: 'copy-missing' as const, action: 'unlink' as const, choices: [] },
    ];
    const done = new Map([
      [
        'f',
        [
          { kind: 'toOriginal', rel: 'a.txt', result: { ok: true, size: 9, modified: 70, copyModified: 71, hash: 'A' } },
          { kind: 'trashOriginal', rel: 'b.txt', result: { ok: true, size: 0, modified: 0, copyModified: 0, hash: '' } },
        ],
      ],
    ]);
    const after = afterUpdate(b, rows, done, 'desk', 1234);
    expect(after.items.map((i) => i.id)).toEqual(['f']);
    const f = after.items[0] as Item;
    expect(f.files['a.txt']).toEqual({ size: 9, modified: 70, copyModified: 71, hash: 'A' });
    expect(f.files['b.txt']).toBeUndefined();
    expect(f.files['c.txt']).toEqual({ size: 1, modified: 60, copyModified: 50, hash: 'C' });
    expect(f.synced).toBe(1234);
    expect(f.host).toBe('desk');
  });

  it('leaves a file whose copy failed as it was', () => {
    const b = briefcase([fileItem('a', rec(1, 1))]);
    const rows = [{ item: 'a', rel: '', status: 'copy-changed' as const, action: 'to-original' as const, choices: [] }];
    const done = new Map([['a', [{ kind: 'toOriginal', rel: '', result: { ok: false, error: 'disk full', size: 0, modified: 0, copyModified: 0, hash: '' } }]]]);
    expect(afterUpdate(b, rows, done, 'desk')).toEqual(b);
  });
});
