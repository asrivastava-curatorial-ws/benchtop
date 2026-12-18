import { describe, expect, it } from 'vitest';
import { BOARDS, cutLength, holeName, isHole, stripOf, wirePath } from '../../src/lib/bbrouter/board';
import { PART_BY_ID, searchParts } from '../../src/lib/bbrouter/catalog';
import { CHIP_BY_ID, type ChipDef, findChip } from '../../src/lib/bbrouter/chips';
import { EXAMPLES } from '../../src/lib/bbrouter/examples';
import { analyse, type BbDoc, emptyDoc, placedPins } from '../../src/lib/bbrouter/layout';
import { billOfMaterials, buildSheetText, wireCuts } from '../../src/lib/bbrouter/sheet';
import { BbSim } from '../../src/lib/bbrouter/sim';

const full = BOARDS.full;
const example = (id: string): BbDoc => (EXAMPLES.find((e) => e.id === id) as (typeof EXAMPLES)[number]).make();

/** Runs a chip's logic on given input levels (pin → level), returning the outputs it sets. */
function run(def: ChipDef, inputs: Record<number, boolean>, state: number[] = [], before: Record<number, boolean> = {}) {
  const out = new Map<number, boolean | null>();
  def.logic({
    in: (pin) => inputs[pin] === true,
    rose: (pin) => inputs[pin] === true && before[pin] !== true,
    set: (pin, v) => out.set(pin, v),
    state,
  });
  return out;
}

describe('board', () => {
  it('has rail holes in groups of five and joins columns of five', () => {
    expect(isHole(full, { c: 2, y: -4 })).toBe(true);
    expect(isHole(full, { c: 7, y: -4 })).toBe(false);
    expect(isHole(full, { c: 0, y: 0 })).toBe(true);
    expect(isHole(full, { c: 63, y: 0 })).toBe(false);
    expect(isHole(full, { c: 4, y: 5 })).toBe(false);
    expect(stripOf(full, { c: 4, y: 0 }, false)).toBe(stripOf(full, { c: 4, y: 4 }, false));
    expect(stripOf(full, { c: 4, y: 4 }, false)).not.toBe(stripOf(full, { c: 4, y: 7 }, false));
    expect(stripOf(full, { c: 3, y: -4 }, true)).not.toBe(stripOf(full, { c: 59, y: -4 }, true));
    expect(holeName({ c: 11, y: 4 })).toBe('e12');
    expect(holeName({ c: 11, y: 15 })).toBe('bottom + rail 12');
  });
  it('measures flat and flying wires', () => {
    const path = wirePath({ x: 0, y: 0 }, { x: 10, y: 4 }, 'h');
    expect(path).toHaveLength(3);
    const { span, cut } = cutLength(path, 'h');
    expect(span).toBeCloseTo(14 * 2.54);
    expect(cut).toBe(Math.ceil(14 * 2.54 + 14));
    expect(cutLength(wirePath({ x: 0, y: 0 }, { x: 10, y: 4 }, 'direct'), 'direct').cut).toBeGreaterThan(Math.hypot(10, 4) * 2.54);
  });
});

describe('chips', () => {
  it('reads part numbers', () => {
    expect(findChip('74hc595')?.chip.id).toBe('595');
    expect(findChip('SN74LS00N')).toMatchObject({ family: 'LS' });
    expect(findChip('CD4017BE')?.chip.id).toBe('4017');
    expect(findChip('7400')?.family).toBe('HC');
    expect(findChip('LM358')).toBeNull();
    expect(PART_BY_ID.get('74HC00')?.chip?.def.id).toBe('00');
    expect(searchParts('decade counter').map((p) => p.id)).toContain('CD4017');
  });
  it('follow their function tables', () => {
    const nand = CHIP_BY_ID.get('00') as ChipDef;
    expect(run(nand, { 1: true, 2: true }).get(3)).toBe(false);
    expect(run(nand, { 1: true, 2: false }).get(3)).toBe(true);
    const nor = CHIP_BY_ID.get('02') as ChipDef;
    expect(run(nor, {}).get(1)).toBe(true);
    const decoder = CHIP_BY_ID.get('138') as ChipDef;
    const y = run(decoder, { 1: true, 2: true, 6: true });
    expect(y.get(12)).toBe(false);
    expect(y.get(15)).toBe(true);
    const adder = CHIP_BY_ID.get('283') as ChipDef;
    const s = run(adder, { 5: true, 3: true, 6: true, 7: true }); // 3 + 1 + carry 1 = 5
    expect([s.get(4), s.get(1), s.get(13), s.get(10), s.get(9)]).toEqual([true, false, true, false, false]);
  });
  it('count, shift and decode with memory', () => {
    const counter = CHIP_BY_ID.get('161') as ChipDef;
    const state: number[] = [];
    const enabled = { 1: true, 7: true, 9: true, 10: true };
    for (let i = 0; i < 5; i++) run(counter, { ...enabled, 2: true }, state, { 2: false });
    expect(state[0]).toBe(5);
    const shift = CHIP_BY_ID.get('595') as ChipDef;
    const st: number[] = [];
    for (const bit of [true, false, true]) run(shift, { 10: true, 14: bit, 11: true }, st, { 11: false });
    const out = run(shift, { 10: true, 12: true }, st, { 12: false });
    expect([out.get(15), out.get(1), out.get(2)]).toEqual([true, false, true]);
    const decade = CHIP_BY_ID.get('4017') as ChipDef;
    const ds: number[] = [];
    for (let i = 0; i < 12; i++) run(decade, { 14: true }, ds, { 14: false });
    expect(ds[0]).toBe(2);
  });
});

describe('layout', () => {
  it('places DIP pins across the channel', () => {
    const pins = placedPins({ id: 'u', type: '74HC00', c: 10, y: 7, rot: 0, props: {}, label: 'U1' });
    expect(pins[0]?.hole).toEqual({ c: 10, y: 7 });
    expect(pins[13]?.hole).toEqual({ c: 10, y: 4 });
    expect(pins[7]?.hole).toEqual({ c: 16, y: 4 });
  });
  it('finds the nets of the examples without mistakes', () => {
    for (const e of EXAMPLES) {
      const a = analyse(e.make());
      expect(
        a.problems.filter((p) => p.level !== 'note'),
        e.id,
      ).toEqual([]);
    }
    const a = analyse(example('led'));
    const net = (pin: string) => a.pinNet.get(pin);
    expect(net('r1.2')).toBe(net('d1.A'));
    expect(a.nets[net('r1.1') as number]?.name).toBe('+5 V');
    expect(a.nets[net('d1.K') as number]?.name).toBe('GND');
  });
  it('warns about the usual mistakes', () => {
    const base = emptyDoc();
    const noResistor = analyse({ ...base, parts: [...base.parts, { id: 'd', type: 'led', c: 8, y: -4, rot: 1, props: { span: 1 }, label: 'D1' }] });
    expect(noResistor.problems.map((p) => p.text).join(' ')).toMatch(/D1 has no resistor/);
    const backwards = analyse({
      ...base,
      parts: [...base.parts, { id: 'u', type: '74HC00', c: 16, y: 4, rot: 2, props: {}, label: 'U1' }],
      wires: [
        { id: 'w', a: { c: 16, y: 11 }, b: { c: 16, y: 14 }, route: 'v', colour: '#000' },
        { id: 'v', a: { c: 10, y: 0 }, b: { c: 10, y: -4 }, route: 'v', colour: '#f00' },
      ],
    });
    expect(backwards.problems.some((p) => p.level === 'error' && /U1 is in backwards/.test(p.text))).toBe(true);
    const shorted = analyse({ ...base, wires: [{ id: 'w', a: { c: 3, y: -4 }, b: { c: 3, y: -3 }, route: 'v', colour: '#000' }] });
    expect(shorted.problems.some((p) => /Short circuit/.test(p.text))).toBe(true);
    const floating = analyse({ ...base, parts: [...base.parts, { id: 'u', type: '74HC04', c: 10, y: 7, rot: 0, props: {}, label: 'U1' }] });
    expect(floating.problems.some((p) => /U1 inputs 1 \(1A\)/.test(p.text))).toBe(true);
  });
  it('makes build sheets', () => {
    const doc = example('555');
    const cuts = wireCuts(doc);
    expect(cuts.length).toBe(doc.wires.length);
    expect((cuts[0] as (typeof cuts)[number]).cut).toBeGreaterThanOrEqual((cuts.at(-1) as (typeof cuts)[number]).cut);
    expect(billOfMaterials(doc).find((b) => b.what.startsWith('Resistor 68'))?.count).toBe(1);
    expect(buildSheetText(doc)).toMatch(/Press U1 \(NE555 timer\) across the channel with pin 1 in f21/);
  });
});

/** Advances a simulation by `seconds`, calling `each` after every slice. */
function simulate(sim: BbSim, seconds: number, each?: () => void) {
  for (let t = 0; t < seconds - 1e-9; t += 0.05) {
    sim.advance(0.05, 1, 1e9);
    each?.();
  }
}

describe('simulation', () => {
  it('lights an LED through its resistor', () => {
    const doc = example('led');
    const sim = new BbSim(doc, analyse(doc));
    simulate(sim, 0.1);
    const current = sim.view('d1').leds?.[0] ?? 0;
    expect(current).toBeGreaterThan(0.008);
    expect(current).toBeLessThan(0.011);
    expect(sim.liveProblems()).toEqual([]);
    sim.dispose();
  });
  it('blinks with a 555', () => {
    const doc = example('555');
    const sim = new BbSim(doc, analyse(doc));
    const seen = new Set<boolean>();
    simulate(sim, 3, () => seen.add((sim.view('d1').leds?.[0] ?? 0) > 0.004));
    expect([...seen].sort()).toEqual([false, true]);
    sim.dispose();
  });
  it('counts clock pulses on a 74HC161', () => {
    const doc = example('counter');
    const sim = new BbSim(doc, analyse(doc));
    const patterns = new Set<string>();
    simulate(sim, 2.2, () => patterns.add(['d1', 'd2', 'd3', 'd4'].map((id) => ((sim.view(id).leds?.[0] ?? 0) > 0.002 ? 1 : 0)).join('')));
    expect(patterns.size).toBeGreaterThanOrEqual(4);
    expect(sim.view('u1').powered).toBe(true);
    sim.dispose();
  });
  it('steps a clock module by hand', () => {
    const doc = example('counter');
    const manual = { ...doc, parts: doc.parts.map((p) => (p.type === 'clock' ? { ...p, props: { ...p.props, manual: true } } : p)) };
    const sim = new BbSim(manual, analyse(manual));
    simulate(sim, 0.2);
    const before = sim.view('d1').leds?.[0] ?? 0;
    sim.stepClock('clk1');
    simulate(sim, 0.2);
    expect(before).toBeLessThan(0.001);
    expect(sim.view('d1').leds?.[0] ?? 0).toBeGreaterThan(0.002);
    sim.dispose();
  });
  it('runs the Blink sketch on a Nano', async () => {
    const doc = example('nano');
    const sim = new BbSim(doc, analyse(doc));
    for (let i = 0; i < 50 && !sim.mcu('a1'); i++) await new Promise((r) => setTimeout(r, 10));
    expect(sim.mcu('a1')).not.toBeNull();
    const seen = new Set<boolean>();
    simulate(sim, 1.5, () => seen.add((sim.view('d1').leds?.[0] ?? 0) > 0.003));
    expect([...seen].sort()).toEqual([false, true]);
    sim.dispose();
  });
  it('keeps chip state when the layout is edited', () => {
    const doc = example('counter');
    const first = new BbSim(doc, analyse(doc));
    simulate(first, 1.3);
    const lit = ['d1', 'd2', 'd3', 'd4'].map((id) => (first.view(id).leds?.[0] ?? 0) > 0.002);
    const edited: BbDoc = { ...doc, wires: [...doc.wires, { id: 'extra', a: { c: 60, y: 0 }, b: { c: 60, y: 2 }, route: 'v', colour: '#000' }] };
    const second = new BbSim(edited, analyse(edited), first);
    simulate(second, 0.05);
    expect(['d1', 'd2', 'd3', 'd4'].map((id) => (second.view(id).leds?.[0] ?? 0) > 0.002)).toEqual(lit);
    first.dispose();
    second.dispose();
  });
});
