/** A small FDM slicer: STL in, layer outlines, perimeters, line infill and G-code out. */
import { ToolError } from './errors';

export type Tri = [number, number, number, number, number, number, number, number, number];
export type Loop = [number, number][];

export function parseStl(bytes: Uint8Array): Tri[] {
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 512)));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const binaryCount = bytes.length >= 84 ? view.getUint32(80, true) : -1;
  if (binaryCount >= 0 && 84 + binaryCount * 50 === bytes.length) {
    const tris: Tri[] = [];
    for (let i = 0; i < binaryCount; i++) {
      const at = 84 + i * 50 + 12;
      tris.push(Array.from({ length: 9 }, (_, k) => view.getFloat32(at + k * 4, true)) as Tri);
    }
    return tris;
  }
  if (!/^\s*solid/i.test(head)) throw new ToolError('This is neither a binary nor an ASCII STL file.');
  const text = new TextDecoder().decode(bytes);
  const nums = [...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  const tris: Tri[] = [];
  for (let i = 0; i + 2 < nums.length; i += 3) tris.push([...(nums[i] as number[]), ...(nums[i + 1] as number[]), ...(nums[i + 2] as number[])] as Tri);
  if (!tris.length) throw new ToolError('The STL file has no triangles.');
  return tris;
}

export function bounds(tris: Tri[]): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const t of tris)
    for (let k = 0; k < 9; k++) {
      const axis = k % 3;
      min[axis] = Math.min(min[axis] as number, t[k] as number);
      max[axis] = Math.max(max[axis] as number, t[k] as number);
    }
  return { min, max };
}

/** Cuts the mesh at height z and joins the pieces into closed loops. */
export function sliceAt(tris: Tri[], z: number): Loop[] {
  const segs: [[number, number], [number, number]][] = [];
  for (const t of tris) {
    const pts: [number, number][] = [];
    for (const [a, b] of [
      [0, 3],
      [3, 6],
      [6, 0],
    ] as const) {
      const za = t[a + 2] as number;
      const zb = t[b + 2] as number;
      if ((za < z && zb >= z) || (zb < z && za >= z)) {
        const f = (z - za) / (zb - za);
        pts.push([(t[a] as number) + f * ((t[b] as number) - (t[a] as number)), (t[a + 1] as number) + f * ((t[b + 1] as number) - (t[a + 1] as number))]);
      }
    }
    if (pts.length === 2) segs.push([pts[0] as [number, number], pts[1] as [number, number]]);
  }
  const key = (p: [number, number]) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)}`;
  const byStart = new Map<string, number[]>();
  segs.forEach((s, i) => {
    for (const p of s) byStart.set(key(p), [...(byStart.get(key(p)) ?? []), i]);
  });
  const used = new Uint8Array(segs.length);
  const loops: Loop[] = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const s = segs[i] as [[number, number], [number, number]];
    const loop: Loop = [s[0], s[1]];
    let end = s[1];
    for (let guard = 0; guard < segs.length; guard++) {
      const next = (byStart.get(key(end)) ?? []).find((j) => !used[j]);
      if (next === undefined) break;
      used[next] = 1;
      const n = segs[next] as [[number, number], [number, number]];
      end = key(n[0]) === key(end) ? n[1] : n[0];
      if (key(end) === key(loop[0] as [number, number])) break;
      loop.push(end);
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

export const area = (loop: Loop): number => {
  let a = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i] as [number, number];
    const q = loop[(i + 1) % loop.length] as [number, number];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
};

const inside = (p: [number, number], loops: Loop[]): boolean => {
  let c = false;
  for (const loop of loops)
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i] as [number, number];
      const b = loop[j] as [number, number];
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
  return c;
};

/**
 * Moves every edge of a loop `d` towards the material (inwards for outlines, outwards
 * for holes), joining neighbours at their intersection.  Simple, and right for the
 * modest offsets of perimeters; tiny loops that collapse are dropped.
 */
export function offsetLoop(loop: Loop, d: number, all: Loop[]): Loop | null {
  const n = loop.length;
  if (n < 3) return null;
  const sign = area(loop) > 0 ? 1 : -1; // counter-clockwise outlines: material on the left
  const out: Loop = [];
  for (let i = 0; i < n; i++) {
    const p0 = loop[(i - 1 + n) % n] as [number, number];
    const p1 = loop[i] as [number, number];
    const p2 = loop[(i + 1) % n] as [number, number];
    const e1 = [p1[0] - p0[0], p1[1] - p0[1]];
    const e2 = [p2[0] - p1[0], p2[1] - p1[1]];
    const l1 = Math.hypot(e1[0] as number, e1[1] as number) || 1;
    const l2 = Math.hypot(e2[0] as number, e2[1] as number) || 1;
    const n1 = [(-(e1[1] as number) / l1) * sign, ((e1[0] as number) / l1) * sign];
    const n2 = [(-(e2[1] as number) / l2) * sign, ((e2[0] as number) / l2) * sign];
    const bis = [(n1[0] as number) + (n2[0] as number), (n1[1] as number) + (n2[1] as number)];
    const bl = Math.hypot(bis[0] as number, bis[1] as number) || 1;
    const cos = ((bis[0] as number) * (n1[0] as number) + (bis[1] as number) * (n1[1] as number)) / bl;
    const len = d / Math.max(0.3, cos);
    out.push([p1[0] + ((bis[0] as number) / bl) * len, p1[1] + ((bis[1] as number) / bl) * len]);
  }
  // Collapsed or turned inside out: drop it.
  if (Math.sign(area(out)) !== Math.sign(area(loop)) || Math.abs(area(out)) < d * d) return null;
  if (!out.every((p) => inside(p, all))) {
    // Allow points that are only just outside because of rounding.
    const bad = out.filter((p) => !inside(p, all)).length;
    if (bad > out.length / 3) return null;
  }
  return out;
}

/** Straight infill lines at `angle` degrees, `spacing` apart, clipped to the area inside `loops`. */
export function infillLines(loops: Loop[], spacing: number, angle: number): [[number, number], [number, number]][] {
  if (!loops.length || spacing <= 0) return [];
  const a = (angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const rot = (p: [number, number]): [number, number] => [p[0] * cos + p[1] * sin, -p[0] * sin + p[1] * cos];
  const back = (p: [number, number]): [number, number] => [p[0] * cos - p[1] * sin, p[0] * sin + p[1] * cos];
  const r = loops.map((l) => l.map(rot));
  const ys = r.flat().map((p) => p[1]);
  const out: [[number, number], [number, number]][] = [];
  let flip = false;
  for (let y = Math.min(...ys) + spacing / 2; y < Math.max(...ys); y += spacing) {
    const xs: number[] = [];
    for (const loop of r)
      for (let i = 0; i < loop.length; i++) {
        const p = loop[i] as [number, number];
        const q = loop[(i + 1) % loop.length] as [number, number];
        if (p[1] > y !== q[1] > y) xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
      }
    xs.sort((m, n) => m - n);
    const row: [[number, number], [number, number]][] = [];
    for (let i = 0; i + 1 < xs.length; i += 2) if ((xs[i + 1] as number) - (xs[i] as number) > spacing * 0.2) row.push([back([xs[i] as number, y]), back([xs[i + 1] as number, y])]);
    if (flip) {
      row.reverse();
      for (const s of row) s.reverse();
    }
    out.push(...row);
    flip = !flip;
  }
  return out;
}

export interface SliceSettings {
  layer: number;
  nozzle: number;
  perimeters: number;
  infill: number;
  speed: number;
  travel: number;
  filament: number;
  hotend: number;
  bed: number;
  retract: number;
}

export interface Layer {
  z: number;
  outlines: Loop[];
  perimeters: Loop[];
  infill: [[number, number], [number, number]][];
}

export interface SliceResult {
  layers: Layer[];
  gcode: string;
  filamentMm: number;
  seconds: number;
  size: [number, number, number];
}

export function slice(tris: Tri[], s: SliceSettings, centre: [number, number] = [110, 110]): SliceResult {
  const { min, max } = bounds(tris);
  const height = max[2] - min[2];
  if (!(height > 0)) throw new ToolError('The model is flat.');
  const count = Math.floor(height / s.layer);
  if (count > 4000) throw new ToolError(`That is ${count} layers; use a thicker layer or a smaller model.`);
  const dx = centre[0] - (min[0] + max[0]) / 2;
  const dy = centre[1] - (min[1] + max[1]) / 2;
  const moved = tris.map((t) => t.map((v, k) => v + (k % 3 === 0 ? dx : k % 3 === 1 ? dy : -min[2])) as Tri);
  const eArea = s.layer * s.nozzle;
  const fArea = Math.PI * (s.filament / 2) ** 2;
  const lines: string[] = [
    '; Benchtop slicer: perimeters and line infill',
    `; layer ${s.layer} mm, nozzle ${s.nozzle} mm, ${s.perimeters} perimeters, ${s.infill}% infill`,
    `M140 S${s.bed}`,
    `M104 S${s.hotend}`,
    'G28',
    `M190 S${s.bed}`,
    `M109 S${s.hotend}`,
    'G21',
    'G90',
    'M82',
    'G92 E0',
    'G1 Z5 F3000',
  ];
  let e = 0;
  let filament = 0;
  let seconds = 0;
  let at: [number, number] = [0, 0];
  const f = (n: number) => Number(n.toFixed(3));
  const travel = (p: [number, number]) => {
    const d = Math.hypot(p[0] - at[0], p[1] - at[1]);
    if (d > 2 && s.retract > 0) lines.push(`G1 E${f(e - s.retract)} F2400`);
    lines.push(`G0 X${f(p[0])} Y${f(p[1])} F${s.travel * 60}`);
    if (d > 2 && s.retract > 0) lines.push(`G1 E${f(e)} F2400`);
    seconds += d / s.travel;
    at = p;
  };
  const extrude = (p: [number, number], speed: number) => {
    const d = Math.hypot(p[0] - at[0], p[1] - at[1]);
    const de = (d * eArea) / fArea;
    e += de;
    filament += de;
    lines.push(`G1 X${f(p[0])} Y${f(p[1])} E${f(e)} F${speed * 60}`);
    seconds += d / speed;
    at = p;
  };
  const layers: Layer[] = [];
  for (let k = 0; k < count; k++) {
    const z = s.layer * (k + 1);
    const outlines = sliceAt(moved, z - s.layer / 2).filter((l) => Math.abs(area(l)) > s.nozzle * s.nozzle);
    const perimeters: Loop[] = [];
    let innermost = outlines;
    for (let p = 0; p < s.perimeters; p++) {
      const next = innermost.map((l) => offsetLoop(l, p === 0 ? s.nozzle / 2 : s.nozzle, innermost)).filter((l): l is Loop => l !== null);
      perimeters.push(...next);
      innermost = next;
    }
    const solid = k < 3 || k >= count - 3;
    const infillInner = innermost.map((l) => offsetLoop(l, s.nozzle / 2, innermost)).filter((l): l is Loop => l !== null);
    const spacing = solid ? s.nozzle : s.infill > 0 ? s.nozzle / (s.infill / 100) : 0;
    const infill = spacing ? infillLines(infillInner, spacing, k % 2 ? 135 : 45) : [];
    layers.push({ z, outlines, perimeters, infill });
    lines.push(`; LAYER ${k + 1} of ${count}`, `G1 Z${f(z)} F600`);
    const speed = k === 0 ? s.speed / 2 : s.speed;
    for (const loop of perimeters) {
      travel(loop[0] as [number, number]);
      for (const p of loop.slice(1)) extrude(p, speed * 0.8);
      extrude(loop[0] as [number, number], speed * 0.8);
    }
    for (const [a, b] of infill) {
      travel(a);
      extrude(b, speed);
    }
  }
  lines.push('; end', `G1 E${f(e - s.retract)} F2400`, `G1 Z${f(height + 10)} F600`, 'G0 X0 Y200 F6000', 'M104 S0', 'M140 S0', 'M84');
  return { layers, gcode: `${lines.join('\n')}\n`, filamentMm: filament, seconds, size: [max[0] - min[0], max[1] - min[1], height] };
}

/** A 20 mm truncated pyramid with a square hole, as ASCII STL. */
export function sampleStl(): string {
  const quad = (a: number[], b: number[], c: number[], d: number[]) => [
    [a, b, c],
    [a, c, d],
  ];
  const v = (x: number, y: number, z: number) => [x, y, z];
  const B = 10;
  const T = 6;
  const Hh = 3;
  const Z = 12;
  const faces = [
    // outer sides
    ...quad(v(-B, -B, 0), v(B, -B, 0), v(T, -T, Z), v(-T, -T, Z)),
    ...quad(v(B, -B, 0), v(B, B, 0), v(T, T, Z), v(T, -T, Z)),
    ...quad(v(B, B, 0), v(-B, B, 0), v(-T, T, Z), v(T, T, Z)),
    ...quad(v(-B, B, 0), v(-B, -B, 0), v(-T, -T, Z), v(-T, T, Z)),
    // hole walls (facing inwards)
    ...quad(v(-Hh, -Hh, 0), v(-Hh, -Hh, Z), v(Hh, -Hh, Z), v(Hh, -Hh, 0)),
    ...quad(v(Hh, -Hh, 0), v(Hh, -Hh, Z), v(Hh, Hh, Z), v(Hh, Hh, 0)),
    ...quad(v(Hh, Hh, 0), v(Hh, Hh, Z), v(-Hh, Hh, Z), v(-Hh, Hh, 0)),
    ...quad(v(-Hh, Hh, 0), v(-Hh, Hh, Z), v(-Hh, -Hh, Z), v(-Hh, -Hh, 0)),
    // top and bottom rings
    ...quad(v(-T, -T, Z), v(T, -T, Z), v(Hh, -Hh, Z), v(-Hh, -Hh, Z)),
    ...quad(v(T, -T, Z), v(T, T, Z), v(Hh, Hh, Z), v(Hh, -Hh, Z)),
    ...quad(v(T, T, Z), v(-T, T, Z), v(-Hh, Hh, Z), v(Hh, Hh, Z)),
    ...quad(v(-T, T, Z), v(-T, -T, Z), v(-Hh, -Hh, Z), v(-Hh, Hh, Z)),
    ...quad(v(-B, -B, 0), v(-Hh, -Hh, 0), v(Hh, -Hh, 0), v(B, -B, 0)),
    ...quad(v(B, -B, 0), v(Hh, -Hh, 0), v(Hh, Hh, 0), v(B, B, 0)),
    ...quad(v(B, B, 0), v(Hh, Hh, 0), v(-Hh, Hh, 0), v(-B, B, 0)),
    ...quad(v(-B, B, 0), v(-Hh, Hh, 0), v(-Hh, -Hh, 0), v(-B, -B, 0)),
  ];
  return `solid frustum\n${faces.map((t) => `facet normal 0 0 0\n outer loop\n${t.map((p) => `  vertex ${p.join(' ')}`).join('\n')}\n endloop\nendfacet`).join('\n')}\nendsolid frustum\n`;
}
