/**
 * Stereo 3D from two pictures, for Globe & 360 Studio: side by side, top and bottom (full or
 * half size) and red-cyan anaglyphs with Dubois's colours, the same as FFmpeg's stereo3d filter
 * makes for videos (sphere.rs).
 */
import type { Raster } from './project';

export type StereoLayout = 'sbs' | 'sbs-half' | 'tb' | 'tb-half' | 'anaglyph';

export const STEREO_LAYOUTS: Readonly<Record<StereoLayout, { readonly name: string; readonly suffix: string; readonly note: string }>> = {
  sbs: { name: 'Side by side', suffix: '_LR', note: 'Each eye at full width: VR headsets, 3D projectors, most 3D players.' },
  'sbs-half': { name: 'Side by side, half width', suffix: '_3dh', note: 'Both eyes in the width of one picture: 3D TVs.' },
  tb: { name: 'Top and bottom', suffix: '_TB', note: 'Left eye on top, each at full height.' },
  'tb-half': { name: 'Top and bottom, half height', suffix: '_3dv', note: 'Both eyes in the height of one picture.' },
  anaglyph: { name: 'Red-cyan anaglyph', suffix: '_anaglyph', note: 'For red-cyan paper glasses on any screen or print.' },
};

/* Dubois's least-squares red-cyan matrices, as FFmpeg's stereo3d uses them (16.16 fixed point). */
const DUBOIS = [
  [29891, 32800, 11559, -2849, -5763, -102],
  [-2627, -2479, -1033, 24804, 48080, -1209],
  [-997, -1350, -358, -4729, -7403, 80373],
].map((row) => row.map((v) => v / 65536));

export interface StereoOptions {
  readonly layout: StereoLayout;
  /** Pixels the right picture moves across (depth) and down (lining the cameras up). */
  readonly dx: number;
  readonly dy: number;
  readonly swap: boolean;
}

export const DEFAULT_STEREO: StereoOptions = { layout: 'anaglyph', dx: 0, dy: 0, swap: false };

export function stereoSize(layout: StereoLayout, width: number, height: number): { width: number; height: number } {
  if (layout === 'sbs') return { width: width * 2, height };
  if (layout === 'tb') return { width, height: height * 2 };
  return { width, height };
}

/** The value of a picture's pixel channel at x, y, or 0 outside it. */
const at = (r: Raster, x: number, y: number, k: number): number => (x < 0 || y < 0 || x >= r.width || y >= r.height ? 0 : (r.data[(y * r.width + x) * 4 + k] as number));

/** Puts two pictures of the same size together as stereo 3D. */
export function composeStereo(left: Raster, right: Raster, options: StereoOptions): Raster {
  const w = left.width;
  const h = left.height;
  const { width, height } = stereoSize(options.layout, w, h);
  const out = new Uint8ClampedArray(width * height * 4);
  const [a, b] = options.swap ? [right, left] : [left, right];
  const aShift = options.swap ? { dx: options.dx, dy: options.dy } : { dx: 0, dy: 0 };
  const bShift = options.swap ? { dx: 0, dy: 0 } : { dx: options.dx, dy: options.dy };
  const px = (r: Raster, s: { dx: number; dy: number }, x: number, y: number, k: number) => (k === 3 ? 255 : at(r, Math.round(x - s.dx), Math.round(y - s.dy), k));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (options.layout === 'anaglyph') {
        const l = [px(a, aShift, x, y, 0), px(a, aShift, x, y, 1), px(a, aShift, x, y, 2)];
        const r = [px(b, bShift, x, y, 0), px(b, bShift, x, y, 1), px(b, bShift, x, y, 2)];
        for (let c = 0; c < 3; c++) {
          const m = DUBOIS[c] as number[];
          out[o + c] =
            (m[0] as number) * (l[0] as number) +
            (m[1] as number) * (l[1] as number) +
            (m[2] as number) * (l[2] as number) +
            (m[3] as number) * (r[0] as number) +
            (m[4] as number) * (r[1] as number) +
            (m[5] as number) * (r[2] as number);
        }
        out[o + 3] = 255;
        continue;
      }
      let src: Raster;
      let shift: { dx: number; dy: number };
      let sx: number;
      let sy: number;
      let squeeze = 1;
      if (options.layout === 'sbs' || options.layout === 'sbs-half') {
        const half = options.layout === 'sbs' ? w : w / 2;
        const second = x >= half;
        src = second ? b : a;
        shift = second ? bShift : aShift;
        squeeze = options.layout === 'sbs' ? 1 : 2;
        sx = (x - (second ? half : 0)) * squeeze;
        sy = y;
      } else {
        const half = options.layout === 'tb' ? h : h / 2;
        const second = y >= half;
        src = second ? b : a;
        shift = second ? bShift : aShift;
        squeeze = options.layout === 'tb' ? 1 : 2;
        sx = x;
        sy = (y - (second ? half : 0)) * squeeze;
      }
      for (let k = 0; k < 4; k++) {
        // Half sizes average the two pixels squeezed into one.
        const first = px(src, shift, sx, sy, k);
        const other = squeeze === 2 ? (options.layout === 'sbs-half' ? px(src, shift, sx + 1, sy, k) : px(src, shift, sx, sy + 1, k)) : first;
        out[o + k] = (first + other) / 2;
      }
    }
  return { width, height, data: out };
}

/** Two pictures one above the other (left eye on top) or side by side, as 3D 360° frames are stored. */
export function stackEyes(left: Raster, right: Raster, topBottom: boolean): Raster {
  const w = left.width;
  const h = left.height;
  const width = topBottom ? w : w * 2;
  const height = topBottom ? h * 2 : h;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < h; y++) {
    out.set(left.data.subarray(y * w * 4, (y + 1) * w * 4), topBottom ? y * w * 4 : y * width * 4);
    out.set(right.data.subarray(y * w * 4, (y + 1) * w * 4), topBottom ? (y + h) * w * 4 : (y * width + w) * 4);
  }
  return { width, height, data: out };
}
