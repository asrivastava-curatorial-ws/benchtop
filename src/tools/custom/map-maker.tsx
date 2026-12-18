/**
 * Map Maker: make maps of real places — markers, routes and areas on an offline world map (with
 * street tiles online in the desktop app), measured, styled, printed and saved as GeoJSON, KML, GPX,
 * CSV, SVG or PNG — True size, where countries dragged across the map keep their real size
 * (_true-size.tsx) — and fantasy and history worlds: generated continents or the real Earth, with
 * realms painted on, rivers, roads, mountains, forests, places and labels in an old-map style.
 */
import type { Feature, MultiLineString } from 'geojson';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { readGeo, toCsv, toGpx, toKml } from '../../lib/geo';
import { uid, useDocument } from '../../lib/kv-store';
import { BORDERS, type Borders, loadCountries } from '../../lib/mapmaker/countries';
import { FEATURE_COLOURS, type FeatureKind, featureSize, fromGeoJson, type MapFeature, SYMBOLS, toGeoJson } from '../../lib/mapmaker/places';
import { autoLabels, cellToLonLat, type Decor, earthPath, type Label, landPath, type MapStyle, type Road, realmPaths, worldSvg } from '../../lib/mapmaker/render';
import {
  brush,
  CULTURES,
  type Culture,
  DEFAULT_TERRAIN,
  generateWorld,
  type Symbol as MapSymbol,
  type Place,
  type Polyline,
  packGrid,
  packHeights,
  placeName,
  REALM_COLOURS,
  type Realm,
  realmName,
  rng,
  scatterSymbols,
  type Terrain,
  type TerrainSettings,
  unpackGrid,
  unpackHeights,
} from '../../lib/mapmaker/world';
import { fitView, latOf, lonOf, scaleBar, type View, worldX, worldY, zoomAbout } from '../../lib/slippy';
import { findPlaces, parseLocation } from '../../lib/trip';
import { pickFiles, readTextFile, saveFile } from '../../platform';
import { networkStatus } from '../../platform/net';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool } from '../types';
import { Segmented } from './_shared';
import { forgetTiles, tileDataUrl, tilesFor } from './_tiles';
import { defaultTrueSize, type TrueSizeDoc, TrueSizeMap, validTrueSize } from './_true-size';

/* --------------------------------------------------------------- document -- */

type BaseStyle = 'atlas' | 'paper' | 'night' | 'blueprint';

interface RealDoc {
  readonly title: string;
  readonly view: View;
  readonly style: BaseStyle;
  readonly streets: boolean;
  readonly legend: boolean;
  readonly features: readonly MapFeature[];
}

interface WorldDoc {
  readonly base: 'generated' | 'earth';
  readonly title: string;
  readonly settings: TerrainSettings;
  readonly culture: Culture;
  readonly realmCount: number;
  readonly heights: string | null;
  readonly owner: string;
  readonly realms: readonly Realm[];
  readonly rivers: readonly (Polyline & { readonly id: string })[];
  readonly roads: readonly Road[];
  readonly places: readonly Place[];
  readonly labels: readonly Label[];
  readonly symbols: readonly MapSymbol[];
  readonly style: MapStyle;
  readonly decor: Decor;
  readonly scaleName: string;
  readonly scaleCells: number;
}

interface MapDoc {
  readonly version: 1;
  readonly mode: 'real' | 'world' | 'size';
  readonly real: RealDoc;
  readonly world: WorldDoc;
  /** True size mode (added in 5.7; older maps have none until it is opened). */
  readonly size?: TrueSizeDoc;
  /** Which edition of the country borders the real-world maps use. */
  readonly borders?: Borders;
}

const INDIA: View = { lon: 79, lat: 22.5, zoom: 4 };
const DECOR: Decor = { compass: true, scale: true, cartouche: true, frame: true, grid: false };

function generatedWorld(settings: TerrainSettings, realmCount: number, culture: Culture, title: string, style: MapStyle = 'parchment'): WorldDoc {
  const g = generateWorld(settings, realmCount, culture);
  return {
    base: 'generated',
    title,
    settings,
    culture,
    realmCount,
    heights: packHeights(g.terrain.heights),
    owner: packGrid(g.owner),
    realms: g.realms,
    rivers: g.rivers.map((r, i) => ({ ...r, id: `r${i}` })),
    roads: [],
    places: g.places,
    labels: autoLabels(g.owner, g.terrain.heights, g.terrain.width, g.terrain.height, g.realms),
    symbols: scatterSymbols(g.terrain, settings.seed),
    style,
    decor: DECOR,
    scaleName: 'leagues',
    scaleCells: 10,
  };
}

function earthWorld(title: string): WorldDoc {
  return {
    base: 'earth',
    title,
    settings: { ...DEFAULT_TERRAIN, width: 720, height: 360 },
    culture: 'steppe',
    realmCount: 0,
    heights: null,
    owner: packGrid(new Uint8Array(720 * 360)),
    realms: [],
    rivers: [],
    roads: [],
    places: [],
    labels: [],
    symbols: [],
    style: 'parchment',
    decor: { ...DECOR, grid: true },
    scaleName: '× 1,000 km',
    scaleCells: 18,
  };
}

const starter = (): MapDoc => ({
  version: 1,
  mode: 'real',
  real: {
    title: 'My map',
    view: INDIA,
    style: 'atlas',
    streets: false,
    legend: true,
    features: [],
  },
  world: generatedWorld(DEFAULT_TERRAIN, 6, 'old-english', 'The Known World'),
  size: defaultTrueSize(),
  borders: 'india',
});

function validDoc(stored: unknown): MapDoc | null {
  const d = stored as Partial<MapDoc> | null;
  if (d?.version !== 1 || !d.real || !d.world) return null;
  return d as MapDoc;
}

const fileSlug = (t: string) => t.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'map';

/** Saves an SVG document as a PNG, `scale` pixels per SVG unit. */
async function svgToPng(svgText: string, width: number, height: number): Promise<Uint8Array> {
  const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('The map could not be drawn as a picture.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This system cannot draw pictures.');
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('The picture could not be made.');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ---------------------------------------------------------------- the tool -- */

function MapMaker() {
  const [doc, setDoc, ready] = useDocument<MapDoc>('map-maker', starter, validDoc);
  if (!ready)
    return (
      <div class="tool mmk-tool" data-testid="tool" data-state="idle">
        <p class="tone-muted">Opening…</p>
      </div>
    );
  const borders: Borders = doc.borders ?? 'india';
  const setBorders = (b: Borders) => setDoc((d) => ({ ...d, borders: b }));
  return (
    <div class="tool mmk-tool" data-testid="tool" data-state="done">
      <Segmented
        label="Kind of map"
        value={doc.mode}
        choices={[
          { value: 'real', label: 'Real places' },
          { value: 'size', label: 'True size' },
          { value: 'world', label: 'Fantasy and history worlds' },
        ]}
        onChange={(mode) => setDoc({ ...doc, mode })}
      />
      {doc.mode === 'real' ? (
        <RealMap real={doc.real} borders={borders} onBorders={setBorders} onChange={(real) => setDoc((d) => ({ ...d, real }))} />
      ) : doc.mode === 'size' ? (
        <TrueSizeMap
          doc={validTrueSize(doc.size)}
          borders={borders}
          onBorders={setBorders}
          onChange={(next) => setDoc((d) => ({ ...d, size: typeof next === 'function' ? next(validTrueSize(d.size)) : next }))}
        />
      ) : (
        <WorldMap world={doc.world} onChange={(world) => setDoc((d) => ({ ...d, world: typeof world === 'function' ? world(d.world) : world }))} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------- real places -- */

interface Atlas {
  readonly d3: typeof import('d3-geo');
  readonly land: Feature;
  readonly borders: MultiLineString;
}

const loadAtlas = (borders: Borders): Promise<Atlas> => Promise.all([import('d3-geo'), loadCountries(borders)]).then(([d3, c]) => ({ d3, land: c.land, borders: c.borders }));

const BASE_STYLES: Readonly<Record<BaseStyle, { readonly name: string; readonly sea: string; readonly land: string; readonly border: string; readonly ink: string }>> = {
  atlas: { name: 'Atlas', sea: '#b9d6ea', land: '#f4f1e8', border: '#a59f8e', ink: '#24292f' },
  paper: { name: 'Paper', sea: '#e7dcc2', land: '#f6efdd', border: '#9c8a68', ink: '#4a3a25' },
  night: { name: 'Night', sea: '#0d1726', land: '#1f2a37', border: '#4a5a6c', ink: '#e6edf3' },
  blueprint: { name: 'Blueprint', sea: '#1d4f91', land: '#2a64ad', border: '#a9c6ec', ink: '#ffffff' },
};

type RealTool = 'pan' | FeatureKind;

function RealMap({ real, onChange, borders, onBorders }: { real: RealDoc; onChange: (r: RealDoc) => void; borders: Borders; onBorders: (b: Borders) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 900, h: 560 });
  const [atlas, setAtlas] = useState<Atlas | null>(null);
  const [tool, setTool] = useState<RealTool>('pan');
  const [selected, setSelected] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<[number, number][]>([]);
  const [search, setSearch] = useState('');
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [, setTick] = useState(0);
  const drag = useRef<{ x: number; y: number; view: View; moved: boolean; vertex?: { id: string; index: number } } | null>(null);
  const v = real.view;
  const style = BASE_STYLES[real.style];

  useEffect(() => {
    let live = true;
    void loadAtlas(borders).then(
      (a) => live && setAtlas(a),
      () => notify('The world map could not be loaded.', 'error'),
    );
    return () => {
      live = false;
    };
  }, [borders]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: Math.max(300, el.clientWidth), h: Math.max(320, Math.round(Math.min(window.innerHeight * 0.7, el.clientWidth * 0.66))) }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const redraw = useMemo(() => () => setTick((n) => n + 1), []);
  useEffect(() => () => forgetTiles(redraw), [redraw]);

  const at = (lon: number, lat: number): [number, number] => [worldX(lon, v.zoom) - worldX(v.lon, v.zoom) + size.w / 2, worldY(lat, v.zoom) - worldY(v.lat, v.zoom) + size.h / 2];
  const lonLatAt = (sx: number, sy: number): [number, number] => {
    const x = worldX(v.lon, v.zoom) + (sx - size.w / 2);
    const y = worldY(v.lat, v.zoom) + (sy - size.h / 2);
    return [Number(lonOf(x, v.zoom).toFixed(6)), Number(latOf(y, v.zoom).toFixed(6))];
  };
  const setView = (view: View) => onChange({ ...real, view });
  const update = (features: readonly MapFeature[]) => onChange({ ...real, features });
  const online = real.streets && networkStatus().ok;
  const tiles = online ? tilesFor(v, size.w, size.h, redraw) : [];
  const projection = atlas
    ? atlas.d3
        .geoMercator()
        .scale((256 * 2 ** v.zoom) / (2 * Math.PI))
        .center([v.lon, v.lat])
        .translate([size.w / 2, size.h / 2])
    : null;
  const path = atlas && projection ? atlas.d3.geoPath(projection) : null;
  const sel = real.features.find((f) => f.id === selected) ?? null;

  const finish = () => {
    if (tool === 'route' && drawing.length >= 2) add({ kind: 'route', points: drawing });
    if (tool === 'area' && drawing.length >= 3) add({ kind: 'area', points: drawing });
    setDrawing([]);
  };

  const add = (f: Partial<MapFeature> & { kind: FeatureKind; points: readonly (readonly [number, number])[] }) => {
    const count = real.features.filter((x) => x.kind === f.kind).length + 1;
    const feature: MapFeature = {
      id: uid(),
      name: f.name ?? `${f.kind === 'marker' ? 'Place' : f.kind === 'route' ? 'Route' : f.kind === 'area' ? 'Area' : 'Label'} ${count}`,
      note: '',
      colour: FEATURE_COLOURS[real.features.length % FEATURE_COLOURS.length] as string,
      symbol: f.kind === 'marker' ? 'pin' : undefined,
      ...f,
    };
    update([...real.features, feature]);
    setSelected(feature.id);
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter') finish();
    if (e.key === 'Escape') setDrawing([]);
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel && !(e.target as HTMLElement).closest('input,textarea,select')) update(real.features.filter((f) => f.id !== sel.id));
  };

  const exportSvg = async (): Promise<string> => {
    const el = svgRef.current;
    if (!el) return '';
    const clone = el.cloneNode(true) as SVGSVGElement;
    // Tiles are object URLs, which a saved picture cannot reach: put the pictures themselves in.
    for (const image of [...clone.querySelectorAll('image')]) {
      const href = image.getAttribute('href');
      if (href?.startsWith('blob:')) image.setAttribute('href', await tileDataUrl(href));
    }
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return new XMLSerializer().serializeToString(clone);
  };

  const fc = () => toGeoJson(real.features);
  const name = fileSlug(real.title);
  const bar = scaleBar(v.lat, v.zoom);

  return (
    <div class="mmk-layout" onKeyDown={onKey}>
      <div class="mmk-main">
        <div class="mmk-bar">
          <Segmented
            label="Tool"
            value={tool}
            choices={[
              { value: 'pan', label: 'Move' },
              { value: 'marker', label: 'Marker' },
              { value: 'route', label: 'Route' },
              { value: 'area', label: 'Area' },
              { value: 'label', label: 'Label' },
            ]}
            onChange={(t) => {
              finish();
              setTool(t);
            }}
          />
          {(tool === 'route' || tool === 'area') && (
            <span class="tone-muted mmk-hint">{drawing.length ? `${drawing.length} point${drawing.length === 1 ? '' : 's'}: ` : ''}click to add points, Enter or double-click to finish.</span>
          )}
          <span class="mmk-grow" />
          <button type="button" class="icon-button" aria-label="Zoom in" onClick={() => setView(zoomAbout(v, 1, size.w / 2, size.h / 2, size.w, size.h))}>
            +
          </button>
          <button type="button" class="icon-button" aria-label="Zoom out" onClick={() => setView(zoomAbout(v, -1, size.w / 2, size.h / 2, size.w, size.h))}>
            −
          </button>
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() =>
              setView(
                fitView(
                  real.features.flatMap((f) => f.points.map((p) => ({ lon: p[0], lat: p[1] }))),
                  size.w,
                  size.h,
                  INDIA,
                ),
              )
            }
          >
            Fit
          </button>
        </div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the map takes keys (Enter finishes a line, Delete removes the selection) */}
        <div ref={box} class={`mmk-map${tool !== 'pan' ? ' is-drawing' : ''}`} role="application" tabIndex={0} aria-label="Map: drag to move, scroll to zoom, arrows of the tools above to draw">
          <svg
            ref={svgRef}
            width={size.w}
            height={size.h}
            viewBox={`0 0 ${size.w} ${size.h}`}
            data-testid="mmk-real-map"
            role="img"
            aria-label={`${real.title}: ${real.features.length} features`}
            onWheel={(e) => {
              e.preventDefault();
              const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              setView(zoomAbout(v, e.deltaY < 0 ? 0.5 : -0.5, e.clientX - rect.left, e.clientY - rect.top, size.w, size.h));
            }}
            onPointerDown={(e) => {
              const vertex = (e.target as Element).getAttribute('data-vertex');
              const owner = (e.target as Element).getAttribute('data-owner');
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, y: e.clientY, view: v, moved: false, ...(vertex && owner ? { vertex: { id: owner, index: Number(vertex) } } : {}) };
            }}
            onPointerMove={(e) => {
              const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              setHover(lonLatAt(e.clientX - rect.left, e.clientY - rect.top));
              const d = drag.current;
              if (!d) return;
              const dx = e.clientX - d.x;
              const dy = e.clientY - d.y;
              if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
              if (!d.moved) return;
              if (d.vertex) {
                const p = lonLatAt(e.clientX - rect.left, e.clientY - rect.top);
                const vx = d.vertex;
                update(real.features.map((f) => (f.id === vx.id ? { ...f, points: f.points.map((q, i) => (i === vx.index ? p : q)) } : f)));
                return;
              }
              onChange({ ...real, view: { zoom: d.view.zoom, lon: lonOf(worldX(d.view.lon, d.view.zoom) - dx, d.view.zoom), lat: latOf(worldY(d.view.lat, d.view.zoom) - dy, d.view.zoom) } });
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              drag.current = null;
              if (!d || d.moved) return;
              const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              const p = lonLatAt(e.clientX - rect.left, e.clientY - rect.top);
              const hit = (e.target as Element).closest('[data-feature]')?.getAttribute('data-feature');
              if (tool === 'pan') setSelected(hit ?? null);
              else if (tool === 'marker') add({ kind: 'marker', points: [p] });
              else if (tool === 'label') add({ kind: 'label', points: [p], name: 'Label' });
              else setDrawing((pts) => [...pts, p]);
            }}
            onDblClick={() => finish()}
          >
            <rect width={size.w} height={size.h} fill={style.sea} />
            {path && atlas && !tiles.length && (
              <>
                <path d={path(atlas.land) ?? ''} fill={style.land} stroke={style.border} stroke-width={0.6} />
                <path d={path(atlas.borders) ?? ''} fill="none" stroke={style.border} stroke-width={0.6} stroke-dasharray="3 2" />
              </>
            )}
            {tiles.map((t) => (
              <image key={t.key} href={t.href} x={t.x} y={t.y} width={t.size + 0.5} height={t.size + 0.5} />
            ))}
            {real.features.map((f) => {
              const pts = f.points.map((p) => at(p[0], p[1]));
              const isSel = f.id === selected;
              const d = `M${pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L')}`;
              return (
                <g key={f.id} data-feature={f.id} class={`mmk-feature${isSel ? ' is-selected' : ''}`}>
                  {f.kind === 'area' && <path d={`${d} Z`} fill={f.colour} fill-opacity={0.22} stroke={f.colour} stroke-width={isSel ? 3 : 2} />}
                  {f.kind === 'route' && <path d={d} fill="none" stroke={f.colour} stroke-width={isSel ? 5 : 3.5} stroke-linecap="round" stroke-linejoin="round" />}
                  {f.kind === 'marker' && pts[0] && <Pin x={pts[0][0]} y={pts[0][1]} colour={f.colour} symbol={f.symbol ?? 'pin'} />}
                  {(f.kind === 'marker' || f.kind === 'label') && pts[0] && (
                    <text
                      x={pts[0][0] + (f.kind === 'marker' ? 12 : 0)}
                      y={pts[0][1] + (f.kind === 'marker' ? -14 : 4)}
                      class={`mmk-label${f.kind === 'label' ? ' is-free' : ''}`}
                      fill={style.ink}
                      text-anchor={f.kind === 'label' ? 'middle' : 'start'}
                    >
                      {f.name}
                    </text>
                  )}
                  {isSel && f.kind !== 'marker' && f.kind !== 'label' && pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={5} class="mmk-vertex" data-vertex={i} data-owner={f.id} />)}
                </g>
              );
            })}
            {drawing.length > 0 && (
              <polyline
                points={[...drawing, ...(hover ? [hover] : [])]
                  .map((p) => at(p[0], p[1]))
                  .map((p) => p.join(','))
                  .join(' ')}
                fill="none"
                stroke="#0969da"
                stroke-width={2}
                stroke-dasharray="6 4"
              />
            )}
            <g transform={`translate(12 ${size.h - 18})`}>
              <rect x={-4} y={-14} width={bar.pixels + 8} height={22} rx={3} fill={style.land} fill-opacity={0.8} />
              <path d={`M0 0 V-6 M0 0 H${bar.pixels.toFixed(1)} V-6`} stroke={style.ink} stroke-width={2} fill="none" />
              <text x={bar.pixels / 2} y={-3} text-anchor="middle" class="mmk-small" fill={style.ink}>
                {bar.label}
              </text>
            </g>
            <g transform={`translate(${size.w - 26} 30)`}>
              <path d="M0 -16 L7 6 L0 1 L-7 6 Z" fill={style.ink} />
              <text y={20} text-anchor="middle" class="mmk-small" fill={style.ink}>
                N
              </text>
            </g>
            {real.legend && real.features.length > 0 && (
              <g transform="translate(12 12)">
                <rect width={190} height={24 + Math.min(10, real.features.length) * 18} rx={4} fill={style.land} fill-opacity={0.92} stroke={style.border} />
                <text x={10} y={17} class="mmk-legend-title" fill={style.ink}>
                  {real.title}
                </text>
                {real.features.slice(0, 10).map((f, i) => (
                  <g key={f.id} transform={`translate(10 ${32 + i * 18})`}>
                    <rect y={-8} width={12} height={10} rx={f.kind === 'marker' ? 5 : 1} fill={f.colour} />
                    <text x={18} y={1} class="mmk-small" fill={style.ink}>
                      {f.name}
                    </text>
                  </g>
                ))}
              </g>
            )}
            <text x={size.w - 8} y={size.h - 6} text-anchor="end" class="mmk-credit" fill={style.ink}>
              {tiles.length ? '© OpenStreetMap contributors' : `Natural Earth (${BORDERS[borders].name})`}
            </text>
          </svg>
        </div>
        <p class="tone-muted mmk-hint" data-testid="mmk-pointer">
          {hover ? `${hover[1].toFixed(5)}°, ${hover[0].toFixed(5)}°` : 'Drag to move the map, scroll to zoom.'}
        </p>
      </div>
      <aside class="mmk-side">
        <label class="mmk-field">
          <span class="control-label">Title</span>
          <input class="input input-small" value={real.title} onInput={(e) => onChange({ ...real, title: e.currentTarget.value })} />
        </label>
        <div class="mmk-row">
          <select class="select select-small" aria-label="Map style" value={real.style} onChange={(e) => onChange({ ...real, style: e.currentTarget.value as BaseStyle })}>
            {Object.entries(BASE_STYLES).map(([k, s]) => (
              <option key={k} value={k}>
                {s.name}
              </option>
            ))}
          </select>
          <label class="mmk-check">
            <input type="checkbox" checked={real.legend} onChange={(e) => onChange({ ...real, legend: e.currentTarget.checked })} /> Legend
          </label>
          <label class="mmk-check" title={networkStatus().ok ? 'OpenStreetMap tiles, fetched as you look' : 'Street maps need the desktop app with online checks on'}>
            <input type="checkbox" checked={real.streets} disabled={!networkStatus().ok} onChange={(e) => onChange({ ...real, streets: e.currentTarget.checked })} /> Street map
          </label>
        </div>
        <label class="mmk-field" title={BORDERS[borders].note}>
          <span class="control-label">Borders</span>
          <select class="select select-small" value={borders} onChange={(e) => onBorders(e.currentTarget.value as Borders)}>
            {Object.entries(BORDERS).map(([k, b]) => (
              <option key={k} value={k}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label class="mmk-field">
          <span class="control-label">Find a place, or paste coordinates or a map link</span>
          <input class="input input-small" value={search} data-testid="mmk-search" onInput={(e) => setSearch(e.currentTarget.value)} />
        </label>
        {search.trim() && (
          <ul class="mmk-results">
            {(() => {
              const point = parseLocation(search);
              const found = point ? [{ name: `${point.lat}, ${point.lon}`, lat: point.lat, lon: point.lon }] : findPlaces(search);
              if (!found.length) return <li class="tone-muted">No place found here; try coordinates.</li>;
              return found.map((p) => (
                <li key={p.name}>
                  <button
                    type="button"
                    class="mmk-result"
                    onClick={() => {
                      add({ kind: 'marker', points: [[p.lon, p.lat]], name: p.name });
                      setView({ lon: p.lon, lat: p.lat, zoom: Math.max(v.zoom, 10) });
                      setSearch('');
                    }}
                  >
                    {p.name}
                  </button>
                </li>
              ));
            })()}
          </ul>
        )}
        <h4 class="mmk-h">Features ({real.features.length})</h4>
        <ul class="mmk-list" data-testid="mmk-features">
          {real.features.map((f) => {
            const size2 = featureSize(f);
            return (
              <li key={f.id}>
                <button type="button" class={`mmk-item${f.id === selected ? ' is-active' : ''}`} onClick={() => setSelected(f.id)}>
                  <span class="mmk-swatch" style={{ background: f.colour }} />
                  <span class="mmk-grow">{f.name}</span>
                  <span class="tone-muted">
                    {size2.km2 !== undefined ? `${size2.km2.toFixed(size2.km2 < 10 ? 2 : 0)} km²` : size2.km !== undefined ? `${size2.km.toFixed(size2.km < 10 ? 2 : 1)} km` : f.kind}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {sel && (
          <div class="mmk-card" data-testid="mmk-selected">
            <input class="input input-small" aria-label="Name" value={sel.name} onInput={(e) => update(real.features.map((f) => (f.id === sel.id ? { ...f, name: e.currentTarget.value } : f)))} />
            <textarea
              class="input"
              rows={2}
              aria-label="Note"
              placeholder="Note"
              value={sel.note}
              onInput={(e) => update(real.features.map((f) => (f.id === sel.id ? { ...f, note: e.currentTarget.value } : f)))}
            />
            <div class="mmk-row">
              {FEATURE_COLOURS.map((c) => (
                <button
                  key={c}
                  type="button"
                  class={`mmk-swatch-button${sel.colour === c ? ' is-on' : ''}`}
                  style={{ background: c }}
                  aria-label={`Colour ${c}`}
                  onClick={() => update(real.features.map((f) => (f.id === sel.id ? { ...f, colour: c } : f)))}
                />
              ))}
            </div>
            {sel.kind === 'marker' && (
              <select
                class="select select-small"
                aria-label="Symbol"
                value={sel.symbol ?? 'pin'}
                onChange={(e) => update(real.features.map((f) => (f.id === sel.id ? { ...f, symbol: e.currentTarget.value } : f)))}
              >
                {SYMBOLS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            )}
            <p class="tone-muted mmk-small-text">
              {sel.points.length === 1
                ? `${(sel.points[0] as readonly [number, number])[1].toFixed(5)}°, ${(sel.points[0] as readonly [number, number])[0].toFixed(5)}°`
                : `${sel.points.length} points; drag the dots to reshape.`}
            </p>
            <button
              type="button"
              class="button button-small button-quiet"
              onClick={() => {
                update(real.features.filter((f) => f.id !== sel.id));
                setSelected(null);
              }}
            >
              Remove
            </button>
          </div>
        )}
        <h4 class="mmk-h">Files</h4>
        <div class="mmk-row">
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              void attempt(async () => {
                const files = await pickFiles('.geojson,.json,.kml,.kmz,.gpx,.tcx,.csv,.topojson');
                const added: MapFeature[] = [];
                for (const file of files) added.push(...fromGeoJson(await readGeo(file.name, new Uint8Array(await file.arrayBuffer())), uid));
                if (!added.length) return;
                update([...real.features, ...added]);
                setView(
                  fitView(
                    added.flatMap((f) => f.points.map((p) => ({ lon: p[0], lat: p[1] }))),
                    size.w,
                    size.h,
                    INDIA,
                  ),
                );
                notify(`Added ${added.length} feature${added.length === 1 ? '' : 's'}.`);
              })
            }
          >
            Open GeoJSON, KML, GPX…
          </button>
        </div>
        <div class="mmk-row">
          <button
            type="button"
            class="button button-small button-quiet"
            data-testid="mmk-geojson"
            onClick={() => void saveFile(`${name}.geojson`, JSON.stringify(fc(), null, 2), 'application/geo+json')}
          >
            GeoJSON
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => void saveFile(`${name}.kml`, toKml(fc(), real.title), 'application/vnd.google-earth.kml+xml')}>
            KML
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => void saveFile(`${name}.gpx`, toGpx(fc()), 'application/gpx+xml')}>
            GPX
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => void saveFile(`${name}.csv`, toCsv(fc()), 'text/csv')}>
            CSV
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => void attempt(async () => void saveFile(`${name}.svg`, await exportSvg(), 'image/svg+xml'))}>
            SVG
          </button>
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() => void attempt(async () => void saveFile(`${name}.png`, await svgToPng(await exportSvg(), size.w * 2, size.h * 2), 'image/png'))}
          >
            PNG
          </button>
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() =>
              void attempt(async () =>
                printDocument(
                  `<!doctype html><html><head><meta charset="utf-8"><title>${real.title}</title><style>body{margin:12mm;font:11pt system-ui}svg{width:100%;height:auto}</style></head><body><h1>${real.title.replace(/</g, '&lt;')}</h1>${await exportSvg()}<ul>${real.features.map((f) => `<li><b>${f.name.replace(/</g, '&lt;')}</b>${f.note ? ` — ${f.note.replace(/</g, '&lt;')}` : ''}</li>`).join('')}</ul></body></html>`,
                ),
              )
            }
          >
            Print
          </button>
        </div>
      </aside>
    </div>
  );
}

function Pin({ x, y, colour, symbol }: { x: number; y: number; colour: string; symbol: string }) {
  if (symbol === 'dot') return <circle cx={x} cy={y} r={6} fill={colour} stroke="#fff" stroke-width={2} />;
  const glyph: Record<string, string> = { star: '★', flag: '⚑', museum: '⌂', food: '◍', stay: '▰', station: '◫', view: '◉', pin: '' };
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M0 0 C-3 -7 -10 -11 -10 -18 A10 10 0 1 1 10 -18 C10 -11 3 -7 0 0 Z" fill={colour} stroke="#fff" stroke-width={1.5} />
      {glyph[symbol] ? (
        <text y={-14} text-anchor="middle" class="mmk-glyph">
          {glyph[symbol]}
        </text>
      ) : (
        <circle cy={-18} r={3.5} fill="#fff" />
      )}
    </g>
  );
}

/* ----------------------------------------------------------- worlds -- */

type WorldTool = 'pan' | 'raise' | 'lower' | 'realm' | 'erase-realm' | 'river' | 'road' | 'place' | 'label' | 'mountain' | 'forest' | 'hill' | 'erase';

let earthLand: Promise<string> | null = null;
const loadEarth = () =>
  (earthLand ??= Promise.all([import('topojson-client'), import('world-atlas/land-50m.json')]).then(([topo, world]) => {
    const topology = ((world as { default?: unknown }).default ?? world) as { objects: { land: never } };
    return earthPath(topo.feature(topology as never, topology.objects.land) as unknown as Feature);
  }));

function WorldMap({ world, onChange }: { world: WorldDoc; onChange: (w: WorldDoc | ((w: WorldDoc) => WorldDoc)) => void }) {
  const W = world.base === 'earth' ? 720 : world.settings.width;
  const H = world.base === 'earth' ? 360 : world.settings.height;
  const [view, setView] = useState({ x: 0, y: 0, w: W, h: H });
  const [tool, setTool] = useState<WorldTool>('pan');
  const [radius, setRadius] = useState(world.base === 'earth' ? 6 : 5);
  const [paintRealm, setPaintRealm] = useState(world.realms[0]?.id ?? 1);
  const [placeKind, setPlaceKind] = useState<Place['kind']>('town');
  const [selected, setSelected] = useState<string | null>(null);
  const [line, setLine] = useState<[number, number][]>([]);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [earth, setEarth] = useState<string>('');
  const svg = useRef<SVGSVGElement>(null);
  // Working copies while a brush stroke is under way (saved when it ends).
  const terrain = useRef<Terrain | null>(null);
  const owner = useRef<Uint8Array | null>(null);
  const [version, setVersion] = useState(0);
  const stroke = useRef<{ dirty: boolean; realms: Set<number> } | null>(null);

  useEffect(() => {
    setView({ x: 0, y: 0, w: W, h: H });
    terrain.current = null;
    owner.current = null;
    setVersion((n) => n + 1);
  }, [world.base, W, H]);
  useEffect(() => {
    if (world.base === 'earth') void loadEarth().then(setEarth, () => notify('The world map could not be loaded.', 'error'));
  }, [world.base]);

  // Decode the stored height field and realms once (and again when the stored copies change from outside a stroke).
  if (!stroke.current) {
    if (world.base === 'generated' && world.heights && (!terrain.current || terrain.current.width !== W || terrain.current.height !== H))
      terrain.current = { width: W, height: H, heights: unpackHeights(world.heights, W * H) };
    if (!owner.current || owner.current.length !== W * H) owner.current = unpackGrid(world.owner, W * H);
  }
  const t = terrain.current;
  const own = owner.current as Uint8Array;

  const land = useMemo(() => (world.base === 'earth' ? earth : t ? landPath(t.heights, W, H) : ''), [world.base, earth, t, version, world.heights]);
  // Realm outlines; during a brush stroke only the realms it touches are traced again.
  const shapeCache = useRef<Map<number, string>>(new Map());
  const realmShapes = useMemo(() => {
    const ids = world.realms.map((r) => r.id);
    const only = stroke.current?.realms;
    const todo = only && shapeCache.current.size ? ids.filter((id) => only.has(id)) : ids;
    const fresh = realmPaths(own, W, H, todo);
    const next = new Map(only ? shapeCache.current : []);
    for (const id of todo) {
      const d = fresh.get(id);
      if (d) next.set(id, d);
      else next.delete(id);
    }
    for (const id of [...next.keys()]) if (!ids.includes(id)) next.delete(id);
    shapeCache.current = next;
    return next as ReadonlyMap<number, string>;
  }, [own, world.realms, version, world.owner]);

  const picture = worldSvg(
    {
      width: W,
      height: H,
      land,
      realmPaths: realmShapes,
      realms: world.realms,
      rivers: world.rivers,
      roads: world.roads,
      places: world.places,
      labels: world.labels,
      symbols: world.symbols,
      style: world.style,
      decor: world.decor,
      title: world.title,
      scaleUnit: { cells: world.scaleCells, name: world.scaleName },
    },
    { view },
  );

  const toCell = (e: { clientX: number; clientY: number }): [number, number] => {
    const rect = (svg.current as SVGSVGElement).getBoundingClientRect();
    return [view.x + ((e.clientX - rect.left) / rect.width) * view.w, view.y + ((e.clientY - rect.top) / rect.height) * view.h];
  };

  // A stroke is stamped along the way from the last point, so a quick drag leaves no gaps.
  const lastStamp = useRef<[number, number] | null>(null);
  const paint = (x: number, y: number) => {
    const s = stroke.current;
    if (!s) return;
    const last = lastStamp.current;
    lastStamp.current = [x, y];
    if (last) {
      const steps = Math.floor(Math.hypot(x - last[0], y - last[1]) / Math.max(0.5, radius / 2));
      for (let k = 1; k <= steps; k++) stamp(last[0] + ((x - last[0]) * k) / (steps + 1), last[1] + ((y - last[1]) * k) / (steps + 1), s);
    }
    stamp(x, y, s);
    if (s.dirty) setVersion((n) => n + 1);
  };
  const stamp = (x: number, y: number, s: { dirty: boolean; realms: Set<number> }) => {
    if ((tool === 'raise' || tool === 'lower') && t) {
      brush(t, x, y, radius, tool === 'raise' ? 0.06 : -0.06);
      s.dirty = true;
    }
    if (tool === 'realm' || tool === 'erase-realm') {
      const value = tool === 'realm' ? paintRealm : 0;
      for (let yy = Math.max(0, Math.floor(y - radius)); yy <= Math.min(H - 1, Math.ceil(y + radius)); yy++) {
        for (let xx = Math.max(0, Math.floor(x - radius)); xx <= Math.min(W - 1, Math.ceil(x + radius)); xx++) {
          if (Math.hypot(xx + 0.5 - x, yy + 0.5 - y) > radius) continue;
          const i = yy * W + xx;
          if (own[i] !== value) {
            s.realms.add(own[i] as number);
            own[i] = value;
            s.dirty = true;
          }
        }
      }
      s.realms.add(value);
    }
  };

  const endStroke = () => {
    const s = stroke.current;
    stroke.current = null;
    lastStamp.current = null;
    if (!s?.dirty) return;
    onChange((w) => ({ ...w, ...(t && w.base === 'generated' ? { heights: packHeights(t.heights) } : {}), owner: packGrid(own) }));
  };

  const nearest = (x: number, y: number): string | null => {
    let best: string | null = null;
    let dist = Math.max(2, view.w / 80);
    for (const p of world.places) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < dist) {
        dist = d;
        best = p.id;
      }
    }
    for (const l of world.labels) {
      const d = Math.hypot(l.x - x, l.y - y);
      if (d < dist) {
        dist = d;
        best = l.id;
      }
    }
    return best;
  };

  const random = rng(Date.now() & 0xffff);
  const addAt = (x: number, y: number) => {
    if (tool === 'place') {
      const p: Place = { id: uid(), kind: placeKind, name: placeName(random, world.culture), x, y };
      onChange({ ...world, places: [...world.places, p] });
      setSelected(p.id);
    } else if (tool === 'label') {
      const l: Label = { id: uid(), text: 'New label', x, y, size: Math.max(W, H) / 80, angle: 0, kind: 'region' };
      onChange({ ...world, labels: [...world.labels, l] });
      setSelected(l.id);
    } else if (tool === 'mountain' || tool === 'forest' || tool === 'hill') {
      onChange({ ...world, symbols: [...world.symbols, { kind: tool, x, y, size: tool === 'mountain' ? 1.6 : 1 }] });
    } else if (tool === 'erase') {
      const r = radius;
      onChange({
        ...world,
        symbols: world.symbols.filter((s) => Math.hypot(s.x - x, s.y - y) > r),
        rivers: world.rivers.filter((rv) => !rv.points.some((q) => Math.hypot(q[0] - x, q[1] - y) < r / 2)),
        roads: world.roads.filter((rd) => !rd.points.some((q) => Math.hypot(q[0] - x, q[1] - y) < r / 2)),
      });
    } else if (tool === 'river' || tool === 'road') setLine((l) => [...l, [x, y]]);
  };

  const finishLine = () => {
    if (line.length >= 2) {
      if (tool === 'river') onChange({ ...world, rivers: [...world.rivers, { id: uid(), points: line, width: 1.2 }] });
      if (tool === 'road') onChange({ ...world, roads: [...world.roads, { id: uid(), points: line, kind: 'road' }] });
    }
    setLine([]);
  };

  const regenerate = (settings: TerrainSettings, realmCount = world.realmCount, culture = world.culture) => {
    const next = generatedWorld(settings, realmCount, culture, world.title, world.style);
    terrain.current = null;
    owner.current = null;
    onChange({ ...next, decor: world.decor, scaleCells: world.scaleCells, scaleName: world.scaleName });
    setPaintRealm(next.realms[0]?.id ?? 1);
  };

  const standalone = () =>
    worldSvg(
      {
        width: W,
        height: H,
        land,
        realmPaths: realmShapes,
        realms: world.realms,
        rivers: world.rivers,
        roads: world.roads,
        places: world.places,
        labels: world.labels,
        symbols: world.symbols,
        style: world.style,
        decor: world.decor,
        title: world.title,
        scaleUnit: { cells: world.scaleCells, name: world.scaleName },
      },
      { standalone: true, view },
    );

  const selPlace = world.places.find((p) => p.id === selected);
  const selLabel = world.labels.find((l) => l.id === selected);
  const name = fileSlug(world.title);
  const zoomBy = (factor: number, cx = view.x + view.w / 2, cy = view.y + view.h / 2) =>
    setView((vv) => {
      const w2 = Math.max(W / 40, Math.min(W * 1.2, vv.w * factor));
      const h2 = (w2 * H) / W;
      return { x: cx - ((cx - vv.x) / vv.w) * w2, y: cy - ((cy - vv.y) / vv.h) * h2, w: w2, h: h2 };
    });
  const pan = useRef<{ x: number; y: number; view: typeof view } | null>(null);
  const tools: { value: WorldTool; label: string }[] = [
    { value: 'pan', label: 'Move and pick' },
    ...(world.base === 'generated'
      ? [
          { value: 'raise' as const, label: 'Raise land' },
          { value: 'lower' as const, label: 'Lower land' },
        ]
      : []),
    { value: 'realm', label: 'Paint realm' },
    { value: 'erase-realm', label: 'Unclaim' },
    { value: 'river', label: 'River' },
    { value: 'road', label: 'Road' },
    { value: 'place', label: 'Place' },
    { value: 'label', label: 'Label' },
    { value: 'mountain', label: 'Mountain' },
    { value: 'hill', label: 'Hill' },
    { value: 'forest', label: 'Forest' },
    { value: 'erase', label: 'Rub out' },
  ];
  const lonLat = hover && world.base === 'earth' ? cellToLonLat(hover[0], hover[1]) : null;

  return (
    <div class="mmk-layout">
      <div class="mmk-main">
        <div class="mmk-bar mmk-tools" role="toolbar" aria-label="World tools">
          {tools.map((x) => (
            <button
              key={x.value}
              type="button"
              class={`button button-small${tool === x.value ? '' : ' button-quiet'}`}
              aria-pressed={tool === x.value}
              data-testid={`mmk-tool-${x.value}`}
              onClick={() => {
                finishLine();
                setTool(x.value);
              }}
            >
              {x.label}
            </button>
          ))}
        </div>
        <div class="mmk-bar">
          {['raise', 'lower', 'realm', 'erase-realm', 'erase'].includes(tool) && (
            <label class="mmk-check">
              Brush
              <input type="range" min={1} max={world.base === 'earth' ? 40 : 20} value={radius} onInput={(e) => setRadius(Number(e.currentTarget.value))} />
            </label>
          )}
          {tool === 'realm' && (
            <select class="select select-small" aria-label="Realm to paint" value={String(paintRealm)} onChange={(e) => setPaintRealm(Number(e.currentTarget.value))}>
              {world.realms.map((r) => (
                <option key={r.id} value={String(r.id)}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          {tool === 'place' && (
            <select class="select select-small" aria-label="Kind of place" value={placeKind} onChange={(e) => setPlaceKind(e.currentTarget.value as Place['kind'])}>
              {(['capital', 'city', 'town', 'castle', 'port', 'ruin', 'temple'] as const).map((k) => (
                <option key={k} value={k}>
                  {k.charAt(0).toUpperCase() + k.slice(1)}
                </option>
              ))}
            </select>
          )}
          {(tool === 'river' || tool === 'road') && <span class="tone-muted mmk-hint">Click points along it; double-click or Enter to finish.</span>}
          <span class="mmk-grow" />
          <span class="tone-muted mmk-hint">{lonLat ? `${lonLat[1].toFixed(1)}°, ${lonLat[0].toFixed(1)}°` : ''}</span>
          <button type="button" class="icon-button" aria-label="Zoom in" onClick={() => zoomBy(0.7)}>
            +
          </button>
          <button type="button" class="icon-button" aria-label="Zoom out" onClick={() => zoomBy(1 / 0.7)}>
            −
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => setView({ x: 0, y: 0, w: W, h: H })}>
            Whole map
          </button>
        </div>
        <div class="mmk-world">
          <svg
            ref={svg}
            viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
            preserveAspectRatio="xMidYMid meet"
            class="mmk-world-svg"
            data-testid="mmk-world"
            role="img"
            aria-label={`${world.title}: ${world.realms.length} realms, ${world.places.length} places`}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: the map takes keys (Enter finishes a line, Escape drops it)
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter') finishLine();
              if (e.key === 'Escape') setLine([]);
            }}
            onWheel={(e) => {
              e.preventDefault();
              const [x, y] = toCell(e);
              zoomBy(e.deltaY < 0 ? 0.8 : 1.25, x, y);
            }}
            onPointerDown={(e) => {
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              const [x, y] = toCell(e);
              if (tool === 'pan') {
                const hit = nearest(x, y);
                setSelected(hit);
                pan.current = { x: e.clientX, y: e.clientY, view };
                return;
              }
              if (['raise', 'lower', 'realm', 'erase-realm'].includes(tool)) {
                stroke.current = { dirty: false, realms: new Set() };
                paint(x, y);
                return;
              }
              addAt(x, y);
            }}
            onPointerMove={(e) => {
              const [x, y] = toCell(e);
              setHover([x, y]);
              if (stroke.current) paint(x, y);
              const p = pan.current;
              if (p) {
                const rect = (svg.current as SVGSVGElement).getBoundingClientRect();
                const sx = p.view.w / rect.width;
                setView({ ...p.view, x: p.view.x - (e.clientX - p.x) * sx, y: p.view.y - (e.clientY - p.y) * sx });
              }
            }}
            onPointerUp={() => {
              pan.current = null;
              endStroke();
            }}
            onDblClick={() => finishLine()}
          >
            <g dangerouslySetInnerHTML={{ __html: picture }} />
            {line.length > 0 && (
              <polyline
                points={[...line, ...(hover ? [hover] : [])].map((p) => p.join(',')).join(' ')}
                fill="none"
                stroke="#0969da"
                stroke-width={Math.max(0.2, view.w / 400)}
                stroke-dasharray={`${view.w / 120} ${view.w / 200}`}
              />
            )}
            {hover && ['raise', 'lower', 'realm', 'erase-realm', 'erase'].includes(tool) && (
              <circle cx={hover[0]} cy={hover[1]} r={radius} fill="none" stroke="#0969da" stroke-width={Math.max(0.15, view.w / 500)} />
            )}
            {selected &&
              (() => {
                const it = selPlace ?? selLabel;
                return it ? <circle cx={it.x} cy={it.y} r={Math.max(1.4, view.w / 90)} fill="none" stroke="#0969da" stroke-width={Math.max(0.2, view.w / 400)} /> : null;
              })()}
          </svg>
        </div>
      </div>
      <aside class="mmk-side">
        <label class="mmk-field">
          <span class="control-label">Title</span>
          <input class="input input-small" value={world.title} onInput={(e) => onChange({ ...world, title: e.currentTarget.value })} />
        </label>
        <Segmented
          label="World"
          value={world.base}
          choices={[
            { value: 'generated', label: 'Generated' },
            { value: 'earth', label: 'The real Earth' },
          ]}
          onChange={(base) => {
            if (base === world.base) return;
            onChange(base === 'earth' ? earthWorld(world.title) : generatedWorld(DEFAULT_TERRAIN, 6, world.culture, world.title, world.style));
          }}
        />
        {world.base === 'generated' && (
          <div class="mmk-card">
            <div class="mmk-grid2">
              <label class="mmk-field">
                <span class="control-label">Seed</span>
                <input
                  class="input input-small"
                  type="number"
                  value={world.settings.seed}
                  data-testid="mmk-seed"
                  onChange={(e) => regenerate({ ...world.settings, seed: Number(e.currentTarget.value) || 1 })}
                />
              </label>
              <label class="mmk-field">
                <span class="control-label">Realms</span>
                <input
                  class="input input-small"
                  type="number"
                  min={1}
                  max={12}
                  value={world.realmCount}
                  onChange={(e) => regenerate(world.settings, Math.max(1, Math.min(12, Number(e.currentTarget.value) || 1)))}
                />
              </label>
              <label class="mmk-field">
                <span class="control-label">Land ({Math.round(world.settings.land * 100)} %)</span>
                <input type="range" min={0.15} max={0.75} step={0.01} value={world.settings.land} onChange={(e) => regenerate({ ...world.settings, land: Number(e.currentTarget.value) })} />
              </label>
              <label class="mmk-field">
                <span class="control-label">Coasts</span>
                <input type="range" min={0.35} max={0.68} step={0.01} value={world.settings.roughness} onChange={(e) => regenerate({ ...world.settings, roughness: Number(e.currentTarget.value) })} />
              </label>
              <label class="mmk-field">
                <span class="control-label">Land masses</span>
                <input type="range" min={1} max={6} step={0.1} value={world.settings.scale} onChange={(e) => regenerate({ ...world.settings, scale: Number(e.currentTarget.value) })} />
              </label>
              <label class="mmk-field">
                <span class="control-label">Names</span>
                <select class="select select-small" value={world.culture} onChange={(e) => regenerate(world.settings, world.realmCount, e.currentTarget.value as Culture)}>
                  {CULTURES.map((c) => (
                    <option key={c} value={c}>
                      {c.replace('-', ' ')}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button type="button" class="button button-small" data-testid="mmk-generate" onClick={() => regenerate({ ...world.settings, seed: Math.floor(Math.random() * 1e6) })}>
              New world
            </button>
          </div>
        )}
        <div class="mmk-row">
          <select class="select select-small" aria-label="Style" value={world.style} onChange={(e) => onChange({ ...world, style: e.currentTarget.value as MapStyle })}>
            <option value="parchment">Old parchment</option>
            <option value="atlas">Atlas colours</option>
            <option value="ink">Pen and ink</option>
          </select>
          {(['compass', 'scale', 'cartouche', 'frame', 'grid'] as const).map((k) => (
            <label key={k} class="mmk-check">
              <input type="checkbox" checked={world.decor[k]} onChange={(e) => onChange({ ...world, decor: { ...world.decor, [k]: e.currentTarget.checked } })} /> {k === 'cartouche' ? 'title' : k}
            </label>
          ))}
        </div>
        <h4 class="mmk-h">Realms</h4>
        <ul class="mmk-list" data-testid="mmk-realms">
          {world.realms.map((r) => (
            <li key={r.id} class="mmk-row">
              <input
                type="color"
                aria-label={`Colour of ${r.name}`}
                value={r.colour}
                onInput={(e) => onChange({ ...world, realms: world.realms.map((x) => (x.id === r.id ? { ...x, colour: e.currentTarget.value } : x)) })}
              />
              <input
                class="input input-small mmk-grow"
                aria-label="Realm name"
                value={r.name}
                onInput={(e) =>
                  onChange({
                    ...world,
                    realms: world.realms.map((x) => (x.id === r.id ? { ...x, name: e.currentTarget.value } : x)),
                    labels: world.labels.map((l) => (l.id === `realm-${r.id}` ? { ...l, text: e.currentTarget.value } : l)),
                  })
                }
              />
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() => {
                  setPaintRealm(r.id);
                  setTool('realm');
                }}
              >
                Paint
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          class="button button-small button-quiet"
          disabled={world.realms.length >= 60}
          onClick={() => {
            const id = Math.max(0, ...world.realms.map((r) => r.id)) + 1;
            const realm: Realm = { id, name: realmName(random, world.culture), colour: REALM_COLOURS[(id - 1) % REALM_COLOURS.length] as string };
            onChange({ ...world, realms: [...world.realms, realm] });
            setPaintRealm(id);
            setTool('realm');
          }}
        >
          Add a realm
        </button>
        {selPlace && (
          <div class="mmk-card">
            <input
              class="input input-small"
              aria-label="Place name"
              value={selPlace.name}
              onInput={(e) => onChange({ ...world, places: world.places.map((p) => (p.id === selPlace.id ? { ...p, name: e.currentTarget.value } : p)) })}
            />
            <select
              class="select select-small"
              aria-label="Kind of place"
              value={selPlace.kind}
              onChange={(e) => onChange({ ...world, places: world.places.map((p) => (p.id === selPlace.id ? { ...p, kind: e.currentTarget.value as Place['kind'] } : p)) })}
            >
              {(['capital', 'city', 'town', 'castle', 'port', 'ruin', 'temple'] as const).map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
            <button type="button" class="button button-small button-quiet" onClick={() => onChange({ ...world, places: world.places.filter((p) => p.id !== selPlace.id) })}>
              Remove place
            </button>
          </div>
        )}
        {selLabel && (
          <div class="mmk-card">
            <input
              class="input input-small"
              aria-label="Label text"
              value={selLabel.text}
              onInput={(e) => onChange({ ...world, labels: world.labels.map((l) => (l.id === selLabel.id ? { ...l, text: e.currentTarget.value } : l)) })}
            />
            <label class="mmk-field">
              <span class="control-label">Size</span>
              <input
                type="range"
                min={0.5}
                max={Math.max(W, H) / 20}
                step={0.1}
                value={selLabel.size}
                onInput={(e) => onChange({ ...world, labels: world.labels.map((l) => (l.id === selLabel.id ? { ...l, size: Number(e.currentTarget.value) } : l)) })}
              />
            </label>
            <label class="mmk-field">
              <span class="control-label">Turn ({selLabel.angle}°)</span>
              <input
                type="range"
                min={-90}
                max={90}
                value={selLabel.angle}
                onInput={(e) => onChange({ ...world, labels: world.labels.map((l) => (l.id === selLabel.id ? { ...l, angle: Number(e.currentTarget.value) } : l)) })}
              />
            </label>
            <select
              class="select select-small"
              aria-label="Kind of label"
              value={selLabel.kind}
              onChange={(e) => onChange({ ...world, labels: world.labels.map((l) => (l.id === selLabel.id ? { ...l, kind: e.currentTarget.value as Label['kind'] } : l)) })}
            >
              <option value="realm">Realm</option>
              <option value="region">Region</option>
              <option value="sea">Sea</option>
              <option value="place">Place</option>
            </select>
            <button type="button" class="button button-small button-quiet" onClick={() => onChange({ ...world, labels: world.labels.filter((l) => l.id !== selLabel.id) })}>
              Remove label
            </button>
          </div>
        )}
        <h4 class="mmk-h">Files</h4>
        <div class="mmk-row">
          <button type="button" class="button button-small button-quiet" data-testid="mmk-world-svg" onClick={() => void saveFile(`${name}.svg`, standalone(), 'image/svg+xml')}>
            SVG
          </button>
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() => void attempt(async () => void saveFile(`${name}.png`, await svgToPng(standalone(), Math.round(view.w * 8), Math.round(view.h * 8)), 'image/png'))}
          >
            PNG
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => void saveFile(`${name}.map.json`, JSON.stringify(world), 'application/json')}>
            Save map
          </button>
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() =>
              void attempt(async () => {
                const [file] = await pickFiles('.json');
                if (!file) return;
                const parsed = JSON.parse(await readTextFile(file)) as WorldDoc;
                if (!parsed || !Array.isArray(parsed.realms) || typeof parsed.owner !== 'string') throw new Error('That is not a Map Maker world.');
                terrain.current = null;
                owner.current = null;
                onChange(parsed);
              })
            }
          >
            Open map
          </button>
        </div>
        <label class="mmk-field">
          <span class="control-label">Scale bar unit</span>
          <span class="mmk-row">
            <input class="input input-small mmk-grow" aria-label="Unit name" value={world.scaleName} onInput={(e) => onChange({ ...world, scaleName: e.currentTarget.value })} />
            <input
              class="input input-small mmk-num"
              type="number"
              min={1}
              aria-label="Cells per unit"
              value={world.scaleCells}
              onChange={(e) => onChange({ ...world, scaleCells: Math.max(1, Number(e.currentTarget.value) || 10) })}
            />
          </span>
        </label>
        <p class="tone-muted mmk-small-text">
          {world.base === 'earth'
            ? 'Paint realms over the real coastlines for alternate histories; one grid cell is half a degree.'
            : 'Raise and lower the land with the brushes; realms, rivers, roads, places and labels go on top.'}
        </p>
      </aside>
    </div>
  );
}

export default defineCustomTool(MapMaker);
