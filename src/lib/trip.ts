/**
 * Trip planning: days and the stops on them, distances and rough travel times between stops, the
 * shortest order to visit a day's stops, places read from coordinates or map links, packing lists,
 * and the trip as a calendar (.ics), a GPS file (.gpx), printable HTML and a message to share.
 */

import { INDIAN_PLACES } from './kundli';
import { addDays, daysBetween, formatMoney } from './money';
import { PLACES } from './sky';
import { balances, type Expense, type Payment, type Person } from './split';
import { escapeHtml } from './text';

export type StopKind = 'sight' | 'food' | 'stay' | 'transport' | 'activity' | 'shopping' | 'other';

export const STOP_KINDS: readonly { readonly id: StopKind; readonly name: string }[] = [
  { id: 'sight', name: 'Sight' },
  { id: 'food', name: 'Food' },
  { id: 'stay', name: 'Stay' },
  { id: 'transport', name: 'Travel' },
  { id: 'activity', name: 'Activity' },
  { id: 'shopping', name: 'Shopping' },
  { id: 'other', name: 'Other' },
];

export interface Stop {
  readonly id: string;
  readonly name: string;
  readonly kind: StopKind;
  /** The day (YYYY-MM-DD), or null for an idea not yet planned. */
  readonly day: string | null;
  /** "09:30", or empty. */
  readonly time: string;
  /** How long to stay, in minutes (0 when not set). */
  readonly minutes: number;
  readonly lat: number | null;
  readonly lon: number | null;
  readonly address: string;
  readonly notes: string;
  /** Planned cost in minor units. */
  readonly cost: number;
}

export type BookingKind = 'flight' | 'train' | 'bus' | 'hotel' | 'car' | 'event' | 'other';

export const BOOKING_KINDS: readonly { readonly id: BookingKind; readonly name: string }[] = [
  { id: 'flight', name: 'Flight' },
  { id: 'train', name: 'Train' },
  { id: 'bus', name: 'Bus' },
  { id: 'hotel', name: 'Hotel' },
  { id: 'car', name: 'Car or cab' },
  { id: 'event', name: 'Tickets' },
  { id: 'other', name: 'Other' },
];

export interface Booking {
  readonly id: string;
  readonly kind: BookingKind;
  readonly title: string;
  /** PNR, booking number or confirmation code. */
  readonly ref: string;
  /** "2026-12-24T06:10" (or a date alone). */
  readonly from: string;
  readonly to: string;
  readonly place: string;
  readonly notes: string;
  readonly cost: number;
}

export interface CheckItem {
  readonly id: string;
  readonly list: 'packing' | 'todo';
  readonly text: string;
  readonly done: boolean;
}

export type TravelMode = 'walk' | 'transit' | 'car';

export interface Trip {
  readonly id: string;
  readonly name: string;
  readonly start: string;
  readonly end: string;
  readonly currency: string;
  readonly mode: TravelMode;
  readonly travellers: readonly Person[];
  readonly stops: readonly Stop[];
  readonly bookings: readonly Booking[];
  readonly expenses: readonly Expense[];
  readonly payments: readonly Payment[];
  readonly budget: number;
  readonly checklist: readonly CheckItem[];
  readonly notes: string;
}

export const MAX_DAYS = 60;

/** Every date of the trip, first to last (at most 60). */
export function tripDays(trip: Pick<Trip, 'start' | 'end'>): string[] {
  const count = Math.min(MAX_DAYS, Math.max(1, daysBetween(trip.start, trip.end) + 1));
  return Array.from({ length: count }, (_, i) => addDays(trip.start, i));
}

export const stopsOn = (trip: Trip, day: string | null): Stop[] => trip.stops.filter((s) => s.day === day);

/** Moves a stop before or after its neighbour on the same day. */
export function moveStop(stops: readonly Stop[], id: string, by: -1 | 1): Stop[] {
  const list = [...stops];
  const index = list.findIndex((s) => s.id === id);
  if (index < 0) return list;
  const day = (list[index] as Stop).day;
  let other = index + by;
  while (other >= 0 && other < list.length && (list[other] as Stop).day !== day) other += by;
  if (other < 0 || other >= list.length) return list;
  [list[index], list[other]] = [list[other] as Stop, list[index] as Stop];
  return list;
}

/** Puts a day's stops in the order given (stops of other days stay where they are). */
export function reorderDay(stops: readonly Stop[], day: string | null, ids: readonly string[]): Stop[] {
  const queue = ids.map((id) => stops.find((s) => s.id === id)).filter((s): s is Stop => s !== undefined && s.day === day);
  const rest = stops.filter((s) => s.day === day && !ids.includes(s.id));
  const ordered = [...queue, ...rest];
  let k = 0;
  return stops.map((s) => (s.day === day ? (ordered[k++] as Stop) : s));
}

/* ------------------------------------------------------------- distances -- */

export const EARTH_KM = 6371.0088;

export interface Point {
  readonly lat: number;
  readonly lon: number;
}

export const hasPoint = (s: { lat: number | null; lon: number | null }): s is { lat: number; lon: number } => typeof s.lat === 'number' && typeof s.lon === 'number';

export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Roads wind: a straight line is about three quarters of the way by road. */
const ROAD = 1.3;
const SPEED: Readonly<Record<TravelMode, number>> = { walk: 4.5, transit: 18, car: 28 };

/** A rough time for a trip of `km` in a straight line: by road, at a typical town speed (faster on long drives). */
export function travelMinutes(km: number, mode: TravelMode): number {
  const road = km * ROAD;
  const speed = mode === 'car' && road > 40 ? 55 : mode === 'transit' && road > 40 ? 45 : SPEED[mode];
  return Math.round((road / speed) * 60);
}

export interface Leg {
  readonly from: string;
  readonly to: string;
  readonly km: number;
  readonly minutes: number;
}

/** The legs between consecutive stops that have a place on the map. */
export function legs(stops: readonly Stop[], mode: TravelMode): Leg[] {
  const placed = stops.filter(hasPoint) as (Stop & Point)[];
  return placed.slice(1).map((stop, i) => {
    const before = placed[i] as Stop & Point;
    const km = distanceKm(before, stop);
    return { from: before.id, to: stop.id, km, minutes: travelMinutes(km, mode) };
  });
}

const routeKm = (points: readonly Point[]) => points.slice(1).reduce((sum, p, i) => sum + distanceKm(points[i] as Point, p), 0);

/**
 * The order that visits a day's stops in the least distance: nearest neighbour, then 2-opt until no
 * swap helps.  The first stop (where you start, often the hotel) can stay first, the last stay last.
 * Stops without a place keep their order after the others.
 */
export function bestOrder(stops: readonly Stop[], keepFirst = true, keepLast = false): { readonly ids: string[]; readonly before: number; readonly after: number } {
  const placed = stops.filter(hasPoint) as (Stop & Point)[];
  const unplaced = stops.filter((s) => !hasPoint(s));
  const before = routeKm(placed);
  if (placed.length < 3) return { ids: stops.map((s) => s.id), before, after: before };
  const first = keepFirst ? placed[0] : undefined;
  const last = keepLast ? placed[placed.length - 1] : undefined;
  const middle = placed.filter((s) => s !== first && s !== last);
  // Nearest neighbour from the fixed start (or the first stop).
  const route: (Stop & Point)[] = [];
  let current = first ?? (middle.shift() as Stop & Point);
  route.push(current);
  const left = [...middle];
  while (left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++) if (distanceKm(current, left[i] as Point) < distanceKm(current, left[best] as Point)) best = i;
    current = left.splice(best, 1)[0] as Stop & Point;
    route.push(current);
  }
  if (last) route.push(last);
  // 2-opt: reverse any stretch that makes the route shorter.
  const lo = 1;
  const hi = route.length - (last ? 1 : 0);
  let improved = true;
  for (let pass = 0; improved && pass < 50; pass++) {
    improved = false;
    for (let i = lo; i < hi - 1; i++) {
      for (let j = i + 1; j < hi; j++) {
        const a = route[i - 1] as Point;
        const b = route[i] as Point;
        const c = route[j] as Point;
        const d = route[j + 1] as Point | undefined;
        const now = distanceKm(a, b) + (d ? distanceKm(c, d) : 0);
        const swapped = distanceKm(a, c) + (d ? distanceKm(b, d) : 0);
        if (swapped < now - 1e-9) {
          route.splice(i, j - i + 1, ...route.slice(i, j + 1).reverse());
          improved = true;
        }
      }
    }
  }
  return { ids: [...route.map((s) => s.id), ...unplaced.map((s) => s.id)], before, after: routeKm(route) };
}

/* ------------------------------------------------------------------ places -- */

/**
 * A place from text: "12.9716, 77.5946", a geo: link, or a link from Google Maps or OpenStreetMap
 * (which carry the coordinates).  Null when the text holds none.
 */
export function parseLocation(text: string): Point | null {
  const t = text.trim();
  const valid = (lat: number, lon: number): Point | null => (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null);
  const num = '(-?\\d{1,3}(?:\\.\\d+)?)';
  const patterns = [
    new RegExp(`!3d${num}!4d${num}`),
    new RegExp(`@${num},${num}`),
    new RegExp(`[?&](?:q|query|ll|destination|center)=${num},\\s*${num}`),
    new RegExp(`mlat=${num}&mlon=${num}`),
    new RegExp(`#map=\\d+(?:\\.\\d+)?/${num}/${num}`),
    new RegExp(`^geo:${num},${num}`),
    new RegExp(`^${num}\\s*[, ]\\s*${num}$`),
  ];
  for (const pattern of patterns) {
    const m = pattern.exec(t);
    if (m) return valid(Number(m[1]), Number(m[2]));
  }
  return null;
}

export interface Place extends Point {
  readonly name: string;
}

const GAZETTEER: readonly Place[] = [...new Map([...PLACES, ...INDIAN_PLACES].map((p) => [p.name, { name: p.name, lat: p.lat, lon: p.lon }])).values()];

/** Cities Benchtop knows without the network (the Indian ones and some around the world). */
export function findPlaces(query: string, limit = 8): Place[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  return GAZETTEER.filter((p) => p.name.toLowerCase().includes(q))
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/* --------------------------------------------------------------- packing -- */

export const PACKING: Readonly<Record<string, readonly string[]>> = {
  Essentials: ['Phone and charger', 'Wallet, cards and some cash', 'House keys', 'Water bottle', 'Snacks for the journey'],
  Documents: ['ID card or passport', 'Tickets and booking printouts', 'Hotel addresses', 'Travel insurance', 'Visa (if needed)'],
  Clothes: ['T-shirts', 'Trousers or skirts', 'Sleepwear', 'Underwear and socks', 'Comfortable shoes', 'Light jacket'],
  Toiletries: ['Toothbrush and toothpaste', 'Soap and shampoo', 'Comb', 'Sunscreen', 'Towel', 'Hand sanitiser'],
  Electronics: ['Power bank', 'Earphones', 'Camera and memory cards', 'Travel adapter', 'Laptop and charger'],
  Health: ['Prescribed medicines', 'Basic first-aid kit', 'Insect repellent', 'Face masks'],
  Children: ['Favourite toy', 'Wet wipes', 'Spare clothes', 'Snacks and sipper', 'Books or games'],
  Beach: ['Swimwear', 'Sunglasses', 'Hat', 'Flip-flops', 'Beach bag'],
  'Cold weather': ['Thermal wear', 'Woollen cap', 'Gloves', 'Warm jacket', 'Lip balm and moisturiser'],
};

/* ---------------------------------------------------------------- exports -- */

const timeLabel = (stop: Stop) => (stop.time ? `${stop.time} ` : '');

export const dayLabel = (day: string, style: 'long' | 'short' = 'long'): string =>
  new Date(`${day}T00:00:00`).toLocaleDateString('en-IN', style === 'long' ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });

/** The itinerary as a message for a chat. */
export function tripText(trip: Trip): string {
  const lines = [`*${trip.name}*`, `${dayLabel(trip.start)} to ${dayLabel(trip.end)}`];
  tripDays(trip).forEach((day, i) => {
    const stops = stopsOn(trip, day);
    const bookings = trip.bookings.filter((b) => b.from.slice(0, 10) === day);
    if (!stops.length && !bookings.length) return;
    lines.push('', `*Day ${i + 1}, ${dayLabel(day, 'short')}*`);
    for (const b of bookings) lines.push(`• ${b.from.slice(11, 16) ? `${b.from.slice(11, 16)} ` : ''}${b.title}${b.ref ? ` (${b.ref})` : ''}`);
    for (const s of stops) lines.push(`• ${timeLabel(s)}${s.name}${s.address ? `, ${s.address}` : ''}`);
  });
  return lines.join('\n');
}

const icsText = (text: string) =>
  text
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/[,;]/g, (m) => `\\${m}`);
const icsDate = (day: string) => day.replace(/-/g, '');
const icsTime = (day: string, time: string) => `${icsDate(day)}T${time.replace(':', '')}00`;

/** Folds a calendar line to 75 octets, as the format requires. */
function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (new TextEncoder().encode(rest).length > 75) {
    let cut = 74;
    while (new TextEncoder().encode(rest.slice(0, cut)).length > 74) cut--;
    out.push(rest.slice(0, cut));
    rest = ` ${rest.slice(cut)}`;
  }
  out.push(rest);
  return out.join('\r\n');
}

/** Stops and bookings as calendar events (times in local time, as written). */
export function toIcs(trip: Trip, stamp = new Date()): string {
  const now = `${stamp.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Benchtop//Trip Planner//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsText(trip.name)}`];
  const event = (uid: string, start: string, end: string | null, allDay: boolean, summary: string, where: string, notes: string) => {
    lines.push('BEGIN:VEVENT', `UID:${uid}@benchtop`, `DTSTAMP:${now}`);
    lines.push(allDay ? `DTSTART;VALUE=DATE:${start}` : `DTSTART:${start}`);
    if (end) lines.push(allDay ? `DTEND;VALUE=DATE:${end}` : `DTEND:${end}`);
    lines.push(`SUMMARY:${icsText(summary)}`);
    if (where) lines.push(`LOCATION:${icsText(where)}`);
    if (notes) lines.push(`DESCRIPTION:${icsText(notes)}`);
    lines.push('END:VEVENT');
  };
  for (const stop of trip.stops) {
    if (!stop.day) continue;
    const where = stop.address || (hasPoint(stop) ? `${stop.lat}, ${stop.lon}` : '');
    if (stop.time) {
      const [h, m] = stop.time.split(':').map(Number) as [number, number];
      const endMinutes = h * 60 + m + (stop.minutes || 60);
      const endDay = endMinutes >= 1440 ? addDays(stop.day, 1) : stop.day;
      const endTime = `${String(Math.floor((endMinutes % 1440) / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`;
      event(stop.id, icsTime(stop.day, stop.time), icsTime(endDay, endTime), false, stop.name, where, stop.notes);
    } else event(stop.id, icsDate(stop.day), icsDate(addDays(stop.day, 1)), true, stop.name, where, stop.notes);
  }
  for (const b of trip.bookings) {
    if (!b.from) continue;
    const timed = b.from.length >= 16;
    const start = timed ? icsTime(b.from.slice(0, 10), b.from.slice(11, 16)) : icsDate(b.from.slice(0, 10));
    const end = b.to ? (b.to.length >= 16 && timed ? icsTime(b.to.slice(0, 10), b.to.slice(11, 16)) : timed ? null : icsDate(addDays(b.to.slice(0, 10), 1))) : null;
    event(b.id, start, end, !timed, `${b.title}${b.ref ? ` (${b.ref})` : ''}`, b.place, b.notes);
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Places as GPX waypoints, and each day's stops as a route, for GPS apps and the Map Viewer. */
export function toGpx(trip: Trip): string {
  const out = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Benchtop Trip Planner" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${xml(trip.name)}</name></metadata>`,
  ];
  for (const s of trip.stops.filter(hasPoint) as (Stop & Point)[]) {
    out.push(
      `  <wpt lat="${s.lat.toFixed(6)}" lon="${s.lon.toFixed(6)}"><name>${xml(s.name)}</name>${s.notes || s.address ? `<desc>${xml([s.address, s.notes].filter(Boolean).join(' – '))}</desc>` : ''}</wpt>`,
    );
  }
  tripDays(trip).forEach((day, i) => {
    const placed = stopsOn(trip, day).filter(hasPoint) as (Stop & Point)[];
    if (placed.length < 2) return;
    out.push(`  <rte><name>Day ${i + 1}: ${xml(dayLabel(day, 'short'))}</name>`);
    for (const s of placed) out.push(`    <rtept lat="${s.lat.toFixed(6)}" lon="${s.lon.toFixed(6)}"><name>${xml(s.name)}</name></rtept>`);
    out.push('  </rte>');
  });
  out.push('</gpx>');
  return `${out.join('\n')}\n`;
}

/** The whole trip as a printable page (the system's print dialog can save it as a PDF). */
export function tripHtml(trip: Trip): string {
  const money = (n: number) => formatMoney(n, trip.currency);
  const e = escapeHtml;
  const parts: string[] = [];
  tripDays(trip).forEach((day, i) => {
    const stops = stopsOn(trip, day);
    const bookings = trip.bookings.filter((b) => b.from.slice(0, 10) === day);
    const rows = [
      ...bookings.map((b) => `<tr><td>${e(b.from.slice(11, 16))}</td><td><b>${e(b.title)}</b>${b.ref ? ` · ${e(b.ref)}` : ''}${b.place ? `<br><small>${e(b.place)}</small>` : ''}</td><td></td></tr>`),
      ...stops.map(
        (s) =>
          `<tr><td>${e(s.time)}</td><td><b>${e(s.name)}</b>${s.address ? `<br><small>${e(s.address)}</small>` : ''}${s.notes ? `<br><small>${e(s.notes)}</small>` : ''}</td><td>${s.cost ? e(money(s.cost)) : ''}</td></tr>`,
      ),
    ];
    parts.push(`<h2>Day ${i + 1} · ${e(dayLabel(day))}</h2>${rows.length ? `<table>${rows.join('')}</table>` : '<p class="free">A free day.</p>'}`);
  });
  const ideas = stopsOn(trip, null);
  if (ideas.length) parts.push(`<h2>Ideas</h2><ul>${ideas.map((s) => `<li>${e(s.name)}</li>`).join('')}</ul>`);
  const packing = trip.checklist.filter((c) => c.list === 'packing');
  if (packing.length) parts.push(`<h2>Packing</h2><ul class="check">${packing.map((c) => `<li>${c.done ? '☑' : '☐'} ${e(c.text)}</li>`).join('')}</ul>`);
  if (trip.notes.trim()) parts.push(`<h2>Notes</h2><p>${e(trip.notes).replace(/\n/g, '<br>')}</p>`);
  return `<!doctype html><html><head><meta charset="utf-8"><title>${e(trip.name)}</title><style>
body{font:11pt/1.45 system-ui,sans-serif;margin:18mm;color:#111}h1{margin:0 0 2mm;font-size:20pt}h2{margin:7mm 0 2mm;font-size:13pt;border-bottom:1px solid #999}
table{width:100%;border-collapse:collapse}td{padding:1.5mm 2mm;vertical-align:top;border-bottom:1px solid #ddd}td:first-child{width:16mm;white-space:nowrap}td:last-child{text-align:right;white-space:nowrap}
small{color:#555}.free{color:#555}ul.check{list-style:none;padding:0;columns:2}
</style></head><body><h1>${e(trip.name)}</h1><p>${e(dayLabel(trip.start))} to ${e(dayLabel(trip.end))}${trip.travellers.length ? ` · ${e(trip.travellers.map((p) => p.name).join(', '))}` : ''}</p>${parts.join('')}</body></html>`;
}

/* ----------------------------------------------------------------- budget -- */

export interface TripMoney {
  readonly planned: number;
  readonly spent: number;
  readonly byCategory: ReadonlyMap<string, number>;
}

export function tripMoney(trip: Trip): TripMoney {
  const planned = trip.stops.reduce((a, s) => a + s.cost, 0) + trip.bookings.reduce((a, b) => a + b.cost, 0);
  const byCategory = new Map<string, number>();
  let spent = 0;
  for (const x of trip.expenses) {
    spent += x.amount;
    const key = x.category ?? 'Other';
    byCategory.set(key, (byCategory.get(key) ?? 0) + x.amount);
  }
  return { planned, spent, byCategory };
}

export const tripBalances = (trip: Trip) => balances(trip.travellers, trip.expenses, trip.payments);
