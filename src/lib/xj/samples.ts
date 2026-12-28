/** Sample documents: XML that fits an XSD, and JSON that fits a JSON Schema. */
import { parseRegex, type RNode } from '../regex-engine';
import { escapeAttr, escapeText, scopeOf } from './dom';
import type { JSchema } from './jschema';
import { toRegExp } from './xpath/functions';
import type { ComplexType, ElementDecl, Facets, Particle, Schema, SimpleType } from './xsd';

export interface SampleOptions {
  /** Leave out what the schema does not ask for. */
  requiredOnly: boolean;
  /** How many of what may repeat. */
  repeat: number;
  /** Which way to go at a choice: the first, or every alternative in turn. */
  choice: 'first' | 'varied';
  /** The same number gives the same sample. */
  seed: number;
}
export const SAMPLE_OPTIONS: SampleOptions = { requiredOnly: false, repeat: 2, choice: 'first', seed: 1 };

/** Repeatable random numbers. */
export function dice(seed: number): (n: number) => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return (n) => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return n <= 1 ? 0 : s % n;
  };
}

const CLASSES: Record<string, string> = { Nd: '0-9', N: '0-9', L: 'A-Za-z', Lu: 'A-Z', Ll: 'a-z', M: '', P: '.,', Z: ' ', S: '+' };
/** Unicode classes as plain ranges, which the pattern reader knows. */
function withRanges(pattern: string): string {
  let out = '';
  let inside = false;
  for (let i = 0; i < pattern.length; i++) {
    const m = /^\\p\{([^}]*)\}/.exec(pattern.slice(i, i + 40));
    if (m) {
      const range = CLASSES[m[1]] ?? 'A-Za-z';
      out += inside ? range : `[${range}]`;
      i += m[0].length - 1;
    } else if (pattern[i] === '\\') out += pattern[i] + (pattern[++i] ?? '');
    else {
      if (pattern[i] === '[') inside = true;
      else if (pattern[i] === ']') inside = false;
      out += pattern[i];
    }
  }
  return out;
}

/** A text that matches a pattern (character sets, groups, alternatives and repeats). */
export function textFor(given: string, roll: (n: number) => number): string | null {
  const pattern = withRanges(given);
  let tree: RNode;
  try {
    tree = parseRegex(pattern).root;
  } catch {
    return null;
  }
  const GOOD = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ -_.,:/+@#%&()ಅआ';
  const make = (n: RNode): string => {
    switch (n.t) {
      case 'seq':
        return n.items.map(make).join('');
      case 'alt':
        return make(n.alts[roll(n.alts.length)]);
      case 'group':
        return make(n.body);
      case 'repeat': {
        const most = Math.min(n.max, n.min + 3);
        return Array.from({ length: n.min + roll(most - n.min + 1) }, () => make(n.body)).join('');
      }
      case 'char':
        return n.ch;
      case 'any':
        return GOOD[roll(26)];
      case 'class': {
        let test: RegExp;
        try {
          test = new RegExp(`^(?:${pattern.slice(n.s, n.e)})$`, 'u');
        } catch {
          return '';
        }
        const fits = [...GOOD].filter((c) => test.test(c));
        if (fits.length) return fits[roll(Math.min(fits.length, 36))];
        for (let c = 33; c < 0x2fff; c++) if (test.test(String.fromCodePoint(c))) return String.fromCodePoint(c);
        return '';
      }
      default:
        return '';
    }
  };
  return make(tree);
}

const WORDS = ['River', 'Mango', 'Peacock', 'Lantern', 'Monsoon', 'Temple', 'Compass', 'Saffron', 'Anchor', 'Banyan', 'Harbour', 'Magnet'];
const NAMES = ['Asha Rao', 'Ravi Kumar', 'Meera Nair', 'Arjun Das', 'Leela Iyer', 'Kabir Singh'];

/** A word or two that suits a name such as "email" or "city". */
function wordsFor(name: string, roll: (n: number) => number): string {
  const n = name.toLowerCase();
  const pick = (list: string[]) => list[roll(list.length)];
  if (/e-?mail/.test(n)) return 'asha@example.org';
  if (/phone|mobile|tel$/.test(n)) return '+91 80 5550 0123';
  if (/url|website|href|link|uri$/.test(n)) return 'https://example.org/';
  if (/^(first|given)/.test(n)) return pick(NAMES).split(' ')[0];
  if (/^(last|family|sur)/.test(n)) return pick(NAMES).split(' ')[1];
  if (/author|person|customer|contact|owner|name$/.test(n) && !/file|user|product|company/.test(n)) return pick(NAMES);
  if (/city|town/.test(n)) return pick(['Bengaluru', 'Mysuru', 'Guwahati', 'Kochi']);
  if (/state|province|region/.test(n)) return pick(['Karnataka', 'Assam', 'Kerala']);
  if (/country/.test(n)) return n.includes('code') ? 'IN' : 'India';
  if (/zip|postal|pin/.test(n)) return '560001';
  if (/street|address|line/.test(n)) return '12 Kasturba Road';
  if (/currency/.test(n)) return 'INR';
  if (/lang/.test(n)) return 'en';
  if (/colou?r/.test(n)) return pick(['red', 'blue', 'green']);
  if (/desc|note|comment|remark|summary/.test(n)) return `A short ${name.toLowerCase()}`;
  if (/(^|_)(id|code|key|ref|sku|isbn)$|[a-z](Id|Code|Key|Ref)$/.test(name))
    return `${name
      .replace(/[^A-Za-z]/g, '')
      .slice(0, 3)
      .toUpperCase()}-${100 + roll(900)}`;
  return pick(WORDS);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Fits a text to the lengths asked for. */
function toLength(text: string, min: number, max: number): string {
  let out = text;
  while (out.length < min) out += out.length ? ` ${text}` : 'text';
  if (out.length > Math.max(max, min)) out = out.slice(0, max);
  return out.length < min ? out.padEnd(min, 'x') : out;
}

function number(f: { low?: number; high?: number; lowOpen?: boolean; highOpen?: boolean; decimals?: number; digits?: number; step?: number }, whole: boolean, roll: (n: number) => number): string {
  const step = f.step && f.step > 0 ? f.step : whole ? 1 : f.decimals !== undefined ? 10 ** -Math.min(f.decimals, 6) : 0.5;
  let low = f.low;
  let high = f.high;
  if (low === undefined && high === undefined) [low, high] = [1, 100];
  else if (low === undefined) low = (high as number) - 100 * step;
  else if (high === undefined) high = low + 100 * step;
  if (f.digits !== undefined) high = Math.min(high as number, 10 ** Math.max(1, f.digits - (f.decimals ?? 0)) - step);
  let first = Math.ceil((low as number) / step - 1e-9);
  let last = Math.floor((high as number) / step + 1e-9);
  if (f.lowOpen && first * step <= (low as number)) first++;
  if (f.highOpen && last * step >= (high as number)) last--;
  const n = (first + (last > first ? roll(Math.min(last - first + 1, 1e6)) : 0)) * step;
  const decimals = whole && !f.step ? 0 : (String(step).split('.')[1]?.length ?? 0);
  return decimals
    ? n
        .toFixed(decimals)
        .replace(/(\.\d*?)0+$/, '$1')
        .replace(/\.$/, '')
    : String(Math.round(n));
}

const RANGE: Record<string, [number | undefined, number | undefined]> = {
  positiveInteger: [1, undefined],
  nonNegativeInteger: [0, undefined],
  negativeInteger: [undefined, -1],
  nonPositiveInteger: [undefined, 0],
  byte: [-128, 127],
  unsignedByte: [0, 255],
  short: [-32768, 32767],
  unsignedShort: [0, 65535],
  unsignedInt: [0, 4294967295],
  unsignedLong: [0, undefined],
};
const WHOLE = new Set([
  'integer',
  'long',
  'int',
  'short',
  'byte',
  'nonNegativeInteger',
  'positiveInteger',
  'nonPositiveInteger',
  'negativeInteger',
  'unsignedLong',
  'unsignedInt',
  'unsignedShort',
  'unsignedByte',
]);

const DATES: Record<string, (roll: (n: number) => number) => string> = {
  date: (r) => `2026-${pad(1 + r(12))}-${pad(1 + r(28))}`,
  dateTime: (r) => `2026-${pad(1 + r(12))}-${pad(1 + r(28))}T${pad(8 + r(10))}:${pad(r(60))}:00`,
  dateTimeStamp: (r) => `2026-${pad(1 + r(12))}-${pad(1 + r(28))}T${pad(8 + r(10))}:${pad(r(60))}:00Z`,
  time: (r) => `${pad(8 + r(10))}:${pad(r(60))}:00`,
  gYear: (r) => String(2000 + r(27)),
  gYearMonth: (r) => `2026-${pad(1 + r(12))}`,
  gMonth: (r) => `--${pad(1 + r(12))}`,
  gMonthDay: (r) => `--${pad(1 + r(12))}-${pad(1 + r(28))}`,
  gDay: (r) => `---${pad(1 + r(28))}`,
  duration: () => 'P1DT2H',
  dayTimeDuration: () => 'P1DT2H',
  yearMonthDuration: () => 'P1Y2M',
};

export function simpleValue(t: SimpleType, name: string, roll: (n: number) => number): string {
  if (t.facets.enumeration) return t.facets.enumeration[roll(t.facets.enumeration.length)]?.value ?? '';
  if (t.variety === 'list' && t.item) {
    const count = t.facets.length ?? Math.max(t.facets.minLength ?? 2, 1);
    return Array.from({ length: count }, () => simpleValue(t.item as SimpleType, name, roll)).join(' ');
  }
  if (t.variety === 'union' && t.members?.length) return simpleValue(t.members[0], name, roll);
  const f: Facets = t.facets;
  if (f.pattern?.length) {
    const test = toRegExp(`^(${f.pattern[0]})$`, '');
    for (let i = 0; i < 30; i++) {
      const said = textFor(test.source.slice(2, -2), roll);
      if (said !== null && test.test(said) && said.length >= (f.minLength ?? 0) && said.length <= (f.maxLength ?? Number.POSITIVE_INFINITY)) return said;
    }
  }
  const { base } = t;
  if (WHOLE.has(base) || base === 'decimal' || base === 'float' || base === 'double') {
    const [low, high] = RANGE[base] ?? [];
    const num = (v: string | undefined) => (v === undefined ? undefined : Number(v));
    const least = [low, num(f.minInclusive), num(f.minExclusive)].filter((n): n is number => n !== undefined);
    const most = [high, num(f.maxInclusive), num(f.maxExclusive)].filter((n): n is number => n !== undefined);
    const usual = least.length + most.length === (low === undefined ? 0 : 1) + (high === undefined ? 0 : 1) && (low === undefined || low <= 1) && (high === undefined || high >= 100);
    return number(
      {
        low: usual ? Math.max(low ?? 1, 1) : least.length ? Math.max(...least) : undefined,
        high: usual ? 100 : most.length ? Math.min(...most) : undefined,
        lowOpen: f.minExclusive !== undefined,
        highOpen: f.maxExclusive !== undefined,
        decimals: f.fractionDigits,
        digits: f.totalDigits,
      },
      WHOLE.has(base),
      roll,
    );
  }
  if (base === 'boolean') return roll(2) ? 'true' : 'false';
  if (DATES[base]) {
    if (f.minInclusive) return f.minInclusive;
    return f.maxInclusive ?? DATES[base](roll);
  }
  if (base === 'anyURI') return 'https://example.org/';
  if (base === 'hexBinary') return '48656C6C6F';
  if (base === 'base64Binary') return 'SGVsbG8=';
  if (base === 'language') return 'en';
  if (base === 'ID' || base === 'IDREF') return `${base === 'ID' ? 'id' : 'id'}1`;
  if (base === 'QName') return 'name';
  const text = ['NMTOKEN', 'Name', 'NCName', 'ENTITY'].includes(base) ? wordsFor(name, roll).replace(/[^\p{L}\p{N}._-]+/gu, '-') : wordsFor(name, roll);
  return toLength(text, f.length ?? f.minLength ?? 0, f.length ?? f.maxLength ?? Number.POSITIVE_INFINITY);
}

/** An XML document for one element of a schema. */
export function sampleXml(schema: Schema, root: ElementDecl, options: SampleOptions = SAMPLE_OPTIONS): string {
  const roll = dice(options.seed);
  // The main namespace goes without a prefix; the others get one.
  const prefixes = new Map<string, string>([[root.ns, '']]);
  const spaces: [string, string][] = [];
  const prefixOf = (ns: string): string => {
    if (ns === '' || prefixes.has(ns)) return prefixes.get(ns) ?? '';
    // The prefix the schema itself uses, where there is one.
    const theirs = [...scopeOf(schema.main.root)].find(([p, uri]) => p && uri === ns)?.[0];
    const p = theirs && !spaces.some(([used]) => used === theirs) ? theirs : `ns${prefixes.size}`;
    prefixes.set(ns, p);
    spaces.push([p, ns]);
    return p;
  };
  const body: string[] = [];
  let ids = 0;
  const value = (t: SimpleType, name: string) => (t.base === 'ID' && !t.facets.enumeration ? `id${++ids}` : simpleValue(t, name, roll));
  const open: string[] = [];
  let lines = 0;
  const element = (e0: ElementDecl, depth: number): void => {
    const e = e0.abstract ? (schema.substitutes(e0).find((s) => !s.abstract) ?? e0) : e0;
    if (lines++ > 20000) return;
    const pad = '  '.repeat(depth);
    const p = prefixOf(e.ns);
    // An unqualified element below a default namespace has to step out of it.
    const inside = open.length ? open[open.length - 1] : null;
    const usesDefault = e.ns !== '' && p === '';
    const undeclare = e.ns === '' && inside !== null && inside !== '';
    const name = p ? `${p}:${e.name}` : e.name;
    const type = e.type();
    const attrs: string[] = [];
    if (undeclare) attrs.push(' xmlns=""');
    open.push(e.ns === '' ? '' : usesDefault ? e.ns : (inside ?? ''));
    const uses = type.kind === 'complex' ? type.attributes.filter((a) => a.required || !options.requiredOnly) : [];
    for (const a of uses) {
      const ap = a.ns === 'http://www.w3.org/XML/1998/namespace' ? 'xml' : a.ns ? prefixOf(a.ns) || attributePrefix(a.ns) : '';
      attrs.push(` ${ap ? `${ap}:` : ''}${a.name}="${escapeAttr(a.fixed ?? a.default ?? value(a.type, a.name))}"`);
    }
    const start = body.length;
    body.push('');
    const text = type.kind === 'simple' ? type : type.text;
    if (text) {
      body[start] = `${pad}<${name}${attrs.join('')}>${escapeText(e.fixed ?? e.default ?? value(text, e.name))}</${name}>`;
      open.pop();
      return;
    }
    const t = type as ComplexType;
    const before = body.length;
    if (t.content && depth < 40) particle(t.content, depth + 1);
    if (body.length === before) body[start] = t.mixed ? `${pad}<${name}${attrs.join('')}>${escapeText(wordsFor(e.name, roll))}</${name}>` : `${pad}<${name}${attrs.join('')}/>`;
    else {
      body[start] = `${pad}<${name}${attrs.join('')}>`;
      body.push(`${pad}</${name}>`);
    }
    open.pop();
  };
  const attributePrefix = (ns: string): string => {
    const have = spaces.find(([, uri]) => uri === ns);
    if (have) return have[0];
    const p = `ns${prefixes.size + spaces.length}`;
    spaces.push([p, ns]);
    return p;
  };
  const chain: unknown[] = [];
  const particle = (p: Particle, depth: number): void => {
    if (p.max === 0 || (options.requiredOnly && p.min === 0)) return;
    // What holds itself is only opened twice.
    const key = p.term.kind === 'element' ? p.term.el : p.term.el;
    const again = chain.filter((k) => k === key).length;
    if (p.min === 0 && again >= 1) return;
    if (again >= 4) return;
    chain.push(key);
    const count = Math.max(p.min, p.max > 1 ? Math.min(options.repeat, p.max) : 1);
    for (let i = 0; i < Math.min(count, 1000); i++) {
      if (p.term.kind === 'element') element(p.term, depth);
      else if (p.term.kind === 'any') {
        if (p.min > 0) body.push(`${'  '.repeat(depth)}<!-- any element -->`);
      } else if (p.term.kind === 'choice') {
        const ways = p.term.items;
        if (ways.length) particle({ ...ways[options.choice === 'varied' ? (i + roll(ways.length)) % ways.length : 0], min: Math.max(1, ways[0].min) }, depth);
      } else for (const item of p.term.items) particle(item, depth);
    }
    chain.pop();
  };
  element(root, 0);
  const name = root.name;
  const decl = [...(root.ns ? [['', root.ns] as [string, string]] : []), ...spaces].map(([p, uri]) => ` xmlns${p ? `:${p}` : ''}="${escapeAttr(uri)}"`).join('');
  body[0] = body[0].replace(new RegExp(`^<${name}`), `<${name}${decl}`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${body.join('\n')}\n`;
}

/* ---------------------------------------------------------------------- JSON -- */

const FORMATS: Record<string, (roll: (n: number) => number) => string> = {
  date: DATES.date,
  'date-time': DATES.dateTimeStamp,
  time: (r) => `${DATES.time(r)}Z`,
  duration: () => 'P1DT2H',
  email: () => 'asha@example.org',
  'idn-email': () => 'asha@example.org',
  hostname: () => 'example.org',
  ipv4: (r) => `192.0.2.${1 + r(250)}`,
  ipv6: () => '2001:db8::1',
  uri: () => 'https://example.org/',
  url: () => 'https://example.org/',
  'uri-reference': () => '/items/1',
  uuid: (r) => `${hex(r, 8)}-${hex(r, 4)}-4${hex(r, 3)}-a${hex(r, 3)}-${hex(r, 12)}`,
  regex: () => '^a+$',
  'json-pointer': () => '/items/0',
};
const hex = (r: (n: number) => number, n: number) => Array.from({ length: n }, () => r(16).toString(16)).join('');

export function sampleJson(root: JSchema, options: SampleOptions = SAMPLE_OPTIONS): unknown {
  const roll = dice(options.seed);
  const chain: string[] = [];
  let made = 0;
  const go = (s0: JSchema, name: string): unknown => {
    const s = s0.resolved;
    const again = chain.filter((k) => k === s.id).length;
    if (again > 2 || made++ > 20000) return null;
    chain.push(s.id);
    try {
      return value(s, name);
    } finally {
      chain.pop();
    }
  };
  const value = (s: JSchema, name: string): unknown => {
    const { raw } = s;
    if (s.enum) return s.enum[roll(s.enum.length)];
    if (raw.default !== undefined) return raw.default;
    if (Array.isArray(raw.examples) && raw.examples.length) return raw.examples[0];
    const choices = s.choices;
    const type = s.types.find((t) => t !== 'null') ?? (s.properties.length ? 'object' : undefined);
    if (choices && type !== 'object') return go(choices.of[options.choice === 'varied' ? roll(choices.of.length) : 0], name);
    if (!type && s.parts.length) {
      const values = s.parts.map((p) => go(p, name));
      return values.every((v) => typeof v === 'object' && v !== null && !Array.isArray(v)) ? Object.assign({}, ...values) : values[0];
    }
    const n = (k: string) => (typeof raw[k] === 'number' ? (raw[k] as number) : undefined);
    switch (type) {
      case 'object': {
        const out: Record<string, unknown> = {};
        for (const p of s.properties) {
          if (!p.required && (options.requiredOnly || chain.filter((k) => k === p.schema.resolved.id).length)) continue;
          if (p.pattern) {
            if (options.requiredOnly) continue;
            const key = textFor(p.name, roll);
            if (key) out[key] = go(p.schema, key);
          } else out[p.name] = go(p.schema, p.name);
        }
        const extra = s.additional;
        if (typeof extra === 'object' && s.properties.length === 0) for (let i = 1; i <= Math.max(options.requiredOnly ? 0 : 1, n('minProperties') ?? 0); i++) out[`key${i}`] = go(extra, 'value');
        if (choices) {
          const more = go(choices.of[options.choice === 'varied' ? roll(choices.of.length) : 0], name);
          if (typeof more === 'object' && more !== null) Object.assign(out, more);
        }
        return out;
      }
      case 'array': {
        const first = s.tuple.map((t) => go(t, name));
        const count = Math.max(n('minItems') ?? 0, Math.min(options.requiredOnly ? 1 : options.repeat, n('maxItems') ?? Number.POSITIVE_INFINITY));
        const out = [...first];
        const seen = new Set(out.map((v) => JSON.stringify(v)));
        for (let tries = 0; s.items && out.length < count && tries < count * 20; tries++) {
          const v = go(s.items, name.replace(/s$/, ''));
          const key = JSON.stringify(v);
          if (raw.uniqueItems === true && seen.has(key)) continue;
          seen.add(key);
          out.push(v);
        }
        return out;
      }
      case 'integer':
      case 'number':
        return Number(
          number(
            {
              low: typeof raw.exclusiveMinimum === 'number' ? raw.exclusiveMinimum : n('minimum'),
              high: typeof raw.exclusiveMaximum === 'number' ? raw.exclusiveMaximum : n('maximum'),
              lowOpen: raw.exclusiveMinimum !== undefined && raw.exclusiveMinimum !== false,
              highOpen: raw.exclusiveMaximum !== undefined && raw.exclusiveMaximum !== false,
              step: n('multipleOf'),
            },
            type === 'integer',
            roll,
          ),
        );
      case 'boolean':
        return roll(2) === 1;
      case 'null':
        return null;
      case 'string': {
        const make = FORMATS[s.format];
        if (typeof raw.pattern === 'string') {
          const test = new RegExp(raw.pattern, 'u');
          const core = raw.pattern.replace(/^\^/, '').replace(/\$$/, '');
          for (let i = 0; i < 30; i++) {
            const said = textFor(core, roll);
            if (said !== null && test.test(said) && said.length >= (n('minLength') ?? 0) && said.length <= (n('maxLength') ?? Number.POSITIVE_INFINITY)) return said;
          }
        }
        if (make) return make(roll);
        return toLength(wordsFor(name, roll), n('minLength') ?? 0, n('maxLength') ?? Number.POSITIVE_INFINITY);
      }
      default:
        return s.types.includes('null') ? null : wordsFor(name, roll);
    }
  };
  return go(root, root.title || 'item');
}
