import { stepInfo } from '../../lib/eng/control';
import { fmt } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

export interface Plant {
  kind: 'fopdt' | 'second' | 'integrator';
  k: number;
  tau: number;
  dead: number;
  zeta: number;
  wn: number;
}

/** Closed-loop step response of a PID (derivative on measurement, filtered, anti-windup) around the plant. */
export function simulateLoop(plant: Plant, kp: number, ki: number, kd: number, tEnd: number, umax: number) {
  const n = 4000;
  const dt = tEnd / n;
  const delaySteps = Math.round(plant.dead / dt);
  const buffer = new Array<number>(delaySteps + 1).fill(0);
  let x1 = 0;
  let x2 = 0;
  let integral = 0;
  let yPrev = 0;
  let dFilt = 0;
  const tf = kd > 0 ? Math.max(dt, kd / (kp || 1) / 10) : dt;
  const t: number[] = [];
  const y: number[] = [];
  const u: number[] = [];
  for (let i = 0; i <= n; i++) {
    const out = x1;
    const error = 1 - out;
    const derivative = -(out - yPrev) / dt;
    dFilt += (dt / (tf + dt)) * (derivative - dFilt);
    let control = kp * error + integral + kd * dFilt;
    if (control > umax) control = umax;
    else if (control < -umax) control = -umax;
    else integral += ki * error * dt; // stop integrating while saturated
    yPrev = out;
    t.push(i * dt);
    y.push(out);
    u.push(control);
    buffer.push(control);
    const delayed = buffer.shift() as number;
    if (plant.kind === 'fopdt') x1 += (dt / plant.tau) * (plant.k * delayed - x1);
    else if (plant.kind === 'integrator') x1 += dt * plant.k * delayed;
    else {
      const a = plant.wn * plant.wn * (plant.k * delayed - x1) - 2 * plant.zeta * plant.wn * x2;
      x2 += a * dt;
      x1 += x2 * dt;
    }
  }
  return { t, y, u };
}

/** Classic tuning rules for a first-order plus dead-time model. */
export function tuning(rule: string, k: number, tau: number, theta: number, closedLoop: number): { kp: number; ti: number; td: number } {
  const th = Math.max(theta, 1e-6);
  switch (rule) {
    case 'zn':
      return { kp: (1.2 * tau) / (k * th), ti: 2 * th, td: 0.5 * th };
    case 'cc':
      return { kp: (1 / k) * (tau / th) * (4 / 3 + th / (4 * tau)), ti: (th * (32 + (6 * th) / tau)) / (13 + (8 * th) / tau), td: (4 * th) / (11 + (2 * th) / tau) };
    case 'imc': {
      const lambda = Math.max(closedLoop, 0.8 * th);
      return { kp: (tau + th / 2) / (k * (lambda + th / 2)), ti: tau + th / 2, td: (tau * th) / (2 * tau + th) };
    }
    default: {
      // SIMC (Skogestad): PI with τc = closed-loop time constant.
      const tc = Math.max(closedLoop, th);
      return { kp: tau / (k * (tc + th)), ti: Math.min(tau, 4 * (tc + th)), td: 0 };
    }
  }
}

export default defineTextTool({
  input: false,
  output: false,
  options: [
    {
      key: 'kind',
      label: 'Process',
      type: 'select',
      choices: [
        { value: 'fopdt', label: 'First order with dead time (temperature, flow)' },
        { value: 'second', label: 'Second order (motion, positioning)' },
        { value: 'integrator', label: 'Integrating (level, position)' },
      ],
      default: 'fopdt',
    },
    { key: 'k', label: 'Process gain K', type: 'number', default: 2, step: 0.1 },
    { key: 'tau', label: 'Time constant τ', type: 'number', default: 10, min: 0.001, step: 0.5, unit: 's', showIf: (v) => v.kind === 'fopdt' },
    { key: 'dead', label: 'Dead time θ', type: 'number', default: 2, min: 0, step: 0.1, unit: 's' },
    { key: 'wn', label: 'Natural frequency ωn', type: 'number', default: 2, min: 0.001, step: 0.1, unit: 'rad/s', showIf: (v) => v.kind === 'second' },
    { key: 'zeta', label: 'Damping ratio ζ', type: 'number', default: 0.3, min: 0, step: 0.05, showIf: (v) => v.kind === 'second' },
    {
      key: 'rule',
      label: 'Gains',
      type: 'select',
      choices: [
        { value: 'manual', label: 'As entered below' },
        { value: 'simc', label: 'SIMC (Skogestad) PI' },
        { value: 'imc', label: 'IMC PID' },
        { value: 'zn', label: 'Ziegler–Nichols open loop' },
        { value: 'cc', label: 'Cohen–Coon' },
      ],
      default: 'simc',
      showIf: (v) => v.kind === 'fopdt',
    },
    {
      key: 'lambda',
      label: 'Closed-loop time constant (SIMC, IMC)',
      type: 'number',
      default: 4,
      min: 0.01,
      step: 0.5,
      unit: 's',
      showIf: (v) => v.kind === 'fopdt' && (v.rule === 'simc' || v.rule === 'imc'),
    },
    { key: 'kp', label: 'Kp', type: 'number', default: 1, step: 0.05 },
    { key: 'ki', label: 'Ki', type: 'number', default: 0.1, min: 0, step: 0.01, unit: '1/s' },
    { key: 'kd', label: 'Kd', type: 'number', default: 0, min: 0, step: 0.05, unit: 's' },
    { key: 'umax', label: 'Actuator limit (±)', type: 'number', default: 5, min: 0.01, step: 0.5 },
    { key: 'tEnd', label: 'Simulate for', type: 'number', default: 60, min: 0.1, step: 5, unit: 's' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const plant: Plant = { kind: o.kind as Plant['kind'], k: o.k, tau: o.tau, dead: o.dead, zeta: o.zeta, wn: o.wn };
    let { kp, ki, kd } = o;
    const fields: Field[] = [];
    if (o.kind === 'fopdt' && o.rule !== 'manual') {
      const g = tuning(o.rule, o.k, o.tau, o.dead, o.lambda);
      kp = g.kp;
      ki = g.ti > 0 ? g.kp / g.ti : 0;
      kd = g.kp * g.td;
      fields.push({ label: 'Tuned gains', value: `Kp ${fmt(kp, 4)}, Ti ${fmt(g.ti, 4)} s, Td ${fmt(g.td, 4)} s (Ki ${fmt(ki, 4)}, Kd ${fmt(kd, 4)})`, mono: true, tone: 'ok' });
    }
    const { t, y, u } = simulateLoop(plant, kp, ki, kd, o.tEnd, o.umax);
    const info = stepInfo(t, y);
    const iae = y.reduce((s, v, i) => s + Math.abs(1 - v) * (i ? (t[i] as number) - (t[i - 1] as number) : 0), 0);
    fields.push(
      { label: 'Rise time (10–90 %)', value: Number.isFinite(info.rise) ? `${fmt(info.rise, 4)} s` : 'does not rise to 90 %', mono: true },
      { label: 'Overshoot', value: `${fmt(info.overshoot, 4)} %`, mono: true, tone: info.overshoot > 20 ? 'warn' : 'ok' },
      { label: 'Settling time (2 %)', value: `${fmt(info.settling, 4)} s`, mono: true, tone: info.settling >= o.tEnd * 0.98 ? 'warn' : undefined },
      { label: 'Final value', value: fmt(y[y.length - 1] as number, 5), mono: true, tone: Math.abs((y[y.length - 1] as number) - 1) > 0.02 ? 'warn' : 'ok' },
      { label: 'Integral of absolute error', value: fmt(iae, 4), mono: true },
      { label: 'Largest controller output', value: fmt(Math.max(...u.map(Math.abs)), 4), mono: true, tone: Math.max(...u.map(Math.abs)) >= o.umax - 1e-9 ? 'warn' : undefined },
    );
    const warnings: string[] = [];
    if (Math.max(...y.map(Math.abs)) > 10) warnings.push('The loop is unstable with these gains: lower Kp or Ki.');
    if (Math.max(...u.map(Math.abs)) >= o.umax - 1e-9) warnings.push('The actuator saturates; the response is limited by its range rather than the tuning.');
    const step = Math.max(1, Math.floor(t.length / 500));
    const svg = xyPlot(
      [
        { name: 'process value', points: t.filter((_, i) => i % step === 0).map((x, i) => [x, y[i * step] as number]) },
        { name: 'controller output', points: t.filter((_, i) => i % step === 0).map((x, i) => [x, u[i * step] as number]), dash: true },
        {
          name: 'set point',
          points: [
            [0, 1],
            [o.tEnd, 1],
          ],
          color: '#8d99a3',
        },
      ],
      { title: 'Step response', xLabel: 'Time (s)', yLabel: 'Value' },
    );
    return { fields, warnings, preview: { kind: 'svg', svg } };
  },
});
