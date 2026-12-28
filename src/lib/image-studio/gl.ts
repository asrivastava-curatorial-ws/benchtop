/**
 * Puts the layers together on the graphics card. The same path makes what is on screen and what is
 * saved, at the document's own size, so they are the same. Row 0 is the top row everywhere.
 */
import { ADJUSTMENTS, COMMON } from './adjust';
import { filterOf, gauss, HELPERS, type Pass } from './filters';
import type { Blend, Doc, Effect, FillLayer, Gradient, Layer, LayerFilter, Matrix } from './model';
import { type Curves, gradientTable, type Lut, type Param, type Point, rgb, type Values } from './params';
import { type Bitmap, bitmap, grow, hasBitmap, intersect, isEmpty, type Rect, rect, takeStale, whole } from './pixels';

const MODES: readonly Blend[] = [
  'normal',
  'dissolve',
  'darken',
  'multiply',
  'colour-burn',
  'linear-burn',
  'darker-colour',
  'lighten',
  'screen',
  'colour-dodge',
  'add',
  'lighter-colour',
  'overlay',
  'soft-light',
  'hard-light',
  'vivid-light',
  'linear-light',
  'pin-light',
  'hard-mix',
  'difference',
  'exclusion',
  'subtract',
  'divide',
  'hue',
  'saturation',
  'colour',
  'luminosity',
];

const BLENDING = `
float burn(float b, float s){ return b >= 1.0 ? 1.0 : s <= 0.0 ? 0.0 : 1.0 - min(1.0, (1.0 - b) / s); }
float dodge(float b, float s){ return b <= 0.0 ? 0.0 : s >= 1.0 ? 1.0 : min(1.0, b / (1.0 - s)); }
float hard(float b, float s){ return s <= 0.5 ? 2.0 * b * s : 1.0 - 2.0 * (1.0 - b) * (1.0 - s); }
float soft(float b, float s){ float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b); return s <= 0.5 ? b - (1.0 - 2.0 * s) * b * (1.0 - b) : b + (2.0 * s - 1.0) * (d - b); }
float vivid(float b, float s){ return s <= 0.5 ? burn(b, 2.0 * s) : dodge(b, 2.0 * s - 1.0); }
#define EACH(f) vec3(f(b.r, s.r), f(b.g, s.g), f(b.b, s.b))
vec3 mixed(vec3 b, vec3 s, int m){
  switch (m) {
    case 2: return min(b, s);
    case 3: return b * s;
    case 4: return EACH(burn);
    case 5: return max(b + s - 1.0, 0.0);
    case 6: return lum(s) < lum(b) ? s : b;
    case 7: return max(b, s);
    case 8: return b + s - b * s;
    case 9: return EACH(dodge);
    case 10: return min(b + s, 1.0);
    case 11: return lum(s) > lum(b) ? s : b;
    case 12: return vec3(hard(s.r, b.r), hard(s.g, b.g), hard(s.b, b.b));
    case 13: return EACH(soft);
    case 14: return EACH(hard);
    case 15: return EACH(vivid);
    case 16: return clamp(b + 2.0 * s - 1.0, 0.0, 1.0);
    case 17: return mix(min(b, 2.0 * s), max(b, 2.0 * s - 1.0), step(0.5, s));
    case 18: return step(1.0, b + s);
    case 19: return abs(b - s);
    case 20: return b + s - 2.0 * b * s;
    case 21: return max(b - s, 0.0);
    case 22: return min(b / max(s, 1e-4), 1.0);
    case 23: return setLum(setSat(s, sat(b)), lum(b));
    case 24: return setLum(setSat(b, sat(s)), lum(b));
    case 25: return setLum(s, lum(b));
    case 26: return setLum(b, lum(s));
    default: return s;
  }
}
// b below, s above, both premultiplied (W3C compositing: the blend counts where both are).
vec4 over(vec4 b, vec4 s, int m){
  if (m <= 1) return s + b * (1.0 - s.a);
  vec3 cb = b.a > 0.0 ? clamp(b.rgb / b.a, 0.0, 1.0) : vec3(0.0), cs = s.a > 0.0 ? clamp(s.rgb / s.a, 0.0, 1.0) : vec3(0.0);
  return vec4(s.rgb * (1.0 - b.a) + b.rgb * (1.0 - s.a) + mixed(cb, cs, m) * s.a * b.a, s.a + b.a - s.a * b.a);
}
`;

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler3D;
`;
/** A rectangle of the target, in its pixels. */
const FULL = `${HEAD}
uniform vec4 uRect; uniform vec2 uTarget;
void main(){ vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)); gl_Position = vec4((uRect.xy + c * uRect.zw) / uTarget * 2.0 - 1.0, 0.0, 1.0); }`;
/** A picture put in place by a matrix, with perspective. */
const PLACED = `${HEAD}
uniform mat3 uMatrix; uniform vec2 uFrom; uniform vec2 uTarget; out vec2 vUv;
void main(){ vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)); vUv = c; vec3 p = uMatrix * vec3(c * uFrom, 1.0); gl_Position = vec4(2.0 * p.x / uTarget.x - p.z, 2.0 * p.y / uTarget.y - p.z, 0.0, p.z); }`;

interface Tex {
  tex: WebGLTexture;
  width: number;
  height: number;
}
interface Target extends Tex {
  fbo: WebGLFramebuffer;
}
interface Program {
  id: WebGLProgram;
  at: Map<string, WebGLUniformLocation | null>;
}

type Uniform = number | readonly number[] | Tex | null;

/** The size and place of a layer's picture, as its own bitmap; text and shapes are drawn into one first. */
export type Drawn = (layer: Layer) => { bitmap: Bitmap; matrix: Matrix | null; x: number; y: number } | null;

export class Compositor {
  readonly gl: WebGL2RenderingContext;
  private readonly programs = new Map<string, Program>();
  private readonly textures = new Map<string, Tex & { channels: number; mips: boolean }>();
  private readonly tables = new WeakMap<object, Map<string, Tex>>();
  private pool: Target[] = [];
  private readonly fine: boolean;
  private readonly wide: boolean;
  private width = 0;
  private height = 0;
  /** What is shown: the whole picture, 8 bits a channel. */
  private shown: Target | null = null;
  private shownMips = false;
  readonly maxSize: number;
  private readonly temps: Tex[] = [];

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('This tool needs WebGL 2, which this computer or browser does not offer.');
    this.gl = gl;
    this.fine = !!gl.getExtension('EXT_color_buffer_float');
    this.wide = this.fine;
    gl.getExtension('OES_texture_float_linear');
    this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) as number, 16_384);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.DITHER);
  }

  /** After the graphics card lost everything: it is all sent again. */
  forget(): void {
    this.programs.clear();
    this.textures.clear();
    this.pool = [];
    this.shown = null;
  }
  dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.forget();
  }

  /* ------------------------------------------------------------------- programs -- */

  private program(vertex: string, fragment: string): Program {
    const key = `${vertex === PLACED ? 'p' : 'f'}${fragment}`;
    const known = this.programs.get(key);
    if (known) return known;
    const { gl } = this;
    const make = (kind: number, source: string) => {
      const s = gl.createShader(kind);
      if (!s) throw new Error('The graphics card is not available.');
      gl.shaderSource(s, source);
      gl.compileShader(s);
      return s;
    };
    const id = gl.createProgram();
    const v = make(gl.VERTEX_SHADER, vertex);
    const f = make(gl.FRAGMENT_SHADER, fragment);
    gl.attachShader(id, v);
    gl.attachShader(id, f);
    gl.linkProgram(id);
    if (!gl.getProgramParameter(id, gl.LINK_STATUS) && !gl.isContextLost())
      throw new Error(`The graphics card refused a filter: ${gl.getShaderInfoLog(f) || gl.getProgramInfoLog(id) || 'no reason given'}`);
    gl.deleteShader(v);
    gl.deleteShader(f);
    const made: Program = { id, at: new Map() };
    this.programs.set(key, made);
    return made;
  }
  private set(p: Program, values: Record<string, Uniform>): void {
    const { gl } = this;
    let unit = 0;
    for (const [name, value] of Object.entries(values)) {
      let at = p.at.get(name);
      if (at === undefined) {
        at = gl.getUniformLocation(p.id, name);
        p.at.set(name, at);
      }
      if (value === null) continue;
      if (typeof value === 'object' && 'tex' in value) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(name === 'uLut' ? gl.TEXTURE_3D : gl.TEXTURE_2D, value.tex);
        if (at) gl.uniform1i(at, unit);
        unit++;
      } else if (!at) continue;
      else if (typeof value === 'number') {
        if (/^(uMode|uHas|uNearest|uInt)/.test(name)) gl.uniform1i(at, value);
        else gl.uniform1f(at, value);
      } else if (name === 'uMatrix' || name === 'uBack2') gl.uniformMatrix3fv(at, true, value as number[]);
      else if (value.length === 2) gl.uniform2fv(at, value as number[]);
      else if (value.length === 3) gl.uniform3fv(at, value as number[]);
      else if (value.length === 4) gl.uniform4fv(at, value as number[]);
      else gl.uniform1fv(at, value as number[]);
    }
  }

  /* ------------------------------------------------------------------- textures -- */

  private texture(format: number, width: number, height: number, linear: boolean): WebGLTexture {
    const { gl } = this;
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    const how = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, how);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, how);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  /** A bitmap on the card, brought up to date. */
  private upload(b: Bitmap, mips: boolean): Tex {
    const { gl } = this;
    let t = this.textures.get(b.id);
    let r = takeStale(b.id);
    if (!t || t.width !== b.width || t.height !== b.height || (mips && !t.mips)) {
      if (t) gl.deleteTexture(t.tex);
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      const levels = mips ? Math.floor(Math.log2(Math.max(b.width, b.height))) + 1 : 1;
      gl.texStorage2D(gl.TEXTURE_2D, levels, b.channels === 4 ? gl.RGBA8 : gl.R8, b.width, b.height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      t = { tex, width: b.width, height: b.height, channels: b.channels, mips };
      this.textures.set(b.id, t);
      r = rect(0, 0, b.width, b.height);
    }
    if (r) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      if (b.channels === 1) {
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, b.width);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, r.x, r.y, r.w, r.h, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(b.data.buffer, b.data.byteOffset + r.y * b.width + r.x));
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      } else {
        // Multiplied by the opacity, so that edges stay clean when pictures are scaled. In strips, to need little memory.
        const lines = Math.max(1, Math.floor(4_000_000 / (r.w * 4)));
        const out = new Uint8Array(Math.min(lines, r.h) * r.w * 4);
        for (let y = 0; y < r.h; y += lines) {
          const n = Math.min(lines, r.h - y);
          let o = 0;
          for (let row = 0; row < n; row++) {
            let i = ((r.y + y + row) * b.width + r.x) * 4;
            for (let x = 0; x < r.w; x++, i += 4, o += 4) {
              const a = b.data[i + 3];
              if (a === 255) {
                out[o] = b.data[i];
                out[o + 1] = b.data[i + 1];
                out[o + 2] = b.data[i + 2];
              } else {
                out[o] = (b.data[i] * a + 127) / 255;
                out[o + 1] = (b.data[i + 1] * a + 127) / 255;
                out[o + 2] = (b.data[i + 2] * a + 127) / 255;
              }
              out[o + 3] = a;
            }
          }
          gl.texSubImage2D(gl.TEXTURE_2D, 0, r.x, r.y + y, r.w, n, gl.RGBA, gl.UNSIGNED_BYTE, out.subarray(0, n * r.w * 4));
        }
      }
      if (t.mips) gl.generateMipmap(gl.TEXTURE_2D);
    }
    return t;
  }

  /** Small tables: curves, gradients, colour cubes. Kept with the values they were made from. */
  private table(owner: object, name: string, make: () => Float32Array | Lut): Tex {
    let own = this.tables.get(owner);
    if (!own) {
      own = new Map();
      this.tables.set(owner, own);
    }
    const known = own.get(name);
    if (known && this.gl.isTexture(known.tex)) return known;
    const { gl } = this;
    const data = make();
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    if (data instanceof Float32Array) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, data.length / 4, 1, 0, gl.RGBA, gl.FLOAT, data);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    } else {
      const n = data.size;
      const four = new Float32Array(n ** 3 * 4);
      for (let i = 0; i < n ** 3; i++) for (let c = 0; c < 3; c++) four[i * 4 + c] = data.data[i * 3 + c];
      gl.bindTexture(gl.TEXTURE_3D, tex);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, n, n, n, 0, gl.RGBA, gl.FLOAT, four);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, k, gl.LINEAR);
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE);
    }
    const made: Tex = { tex, width: data instanceof Float32Array ? 256 : data.size, height: 1 };
    own.set(name, made);
    return made;
  }

  private target(format: number, width = this.width, height = this.height, linear = true): Target {
    const { gl } = this;
    const tex = this.texture(format, width, height, linear);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, width, height };
  }
  /** A work surface of the document's size, not cleared. */
  private take(): Target {
    return this.pool.pop() ?? this.target(this.fine ? this.gl.RGBA16F : this.gl.RGBA8);
  }
  private give(t: Target): void {
    if (t.width === this.width && t.height === this.height) this.pool.push(t);
    else this.drop(t);
  }
  private drop(t: Target): void {
    this.gl.deleteTexture(t.tex);
    this.gl.deleteFramebuffer(t.fbo);
  }
  private size(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    for (const t of this.pool) this.drop(t);
    this.pool = [];
    if (this.shown) this.drop(this.shown);
    this.shown = null;
    this.width = width;
    this.height = height;
  }

  /* -------------------------------------------------------------------- drawing -- */

  private onto(t: Target | null, r: Rect): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t?.fbo ?? null);
    gl.viewport(0, 0, t?.width ?? this.canvas.width, t?.height ?? this.canvas.height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(r.x, r.y, r.w, r.h);
  }
  private clear(t: Target, r: Rect): void {
    this.onto(t, r);
    this.gl.clearColor(0, 0, 0, 0);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);
  }
  /** Runs a fragment shader over a part of a target. */
  private run(fragment: string, t: Target, r: Rect, values: Record<string, Uniform>): void {
    if (isEmpty(r)) return;
    const { gl } = this;
    const p = this.program(FULL, fragment);
    this.onto(t, r);
    gl.useProgram(p.id);
    this.set(p, { uRect: [r.x, r.y, r.w, r.h], uTarget: [t.width, t.height], ...values });
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  private copy(from: Target, to: Target, r: Rect): void {
    if (isEmpty(r)) return;
    const { gl } = this;
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.fbo);
    gl.blitFramebuffer(r.x, r.y, r.x + r.w, r.y + r.h, r.x, r.y, r.x + r.w, r.y + r.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }

  /** Draws a layer's own picture onto a clean surface. */
  private place(t: Target, b: Bitmap, matrix: Matrix | null, x: number, y: number, r: Rect): void {
    const { gl } = this;
    if (!matrix) {
      const part = intersect(r, rect(x, y, b.width, b.height));
      if (isEmpty(part)) return;
      this.run(`${HEAD}uniform sampler2D uTex; uniform vec2 uAt; out vec4 o; void main(){ o = texelFetch(uTex, ivec2(gl_FragCoord.xy) - ivec2(uAt), 0); }`, t, part, {
        uTex: this.upload(b, false),
        uAt: [x, y],
      });
      return;
    }
    const p = this.program(
      PLACED,
      `${HEAD}uniform sampler2D uTex; uniform vec2 uFrom; in vec2 vUv; out vec4 o;
      vec4 at(vec2 uv){
        // Sharp when enlarged, evened out when made smaller, and a soft edge of one pixel.
        vec2 q = vUv * uFrom; vec2 wx = dFdx(q), wy = dFdy(q); float shrink = max(length(wx), length(wy));
        vec4 c;
        if (shrink > 1.05) c = textureGrad(uTex, uv, dFdx(uv) * 0.75, dFdy(uv) * 0.75);
        else {
          vec2 s = q - 0.5, t1 = floor(s) + 0.5, f = q - t1;
          vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
          vec2 w12 = w1 + w2, o12 = w2 / w12, a = (t1 - 1.0) / uFrom, b = (t1 + o12) / uFrom, d = (t1 + 2.0) / uFrom;
          #define T(u, v) textureLod(uTex, vec2(u, v), 0.0)
          c = T(a.x, a.y) * w0.x * w0.y + T(b.x, a.y) * w12.x * w0.y + T(d.x, a.y) * w3.x * w0.y + T(a.x, b.y) * w0.x * w12.y + T(b.x, b.y) * w12.x * w12.y + T(d.x, b.y) * w3.x * w12.y + T(a.x, d.y) * w0.x * w3.y + T(b.x, d.y) * w12.x * w3.y + T(d.x, d.y) * w3.x * w3.y;
          c.a = clamp(c.a, 0.0, 1.0); c.rgb = clamp(c.rgb, 0.0, c.a);
        }
        vec2 e = min(q, uFrom - q) / max(vec2(length(vec2(wx.x, wy.x)), length(vec2(wx.y, wy.y))), vec2(1e-4));
        return c * clamp(min(e.x, e.y) + 0.5, 0.0, 1.0);
      }
      void main(){ o = at(vUv); }`,
    );
    this.onto(t, r);
    gl.useProgram(p.id);
    // A little larger than the picture, for the soft edge.
    this.set(p, { uTex: this.upload(b, true), uMatrix: matrix, uFrom: [b.width, b.height], uTarget: [t.width, t.height] });
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private static values(params: readonly Param[], v: Values): Record<string, Uniform> {
    const out: Record<string, Uniform> = {};
    for (const p of params) {
      const x = v[p.id] ?? p.value;
      const name = `p_${p.id}`;
      if (p.kind === 'range' || p.kind === 'angle') out[name] = Number(x);
      else if (p.kind === 'check') out[name] = x ? 1 : 0;
      else if (p.kind === 'colour') out[name] = rgb(String(x));
      else if (p.kind === 'point') out[name] = [(x as Point).x, (x as Point).y];
      else if (p.kind === 'select')
        out[name] = Math.max(
          0,
          p.options.findIndex((o) => o[0] === x),
        );
      else if (p.kind === 'matrix') out[name] = x as number[];
    }
    return out;
  }
  private static declare(params: readonly Param[]): string {
    return params
      .map((p) =>
        p.kind === 'colour'
          ? `uniform vec3 p_${p.id};`
          : p.kind === 'point'
            ? `uniform vec2 p_${p.id};`
            : p.kind === 'matrix'
              ? `uniform float p_${p.id}[25];`
              : p.kind === 'curves' || p.kind === 'levels' || p.kind === 'gradient' || p.kind === 'lut'
                ? ''
                : `uniform float p_${p.id};`,
      )
      .join('');
  }

  /**
   * An adjustment or filter over what `from` holds: gives a surface with the result, which the
   * caller gives back. `r` is where the result is wanted; what it needs around that has to be there.
   */
  private effect(id: string, v: Values, from: Target, r: Rect): Target {
    const adjustment = ADJUSTMENTS.find((a) => a.id === id);
    if (adjustment) {
      const out = this.take();
      const lut = adjustment.lut?.(v) ?? null;
      if (adjustment.lut && !lut) {
        this.copy(from, out, r);
        return out;
      }
      this.run(
        `${HEAD}uniform sampler2D uSrc; uniform sampler2D uTable; uniform sampler3D uLut; uniform float uLutSize; ${Compositor.declare(adjustment.params)} out vec4 o;
        ${COMMON}
        vec4 table(float x){ return textureLod(uTable, vec2((clamp(x, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5), 0.0); }
        vec3 lut(vec3 c){ return textureLod(uLut, (clamp(c, 0.0, 1.0) * (uLutSize - 1.0) + 0.5) / uLutSize, 0.0).rgb; }
        ${adjustment.glsl}
        void main(){ vec4 c = texelFetch(uSrc, ivec2(gl_FragCoord.xy), 0); o = c.a > 0.0 ? vec4(clamp(run(clamp(c.rgb / c.a, 0.0, 1.0)), 0.0, 1.0) * c.a, c.a) : vec4(0.0); }`,
        out,
        r,
        {
          ...Compositor.values(adjustment.params, v),
          uSrc: from,
          ...(adjustment.table
            ? { uTable: this.table(Object.values(v).find((x): x is Curves => !!x && typeof x === 'object') ?? v, id, () => (adjustment.table as (v: Values) => Float32Array)(v)) }
            : {}),
          ...(lut ? { uLut: this.table(lut, 'lut', () => lut), uLutSize: lut.size } : {}),
        },
      );
      return out;
    }
    const filter = filterOf(id);
    const passes = filter?.passes(v) ?? [];
    if (!filter || !passes.length) {
      const out = this.take();
      this.copy(from, out, r);
      return out;
    }
    const uniforms = Compositor.values(filter.params, v);
    return this.passes(passes, filter.params, uniforms, from, r, filter.reach(v));
  }

  private passes(passes: readonly Pass[], params: readonly Param[], uniforms: Record<string, Uniform>, from: Target, r: Rect, reach: number): Target {
    const all = rect(0, 0, this.width, this.height);
    const wide = Number.isFinite(reach) ? intersect(whole(grow(r, reach)), all) : all;
    let now: Target = from;
    for (const [n, pass] of passes.entries()) {
      const last = n === passes.length - 1;
      const scale = last ? 1 : (pass.scale ?? 1);
      const width = Math.max(1, Math.ceil(this.width * scale));
      const height = Math.max(1, Math.ceil(this.height * scale));
      const out = scale === 1 ? this.take() : this.target(this.fine ? this.gl.RGBA16F : this.gl.RGBA8, width, height);
      const part = last ? r : intersect(whole({ x: wide.x * scale - 1, y: wide.y * scale - 1, w: wide.w * scale + 2, h: wide.h * scale + 2 }), rect(0, 0, width, height));
      this.run(
        `${HEAD}uniform sampler2D uSrc; uniform sampler2D uOrig; uniform vec2 uSize; uniform float uScale; ${Compositor.declare(params)}${Object.keys(pass.own ?? {})
          .map((k) => `uniform float q_${k};`)
          .join('')} out vec4 o;
        vec4 src(vec2 p){ return textureLod(uSrc, p / uSize, 0.0); }
        vec4 orig(vec2 p){ return textureLod(uOrig, p / uSize, 0.0); }
        ${COMMON}${HELPERS}${pass.glsl}
        void main(){ o = run(gl_FragCoord.xy / uScale); }`,
        out,
        part,
        { ...uniforms, ...Object.fromEntries(Object.entries(pass.own ?? {}).map(([k, x]) => [`q_${k}`, x])), uSrc: now, uOrig: from, uSize: [this.width, this.height], uScale: scale },
      );
      if (now !== from) this.give(now);
      now = out;
    }
    return now;
  }

  /** How far changes spread through the layers' filters and effects. */
  private static reach(layers: readonly Layer[]): number {
    let n = 0;
    const one = (id: string, v: Values) => filterOf(id)?.reach(v) ?? 0;
    for (const l of layers) {
      if (!l.visible) continue;
      if (l.kind === 'adjust') n += one(l.effect, l.values);
      for (const f of l.filters) if (f.on) n += one(f.effect, f.values);
      let most = 0;
      for (const e of l.effects) if (e.on) most = Math.max(most, effectReach(e));
      n += most;
      if (l.kind === 'group') n += Compositor.reach(l.layers);
    }
    return n;
  }

  private filterMask(id: string | null): Record<string, Uniform> {
    return id && hasBitmap(id) ? { uMask: this.upload(bitmap(id), false), uHasMask: 1, uMaskAt: [0, 0] } : { uMask: this.white(), uHasMask: 0, uMaskAt: [0, 0] };
  }
  private blank: Tex | null = null;
  private white(): Tex {
    if (this.blank && this.gl.isTexture(this.blank.tex)) return this.blank;
    const { gl } = this;
    const tex = this.texture(gl.RGBA8, 1, 1, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    this.blank = { tex, width: 1, height: 1 };
    return this.blank;
  }

  /** Lets an effect's result take the place of what was there, as far as mask and opacity say. */
  private applyEffect(onto: Target, result: Target, r: Rect, blend: Blend, opacity: number, mask: Record<string, Uniform>, keepAlpha: boolean): void {
    const out = this.take();
    this.run(
      `${HEAD}uniform sampler2D uBack; uniform sampler2D uNew; uniform sampler2D uMask; uniform int uHasMask; uniform int uHasKeep; uniform vec2 uMaskAt; uniform float uOpacity; uniform int uMode; out vec4 o;
      ${COMMON}${BLENDING}
      void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec4 b = texelFetch(uBack, p, 0), n = texelFetch(uNew, p, 0); float k = uOpacity;
        if (uHasMask == 1) { ivec2 q = p - ivec2(uMaskAt), z = textureSize(uMask, 0); k *= q.x < 0 || q.y < 0 || q.x >= z.x || q.y >= z.y ? 0.0 : texelFetch(uMask, q, 0).r; }
        if (uMode > 1) { vec3 cb = b.a > 0.0 ? b.rgb / b.a : vec3(0.0), cs = n.a > 0.0 ? n.rgb / n.a : vec3(0.0); n.rgb = mixed(clamp(cb, 0.0, 1.0), clamp(cs, 0.0, 1.0), uMode) * n.a; }
        if (uHasKeep == 1 && n.a > 0.0) n *= b.a / n.a;
        o = mix(b, n, k); }`,
      out,
      r,
      { uBack: onto, uNew: result, ...mask, uHasKeep: keepAlpha ? 1 : 0, uOpacity: opacity, uMode: MODES.indexOf(blend) },
    );
    this.copy(out, onto, r);
    this.give(out);
  }

  /** One finished surface over another. `atop`: only where the lower one is. */
  private lay(onto: Target, layer: Target, r: Rect, blend: Blend, opacity: number, mask: Record<string, Uniform>, atop: boolean): void {
    const { gl } = this;
    const shader = (
      direct: boolean,
    ) => `${HEAD}uniform sampler2D uBack; uniform sampler2D uTex; uniform sampler2D uMask; uniform int uHasMask; uniform vec2 uMaskAt; uniform int uHasAtop; uniform float uOpacity; uniform int uMode; out vec4 o;
      ${COMMON}${BLENDING}
      float hash(ivec2 p){ uvec2 q = uvec2(p) * uvec2(1597334673U, 3812015801U); uint n = (q.x ^ q.y) * 1597334673U; n ^= n >> 15; n *= 2246822519U; n ^= n >> 13; return float(n) / 4294967296.0; }
      void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec4 s = texelFetch(uTex, p, 0) * uOpacity;
        if (uHasMask == 1) { ivec2 q = p - ivec2(uMaskAt), z = textureSize(uMask, 0); s *= q.x < 0 || q.y < 0 || q.x >= z.x || q.y >= z.y ? 0.0 : texelFetch(uMask, q, 0).r; }
        ${
          direct
            ? 'o = s;'
            : `if (uMode == 1) s = s.a > hash(p) ? vec4(s.rgb / s.a, 1.0) : vec4(0.0);
        vec4 b = texelFetch(uBack, p, 0);
        if (uHasAtop == 1) { vec4 u = b.a > 0.0 ? vec4(b.rgb / b.a, 1.0) : vec4(0.0); o = over(u, s, uMode) * b.a; o.a = b.a; } else o = over(b, s, uMode);`
        } }`;
    if (blend === 'normal' && !atop) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.run(shader(true), onto, r, { uTex: layer, ...mask, uOpacity: opacity });
      gl.disable(gl.BLEND);
      return;
    }
    const out = this.take();
    this.run(shader(false), out, r, { uBack: onto, uTex: layer, ...mask, uHasAtop: atop ? 1 : 0, uOpacity: opacity, uMode: Math.max(0, MODES.indexOf(blend)) });
    this.copy(out, onto, r);
    this.give(out);
  }

  private maskOf(l: Layer): Record<string, Uniform> {
    if (!l.mask?.on || !hasBitmap(l.mask.bitmap)) return this.filterMask(null);
    return { uMask: this.upload(bitmap(l.mask.bitmap), false), uHasMask: 1, uMaskAt: [0, 0] };
  }

  /** The layer by itself (its filters done, its mask not), on a surface the caller gives back. */
  private alone(l: Layer, draw: Drawn, r: Rect): Target | null {
    const t = this.take();
    this.clear(t, r);
    if (l.kind === 'group') this.stack(t, l.layers, draw, r);
    else if (l.kind === 'fill') this.fill(t, l, r);
    else {
      const d = draw(l);
      if (!d) {
        this.give(t);
        return null;
      }
      this.place(t, d.bitmap, d.matrix, d.x, d.y, r);
    }
    for (const f of l.filters) this.ownFilter(t, f, r);
    return t;
  }
  private ownFilter(t: Target, f: LayerFilter, r: Rect): void {
    if (!f.on) return;
    const made = this.effect(f.effect, f.values, t, r);
    this.applyEffect(t, made, r, 'normal', 1, this.filterMask(f.mask), false);
    this.give(made);
  }
  private fill(t: Target, l: FillLayer, r: Rect): void {
    if (!l.gradient) {
      const [a, b, c] = rgb(l.colour);
      this.onto(t, r);
      this.gl.clearColor(a, b, c, 1);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      return;
    }
    this.gradient(t, l.gradient, l.angle, l.scale, r, rect(0, 0, this.width, this.height));
  }
  private gradient(t: Target, g: Gradient, angle: number, scale: number, r: Rect, box: Rect): void {
    this.run(
      `${HEAD}uniform sampler2D uTable; uniform vec4 uBox; uniform float uAngle; uniform float uScaleBy; uniform int uIntKind; out vec4 o;
      void main(){ vec2 p = (gl_FragCoord.xy - uBox.xy) / uBox.zw - 0.5; float a = radians(uAngle); vec2 d = vec2(cos(a), -sin(a)); vec2 q = p * uBox.zw; float len = abs(d.x) * uBox.z + abs(d.y) * uBox.w, t; vec2 k = vec2(dot(q, d), dot(q, vec2(-d.y, d.x))) / (len * 0.5 * uScaleBy);
        if (uIntKind == 0) t = k.x * 0.5 + 0.5; else if (uIntKind == 1) t = length(k); else if (uIntKind == 2) t = fract(atan(k.y, k.x) / 6.283185 + 1.0); else if (uIntKind == 3) t = abs(k.x); else t = abs(k.x) + abs(k.y);
        vec4 c = textureLod(uTable, vec2((clamp(t, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5), 0.0); o = vec4(c.rgb * c.a, c.a); }`,
      t,
      r,
      {
        uTable: this.table(g, 'gradient', () => gradientTable(g.stops)),
        uBox: [box.x, box.y, box.w, box.h],
        uAngle: angle,
        uScaleBy: scale / 100,
        uIntKind: ['linear', 'radial', 'angle', 'reflected', 'diamond'].indexOf(g.kind),
      },
    );
  }

  /** Puts a list of layers together on a surface, bottom first. */
  private stack(onto: Target, layers: readonly Layer[], draw: Drawn, r: Rect): void {
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      // Layers clipped to this one follow it.
      let end = i + 1;
      while (end < layers.length && layers[end].clip) end++;
      const clipped = layers.slice(i + 1, end).filter((c) => c.visible && c.opacity > 0);
      i = end - 1;
      if (!l.visible || l.opacity <= 0) continue;
      if (l.kind === 'adjust') {
        const made = this.effect(l.effect, l.values, onto, r);
        this.applyEffect(onto, made, r, l.blend, l.opacity, this.maskOf(l), false);
        this.give(made);
        continue;
      }
      if (l.kind === 'group' && l.blend === 'pass' && !clipped.length && !l.effects.some((e) => e.on) && !l.filters.some((f) => f.on)) {
        const plain = l.opacity >= 1 && !l.mask?.on;
        if (plain) {
          this.stack(onto, l.layers, draw, r);
          continue;
        }
        const before = this.take();
        this.copy(onto, before, r);
        this.stack(onto, l.layers, draw, r);
        // The new state counts as far as the group does.
        const after = this.take();
        this.copy(onto, after, r);
        this.copy(before, onto, r);
        this.applyEffect(onto, after, r, 'normal', l.opacity, this.maskOf(l), false);
        this.give(before);
        this.give(after);
        continue;
      }
      const own = this.alone(l, draw, r);
      if (!own) continue;
      const blend = l.blend === 'pass' ? 'normal' : l.blend;
      const mask = this.maskOf(l);
      const effects = l.effects.filter((e) => e.on);
      if (!effects.length && !clipped.length) {
        this.lay(onto, own, r, blend, l.opacity, mask, false);
        this.give(own);
        continue;
      }
      // Its shape with the mask in it, for effects and clipped layers.
      const shape = this.take();
      this.clear(shape, r);
      this.lay(shape, own, r, 'normal', 1, mask, false);
      this.give(own);
      const top = this.take();
      this.copy(shape, top, r);
      for (const c of clipped) {
        if (c.kind === 'adjust') {
          const made = this.effect(c.effect, c.values, top, r);
          this.applyEffect(top, made, r, c.blend, c.opacity, this.maskOf(c), true);
          this.give(made);
          continue;
        }
        const over = this.alone(c, draw, r);
        if (!over) continue;
        this.lay(top, over, r, c.blend === 'pass' ? 'normal' : c.blend, c.opacity, this.maskOf(c), true);
        this.give(over);
      }
      if (effects.length) this.withEffects(onto, shape, top, effects, r, blend, l.opacity);
      else this.lay(onto, top, r, blend, l.opacity, this.filterMask(null), false);
      this.give(shape);
      this.give(top);
    }
  }

  /** Signed distance to a shape's edge: red outside, green inside, in pixels (up to `most`). */
  private distance(shape: Target, r: Rect, most: number): Target {
    const { gl } = this;
    const out = this.take();
    if (!this.wide) {
      // Without wide numbers: a coarser search in rings.
      this.run(
        `${HEAD}uniform sampler2D uTex; uniform float uMost; uniform vec2 uSize; out vec4 o; float a(vec2 p){ return textureLod(uTex, p / uSize, 0.0).a; }
        void main(){ vec2 p = gl_FragCoord.xy; float own = a(p), d = uMost; for (int k = 1; k <= 48; k++) { float s = uMost * float(k) / 48.0; for (int j = 0; j < 24; j++) { float t = float(j) * 0.2618 + float(k) * 0.13; if ((a(p + vec2(cos(t), sin(t)) * s) > 0.5) != (own > 0.5)) { d = min(d, s); } } if (d < uMost) break; } o = own > 0.5 ? vec4(0.0, d, 0.0, 1.0) : vec4(d, 0.0, 0.0, 1.0); }`,
        out,
        r,
        { uTex: shape, uMost: most, uSize: [this.width, this.height] },
      );
      return out;
    }
    let a = this.target(gl.RGBA32F, this.width, this.height, false);
    let b = this.target(gl.RGBA32F, this.width, this.height, false);
    // Seeds: the nearest pixel of the shape (xy) and of what is outside it (zw).
    this.run(
      `${HEAD}uniform sampler2D uTex; out vec4 o; void main(){ ivec2 p = ivec2(gl_FragCoord.xy); float k = texelFetch(uTex, p, 0).a; vec2 c = gl_FragCoord.xy, none = vec2(-99999.0); o = vec4(k >= 0.5 ? c : none, k < 0.5 ? c : none); }`,
      a,
      r,
      { uTex: shape },
    );
    for (let step = 2 ** Math.ceil(Math.log2(Math.max(2, most))); step >= 1; step /= 2) {
      this.run(
        `${HEAD}uniform sampler2D uTex; uniform float uStep; uniform vec4 uIn; out vec4 o;
        void main(){ vec2 c = gl_FragCoord.xy; vec4 best = vec4(-99999.0); vec2 least = vec2(1e20); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 q = c + vec2(x, y) * uStep; if (q.x < uIn.x || q.y < uIn.y || q.x > uIn.z || q.y > uIn.w) continue; vec4 s = texelFetch(uTex, ivec2(q), 0); vec2 e = s.xy - c, f = s.zw - c; float d = dot(e, e), g = dot(f, f); if (d < least.x) { least.x = d; best.xy = s.xy; } if (g < least.y) { least.y = g; best.zw = s.zw; } } o = best; }`,
        b,
        r,
        { uTex: a, uStep: step, uIn: [r.x, r.y, r.x + r.w, r.y + r.h] },
      );
      [a, b] = [b, a];
    }
    // The opacity of the edge pixel gives the last half pixel.
    this.run(
      `${HEAD}uniform sampler2D uTex; uniform sampler2D uShape; uniform float uMost; out vec4 o;
      void main(){ ivec2 p = ivec2(gl_FragCoord.xy); vec4 s = texelFetch(uTex, p, 0); float own = texelFetch(uShape, p, 0).a; float a = s.x < 0.0 ? uMost * 2.0 : distance(s.xy, gl_FragCoord.xy) + 0.5 - texelFetch(uShape, ivec2(s.xy), 0).a, b = s.z < 0.0 ? uMost * 2.0 : distance(s.zw, gl_FragCoord.xy) - 0.5 + texelFetch(uShape, ivec2(s.zw), 0).a; o = own >= 0.5 ? vec4(0.0, max(0.0, b), 0.0, 1.0) : vec4(max(0.0, a), 0.0, 0.0, 1.0); }`,
      out,
      r,
      { uTex: a, uShape: shape, uMost: most },
    );
    this.drop(a);
    this.drop(b);
    return out;
  }

  private withEffects(onto: Target, shape: Target, top: Target, effects: readonly Effect[], r: Rect, blend: Blend, opacity: number): void {
    const none = this.filterMask(null);
    const needs = effects.some((e) => e.kind === 'stroke' || e.kind === 'bevel' || ('spread' in e && e.spread > 0));
    const most = Math.max(...effects.map(effectReach)) + 2;
    const distance = needs ? this.distance(shape, r, most) : null;
    /** Runs one shader and lays its colour over a surface. */
    const paint = (surface: Target, body: string, values: Record<string, Uniform>, mode: Blend, amount: number, atop: boolean) => {
      const t = this.take();
      this.run(
        `${HEAD}uniform sampler2D uShape; uniform sampler2D uTop; uniform sampler2D uSoft; uniform sampler2D uDistance; uniform vec3 uColour; uniform float uA; uniform float uB; uniform float uC; uniform vec2 uShift; out vec4 o; void main(){ ivec2 p = ivec2(gl_FragCoord.xy); float a = texelFetch(uShape, p, 0).a; ${body} }`,
        t,
        r,
        { uShape: shape, uTop: top, uDistance: distance, ...values },
      );
      this.lay(surface, t, r, mode, amount, none, atop);
      this.give(t);
    };
    /** The shape made larger by the spread and then soft, as a surface. */
    const soft = (size: number, spread: number, inverted: boolean): Target => {
      const t = this.take();
      const wide = (size * spread) / 100;
      const around = intersect(whole(grow(r, 0)), rect(0, 0, this.width, this.height));
      this.run(
        `${HEAD}uniform sampler2D uShape; uniform sampler2D uDistance; uniform float uA; uniform int uHasD; uniform int uHasTurn; out vec4 o; void main(){ ivec2 p = ivec2(gl_FragCoord.xy); float a = texelFetch(uShape, p, 0).a; if (uHasTurn == 1) a = 1.0 - a; if (uHasD == 1) { vec2 d = texelFetch(uDistance, p, 0).rg; a = max(a, clamp(uA + 0.5 - (uHasTurn == 1 ? d.g : d.r), 0.0, 1.0)); } o = vec4(a); }`,
        t,
        around,
        { uShape: shape, uDistance: distance, uHasD: distance && wide > 0 ? 1 : 0, uA: wide, uHasTurn: inverted ? 1 : 0 },
      );
      const sigma = (size - wide) / 2.4;
      if (sigma < 0.2) return t;
      const blurred = this.passes(gauss(sigma), [], {}, t, r, sigma * 3 + 2);
      this.give(t);
      return blurred;
    };
    const shift = (angle: number, far: number): readonly [number, number] => [-Math.cos((angle * Math.PI) / 180) * far, Math.sin((angle * Math.PI) / 180) * far];

    // Behind the layer.
    for (const e of effects) {
      if (e.kind === 'shadow' || e.kind === 'glow') {
        const s = soft(e.size, e.spread, false);
        paint(
          onto,
          'vec2 q = (gl_FragCoord.xy - uShift) / vec2(textureSize(uSoft, 0)); o = vec4(uColour, 1.0) * textureLod(uSoft, q, 0.0).a * (1.0 - a);',
          { uSoft: s, uColour: rgb(e.colour), uShift: e.kind === 'shadow' ? shift(e.angle, e.distance) : [0, 0] },
          e.blend,
          (e.opacity / 100) * opacity,
          false,
        );
        this.give(s);
      }
    }
    // On the layer.
    const face = this.take();
    this.copy(top, face, r);
    for (const e of effects) {
      if (e.kind === 'overlay') paint(face, 'o = vec4(uColour, 1.0);', { uColour: rgb(e.colour) }, e.blend, e.opacity / 100, true);
      else if (e.kind === 'gradient') {
        const t = this.take();
        this.gradient(t, e.gradient, e.angle, e.scale, r, this.boxOf ?? rect(0, 0, this.width, this.height));
        this.lay(face, t, r, e.blend, e.opacity / 100, none, true);
        this.give(t);
      }
    }
    for (const e of effects) {
      if (e.kind === 'inner-shadow' || e.kind === 'inner-glow') {
        const s = soft(e.size, e.spread, true);
        paint(
          face,
          'vec2 q = (gl_FragCoord.xy - uShift) / vec2(textureSize(uSoft, 0)); o = vec4(uColour, 1.0) * textureLod(uSoft, q, 0.0).a;',
          { uSoft: s, uColour: rgb(e.colour), uShift: e.kind === 'inner-shadow' ? shift(e.angle, e.distance) : [0, 0] },
          e.blend,
          e.opacity / 100,
          true,
        );
        this.give(s);
      }
      if (e.kind === 'bevel' && distance) {
        // A height from the distance to the edge, lit from one side.
        const height = this.take();
        this.run(
          `${HEAD}uniform sampler2D uDistance; uniform float uA; uniform int uIntForm; out vec4 o; void main(){ vec2 d = texelFetch(uDistance, ivec2(gl_FragCoord.xy), 0).rg; float s = d.g - d.r, h = uIntForm == 0 ? clamp(s / uA, 0.0, 1.0) : uIntForm == 1 ? clamp(s / uA + 1.0, 0.0, 1.0) : clamp(s / uA * 0.5 + 0.5, 0.0, 1.0); o = vec4(h); }`,
          height,
          r,
          { uDistance: distance, uA: Math.max(1, e.size), uIntForm: ['inner', 'outer', 'emboss'].indexOf(e.form) },
        );
        const smooth = e.soften > 0 ? this.passes(gauss(e.soften / 2), [], {}, height, r, e.soften * 2 + 2) : height;
        const a = (e.angle * Math.PI) / 180;
        const t = (e.altitude * Math.PI) / 180;
        const light: Uniform = [Math.cos(a) * Math.cos(t), -Math.sin(a) * Math.cos(t), Math.sin(t)];
        const lit = (sign: string) =>
          `vec2 z = vec2(textureSize(uSoft, 0)); vec2 g = gl_FragCoord.xy; float l = textureLod(uSoft, (g - vec2(1, 0)) / z, 0.0).a - textureLod(uSoft, (g + vec2(1, 0)) / z, 0.0).a, u = textureLod(uSoft, (g - vec2(0, 1)) / z, 0.0).a - textureLod(uSoft, (g + vec2(0, 1)) / z, 0.0).a; vec3 n = normalize(vec3(l * uA, u * uA, 1.0)); float k = dot(n, uLight) - uLight.z; o = vec4(uColour, 1.0) * clamp(${sign}k * 1.6, 0.0, 1.0);`;
        const surface = e.form === 'inner' ? face : null;
        for (const [sign, colour, amount, mode] of [
          ['', e.light, e.lightOpacity, 'screen'],
          ['-', e.dark, e.darkOpacity, 'multiply'],
        ] as const) {
          const tone = this.take();
          this.run(`${HEAD}uniform sampler2D uSoft; uniform vec3 uLight; uniform vec3 uColour; uniform float uA; out vec4 o; void main(){ ${lit(sign)} }`, tone, r, {
            uSoft: smooth,
            uLight: light,
            uColour: rgb(colour),
            uA: (e.size * e.depth) / 100,
          });
          if (surface) this.lay(face, tone, r, mode, amount / 100, none, true);
          else {
            this.lay(face, tone, r, mode, amount / 100, none, true);
            this.lay(onto, tone, r, mode, (amount / 100) * opacity, none, false);
          }
          this.give(tone);
        }
        if (smooth !== height) this.give(smooth);
        this.give(height);
      }
    }
    this.lay(onto, face, r, blend, opacity, none, false);
    this.give(face);
    for (const e of effects) {
      if (e.kind !== 'stroke' || !distance) continue;
      const body = {
        outside: 'float k = clamp(uA + 0.5 - d.r, 0.0, 1.0) * (1.0 - a);',
        inside: 'float k = clamp(uA + 0.5 - d.g, 0.0, 1.0) * a;',
        centre: 'float k = clamp(uA * 0.5 + 0.5 - max(d.r, d.g), 0.0, 1.0);',
      }[e.place];
      paint(onto, `vec2 d = texelFetch(uDistance, p, 0).rg; ${body} o = vec4(uColour, 1.0) * k;`, { uColour: rgb(e.colour), uA: e.size }, e.blend, (e.opacity / 100) * opacity, false);
    }
    if (distance) this.give(distance);
  }
  /** The box of the layer whose effects are being drawn, for gradients. */
  boxOf: Rect | null = null;

  /* ---------------------------------------------------------------------- whole -- */

  /** Brings the shown picture up to date, all of it or where something changed. */
  compose(doc: Doc, draw: Drawn, changed: Rect | null = null): void {
    this.size(doc.width, doc.height);
    const all = rect(0, 0, doc.width, doc.height);
    const { gl } = this;
    if (!this.shown) {
      const levels = Math.floor(Math.log2(Math.max(doc.width, doc.height))) + 1;
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, doc.width, doc.height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.shown = { tex, fbo, width: doc.width, height: doc.height };
      changed = null;
    }
    const reach = Compositor.reach(doc.layers);
    const valid = changed && Number.isFinite(reach) ? intersect(whole(grow(changed, reach)), all) : all;
    if (isEmpty(valid)) return;
    const work = Number.isFinite(reach) ? intersect(whole(grow(valid, reach)), all) : all;
    const t = this.take();
    this.clear(t, work);
    this.stack(t, doc.layers, draw, work);
    this.run(`${HEAD}uniform sampler2D uTex; out vec4 o; void main(){ o = texelFetch(uTex, ivec2(gl_FragCoord.xy), 0); }`, this.shown, valid, { uTex: t });
    this.give(t);
    this.shownMips = false;
    this.tidy();
  }

  /** Some layers put together, as straight pixels: for merging, saving and copying. */
  render(size: { width: number; height: number }, layers: readonly Layer[], draw: Drawn, part?: Rect): Uint8ClampedArray {
    this.size(size.width, size.height);
    const all = rect(0, 0, size.width, size.height);
    const r = part ? intersect(whole(part), all) : all;
    const reach = Compositor.reach(layers);
    const work = Number.isFinite(reach) ? intersect(whole(grow(r, reach)), all) : all;
    const t = this.take();
    this.clear(t, work);
    this.stack(t, layers, draw, work);
    const out = this.read(t, r);
    this.give(t);
    this.tidy();
    return out;
  }

  private read(t: Target, r: Rect): Uint8ClampedArray {
    const { gl } = this;
    const flat = this.target(gl.RGBA8, r.w, r.h, false);
    this.run(
      `${HEAD}uniform sampler2D uTex; uniform vec2 uAt; out vec4 o; void main(){ vec4 c = texelFetch(uTex, ivec2(gl_FragCoord.xy) + ivec2(uAt), 0); o = c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }`,
      flat,
      rect(0, 0, r.w, r.h),
      { uTex: t, uAt: [r.x, r.y] },
    );
    const out = new Uint8Array(r.w * r.h * 4);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, flat.fbo);
    gl.readPixels(0, 0, r.w, r.h, gl.RGBA, gl.UNSIGNED_BYTE, out);
    this.drop(flat);
    return new Uint8ClampedArray(out.buffer);
  }
  /** What is shown at a place, for the colour picker. */
  colourAt(x: number, y: number): [number, number, number, number] {
    if (!this.shown || x < 0 || y < 0 || x >= this.width || y >= this.height) return [0, 0, 0, 0];
    const { gl } = this;
    const out = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shown.fbo);
    gl.readPixels(Math.floor(x), Math.floor(y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
    const a = out[3] || 1;
    return [Math.round((out[0] * 255) / a), Math.round((out[1] * 255) / a), Math.round((out[2] * 255) / a), out[3]];
  }

  /** Few surfaces are kept between frames; the rest of the memory goes back. */
  private tidy(): void {
    while (this.pool.length > 3) {
      const t = this.pool.pop();
      if (t) this.drop(t);
    }
    for (const t of this.temps.splice(0)) this.gl.deleteTexture(t.tex);
    for (const [id, t] of this.textures)
      if (!hasBitmap(id)) {
        this.gl.deleteTexture(t.tex);
        this.textures.delete(id);
      }
  }

  /**
   * Shows the picture: `back` takes a place on the canvas (in its pixels, from the top left) to one
   * in the document.
   */
  present(
    back: Matrix,
    scale: number,
    look: { board: readonly [number, number, number]; light: readonly [number, number, number]; dark: readonly [number, number, number] },
    veil: { bitmap: Bitmap; colour: readonly [number, number, number, number] } | null,
  ): void {
    const { gl } = this;
    if (!this.shown) return;
    const small = scale < 0.75;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shown.tex);
    if (small && !this.shownMips) {
      gl.generateMipmap(gl.TEXTURE_2D);
      this.shownMips = true;
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, small ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, scale >= 2 ? gl.NEAREST : gl.LINEAR);
    const p = this.program(
      FULL,
      `${HEAD}uniform sampler2D uTex; uniform sampler2D uVeil; uniform mat3 uBack2; uniform vec2 uSize; uniform vec2 uCanvas; uniform vec3 uBoard; uniform vec3 uLight; uniform vec3 uDark; uniform vec4 uTint; uniform int uHasVeil; out vec4 o;
      void main(){ vec2 c = vec2(gl_FragCoord.x, uCanvas.y - gl_FragCoord.y); vec2 p = (uBack2 * vec3(c, 1.0)).xy; vec2 uv = p / uSize, gx = dFdx(uv), gy = dFdy(uv);
        if (p.x < 0.0 || p.y < 0.0 || p.x >= uSize.x || p.y >= uSize.y) { o = vec4(uBoard, 1.0); return; }
        vec4 s = textureGrad(uTex, uv, gx, gy); vec2 q = floor(c / 8.0); vec3 k = mod(q.x + q.y, 2.0) < 0.5 ? uLight : uDark; vec3 r = s.rgb + k * (1.0 - s.a);
        if (uHasVeil == 1) { float m = textureLod(uVeil, uv, 0.0).r; r = mix(r, uTint.rgb, (1.0 - m) * uTint.a); }
        o = vec4(r, 1.0); }`,
    );
    const w = this.canvas.width;
    const h = this.canvas.height;
    this.onto(null, rect(0, 0, w, h));
    gl.useProgram(p.id);
    this.set(p, {
      uRect: [0, 0, w, h],
      uTarget: [w, h],
      uTex: this.shown,
      uVeil: veil ? this.upload(veil.bitmap, false) : this.white(),
      uHasVeil: veil ? 1 : 0,
      uTint: veil?.colour ?? [0, 0, 0, 0],
      uBack2: back,
      uSize: [this.width, this.height],
      uCanvas: [w, h],
      uBoard: look.board,
      uLight: look.light,
      uDark: look.dark,
    });
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

export const effectReach = (e: Effect): number =>
  e.kind === 'shadow' || e.kind === 'inner-shadow'
    ? e.distance + e.size * 1.3 + 3
    : e.kind === 'glow' || e.kind === 'inner-glow'
      ? e.size * 1.3 + 3
      : e.kind === 'stroke'
        ? e.size + 2
        : e.kind === 'bevel'
          ? e.size + e.soften + 3
          : 0;
