/** The magnetic lasso: the way between two places that keeps to the edges of the picture. */
import type { XY } from './matrix';

export function wire(p: { width: number; height: number; data: Uint8ClampedArray }, a: XY, b: XY, reach = 24): XY[] {
  const x0 = Math.max(1, Math.floor(Math.min(a.x, b.x)) - reach);
  const y0 = Math.max(1, Math.floor(Math.min(a.y, b.y)) - reach);
  const x1 = Math.min(p.width - 2, Math.ceil(Math.max(a.x, b.x)) + reach);
  const y1 = Math.min(p.height - 2, Math.ceil(Math.max(a.y, b.y)) + reach);
  const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
  if (w < 3 || h < 3 || w * h > 1_500_000) return [a, b];
  const g = (x: number, y: number) => {
    const i = (y * p.width + x) * 4;
    return p.data[i] * 0.3 + p.data[i + 1] * 0.59 + p.data[i + 2] * 0.11 + p.data[i + 3];
  };
  const cost = new Float32Array(w * h);
  let most = 1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [px, py] = [x + x0, y + y0];
      const gx = g(px + 1, py - 1) + 2 * g(px + 1, py) + g(px + 1, py + 1) - g(px - 1, py - 1) - 2 * g(px - 1, py) - g(px - 1, py + 1);
      const gy = g(px - 1, py + 1) + 2 * g(px, py + 1) + g(px + 1, py + 1) - g(px - 1, py - 1) - 2 * g(px, py - 1) - g(px + 1, py - 1);
      const m = Math.hypot(gx, gy);
      cost[y * w + x] = m;
      if (m > most) most = m;
    }
  for (let i = 0; i < cost.length; i++) cost[i] = 0.04 + (1 - Math.min(1, cost[i] / (most * 0.7))) ** 2;
  const at = (q: XY) => Math.max(0, Math.min(h - 1, Math.round(q.y) - y0)) * w + Math.max(0, Math.min(w - 1, Math.round(q.x) - x0));
  const [from, to] = [at(a), at(b)];
  const far = new Float32Array(w * h).fill(Infinity);
  const back = new Int32Array(w * h).fill(-1);
  const buckets: number[][] = [[from]];
  far[from] = 0;
  for (let k = 0; k < buckets.length; k++) {
    const list = buckets[k];
    if (!list) continue;
    for (const i of list) {
      if (i === to) {
        k = buckets.length;
        break;
      }
      if (far[i] * 40 < k - 1) continue;
      const x = i % w;
      const y = (i / w) | 0;
      for (let v = -1; v <= 1; v++)
        for (let u = -1; u <= 1; u++) {
          if ((!u && !v) || x + u < 0 || y + v < 0 || x + u >= w || y + v >= h) continue;
          const j = i + v * w + u;
          const c = far[i] + cost[j] * (u && v ? Math.SQRT2 : 1);
          if (c >= far[j]) continue;
          far[j] = c;
          back[j] = i;
          const n = Math.floor(c * 40);
          const bucket = buckets[n];
          if (bucket) bucket.push(j);
          else buckets[n] = [j];
        }
    }
  }
  const out: XY[] = [];
  for (let i = to, n = 0; i >= 0 && n < w * h; i = back[i], n++) out.push({ x: (i % w) + x0 + 0.5, y: ((i / w) | 0) + y0 + 0.5 });
  return out.reverse();
}
