import '../helpers/dos-tools';
import { describe, expect, it } from 'vitest';
import { applied, codeChange, factsOf, findTexts, readListing, type Text, target, textChange, unpackLzexe } from '../../src/lib/dos/exe';
import { assembleAt, buildAsm, buildC, buildPascal, disassemble } from '../../src/lib/dos/tools';
import { runDos } from '../helpers/dos';

const run = async (program: Uint8Array, ext = 'EXE') => {
  const r = await runDos([{ path: `P.${ext}`, contents: program }], 'P > OUT.TXT');
  expect(r.done).toBe(true);
  return r.out;
};
const one = (list: readonly Text[], text: string): Text => {
  const t = list.find((x) => x.text.includes(text));
  if (!t) throw new Error(`${text} is not among ${list.map((x) => x.text).join(' | ')}`);
  return t;
};

describe('finished programs', () => {
  it('finds texts of three kinds and changes them', async () => {
    const c = (await buildC(new Map([['m.c', '#include <stdio.h>\nint main(void) { puts("Good morning"); printf("%s\\n", "Press a key"); return 0; }\n']]), 'small')).program as Uint8Array;
    expect(factsOf(c)).toMatchObject({ kind: 'exe', packer: '' });
    const t = one(findTexts(c), 'Good morning');
    expect(t).toMatchObject({ text: 'Good morning', end: 'zero' });
    const changed = applied(c, [textChange(c, t, 'Namaste')]);
    expect(changed.length).toBe(c.length);
    expect(await run(changed)).toBe('Namaste\nPress a key\n');
    expect(() => textChange(c, t, 'x'.repeat(t.room + 1))).toThrow('There is room for');

    const p = (await buildPascal(new Map([['m.pas', "begin writeln('Welcome to the museum'); writeln('Closed') end."]]), 'm.pas')).program as Uint8Array;
    const w = one(findTexts(p), 'Welcome');
    expect(w).toMatchObject({ text: 'Welcome to the museum', end: 'count' });
    expect(await run(applied(p, [textChange(p, w, 'Hello')]))).toBe('Hello\nClosed\n');

    const a = (await buildAsm(new Map([['a.asm', 'org 100h\nmov dx, t\nmov ah, 9\nint 21h\nmov dx, u\nmov ah, 9\nint 21h\nret\nt db "First line, "\ndb "$"\nu db "second one$"\n']]), 'a.asm'))
      .program as Uint8Array;
    expect(factsOf(a)).toMatchObject({ kind: 'com', ip: 0x100 });
    const f = one(findTexts(a), 'First');
    expect(f).toMatchObject({ text: 'First line, ', end: 'dollar' });
    expect(await run(applied(a, [textChange(a, f, 'One: ')]), 'COM')).toBe('One: second one');
  }, 30_000);

  it('takes machine code apart and puts other instructions in', async () => {
    const a = (await buildAsm(new Map([['a.asm', 'org 100h\nmov dl, "A"\nmov cx, 3\nagain: mov ah, 2\nint 21h\nloop again\njmp out\ndb 0xb8\nout: ret\n']]), 'a.asm')).program as Uint8Array;
    const lines = readListing(await disassemble(a, 0x100), a, 0x100, 0);
    expect(lines.map((l) => l.text)).toEqual(['mov dl,0x41', 'mov cx,0x3', 'mov ah,0x2', 'int 0x21', 'loop 0x105', 'jmp short 0x10e', 'db 0xb8', 'ret']);
    expect(target('loop 0x105')).toEqual({ ip: 0x105 });
    expect(target('call 0x1234:0x56')).toEqual({ seg: 0x1234, ip: 0x56 });
    expect(target('mov ax,0x5')).toBeNull();
    const at = lines.findIndex((l) => l.text.startsWith('mov dl'));
    const { change, over } = codeChange(a, lines, at, await assembleAt("mov dl, 'Z'", 0x100), "mov dl, 'Z'");
    expect(over).toBe(1);
    expect(await run(applied(a, [change]), 'COM')).toBe('ZZZ');
    // A shorter one leaves room, which is filled with nothing to do.
    const less = codeChange(a, lines, 1, await assembleAt('mov cl, 5', 0x102), '');
    expect([...less.change.now]).toEqual([0xb1, 5, 0x90]);
    expect(codeChange(a, lines, 0, await assembleAt('mov dx, 0x5a', 0x100), '').over).toBe(2);
    expect(await run(applied(applied(a, [change]), [change], true), 'COM')).toBe('AAA');
  }, 30_000);

  it('unpacks what LZEXE has packed', async () => {
    const c = (
      await buildC(new Map([['m.c', '#include <stdio.h>\nchar *names[3] = { "Ada", "Charles", "Grace" };\nint main(void) { int i; for (i = 0; i < 3; i++) puts(names[i]); return 0; }\n']]), 'large')
    ).program as Uint8Array;
    const packed = packLzexe(c);
    expect(packed.length).toBeLessThan(c.length);
    expect(factsOf(packed).packer).toBe('LZEXE');
    expect(findTexts(packed).some((t) => t.text.includes('Charles\0'))).toBe(false);
    const back = unpackLzexe(packed);
    const [a, b] = [factsOf(c), factsOf(back)];
    expect([b.cs, b.ip, b.ss, b.sp]).toEqual([a.cs, a.ip, a.ss, a.sp]);
    expect(b.fixes.map((x) => x - b.image)).toEqual([...a.fixes.map((x) => x - a.image)].sort((x, y) => x - y));
    expect(await run(back)).toBe('Ada\nCharles\nGrace\n');
  }, 30_000);
});

/** Packs as LZEXE 0.91 does, without the loader that would unpack it while running. */
function packLzexe(b: Uint8Array): Uint8Array {
  const f = factsOf(b);
  const w = (at: number) => b[at] | (b[at + 1] << 8);
  const image = b.slice(f.image, f.imageEnd);
  const out: number[] = [];
  let bits = 0;
  let count = 0;
  let place = 0;
  out.push(0, 0);
  const bit = (x: number) => {
    bits |= x << count;
    if (++count < 16) return;
    [out[place], out[place + 1]] = [bits & 255, bits >> 8];
    [bits, count, place] = [0, 0, out.length];
    out.push(0, 0);
  };
  const seen = new Map<number, number[]>();
  for (let i = 0; i < image.length; ) {
    let best = 0;
    let from = 0;
    if (i + 2 < image.length)
      for (const p of (seen.get(image[i] | (image[i + 1] << 8)) ?? []).slice(-24).reverse()) {
        if (i - p > 0x1fff) break;
        let n = 0;
        while (n < 255 && i + n < image.length && image[p + n] === image[i + n]) n++;
        if (n > best) [best, from] = [n, p];
      }
    const back = i - from;
    let n = 1;
    if (best >= 2 && best <= 5 && back <= 256) {
      bit(0);
      bit(0);
      bit((best - 2) >> 1);
      bit((best - 2) & 1);
      out.push((0x100 - back) & 255);
      n = best;
    } else if (best >= 3) {
      const span = 0x2000 - back;
      bit(0);
      bit(1);
      out.push(span & 255, ((span >> 5) & 0xf8) | (best <= 9 ? best - 2 : 0));
      if (best > 9) out.push(best - 1);
      n = best;
    } else {
      bit(1);
      out.push(image[i]);
    }
    for (let k = 0; k < n; k++, i++) {
      const key = image[i] | (image[i + 1] << 8);
      seen.set(key, [...(seen.get(key) ?? []).slice(-40), i]);
    }
  }
  bit(0);
  bit(1);
  out.push(0, 0, 0);
  [out[place], out[place + 1]] = [bits & 255, bits >> 8];
  while (out.length % 16) out.push(0);
  const cs = out.length / 16;
  const loader = new Array<number>(0x158).fill(0x90);
  const word = (a: number[], at: number, v: number) => {
    [a[at], a[at + 1]] = [v & 255, (v >> 8) & 255];
  };
  let last = 0;
  for (const x of f.fixes.map((p) => p - f.image).sort((p, q) => p - q)) {
    let d = x - last;
    while (d > 0xffff) {
      loader.push(0, 0, 0);
      d -= 0xfff0;
    }
    if (d > 0 && d < 256) loader.push(d);
    else loader.push(0, d & 255, d >> 8);
    last = x;
  }
  loader.push(0, 1, 0);
  const grow = Math.max(0, Math.ceil(image.length / 16) - cs);
  [f.ip, f.cs, f.sp, f.ss, cs, grow, loader.length, 0].forEach((v, i) => {
    word(loader, i * 2, v);
  });
  const head: number[] = new Array(32).fill(0);
  const size = 32 + out.length + loader.length;
  [0x5a4d, size & 511, (size + 511) >> 9, 0, 2, f.min + grow + ((loader.length + 15) >> 4) + 9, w(0x0c), 0, 0x80, 0, 14, cs, 0x1c, 0].forEach((v, i) => {
    word(head, i * 2, v);
  });
  head.splice(0x1c, 4, ...[...'LZ91'].map((c) => c.charCodeAt(0)));
  return Uint8Array.from([...head, ...out, ...loader]);
}
