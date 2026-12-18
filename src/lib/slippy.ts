/**
 * Web Mercator ("slippy map") arithmetic shared by the map tools: world pixels at a zoom level,
 * the view that fits a set of points, and ground distance per pixel.
 */

export const TILE = 256;

export interface LonLat {
  readonly lon: number;
  readonly lat: number;
}

export interface View extends LonLat {
  readonly zoom: number;
}

export const worldX = (lon: number, z: number): number => ((lon + 180) / 360) * TILE * 2 ** z;

export const worldY = (lat: number, z: number): number => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
};

export const lonOf = (x: number, z: number): number => (x / (TILE * 2 ** z)) * 360 - 180;
export const latOf = (y: number, z: number): number => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI - (2 * Math.PI * y) / (TILE * 2 ** z)));

/** Metres on the ground per screen pixel at a latitude and zoom. */
export const metresPerPixel = (lat: number, zoom: number): number => (156_543.033_92 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;

/** The view that shows every point with a margin, in a w × h box (or `fallback` when there are none). */
export function fitView(points: readonly LonLat[], w: number, h: number, fallback: View, margin = 90, maxZoom = 16): View {
  if (points.length === 0) return fallback;
  if (points.length === 1) return { lon: (points[0] as LonLat).lon, lat: (points[0] as LonLat).lat, zoom: Math.min(13, maxZoom) };
  const lons = points.map((p) => p.lon);
  const lats = points.map((p) => p.lat);
  const west = Math.min(...lons);
  const east = Math.max(...lons);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  let zoom = maxZoom;
  while (zoom > 1 && (worldX(east, zoom) - worldX(west, zoom) > w - margin || worldY(south, zoom) - worldY(north, zoom) > h - margin)) zoom -= 0.5;
  const cx = (worldX(east, zoom) + worldX(west, zoom)) / 2;
  const cy = (worldY(south, zoom) + worldY(north, zoom)) / 2;
  return { lon: lonOf(cx, zoom), lat: latOf(cy, zoom), zoom };
}

/** Zooms by `by` levels about the screen point (cx, cy) of a w × h view. */
export function zoomAbout(v: View, by: number, cx: number, cy: number, w: number, h: number, min = 1, max = 18): View {
  const zoom = Math.max(min, Math.min(max, v.zoom + by));
  const px = worldX(v.lon, v.zoom) + (cx - w / 2);
  const py = worldY(v.lat, v.zoom) + (cy - h / 2);
  const lon = lonOf(px, v.zoom);
  const lat = latOf(py, v.zoom);
  return { zoom, lon: lonOf(worldX(lon, zoom) - (cx - w / 2), zoom), lat: latOf(worldY(lat, zoom) - (cy - h / 2), zoom) };
}

/** A scale bar about `target` pixels long: 1, 2 or 5 times a power of ten metres. */
export function scaleBar(lat: number, zoom: number, target = 100): { readonly metres: number; readonly pixels: number; readonly label: string } {
  const mpp = metresPerPixel(lat, zoom);
  const want = mpp * target;
  const power = 10 ** Math.floor(Math.log10(want));
  const metres =
    [1, 2, 5, 10]
      .map((k) => k * power)
      .filter((m) => m <= want * 1.5)
      .at(-1) ?? power;
  return { metres, pixels: metres / mpp, label: metres >= 1000 ? `${metres / 1000} km` : `${metres} m` };
}
