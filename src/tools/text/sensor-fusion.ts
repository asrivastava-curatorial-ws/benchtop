import { fmt, normal, numberRows, rng } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Synthetic tilt data: true angle, accelerometer angle (noisy, upset by vibration) and gyro rate (biased). */
export function tiltData(seconds: number, rate: number, seed: number, accelNoise: number, gyroNoise: number, bias: number) {
  const random = rng(seed);
  const n = Math.round(seconds * rate);
  const t: number[] = [];
  const truth: number[] = [];
  const accel: number[] = [];
  const gyro: number[] = [];
  for (let i = 0; i < n; i++) {
    const time = i / rate;
    const angle = 20 * Math.sin(0.5 * time) + 10 * Math.sin(1.7 * time);
    const omega = 20 * 0.5 * Math.cos(0.5 * time) + 10 * 1.7 * Math.cos(1.7 * time);
    t.push(time);
    truth.push(angle);
    accel.push(angle + normal(random, 0, accelNoise) + (time > seconds * 0.4 && time < seconds * 0.55 ? 8 * Math.sin(40 * time) : 0));
    gyro.push(omega + bias + normal(random, 0, gyroNoise));
  }
  return { t, truth, accel, gyro };
}

export function complementary(t: readonly number[], accel: readonly number[], gyro: readonly number[], alpha: number): number[] {
  const out: number[] = [accel[0] as number];
  for (let i = 1; i < t.length; i++) {
    const dt = (t[i] as number) - (t[i - 1] as number);
    out.push(alpha * ((out[i - 1] as number) + (gyro[i] as number) * dt) + (1 - alpha) * (accel[i] as number));
  }
  return out;
}

/** Two-state Kalman filter (angle and gyro bias), as used on many balancing robots. */
export function kalman(t: readonly number[], accel: readonly number[], gyro: readonly number[], qAngle: number, qBias: number, rMeasure: number): { angle: number[]; bias: number[] } {
  let angle = accel[0] as number;
  let bias = 0;
  let P = [
    [1, 0],
    [0, 1],
  ];
  const out: number[] = [angle];
  const biases: number[] = [0];
  for (let i = 1; i < t.length; i++) {
    const dt = (t[i] as number) - (t[i - 1] as number);
    angle += dt * ((gyro[i] as number) - bias);
    const [p00, p01] = P[0] as [number, number];
    const [p10, p11] = P[1] as [number, number];
    P = [
      [p00 + dt * (dt * p11 - p01 - p10 + qAngle), p01 - dt * p11],
      [p10 - dt * p11, p11 + qBias * dt],
    ];
    const s = ((P[0] as number[])[0] as number) + rMeasure;
    const k0 = ((P[0] as number[])[0] as number) / s;
    const k1 = ((P[1] as number[])[0] as number) / s;
    const y = (accel[i] as number) - angle;
    angle += k0 * y;
    bias += k1 * y;
    const [a00, a01] = P[0] as [number, number];
    P = [
      [a00 - k0 * a00, a01 - k0 * a01],
      [((P[1] as number[])[0] as number) - k1 * a00, ((P[1] as number[])[1] as number) - k1 * a01],
    ];
    out.push(angle);
    biases.push(bias);
  }
  return { angle: out, bias: biases };
}

const rms = (a: readonly number[], b: readonly number[]) => Math.sqrt(a.reduce((s, x, i) => s + (x - (b[i] as number)) ** 2, 0) / a.length);

export default defineTextTool({
  input: { label: 'Your data (optional): time s, accelerometer angle °, gyro rate °/s', placeholder: 'Leave empty to use simulated data.' },
  output: { label: 'Filtered (CSV)' },
  options: [
    { key: 'alpha', label: 'Complementary filter α', type: 'number', default: 0.98, min: 0, max: 0.9999, step: 0.005 },
    { key: 'qAngle', label: 'Kalman Q angle', type: 'number', default: 0.001, min: 0, step: 0.001 },
    { key: 'qBias', label: 'Kalman Q bias', type: 'number', default: 0.003, min: 0, step: 0.001 },
    { key: 'r', label: 'Kalman R (accelerometer variance)', type: 'number', default: 9, min: 0.0001, step: 1 },
    { key: 'accelNoise', label: 'Simulated accelerometer noise σ', type: 'number', default: 3, min: 0, step: 0.5, unit: '°' },
    { key: 'gyroNoise', label: 'Simulated gyro noise σ', type: 'number', default: 0.5, min: 0, step: 0.1, unit: '°/s' },
    { key: 'bias', label: 'Simulated gyro bias', type: 'number', default: 2, step: 0.5, unit: '°/s' },
  ],
  runOnEmpty: true,
  run(input, o) {
    let t: number[];
    let accel: number[];
    let gyro: number[];
    let truth: number[] | null = null;
    if (input.trim()) {
      const rows = numberRows(input).filter((r) => r.length >= 3);
      if (rows.length < 10) throw new Error('Give at least 10 rows of time, accelerometer angle and gyro rate.');
      t = rows.map((r) => r[0] as number);
      accel = rows.map((r) => r[1] as number);
      gyro = rows.map((r) => r[2] as number);
    } else {
      const d = tiltData(20, 100, 1, o.accelNoise, o.gyroNoise, o.bias);
      ({ t, accel, gyro, truth } = d);
    }
    const comp = complementary(t, accel, gyro, o.alpha);
    const kf = kalman(t, accel, gyro, o.qAngle, o.qBias, o.r);
    const gyroOnly: number[] = [accel[0] as number];
    for (let i = 1; i < t.length; i++) gyroOnly.push((gyroOnly[i - 1] as number) + (gyro[i] as number) * ((t[i] as number) - (t[i - 1] as number)));
    const fields: Field[] = [];
    if (truth) {
      fields.push(
        { label: 'Error: accelerometer alone', value: `${fmt(rms(accel, truth), 4)}° rms`, mono: true },
        { label: 'Error: gyro alone (drifts)', value: `${fmt(rms(gyroOnly, truth), 4)}° rms`, mono: true },
        { label: 'Error: complementary filter', value: `${fmt(rms(comp, truth), 4)}° rms`, mono: true, tone: 'ok' },
        { label: 'Error: Kalman filter', value: `${fmt(rms(kf.angle, truth), 4)}° rms`, mono: true, tone: 'ok' },
      );
    }
    const dt = ((t[t.length - 1] as number) - (t[0] as number)) / Math.max(1, t.length - 1);
    fields.push(
      { label: 'Complementary time constant', value: `${fmt((o.alpha * dt) / (1 - o.alpha), 4)} s`, mono: true },
      { label: 'Gyro bias the Kalman filter found', value: `${fmt(kf.bias[kf.bias.length - 1] as number, 4)} °/s`, mono: true },
    );
    const every = Math.max(1, Math.floor(t.length / 600));
    const pick = (v: readonly number[]) => t.filter((_, i) => i % every === 0).map((x, i) => [x, v[i * every] as number] as [number, number]);
    const series = [
      { name: 'accelerometer', points: pick(accel), color: '#b4bec6', width: 1 },
      { name: 'complementary', points: pick(comp), color: '#E69F00' },
      { name: 'Kalman', points: pick(kf.angle), color: '#0072B2' },
    ];
    if (truth) series.unshift({ name: 'true angle', points: pick(truth), color: '#19222a', width: 1 });
    const svg = xyPlot(series, { title: 'Tilt angle', xLabel: 'Time (s)', yLabel: 'Angle (°)' });
    const csv = [
      'time,accelerometer,gyro,complementary,kalman',
      ...t.map((x, i) => [fmt(x, 6), fmt(accel[i] as number, 6), fmt(gyro[i] as number, 6), fmt(comp[i] as number, 6), fmt(kf.angle[i] as number, 6)].join(',')),
    ].join('\n');
    return { fields, output: csv, filename: 'fusion.csv', preview: { kind: 'svg', svg } };
  },
});
