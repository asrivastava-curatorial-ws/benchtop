// Builds Map Maker's country outlines (src/data/ne-countries.json and ne-countries-ind.json) from
// Natural Earth's 1:10m Admin 0 Countries (public domain), the default edition and India's
// point-of-view edition, simplified to about the 1:50m level.  Not part of the build: run it by
// hand when Natural Earth is updated, with the three TopoJSON packages installed in <tools dir>:
//   npm install --prefix /tmp/geo-tools topojson-server@3.0.1 topojson-simplify@3.0.3 topojson-client@3.1.0
//   curl -L -o /tmp/ne/ind.geojson https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries_ind.geojson
//   node scripts/natural-earth-countries.mjs /tmp/geo-tools /tmp/ne/ind.geojson src/data/ne-countries-ind.json 5e-7
// (and the same for ne_10m_admin_0_countries.geojson into src/data/ne-countries.json).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const [, , tools, input, output, minWeightArg] = process.argv;
const require = createRequire(`${tools}/package.json`);
const { topology } = require('topojson-server');
const { presimplify, simplify, quantile, sphericalTriangleArea } = require('topojson-simplify');
const { mergeArcs, quantize } = require('topojson-client');

const source = JSON.parse(readFileSync(input, 'utf8'));
// d3-geo wants each outer ring clockwise and each hole anticlockwise (with latitude pointing up).
const signed = (ring) => {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return s / 2; // negative when clockwise (y up)
};
const fix = (rings) =>
  rings.map((ring, i) => {
    const clockwise = signed(ring) < 0;
    return (i === 0) === clockwise ? ring : [...ring].reverse();
  });
const round = (ring) => ring.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
const features = source.features.map((f) => {
  const p = f.properties;
  const g = f.geometry;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  return {
    type: 'Feature',
    properties: { name: p.NAME, long: p.NAME_LONG !== p.NAME ? p.NAME_LONG : undefined, hi: p.NAME_HI || undefined, code: p.ADM0_A3 },
    geometry: { type: 'MultiPolygon', coordinates: polys.map((rings) => fix(rings.map(round))) },
  };
});
let topo = topology({ countries: { type: 'FeatureCollection', features } }, 1e6);
topo = presimplify(topo, sphericalTriangleArea);
const minWeight = Number(minWeightArg);
topo = simplify(topo, minWeight);
topo = quantize(topo, 1e5);
topo.objects.land = { type: 'GeometryCollection', geometries: [mergeArcs(topo, topo.objects.countries.geometries)] };
for (const g of topo.objects.countries.geometries) {
  delete g.id;
  for (const k of Object.keys(g.properties)) if (g.properties[k] === undefined) delete g.properties[k];
}
const text = JSON.stringify(topo);
writeFileSync(output, text);
console.log(
  `${features.length} countries, ${(text.length / 1024).toFixed(0)} KB, quantile 0.5 weight ${quantile(presimplify(topology({ countries: { type: 'FeatureCollection', features } }, 1e6), sphericalTriangleArea), 0.5)}`,
);
