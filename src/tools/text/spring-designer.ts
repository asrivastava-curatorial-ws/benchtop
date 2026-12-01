import { fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Spring wires: shear modulus G and Young's modulus E (GPa), density, and Sut = A / d^m (MPa, d in mm). */
export const WIRES = {
  music: { name: 'Music wire (ASTM A228)', G: 81.7, E: 203.4, rho: 7850, A: 2211, m: 0.145 },
  oilTempered: { name: 'Oil-tempered (A229)', G: 77.2, E: 196.5, rho: 7850, A: 1855, m: 0.187 },
  hardDrawn: { name: 'Hard-drawn (A227)', G: 80.7, E: 197.2, rho: 7850, A: 1783, m: 0.19 },
  chromeVanadium: { name: 'Chrome-vanadium (A231)', G: 77.2, E: 203.4, rho: 7850, A: 2005, m: 0.168 },
  chromeSilicon: { name: 'Chrome-silicon (A401)', G: 77.2, E: 203.4, rho: 7850, A: 1974, m: 0.108 },
  stainless: { name: 'Stainless 302 (A313)', G: 69.0, E: 193, rho: 7920, A: 1867, m: 0.146 },
  bronze: { name: 'Phosphor bronze (B159)', G: 41.4, E: 103.4, rho: 8860, A: 1000, m: 0 },
} as const;

/** Wahl curvature-correction factor for a coil spring of index C. */
export const wahl = (c: number): number => (4 * c - 1) / (4 * c - 4) + 0.615 / c;

export default defineTextTool({
  input: false,
  output: false,
  options: [
    {
      key: 'kind',
      label: 'Spring',
      type: 'segmented',
      choices: [
        { value: 'compression', label: 'Compression' },
        { value: 'extension', label: 'Extension' },
        { value: 'torsion', label: 'Torsion' },
      ],
      default: 'compression',
    },
    { key: 'wire', label: 'Wire', type: 'select', choices: Object.entries(WIRES).map(([value, w]) => ({ value, label: w.name })), default: 'music' },
    { key: 'd', label: 'Wire diameter', type: 'number', default: 2, min: 0.1, step: 0.05, unit: 'mm' },
    { key: 'od', label: 'Outside diameter', type: 'number', default: 20, min: 0.5, step: 0.1, unit: 'mm' },
    { key: 'na', label: 'Active coils', type: 'number', default: 8, min: 1, step: 0.25 },
    {
      key: 'ends',
      label: 'Ends',
      type: 'select',
      choices: [
        { value: 'plain', label: 'Plain' },
        { value: 'plainGround', label: 'Plain and ground' },
        { value: 'squared', label: 'Squared (closed)' },
        { value: 'squaredGround', label: 'Squared and ground' },
      ],
      default: 'squaredGround',
      showIf: (v) => v.kind === 'compression',
    },
    { key: 'free', label: 'Free length', type: 'number', default: 50, min: 1, step: 0.5, unit: 'mm', showIf: (v) => v.kind !== 'torsion' },
    { key: 'load', label: 'Working load', type: 'number', default: 60, min: 0, step: 1, unit: 'N', showIf: (v) => v.kind !== 'torsion' },
    { key: 'initial', label: 'Initial tension', type: 'number', default: 5, min: 0, step: 0.5, unit: 'N', showIf: (v) => v.kind === 'extension' },
    { key: 'moment', label: 'Working moment', type: 'number', default: 400, min: 0, step: 10, unit: 'N·mm', showIf: (v) => v.kind === 'torsion' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const wire = WIRES[o.wire as keyof typeof WIRES];
    const d = o.d;
    const D = o.od - d;
    const C = D / d;
    const G = wire.G * 1000;
    const E = wire.E * 1000;
    const sut = wire.A / d ** wire.m;
    const warnings: string[] = [];
    if (C < 4) warnings.push(`Spring index ${fmt(C, 3)} is below 4: hard to coil and highly stressed on the inside.`);
    if (C > 12) warnings.push(`Spring index ${fmt(C, 3)} is above 12: the spring tangles and buckles easily.`);
    const fields: Field[] = [
      { label: 'Mean diameter D', value: `${fmt(D, 4)} mm`, mono: true },
      { label: 'Spring index C = D/d', value: fmt(C, 4), mono: true },
      { label: 'Wire tensile strength (Sut)', value: `${fmt(sut, 4)} MPa`, mono: true },
    ];
    let drawCoils = o.na;
    let drawLength = o.free;
    if (o.kind === 'torsion') {
      const ki = (4 * C * C - C - 1) / (4 * C * (C - 1));
      const sigma = (ki * 32 * o.moment) / (Math.PI * d ** 3);
      const allowed = 0.78 * sut;
      const rate = (E * d ** 4) / (64 * D * o.na);
      const angle = o.moment / rate;
      fields.push(
        { label: 'Rate', value: `${fmt(rate, 4)} N·mm/rad (${fmt((rate * Math.PI) / 180, 4)} N·mm/°)`, mono: true },
        { label: 'Twist at the working moment', value: `${fmt((angle * 180) / Math.PI, 4)}°`, mono: true },
        { label: 'Bending stress (inner fibre)', value: `${fmt(sigma, 4)} MPa`, mono: true },
        { label: 'Static safety factor (0.78 Sut)', value: fmt(allowed / sigma, 3), mono: true, tone: allowed / sigma < 1.2 ? 'bad' : 'ok' },
        { label: 'Body diameter when wound up', value: `${fmt((D * o.na) / (o.na + angle / (2 * Math.PI)), 4)} mm (mean); keep clear of the arbor`, mono: true },
      );
      drawLength = (o.na + 1) * d * 1.05;
    } else {
      const k = (G * d ** 4) / (8 * D ** 3 * o.na);
      const kw = wahl(C);
      const tau = (F: number) => (kw * 8 * F * D) / (Math.PI * d ** 3);
      fields.push({ label: 'Rate k', value: `${fmt(k, 4)} N/mm`, mono: true });
      if (o.kind === 'compression') {
        const inactive = { plain: 0, plainGround: 1, squared: 2, squaredGround: 2 }[o.ends as 'plain'] ?? 2;
        const total = o.na + inactive;
        const solid = o.ends === 'plain' ? d * (total + 1) : o.ends === 'squared' ? d * (total + 1) : d * total;
        const toSolid = o.free - solid;
        const deflection = o.load / k;
        const solidLoad = k * toSolid;
        const allowed = 0.45 * sut;
        drawCoils = total;
        fields.push(
          { label: 'Total coils', value: fmt(total, 4), mono: true },
          { label: 'Solid length', value: `${fmt(solid, 4)} mm`, mono: true },
          { label: 'Deflection at the working load', value: `${fmt(deflection, 4)} mm → length ${fmt(o.free - deflection, 4)} mm`, mono: true, tone: deflection > 0.85 * toSolid ? 'warn' : undefined },
          { label: 'Shear stress at the working load', value: `${fmt(tau(o.load), 4)} MPa (Wahl ${fmt(kw, 4)})`, mono: true },
          { label: 'Shear stress at solid', value: `${fmt(tau(solidLoad), 4)} MPa`, mono: true, tone: tau(solidLoad) > allowed ? 'warn' : 'ok' },
          { label: 'Safety at the working load (0.45 Sut)', value: fmt(allowed / tau(o.load), 3), mono: true, tone: allowed / tau(o.load) < 1.2 ? 'bad' : 'ok' },
          { label: 'Slenderness L₀/D', value: fmt(o.free / D, 3), mono: true, tone: o.free / D > 5.26 ? 'warn' : undefined },
        );
        if (deflection > toSolid) warnings.push('The working load would close the spring solid.');
        if (tau(solidLoad) > allowed) warnings.push('Closing the spring solid would overstress it (it will take a set): add a stop or use a longer spring.');
        if (o.free / D > 5.26) warnings.push('With squared and ground ends between parallel plates, a spring longer than 5.26 × D can buckle; use a guide rod or tube.');
        const pitch = (o.free - (solid - o.na * d)) / o.na;
        fields.push({ label: 'Pitch of the active coils', value: `${fmt(pitch, 4)} mm`, mono: true });
      } else {
        const deflection = Math.max(0, (o.load - o.initial) / k);
        const body = d * (o.na + 1);
        const allowed = 0.45 * sut;
        fields.push(
          { label: 'Body length', value: `${fmt(body, 4)} mm`, mono: true },
          { label: 'Extension at the working load', value: `${fmt(deflection, 4)} mm`, mono: true },
          { label: 'Shear stress at the working load', value: `${fmt(tau(o.load), 4)} MPa`, mono: true },
          { label: 'Safety in the body (0.45 Sut)', value: fmt(allowed / tau(o.load), 3), mono: true, tone: allowed / tau(o.load) < 1.2 ? 'bad' : 'ok' },
        );
        warnings.push('Hooks are usually more highly stressed than the body; check the hook bend (Shigley 10-9).');
        drawLength = body;
      }
      // Surge (first natural) frequency, both ends fixed between plates.
      const mass = (Math.PI ** 2 * d * d * D * o.na * wire.rho) / 4 / 1e9;
      const surge = 0.5 * Math.sqrt((k * 1000) / mass);
      fields.push({ label: 'Surge frequency (ends fixed)', value: `${fmt(surge, 4)} Hz; keep the forcing below about ${fmt(surge / 13, 3)} Hz`, mono: true });
    }
    // Drawing of the coil.
    const scale = Math.min(320 / drawLength, 120 / o.od);
    const y0 = 90;
    const h = (o.od * scale) / 2;
    const turns = Math.max(1, drawCoils);
    const pts: string[] = [];
    for (let i = 0; i <= turns * 24; i++) {
      const t = i / 24;
      pts.push(`${r2(40 + (t / turns) * drawLength * scale)} ${r2(y0 - h * Math.cos(2 * Math.PI * t))}`);
    }
    const svg = figure(
      420,
      190,
      `<path d='M${pts.join('L')}' fill='none' stroke='#17694e' stroke-width='${r2(Math.max(1.2, d * scale))}'/>${label(40, 175, `${o.kind} spring, Ø${fmt(o.od, 4)} mm outside, ${fmt(o.na, 3)} active coils`, { size: 11 })}`,
    );
    return { fields, warnings, preview: { kind: 'svg', svg } };
  },
});
