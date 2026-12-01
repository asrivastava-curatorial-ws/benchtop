import { describe, expect, it } from 'vitest';
import { sample, sCurve } from '../../src/lib/eng/motion';
import battery, { packFor } from '../../src/tools/text/battery-pack';
import firmware, { crc32, parseIntelHex } from '../../src/tools/text/firmware-inspector';
import gerber, { layerKind, parseGerber } from '../../src/tools/text/gerber-viewer';
import heatSink from '../../src/tools/text/heat-sink';
import irq, { parseIrqs, simulate } from '../../src/tools/text/irq-priorities';
import motor from '../../src/tools/text/motor-selection';
import pcb, { microstrip, stripline } from '../../src/tools/text/pcb-stackup';
import pinouts from '../../src/tools/text/pinouts';
import power from '../../src/tools/text/power-supply';
import pwm, { bestTimer } from '../../src/tools/text/pwm-designer';
import registerMap, { cHeader, parseRegisters } from '../../src/tools/text/register-map';
import stepper from '../../src/tools/text/stepper-profile';
import timing from '../../src/tools/text/timing-diagram';
import usb, { decode, parseHex } from '../../src/tools/text/usb-descriptor';
import harness, { parseHarness } from '../../src/tools/text/wiring-harness';
import { field, run } from './helpers';

const sampleOf = (spec: { input: unknown }) => (spec.input as { sample: string }).sample;

describe('electronics tools', () => {
  it('estimates trace impedance', async () => {
    const ms = microstrip(0.36, 0.21, 0.035, 4.2);
    expect(ms.z0).toBeGreaterThan(45);
    expect(ms.z0).toBeLessThan(56);
    expect(ms.eeff).toBeGreaterThan(2.9);
    expect(ms.eeff).toBeLessThan(3.6);
    const sl = stripline(0.15, 0.5, 0.018, 4.2);
    expect(sl).toBeGreaterThan(40);
    expect(sl).toBeLessThan(65);
    const result = await run(pcb, '');
    expect(field(result, 'Width for the target on the outer layer')).toMatch(/mm$/);
  });

  it('draws pinouts and timing diagrams', async () => {
    const p = await run(pinouts, '', { part: 'ne555', find: 'trig' });
    expect(field(p, 'Pins with')).toBe('2: TRIG');
    expect(p.preview?.kind).toBe('svg');
    const t = await run(timing, sampleOf(timing));
    expect(t.output).toContain('mosi');
    expect(t.output).toContain('A7');
  });

  it('writes register headers and checks overlaps', async () => {
    const regs = parseRegisters(sampleOf(registerMap));
    const header = cHeader(regs.peripheral, regs.base, regs.registers);
    expect(header).toContain('#define TIMER0_CTRL_PRESCALE_Msk 0x00000F00UL');
    expect(header).toContain('#define TIMER0_BASE 0x40001000UL');
    const bad = await run(registerMap, 'registers:\n  - name: A\n    offset: 0\n    fields:\n      - { name: X, bits: "3:0" }\n      - { name: Y, bits: "4:2" }');
    expect(bad.warnings?.join(' ')).toContain('overlaps');
  });

  it('simulates interrupt preemption', async () => {
    const irqs = parseIrqs('slow, 2, 100, 0\nfast, 0, 10, 20');
    const { slices, latency } = simulate(irqs, 0);
    expect(latency.get(1)).toEqual([0]);
    expect(slices.map((s) => s.irq)).toEqual([0, 1, 0]);
    // With no preemption bits, the fast one must wait for the slow one to finish.
    const grouped = simulate(irqs, 4);
    expect(grouped.latency.get(1)).toEqual([80]);
    expect((await run(irq, sampleOf(irq))).preview?.kind).toBe('svg');
  });

  it('designs PWM, supplies, packs, heat sinks and motors', async () => {
    expect(bestTimer(16e6, 20000, 65535, [1, 8, 64, 256, 1024], false)).toMatchObject({ prescaler: 1, top: 799 });
    expect(field(await run(pwm, ''), 'Actual frequency')).toMatch(/^20000 Hz/);
    expect(field(await run(power, ''), 'Duty cycle')).toBe('41.67 %');
    expect(packFor(36, 12, 3.6, 3)).toEqual({ s: 10, p: 4 });
    expect(field(await run(battery, ''), 'Configuration')).toBe('10S4P (40 cells)');
    expect(field(await run(heatSink, ''), 'Heat sink needed θsa')).toMatch(/°C\/W/);
    expect(field(await run(motor, ''), 'Peak torque')).toMatch(/N·m/);
  });

  it('plans S-curve and trapezoidal moves that end at rest at the target', async () => {
    for (const jerk of [20000, Number.POSITIVE_INFINITY]) {
      const p = sCurve(200, 150, 1000, jerk);
      const [s, v] = sample(p, p.duration, 1000);
      expect(s).toBeCloseTo(200, 6);
      expect(v).toBeCloseTo(0, 6);
      expect(p.peakVelocity).toBeCloseTo(150, 9);
    }
    const short = sCurve(5, 150, 1000, 20000);
    expect(short.peakVelocity).toBeLessThan(150);
    expect(sample(short, short.duration, 1000)[0]).toBeCloseTo(5, 6);
    expect((await run(stepper, '')).output?.split('\n').length).toBe(402);
  });

  it('decodes USB descriptors and firmware files', async () => {
    const { lines, problems } = decode(parseHex(sampleOf(usb)));
    expect(problems).toEqual([]);
    expect(lines.join('\n')).toContain('0x6666 : 0x0001');
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const hex = ':0400000001020304F2\n:00000001FF\n';
    const image = parseIntelHex(hex);
    expect(image.runs[0]?.bytes).toEqual(Uint8Array.from([1, 2, 3, 4]));
    expect(image.notes).toEqual([]);
    const result = await run(firmware, hex, { convert: true });
    expect(field(result, 'Format')).toBe('Intel HEX');
    expect(result.binary?.bytes).toEqual(Uint8Array.from([1, 2, 3, 4]));
  });

  it('draws harnesses and boards', async () => {
    const { links, problems } = parseHarness(sampleOf(harness));
    expect(problems).toEqual([]);
    expect(links.map((l) => l.to?.[1])).toEqual([1, 2, 4, 3]);
    expect((await run(harness, sampleOf(harness))).output).toContain('Wire,0.3,m');
    expect(layerKind('board-F_Cu.gbr')).toBe('top');
    expect(layerKind('board.drl')).toBe('drill');
    const layer = parseGerber('top.gtl', '%FSLAX26Y26*%\n%MOMM*%\n%ADD10C,0.5*%\nD10*\nX0Y0D02*\nX10000000Y0D01*\nX5000000Y5000000D03*\nM02*');
    expect(layer.bounds[2]).toBeCloseTo(10.25, 6);
    const result = await run(gerber, '%FSLAX26Y26*%\n%MOMM*%\n%ADD10C,0.5*%\nD10*\nX0Y0D02*\nX10000000Y0D01*\nM02*');
    expect(result.preview?.kind).toBe('svg');
  });
});
