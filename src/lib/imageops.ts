/** Image operations on ImageData, in the spirit of OpenCV's basics (grey levels, blur, edges, morphology…). */

export type Img = { width: number; height: number; data: Uint8ClampedArray };

export const blank = (w: number, h: number): Img => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
const clone = (img: Img): Img => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });

export function grey(img: Img): Float32Array {
  const g = new Float32Array(img.width * img.height);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * (img.data[i * 4] ?? 0) + 0.587 * (img.data[i * 4 + 1] ?? 0) + 0.114 * (img.data[i * 4 + 2] ?? 0);
  return g;
}

export function fromGrey(g: Float32Array, w: number, h: number): Img {
  const out = blank(w, h);
  for (let i = 0; i < g.length; i++) {
    const v = g[i] ?? 0;
    out.data[i * 4] = v;
    out.data[i * 4 + 1] = v;
    out.data[i * 4 + 2] = v;
    out.data[i * 4 + 3] = 255;
  }
  return out;
}

export function greyscale(img: Img): Img {
  return fromGrey(grey(img), img.width, img.height);
}

/** Separable Gaussian blur on each channel. */
export function gaussian(img: Img, sigma: number): Img {
  if (sigma <= 0) return clone(img);
  const r = Math.ceil(sigma * 3);
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const kn = k.map((v) => v / sum);
  const { width: w, height: h } = img;
  const tmp = new Float32Array(w * h * 4);
  const out = blank(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 4; c++) {
        let acc = 0;
        for (let i = -r; i <= r; i++) acc += (kn[i + r] ?? 0) * (img.data[(y * w + Math.min(w - 1, Math.max(0, x + i))) * 4 + c] ?? 0);
        tmp[(y * w + x) * 4 + c] = acc;
      }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 4; c++) {
        let acc = 0;
        for (let i = -r; i <= r; i++) acc += (kn[i + r] ?? 0) * (tmp[(Math.min(h - 1, Math.max(0, y + i)) * w + x) * 4 + c] ?? 0);
        out.data[(y * w + x) * 4 + c] = acc;
      }
  return out;
}

export function sobel(img: Img): { mag: Float32Array; dir: Float32Array } {
  const g = grey(img);
  const { width: w, height: h } = img;
  const mag = new Float32Array(w * h);
  const dir = new Float32Array(w * h);
  const at = (x: number, y: number): number => g[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))] ?? 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      mag[y * w + x] = Math.hypot(gx, gy);
      dir[y * w + x] = Math.atan2(gy, gx);
    }
  return { mag, dir };
}

/** Canny: Gaussian smoothing, Sobel, non-maximum suppression and hysteresis. */
export function canny(img: Img, low: number, high: number): Img {
  const smooth = gaussian(img, 1.2);
  const { mag, dir } = sobel(smooth);
  const { width: w, height: h } = img;
  const thin = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = (((dir[i] ?? 0) * 180) / Math.PI + 180) % 180;
      const [dx, dy] = a < 22.5 || a >= 157.5 ? [1, 0] : a < 67.5 ? [1, 1] : a < 112.5 ? [0, 1] : [-1, 1];
      const m = mag[i] ?? 0;
      if (m >= (mag[i + dy * w + dx] ?? 0) && m >= (mag[i - dy * w - dx] ?? 0)) thin[i] = m;
    }
  const edge = new Uint8Array(w * h);
  const stack: number[] = [];
  for (let i = 0; i < thin.length; i++)
    if ((thin[i] ?? 0) >= high) {
      edge[i] = 1;
      stack.push(i);
    }
  while (stack.length) {
    const i = stack.pop() ?? 0;
    const x = i % w;
    const y = Math.floor(i / w);
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        const nx = x + ox;
        const ny = y + oy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (!edge[j] && (thin[j] ?? 0) >= low) {
          edge[j] = 1;
          stack.push(j);
        }
      }
  }
  return fromGrey(
    Float32Array.from(edge, (v) => v * 255),
    w,
    h,
  );
}

export function otsu(g: Float32Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of g) hist[Math.max(0, Math.min(255, Math.round(v)))]++;
  const total = g.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * (hist[i] ?? 0);
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t] ?? 0;
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * (hist[t] ?? 0);
    const between = wB * wF * (sumB / wB - (sum - sumB) / wF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

export function threshold(img: Img, level: number | 'otsu', invert = false): { img: Img; level: number } {
  const g = grey(img);
  const t = level === 'otsu' ? otsu(g) : level;
  return {
    img: fromGrey(
      g.map((v) => (v > t !== invert ? 255 : 0)),
      img.width,
      img.height,
    ),
    level: t,
  };
}

export function morphology(img: Img, op: 'erode' | 'dilate' | 'open' | 'close', radius: number): Img {
  const apply = (src: Float32Array, w: number, h: number, max: boolean): Float32Array => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let v = max ? 0 : 255;
        for (let oy = -radius; oy <= radius; oy++)
          for (let ox = -radius; ox <= radius; ox++) {
            if (ox * ox + oy * oy > radius * radius) continue;
            const s = src[Math.min(h - 1, Math.max(0, y + oy)) * w + Math.min(w - 1, Math.max(0, x + ox))] ?? 0;
            v = max ? Math.max(v, s) : Math.min(v, s);
          }
        out[y * w + x] = v;
      }
    return out;
  };
  const { width: w, height: h } = img;
  let g = grey(img);
  const seq = op === 'erode' ? [false] : op === 'dilate' ? [true] : op === 'open' ? [false, true] : [true, false];
  for (const max of seq) g = apply(g, w, h, max);
  return fromGrey(g, w, h);
}

export function equalise(img: Img): Img {
  const g = grey(img);
  const hist = new Array<number>(256).fill(0);
  for (const v of g) hist[Math.max(0, Math.min(255, Math.round(v)))]++;
  const cdf: number[] = [];
  hist.reduce((acc, v, i) => {
    cdf[i] = acc + v;
    return acc + v;
  }, 0);
  const min = cdf.find((v) => v > 0) ?? 0;
  const n = g.length;
  return fromGrey(
    g.map((v) => (((cdf[Math.round(v)] ?? 0) - min) / Math.max(1, n - min)) * 255),
    img.width,
    img.height,
  );
}

export function adjust(img: Img, brightness: number, contrast: number, invert: boolean): Img {
  const out = clone(img);
  const f = (259 * (contrast + 255)) / (255 * (259 - contrast));
  for (let i = 0; i < out.data.length; i += 4)
    for (let c = 0; c < 3; c++) {
      let v = f * ((out.data[i + c] ?? 0) - 128) + 128 + brightness;
      if (invert) v = 255 - v;
      out.data[i + c] = v;
    }
  return out;
}

export function resize(img: Img, scale: number): Img {
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const out = blank(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const sx = Math.min(img.width - 1, (x + 0.5) / scale - 0.5);
      const sy = Math.min(img.height - 1, (y + 0.5) / scale - 0.5);
      const x0 = Math.max(0, Math.floor(sx));
      const y0 = Math.max(0, Math.floor(sy));
      const x1 = Math.min(img.width - 1, x0 + 1);
      const y1 = Math.min(img.height - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      for (let c = 0; c < 4; c++) {
        const p = (xx: number, yy: number): number => img.data[(yy * img.width + xx) * 4 + c] ?? 0;
        out.data[(y * w + x) * 4 + c] = (p(x0, y0) * (1 - fx) + p(x1, y0) * fx) * (1 - fy) + (p(x0, y1) * (1 - fx) + p(x1, y1) * fx) * fy;
      }
    }
  return out;
}

export function blend(a: Img, b: Img, mode: string, amount: number): Img {
  const out = clone(a);
  const sb = b.width === a.width && b.height === a.height ? b : resize(b, a.width / b.width);
  for (let i = 0; i < out.data.length; i += 4)
    for (let c = 0; c < 3; c++) {
      const x = (a.data[i + c] ?? 0) / 255;
      const y = (sb.data[i + c] ?? 0) / 255;
      const m = mode === 'multiply' ? x * y : mode === 'screen' ? 1 - (1 - x) * (1 - y) : mode === 'difference' ? Math.abs(x - y) : mode === 'add' ? Math.min(1, x + y) : mode === 'mask' ? x * y : y;
      out.data[i + c] = (x * (1 - amount) + m * amount) * 255;
    }
  return out;
}

/** Connected white regions of a black-and-white image, with bounding boxes. */
export function blobs(img: Img, minArea: number): { count: number; boxes: [number, number, number, number, number][]; overlay: Img } {
  const { width: w, height: h } = img;
  const g = grey(img);
  const label = new Int32Array(w * h).fill(-1);
  const boxes: [number, number, number, number, number][] = [];
  for (let i = 0; i < g.length; i++) {
    if ((g[i] ?? 0) < 128 || (label[i] ?? 0) >= 0) continue;
    const stack = [i];
    label[i] = boxes.length;
    let [x0, y0, x1, y1, area] = [w, h, 0, 0, 0];
    while (stack.length) {
      const j = stack.pop() ?? 0;
      const x = j % w;
      const y = Math.floor(j / w);
      area++;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const k = ny * w + nx;
        if ((g[k] ?? 0) >= 128 && (label[k] ?? 0) < 0) {
          label[k] = boxes.length;
          stack.push(k);
        }
      }
    }
    boxes.push([x0, y0, x1, y1, area]);
  }
  const kept = boxes.filter((b) => b[4] >= minArea);
  const overlay = clone(img);
  for (const [x0, y0, x1, y1] of kept) {
    for (let x = x0; x <= x1; x++)
      for (const y of [y0, y1]) {
        const k = (y * w + x) * 4;
        overlay.data[k] = 230;
        overlay.data[k + 1] = 40;
        overlay.data[k + 2] = 40;
      }
    for (let y = y0; y <= y1; y++)
      for (const x of [x0, x1]) {
        const k = (y * w + x) * 4;
        overlay.data[k] = 230;
        overlay.data[k + 1] = 40;
        overlay.data[k + 2] = 40;
      }
  }
  return { count: kept.length, boxes: kept, overlay };
}

export function histogram(img: Img): number[] {
  const hist = new Array<number>(256).fill(0);
  for (const v of grey(img)) hist[Math.max(0, Math.min(255, Math.round(v)))]++;
  return hist;
}
