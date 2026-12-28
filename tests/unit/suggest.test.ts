/** Which tools are offered for a file: every rule names a tool that exists and takes files. */
import { describe, expect, it } from 'vitest';
import { kindOf, suggestTools } from '../../src/app/suggest';

const file = (name: string, head: readonly number[] | string = '') => Object.assign(new Blob([typeof head === 'string' ? head : Uint8Array.from(head)]), { name });
const first = async (name: string, head?: readonly number[] | string) => (await suggestTools([file(name, head)])).map((s) => s.tool.id);

describe('tools for a file', () => {
  it('know the files of the new studios', async () => {
    for (const [name, id] of [
      ['book.epub', 'ebook-studio'],
      ['letters.otf', 'font-studio'],
      ['film.fountain', 'storyboard-studio'],
      ['shots.benchtop-board', 'storyboard-studio'],
      ['visitors.benchtop-form', 'form-studio'],
      ['library.mrc', 'collection-studio'],
      ['GAME.EXE', 'dos-player'],
      ['prince.jsdos', 'dos-player'],
      ['maze.pas', 'dos-workshop'],
    ])
      expect((await first(name))[0], name).toBe(id);
    expect(await first('win98.img')).toEqual(['archive-tool', 'dos-player', 'recipe', 'hex-viewer']);
    expect(await first('game.zip')).toEqual(expect.arrayContaining(['archive-tool', 'game-studio', 'dos-player']));
    expect(await first('page.png')).toContain('scan-studio');
  });
  it('and look inside where the name says nothing', async () => {
    expect(await kindOf(file('PROGRAM', 'MZ\u0090\u0000'))).toBe('program');
    expect(await kindOf(file('font', [0, 1, 0, 0, 0, 12]))).toBe('font');
    expect(await kindOf(file('font', 'wOF2'))).toBe('font');
    expect(await kindOf(file('text', 'Hello'))).toBe('text');
    expect(await kindOf(file('things', [1, 2, 3]))).toBe('binary');
  });
});
