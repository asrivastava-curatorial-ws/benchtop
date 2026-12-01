/**
 * {{variables}} in addresses, headers and bodies.  As in Postman, the nearest scope wins:
 * values a script set for this run, then the runner's data row, the environment, the
 * collection, and the globals.  Names starting with $ make a new value each time
 * ({{$guid}}, {{$timestamp}}, {{$randomEmail}}…).
 */
import type { Pair } from './model';

export interface Scopes {
  /** Set by scripts with pm.variables.set, for this run only. */
  readonly local: Record<string, string>;
  /** The collection runner's current data row. */
  readonly data: Record<string, string>;
  readonly environment: Record<string, string>;
  readonly collection: Record<string, string>;
  readonly globals: Record<string, string>;
}

export const emptyScopes = (): Scopes => ({ local: {}, data: {}, environment: {}, collection: {}, globals: {} });

/** The enabled variables of a list, as name → value. */
export function toRecord(pairs: readonly Pair[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of pairs) if (pair.enabled && pair.key !== '') out[pair.key] = pair.value;
  return out;
}

/** The list with values from a record: changed ones updated, new ones added, missing ones removed. */
export function fromRecord(pairs: readonly Pair[], record: Record<string, string>): Pair[] {
  const out: Pair[] = [];
  for (const pair of pairs) {
    if (!pair.enabled) out.push(pair);
    else if (pair.key in record) out.push({ ...pair, value: record[pair.key] as string });
  }
  for (const [key, value] of Object.entries(record)) if (!pairs.some((p) => p.enabled && p.key === key)) out.push({ key, value, enabled: true });
  return out;
}

/** Where a name's value comes from, nearest first. */
export function lookup(scopes: Scopes, name: string): string | undefined {
  for (const scope of [scopes.local, scopes.data, scopes.environment, scopes.collection, scopes.globals]) if (Object.hasOwn(scope, name)) return scope[name];
  return undefined;
}

const FIRST = ['Asha', 'Ravi', 'Meera', 'Arjun', 'Kavya', 'Rahul', 'Priya', 'Vikram', 'Ananya', 'Rohan', 'Emma', 'Liam', 'Olivia', 'Noah', 'Sofia', 'Mateo'];
const LAST = ['Rao', 'Iyer', 'Sharma', 'Nair', 'Patel', 'Gupta', 'Reddy', 'Menon', 'Smith', 'Garcia', 'Müller', 'Rossi', 'Kim', 'Silva'];
const WORDS = ['river', 'copper', 'lantern', 'orbit', 'meadow', 'signal', 'harbor', 'quartz', 'ember', 'canvas', 'falcon', 'velvet', 'pixel', 'summit', 'tundra', 'willow'];
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Chennai', 'Kolkata', 'Pune', 'Lisbon', 'Nairobi', 'Osaka', 'Toronto', 'Lyon', 'Bogotá'];
const COUNTRIES = ['India', 'Portugal', 'Kenya', 'Japan', 'Canada', 'France', 'Colombia', 'Brazil', 'Germany', 'Australia'];
const DOMAINS = ['example.org', 'example.com', 'example.net'];

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)] as T;
const int = (min: number, max: number): number => min + Math.floor(Math.random() * (max - min + 1));
const hex = (count: number): string => Array.from({ length: count }, () => int(0, 15).toString(16)).join('');

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const h = hex(32);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${'89ab'[int(0, 3)]}${h.slice(17, 20)}-${h.slice(20)}`;
}

/** Postman's dynamic variables that Benchtop makes (others are left as typed). */
export const DYNAMIC: Readonly<Record<string, () => string>> = {
  $guid: uuid,
  $randomUUID: uuid,
  $timestamp: () => String(Math.floor(Date.now() / 1000)),
  $isoTimestamp: () => new Date().toISOString(),
  $randomInt: () => String(int(0, 1000)),
  $randomBoolean: () => String(Math.random() < 0.5),
  $randomAlphaNumeric: () => pick([...'abcdefghijklmnopqrstuvwxyz0123456789']),
  $randomHexColor: () => `#${hex(6)}`,
  $randomFirstName: () => pick(FIRST),
  $randomLastName: () => pick(LAST),
  $randomFullName: () => `${pick(FIRST)} ${pick(LAST)}`,
  $randomUserName: () =>
    `${pick(FIRST).toLowerCase()}.${pick(LAST)
      .toLowerCase()
      .replace(/[^a-z]/g, '')}${int(1, 99)}`,
  $randomEmail: () =>
    `${pick(FIRST).toLowerCase()}.${pick(LAST)
      .toLowerCase()
      .replace(/[^a-z]/g, '')}@${pick(DOMAINS)}`,
  $randomPassword: () => `${hex(6)}${pick(['A', 'B', 'C', 'D'])}${int(10, 99)}!`,
  $randomPhoneNumber: () => `${int(200, 999)}-${int(200, 999)}-${int(1000, 9999)}`,
  $randomCity: () => pick(CITIES),
  $randomCountry: () => pick(COUNTRIES),
  $randomIP: () => `${int(1, 223)}.${int(0, 255)}.${int(0, 255)}.${int(1, 254)}`,
  $randomIPV6: () => Array.from({ length: 8 }, () => hex(4)).join(':'),
  $randomMACAddress: () => Array.from({ length: 6 }, () => hex(2)).join(':'),
  $randomWord: () => pick(WORDS),
  $randomWords: () => Array.from({ length: int(2, 4) }, () => pick(WORDS)).join(' '),
  $randomLoremSentence: () => `${Array.from({ length: int(5, 9) }, () => pick(WORDS)).join(' ')}.`.replace(/^./, (c) => c.toUpperCase()),
  $randomPrice: () => (int(100, 99999) / 100).toFixed(2),
  $randomDateFuture: () => new Date(Date.now() + int(1, 365) * 86400000).toISOString(),
  $randomDatePast: () => new Date(Date.now() - int(1, 365) * 86400000).toISOString(),
  $randomUrl: () => `https://${pick(WORDS)}.${pick(DOMAINS)}`,
};

export interface Resolved {
  readonly text: string;
  /** Names that had no value (left as typed). */
  readonly missing: readonly string[];
}

const VARIABLE = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Replaces {{name}} with its value; a value may itself name variables (up to 5 levels). */
export function resolve(text: string, scopes: Scopes): Resolved {
  const missing = new Set<string>();
  let out = text;
  for (let depth = 0; depth < 5 && VARIABLE.test(out); depth++) {
    VARIABLE.lastIndex = 0;
    let changed = false;
    out = out.replace(VARIABLE, (whole, name: string) => {
      const value = name.startsWith('$') && DYNAMIC[name] ? DYNAMIC[name]() : lookup(scopes, name);
      if (value === undefined) {
        missing.add(name);
        return whole;
      }
      changed = true;
      return value;
    });
    VARIABLE.lastIndex = 0;
    if (!changed) break;
  }
  return { text: out, missing: [...missing] };
}

/** Just the text, for places that do not report missing names. */
export const fill = (text: string, scopes: Scopes): string => resolve(text, scopes).text;

/** The {{names}} a text uses (without the dynamic ones). */
export function namesIn(text: string): string[] {
  return [...new Set([...text.matchAll(VARIABLE)].map((m) => (m[1] as string).trim()).filter((n) => !n.startsWith('$')))];
}
