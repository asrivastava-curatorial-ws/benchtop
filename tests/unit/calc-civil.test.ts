import * as math from 'mathjs/number';
import { describe, expect, it } from 'vitest';
import { exampleInputs, fromFormula, toFormula } from '../../src/calc/engine';
import { findCalculator } from '../../src/calc/library';
import { solve } from '../../src/calc/solver';
import type { NumberVar } from '../../src/calc/types';
import { findUnit } from '../../src/calc/units';

function run(id: string, typed: Record<string, number> = {}, choices: Record<string, number> = {}) {
  const c = findCalculator(id);
  if (!c) throw new Error(`No calculator ${id}`);
  const ex = exampleInputs(c);
  const given: Record<string, number> = { ...ex.given };
  for (const [key, value] of Object.entries(typed)) {
    const v = c.vars.find((x) => x.key === key) as NumberVar;
    given[key] = toFormula(v, value, findUnit(v.dim, v.show ?? v.unit));
  }
  const solution = solve(math, c, given, { ...ex.choices, ...choices });
  return (key: string) => {
    const v = c.vars.find((x) => x.key === key) as NumberVar;
    return fromFormula(v, solution.values[key] as number, findUnit(v.dim, v.show ?? v.unit));
  };
}

describe('civil engineering calculators', () => {
  it('IS 456 beam steel, limiting moment and column capacity', () => {
    const beam = run('rcc-beam-steel');
    expect(beam('Ast')).toBeCloseTo(711, -1);
    expect(beam('Mlim')).toBeCloseTo(154.5, 0);
    expect(run('rcc-column-axial')('Pu')).toBeCloseTo(2008.1, 0);
  });
  it('footings, bearing capacity and earth pressure', () => {
    expect(run('footing-size')('B')).toBeCloseTo(2.2249, 3);
    const q = run('bearing-capacity');
    expect(q('Nq')).toBeCloseTo(18.4, 1);
    expect(q('qu')).toBeCloseTo(1201, -1);
    expect(run('earth-pressure')('Pa')).toBeCloseTo(61.33, 1);
  });
  it('channels, pipes, curves and quantities', () => {
    const ch = run('manning-channel');
    expect(ch('V')).toBeCloseTo(1.09, 2);
    expect(run('horizontal-curve')('T')).toBeCloseTo(109.19, 1);
    expect(run('earthwork-section')('V')).toBeCloseTo(2800, 0);
    const mix = run('nominal-mix');
    expect(mix('bags')).toBeCloseTo(((1.54 / 5.5) * 1440) / 50, 2);
  });
});
