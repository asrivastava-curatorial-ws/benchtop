/**
 * Real-places maps for the Map Maker: markers, routes, areas and labels in longitude and latitude,
 * measured on the sphere, and carried to and from GeoJSON (and so KML, GPX and CSV).
 */
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { measure, rewindForD3 } from '../geo';

export type FeatureKind = 'marker' | 'route' | 'area' | 'label';

export interface MapFeature {
  readonly id: string;
  readonly kind: FeatureKind;
  readonly name: string;
  readonly note: string;
  readonly colour: string;
  /** [lon, lat] pairs: one for markers and labels. */
  readonly points: readonly (readonly [number, number])[];
  readonly symbol?: string;
}

export const SYMBOLS: readonly (readonly [string, string])[] = [
  ['pin', 'Pin'],
  ['star', 'Star'],
  ['flag', 'Flag'],
  ['museum', 'Museum'],
  ['food', 'Food'],
  ['stay', 'Stay'],
  ['station', 'Station'],
  ['view', 'Viewpoint'],
  ['dot', 'Dot'],
];

export const FEATURE_COLOURS = ['#d1242f', '#0969da', '#1a7f37', '#9a6700', '#8250df', '#bf3989', '#1f2328', '#fb8f44'];

/** Length of a route (km) or area of a shape (km²). */
export function featureSize(f: MapFeature): { readonly km?: number; readonly km2?: number } {
  // d3-geo measures on the sphere and wants rings wound the other way from GeoJSON's.
  if (f.kind === 'route' && f.points.length > 1) return { km: measure(rewindForD3(toGeoJson([f])).features[0] as Feature).lengthKm };
  if (f.kind === 'area' && f.points.length > 2) {
    const m = measure(rewindForD3(toGeoJson([f])).features[0] as Feature);
    return { km: m.lengthKm, km2: m.areaKm2 };
  }
  return {};
}

function geometryOf(f: MapFeature): Geometry | null {
  const pts = f.points.map((p) => [p[0], p[1]]);
  if (f.kind === 'marker' || f.kind === 'label') return pts[0] ? { type: 'Point', coordinates: pts[0] } : null;
  if (f.kind === 'route') return pts.length > 1 ? { type: 'LineString', coordinates: pts } : null;
  if (pts.length < 3) return null;
  // GeoJSON polygons go anticlockwise round the outside and close on their first point.
  const ring = [...pts, pts[0] as number[]];
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) area += ((ring[i + 1]?.[0] as number) - (ring[i]?.[0] as number)) * ((ring[i + 1]?.[1] as number) + (ring[i]?.[1] as number));
  return { type: 'Polygon', coordinates: [area > 0 ? ring.reverse() : ring] };
}

/** The features as GeoJSON, with the simplestyle properties other map tools read. */
export function toGeoJson(features: readonly MapFeature[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: features.flatMap((f): Feature[] => {
      const geometry = geometryOf(f);
      if (!geometry) return [];
      const style: Record<string, string> =
        f.kind === 'route' ? { stroke: f.colour } : f.kind === 'area' ? { fill: f.colour, stroke: f.colour } : { 'marker-color': f.colour, ...(f.symbol ? { 'marker-symbol': f.symbol } : {}) };
      return [{ type: 'Feature', properties: { name: f.name, ...(f.note ? { description: f.note } : {}), ...style, ...(f.kind === 'label' ? { label: true } : {}) }, geometry }];
    }),
  };
}

/** Features from GeoJSON (points, lines and polygons, including multi-part ones split up). */
export function fromGeoJson(fc: FeatureCollection, newId: () => string): MapFeature[] {
  const out: MapFeature[] = [];
  fc.features.forEach((feature, n) => {
    const p = (feature.properties ?? {}) as Record<string, unknown>;
    const name = String(p.name ?? p.title ?? p.NAME ?? `Feature ${n + 1}`);
    const note = typeof p.description === 'string' ? p.description : typeof p.desc === 'string' ? p.desc : '';
    const colour = String(p['marker-color'] ?? p.stroke ?? p.fill ?? FEATURE_COLOURS[n % FEATURE_COLOURS.length]);
    const add = (geometry: Geometry | null) => {
      if (!geometry) return;
      switch (geometry.type) {
        case 'Point':
          out.push({
            id: newId(),
            kind: p.label === true ? 'label' : 'marker',
            name,
            note,
            colour,
            points: [[geometry.coordinates[0] as number, geometry.coordinates[1] as number]],
            symbol: typeof p['marker-symbol'] === 'string' ? (p['marker-symbol'] as string) : 'pin',
          });
          break;
        case 'MultiPoint':
          for (const c of geometry.coordinates) add({ type: 'Point', coordinates: c });
          break;
        case 'LineString':
          out.push({ id: newId(), kind: 'route', name, note, colour, points: geometry.coordinates.map((c) => [c[0] as number, c[1] as number] as const) });
          break;
        case 'MultiLineString':
          for (const c of geometry.coordinates) add({ type: 'LineString', coordinates: c });
          break;
        case 'Polygon': {
          const ring = geometry.coordinates[0] ?? [];
          out.push({ id: newId(), kind: 'area', name, note, colour, points: ring.slice(0, -1).map((c) => [c[0] as number, c[1] as number] as const) });
          break;
        }
        case 'MultiPolygon':
          for (const c of geometry.coordinates) add({ type: 'Polygon', coordinates: c });
          break;
        case 'GeometryCollection':
          for (const g of geometry.geometries) add(g);
          break;
      }
    };
    add(feature.geometry);
  });
  return out;
}
