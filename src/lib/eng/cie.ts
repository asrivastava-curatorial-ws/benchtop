/** CIE 1931 2° colour matching functions (380–780 nm every 10 nm) and colorimetry of light sources. */

export const CMF_START = 380;
export const CMF_STEP = 10;

/** x̄, ȳ, z̄ at 380, 390, … 780 nm. */
export const CMF: readonly (readonly [number, number, number])[] = [
  [0.001368, 0.000039, 0.00645],
  [0.004243, 0.00012, 0.02005],
  [0.01431, 0.000396, 0.06785],
  [0.04351, 0.00121, 0.2074],
  [0.13438, 0.004, 0.6456],
  [0.2839, 0.0116, 1.3856],
  [0.34828, 0.023, 1.74706],
  [0.3362, 0.038, 1.77211],
  [0.2908, 0.06, 1.6692],
  [0.19536, 0.09098, 1.28764],
  [0.09564, 0.13902, 0.81295],
  [0.03201, 0.20802, 0.46518],
  [0.0049, 0.323, 0.272],
  [0.0093, 0.503, 0.1582],
  [0.06327, 0.71, 0.07825],
  [0.1655, 0.862, 0.04216],
  [0.2904, 0.954, 0.0203],
  [0.43345, 0.99495, 0.00875],
  [0.5945, 0.995, 0.0039],
  [0.7621, 0.952, 0.0021],
  [0.9163, 0.87, 0.00165],
  [1.0263, 0.757, 0.0011],
  [1.0622, 0.631, 0.0008],
  [1.0026, 0.503, 0.00034],
  [0.85445, 0.381, 0.00019],
  [0.6424, 0.265, 0.00005],
  [0.4479, 0.175, 0.00002],
  [0.2835, 0.107, 0],
  [0.1649, 0.061, 0],
  [0.0874, 0.032, 0],
  [0.04677, 0.017, 0],
  [0.0227, 0.00821, 0],
  [0.011359, 0.004102, 0],
  [0.00579, 0.002091, 0],
  [0.002899, 0.001047, 0],
  [0.00144, 0.00052, 0],
  [0.00069, 0.000249, 0],
  [0.000332, 0.00012, 0],
  [0.000166, 0.00006, 0],
  [0.000083, 0.00003, 0],
  [0.000042, 0.000015, 0],
];

/** Colour matching functions at any wavelength (linear between table rows, zero outside). */
export function cmfAt(nm: number): [number, number, number] {
  const f = (nm - CMF_START) / CMF_STEP;
  if (f < 0 || f > CMF.length - 1) return [0, 0, 0];
  const i = Math.min(CMF.length - 2, Math.floor(f));
  const t = f - i;
  const a = CMF[i] as readonly [number, number, number];
  const b = CMF[i + 1] as readonly [number, number, number];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Tristimulus values of a spectrum given as (nm, value) samples, integrated every 1 nm. */
export function tristimulus(spectrum: readonly (readonly [number, number])[]): [number, number, number] {
  const sorted = [...spectrum].sort((a, b) => a[0] - b[0]);
  const value = (nm: number) => {
    if (!sorted.length || nm < (sorted[0] as readonly [number, number])[0] || nm > (sorted[sorted.length - 1] as readonly [number, number])[0]) return 0;
    let i = 0;
    while (i < sorted.length - 2 && (sorted[i + 1] as readonly [number, number])[0] < nm) i++;
    const [x0, y0] = sorted[i] as readonly [number, number];
    const [x1, y1] = (sorted[i + 1] ?? sorted[i]) as readonly [number, number];
    return x1 === x0 ? y0 : y0 + ((y1 - y0) * (nm - x0)) / (x1 - x0);
  };
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (let nm = 380; nm <= 780; nm++) {
    const s = value(nm);
    const [x, y, z] = cmfAt(nm);
    X += s * x;
    Y += s * y;
    Z += s * z;
  }
  return [X, Y, Z];
}

export const chromaticity = ([X, Y, Z]: readonly [number, number, number]): [number, number] => {
  const sum = X + Y + Z || 1;
  return [X / sum, Y / sum];
};

/** CIE 1960 uv from xy. */
export const uv = ([x, y]: readonly [number, number]): [number, number] => {
  const d = -2 * x + 12 * y + 3;
  return [(4 * x) / d, (6 * y) / d];
};

/** Planck's law: spectral radiance (relative) at wavelength nm and temperature K. */
export const planck = (nm: number, kelvin: number): number => {
  const l = nm * 1e-9;
  return 1 / (l ** 5 * (Math.exp(1.438776877e-2 / (l * kelvin)) - 1));
};

const locusCache = new Map<number, [number, number]>();
/** Chromaticity (xy) of a black body. */
export function planckXy(kelvin: number): [number, number] {
  const key = Math.round(kelvin);
  const hit = locusCache.get(key);
  if (hit) return hit;
  const spectrum: [number, number][] = [];
  for (let nm = 380; nm <= 780; nm += 5) spectrum.push([nm, planck(nm, kelvin)]);
  const xy = chromaticity(tristimulus(spectrum));
  locusCache.set(key, xy);
  return xy;
}

/** Correlated colour temperature and Duv (distance from the Planckian locus in uv, + above). */
export function cctDuv(xy: readonly [number, number]): { cct: number; duv: number } {
  const [u, v] = uv(xy);
  const distance = (t: number) => {
    const [pu, pv] = uv(planckXy(t));
    return Math.hypot(u - pu, v - pv);
  };
  // Coarse search on a log scale, then golden-section refinement.
  let best = 1000;
  let bestD = Number.POSITIVE_INFINITY;
  for (let t = 1000; t <= 25000; t *= 1.02) {
    const d = distance(t);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  let a = best / 1.03;
  let b = best * 1.03;
  for (let i = 0; i < 40; i++) {
    const c = b - (b - a) / 1.618;
    const d = a + (b - a) / 1.618;
    if (distance(c) < distance(d)) b = d;
    else a = c;
  }
  const cct = (a + b) / 2;
  const [pu, pv] = uv(planckXy(cct));
  const sign = v - pv >= 0 ? 1 : -1;
  return { cct, duv: sign * Math.hypot(u - pu, v - pv) };
}

/** The spectral locus (xy) for drawing the horseshoe. */
export function spectralLocus(): [number, number][] {
  return CMF.map((c) => chromaticity(c as [number, number, number]));
}

/** Approximate sRGB colour of an xy chromaticity (for swatches). */
export function xyToSrgb([x, y]: readonly [number, number]): string {
  const Y = 1;
  const X = (x * Y) / y;
  const Z = ((1 - x - y) * Y) / y;
  let r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  let g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  let b = 0.0557 * X - 0.204 * Y + 1.057 * Z;
  const max = Math.max(r, g, b, 1e-9);
  [r, g, b] = [r, g, b].map((c) => Math.max(0, c / max)) as [number, number, number];
  const gamma = (c: number) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
  return `rgb(${gamma(r)},${gamma(g)},${gamma(b)})`;
}
