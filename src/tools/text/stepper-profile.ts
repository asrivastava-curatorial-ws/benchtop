import { sample, sCurve } from '../../lib/eng/motion';
import { fmt } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

export default defineTextTool({
  input: false,
  output: { label: 'Profile (CSV)' },
  options: [
    {
      key: 'shape',
      label: 'Profile',
      type: 'segmented',
      choices: [
        { value: 's', label: 'S-curve (jerk-limited)' },
        { value: 'trap', label: 'Trapezoidal' },
      ],
      default: 's',
    },
    { key: 'distance', label: 'Move', type: 'number', default: 200, min: 0.001, step: 1, unit: 'mm' },
    { key: 'vmax', label: 'Speed limit', type: 'number', default: 150, min: 0.001, step: 1, unit: 'mm/s' },
    { key: 'amax', label: 'Acceleration limit', type: 'number', default: 1000, min: 0.001, step: 10, unit: 'mm/s²' },
    { key: 'jmax', label: 'Jerk limit', type: 'number', default: 20000, min: 0.001, step: 100, unit: 'mm/s³', showIf: (v) => v.shape === 's' },
    { key: 'stepsPerRev', label: 'Motor steps per revolution', type: 'number', default: 200, min: 1, step: 1 },
    { key: 'microsteps', label: 'Microstepping', type: 'select', choices: ['1', '2', '4', '8', '16', '32', '64', '128', '256'], default: '16' },
    { key: 'lead', label: 'Travel per revolution (screw lead or belt pitch × teeth)', type: 'number', default: 8, min: 0.001, step: 0.5, unit: 'mm' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const profile = sCurve(o.distance, o.vmax, o.amax, o.shape === 's' ? o.jmax : Number.POSITIVE_INFINITY);
    const stepsPerMm = (o.stepsPerRev * Number(o.microsteps)) / o.lead;
    const n = 400;
    const rows = ['time s,position mm,velocity mm/s,acceleration mm/s²,step rate Hz'];
    const pos: [number, number][] = [];
    const vel: [number, number][] = [];
    const acc: [number, number][] = [];
    for (let i = 0; i <= n; i++) {
      const t = (profile.duration * i) / n;
      const [s, v, a] = sample(profile, t, o.amax);
      pos.push([t, s]);
      vel.push([t, v]);
      acc.push([t, a]);
      rows.push([fmt(t, 6), fmt(s, 7), fmt(v, 6), fmt(a, 6), fmt(v * stepsPerMm, 6)].join(','));
    }
    const peakRate = profile.peakVelocity * stepsPerMm;
    const fields: Field[] = [
      { label: 'Move time', value: `${fmt(profile.duration * 1000, 5)} ms`, mono: true },
      { label: 'Top speed reached', value: `${fmt(profile.peakVelocity, 5)} mm/s${profile.peakVelocity < o.vmax - 1e-9 ? ' (the move is too short to reach the limit)' : ''}`, mono: true },
      { label: 'Peak acceleration', value: `${fmt(profile.peakAcceleration, 5)} mm/s²`, mono: true },
      { label: 'Phase boundaries', value: profile.phases.map((t) => fmt(t * 1000, 4)).join(', ') + ' ms', mono: true },
      { label: 'Steps', value: `${fmt(o.distance * stepsPerMm, 7)} (${fmt(stepsPerMm, 6)} per mm)`, mono: true },
      { label: 'Peak step rate', value: `${fmt(peakRate / 1000, 5)} kHz`, mono: true, tone: peakRate > 100000 ? 'warn' : undefined },
      { label: 'Motor speed at the top', value: `${fmt((profile.peakVelocity / o.lead) * 60, 5)} rpm`, mono: true },
    ];
    const warnings: string[] = [];
    if (peakRate > 100000) warnings.push('Over 100 kHz most microcontrollers cannot generate steps reliably in software; lower the microstepping or use a hardware step generator.');
    const svg = xyPlot(
      [
        { name: 'velocity mm/s', points: vel },
        { name: 'acceleration ÷ 10 mm/s²', points: acc.map(([t, a]) => [t, a / 10]), dash: true },
      ],
      { title: 'Velocity and acceleration', xLabel: 'Time (s)', yLabel: 'mm/s, mm/s² ÷ 10' },
    );
    return { fields, warnings, output: rows.join('\n'), filename: 'motion-profile.csv', preview: { kind: 'svg', svg } };
  },
});
