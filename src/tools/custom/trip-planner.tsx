/**
 * Trip Planner: a day-by-day itinerary with a map of the stops, the shortest order for a day, travel
 * times between stops, bookings, a budget with shared expenses, and packing and to-do lists; shared as
 * a calendar, a GPS file, a printable page or a message.  Works offline; place search and street maps
 * use OpenStreetMap only when online checks are allowed in the desktop app.
 */
import type { Feature, MultiLineString } from 'geojson';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import { newId } from '../../lib/ledger';
import { addDays, CURRENCIES, formatMoney, isIsoDate, parseMoney, plainMoney, today } from '../../lib/money';
import { bodyBytes, bodyText } from '../../lib/net/http';
import { type Expense, groupSummary, settleUp } from '../../lib/split';
import {
  BOOKING_KINDS,
  type Booking,
  type BookingKind,
  bestOrder,
  type CheckItem,
  dayLabel,
  findPlaces,
  hasPoint,
  legs,
  MAX_DAYS,
  moveStop,
  PACKING,
  type Point,
  parseLocation,
  reorderDay,
  STOP_KINDS,
  type Stop,
  type StopKind,
  stopsOn,
  type Trip,
  toGpx,
  toIcs,
  tripBalances,
  tripDays,
  tripHtml,
  tripMoney,
  tripText,
} from '../../lib/trip';
import { copyText, pickFile, readTextFile, saveFile } from '../../platform';
import { net, networkStatus } from '../../platform/net';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool } from '../types';
import { People } from './_people';
import { Segmented, Sure } from './_shared';

const USER_AGENT = 'Benchtop Trip Planner (https://github.com/asrivastava-curatorial-ws/benchtop)';

interface Doc {
  readonly current: string;
  readonly trips: readonly Trip[];
}

const newTrip = (name = 'My trip'): Trip => ({
  id: newId(),
  name,
  start: today(),
  end: addDays(today(), 2),
  currency: 'INR',
  mode: 'car',
  travellers: [],
  stops: [],
  bookings: [],
  expenses: [],
  payments: [],
  budget: 0,
  checklist: [],
  notes: '',
});

const starter = (): Doc => {
  const trip = newTrip();
  return { current: trip.id, trips: [trip] };
};

function validTrip(t: unknown): t is Trip {
  const x = t as Partial<Trip> | null;
  return !!x && typeof x.id === 'string' && isIsoDate(x.start) && isIsoDate(x.end) && Array.isArray(x.stops) && Array.isArray(x.bookings) && Array.isArray(x.checklist);
}

function validDoc(stored: unknown): Doc | null {
  const d = stored as Partial<Doc> | null;
  if (!d || !Array.isArray(d.trips)) return null;
  const trips = d.trips.filter(validTrip).map((t) => ({ ...newTrip(), ...t }));
  if (!trips.length) return null;
  return { current: typeof d.current === 'string' ? d.current : (trips[0] as Trip).id, trips };
}

const kindName = (kind: StopKind) => STOP_KINDS.find((k) => k.id === kind)?.name ?? 'Other';
const km = (n: number) => (n < 1 ? `${Math.round(n * 1000)} m` : `${n < 10 ? n.toFixed(1) : Math.round(n)} km`);
const duration = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`);

/* -------------------------------------------------------------------- map -- */

const TILE = 256;
const worldX = (lon: number, z: number) => ((lon + 180) / 360) * TILE * 2 ** z;
const worldY = (lat: number, z: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
};
const lonOf = (x: number, z: number) => (x / (TILE * 2 ** z)) * 360 - 180;
const latOf = (y: number, z: number) => (180 / Math.PI) * Math.atan(Math.sinh(Math.PI - (2 * Math.PI * y) / (TILE * 2 ** z)));

interface View {
  readonly lon: number;
  readonly lat: number;
  readonly zoom: number;
}

const INDIA: View = { lon: 79, lat: 22.5, zoom: 4 };

function fitView(points: readonly Point[], w: number, h: number): View {
  if (points.length === 0) return INDIA;
  if (points.length === 1) return { lon: (points[0] as Point).lon, lat: (points[0] as Point).lat, zoom: 13 };
  const lons = points.map((p) => p.lon);
  const lats = points.map((p) => p.lat);
  const west = Math.min(...lons);
  const east = Math.max(...lons);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  let zoom = 16;
  while (zoom > 2 && (worldX(east, zoom) - worldX(west, zoom) > w - 90 || worldY(south, zoom) - worldY(north, zoom) > h - 90)) zoom -= 0.5;
  const cx = (worldX(east, zoom) + worldX(west, zoom)) / 2;
  const cy = (worldY(south, zoom) + worldY(north, zoom)) / 2;
  return { lon: lonOf(cx, zoom), lat: latOf(cy, zoom), zoom };
}

interface Atlas {
  readonly d3: typeof import('d3-geo');
  readonly land: Feature;
  readonly borders: MultiLineString;
}

let atlas: Promise<Atlas> | null = null;
const loadAtlas = () =>
  (atlas ??= Promise.all([import('d3-geo'), import('topojson-client'), import('world-atlas/countries-50m.json')]).then(([d3, topo, world]) => {
    const topology = ((world as { default?: unknown }).default ?? world) as never as { objects: { land: never; countries: never } };
    return {
      d3,
      land: topo.feature(topology as never, topology.objects.land) as unknown as Feature,
      borders: topo.mesh(topology as never, topology.objects.countries, (a: unknown, b: unknown) => a !== b) as unknown as MultiLineString,
    };
  }));

/** Street-map tiles fetched through the desktop app, kept for the session. */
const tiles = new Map<string, string | 'loading' | 'failed'>();

async function fetchTile(key: string): Promise<void> {
  tiles.set(key, 'loading');
  try {
    const response = await net().http({ url: `https://tile.openstreetmap.org/${key}.png`, headers: [['user-agent', USER_AGENT]], timeoutMs: 20_000, maxBody: 1_000_000 });
    if (response.status !== 200) throw new Error(String(response.status));
    tiles.set(key, URL.createObjectURL(new Blob([bodyBytes(response) as BlobPart], { type: 'image/png' })));
  } catch {
    tiles.set(key, 'failed');
  }
}

/** A scale bar for the map's centre: 1, 2 or 5 times a power of ten, about 100 pixels long. */
function ScaleBar({ view }: { view: View }) {
  const metresPerPixel = (156_543.033_92 * Math.cos((view.lat * Math.PI) / 180)) / 2 ** view.zoom;
  const target = metresPerPixel * 100;
  const power = 10 ** Math.floor(Math.log10(target));
  const metres =
    [1, 2, 5, 10]
      .map((k) => k * power)
      .filter((m) => m <= target * 1.5)
      .at(-1) ?? power;
  return (
    <span class="trp-scale" style={{ width: `${Math.round(metres / metresPerPixel)}px` }}>
      {metres >= 1000 ? `${metres / 1000} km` : `${metres} m`}
    </span>
  );
}

function TripMap({
  focus,
  others,
  selected,
  picking,
  onPick,
  onSelect,
  streets,
}: {
  focus: readonly Stop[];
  others: readonly Stop[];
  selected: string;
  picking: boolean;
  onPick: (point: Point) => void;
  onSelect: (id: string) => void;
  streets: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 560, h: 440 });
  const [view, setView] = useState<View | null>(null);
  const [geo, setGeo] = useState<Atlas | null>(null);
  const [, setTick] = useState(0);
  const drag = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);
  const placed = focus.filter(hasPoint) as (Stop & Point)[];
  const placedOthers = others.filter(hasPoint) as (Stop & Point)[];
  const fitKey = placed.map((s) => `${s.id}:${s.lat}:${s.lon}`).join('|');

  useEffect(() => {
    void loadAtlas().then(setGeo, () => notify('The world map could not be loaded.', 'error'));
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: Math.max(200, el.clientWidth), h: Math.max(240, el.clientHeight) }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Fit the day's stops when they change (not on every redraw).
  useEffect(() => {
    setView(fitView(placed.length ? placed : placedOthers, size.w, size.h));
  }, [fitKey, size.w, size.h]);

  const v = view ?? INDIA;
  const scale = (TILE * 2 ** v.zoom) / (2 * Math.PI);
  const projection = geo
    ? geo.d3
        .geoMercator()
        .scale(scale)
        .center([v.lon, v.lat])
        .translate([size.w / 2, size.h / 2])
    : null;
  const path = geo && projection ? geo.d3.geoPath(projection) : null;
  const at = (p: Point): [number, number] => {
    const x = worldX(p.lon, v.zoom) - worldX(v.lon, v.zoom) + size.w / 2;
    const y = worldY(p.lat, v.zoom) - worldY(v.lat, v.zoom) + size.h / 2;
    return [x, y];
  };
  const online = streets && networkStatus().ok;

  // Street tiles for the view, at the nearest whole zoom.
  const tileImages: { key: string; x: number; y: number; size: number; href: string }[] = [];
  if (online) {
    const z = Math.max(1, Math.min(18, Math.round(v.zoom)));
    const factor = 2 ** (v.zoom - z);
    const left = worldX(v.lon, z) - size.w / 2 / factor;
    const top = worldY(v.lat, z) - size.h / 2 / factor;
    const count = 2 ** z;
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + size.h / factor) / TILE); ty++) {
      if (ty < 0 || ty >= count) continue;
      for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + size.w / factor) / TILE); tx++) {
        const key = `${z}/${((tx % count) + count) % count}/${ty}`;
        const state = tiles.get(key);
        if (state === undefined) void fetchTile(key).then(() => setTick((n) => n + 1));
        else if (state !== 'loading' && state !== 'failed') tileImages.push({ key: `${key}:${tx}`, x: (tx * TILE - left) * factor, y: (ty * TILE - top) * factor, size: TILE * factor, href: state });
      }
    }
  }

  const zoomBy = (by: number, cx = size.w / 2, cy = size.h / 2) =>
    setView((current) => {
      const c = current ?? INDIA;
      const zoom = Math.max(1.5, Math.min(18, c.zoom + by));
      const px = worldX(c.lon, c.zoom) + (cx - size.w / 2);
      const py = worldY(c.lat, c.zoom) + (cy - size.h / 2);
      const lon = lonOf(px, c.zoom);
      const lat = latOf(py, c.zoom);
      return { zoom, lon: lonOf(worldX(lon, zoom) - (cx - size.w / 2), zoom), lat: latOf(worldY(lat, zoom) - (cy - size.h / 2), zoom) };
    });

  const route = placed.map((s) => at(s).join(',')).join(' ');
  return (
    <div class="trp-map-wrap">
      <div
        ref={box}
        class={`trp-map${picking ? ' is-picking' : ''}`}
        role="img"
        aria-label={`Map of ${placed.length} stop${placed.length === 1 ? '' : 's'}${picking ? '. Click the map to place the stop' : ''}`}
        onWheel={(e) => {
          e.preventDefault();
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          zoomBy(e.deltaY < 0 ? 0.5 : -0.5, e.clientX - rect.left, e.clientY - rect.top);
        }}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, view: v, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
          if (!d.moved) return;
          setView({ zoom: d.view.zoom, lon: lonOf(worldX(d.view.lon, d.view.zoom) - dx, d.view.zoom), lat: latOf(worldY(d.view.lat, d.view.zoom) - dy, d.view.zoom) });
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.moved || !picking) return;
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const x = worldX(v.lon, v.zoom) + (e.clientX - rect.left - size.w / 2);
          const y = worldY(v.lat, v.zoom) + (e.clientY - rect.top - size.h / 2);
          onPick({ lat: Number(latOf(y, v.zoom).toFixed(6)), lon: Number(lonOf(x, v.zoom).toFixed(6)) });
        }}
      >
        <svg width={size.w} height={size.h} aria-hidden="true">
          <rect width={size.w} height={size.h} class="trp-sea" />
          {path && geo && !tileImages.length && (
            <>
              <path d={path(geo.land) ?? ''} class="trp-land" />
              <path d={path(geo.borders) ?? ''} class="trp-border" />
            </>
          )}
          {tileImages.map((t) => (
            <image key={t.key} href={t.href} x={t.x} y={t.y} width={t.size + 0.5} height={t.size + 0.5} />
          ))}
          {placedOthers.map((s) => {
            const [x, y] = at(s);
            return <circle key={s.id} cx={x} cy={y} r={4} class="trp-other" />;
          })}
          {placed.length > 1 && <polyline points={route} class="trp-route" />}
          {placed.map((s) => {
            const [x, y] = at(s);
            const n = focus.indexOf(s) + 1;
            return (
              <g key={s.id} class={`trp-pin${s.id === selected ? ' is-selected' : ''}`} transform={`translate(${x},${y})`} onPointerDown={(e) => e.stopPropagation()} onClick={() => onSelect(s.id)}>
                <circle r={12} />
                <text y={4} text-anchor="middle">
                  {n}
                </text>
                {v.zoom >= 12 && (
                  <text x={16} y={4} class="trp-pin-name">
                    {s.name}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <span class="trp-credit">{tileImages.length ? '© OpenStreetMap contributors' : 'Natural Earth'}</span>
        <ScaleBar view={v} />
      </div>
      <div class="trp-map-buttons">
        <button type="button" class="icon-button" aria-label="Zoom in" onClick={() => zoomBy(1)} onPointerDown={(e) => e.stopPropagation()}>
          +
        </button>
        <button type="button" class="icon-button" aria-label="Zoom out" onClick={() => zoomBy(-1)} onPointerDown={(e) => e.stopPropagation()}>
          −
        </button>
        <button
          type="button"
          class="icon-button"
          aria-label="Fit the stops"
          onClick={() => setView(fitView(placed.length ? placed : placedOthers, size.w, size.h))}
          onPointerDown={(e) => e.stopPropagation()}
        >
          ⤢
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ stops -- */

interface StopDraft {
  readonly name: string;
  readonly kind: StopKind;
  readonly time: string;
  readonly minutes: string;
  readonly where: string;
  readonly address: string;
  readonly notes: string;
  readonly cost: string;
  readonly point: Point | null;
}

const blankStop: StopDraft = { name: '', kind: 'sight', time: '', minutes: '', where: '', address: '', notes: '', cost: '', point: null };

const draftOf = (s: Stop, code: string): StopDraft => ({
  name: s.name,
  kind: s.kind,
  time: s.time,
  minutes: s.minutes ? String(s.minutes) : '',
  where: hasPoint(s) ? `${s.lat}, ${s.lon}` : '',
  address: s.address,
  notes: s.notes,
  cost: s.cost ? plainMoney(s.cost, code) : '',
  point: hasPoint(s) ? { lat: s.lat, lon: s.lon } : null,
});

async function searchOnline(query: string): Promise<{ name: string; address: string; lat: number; lon: number }[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(query)}`;
  const response = await net().http({
    url,
    headers: [
      ['user-agent', USER_AGENT],
      ['accept-language', 'en'],
    ],
    timeoutMs: 20_000,
  });
  if (response.status !== 200) throw new Error(`The place search answered ${response.status} ${response.reason}.`);
  const found = JSON.parse(bodyText(response)) as { name?: string; display_name?: string; lat?: string; lon?: string }[];
  return found
    .map((r) => ({ name: r.name || (r.display_name ?? '').split(',')[0] || 'Place', address: r.display_name ?? '', lat: Number(r.lat), lon: Number(r.lon) }))
    .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon));
}

function StopForm({
  initial,
  code,
  picked,
  onPickToggle,
  picking,
  onSave,
  onCancel,
  submitLabel,
}: {
  initial: StopDraft;
  code: string;
  picked: Point | null;
  picking: boolean;
  onPickToggle: () => void;
  onSave: (draft: StopDraft) => void;
  onCancel?: () => void;
  submitLabel: string;
}) {
  const [d, setD] = useState<StopDraft>(initial);
  const [results, setResults] = useState<{ name: string; address: string; lat: number; lon: number }[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (picked) setD((x) => ({ ...x, point: picked, where: `${picked.lat}, ${picked.lon}` }));
  }, [picked]);
  const suggestions = useMemo(() => (d.point ? [] : findPlaces(d.name, 5)), [d.name, d.point]);
  const setWhere = (where: string) => setD({ ...d, where, point: parseLocation(where) });
  const online = networkStatus();
  return (
    <form
      class="trp-stop-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!d.name.trim()) return;
        onSave(d);
        setD(blankStop);
        setResults([]);
      }}
    >
      <div class="trp-row">
        <label class="trp-grow">
          <span class="control-label">Place or activity</span>
          <input class="input" value={d.name} placeholder="Mysore Palace" onInput={(e) => setD({ ...d, name: e.currentTarget.value })} data-testid="trp-stop-name" />
        </label>
        <label>
          <span class="control-label">Kind</span>
          <select class="select" value={d.kind} onChange={(e) => setD({ ...d, kind: e.currentTarget.value as StopKind })}>
            {STOP_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span class="control-label">Time</span>
          <input class="input trp-time" type="time" value={d.time} onInput={(e) => setD({ ...d, time: e.currentTarget.value })} />
        </label>
        <label>
          <span class="control-label">Minutes there</span>
          <input class="input trp-num" inputMode="numeric" value={d.minutes} placeholder="60" onInput={(e) => setD({ ...d, minutes: e.currentTarget.value })} />
        </label>
      </div>
      {suggestions.length > 0 && (
        <p class="trp-suggest">
          <span class="tone-muted">On the map: </span>
          {suggestions.map((p) => (
            <button key={p.name} type="button" class="button button-small button-quiet" onClick={() => setD({ ...d, point: { lat: p.lat, lon: p.lon }, where: `${p.lat}, ${p.lon}` })}>
              {p.name}
            </button>
          ))}
        </p>
      )}
      <div class="trp-row">
        <label class="trp-grow">
          <span class="control-label">Where: coordinates or a Google Maps or OpenStreetMap link</span>
          <input class="input" value={d.where} placeholder="12.3051, 76.6551" onInput={(e) => setWhere(e.currentTarget.value)} data-testid="trp-stop-where" />
        </label>
        <button type="button" class={`button${picking ? ' button-primary' : ''}`} onClick={onPickToggle} aria-pressed={picking}>
          {picking ? 'Click the map…' : 'Pick on the map'}
        </button>
        <button
          type="button"
          class="button"
          disabled={!d.name.trim() || busy}
          title={online.ok ? 'Search OpenStreetMap for this place' : online.reason}
          onClick={() =>
            attempt(async () => {
              if (!online.ok) throw new Error(online.reason);
              setBusy(true);
              try {
                const found = await searchOnline(d.name.trim());
                setResults(found);
                if (!found.length) notify('OpenStreetMap found no such place.');
              } finally {
                setBusy(false);
              }
            })
          }
        >
          {busy ? 'Searching…' : 'Search online'}
        </button>
      </div>
      {d.where && !d.point && <p class="tone-bad trp-note">No coordinates found in that: paste "lat, lon" or a map link.</p>}
      {results.length > 0 && (
        <ul class="trp-results">
          {results.map((r) => (
            <li key={`${r.lat},${r.lon}`}>
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() => {
                  setD({ ...d, name: d.name || r.name, address: r.address, point: { lat: r.lat, lon: r.lon }, where: `${r.lat}, ${r.lon}` });
                  setResults([]);
                }}
              >
                {r.address}
              </button>
            </li>
          ))}
          <li class="tone-muted trp-note">Search by OpenStreetMap (Nominatim).</li>
        </ul>
      )}
      <div class="trp-row">
        <label class="trp-grow">
          <span class="control-label">Address</span>
          <input class="input" value={d.address} onInput={(e) => setD({ ...d, address: e.currentTarget.value })} />
        </label>
        <label class="trp-grow">
          <span class="control-label">Notes</span>
          <input class="input" value={d.notes} placeholder="Opens 10 am, closed on Mondays" onInput={(e) => setD({ ...d, notes: e.currentTarget.value })} />
        </label>
        <label>
          <span class="control-label">Cost</span>
          <input class="input trp-num" inputMode="decimal" value={d.cost} onInput={(e) => setD({ ...d, cost: e.currentTarget.value })} />
        </label>
      </div>
      <div class="button-row">
        <button type="submit" class="button button-primary" disabled={!d.name.trim()} data-testid="trp-stop-add">
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" class="button" onClick={onCancel}>
            Cancel
          </button>
        )}
        {d.point && (
          <span class="tone-muted trp-note">
            Placed at {d.point.lat.toFixed(4)}, {d.point.lon.toFixed(4)}
          </span>
        )}
        <span class="visually-hidden">{code}</span>
      </div>
    </form>
  );
}

function PlanTab({ trip, update }: { trip: Trip; update: (fn: (t: Trip) => Trip) => void }) {
  const days = tripDays(trip);
  const [day, setDay] = useState<string | null>(() => days[0] ?? null);
  const [selected, setSelected] = useState('');
  const [editing, setEditing] = useState('');
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Point | null>(null);
  const [streets, setStreets] = useState(false);
  const [keepFirst, setKeepFirst] = useState(true);
  const current = day !== null && !days.includes(day) ? (days[0] ?? null) : day;
  const stops = stopsOn(trip, current);
  const legList = legs(stops, trip.mode);
  const legFrom = new Map(legList.map((l) => [l.from, l]));
  const totalKm = legList.reduce((a, l) => a + l.km, 0);
  const totalMin = legList.reduce((a, l) => a + l.minutes, 0);
  const bookings = current ? trip.bookings.filter((b) => b.from.slice(0, 10) === current) : [];
  const code = trip.currency;
  const toStop = (d: StopDraft, base?: Stop): Stop => ({
    id: base?.id ?? newId(),
    name: d.name.trim(),
    kind: d.kind,
    day: base ? base.day : current,
    time: d.time,
    minutes: Math.max(0, Math.round(Number(d.minutes) || 0)),
    lat: d.point?.lat ?? null,
    lon: d.point?.lon ?? null,
    address: d.address.trim(),
    notes: d.notes.trim(),
    cost: Math.max(0, parseMoney(d.cost, code) ?? 0),
  });
  const optimise = () => {
    const result = bestOrder(stops, keepFirst);
    if (result.after >= result.before - 0.05) {
      notify('This order is already the shortest.');
      return;
    }
    update((t) => ({ ...t, stops: reorderDay(t.stops, current, result.ids) }));
    notify(`New order: ${km(result.after)} instead of ${km(result.before)}.`);
  };
  return (
    <div class="trp-plan">
      <nav class="trp-days" aria-label="Days">
        {days.map((d, i) => (
          <button key={d} type="button" class={d === current ? 'is-active' : ''} aria-current={d === current ? 'date' : undefined} onClick={() => setDay(d)}>
            <strong>Day {i + 1}</strong>
            <span>{dayLabel(d, 'short')}</span>
            <span class="trp-count">{stopsOn(trip, d).length}</span>
          </button>
        ))}
        <button type="button" class={current === null ? 'is-active' : ''} aria-current={current === null ? 'true' : undefined} onClick={() => setDay(null)}>
          <strong>Ideas</strong>
          <span>not planned yet</span>
          <span class="trp-count">{stopsOn(trip, null).length}</span>
        </button>
      </nav>
      <div class="trp-columns">
        <div class="trp-day">
          <div class="trp-day-head">
            <h2 class="trp-h">{current ? dayLabel(current) : 'Ideas: places to fit in somewhere'}</h2>
            {legList.length > 0 && (
              <span class="tone-muted" data-testid="trp-day-total">
                {km(totalKm)} · about {duration(totalMin)} travelling
              </span>
            )}
          </div>
          {bookings.length > 0 && (
            <ul class="trp-bookings-day">
              {bookings.map((b) => (
                <li key={b.id}>
                  <strong>{b.from.slice(11, 16)}</strong> {b.title}
                  {b.ref ? ` · ${b.ref}` : ''}
                </li>
              ))}
            </ul>
          )}
          {stops.length === 0 ? (
            <p class="tone-muted">{current ? 'Nothing planned for this day yet: add places below.' : 'Keep places here until you know which day suits them.'}</p>
          ) : (
            <ol class="trp-stops" data-testid="trp-stops">
              {stops.map((s, i) => {
                const leg = legFrom.get(s.id);
                return (
                  <li key={s.id} class={s.id === selected ? 'is-selected' : ''}>
                    {editing === s.id ? (
                      <StopForm
                        initial={draftOf(s, code)}
                        code={code}
                        picked={picked}
                        picking={picking}
                        onPickToggle={() => setPicking(!picking)}
                        submitLabel="Save"
                        onCancel={() => setEditing('')}
                        onSave={(d) => {
                          update((t) => ({ ...t, stops: t.stops.map((x) => (x.id === s.id ? toStop(d, s) : x)) }));
                          setEditing('');
                          setPicking(false);
                          setPicked(null);
                        }}
                      />
                    ) : (
                      <div class="trp-stop">
                        <span class={`trp-n${hasPoint(s) ? '' : ' is-unplaced'}`} title={hasPoint(s) ? 'On the map' : 'Not on the map yet'}>
                          {i + 1}
                        </span>
                        <div class="trp-stop-main">
                          <div class="trp-stop-title">
                            {s.time && <span class="trp-stop-time">{s.time}</span>}
                            <button type="button" class="trp-link" onClick={() => setSelected(s.id)}>
                              {s.name}
                            </button>
                            <span class="trp-kind">{kindName(s.kind)}</span>
                          </div>
                          {(s.address || s.notes || s.minutes > 0 || s.cost > 0) && (
                            <p class="trp-stop-sub">{[s.minutes ? duration(s.minutes) : '', s.cost ? formatMoney(s.cost, code) : '', s.address, s.notes].filter(Boolean).join(' · ')}</p>
                          )}
                        </div>
                        <div class="trp-stop-actions">
                          <button type="button" class="icon-button" aria-label={`Move ${s.name} up`} disabled={i === 0} onClick={() => update((t) => ({ ...t, stops: moveStop(t.stops, s.id, -1) }))}>
                            ↑
                          </button>
                          <button
                            type="button"
                            class="icon-button"
                            aria-label={`Move ${s.name} down`}
                            disabled={i === stops.length - 1}
                            onClick={() => update((t) => ({ ...t, stops: moveStop(t.stops, s.id, 1) }))}
                          >
                            ↓
                          </button>
                          <select
                            class="select select-small"
                            aria-label={`Move ${s.name} to another day`}
                            value={s.day ?? ''}
                            onChange={(e) => {
                              const to = e.currentTarget.value || null;
                              update((t) => ({ ...t, stops: [...t.stops.filter((x) => x.id !== s.id), { ...s, day: to }] }));
                            }}
                          >
                            {days.map((d, k) => (
                              <option key={d} value={d}>
                                Day {k + 1}
                              </option>
                            ))}
                            <option value="">Ideas</option>
                          </select>
                          <button type="button" class="button button-small button-quiet" onClick={() => setEditing(s.id)}>
                            Edit
                          </button>
                          <button
                            type="button"
                            class="button button-small button-quiet"
                            aria-label={`Delete ${s.name}`}
                            onClick={() => update((t) => ({ ...t, stops: t.stops.filter((x) => x.id !== s.id) }))}
                          >
                            Delete
                          </button>
                        </div>
                        {leg && (
                          <p class="trp-leg">
                            ↓ {km(leg.km)}, about {duration(leg.minutes)} {trip.mode === 'walk' ? 'on foot' : trip.mode === 'car' ? 'by car' : 'by bus or metro'}
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {stops.filter(hasPoint).length >= 3 && (
            <div class="button-row">
              <button type="button" class="button button-small" onClick={optimise} data-testid="trp-optimise">
                Shortest order
              </button>
              <label class="trp-check">
                <input type="checkbox" checked={keepFirst} onChange={(e) => setKeepFirst(e.currentTarget.checked)} />
                Keep the first stop first
              </label>
            </div>
          )}
          {!editing && (
            <section class="trp-add">
              <h3 class="trp-h3">Add a place to {current ? 'this day' : 'your ideas'}</h3>
              <StopForm
                initial={blankStop}
                code={code}
                picked={picked}
                picking={picking}
                onPickToggle={() => setPicking(!picking)}
                submitLabel="Add"
                onSave={(d) => {
                  update((t) => ({ ...t, stops: [...t.stops, toStop(d)] }));
                  setPicking(false);
                  setPicked(null);
                }}
              />
            </section>
          )}
        </div>
        <div class="trp-side">
          <div class="trp-map-bar">
            <Segmented
              label="Travel by"
              value={trip.mode}
              onChange={(mode) => update((t) => ({ ...t, mode }))}
              choices={[
                { value: 'walk', label: 'On foot' },
                { value: 'transit', label: 'Bus or metro' },
                { value: 'car', label: 'Car' },
              ]}
            />
            <label class="trp-check" title={networkStatus().ok ? 'Street maps from OpenStreetMap' : networkStatus().ok === false ? (networkStatus() as { reason: string }).reason : ''}>
              <input type="checkbox" checked={streets} disabled={!networkStatus().ok} onChange={(e) => setStreets(e.currentTarget.checked)} />
              Street map (online)
            </label>
          </div>
          <TripMap
            focus={stops}
            others={trip.stops.filter((s) => s.day !== current)}
            selected={selected}
            picking={picking}
            onPick={(p) => {
              setPicked(p);
              setPicking(false);
            }}
            onSelect={setSelected}
            streets={streets}
          />
          <p class="tone-muted trp-note">Distances are straight lines; travel times allow for roads at a typical speed, so treat them as a guide.</p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ money -- */

const EXPENSE_CATEGORIES = ['Stay', 'Food', 'Transport', 'Tickets', 'Shopping', 'Other'];

function MoneyTab({ trip, update }: { trip: Trip; update: (fn: (t: Trip) => Trip) => void }) {
  const code = trip.currency;
  const money = (n: number) => formatMoney(n, code);
  const totals = tripMoney(trip);
  const list = tripBalances(trip);
  const transfers = settleUp(list);
  const [d, setD] = useState({ title: '', amount: '', category: 'Food', paidBy: '', among: [] as string[] });
  const nameOf = (id: string) => trip.travellers.find((p) => p.id === id)?.name ?? 'Someone';
  const left = trip.budget - totals.spent;
  return (
    <div class="trp-money">
      <section class="trp-card">
        <h2 class="trp-h">Travellers</h2>
        <People
          people={trip.travellers}
          onChange={(travellers) => {
            const gone = trip.travellers.find(
              (p) =>
                !travellers.some((x) => x.id === p.id) && (trip.expenses.some((e) => e.paidBy === p.id || (e.parts[p.id] ?? 0) > 0) || trip.payments.some((x) => x.from === p.id || x.to === p.id)),
            );
            if (gone) {
              notify(`${gone.name} is in some expenses or payments: remove those first.`, 'error');
              return;
            }
            update((t) => ({ ...t, travellers }));
          }}
          testId="trp-traveller"
        />
      </section>
      <dl class="trp-figures">
        <div>
          <dt>Budget</dt>
          <dd>
            <input
              class="input trp-num"
              inputMode="decimal"
              aria-label="Budget for the trip"
              value={trip.budget ? plainMoney(trip.budget, code) : ''}
              placeholder="Set one"
              onChange={(e) => update((t) => ({ ...t, budget: Math.max(0, parseMoney(e.currentTarget.value, code) ?? 0) }))}
            />
          </dd>
        </div>
        <div>
          <dt>Planned (stops and bookings)</dt>
          <dd>{money(totals.planned)}</dd>
        </div>
        <div>
          <dt>Spent</dt>
          <dd data-testid="trp-spent">{money(totals.spent)}</dd>
        </div>
        {trip.budget > 0 && (
          <div>
            <dt>{left < 0 ? 'Over budget' : 'Left'}</dt>
            <dd class={left < 0 ? 'tone-bad' : ''}>{money(Math.abs(left))}</dd>
          </div>
        )}
      </dl>
      <form
        class="trp-card trp-row"
        onSubmit={(e) => {
          e.preventDefault();
          const amount = parseMoney(d.amount, code);
          if (!d.title.trim() || amount === null || amount <= 0) return notify('Say what it was and how much.', 'error');
          if (!trip.travellers.length) return notify('Add the travellers first.', 'error');
          const among = d.among.length ? d.among : trip.travellers.map((p) => p.id);
          const expense: Expense = {
            id: newId(),
            title: d.title.trim(),
            amount,
            paidBy: d.paidBy || (trip.travellers[0]?.id ?? ''),
            date: today(),
            mode: 'equal',
            parts: Object.fromEntries(trip.travellers.map((p) => [p.id, among.includes(p.id) ? 1 : 0])),
            category: d.category,
          };
          update((t) => ({ ...t, expenses: [...t.expenses, expense] }));
          setD({ ...d, title: '', amount: '' });
        }}
      >
        <label class="trp-grow">
          <span class="control-label">Spent on</span>
          <input class="input" value={d.title} placeholder="Hotel, lunch, entry tickets" onInput={(e) => setD({ ...d, title: e.currentTarget.value })} data-testid="trp-expense-title" />
        </label>
        <label>
          <span class="control-label">Amount</span>
          <input class="input trp-num" inputMode="decimal" value={d.amount} onInput={(e) => setD({ ...d, amount: e.currentTarget.value })} data-testid="trp-expense-amount" />
        </label>
        <label>
          <span class="control-label">Category</span>
          <select class="select" value={d.category} onChange={(e) => setD({ ...d, category: e.currentTarget.value })}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          <span class="control-label">Paid by</span>
          <select class="select" value={d.paidBy || (trip.travellers[0]?.id ?? '')} onChange={(e) => setD({ ...d, paidBy: e.currentTarget.value })}>
            {trip.travellers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset class="trp-among">
          <legend class="control-label">Shared by</legend>
          {trip.travellers.map((p) => (
            <label key={p.id} class="trp-check">
              <input
                type="checkbox"
                checked={d.among.length === 0 || d.among.includes(p.id)}
                onChange={(e) => {
                  const base = d.among.length ? d.among : trip.travellers.map((x) => x.id);
                  setD({ ...d, among: e.currentTarget.checked ? [...base, p.id] : base.filter((x) => x !== p.id) });
                }}
              />
              {p.name}
            </label>
          ))}
        </fieldset>
        <button type="submit" class="button button-primary" data-testid="trp-expense-add">
          Add
        </button>
      </form>
      <div class="trp-columns trp-columns-even">
        <section class="trp-card">
          <h2 class="trp-h">Expenses</h2>
          {trip.expenses.length === 0 ? (
            <p class="tone-muted">Nothing spent yet.</p>
          ) : (
            <table class="data-table trp-table">
              <tbody>
                {trip.expenses.map((x) => (
                  <tr key={x.id}>
                    <td>
                      {x.title}
                      <span class="trp-sub">
                        {x.category} · paid by {nameOf(x.paidBy)}
                      </span>
                    </td>
                    <td class="num">{money(x.amount)}</td>
                    <td>
                      <button
                        type="button"
                        class="button button-small button-quiet"
                        aria-label={`Delete ${x.title}`}
                        onClick={() => update((t) => ({ ...t, expenses: t.expenses.filter((e) => e.id !== x.id) }))}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {totals.byCategory.size > 0 && (
            <ul class="trp-cats">
              {[...totals.byCategory.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([name, amount]) => (
                  <li key={name}>
                    <span>{name}</span>
                    <span class="trp-meter" aria-hidden="true">
                      <span style={{ width: `${(amount / Math.max(1, totals.spent)) * 100}%` }} />
                    </span>
                    <span class="num">{money(amount)}</span>
                  </li>
                ))}
            </ul>
          )}
        </section>
        <section class="trp-card">
          <h2 class="trp-h">Who owes whom</h2>
          {trip.travellers.length < 2 ? (
            <p class="tone-muted">Add two or more travellers to share costs.</p>
          ) : transfers.length === 0 ? (
            <p class="tone-muted">Everyone is square.</p>
          ) : (
            <ul class="trp-transfers">
              {transfers.map((t) => (
                <li key={`${t.from}-${t.to}`}>
                  <span>
                    <strong>{nameOf(t.from)}</strong> pays <strong>{nameOf(t.to)}</strong> {money(t.amount)}
                  </span>
                  <button
                    type="button"
                    class="button button-small"
                    onClick={() => update((x) => ({ ...x, payments: [...x.payments, { id: newId(), from: t.from, to: t.to, amount: t.amount, date: today() }] }))}
                  >
                    Mark as paid
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            class="button button-small"
            disabled={trip.expenses.length === 0}
            onClick={() =>
              attempt(async () => {
                await copyText(groupSummary(trip.name, trip.travellers, trip.expenses, trip.payments, code));
                notify('Summary copied.');
              })
            }
          >
            Copy summary
          </button>
        </section>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- bookings -- */

function BookingsTab({ trip, update }: { trip: Trip; update: (fn: (t: Trip) => Trip) => void }) {
  const code = trip.currency;
  const empty = { kind: 'flight' as BookingKind, title: '', ref: '', from: `${trip.start}T09:00`, to: '', place: '', notes: '', cost: '' };
  const [d, setD] = useState(empty);
  const sorted = [...trip.bookings].sort((a, b) => a.from.localeCompare(b.from));
  return (
    <div class="trp-bookings">
      <form
        class="trp-card trp-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!d.title.trim()) return;
          const booking: Booking = {
            id: newId(),
            kind: d.kind,
            title: d.title.trim(),
            ref: d.ref.trim(),
            from: d.from,
            to: d.to,
            place: d.place.trim(),
            notes: d.notes.trim(),
            cost: Math.max(0, parseMoney(d.cost, code) ?? 0),
          };
          update((t) => ({ ...t, bookings: [...t.bookings, booking] }));
          setD({ ...empty, kind: d.kind });
        }}
      >
        <label>
          <span class="control-label">Kind</span>
          <select class="select" value={d.kind} onChange={(e) => setD({ ...d, kind: e.currentTarget.value as BookingKind })}>
            {BOOKING_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        </label>
        <label class="trp-grow">
          <span class="control-label">What</span>
          <input class="input" value={d.title} placeholder="6E 512 Bengaluru to Goa" onInput={(e) => setD({ ...d, title: e.currentTarget.value })} data-testid="trp-booking-title" />
        </label>
        <label>
          <span class="control-label">PNR or booking number</span>
          <input class="input" value={d.ref} onInput={(e) => setD({ ...d, ref: e.currentTarget.value })} />
        </label>
        <label>
          <span class="control-label">From</span>
          <input class="input" type="datetime-local" value={d.from} onInput={(e) => setD({ ...d, from: e.currentTarget.value })} />
        </label>
        <label>
          <span class="control-label">Until</span>
          <input class="input" type="datetime-local" value={d.to} onInput={(e) => setD({ ...d, to: e.currentTarget.value })} />
        </label>
        <label class="trp-grow">
          <span class="control-label">Where</span>
          <input class="input" value={d.place} placeholder="Terminal 1, Kempegowda Airport" onInput={(e) => setD({ ...d, place: e.currentTarget.value })} />
        </label>
        <label>
          <span class="control-label">Cost</span>
          <input class="input trp-num" inputMode="decimal" value={d.cost} onInput={(e) => setD({ ...d, cost: e.currentTarget.value })} />
        </label>
        <label class="trp-grow">
          <span class="control-label">Notes</span>
          <input class="input" value={d.notes} onInput={(e) => setD({ ...d, notes: e.currentTarget.value })} />
        </label>
        <button type="submit" class="button button-primary" data-testid="trp-booking-add">
          Add booking
        </button>
      </form>
      {sorted.length === 0 ? (
        <p class="tone-muted">Flights, trains, hotels and tickets appear here and on their days in the plan.</p>
      ) : (
        <table class="data-table trp-table" data-testid="trp-bookings">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">What</th>
              <th scope="col">Reference</th>
              <th scope="col" class="num">
                Cost
              </th>
              <th scope="col">
                <span class="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((b) => (
              <tr key={b.id}>
                <td>
                  {b.from ? new Date(b.from).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}
                  {b.to && <span class="trp-sub">until {new Date(b.to).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
                </td>
                <td>
                  {b.title}
                  <span class="trp-sub">{[BOOKING_KINDS.find((k) => k.id === b.kind)?.name, b.place, b.notes].filter(Boolean).join(' · ')}</span>
                </td>
                <td class="trp-ref">{b.ref}</td>
                <td class="num">{b.cost ? formatMoney(b.cost, code) : ''}</td>
                <td>
                  <button
                    type="button"
                    class="button button-small button-quiet"
                    aria-label={`Delete ${b.title}`}
                    onClick={() => update((t) => ({ ...t, bookings: t.bookings.filter((x) => x.id !== b.id) }))}
                  >
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ lists -- */

function Checklist({ trip, list, update, title }: { trip: Trip; list: CheckItem['list']; update: (fn: (t: Trip) => Trip) => void; title: string }) {
  const [text, setText] = useState('');
  const items = trip.checklist.filter((c) => c.list === list);
  const done = items.filter((c) => c.done).length;
  const add = (texts: readonly string[]) =>
    update((t) => {
      const have = new Set(t.checklist.filter((c) => c.list === list).map((c) => c.text.toLowerCase()));
      return { ...t, checklist: [...t.checklist, ...texts.filter((x) => !have.has(x.toLowerCase())).map((x) => ({ id: newId(), list, text: x, done: false }))] };
    });
  return (
    <section class="trp-card">
      <h2 class="trp-h">
        {title}{' '}
        {items.length > 0 && (
          <span class="tone-muted">
            · {done} of {items.length} {list === 'packing' ? 'packed' : 'done'}
          </span>
        )}
      </h2>
      {list === 'packing' && (
        <p class="trp-templates">
          <span class="tone-muted">Add: </span>
          {Object.entries(PACKING).map(([name, things]) => (
            <button key={name} type="button" class="button button-small button-quiet" onClick={() => add(things)}>
              {name}
            </button>
          ))}
        </p>
      )}
      <ul class="trp-checklist" data-testid={`tp-${list}`}>
        {items.map((c) => (
          <li key={c.id}>
            <label class="trp-check">
              <input type="checkbox" checked={c.done} onChange={(e) => update((t) => ({ ...t, checklist: t.checklist.map((x) => (x.id === c.id ? { ...x, done: e.currentTarget.checked } : x)) }))} />
              <span class={c.done ? 'is-done' : ''}>{c.text}</span>
            </label>
            <button type="button" class="icon-button" aria-label={`Remove ${c.text}`} onClick={() => update((t) => ({ ...t, checklist: t.checklist.filter((x) => x.id !== c.id) }))}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <form
        class="trp-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) add([text.trim()]);
          setText('');
        }}
      >
        <input
          class="input trp-grow"
          aria-label={`Add to ${title.toLowerCase()}`}
          value={text}
          placeholder={list === 'packing' ? 'Something to pack' : 'Something to do before you go'}
          onInput={(e) => setText(e.currentTarget.value)}
        />
        <button type="submit" class="button">
          Add
        </button>
      </form>
    </section>
  );
}

/* ------------------------------------------------------------------- tool -- */

function TripPlanner() {
  const [doc, setDoc, ready] = useDocument<Doc>('trip-planner', starter, validDoc);
  const [tab, setTab] = useState<'plan' | 'money' | 'bookings' | 'lists'>('plan');
  const trip = doc.trips.find((t) => t.id === doc.current) ?? (doc.trips[0] as Trip);
  const update = (fn: (t: Trip) => Trip) => setDoc((d) => ({ ...d, trips: d.trips.map((t) => (t.id === trip.id ? fn(t) : t)) }));
  const fileName = (ext: string) => `${trip.name.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') || 'trip'}.${ext}`;
  const days = tripDays(trip);
  return (
    <div class="tool trp-tool" data-testid="tool" data-state={ready ? 'done' : 'idle'}>
      <div class="trp-bar">
        <select class="select select-small" aria-label="Trip" value={trip.id} onChange={(e) => setDoc((d) => ({ ...d, current: e.currentTarget.value }))} data-testid="trp-trip">
          {doc.trips.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <input
          class="input input-small trp-name"
          aria-label="Trip name"
          value={trip.name}
          onChange={(e) => update((t) => ({ ...t, name: e.currentTarget.value.trim() || t.name }))}
          data-testid="trp-name"
        />
        <label class="trp-inline">
          <span>From</span>
          <input
            class="input input-small"
            type="date"
            value={trip.start}
            onChange={(e) => {
              const start = e.currentTarget.value;
              if (!isIsoDate(start)) return;
              update((t) => {
                const length = Math.max(0, Math.round((Date.parse(t.end) - Date.parse(t.start)) / 86_400_000));
                const shift = Math.round((Date.parse(start) - Date.parse(t.start)) / 86_400_000);
                // Moving the start moves every planned day with it.
                return { ...t, start, end: addDays(start, length), stops: t.stops.map((s) => (s.day ? { ...s, day: addDays(s.day, shift) } : s)) };
              });
            }}
            data-testid="trp-start"
          />
        </label>
        <label class="trp-inline">
          <span>to</span>
          <input
            class="input input-small"
            type="date"
            value={trip.end}
            min={trip.start}
            max={addDays(trip.start, MAX_DAYS - 1)}
            onChange={(e) => {
              const end = e.currentTarget.value;
              // Places on days the trip no longer has go back to the ideas.
              if (isIsoDate(end) && end >= trip.start) update((t) => ({ ...t, end, stops: t.stops.map((s) => (s.day && s.day > end ? { ...s, day: null } : s)) }));
            }}
            data-testid="trp-end"
          />
        </label>
        <select class="select select-small" aria-label="Currency" value={trip.currency} onChange={(e) => update((t) => ({ ...t, currency: e.currentTarget.value }))}>
          {CURRENCIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code}
            </option>
          ))}
        </select>
        <span class="tone-muted trp-days-count">
          {days.length} day{days.length === 1 ? '' : 's'}
        </span>
        <div class="button-row trp-actions">
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              const t = newTrip(`Trip ${doc.trips.length + 1}`);
              setDoc((d) => ({ ...d, trips: [...d.trips, t], current: t.id }));
            }}
          >
            New trip
          </button>
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              attempt(async () => {
                await copyText(tripText(trip));
                notify('Itinerary copied: paste it into a chat.');
              })
            }
            data-testid="trp-copy"
          >
            Copy itinerary
          </button>
          <button type="button" class="button button-small" onClick={() => printDocument(tripHtml(trip))}>
            Print or PDF
          </button>
          <button type="button" class="button button-small" onClick={() => attempt(async () => void (await saveFile(fileName('ics'), toIcs(trip), 'text/calendar')))} data-testid="trp-ics">
            Calendar
          </button>
          <button type="button" class="button button-small" onClick={() => attempt(async () => void (await saveFile(fileName('gpx'), toGpx(trip), 'application/gpx+xml')))}>
            GPX
          </button>
          <button
            type="button"
            class="button button-small"
            onClick={() => attempt(async () => void (await saveFile(fileName('trip.json'), `${JSON.stringify({ app: 'benchtop', type: 'trip', trip }, null, 2)}\n`, 'application/json')))}
          >
            Save trip file
          </button>
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              attempt(async () => {
                const file = await pickFile('.json,application/json');
                if (!file) return;
                const data = JSON.parse(await readTextFile(file)) as { type?: string; trip?: unknown };
                if (data.type !== 'trip' || !validTrip(data.trip)) throw new Error('That is not a Trip Planner file.');
                const opened = { ...newTrip(), ...data.trip, id: doc.trips.some((t) => t.id === (data.trip as Trip).id) ? newId() : (data.trip as Trip).id } as Trip;
                setDoc((d) => ({ ...d, trips: [...d.trips, opened], current: opened.id }));
                notify(`Opened ${opened.name}.`);
              })
            }
          >
            Open trip file…
          </button>
          <Sure
            sure={`Delete ${trip.name}?`}
            onConfirm={() =>
              setDoc((d) => {
                const rest = d.trips.filter((t) => t.id !== trip.id);
                const trips = rest.length ? rest : [newTrip()];
                return { current: (trips[0] as Trip).id, trips };
              })
            }
          >
            Delete trip
          </Sure>
        </div>
      </div>
      <Segmented
        label="Part of the trip"
        value={tab}
        onChange={setTab}
        choices={[
          { value: 'plan', label: 'Plan and map' },
          { value: 'money', label: 'Budget and expenses' },
          { value: 'bookings', label: 'Bookings' },
          { value: 'lists', label: 'Lists and notes' },
        ]}
      />
      {tab === 'plan' && <PlanTab key={trip.id} trip={trip} update={update} />}
      {tab === 'money' && <MoneyTab key={trip.id} trip={trip} update={update} />}
      {tab === 'bookings' && <BookingsTab key={trip.id} trip={trip} update={update} />}
      {tab === 'lists' && (
        <div class="trp-columns trp-columns-even" key={trip.id}>
          <Checklist trip={trip} list="packing" update={update} title="Packing" />
          <div class="trp-stack">
            <Checklist trip={trip} list="todo" update={update} title="To do" />
            <section class="trp-card">
              <h2 class="trp-h">Notes</h2>
              <textarea
                class="input trp-notes"
                rows={8}
                aria-label="Notes for the trip"
                value={trip.notes}
                onChange={(e) => update((t) => ({ ...t, notes: e.currentTarget.value }))}
                placeholder="Emergency numbers, hotel phone, what to eat where…"
              />
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

export default defineCustomTool(TripPlanner);
