/**
 * Country outlines for Map Maker, from Natural Earth's 1:10m Admin 0 Countries (public domain),
 * simplified to about the 1:50m level by scripts/natural-earth-countries.mjs.  Two editions:
 * India's point of view (India's boundaries as India draws them) and the default one, which
 * shows boundaries as held on the ground.  Neither is an official Survey of India boundary.
 */
import type { Feature, FeatureCollection, MultiLineString, MultiPolygon, Position } from 'geojson';
import type { Shape } from './truesize';

export type Borders = 'india' | 'defacto';

export const BORDERS: Readonly<Record<Borders, { readonly name: string; readonly note: string }>> = {
  india: {
    name: "India's view",
    note: "Natural Earth's India point-of-view edition: India's boundaries as India draws them. It is not an official Survey of India boundary.",
  },
  defacto: {
    name: 'As held on the ground',
    note: "Natural Earth's default edition: boundaries as they are held on the ground (de facto).",
  },
};

export interface Country {
  /** Natural Earth's three-letter code (ADM0_A3). */
  readonly code: string;
  readonly name: string;
  readonly long?: string;
  /** The name in Hindi. */
  readonly hi?: string;
  readonly shape: Shape;
}

export interface Countries {
  readonly list: readonly Country[];
  readonly byCode: ReadonlyMap<string, Country>;
  readonly land: Feature;
  readonly borders: MultiLineString;
}

interface Props {
  code: string;
  name: string;
  long?: string;
  hi?: string;
}

const loads = new Map<Borders, Promise<Countries>>();

export function loadCountries(borders: Borders): Promise<Countries> {
  let load = loads.get(borders);
  if (!load) {
    load = Promise.all([import('topojson-client'), borders === 'india' ? import('../../data/ne-countries-ind.json') : import('../../data/ne-countries.json')]).then(([topo, mod]) => {
      const topology = ((mod as { default?: unknown }).default ?? mod) as { type: 'Topology'; objects: { countries: never; land: never } };
      const fc = topo.feature(topology as never, topology.objects.countries) as unknown as FeatureCollection<MultiPolygon, Props>;
      const list = fc.features
        .map((f) => ({
          code: f.properties.code,
          name: f.properties.name,
          ...(f.properties.long ? { long: f.properties.long } : {}),
          ...(f.properties.hi ? { hi: f.properties.hi } : {}),
          shape: f.geometry.coordinates as Position[][][],
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return {
        list,
        byCode: new Map(list.map((c) => [c.code, c])),
        land: topo.feature(topology as never, topology.objects.land) as unknown as Feature,
        borders: topo.mesh(topology as never, topology.objects.countries, (a: unknown, b: unknown) => a !== b) as unknown as MultiLineString,
      };
    });
    load.catch(() => loads.delete(borders));
    loads.set(borders, load);
  }
  return load;
}

/** Countries whose names (English, long form, Hindi or code) match what was typed, best first. */
export function findCountries(countries: Countries, text: string, limit = 8): Country[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const score = (c: Country): number => {
    const names = [c.name, c.long ?? '', c.hi ?? ''].map((n) => n.toLowerCase());
    if (names.includes(q) || c.code.toLowerCase() === q) return 0;
    if (names.some((n) => n.startsWith(q))) return 1;
    if (names.some((n) => n.split(/[\s-]+/).some((w) => w.startsWith(q)))) return 2;
    if (names.some((n) => n.includes(q))) return 3;
    return 9;
  };
  return countries.list
    .map((c) => [score(c), c] as const)
    .filter(([s]) => s < 9)
    .sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name))
    .slice(0, limit)
    .map(([, c]) => c);
}
