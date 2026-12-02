/**
 * The functions the Scientific Calculator adds to math.js:
 *
 * - trigonometry in degrees, radians or gradians: the six ratios, their inverses, atan2, the
 *   rarer ratios (versine, coversine, haversine, exsecant, chord and the rest) with their
 *   inverses, sinc and the Gudermannian; exact at whole quarter turns in degrees and gradians,
 *   so sin(180) is 0 and tan(90) has no answer;
 * - bitwise operations on whole numbers of 8, 16, 32 or 64 bits in two's complement, as a
 *   programmer's calculator does them (NOT 0 is −1, and the bits wrap at the word size);
 * - the Boolean functions math.js lacks (nand, nor, xnor, implies, iff);
 * - a few number functions (frac, trunc, double factorial, angle conversions, DMS).
 *
 * A value outside a function's domain (asin(2), tan(90°)) gives NaN, which the calculator reports
 * as "no real answer" and the graphing calculator leaves as a gap.
 */

export type AngleUnit = 'deg' | 'rad' | 'grad';
export type WordSize = 8 | 16 | 32 | 64;

export const ANGLE_UNITS: readonly AngleUnit[] = ['deg', 'rad', 'grad'];
export const WORD_SIZES: readonly WordSize[] = [8, 16, 32, 64];

/** A full turn in each unit. */
const TURN: Readonly<Record<AngleUnit, number>> = { deg: 360, rad: 2 * Math.PI, grad: 400 };

/** An error the calculator shows as it is. */
export class CalcError extends Error {}

type Fn = (...args: never[]) => unknown;

/* ---------------------------------------------------------------- angles -- */

/** sin and cos of an angle in `unit`; exact at whole quarter turns in degrees and gradians. */
function sinCos(x: number, unit: AngleUnit): readonly [number, number] {
  if (unit === 'rad' || !Number.isFinite(x)) return [Math.sin(x), Math.cos(x)];
  const quarters = x / (TURN[unit] / 4);
  if (Number.isInteger(quarters)) {
    const k = ((quarters % 4) + 4) % 4;
    return (
      [
        [0, 1],
        [1, 0],
        [0, -1],
        [-1, 0],
      ] as const
    )[k] as readonly [number, number];
  }
  // One turn off first, so large angles keep their precision.
  const radians = ((x % TURN[unit]) / TURN[unit]) * 2 * Math.PI;
  return [Math.sin(radians), Math.cos(radians)];
}

/** An angle in radians, given back in `unit`. */
const fromRadians = (radians: number, unit: AngleUnit) => (unit === 'rad' ? radians : (radians / (2 * Math.PI)) * TURN[unit]);

/** a / b, or NaN where b is 0 (the ratio has no value there). */
const ratio = (a: number, b: number) => (b === 0 ? Number.NaN : a / b);

/** Every trigonometric function, for angles in `unit`. */
export function trigFunctions(unit: AngleUnit): Record<string, Fn> {
  /** An angle as a number in `unit`, from a plain number or a math.js unit such as 90 deg. */
  const arg = (x: unknown): number => {
    if (typeof x === 'number') return x;
    const u = x as { type?: unknown; toNumber?: unknown } | null;
    if (u && u.type === 'Unit' && typeof u.toNumber === 'function') return fromRadians((u.toNumber as (to: string) => number)('rad'), unit);
    return Number(x);
  };
  const sinCosOf = (x: unknown) => sinCos(arg(x), unit);
  const sin = (x: unknown) => sinCosOf(x)[0];
  const cos = (x: unknown) => sinCosOf(x)[1];
  const angle = (radians: number) => fromRadians(radians, unit);
  const asin = (y: number) => angle(Math.asin(y));
  const acos = (y: number) => angle(Math.acos(y));
  const asec = (y: number) => acos(1 / y);
  const acsc = (y: number) => asin(1 / y);
  return {
    sin,
    cos,
    tan: (x: unknown) => {
      const [s, c] = sinCosOf(x);
      return ratio(s, c);
    },
    cot: (x: unknown) => {
      const [s, c] = sinCosOf(x);
      return ratio(c, s);
    },
    sec: (x: unknown) => ratio(1, cos(x)),
    csc: (x: unknown) => ratio(1, sin(x)),
    asin,
    acos,
    atan: (y: number) => angle(Math.atan(y)),
    // acot(0) is a quarter turn; otherwise atan(1/y), as in math.js.
    acot: (y: number) => angle(y === 0 ? Math.PI / 2 : Math.atan(1 / y)),
    asec,
    acsc,
    atan2: (y: number, x: number) => angle(Math.atan2(y, x)),
    // The rarer ratios, and their inverses.
    versin: (x: unknown) => 1 - cos(x),
    vercos: (x: unknown) => 1 + cos(x),
    coversin: (x: unknown) => 1 - sin(x),
    covercos: (x: unknown) => 1 + sin(x),
    haversin: (x: unknown) => (1 - cos(x)) / 2,
    havercos: (x: unknown) => (1 + cos(x)) / 2,
    hacoversin: (x: unknown) => (1 - sin(x)) / 2,
    hacovercos: (x: unknown) => (1 + sin(x)) / 2,
    exsec: (x: unknown) => ratio(1, cos(x)) - 1,
    excsc: (x: unknown) => ratio(1, sin(x)) - 1,
    crd: (x: unknown) => 2 * sin(arg(x) / 2),
    aversin: (y: number) => acos(1 - y),
    avercos: (y: number) => acos(y - 1),
    acoversin: (y: number) => asin(1 - y),
    acovercos: (y: number) => asin(y - 1),
    ahaversin: (y: number) => acos(1 - 2 * y),
    ahavercos: (y: number) => acos(2 * y - 1),
    ahacoversin: (y: number) => asin(1 - 2 * y),
    ahacovercos: (y: number) => asin(2 * y - 1),
    aexsec: (y: number) => asec(y + 1),
    aexcsc: (y: number) => acsc(y + 1),
    acrd: (y: number) => 2 * asin(y / 2),
    // Gudermannian: from a hyperbolic angle to a circular one, and back.
    gd: (x: number) => angle(2 * Math.atan(Math.tanh(x / 2))),
    agd: (x: unknown) => Math.atanh(sin(x)),
    // sinc is defined on radians (the unnormalised sinc of mathematics).
    sinc: (x: number) => (x === 0 ? 1 : Math.sin(x) / x),
  };
}

/** Conversions between angle units, and degrees from degrees, minutes and seconds. */
export const angleConversions: Record<string, Fn> = {
  deg2rad: (x: number) => (x / 180) * Math.PI,
  rad2deg: (x: number) => (x / Math.PI) * 180,
  deg2grad: (x: number) => (x / 9) * 10,
  grad2deg: (x: number) => (x / 10) * 9,
  rad2grad: (x: number) => (x / Math.PI) * 200,
  grad2rad: (x: number) => (x / 200) * Math.PI,
  dms: (d: number, m = 0, s = 0) => {
    // The sign is the first part's that is not 0: dms(-10, 30) and dms(0, -30) are both negative.
    const negative = d < 0 || Object.is(d, -0) || (d === 0 && (m < 0 || (m === 0 && s < 0)));
    const value = Math.abs(d) + Math.abs(m) / 60 + Math.abs(s) / 3600;
    return negative ? -value : value;
  },
};

/* --------------------------------------------------------------- numbers -- */

export const numberFunctions: Record<string, Fn> = {
  frac: (x: number) => x - Math.trunc(x),
  trunc: (x: number) => Math.trunc(x),
  /** n!! = n · (n − 2) · (n − 4) · … */
  dfact: (n: number) => {
    if (!Number.isInteger(n) || n < -1) throw new CalcError('dfact (n!!) needs a whole number from −1 up.');
    let product = 1;
    for (let k = n; k > 1; k -= 2) product *= k;
    return product;
  },
};

/* --------------------------------------------------------------- bitwise -- */

/** A whole number as a word of `bits` in two's complement. */
function word(value: unknown, bits: WordSize, name: string): bigint {
  const n = typeof value === 'boolean' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n)) throw new CalcError(`${name} works on whole numbers.`);
  return BigInt.asIntN(bits, BigInt(n));
}

/** A shift or bit position: a whole number from 0 up (below the word size where `below` is set). */
function place(value: unknown, name: string, below?: WordSize): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || (below !== undefined && value >= below)) {
    throw new CalcError(below === undefined ? `${name} needs a whole number of places from 0 up.` : `${name} needs a bit position from 0 to ${below - 1}.`);
  }
  return value;
}

const signed = (v: bigint, bits: WordSize) => Number(BigInt.asIntN(bits, v));
const unsigned = (v: bigint, bits: WordSize) => BigInt.asUintN(bits, v);

/** Every bitwise function, at the word size `bits()` gives when it runs. */
export function bitFunctions(bits: () => WordSize): Record<string, Fn> {
  const fold =
    (name: string, join: (a: bigint, b: bigint) => bigint) =>
    (...values: unknown[]) => {
      const w = bits();
      if (values.length < 2) throw new CalcError(`${name} needs at least two numbers.`);
      return signed(values.map((v) => word(v, w, name)).reduce(join), w);
    };
  const rotate = (name: string, left: boolean) => (value: unknown, by: unknown) => {
    const w = bits();
    const u = unsigned(word(value, w, name), w);
    const n = BigInt(place(by, name) % w);
    const width = BigInt(w);
    const turned = left ? (u << n) | (u >> (width - n)) : (u >> n) | (u << (width - n));
    return signed(turned, w);
  };
  const ones = (u: bigint) => {
    let count = 0;
    for (let v = u; v > 0n; v >>= 1n) count += Number(v & 1n);
    return count;
  };
  return {
    bitAnd: fold('AND', (a, b) => a & b),
    bitOr: fold('OR', (a, b) => a | b),
    bitXor: fold('XOR', (a, b) => a ^ b),
    bitNand: fold('NAND', (a, b) => ~(a & b)),
    bitNor: fold('NOR', (a, b) => ~(a | b)),
    bitXnor: fold('XNOR', (a, b) => ~(a ^ b)),
    bitNot: (value: unknown) => {
      const w = bits();
      return signed(~word(value, w, 'NOT'), w);
    },
    leftShift: (value: unknown, by: unknown) => {
      const w = bits();
      return signed(word(value, w, '<<') << BigInt(Math.min(place(by, '<<'), w)), w);
    },
    // >> keeps the sign; >>> fills with zeros.
    rightArithShift: (value: unknown, by: unknown) => {
      const w = bits();
      return signed(word(value, w, '>>') >> BigInt(Math.min(place(by, '>>'), w)), w);
    },
    rightLogShift: (value: unknown, by: unknown) => {
      const w = bits();
      return signed(unsigned(word(value, w, '>>>'), w) >> BigInt(Math.min(place(by, '>>>'), w)), w);
    },
    rol: rotate('rol', true),
    ror: rotate('ror', false),
    popcount: (value: unknown) => {
      const w = bits();
      return ones(unsigned(word(value, w, 'popcount'), w));
    },
    parity: (value: unknown) => {
      const w = bits();
      return ones(unsigned(word(value, w, 'parity'), w)) % 2;
    },
    clz: (value: unknown) => {
      const w = bits();
      const u = unsigned(word(value, w, 'clz'), w);
      return u === 0n ? w : w - u.toString(2).length;
    },
    ctz: (value: unknown) => {
      const w = bits();
      const u = unsigned(word(value, w, 'ctz'), w);
      if (u === 0n) return w;
      let count = 0;
      for (let v = u; (v & 1n) === 0n; v >>= 1n) count += 1;
      return count;
    },
    getbit: (value: unknown, at: unknown) => {
      const w = bits();
      return Number((unsigned(word(value, w, 'getbit'), w) >> BigInt(place(at, 'getbit', w))) & 1n);
    },
    setbit: (value: unknown, at: unknown) => {
      const w = bits();
      return signed(word(value, w, 'setbit') | (1n << BigInt(place(at, 'setbit', w))), w);
    },
    clearbit: (value: unknown, at: unknown) => {
      const w = bits();
      return signed(word(value, w, 'clearbit') & ~(1n << BigInt(place(at, 'clearbit', w))), w);
    },
    flipbit: (value: unknown, at: unknown) => {
      const w = bits();
      return signed(word(value, w, 'flipbit') ^ (1n << BigInt(place(at, 'flipbit', w))), w);
    },
    bitrev: (value: unknown) => {
      const w = bits();
      const text = unsigned(word(value, w, 'bitrev'), w)
        .toString(2)
        .padStart(w, '0');
      return signed(BigInt(`0b${[...text].reverse().join('')}`), w);
    },
    bswap: (value: unknown) => {
      const w = bits();
      const text = unsigned(word(value, w, 'bswap'), w)
        .toString(16)
        .padStart(w / 4, '0');
      const bytes = text.match(/../g) ?? [];
      return signed(BigInt(`0x${bytes.reverse().join('')}`), w);
    },
  };
}

/**
 * A whole number in base 16, 8 or 2: the word's bits in two's complement when the number fits
 * in the word, the plain number otherwise.
 */
export function inBase(value: number, base: 2 | 8 | 16, bits: WordSize): string {
  if (!Number.isInteger(value)) return '';
  const n = BigInt(value);
  const limit = 1n << BigInt(bits - 1);
  const fits = n >= -limit && n < limit * 2n;
  const digits = fits ? unsigned(n, bits).toString(base) : (n < 0n ? -n : n).toString(base);
  const grouped = base === 8 ? digits : digits.replace(/\B(?=(.{4})+$)/g, ' ');
  return `${!fits && n < 0n ? '−' : ''}${grouped.toUpperCase()}`;
}

/* --------------------------------------------------------------- Boolean -- */

/** True for true and for any number but 0. */
function truth(value: unknown, name: string): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && !Number.isNaN(value)) return value !== 0;
  throw new CalcError(`${name} works on true, false and numbers.`);
}

export const logicFunctions: Record<string, Fn> = {
  nand: (a: unknown, b: unknown) => !(truth(a, 'nand') && truth(b, 'nand')),
  nor: (a: unknown, b: unknown) => !(truth(a, 'nor') || truth(b, 'nor')),
  xnor: (a: unknown, b: unknown) => truth(a, 'xnor') === truth(b, 'xnor'),
  iff: (a: unknown, b: unknown) => truth(a, 'iff') === truth(b, 'iff'),
  implies: (a: unknown, b: unknown) => !truth(a, 'implies') || truth(b, 'implies'),
};
