/**
 * True size, as on thetruesize.com: a country dragged across a Web Mercator map is turned on the
 * globe rather than slid across the flat map, so it keeps its real size and shape and the
 * projection stretches it by 1 / cos²(latitude) wherever it is put, as it stretches everything
 * else there.  Areas are worked out the same way everywhere: on a sphere with the Earth's
 * authalic radius (the sphere with the same surface area as the WGS 84 ellipsoid).
 */

import { geoArea, geoCentroid, geoCircle, geoContains, geoRotation } from 'd3-geo';
import type { Position } from 'geojson';

/** Kilometres: the radius of the sphere with the WGS 84 ellipsoid's surface area. */
export const AUTHALIC_RADIUS_KM = 6371.0072;
export const KM2_PER_MI2 = 2.589988110336;
/** Web Mercator stops here; shapes are kept a little inside it. */
export const MERCATOR_LIMIT = 85.0511;
const KEEP_INSIDE = 84;

/** A shape: polygons of rings of [longitude, latitude], outer rings clockwise as d3-geo expects. */
export type Shape = Position[][][];
export type LonLat = readonly [number, number];
export type AreaUnits = 'km' | 'mi';

const multi = (shape: Shape) => ({ type: 'MultiPolygon' as const, coordinates: shape });

export function areaKm2(shape: Shape): number {
  return geoArea(multi(shape)) * AUTHALIC_RADIUS_KM ** 2;
}

export function centroidOf(shape: Shape): [number, number] {
  const [lon, lat] = geoCentroid(multi(shape));
  return [lon, lat];
}

export function contains(shape: Shape, point: LonLat): boolean {
  return geoContains(multi(shape), [point[0], point[1]]);
}

/**
 * Adds points so that no edge spans more than `step` degrees.  Map data draws its edges as
 * straight lines of longitude and latitude (the 49th parallel, the edges of Antarctica); with the
 * extra points they keep that course wherever the shape is turned to.
 */
export function densify(shape: Shape, step = 1): Shape {
  return shape.map((polygon) =>
    polygon.map((ring) => {
      const out: Position[] = [];
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i] as Position;
        out.push(a);
        const b = ring[i + 1];
        if (!b) continue;
        const ax = a[0] as number;
        const ay = a[1] as number;
        const bx = b[0] as number;
        const by = b[1] as number;
        const n = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) / step);
        for (let k = 1; k < n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
      }
      return out;
    }),
  );
}

/**
 * The shape moved so its centre (`home`) lands on `at`, and turned `spin` degrees clockwise about
 * that centre: a rotation of the globe, which keeps every distance and area as it was.  North at
 * home stays north at the new place.
 */
export function placeShape(shape: Shape, home: LonLat, at: LonLat | null, spin: number): Shape {
  if (!at && !spin) return shape;
  const there = at ?? home;
  const toOrigin = geoRotation([-home[0], -home[1]]);
  const turn = geoRotation([0, 0, -spin]);
  const fromOrigin = geoRotation([-there[0], -there[1]]);
  const move = (p: Position): Position => fromOrigin.invert(turn(toOrigin([p[0] as number, p[1] as number]))) as Position;
  return shape.map((polygon) => polygon.map((ring) => ring.map(move)));
}

/** A place for a dragged shape's centre: latitude kept off the poles, longitude between −180 and 180. */
export function clampPlace(p: LonLat): [number, number] {
  return [normaliseLon(p[0]), Math.max(-KEEP_INSIDE, Math.min(KEEP_INSIDE, p[1]))];
}

export const normaliseLon = (lon: number): number => ((((lon + 180) % 360) + 360) % 360) - 180;

/** How many times Web Mercator magnifies areas at a latitude (1 at the equator, 4 at 60°). */
export function mercatorStretch(lat: number): number {
  const c = Math.cos((Math.min(MERCATOR_LIMIT, Math.abs(lat)) * Math.PI) / 180);
  return 1 / (c * c);
}

/** The radius in degrees of a circle on the globe covering `km2`. */
export function circleRadiusFor(km2: number): number {
  const r = AUTHALIC_RADIUS_KM;
  return (Math.acos(1 - km2 / (2 * Math.PI * r * r)) * 180) / Math.PI;
}

/** Circles of equal area all over the globe (Tissot's idea): Mercator draws them larger towards the poles. */
export function equalAreaCircles(km2 = 1_000_000, latStep = 20, lonStep = 30): Shape {
  const radius = circleRadiusFor(km2);
  const out: Shape = [];
  for (let lat = -80; lat <= 80; lat += latStep)
    for (let lon = -180; lon < 180; lon += lonStep) {
      const circle = geoCircle().center([lon, lat]).radius(radius).precision(4)();
      out.push(circle.coordinates as Position[][]);
    }
  return out;
}

export function formatArea(km2: number, units: AreaUnits): string {
  const value = units === 'mi' ? km2 / KM2_PER_MI2 : km2;
  const rounded = value >= 100 ? Math.round(value) : Number(value.toPrecision(3));
  return `${rounded.toLocaleString()} ${units === 'mi' ? 'sq mi' : 'km²'}`;
}

export function formatRatio(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '–';
  return `${ratio >= 100 ? Math.round(ratio).toLocaleString() : ratio >= 10 ? ratio.toFixed(1) : ratio.toFixed(2)}×`;
}

export function latitudeName(lat: number): string {
  return `${Math.abs(lat).toFixed(0)}° ${lat >= 0 ? 'N' : 'S'}`;
}

/* ------------------------------------------------------------ your own shapes -- */

const signedArea = (ring: Position[]): number => {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
    s += (((ring[j] as Position)[0] as number) - ((ring[i] as Position)[0] as number)) * (((ring[j] as Position)[1] as number) + ((ring[i] as Position)[1] as number));
  return s / 2;
};

/** Puts outer rings clockwise and holes anticlockwise, the way d3-geo reads them (GeoJSON files have it the other way round). */
export function rewind(shape: Shape): Shape {
  return shape.map((polygon) =>
    polygon.map((ring, i) => {
      const clockwise = signedArea(ring) < 0;
      return (i === 0) === clockwise ? ring : [...ring].reverse();
    }),
  );
}

const MAX_POINTS = 200_000;

/**
 * Reads the polygons out of a GeoJSON file (a feature collection, a feature or a bare geometry)
 * as one shape, with a name from the first feature's name property when it has one.
 */
export function shapeFromGeoJson(json: unknown, fallbackName: string): { name: string; shape: Shape } {
  const polygons: Position[][][] = [];
  let name = '';
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const o = node as { type?: unknown; features?: unknown; geometry?: unknown; geometries?: unknown; coordinates?: unknown; properties?: Record<string, unknown> | null };
    if (o.type === 'FeatureCollection' && Array.isArray(o.features)) o.features.forEach(visit);
    else if (o.type === 'Feature') {
      const p = o.properties ?? {};
      const label = p.name ?? p.NAME ?? p.Name ?? p.title ?? p.NAME_EN ?? p.st_nm ?? p.STATE ?? p.DISTRICT;
      if (!name && typeof label === 'string' && label.trim()) name = label.trim();
      visit(o.geometry);
    } else if (o.type === 'GeometryCollection' && Array.isArray(o.geometries)) o.geometries.forEach(visit);
    else if (o.type === 'Polygon' && Array.isArray(o.coordinates)) polygons.push(o.coordinates as Position[][]);
    else if (o.type === 'MultiPolygon' && Array.isArray(o.coordinates)) polygons.push(...(o.coordinates as Position[][][]));
  };
  visit(json);
  const clean: Shape = [];
  let points = 0;
  for (const polygon of polygons) {
    const rings: Position[][] = [];
    for (const ring of polygon) {
      if (!Array.isArray(ring)) continue;
      const pts = ring
        .filter((p): p is Position => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[1] as number) <= 90 && Math.abs(p[0] as number) <= 540)
        .map((p) => [Number((p[0] as number).toFixed(6)), Number((p[1] as number).toFixed(6))]);
      if (pts.length >= 4) rings.push(pts);
    }
    if (rings.length) {
      clean.push(rings);
      points += rings.reduce((n, r) => n + r.length, 0);
    }
  }
  if (!clean.length) throw new Error('That file holds no areas (polygons) to compare: True size needs a country, state, lake or other outline.');
  // Very detailed outlines are thinned out: the map cannot show that much detail anyway.
  const thinned: Shape =
    points > MAX_POINTS
      ? clean.map((polygon) =>
          polygon.map((ring) => {
            const every = Math.ceil(points / MAX_POINTS);
            const kept = ring.filter((_, i) => i % every === 0 || i === ring.length - 1);
            return kept.length >= 4 ? kept : ring;
          }),
        )
      : clean;
  return { name: name || fallbackName, shape: rewind(thinned) };
}
