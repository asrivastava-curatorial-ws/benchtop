/**
 * Map Maker's True size mode, after thetruesize.com: countries (or your own outlines) dragged
 * across a Web Mercator map keep their real size, so a country moved towards the equator shrinks
 * on the map and one moved towards a pole swells, as everything else there does.
 */
import { geoGraticule10, geoMercator, geoPath } from 'd3-geo';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { uid } from '../../lib/kv-store';
import { BORDERS, type Borders, type Countries, findCountries, loadCountries } from '../../lib/mapmaker/countries';
import {
  type AreaUnits,
  areaKm2,
  centroidOf,
  clampPlace,
  contains,
  densify,
  equalAreaCircles,
  formatArea,
  formatRatio,
  latitudeName,
  mercatorStretch,
  normaliseLon,
  placeShape,
  type Shape,
  shapeFromGeoJson,
} from '../../lib/mapmaker/truesize';
import { pickFile, readTextFile, saveFile } from '../../platform';
import { encodeCanvas, rasterizeSvg } from '../../ui/canvas';
import { attempt, notify } from '../../ui/toast';

export interface TrueSizeShape {
  readonly id: string;
  /** A country's code, or `custom:` and the id of one of your own outlines. */
  readonly code: string;
  readonly name: string;
  readonly colour: string;
  /** Where its centre is now; null while it is at home. */
  readonly at: readonly [number, number] | null;
  /** Degrees clockwise. */
  readonly spin: number;
}

export interface CustomShape {
  readonly id: string;
  readonly name: string;
  readonly shape: Shape;
}

export interface TrueSizeView {
  readonly lon: number;
  readonly lat: number;
  readonly zoom: number;
}

export interface TrueSizeDoc {
  readonly shapes: readonly TrueSizeShape[];
  readonly custom: readonly CustomShape[];
  /** The code of the shape every other one is compared with. */
  readonly reference: string;
  readonly view: TrueSizeView;
  readonly circles: boolean;
  readonly ghosts: boolean;
  readonly labels: boolean;
  readonly units: AreaUnits;
}

export const SHAPE_COLOURS = ['#e8590c', '#1971c2', '#2f9e44', '#c2255c', '#7048e8', '#0c8599', '#e67700', '#5c940d'] as const;

export const defaultTrueSize = (): TrueSizeDoc => ({
  shapes: [
    { id: 'india', code: 'IND', name: 'India', colour: SHAPE_COLOURS[0], at: null, spin: 0 },
    { id: 'greenland', code: 'GRL', name: 'Greenland', colour: SHAPE_COLOURS[1], at: [50, 24], spin: 0 },
  ],
  custom: [],
  reference: 'IND',
  view: { lon: 30, lat: 38, zoom: 1.7 },
  circles: false,
  ghosts: true,
  labels: true,
  units: 'km',
});

export function validTrueSize(stored: unknown): TrueSizeDoc {
  const d = stored as Partial<TrueSizeDoc> | null | undefined;
  const base = defaultTrueSize();
  if (!d || typeof d !== 'object' || !Array.isArray(d.shapes)) return base;
  return { ...base, ...d, custom: Array.isArray(d.custom) ? d.custom : [], view: d.view && Number.isFinite(d.view.zoom) ? d.view : base.view };
}

/** One million square kilometres: the area of each circle in the equal-area overlay. */
const CIRCLE_KM2 = 1_000_000;
const MAX_ZOOM = 8;
const DEG = 180 / Math.PI;
const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + lat / DEG / 2));
const unmerc = (y: number) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * DEG;
const scaleOf = (zoom: number) => (256 * 2 ** zoom) / (2 * Math.PI);

interface Prepared {
  readonly shape: Shape;
  readonly home: [number, number];
  readonly km2: number;
}

function prepare(source: Shape): Prepared {
  const shape = densify(source, 1);
  return { shape, home: centroidOf(shape), km2: areaKm2(shape) };
}

interface Props {
  readonly doc: TrueSizeDoc;
  readonly onChange: (next: TrueSizeDoc | ((d: TrueSizeDoc) => TrueSizeDoc)) => void;
  readonly borders: Borders;
  readonly onBorders: (b: Borders) => void;
}

export function TrueSizeMap({ doc, onChange, borders, onBorders }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 900, h: 560 });
  const [countries, setCountries] = useState<Countries | null>(null);
  const [selected, setSelected] = useState<string | null>(doc.shapes[0]?.id ?? null);
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState(false);
  const drag = useRef<
    | { kind: 'pan'; x: number; y: number; view: TrueSizeView; moved: boolean }
    | { kind: 'shape'; id: string; x: number; y: number; start: [number, number]; spin: number; turn: boolean; moved: boolean }
    | null
  >(null);
  const v = doc.view;

  useEffect(() => {
    let live = true;
    setCountries(null);
    loadCountries(borders).then(
      (c) => live && setCountries(c),
      () => notify('The country outlines could not be loaded.', 'error'),
    );
    return () => {
      live = false;
    };
  }, [borders]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: Math.max(320, el.clientWidth), h: Math.max(340, Math.round(Math.min(window.innerHeight * 0.72, el.clientWidth * 0.62))) });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  // The narrowest zoom still fills the width with one copy of the world.
  const minZoom = Math.log2(size.w / 256);
  const zoom = Math.max(minZoom, Math.min(MAX_ZOOM, v.zoom));
  const scale = scaleOf(zoom);
  const projection = useMemo(
    () =>
      geoMercator()
        .rotate([-v.lon, 0])
        .center([0, v.lat])
        .scale(scale)
        .translate([size.w / 2, size.h / 2])
        .precision(0.4),
    [v.lon, v.lat, scale, size.w, size.h],
  );
  const path = useMemo(() => geoPath(projection), [projection]);
  const setView = (view: TrueSizeView) => onChange((d) => ({ ...d, view }));

  /* ---------------------------------------------------------- the shapes -- */

  // Outlines ready to move: with extra points, their centre and their area (kept per border edition).
  const prepared = useRef(new Map<string, Prepared>());
  const keyOf = (code: string) => (code.startsWith('custom:') ? code : `${borders}:${code}`);
  const prep = (code: string): Prepared | null => {
    const known = prepared.current.get(keyOf(code));
    if (known) return known;
    const source = code.startsWith('custom:') ? doc.custom.find((c) => `custom:${c.id}` === code)?.shape : countries?.byCode.get(code)?.shape;
    if (!source) return null;
    const made = prepare(source);
    prepared.current.set(keyOf(code), made);
    return made;
  };

  const refArea = prep(doc.reference)?.km2 ?? 0;
  const refName =
    doc.shapes.find((s) => s.code === doc.reference)?.name ??
    (doc.reference.startsWith('custom:') ? doc.custom.find((c) => `custom:${c.id}` === doc.reference)?.name : countries?.byCode.get(doc.reference)?.name) ??
    doc.reference;

  const updateShape = (id: string, change: Partial<TrueSizeShape>) => onChange((d) => ({ ...d, shapes: d.shapes.map((s) => (s.id === id ? { ...s, ...change } : s)) }));
  const removeShape = (id: string) => {
    onChange((d) => ({ ...d, shapes: d.shapes.filter((s) => s.id !== id) }));
    if (selected === id) setSelected(null);
  };
  const addShape = (code: string, name: string, custom?: CustomShape) => {
    const used = new Set(doc.shapes.map((s) => s.colour));
    const colour = SHAPE_COLOURS.find((c) => !used.has(c)) ?? SHAPE_COLOURS[doc.shapes.length % SHAPE_COLOURS.length] ?? '#e8590c';
    const id = uid();
    if (custom) prepared.current.set(keyOf(code), prepare(custom.shape));
    const p = prep(code);
    onChange((d) => ({
      ...d,
      custom: custom ? [...d.custom, custom] : d.custom,
      shapes: [...d.shapes, { id, code, name, colour, at: null, spin: 0 }],
      // Bring its home into view.
      view: p ? { ...d.view, lon: p.home[0], lat: Math.max(-70, Math.min(70, p.home[1])) } : d.view,
    }));
    setSelected(id);
  };

  const placed = useMemo(() => {
    const out = new Map<string, { shape: Shape; centre: [number, number]; home: [number, number]; km2: number }>();
    for (const s of doc.shapes) {
      const p = prep(s.code);
      if (!p) continue;
      out.set(s.id, { shape: placeShape(p.shape, p.home, s.at, s.spin), centre: s.at ? [s.at[0], s.at[1]] : p.home, home: p.home, km2: p.km2 });
    }
    return out;
  }, [doc.shapes, doc.custom, countries]);

  /* ---------------------------------------------------------- base layers -- */

  const base = useMemo(() => {
    if (!countries) return null;
    return {
      graticule: path(geoGraticule10()) ?? '',
      land: path(countries.land) ?? '',
      borders: path(countries.borders) ?? '',
      equator:
        path({
          type: 'LineString',
          coordinates: [
            [-180, 0],
            [-90, 0],
            [0, 0],
            [90, 0],
            [180, 0],
          ],
        }) ?? '',
    };
  }, [countries, path]);
  const circles = useMemo(() => (doc.circles ? (path({ type: 'MultiPolygon', coordinates: equalAreaCircles(CIRCLE_KM2) }) ?? '') : ''), [doc.circles, path]);

  /* ------------------------------------------------------------ pointer -- */

  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const rect = (svgRef.current as SVGSVGElement).getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  };

  const zoomAt = (sx: number, sy: number, dz: number) => {
    const z2 = Math.max(minZoom, Math.min(MAX_ZOOM, zoom + dz));
    const p = projection.invert?.([sx, sy]);
    if (!p) return;
    const s2 = scaleOf(z2);
    const lon = normaliseLon(p[0] - ((sx - size.w / 2) / s2) * DEG);
    const lat = Math.max(-80, Math.min(80, unmerc(merc(p[1]) + (sy - size.h / 2) / s2)));
    setView({ lon, lat, zoom: z2 });
  };

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const [sx, sy] = local(e);
      zoomAt(sx, sy, -e.deltaY * (e.deltaMode === 1 ? 0.06 : 0.0022));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    const shapeId = (e.target as Element).closest('[data-shape]')?.getAttribute('data-shape');
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    box.current?.focus({ preventScroll: true });
    if (shapeId && e.button === 0 && !picking) {
      const s = doc.shapes.find((x) => x.id === shapeId);
      const pl = placed.get(shapeId);
      if (!s || !pl) return;
      setSelected(shapeId);
      const start = projection(pl.centre) ?? [size.w / 2, size.h / 2];
      drag.current = { kind: 'shape', id: shapeId, x: e.clientX, y: e.clientY, start: [start[0], start[1]], spin: s.spin, turn: e.shiftKey, moved: false };
      return;
    }
    drag.current = { kind: 'pan', x: e.clientX, y: e.clientY, view: { ...v, zoom }, moved: false };
  };

  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    if (d.kind === 'pan') {
      const s = scaleOf(d.view.zoom);
      setView({ zoom: d.view.zoom, lon: normaliseLon(d.view.lon - (dx / s) * DEG), lat: Math.max(-80, Math.min(80, unmerc(merc(d.view.lat) + dy / s))) });
      return;
    }
    if (d.turn) {
      updateShape(d.id, { spin: Math.round(((((d.spin + dx * 0.6 + 180) % 360) + 360) % 360) - 180) });
      return;
    }
    const p = projection.invert?.([d.start[0] + dx, d.start[1] + dy]);
    if (p) updateShape(d.id, { at: clampPlace(p) });
  };

  const onPointerUp = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved || d.kind !== 'pan') return;
    const [sx, sy] = local(e);
    const p = projection.invert?.([sx, sy]);
    if (!p || !countries) return;
    if (picking) {
      const hit = countries.list.find((c) => contains(c.shape, p));
      if (hit) {
        addShape(hit.code, hit.name);
        setPicking(false);
      } else notify('There is no country there: click on land.', 'info');
      return;
    }
    setSelected(null);
  };

  const onKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('input,select,textarea')) return;
    const s = doc.shapes.find((x) => x.id === selected);
    if (e.key === 'Escape') {
      setPicking(false);
      setSelected(null);
      return;
    }
    if (!s) return;
    const pl = placed.get(s.id);
    if (!pl) return;
    const step = e.shiftKey ? 10 : 2;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      updateShape(s.id, { at: clampPlace([pl.centre[0] + move[0], pl.centre[1] + move[1]]) });
    } else if (e.key === '[' || e.key === ']') updateShape(s.id, { spin: s.spin + (e.key === '[' ? -5 : 5) });
    else if (e.key === 'Delete' || e.key === 'Backspace') removeShape(s.id);
    else if (e.key.toLowerCase() === 'h') updateShape(s.id, { at: null, spin: 0 });
  };

  /* ------------------------------------------------------------ outputs -- */

  const svgText = () => {
    const el = svgRef.current;
    if (!el) return '';
    const copy = el.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return new XMLSerializer().serializeToString(copy);
  };

  const openShape = () =>
    attempt(async () => {
      const file = await pickFile('.geojson,.json');
      if (!file) return;
      const { name, shape } = shapeFromGeoJson(JSON.parse(await readTextFile(file)), file.name.replace(/\.[^.]+$/, ''));
      const id = uid();
      addShape(`custom:${id}`, name, { id, name, shape });
    });

  const sel = doc.shapes.find((s) => s.id === selected) ?? null;
  const selPlaced = sel ? placed.get(sel.id) : undefined;
  const matches = countries ? findCountries(countries, search) : [];
  const refChoices = [...new Map([...doc.shapes.map((s) => [s.code, s.name] as const), [doc.reference, refName] as const]).entries()];

  return (
    <div class="mmk-layout tsz-layout">
      <div class="mmk-main">
        <div class="mmk-bar">
          <button type="button" class={`button button-small${picking ? ' is-on' : ' button-quiet'}`} aria-pressed={picking} data-testid="tsz-pick" onClick={() => setPicking((p) => !p)}>
            {picking ? 'Click a country…' : 'Pick on the map'}
          </button>
          <span class="tone-muted mmk-hint">{picking ? 'Click any country to add it; Esc stops.' : 'Drag a shape to move it; Shift-drag turns it.'}</span>
          <span class="mmk-grow" />
          <button type="button" class="icon-button" aria-label="Zoom in" onClick={() => zoomAt(size.w / 2, size.h / 2, 0.5)}>
            +
          </button>
          <button type="button" class="icon-button" aria-label="Zoom out" onClick={() => zoomAt(size.w / 2, size.h / 2, -0.5)}>
            −
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => setView({ lon: 20, lat: 25, zoom: minZoom })}>
            Whole world
          </button>
        </div>
        <div
          ref={box}
          class={`mmk-map tsz-map${picking ? ' is-drawing' : ''}`}
          role="application"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the map takes keys (arrows move the selected shape, [ and ] turn it, H sends it home)
          tabIndex={0}
          onKeyDown={onKey}
          aria-label="True size map: drag shapes to move them, drag the sea to look around, scroll to zoom; arrow keys move the selected shape, [ and ] turn it, H sends it home"
        >
          <svg
            ref={svgRef}
            width={size.w}
            height={size.h}
            viewBox={`0 0 ${size.w} ${size.h}`}
            data-testid="tsz-map"
            role="img"
            aria-label={`True size map: ${doc.shapes.map((s) => s.name).join(', ') || 'no shapes yet'}`}
            font-family="Barlow, system-ui, sans-serif"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              drag.current = null;
            }}
          >
            <rect width={size.w} height={size.h} fill="#c7dcea" />
            {base && (
              <>
                <path d={base.graticule} fill="none" stroke="#9fbcd2" stroke-width={0.6} />
                <path d={base.land} fill="#f2efe6" stroke="#b9b29f" stroke-width={0.6} />
                <path d={base.borders} fill="none" stroke="#b9b29f" stroke-width={0.6} />
                <path d={base.equator} fill="none" stroke="#7d9bb3" stroke-width={1} stroke-dasharray="5 4" />
              </>
            )}
            {circles && <path d={circles} fill="#7048e8" fill-opacity={0.08} stroke="#7048e8" stroke-opacity={0.55} stroke-width={1} />}
            {doc.ghosts &&
              doc.shapes.map((s) => {
                const pl = placed.get(s.id);
                const p = prep(s.code);
                if (!pl || !p || (!s.at && !s.spin)) return null;
                return (
                  <path key={`ghost-${s.id}`} d={path({ type: 'MultiPolygon', coordinates: p.shape }) ?? ''} fill="none" stroke={s.colour} stroke-width={1.4} stroke-dasharray="4 3" opacity={0.8} />
                );
              })}
            {[...doc.shapes]
              .sort((a, b) => (a.id === selected ? 1 : 0) - (b.id === selected ? 1 : 0))
              .map((s) => {
                const pl = placed.get(s.id);
                if (!pl) return null;
                return (
                  <path
                    key={s.id}
                    d={path({ type: 'MultiPolygon', coordinates: pl.shape }) ?? ''}
                    data-shape={s.id}
                    class="tsz-shape"
                    fill={s.colour}
                    fill-opacity={s.id === selected ? 0.62 : 0.5}
                    stroke={s.colour}
                    stroke-width={s.id === selected ? 2.4 : 1.4}
                    stroke-linejoin="round"
                  />
                );
              })}
            {doc.labels &&
              doc.shapes.map((s) => {
                const pl = placed.get(s.id);
                const at = pl ? projection(pl.centre) : null;
                if (!pl || !at) return null;
                return (
                  <text
                    key={`label-${s.id}`}
                    x={at[0]}
                    y={at[1]}
                    text-anchor="middle"
                    dominant-baseline="middle"
                    font-size={13}
                    font-weight={600}
                    fill="#1b1f24"
                    stroke="#ffffff"
                    stroke-width={3}
                    paint-order="stroke"
                    pointer-events="none"
                  >
                    {s.name}
                  </text>
                );
              })}
            <text x={size.w - 8} y={size.h - 7} text-anchor="end" font-size={10} fill="#3d4a55">
              Web Mercator · Natural Earth ({BORDERS[borders].name})
            </text>
          </svg>
        </div>
        <p class="tone-muted mmk-hint" data-testid="tsz-note">
          Web Mercator stretches areas by 1 ÷ cos²(latitude): 1× at the equator, 4× at 60°, 33× at 80°. Shapes here are turned on the globe rather than slid across the map, so each keeps its true size
          wherever you put it.
        </p>
      </div>

      <aside class="mmk-side" aria-label="True size">
        <label class="mmk-field">
          <span class="control-label">Add a country</span>
          <input
            class="input input-small"
            type="search"
            placeholder="India, Greenland, भारत…"
            value={search}
            data-testid="tsz-search"
            onInput={(e) => setSearch(e.currentTarget.value)}
            onKeyDown={(e) => {
              const first = matches[0];
              if (e.key === 'Enter' && first) {
                addShape(first.code, first.name);
                setSearch('');
              }
            }}
          />
        </label>
        {search.trim() && (
          <ul class="mmk-results" data-testid="tsz-matches">
            {!countries && <li class="tone-muted">Loading the countries…</li>}
            {countries && !matches.length && <li class="tone-muted">No country by that name.</li>}
            {matches.map((c) => (
              <li key={c.code}>
                <button
                  type="button"
                  class="mmk-result"
                  onClick={() => {
                    addShape(c.code, c.name);
                    setSearch('');
                  }}
                >
                  {c.name}
                  {c.long && c.long !== c.name ? <span class="tone-muted"> ({c.long})</span> : null}
                </button>
              </li>
            ))}
          </ul>
        )}

        <h4 class="mmk-h">On the map ({doc.shapes.length})</h4>
        <ul class="mmk-list" data-testid="tsz-shapes">
          {doc.shapes.map((s) => {
            const pl = placed.get(s.id);
            return (
              <li key={s.id}>
                <button type="button" class={`mmk-item${s.id === selected ? ' is-active' : ''}`} onClick={() => setSelected(s.id)}>
                  <span class="mmk-swatch" style={{ background: s.colour }} />
                  <span class="mmk-grow">{s.name}</span>
                  <span class="tone-muted tsz-num">{pl ? formatArea(pl.km2, doc.units) : '…'}</span>
                  {pl && refArea > 0 && s.code !== doc.reference && <span class="tsz-ratio">{formatRatio(pl.km2 / refArea)}</span>}
                </button>
              </li>
            );
          })}
          {!doc.shapes.length && <li class="tone-muted">Type a country above, or pick one on the map.</li>}
        </ul>

        {sel && selPlaced && (
          <div class="mmk-card" data-testid="tsz-selected">
            <div class="mmk-row">
              <input class="input input-small mmk-grow" aria-label="Name" value={sel.name} onInput={(e) => updateShape(sel.id, { name: e.currentTarget.value })} />
            </div>
            <p class="tsz-facts">
              <strong>{formatArea(selPlaced.km2, doc.units)}</strong>
              {refArea > 0 && sel.code !== doc.reference ? `, ${formatRatio(selPlaced.km2 / refArea)} ${refName}` : ''}.
            </p>
            <p class="tone-muted tsz-facts">
              Centre now at {latitudeName(selPlaced.centre[1])}: Mercator draws it {formatRatio(mercatorStretch(selPlaced.centre[1]))} its true size here
              {sel.at ? `, against ${formatRatio(mercatorStretch(selPlaced.home[1]))} at home (${latitudeName(selPlaced.home[1])})` : ''}.
            </p>
            <label class="mmk-field">
              <span class="control-label">Turn: {sel.spin}°</span>
              <input type="range" min={-180} max={180} step={1} value={sel.spin} aria-label="Turn" onInput={(e) => updateShape(sel.id, { spin: Number(e.currentTarget.value) })} />
            </label>
            <div class="mmk-row">
              {SHAPE_COLOURS.map((c) => (
                <button
                  key={c}
                  type="button"
                  class={`mmk-swatch-button${sel.colour === c ? ' is-on' : ''}`}
                  style={{ background: c }}
                  aria-label={`Colour ${c}`}
                  onClick={() => updateShape(sel.id, { colour: c })}
                />
              ))}
            </div>
            <div class="button-row">
              <button type="button" class="button button-small button-quiet" disabled={!sel.at && !sel.spin} onClick={() => updateShape(sel.id, { at: null, spin: 0 })}>
                Back home
              </button>
              <button type="button" class="button button-small button-quiet" disabled={sel.code === doc.reference} onClick={() => onChange((d) => ({ ...d, reference: sel.code }))}>
                Compare others with it
              </button>
              <button type="button" class="button button-small button-quiet" onClick={() => removeShape(sel.id)}>
                Remove
              </button>
            </div>
          </div>
        )}

        <label class="mmk-field">
          <span class="control-label">Compare sizes with</span>
          <select class="select select-small" value={doc.reference} onChange={(e) => onChange((d) => ({ ...d, reference: e.currentTarget.value }))}>
            {refChoices.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <div class="mmk-row">
          <label class="mmk-check">
            <input type="checkbox" checked={doc.ghosts} onChange={(e) => onChange((d) => ({ ...d, ghosts: e.currentTarget.checked }))} /> Outline at home
          </label>
          <label class="mmk-check">
            <input type="checkbox" checked={doc.labels} onChange={(e) => onChange((d) => ({ ...d, labels: e.currentTarget.checked }))} /> Names
          </label>
          <label class="mmk-check" title="Circles of one million km² each, all over the globe">
            <input type="checkbox" checked={doc.circles} data-testid="tsz-circles" onChange={(e) => onChange((d) => ({ ...d, circles: e.currentTarget.checked }))} /> Equal-area circles
          </label>
        </div>
        <div class="mmk-grid2">
          <label class="mmk-field">
            <span class="control-label">Areas in</span>
            <select class="select select-small" value={doc.units} onChange={(e) => onChange((d) => ({ ...d, units: e.currentTarget.value as AreaUnits }))}>
              <option value="km">km²</option>
              <option value="mi">square miles</option>
            </select>
          </label>
          <label class="mmk-field">
            <span class="control-label">Borders</span>
            <select class="select select-small" value={borders} data-testid="tsz-borders" onChange={(e) => onBorders(e.currentTarget.value as Borders)}>
              {Object.entries(BORDERS).map(([k, b]) => (
                <option key={k} value={k}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p class="tone-muted mmk-small-text">{BORDERS[borders].note} Areas are worked out on a sphere the size of the Earth from these outlines, so they differ a little from official figures.</p>

        <h4 class="mmk-h">Files</h4>
        <div class="mmk-row">
          <button type="button" class="button button-small button-quiet" onClick={() => void openShape()} title="A GeoJSON file with an outline: a state, a district, a lake, or an official boundary">
            Add your own outline…
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => void saveFile('true-size.svg', svgText(), 'image/svg+xml')}>
            Save SVG
          </button>
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() =>
              void attempt(async () => {
                const canvas = await rasterizeSvg(svgText(), size.w * 2, size.h * 2, '#c7dcea');
                const blob = await encodeCanvas(canvas, { format: 'png', quality: 100 });
                await saveFile('true-size.png', new Uint8Array(await blob.arrayBuffer()), 'image/png');
              })
            }
          >
            Save PNG
          </button>
          <button
            type="button"
            class="button button-small button-quiet"
            disabled={!doc.shapes.some((s) => s.at || s.spin)}
            onClick={() => onChange((d) => ({ ...d, shapes: d.shapes.map((s) => ({ ...s, at: null, spin: 0 })) }))}
          >
            All back home
          </button>
          <button
            type="button"
            class="button button-small button-quiet"
            disabled={!doc.shapes.length}
            onClick={() => {
              onChange((d) => ({ ...d, shapes: [] }));
              setSelected(null);
            }}
          >
            Clear the map
          </button>
        </div>
      </aside>
    </div>
  );
}
