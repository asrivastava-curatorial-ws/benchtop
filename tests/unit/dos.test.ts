import { describe, expect, it } from 'vitest';
import { filesOf } from '../../src/lib/dos/machine';
import { confOf, FLOPPIES, makeFloppy, newSetup, openDos, packJsdos, programs, readFloppy, runLines, shortNames } from '../../src/lib/dos/setup';
import { runDos } from '../helpers/dos';

const text = (s: string) => new TextEncoder().encode(s);
/** mov ah,9; mov dx,109h; int 21h; int 20h; the text */
const hello = (s: string) => Uint8Array.from([0xb4, 9, 0xba, 9, 1, 0xcd, 0x21, 0xcd, 0x20, ...text(`${s}$`)]);

describe('DOS', () => {
  it('runs a program in both emulators', async () => {
    const files = [{ path: 'HELLO.COM', contents: hello('Hello from DOS') }];
    for (const engine of ['dosbox', 'dosbox-x'] as const) expect((await runDos(files, 'HELLO > OUT.TXT', { engine })).out, engine).toBe('Hello from DOS');
  }, 40_000);

  it('opens archives, bundles and single programs, and finds what to start', async () => {
    expect(programs([{ path: 'GAME/SETUP.EXE' }, { path: 'GAME/PLAY.BAT' }, { path: 'GAME/BLOCKS.EXE' }, { path: 'README.TXT' }])).toEqual(['GAME/PLAY.BAT', 'GAME/BLOCKS.EXE', 'GAME/SETUP.EXE']);
    expect(programs([{ path: 'BLOCKS/SETSOUND.EXE' }, { path: 'BLOCKS/VIEW.EXE' }, { path: 'BLOCKS/BLOCKS.EXE' }])[0]).toBe('BLOCKS/BLOCKS.EXE');
    expect(runLines('A/B/PLAY.BAT')).toBe('cd A\\B\ncall PLAY.BAT');
    const zip = await packJsdos([{ path: 'GAMES/HI.COM', contents: hello('hi') }], confOf(newSetup({ run: 'cd GAMES\nHI > \\OUT.TXT' })));
    const bundle = await openDos([{ name: 'hi.jsdos', bytes: zip }]);
    expect(bundle).toMatchObject({ name: 'hi', files: [{ path: 'GAMES/HI.COM' }] });
    expect(bundle.setup.conf).toContain('cd GAMES');
    expect((await runDos(bundle.files, 'cd GAMES\nHI > \\OUT.TXT')).out).toBe('hi');
    const plain = await openDos([
      { name: 'DATA.TXT', bytes: text('x') },
      { name: 'HI.COM', bytes: hello('hi') },
    ]);
    expect(plain.setup.run).toBe('HI.COM');
    await expect(openDos([{ name: 'x.zip', bytes: text('no') }])).rejects.toThrow('cannot be unpacked');
    expect(
      filesOf({
        name: '.',
        size: null,
        nodes: [
          { name: '.jsdos', size: null, nodes: [] },
          { name: 'A', size: null, nodes: [{ name: 'B.TXT', size: 3, nodes: null }] },
        ],
      }),
    ).toEqual([{ path: 'A/B.TXT', size: 3 }]);
  }, 40_000);

  it('writes floppies that DOS reads, and reads them again', async () => {
    expect([...shortNames(['My long name.text', 'my long nam.tex', 'ok.c', 'ünïcode']).values()]).toEqual(['MYLONGNA.TEX', 'MYLONG~1.TEX', 'OK.C', 'UNICODE']);
    const big = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7) & 255);
    const files = [
      { path: 'HELLO.COM', contents: hello('from a floppy') },
      { path: 'DATA/BIG.BIN', contents: big },
      { path: 'DATA/EMPTY.TXT', contents: new Uint8Array() },
    ];
    for (const kind of FLOPPIES) {
      const image = makeFloppy(files, kind);
      expect(image).toHaveLength(kind.kb * 1024);
      const back = readFloppy(image);
      expect(back.map((f) => f.path).sort()).toEqual(['DATA/BIG.BIN', 'DATA/EMPTY.TXT', 'HELLO.COM']);
      expect(back.find((f) => f.path === 'DATA/BIG.BIN')?.contents).toEqual(big);
    }
    const opened = await openDos([{ name: 'disk.img', bytes: makeFloppy(files) }]);
    expect(opened.setup).toMatchObject({ disks: [{ path: 'disk.img', drive: 'a', kind: 'floppy' }], boot: '' });
    const run = await runDos(opened.files, 'a:\nHELLO > C:\\OUT.TXT\ncopy DATA\\BIG.BIN C:\\\nc:', { disks: opened.setup.disks });
    expect(run.out).toBe('from a floppy');
    expect(await run.read('BIG.BIN')).toEqual(big);
    expect(() => makeFloppy([{ path: 'A.BIN', contents: new Uint8Array(2_000_000) }])).toThrow('do not fit');
  }, 40_000);
});
