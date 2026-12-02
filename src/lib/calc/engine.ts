/**
 * math.js set up for the Scientific and Graphing Calculators: one instance for each angle unit,
 * each with the functions of ./functions added, and the calculator's own symbols translated.
 */
import type { MathJsInstance } from 'mathjs';
import { type AngleUnit, angleConversions, bitFunctions, CalcError, logicFunctions, numberFunctions, trigFunctions, type WordSize } from './functions';

let engines: Promise<Record<AngleUnit, MathJsInstance>> | null = null;
/** The word size the bitwise functions use, set for each evaluation (which runs at once, to the end). */
let wordSize: WordSize = 32;

/** One math.js instance for each angle unit. */
export function loadEngines(): Promise<Record<AngleUnit, MathJsInstance>> {
  engines ??= import('mathjs').then(({ all, create }) => {
    const make = (unit: AngleUnit) => {
      const math = create(all, { number: 'number' });
      math.import({ ...trigFunctions(unit), ...angleConversions, ...numberFunctions, ...bitFunctions(() => wordSize), ...logicFunctions }, { override: true });
      return math;
    };
    return { deg: make('deg'), rad: make('rad'), grad: make('grad') };
  });
  return engines;
}

/** Writes the calculator's symbols as math.js understands them. */
export function normaliseExpression(text: string): string {
  return text
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√\(/g, 'sqrt(')
    .replace(/∛\(/g, 'cbrt(')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/≠/g, '!=')
    .replace(/(\d)\s*E\s*([+-]?\d)/g, '$1e$2')
    .replace(/(\d+(?:\.\d+)?)%/g, '($1/100)');
}

/**
 * A number as the calculator shows it: whole numbers in full up to 2⁵³ (where every whole number
 * is exact), larger ones in E notation, and the rest to 14 significant digits.
 */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) return String(value);
  if (Math.abs(value) > Number.MAX_SAFE_INTEGER) return value.toExponential(13).replace(/\.?0+e/, 'e');
  return String(Number(value.toPrecision(14)));
}

export interface Answer {
  /** What the display shows, which also reads back as an expression (for Ans and the history). */
  readonly text: string;
  /** The answer as a real number (true is 1), where it is one: for memory and the number bases. */
  readonly number?: number;
}

const NO_REAL_ANSWER = 'No real answer: a value is outside what a function takes, as in asin(2) or tan(90°).';

/** Evaluates `expression` with angles in `angle` and bitwise operations on words of `bits`. */
export async function calculate(expression: string, angle: AngleUnit, bits: WordSize): Promise<Answer> {
  const math = (await loadEngines())[angle];
  wordSize = bits;
  const value: unknown = math.evaluate(normaliseExpression(expression));
  if (typeof value === 'number') {
    if (Number.isNaN(value)) throw new CalcError(NO_REAL_ANSWER);
    return { text: formatNumber(value), number: value };
  }
  if (typeof value === 'boolean') return { text: String(value), number: Number(value) };
  if (typeof value === 'function') throw new CalcError('A function needs its value in brackets, as in sin(30).');
  const complex = value as { type?: unknown; re?: unknown; im?: unknown } | null;
  if (complex?.type === 'Complex' && typeof complex.re === 'number' && typeof complex.im === 'number') {
    const { re, im } = complex;
    if (Number.isNaN(re) || Number.isNaN(im)) throw new CalcError(NO_REAL_ANSWER);
    if (im === 0) return { text: formatNumber(re), number: re };
    const imaginary = `${Math.abs(im) === 1 ? '' : formatNumber(Math.abs(im))}i`;
    return { text: re === 0 ? `${im < 0 ? '-' : ''}${imaginary}` : `${formatNumber(re)} ${im < 0 ? '-' : '+'} ${imaginary}` };
  }
  if (value === undefined || value === null) throw new CalcError('There is nothing to work out.');
  const kind = (value as { type?: unknown }).type;
  if (kind === 'ResultSet') throw new CalcError('Work out one expression at a time.');
  // Units, matrices and text, as math.js writes them.
  return { text: math.format(value, { precision: 14 }) };
}

export { CalcError };
