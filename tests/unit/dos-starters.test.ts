import '../helpers/dos-tools';
import { describe, expect, it } from 'vitest';
import { findTexts, notesOf, readListing } from '../../src/lib/dos/exe';
import { buildProject, dosName, EMPTY, langOf, mainOf, type Source, STARTERS, toRun } from '../../src/lib/dos/project';
import { disassemble } from '../../src/lib/dos/tools';
import { runDos } from '../helpers/dos';

describe('the DOS Workshop’s programs', () => {
  it('builds every one of them without a remark', async () => {
    for (const s of STARTERS) {
      const b = await buildProject({ files: s.files, main: mainOf(s.files), model: s.model ?? 'large' });
      expect(b.messages, s.id).toEqual([]);
      expect(b.program?.length, s.id).toBeGreaterThan(60);
    }
  }, 60_000);

  it('runs the empty ones', async () => {
    for (const f of Object.values(EMPTY)) {
      const b = await buildProject({ files: [f], main: f.name, model: 'large' });
      if (!b.program) throw new Error(f.name);
      const { files, setup } = toRun('Try it: now', { program: b.program, ext: b.ext });
      expect(files[0].path).toBe(`TRYITNOW.${b.ext.toUpperCase()}`);
      expect((await runDos(files, `${setup.run} > OUT.TXT`)).out.trim(), f.name).toBe('Hello');
    }
  }, 60_000);

  it('finds the program among several files, and a name for DOS', () => {
    const files: Source[] = [
      { name: 'a.pas', text: '{ about }\nunit A;\ninterface\nimplementation\nend.' },
      { name: 'b.pas', text: 'program B;\nbegin end.' },
      { name: 'c.c', text: 'int helper(void) { return 1; }' },
      { name: 'd.c', text: 'int main (void) { return 0; }' },
    ];
    expect(mainOf(files)).toBe('b.pas');
    expect(mainOf(files.slice(2))).toBe('d.c');
    expect(langOf('X.BAS')).toBe('bas');
    expect(dosName('Newton’s garden')).toBe('NEWTONSG');
  });

  it('knows a text from code that looks like one, and says what an interrupt does', async () => {
    const quiz = STARTERS.find((s) => s.id === 'quiz') as (typeof STARTERS)[number];
    const program = (await buildProject({ files: quiz.files, main: 'quiz.pas', model: 'large' })).program as Uint8Array;
    const texts = findTexts(program, 5);
    for (const t of ['Who wrote the first program for a computer, in 1843?', 'Ada Lovelace', 'Press a key to begin, Esc to end'])
      expect(texts.find((x) => x.text === t)).toMatchObject({ end: 'count', room: t.length });
    expect(texts.length).toBeLessThan(70);
    const hello = STARTERS.find((s) => s.id === 'hello-asm') as (typeof STARTERS)[number];
    const com = (await buildProject({ files: hello.files, main: 'hello.asm', model: 'large' })).program as Uint8Array;
    expect(
      notesOf(readListing(await disassemble(com, 0x100), com, 0x100, 0))
        .filter(Boolean)
        .slice(0, 4),
    ).toEqual(['DOS: write a text up to $', 'BIOS: wait for a key', 'DOS: write a letter', 'DOS: end the program']);
  }, 30_000);
});
