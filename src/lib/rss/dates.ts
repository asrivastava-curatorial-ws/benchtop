/** Dates as feeds and web pages write them, read and written. */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ZONES: Record<string, number> = {
  UT: 0,
  UTC: 0,
  GMT: 0,
  Z: 0,
  WET: 0,
  EST: -300,
  EDT: -240,
  CST: -360,
  CDT: -300,
  MST: -420,
  MDT: -360,
  PST: -480,
  PDT: -420,
  IST: 330,
  BST: 60,
  CET: 60,
  CEST: 120,
  EET: 120,
  EEST: 180,
  MSK: 180,
  JST: 540,
  KST: 540,
  SGT: 480,
  HKT: 480,
  AEST: 600,
  AEDT: 660,
  NZST: 720,
  NZDT: 780,
};

const month = (word: string): number => (word.length >= 3 ? MONTHS.indexOf(word.slice(0, 3).toLowerCase()) : -1);

function zone(word: string): number | null {
  const m = /^(?:GMT|UTC)?([+-])(\d{1,2}):?(\d{2})?$/i.exec(word);
  if (m) return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
  return ZONES[word.toUpperCase()] ?? null;
}

function stamp(y: number, m: number, d: number, time: readonly [number, number, number], minutes: number): number | null {
  if (y < 100) y += y < 70 ? 2000 : 1900;
  if (y < 1900 || y > 9999 || m < 0 || m > 11 || d < 1 || d > 31) return null;
  const at = Date.UTC(y, m, d, time[0], time[1], time[2]);
  // 31 June is no day.
  const back = new Date(at);
  if (time[0] > 23 || time[1] > 59 || time[2] > 60 || (time[2] < 60 && (back.getUTCMonth() !== m || back.getUTCDate() !== d))) return null;
  return at - minutes * 60_000;
}

/** RFC 822, ISO 8601, "12 March 2026", "March 12, 2026", 12/03/2026 (the day first). Without a time zone: UTC. */
export function parseDate(text: string): number | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!t) return null;
  const iso = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,]\d+)?)?\s*(.*)$/.exec(t);
  if (iso) {
    const offset = iso[7] ? zone(iso[7]) : 0;
    if (offset === null) return null;
    return stamp(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3] ?? 1), [Number(iso[4] ?? 0), Number(iso[5] ?? 0), Number(iso[6] ?? 0)], offset);
  }
  let year = -1;
  let mon = -1;
  let day = -1;
  let clock: [number, number, number] = [0, 0, 0];
  let offset = 0;
  const slashed = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b(.*)$/.exec(t);
  const words = (slashed ? slashed[4] : t).split(/[\s,]+/).filter(Boolean);
  if (slashed) [day, mon, year] = [Number(slashed[1]), Number(slashed[2]) - 1, Number(slashed[3])];
  for (const [i, w] of words.entries()) {
    const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(am|pm)?$/i.exec(w);
    if (time) {
      let h = Number(time[1]);
      const half = (time[4] ?? (/^[ap]\.?m\.?$/i.test(words[i + 1] ?? '') ? words[i + 1] : '')).toLowerCase();
      if (half.startsWith('p') && h < 12) h += 12;
      if (half.startsWith('a') && h === 12) h = 0;
      clock = [h, Number(time[2]), Number(time[3] ?? 0)];
      continue;
    }
    const joined = /^(\d{1,2})-([a-z]{3,})-(\d{2,4})$/i.exec(w);
    if (joined && month(joined[2]) >= 0) {
      [day, mon, year] = [Number(joined[1]), month(joined[2]), Number(joined[3])];
      continue;
    }
    if (mon < 0 && month(w) >= 0 && /^[a-z]+\.?$/i.test(w)) {
      mon = month(w);
      continue;
    }
    const number = /^(\d{1,4})(?:st|nd|rd|th)?$/i.exec(w);
    if (number) {
      if (number[1].length <= 2 && day < 0) day = Number(number[1]);
      else if (year < 0) year = Number(number[1]);
      continue;
    }
    const z = clock ? zone(w.replace(/[()]/g, '')) : null;
    if (z !== null) offset = z;
  }
  if (year < 0 || mon < 0 || day < 0) return null;
  return stamp(year, mon, day, clock, offset);
}

const two = (n: number): string => String(n).padStart(2, '0');

/** As RSS wants it: Fri, 25 Dec 2026 05:00:00 GMT */
export function rfc822(at: number): string {
  const d = new Date(at);
  return `${DAYS[d.getUTCDay()]}, ${two(d.getUTCDate())} ${NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} GMT`;
}

/** As Atom and JSON Feed want it: 2026-12-25T05:00:00Z */
export const rfc3339 = (at: number): string => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z');
