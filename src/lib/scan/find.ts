/** Finds the page in a photograph: four straight edges with light on one side of them. */
import { blurred, type Colour, clamp, type Grey, greyOf, type Point, type Quad, smaller } from './pix';

interface Line {
  /** The line is x·cos + y·sin = r. */
  cos: number;
  sin: number;
  r: number;
  votes: number;
}
const cross = (a: Line, b: Line): Point | null => {
  const d = a.cos * b.sin - a.sin * b.cos;
  if (Math.abs(d) < 0.2) return null;
  return [(a.r * b.sin - b.r * a.sin) / d, (b.r * a.cos - a.r * b.cos) / d];
};

/** How strongly light changes at every place, and in which direction. */
function slopes(g: Grey): { gx: Float32Array; gy: Float32Array; size: Float32Array } {
  const { w, h, data } = g;
  const [gx, gy, size] = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = data[i - w + 1] + 2 * data[i + 1] + data[i + w + 1] - data[i - w - 1] - 2 * data[i - 1] - data[i + w - 1];
      const b = data[i + w - 1] + 2 * data[i + w] + data[i + w + 1] - data[i - w - 1] - 2 * data[i - w] - data[i - w + 1];
      gx[i] = a;
      gy[i] = b;
      size[i] = Math.hypot(a, b);
    }
  return { gx, gy, size };
}

/** The strongest straight lines that run about across (or about down), by votes of the edge points. */
function lines(s: ReturnType<typeof slopes>, w: number, h: number, across: boolean, least: number): Line[] {
  const STEPS = 72;
  const spread = (40 * Math.PI) / 180;
  const base = across ? Math.PI / 2 : 0;
  const far = Math.ceil(Math.hypot(w, h));
  const votes = new Float32Array(STEPS * (2 * far + 1));
  const angles = Array.from({ length: STEPS }, (_, i) => base - spread + ((i + 0.5) * 2 * spread) / STEPS);
  const cos = angles.map(Math.cos);
  const sin = angles.map(Math.sin);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const m = s.size[i];
      if (m < least) continue;
      // The slope stands across the line; only angles near it get a vote.
      let a = Math.atan2(s.gy[i], s.gx[i]);
      while (a < base - Math.PI / 2) a += Math.PI;
      while (a > base + Math.PI / 2) a -= Math.PI;
      const at = ((a - base + spread) * STEPS) / (2 * spread);
      const weight = Math.min(m, 400) / 400 + 0.25;
      for (let t = Math.max(0, Math.floor(at - 5)); t <= Math.min(STEPS - 1, Math.ceil(at + 5)); t++) votes[t * (2 * far + 1) + Math.round(x * cos[t] + y * sin[t]) + far] += weight;
    }
  const found: Line[] = [];
  const wide = 2 * far + 1;
  for (let k = 0; k < 14; k++) {
    let [best, most] = [-1, 0];
    for (let i = 0; i < votes.length; i++)
      if (votes[i] > most) {
        most = votes[i];
        best = i;
      }
    if (best < 0 || most < Math.min(w, h) * 0.12) break;
    const [t, r] = [Math.floor(best / wide), (best % wide) - far];
    found.push({ cos: cos[t], sin: sin[t], r, votes: most });
    // What lies next to it is the same line.
    for (let i = Math.max(0, t - 5); i <= Math.min(STEPS - 1, t + 5); i++) for (let j = -7; j <= 7; j++) votes[clamp(i * wide + r + far + j, 0, votes.length - 1)] = 0;
  }
  return found;
}

/** The page in the picture, or null when none stands out.  `sure` runs from 0 to 1. */
export function findPage(picture: Colour): { quad: Quad; sure: number } | null {
  const small = smaller(picture, 420);
  const { w, h } = small;
  // Paper is told from a table by its light, or by how little colour it has.
  const light = blurred(greyOf(small), 1);
  const pale = new Uint8Array(w * h);
  for (let i = 0; i < pale.length; i++) {
    const [r, g, b] = [small.data[i * 4], small.data[i * 4 + 1], small.data[i * 4 + 2]];
    pale[i] = 255 - Math.min(255, (Math.max(r, g, b) - Math.min(r, g, b)) * 2);
  }
  let best: { quad: Point[]; score: number; support: number } | null = null;
  for (const plane of [light, blurred({ w, h, data: pale }, 2)]) {
    const s = slopes(plane);
    // The strongest slopes count, however dark the picture is.
    const many = Float32Array.from(s.size).sort();
    const least = Math.max(28, many[Math.floor(many.length * 0.9)] * 0.8);
    const [rows, columns] = [lines(s, w, h, true, least), lines(s, w, h, false, least)];
    // The edges of the picture can be edges of the page.
    const edge = (cos: number, sin: number, r: number): Line => ({ cos, sin, r, votes: 0 });
    rows.push(edge(0, 1, 1), edge(0, 1, h - 2));
    columns.push(edge(1, 0, 1), edge(1, 0, w - 2));
    /** How much of a side lies on an edge, light within and darker without. */
    const support = (a: Point, b: Point, inside: Point): number => {
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const long = Math.hypot(dx, dy);
      if (long < 8) return 0;
      let [nx, ny] = [-dy / long, dx / long];
      if ((inside[0] - a[0]) * nx + (inside[1] - a[1]) * ny < 0) [nx, ny] = [-nx, -ny];
      const n = 40;
      let hits = 0;
      for (let i = 1; i < n; i++) {
        const [x, y] = [a[0] + (dx * i) / n, a[1] + (dy * i) / n];
        let most = 0;
        for (let o = -2; o <= 2; o++) {
          const [px, py] = [Math.round(x + nx * o), Math.round(y + ny * o)];
          if (px < 1 || py < 1 || px >= w - 1 || py >= h - 1) continue;
          const k = py * w + px;
          // The slope has to stand across the side, and to rise inwards.
          most = Math.max(most, s.gx[k] * nx + s.gy[k] * ny);
        }
        if (most > least * 0.75) hits++;
      }
      return hits / (n - 1);
    };
    for (let a = 0; a < rows.length; a++)
      for (let b = a + 1; b < rows.length; b++)
        for (let c = 0; c < columns.length; c++)
          for (let d = c + 1; d < columns.length; d++) {
            const at = (l: Line, x: number, y: number) => (Math.abs(l.sin) > Math.abs(l.cos) ? (l.r - x * l.cos) / l.sin : (l.r - y * l.sin) / l.cos);
            const [top, bottom] = at(rows[a], w / 2, 0) < at(rows[b], w / 2, 0) ? [rows[a], rows[b]] : [rows[b], rows[a]];
            const [left, right] = at(columns[c], 0, h / 2) < at(columns[d], 0, h / 2) ? [columns[c], columns[d]] : [columns[d], columns[c]];
            const corners = [cross(top, left), cross(top, right), cross(bottom, right), cross(bottom, left)];
            if (corners.some((p) => !p)) continue;
            const q = corners as Point[];
            const room = 0.04 * Math.max(w, h);
            if (q.some(([x, y]) => x < -room || y < -room || x > w + room || y > h + room)) continue;
            let area = 0;
            let bent = false;
            for (let i = 0; i < 4; i++) {
              const [p, n, m] = [q[i], q[(i + 1) % 4], q[(i + 2) % 4]];
              area += p[0] * n[1] - n[0] * p[1];
              const turn = (n[0] - p[0]) * (m[1] - n[1]) - (n[1] - p[1]) * (m[0] - n[0]);
              const cosine = ((n[0] - p[0]) * (m[0] - n[0]) + (n[1] - p[1]) * (m[1] - n[1])) / (Math.hypot(n[0] - p[0], n[1] - p[1]) * Math.hypot(m[0] - n[0], m[1] - n[1]) || 1);
              if (turn <= 0 || Math.abs(cosine) > 0.64) bent = true;
            }
            area = Math.abs(area) / 2 / (w * h);
            if (bent || area < 0.12) continue;
            const middle: Point = [(q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4];
            const sides = [support(q[0], q[1], middle), support(q[1], q[2], middle), support(q[2], q[3], middle), support(q[3], q[0], middle)];
            // A side at the very edge of the picture has no support and needs little.
            const free = [top, right, bottom, left].map((l) => l.votes === 0);
            const told = sides.map((v, i) => (free[i] ? 0.45 : v));
            if (told.some((v) => v < 0.3) || free.filter(Boolean).length > 2) continue;
            const mean = told.reduce((x, y) => x + y, 0) / 4;
            const score = mean * mean * (0.45 + Math.min(1, area * 1.25)) * (plane === light ? 1 : 0.92);
            if (!best || score > best.score) best = { quad: q, score, support: mean };
          }
  }
  if (!best || best.support < 0.5) return null;
  const quad = best.quad.map(([x, y]) => [clamp((x + 0.5) / w, 0, 1), clamp((y + 0.5) / h, 0, 1)] as const) as unknown as Quad;
  return { quad, sure: clamp((best.support - 0.45) / 0.45, 0, 1) };
}
