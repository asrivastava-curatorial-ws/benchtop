import { fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** The prescaler and top value giving the frequency closest to `target`, with the most resolution. */
export function bestTimer(clock: number, target: number, maxTop: number, prescalers: readonly number[], centre: boolean) {
  let best: { prescaler: number; top: number; actual: number; error: number } | null = null;
  for (const p of prescalers) {
    const top = Math.round(clock / (p * target * (centre ? 2 : 1))) - (centre ? 0 : 1);
    if (top < 1 || top > maxTop) continue;
    const actual = clock / (p * (centre ? 2 * top : top + 1));
    const error = Math.abs(actual - target) / target;
    if (!best || error < best.error - 1e-12 || (Math.abs(error - best.error) < 1e-12 && top > best.top)) best = { prescaler: p, top, actual, error };
  }
  return best;
}

export default defineTextTool({
  input: false,
  output: { label: 'Register values' },
  options: [
    { key: 'clock', label: 'Timer clock', type: 'number', default: 16, min: 0.001, step: 1, unit: 'MHz' },
    { key: 'freq', label: 'PWM frequency', type: 'number', default: 20000, min: 0.01, step: 100, unit: 'Hz' },
    {
      key: 'bits',
      label: 'Counter width',
      type: 'select',
      choices: [
        { value: '8', label: '8-bit' },
        { value: '16', label: '16-bit' },
        { value: '32', label: '32-bit' },
      ],
      default: '16',
    },
    {
      key: 'prescalers',
      label: 'Prescalers available',
      type: 'select',
      choices: [
        { value: 'avr', label: 'AVR timer 0/1 (1, 8, 64, 256, 1024)' },
        { value: 'any', label: 'Any from 1 to 65536 (STM32, ESP32 LEDC)' },
        { value: 'pow2', label: 'Powers of two up to 128' },
      ],
      default: 'avr',
    },
    {
      key: 'mode',
      label: 'Counting',
      type: 'segmented',
      choices: [
        { value: 'edge', label: 'Edge-aligned (fast PWM)' },
        { value: 'centre', label: 'Centre-aligned (phase correct)' },
      ],
      default: 'edge',
    },
    { key: 'duty', label: 'Duty cycle', type: 'number', default: 35, min: 0, max: 100, step: 0.5, unit: '%' },
    { key: 'channels', label: 'Channels', type: 'number', default: 2, min: 1, max: 4, step: 1 },
    { key: 'phase', label: 'Phase between channels', type: 'number', default: 90, min: 0, max: 360, step: 5, unit: '°' },
    { key: 'deadtime', label: 'Dead time (complementary)', type: 'number', default: 0, min: 0, step: 10, unit: 'ns' },
    { key: 'vcc', label: 'Output high level', type: 'number', default: 5, min: 0.1, step: 0.1, unit: 'V' },
    { key: 'rc', label: 'RC filter time constant (for a DAC)', type: 'number', default: 1, min: 0, step: 0.1, unit: 'ms' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const clock = o.clock * 1e6;
    const maxTop = 2 ** Number(o.bits) - 1;
    const prescalers = o.prescalers === 'avr' ? [1, 8, 64, 256, 1024] : o.prescalers === 'pow2' ? [1, 2, 4, 8, 16, 32, 64, 128] : Array.from({ length: 65536 }, (_, i) => i + 1);
    const centre = o.mode === 'centre';
    const best = bestTimer(clock, o.freq, maxTop, prescalers, centre);
    if (!best) throw new Error('No prescaler and top value reach that frequency with this counter: change the frequency, the clock or the counter width.');
    const steps = best.top + 1;
    const compare = Math.round((o.duty / 100) * (centre ? best.top : steps));
    const actualDuty = (compare / (centre ? best.top : steps)) * 100;
    const period = 1 / best.actual;
    const fields: Field[] = [
      { label: 'Prescaler', value: String(best.prescaler), mono: true },
      { label: 'Top (period register)', value: `${best.top}${o.prescalers === 'any' ? ` (ARR = ${best.top}, PSC = ${best.prescaler - 1})` : ''}`, mono: true },
      { label: 'Actual frequency', value: `${fmt(best.actual, 7)} Hz (${fmt(best.error * 100, 3)} % off)`, mono: true, tone: best.error > 0.01 ? 'warn' : 'ok' },
      { label: 'Resolution', value: `${fmt(Math.log2(steps), 4)} bits (${steps} steps)`, mono: true, tone: steps < 256 ? 'warn' : undefined },
      { label: 'Compare value for the duty', value: `${compare} → ${fmt(actualDuty, 5)} %`, mono: true },
      { label: 'Duty step', value: `${fmt(100 / steps, 4)} %, ${fmt((period / steps) * 1e9, 4)} ns`, mono: true },
      { label: 'Average voltage', value: `${fmt((o.vcc * actualDuty) / 100, 4)} V`, mono: true },
    ];
    if (o.rc > 0) {
      const tau = o.rc / 1000;
      const ripple = o.vcc * (actualDuty / 100) * (1 - actualDuty / 100) * (period / tau);
      fields.push({ label: 'Ripple after the RC filter (approx.)', value: `${fmt(ripple * 1000, 4)} mV peak-to-peak; settles in about ${fmt(5 * tau * 1000, 3)} ms`, mono: true });
    }
    if (o.deadtime > 0) {
      const ticks = Math.ceil((o.deadtime * 1e-9 * clock) / best.prescaler);
      fields.push({ label: 'Dead time in timer ticks', value: `${ticks} (${fmt((ticks * best.prescaler * 1e9) / clock, 4)} ns)`, mono: true });
    }
    // Waveforms.
    const parts: string[] = [];
    const w = 560;
    const periods = 2;
    for (let c = 0; c < o.channels; c++) {
      const y = 30 + c * 50;
      const shift = (o.phase * c) / 360;
      const pts: string[] = [];
      for (let k = -1; k <= periods; k++) {
        const start = (k + shift) * (w / periods);
        const end = start + (actualDuty / 100) * (w / periods);
        pts.push(
          `M${r2(Math.max(0, start) + 60)} ${y + 34}L${r2(Math.max(0, start) + 60)} ${y + 6}L${r2(Math.min(w, Math.max(0, end)) + 60)} ${y + 6}L${r2(Math.min(w, Math.max(0, end)) + 60)} ${y + 34}`,
        );
      }
      parts.push(
        `<line x1='60' y1='${y + 34}' x2='${w + 60}' y2='${y + 34}' stroke='#dfe5ea'/>`,
        `<clipPath id='c${c}'><rect x='60' y='${y}' width='${w}' height='40'/></clipPath><path clip-path='url(#c${c})' d='${pts.join('')}' fill='none' stroke='#0072B2' stroke-width='2'/>`,
        label(10, y + 24, `CH${c + 1}`, { size: 11 }),
      );
    }
    const out = [`// ${fmt(best.actual, 7)} Hz, ${fmt(actualDuty, 5)} % duty`, `prescaler = ${best.prescaler};`, `top = ${best.top};`, `compare = ${compare};`].join('\n');
    return { fields, output: out, preview: { kind: 'svg', svg: figure(640, 40 + o.channels * 50, parts.join('')) } };
  },
});
