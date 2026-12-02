import { describe, expect, it } from 'vitest';
import { calculate } from '../../src/lib/calc/engine';
import { bitFunctions, inBase, trigFunctions, type WordSize } from '../../src/lib/calc/functions';

const answer = async (expression: string, angle: 'deg' | 'rad' | 'grad' = 'deg', bits: WordSize = 32) => (await calculate(expression, angle, bits)).text;

describe('trigonometry', () => {
  it('is exact at whole quarter turns in degrees and gradians', () => {
    const deg = trigFunctions('deg');
    const grad = trigFunctions('grad');
    expect(deg.sin?.(180 as never)).toBe(0);
    expect(deg.cos?.(90 as never)).toBe(0);
    expect(deg.cos?.(-180 as never)).toBe(-1);
    expect(deg.sin?.(450 as never)).toBe(1);
    expect(grad.sin?.(100 as never)).toBe(1);
    expect(deg.tan?.(90 as never)).toBeNaN();
    expect(deg.cot?.(90 as never)).toBe(0);
  });

  it('gives every ratio and its inverse in the chosen unit', async () => {
    expect(await answer('sin(30) + cos(60)')).toBe('1');
    expect(await answer('tan(45)')).toBe('1');
    expect(await answer('sec(60)')).toBe('2');
    expect(await answer('csc(30)')).toBe('2');
    expect(await answer('cot(45)')).toBe('1');
    expect(await answer('asin(1)')).toBe('90');
    expect(await answer('acos(0.5)')).toBe('60');
    expect(await answer('atan(1)')).toBe('45');
    expect(await answer('acot(1)')).toBe('45');
    expect(await answer('asec(2)')).toBe('60');
    expect(await answer('acsc(2)')).toBe('30');
    expect(await answer('atan2(1, -1)')).toBe('135');
    expect(await answer('asin(1)', 'grad')).toBe('100');
    expect(await answer('asin(1)', 'rad')).toBe(String(Number((Math.PI / 2).toPrecision(14))));
    expect(await answer('sin(90 deg)', 'rad')).toBe('1');
  });

  it('has the rarer ratios, and inverses that undo them', async () => {
    expect(await answer('versin(60)')).toBe('0.5');
    expect(await answer('vercos(60)')).toBe('1.5');
    expect(await answer('coversin(30)')).toBe('0.5');
    expect(await answer('covercos(30)')).toBe('1.5');
    expect(await answer('haversin(180)')).toBe('1');
    expect(await answer('havercos(0)')).toBe('1');
    expect(await answer('hacoversin(90)')).toBe('0');
    expect(await answer('hacovercos(90)')).toBe('1');
    expect(await answer('exsec(60)')).toBe('1');
    expect(await answer('excsc(30)')).toBe('1');
    expect(await answer('crd(60)')).toBe('1');
    for (const [f, a] of [
      ['versin', 'aversin'],
      ['vercos', 'avercos'],
      ['coversin', 'acoversin'],
      ['covercos', 'acovercos'],
      ['haversin', 'ahaversin'],
      ['havercos', 'ahavercos'],
      ['hacoversin', 'ahacoversin'],
      ['hacovercos', 'ahacovercos'],
      ['exsec', 'aexsec'],
      ['excsc', 'aexcsc'],
      ['crd', 'acrd'],
    ]) {
      expect(await answer(`${a}(${f}(40))`), f).toBe('40');
    }
    expect(await answer('agd(gd(0.7))')).toBe('0.7');
    expect(await answer('sinc(0)')).toBe('1');
    expect(await answer('dms(10, 30)')).toBe('10.5');
    expect(await answer('dms(-10, 30, 36)')).toBe('-10.51');
    expect(await answer('rad2deg(pi) + deg2grad(90) + grad2deg(100)')).toBe('370');
  });

  it('says when there is no real answer', async () => {
    await expect(calculate('tan(90)', 'deg', 32)).rejects.toThrow('No real answer');
    await expect(calculate('asin(2)', 'deg', 32)).rejects.toThrow('No real answer');
  });
});

describe('hyperbolic functions', () => {
  it('has all twelve', async () => {
    expect(await answer('sinh(0) + cosh(0) + tanh(0)')).toBe('1');
    expect(await answer('coth(1) * tanh(1)')).toBe('1');
    expect(await answer('sech(0) + csch(1) * sinh(1)')).toBe('2');
    expect(await answer('asinh(sinh(2)) + acosh(cosh(2)) + atanh(tanh(0.5)) + acoth(coth(2)) + asech(sech(1)) + acsch(csch(1))')).toBe('8.5');
  });
});

describe('bitwise operations', () => {
  it('works on two’s-complement words of the chosen size', async () => {
    expect(await answer('0xF0 & 0x3C')).toBe(String(0x30));
    expect(await answer('5 | 3')).toBe('7');
    expect(await answer('5 ^| 3')).toBe('6');
    expect(await answer('~0')).toBe('-1');
    expect(await answer('bitNand(12, 10)')).toBe('-9');
    expect(await answer('bitNor(12, 10)')).toBe('-15');
    expect(await answer('bitXnor(12, 10)')).toBe('-7');
    expect(await answer('1 << 31')).toBe('-2147483648');
    expect(await answer('-16 >> 2')).toBe('-4');
    expect(await answer('-1 >>> 28')).toBe('15');
    expect(await answer('rol(0x80000000, 1)')).toBe('1');
    expect(await answer('ror(1, 1)')).toBe('-2147483648');
    expect(await answer('popcount(-1)')).toBe('32');
    expect(await answer('parity(7)')).toBe('1');
    expect(await answer('clz(1) + ctz(8)')).toBe('34');
    expect(await answer('getbit(5, 2) + setbit(0, 3) + clearbit(15, 0) + flipbit(1, 1)')).toBe(String(1 + 8 + 14 + 3));
    expect(await answer('bswap(0x12345678)')).toBe(String(0x78563412));
    expect(await answer('bitrev(1)')).toBe('-2147483648');
    expect(await answer('~0', 'deg', 8)).toBe('-1');
    expect(await answer('0xFF', 'deg', 8)).toBe('255');
    expect(await answer('0xFF + 0', 'deg', 8)).toBe('255');
    expect(await answer('0xFF | 0', 'deg', 8)).toBe('-1');
    expect(await answer('1 << 63', 'deg', 64)).toBe('-9.2233720368548e+18');
    expect(inBase((await calculate('1 << 63', 'deg', 64)).number as number, 16, 64)).toBe('8000 0000 0000 0000');
    expect(await answer('2^50')).toBe('1125899906842624');
    expect(await answer('popcount(-1)', 'deg', 64)).toBe('64');
    await expect(calculate('1.5 & 1', 'deg', 32)).rejects.toThrow('whole numbers');
  });

  it('shows words in other bases', () => {
    expect(inBase(-1, 16, 32)).toBe('FFFF FFFF');
    expect(inBase(255, 2, 8)).toBe('1111 1111');
    expect(inBase(8, 8, 16)).toBe('10');
    expect(inBase(300, 16, 8)).toBe('12C');
    expect(inBase(-300, 16, 8)).toBe('−12C');
    expect(bitFunctions(() => 16).bswap?.(0x1234 as never)).toBe(0x3412);
  });
});

describe('Boolean logic and the rest', () => {
  it('answers true or false', async () => {
    expect(await answer('1 and 0')).toBe('false');
    expect(await answer('1 or 0')).toBe('true');
    expect(await answer('not 0')).toBe('true');
    expect(await answer('1 xor 1')).toBe('false');
    expect(await answer('nand(1, 1)')).toBe('false');
    expect(await answer('nor(0, 0)')).toBe('true');
    expect(await answer('xnor(1, 0)')).toBe('false');
    expect(await answer('implies(0, 0)')).toBe('true');
    expect(await answer('implies(1, 0)')).toBe('false');
    expect(await answer('iff(true, 2)')).toBe('true');
    expect(await answer('3 ≤ 4 and 4 ≠ 5')).toBe('true');
    expect(await answer('2 > 1 ? 10 : 20')).toBe('10');
  });

  it('has the other number functions, and complex answers', async () => {
    expect(await answer('dfact(7)')).toBe('105');
    expect(await answer('frac(-2.25) + trunc(-2.75)')).toBe('-2.25');
    expect(await answer('nthRoot(27, 3) + log2(8) + log(100, 10)')).toBe('8');
    expect(await answer('combinations(5, 2) + permutations(5, 2)')).toBe('30');
    expect(await answer('gamma(5)')).toBe('24');
    expect(await answer('sqrt(-4)')).toBe('2i');
    expect(await answer('(1 + 2i) * 2')).toBe('2 + 4i');
    expect(await answer('5 cm to mm')).toBe('50 mm');
  });
});
