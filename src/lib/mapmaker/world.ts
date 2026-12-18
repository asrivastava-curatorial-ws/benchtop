/**
 * Fantasy and history worlds for the Map Maker: a seeded height field with continents and islands,
 * rivers that run downhill to the sea, realms grown from their capitals, places and names — all on a
 * grid of cells, which is also the coordinate system of everything drawn on the map.  A "history"
 * world uses the real Earth instead: 720 × 360 cells of half a degree, so x = (lon + 180) × 2 and
 * y = (90 − lat) × 2.
 */

/* ------------------------------------------------------------------ random -- */

/** A small, fast seeded generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise on a lattice, from a seed. */
export function valueNoise(seed: number): (x: number, y: number) => number {
  const perm = new Uint16Array(512);
  const values = new Float32Array(256);
  const r = rng(seed);
  for (let i = 0; i < 256; i++) {
    perm[i] = i;
    values[i] = r() * 2 - 1;
  }
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = perm[i] as number;
    perm[i] = perm[j] as number;
    perm[j] = t;
  }
  for (let i = 0; i < 256; i++) perm[256 + i] = perm[i] as number;
  const at = (x: number, y: number) => values[perm[(perm[x & 255] as number) + (y & 255)] as number] as number;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const u = fade(x - xi);
    const v = fade(y - yi);
    const a = at(xi, yi) + u * (at(xi + 1, yi) - at(xi, yi));
    const b = at(xi, yi + 1) + u * (at(xi + 1, yi + 1) - at(xi, yi + 1));
    return a + v * (b - a);
  };
}

/** Fractal noise: octaves of value noise, each finer and fainter. */
export function fbm(noise: (x: number, y: number) => number, x: number, y: number, octaves: number, roughness: number): number {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * freq, y * freq);
    norm += amp;
    amp *= roughness;
    freq *= 2;
  }
  return sum / norm;
}

/* ------------------------------------------------------------------- terrain -- */

export interface Terrain {
  readonly width: number;
  readonly height: number;
  /** Height of each cell, row by row: below 0 is sea. */
  readonly heights: Float32Array;
}

export interface TerrainSettings {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  /** Share of the map that is land, 0.1 to 0.8. */
  readonly land: number;
  /** 0.35 (smooth) to 0.65 (ragged). */
  readonly roughness: number;
  /** Fewer, larger land masses as this rises (1 to 6). */
  readonly scale: number;
}

export const DEFAULT_TERRAIN: TerrainSettings = { seed: 1729, width: 240, height: 150, land: 0.38, roughness: 0.52, scale: 2.4 };

/** A height field with the requested share of land, lower towards the edges so the map ends in sea. */
export function makeTerrain(s: TerrainSettings): Terrain {
  const { width: w, height: h } = s;
  const n = valueNoise(s.seed);
  const warp = valueNoise(s.seed ^ 0x5bd1e995);
  const raw = new Float32Array(w * h);
  const freq = s.scale / Math.max(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const wx = x + 18 * fbm(warp, x * freq * 1.7, y * freq * 1.7, 3, 0.5);
      const wy = y + 18 * fbm(warp, x * freq * 1.7 + 31.4, y * freq * 1.7 + 17.2, 3, 0.5);
      const e = fbm(n, wx * freq * 4, wy * freq * 4, 6, s.roughness);
      const dx = (2 * x) / (w - 1) - 1;
      const dy = (2 * y) / (h - 1) - 1;
      const edge = Math.max(Math.abs(dx), Math.abs(dy));
      raw[y * w + x] = e - 0.55 * Math.max(0, edge - 0.55) ** 2 * 4;
    }
  }
  // Sea level at the quantile that leaves the requested share of land.
  const sorted = Float32Array.from(raw).sort();
  const sea = sorted[Math.floor((1 - Math.min(0.85, Math.max(0.05, s.land))) * (sorted.length - 1))] as number;
  const top = (sorted[sorted.length - 1] as number) - sea || 1;
  const bottom = sea - (sorted[0] as number) || 1;
  const heights = new Float32Array(w * h);
  for (let i = 0; i < raw.length; i++) {
    const v = (raw[i] as number) - sea;
    heights[i] = v >= 0 ? v / top : v / bottom;
  }
  return { width: w, height: h, heights };
}

/** Raises (positive) or lowers the land around a point, falling off smoothly to the brush's edge. */
export function brush(t: Terrain, cx: number, cy: number, radius: number, amount: number): void {
  const r = Math.max(1, radius);
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(t.height - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(t.width - 1, Math.ceil(cx + r)); x++) {
      const d = Math.hypot(x - cx, y - cy) / r;
      if (d >= 1) continue;
      const i = y * t.width + x;
      const fall = (1 - d * d) ** 2;
      t.heights[i] = Math.max(-1, Math.min(1, (t.heights[i] as number) + amount * fall));
    }
  }
}

/** A binary min-heap of cell indices, each with the key it had when pushed. */
class CellHeap {
  private readonly items: number[] = [];
  private readonly keys: number[] = [];
  constructor(private readonly key: Float32Array) {}
  get size(): number {
    return this.items.length;
  }
  private swap(a: number, b: number): void {
    const { items, keys } = this;
    [items[a], items[b]] = [items[b] as number, items[a] as number];
    [keys[a], keys[b]] = [keys[b] as number, keys[a] as number];
  }
  push(i: number): void {
    const { items, keys } = this;
    items.push(i);
    keys.push(this.key[i] as number);
    let k = items.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if ((keys[p] as number) <= (keys[k] as number)) break;
      this.swap(p, k);
      k = p;
    }
  }
  pop(): number {
    const { items, keys } = this;
    const top = items[0] as number;
    const lastItem = items.pop() as number;
    const lastKey = keys.pop() as number;
    if (items.length) {
      items[0] = lastItem;
      keys[0] = lastKey;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < items.length && (keys[l] as number) < (keys[m] as number)) m = l;
        if (r < items.length && (keys[r] as number) < (keys[m] as number)) m = r;
        if (m === k) break;
        this.swap(m, k);
        k = m;
      }
    }
    return top;
  }
}

/* -------------------------------------------------------------------- rivers -- */

export interface Polyline {
  readonly points: readonly (readonly [number, number])[];
  /** Line width in cells (rivers widen downstream). */
  readonly width: number;
}

const NEIGHBOURS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, -1],
  [1, -1],
  [-1, 1],
] as const;

/**
 * Rivers: water flows from every land cell to its lowest neighbour (pits are filled first so it always
 * reaches the sea); cells that gather enough of it become rivers, traced from their springs to the coast.
 */
export function makeRivers(t: Terrain, amount = 1): Polyline[] {
  const { width: w, height: h } = t;
  const n = w * h;
  // Fill pits (priority flood) so every land cell drains to the sea.
  const filled = Float32Array.from(t.heights);
  const done = new Uint8Array(n);
  const heap = new CellHeap(filled);
  const push = (i: number) => heap.push(i);
  const pop = () => heap.pop();
  for (let i = 0; i < n; i++) {
    const x = i % w;
    const y = Math.floor(i / w);
    if ((t.heights[i] as number) < 0 || x === 0 || y === 0 || x === w - 1 || y === h - 1) {
      done[i] = 1;
      push(i);
    }
  }
  while (heap.size) {
    const i = pop();
    const x = i % w;
    const y = Math.floor(i / w);
    for (const [dx, dy] of NEIGHBOURS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (done[j]) continue;
      done[j] = 1;
      filled[j] = Math.max(filled[j] as number, (filled[i] as number) + 1e-5);
      push(j);
    }
  }
  // Each land cell drains to its lowest neighbour.
  const down = new Int32Array(n).fill(-1);
  const order: number[] = [];
  for (let i = 0; i < n; i++) {
    if ((t.heights[i] as number) < 0) continue;
    order.push(i);
    const x = i % w;
    const y = Math.floor(i / w);
    let best = -1;
    let lowest = filled[i] as number;
    for (const [dx, dy] of NEIGHBOURS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if ((filled[j] as number) < lowest) {
        lowest = filled[j] as number;
        best = j;
      }
    }
    down[i] = best;
  }
  order.sort((a, b) => (filled[b] as number) - (filled[a] as number));
  const flow = new Float32Array(n);
  for (const i of order) {
    flow[i] = (flow[i] as number) + 1;
    const d = down[i] as number;
    if (d >= 0) flow[d] = (flow[d] as number) + (flow[i] as number);
  }
  const threshold = Math.max(12, (w * h) / (600 * Math.max(0.2, amount)));
  const isRiver = (i: number) => (flow[i] as number) >= threshold && (t.heights[i] as number) >= 0;
  // Springs: river cells that no river cell flows into.
  const fed = new Uint8Array(n);
  for (const i of order) if (isRiver(i) && (down[i] as number) >= 0) fed[down[i] as number] = 1;
  const rivers: Polyline[] = [];
  const used = new Uint8Array(n);
  for (const start of order) {
    if (!isRiver(start) || fed[start]) continue;
    const points: [number, number][] = [];
    let i = start;
    let joined = false;
    let mouth = start;
    while (i >= 0) {
      points.push([(i % w) + 0.5, Math.floor(i / w) + 0.5]);
      if ((t.heights[i] as number) < 0) break;
      if (used[i]) {
        joined = true;
        break;
      }
      used[i] = 1;
      mouth = i;
      i = down[i] as number;
    }
    if (points.length >= 4 || joined) rivers.push({ points, width: Math.min(2.2, 0.35 + Math.sqrt((flow[mouth] as number) / threshold) * 0.25) });
  }
  return rivers;
}

/* ------------------------------------------------------------------- realms -- */

export interface Place {
  readonly id: string;
  readonly kind: 'capital' | 'city' | 'town' | 'castle' | 'port' | 'ruin' | 'temple';
  readonly name: string;
  readonly x: number;
  readonly y: number;
}

export interface Realm {
  readonly id: number;
  readonly name: string;
  readonly colour: string;
}

export const REALM_COLOURS = ['#c9a66b', '#9fb58a', '#c98d7a', '#8fa9c4', '#c4b07a', '#a98fb8', '#d2a98c', '#8fb8ad', '#b8a08f', '#a3b86e', '#c79ba7', '#90a0c8'];

/** Grows realms over the land from their capitals, cheapest first (mountains and rivers slow them). */
export function growRealms(t: Terrain, capitals: readonly { x: number; y: number }[], rivers: readonly Polyline[] = []): Uint8Array {
  const { width: w, height: h } = t;
  const owner = new Uint8Array(w * h);
  const cost = new Float32Array(w * h).fill(Number.POSITIVE_INFINITY);
  const river = new Uint8Array(w * h);
  for (const r of rivers) for (const [x, y] of r.points) river[Math.floor(y) * w + Math.floor(x)] = 1;
  const heap = new CellHeap(cost);
  capitals.forEach((c, k) => {
    const i = Math.floor(c.y) * w + Math.floor(c.x);
    if (i < 0 || i >= w * h) return;
    cost[i] = 0;
    owner[i] = k + 1;
    heap.push(i);
  });
  const settled = new Uint8Array(w * h);
  while (heap.size) {
    const i = heap.pop();
    if (settled[i]) continue;
    settled[i] = 1;
    const c = cost[i] as number;
    const x = i % w;
    const y = Math.floor(i / w);
    for (const [dx, dy] of NEIGHBOURS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      const hj = t.heights[j] as number;
      if (hj < 0 || settled[j]) continue;
      const next = c + Math.hypot(dx, dy) * (1 + 6 * Math.max(0, hj - 0.45) + (river[j] ? 3 : 0));
      if (next < (cost[j] as number)) {
        cost[j] = next;
        owner[j] = owner[i] as number;
        heap.push(j);
      }
    }
  }
  return owner;
}

/* -------------------------------------------------------------------- names -- */

export type Culture = 'old-english' | 'nordic' | 'elvish' | 'desert' | 'steppe' | 'latin';

const SYLLABLES: Readonly<Record<Culture, { readonly starts: readonly string[]; readonly middles: readonly string[]; readonly ends: readonly string[] }>> = {
  'old-english': {
    starts: ['Ash', 'Brad', 'Wex', 'Hal', 'Thorn', 'Red', 'Bly', 'Kel', 'Stan', 'Wyn', 'Cold', 'Elm'],
    middles: ['', 'er', 'ing', 'el', 'en'],
    ends: ['ford', 'by', 'ham', 'ton', 'mere', 'wick', 'stead', 'bury', 'dale', 'holm'],
  },
  nordic: {
    starts: ['Skar', 'Hval', 'Thor', 'Gris', 'Kvi', 'Ulf', 'Brun', 'Sig', 'Frey', 'Hjal'],
    middles: ['', 'a', 'e', 'is'],
    ends: ['heim', 'vik', 'fjord', 'gard', 'stad', 'nes', 'by', 'havn', 'dal'],
  },
  elvish: {
    starts: ['Ael', 'Lor', 'Ith', 'Cael', 'Sil', 'Ny', 'Elen', 'Mir', 'Thal', 'Ara'],
    middles: ['an', 'ie', 'ae', 'ia', 'ol', 'e'],
    ends: ['dor', 'wen', 'thir', 'las', 'mar', 'ion', 'riel', 'ost', 'endë'],
  },
  desert: { starts: ['Al', 'Qas', 'Zar', 'Mar', 'Sah', 'Kha', 'Dja', 'Num', 'Tar', 'Rub'], middles: ['', 'a', 'i', 'ab'], ends: ['abad', 'ar', 'ira', 'oum', 'esh', 'qand', 'ah', 'id', 'un'] },
  steppe: {
    starts: ['Kar', 'Tem', 'Ord', 'Bur', 'Ula', 'Khar', 'Jal', 'Ong', 'Sar', 'Tol'],
    middles: ['', 'a', 'u', 'ai'],
    ends: ['khan', 'tai', 'gol', 'orum', 'baatar', 'kent', 'tur', 'mur', 'yn'],
  },
  latin: {
    starts: ['Aur', 'Val', 'Cas', 'Ner', 'Lum', 'Sev', 'Corv', 'Mag', 'Ter', 'Fla'],
    middles: ['', 'a', 'i', 'en', 'el'],
    ends: ['ia', 'um', 'ona', 'entum', 'ium', 'ana', 'aris', 'ium', 'opolis'],
  },
};

export const CULTURES = Object.keys(SYLLABLES) as Culture[];

/** A place name in the style of a culture. */
export function placeName(random: () => number, culture: Culture): string {
  const s = SYLLABLES[culture];
  const pick = (list: readonly string[]) => list[Math.floor(random() * list.length)] as string;
  const name = pick(s.starts) + (random() < 0.45 ? pick(s.middles) : '') + pick(s.ends);
  return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

const REALM_STYLES = ['Kingdom of', 'Duchy of', 'Empire of', 'Free Cities of', 'Principality of', 'Khaganate of', 'Republic of', 'March of'];

export function realmName(random: () => number, culture: Culture): string {
  const base = placeName(random, culture);
  return random() < 0.55 ? `${REALM_STYLES[Math.floor(random() * REALM_STYLES.length)]} ${base}` : base;
}

/* -------------------------------------------------------------------- world -- */

export interface GeneratedWorld {
  readonly terrain: Terrain;
  readonly rivers: Polyline[];
  readonly realms: Realm[];
  readonly owner: Uint8Array;
  readonly places: Place[];
}

/** A whole world from a seed: terrain, rivers, realms with capitals, towns and names. */
export function generateWorld(s: TerrainSettings, realmCount: number, culture: Culture): GeneratedWorld {
  const terrain = makeTerrain(s);
  const rivers = makeRivers(terrain);
  const random = rng(s.seed ^ 0x2545f491);
  const { width: w, height: h, heights } = terrain;
  const land: number[] = [];
  for (let i = 0; i < w * h; i++) if ((heights[i] as number) > 0.02 && (heights[i] as number) < 0.6) land.push(i);
  const capitals: { x: number; y: number }[] = [];
  const spacing = Math.sqrt((land.length || 1) / Math.max(1, realmCount)) * 0.8;
  for (let tries = 0; tries < 4000 && capitals.length < realmCount && land.length; tries++) {
    const i = land[Math.floor(random() * land.length)] as number;
    const p = { x: (i % w) + 0.5, y: Math.floor(i / w) + 0.5 };
    if (capitals.every((c) => Math.hypot(c.x - p.x, c.y - p.y) > spacing)) capitals.push(p);
  }
  const owner = growRealms(terrain, capitals, rivers);
  const realms: Realm[] = capitals.map((_, k) => ({ id: k + 1, name: realmName(random, culture), colour: REALM_COLOURS[k % REALM_COLOURS.length] as string }));
  const places: Place[] = capitals.map((c, k) => ({ id: `cap${k + 1}`, kind: 'capital', name: placeName(random, culture), x: c.x, y: c.y }));
  // Towns, preferring coasts and rivers.
  const coastal = (i: number) => NEIGHBOURS.some(([dx, dy]) => (heights[i + dy * w + dx] ?? 1) < 0);
  const towns = Math.round(realmCount * 3.5);
  for (let tries = 0; tries < 6000 && places.length < realmCount + towns && land.length; tries++) {
    const i = land[Math.floor(random() * land.length)] as number;
    const p = { x: (i % w) + 0.5, y: Math.floor(i / w) + 0.5 };
    if (!places.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > spacing / 2.6)) continue;
    const port = coastal(i);
    if (!port && random() < 0.5) continue;
    const kind: Place['kind'] = port ? 'port' : random() < 0.15 ? 'castle' : random() < 0.1 ? 'ruin' : random() < 0.4 ? 'city' : 'town';
    places.push({ id: `p${places.length + 1}`, kind, name: placeName(random, culture), x: p.x, y: p.y });
  }
  return { terrain, rivers, realms, owner, places };
}

/* --------------------------------------------------------------- symbols -- */

export interface Symbol {
  readonly kind: 'mountain' | 'hill' | 'forest' | 'marsh' | 'dunes';
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

/** Mountains on the heights, hills below them, forests in a band of moist middle ground. */
export function scatterSymbols(t: Terrain, seed: number, density = 1): Symbol[] {
  const random = rng(seed ^ 0x68e31da4);
  const moist = valueNoise(seed ^ 0x1b873593);
  const out: Symbol[] = [];
  const { width: w, height: h, heights } = t;
  const step = 2.6 / Math.sqrt(Math.max(0.2, density));
  for (let y = 1; y < h - 1; y += step) {
    for (let x = 1; x < w - 1; x += step) {
      const jx = x + (random() - 0.5) * step;
      const jy = y + (random() - 0.5) * step;
      const e = heights[Math.floor(jy) * w + Math.floor(jx)] ?? -1;
      if (e < 0.04) continue;
      const m = fbm(moist, jx / 18, jy / 18, 3, 0.5);
      if (e > 0.62) out.push({ kind: 'mountain', x: jx, y: jy, size: 1.4 + (e - 0.62) * 3 });
      else if (e > 0.45 && random() < 0.7) out.push({ kind: 'hill', x: jx, y: jy, size: 1.1 });
      else if (m > 0.12 && random() < 0.75) out.push({ kind: 'forest', x: jx, y: jy, size: 1 });
      else if (m < -0.35 && e < 0.2 && random() < 0.35) out.push({ kind: 'dunes', x: jx, y: jy, size: 1 });
      else if (m > 0.05 && e < 0.08 && random() < 0.3) out.push({ kind: 'marsh', x: jx, y: jy, size: 1 });
    }
  }
  return out;
}

/* --------------------------------------------------------------- storage -- */

/** Run-length text for a grid of small numbers ("3x0,5x2,…"), to keep realms in a saved map. */
export function packGrid(values: ArrayLike<number>): string {
  const out: string[] = [];
  let run = 0;
  let last = values.length ? (values[0] as number) : 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] as number;
    if (v === last) run++;
    else {
      out.push(`${run}x${last}`);
      last = v;
      run = 1;
    }
  }
  if (run) out.push(`${run}x${last}`);
  return out.join(',');
}

export function unpackGrid(text: string, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of text.split(',')) {
    const [run, value] = part.split('x').map(Number) as [number, number];
    if (!Number.isFinite(run) || !Number.isFinite(value)) continue;
    out.fill(value, at, Math.min(size, at + run));
    at += run;
  }
  return out;
}

/** Heights kept as signed bytes (−127 to 127), Base64. */
export function packHeights(h: Float32Array): string {
  const bytes = new Uint8Array(h.length);
  for (let i = 0; i < h.length; i++) bytes[i] = Math.round(Math.max(-1, Math.min(1, h[i] as number)) * 127) & 0xff;
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function unpackHeights(text: string, size: number): Float32Array {
  const raw = atob(text);
  const out = new Float32Array(size);
  for (let i = 0; i < Math.min(size, raw.length); i++) {
    const b = raw.charCodeAt(i);
    out[i] = (b > 127 ? b - 256 : b) / 127;
  }
  return out;
}
