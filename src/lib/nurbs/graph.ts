/**
 * NURBS Studio's graph, in the manner of Grasshopper: components joined by wires, each input a
 * tree of branches of items, matched the longest-list way, with sliders, panels, toggles and
 * references to modelled objects, and maths, lists, vectors, curves, surfaces, solids
 * (through OpenCascade), transforms and script components.  Evaluation is async because solids
 * and scripts run in workers.
 */
import {
  add,
  applyMatrix,
  arc,
  circle,
  circleThrough,
  closestParam,
  cross,
  curveDomain,
  curveEnds,
  curveLength,
  curvePoint,
  curveTangent,
  dist,
  divideByLength,
  dot,
  edgeSurface,
  extrude,
  interpolate,
  length,
  line,
  loft,
  type Matrix,
  curve as makeCurve,
  mirror,
  type NurbsCurve,
  type NurbsSurface,
  perpendicular,
  planeSurface,
  polygon as polygonCurve,
  polyline,
  rebuildCurve,
  rebuildSurface,
  reverseCurve,
  revolve,
  rotation,
  scale,
  scaling,
  sub,
  surfaceDomainU,
  surfaceDomainV,
  surfaceNormal,
  surfacePoint,
  surfaceThroughPoints,
  sweep1,
  transformCurve,
  transformSurface,
  translation,
  unit,
  type Vec3,
} from './core';
import type { OcShape } from './occt';

/* ---------------------------------------------------------------- values -- */

export interface Plane {
  readonly t: 'plane';
  readonly o: Vec3;
  readonly x: Vec3;
  readonly y: Vec3;
  readonly z: Vec3;
}

export type Value =
  | number
  | string
  | boolean
  | { readonly t: 'pt'; readonly p: Vec3 }
  | { readonly t: 'vec'; readonly v: Vec3 }
  | { readonly t: 'crv'; readonly c: NurbsCurve }
  | { readonly t: 'srf'; readonly s: NurbsSurface }
  | { readonly t: 'brep'; readonly b: OcShape }
  | Plane
  | { readonly t: 'dom'; readonly a: number; readonly b: number }
  | { readonly t: 'line'; readonly a: Vec3; readonly b: Vec3 };

export interface Branch {
  readonly path: readonly number[];
  readonly items: readonly Value[];
}
export type Tree = readonly Branch[];

export const single = (items: readonly Value[], path: readonly number[] = [0]): Tree => [{ path, items }];
export const pathKey = (p: readonly number[]) => `{${p.join(';')}}`;

export const pt = (p: Vec3): Value => ({ t: 'pt', p });
export const vec = (v: Vec3): Value => ({ t: 'vec', v });
export const crv = (c: NurbsCurve): Value => ({ t: 'crv', c });
export const srf = (s: NurbsSurface): Value => ({ t: 'srf', s });
export const XY: Plane = { t: 'plane', o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** Values turned into what an input wants (Grasshopper's casting). */
export const asNumber = (v: Value | undefined): number => {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const n = Number(v.trim());
    if (Number.isFinite(n)) return n;
  }
  if (v && typeof v === 'object' && v.t === 'dom') return v.b - v.a;
  throw new Error(`Expected a number, got ${describe(v)}.`);
};
export const asBool = (v: Value | undefined): boolean => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : typeof v === 'string' ? /^(true|yes|1)$/i.test(v.trim()) : Boolean(v));
export function asPoint(v: Value | undefined): Vec3 {
  if (v && typeof v === 'object') {
    if (v.t === 'pt') return v.p;
    if (v.t === 'vec') return v.v;
    if (v.t === 'plane') return v.o;
  }
  if (typeof v === 'string') {
    const n = v
      .replace(/[{}()]/g, '')
      .split(/[,\s]+/)
      .filter(Boolean)
      .map(Number);
    if (n.length >= 2 && n.every(Number.isFinite)) return [n[0] as number, n[1] as number, n[2] ?? 0];
  }
  if (typeof v === 'number') return [v, 0, 0];
  throw new Error(`Expected a point, got ${describe(v)}.`);
}
export const asVector = asPoint;
export function asCurve(v: Value | undefined): NurbsCurve {
  if (v && typeof v === 'object') {
    if (v.t === 'crv') return v.c;
    if (v.t === 'line') return line(v.a, v.b);
  }
  throw new Error(`Expected a curve, got ${describe(v)}.`);
}
export function asSurface(v: Value | undefined): NurbsSurface {
  if (v && typeof v === 'object' && v.t === 'srf') return v.s;
  throw new Error(`Expected a surface, got ${describe(v)}.`);
}
export function asPlane(v: Value | undefined): Plane {
  if (v && typeof v === 'object') {
    if (v.t === 'plane') return v;
    if (v.t === 'pt') return { ...XY, o: v.p };
  }
  if (v === undefined) return XY;
  throw new Error(`Expected a plane, got ${describe(v)}.`);
}
export function asDomain(v: Value | undefined): { a: number; b: number } {
  if (v && typeof v === 'object' && v.t === 'dom') return v;
  if (typeof v === 'number') return { a: 0, b: v };
  if (typeof v === 'string') {
    const m = /^\s*(-?[\d.]+)\s*(?:to|,|\.\.)\s*(-?[\d.]+)\s*$/i.exec(v);
    if (m) return { a: Number(m[1]), b: Number(m[2]) };
  }
  throw new Error(`Expected a domain, got ${describe(v)}.`);
}

export function describe(v: Value | undefined): string {
  if (v === undefined) return 'nothing';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toPrecision(6).replace(/\.?0+$/, '');
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  switch (v.t) {
    case 'pt':
      return `{${v.p.map((x) => Number(x.toFixed(4))).join(', ')}}`;
    case 'vec':
      return `⟨${v.v.map((x) => Number(x.toFixed(4))).join(', ')}⟩`;
    case 'crv':
      return `NURBS curve (degree ${v.c.degree}, ${v.c.points.length} points)`;
    case 'srf':
      return `NURBS surface (${v.s.points.length} × ${(v.s.points[0] as Vec3[]).length})`;
    case 'brep':
      return v.b.solid ? `Closed solid (volume ${v.b.volume.toFixed(3)})` : 'Open polysurface';
    case 'plane':
      return `Plane at {${v.o.map((x) => Number(x.toFixed(3))).join(', ')}}`;
    case 'dom':
      return `${v.a} to ${v.b}`;
    case 'line':
      return `Line (${dist(v.a, v.b).toFixed(3)})`;
  }
}

/* ------------------------------------------------------------ components -- */

export type Access = 'item' | 'list';

export interface Port {
  readonly name: string;
  readonly nick: string;
  readonly access?: Access;
  readonly optional?: boolean;
  readonly default?: Value;
}

export type Category = 'Params' | 'Maths' | 'Sets' | 'Vector' | 'Curve' | 'Surface' | 'Solid' | 'Transform' | 'Script';

export interface ComponentDef {
  readonly id: string;
  readonly name: string;
  readonly category: Category;
  readonly help: string;
  readonly inputs: readonly Port[];
  readonly outputs: readonly Port[];
  /** Turns one matched set of inputs into one value (or list) for each output. */
  readonly solve?: (args: readonly (Value | readonly Value[])[], node: NodeData) => (Value | readonly Value[] | undefined)[] | Promise<(Value | readonly Value[] | undefined)[]>;
  /** Works on whole trees (tree operations). */
  readonly trees?: (inputs: readonly Tree[], node: NodeData) => Tree[];
  /** Makes its output from its own settings (sliders, panels, toggles, references). */
  readonly source?: (node: NodeData, ctx: SolveContext) => Tree[];
}

export interface NodeData {
  readonly type: string;
  readonly value?: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly text?: string;
  readonly on?: boolean;
  readonly refs?: readonly string[];
  readonly code?: string;
  readonly preview?: boolean;
  readonly choices?: string;
}

export interface SolveContext {
  /** Modelled objects referenced by id. */
  readonly lookup: (id: string) => Value | null;
  /** Solids, in OpenCascade. */
  readonly occt: <T>(op: string, args: Record<string, unknown>) => Promise<T>;
  /** Runs a script component's code on its inputs, in a worker. */
  readonly script: (code: string, inputs: Record<string, unknown>) => Promise<unknown>;
}

const num = (name: string, nick: string, d?: number, access: Access = 'item'): Port => ({ name, nick, ...(d !== undefined ? { default: d, optional: true } : {}), access });
const geo = (name: string, nick: string, access: Access = 'item', optional = false): Port => ({ name, nick, access, optional });
const out = (name: string, nick: string): Port => ({ name, nick });

const toPlane = (o: Vec3, z: Vec3): Plane => {
  const n = unit(z);
  const x = perpendicular(n);
  return { t: 'plane', o, x, y: cross(n, x), z: n };
};

const inPlane = (p: Plane, x: number, y: number, z = 0): Vec3 => add(p.o, add(add(scale(p.x, x), scale(p.y, y)), scale(p.z, z)));

/** Geometry moved by a matrix, whatever it is (solids are moved by OpenCascade). */
async function moveValue(v: Value, m: Matrix, ctx: SolveContext): Promise<Value> {
  if (typeof v !== 'object') return v;
  switch (v.t) {
    case 'pt':
      return pt(applyMatrix(m, v.p));
    case 'vec':
      return vec(sub(applyMatrix(m, v.v), applyMatrix(m, [0, 0, 0])));
    case 'crv':
      return crv(transformCurve(v.c, m));
    case 'srf':
      return srf(transformSurface(v.s, m));
    case 'line':
      return { t: 'line', a: applyMatrix(m, v.a), b: applyMatrix(m, v.b) };
    case 'plane': {
      const o = applyMatrix(m, v.o);
      return { t: 'plane', o, x: unit(sub(applyMatrix(m, add(v.o, v.x)), o)), y: unit(sub(applyMatrix(m, add(v.o, v.y)), o)), z: unit(sub(applyMatrix(m, add(v.o, v.z)), o)) };
    }
    case 'brep':
      return { t: 'brep', b: await ctx.occt<OcShape>('transform', { brep: v.b.brep, matrix: [...m] }) };
    default:
      return v;
  }
}

/** A small, safe arithmetic evaluator for the Expression component (no code is run). */
export function evaluateExpression(text: string, vars: Readonly<Record<string, number>>): number {
  let i = 0;
  const s = text.replace(/\s+/g, '');
  const fns: Record<string, (...a: number[]) => number> = {
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    asin: Math.asin,
    acos: Math.acos,
    atan: Math.atan,
    atan2: Math.atan2,
    sqrt: Math.sqrt,
    abs: Math.abs,
    log: Math.log10,
    ln: Math.log,
    exp: Math.exp,
    pow: Math.pow,
    min: Math.min,
    max: Math.max,
    floor: Math.floor,
    ceil: Math.ceil,
    round: Math.round,
    sign: Math.sign,
  };
  const peek = () => s[i] ?? '';
  const expect = (c: string) => {
    if (s[i] !== c) throw new Error(`Expected "${c}" at ${i + 1} in the expression.`);
    i++;
  };
  const primary = (): number => {
    const c = peek();
    if (c === '(') {
      i++;
      const v = expr();
      expect(')');
      return v;
    }
    if (c === '-') {
      i++;
      return -primary();
    }
    if (c === '+') {
      i++;
      return primary();
    }
    const n = /^(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)/i.exec(s.slice(i));
    if (n) {
      i += (n[0] as string).length;
      return Number(n[0]);
    }
    const id = /^[a-z_][a-z0-9_]*/i.exec(s.slice(i));
    if (id) {
      const name = (id[0] as string).toLowerCase();
      i += name.length;
      if (peek() === '(') {
        i++;
        const args: number[] = [];
        if (peek() !== ')')
          for (;;) {
            args.push(expr());
            if (peek() === ',') i++;
            else break;
          }
        expect(')');
        const f = fns[name];
        if (!f) throw new Error(`There is no function "${name}".`);
        return f(...args);
      }
      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;
      const v = vars[name];
      if (v === undefined) throw new Error(`"${name}" has no value.`);
      return v;
    }
    throw new Error(`Unexpected "${c}" in the expression.`);
  };
  const power = (): number => {
    const b = primary();
    if (peek() === '^') {
      i++;
      return b ** power();
    }
    return b;
  };
  const term = (): number => {
    let v = power();
    for (;;) {
      const c = peek();
      if (c === '*') {
        i++;
        v *= power();
      } else if (c === '/') {
        i++;
        v /= power();
      } else if (c === '%') {
        i++;
        v %= power();
      } else return v;
    }
  };
  const expr = (): number => {
    let v = term();
    for (;;) {
      const c = peek();
      if (c === '+') {
        i++;
        v += term();
      } else if (c === '-') {
        i++;
        v -= term();
      } else return v;
    }
  };
  const v = expr();
  if (i < s.length) throw new Error(`Unexpected "${s[i]}" in the expression.`);
  return v;
}

const rng = (seed: number) => {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const list = (v: Value | readonly Value[]): readonly Value[] => (Array.isArray(v) ? (v as readonly Value[]) : [v as Value]);
const n1 =
  (f: (x: number) => number): ComponentDef['solve'] =>
  (a) => [f(asNumber(a[0] as Value))];
const n2 =
  (f: (x: number, y: number) => number): ComponentDef['solve'] =>
  (a) => [f(asNumber(a[0] as Value), asNumber(a[1] as Value))];

export const COMPONENTS: readonly ComponentDef[] = [
  /* ------------------------------------------------------------ params -- */
  {
    id: 'slider',
    name: 'Number Slider',
    category: 'Params',
    help: 'A number to drag between a smallest and a largest value.',
    inputs: [],
    outputs: [out('Number', 'N')],
    source: (n) => [single([n.value ?? 1])],
  },
  {
    id: 'panel',
    name: 'Panel',
    category: 'Params',
    help: 'Text typed in (one item a line), or shows what is wired into it.',
    inputs: [geo('Input', 'in', 'item', true)],
    outputs: [out('Output', 'out')],
    source: (n) => [single((n.text ?? '').split('\n').filter((l) => l.trim() !== ''))],
  },
  { id: 'toggle', name: 'Boolean Toggle', category: 'Params', help: 'True or false, with a click.', inputs: [], outputs: [out('Boolean', 'B')], source: (n) => [single([n.on ?? false])] },
  {
    id: 'valuelist',
    name: 'Value List',
    category: 'Params',
    help: 'One of a list of values (one a line in its settings).',
    inputs: [],
    outputs: [out('Value', 'V')],
    source: (n) => {
      const values = (n.choices ?? '').split('\n').filter(Boolean);
      return [single([values[Math.max(0, Math.min(values.length - 1, n.value ?? 0))] ?? ''])];
    },
  },
  {
    id: 'ref',
    name: 'Geometry',
    category: 'Params',
    help: 'Points, curves and surfaces picked in the model (Set from selection).',
    inputs: [],
    outputs: [out('Geometry', 'G')],
    source: (n, ctx) => [single((n.refs ?? []).map((id) => ctx.lookup(id)).filter((v): v is Value => v !== null))],
  },
  /* ------------------------------------------------------------- maths -- */
  { id: 'add', name: 'Addition', category: 'Maths', help: 'A + B.', inputs: [num('A', 'A', 0), num('B', 'B', 0)], outputs: [out('Result', 'R')], solve: n2((a, b) => a + b) },
  { id: 'sub', name: 'Subtraction', category: 'Maths', help: 'A − B.', inputs: [num('A', 'A', 0), num('B', 'B', 0)], outputs: [out('Result', 'R')], solve: n2((a, b) => a - b) },
  { id: 'mul', name: 'Multiplication', category: 'Maths', help: 'A × B.', inputs: [num('A', 'A', 1), num('B', 'B', 1)], outputs: [out('Result', 'R')], solve: n2((a, b) => a * b) },
  { id: 'div', name: 'Division', category: 'Maths', help: 'A ÷ B.', inputs: [num('A', 'A', 1), num('B', 'B', 1)], outputs: [out('Result', 'R')], solve: n2((a, b) => a / b) },
  { id: 'pow', name: 'Power', category: 'Maths', help: 'A to the power B.', inputs: [num('A', 'A', 2), num('B', 'B', 2)], outputs: [out('Result', 'R')], solve: n2((a, b) => a ** b) },
  {
    id: 'mod',
    name: 'Modulus',
    category: 'Maths',
    help: 'The remainder of A ÷ B.',
    inputs: [num('A', 'A', 0), num('B', 'B', 2)],
    outputs: [out('Result', 'R')],
    solve: n2((a, b) => ((a % b) + b) % b),
  },
  { id: 'neg', name: 'Negative', category: 'Maths', help: '−x.', inputs: [num('Value', 'x', 0)], outputs: [out('Result', 'y')], solve: n1((x) => -x) },
  { id: 'abs', name: 'Absolute', category: 'Maths', help: '|x|.', inputs: [num('Value', 'x', 0)], outputs: [out('Result', 'y')], solve: n1(Math.abs) },
  {
    id: 'round',
    name: 'Round',
    category: 'Maths',
    help: 'Nearest, floor and ceiling.',
    inputs: [num('Value', 'x', 0)],
    outputs: [out('Nearest', 'N'), out('Floor', 'F'), out('Ceiling', 'C')],
    solve: (a) => [Math.round(asNumber(a[0] as Value)), Math.floor(asNumber(a[0] as Value)), Math.ceil(asNumber(a[0] as Value))],
  },
  { id: 'sqrt', name: 'Square Root', category: 'Maths', help: '√x.', inputs: [num('Value', 'x', 1)], outputs: [out('Result', 'y')], solve: n1(Math.sqrt) },
  { id: 'sin', name: 'Sine', category: 'Maths', help: 'sin x (radians).', inputs: [num('Value', 'x', 0)], outputs: [out('Result', 'y')], solve: n1(Math.sin) },
  { id: 'cos', name: 'Cosine', category: 'Maths', help: 'cos x (radians).', inputs: [num('Value', 'x', 0)], outputs: [out('Result', 'y')], solve: n1(Math.cos) },
  { id: 'tan', name: 'Tangent', category: 'Maths', help: 'tan x (radians).', inputs: [num('Value', 'x', 0)], outputs: [out('Result', 'y')], solve: n1(Math.tan) },
  { id: 'rad', name: 'Radians', category: 'Maths', help: 'Degrees to radians.', inputs: [num('Degrees', 'D', 0)], outputs: [out('Radians', 'R')], solve: n1((d) => (d * Math.PI) / 180) },
  { id: 'deg', name: 'Degrees', category: 'Maths', help: 'Radians to degrees.', inputs: [num('Radians', 'R', 0)], outputs: [out('Degrees', 'D')], solve: n1((r) => (r * 180) / Math.PI) },
  { id: 'pi', name: 'Pi', category: 'Maths', help: 'π times a factor.', inputs: [num('Factor', 'N', 1)], outputs: [out('Output', 'y')], solve: n1((k) => Math.PI * k) },
  {
    id: 'expr',
    name: 'Expression',
    category: 'Maths',
    help: 'A formula of x, y and z (its settings), with + − * / ^ % and sin, cos, sqrt, min, max, pi…',
    inputs: [num('x', 'x', 0), num('y', 'y', 0), num('z', 'z', 0)],
    outputs: [out('Result', 'R')],
    solve: (a, n) => [evaluateExpression(n.text || 'x', { x: asNumber(a[0] as Value), y: asNumber(a[1] as Value), z: asNumber(a[2] as Value) })],
  },
  {
    id: 'domain',
    name: 'Construct Domain',
    category: 'Maths',
    help: 'A range from A to B.',
    inputs: [num('Start', 'A', 0), num('End', 'B', 1)],
    outputs: [out('Domain', 'I')],
    solve: (a) => [{ t: 'dom', a: asNumber(a[0] as Value), b: asNumber(a[1] as Value) }],
  },
  {
    id: 'remap',
    name: 'Remap Numbers',
    category: 'Maths',
    help: 'Numbers moved from one range to another.',
    inputs: [num('Value', 'V', 0), { name: 'Source', nick: 'S', default: { t: 'dom', a: 0, b: 1 }, optional: true }, { name: 'Target', nick: 'T', default: { t: 'dom', a: 0, b: 1 }, optional: true }],
    outputs: [out('Mapped', 'R')],
    solve: (a) => {
      const s = asDomain(a[1] as Value);
      const t = asDomain(a[2] as Value);
      return [t.a + ((asNumber(a[0] as Value) - s.a) / (s.b - s.a || 1)) * (t.b - t.a)];
    },
  },
  {
    id: 'bounds',
    name: 'Bounds',
    category: 'Maths',
    help: 'The range a list of numbers spans.',
    inputs: [num('Numbers', 'N', undefined, 'list')],
    outputs: [out('Domain', 'I')],
    solve: (a) => {
      const xs = list(a[0] as Value[]).map(asNumber);
      return [{ t: 'dom', a: Math.min(...xs), b: Math.max(...xs) }];
    },
  },
  /* -------------------------------------------------------------- sets -- */
  {
    id: 'series',
    name: 'Series',
    category: 'Sets',
    help: 'Numbers from a start, by a step, a count of them.',
    inputs: [num('Start', 'S', 0), num('Step', 'N', 1), num('Count', 'C', 10)],
    outputs: [out('Series', 'S')],
    solve: (a) => {
      const s = asNumber(a[0] as Value);
      const st = asNumber(a[1] as Value);
      const c = Math.max(0, Math.min(100000, Math.round(asNumber(a[2] as Value))));
      return [Array.from({ length: c }, (_, i) => s + st * i)];
    },
  },
  {
    id: 'range',
    name: 'Range',
    category: 'Sets',
    help: 'A domain cut into steps (steps + 1 numbers).',
    inputs: [{ name: 'Domain', nick: 'D', default: { t: 'dom', a: 0, b: 1 }, optional: true }, num('Steps', 'N', 10)],
    outputs: [out('Range', 'R')],
    solve: (a) => {
      const d = asDomain(a[0] as Value);
      const n = Math.max(1, Math.min(100000, Math.round(asNumber(a[1] as Value))));
      return [Array.from({ length: n + 1 }, (_, i) => d.a + ((d.b - d.a) * i) / n)];
    },
  },
  {
    id: 'random',
    name: 'Random',
    category: 'Sets',
    help: 'Random numbers in a range, the same ones for the same seed.',
    inputs: [{ name: 'Range', nick: 'R', default: { t: 'dom', a: 0, b: 1 }, optional: true }, num('Number', 'N', 10), num('Seed', 'S', 2)],
    outputs: [out('Random', 'R')],
    solve: (a) => {
      const d = asDomain(a[0] as Value);
      const r = rng(Math.round(asNumber(a[2] as Value)));
      return [Array.from({ length: Math.max(0, Math.min(100000, Math.round(asNumber(a[1] as Value)))) }, () => d.a + (d.b - d.a) * r())];
    },
  },
  {
    id: 'listitem',
    name: 'List Item',
    category: 'Sets',
    help: 'The item at an index (wrapping round).',
    inputs: [geo('List', 'L', 'list'), num('Index', 'i', 0)],
    outputs: [out('Item', 'i')],
    solve: (a) => {
      const l = list(a[0] as Value[]);
      const i = Math.round(asNumber(a[1] as Value));
      return [l.length ? l[((i % l.length) + l.length) % l.length] : undefined];
    },
  },
  { id: 'listlength', name: 'List Length', category: 'Sets', help: 'How many items.', inputs: [geo('List', 'L', 'list')], outputs: [out('Length', 'L')], solve: (a) => [list(a[0] as Value[]).length] },
  { id: 'reverse', name: 'Reverse List', category: 'Sets', help: 'Last first.', inputs: [geo('List', 'L', 'list')], outputs: [out('List', 'L')], solve: (a) => [[...list(a[0] as Value[])].reverse()] },
  {
    id: 'shift',
    name: 'Shift List',
    category: 'Sets',
    help: 'Items moved along (wrapping round).',
    inputs: [geo('List', 'L', 'list'), num('Shift', 'S', 1)],
    outputs: [out('List', 'L')],
    solve: (a) => {
      const l = list(a[0] as Value[]);
      const k = ((Math.round(asNumber(a[1] as Value)) % (l.length || 1)) + (l.length || 1)) % (l.length || 1);
      return [[...l.slice(k), ...l.slice(0, k)]];
    },
  },
  {
    id: 'cull',
    name: 'Cull Pattern',
    category: 'Sets',
    help: 'Keeps the items where the pattern (repeated) is true.',
    inputs: [geo('List', 'L', 'list'), geo('Pattern', 'P', 'list')],
    outputs: [out('List', 'L')],
    solve: (a) => {
      const p = list(a[1] as Value[]).map(asBool);
      return [list(a[0] as Value[]).filter((_, i) => p[i % (p.length || 1)] ?? true)];
    },
  },
  {
    id: 'dispatch',
    name: 'Dispatch',
    category: 'Sets',
    help: 'Items split in two by a pattern.',
    inputs: [geo('List', 'L', 'list'), geo('Pattern', 'P', 'list')],
    outputs: [out('A', 'A'), out('B', 'B')],
    solve: (a) => {
      const p = list(a[1] as Value[]).map(asBool);
      const l = list(a[0] as Value[]);
      return [l.filter((_, i) => p[i % (p.length || 1)]), l.filter((_, i) => !p[i % (p.length || 1)])];
    },
  },
  {
    id: 'weave',
    name: 'Weave',
    category: 'Sets',
    help: 'Two lists taken in turn.',
    inputs: [geo('A', 'A', 'list'), geo('B', 'B', 'list')],
    outputs: [out('Weave', 'W')],
    solve: (a) => {
      const x = list(a[0] as Value[]);
      const y = list(a[1] as Value[]);
      const w: Value[] = [];
      for (let i = 0; i < Math.max(x.length, y.length); i++) {
        if (i < x.length) w.push(x[i] as Value);
        if (i < y.length) w.push(y[i] as Value);
      }
      return [w];
    },
  },
  {
    id: 'sort',
    name: 'Sort List',
    category: 'Sets',
    help: 'Numbers smallest first.',
    inputs: [num('Keys', 'K', undefined, 'list')],
    outputs: [out('Sorted', 'K')],
    solve: (a) => [[...list(a[0] as Value[])].sort((p, q) => asNumber(p) - asNumber(q))],
  },
  {
    id: 'partition',
    name: 'Partition List',
    category: 'Sets',
    help: 'A list cut into lists of a size (as branches).',
    inputs: [geo('List', 'L', 'list'), num('Size', 'S', 2)],
    outputs: [out('Chunks', 'C')],
    trees: (inputs) => {
      const [l, s] = inputs as [Tree, Tree];
      const size = Math.max(1, Math.round(asNumber(s[0]?.items[0] ?? 2)));
      const outBranches: Branch[] = [];
      l.forEach((b) => {
        for (let i = 0; i * size < b.items.length; i++) outBranches.push({ path: [...b.path, i], items: b.items.slice(i * size, i * size + size) });
      });
      return [outBranches];
    },
  },
  {
    id: 'merge',
    name: 'Merge',
    category: 'Sets',
    help: 'Everything wired in, in one list per branch.',
    inputs: [geo('Data', 'D', 'list', true)],
    outputs: [out('Result', 'R')],
    trees: (inputs) => [inputs[0] ?? []],
  },
  {
    id: 'graft',
    name: 'Graft Tree',
    category: 'Sets',
    help: 'Each item in a branch of its own.',
    inputs: [geo('Tree', 'T', 'list')],
    outputs: [out('Tree', 'T')],
    trees: (inputs) => [(inputs[0] ?? []).flatMap((b) => b.items.map((it, i) => ({ path: [...b.path, i], items: [it] })))],
  },
  {
    id: 'flatten',
    name: 'Flatten Tree',
    category: 'Sets',
    help: 'All items in one branch.',
    inputs: [geo('Tree', 'T', 'list')],
    outputs: [out('Tree', 'T')],
    trees: (inputs) => [single((inputs[0] ?? []).flatMap((b) => [...b.items]))],
  },
  {
    id: 'simplify',
    name: 'Simplify Tree',
    category: 'Sets',
    help: 'Paths without the indices all branches share.',
    inputs: [geo('Tree', 'T', 'list')],
    outputs: [out('Tree', 'T')],
    trees: (inputs) => {
      const t = inputs[0] ?? [];
      if (t.length < 2) return [t.map((b) => ({ ...b, path: [b.path[b.path.length - 1] ?? 0] }))];
      const depth = Math.min(...t.map((b) => b.path.length));
      let common = 0;
      while (common < depth - 1 && t.every((b) => b.path[common] === t[0]?.path[common])) common++;
      return [t.map((b) => ({ ...b, path: b.path.slice(common) }))];
    },
  },
  /* ------------------------------------------------------------ vector -- */
  {
    id: 'pt',
    name: 'Construct Point',
    category: 'Vector',
    help: 'A point from x, y and z.',
    inputs: [num('X', 'X', 0), num('Y', 'Y', 0), num('Z', 'Z', 0)],
    outputs: [out('Point', 'Pt')],
    solve: (a) => [pt([asNumber(a[0] as Value), asNumber(a[1] as Value), asNumber(a[2] as Value)])],
  },
  {
    id: 'dept',
    name: 'Deconstruct',
    category: 'Vector',
    help: 'The x, y and z of a point.',
    inputs: [geo('Point', 'P')],
    outputs: [out('X', 'X'), out('Y', 'Y'), out('Z', 'Z')],
    solve: (a) => asPoint(a[0] as Value).map((v) => v as Value),
  },
  {
    id: 'vxyz',
    name: 'Vector XYZ',
    category: 'Vector',
    help: 'A vector from x, y and z.',
    inputs: [num('X', 'X', 0), num('Y', 'Y', 0), num('Z', 'Z', 0)],
    outputs: [out('Vector', 'V'), out('Length', 'L')],
    solve: (a) => {
      const v: Vec3 = [asNumber(a[0] as Value), asNumber(a[1] as Value), asNumber(a[2] as Value)];
      return [vec(v), length(v)];
    },
  },
  ...(['X', 'Y', 'Z'] as const).map(
    (axis, k): ComponentDef => ({
      id: `unit${axis.toLowerCase()}`,
      name: `Unit ${axis}`,
      category: 'Vector',
      help: `A vector along ${axis}, times a factor.`,
      inputs: [num('Factor', 'F', 1)],
      outputs: [out('Unit vector', 'V')],
      solve: (a) => [vec([0, 1, 2].map((j) => (j === k ? asNumber(a[0] as Value) : 0)) as Vec3)],
    }),
  ),
  {
    id: 'v2pt',
    name: 'Vector 2Pt',
    category: 'Vector',
    help: 'From A to B.',
    inputs: [geo('Point A', 'A'), geo('Point B', 'B')],
    outputs: [out('Vector', 'V'), out('Length', 'L')],
    solve: (a) => {
      const v = sub(asPoint(a[1] as Value), asPoint(a[0] as Value));
      return [vec(v), length(v)];
    },
  },
  {
    id: 'amp',
    name: 'Amplitude',
    category: 'Vector',
    help: 'A vector made a length.',
    inputs: [geo('Vector', 'V'), num('Amplitude', 'A', 1)],
    outputs: [out('Vector', 'V')],
    solve: (a) => [vec(scale(unit(asVector(a[0] as Value)), asNumber(a[1] as Value)))],
  },
  {
    id: 'dist',
    name: 'Distance',
    category: 'Vector',
    help: 'From A to B.',
    inputs: [geo('Point A', 'A'), geo('Point B', 'B')],
    outputs: [out('Distance', 'D')],
    solve: (a) => [dist(asPoint(a[0] as Value), asPoint(a[1] as Value))],
  },
  {
    id: 'vadd',
    name: 'Vector Addition',
    category: 'Vector',
    help: 'A + B (points or vectors).',
    inputs: [geo('A', 'A'), geo('B', 'B')],
    outputs: [out('Result', 'R')],
    solve: (a) => {
      const r = add(asVector(a[0] as Value), asVector(a[1] as Value));
      return [typeof a[0] === 'object' && (a[0] as { t?: string }).t === 'pt' ? pt(r) : vec(r)];
    },
  },
  {
    id: 'xprod',
    name: 'Cross Product',
    category: 'Vector',
    help: 'A × B.',
    inputs: [geo('A', 'A'), geo('B', 'B')],
    outputs: [out('Vector', 'V')],
    solve: (a) => [vec(cross(asVector(a[0] as Value), asVector(a[1] as Value)))],
  },
  {
    id: 'dprod',
    name: 'Dot Product',
    category: 'Vector',
    help: 'A · B.',
    inputs: [geo('A', 'A'), geo('B', 'B')],
    outputs: [out('Dot', 'D')],
    solve: (a) => [dot(asVector(a[0] as Value), asVector(a[1] as Value))],
  },
  ...(['XY', 'XZ', 'YZ'] as const).map(
    (p): ComponentDef => ({
      id: `plane${p.toLowerCase()}`,
      name: `${p} Plane`,
      category: 'Vector',
      help: `The ${p} plane through a point.`,
      inputs: [{ name: 'Origin', nick: 'O', default: pt([0, 0, 0]), optional: true }],
      outputs: [out('Plane', 'P')],
      solve: (a) => {
        const o = asPoint(a[0] as Value);
        return [p === 'XY' ? { ...XY, o } : p === 'XZ' ? { t: 'plane', o, x: [1, 0, 0], y: [0, 0, 1], z: [0, -1, 0] } : { t: 'plane', o, x: [0, 1, 0], y: [0, 0, 1], z: [1, 0, 0] }];
      },
    }),
  ),
  {
    id: 'planenormal',
    name: 'Plane Normal',
    category: 'Vector',
    help: 'A plane through a point, square to a direction.',
    inputs: [
      { name: 'Origin', nick: 'O', default: pt([0, 0, 0]), optional: true },
      { name: 'Z axis', nick: 'Z', default: vec([0, 0, 1]), optional: true },
    ],
    outputs: [out('Plane', 'P')],
    solve: (a) => [toPlane(asPoint(a[0] as Value), asVector(a[1] as Value))],
  },
  {
    id: 'plane',
    name: 'Construct Plane',
    category: 'Vector',
    help: 'A plane from an origin and two directions.',
    inputs: [
      { name: 'Origin', nick: 'O', default: pt([0, 0, 0]), optional: true },
      { name: 'X axis', nick: 'X', default: vec([1, 0, 0]), optional: true },
      { name: 'Y axis', nick: 'Y', default: vec([0, 1, 0]), optional: true },
    ],
    outputs: [out('Plane', 'P')],
    solve: (a) => {
      const x = unit(asVector(a[1] as Value));
      const z = unit(cross(x, asVector(a[2] as Value)));
      return [{ t: 'plane', o: asPoint(a[0] as Value), x, y: cross(z, x), z }];
    },
  },
  /* ------------------------------------------------------------- curve -- */
  {
    id: 'line',
    name: 'Line',
    category: 'Curve',
    help: 'A line from A to B.',
    inputs: [geo('Start', 'A'), geo('End', 'B')],
    outputs: [out('Line', 'L')],
    solve: (a) => [crv(line(asPoint(a[0] as Value), asPoint(a[1] as Value)))],
  },
  {
    id: 'linesdl',
    name: 'Line SDL',
    category: 'Curve',
    help: 'A line from a start, a direction and a length.',
    inputs: [geo('Start', 'S'), { name: 'Direction', nick: 'D', default: vec([0, 0, 1]), optional: true }, num('Length', 'L', 1)],
    outputs: [out('Line', 'L')],
    solve: (a) => {
      const s = asPoint(a[0] as Value);
      return [crv(line(s, add(s, scale(unit(asVector(a[1] as Value)), asNumber(a[2] as Value)))))];
    },
  },
  {
    id: 'polyline',
    name: 'Polyline',
    category: 'Curve',
    help: 'Straight segments through points.',
    inputs: [geo('Vertices', 'V', 'list'), { name: 'Closed', nick: 'C', default: false, optional: true }],
    outputs: [out('Polyline', 'Pl')],
    solve: (a) => {
      const pts = list(a[0] as Value[]).map(asPoint);
      if (asBool(a[1] as Value) && pts.length > 2) pts.push(pts[0] as Vec3);
      return [crv(polyline(pts))];
    },
  },
  {
    id: 'interp',
    name: 'Interpolate',
    category: 'Curve',
    help: 'A smooth curve through points.',
    inputs: [geo('Vertices', 'V', 'list'), num('Degree', 'D', 3)],
    outputs: [out('Curve', 'C')],
    solve: (a) => [crv(interpolate(list(a[0] as Value[]).map(asPoint), Math.round(asNumber(a[1] as Value))))],
  },
  {
    id: 'nurbscrv',
    name: 'Nurbs Curve',
    category: 'Curve',
    help: 'A curve with these control points.',
    inputs: [geo('Vertices', 'V', 'list'), num('Degree', 'D', 3)],
    outputs: [out('Curve', 'C')],
    solve: (a) => [crv(makeCurve(Math.round(asNumber(a[1] as Value)), list(a[0] as Value[]).map(asPoint)))],
  },
  {
    id: 'circle',
    name: 'Circle',
    category: 'Curve',
    help: 'A circle on a plane.',
    inputs: [{ name: 'Plane', nick: 'P', default: XY, optional: true }, num('Radius', 'R', 1)],
    outputs: [out('Circle', 'C')],
    solve: (a) => {
      const p = asPlane(a[0] as Value);
      return [crv(circle(p.o, p.z, asNumber(a[1] as Value)))];
    },
  },
  {
    id: 'circlecnr',
    name: 'Circle CNR',
    category: 'Curve',
    help: 'A circle by centre, normal and radius.',
    inputs: [geo('Centre', 'C'), { name: 'Normal', nick: 'N', default: vec([0, 0, 1]), optional: true }, num('Radius', 'R', 1)],
    outputs: [out('Circle', 'C')],
    solve: (a) => [crv(circle(asPoint(a[0] as Value), asVector(a[1] as Value), asNumber(a[2] as Value)))],
  },
  {
    id: 'arc3',
    name: 'Arc 3Pt',
    category: 'Curve',
    help: 'An arc through three points.',
    inputs: [geo('A', 'A'), geo('B', 'B'), geo('C', 'C')],
    outputs: [out('Arc', 'A')],
    solve: (a) => {
      const [p, q, r] = [asPoint(a[0] as Value), asPoint(a[1] as Value), asPoint(a[2] as Value)];
      const c = circleThrough(p, q, r);
      if (!c) throw new Error('The points lie in a line.');
      const x = unit(sub(p, c.center));
      const y = unit(cross(c.normal, x));
      let end = Math.atan2(dot(sub(r, c.center), y), dot(sub(r, c.center), x));
      if (end <= 0) end += 2 * Math.PI;
      return [crv(arc(c.center, x, y, c.radius, 0, end))];
    },
  },
  {
    id: 'rect',
    name: 'Rectangle',
    category: 'Curve',
    help: 'A rectangle on a plane, centred.',
    inputs: [{ name: 'Plane', nick: 'P', default: XY, optional: true }, num('X size', 'X', 2), num('Y size', 'Y', 1)],
    outputs: [out('Rectangle', 'R')],
    solve: (a) => {
      const p = asPlane(a[0] as Value);
      const x = asNumber(a[1] as Value) / 2;
      const y = asNumber(a[2] as Value) / 2;
      return [crv(polyline([inPlane(p, -x, -y), inPlane(p, x, -y), inPlane(p, x, y), inPlane(p, -x, y), inPlane(p, -x, -y)]))];
    },
  },
  {
    id: 'polygon',
    name: 'Polygon',
    category: 'Curve',
    help: 'A regular polygon on a plane.',
    inputs: [{ name: 'Plane', nick: 'P', default: XY, optional: true }, num('Radius', 'R', 1), num('Segments', 'S', 6)],
    outputs: [out('Polygon', 'P')],
    solve: (a) => {
      const p = asPlane(a[0] as Value);
      return [crv(polygonCurve(p.o, asNumber(a[1] as Value), Math.max(3, Math.round(asNumber(a[2] as Value))), p.z))];
    },
  },
  {
    id: 'divide',
    name: 'Divide Curve',
    category: 'Curve',
    help: 'Points evenly along a curve.',
    inputs: [geo('Curve', 'C'), num('Count', 'N', 10)],
    outputs: [out('Points', 'P'), out('Tangents', 'T'), out('Parameters', 't')],
    solve: (a) => {
      const c = asCurve(a[0] as Value);
      const us = divideByLength(c, Math.max(1, Math.round(asNumber(a[1] as Value))));
      return [us.map((u) => pt(curvePoint(c, u))), us.map((u) => vec(curveTangent(c, u))), us];
    },
  },
  {
    id: 'evalcrv',
    name: 'Evaluate Curve',
    category: 'Curve',
    help: 'Point and tangent at a fraction (0 to 1) along a curve.',
    inputs: [geo('Curve', 'C'), num('Parameter', 't', 0.5)],
    outputs: [out('Point', 'P'), out('Tangent', 'T')],
    solve: (a) => {
      const c = asCurve(a[0] as Value);
      const [d0, d1] = curveDomain(c);
      const u = d0 + (d1 - d0) * Math.max(0, Math.min(1, asNumber(a[1] as Value)));
      return [pt(curvePoint(c, u)), vec(curveTangent(c, u))];
    },
  },
  { id: 'crvlen', name: 'Length', category: 'Curve', help: 'The length of a curve.', inputs: [geo('Curve', 'C')], outputs: [out('Length', 'L')], solve: (a) => [curveLength(asCurve(a[0] as Value))] },
  {
    id: 'endpts',
    name: 'End Points',
    category: 'Curve',
    help: 'Where a curve starts and ends.',
    inputs: [geo('Curve', 'C')],
    outputs: [out('Start', 'S'), out('End', 'E')],
    solve: (a) => curveEnds(asCurve(a[0] as Value)).map(pt),
  },
  {
    id: 'closestpt',
    name: 'Curve Closest Point',
    category: 'Curve',
    help: 'The point on a curve nearest a point.',
    inputs: [geo('Point', 'P'), geo('Curve', 'C')],
    outputs: [out('Point', 'P'), out('Distance', 'D')],
    solve: (a) => {
      const c = asCurve(a[1] as Value);
      const p = asPoint(a[0] as Value);
      const q = curvePoint(c, closestParam(c, p));
      return [pt(q), dist(p, q)];
    },
  },
  {
    id: 'flip',
    name: 'Flip Curve',
    category: 'Curve',
    help: 'A curve turned round.',
    inputs: [geo('Curve', 'C')],
    outputs: [out('Curve', 'C')],
    solve: (a) => [crv(reverseCurve(asCurve(a[0] as Value)))],
  },
  {
    id: 'rebuildcrv',
    name: 'Rebuild Curve',
    category: 'Curve',
    help: 'A curve with a set number of control points.',
    inputs: [geo('Curve', 'C'), num('Count', 'N', 10), num('Degree', 'D', 3)],
    outputs: [out('Curve', 'C')],
    solve: (a) => [crv(rebuildCurve(asCurve(a[0] as Value), Math.max(4, Math.round(asNumber(a[1] as Value))), Math.round(asNumber(a[2] as Value))))],
  },
  /* ----------------------------------------------------------- surface -- */
  {
    id: 'loft',
    name: 'Loft',
    category: 'Surface',
    help: 'A surface through curves.',
    inputs: [geo('Curves', 'C', 'list'), { name: 'Straight', nick: 'S', default: false, optional: true }],
    outputs: [out('Loft', 'L')],
    solve: (a) => [srf(loft(list(a[0] as Value[]).map(asCurve), 3, asBool(a[1] as Value)))],
  },
  {
    id: 'revolve',
    name: 'Revolution',
    category: 'Surface',
    help: 'A curve turned round an axis (a line).',
    inputs: [geo('Curve', 'C'), geo('Axis', 'A'), num('Angle (degrees)', 'D', 360)],
    outputs: [out('Surface', 'S')],
    solve: (a) => {
      const [p, q] = curveEnds(asCurve(a[1] as Value));
      return [srf(revolve(asCurve(a[0] as Value), p, sub(q, p), (asNumber(a[2] as Value) * Math.PI) / 180))];
    },
  },
  {
    id: 'extrude',
    name: 'Extrude',
    category: 'Surface',
    help: 'A curve pulled along a vector.',
    inputs: [geo('Base', 'B'), { name: 'Direction', nick: 'D', default: vec([0, 0, 1]), optional: true }],
    outputs: [out('Extrusion', 'E')],
    solve: (a) => [srf(extrude(asCurve(a[0] as Value), asVector(a[1] as Value)))],
  },
  {
    id: 'sweep1',
    name: 'Sweep1',
    category: 'Surface',
    help: 'A section carried along a rail.',
    inputs: [geo('Rail', 'R'), geo('Section', 'S')],
    outputs: [out('Surface', 'S')],
    solve: (a) => [srf(sweep1(asCurve(a[1] as Value), asCurve(a[0] as Value)))],
  },
  {
    id: 'edgesrf',
    name: 'Edge Surface',
    category: 'Surface',
    help: 'A surface from two to four edges.',
    inputs: [geo('Edges', 'E', 'list')],
    outputs: [out('Surface', 'S')],
    solve: (a) => [srf(edgeSurface(list(a[0] as Value[]).map(asCurve)))],
  },
  {
    id: 'srfpts',
    name: 'Surface From Points',
    category: 'Surface',
    help: 'A surface through a grid of points, row by row.',
    inputs: [geo('Points', 'P', 'list'), num('U count', 'U', 4)],
    outputs: [out('Surface', 'S')],
    solve: (a) => {
      const pts = list(a[0] as Value[]).map(asPoint);
      const u = Math.max(2, Math.round(asNumber(a[1] as Value)));
      const rows: Vec3[][] = [];
      for (let i = 0; i + u <= pts.length; i += u) rows.push(pts.slice(i, i + u));
      return [srf(surfaceThroughPoints(rows, 3, 3))];
    },
  },
  {
    id: 'planesrf',
    name: 'Plane Surface',
    category: 'Surface',
    help: 'A flat rectangle on a plane.',
    inputs: [{ name: 'Plane', nick: 'P', default: XY, optional: true }, num('X size', 'X', 2), num('Y size', 'Y', 2)],
    outputs: [out('Surface', 'S')],
    solve: (a) => {
      const p = asPlane(a[0] as Value);
      const x = asNumber(a[1] as Value) / 2;
      const y = asNumber(a[2] as Value) / 2;
      return [srf(planeSurface(inPlane(p, -x, -y), inPlane(p, x, -y), inPlane(p, x, y), inPlane(p, -x, y)))];
    },
  },
  {
    id: 'divsrf',
    name: 'Divide Surface',
    category: 'Surface',
    help: 'A grid of points on a surface (a branch a row).',
    inputs: [geo('Surface', 'S'), num('U', 'U', 10), num('V', 'V', 10)],
    outputs: [out('Points', 'P'), out('Normals', 'N')],
    trees: (inputs) => {
      const pBranches: Branch[] = [];
      const nBranches: Branch[] = [];
      (inputs[0] ?? []).forEach((b, bi) => {
        b.items.forEach((item, k) => {
          const s = asSurface(item);
          const nu = Math.max(1, Math.round(asNumber(inputs[1]?.[0]?.items[0] ?? 10)));
          const nv = Math.max(1, Math.round(asNumber(inputs[2]?.[0]?.items[0] ?? 10)));
          const [u0, u1] = surfaceDomainU(s);
          const [v0, v1] = surfaceDomainV(s);
          for (let i = 0; i <= nu; i++) {
            const row: Value[] = [];
            const nrow: Value[] = [];
            for (let j = 0; j <= nv; j++) {
              const u = u0 + ((u1 - u0) * i) / nu;
              const v = v0 + ((v1 - v0) * j) / nv;
              row.push(pt(surfacePoint(s, u, v)));
              nrow.push(vec(surfaceNormal(s, u, v)));
            }
            pBranches.push({ path: [bi, k, i], items: row });
            nBranches.push({ path: [bi, k, i], items: nrow });
          }
        });
      });
      return [pBranches, nBranches];
    },
  },
  {
    id: 'evalsrf',
    name: 'Evaluate Surface',
    category: 'Surface',
    help: 'Point and normal at u, v (0 to 1).',
    inputs: [geo('Surface', 'S'), num('U', 'u', 0.5), num('V', 'v', 0.5)],
    outputs: [out('Point', 'P'), out('Normal', 'N')],
    solve: (a) => {
      const s = asSurface(a[0] as Value);
      const [u0, u1] = surfaceDomainU(s);
      const [v0, v1] = surfaceDomainV(s);
      const u = u0 + (u1 - u0) * asNumber(a[1] as Value);
      const v = v0 + (v1 - v0) * asNumber(a[2] as Value);
      return [pt(surfacePoint(s, u, v)), vec(surfaceNormal(s, u, v))];
    },
  },
  {
    id: 'rebuildsrf',
    name: 'Rebuild Surface',
    category: 'Surface',
    help: 'A surface with a set number of control points.',
    inputs: [geo('Surface', 'S'), num('U count', 'U', 8), num('V count', 'V', 8)],
    outputs: [out('Surface', 'S')],
    solve: (a) => [srf(rebuildSurface(asSurface(a[0] as Value), Math.max(4, Math.round(asNumber(a[1] as Value))), Math.max(4, Math.round(asNumber(a[2] as Value)))))],
  },
  /* ------------------------------------------------------------- solid -- */
  {
    id: 'box',
    name: 'Center Box',
    category: 'Solid',
    help: 'A box centred on a plane’s origin.',
    inputs: [{ name: 'Base', nick: 'B', default: XY, optional: true }, num('X', 'X', 1), num('Y', 'Y', 1), num('Z', 'Z', 1)],
    outputs: [out('Box', 'B')],
  },
  {
    id: 'sphere',
    name: 'Sphere',
    category: 'Solid',
    help: 'A sphere by centre and radius.',
    inputs: [{ name: 'Centre', nick: 'C', default: pt([0, 0, 0]), optional: true }, num('Radius', 'R', 1)],
    outputs: [out('Sphere', 'S')],
  },
  {
    id: 'cylinder',
    name: 'Cylinder',
    category: 'Solid',
    help: 'A cylinder on a plane.',
    inputs: [{ name: 'Base', nick: 'B', default: XY, optional: true }, num('Radius', 'R', 1), num('Length', 'L', 2)],
    outputs: [out('Cylinder', 'C')],
  },
  {
    id: 'cone',
    name: 'Cone',
    category: 'Solid',
    help: 'A cone on a plane.',
    inputs: [{ name: 'Base', nick: 'B', default: XY, optional: true }, num('Radius', 'R', 1), num('Length', 'L', 2)],
    outputs: [out('Cone', 'C')],
  },
  { id: 'union', name: 'Solid Union', category: 'Solid', help: 'Solids joined into one.', inputs: [geo('Breps', 'B', 'list')], outputs: [out('Result', 'R')] },
  { id: 'difference', name: 'Solid Difference', category: 'Solid', help: 'A minus B.', inputs: [geo('Breps A', 'A'), geo('Breps B', 'B', 'list')], outputs: [out('Result', 'R')] },
  { id: 'intersection', name: 'Solid Intersection', category: 'Solid', help: 'Where A and B overlap.', inputs: [geo('Breps A', 'A'), geo('Breps B', 'B', 'list')], outputs: [out('Result', 'R')] },
  { id: 'fillet', name: 'Fillet Edges', category: 'Solid', help: 'All edges of a solid rounded.', inputs: [geo('Shape', 'S'), num('Radius', 'R', 0.2)], outputs: [out('Brep', 'B')] },
  { id: 'cap', name: 'Brep Join', category: 'Solid', help: 'Surfaces joined (and closed into a solid when they can be).', inputs: [geo('Surfaces', 'S', 'list')], outputs: [out('Brep', 'B')] },
  {
    id: 'bbx',
    name: 'Brep | Brep',
    category: 'Solid',
    help: 'Curves where two surfaces or solids meet, and points where curves cross them.',
    inputs: [geo('Brep A', 'A'), geo('Brep B', 'B')],
    outputs: [out('Curves', 'C'), out('Points', 'P')],
  },
  {
    id: 'splitbrep',
    name: 'Split Brep',
    category: 'Solid',
    help: 'A surface, polysurface or curve cut into pieces by another (curves cut straight down, along Z).',
    inputs: [geo('Brep', 'B'), geo('Cutter', 'C')],
    outputs: [out('Pieces', 'P')],
  },
  { id: 'caps', name: 'Cap Holes', category: 'Solid', help: 'Flat openings of a polysurface filled, closing it into a solid where it can.', inputs: [geo('Brep', 'B')], outputs: [out('Brep', 'B')] },
  {
    id: 'debrep',
    name: 'Deconstruct Brep',
    category: 'Solid',
    help: 'The faces of a surface or polysurface, and its edges as curves.',
    inputs: [geo('Brep', 'B')],
    outputs: [out('Faces', 'F'), out('Edges', 'E')],
  },
  {
    id: 'volume',
    name: 'Volume',
    category: 'Solid',
    help: 'Volume and area of a solid.',
    inputs: [geo('Brep', 'B')],
    outputs: [out('Volume', 'V'), out('Area', 'A')],
    solve: (a) => {
      const b = a[0] as Value;
      if (typeof b === 'object' && b.t === 'brep') return [b.b.volume, b.b.area];
      throw new Error('Expected a solid.');
    },
  },
  /* --------------------------------------------------------- transform -- */
  {
    id: 'move',
    name: 'Move',
    category: 'Transform',
    help: 'Geometry moved by a vector.',
    inputs: [geo('Geometry', 'G'), { name: 'Motion', nick: 'T', default: vec([0, 0, 10]), optional: true }],
    outputs: [out('Geometry', 'G')],
  },
  {
    id: 'rotate',
    name: 'Rotate',
    category: 'Transform',
    help: 'Geometry turned about a plane’s origin and normal.',
    inputs: [geo('Geometry', 'G'), num('Angle (radians)', 'A', Math.PI / 2), { name: 'Plane', nick: 'P', default: XY, optional: true }],
    outputs: [out('Geometry', 'G')],
  },
  {
    id: 'scale',
    name: 'Scale',
    category: 'Transform',
    help: 'Geometry scaled about a centre.',
    inputs: [geo('Geometry', 'G'), { name: 'Centre', nick: 'C', default: pt([0, 0, 0]), optional: true }, num('Factor', 'F', 0.5)],
    outputs: [out('Geometry', 'G')],
  },
  {
    id: 'mirror',
    name: 'Mirror',
    category: 'Transform',
    help: 'Geometry mirrored in a plane.',
    inputs: [geo('Geometry', 'G'), { name: 'Plane', nick: 'P', default: { ...XY, z: [1, 0, 0] } as Plane, optional: true }],
    outputs: [out('Geometry', 'G')],
  },
  {
    id: 'array',
    name: 'Linear Array',
    category: 'Transform',
    help: 'Copies in a row.',
    inputs: [geo('Geometry', 'G'), { name: 'Direction', nick: 'D', default: vec([10, 0, 0]), optional: true }, num('Count', 'N', 5)],
    outputs: [out('Geometry', 'G')],
  },
  {
    id: 'polararray',
    name: 'Polar Array',
    category: 'Transform',
    help: 'Copies round a plane’s origin.',
    inputs: [geo('Geometry', 'G'), { name: 'Plane', nick: 'P', default: XY, optional: true }, num('Count', 'N', 6), num('Angle (radians)', 'A', 2 * Math.PI)],
    outputs: [out('Geometry', 'G')],
  },
  /* ------------------------------------------------------------ script -- */
  {
    id: 'script',
    name: 'JavaScript',
    category: 'Script',
    help: 'Your own code: x, y and z come in, whatever you put in "a" goes out (points as [x, y, z]).',
    inputs: [geo('x', 'x', 'list', true), geo('y', 'y', 'list', true), geo('z', 'z', 'list', true)],
    outputs: [out('a', 'a')],
  },
];

export const COMPONENT_BY_ID: ReadonlyMap<string, ComponentDef> = new Map(COMPONENTS.map((c) => [c.id, c]));

/* -------------------------------------------- async (solids, transforms) -- */

async function solveAsync(def: ComponentDef, a: readonly (Value | readonly Value[])[], node: NodeData, ctx: SolveContext): Promise<(Value | readonly Value[] | undefined)[]> {
  const brep = (o: OcShape): Value => ({ t: 'brep', b: o });
  const asBrep = async (v: Value): Promise<string> => {
    if (typeof v === 'object' && v.t === 'brep') return v.b.brep;
    if (typeof v === 'object' && v.t === 'srf') return (await ctx.occt<OcShape>('fromSurfaces', { surfaces: [v.s], solid: false })).brep;
    throw new Error('Expected a solid or a surface.');
  };
  switch (def.id) {
    case 'box': {
      const p = asPlane(a[0] as Value);
      const [x, y, z] = [asNumber(a[1] as Value) / 2, asNumber(a[2] as Value) / 2, asNumber(a[3] as Value) / 2];
      const b = await ctx.occt<OcShape>('box', { min: [p.o[0] - x, p.o[1] - y, p.o[2] - z], max: [p.o[0] + x, p.o[1] + y, p.o[2] + z] });
      return [brep(b)];
    }
    case 'sphere':
      return [brep(await ctx.occt<OcShape>('sphere', { center: asPoint(a[0] as Value), radius: asNumber(a[1] as Value) }))];
    case 'cylinder': {
      const p = asPlane(a[0] as Value);
      return [brep(await ctx.occt<OcShape>('cylinder', { base: p.o, axis: p.z, radius: asNumber(a[1] as Value), height: asNumber(a[2] as Value) }))];
    }
    case 'cone': {
      const p = asPlane(a[0] as Value);
      return [brep(await ctx.occt<OcShape>('cone', { base: p.o, axis: p.z, radius: asNumber(a[1] as Value), height: asNumber(a[2] as Value) }))];
    }
    case 'union': {
      const items = list(a[0] as Value[]);
      if (items.length < 2) return [items[0]];
      const all = await Promise.all(items.map(asBrep));
      return [brep(await ctx.occt<OcShape>('boolean', { a: all[0], b: all.slice(1), kind: 'union' }))];
    }
    case 'difference':
    case 'intersection': {
      const others = await Promise.all(list(a[1] as Value[]).map(asBrep));
      return [brep(await ctx.occt<OcShape>('boolean', { a: await asBrep(a[0] as Value), b: others, kind: def.id }))];
    }
    case 'fillet':
      return [brep(await ctx.occt<OcShape>('fillet', { brep: await asBrep(a[0] as Value), radius: asNumber(a[1] as Value), edges: [] }))];
    case 'cap':
      return [brep(await ctx.occt<OcShape>('fromSurfaces', { surfaces: list(a[0] as Value[]).map(asSurface), solid: true }))];
    case 'bbx': {
      const found = await ctx.occt<{ curves: NurbsCurve[]; points: Vec3[] }>('intersect', { items: [refOfValue(a[0] as Value), refOfValue(a[1] as Value)] });
      return [found.curves.map(crv), found.points.map(pt)];
    }
    case 'splitbrep': {
      const cut = await ctx.occt<{ curves: NurbsCurve[]; shapes: OcShape[] }>('split', { target: refOfValue(a[0] as Value), cutters: [refOfValue(a[1] as Value)], direction: [0, 0, 1], size: 1e4 });
      return [[...cut.curves.map(crv), ...cut.shapes.map(brep)]];
    }
    case 'caps': {
      const b = a[0] as Value;
      if (typeof b !== 'object' || b.t !== 'brep') throw new Error('Expected a polysurface.');
      const capped = await ctx.occt<{ shapes: OcShape[] }>('cap', { brep: b.b.brep });
      return [capped.shapes.map(brep)];
    }
    case 'debrep': {
      const b = a[0] as Value;
      const shape = typeof b === 'object' && b.t === 'brep' ? b.b : typeof b === 'object' && b.t === 'srf' ? await ctx.occt<OcShape>('fromSurfaces', { surfaces: [b.s], solid: false }) : null;
      if (!shape) throw new Error('Expected a surface or polysurface.');
      const faces = await ctx.occt<OcShape[]>('explode', { brep: shape.brep });
      const edges = await ctx.occt<NurbsCurve[]>('edgeCurves', { brep: shape.brep, edges: [...new Set(shape.mesh.edgeIds ?? shape.mesh.edges.map((_, i) => i))] });
      return [faces.map(brep), edges.map(crv)];
    }
    case 'move':
      return [await moveValue(a[0] as Value, translation(asVector(a[1] as Value)), ctx)];
    case 'rotate': {
      const p = asPlane(a[2] as Value);
      return [await moveValue(a[0] as Value, rotation(p.o, p.z, asNumber(a[1] as Value)), ctx)];
    }
    case 'scale':
      return [await moveValue(a[0] as Value, scaling(asPoint(a[1] as Value), asNumber(a[2] as Value)), ctx)];
    case 'mirror': {
      const p = asPlane(a[1] as Value);
      return [await moveValue(a[0] as Value, mirror(p.o, p.z), ctx)];
    }
    case 'array': {
      const d = asVector(a[1] as Value);
      const n = Math.max(1, Math.min(1000, Math.round(asNumber(a[2] as Value))));
      return [await Promise.all(Array.from({ length: n }, (_, i) => moveValue(a[0] as Value, translation(scale(d, i)), ctx)))];
    }
    case 'polararray': {
      const p = asPlane(a[1] as Value);
      const n = Math.max(1, Math.min(1000, Math.round(asNumber(a[2] as Value))));
      const total = asNumber(a[3] as Value);
      const step = Math.abs(total - 2 * Math.PI) < 1e-9 ? total / n : total / Math.max(1, n - 1);
      return [await Promise.all(Array.from({ length: n }, (_, i) => moveValue(a[0] as Value, rotation(p.o, p.z, step * i), ctx)))];
    }
    case 'script': {
      const plain = (v: Value | readonly Value[]) => list(v).map(toPlain);
      const result = await ctx.script(node.code ?? 'a = x;', { x: plain(a[0] as Value[]), y: plain(a[1] as Value[]), z: plain(a[2] as Value[]) });
      return [fromPlain(result)];
    }
  }
  throw new Error(`${def.name} cannot be worked out.`);
}

/** A value as the OpenCascade operations take it. */
function refOfValue(v: Value): { brep: string } | { surface: NurbsSurface } | { curve: NurbsCurve } {
  if (typeof v === 'object') {
    if (v.t === 'brep') return { brep: v.b.brep };
    if (v.t === 'srf') return { surface: v.s };
    if (v.t === 'crv') return { curve: v.c };
    if (v.t === 'line') return { curve: line(v.a, v.b) };
  }
  throw new Error(`Expected a curve, surface or polysurface, got ${describe(v)}.`);
}

/** Values as plain data for scripts (points as [x, y, z]). */
export function toPlain(v: Value): unknown {
  if (typeof v !== 'object') return v;
  if (v.t === 'pt' || v.t === 'vec') return [...(v.t === 'pt' ? v.p : v.v)];
  if (v.t === 'crv') return { degree: v.c.degree, points: v.c.points, weights: v.c.weights, knots: v.c.knots };
  return describe(v);
}

export function fromPlain(x: unknown): Value | Value[] {
  if (Array.isArray(x)) {
    if (x.length === 3 && x.every((n) => typeof n === 'number')) return pt(x as Vec3);
    return x.map((y) => fromPlain(y) as Value);
  }
  if (typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean') return x;
  if (x && typeof x === 'object' && Array.isArray((x as { points?: unknown }).points)) {
    const c = x as { degree?: number; points: Vec3[]; weights?: number[]; knots?: number[] };
    return crv(makeCurve(c.degree ?? 3, c.points, c.weights, c.knots));
  }
  return x === undefined || x === null ? '' : JSON.stringify(x);
}

/* ------------------------------------------------------------- solving -- */

export interface Wire {
  readonly from: { readonly node: string; readonly port: string };
  readonly to: { readonly node: string; readonly port: string };
}

export interface GraphNode {
  readonly id: string;
  readonly data: NodeData;
}

export interface Solution {
  readonly outputs: ReadonlyMap<string, readonly Tree[]>;
  readonly errors: ReadonlyMap<string, string>;
}

/** Matches item-access inputs the longest-list way within each branch. */
async function matchAndSolve(def: ComponentDef, inputs: readonly Tree[], node: NodeData, ctx: SolveContext): Promise<Tree[]> {
  const branchCount = Math.max(1, ...inputs.map((t) => t.length));
  const outs: Branch[][] = def.outputs.map(() => []);
  const lead = inputs.reduce<Tree>((best, t) => (t.length > best.length ? t : best), []);
  for (let b = 0; b < branchCount; b++) {
    const branches = inputs.map((t) => t[Math.min(b, t.length - 1)] ?? { path: [0], items: [] });
    const path = lead[b]?.path ?? [b];
    const itemCount = Math.max(1, ...def.inputs.map((p, i) => (p.access === 'list' ? 1 : (branches[i]?.items.length ?? 0))));
    const collected: Value[][] = def.outputs.map(() => []);
    for (let k = 0; k < itemCount; k++) {
      const args = def.inputs.map((p, i) => {
        const items = branches[i]?.items ?? [];
        if (p.access === 'list') return items;
        return items.length ? (items[Math.min(k, items.length - 1)] as Value) : (p.default as Value);
      });
      if (def.inputs.some((p, i) => !p.optional && p.default === undefined && (p.access === 'list' ? (args[i] as readonly Value[]).length === 0 : args[i] === undefined))) continue;
      const results = def.solve ? await def.solve(args, node) : await solveAsync(def, args, node, ctx);
      results.forEach((r, o) => {
        if (r === undefined) return;
        if (Array.isArray(r)) (collected[o] as Value[]).push(...(r as Value[]));
        else (collected[o] as Value[]).push(r as Value);
      });
    }
    collected.forEach((items, o) => {
      (outs[o] as Branch[]).push({ path, items });
    });
  }
  return outs;
}

export async function solveGraph(nodes: readonly GraphNode[], wires: readonly Wire[], ctx: SolveContext, order: readonly string[]): Promise<Solution> {
  const outputs = new Map<string, Tree[]>();
  const errors = new Map<string, string>();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const id of order) {
    const node = byId.get(id);
    if (!node) continue;
    const def = COMPONENT_BY_ID.get(node.data.type);
    if (!def) continue;
    try {
      if (def.source && (def.inputs.length === 0 || !wires.some((w) => w.to.node === id))) {
        outputs.set(id, def.source(node.data, ctx));
        continue;
      }
      const inputs: Tree[] = def.inputs.map((p) => {
        const feeding = wires.filter((w) => w.to.node === id && w.to.port === p.nick);
        const trees = feeding.map((w) => {
          const fromDef = COMPONENT_BY_ID.get(byId.get(w.from.node)?.data.type ?? '');
          const index = fromDef?.outputs.findIndex((o) => o.nick === w.from.port) ?? -1;
          return outputs.get(w.from.node)?.[index] ?? [];
        });
        if (!trees.length) return [];
        if (trees.length === 1) return trees[0] as Tree;
        // Several wires into one input: their branches merged path by path.
        const merged = new Map<string, Branch>();
        for (const t of trees)
          for (const b of t) {
            const key = pathKey(b.path);
            const old = merged.get(key);
            merged.set(key, { path: b.path, items: [...(old?.items ?? []), ...b.items] });
          }
        return [...merged.values()];
      });
      if (def.id === 'panel') {
        outputs.set(id, [inputs[0] ?? []]);
        continue;
      }
      outputs.set(id, def.trees ? def.trees(inputs, node.data) : await matchAndSolve(def, inputs, node.data, ctx));
    } catch (error) {
      errors.set(id, error instanceof Error ? error.message : String(error));
      outputs.set(
        id,
        def.outputs.map(() => []),
      );
    }
  }
  return { outputs, errors };
}

/** Everything a tree holds that can be seen, flattened. */
export function geometryOf(trees: readonly Tree[] | undefined): Value[] {
  return (trees ?? []).flatMap((t) => t.flatMap((b) => b.items.filter((v) => typeof v === 'object')));
}
