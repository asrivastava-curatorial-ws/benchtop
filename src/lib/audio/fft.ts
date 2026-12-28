/** Fourier transforms of sizes that are powers of two, in place. */
export class Fft {
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly swap: Uint32Array;

  constructor(readonly size: number) {
    this.cos = new Float64Array(size / 2);
    this.sin = new Float64Array(size / 2);
    for (let i = 0; i < size / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = Math.sin((2 * Math.PI * i) / size);
    }
    const bits = Math.log2(size);
    this.swap = new Uint32Array(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.swap[i] = r;
    }
  }

  /** Forward, or back again with `inverse` (which also divides by the size). */
  run(re: Float64Array, im: Float64Array, inverse = false): void {
    const { size: n, swap, cos, sin } = this;
    for (let i = 0; i < n; i++) {
      const j = swap[i];
      if (j > i) {
        const a = re[i];
        re[i] = re[j];
        re[j] = a;
        const b = im[i];
        im[i] = im[j];
        im[j] = b;
      }
    }
    for (let half = 1; half < n; half *= 2) {
      const step = n / (half * 2);
      for (let i = 0; i < n; i += half * 2) {
        for (let k = 0, t = 0; k < half; k++, t += step) {
          const wr = cos[t];
          const wi = inverse ? sin[t] : -sin[t];
          const p = i + k;
          const q = p + half;
          const xr = re[q] * wr - im[q] * wi;
          const xi = re[q] * wi + im[q] * wr;
          re[q] = re[p] - xr;
          im[q] = im[p] - xi;
          re[p] += xr;
          im[p] += xi;
        }
      }
    }
    if (inverse)
      for (let i = 0; i < n; i++) {
        re[i] /= n;
        im[i] /= n;
      }
  }
}

/** Where `b` starts inside the time of `a`, by comparing their loudness curves: positive when `b` began later. */
export function bestShift(a: Float32Array, b: Float32Array): { shift: number; score: number } {
  let size = 1;
  while (size < a.length + b.length) size *= 2;
  const fft = new Fft(size);
  const even = (x: Float32Array) => {
    let mean = 0;
    for (const v of x) mean += v;
    mean /= Math.max(1, x.length);
    const out = new Float64Array(size);
    let power = 0;
    for (let i = 0; i < x.length; i++) {
      out[i] = x[i] - mean;
      power += out[i] * out[i];
    }
    return { out, power };
  };
  const p = even(a);
  const q = even(b);
  // Both real signals in one transform: a + ib.
  const re = p.out;
  const im = q.out;
  fft.run(re, im);
  const xr = new Float64Array(size);
  const xi = new Float64Array(size);
  for (let k = 0; k < size; k++) {
    const m = (size - k) % size;
    const ar = (re[k] + re[m]) / 2;
    const ai = (im[k] - im[m]) / 2;
    const br = (im[k] + im[m]) / 2;
    const bi = (re[m] - re[k]) / 2;
    xr[k] = ar * br + ai * bi;
    xi[k] = ai * br - ar * bi;
  }
  fft.run(xr, xi, true);
  let best = 0;
  for (let i = 1; i < size; i++) if (xr[i] > xr[best]) best = i;
  return { shift: best > size / 2 ? best - size : best, score: xr[best] / (Math.sqrt(p.power * q.power) || 1) };
}
