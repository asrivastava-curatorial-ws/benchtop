import { describe, expect, it } from 'vitest';
import { compatible, type Diagram, NODES, noIo, Runner, runOrder, spectrum, type Value } from '../../src/lib/vi/engine';
import { EXAMPLES } from '../../src/lib/vi/examples';

const diagram = (nodes: Diagram['nodes'], wires: Diagram['wires']): Diagram => ({ version: 1, name: 't', rate: 10, nodes, wires });
const n = (id: string, type: string, props: Record<string, Value> = {}) => ({ id, type, x: 0, y: 0, props });
const w = (from: string, fromPort: number, to: string, toPort: number) => ({ id: `${from}>${to}:${toPort}`, from, fromPort, to, toPort });
const run = (d: Diagram, ticks: number, controls = new Map<string, Value>(), dt = 0.1) => {
  const runner = new Runner(d, noIo);
  let last = runner.tick(dt, controls);
  for (let i = 1; i < ticks; i++) last = runner.tick(dt, controls);
  return last;
};

describe('Virtual Instrument Lab engine', () => {
  it('runs nodes in data order and shows results on indicators', () => {
    const d = diagram(
      [n('show', 'numeric-indicator'), n('add', 'add'), n('a', 'constant', { value: 2 }), n('b', 'knob', { value: 40 })],
      [w('add', 0, 'show', 0), w('a', 0, 'add', 0), w('b', 0, 'add', 1)],
    );
    expect(runOrder(d).indexOf('add')).toBeLessThan(runOrder(d).indexOf('show'));
    expect(run(d, 1).displays.get('show')).toBe(42);
    expect(run(d, 1, new Map([['b', 8]])).displays.get('show')).toBe(10);
  });

  it('refuses a loop without a feedback node and runs one with it', () => {
    const loop = diagram([n('a', 'add'), n('b', 'add')], [w('a', 0, 'b', 0), w('b', 0, 'a', 0)]);
    expect(() => runOrder(loop)).toThrow(/feed each other in a loop/);
    // count = previous + 1, through a shift register
    const counter = diagram(
      [n('fb', 'feedback', { initial: 0 }), n('one', 'constant', { value: 1 }), n('sum', 'add'), n('show', 'numeric-indicator')],
      [w('fb', 0, 'sum', 0), w('one', 0, 'sum', 1), w('sum', 0, 'fb', 0), w('sum', 0, 'show', 0)],
    );
    expect(run(counter, 5).displays.get('show')).toBe(5);
  });

  it('keeps a chart’s history and builds arrays', () => {
    const d = diagram(
      [n('t', 'counter'), n('chart', 'chart', { history: 10 }), n('buf', 'buffer', { size: 3 }), n('len', 'length'), n('show', 'numeric-indicator')],
      [w('t', 0, 'chart', 0), w('t', 0, 'buf', 0), w('buf', 0, 'len', 0), w('len', 0, 'show', 0)],
    );
    const result = run(d, 25);
    expect(result.displays.get('chart')).toEqual([15, 16, 17, 18, 19, 20, 21, 22, 23, 24]);
    expect(result.displays.get('show')).toBe(3);
  });

  it('finds the frequency of a tone with the FFT', () => {
    const d = diagram(
      [n('wave', 'waveform', { frequency: 50, rate: 1000, samples: 512, shape: 'sine' }), n('fft', 'fft', { rate: 1000 }), n('peak', 'numeric-indicator')],
      [w('wave', 0, 'fft', 0), w('fft', 1, 'peak', 0)],
    );
    expect(Math.abs((run(d, 1).displays.get('peak') as number) - 50)).toBeLessThan(2);
    const spec = spectrum(Array.from({ length: 64 }, (_, i) => 2 * Math.sin((2 * Math.PI * 8 * i) / 64)));
    expect(spec.indexOf(Math.max(...spec))).toBe(8);
  });

  it('holds a tank level with the PID controller', () => {
    const d = (EXAMPLES.find((e) => e.id === 'pid') as (typeof EXAMPLES)[number]).make();
    const result = run(
      d,
      1200,
      new Map<string, Value>([
        ['sp', 60],
        ['drain', 50],
      ]),
      0.05,
    );
    expect(Math.abs((result.displays.get('meter') as number) - 60)).toBeLessThan(2);
  });

  it('reads numbers from serial-style lines and switches with hysteresis', () => {
    const d = diagram(
      [n('txt', 'text-control'), n('parse', 'parse', { after: 'temp=' }), n('show', 'numeric-indicator'), n('h', 'hysteresis', { low: 20, high: 25 }), n('led', 'led')],
      [w('txt', 0, 'parse', 0), w('parse', 0, 'show', 0), w('parse', 0, 'h', 0), w('h', 0, 'led', 0)],
    );
    const runner = new Runner(d, noIo);
    const at = (line: string) => runner.tick(0.1, new Map([['txt', line]]));
    expect(at('hum=40 temp=23.5').displays.get('show')).toBe(23.5);
    expect(at('temp=26').displays.get('led')).toBe(true);
    expect(at('temp=22').displays.get('led')).toBe(true);
    expect(at('temp=19.9').displays.get('led')).toBe(false);
  });

  it('runs every example without errors', () => {
    for (const example of EXAMPLES) {
      const result = run(example.make(), 50);
      expect(result.errors.size, example.id).toBe(0);
    }
  });

  it('gives every node type a unique name, a description and sensible ports', () => {
    expect(new Set(NODES.map((d) => d.type)).size).toBe(NODES.length);
    for (const def of NODES) {
      expect(def.help.length, def.type).toBeGreaterThan(5);
      if (def.panel === 'control') expect(def.inputs.length, def.type).toBe(0);
      if (def.panel === 'indicator') expect(def.outputs.length, def.type).toBe(0);
    }
    expect(compatible('number', 'array')).toBe(true);
    expect(compatible('array', 'boolean')).toBe(false);
  });
});
