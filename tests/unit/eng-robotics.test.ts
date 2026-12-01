import { describe, expect, it } from 'vitest';
import { bode, margins, parsePoly, stepInfo, stepResponse, toStateSpace } from '../../src/lib/eng/control';
import { logspace } from '../../src/lib/eng/num';
import control from '../../src/tools/text/control-designer';
import conveyor, { simulateLine } from '../../src/tools/text/conveyor-sim';
import petri, { parseNet, reachability } from '../../src/tools/text/petri-net';
import pid, { simulateLoop, tuning } from '../../src/tools/text/pid-tuner';
import robot from '../../src/tools/text/robot-kinematics';
import fusion, { complementary, kalman, tiltData } from '../../src/tools/text/sensor-fusion';
import stateSpace, { charPoly } from '../../src/tools/text/state-space';
import trajectory, { quintic } from '../../src/tools/text/trajectory-planner';
import { field, run } from './helpers';

describe('control library', () => {
  it('parses polynomials and makes state-space forms', () => {
    expect(parsePoly('s^2 + 3s + 2')).toEqual([1, 3, 2]);
    expect(parsePoly('2s^3 - s')).toEqual([2, 0, -1, 0]);
    expect(parsePoly('1, 2')).toEqual([1, 2]);
    const ss = toStateSpace({ num: [1], den: [1, 3, 2] });
    expect(ss.A).toEqual([
      [0, 1],
      [-2, -3],
    ]);
  });

  it('finds margins and step responses', () => {
    const g = { num: [10], den: [1, 6, 11, 6] };
    const m = margins(bode(g, logspace(0.01, 100, 2000)));
    // 10/((s+1)(s+2)(s+3)): phase −180° at √11 rad/s, where |G| = 10/60 → GM = 20 log10(6) dB.
    expect(m.gm).toBeCloseTo(20 * Math.log10(6), 1);
    expect(m.wgm).toBeCloseTo(Math.sqrt(11), 1);
    const { t, y } = stepResponse({ num: [1], den: [1, 1] }, 10);
    expect(y[y.length - 1]).toBeCloseTo(1 - Math.exp(-10), 4);
    const info = stepInfo(t, y);
    expect(info.rise).toBeCloseTo(Math.log(9), 1);
    expect(info.overshoot).toBe(0);
  });
});

describe('robotics tools', () => {
  it('solves arms both ways', async () => {
    const result = await run(robot, '', { preset: 'planar2', mode: 'ik', workspace: false });
    expect(field(result, 'Tool position')).toBe('350, 200, 0');
    expect(result.fields?.some((f) => f.label === 'Solution 2')).toBe(true);
  });

  it('plans smooth trajectories', async () => {
    const c = quintic(0, 0, 0, 1, 0, 0, 1);
    expect(c.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 12);
    const result = await run(trajectory, (trajectory.input as { sample: string }).sample, { rate: 10 });
    expect(result.output?.split('\n')[0]).toBe('time,axis1,axis2,axis3');
  });

  it('tunes and simulates PID loops', async () => {
    const g = tuning('simc', 2, 10, 2, 2);
    expect(g.kp).toBeCloseTo(10 / (2 * 4), 9);
    const { y } = simulateLoop({ kind: 'fopdt', k: 2, tau: 10, dead: 2, zeta: 0, wn: 0 }, g.kp, g.kp / g.ti, 0, 80, 100);
    expect(y[y.length - 1]).toBeCloseTo(1, 2);
    const result = await run(pid, '');
    expect(field(result, 'Overshoot')).toMatch(/%$/);
  });

  it('designs controllers and state-space models', async () => {
    const c = await run(control, '', { view: 'step' });
    expect(field(c, 'Closed loop (unity feedback)')).toBe('stable');
    const nyquist = await run(control, '', { view: 'nyquist' });
    expect(nyquist.preview?.kind).toBe('svg');
    expect(
      charPoly([
        [0, 1],
        [-2, -3],
      ]).map((x) => +x.toFixed(9)),
    ).toEqual([1, 3, 2]);
    const ss = await run(stateSpace, '', { poles: '-4, -5' });
    expect(ss.output).toContain('denominator: 1, 3, 2');
    expect(field(ss, 'State feedback K')).toBe('18, 6');
    expect(field(ss, 'Controllable')).toMatch(/^yes/);
  });

  it('explores Petri nets', async () => {
    const net = parseNet((petri.input as { sample: string }).sample);
    const r = reachability(net);
    expect(r.complete).toBe(true);
    expect(r.deadlocks).toEqual([]);
    const result = await run(petri, (petri.input as { sample: string }).sample);
    expect(result.output?.split('\n')).toHaveLength(6);
    const dead = reachability(parseNet('place a 1\nplace b 0\ntransition go: a -> b'));
    expect(dead.deadlocks).toEqual([[0, 1]]);
  });

  it('simulates conveyor lines and filters sensors', async () => {
    const slow = simulateLine([{ name: 'A', length: 2, speed: 0.5, process: 20, spread: 0 }], 6, false, 0.5, 30, 1);
    expect(slow.throughput).toBeCloseTo(180, -1);
    expect(slow.lost).toBeGreaterThan(0);
    expect(field(await run(conveyor, ''), 'Throughput')).toMatch(/items per hour/);
    const d = tiltData(20, 100, 1, 3, 0.5, 2);
    const comp = complementary(d.t, d.accel, d.gyro, 0.98);
    const kf = kalman(d.t, d.accel, d.gyro, 0.001, 0.003, 9);
    const rms = (a: number[]) => Math.sqrt(a.reduce((s, x, i) => s + (x - (d.truth[i] as number)) ** 2, 0) / a.length);
    expect(rms(comp)).toBeLessThan(rms(d.accel));
    expect(rms(kf.angle)).toBeLessThan(rms(d.accel));
    expect(kf.bias[kf.bias.length - 1]).toBeCloseTo(2, 0);
    expect(field(await run(fusion, ''), 'Error: Kalman filter')).toMatch(/rms$/);
  });
});
