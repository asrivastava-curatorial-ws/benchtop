/**
 * SubD for NURBS Studio: a cage of quads smoothed by Catmull–Clark subdivision, with creased
 * (sharp) edges kept sharp.  The cage is edited; the smooth surface is what is shown and saved.
 */
import { add, cross, scale, sub, unit, type Vec3 } from './core';

export interface Cage {
  readonly vertices: readonly Vec3[];
  /** Faces as lists of vertex indices (quads, but any polygon works). */
  readonly faces: readonly (readonly number[])[];
  /** Edges kept sharp, as "a-b" with a < b. */
  readonly creases?: readonly string[];
}

export const edgeKey = (a: number, b: number): string => (a < b ? `${a}-${b}` : `${b}-${a}`);

/** One round of Catmull–Clark subdivision. */
export function subdivide(cage: Cage): Cage {
  const V = cage.vertices;
  const sharp = new Set(cage.creases ?? []);
  const facePoints = cage.faces.map((f) =>
    scale(
      f.reduce<Vec3>((s, i) => add(s, V[i] as Vec3), [0, 0, 0]),
      1 / f.length,
    ),
  );
  const edgeFaces = new Map<string, number[]>();
  cage.faces.forEach((f, fi) => {
    f.forEach((a, k) => {
      const key = edgeKey(a, f[(k + 1) % f.length] as number);
      const list = edgeFaces.get(key) ?? [];
      list.push(fi);
      edgeFaces.set(key, list);
    });
  });
  const out: Vec3[] = [];
  const vertexIndex = new Map<number, number>();
  const edgeIndex = new Map<string, number>();
  const faceIndex: number[] = [];
  // Edge points: midpoint and the two face points, or just the midpoint on borders and creases.
  for (const [key, faces] of edgeFaces) {
    const [a, b] = key.split('-').map(Number) as [number, number];
    const mid = scale(add(V[a] as Vec3, V[b] as Vec3), 0.5);
    const p = faces.length === 2 && !sharp.has(key) ? scale(add(add(V[a] as Vec3, V[b] as Vec3), add(facePoints[faces[0] as number] as Vec3, facePoints[faces[1] as number] as Vec3)), 0.25) : mid;
    edgeIndex.set(key, out.length);
    out.push(p);
  }
  // Vertex points.
  const neighbours = V.map(() => new Set<number>());
  const vertexFaces = V.map(() => [] as number[]);
  cage.faces.forEach((f, fi) => {
    f.forEach((a, k) => {
      (neighbours[a] as Set<number>).add(f[(k + 1) % f.length] as number);
      (neighbours[a] as Set<number>).add(f[(k + f.length - 1) % f.length] as number);
      (vertexFaces[a] as number[]).push(fi);
    });
  });
  V.forEach((v, i) => {
    const ns = [...(neighbours[i] as Set<number>)];
    const hard = ns.filter((n) => {
      const key = edgeKey(i, n);
      return (edgeFaces.get(key)?.length ?? 0) < 2 || sharp.has(key);
    });
    let p: Vec3;
    if (hard.length >= 3) p = v;
    else if (hard.length === 2) p = scale(add(add(scale(v, 6), V[hard[0] as number] as Vec3), V[hard[1] as number] as Vec3), 1 / 8);
    else {
      const n = ns.length;
      const F = scale(
        (vertexFaces[i] as number[]).reduce<Vec3>((s, f) => add(s, facePoints[f] as Vec3), [0, 0, 0]),
        1 / Math.max(1, (vertexFaces[i] as number[]).length),
      );
      const R = scale(
        ns.reduce<Vec3>((s, nb) => add(s, scale(add(v, V[nb] as Vec3), 0.5)), [0, 0, 0]),
        1 / Math.max(1, n),
      );
      p = n >= 3 ? scale(add(add(F, scale(R, 2)), scale(v, n - 3)), 1 / n) : v;
    }
    vertexIndex.set(i, out.length);
    out.push(p);
  });
  facePoints.forEach((fp) => {
    faceIndex.push(out.length);
    out.push(fp);
  });
  const faces: number[][] = [];
  cage.faces.forEach((f, fi) => {
    f.forEach((a, k) => {
      const next = f[(k + 1) % f.length] as number;
      const prev = f[(k + f.length - 1) % f.length] as number;
      faces.push([vertexIndex.get(a) as number, edgeIndex.get(edgeKey(a, next)) as number, faceIndex[fi] as number, edgeIndex.get(edgeKey(prev, a)) as number]);
    });
  });
  // Creases carry on along both halves of each sharp edge.
  const creases: string[] = [];
  for (const key of sharp) {
    const [a, b] = key.split('-').map(Number) as [number, number];
    const m = edgeIndex.get(key);
    if (m === undefined) continue;
    creases.push(edgeKey(vertexIndex.get(a) as number, m), edgeKey(m, vertexIndex.get(b) as number));
  }
  return { vertices: out, faces, creases };
}

export function smooth(cage: Cage, levels: number): Cage {
  let c = cage;
  for (let i = 0; i < levels; i++) c = subdivide(c);
  return c;
}

/** A box cage with `n` divisions a side. */
export function boxCage(min: Vec3, max: Vec3, n = 1): Cage {
  const vertices: Vec3[] = [];
  const index = new Map<string, number>();
  const at = (x: number, y: number, z: number): number => {
    const key = `${x},${y},${z}`;
    let i = index.get(key);
    if (i === undefined) {
      i = vertices.length;
      index.set(key, i);
      vertices.push([min[0] + ((max[0] - min[0]) * x) / n, min[1] + ((max[1] - min[1]) * y) / n, min[2] + ((max[2] - min[2]) * z) / n]);
    }
    return i;
  };
  const faces: number[][] = [];
  for (let a = 0; a < n; a++)
    for (let b = 0; b < n; b++) {
      faces.push([at(a, b, 0), at(a, b + 1, 0), at(a + 1, b + 1, 0), at(a + 1, b, 0)]);
      faces.push([at(a, b, n), at(a + 1, b, n), at(a + 1, b + 1, n), at(a, b + 1, n)]);
      faces.push([at(a, 0, b), at(a + 1, 0, b), at(a + 1, 0, b + 1), at(a, 0, b + 1)]);
      faces.push([at(a, n, b), at(a, n, b + 1), at(a + 1, n, b + 1), at(a + 1, n, b)]);
      faces.push([at(0, a, b), at(0, a, b + 1), at(0, a + 1, b + 1), at(0, a + 1, b)]);
      faces.push([at(n, a, b), at(n, a + 1, b), at(n, a + 1, b + 1), at(n, a, b + 1)]);
    }
  return { vertices, faces };
}

/** A flat cage of n × m quads. */
export function planeCage(min: Vec3, max: Vec3, n = 4, m = 4): Cage {
  const vertices: Vec3[] = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) vertices.push([min[0] + ((max[0] - min[0]) * i) / n, min[1] + ((max[1] - min[1]) * j) / m, min[2]]);
  const faces: number[][] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) faces.push([i * (m + 1) + j, (i + 1) * (m + 1) + j, (i + 1) * (m + 1) + j + 1, i * (m + 1) + j + 1]);
  return { vertices, faces };
}

/** Triangles and smooth normals of a cage, for drawing and saving. */
export function cageMesh(cage: Cage): { positions: Float32Array; normals: Float32Array; indices: Uint32Array } {
  const positions = new Float32Array(cage.vertices.length * 3);
  cage.vertices.forEach((v, i) => {
    positions.set(v, i * 3);
  });
  const normals = new Float32Array(cage.vertices.length * 3);
  const tris: number[] = [];
  for (const f of cage.faces) {
    for (let k = 1; k + 1 < f.length; k++) tris.push(f[0] as number, f[k] as number, f[k + 1] as number);
    const n = unit(
      cross(sub(cage.vertices[f[1] as number] as Vec3, cage.vertices[f[0] as number] as Vec3), sub(cage.vertices[f[f.length - 1] as number] as Vec3, cage.vertices[f[0] as number] as Vec3)),
    );
    for (const i of f) {
      normals[i * 3] = (normals[i * 3] as number) + n[0];
      normals[i * 3 + 1] = (normals[i * 3 + 1] as number) + n[1];
      normals[i * 3 + 2] = (normals[i * 3 + 2] as number) + n[2];
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i] as number, normals[i + 1] as number, normals[i + 2] as number) || 1;
    normals[i] = (normals[i] as number) / l;
    normals[i + 1] = (normals[i + 1] as number) / l;
    normals[i + 2] = (normals[i + 2] as number) / l;
  }
  return { positions, normals, indices: new Uint32Array(tris) };
}
