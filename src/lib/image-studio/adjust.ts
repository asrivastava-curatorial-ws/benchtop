/**
 * Adjustments: changes to each pixel's colour alone. The same few lines of GLSL serve as a layer
 * that stays changeable and as a change made to the pixels.
 */
import { CURVES, type Curves, curveTable, type GradientStop, gradientTable, LEVELS, type Levels, type Lut, levelTable, type Param, strip, type Values } from './params';

export interface Adjustment {
  id: string;
  name: string;
  /** Another name people look for. */
  also?: string;
  params: readonly Param[];
  /** `vec3 run(vec3 c)`: numbers of the panel are p_name; tables are read with table(x) and lut(c). */
  glsl: string;
  /** 256 × RGBA for `table`. */
  table?: (v: Values) => Float32Array;
  lut?: (v: Values) => Lut | null;
}

/** Helpers every shader has. */
export const COMMON = `
const vec3 W = vec3(0.299, 0.587, 0.114);
float lum(vec3 c){ return dot(c, W); }
float hmax(vec3 c){ return max(c.r, max(c.g, c.b)); }
float hmin(vec3 c){ return min(c.r, min(c.g, c.b)); }
vec3 toLinear(vec3 c){ return mix(c / 12.92, pow((max(c, 0.0) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toGamma(vec3 c){ return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 toHsl(vec3 c){
  float a = hmax(c), b = hmin(c), d = a - b, l = (a + b) * 0.5;
  if (d < 1e-6) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / (2.0 - a - b) : d / (a + b);
  float h = a == c.r ? (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0) : a == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}
vec3 fromHsl(vec3 h){
  vec3 k = clamp(abs(mod(h.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  float c = (1.0 - abs(2.0 * h.z - 1.0)) * h.y;
  return h.z + c * (k - 0.5);
}
vec3 clipColour(vec3 c){
  float l = lum(c), n = hmin(c), x = hmax(c);
  if (n < 0.0) c = l + (c - l) * l / max(l - n, 1e-6);
  if (x > 1.0) c = l + (c - l) * (1.0 - l) / max(x - l, 1e-6);
  return c;
}
vec3 setLum(vec3 c, float l){ return clipColour(c + (l - lum(c))); }
float sat(vec3 c){ return hmax(c) - hmin(c); }
vec3 setSat(vec3 c, float s){ float a = hmin(c), d = hmax(c) - a; return d < 1e-6 ? vec3(0.0) : (c - a) * s / d; }
`;

const RANGE = (id: string, label: string, min: number, max: number, value = 0, more: { step?: number; unit?: string; curve?: boolean } = {}): Param => ({
  id,
  label,
  kind: 'range',
  min,
  max,
  value,
  ...more,
});

const HUES = ['Reds', 'Yellows', 'Greens', 'Cyans', 'Blues', 'Magentas'] as const;
const INKS = ['c', 'm', 'y', 'k'] as const;
const PARTS = [...HUES, 'Whites', 'Neutrals', 'Blacks'] as const;

export const ADJUSTMENTS: readonly Adjustment[] = [
  {
    id: 'brightness',
    name: 'Brightness and contrast',
    params: [RANGE('brightness', 'Brightness', -100, 100), RANGE('contrast', 'Contrast', -100, 100)],
    glsl: `vec3 run(vec3 c){
      float b = p_brightness / 100.0, k = p_contrast / 100.0;
      c = b >= 0.0 ? 1.0 - pow(1.0 - c, vec3(1.0 + b)) : pow(c, vec3(1.0 - b));
      return clamp((c - 0.5) * (k >= 0.0 ? 1.0 + k * 2.0 : 1.0 + k) + 0.5, 0.0, 1.0);
    }`,
  },
  {
    id: 'levels',
    name: 'Levels',
    params: [{ id: 'levels', label: 'Levels', kind: 'levels', value: LEVELS }],
    glsl: 'vec3 run(vec3 c){ return vec3(table(c.r).r, table(c.g).g, table(c.b).b); }',
    table: (v) => {
      const l = (v.levels as Levels | undefined) ?? LEVELS;
      return strip(levelTable(l.all), levelTable(l.red), levelTable(l.green), levelTable(l.blue));
    },
  },
  {
    id: 'curves',
    name: 'Curves',
    params: [{ id: 'curves', label: 'Curves', kind: 'curves', value: CURVES }],
    glsl: 'vec3 run(vec3 c){ return vec3(table(c.r).r, table(c.g).g, table(c.b).b); }',
    table: (v) => {
      const c = (v.curves as Curves | undefined) ?? CURVES;
      return strip(curveTable(c.all), curveTable(c.red), curveTable(c.green), curveTable(c.blue));
    },
  },
  {
    id: 'exposure',
    name: 'Exposure',
    params: [RANGE('exposure', 'Exposure', -5, 5, 0, { step: 0.01, unit: 'stops' }), RANGE('offset', 'Offset', -0.5, 0.5, 0, { step: 0.001 }), RANGE('gamma', 'Gamma', 0.1, 5, 1, { step: 0.01 })],
    glsl: 'vec3 run(vec3 c){ vec3 l = toLinear(c) * exp2(p_exposure) + p_offset; return clamp(toGamma(pow(max(l, 0.0), vec3(1.0 / p_gamma))), 0.0, 1.0); }',
  },
  {
    id: 'white-balance',
    name: 'White balance',
    also: 'Temperature and tint',
    params: [RANGE('temperature', 'Temperature', -100, 100), RANGE('tint', 'Tint', -100, 100)],
    glsl: `vec3 run(vec3 c){
      vec3 l = toLinear(c); float y = dot(l, vec3(0.2126, 0.7152, 0.0722));
      l *= vec3(exp2(p_temperature * 0.006 + p_tint * 0.002), exp2(-p_tint * 0.005), exp2(-p_temperature * 0.008 + p_tint * 0.002));
      l *= y / max(dot(l, vec3(0.2126, 0.7152, 0.0722)), 1e-5);
      return clamp(toGamma(l), 0.0, 1.0);
    }`,
  },
  {
    id: 'vibrance',
    name: 'Vibrance',
    params: [RANGE('vibrance', 'Vibrance', -100, 100), RANGE('saturation', 'Saturation', -100, 100)],
    glsl: `vec3 run(vec3 c){
      float s = sat(c), l = lum(c);
      // Dull colours get more than strong ones, and skin less than the rest.
      float skin = clamp(1.0 - abs(toHsl(c).x * 360.0 - 25.0) / 25.0, 0.0, 1.0);
      float k = p_vibrance / 100.0 * (1.0 - s) * (1.0 - 0.5 * skin * step(0.0, p_vibrance));
      return clamp(l + (c - l) * (1.0 + k) * (1.0 + p_saturation / 100.0), 0.0, 1.0);
    }`,
  },
  {
    id: 'hue',
    name: 'Hue and saturation',
    params: [
      RANGE('hue', 'Hue', -180, 180, 0, { unit: '°' }),
      RANGE('saturation', 'Saturation', -100, 100),
      RANGE('lightness', 'Lightness', -100, 100),
      { id: 'colourise', label: 'Colourise', kind: 'check', value: false },
      ...HUES.flatMap((h, i): Param[] => [RANGE(`h${i}`, `${h}: hue`, -180, 180, 0, { unit: '°' }), RANGE(`s${i}`, `${h}: saturation`, -100, 100), RANGE(`l${i}`, `${h}: lightness`, -100, 100)]),
    ],
    glsl: `
    vec3 shift(vec3 h, float dh, float ds, float dl){
      h.x = fract(h.x + dh / 360.0);
      h.y = clamp(ds >= 0.0 ? h.y + (1.0 - h.y) * h.y * ds / 50.0 : h.y * (1.0 + ds / 100.0), 0.0, 1.0);
      h.z = dl >= 0.0 ? h.z + (1.0 - h.z) * dl / 100.0 : h.z * (1.0 + dl / 100.0);
      return h;
    }
    float part(float h, float centre){ float d = abs(fract(h - centre / 360.0 + 0.5) - 0.5) * 360.0; return clamp((45.0 - d) / 30.0, 0.0, 1.0); }
    vec3 run(vec3 c){
      vec3 h = toHsl(c);
      if (p_colourise > 0.5) {
        float l = lum(c);
        l = p_lightness >= 0.0 ? l + (1.0 - l) * p_lightness / 100.0 : l * (1.0 + p_lightness / 100.0);
        return fromHsl(vec3(fract(p_hue / 360.0), clamp(0.25 + p_saturation / 133.0, 0.0, 1.0), l));
      }
      float strong = clamp(h.y * 6.0, 0.0, 1.0);
      ${HUES.map((_, i) => `{ float w = part(h.x, ${i * 60}.0) * strong; if (w > 0.0) h = mix(h, shift(h, p_h${i}, p_s${i}, p_l${i}), 1.0) * w + h * (1.0 - w); }`).join('\n      ')}
      return clamp(fromHsl(shift(h, p_hue, p_saturation, p_lightness)), 0.0, 1.0);
    }`,
  },
  {
    id: 'colour-balance',
    name: 'Colour balance',
    params: [
      ...(['Shadows', 'Midtones', 'Highlights'] as const).flatMap((t, i): Param[] => [
        RANGE(`cr${i}`, `${t}: cyan to red`, -100, 100),
        RANGE(`mg${i}`, `${t}: magenta to green`, -100, 100),
        RANGE(`yb${i}`, `${t}: yellow to blue`, -100, 100),
      ]),
      { id: 'keep', label: 'Keep the brightness', kind: 'check', value: true },
    ],
    glsl: `vec3 run(vec3 c){
      float l = (hmax(c) + hmin(c)) * 0.5;
      float s = clamp((l - 0.333) / -0.25 + 0.5, 0.0, 1.0) * 0.7;
      float h = clamp((l + 0.333 - 1.0) / 0.25 + 0.5, 0.0, 1.0) * 0.7;
      float m = clamp((l - 0.333) / 0.25 + 0.5, 0.0, 1.0) * clamp((l + 0.333 - 1.0) / -0.25 + 0.5, 0.0, 1.0) * 0.7;
      vec3 o = c + (vec3(p_cr0, p_mg0, p_yb0) * s + vec3(p_cr1, p_mg1, p_yb1) * m + vec3(p_cr2, p_mg2, p_yb2) * h) / 100.0;
      o = clamp(o, 0.0, 1.0);
      return p_keep > 0.5 ? setLum(o, lum(c)) : o;
    }`,
  },
  {
    id: 'black-white',
    name: 'Black and white',
    also: 'Greyscale',
    params: [
      ...HUES.map((h, i) => RANGE(`w${i}`, h, -200, 300, [40, 60, 40, 60, 20, 80][i], { unit: '%' })),
      { id: 'tinted', label: 'Tint', kind: 'check', value: false },
      { id: 'tint', label: 'Tint colour', kind: 'colour', value: '#e1d3b3' },
    ],
    glsl: `vec3 run(vec3 c){
      float a = hmax(c), b = hmin(c), m = c.r + c.g + c.b - a - b;
      vec3 one = vec3(p_w0, p_w2, p_w4) / 100.0, two = vec3(p_w1, p_w3, p_w5) / 100.0;
      float first = c.r == a ? one.r : c.g == a ? one.g : one.b;
      float second = c.b == b ? two.r : c.r == b ? two.g : two.b;
      float g = clamp((a - m) * first + (m - b) * second + b, 0.0, 1.0);
      return p_tinted > 0.5 ? setLum(p_tint, g) : vec3(g);
    }`,
  },
  {
    id: 'photo-filter',
    name: 'Photo filter',
    params: [
      { id: 'colour', label: 'Colour', kind: 'colour', value: '#ec8a00' },
      RANGE('density', 'Density', 1, 100, 25, { unit: '%' }),
      { id: 'keep', label: 'Keep the brightness', kind: 'check', value: true },
    ],
    glsl: 'vec3 run(vec3 c){ vec3 o = mix(c, c * p_colour, p_density / 100.0); return p_keep > 0.5 ? setLum(o, lum(c)) : o; }',
  },
  {
    id: 'channel-mixer',
    name: 'Channel mixer',
    params: [
      ...(['Red', 'Green', 'Blue'] as const).flatMap((o, i): Param[] => [
        ...(['red', 'green', 'blue'] as const).map((s, j) => RANGE(`m${i}${j}`, `${o} from ${s}`, -200, 200, i === j ? 100 : 0, { unit: '%' })),
        RANGE(`k${i}`, `${o}: constant`, -200, 200, 0, { unit: '%' }),
      ]),
      { id: 'mono', label: 'Grey only (uses the red row)', kind: 'check', value: false },
    ],
    glsl: `vec3 run(vec3 c){
      vec3 o = vec3(dot(c, vec3(p_m00, p_m01, p_m02)) + p_k0, dot(c, vec3(p_m10, p_m11, p_m12)) + p_k1, dot(c, vec3(p_m20, p_m21, p_m22)) + p_k2) / 100.0;
      return clamp(p_mono > 0.5 ? vec3(o.r) : o, 0.0, 1.0);
    }`,
  },
  {
    id: 'selective',
    name: 'Selective colour',
    params: [
      ...PARTS.flatMap((p, i): Param[] => INKS.map((k, j) => RANGE(`${k}${i}`, `${p}: ${['cyan', 'magenta', 'yellow', 'black'][j]}`, -100, 100, 0, { unit: '%' }))),
      { id: 'relative', label: 'In proportion to what is there', kind: 'check', value: true },
    ],
    glsl: `vec3 run(vec3 c){
      float a = hmax(c), b = hmin(c), m = c.r + c.g + c.b - a - b;
      vec3 d = vec3(0.0); vec3 ink = 1.0 - c;
      ${PARTS.map((_, i) => {
        const weight = [
          'c.r == a ? a - m : 0.0',
          'c.b == b ? m - b : 0.0',
          'c.g == a ? a - m : 0.0',
          'c.r == b ? m - b : 0.0',
          'c.b == a ? a - m : 0.0',
          'c.g == b ? m - b : 0.0',
          'max(0.0, b * 2.0 - 1.0)',
          '1.0 - (abs(a - 0.5) + abs(b - 0.5))',
          'max(0.0, 1.0 - a * 2.0)',
        ][i];
        return `{ float w = ${weight}; vec3 k = vec3(p_c${i}, p_m${i}, p_y${i}) / 100.0; float n = p_k${i} / 100.0; vec3 t = (-1.0 - k) * n - k; d += clamp(p_relative > 0.5 ? t * ink : t, -c, ink) * w; }`;
      }).join('\n      ')}
      return clamp(c + d, 0.0, 1.0);
    }`,
  },
  {
    id: 'gradient-map',
    name: 'Gradient map',
    also: 'Duotone',
    params: [
      {
        id: 'gradient',
        label: 'Gradient',
        kind: 'gradient',
        value: [
          { at: 0, colour: '#10243f' },
          { at: 1, colour: '#ffe9c4' },
        ],
      },
      { id: 'turn', label: 'Other way round', kind: 'check', value: false },
    ],
    glsl: 'vec3 run(vec3 c){ float l = lum(c); return table(p_turn > 0.5 ? 1.0 - l : l).rgb; }',
    table: (v) => gradientTable((v.gradient as GradientStop[] | undefined) ?? []),
  },
  {
    id: 'lookup',
    name: 'Colour lookup',
    also: 'LUT (.cube)',
    params: [{ id: 'lut', label: 'Table (.cube)', kind: 'lut', value: null }, RANGE('amount', 'Amount', 0, 100, 100, { unit: '%' })],
    glsl: 'vec3 run(vec3 c){ return mix(c, lut(c), p_amount / 100.0); }',
    lut: (v) => (v.lut as Lut | null | undefined) ?? null,
  },
  { id: 'invert', name: 'Invert', params: [], glsl: 'vec3 run(vec3 c){ return 1.0 - c; }' },
  {
    id: 'posterise',
    name: 'Posterise',
    params: [RANGE('levels', 'Steps', 2, 32, 4)],
    glsl: 'vec3 run(vec3 c){ return min(floor(c * p_levels), p_levels - 1.0) / (p_levels - 1.0); }',
  },
  {
    id: 'threshold',
    name: 'Threshold',
    params: [RANGE('level', 'Level', 1, 255, 128)],
    glsl: 'vec3 run(vec3 c){ return vec3(step(p_level / 255.0 - 0.002, lum(c))); }',
  },
];
