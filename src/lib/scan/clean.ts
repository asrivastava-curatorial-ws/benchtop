/** How the flat page looks: white paper, dark ink, no shadows, no dust. */
import { blurred, type Colour, clamp, type Grey, greyOf, inkOf, things } from './pix';

export type LookId = 'photo' | 'colour' | 'grey' | 'ink';
export interface Look {
  readonly id: LookId;
  /** 0 to 100: how much of the paper's own tone and of shadows goes. */
  readonly whiten: number;
  /** −100 to 100. */
  readonly light: number;
  readonly contrast: number;
  /** −100 to 100: thinner or bolder writing in black and white, paler or darker ink otherwise. */
  readonly weight: number;
  readonly sharpen: number;
  /** 0 to 100: how large specks may be that are taken out. */
  readonly dust: number;
  /** Dark edges from outside of the page are filled. */
  readonly edges: boolean;
}
export const LOOKS: readonly { id: LookId; name: string; look: Look }[] = [
  { id: 'colour', name: 'Colour', look: { id: 'colour', whiten: 90, light: 0, contrast: 25, weight: 0, sharpen: 30, dust: 0, edges: true } },
  { id: 'grey', name: 'Grey', look: { id: 'grey', whiten: 90, light: 0, contrast: 25, weight: 0, sharpen: 30, dust: 0, edges: true } },
  { id: 'ink', name: 'Black and white', look: { id: 'ink', whiten: 100, light: 0, contrast: 0, weight: 0, sharpen: 0, dust: 30, edges: true } },
  { id: 'photo', name: 'As photographed', look: { id: 'photo', whiten: 0, light: 0, contrast: 0, weight: 0, sharpen: 0, dust: 0, edges: false } },
];

/** The paper behind the writing: for every stretch of the page its light tone, with writing and pictures bridged over. */
function paperOf(plane: Uint8Array, w: number, h: number): { w: number; h: number; data: Float32Array } {
  const cell = Math.max(8, Math.round(Math.max(w, h) / 90));
  const [cw, ch] = [Math.ceil(w / cell), Math.ceil(h / cell)];
  const first = new Float32Array(cw * ch);
  const count = new Uint32Array(256);
  for (let j = 0; j < ch; j++)
    for (let i = 0; i < cw; i++) {
      count.fill(0);
      let n = 0;
      for (let y = j * cell; y < Math.min(h, (j + 1) * cell); y += 2)
        for (let x = i * cell; x < Math.min(w, (i + 1) * cell); x += 2) {
          count[plane[y * w + x]]++;
          n++;
        }
      // The tone that nine tenths do not reach: the paper, wherever some of it is seen.
      let left = n * 0.12;
      let v = 255;
      while (v > 0 && left > count[v]) left -= count[v--];
      first[j * cw + i] = v;
    }
  // Where a picture or a black area covers all of a cell, the paper of the neighbours is taken.
  let now = first;
  for (let turn = 0; turn < 3; turn++) {
    const next = new Float32Array(now);
    const reach = [2, 4, 3][turn];
    for (let j = 0; j < ch; j++)
      for (let i = 0; i < cw; i++) {
        let [s, n, top] = [0, 0, 0];
        for (let b = -reach; b <= reach; b++)
          for (let a = -reach; a <= reach; a++) {
            const [x, y] = [i + a, j + b];
            if (x < 0 || y < 0 || x >= cw || y >= ch) continue;
            const v = now[y * cw + x];
            s += v;
            n++;
            if (v > top) top = v;
          }
        const mean = s / n;
        // First the light ones win over the dark, at last everything is made even.
        next[j * cw + i] = turn < 2 ? (now[j * cw + i] < top * 0.82 ? Math.max(now[j * cw + i], mean * 0.35 + top * 0.65) : now[j * cw + i]) : mean;
      }
    now = next;
  }
  return { w: cw, h: ch, data: now };
}
/** Between the cells the tones run evenly. */
function reader(p: { w: number; h: number; data: Float32Array }, w: number, h: number): (x: number, y: number) => number {
  return (x, y) => {
    const fx = clamp((x / w) * p.w - 0.5, 0, p.w - 1);
    const fy = clamp((y / h) * p.h - 0.5, 0, p.h - 1);
    const [i, j] = [Math.floor(fx), Math.floor(fy)];
    const [a, b] = [fx - i, fy - j];
    const [r, d] = [Math.min(p.w - 1, i + 1), Math.min(p.h - 1, j + 1)];
    return (p.data[j * p.w + i] * (1 - a) + p.data[j * p.w + r] * a) * (1 - b) + (p.data[d * p.w + i] * (1 - a) + p.data[d * p.w + r] * a) * b;
  };
}

/** What comes in from the edges and is no writing: the table beside the page, the shadow of the lid. */
function strangers(g: Grey): Uint8Array | null {
  const { w, h } = g;
  // Small is enough, and much quicker.
  const s = Math.max(1, Math.round(Math.max(w, h) / 700));
  const [sw, sh] = [Math.floor(w / s), Math.floor(h / s)];
  const small = new Uint8Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) small[y * sw + x] = g.data[y * s * w + x * s];
  const dark = new Uint8Array(sw * sh);
  for (let i = 0; i < dark.length; i++) dark[i] = small[i] < 150 ? 1 : 0;
  const { list, labels } = things(dark, sw, sh);
  const bad = new Set(
    list
      .filter((b) => {
        const touches = b.x0 <= 1 || b.y0 <= 1 || b.x1 >= sw - 1 || b.y1 >= sh - 1;
        if (!touches) return false;
        const [bw, bh] = [b.x1 - b.x0, b.y1 - b.y0];
        // A band along the edge, or a large dark area; not a letter that is cut off.
        return bw > sw * 0.12 || bh > sh * 0.12 || b.n > sw * sh * 0.002;
      })
      // A page that is dark itself (a slide, a poster) stays.
      .filter((b) => b.n < sw * sh * 0.3)
      .map((b) => b.label),
  );
  if (!bad.size) return null;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [i, j] = [Math.min(sw - 1, Math.floor(x / s)), Math.min(sh - 1, Math.floor(y / s))];
      let hit = bad.has(labels[j * sw + i]);
      // One step wider, for the soft rim.
      for (const [a, b] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
        [-2, 0],
        [2, 0],
        [0, -2],
        [0, 2],
      ])
        hit ||= bad.has(labels[clamp(j + b, 0, sh - 1) * sw + clamp(i + a, 0, sw - 1)]);
      if (hit) out[y * w + x] = 1;
    }
  return out;
}

export interface Looked {
  picture: Colour;
  /** In black and white: 1 where there is ink. */
  ink: Uint8Array | null;
}
/** Gives the page its look.  The picture that comes in is not changed. */
export function looked(page: Colour, l: Look): Looked {
  const { w, h } = page;
  const out = new Uint8ClampedArray(page.data);
  const whiten = clamp(l.whiten / 100, 0, 1);
  if (whiten > 0) {
    const planes = l.id === 'grey' || l.id === 'ink' ? 1 : 3;
    const grey = greyOf(page).data;
    for (let c = 0; c < planes; c++) {
      const plane = planes === 1 ? grey : new Uint8Array(w * h);
      if (planes === 3) for (let i = 0; i < plane.length; i++) plane[i] = page.data[i * 4 + c];
      const at = reader(paperOf(plane, w, h), w, h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const paper = Math.max(40, at(x, y));
          const v = Math.min(255, (plane[i] * 255) / paper);
          const mixed = plane[i] + (v - plane[i]) * whiten;
          if (planes === 3) out[i * 4 + c] = mixed;
          else out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = mixed;
        }
    }
  } else if (l.id === 'grey' || l.id === 'ink') {
    const grey = greyOf(page).data;
    for (let i = 0; i < grey.length; i++) out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = grey[i];
  }
  const odd = l.edges ? strangers(greyOf({ w, h, data: out })) : null;
  if (odd) for (let i = 0; i < odd.length; i++) if (odd[i]) out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = 255;

  if (l.id === 'ink') {
    const g = greyOf({ w, h, data: out });
    // A window of about a third of an inch; bolder means that paler strokes still count.
    const radius = Math.max(7, Math.round(Math.max(w, h) / 90));
    const ink = inkOf(blurred(g, Math.max(w, h) > 2600 ? 1 : 0), radius, 0.24 - (l.weight / 100) * 0.16 - (l.light / 100) * -0.08);
    // Paper alone has a pattern too: nothing nearly white is ink.
    const least = 205 + (l.weight / 100) * 35;
    for (let i = 0; i < ink.length; i++) if (ink[i] && g.data[i] > least) ink[i] = 0;
    if (l.dust > 0) {
      const dpi = Math.max(w, h) / 11.7;
      const most = ((l.dust / 100) * dpi * 0.035) ** 2;
      if (most >= 1) {
        const { list, labels } = things(ink, w, h);
        const gone = new Set(list.filter((b) => b.n <= most).map((b) => b.label));
        if (gone.size) for (let i = 0; i < ink.length; i++) if (ink[i] && gone.has(labels[i])) ink[i] = 0;
      }
    }
    for (let i = 0; i < ink.length; i++) {
      out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = ink[i] ? 0 : 255;
      out[i * 4 + 3] = 255;
    }
    return { picture: { w, h, data: out }, ink };
  }

  // Light, contrast and the weight of the ink in one table.
  const table = new Uint8ClampedArray(256);
  const steep = 1 + (l.contrast / 100) * (l.contrast > 0 ? 1.6 : 0.8);
  // Whitened paper hangs at the top: contrast pulls the ink down and leaves the paper white.
  const hang = l.whiten > 30 ? 232 : 128;
  const power = 2 ** (l.weight / 60);
  for (let i = 0; i < 256; i++) {
    let v = (i - hang) * steep + hang + l.light * 1.1;
    v = clamp(v, 0, 255) / 255;
    table[i] = 255 * (l.weight ? v ** power : v);
  }
  if (l.contrast || l.light || l.weight) for (let i = 0; i < out.length; i += 4) for (let c = 0; c < 3; c++) out[i + c] = table[out[i + c]];
  if (l.sharpen > 0) {
    const g = greyOf({ w, h, data: out });
    const soft = blurred(g, Math.max(1, Math.round(Math.max(w, h) / 2200)));
    const by = (l.sharpen / 100) * 1.4;
    for (let i = 0; i < g.data.length; i++) {
      const d = (g.data[i] - soft.data[i]) * by;
      if (!d) continue;
      for (let c = 0; c < 3; c++) out[i * 4 + c] = clamp(out[i * 4 + c] + d, 0, 255);
    }
  }
  return { picture: { w, h, data: out }, ink: null };
}

/** Whether nothing is on the page (both sides were scanned, and one was empty). */
export function isEmpty(g: Grey): boolean {
  const ink = inkOf(g, Math.max(8, Math.round(g.w / 40)), 0.28);
  let n = 0;
  const [mx, my] = [Math.round(g.w * 0.05), Math.round(g.h * 0.05)];
  for (let y = my; y < g.h - my; y++) for (let x = mx; x < g.w - mx; x++) if (ink[y * g.w + x] && g.data[y * g.w + x] < 170) n++;
  return n < (g.w - 2 * mx) * (g.h - 2 * my) * 0.0006;
}
