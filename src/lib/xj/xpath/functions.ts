/** The functions of XPath 1.0 to 3.1 (fn, math, map, array and the xs: constructors). */
import { ELEMENT, inOrder, isAttr, isDocument, isElement, isTextNode, order, parentOf, readXml, rootOf, scopeOf, type XElement, XML_NS, type XNode } from '../dom';
import { serializeXml } from '../serialize';
import { arithmetic, castTo, compare, momentAt, secondsOf, toNumber } from './cast';
import { callable, FN, type Impl, one, text1, truth, XS } from './eval';
import { formatInteger, formatMoment, formatNumber } from './format';
import { ATOM_TYPES } from './parse';
import {
  Atom,
  type Atomic,
  atomize,
  atomText,
  type Ctx,
  dec,
  err,
  Fn,
  type Item,
  int,
  isAtomic,
  isNode,
  isNumeric,
  itemText,
  type Moment,
  type NameValue,
  type Span,
  value,
  XArray,
  XMap,
} from './types';

interface Def {
  min: number;
  max: number;
  impl: Impl;
}
const table = new Map<string, Def>();
const def = (names: string, min: number, max: number, impl: Impl, uri = FN) => {
  for (const name of names.split(' ')) table.set(`${uri}#${name}`, { min, max, impl });
};

/** Looks a function up; hosts (XSLT) look in their own first. */
export function builtin(uri: string, local: string, arity: number): Impl | undefined {
  if (uri === XS) {
    if (arity !== 1 || !ATOM_TYPES[local]) return undefined;
    return ([v], _c, env) => {
      const a = one(v);
      return a === undefined ? [] : [castTo(a, local, env.ns)];
    };
  }
  const d = table.get(`${uri}#${local}`);
  return d && arity >= d.min && arity <= d.max ? d.impl : undefined;
}

/** Every function with the numbers of arguments it takes, for completion and help. */
export const functionNames = (): { name: string; min: number; max: number }[] =>
  [...table].map(([key, d]) => {
    const [uri, name] = key.split('#');
    const prefix = uri === FN ? '' : `${uri.slice(uri.lastIndexOf('/') + 1)}:`;
    return { name: prefix + name, min: d.min, max: d.max };
  });

const bool = (b: boolean): Item[] => [b];
const str = (s: string): Item[] => [s];

const here = (args: Item[][], c: Ctx, i = 0): Item[] => {
  if (args.length > i) return args[i];
  return c.item === undefined ? err('XPDY0002', 'There is no context item for this function.') : [c.item];
};
const node = (items: Item[]): XNode | undefined => {
  if (items.length === 0) return undefined;
  return isNode(items[0]) ? items[0] : err('XPTY0004', 'A node was expected.');
};
const number = (items: Item[], c: Ctx): number => {
  if (c.compat) return toNumber(items.length ? atomize([items[0]])[0] : undefined);
  const a = one(items);
  return a === undefined ? Number.NaN : toNumber(a);
};
const whole = (items: Item[], c: Ctx): number => Math.round(number(items, c));
const zoneNow = (c: Ctx) => -c.now.getTimezoneOffset();

/* ------------------------------------------------------------------- nodes -- */

def('last', 0, 0, (_a, c) => [c.compat ? c.size : int(c.size)]);
def('position', 0, 0, (_a, c) => [c.compat ? c.pos : int(c.pos)]);
def('count', 1, 1, ([v], c) => [c.compat ? v.length : int(v.length)]);
def('name', 0, 1, (a, c) => {
  const n = node(here(a, c));
  return str(n && (isElement(n) || isAttr(n) || n.nodeType === 7) ? n.nodeName : '');
});
def('local-name', 0, 1, (a, c) => {
  const n = node(here(a, c));
  return str(n && (isElement(n) || isAttr(n)) ? (n.localName ?? '') : n?.nodeType === 7 ? n.nodeName : '');
});
def('namespace-uri', 0, 1, (a, c) => {
  const n = node(here(a, c));
  const uri = n && (isElement(n) || isAttr(n)) ? (n.namespaceURI ?? '') : '';
  return [c.compat ? uri : new Atom('anyURI', uri)];
});
def('node-name', 0, 1, (a, c) => {
  const n = node(here(a, c));
  if (!n || !(isElement(n) || isAttr(n))) return [];
  return [new Atom('QName', { prefix: n.prefix ?? '', local: n.localName, uri: n.namespaceURI ?? '' } satisfies NameValue)];
});
def('root', 0, 1, (a, c) => {
  const n = node(here(a, c));
  return n ? [rootOf(n)] : [];
});
/** /Q{}library[1]/Q{}book[2]/@id, as path() writes it. */
function fullPath(n: XNode): string {
  const parent = parentOf(n);
  if (!parent) return isElement(n) ? 'Q{http://www.w3.org/2005/xpath-functions}root()' : '/';
  const above = fullPath(parent);
  const before = above === '/' ? '' : above;
  if (isAttr(n)) return `${before}/@${n.namespaceURI ? `Q{${n.namespaceURI}}` : ''}${n.localName}`;
  const nth = (same: (c: XNode) => boolean) => parent.childNodes.filter(same).indexOf(n as never) + 1;
  if (isElement(n)) return `${before}/Q{${n.namespaceURI ?? ''}}${n.localName}[${nth((c) => isElement(c) && c.localName === n.localName && c.namespaceURI === n.namespaceURI)}]`;
  const kind = isTextNode(n) ? 'text()' : n.nodeType === 8 ? 'comment()' : `processing-instruction(${n.nodeName})`;
  return `${before}/${kind}[${nth((c) => (isTextNode(n) ? isTextNode(c) : c.nodeType === n.nodeType && c.nodeName === n.nodeName))}]`;
}
def('path', 0, 1, (a, c) => {
  const n = node(here(a, c));
  return n ? str(fullPath(n)) : [];
});
def('has-children', 0, 1, (a, c) => bool((node(here(a, c))?.childNodes.length ?? 0) > 0));
def('nilled', 0, 1, () => bool(false));
def('base-uri document-uri', 0, 1, () => []);
def('innermost', 1, 1, ([v]) => {
  const nodes = v.filter(isNode);
  const above = new Set<XNode>();
  for (const n of nodes) for (let p = parentOf(n); p; p = parentOf(p)) above.add(p);
  return inOrder(nodes.filter((n) => !above.has(n)));
});
def('outermost', 1, 1, ([v]) => {
  const nodes = new Set(v.filter(isNode));
  return inOrder(
    [...nodes].filter((n) => {
      for (let p = parentOf(n); p; p = parentOf(p)) if (nodes.has(p)) return false;
      return true;
    }),
  );
});
def('generate-id', 0, 1, (a, c) => {
  const n = node(here(a, c));
  return str(n ? `d${order(n).toString(36)}` : '');
});
def('id', 1, 2, (a, c) => {
  const root = rootOf(node(here(a, c, 1)) ?? err('XPDY0002', 'There is no document to look in.'));
  const want = new Set(atomize(a[0]).flatMap((v) => atomText(v).split(/\s+/)));
  const out: XNode[] = [];
  const walk = (n: XNode) => {
    if (isElement(n)) {
      const id = n.getAttributeNS(XML_NS, 'id') ?? n.getAttribute('id');
      if (id && want.delete(id)) out.push(n);
    }
    n.childNodes.forEach(walk);
  };
  walk(root);
  return out;
});
def('lang', 1, 2, (a, c) => {
  const want = text1(a[0], c).toLowerCase();
  for (let n: XNode | null | undefined = node(here(a, c, 1)); n; n = parentOf(n)) {
    const lang = isElement(n) ? n.getAttributeNS(XML_NS, 'lang')?.toLowerCase() : null;
    if (lang) return bool(lang === want || lang.startsWith(`${want}-`));
  }
  return bool(false);
});
def('data', 0, 1, (a, c) => atomize(here(a, c)));

/* ----------------------------------------------------------------- strings -- */

def('string', 0, 1, (a, c) => {
  const v = here(a, c);
  if (!c.compat && v.length > 1) err('XPTY0004', 'string() takes one value.');
  return str(v.length ? itemText(v[0], c.compat) : '');
});
def('concat', 2, 99, (a, c) => str(a.map((v) => text1(v, c)).join('')));
def('string-join', 1, 2, ([v, sep], c) =>
  str(
    atomize(v)
      .map((x) => atomText(x))
      .join(sep ? text1(sep, c) : ''),
  ),
);
def('string-length', 0, 1, (a, c) => {
  const n = [...text1(a.length ? a[0] : [itemText(here(a, c)[0], c.compat)], c)].length;
  return [c.compat ? n : int(n)];
});
def('normalize-space', 0, 1, (a, c) =>
  str(
    text1(a.length ? a[0] : [itemText(here(a, c)[0], c.compat)], c)
      .replace(/[ \t\r\n]+/g, ' ')
      .replace(/^ | $/g, ''),
  ),
);
def('normalize-unicode', 1, 2, ([v, form], c) => {
  const f = form ? text1(form, c).trim().toUpperCase() : 'NFC';
  return str(f === '' ? text1(v, c) : text1(v, c).normalize(f));
});
def('upper-case', 1, 1, ([v], c) => str(text1(v, c).toUpperCase()));
def('lower-case', 1, 1, ([v], c) => str(text1(v, c).toLowerCase()));
def('contains', 2, 3, ([v, w], c) => bool(text1(v, c).includes(text1(w, c))));
def('starts-with', 2, 3, ([v, w], c) => bool(text1(v, c).startsWith(text1(w, c))));
def('ends-with', 2, 3, ([v, w], c) => bool(text1(v, c).endsWith(text1(w, c))));
def('contains-token', 2, 3, ([v, w], c) => {
  const want = text1(w, c).trim();
  return bool(want !== '' && atomize(v).some((x) => atomText(x).split(/\s+/).includes(want)));
});
def('substring-before', 2, 3, ([v, w], c) => {
  const text = text1(v, c);
  const i = text.indexOf(text1(w, c));
  return str(i < 0 ? '' : text.slice(0, i));
});
def('substring-after', 2, 3, ([v, w], c) => {
  const text = text1(v, c);
  const find = text1(w, c);
  const i = text.indexOf(find);
  return str(i < 0 ? '' : text.slice(i + find.length));
});
def('substring', 2, 3, ([v, from, length], c) => {
  const chars = [...text1(v, c)];
  const round = (n: number) => (Number.isFinite(n) ? Math.floor(n + 0.5) : n);
  const start = round(number(from, c));
  const end = length ? start + round(number(length, c)) : Number.POSITIVE_INFINITY;
  return str(chars.filter((_, i) => i + 1 >= start && i + 1 < end).join(''));
});
def('translate', 3, 3, ([v, from, to], c) => {
  const a = [...text1(from, c)];
  const b = [...text1(to, c)];
  const map = new Map<string, string>();
  a.forEach((ch, i) => {
    if (!map.has(ch)) map.set(ch, b[i] ?? '');
  });
  return str([...text1(v, c)].map((ch) => map.get(ch) ?? ch).join(''));
});
def('codepoints-to-string', 1, 1, ([v]) => str(String.fromCodePoint(...atomize(v).map((x) => toNumber(x)))));
def('string-to-codepoints', 1, 1, ([v], c) => [...text1(v, c)].map((ch) => int(ch.codePointAt(0) ?? 0)));
def('compare', 2, 3, ([a, b], c) => (a.length && b.length ? [int(Math.sign(compare(text1(a, c), text1(b, c))))] : []));
def('codepoint-equal', 2, 2, ([a, b], c) => (a.length && b.length ? bool(text1(a, c) === text1(b, c)) : []));
def('encode-for-uri', 1, 1, ([v], c) => str(encodeURIComponent(text1(v, c)).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)));
def('iri-to-uri escape-html-uri', 1, 1, ([v], c) => str(text1(v, c).replace(/[^\x21-\x7e]/gu, (ch) => encodeURIComponent(ch))));
def('resolve-uri', 1, 2, ([v, base], c) => {
  if (!v.length) return [];
  try {
    return [new Atom('anyURI', new URL(text1(v, c), base ? text1(base, c) : undefined).href)];
  } catch {
    return [new Atom('anyURI', text1(v, c))];
  }
});

/** XPath's regular expressions as JavaScript's: \i \c, character classes with subtraction, x and q flags. */
export function toRegExp(pattern: string, flags: string, extra = ''): RegExp {
  let source = pattern;
  let f = `u${extra}`;
  for (const flag of flags) {
    if (flag === 'i' || flag === 'm' || flag === 's') f += flag;
    else if (flag !== 'x' && flag !== 'q') err('FORX0001', `"${flag}" is not a flag of regular expressions.`);
  }
  if (flags.includes('q')) source = source.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  else {
    if (flags.includes('x')) source = source.replace(/\s+/g, '');
    source = source
      .replace(/\\([icIC])/g, (_, k: string) => (k === 'i' ? '[\\p{L}_:]' : k === 'I' ? '[^\\p{L}_:]' : k === 'c' ? '[\\p{L}\\p{N}\\p{M}.\\-_:·]' : '[^\\p{L}\\p{N}\\p{M}.\\-_:·]'))
      .replace(/\\p\{Is(\w+)\}/g, (_, block: string) => blockClass(block))
      .replace(/\\-/g, '\\x2d')
      .replace(/\\d/g, '\\p{Nd}');
    // [a-z-[aeiou]]: subtraction, as a negative look-ahead.
    source = source.replace(/\[((?:\\.|[^\]\\[])*)-\[((?:\\.|[^\]\\])*)\]\]/g, '(?:(?![$2])[$1])');
  }
  try {
    return new RegExp(source, f);
  } catch (error) {
    return err('FORX0002', `"${pattern}" is not a valid pattern: ${error instanceof Error ? error.message.replace(/^.*?: /, '') : ''}`);
  }
}
function blockClass(block: string): string {
  const scripts: Record<string, string> = {
    Devanagari: 'Devanagari',
    Kannada: 'Kannada',
    Tamil: 'Tamil',
    Telugu: 'Telugu',
    Malayalam: 'Malayalam',
    Bengali: 'Bengali',
    Gujarati: 'Gujarati',
    Greek: 'Greek',
    Cyrillic: 'Cyrillic',
    Arabic: 'Arabic',
    Hebrew: 'Hebrew',
  };
  if (block === 'BasicLatin') return '\\u0000-\\u007f';
  if (block === 'Latin-1Supplement') return '\\u0080-\\u00ff';
  return scripts[block] ? `\\p{Script=${scripts[block]}}` : err('FORX0002', `There is no block "${block}".`);
}
def('matches', 2, 3, ([v, p, f], c) => bool(toRegExp(text1(p, c), f ? text1(f, c) : '').test(text1(v, c))));
def('replace', 3, 4, ([v, p, r, f], c) => {
  const flags = f ? text1(f, c) : '';
  const pattern = toRegExp(text1(p, c), flags, 'g');
  if (new RegExp(pattern.source, pattern.flags.replace('g', '')).test('')) err('FORX0003', 'The pattern matches nothing at all, so it cannot be replaced.');
  const raw = text1(r, c);
  if (flags.includes('q')) return str(text1(v, c).replace(pattern, () => raw));
  if (/(^|[^\\])(\\\\)*\\([^\\$]|$)/.test(raw)) err('FORX0004', 'In the replacement, "\\" can only come before "\\" or "$".');
  const groups = new RegExp(`${pattern.source}|`, 'u').exec('')?.length ?? 1;
  return str(
    text1(v, c).replace(pattern, (...m) =>
      raw.replace(/\\([\\$])|\$(\d+)/g, (_, escaped: string | undefined, digits: string | undefined) => {
        if (escaped) return escaped;
        // $12 is group 12 if there is one, else group 1 followed by "2".
        let n = digits ?? '0';
        let rest = '';
        while (n.length > 1 && Number(n) >= groups) {
          rest = n.slice(-1) + rest;
          n = n.slice(0, -1);
        }
        return `${Number(n) < groups ? (m[Number(n)] ?? '') : ''}${rest}`;
      }),
    ),
  );
});
def('tokenize', 1, 3, ([v, p, f], c) => {
  const text = text1(v, c);
  if (!p) return text.trim() === '' ? [] : text.trim().split(/\s+/);
  if (text === '') return [];
  const pattern = toRegExp(text1(p, c), f ? text1(f, c) : '', 'g');
  const out: Item[] = [];
  let from = 0;
  for (const m of text.matchAll(pattern)) {
    if (m[0] === '') err('FORX0003', 'The pattern matches nothing at all, so it cannot split.');
    out.push(text.slice(from, m.index));
    from = (m.index ?? 0) + m[0].length;
  }
  out.push(text.slice(from));
  return out;
});

/* ----------------------------------------------------------------- numbers -- */

def('number', 0, 1, (a, c) => [number(a.length ? a[0] : atomize(here(a, c)), c)]);
const keepType = (a: Atomic, n: number): Atomic => (a instanceof Atom && a.type === 'integer' ? int(n) : a instanceof Atom && a.type === 'decimal' ? dec(n) : n);
const rounding =
  (f: (n: number) => number): Impl =>
  ([v], c) => {
    if (c.compat) return [f(number(v, c))];
    const a = one(v);
    if (a === undefined) return [];
    const n = isNumeric(a) ? a : (castTo(a, 'double') as number);
    return [keepType(n, f(value(n)))];
  };
def('abs', 1, 1, rounding(Math.abs));
def('ceiling', 1, 1, rounding(Math.ceil));
def('floor', 1, 1, rounding(Math.floor));
/** Rounds the decimal digits as written, so 1.005 to two places is 1.01 and not the binary 1.00. */
const roundAt = (n: number, places: number, even: boolean): number => {
  if (!Number.isFinite(n) || n === 0) return n;
  const shifted = Number(`${n}e${places}`.replace(/e([+-]?\d+)e([+-]?\d+)$/, (_, a: string, b: string) => `e${Number(a) + Number(b)}`));
  let r = Math.floor(shifted + 0.5);
  if (even && Math.abs(shifted % 1) === 0.5 && r % 2 !== 0) r -= 1;
  return Number(`${r}e${-places}`);
};
const round =
  (even: boolean): Impl =>
  ([v, p], c) => {
    const places = p ? whole(p, c) : 0;
    if (c.compat) return [roundAt(number(v, c), places, even)];
    const a = one(v);
    if (a === undefined) return [];
    const n = isNumeric(a) ? a : (castTo(a, 'double') as number);
    return [keepType(n, roundAt(value(n), places, even))];
  };
def('round', 1, 2, round(false));
def('round-half-to-even', 1, 2, round(true));

const numeric = (a: Atomic): Atomic => (a instanceof Atom && a.type === 'untyped' ? (castTo(a, 'double') as number) : a);
def('sum', 1, 2, ([v, zero], c) => {
  const all = atomize(v);
  if (c.compat) return [all.reduce<number>((t, a) => t + toNumber(a), 0)];
  if (!all.length) return zero ?? [int(0)];
  return [all.map(numeric).reduce((t, a) => arithmetic('+', t, a))];
});
def('avg', 1, 1, ([v]) => {
  const all = atomize(v).map(numeric);
  return all.length
    ? [
        arithmetic(
          'div',
          all.reduce((t, a) => arithmetic('+', t, a)),
          int(all.length),
        ),
      ]
    : [];
});
const extreme =
  (sign: number): Impl =>
  ([v], c) => {
    const all = atomize(v).map(numeric);
    if (!all.length) return [];
    if (all.some((a) => typeof a === 'number' && Number.isNaN(a))) return [Number.NaN];
    return [all.reduce((best, a) => (sign * compare(a, best, zoneNow(c)) > 0 ? a : best))];
  };
def('max', 1, 2, extreme(1));
def('min', 1, 2, extreme(-1));
def('format-number', 2, 3, ([v, p], c) => str(formatNumber(number(v, c), text1(p, c))));
def('format-integer', 2, 3, ([v, p], c) => str(v.length ? formatInteger(whole(v, c), text1(p, c)) : ''));

const math = (name: string, f: (n: number) => number) => def(name, 1, 1, ([v], c) => (v.length ? [f(number(v, c))] : []), `${FN}/math`);
for (const name of ['sqrt', 'exp', 'log', 'log10', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan'] as const) math(name, Math[name]);
math('exp10', (n) => 10 ** n);
def('pi', 0, 0, () => [Math.PI], `${FN}/math`);
def('pow', 2, 2, ([a, b], c) => (a.length ? [number(a, c) ** number(b, c)] : []), `${FN}/math`);
def('atan2', 2, 2, ([a, b], c) => [Math.atan2(number(a, c), number(b, c))], `${FN}/math`);

/* ----------------------------------------------------------------- truth ---- */

def('true', 0, 0, () => bool(true));
def('false', 0, 0, () => bool(false));
def('not', 1, 1, ([v]) => bool(!truth(v)));
def('boolean', 1, 1, ([v]) => bool(truth(v)));

/* ---------------------------------------------------------------- sequences -- */

def('empty', 1, 1, ([v]) => bool(v.length === 0));
def('exists', 1, 1, ([v]) => bool(v.length > 0));
def('head', 1, 1, ([v]) => v.slice(0, 1));
def('tail', 1, 1, ([v]) => v.slice(1));
def('reverse', 1, 1, ([v]) => [...v].reverse());
def('unordered', 1, 1, ([v]) => v);
def('insert-before', 3, 3, ([v, at, more], c) => {
  const i = Math.max(0, Math.min(v.length, whole(at, c) - 1));
  return [...v.slice(0, i), ...more, ...v.slice(i)];
});
def('remove', 2, 2, ([v, at], c) => v.filter((_, i) => i + 1 !== whole(at, c)));
def('subsequence', 2, 3, ([v, from, length], c) => {
  const start = Math.round(number(from, c));
  const end = length ? start + Math.round(number(length, c)) : Number.POSITIVE_INFINITY;
  return v.filter((_, i) => i + 1 >= start && i + 1 < end);
});
def('zero-or-one', 1, 1, ([v]) => (v.length > 1 ? err('FORG0003', 'There is more than one item.') : v));
def('one-or-more', 1, 1, ([v]) => (v.length < 1 ? err('FORG0004', 'There is nothing here.') : v));
def('exactly-one', 1, 1, ([v]) => (v.length !== 1 ? err('FORG0005', `Exactly one item was expected, not ${v.length}.`) : v));
const sameValue = (a: Atomic, b: Atomic, c: Ctx): boolean => {
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) return true;
  try {
    return compare(a, b, zoneNow(c)) === 0;
  } catch {
    return false;
  }
};
def('distinct-values', 1, 2, ([v]) => {
  const seen = new Set<string>();
  return atomize(v).filter((a) => {
    const key = XMap.keyOf(a);
    return seen.has(key) ? false : seen.add(key);
  });
});
def('index-of', 2, 3, ([v, w], c) => {
  const want = one(w) ?? err('XPTY0004', 'There is nothing to look for.');
  return atomize(v).flatMap((a, i) => (sameValue(a, want, c) ? [int(i + 1)] : []));
});

export function deepEqual(a: readonly Item[], b: readonly Item[], c: Ctx): boolean {
  return a.length === b.length && a.every((x, i) => sameItem(x, b[i], c));
}
function sameItem(a: Item, b: Item, c: Ctx): boolean {
  if (isNode(a) && isNode(b)) return sameNode(a, b);
  if (isAtomic(a) && isAtomic(b)) return sameValue(a, b, c);
  if (a instanceof XArray && b instanceof XArray) return a.members.length === b.members.length && a.members.every((m, i) => deepEqual(m, b.members[i], c));
  if (a instanceof XMap && b instanceof XMap) return a.entries.size === b.entries.size && [...a.entries].every(([k, e]) => b.entries.has(k) && deepEqual(e.value, b.entries.get(k)?.value ?? [], c));
  return false;
}
function sameNode(a: XNode, b: XNode): boolean {
  if (isDocument(a) && isDocument(b)) return sameKids(a, b);
  if (a.nodeType !== b.nodeType) return false;
  if (isElement(a) && isElement(b)) {
    if (a.localName !== b.localName || a.namespaceURI !== b.namespaceURI) return false;
    const p = attrs(a);
    const q = attrs(b);
    return p.size === q.size && [...p].every(([k, v]) => q.get(k) === v) && sameKids(a, b);
  }
  if (isAttr(a) && isAttr(b)) return a.localName === b.localName && a.namespaceURI === b.namespaceURI && a.value === b.value;
  return itemText(a) === itemText(b) && a.nodeName === b.nodeName;
}
const attrs = (e: XElement) => new Map(e.attributes.filter((a) => a.prefix !== 'xmlns' && a.name !== 'xmlns').map((a) => [`{${a.namespaceURI ?? ''}}${a.localName}`, a.value]));
const sameKids = (a: XNode, b: XNode) => {
  const p = a.childNodes.filter((n) => n.nodeType !== 8 && n.nodeType !== 7);
  const q = b.childNodes.filter((n) => n.nodeType !== 8 && n.nodeType !== 7);
  return p.length === q.length && p.every((n, i) => sameNode(n, q[i]));
};
def('deep-equal', 2, 3, ([a, b], c) => bool(deepEqual(a, b, c)));

/* --------------------------------------------------------- functions as values -- */

def('for-each', 2, 2, ([v, f], c) => v.flatMap((x) => callable(f).call([[x]], c)));
def('filter', 2, 2, ([v, f], c) => v.filter((x) => truth(callable(f).call([[x]], c))));
def('fold-left', 3, 3, ([v, zero, f], c) => v.reduce<Item[]>((t, x) => callable(f).call([t, [x]], c), zero));
def('fold-right', 3, 3, ([v, zero, f], c) => v.reduceRight<Item[]>((t, x) => callable(f).call([[x], t], c), zero));
def('for-each-pair', 3, 3, ([a, b, f], c) => a.slice(0, b.length).flatMap((x, i) => callable(f).call([[x], [b[i]]], c)));
def('apply', 2, 2, ([f, args], c) => callable(f).call((args[0] as XArray).members, c));
def('function-name', 1, 1, ([f]) => (callable(f).name ? [new Atom('QName', { prefix: '', local: callable(f).name, uri: FN })] : []));
def('function-arity', 1, 1, ([f]) => [int(callable(f).arity)]);
def('function-lookup', 2, 2, ([n, arity], c, env) => {
  const q = (one(n) as Atom).value as NameValue;
  const k = whole(arity, c);
  const impl = env.functions(q.uri || FN, q.local, k);
  return impl ? [new Fn(q.local, k, (args, now) => impl(args, now, env))] : [];
});
export function sortItems(v: Item[], key: (x: Item) => Atomic[], c: Ctx): Item[] {
  const rank = (a: Atomic | undefined) => (a === undefined ? 0 : typeof a === 'number' && Number.isNaN(a) ? 1 : 2);
  const keyed = v.map((x) => [key(x), x] as const);
  keyed.sort(([a], [b]) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const p = rank(a[i]) - rank(b[i]);
      if (p) return p;
      if (rank(a[i]) < 2) continue;
      const d = compare(a[i], b[i], zoneNow(c));
      if (d) return d;
    }
    return 0;
  });
  return keyed.map((k) => k[1]);
}
def('sort', 1, 3, ([v, , f], c) => sortItems(v, (x) => atomize(f ? callable(f).call([[x]], c) : [x]).map((a) => (a instanceof Atom && a.type === 'untyped' ? a.value : a)), c));

/* ------------------------------------------------------------------- dates -- */

const nowMoment = (c: Ctx): Moment => momentAt(c.now.getTime() / 1000, zoneNow(c));
def('current-dateTime', 0, 0, (_a, c) => [new Atom('dateTime', nowMoment(c))]);
def('current-date', 0, 0, (_a, c) => [new Atom('date', { ...nowMoment(c), hour: 0, minute: 0, second: 0 })]);
def('current-time', 0, 0, (_a, c) => [new Atom('time', { ...nowMoment(c), year: 1972, month: 1, day: 1 })]);
def('implicit-timezone', 0, 0, (_a, c) => [new Atom('dayTimeDuration', { months: 0, seconds: zoneNow(c) * 60 })]);
def('dateTime', 2, 2, ([d, t]) => {
  if (!d.length || !t.length) return [];
  const a = (castTo(one(d) as Atomic, 'date') as Atom).value as Moment;
  const b = (castTo(one(t) as Atomic, 'time') as Atom).value as Moment;
  return [new Atom('dateTime', { ...a, hour: b.hour, minute: b.minute, second: b.second, zone: a.zone ?? b.zone })];
});
const field = (names: string, type: 'date' | 'time' | 'dateTime', get: (m: Moment) => Item[]) =>
  def(names, 1, 1, ([v]) => {
    const a = one(v);
    return a === undefined ? [] : get((castTo(a, type) as Atom).value);
  });
for (const type of ['date', 'dateTime'] as const) {
  field(`year-from-${type}`, type, (m) => [int(m.year)]);
  field(`month-from-${type}`, type, (m) => [int(m.month)]);
  field(`day-from-${type}`, type, (m) => [int(m.day)]);
}
for (const type of ['time', 'dateTime'] as const) {
  field(`hours-from-${type}`, type, (m) => [int(m.hour)]);
  field(`minutes-from-${type}`, type, (m) => [int(m.minute)]);
  field(`seconds-from-${type}`, type, (m) => [dec(m.second)]);
}
for (const type of ['date', 'time', 'dateTime'] as const) {
  field(`timezone-from-${type}`, type, (m) => (m.zone === null ? [] : [new Atom('dayTimeDuration', { months: 0, seconds: m.zone * 60 })]));
  def(`adjust-${type}-to-timezone`, 1, 2, ([v, z], c) => {
    const a = one(v);
    if (a === undefined) return [];
    const m = (castTo(a, type) as Atom).value as Moment;
    const zone = z ? (z.length ? ((one(z) as Atom).value as Span).seconds / 60 : null) : zoneNow(c);
    if (zone === null || m.zone === null) return [new Atom(type, { ...m, zone })];
    const moved = momentAt(secondsOf(m), zone);
    return [castTo(new Atom('dateTime', type === 'time' ? { ...moved, year: 1972, month: 1, day: 1 } : moved), type)];
  });
}
const spanPart = (names: string, get: (s: Span) => Atomic) =>
  def(names, 1, 1, ([v]) => {
    const a = one(v);
    return a === undefined ? [] : [get((castTo(a, 'duration') as Atom).value)];
  });
spanPart('years-from-duration', (s) => int(Math.trunc(s.months / 12)));
spanPart('months-from-duration', (s) => int(s.months % 12));
spanPart('days-from-duration', (s) => int(Math.trunc(s.seconds / 86400)));
spanPart('hours-from-duration', (s) => int(Math.trunc((s.seconds % 86400) / 3600)));
spanPart('minutes-from-duration', (s) => int(Math.trunc((s.seconds % 3600) / 60)));
spanPart('seconds-from-duration', (s) => dec(Math.round((s.seconds % 60) * 1e6) / 1e6));
for (const [name, type, has] of [
  ['format-date', 'date', 'date'],
  ['format-time', 'time', 'time'],
  ['format-dateTime', 'dateTime', 'both'],
] as const) {
  def(name, 2, 5, ([v, p, lang], c) => {
    const a = one(v);
    return a === undefined ? [] : str(formatMoment((castTo(a, type) as Atom).value, text1(p, c), has, lang?.length ? text1(lang, c) : 'en'));
  });
}

/* ------------------------------------------------------------------- names -- */

def('QName', 2, 2, ([uri, name], c) => {
  const [prefix, local] = text1(name, c).includes(':') ? text1(name, c).split(':') : ['', text1(name, c)];
  return [new Atom('QName', { prefix, local, uri: text1(uri, c) } satisfies NameValue)];
});
def('resolve-QName', 2, 2, ([name, el], c) => {
  if (!name.length) return [];
  const scope = scopeOf(node(el) ?? err('XPTY0004', 'An element was expected.'));
  return [castTo(text1(name, c), 'QName', (p) => scope.get(p))];
});
const nameField = (names: string, get: (q: NameValue) => Item[]) => def(names, 1, 1, ([v]) => (v.length ? get((one(v) as Atom).value) : []));
nameField('prefix-from-QName', (q) => (q.prefix ? [q.prefix] : []));
nameField('local-name-from-QName', (q) => [q.local]);
nameField('namespace-uri-from-QName', (q) => [new Atom('anyURI', q.uri)]);
def('namespace-uri-for-prefix', 2, 2, ([p, el], c) => {
  const uri = scopeOf(node(el) ?? err('XPTY0004', 'An element was expected.')).get(text1(p, c));
  return uri ? [new Atom('anyURI', uri)] : [];
});
def('in-scope-prefixes', 1, 1, ([el]) => [...scopeOf(node(el) ?? err('XPTY0004', 'An element was expected.')).keys()]);

/* -------------------------------------------------------- documents and JSON -- */

const load = (c: Ctx, href: string, as: 'xml' | 'text' | 'json') => (c.load ? c.load(href, as) : err('FODC0002', `"${href}" cannot be read here.`));
def('doc', 1, 1, ([v], c) => (v.length ? [load(c, text1(v, c), 'xml').doc as XNode] : []));
const reads =
  (as: 'xml' | 'text'): Impl =>
  ([v], c) => {
    if (!v.length) return bool(false);
    try {
      load(c, text1(v, c), as);
      return bool(true);
    } catch {
      return bool(false);
    }
  };
def('doc-available', 1, 1, reads('xml'));
def('unparsed-text-available', 1, 2, reads('text'));
def('unparsed-text', 1, 2, ([v], c) => (v.length ? str((load(c, text1(v, c), 'text').text ?? '').replace(/\r\n?/g, '\n')) : []));
def('unparsed-text-lines', 1, 2, ([v], c) => (v.length ? (load(c, text1(v, c), 'text').text ?? '').replace(/\r?\n$/, '').split(/\r\n?|\n/) : []));
def('parse-xml', 1, 1, ([v], c) => (v.length ? [readXml(text1(v, c)).doc] : []));
def('parse-xml-fragment', 1, 1, ([v], c) => {
  if (!v.length) return [];
  const { doc } = readXml(`<x>${text1(v, c)}</x>`);
  const root = doc.documentElement as XElement;
  const fragment = doc.createDocumentFragment();
  for (const k of [...root.childNodes]) fragment.appendChild(k);
  return [fragment];
});
def('serialize', 1, 2, ([v], c) => str(v.map((i) => (isNode(i) ? serializeXml(i) : i instanceof XMap || i instanceof XArray ? JSON.stringify(toJs([i])) : itemText(i, c.compat))).join('')));

/** JSON as XPath 3.1 has it: objects are maps, arrays are arrays, null is nothing. */
export function fromJs(v: unknown): Item[] {
  if (v === null || v === undefined) return [];
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return [v];
  if (Array.isArray(v)) return [new XArray(v.map(fromJs))];
  const map = new XMap();
  for (const [k, x] of Object.entries(v)) map.entries.set(XMap.keyOf(k), { key: k, value: fromJs(x) });
  return [map];
}
export function toJs(items: readonly Item[]): unknown {
  if (items.length === 0) return null;
  if (items.length > 1) return items.map((i) => toJs([i]));
  const i = items[0];
  if (i instanceof XMap) return Object.fromEntries([...i.entries.values()].map((e) => [atomText(e.key), toJs(e.value)]));
  if (i instanceof XArray) return i.members.map(toJs);
  if (isNode(i)) return serializeXml(i);
  if (i instanceof Fn) return `function ${i.name}#${i.arity}`;
  if (typeof i === 'object') return i.type === 'integer' || i.type === 'decimal' ? i.value : atomText(i);
  return i;
}
const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (error) {
    return err('FOJS0001', `This is not JSON: ${error instanceof Error ? error.message : ''}`);
  }
};
def('parse-json', 1, 2, ([v], c) => (v.length ? fromJs(json(text1(v, c))) : []));
def('json-doc', 1, 2, ([v], c) => (v.length ? fromJs(json(load(c, text1(v, c), 'text').text ?? '')) : []));
def('json-to-xml', 1, 2, ([v], c) => {
  if (!v.length) return [];
  const { doc } = readXml('<x/>');
  doc.removeChild(doc.documentElement as XElement);
  const make = (x: unknown, key?: string): XElement => {
    const el = doc.createElementNS(FN, x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x === 'object' ? 'map' : typeof x);
    if (key !== undefined) el.setAttribute('key', key);
    if (Array.isArray(x)) for (const m of x) el.appendChild(make(m));
    else if (x && typeof x === 'object') for (const [k, m] of Object.entries(x)) el.appendChild(make(m, k));
    else if (x !== null) el.appendChild(doc.createTextNode(String(x)));
    return el;
  };
  doc.appendChild(make(json(text1(v, c))));
  return [doc];
});
def('xml-to-json', 1, 2, ([v]) => {
  const start = node(v);
  if (!start) return [];
  const read = (el: XElement): string => {
    const list = el.childNodes.filter(isElement);
    switch (el.localName) {
      case 'map':
        return `{${list.map((k) => `${JSON.stringify(k.getAttribute('key') ?? '')}:${read(k)}`).join(',')}}`;
      case 'array':
        return `[${list.map(read).join(',')}]`;
      case 'number':
        return String(Number(itemText(el)));
      case 'boolean':
        return String(['true', '1'].includes(itemText(el).trim()));
      case 'null':
        return 'null';
      default:
        return JSON.stringify(itemText(el));
    }
  };
  const el = isElement(start) ? start : start.childNodes.find((n) => n.nodeType === ELEMENT);
  return el ? str(read(el as XElement)) : [];
});
def('analyze-string', 2, 3, ([v, p, f], c) => {
  const { doc } = readXml('<x/>');
  const root = doc.createElementNS(FN, 'analyze-string-result');
  const text = text1(v, c);
  let from = 0;
  const add = (name: string, t: string, m?: RegExpMatchArray) => {
    const el = doc.createElementNS(FN, name);
    if (m && m.length > 1) {
      let at = 0;
      m.slice(1).forEach((g, i) => {
        const start = g === undefined ? -1 : t.indexOf(g, at);
        if (g === undefined || start < 0) return;
        if (start > at) el.appendChild(doc.createTextNode(t.slice(at, start)));
        const group = doc.createElementNS(FN, 'group');
        group.setAttribute('nr', String(i + 1));
        group.appendChild(doc.createTextNode(g));
        el.appendChild(group);
        at = start + g.length;
      });
      if (at < t.length) el.appendChild(doc.createTextNode(t.slice(at)));
    } else el.appendChild(doc.createTextNode(t));
    root.appendChild(el);
  };
  for (const m of text.matchAll(toRegExp(text1(p, c), f ? text1(f, c) : '', 'g'))) {
    if (m.index > from) add('non-match', text.slice(from, m.index));
    add('match', m[0], m);
    from = m.index + m[0].length;
  }
  if (from < text.length) add('non-match', text.slice(from));
  return [root];
});
def('error', 0, 3, ([code, message], c) => err(code?.length ? atomText(one(code) as Atomic).replace(/^.*:/, '') : 'FOER0000', message?.length ? text1(message, c) : 'error() was called.'));
def('trace', 1, 2, ([v, label], c) => {
  c.host?.trace?.(label ? text1(label, c) : '', v);
  return v;
});
def('default-collation', 0, 0, () => str(`${FN}/collation/codepoint`));
def('environment-variable', 1, 1, () => []);
def('available-environment-variables', 0, 0, () => []);
def('random-number-generator', 0, 1, () => fromJs({ number: Math.random() }));

/* ----------------------------------------------------------- maps and arrays -- */

const MAP = `${FN}/map`;
const asMap = (v: Item[]): XMap => (v[0] instanceof XMap ? v[0] : err('XPTY0004', 'A map was expected.'));
def(
  'merge',
  1,
  2,
  ([v, options], c) => {
    const out = new XMap();
    const how = options?.length ? text1(asMap(options).get('duplicates') ?? [], c) : 'use-first';
    for (const m of v)
      for (const [k, e] of asMap([m]).entries) {
        const old = out.entries.get(k);
        if (!old || how === 'use-last') out.entries.set(k, e);
        else if (how === 'combine') out.entries.set(k, { key: e.key, value: [...old.value, ...e.value] });
      }
    return [out];
  },
  MAP,
);
def('size', 1, 1, ([m]) => [int(asMap(m).entries.size)], MAP);
def('keys', 1, 1, ([m]) => [...asMap(m).entries.values()].map((e) => e.key), MAP);
def('contains', 2, 2, ([m, k]) => bool(asMap(m).entries.has(XMap.keyOf(one(k) as Atomic))), MAP);
def('get', 2, 2, ([m, k]) => asMap(m).get(one(k) as Atomic) ?? [], MAP);
def('put', 3, 3, ([m, k, v]) => [asMap(m).with(one(k) as Atomic, v)], MAP);
def('entry', 2, 2, ([k, v]) => [new XMap().with(one(k) as Atomic, v)], MAP);
def(
  'remove',
  2,
  2,
  ([m, k]) => {
    const out = new XMap();
    const gone = new Set(atomize(k).map(XMap.keyOf));
    for (const [id, e] of asMap(m).entries) if (!gone.has(id)) out.entries.set(id, e);
    return [out];
  },
  MAP,
);
def('for-each', 2, 2, ([m, f], c) => [...asMap(m).entries.values()].flatMap((e) => callable(f).call([[e.key], e.value], c)), MAP);

const ARRAY = `${FN}/array`;
const asArray = (v: Item[]): XArray => (v[0] instanceof XArray ? v[0] : err('XPTY0004', 'An array was expected.'));
const index = (a: XArray, i: Item[], c: Ctx, extra = 0): number => {
  const n = whole(i, c);
  return n >= 1 && n <= a.members.length + extra ? n - 1 : err('FOAY0001', `The array has ${a.members.length} members; there is no member ${n}.`);
};
const arr = (members: Item[][]): Item[] => [new XArray(members)];
const adef = (name: string, min: number, max: number, f: (a: XArray, rest: Item[][], c: Ctx) => Item[]) => def(name, min, max, ([a, ...rest], c) => f(asArray(a), rest, c), ARRAY);
adef('size', 1, 1, (a) => [int(a.members.length)]);
adef('get', 2, 2, (a, [i], c) => a.members[index(a, i, c)]);
adef('put', 3, 3, (a, [i, v], c) => {
  const at = index(a, i, c);
  return arr(a.members.map((m, n) => (n === at ? v : m)));
});
adef('append', 2, 2, (a, [v]) => arr([...a.members, v]));
adef('head', 1, 1, (a, _r, c) => a.members[index(a, [int(1)], c)]);
adef('tail', 1, 1, (a) => arr(a.members.slice(1)));
adef('reverse', 1, 1, (a) => arr([...a.members].reverse()));
adef('subarray', 2, 3, (a, [from, length], c) => {
  const start = whole(from, c) - 1;
  return arr(a.members.slice(start, length ? start + whole(length, c) : undefined));
});
adef('remove', 2, 2, (a, [at], c) => {
  const gone = new Set(at.map((i) => index(a, [i], c)));
  return arr(a.members.filter((_, i) => !gone.has(i)));
});
adef('insert-before', 3, 3, (a, [at, v], c) => {
  const i = index(a, at, c, 1);
  return arr([...a.members.slice(0, i), v, ...a.members.slice(i)]);
});
adef('for-each', 2, 2, (a, [f], c) => arr(a.members.map((m) => callable(f).call([m], c))));
adef('filter', 2, 2, (a, [f], c) => arr(a.members.filter((m) => truth(callable(f).call([m], c)))));
adef('fold-left', 3, 3, (a, [zero, f], c) => a.members.reduce<Item[]>((t, m) => callable(f).call([t, m], c), zero));
def('join', 1, 1, ([v]) => arr(v.flatMap((a) => asArray([a]).members)), ARRAY);
const flatten = (items: Item[]): Item[] => items.flatMap((i) => (i instanceof XArray ? i.members.flatMap(flatten) : [i]));
def('flatten', 1, 1, ([v]) => flatten(v), ARRAY);
adef('sort', 1, 3, (a, [, f], c) => {
  const order1 = sortItems(
    a.members.map((_, i) => int(i)),
    (i) => atomize(f ? callable(f).call([a.members[value(i as Atom)]], c) : a.members[value(i as Atom)]),
    c,
  );
  return arr(order1.map((i) => a.members[value(i as Atom)]));
});
