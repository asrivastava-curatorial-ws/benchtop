/**
 * Files out of NURBS Studio: IGES (rational B-spline curves 126 and surfaces 128, points 116),
 * OBJ (meshes and curves as lines), binary STL and DXF (3D polylines and faces).  STEP comes from
 * OpenCascade and 3DM from rhino3dm, in their workers.
 */
import type { Mesh, NurbsCurve, NurbsSurface, Vec3 } from './core';
import { curveDomain, curvePolyline, surfaceDomainU, surfaceDomainV } from './core';

/* ----------------------------------------------------------------- IGES -- */

/** A real number as IGES wants it: always with a decimal point, exponents with E. */
export function igesReal(x: number): string {
  if (!Number.isFinite(x)) return '0.';
  if (Math.abs(x) < 1e-300) return '0.';
  let s = Number(x.toPrecision(15)).toString().toUpperCase();
  if (!s.includes('.') && !s.includes('E')) s += '.';
  else if (!s.includes('.') && s.includes('E')) s = s.replace('E', '.E');
  return s;
}

const hollerith = (text: string) => `${text.length}H${text}`;

function seq(section: string, n: number): string {
  return `${section}${String(n).padStart(7, ' ')}`;
}

/** Splits tokens into lines of at most `width` characters, never breaking a token. */
function wrap(tokens: readonly string[], width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const t of tokens) {
    if (line.length + t.length > width && line) {
      lines.push(line);
      line = '';
    }
    line += t;
  }
  if (line) lines.push(line);
  return lines;
}

interface IgesEntity {
  readonly type: number;
  readonly form: number;
  readonly params: readonly (string | number)[];
  readonly label: string;
  readonly colour: number;
}

const flat = (curve: NurbsCurve): boolean => {
  if (curve.points.length < 3) return true;
  return false;
};

function curveEntity(c: NurbsCurve, label: string): IgesEntity {
  const K = c.points.length - 1;
  const M = c.degree;
  const polynomial = c.weights.every((w) => Math.abs(w - (c.weights[0] as number)) < 1e-12) ? 1 : 0;
  const [a, b] = curveDomain(c);
  const first = c.points[0] as Vec3;
  const last = c.points[K] as Vec3;
  const closed = Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]) < 1e-9 ? 1 : 0;
  const params: (string | number)[] = [126, K, M, flat(c) ? 1 : 0, closed, polynomial, 0];
  for (const k of c.knots) params.push(igesReal(k));
  for (const w of c.weights) params.push(igesReal(w));
  for (const p of c.points) params.push(igesReal(p[0]), igesReal(p[1]), igesReal(p[2]));
  params.push(igesReal(a), igesReal(b), igesReal(0), igesReal(0), igesReal(0));
  return { type: 126, form: 0, params, label, colour: 0 };
}

function surfaceEntity(s: NurbsSurface, label: string): IgesEntity {
  const K1 = s.points.length - 1;
  const K2 = (s.points[0] as Vec3[]).length - 1;
  const ws = s.weights.flat();
  const polynomial = ws.every((w) => Math.abs(w - (ws[0] as number)) < 1e-12) ? 1 : 0;
  const params: (string | number)[] = [128, K1, K2, s.degreeU, s.degreeV, 0, 0, polynomial, 0, 0];
  for (const k of s.knotsU) params.push(igesReal(k));
  for (const k of s.knotsV) params.push(igesReal(k));
  // u varies fastest.
  for (let j = 0; j <= K2; j++) for (let i = 0; i <= K1; i++) params.push(igesReal((s.weights[i] as number[])[j] as number));
  for (let j = 0; j <= K2; j++)
    for (let i = 0; i <= K1; i++) {
      const p = (s.points[i] as Vec3[])[j] as Vec3;
      params.push(igesReal(p[0]), igesReal(p[1]), igesReal(p[2]));
    }
  const [u0, u1] = surfaceDomainU(s);
  const [v0, v1] = surfaceDomainV(s);
  params.push(igesReal(u0), igesReal(u1), igesReal(v0), igesReal(v1));
  return { type: 128, form: 0, params, label, colour: 0 };
}

function pointEntity(p: Vec3, label: string): IgesEntity {
  return { type: 116, form: 0, params: [116, igesReal(p[0]), igesReal(p[1]), igesReal(p[2]), 0], label, colour: 0 };
}

export interface IgesInput {
  readonly curves?: readonly { readonly curve: NurbsCurve; readonly name?: string }[];
  readonly surfaces?: readonly { readonly surface: NurbsSurface; readonly name?: string }[];
  readonly points?: readonly { readonly point: Vec3; readonly name?: string }[];
}

/** An IGES 5.3 file (millimetres). */
export function writeIges(input: IgesInput, fileName = 'model.igs', at = new Date()): string {
  const entities: IgesEntity[] = [
    ...(input.points ?? []).map((p, i) => pointEntity(p.point, p.name ?? `PT${i + 1}`)),
    ...(input.curves ?? []).map((c, i) => curveEntity(c.curve, c.name ?? `CRV${i + 1}`)),
    ...(input.surfaces ?? []).map((s, i) => surfaceEntity(s.surface, s.name ?? `SRF${i + 1}`)),
  ];
  const stamp = at.toISOString().replace(/[-:]/g, '').replace('T', '.').slice(0, 15);
  const S = ['Made by Benchtop NURBS Studio.'];
  const global = [
    hollerith(','),
    hollerith(';'),
    hollerith('Benchtop'),
    hollerith(fileName),
    hollerith('Benchtop NURBS Studio'),
    hollerith('benchtop-iges 1'),
    '32',
    '38',
    '6',
    '308',
    '15',
    hollerith(fileName),
    '1.',
    '2',
    hollerith('MM'),
    '1',
    '0.',
    hollerith(stamp),
    '1.E-06',
    '0.',
    hollerith('Benchtop user'),
    hollerith(''),
    '11',
    '0',
    hollerith(stamp),
  ];
  const gTokens = global.map((g, i) => `${g}${i === global.length - 1 ? ';' : ','}`);
  const G = wrap(gTokens, 72);
  const D: string[] = [];
  const P: string[] = [];
  entities.forEach((e, n) => {
    const de = n * 2 + 1;
    const tokens = e.params.map((v, i) => `${v}${i === e.params.length - 1 ? ';' : ','}`);
    const lines = wrap(tokens, 64);
    const pStart = P.length + 1;
    for (const l of lines) P.push(`${l.padEnd(64, ' ')}${String(de).padStart(8, ' ')}`);
    const f = (v: string | number) => String(v).padStart(8, ' ');
    D.push(`${f(e.type)}${f(pStart)}${f(0)}${f(1)}${f(0)}${f(0)}${f(0)}${f(0)}${'00000000'}`);
    D.push(`${f(e.type)}${f(0)}${f(e.colour)}${f(lines.length)}${f(e.form)}${f(' ')}${f(' ')}${e.label.slice(0, 8).padStart(8, ' ')}${f(0)}`);
  });
  const out: string[] = [];
  for (const [section, lines] of [
    ['S', S],
    ['G', G],
    ['D', D],
    ['P', P],
  ] as const) {
    lines.forEach((l, i) => {
      out.push(`${l.padEnd(72, ' ')}${seq(section, i + 1)}`);
    });
  }
  out.push(
    `${`${seq('S', S.length).replace(/ /g, '0')}${seq('G', G.length).replace(/ /g, '0')}${seq('D', D.length).replace(/ /g, '0')}${seq('P', P.length).replace(/ /g, '0')}`.padEnd(72, ' ')}${seq('T', 1)}`,
  );
  return `${out.join('\r\n')}\r\n`;
}

/* ------------------------------------------------------------------ OBJ -- */

export interface MeshItem {
  readonly name: string;
  readonly mesh: Mesh;
}

export function writeObj(meshes: readonly MeshItem[], curves: readonly { readonly name: string; readonly curve: NurbsCurve }[] = []): string {
  const out: string[] = ['# Benchtop NURBS Studio'];
  let base = 1;
  for (const m of meshes) {
    out.push(`o ${m.name.replace(/\s+/g, '_') || 'object'}`);
    const pos = m.mesh.positions;
    const nor = m.mesh.normals;
    for (let i = 0; i < pos.length; i += 3) out.push(`v ${fmt(pos[i] as number)} ${fmt(pos[i + 1] as number)} ${fmt(pos[i + 2] as number)}`);
    for (let i = 0; i < nor.length; i += 3) out.push(`vn ${fmt(nor[i] as number)} ${fmt(nor[i + 1] as number)} ${fmt(nor[i + 2] as number)}`);
    const idx = m.mesh.indices;
    for (let i = 0; i < idx.length; i += 3) {
      const a = (idx[i] as number) + base;
      const b = (idx[i + 1] as number) + base;
      const c = (idx[i + 2] as number) + base;
      out.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
    }
    base += pos.length / 3;
  }
  for (const c of curves) {
    out.push(`o ${c.name.replace(/\s+/g, '_') || 'curve'}`);
    const pts = curvePolyline(c.curve);
    for (const p of pts) out.push(`v ${fmt(p[0])} ${fmt(p[1])} ${fmt(p[2])}`);
    out.push(`l ${pts.map((_, i) => base + i).join(' ')}`);
    base += pts.length;
  }
  return `${out.join('\n')}\n`;
}

const fmt = (x: number) => Number(x.toFixed(6)).toString();

/* ------------------------------------------------------------------ STL -- */

export function writeStl(meshes: readonly MeshItem[]): Uint8Array {
  const count = meshes.reduce((n, m) => n + m.mesh.indices.length / 3, 0);
  const buf = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buf);
  const header = 'Benchtop NURBS Studio binary STL';
  for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i));
  view.setUint32(80, count, true);
  let o = 84;
  for (const m of meshes) {
    const p = m.mesh.positions;
    const idx = m.mesh.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const a = (idx[t] as number) * 3;
      const b = (idx[t + 1] as number) * 3;
      const c = (idx[t + 2] as number) * 3;
      const ux = (p[b] as number) - (p[a] as number);
      const uy = (p[b + 1] as number) - (p[a + 1] as number);
      const uz = (p[b + 2] as number) - (p[a + 2] as number);
      const vx = (p[c] as number) - (p[a] as number);
      const vy = (p[c + 1] as number) - (p[a + 1] as number);
      const vz = (p[c + 2] as number) - (p[a + 2] as number);
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
      for (const v of [nx, ny, nz]) {
        view.setFloat32(o, v, true);
        o += 4;
      }
      for (const k of [a, b, c])
        for (let d = 0; d < 3; d++) {
          view.setFloat32(o, p[k + d] as number, true);
          o += 4;
        }
      view.setUint16(o, 0, true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}

/* ------------------------------------------------------------------ DXF -- */

export function writeDxf(meshes: readonly MeshItem[], curves: readonly { readonly name: string; readonly curve: NurbsCurve; readonly layer?: string }[]): string {
  const out: string[] = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
  for (const c of curves) {
    const layer = (c.layer ?? 'CURVES').replace(/[^A-Za-z0-9_-]/g, '_');
    out.push('0', 'POLYLINE', '8', layer, '66', '1', '70', '8');
    for (const p of curvePolyline(c.curve)) out.push('0', 'VERTEX', '8', layer, '10', fmt(p[0]), '20', fmt(p[1]), '30', fmt(p[2]), '70', '32');
    out.push('0', 'SEQEND', '8', layer);
  }
  for (const m of meshes) {
    const layer = m.name.replace(/[^A-Za-z0-9_-]/g, '_') || 'MESH';
    const p = m.mesh.positions;
    const idx = m.mesh.indices;
    for (let t = 0; t < idx.length; t += 3) {
      out.push('0', '3DFACE', '8', layer);
      const corners = [idx[t], idx[t + 1], idx[t + 2], idx[t + 2]] as number[];
      corners.forEach((k, i) => {
        out.push(`1${i}`, fmt(p[k * 3] as number), `2${i}`, fmt(p[k * 3 + 1] as number), `3${i}`, fmt(p[k * 3 + 2] as number));
      });
    }
  }
  out.push('0', 'ENDSEC', '0', 'EOF');
  return `${out.join('\n')}\n`;
}

/** Points, lines, curves (126) and surfaces (128) out of an IGES file; trims and transforms are left out. */
export function readIges(text: string): { curves: NurbsCurve[]; surfaces: NurbsSurface[]; points: Vec3[] } {
  const lines = text.split(/\r?\n/).filter((l) => l.length >= 73);
  const D = lines.filter((l) => l[72] === 'D');
  const P = lines.filter((l) => l[72] === 'P');
  const out = { curves: [] as NurbsCurve[], surfaces: [] as NurbsSurface[], points: [] as Vec3[] };
  for (let i = 0; i + 1 < D.length; i += 2) {
    const a = D[i] as string;
    const b = D[i + 1] as string;
    const type = Number(a.slice(0, 8));
    const start = Number(a.slice(8, 16));
    const count = Number(b.slice(24, 32));
    if (![110, 116, 126, 128].includes(type) || !(start > 0)) continue;
    const data = P.slice(start - 1, start - 1 + Math.max(1, count))
      .map((l) => l.slice(0, 64))
      .join('');
    const tokens = data
      .split(';')[0]
      ?.split(',')
      .map((t) => Number(t.trim().replace(/D/i, 'E'))) as number[];
    if (!tokens || tokens[0] !== type) continue;
    let k = 1;
    const next = () => tokens[k++] as number;
    try {
      if (type === 116) out.points.push([next(), next(), next()]);
      else if (type === 110) {
        const p: Vec3 = [next(), next(), next()];
        const q: Vec3 = [next(), next(), next()];
        out.curves.push({ degree: 1, knots: [0, 0, 1, 1], points: [p, q], weights: [1, 1] });
      } else if (type === 126) {
        const K = next();
        const M = next();
        k += 4;
        const knots = Array.from({ length: K + M + 2 }, next);
        const weights = Array.from({ length: K + 1 }, next);
        const points = Array.from({ length: K + 1 }, () => [next(), next(), next()] as Vec3);
        out.curves.push({ degree: M, knots, points, weights });
      } else if (type === 128) {
        const K1 = next();
        const K2 = next();
        const M1 = next();
        const M2 = next();
        k += 5;
        const knotsU = Array.from({ length: K1 + M1 + 2 }, next);
        const knotsV = Array.from({ length: K2 + M2 + 2 }, next);
        const w: number[] = Array.from({ length: (K1 + 1) * (K2 + 1) }, next);
        const p: Vec3[] = Array.from({ length: (K1 + 1) * (K2 + 1) }, () => [next(), next(), next()] as Vec3);
        const points: Vec3[][] = [];
        const weights: number[][] = [];
        for (let u = 0; u <= K1; u++) {
          points.push(Array.from({ length: K2 + 1 }, (_, v) => p[v * (K1 + 1) + u] as Vec3));
          weights.push(Array.from({ length: K2 + 1 }, (_, v) => w[v * (K1 + 1) + u] as number));
        }
        out.surfaces.push({ degreeU: M1, degreeV: M2, knotsU, knotsV, points, weights });
      }
    } catch {
      // An entity this reader cannot follow is left out.
    }
  }
  return out;
}
