import { describe, expect, it } from 'vitest';
import { Mender } from '../../src/lib/audio/mend';

/** Noise like a microphone's: no two blocks are the same. */
const noise = (n: number, seed = 1) => {
  let s = seed;
  return Float32Array.from({ length: n }, () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return (s / 0x7fffffff - 0.5) * 0.1;
  });
};
const join = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const run = (x: Float32Array, piece = 2048) => {
  const m = new Mender();
  const out: Float32Array[] = [];
  for (let at = 0; at < x.length; at += piece) out.push(m.push([x.slice(at, at + piece)])[0]);
  out.push(m.finish()[0]);
  return { m, out: join(...out) };
};
const B = 128;

describe('mending recordings', () => {
  const whole = noise(B * 64);
  const cut = (at: number, by: number) => whole.subarray(at * B, (at + by) * B);

  it('takes out blocks that came twice and moments of nothing', () => {
    // Exactly what WebKitGTK handed over when it was late: one block of nothing at 10, repeats at 24 and 49.
    const raw = join(cut(0, 10), new Float32Array(B), cut(10, 14), cut(23, 1), cut(24, 25), cut(48, 1), cut(49, 15));
    const { m, out } = run(raw);
    expect(out).toEqual(whole);
    expect(m.cuts).toEqual([
      { at: 10 * B, by: B },
      { at: 25 * B, by: B },
      { at: 51 * B, by: B },
    ]);
    // Moments found by the clock are where they were heard.
    expect(m.place(5 * B)).toBe(5 * B);
    expect(m.place(10 * B + 60)).toBe(10 * B);
    expect(m.place(30 * B + 7)).toBe(28 * B + 7);
    expect(m.place(raw.length)).toBe(whole.length);
  });
  it('leaves whole recordings alone, and silence that is one', () => {
    expect(run(whole).out).toEqual(whole);
    const gated = join(cut(0, 8), new Float32Array(B * 9), cut(8, 8), new Float32Array(B * 40), cut(16, 8), new Float32Array(B));
    const r = run(gated);
    expect(r.out).toEqual(gated);
    expect(r.m.cuts).toEqual([]);
    const silent = new Float32Array(B * 20);
    expect(run(silent).out).toEqual(silent);
  });
  it('works across pieces and on both channels', () => {
    const raw = join(cut(0, 16), cut(15, 1), new Float32Array(B), cut(16, 48));
    const { out } = run(raw);
    expect(out).toEqual(whole);
    const m = new Mender();
    const other = noise(B * 4, 9);
    const l = m.push([join(cut(0, 2), cut(1, 1), cut(2, 1)), join(other.subarray(0, 2 * B), other.subarray(B, 2 * B), other.subarray(2 * B, 3 * B))]);
    expect(l[0]).toEqual(whole.subarray(0, 3 * B));
    expect(l[1]).toEqual(other.subarray(0, 3 * B));
    // The same on one side only is sound.
    const half = new Mender().push([join(cut(0, 1), cut(0, 1)), other.subarray(0, 2 * B)]);
    expect(half[0]).toHaveLength(2 * B);
  });
});
