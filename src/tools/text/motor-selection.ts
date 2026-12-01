import { fmt } from '../../lib/eng/num';
import { defineTextTool, type Field } from '../types';

export default defineTextTool({
  input: false,
  output: false,
  options: [
    {
      key: 'drive',
      label: 'Load',
      type: 'select',
      choices: [
        { value: 'screw', label: 'Lead screw (linear)' },
        { value: 'belt', label: 'Belt or rack and pinion (linear)' },
        { value: 'rotary', label: 'Rotary table or direct drive' },
        { value: 'conveyor', label: 'Conveyor' },
      ],
      default: 'screw',
    },
    { key: 'mass', label: 'Moving mass', type: 'number', default: 20, min: 0, step: 1, unit: 'kg', showIf: (v) => v.drive !== 'rotary' },
    { key: 'inertia', label: 'Load inertia', type: 'number', default: 0.02, min: 0, step: 0.001, unit: 'kg·m²', showIf: (v) => v.drive === 'rotary' },
    { key: 'lead', label: 'Screw lead', type: 'number', default: 10, min: 0.1, step: 1, unit: 'mm', showIf: (v) => v.drive === 'screw' },
    { key: 'pulley', label: 'Pulley or pinion diameter', type: 'number', default: 30, min: 1, step: 1, unit: 'mm', showIf: (v) => v.drive === 'belt' || v.drive === 'conveyor' },
    { key: 'friction', label: 'Friction coefficient', type: 'number', default: 0.05, min: 0, step: 0.01, showIf: (v) => v.drive !== 'rotary' },
    { key: 'force', label: 'Extra force (cutting, pushing)', type: 'number', default: 50, min: 0, step: 10, unit: 'N', showIf: (v) => v.drive !== 'rotary' },
    { key: 'incline', label: 'Incline', type: 'number', default: 0, min: -90, max: 90, step: 5, unit: '°', showIf: (v) => v.drive !== 'rotary' },
    { key: 'speed', label: 'Top speed', type: 'number', default: 0.25, min: 0.001, step: 0.05, unit: 'm/s or rev/s' },
    { key: 'accel', label: 'Time to reach top speed', type: 'number', default: 0.2, min: 0.001, step: 0.05, unit: 's' },
    { key: 'gear', label: 'Gear ratio (motor turns per load turn)', type: 'number', default: 1, min: 0.01, step: 0.5 },
    { key: 'efficiency', label: 'Mechanism efficiency', type: 'number', default: 85, min: 5, max: 100, step: 5, unit: '%' },
    { key: 'motorJ', label: 'Motor rotor inertia (if known)', type: 'number', default: 0, min: 0, step: 0.00001, unit: 'kg·m²' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const eff = o.efficiency / 100;
    const g = 9.80665;
    let reflected: number;
    let loadTorque: number;
    let motorSpeed: number;
    if (o.drive === 'rotary') {
      reflected = o.inertia / o.gear ** 2;
      loadTorque = 0;
      motorSpeed = o.speed * o.gear * 60;
    } else {
      const radius = o.drive === 'screw' ? o.lead / 1000 / (2 * Math.PI) : o.pulley / 2000;
      const angle = (o.incline * Math.PI) / 180;
      const force = o.mass * g * (Math.sin(angle) + o.friction * Math.cos(angle)) + o.force;
      reflected = (o.mass * radius ** 2) / o.gear ** 2;
      loadTorque = (force * radius) / (o.gear * eff);
      motorSpeed = (o.speed / (2 * Math.PI * radius)) * o.gear * 60;
    }
    const omega = (motorSpeed * 2 * Math.PI) / 60;
    const alpha = omega / o.accel;
    const totalJ = reflected + o.motorJ;
    const accelTorque = (totalJ * alpha) / eff;
    const peak = loadTorque + accelTorque;
    const power = peak * omega;
    const ratio = o.motorJ > 0 ? reflected / o.motorJ : Number.NaN;
    const fields: Field[] = [
      { label: 'Motor speed', value: `${fmt(motorSpeed, 5)} rpm`, mono: true },
      { label: 'Load inertia at the motor', value: `${fmt(reflected, 5)} kg·m²`, mono: true },
      { label: 'Running torque', value: `${fmt(loadTorque, 5)} N·m`, mono: true },
      { label: 'Torque to accelerate', value: `${fmt(accelTorque, 5)} N·m`, mono: true },
      { label: 'Peak torque', value: `${fmt(peak, 5)} N·m (choose with 30–50 % margin: ${fmt(peak * 1.4, 4)} N·m)`, mono: true, tone: 'ok' },
      { label: 'Peak mechanical power', value: `${fmt(power, 5)} W`, mono: true },
      { label: 'Inertia ratio load : motor', value: Number.isFinite(ratio) ? `${fmt(ratio, 4)} : 1` : 'enter the motor’s rotor inertia', mono: true, tone: ratio > 10 ? 'warn' : undefined },
    ];
    const advice: string[] = [];
    if (motorSpeed < 600 && peak < 3) advice.push('Stepper motor: high torque at low speed, open loop, simple; keep the load torque under about half the pull-out torque at this speed.');
    if (motorSpeed >= 600 || ratio > 10)
      advice.push('Servo or closed-loop stepper: holds torque at speed and corrects for lost steps; aim for an inertia ratio under 10:1 (under 5:1 for fast, stiff motion).');
    if (motorSpeed > 2000 && power > 50) advice.push('BLDC with a speed controller suits continuous high-speed running.');
    if (o.drive === 'conveyor' && power > 250) advice.push('An AC induction motor with a gearbox and inverter (VFD) suits a continuously running conveyor of this power.');
    if (motorSpeed < 100) advice.push('Very low motor speed: add a reduction so the motor runs faster and the reflected inertia falls by the ratio squared.');
    fields.push({ label: 'Suggested type', value: advice.join(' ') || 'Any type can do this; compare cost and control needs.' });
    return { fields, warnings: ['Check the motor’s torque-speed curve at this speed (steppers lose torque quickly as speed rises), its rms torque over the duty cycle, and its temperature.'] };
  },
});
