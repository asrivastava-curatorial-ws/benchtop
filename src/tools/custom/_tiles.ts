/**
 * OpenStreetMap tiles for the map tools, fetched through the desktop app (a page may not reach the
 * network) and kept as object URLs for the session.  Every user of the tiles shows the credit
 * "© OpenStreetMap contributors".
 */
import { bodyBytes } from '../../lib/net/http';
import { TILE, type View, worldX, worldY } from '../../lib/slippy';
import { net } from '../../platform/net';

const USER_AGENT = 'Benchtop (https://github.com/asrivastava-curatorial-ws/benchtop)';

/** Tiles by "z/x/y": an object URL, or the state of its download. */
const tiles = new Map<string, string | 'loading' | 'failed'>();
const waiting = new Set<() => void>();

async function fetchTile(key: string): Promise<void> {
  tiles.set(key, 'loading');
  try {
    const response = await net().http({ url: `https://tile.openstreetmap.org/${key}.png`, headers: [['user-agent', USER_AGENT]], timeoutMs: 20_000, maxBody: 1_000_000 });
    if (response.status !== 200) throw new Error(String(response.status));
    tiles.set(key, URL.createObjectURL(new Blob([bodyBytes(response) as BlobPart], { type: 'image/png' })));
  } catch {
    tiles.set(key, 'failed');
  }
  for (const done of waiting) done();
}

export interface PlacedTile {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly href: string;
}

/**
 * The tiles covering a w × h view, positioned in screen pixels; tiles not yet here are fetched, and
 * `onLoad` is called as they arrive.
 */
export function tilesFor(v: View, w: number, h: number, onLoad: () => void): PlacedTile[] {
  waiting.add(onLoad);
  const out: PlacedTile[] = [];
  const z = Math.max(1, Math.min(18, Math.round(v.zoom)));
  const factor = 2 ** (v.zoom - z);
  const left = worldX(v.lon, z) - w / 2 / factor;
  const top = worldY(v.lat, z) - h / 2 / factor;
  const count = 2 ** z;
  for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + h / factor) / TILE); ty++) {
    if (ty < 0 || ty >= count) continue;
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w / factor) / TILE); tx++) {
      const key = `${z}/${((tx % count) + count) % count}/${ty}`;
      const state = tiles.get(key);
      if (state === undefined) void fetchTile(key);
      else if (state !== 'loading' && state !== 'failed') out.push({ key: `${key}:${tx}`, x: (tx * TILE - left) * factor, y: (ty * TILE - top) * factor, size: TILE * factor, href: state });
    }
  }
  return out;
}

/** Stops calling `onLoad` (when a map goes away). */
export const forgetTiles = (onLoad: () => void): void => {
  waiting.delete(onLoad);
};

/** A tile's PNG bytes as a data URL, for maps saved as pictures (object URLs do not survive in a file). */
export async function tileDataUrl(href: string): Promise<string> {
  const blob = await (await fetch(href)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
