import '../helpers/dos-tools';
import { describe, expect, it } from 'vitest';
import { assembleAt, type Built, buildAsm, buildC, disassemble, type Model, said } from '../../src/lib/dos/tools';
import { runDos } from '../helpers/dos';

const c = (text: string, model: Model = 'large') => buildC(new Map([['main.c', text]]), model);
async function output(b: Built, more: Parameters<typeof runDos>[2] = {}): Promise<string> {
  expect(b.messages.filter((m) => m.kind === 'error')).toEqual([]);
  if (!b.program) throw new Error('no program');
  const r = await runDos([{ path: `P.${b.ext.toUpperCase()}`, contents: b.program }], 'P > OUT.TXT', more);
  expect(r.done).toBe(true);
  return r.out;
}

describe('building for DOS', () => {
  it('compiles C in every size', async () => {
    for (const model of ['com', 'small', 'large'] as const)
      expect(await output(await c('#include <stdio.h>\nint sq(int x) { return x * x; }\nint main(void) { int i; for (i = 1; i < 4; i++) printf("%d ", sq(i)); return 0; }\n', model)), model).toBe(
        '1 4 9 ',
      );
    expect(await output(await c('#include <stdio.h>\n#include <math.h>\nint main(void) { printf("%.3f %d", sqrt(2.0), (int)sizeof(int)); return 0; }\n'))).toBe('1.414 4');
  }, 60_000);

  it('says where something is wrong', async () => {
    const wrong = await c('#include <stdio.h>\nint main(void) {\n  int a = b + 1;\n  return a;\n}\n');
    expect(wrong.program).toBeNull();
    expect(wrong.messages[0]).toMatchObject({ file: 'main.c', line: 3, kind: 'error' });
    expect((await c('#include <nothing.h>\nint main(void) { return 0; }\n')).messages[0]).toMatchObject({ file: 'main.c', line: 1, kind: 'error' });
    expect((await c('int main(void) { return helper(); }\n')).messages.find((m) => m.kind === 'error')?.text).toBe('helper is used and nowhere written.');
    const asm = await buildAsm(new Map([['a.asm', 'org 100h\nmov ax, bogus\nmvo ax, 1\n']]), 'a.asm');
    expect(asm.messages.filter((m) => m.kind === 'error').map((m) => m.line)).toEqual([3]);
    expect(said("main.asm:3: error: symbol `bogus' not defined", 'x')[0]).toMatchObject({ file: 'main.asm', line: 3, kind: 'error' });
  }, 30_000);

  it('assembles, takes apart, and changes a line', async () => {
    const b = await buildAsm(new Map([['h.asm', 'org 100h\n mov dx, text\n mov ah, 9\n int 21h\n ret\ntext db "Hello, DOS$"\n']]), 'h.asm');
    expect(await output(b)).toBe('Hello, DOS');
    const listing = await disassemble(b.program as Uint8Array, 0x100);
    expect(listing.split('\n')[0]).toMatch(/^00000100\s+BA0801\s+mov dx,0x108$/);
    expect([...(await assembleAt('jmp short 0x108', 0x103))]).toEqual([0xeb, 0x03]);
    await expect(assembleAt('jmpp 5', 0)).rejects.toThrow();
  }, 30_000);
});

describe('dosplus', () => {
  it('writes on the screen, draws in both kinds of modes, and hears keys', async () => {
    const b = await c(`#include <stdio.h>
#include <dosplus.h>
/* What stands on the screen goes into the file. */
int main(void) {
  int i, x, y;
  char row[81];
  FILE *f = fopen("R.TXT", "w");
  clrscr(); textcolor(YELLOW); textbackground(BLUE); gotoxy(5, 3); cprintf("n=%d", 42);
  for (i = 0; i < 12; i++) row[i] = *(char *)(0xB8000 + (2 * 80 + i) * 2);
  row[12] = 0;
  fprintf(f, "%s|%d|%d,%d\\n", row, *(unsigned char *)(0xB8000 + (2 * 80 + 4) * 2 + 1), wherex(), wherey());
  for (i = 0; i < 30; i++) cprintf("line %d\\n", i);
  fprintf(f, "%c%c %d\\n", *(char *)(0xB8000 + 23 * 160 + 10), *(char *)(0xB8000 + 23 * 160 + 12), wherey());
  setmode(0x13); bar(10, 10, 20, 20, 5); circle(100, 100, 30, 9); flood(100, 100, 7, 9); line(0, 199, 319, 199, 3); outtext(200, 50, "A", 12, 1);
  fprintf(f, "%d %d %d %d %d %d\\n", getpixel(15, 15), getpixel(130, 100), getpixel(110, 95), getpixel(300, 199), getpixel(21, 21), maxx());
  if (usebuffer(1)) { cls(1); putpixel(7, 7, 2); show(); usebuffer(0); fprintf(f, "%d %d\\n", getpixel(7, 7), getpixel(8, 8)); }
  setmode(0x12); bar(3, 100, 500, 110, 6); putpixel(600, 400, 14); disc(320, 240, 20, 4); line(10, 10, 60, 60, 11);
  fprintf(f, "%d %d %d %d %d %d %d\\n", getpixel(3, 105), getpixel(2, 105), getpixel(500, 110), getpixel(501, 110), getpixel(600, 400), getpixel(330, 240), getpixel(35, 35));
  setmode(3);
  x = getch(); y = getch(); if (!y) y = getch() + 1000;
  fprintf(f, "%c %d %d\\n", x, y, mouse_init());
  sound(440); delay(20); nosound();
  fclose(f);
  return 0;
}
`);
    expect(b.messages).toEqual([]);
    // Then: k, and the arrow up.
    const r = await runDos([{ path: 'P.EXE', contents: b.program as Uint8Array }], 'P', { keys: [75, 265], wait: 15_000 });
    expect(new TextDecoder().decode(await r.read('R.TXT')).split(/\r?\n/)).toEqual(['    n=42    |30|9,3', '29 25', '5 9 7 3 0 319', '2 1', '6 0 6 0 14 4 11', 'k 1072 1', '']);
  }, 40_000);
});
