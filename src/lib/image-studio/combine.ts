/** Several pictures of the same thing made into one: less noise, or the best light of each. */

export interface Frame {
  data: Uint8ClampedArray;
}
export type StackHow = 'mean' | 'median' | 'lightest' | 'darkest' | 'sharpest';

export function stack(frames: readonly Frame[], w: number, h: number, how: StackHow): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const n = frames.length;
  if (how === 'sharpest') return sharpest(frames, w, h);
  const list = new Float32Array(n);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    for (let z = 0; z < 3; z++) {
      let k = 0;
      for (const f of frames) if (f.data[o + 3] > 127) list[k++] = f.data[o + z];
      if (!k) continue;
      if (how === 'mean') {
        let sum = 0;
        for (let j = 0; j < k; j++) sum += list[j];
        out[o + z] = sum / k;
      } else {
        // A few numbers: put in order by hand.
        for (let a = 1; a < k; a++) {
          const v = list[a];
          let b = a - 1;
          for (; b >= 0 && list[b] > v; b--) list[b + 1] = list[b];
          list[b + 1] = v;
        }
        out[o + z] = how === 'lightest' ? list[k - 1] : how === 'darkest' ? list[0] : k % 2 ? list[k >> 1] : (list[(k >> 1) - 1] + list[k >> 1]) / 2;
      }
    }
    let a = 0;
    for (const f of frames) a = Math.max(a, f.data[o + 3]);
    out[o + 3] = a;
  }
  return out;
}

const grey = (d: Uint8ClampedArray, i: number) => (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) / 65280;

/** Smooths a plane: three box blurs. */
function soften(v: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(v.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) {
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += v[y * w + Math.max(0, Math.min(w - 1, x))];
      for (let x = 0; x < w; x++) {
        t[y * w + x] = sum / (2 * r + 1);
        sum += v[y * w + Math.min(w - 1, x + r + 1)] - v[y * w + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += t[Math.max(0, Math.min(h - 1, y)) * w + x];
      for (let y = 0; y < h; y++) {
        v[y * w + x] = sum / (2 * r + 1);
        sum += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
      }
    }
  }
  return v;
}

/** Focus stacking: each place from the picture in which it is sharpest. */
function sharpest(frames: readonly Frame[], w: number, h: number): Uint8ClampedArray {
  const measures = frames.map((f) => {
    const m = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = (y * w + x) * 4;
        m[y * w + x] = Math.abs(4 * grey(f.data, i) - grey(f.data, i - 4) - grey(f.data, i + 4) - grey(f.data, i - w * 4) - grey(f.data, i + w * 4));
      }
    return soften(m, w, h, 4);
  });
  const weights = frames.map(() => new Float32Array(w * h));
  for (let i = 0; i < w * h; i++) {
    let best = 0;
    for (let k = 1; k < frames.length; k++) if (measures[k][i] > measures[best][i]) best = k;
    weights[best][i] = 1;
  }
  return blend(frames, weights, w, h);
}

/** Exposure fusion after Mertens, Kautz and Van Reeth: well lit, coloured and sharp parts of each picture. */
export function fuse(frames: readonly Frame[], w: number, h: number, report?: (part: number) => void): Uint8ClampedArray {
  const weights = frames.map((f) => {
    const m = new Float32Array(w * h);
    const d = f.data;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const [r, g, b] = [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
        const mean = (r + g + b) / 3;
        const colour = Math.sqrt(((r - mean) ** 2 + (g - mean) ** 2 + (b - mean) ** 2) / 3);
        const lit = Math.exp(-((r - 0.5) ** 2 + (g - 0.5) ** 2 + (b - 0.5) ** 2) / (2 * 0.04));
        const edge = x > 0 && y > 0 && x < w - 1 && y < h - 1 ? Math.abs(4 * grey(d, i) - grey(d, i - 4) - grey(d, i + 4) - grey(d, i - w * 4) - grey(d, i + w * 4)) : 0;
        m[y * w + x] = (edge + 0.02) * (colour + 0.05) * lit + 1e-6;
      }
    return m;
  });
  return blend(frames, weights, w, h, report);
}

interface Plane {
  w: number;
  h: number;
  v: Float32Array;
}
function down(p: Plane, c: number): Plane {
  const w = Math.max(1, (p.w + 1) >> 1);
  const h = Math.max(1, (p.h + 1) >> 1);
  const K = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];
  const t = new Float32Array(w * p.h * c);
  for (let y = 0; y < p.h; y++)
    for (let x = 0; x < w; x++)
      for (let k = -2; k <= 2; k++) {
        const s = Math.max(0, Math.min(p.w - 1, x * 2 + k));
        for (let z = 0; z < c; z++) t[(y * w + x) * c + z] += p.v[(y * p.w + s) * c + z] * K[k + 2];
      }
  const v = new Float32Array(w * h * c);
  for (let y = 0; y < h; y++)
    for (let k = -2; k <= 2; k++) {
      const s = Math.max(0, Math.min(p.h - 1, y * 2 + k));
      for (let i = 0; i < w * c; i++) v[y * w * c + i] += t[s * w * c + i] * K[k + 2];
    }
  return { w, h, v };
}
function up(p: Plane, w: number, h: number, c: number): Float32Array {
  const v = new Float32Array(w * h * c);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(p.h - 1, y / 2);
    const [y0, y1, fy] = [Math.floor(sy), Math.min(p.h - 1, Math.floor(sy) + 1), sy - Math.floor(sy)];
    for (let x = 0; x < w; x++) {
      const sx = Math.min(p.w - 1, x / 2);
      const [x0, x1, fx] = [Math.floor(sx), Math.min(p.w - 1, Math.floor(sx) + 1), sx - Math.floor(sx)];
      for (let z = 0; z < c; z++)
        v[(y * w + x) * c + z] =
          (p.v[(y0 * p.w + x0) * c + z] * (1 - fx) + p.v[(y0 * p.w + x1) * c + z] * fx) * (1 - fy) + (p.v[(y1 * p.w + x0) * c + z] * (1 - fx) + p.v[(y1 * p.w + x1) * c + z] * fx) * fy;
    }
  }
  return v;
}
/** Joins pictures by weights, coarse parts softly and fine parts sharply, so that no seams show. */
export function blend(frames: readonly Frame[], weights: readonly Float32Array[], w: number, h: number, report?: (part: number) => void): Uint8ClampedArray {
  const deep = Math.max(1, Math.floor(Math.log2(Math.min(w, h))) - 2);
  for (let i = 0; i < w * h; i++) {
    let sum = 0;
    for (const m of weights) sum += m[i];
    for (const m of weights) m[i] = sum > 0 ? m[i] / sum : 1 / weights.length;
  }
  let sums: Plane[] = [];
  frames.forEach((f, n) => {
    let picture: Plane = { w, h, v: new Float32Array(w * h * 3) };
    for (let i = 0; i < w * h; i++) for (let z = 0; z < 3; z++) picture.v[i * 3 + z] = f.data[i * 4 + z];
    let weight: Plane = { w, h, v: weights[n].slice() };
    const parts: Plane[] = [];
    for (let l = 0; l <= deep; l++) {
      const last = l === deep;
      const small = last ? null : down(picture, 3);
      const v = picture.v;
      if (small) {
        const back = up(small, picture.w, picture.h, 3);
        for (let i = 0; i < v.length; i++) v[i] -= back[i];
      }
      for (let i = 0; i < picture.w * picture.h; i++) for (let z = 0; z < 3; z++) v[i * 3 + z] *= weight.v[i];
      parts.push({ w: picture.w, h: picture.h, v });
      if (small) {
        weight = down(weight, 1);
        picture = small;
      }
    }
    if (!sums.length) sums = parts;
    else
      parts.forEach((p, l) => {
        const v = sums[l].v;
        for (let i = 0; i < v.length; i++) v[i] += p.v[i];
      });
    report?.((n + 1) / frames.length);
  });
  let all = sums[sums.length - 1];
  for (let l = sums.length - 2; l >= 0; l--) {
    const back = up(all, sums[l].w, sums[l].h, 3);
    for (let i = 0; i < back.length; i++) back[i] += sums[l].v[i];
    all = { w: sums[l].w, h: sums[l].h, v: back };
  }
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    for (let z = 0; z < 3; z++) out[i * 4 + z] = all.v[i * 3 + z];
    out[i * 4 + 3] = 255;
  }
  return out;
}
