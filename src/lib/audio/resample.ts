/** Changes the sample rate of sound that arrives in pieces, with a windowed-sinc filter. */

const ZEROS = 40;
const STEPS = 512;
let table: Float32Array | null = null;

function kaiser(x: number, beta: number): number {
  const i0 = (v: number) => {
    let sum = 1;
    let term = 1;
    for (let k = 1; k < 30; k++) {
      term *= (v / (2 * k)) ** 2;
      sum += term;
    }
    return sum;
  };
  return i0(beta * Math.sqrt(Math.max(0, 1 - x * x))) / i0(beta);
}
/** Half of a sinc with a Kaiser window, sampled finely. */
function sinc(): Float32Array {
  if (table) return table;
  const t = new Float32Array(ZEROS * STEPS + 2);
  for (let i = 0; i < t.length - 1; i++) {
    const x = i / STEPS;
    t[i] = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * kaiser(x / ZEROS, 9);
  }
  table = t;
  return t;
}

export class Resampler {
  private readonly ratio: number;
  private readonly scale: number;
  private readonly half: number;
  private tail: Float32Array;
  /** Place of the next output in `tail`, in input samples. */
  private at: number;

  constructor(
    readonly from: number,
    readonly to: number,
  ) {
    this.ratio = from / to;
    // Going down, the filter gets longer so nothing folds back.
    this.scale = Math.min(1, to / from) * 0.96;
    this.half = Math.ceil(ZEROS / this.scale) + 1;
    this.tail = new Float32Array(this.half);
    this.at = this.half;
  }

  /** The converted sound so far; `last` flushes the end. */
  push(input: Float32Array, last = false): Float32Array {
    if (this.from === this.to) return input;
    const x = new Float32Array(this.tail.length + input.length + (last ? this.half : 0));
    x.set(this.tail);
    x.set(input, this.tail.length);
    const h = sinc();
    const { scale, half, ratio } = this;
    const limit = x.length - half;
    const count = Math.max(0, Math.ceil((limit - this.at) / ratio));
    const out = new Float32Array(count);
    const fine = scale * STEPS;
    let at = this.at;
    for (let i = 0; i < count; i++, at += ratio) {
      const whole = Math.floor(at);
      const frac = at - whole;
      let sum = 0;
      let d = frac * fine;
      for (let k = whole; k >= whole - half + 1 && d < ZEROS * STEPS; k--, d += fine) {
        const j = d | 0;
        sum += x[k] * (h[j] + (h[j + 1] - h[j]) * (d - j));
      }
      d = (1 - frac) * fine;
      for (let k = whole + 1; k < whole + half && d < ZEROS * STEPS; k++, d += fine) {
        const j = d | 0;
        sum += x[k] * (h[j] + (h[j + 1] - h[j]) * (d - j));
      }
      out[i] = sum * scale;
    }
    const keep = Math.max(0, Math.floor(at) - half);
    this.tail = x.slice(keep);
    this.at = at - keep;
    return out;
  }
}

/** All of it at once. */
export const resample = (x: Float32Array, from: number, to: number): Float32Array => {
  if (from === to) return x;
  const out = new Resampler(from, to).push(x, true);
  return out.length > Math.round((x.length * to) / from) ? out.subarray(0, Math.round((x.length * to) / from)) : out;
};
