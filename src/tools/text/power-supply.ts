import { fmt } from '../../lib/eng/num';
import { xyPlot } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** E12 values from 1 to 10. */
const E12 = [1, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2];
export const nextE12 = (v: number): number => {
  const decade = 10 ** Math.floor(Math.log10(v));
  const n = E12.find((x) => x * decade >= v * 0.999);
  return n ? n * decade : 10 * decade;
};

export default defineTextTool({
  input: false,
  output: false,
  options: [
    {
      key: 'topology',
      label: 'Topology',
      type: 'select',
      choices: [
        { value: 'buck', label: 'Buck (step-down)' },
        { value: 'boost', label: 'Boost (step-up)' },
        { value: 'buckboost', label: 'Inverting buck-boost' },
        { value: 'linear', label: 'Linear regulator (LDO)' },
      ],
      default: 'buck',
    },
    { key: 'vin', label: 'Input voltage', type: 'number', default: 12, min: 0.1, step: 0.1, unit: 'V' },
    { key: 'vout', label: 'Output voltage (magnitude)', type: 'number', default: 5, min: 0.1, step: 0.1, unit: 'V' },
    { key: 'iout', label: 'Output current', type: 'number', default: 2, min: 0.001, step: 0.1, unit: 'A' },
    { key: 'fsw', label: 'Switching frequency', type: 'number', default: 500, min: 1, step: 10, unit: 'kHz', showIf: (v) => v.topology !== 'linear' },
    { key: 'ripple', label: 'Inductor ripple (of the output or input current)', type: 'number', default: 30, min: 5, max: 100, step: 5, unit: '%', showIf: (v) => v.topology !== 'linear' },
    { key: 'vripple', label: 'Output voltage ripple', type: 'number', default: 20, min: 1, step: 1, unit: 'mV', showIf: (v) => v.topology !== 'linear' },
    { key: 'vf', label: 'Diode drop (0 for synchronous)', type: 'number', default: 0, min: 0, step: 0.05, unit: 'V', showIf: (v) => v.topology !== 'linear' },
    { key: 'rds', label: 'Switch on-resistance', type: 'number', default: 40, min: 0, step: 1, unit: 'mΩ', showIf: (v) => v.topology !== 'linear' },
    { key: 'dropout', label: 'Regulator dropout', type: 'number', default: 0.3, min: 0, step: 0.05, unit: 'V', showIf: (v) => v.topology === 'linear' },
    { key: 'iq', label: 'Quiescent current', type: 'number', default: 5, min: 0, step: 0.5, unit: 'mA', showIf: (v) => v.topology === 'linear' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const pout = o.vout * o.iout;
    const fields: Field[] = [{ label: 'Output power', value: `${fmt(pout, 4)} W`, mono: true }];
    const warnings: string[] = [];
    if (o.topology === 'linear') {
      const loss = (o.vin - o.vout) * o.iout + o.vin * (o.iq / 1000);
      fields.push(
        { label: 'Efficiency', value: `${fmt((100 * pout) / (pout + loss), 4)} %`, mono: true },
        { label: 'Heat in the regulator', value: `${fmt(loss, 4)} W`, mono: true, tone: loss > 1 ? 'warn' : 'ok' },
        { label: 'Lowest input that still regulates', value: `${fmt(o.vout + o.dropout, 4)} V`, mono: true, tone: o.vin < o.vout + o.dropout ? 'bad' : 'ok' },
      );
      if (loss > 1) warnings.push('Over about 1 W a linear regulator needs a heat sink: see Heat Sink Calculator, or use a buck converter.');
      return { fields, warnings };
    }
    const f = o.fsw * 1000;
    const vd = o.vf;
    let duty: number;
    let inductorCurrent: number;
    let label: string;
    if (o.topology === 'buck') {
      if (o.vout >= o.vin) throw new Error('A buck converter needs the input above the output.');
      duty = (o.vout + vd) / (o.vin + vd);
      inductorCurrent = o.iout;
      label = 'Buck';
    } else if (o.topology === 'boost') {
      if (o.vout <= o.vin) throw new Error('A boost converter needs the output above the input.');
      duty = 1 - o.vin / (o.vout + vd);
      inductorCurrent = o.iout / (1 - duty);
      label = 'Boost';
    } else {
      duty = (o.vout + vd) / (o.vin + o.vout + vd);
      inductorCurrent = o.iout / (1 - duty);
      label = 'Buck-boost';
    }
    const dI = (o.ripple / 100) * inductorCurrent;
    const vl = o.topology === 'buck' ? o.vin - o.vout : o.vin;
    const L = (vl * (o.topology === 'buck' ? duty : duty)) / (f * dI);
    const peak = inductorCurrent + dI / 2;
    const dv = o.vripple / 1000;
    const cout = o.topology === 'buck' ? dI / (8 * f * dv) : (o.iout * duty) / (f * dv);
    const rmsCap = o.topology === 'buck' ? dI / Math.sqrt(12) : o.iout * Math.sqrt(duty / (1 - duty));
    const conduction = (o.rds / 1000) * inductorCurrent ** 2 * duty;
    const diodeLoss = vd * o.iout * (o.topology === 'buck' ? 1 - duty : 1);
    const efficiency = pout / (pout + conduction + diodeLoss);
    fields.push(
      { label: 'Duty cycle', value: `${fmt(duty * 100, 4)} %`, mono: true, tone: duty > 0.85 ? 'warn' : undefined },
      { label: 'Inductance', value: `${fmt(L * 1e6, 4)} µH (next E12 value ${fmt(nextE12(L * 1e6), 3)} µH)`, mono: true },
      { label: 'Inductor current', value: `${fmt(inductorCurrent, 4)} A average, ${fmt(peak, 4)} A peak; pick a saturation current above ${fmt(peak * 1.2, 3)} A`, mono: true },
      { label: 'Output capacitance', value: `${fmt(cout * 1e6, 4)} µF or more (ceramic, low ESR)`, mono: true },
      { label: 'Output capacitor ripple current', value: `${fmt(rmsCap, 4)} A rms`, mono: true },
      { label: 'Estimated efficiency (conduction and diode only)', value: `${fmt(efficiency * 100, 4)} %`, mono: true },
    );
    if (duty > 0.85) warnings.push('A duty cycle above about 85 % is hard to reach in practice (minimum off-time); consider another topology or a transformer.');
    warnings.push('Switching, core and gate-drive losses are not included. Use the controller’s data sheet for compensation and layout.');
    // Inductor current over two periods.
    const T = 1 / f;
    const pts: [number, number][] = [];
    for (let k = 0; k <= 2; k += 1) {
      pts.push([k * T * 1e6, inductorCurrent - dI / 2], [(k + duty) * T * 1e6, inductorCurrent + dI / 2]);
    }
    const svg = xyPlot([{ name: `${label} inductor current`, points: pts }], { title: 'Inductor current', xLabel: 'Time (µs)', yLabel: 'A', includeZero: true });
    return { fields, warnings, preview: { kind: 'svg', svg } };
  },
});
