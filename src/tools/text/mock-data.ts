import Papa from 'papaparse';
import { v4 } from 'uuid';
import { ToolError } from '../../lib/errors';
import { defineTextTool } from '../types';
import { randomBetween } from './random-generator';

const FIRST = [
  'Aarav',
  'Ananya',
  'Arjun',
  'Diya',
  'Ishaan',
  'Kavya',
  'Meera',
  'Nikhil',
  'Priya',
  'Rahul',
  'Riya',
  'Rohan',
  'Saanvi',
  'Siddharth',
  'Tara',
  'Vikram',
  'Zara',
  'Amelia',
  'Noah',
  'Olivia',
  'Liam',
  'Sofia',
  'Mateo',
  'Yuki',
  'Kenji',
  'Amara',
  'Kwame',
  'Lucas',
  'Elena',
  'Omar',
  'Fatima',
  'Chen',
  'Mei',
  'Ivan',
  'Anika',
  'Leila',
];
const LAST = [
  'Sharma',
  'Iyer',
  'Reddy',
  'Nair',
  'Patel',
  'Gupta',
  'Rao',
  'Menon',
  'Das',
  'Singh',
  'Khan',
  'Bose',
  'Kulkarni',
  'Hegde',
  'Pillai',
  'Smith',
  'Garcia',
  'Müller',
  'Tanaka',
  'Okafor',
  'Rossi',
  'Kowalski',
  'Haddad',
  'Silva',
  'Wang',
  'Novak',
  'Ahmed',
  'Jensen',
  'Costa',
  'Dubois',
];
const CITIES = [
  ['Bengaluru', 'Karnataka', '560001'],
  ['Mysuru', 'Karnataka', '570001'],
  ['Chennai', 'Tamil Nadu', '600001'],
  ['Hyderabad', 'Telangana', '500001'],
  ['Mumbai', 'Maharashtra', '400001'],
  ['Pune', 'Maharashtra', '411001'],
  ['Kolkata', 'West Bengal', '700001'],
  ['New Delhi', 'Delhi', '110001'],
  ['Kochi', 'Kerala', '682001'],
  ['Ahmedabad', 'Gujarat', '380001'],
  ['Jaipur', 'Rajasthan', '302001'],
  ['Guwahati', 'Assam', '781001'],
] as const;
const STREETS = ['MG Road', 'Residency Road', 'Church Street', 'Brigade Road', 'Station Road', 'Lake View Lane', 'Temple Street', 'Park Avenue', 'Market Road', 'Ring Road'];
const COMPANIES = ['Nimbus Labs', 'Tarang Systems', 'Kaveri Works', 'Orbit Analytics', 'Lotus Robotics', 'Saffron Studio', 'Monsoon Data', 'Peacock Logistics', 'Vega Instruments', 'Banyan Health'];
const WORDS = ['science', 'museum', 'gallery', 'robot', 'planet', 'engine', 'circuit', 'magnet', 'orbit', 'fossil', 'prism', 'turbine', 'signal', 'lens', 'atom', 'river', 'forest', 'comet'];
const DOMAINS = ['example.org', 'example.com', 'example.net', 'mail.example.in'];

/** Random integers in [min, max]: from the system's secure generator, or from a seed so runs repeat. */
let between: (min: number, max: number) => number = randomBetween;
let uuid: () => string = v4;

/** A small seeded generator (FNV-1a hash of the seed into mulberry32). */
export function seededRandom(seed: string): () => number {
  let h = 2166136261;
  for (const char of seed) h = Math.imul(h ^ (char.codePointAt(0) ?? 0), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(list: readonly T[]): T => list[between(0, list.length - 1)] as T;

export const FIELDS: Record<string, (row: Record<string, unknown>, index: number) => unknown> = {
  id: (_row, index) => index + 1,
  uuid: () => uuid(),
  firstName: () => pick(FIRST),
  lastName: () => pick(LAST),
  name: (row) => `${row.firstName ?? pick(FIRST)} ${row.lastName ?? pick(LAST)}`,
  email: (row) =>
    `${String(row.firstName ?? pick(FIRST)).toLowerCase()}.${String(row.lastName ?? pick(LAST))
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')}${between(1, 99)}@${pick(DOMAINS)}`,
  phone: () => `+91 ${between(6, 9)}${String(between(0, 999999999)).padStart(9, '0')}`.replace(/^(\+91 \d{5})(\d{5})$/, '$1 $2'),
  company: () => pick(COMPANIES),
  street: () => `${between(1, 250)}, ${pick(STREETS)}`,
  city: (row) => {
    const city = pick(CITIES);
    row._city = city;
    return city[0];
  },
  state: (row) => ((row._city as (typeof CITIES)[number] | undefined) ?? pick(CITIES))[1],
  pincode: (row) => ((row._city as (typeof CITIES)[number] | undefined) ?? pick(CITIES))[2].slice(0, 3) + String(between(0, 99)).padStart(3, '0'),
  country: () => 'India',
  date: () => new Date(Date.UTC(between(2018, 2026), between(0, 11), between(1, 28))).toISOString().slice(0, 10),
  datetime: () => new Date(Date.UTC(2026, between(0, 10), between(1, 28), between(0, 23), between(0, 59))).toISOString(),
  age: () => between(5, 80),
  amount: () => between(100, 500000) / 100,
  quantity: () => between(1, 50),
  rating: () => between(10, 50) / 10,
  active: () => between(0, 1) === 1,
  word: () => pick(WORDS),
  sentence: () =>
    `${Array.from({ length: between(5, 11) }, () => pick(WORDS))
      .join(' ')
      .replace(/^./, (char) => char.toUpperCase())}.`,
  colour: () => `#${between(0, 0xffffff).toString(16).padStart(6, '0')}`,
  ip: () => `192.0.2.${between(1, 254)}`,
  url: () => `https://${pick(DOMAINS)}/${pick(WORDS)}/${between(1, 999)}`,
};

export default defineTextTool({
  input: false,
  output: { label: 'Data' },
  options: [
    {
      key: 'fields',
      label: 'Fields',
      type: 'text',
      default: 'id, name, email, phone, city, state, pincode, date, amount, active',
      mono: true,
      wide: true,
      help: `Any of: ${Object.keys(FIELDS).join(', ')}. Rename with "label:field", e.g. "joined:date".`,
    },
    { key: 'count', label: 'Rows', type: 'number', default: 20, min: 1, max: 10000, step: 1 },
    { key: 'seed', label: 'Seed', type: 'text', default: '', placeholder: 'Empty: different data each time', mono: true, help: 'The same seed always produces the same rows, for repeatable tests.' },
    { key: 'table', label: 'Table name (SQL)', type: 'text', default: 'people', mono: true, showIf: (v) => v.format === 'sql' },
    {
      key: 'format',
      label: 'Format',
      type: 'select',
      choices: [
        { value: 'json', label: 'JSON' },
        { value: 'csv', label: 'CSV' },
        { value: 'sql', label: 'SQL INSERT' },
        { value: 'ndjson', label: 'JSON lines' },
      ],
      default: 'json',
    },
  ],
  action: 'Generate',
  runOnEmpty: true,
  run(_input, o) {
    if (o.seed.trim()) {
      const random = seededRandom(o.seed.trim());
      between = (min, max) => min + Math.floor(random() * (max - min + 1));
      uuid = () => {
        const hex = Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16)).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${'89ab'.charAt(Math.floor(random() * 4))}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
      };
    } else {
      between = randomBetween;
      uuid = v4;
    }
    const columns = o.fields
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [label, field = label] = part.split(':').map((piece) => piece.trim());
        if (!FIELDS[field as string]) throw new ToolError(`"${field}" is not a field. Use: ${Object.keys(FIELDS).join(', ')}.`);
        return { label: label as string, field: field as string };
      });
    if (columns.length === 0) throw new ToolError('List at least one field.');
    const rows = Array.from({ length: o.count }, (_, index) => {
      const scratch: Record<string, unknown> = {};
      // Names first, so email and name agree with each other.
      for (const key of ['firstName', 'lastName']) scratch[key] = (FIELDS[key] as (row: Record<string, unknown>, index: number) => unknown)(scratch, index);
      const row: Record<string, unknown> = {};
      for (const column of columns) row[column.label] = (FIELDS[column.field] as (row: Record<string, unknown>, index: number) => unknown)(scratch, index);
      return row;
    });
    let output: string;
    if (o.format === 'csv') output = `${Papa.unparse(rows)}\n`;
    else if (o.format === 'ndjson') output = `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
    else if (o.format === 'sql') {
      const value = (cell: unknown) => (typeof cell === 'number' ? String(cell) : typeof cell === 'boolean' ? (cell ? 'TRUE' : 'FALSE') : `'${String(cell).replace(/'/g, "''")}'`);
      output = `INSERT INTO ${/^[A-Za-z_][\w.]*$/.test(o.table) ? o.table : `"${o.table.replace(/"/g, '""')}"`} (${columns.map((column) => column.label).join(', ')}) VALUES\n${rows.map((row) => `  (${Object.values(row).map(value).join(', ')})`).join(',\n')};\n`;
    } else output = `${JSON.stringify(rows, null, 2)}\n`;
    return {
      output,
      language: o.format === 'json' ? 'json' : 'text',
      filename: `mock-data.${o.format === 'ndjson' ? 'jsonl' : o.format}`,
      info: 'Fictional people and companies; email addresses use reserved example domains.',
    };
  },
});
