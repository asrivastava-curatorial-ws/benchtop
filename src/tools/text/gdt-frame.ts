import { figure, label } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** The fourteen characteristics (ISO 1101 / ASME Y14.5), their family and what each controls. */
const CHARACTERISTICS = {
  straightness: { name: 'Straightness', family: 'form', zone: 'a line (or, with Ø, the axis) must lie between two parallel lines or within a cylinder' },
  flatness: { name: 'Flatness', family: 'form', zone: 'the surface must lie between two parallel planes' },
  circularity: { name: 'Circularity (roundness)', family: 'form', zone: 'each circular section must lie between two concentric circles' },
  cylindricity: { name: 'Cylindricity', family: 'form', zone: 'the surface must lie between two coaxial cylinders' },
  'line-profile': { name: 'Profile of a line', family: 'profile', zone: 'each line element must lie between two lines that follow the true profile' },
  'surface-profile': { name: 'Profile of a surface', family: 'profile', zone: 'the surface must lie between two surfaces that follow the true profile' },
  angularity: { name: 'Angularity', family: 'orientation', zone: 'the feature must lie within a zone at the basic angle to the datums' },
  perpendicularity: { name: 'Perpendicularity', family: 'orientation', zone: 'the feature must lie within a zone at 90° to the datums' },
  parallelism: { name: 'Parallelism', family: 'orientation', zone: 'the feature must lie within a zone parallel to the datums' },
  position: { name: 'Position', family: 'location', zone: 'the feature (usually its axis or centre plane) must lie within a zone centred on its true position' },
  concentricity: { name: 'Concentricity', family: 'location', zone: 'the median points must lie within a cylinder coaxial with the datum axis' },
  symmetry: { name: 'Symmetry', family: 'location', zone: 'the median points must lie between two planes centred on the datum plane' },
  'circular-runout': { name: 'Circular runout', family: 'runout', zone: 'each circular element must stay within the tolerance during one turn about the datum axis' },
  'total-runout': { name: 'Total runout', family: 'runout', zone: 'the whole surface must stay within the tolerance during turns about the datum axis' },
} as const;

type Characteristic = keyof typeof CHARACTERISTICS;

/** The symbol drawn in a 24×24 cell at (x, y), in plain lines so no special font is needed. */
function symbol(kind: Characteristic, x: number, y: number): string {
  const s = "stroke='#19222a' stroke-width='1.6' fill='none' stroke-linecap='round'";
  const at = (d: string) => `<path transform='translate(${x} ${y})' d='${d}' ${s}/>`;
  switch (kind) {
    case 'straightness':
      return at('M3 12H21');
    case 'flatness':
      return at('M7 8H21L17 16H3Z');
    case 'circularity':
      return `<circle cx='${x + 12}' cy='${y + 12}' r='7' ${s}/>`;
    case 'cylindricity':
      return `<circle cx='${x + 12}' cy='${y + 12}' r='6' ${s}/>${at('M4 19L10 5M14 19L20 5')}`;
    case 'line-profile':
      return at('M4 17A8 8 0 0 1 20 17');
    case 'surface-profile':
      return at('M4 17A8 8 0 0 1 20 17Z');
    case 'angularity':
      return at('M4 19H20M4 19L17 6');
    case 'perpendicularity':
      return at('M4 19H20M12 19V4');
    case 'parallelism':
      return at('M5 19L12 5M12 19L19 5');
    case 'position':
      return `<circle cx='${x + 12}' cy='${y + 12}' r='5.5' ${s}/>${at('M12 3V21M3 12H21')}`;
    case 'concentricity':
      return `<circle cx='${x + 12}' cy='${y + 12}' r='7.5' ${s}/><circle cx='${x + 12}' cy='${y + 12}' r='3.5' ${s}/>`;
    case 'symmetry':
      return at('M5 8H19M3 12H21M5 16H19');
    case 'circular-runout':
      return at('M6 19L18 7M18 7L12 8M18 7L17 13');
    case 'total-runout':
      return at('M4 20H20M7 19L15 8M15 8L10 9M15 8L14 13M12 19L20 8M20 8L15 9');
  }
}

const MODIFIERS = { none: '', M: 'M', L: 'L', F: 'F', P: 'P', T: 'T', U: 'U' } as const;
const MODIFIER_NAMES: Record<string, string> = {
  M: 'at maximum material condition (bonus tolerance as the feature departs from MMC)',
  L: 'at least material condition',
  F: 'in the free state',
  P: 'as a projected zone',
  T: 'on the tangent plane',
  U: 'unequally disposed',
};

const circled = (letter: string, x: number, y: number) =>
  `<circle cx='${x}' cy='${y}' r='7' fill='none' stroke='#19222a' stroke-width='1.3'/>${label(x, y + 4, letter, { size: 10, anchor: 'middle', weight: 600 })}`;

export default defineTextTool({
  input: false,
  output: { label: 'SVG', language: 'xml' },
  options: [
    { key: 'characteristic', label: 'Characteristic', type: 'select', choices: Object.entries(CHARACTERISTICS).map(([value, c]) => ({ value, label: c.name, group: c.family })), default: 'position' },
    { key: 'tolerance', label: 'Tolerance', type: 'number', default: 0.2, min: 0, step: 0.005, unit: 'mm' },
    { key: 'diameter', label: 'Cylindrical zone (Ø)', type: 'toggle', default: true },
    {
      key: 'modifier',
      label: 'Material condition or zone modifier',
      type: 'select',
      choices: [
        { value: 'none', label: 'None (regardless of feature size)' },
        { value: 'M', label: 'Ⓜ Maximum material' },
        { value: 'L', label: 'Ⓛ Least material' },
        { value: 'F', label: 'Ⓕ Free state' },
        { value: 'P', label: 'Ⓟ Projected zone' },
        { value: 'T', label: 'Ⓣ Tangent plane' },
        { value: 'U', label: 'Ⓤ Unequally disposed' },
      ],
      default: 'M',
    },
    { key: 'datumA', label: 'Primary datum', type: 'text', default: 'A', placeholder: 'A' },
    { key: 'datumB', label: 'Secondary datum', type: 'text', default: 'B' },
    { key: 'datumC', label: 'Tertiary datum', type: 'text', default: 'C' },
    {
      key: 'datumMod',
      label: 'Datum modifiers (on B and C)',
      type: 'select',
      choices: [
        { value: 'none', label: 'None' },
        { value: 'M', label: 'Ⓜ at MMB' },
        { value: 'L', label: 'Ⓛ at LMB' },
      ],
      default: 'none',
    },
    { key: 'note', label: 'Note above the frame', type: 'text', default: '4× Ø6.4–6.6 THRU' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const kind = o.characteristic as Characteristic;
    const info = CHARACTERISTICS[kind];
    const datums = [o.datumA, o.datumB, o.datumC].map((d) => d.trim().toUpperCase()).filter(Boolean);
    const warnings: string[] = [];
    if (datums.some((d) => !/^[A-HJ-NPR-Z]{1,2}(-[A-HJ-NPR-Z]{1,2})?$/.test(d)))
      warnings.push('Datum letters are capitals; I, O and Q are not used (they look like numbers). A common datum is written like A-B.');
    if (info.family === 'form' && datums.length) warnings.push(`${info.name} is a form tolerance: it never has datums. Clear the datum boxes.`);
    if ((info.family === 'orientation' || info.family === 'runout') && !datums.length) warnings.push(`${info.name} needs at least one datum.`);
    if ((kind === 'concentricity' || kind === 'symmetry') && !datums.length) warnings.push(`${info.name} needs a datum.`);
    if (kind === 'concentricity' || kind === 'symmetry')
      warnings.push(`${info.name} was dropped from ASME Y14.5-2018 (ISO 1101 keeps it); position or profile usually does the job and is easier to inspect.`);
    if (
      (o.modifier === 'M' || o.modifier === 'L') &&
      ['flatness', 'circularity', 'cylindricity', 'line-profile', 'surface-profile', 'circular-runout', 'total-runout', 'concentricity', 'symmetry'].includes(kind)
    )
      warnings.push(`A material-condition modifier does not apply to ${info.name.toLowerCase()} (it applies only to features of size, with straightness of an axis, orientation and position).`);
    if (o.diameter && ['flatness', 'circularity', 'cylindricity', 'line-profile', 'surface-profile', 'circular-runout', 'total-runout', 'symmetry'].includes(kind))
      warnings.push(`A Ø zone does not suit ${info.name.toLowerCase()}; its zone is between lines or surfaces.`);
    if (o.tolerance <= 0) warnings.push('A tolerance of zero is only meaningful as 0 Ⓜ (zero at MMC); check the value.');

    // Frame layout.
    const h = 30;
    const cells: { width: number; draw: (x: number) => string }[] = [{ width: 34, draw: (x) => symbol(kind, x + 5, 3 + 0) }];
    const toleranceText = `${o.diameter ? 'Ø' : ''}${Number(o.tolerance.toFixed(4))}`;
    const modifier = MODIFIERS[o.modifier as keyof typeof MODIFIERS];
    cells.push({
      width: 16 + toleranceText.length * 8.5 + (modifier ? 20 : 0),
      draw: (x) => label(x + 8, 20, toleranceText, { size: 15 }) + (modifier ? circled(modifier, x + 16 + toleranceText.length * 8.5 + 4, 15) : ''),
    });
    datums.forEach((d, i) => {
      const mod = i > 0 && o.datumMod !== 'none' ? o.datumMod : '';
      cells.push({ width: 14 + d.length * 10 + (mod ? 20 : 0), draw: (x) => label(x + 8, 20, d, { size: 15 }) + (mod ? circled(mod, x + 14 + d.length * 10 + 4, 15) : '') });
    });
    const total = cells.reduce((s, c) => s + c.width, 0);
    const width = Math.max(total + 40, 300);
    const top = o.note.trim() ? 30 : 12;
    let x = 20;
    const parts: string[] = [];
    if (o.note.trim()) parts.push(label(20, 20, o.note.trim(), { size: 13 }));
    parts.push(`<g transform='translate(0 ${top})'>`);
    for (const cell of cells) {
      parts.push(`<rect x='${x}' y='0' width='${cell.width}' height='${h}' fill='none' stroke='#19222a' stroke-width='1.4'/>`);
      parts.push(`<g transform='translate(0 ${0})'>${cell.draw(x)}</g>`);
      x += cell.width;
    }
    parts.push('</g>');
    const svg = figure(width, top + h + 14, parts.join(''));

    const datumText = datums.length ? ` relative to datum${datums.length > 1 ? 's' : ''} ${datums.join(', ')} (in that order of precedence)` : '';
    const meaning = `${info.name}: ${info.zone}${o.diameter && (kind === 'position' || kind === 'straightness' || info.family === 'orientation') ? `; the zone is a cylinder of diameter ${o.tolerance} mm` : `; the zone is ${o.tolerance} mm wide`}${datumText}${modifier && MODIFIER_NAMES[modifier] ? `, ${MODIFIER_NAMES[modifier]}` : ''}.`;
    const fields: Field[] = [
      { label: 'Family', value: info.family },
      { label: 'Reads as', value: meaning },
      { label: 'Frame text', value: `|${info.name}| ${toleranceText}${modifier ? `(${modifier})` : ''} ${datums.map((d) => `| ${d}`).join(' ')}`, mono: true },
    ];
    return { fields, warnings, preview: { kind: 'svg', svg }, output: svg, filename: 'feature-control-frame.svg' };
  },
});
