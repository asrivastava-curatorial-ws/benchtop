/**
 * Filters: changes in which a pixel looks at its neighbours, or that draw something new.
 * Each is a few passes of GLSL, so it can lie over a picture as a layer or go into its pixels.
 */
import { flag, num, type Param, type Values } from './params';

export interface Pass {
  /**
   * `vec4 run(vec2 p)` gives the colour (premultiplied) at p, in pixels of the document.
   * It reads src(p), what the pass before made; orig(p), what the filter was given; and the panel's
   * numbers as p_name, its own as q_name.
   */
  glsl: string;
  own?: Record<string, number>;
  /** Drawn smaller (0.5, 0.25…), for wide blurs. */
  scale?: number;
}

export interface Filter {
  id: string;
  name: string;
  group: 'Blur' | 'Sharpen' | 'Light' | 'Noise' | 'Pixels' | 'Distort' | 'Style' | 'Draw' | 'Other';
  also?: string;
  params: readonly Param[];
  passes: (v: Values) => readonly Pass[];
  /** How far a pixel's change reaches; Infinity for all of the picture. */
  reach: (v: Values) => number;
}

const R = (id: string, label: string, min: number, max: number, value: number, more: { step?: number; unit?: string; curve?: boolean } = {}): Param => ({
  id,
  label,
  kind: 'range',
  min,
  max,
  value,
  ...more,
});
const ANGLE = (id: string, label: string, value: number): Param => ({ id, label, kind: 'angle', value });
const PLACE = (label = 'Centre'): Param => ({ id: 'centre', label, kind: 'point', value: { x: 0.5, y: 0.5 } });
const CHECK = (id: string, label: string, value = false): Param => ({ id, label, kind: 'check', value });
const COLOUR = (id: string, label: string, value: string): Param => ({ id, label, kind: 'colour', value });
const PICK = (id: string, label: string, options: readonly (readonly [string, string])[], value = options[0][0]): Param => ({ id, label, kind: 'select', options, value });

export const HELPERS = `
vec4 un(vec4 c){ return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 pre(vec4 c){ return vec4(c.rgb * c.a, c.a); }
float hash(vec2 p){ uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334673U, 3812015801U); uint n = (q.x ^ q.y) * 1597334673U; n ^= n >> 15; n *= 2246822519U; n ^= n >> 13; return float(n) * (1.0 / 4294967296.0); }
vec2 hash2(vec2 p){ return vec2(hash(p), hash(p + 71.7)); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p, float octaves){ float v = 0.0, a = 0.5, t = 0.0; for (int i = 0; i < 9; i++) { if (float(i) >= octaves) break; v += a * noise(p); t += a; p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; } return v / t; }
mat2 turn(float degrees){ float a = radians(degrees); return mat2(cos(a), sin(a), -sin(a), cos(a)); }
vec4 fine(vec2 p){
  // Catmull-Rom in nine reads, for pictures that are bent.
  vec2 s = p - 0.5, t1 = floor(s) + 0.5, f = p - t1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2, o12 = w2 / w12, a = t1 - 1.0, b = t1 + o12, c = t1 + 2.0;
  vec4 r = src(vec2(a.x, a.y)) * w0.x * w0.y + src(vec2(b.x, a.y)) * w12.x * w0.y + src(vec2(c.x, a.y)) * w3.x * w0.y
         + src(vec2(a.x, b.y)) * w0.x * w12.y + src(vec2(b.x, b.y)) * w12.x * w12.y + src(vec2(c.x, b.y)) * w3.x * w12.y
         + src(vec2(a.x, c.y)) * w0.x * w3.y + src(vec2(b.x, c.y)) * w12.x * w3.y + src(vec2(c.x, c.y)) * w3.x * w3.y;
  r.a = clamp(r.a, 0.0, 1.0); return vec4(clamp(r.rgb, 0.0, r.a), r.a);
}
`;

const HALVE = 'vec4 run(vec2 p){ float d = q_step; return 0.25 * (src(p + vec2(-d, -d)) + src(p + vec2(d, -d)) + src(p + vec2(-d, d)) + src(p + vec2(d, d))); }';
const GAUSS = `vec4 run(vec2 p){
  vec4 sum = src(p); float all = 1.0; vec2 d = vec2(q_dx, q_dy) * q_step;
  for (int i = 1; i <= 40; i += 2) {
    float a = float(i), b = a + 1.0; if (a > q_sigma * 3.0) break;
    float wa = exp(-0.5 * a * a / (q_sigma * q_sigma)), wb = exp(-0.5 * b * b / (q_sigma * q_sigma)), w = wa + wb, o = a + wb / w;
    sum += (src(p + d * o) + src(p - d * o)) * w; all += 2.0 * w;
  }
  return sum / all;
}`;

/** A soft blur of any width: wide ones are made on smaller pictures. */
export function gauss(sigma: number): Pass[] {
  if (sigma < 0.05) return [];
  const passes: Pass[] = [];
  let scale = 1;
  while (sigma * scale > 12 && scale > 1 / 64) {
    passes.push({ glsl: HALVE, own: { step: 0.5 / scale }, scale: scale / 2 });
    scale /= 2;
  }
  // Halving blurs a little by itself.
  const own = Math.sqrt(Math.max(0.01, (sigma * scale) ** 2 - (scale < 1 ? 0.35 : 0)));
  passes.push({ glsl: GAUSS, own: { sigma: own, dx: 1, dy: 0, step: 1 / scale }, scale }, { glsl: GAUSS, own: { sigma: own, dx: 0, dy: 1, step: 1 / scale }, scale });
  return passes;
}
const wide = (sigma: number): number => Math.ceil(sigma * 3 + 2);

const BENT =
  'vec4 bent(vec2 q){ return p_edge < 0.5 ? (q.x < 0.0 || q.y < 0.0 || q.x > uSize.x || q.y > uSize.y ? vec4(0.0) : fine(q)) : p_edge < 1.5 ? fine(clamp(q, vec2(0.5), uSize - 0.5)) : p_edge < 2.5 ? fine(mod(q, uSize)) : fine(uSize - abs(mod(q, 2.0 * uSize) - uSize)); }';
const EDGE = PICK(
  'edge',
  'Beyond the edge',
  [
    ['none', 'nothing'],
    ['stretch', 'stretched'],
    ['wrap', 'from the other side'],
    ['mirror', 'mirrored'],
  ],
  'stretch',
);

const EDGES =
  'vec3 sobel(vec2 p, float r){ vec3 a = un(src(p + vec2(-r, -r))).rgb, b = un(src(p + vec2(0, -r))).rgb, c = un(src(p + vec2(r, -r))).rgb, d = un(src(p + vec2(-r, 0))).rgb, f = un(src(p + vec2(r, 0))).rgb, g = un(src(p + vec2(-r, r))).rgb, h = un(src(p + vec2(0, r))).rgb, i = un(src(p + vec2(r, r))).rgb; vec3 x = c + 2.0 * f + i - a - 2.0 * d - g, y = g + 2.0 * h + i - a - 2.0 * b - c; return sqrt(x * x + y * y); }';

export const FILTERS: readonly Filter[] = [
  /* -- blur -- */
  {
    id: 'gaussian',
    name: 'Gaussian blur',
    group: 'Blur',
    params: [R('radius', 'Radius', 0, 250, 5, { step: 0.1, unit: 'px', curve: true })],
    passes: (v) => gauss(num(v, 'radius')),
    reach: (v) => wide(num(v, 'radius')),
  },
  {
    id: 'box',
    name: 'Box blur',
    group: 'Blur',
    params: [R('radius', 'Radius', 0, 100, 5, { unit: 'px', curve: true })],
    passes: () =>
      [
        [1, 0],
        [0, 1],
      ].map(([dx, dy]) => ({
        glsl: 'vec4 run(vec2 p){ vec4 s = src(p); float n = 1.0; for (int i = 1; i <= 100; i++) { if (float(i) > p_radius) break; vec2 d = vec2(q_dx, q_dy) * float(i); s += src(p + d) + src(p - d); n += 2.0; } return s / n; }',
        own: { dx, dy },
      })),
    reach: (v) => num(v, 'radius') + 1,
  },
  {
    id: 'motion',
    name: 'Motion blur',
    group: 'Blur',
    params: [ANGLE('angle', 'Direction', 0), R('distance', 'Distance', 1, 600, 40, { unit: 'px', curve: true })],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 d = vec2(cos(radians(p_angle)), -sin(radians(p_angle))) * p_distance; float n = clamp(p_distance, 2.0, 96.0), j = hash(p) - 0.5; vec4 s = vec4(0.0); for (int i = 0; i < 96; i++) { if (float(i) >= n) break; s += src(p + d * ((float(i) + 0.5 + j) / n - 0.5)); } return s / n; }',
      },
    ],
    reach: (v) => num(v, 'distance') / 2 + 2,
  },
  {
    id: 'zoom',
    name: 'Radial blur: zoom',
    group: 'Blur',
    params: [R('amount', 'Amount', 1, 100, 20), PLACE()],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 d = (p_centre * uSize - p) * p_amount / 200.0; float j = hash(p); vec4 s = vec4(0.0); for (int i = 0; i < 64; i++) s += src(p + d * (float(i) + j) / 64.0); return s / 64.0; }',
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'spin',
    name: 'Radial blur: spin',
    group: 'Blur',
    params: [R('amount', 'Angle', 1, 90, 10, { unit: '°' }), PLACE()],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 c = p_centre * uSize, d = p - c; float j = hash(p); vec4 s = vec4(0.0); for (int i = 0; i < 64; i++) s += src(c + turn(((float(i) + j) / 64.0 - 0.5) * p_amount) * d); return s / 64.0; }',
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'lens-blur',
    name: 'Lens blur',
    group: 'Blur',
    also: 'Bokeh',
    params: [
      R('radius', 'Radius', 1, 80, 12, { unit: 'px', curve: true }),
      R('glow', 'Bright spots', 0, 100, 40),
      PICK('blades', 'Aperture', [
        ['0', 'round'],
        ['5', 'five blades'],
        ['6', 'six blades'],
        ['8', 'eight blades'],
      ]),
    ],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec4 s = vec4(0.0); float all = 0.0, n = p_blades < 0.5 ? 0.0 : p_blades < 1.5 ? 5.0 : p_blades < 2.5 ? 6.0 : 8.0; float j = hash(p) * 6.283; for (int i = 0; i < 160; i++) { float r = sqrt((float(i) + 0.5) / 160.0), a = float(i) * 2.399963 + j; if (n > 0.0) r *= cos(3.14159 / n) / cos(mod(a, 6.283185 / n) - 3.14159 / n); vec4 c = src(p + vec2(cos(a), sin(a)) * r * p_radius); float w = 1.0 + p_glow * pow(lum(c.rgb), 6.0) * 0.3; s += c * w; all += w; } return s / all; }',
      },
    ],
    reach: (v) => num(v, 'radius') + 1,
  },
  {
    id: 'surface',
    name: 'Surface blur',
    group: 'Blur',
    also: 'Smooth skin, keep edges',
    params: [R('radius', 'Radius', 1, 30, 8, { unit: 'px' }), R('threshold', 'Difference kept', 1, 100, 15)],
    passes: () =>
      [
        [1, 0],
        [0, 1],
        [1, 0],
        [0, 1],
      ].map(([dx, dy]) => ({
        glsl: 'vec4 run(vec2 p){ vec4 m = src(p), s = m; float all = 1.0, t = p_threshold / 150.0; for (int i = 1; i <= 30; i++) { if (float(i) > p_radius) break; float w = exp(-2.0 * float(i * i) / (p_radius * p_radius)); for (int k = -1; k <= 1; k += 2) { vec4 c = src(p + vec2(q_dx, q_dy) * float(i * k)); vec3 d = c.rgb - m.rgb; float x = w * exp(-dot(d, d) / (t * t)); s += c * x; all += x; } } return s / all; }',
        own: { dx, dy },
      })),
    reach: (v) => num(v, 'radius') * 2 + 2,
  },
  {
    id: 'tilt',
    name: 'Tilt-shift',
    group: 'Blur',
    also: 'Miniature',
    params: [
      PLACE('Sharp line'),
      ANGLE('angle', 'Angle', 0),
      R('width', 'Sharp part', 0, 100, 15, { unit: '%' }),
      R('soft', 'Transition', 1, 100, 30, { unit: '%' }),
      R('radius', 'Blur', 1, 40, 12, { unit: 'px' }),
    ],
    passes: () =>
      [
        [1, 0],
        [0, 1],
      ].map(([dx, dy]) => ({
        glsl: 'vec4 run(vec2 p){ vec2 q = turn(p_angle) * (p - p_centre * uSize); float t = clamp((abs(q.y) - p_width / 200.0 * uSize.y) / (p_soft / 100.0 * uSize.y), 0.0, 1.0), g = max(0.05, p_radius * t * 0.5); vec4 s = src(p); float all = 1.0; for (int i = 1; i <= 60; i++) { float x = float(i); if (x > g * 3.0) break; float w = exp(-0.5 * x * x / (g * g)); vec2 d = vec2(q_dx, q_dy) * x; s += (src(p + d) + src(p - d)) * w; all += 2.0 * w; } return s / all; }',
        own: { dx, dy },
      })),
    reach: (v) => num(v, 'radius') * 1.6 + 2,
  },

  /* -- sharpen -- */
  {
    id: 'unsharp',
    name: 'Unsharp mask',
    group: 'Sharpen',
    params: [R('amount', 'Amount', 1, 500, 100, { unit: '%' }), R('radius', 'Radius', 0.2, 100, 1.5, { step: 0.1, unit: 'px', curve: true }), R('threshold', 'Threshold', 0, 255, 2)],
    passes: (v) => [
      ...gauss(num(v, 'radius')),
      {
        glsl: 'vec4 run(vec2 p){ vec4 o = un(orig(p)), b = un(src(p)); vec3 d = o.rgb - b.rgb; float k = smoothstep(p_threshold / 255.0 * 0.5, p_threshold / 255.0 + 0.001, hmax(abs(d))); return pre(vec4(clamp(o.rgb + d * p_amount / 100.0 * k, 0.0, 1.0), o.a)); }',
      },
    ],
    reach: (v) => wide(num(v, 'radius')),
  },
  {
    id: 'sharpen',
    name: 'Sharpen',
    group: 'Sharpen',
    params: [R('amount', 'Amount', 1, 200, 50, { unit: '%' })],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec4 c = un(src(p)); vec3 n = un(src(p + vec2(0, -1))).rgb, s = un(src(p + vec2(0, 1))).rgb, e = un(src(p + vec2(1, 0))).rgb, w = un(src(p + vec2(-1, 0))).rgb; vec3 lo = min(c.rgb, min(min(n, s), min(e, w))), hi = max(c.rgb, max(max(n, s), max(e, w))); vec3 a = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, 1e-4), 0.0, 1.0)) * -mix(0.1, 0.24, clamp(p_amount / 200.0, 0.0, 1.0)); return pre(vec4(clamp((c.rgb + (n + s + e + w) * a) / (1.0 + 4.0 * a), 0.0, 1.0), c.a)); }',
      },
    ],
    reach: () => 2,
  },
  {
    id: 'high-pass',
    name: 'High pass',
    group: 'Sharpen',
    params: [R('radius', 'Radius', 0.2, 100, 3, { step: 0.1, unit: 'px', curve: true })],
    passes: (v) => [...gauss(num(v, 'radius')), { glsl: 'vec4 run(vec2 p){ vec4 o = un(orig(p)), b = un(src(p)); return pre(vec4(clamp(o.rgb - b.rgb + 0.5, 0.0, 1.0), o.a)); }' }],
    reach: (v) => wide(num(v, 'radius')),
  },
  {
    id: 'clarity',
    name: 'Clarity and texture',
    group: 'Sharpen',
    params: [R('clarity', 'Clarity', -100, 100, 30), R('radius', 'Radius', 5, 100, 40, { unit: 'px' })],
    passes: (v) => [
      ...gauss(num(v, 'radius')),
      {
        glsl: 'vec4 run(vec2 p){ vec4 o = un(orig(p)); float l = lum(o.rgb), d = l - lum(un(src(p)).rgb), m = 1.0 - pow(abs(2.0 * l - 1.0), 2.0); return pre(vec4(clamp(o.rgb + d * m * p_clarity / 60.0, 0.0, 1.0), o.a)); }',
      },
    ],
    reach: (v) => wide(num(v, 'radius')),
  },

  /* -- light -- */
  {
    id: 'shadows',
    name: 'Shadows and highlights',
    group: 'Light',
    params: [
      R('shadows', 'Lift shadows', 0, 100, 35),
      R('highlights', 'Tame highlights', 0, 100, 0),
      R('radius', 'Radius', 1, 200, 40, { unit: 'px', curve: true }),
      R('colour', 'Colour', -100, 100, 15),
    ],
    passes: (v) => [
      { glsl: 'vec4 run(vec2 p){ vec4 c = un(src(p)); return vec4(vec3(lum(c.rgb)), 1.0); }' },
      ...gauss(num(v, 'radius')),
      {
        glsl: 'vec4 run(vec2 p){ vec4 o = un(orig(p)); float m = src(p).r, l = lum(o.rgb); float s = pow(1.0 - smoothstep(0.0, 0.55, m), 1.2) * p_shadows / 100.0, h = pow(smoothstep(0.45, 1.0, m), 1.2) * p_highlights / 100.0; float n = pow(l, 1.0 - 0.6 * s); n = 1.0 - pow(1.0 - n, 1.0 - 0.6 * h); vec3 c = o.rgb * (n / max(l, 1e-3)); c = mix(vec3(n), c, 1.0 + p_colour / 100.0 * max(s, h)); return pre(vec4(clamp(c, 0.0, 1.0), o.a)); }',
      },
    ],
    reach: (v) => wide(num(v, 'radius')),
  },
  {
    id: 'dehaze',
    name: 'Dehaze',
    group: 'Light',
    params: [R('amount', 'Amount', -100, 100, 40)],
    passes: () => [
      ...[
        [1, 0],
        [0, 1],
      ].map(([dx, dy]) => ({
        glsl: 'vec4 run(vec2 p){ float m = 1.0; for (int i = -7; i <= 7; i++) { vec4 c = un(src(p + vec2(q_dx, q_dy) * float(i))); m = min(m, q_dx > 0.5 ? hmin(c.rgb) : c.r); } return vec4(vec3(m), 1.0); }',
        own: { dx, dy },
      })),
      ...gauss(12),
      {
        glsl: 'vec4 run(vec2 p){ vec4 o = un(orig(p)); float d = src(p).r, k = p_amount / 100.0; vec3 c = k >= 0.0 ? (o.rgb - 0.96) / max(1.0 - 0.9 * k * d, 0.15) + 0.96 : mix(o.rgb, vec3(0.96), -k * (0.25 + 0.5 * d)); return pre(vec4(clamp(c, 0.0, 1.0), o.a)); }',
      },
    ],
    reach: () => 48,
  },
  {
    id: 'glow',
    name: 'Glow',
    group: 'Light',
    also: 'Bloom, Orton',
    params: [R('radius', 'Radius', 1, 150, 25, { unit: 'px', curve: true }), R('from', 'From brightness', 0, 100, 55, { unit: '%' }), R('amount', 'Amount', 0, 200, 80, { unit: '%' })],
    passes: (v) => [
      { glsl: 'vec4 run(vec2 p){ vec4 c = src(p); return c * smoothstep(p_from / 100.0 - 0.1, p_from / 100.0 + 0.2, lum(un(c).rgb)); }' },
      ...gauss(num(v, 'radius')),
      { glsl: 'vec4 run(vec2 p){ vec4 o = orig(p); vec3 g = src(p).rgb * p_amount / 100.0 * o.a; return vec4(clamp(o.rgb + g - o.rgb * g, 0.0, o.a), o.a); }' },
    ],
    reach: (v) => wide(num(v, 'radius')),
  },
  {
    id: 'rays',
    name: 'Sun rays',
    group: 'Light',
    params: [
      { id: 'centre', label: 'Sun', kind: 'point', value: { x: 0.5, y: 0.2 } },
      R('from', 'From brightness', 0, 100, 70, { unit: '%' }),
      R('length', 'Length', 1, 100, 60, { unit: '%' }),
      R('amount', 'Amount', 0, 200, 90, { unit: '%' }),
      COLOUR('colour', 'Colour', '#fff1cf'),
    ],
    passes: () => [
      { glsl: 'vec4 run(vec2 p){ vec4 c = src(p); return vec4(vec3(smoothstep(p_from / 100.0 - 0.05, p_from / 100.0 + 0.1, lum(c.rgb))), 1.0); }', scale: 0.5 },
      {
        glsl: 'vec4 run(vec2 p){ vec2 d = (p_centre * uSize - p) * p_length / 100.0; float j = hash(p), s = 0.0, w = 1.0, all = 0.0; for (int i = 0; i < 80; i++) { s += src(p + d * (float(i) + j) / 80.0).r * w; all += w; w *= 0.975; } return vec4(vec3(s / all), 1.0); }',
        scale: 0.5,
      },
      { glsl: 'vec4 run(vec2 p){ vec4 o = orig(p); vec3 g = src(p).r * p_colour * p_amount / 100.0 * o.a; return vec4(clamp(o.rgb + g - o.rgb * g, 0.0, o.a), o.a); }' },
    ],
    reach: () => Infinity,
  },
  {
    id: 'vignette',
    name: 'Vignette',
    group: 'Light',
    params: [R('amount', 'Amount', -100, 100, -50), R('size', 'Size', 0, 100, 50), R('round', 'Roundness', 0, 100, 100), R('soft', 'Softness', 1, 100, 60), PLACE()],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec4 c = un(src(p)); vec2 q = abs(p - p_centre * uSize) / (mix(uSize, vec2(max(uSize.x, uSize.y)), p_round / 100.0 * 0.0) * 0.5); float n = mix(8.0, 2.0, p_round / 100.0); float d = pow(pow(q.x, n) + pow(q.y, n), 1.0 / n); float a = 0.35 + p_size / 100.0 * 0.9; float v = smoothstep(a, a + p_soft / 60.0, d) * abs(p_amount) / 100.0; vec3 o = p_amount < 0.0 ? c.rgb * (1.0 - v) : mix(c.rgb, vec3(1.0), v); return pre(vec4(o, c.a)); }',
      },
    ],
    reach: () => 1,
  },

  /* -- noise -- */
  {
    id: 'add-noise',
    name: 'Add noise',
    group: 'Noise',
    params: [
      R('amount', 'Amount', 0, 100, 12, { unit: '%' }),
      PICK(
        'kind',
        'Kind',
        [
          ['even', 'even'],
          ['gauss', 'Gaussian'],
        ],
        'gauss',
      ),
      CHECK('mono', 'Grey only', true),
      R('seed', 'Pattern', 0, 999, 1),
    ],
    passes: () => [
      {
        glsl: 'float one(vec2 p){ float a = hash(p + p_seed * 13.7), b = hash(p + 31.3 + p_seed * 7.1); return p_kind < 0.5 ? a * 2.0 - 1.0 : sqrt(-2.0 * log(max(a, 1e-6))) * cos(6.283185 * b) * 0.55; } vec4 run(vec2 p){ vec4 c = un(src(p)); vec3 n = p_mono > 0.5 ? vec3(one(p)) : vec3(one(p), one(p + 911.0), one(p + 3571.0)); return pre(vec4(clamp(c.rgb + n * p_amount / 100.0, 0.0, 1.0), c.a)); }',
      },
    ],
    reach: () => 0,
  },
  {
    id: 'grain',
    name: 'Film grain',
    group: 'Noise',
    params: [R('amount', 'Amount', 0, 100, 30), R('size', 'Size', 0.5, 6, 1.4, { step: 0.1, unit: 'px' }), R('seed', 'Pattern', 0, 999, 1)],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec4 c = un(src(p)); float l = lum(c.rgb), g = (noise(p / p_size + p_seed * 9.1) + noise(p / p_size * 2.03 + 57.0 + p_seed * 3.3) - 1.0) * (0.35 + 0.65 * (1.0 - abs(2.0 * l - 1.0))); return pre(vec4(clamp(c.rgb + g * p_amount / 160.0, 0.0, 1.0), c.a)); }',
      },
    ],
    reach: () => 0,
  },
  {
    id: 'median',
    name: 'Median',
    group: 'Noise',
    also: 'Despeckle',
    params: [R('radius', 'Radius', 1, 6, 1, { unit: 'px' }), R('threshold', 'Only where it differs by', 0, 100, 0)],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec4 o = un(src(p)); int r = int(p_radius); float half_ = float((2 * r + 1) * (2 * r + 1)) * 0.5; vec3 lo = vec3(0.0), hi = vec3(1.0); for (int k = 0; k < 9; k++) { vec3 m = (lo + hi) * 0.5, n = vec3(0.0); for (int y = -6; y <= 6; y++) { if (y < -r || y > r) continue; for (int x = -6; x <= 6; x++) { if (x < -r || x > r) continue; n += step(un(src(p + vec2(x, y))).rgb, m); } } vec3 up = step(vec3(half_), n); hi = mix(hi, m, up); lo = mix(m, lo, up); } vec3 d = abs(hi - o.rgb); return hmax(d) * 100.0 >= p_threshold ? pre(vec4(hi, o.a)) : pre(o); }',
      },
    ],
    reach: (v) => num(v, 'radius') + 1,
  },
  {
    id: 'denoise',
    name: 'Reduce noise',
    group: 'Noise',
    params: [R('strength', 'Strength', 1, 100, 30), R('detail', 'Keep detail', 0, 100, 40), R('colour', 'Colour noise', 0, 100, 60)],
    passes: () => [
      {
        glsl: 'vec3 ycc(vec3 c){ return vec3(lum(c), c.b - lum(c), c.r - lum(c)); } vec4 run(vec2 p){ vec4 o = src(p); vec3 s = vec3(0.0), all = vec3(0.0); float h = 0.008 + p_strength * 0.0016 * (1.0 - p_detail / 160.0), hc = 0.008 + p_colour * 0.003; for (int y = -4; y <= 4; y++) for (int x = -4; x <= 4; x++) { vec2 q = p + vec2(x, y); float d = 0.0, dc = 0.0; for (int v = -1; v <= 1; v++) for (int u = -1; u <= 1; u++) { vec3 e = ycc(src(p + vec2(u, v)).rgb) - ycc(src(q + vec2(u, v)).rgb); d += e.x * e.x; dc += e.y * e.y + e.z * e.z; } vec3 w = vec3(exp(-d / (9.0 * h * h)), vec2(exp(-(d * 0.5 + dc) / (18.0 * hc * hc)))); s += ycc(src(q).rgb) * w; all += w; } s /= all; vec3 c; c.r = s.z + s.x; c.b = s.y + s.x; c.g = (s.x - 0.299 * c.r - 0.114 * c.b) / 0.587; return vec4(clamp(c, 0.0, o.a), o.a); }',
      },
    ],
    reach: () => 6,
  },

  /* -- pixels -- */
  {
    id: 'mosaic',
    name: 'Mosaic',
    group: 'Pixels',
    also: 'Pixelate',
    params: [R('size', 'Size', 2, 300, 16, { unit: 'px', curve: true })],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 a = floor(p / p_size) * p_size, b = min(a + p_size, uSize); vec4 s = vec4(0.0); for (int y = 0; y < 6; y++) for (int x = 0; x < 6; x++) s += src(a + (b - a) * (vec2(x, y) + 0.5) / 6.0); return s / 36.0; }',
      },
    ],
    reach: (v) => num(v, 'size') + 1,
  },
  {
    id: 'crystal',
    name: 'Crystallise',
    group: 'Pixels',
    params: [R('size', 'Size', 3, 300, 24, { unit: 'px', curve: true }), R('seed', 'Pattern', 0, 999, 1)],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 g = floor(p / p_size), best = p; float least = 1e9; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 c = g + vec2(x, y), q = (c + hash2(c + 100.0 + p_seed * 17.0)) * p_size; float d = distance(q, p); if (d < least) { least = d; best = q; } } vec4 s = vec4(0.0); for (int i = 0; i < 12; i++) { float a = float(i) * 2.4; s += src(best + vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 12.0) * p_size * 0.4); } return s / 12.0; }',
      },
    ],
    reach: (v) => num(v, 'size') * 2 + 1,
  },
  {
    id: 'pointillise',
    name: 'Pointillise',
    group: 'Pixels',
    params: [R('size', 'Size', 3, 100, 10, { unit: 'px' }), COLOUR('paper', 'Paper', '#ffffff'), R('seed', 'Pattern', 0, 999, 1)],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 g = floor(p / p_size); vec4 o = vec4(p_paper, 1.0) * src(p).a; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 c = g + vec2(x, y), q = (c + 0.15 + 0.7 * hash2(c + 100.0 + p_seed * 17.0)) * p_size; vec4 k = src(q); float d = smoothstep(0.62, 0.5, distance(q, p) / p_size); o = mix(o, k, d * k.a); } return o; }',
      },
    ],
    reach: (v) => num(v, 'size') * 2 + 1,
  },
  {
    id: 'halftone',
    name: 'Halftone',
    group: 'Pixels',
    params: [
      R('size', 'Dot spacing', 3, 60, 8, { unit: 'px' }),
      PICK('inks', 'Inks', [
        ['cmyk', 'four colours'],
        ['black', 'black only'],
      ]),
      ANGLE('angle', 'Angle', 45),
      COLOUR('paper', 'Paper', '#ffffff'),
    ],
    passes: () => [
      {
        glsl: 'float dot_(vec2 p, float degrees, float which){ mat2 m = turn(degrees); vec2 q = m * p, c = (floor(q / p_size) + 0.5) * p_size, back = c * m; vec4 k = un(src(back)); float black = 1.0 - hmax(k.rgb); float ink = which < 3.0 ? (1.0 - (which < 0.5 ? k.r : which < 1.5 ? k.g : k.b) - black) / max(1.0 - black, 1e-3) : p_inks > 0.5 ? 1.0 - lum(k.rgb) : black; float r = sqrt(clamp(ink, 0.0, 1.0)) * p_size * 0.72; return smoothstep(r + 0.7, r - 0.7, distance(q, c)); } vec4 run(vec2 p){ float a = src(p).a; vec3 c = p_paper; if (p_inks < 0.5) { c *= mix(vec3(1.0), vec3(0.0, 0.62, 0.88), dot_(p, p_angle - 30.0, 0.0)); c *= mix(vec3(1.0), vec3(0.90, 0.05, 0.50), dot_(p, p_angle + 30.0, 1.0)); c *= mix(vec3(1.0), vec3(1.0, 0.92, 0.05), dot_(p, p_angle - 45.0, 2.0)); } c *= 1.0 - 0.95 * dot_(p, p_angle, 3.0); return vec4(c, 1.0) * a; }',
      },
    ],
    reach: (v) => num(v, 'size') * 2 + 1,
  },

  /* -- distort -- */
  {
    id: 'twirl',
    name: 'Twirl',
    group: 'Distort',
    params: [R('amount', 'Angle', -1080, 1080, 180, { unit: '°' }), R('size', 'Size', 1, 200, 100, { unit: '%' }), PLACE(), EDGE],
    passes: () => [
      {
        glsl: `${BENT} vec4 run(vec2 p){ vec2 c = p_centre * uSize, d = p - c; float r = min(uSize.x, uSize.y) * 0.5 * p_size / 100.0, t = clamp(1.0 - length(d) / r, 0.0, 1.0); return t <= 0.0 ? src(p) : bent(c + turn(-p_amount * t * t) * d); }`,
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'pinch',
    name: 'Pinch and bulge',
    group: 'Distort',
    params: [R('amount', 'Amount', -100, 100, 50), R('size', 'Size', 1, 200, 100, { unit: '%' }), PLACE(), EDGE],
    passes: () => [
      {
        glsl: `${BENT} vec4 run(vec2 p){ vec2 c = p_centre * uSize, d = p - c; float r = min(uSize.x, uSize.y) * 0.5 * p_size / 100.0, t = length(d) / r; if (t >= 1.0) return src(p); float k = pow(sin(1.5707963 * max(t, 1e-3)), -p_amount / 100.0 * 0.9); return bent(c + d * mix(k, 1.0, t * t)); }`,
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'sphere',
    name: 'Spherise',
    group: 'Distort',
    params: [R('amount', 'Amount', -100, 100, 80), PLACE(), EDGE],
    passes: () => [
      {
        glsl: `${BENT} vec4 run(vec2 p){ vec2 c = p_centre * uSize; vec2 h = uSize * 0.5, d = (p - c) / h; float t = length(d); if (t >= 1.0) return src(p); float a = asin(t) / 1.5707963, k = p_amount >= 0.0 ? mix(1.0, a / max(t, 1e-4), p_amount / 100.0) : mix(1.0, sin(t * 1.5707963) / max(t, 1e-4), -p_amount / 100.0); return bent(c + d * k * h); }`,
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'wave',
    name: 'Wave',
    group: 'Distort',
    params: [
      R('height', 'Height', 0, 200, 12, { unit: 'px' }),
      R('length', 'Length', 4, 1000, 120, { unit: 'px', curve: true }),
      ANGLE('angle', 'Direction', 0),
      PICK('form', 'Form', [
        ['sine', 'round'],
        ['triangle', 'zigzag'],
        ['square', 'steps'],
      ]),
      ANGLE('phase', 'Start', 0),
      EDGE,
    ],
    passes: () => [
      {
        glsl: `${BENT} vec4 run(vec2 p){ vec2 a = vec2(cos(radians(p_angle)), -sin(radians(p_angle))), n = vec2(-a.y, a.x); float t = dot(p, a) / p_length + p_phase / 360.0, w = p_form < 0.5 ? sin(6.283185 * t) : p_form < 1.5 ? 4.0 * abs(fract(t) - 0.5) - 1.0 : sign(sin(6.283185 * t)); return bent(p + n * w * p_height); }`,
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'ripple',
    name: 'Ripples in water',
    group: 'Distort',
    params: [R('height', 'Height', 0, 100, 12, { unit: 'px' }), R('length', 'Length', 4, 300, 40, { unit: 'px' }), R('fade', 'Fades out', 0, 100, 50), PLACE(), EDGE],
    passes: () => [
      {
        glsl: `${BENT} vec4 run(vec2 p){ vec2 c = p_centre * uSize, d = p - c; float r = length(d), w = sin(6.283185 * r / p_length) * p_height * exp(-r / max(uSize.x, uSize.y) * p_fade * 0.08); return bent(p + (r > 0.0 ? d / r : vec2(0.0)) * w); }`,
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'polar',
    name: 'Polar coordinates',
    group: 'Distort',
    also: 'Little planet',
    params: [
      PICK('way', 'Way', [
        ['to', 'a strip to a disc'],
        ['from', 'a disc to a strip'],
      ]),
      CHECK('flip', 'Sky in the middle'),
      ANGLE('turn', 'Turn', 0),
      CHECK('fill', 'Fill the corners', true),
    ],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 c = uSize * 0.5; float most = p_fill > 0.5 ? length(c) : min(c.x, c.y); if (p_way < 0.5) { vec2 d = p - c; float r = length(d) / most, a = fract(atan(d.x, d.y) / 6.283185 + 0.5 + p_turn / 360.0); if (r > 1.0) return vec4(0.0); return fine(vec2(a * uSize.x, (p_flip > 0.5 ? r : 1.0 - r) * uSize.y)); } float a = (p.x / uSize.x - 0.5 - p_turn / 360.0) * 6.283185, r = (p_flip > 0.5 ? p.y / uSize.y : 1.0 - p.y / uSize.y) * most; vec2 q = c + vec2(sin(a), cos(a)) * r; return q.x < 0.0 || q.y < 0.0 || q.x > uSize.x || q.y > uSize.y ? vec4(0.0) : fine(q); }',
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'lens',
    name: 'Lens correction',
    group: 'Distort',
    also: 'Barrel, pincushion, colour fringes',
    params: [
      R('barrel', 'Barrel or cushion', -100, 100, 0),
      R('red', 'Red fringe', -100, 100, 0),
      R('blue', 'Blue fringe', -100, 100, 0),
      R('vignette', 'Dark corners', -100, 100, 0),
      R('scale', 'Scale', 50, 200, 100, { unit: '%' }),
    ],
    passes: () => [
      {
        glsl: 'vec2 warp(vec2 p, float extra){ vec2 c = uSize * 0.5, d = (p - c) / length(c); float r = dot(d, d); return c + d * (1.0 + p_barrel / 200.0 * (r - 1.0) + p_barrel / 800.0 * r * r + extra) * length(c) / (p_scale / 100.0); } vec4 run(vec2 p){ vec2 q = warp(p, 0.0); if (q.x < 0.0 || q.y < 0.0 || q.x > uSize.x || q.y > uSize.y) return vec4(0.0); vec4 g = fine(q); if (p_red != 0.0) g.r = fine(warp(p, p_red / 8000.0)).r; if (p_blue != 0.0) g.b = fine(warp(p, p_blue / 8000.0)).b; float r = length((p - uSize * 0.5) / (uSize * 0.5)); g.rgb = clamp(g.rgb * (1.0 + p_vignette / 100.0 * r * r * 0.7), 0.0, g.a); return g; }',
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'kaleidoscope',
    name: 'Kaleidoscope',
    group: 'Distort',
    params: [R('parts', 'Mirrors', 2, 24, 6), ANGLE('angle', 'Turn', 0), R('zoom', 'Size', 20, 400, 100, { unit: '%' }), PLACE()],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 d = p - uSize * 0.5; float w = 6.283185 / p_parts, a = atan(d.y, d.x) + radians(p_angle), r = length(d) * 100.0 / p_zoom; a = abs(mod(a, w) - w * 0.5); vec2 q = p_centre * uSize + vec2(cos(a), sin(a)) * r; return fine(uSize - abs(mod(q, 2.0 * uSize) - uSize)); }',
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'glass',
    name: 'Glass',
    group: 'Distort',
    params: [
      R('amount', 'Amount', 0, 100, 15, { unit: 'px' }),
      R('size', 'Size', 1, 200, 14, { unit: 'px' }),
      PICK('form', 'Pattern', [
        ['frost', 'frosted'],
        ['ribs', 'ribbed'],
        ['tiles', 'glass bricks'],
      ]),
      R('seed', 'Pattern number', 0, 999, 1),
    ],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 o; if (p_form < 0.5) o = vec2(noise(p / p_size + p_seed), noise(p / p_size + 91.0 + p_seed)) * 2.0 - 1.0; else if (p_form < 1.5) o = vec2(sin(6.283185 * p.x / p_size), 0.0); else { vec2 f = fract(p / p_size) * 2.0 - 1.0; o = f * f * f; } return fine(clamp(p + o * p_amount, vec2(0.5), uSize - 0.5)); }',
      },
    ],
    reach: (v) => num(v, 'amount') + 2,
  },
  {
    id: 'offset',
    name: 'Offset',
    group: 'Distort',
    also: 'Seamless tiles',
    params: [R('x', 'Across', -100, 100, 50, { unit: '%' }), R('y', 'Down', -100, 100, 50, { unit: '%' })],
    passes: () => [{ glsl: 'vec4 run(vec2 p){ return src(mod(p - floor(vec2(p_x, p_y) / 100.0 * uSize + 0.5), uSize)); }' }],
    reach: () => Infinity,
  },

  /* -- style -- */
  {
    id: 'emboss',
    name: 'Emboss',
    group: 'Style',
    params: [ANGLE('angle', 'Light from', 135), R('height', 'Height', 1, 20, 2, { unit: 'px' }), R('amount', 'Amount', 10, 500, 100, { unit: '%' }), CHECK('grey', 'Grey only', true)],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 d = vec2(cos(radians(p_angle)), -sin(radians(p_angle))) * p_height * 0.5; vec4 c = un(src(p)); vec3 e = (un(src(p - d)).rgb - un(src(p + d)).rgb) * p_amount / 100.0; return pre(vec4(clamp(p_grey > 0.5 ? vec3(0.5 + lum(e)) : c.rgb + e, 0.0, 1.0), c.a)); }',
      },
    ],
    reach: (v) => num(v, 'height') + 1,
  },
  {
    id: 'edges',
    name: 'Find edges',
    group: 'Style',
    params: [
      R('width', 'Width', 1, 10, 1, { unit: 'px' }),
      R('amount', 'Strength', 10, 500, 100, { unit: '%' }),
      PICK('look', 'Look', [
        ['dark', 'dark on white'],
        ['light', 'light on black'],
        ['neon', 'neon'],
      ]),
    ],
    passes: () => [
      {
        glsl: `${EDGES} vec4 run(vec2 p){ float a = src(p).a; vec3 e = clamp(sobel(p, p_width) * p_amount / 100.0, 0.0, 1.0); vec3 c = p_look < 0.5 ? 1.0 - e : p_look < 1.5 ? vec3(lum(e)) : pow(e, vec3(0.7)) * (0.4 + 1.2 * un(src(p)).rgb); return pre(vec4(clamp(c, 0.0, 1.0), a)); }`,
      },
    ],
    reach: (v) => num(v, 'width') + 1,
  },
  {
    id: 'ink',
    name: 'Ink drawing',
    group: 'Style',
    params: [R('detail', 'Line width', 0.4, 8, 1.4, { step: 0.1, unit: 'px' }), R('amount', 'Lines', 0, 100, 60), R('fill', 'Black areas', 0, 100, 35), CHECK('keep', 'Over the picture')],
    passes: (v) => [
      { glsl: 'vec4 run(vec2 p){ vec4 c = un(src(p)); return vec4(vec3(lum(c.rgb)), 1.0); }' },
      ...gauss(num(v, 'detail')),
      {
        glsl: 'vec4 run(vec2 p){ vec4 o = un(orig(p)); float a = src(p).r, b = 0.0, w = 0.0; for (int y = -3; y <= 3; y++) for (int x = -3; x <= 3; x++) { float k = exp(-0.5 * float(x * x + y * y) / 3.0); b += src(p + vec2(x, y) * p_detail * 0.8).r * k; w += k; } b /= w; float d = a - b * (0.985 + 0.0 * p_fill) ; float line = smoothstep(-0.05 / (0.2 + p_amount / 60.0), 0.0, d + 0.004); float dark = smoothstep(p_fill / 100.0 - 0.06, p_fill / 100.0 + 0.06, a); float v = line * dark; return pre(vec4(p_keep > 0.5 ? o.rgb * v : vec3(v), o.a)); }',
      },
    ],
    reach: (v) => wide(num(v, 'detail')) + Math.ceil(num(v, 'detail') * 3),
  },
  {
    id: 'oil',
    name: 'Oil painting',
    group: 'Style',
    params: [R('radius', 'Brush', 1, 12, 5, { unit: 'px' }), R('sharp', 'Sharpness', 1, 16, 8)],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec4 total = vec4(0.0); float all = 0.0; int r = int(p_radius); for (int s = 0; s < 8; s++) { float mid = float(s) * 0.785398; vec4 m = vec4(0.0); vec3 q = vec3(0.0); float n = 0.0; for (int y = -12; y <= 12; y++) { if (y < -r || y > r) continue; for (int x = -12; x <= 12; x++) { if (x < -r || x > r) continue; float d = length(vec2(x, y)); if (d > p_radius) continue; float a = abs(mod(atan(float(y), float(x)) - mid + 9.424778, 6.283185) - 3.141593); if (d > 0.0 && a > 0.392699) continue; vec4 c = src(p + vec2(x, y)); m += c; q += c.rgb * c.rgb; n += 1.0; } } m /= n; q = abs(q / n - m.rgb * m.rgb); float w = 1.0 / (1.0 + pow(255.0 * (q.r + q.g + q.b), p_sharp * 0.5)); total += m * w; all += w; } return total / max(all, 1e-9); }',
      },
    ],
    reach: (v) => num(v, 'radius') + 1,
  },
  {
    id: 'cartoon',
    name: 'Cartoon',
    group: 'Style',
    params: [R('smooth', 'Smooth', 1, 20, 6), R('levels', 'Colours', 2, 16, 6), R('lines', 'Lines', 0, 100, 60)],
    passes: () => [
      ...[
        [1, 0],
        [0, 1],
        [1, 0],
        [0, 1],
      ].map(([dx, dy]) => ({
        glsl: 'vec4 run(vec2 p){ vec4 m = src(p), s = m; float all = 1.0; for (int i = 1; i <= 20; i++) { if (float(i) > p_smooth) break; float w = exp(-2.0 * float(i * i) / (p_smooth * p_smooth)); for (int k = -1; k <= 1; k += 2) { vec4 c = src(p + vec2(q_dx, q_dy) * float(i * k)); vec3 d = c.rgb - m.rgb; float x = w * exp(-dot(d, d) / 0.02); s += c * x; all += x; } } return s / all; }',
        own: { dx, dy },
      })),
      {
        glsl: `${EDGES} vec4 run(vec2 p){ vec4 c = un(src(p)); vec3 h = toHsl(c.rgb); float l = h.z * p_levels, f = floor(l); l = (f + smoothstep(0.4, 0.6, l - f)) / p_levels; h.z = l; h.y = min(1.0, h.y * 1.25); float e = smoothstep(0.35, 0.75, lum(sobel(p, 1.0)) * (0.4 + p_lines / 45.0)); return pre(vec4(clamp(fromHsl(h), 0.0, 1.0) * (1.0 - e * step(1.0, p_lines)), c.a)); }`,
      },
    ],
    reach: (v) => num(v, 'smooth') * 2 + 3,
  },
  {
    id: 'crosshatch',
    name: 'Cross-hatching',
    group: 'Style',
    params: [
      R('gap', 'Between lines', 3, 40, 7, { unit: 'px' }),
      R('width', 'Line width', 0.5, 6, 1.1, { step: 0.1, unit: 'px' }),
      COLOUR('ink', 'Ink', '#1c2430'),
      COLOUR('paper', 'Paper', '#fbf7ee'),
    ],
    passes: () => [
      {
        glsl: 'float line(vec2 p, float degrees, float shift){ vec2 q = turn(degrees) * (p + (noise(p * 0.03) - 0.5) * 3.0); float d = abs(mod(q.y + shift, p_gap) - p_gap * 0.5); return smoothstep(p_width * 0.5 + 0.6, p_width * 0.5 - 0.4, d); } vec4 run(vec2 p){ vec4 c = un(src(p)); float l = lum(c.rgb), k = 0.0; if (l < 0.82) k = max(k, line(p, 45.0, 0.0)); if (l < 0.62) k = max(k, line(p, -45.0, 0.0)); if (l < 0.42) k = max(k, line(p, 0.0, 0.0)); if (l < 0.24) k = max(k, line(p, 90.0, 0.0)); if (l < 0.12) k = max(k, line(p, 45.0, p_gap * 0.5)); return pre(vec4(mix(p_paper, p_ink, k), c.a)); }',
      },
    ],
    reach: () => 1,
  },
  {
    id: 'old-photo',
    name: 'Old photograph',
    group: 'Style',
    params: [R('tone', 'Brown tone', 0, 100, 70), R('fade', 'Faded', 0, 100, 30), R('wear', 'Scratches and dust', 0, 100, 25), R('seed', 'Pattern', 0, 999, 1)],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec4 c = un(src(p)); float l = lum(c.rgb); vec3 b = vec3(l * 1.07 + 0.03, l * 0.92 + 0.01, l * 0.72); vec3 o = mix(c.rgb, b, p_tone / 100.0); o = mix(o, o * 0.72 + 0.16, p_fade / 100.0); vec2 q = p / uSize - 0.5; o *= 1.0 - dot(q, q) * 0.55; o += (noise(p * 0.8 + p_seed) - 0.5) * 0.06; float s = noise(vec2(p.x * 0.7 + p_seed * 31.0, p.y * 0.004)); o += step(1.0 - p_wear * 0.0006, s) * 0.35; float d = hash(floor(p / 2.5) + p_seed * 7.0); o = mix(o, vec3(0.9), step(1.0 - p_wear * 0.00001, d)); return pre(vec4(clamp(o, 0.0, 1.0), c.a)); }',
      },
    ],
    reach: () => 0,
  },
  {
    id: 'crt',
    name: 'Old screen',
    group: 'Style',
    also: 'Scan lines',
    params: [R('lines', 'Line height', 2, 20, 4, { unit: 'px' }), R('dark', 'Darkness', 0, 100, 40), R('shift', 'Colour shift', 0, 20, 2, { unit: 'px' }), R('bend', 'Curved glass', 0, 100, 20)],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 d = p / uSize * 2.0 - 1.0; d *= 1.0 + p_bend / 500.0 * d.yx * d.yx; vec2 q = (d * 0.5 + 0.5) * uSize; if (q.x < 0.0 || q.y < 0.0 || q.x > uSize.x || q.y > uSize.y) return vec4(0.0, 0.0, 0.0, 1.0); vec4 c = src(q); c.r = src(q + vec2(p_shift, 0.0)).r; c.b = src(q - vec2(p_shift, 0.0)).b; c.rgb *= 1.0 - p_dark / 100.0 * (0.5 + 0.5 * cos(6.283185 * p.y / p_lines)); return c; }',
      },
    ],
    reach: () => Infinity,
  },
  {
    id: 'solarise',
    name: 'Solarise',
    group: 'Style',
    params: [R('level', 'From', 0, 100, 50, { unit: '%' })],
    passes: () => [{ glsl: 'vec4 run(vec2 p){ vec4 c = un(src(p)); return pre(vec4(mix(c.rgb, 1.0 - c.rgb, step(p_level / 100.0, c.rgb)), c.a)); }' }],
    reach: () => 0,
  },

  /* -- draw -- */
  {
    id: 'clouds',
    name: 'Clouds',
    group: 'Draw',
    params: [
      COLOUR('one', 'Colour', '#2b5d9b'),
      COLOUR('two', 'Colour', '#f4f7fb'),
      R('size', 'Size', 10, 1000, 240, { unit: 'px', curve: true }),
      R('detail', 'Detail', 1, 9, 6),
      R('contrast', 'Contrast', 0, 100, 40),
      R('seed', 'Pattern', 0, 999, 1),
      R('cover', 'Covers', 0, 100, 100, { unit: '%' }),
    ],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ float v = fbm(p / p_size + p_seed * 11.3, p_detail); v = clamp((v - 0.5) * (1.0 + p_contrast / 20.0) + 0.5, 0.0, 1.0); return mix(src(p), vec4(mix(p_one, p_two, v), 1.0), p_cover / 100.0); }',
      },
    ],
    reach: () => 0,
  },
  {
    id: 'pattern',
    name: 'Grid, dots or stripes',
    group: 'Draw',
    params: [
      PICK('form', 'Form', [
        ['grid', 'grid'],
        ['dots', 'dots'],
        ['stripes', 'stripes'],
        ['checks', 'chequered'],
      ]),
      R('gap', 'Spacing', 4, 500, 40, { unit: 'px', curve: true }),
      R('width', 'Thickness', 0.5, 100, 1.5, { step: 0.5, unit: 'px', curve: true }),
      ANGLE('angle', 'Angle', 0),
      COLOUR('colour', 'Colour', '#1f2a37'),
      R('amount', 'Opacity', 0, 100, 60, { unit: '%' }),
    ],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec2 q = turn(p_angle) * p, f = abs(mod(q + p_gap * 0.5, p_gap) - p_gap * 0.5); float k = p_form < 0.5 ? max(smoothstep(p_width * 0.5 + 0.5, p_width * 0.5 - 0.5, f.x), smoothstep(p_width * 0.5 + 0.5, p_width * 0.5 - 0.5, f.y)) : p_form < 1.5 ? smoothstep(p_width + 0.5, p_width - 0.5, length(f)) : p_form < 2.5 ? smoothstep(p_width * 0.5 + 0.5, p_width * 0.5 - 0.5, f.y) : step(0.5, mod(floor(q.x / p_gap) + floor(q.y / p_gap), 2.0)); k *= p_amount / 100.0; vec4 c = src(p); return vec4(p_colour, 1.0) * k + c * (1.0 - k); }',
      },
    ],
    reach: () => 0,
  },
  {
    id: 'flare',
    name: 'Lens flare',
    group: 'Draw',
    params: [
      { id: 'centre', label: 'Light', kind: 'point', value: { x: 0.3, y: 0.25 } },
      R('amount', 'Brightness', 0, 200, 100, { unit: '%' }),
      R('size', 'Size', 10, 300, 100, { unit: '%' }),
      COLOUR('colour', 'Colour', '#ffd9a0'),
    ],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec4 c = src(p); float s = min(uSize.x, uSize.y) * p_size / 100.0; vec2 l = p_centre * uSize, m = uSize * 0.5, d = p - l; float r = length(d) / s; vec3 g = p_colour * (exp(-r * 9.0) * 1.4 + 0.012 / max(r * r + 0.01, 1e-3)) + vec3(1.0) * exp(-r * r * 900.0); float a = atan(d.y, d.x); g += p_colour * pow(abs(cos(a * 3.0)), 60.0) * exp(-r * 5.0) * 0.8; for (int i = 0; i < 6; i++) { float t = 0.5 + float(i) * 0.33; vec2 q = l + (m - l) * t * 1.7; float w = s * (0.03 + 0.035 * hash(vec2(float(i), 3.0))), e = length(p - q) / w; vec3 k = 0.5 + 0.5 * cos(vec3(0.0, 2.1, 4.2) + float(i) * 1.7); g += k * smoothstep(1.0, 0.85, e) * (0.05 + 0.07 * smoothstep(0.6, 1.0, e)); } g *= p_amount / 100.0; g = clamp(g, 0.0, 1.0); return vec4(clamp(c.rgb + g - c.rgb * g, 0.0, 1.0), max(c.a, hmax(g))); }',
      },
    ],
    reach: () => 0,
  },

  /* -- other -- */
  {
    id: 'spread',
    name: 'Widen light or dark',
    group: 'Other',
    also: 'Maximum, minimum, erode, dilate',
    params: [
      PICK('what', 'Widen', [
        ['light', 'light parts'],
        ['dark', 'dark parts'],
      ]),
      R('radius', 'Radius', 1, 50, 2, { unit: 'px' }),
    ],
    passes: () =>
      [
        [1, 0],
        [0, 1],
      ].map(([dx, dy]) => ({
        glsl: 'vec4 run(vec2 p){ vec4 m = src(p); for (int i = 1; i <= 50; i++) { if (float(i) > p_radius) break; vec2 d = vec2(q_dx, q_dy) * float(i); vec4 a = src(p + d), b = src(p - d); m = p_what < 0.5 ? max(m, max(a, b)) : min(m, min(a, b)); } return m; }',
        own: { dx, dy },
      })),
    reach: (v) => num(v, 'radius') + 1,
  },
  {
    id: 'kernel',
    name: 'Your own matrix',
    group: 'Other',
    also: 'Custom convolution',
    params: [
      { id: 'matrix', label: 'Weights (5 × 5)', kind: 'matrix', value: [0, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, -1, 5, -1, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0] },
      R('divide', 'Divide by (0: their sum)', 0, 100, 0),
      R('add', 'Add', -255, 255, 0),
    ],
    passes: () => [
      {
        glsl: 'vec4 run(vec2 p){ vec4 c = un(src(p)); vec3 s = vec3(0.0); float all = 0.0; for (int i = 0; i < 25; i++) { float w = p_matrix[i]; all += w; s += un(src(p + vec2(float(i % 5) - 2.0, float(i / 5) - 2.0))).rgb * w; } float d = p_divide != 0.0 ? p_divide : abs(all) < 1e-6 ? 1.0 : all; return pre(vec4(clamp(s / d + p_add / 255.0, 0.0, 1.0), c.a)); }',
      },
    ],
    reach: () => 3,
  },
  {
    id: 'key',
    name: 'Colour to transparency',
    group: 'Other',
    also: 'Green screen',
    params: [COLOUR('colour', 'Colour', '#00b140'), R('tolerance', 'Tolerance', 0, 100, 25), R('soft', 'Soft edge', 0, 100, 20), CHECK('spill', 'Take its tint out', true)],
    passes: () => [
      {
        glsl: 'vec2 cc(vec3 c){ return vec2(dot(c, vec3(-0.1687, -0.3313, 0.5)), dot(c, vec3(0.5, -0.4187, -0.0813))); } vec4 run(vec2 p){ vec4 c = un(src(p)); float d = distance(cc(c.rgb), cc(p_colour)), t = p_tolerance / 180.0, a = smoothstep(t, t + 0.001 + p_soft / 250.0, d); vec3 o = c.rgb; if (p_spill > 0.5) { if (p_colour.g >= p_colour.r && p_colour.g >= p_colour.b) o.g = min(o.g, max(o.r, o.b) * 0.5 + (o.r + o.b) * 0.25); else if (p_colour.b >= p_colour.r) o.b = min(o.b, max(o.r, o.g) * 0.5 + (o.r + o.g) * 0.25); } return pre(vec4(o, c.a * a)); }',
      },
    ],
    reach: () => 0,
  },
];

export const filterOf = (id: string): Filter | undefined => FILTERS.find((f) => f.id === id);
export { flag };
