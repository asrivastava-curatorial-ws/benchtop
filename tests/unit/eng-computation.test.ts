import { describe, expect, it } from 'vitest';
import curveFitting, { fitModel, MODELS } from '../../src/tools/text/curve-fitting';
import dimensional, { piGroups } from '../../src/tools/text/dimensional-analysis';
import doe, { effects, fractional, fullFactorial } from '../../src/tools/text/doe';
import emField, { bField, eField } from '../../src/tools/text/em-field';
import equationSystem from '../../src/tools/text/equation-system';
import faultTree, { cutSets, parseTree, probability } from '../../src/tools/text/fault-tree';
import heat, { wall } from '../../src/tools/text/heat-transfer';
import monteCarlo from '../../src/tools/text/monte-carlo';
import numerical, { bisection, integrate, newton, spline } from '../../src/tools/text/numerical-methods';
import optimisation, { simplex, solveMilp } from '../../src/tools/text/optimisation';
import signal, { convolve } from '../../src/tools/text/signal-workbench';
import spc from '../../src/tools/text/spc';
import uncertainty from '../../src/tools/text/uncertainty';
import weibull, { bLife, gammaFn, mle } from '../../src/tools/text/weibull';
import { field, run } from './helpers';

const sampleOf = (spec: { input: unknown }) => (spec.input as { sample: string }).sample;

describe('numerical methods', () => {
  it('finds roots and integrals', async () => {
    const f = (x: number) => x ** 3 - 2 * x - 5;
    expect(bisection(f, 2, 3, 1e-12).x).toBeCloseTo(2.0945514815423265, 10);
    expect(newton(f, 2, 1e-12).x).toBeCloseTo(2.0945514815423265, 12);
    for (const r of integrate(Math.sin, 0, Math.PI, 20)) expect(r.value, r.name).toBeCloseTo(2, r.name.startsWith('Trapezoid') ? 2 : r.name.startsWith('Simpson') ? 4 : 6);
    const s = spline([0, 1, 2, 3], [0, 1, 8, 27]);
    expect(s(1.5)).toBeGreaterThan(1);
    expect(s(2)).toBeCloseTo(8, 10);
    const result = await run(numerical, '', { task: 'integral', f: 'exp(-x^2)', a: 0, b: 1 });
    expect(Number(field(result, '∫ f(x) dx'))).toBeCloseTo(0.746824132812427, 12);
    const ode = await run(numerical, '', { task: 'ode', f: 'y', a: 0, b: 1, n: 50, y0: 1 });
    expect(Number(field(ode, 'y(b) by RK4'))).toBeCloseTo(Math.E, 8);
  });
  it('solves linear and nonlinear systems', async () => {
    const linear = await run(equationSystem, sampleOf(equationSystem));
    expect(linear.output).toContain('x = 2');
    expect(linear.output).toContain('y = 3');
    expect(linear.output).toContain('z = -1');
    const free = await run(equationSystem, 'x + y = 2\n2x + 2y = 4');
    expect(field(free, 'Solutions')).toMatch(/Infinitely many/);
    const none = await run(equationSystem, 'x + y = 2\nx + y = 3');
    expect(field(none, 'Solutions')).toMatch(/None/);
    const circle = await run(equationSystem, 'x^2 + y^2 = 25\ny = x + 1');
    expect(field(circle, 'Solutions found')).toBe('2');
    expect(circle.output).toMatch(/x = 3\b[\s\S]*y = 4\b|x = -4[\s\S]*y = -3/);
  });
  it('optimises linear and integer programmes', async () => {
    const lp = simplex(
      [3, 5],
      [
        { coef: [1, 0], op: '<=', rhs: 4 },
        { coef: [0, 2], op: '<=', rhs: 12 },
        { coef: [3, 2], op: '<=', rhs: 18 },
      ],
    );
    expect(lp.status).toBe('optimal');
    if (lp.status === 'optimal') {
      expect(lp.value).toBeCloseTo(36, 9);
      expect(lp.x[0]).toBeCloseTo(2, 9);
      expect(lp.x[1]).toBeCloseTo(6, 9);
    }
    expect(
      simplex(
        [1, 1],
        [
          { coef: [1, 1], op: '>=', rhs: 5 },
          { coef: [1, 1], op: '<=', rhs: 3 },
        ],
      ).status,
    ).toBe('infeasible');
    expect(simplex([1, 0], [{ coef: [0, 1], op: '<=', rhs: 3 }]).status).toBe('unbounded');
    const ip = solveMilp(
      [5, 4],
      [
        { coef: [6, 4], op: '<=', rhs: 24 },
        { coef: [1, 2], op: '<=', rhs: 6 },
      ],
      new Set([0, 1]),
    );
    expect(ip.status === 'optimal' && ip.value).toBe(20);
    const result = await run(optimisation, sampleOf(optimisation));
    expect(field(result, 'Maximum')).toBe('1050');
  });
});

describe('statistics and reliability', () => {
  it('runs the Monte Carlo sample reproducibly', async () => {
    const a = await run(monteCarlo, sampleOf(monteCarlo), { n: 20000 });
    const b = await run(monteCarlo, sampleOf(monteCarlo), { n: 20000 });
    expect(field(a, 'Mean')).toBe(field(b, 'Mean'));
    expect(Number(field(a, 'Mean'))).toBeCloseTo(0.02 - 0.003 + 0.001667, 3);
    expect(a.warnings?.[0]).toMatch(/Most influential input: (shaft|bore)/);
  });
  it('designs experiments and estimates effects', async () => {
    expect(fullFactorial(3)).toHaveLength(8);
    const half = fractional(4, 1);
    expect(half.runs).toHaveLength(8);
    expect(half.runs.every((r) => r[3] === (r[0] ?? 0) * (r[1] ?? 0) * (r[2] ?? 0))).toBe(true);
    const y = fullFactorial(2).map(([a = 0, b = 0]) => 10 + 3 * a - 2 * b + a * b);
    const e = effects(fullFactorial(2), y, ['A', 'B']);
    expect(e).toEqual([
      ['A', 6],
      ['B', -4],
      ['A × B', 2],
    ]);
    const result = await run(doe, sampleOf(doe), { design: 'frac1' });
    expect(field(result, 'Runs')).toBe('8');
    expect(field(result, 'Note')).toBe('Resolution IV');
  });
  it('charts process control and capability', async () => {
    const result = await run(spc, sampleOf(spc));
    expect(result.output).toMatch(/X̄ chart: centre 25\.00/);
    expect(Number(field(result, 'Cp / Cpk (within)').split('/')[0])).toBeGreaterThan(1);
    const imr = await run(spc, '10\n11\n10\n12\n10\n11\n10\n11\n10\n12\n11\n10\n30\n10', { chart: 'imr', lsl: '', usl: '' });
    expect(imr.warnings?.join('\n')).toMatch(/I point 13 is beyond the 3σ limits/);
  });
  it('analyses fault trees exactly', async () => {
    const { nodes, top } = parseTree(sampleOf(faultTree));
    const p = probability(nodes, top);
    const power = 0.02 * 0.05;
    const vote = 3 * 0.01 ** 2 * 0.99 + 0.01 ** 3;
    expect(p).toBeCloseTo(1 - (1 - power) * (1 - vote), 14);
    expect(cutSets(nodes, top).map((c) => c.join('+'))).toEqual(['MainsFail+UpsFail', 'Sensor1+Sensor2', 'Sensor1+Sensor3', 'Sensor2+Sensor3']);
    const shared = parseTree('T = AND(G1, G2)\nG1 = OR(A, B)\nG2 = OR(A, C)\nA = 0.1\nB = 0.2\nC = 0.3');
    expect(probability(shared.nodes, shared.top)).toBeCloseTo(0.1 + 0.9 * 0.2 * 0.3, 14);
    const result = await run(faultTree, sampleOf(faultTree));
    expect(field(result, 'Minimal cut sets')).toBe('4');
  });
  it('fits Weibull data', async () => {
    expect(gammaFn(5)).toBeCloseTo(24, 10);
    expect(gammaFn(0.5)).toBeCloseTo(Math.sqrt(Math.PI), 10);
    const times = [100, 200, 300, 400, 500];
    const fit = mle(
      times,
      times.map(() => true),
    );
    expect(fit.beta).toBeGreaterThan(1.5);
    expect(bLife({ beta: 2, eta: 1000 }, 1 - Math.exp(-1))).toBeCloseTo(1000, 9);
    const result = await run(weibull, sampleOf(weibull));
    expect(field(result, 'Failures / suspensions')).toBe('7 / 3');
    expect(Number(field(result, 'Shape β'))).toBeGreaterThan(1);
  });
  it('fits curves and ranks models', async () => {
    const xs = [0, 1, 2, 3, 4, 5, 6];
    const ys = xs.map((x) => 3 * Math.exp(-0.5 * x) + 1);
    const fit = fitModel(MODELS.exponential as (typeof MODELS)[string], xs, ys);
    expect(fit.p[0]).toBeCloseTo(3, 5);
    expect(fit.p[1]).toBeCloseTo(-0.5, 5);
    expect(fit.p[2]).toBeCloseTo(1, 5);
    const result = await run(curveFitting, sampleOf(curveFitting));
    expect(field(result, 'Model')).toBe('Exponential with offset');
    const custom = await run(curveFitting, xs.map((x, i) => `${x} ${ys[i]}`).join('\n'), { model: 'custom', formula: 'a * exp(-b * x) + c', start: 'a=1, b=0.1, c=0' });
    expect(Number(field(custom, 'R²'))).toBeCloseTo(1, 8);
  });
  it('propagates measurement uncertainty', async () => {
    const result = await run(uncertainty, sampleOf(uncertainty), { trials: 20000 });
    expect(field(result, 'Result')).toMatch(/^7\.73\d* ± 0\.00\d+ g\/cm³$/);
    expect(field(result, 'Largest contributor')).toBe('h');
  });
});

describe('physics and signals', () => {
  it('computes walls, fins and fields', async () => {
    const w = wall([{ name: 'brick', t: 200, k: 0.8 }], 10, 25, 20, 0, 1);
    expect(w.u).toBeCloseTo(1 / (0.1 + 0.25 + 0.04), 10);
    const result = await run(heat, sampleOf(heat));
    expect(Number(field(result, 'U-value').split(' ')[0])).toBeCloseTo(1 / (1 / 7.7 + 0.0125 / 0.25 + 0.1 / 0.035 + 0.23 / 0.72 + 1 / 25), 3);
    const plate = await run(heat, '', { model: 'plate', time: 30 });
    expect(field(plate, 'Grid')).toMatch(/×/);
    const [ex] = eField([{ kind: 'charge', value: 1e-9, x: 0, y: 0 }], 1, 0);
    expect(ex).toBeCloseTo(8.9875517923, 8);
    const [, by] = bField([{ kind: 'wire', value: 1, x: 0, y: 0 }], 1, 0);
    expect(by).toBeCloseTo(2e-7, 15);
    const em = await run(emField, sampleOf(emField));
    expect(em.preview?.kind).toBe('svg');
  });
  it('finds π groups and checks equations', async () => {
    const { groups } = piGroups(
      ['F', 'rho', 'v', 'D', 'mu'],
      [
        [1, 1, -2, 0, 0, 0, 0],
        [1, -3, 0, 0, 0, 0, 0],
        [0, 1, -1, 0, 0, 0, 0],
        [0, 1, 0, 0, 0, 0, 0],
        [1, -1, -1, 0, 0, 0, 0],
      ],
    );
    expect(groups).toHaveLength(2);
    const result = await run(dimensional, sampleOf(dimensional));
    expect(field(result, 'π groups')).toBe('2');
    expect(field(result, 'Equation')).toBe('Consistent');
    const bad = await run(dimensional, sampleOf(dimensional), { equation: 'F = rho * v * D' });
    expect(field(bad, 'Equation')).toBe('Not consistent');
  });
  it('analyses signals', async () => {
    expect(convolve([1, 2, 3], [0, 1, 0.5]).map((v) => Math.round(v * 1e9) / 1e9 + 0)).toEqual([0, 1, 2.5, 4, 1.5]);
    const result = await run(signal, '', { expr: 'sin(2*pi*50*t) + 0.5*sin(2*pi*120*t)', rate: 1000, duration: 1 });
    expect(Number(field(result, 'Strongest frequency').split(' ')[0])).toBeCloseTo(50, 0);
    const filtered = await run(signal, '', { expr: 'sin(2*pi*50*t) + sin(2*pi*300*t)', op: 'filter', kind: 'lowpass', f1: 100, taps: 151 });
    expect(Number(field(filtered, 'Output RMS'))).toBeCloseTo(Math.SQRT1_2, 1);
  });
});
