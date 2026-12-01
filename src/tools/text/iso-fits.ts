import { fmt } from '../../lib/eng/num';
import { figure, label, r2 } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

/** Nominal size steps up to 500 mm. */
const STEPS = [0, 3, 6, 10, 18, 30, 50, 80, 120, 180, 250, 315, 400, 500] as const;

/** Standard tolerance grades IT1–IT16 (µm) for each step, as in ISO 286-1. */
const IT: Record<number, readonly number[]> = {
  1: [0.8, 1, 1, 1.2, 1.5, 1.5, 2, 2.5, 3.5, 4.5, 6, 7, 8],
  2: [1.2, 1.5, 1.5, 2, 2.5, 2.5, 3, 4, 5, 7, 8, 9, 10],
  3: [2, 2.5, 2.5, 3, 4, 4, 5, 6, 8, 10, 12, 13, 15],
  4: [3, 4, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20],
  5: [4, 5, 6, 8, 9, 11, 13, 15, 18, 20, 23, 25, 27],
  6: [6, 8, 9, 11, 13, 16, 19, 22, 25, 29, 32, 36, 40],
  7: [10, 12, 15, 18, 21, 25, 30, 35, 40, 46, 52, 57, 63],
  8: [14, 18, 22, 27, 33, 39, 46, 54, 63, 72, 81, 89, 97],
  9: [25, 30, 36, 43, 52, 62, 74, 87, 100, 115, 130, 140, 155],
  10: [40, 48, 58, 70, 84, 100, 120, 140, 160, 185, 210, 230, 250],
  11: [60, 75, 90, 110, 130, 160, 190, 220, 250, 290, 320, 360, 400],
  12: [100, 120, 150, 180, 210, 250, 300, 350, 400, 460, 520, 570, 630],
  13: [140, 180, 220, 270, 330, 390, 460, 540, 630, 720, 810, 890, 970],
  14: [250, 300, 360, 430, 520, 620, 740, 870, 1000, 1150, 1300, 1400, 1550],
  15: [400, 480, 580, 700, 840, 1000, 1200, 1400, 1600, 1850, 2100, 2300, 2500],
  16: [600, 750, 900, 1100, 1300, 1600, 1900, 2200, 2500, 2900, 3200, 3600, 4000],
};

/** Shaft deviation p (µm) for each step (it does not follow a simple formula). */
const P_DEV = [6, 12, 15, 18, 22, 26, 32, 37, 43, 50, 56, 62, 68];

export function step(size: number): number {
  if (!(size > 0) || size > 500) throw new Error('Sizes from just above 0 up to 500 mm are covered.');
  for (let i = 1; i < STEPS.length; i++) if (size <= (STEPS[i] as number)) return i - 1;
  return STEPS.length - 2;
}

export const it = (grade: number, size: number): number => {
  const row = IT[grade];
  if (!row) throw new Error(`IT${grade} is not available (IT1 to IT16).`);
  return row[step(size)] as number;
};

/** ISO rounding of computed fundamental deviations. */
function round(v: number): number {
  const a = Math.abs(v);
  const q = a <= 45 ? 1 : a <= 80 ? 2 : a <= 180 ? 5 : a <= 400 ? 10 : a <= 1000 ? 20 : 50;
  return Math.sign(v) * Math.round(a / q) * q;
}

/** Fundamental deviation of a shaft (µm): which limit, and its value. */
export function shaftDeviation(letter: string, grade: number, size: number): { es: number; ei: number } {
  const s = step(size);
  const lo = s === 0 ? 1 : (STEPS[s] as number);
  const D = Math.sqrt(lo * (STEPS[s + 1] as number));
  const t = it(grade, size);
  const upper = (es: number) => ({ es, ei: es - t });
  const lower = (ei: number) => ({ es: ei + t, ei });
  switch (letter) {
    case 'a':
      return upper(-round(D <= 120 ? 265 + 1.3 * D : 3.5 * D));
    case 'b':
      return upper(-round(D <= 160 ? 140 + 0.85 * D : 1.8 * D));
    case 'c':
      return upper(-round(D <= 40 ? 52 * D ** 0.2 : 95 + 0.8 * D));
    case 'd':
      return upper(-round(16 * D ** 0.44));
    case 'e':
      return upper(-round(11 * D ** 0.41));
    case 'f':
      return upper(-round(5.5 * D ** 0.41));
    case 'g':
      return upper(-round(2.5 * D ** 0.34));
    case 'h':
      return upper(0);
    case 'js':
      return { es: t / 2, ei: -t / 2 };
    case 'k':
      return lower(grade >= 4 && grade <= 7 ? round(0.6 * Math.cbrt(D)) : 0);
    case 'm':
      return lower(it(7, size) - it(6, size));
    case 'n':
      return lower(round(5 * D ** 0.34));
    case 'p':
      return lower(P_DEV[s] as number);
    case 'r': {
      const ps = P_DEV[s] as number;
      const ss = shaftDeviation('s', grade, size).ei;
      return lower(round(Math.sqrt(ps * ss)));
    }
    case 's':
      return lower(round(D <= 50 ? it(8, size) + (D <= 10 ? 0 : D <= 30 ? 2 : 4) : it(7, size) + 0.4 * D));
    case 't':
      return lower(round(it(7, size) + 0.63 * D));
    case 'u':
      return lower(round(it(7, size) + D));
    case 'x':
      return lower(round(it(7, size) + 1.6 * D));
    case 'z':
      return lower(round(it(7, size) + 2.5 * D));
    default:
      throw new Error(`Shaft position “${letter}” is not covered.`);
  }
}

/** Hole limits (µm), by the ISO rules relating them to the shaft deviations. */
export function holeDeviation(letter: string, grade: number, size: number): { ES: number; EI: number } {
  const t = it(grade, size);
  const lower = letter.toLowerCase();
  if (lower === 'js') return { ES: t / 2, EI: -t / 2 };
  if ('abcdefgh'.includes(lower) && lower.length === 1) {
    const EI = 0 - shaftDeviation(lower, grade, size).es;
    return { ES: EI + t, EI };
  }
  const delta = grade >= 3 && grade <= 8 ? t - it(grade - 1, size) : 0;
  let ES: number;
  if (lower === 'k') ES = grade <= 8 ? -shaftDeviation('k', 7, size).ei + delta : 0;
  else if (lower === 'm') ES = grade <= 8 ? -shaftDeviation('m', grade, size).ei + delta : -shaftDeviation('m', grade, size).ei;
  else if (lower === 'n') ES = grade <= 8 ? -shaftDeviation('n', grade, size).ei + delta : 0;
  else ES = -shaftDeviation(lower, grade, size).ei + (grade <= 7 ? delta : 0);
  return { ES, EI: ES - t };
}

const parse = (text: string): [string, number] => {
  const m = /^([A-Za-z]{1,2})(\d{1,2})$/.exec(text.trim());
  if (!m) throw new Error(`“${text}” is not a tolerance class like H7 or g6.`);
  return [m[1] as string, Number(m[2])];
};

export default defineTextTool({
  input: false,
  output: false,
  options: [
    { key: 'size', label: 'Nominal size', type: 'number', default: 25, min: 0.1, max: 500, step: 1, unit: 'mm' },
    {
      key: 'fit',
      label: 'Fit',
      type: 'select',
      choices: [
        { value: 'H11/c11', label: 'H11/c11 loose running', group: 'Clearance' },
        { value: 'H9/d9', label: 'H9/d9 free running', group: 'Clearance' },
        { value: 'H8/f7', label: 'H8/f7 close running', group: 'Clearance' },
        { value: 'H7/g6', label: 'H7/g6 sliding', group: 'Clearance' },
        { value: 'H7/h6', label: 'H7/h6 locational clearance', group: 'Clearance' },
        { value: 'H7/k6', label: 'H7/k6 locational transition', group: 'Transition' },
        { value: 'H7/n6', label: 'H7/n6 locational transition (tighter)', group: 'Transition' },
        { value: 'H7/p6', label: 'H7/p6 locational interference', group: 'Interference' },
        { value: 'H7/s6', label: 'H7/s6 medium drive', group: 'Interference' },
        { value: 'H7/u6', label: 'H7/u6 force fit', group: 'Interference' },
        { value: 'C11/h11', label: 'C11/h11 loose running (shaft basis)', group: 'Shaft basis' },
        { value: 'F8/h7', label: 'F8/h7 close running (shaft basis)', group: 'Shaft basis' },
        { value: 'G7/h6', label: 'G7/h6 sliding (shaft basis)', group: 'Shaft basis' },
        { value: 'K7/h6', label: 'K7/h6 transition (shaft basis)', group: 'Shaft basis' },
        { value: 'custom', label: 'Other…' },
      ],
      default: 'H7/g6',
    },
    { key: 'hole', label: 'Hole class', type: 'text', default: 'H7', showIf: (v) => v.fit === 'custom' },
    { key: 'shaft', label: 'Shaft class', type: 'text', default: 'f7', showIf: (v) => v.fit === 'custom' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const [holeText, shaftText] = o.fit === 'custom' ? [o.hole, o.shaft] : (o.fit.split('/') as [string, string]);
    const [hl, hg] = parse(holeText);
    const [sl, sg] = parse(shaftText);
    if (hl !== hl.toUpperCase() || sl !== sl.toLowerCase()) throw new Error('Holes use capital letters (H7) and shafts small letters (g6).');
    const hole = holeDeviation(hl, hg, o.size);
    const shaft = shaftDeviation(sl, sg, o.size);
    const um = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v), 4)} µm`;
    const mm = (v: number) => fmt(o.size + v / 1000, 7);
    const maxClear = hole.ES - shaft.ei;
    const minClear = hole.EI - shaft.es;
    const kind = minClear >= 0 ? 'Clearance fit' : maxClear <= 0 ? 'Interference fit' : 'Transition fit';
    const fields: Field[] = [
      { label: `Hole ${holeText}`, value: `${um(hole.EI)} to ${um(hole.ES)}: ${mm(hole.EI)} to ${mm(hole.ES)} mm`, mono: true },
      { label: `Shaft ${shaftText}`, value: `${um(shaft.ei)} to ${um(shaft.es)}: ${mm(shaft.ei)} to ${mm(shaft.es)} mm`, mono: true },
      { label: 'Fit', value: kind, tone: 'ok' },
      {
        label: minClear >= 0 ? 'Clearance' : maxClear <= 0 ? 'Interference' : 'Range',
        value:
          minClear >= 0
            ? `${fmt(minClear, 4)} to ${fmt(maxClear, 4)} µm`
            : maxClear <= 0
              ? `${fmt(-maxClear, 4)} to ${fmt(-minClear, 4)} µm`
              : `${fmt(-minClear, 4)} µm interference to ${fmt(maxClear, 4)} µm clearance`,
        mono: true,
      },
      { label: 'IT grades here', value: `IT${hg} = ${it(hg, o.size)} µm, IT${sg} = ${it(sg, o.size)} µm`, mono: true },
    ];
    // Tolerance zones around the zero line.
    const span = Math.max(Math.abs(hole.ES), Math.abs(hole.EI), Math.abs(shaft.es), Math.abs(shaft.ei), 1);
    const s = 100 / span;
    const zone = (x: number, top: number, bottom: number, colour: string, name: string) =>
      `<rect x='${x}' y='${r2(130 - top * s)}' width='70' height='${r2(Math.max(1, (top - bottom) * s))}' fill='${colour}' fill-opacity='0.3' stroke='${colour}'/>${label(x + 35, 130 - top * s - 6, name, { anchor: 'middle', size: 12, weight: 600 })}`;
    const svg = figure(
      320,
      260,
      `<line x1='20' y1='130' x2='300' y2='130' stroke='#19222a'/>${label(24, 125, `${o.size} mm`, { size: 10 })}${zone(80, hole.ES, hole.EI, '#0072B2', holeText)}${zone(180, shaft.es, shaft.ei, '#D55E00', shaftText)}`,
    );
    return {
      fields,
      preview: { kind: 'svg', svg },
      warnings: [
        'Tolerance grades are the ISO 286-1 values; fundamental deviations are worked out from the ISO 286-1 formulas and can differ from the printed tables by a micrometre or two. Check the standard before releasing a drawing.',
      ],
    };
  },
});
