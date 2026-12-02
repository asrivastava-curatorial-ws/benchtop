import { describe, expect, it } from 'vitest';
import { bestOrder, distanceKm, findPlaces, legs, moveStop, parseLocation, type Stop, type Trip, toGpx, toIcs, travelMinutes, tripDays, tripText } from '../../src/lib/trip';

const stop = (id: string, day: string | null, lat: number | null, lon: number | null, extra: Partial<Stop> = {}): Stop => ({
  id,
  name: `Stop ${id}`,
  kind: 'sight',
  day,
  time: '',
  minutes: 0,
  lat,
  lon,
  address: '',
  notes: '',
  cost: 0,
  ...extra,
});

const trip = (stops: Stop[]): Trip => ({
  id: 't',
  name: 'Mysuru, two days',
  start: '2026-12-24',
  end: '2026-12-25',
  currency: 'INR',
  mode: 'car',
  travellers: [],
  stops,
  bookings: [{ id: 'b1', kind: 'train', title: 'Shatabdi to Mysuru', ref: 'PNR 4521', from: '2026-12-24T06:00', to: '2026-12-24T08:05', place: 'KSR Bengaluru', notes: '', cost: 0 }],
  expenses: [],
  payments: [],
  budget: 0,
  checklist: [],
  notes: '',
});

describe('trip days and stops', () => {
  it('lists every day of the trip', () => {
    expect(tripDays({ start: '2026-12-30', end: '2027-01-02' })).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(tripDays({ start: '2026-12-30', end: '2026-12-01' })).toEqual(['2026-12-30']);
  });

  it('moves a stop past its neighbour on the same day only', () => {
    const stops = [stop('a', 'd1', null, null), stop('x', 'd2', null, null), stop('b', 'd1', null, null)];
    expect(moveStop(stops, 'b', -1).map((s) => s.id)).toEqual(['b', 'x', 'a']);
    expect(moveStop(stops, 'a', -1).map((s) => s.id)).toEqual(['a', 'x', 'b']);
  });
});

describe('distances and order', () => {
  it('measures great-circle distance and rough travel time', () => {
    // Bengaluru to Mysuru, about 128 km in a straight line.
    expect(distanceKm({ lat: 12.9716, lon: 77.5946 }, { lat: 12.2958, lon: 76.6394 })).toBeCloseTo(128, -1);
    expect(travelMinutes(1, 'walk')).toBe(17);
    expect(travelMinutes(100, 'car')).toBe(142);
  });

  it('finds the shorter order, keeping the start', () => {
    // Four corners of a square, visited criss-cross.
    const day = [stop('a', 'd', 0, 0), stop('c', 'd', 1, 1), stop('b', 'd', 0, 1), stop('d', 'd', 1, 0), stop('n', 'd', null, null)];
    const result = bestOrder(day);
    expect(result.ids[0]).toBe('a');
    expect(result.ids.at(-1)).toBe('n');
    expect(result.after).toBeLessThan(result.before);
    expect(result.after).toBeCloseTo(3 * distanceKm({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }), 0);
    expect(legs(day, 'walk')).toHaveLength(3);
  });
});

describe('places', () => {
  it('reads coordinates and map links', () => {
    expect(parseLocation('12.9716, 77.5946')).toEqual({ lat: 12.9716, lon: 77.5946 });
    expect(parseLocation('https://www.google.com/maps/place/Mysore+Palace/@12.3051,76.6551,17z/data=!3m1')).toEqual({ lat: 12.3051, lon: 76.6551 });
    expect(parseLocation('https://www.google.com/maps/place/X/data=!4m6!3m5!1s0x0:0x0!8m2!3d12.3052!4d76.6552')).toEqual({ lat: 12.3052, lon: 76.6552 });
    expect(parseLocation('https://www.openstreetmap.org/#map=17/12.30512/76.65518')).toEqual({ lat: 12.30512, lon: 76.65518 });
    expect(parseLocation('geo:12.3,76.6?z=10')).toEqual({ lat: 12.3, lon: 76.6 });
    expect(parseLocation('Mysore Palace')).toBeNull();
    expect(parseLocation('95, 200')).toBeNull();
  });

  it('knows Indian cities offline', () => {
    expect(findPlaces('mysu')[0]?.name).toMatch(/Mysuru/);
    expect(findPlaces('b').length).toBe(0);
  });
});

describe('exports', () => {
  const t = trip([
    stop('s1', '2026-12-24', 12.3051, 76.6551, { name: 'Mysore Palace', time: '10:00', minutes: 120, address: 'Sayyaji Rao Rd, Mysuru' }),
    stop('s2', '2026-12-25', 12.2724, 76.6702, { name: 'Chamundi Hill' }),
  ]);

  it('writes a calendar', () => {
    const ics = toIcs(t, new Date(Date.UTC(2026, 11, 2)));
    expect(ics).toContain('DTSTART:20261224T100000\r\nDTEND:20261224T120000\r\nSUMMARY:Mysore Palace');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261225\r\nDTEND;VALUE=DATE:20261226\r\nSUMMARY:Chamundi Hill');
    expect(ics).toContain('SUMMARY:Shatabdi to Mysuru (PNR 4521)');
    expect(ics).toContain('LOCATION:Sayyaji Rao Rd\\, Mysuru');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it('writes GPX and a message', () => {
    const gpx = toGpx(t);
    expect(gpx).toContain('<wpt lat="12.305100" lon="76.655100"><name>Mysore Palace</name>');
    const text = tripText(t);
    expect(text).toContain('• 06:00 Shatabdi to Mysuru (PNR 4521)');
    expect(text).toContain('• 10:00 Mysore Palace, Sayyaji Rao Rd, Mysuru');
  });
});
