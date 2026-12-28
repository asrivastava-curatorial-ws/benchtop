/** What differs between two XML documents, as documents: attributes, texts and elements, not lines. */
import { attrsOf, COMMENT, isElement, isTextNode, pathTo, type ReadXml, stringValue, type XElement, type XNode } from './dom';

export interface XmlDiffOptions {
  /** Spaces and line breaks between and around text do not count. */
  ignoreSpace: boolean;
  /** Elements in another order are the same. */
  ignoreOrder: boolean;
  ignoreComments: boolean;
  /** Other prefixes for the same namespace do not count. */
  ignorePrefixes: boolean;
  /** Attributes that say which element is which, such as id. */
  keys: string[];
}
export const XML_DIFF: XmlDiffOptions = { ignoreSpace: true, ignoreOrder: false, ignoreComments: true, ignorePrefixes: true, keys: ['id', 'xml:id', 'key', 'name', 'code', 'ref'] };

export interface XmlChange {
  kind: 'added' | 'removed' | 'changed' | 'moved';
  what: 'element' | 'attribute' | 'text' | 'comment' | 'name';
  path: string;
  left?: string;
  right?: string;
  /** Ranges in the two texts. */
  a?: { start: number; end: number };
  b?: { start: number; end: number };
}

export function diffXml(left: ReadXml, right: ReadXml, options: XmlDiffOptions = XML_DIFF): XmlChange[] {
  const out: XmlChange[] = [];
  const tidy = (t: string) => (options.ignoreSpace ? t.replace(/\s+/g, ' ').trim() : t);
  const nameOf = (n: { nodeName: string; localName: string; namespaceURI: string | null }) => (options.ignorePrefixes ? `{${n.namespaceURI ?? ''}}${n.localName}` : n.nodeName);
  const items = (el: XElement): XNode[] => el.childNodes.filter((n) => (isElement(n) ? true : isTextNode(n) ? tidy(stringValue(n)) !== '' : n.nodeType === COMMENT ? !options.ignoreComments : true));
  const hashes = new Map<XNode, string>();
  const hash = (n: XNode): string => {
    let h = hashes.get(n);
    if (h === undefined) {
      if (isElement(n)) {
        const attributes = attrsOf(n)
          .map((a) => `${nameOf(a)}=${a.value}`)
          .sort()
          .join('\u0001');
        const inner = items(n).map(hash);
        if (options.ignoreOrder) inner.sort();
        h = `<${nameOf(n)}\u0001${attributes}>${inner.join('\u0002')}</>`;
      } else h = isTextNode(n) ? tidy(stringValue(n)) : `${n.nodeType}:${n.nodeName}:${stringValue(n)}`;
      hashes.set(n, h);
    }
    return h;
  };
  const place = (read: ReadXml, n: XNode) => read.at.get(n);
  const source = (read: ReadXml, n: XNode) => {
    const p = read.at.get(n);
    return p ? read.source.slice(p.start, p.end) : stringValue(n);
  };
  const what = (n: XNode): XmlChange['what'] => (isElement(n) ? 'element' : isTextNode(n) ? 'text' : 'comment');
  const gone = (n: XNode) => out.push({ kind: 'removed', what: what(n), path: pathTo(n), left: source(left, n), a: place(left, n) });
  const come = (n: XNode) => out.push({ kind: 'added', what: what(n), path: pathTo(n), right: source(right, n), b: place(right, n) });
  /** The attribute that tells brothers apart, when each has its own. */
  const keyOf = (n: XNode, list: readonly XNode[]): string | null => {
    if (!isElement(n)) return null;
    for (const k of options.keys) {
      const v = n.getAttribute(k);
      if (v === null) continue;
      const same = list.filter((o) => isElement(o) && nameOf(o) === nameOf(n) && o.getAttribute(k) === v);
      if (same.length === 1) return `${nameOf(n)}[${k}=${v}]`;
    }
    return null;
  };

  const compare = (a: XElement, b: XElement): void => {
    if (hash(a) === hash(b)) return;
    if (nameOf(a) !== nameOf(b)) {
      out.push({ kind: 'changed', what: 'name', path: pathTo(a), left: a.nodeName, right: b.nodeName, a: place(left, a), b: place(right, b) });
    }
    const theirs = attrsOf(b);
    for (const x of attrsOf(a)) {
      const y = theirs.find((t) => nameOf(t) === nameOf(x));
      if (!y) out.push({ kind: 'removed', what: 'attribute', path: `${pathTo(a)}/@${x.name}`, left: x.value, a: place(left, x), b: head(right, b) });
      else if (y.value !== x.value) out.push({ kind: 'changed', what: 'attribute', path: `${pathTo(a)}/@${x.name}`, left: x.value, right: y.value, a: place(left, x), b: place(right, y) });
    }
    for (const y of theirs)
      if (!attrsOf(a).some((x) => nameOf(x) === nameOf(y))) out.push({ kind: 'added', what: 'attribute', path: `${pathTo(b)}/@${y.name}`, right: y.value, b: place(right, y), a: head(left, a) });
    children(items(a), items(b));
  };
  const head = (read: ReadXml, el: XElement) => {
    const p = place(read, el);
    return p && { start: p.start, end: p.openEnd ?? p.end };
  };

  const children = (la: XNode[], lb: XNode[]): void => {
    const pairs = new Map<XNode, XNode>();
    const taken = new Set<XNode>();
    const pair = (x: XNode, y: XNode) => {
      pairs.set(x, y);
      taken.add(y);
    };
    if (options.ignoreOrder) {
      const by = new Map<string, XNode[]>();
      for (const y of lb) by.set(hash(y), [...(by.get(hash(y)) ?? []), y]);
      for (const x of la) {
        const y = by.get(hash(x))?.shift();
        if (y) pair(x, y);
      }
    } else for (const [i, j] of common(la.map(hash), lb.map(hash))) pair(la[i], lb[j]);
    // Then by key, wherever they stand, and by name between what already fits.
    const keysB = new Map<string, XNode>();
    for (const y of lb) {
      const k = taken.has(y) ? null : keyOf(y, lb);
      if (k) keysB.set(k, y);
    }
    const keyed = new Set<XNode>();
    for (const x of la) {
      if (pairs.has(x)) continue;
      const k = keyOf(x, la);
      const y = k ? keysB.get(k) : undefined;
      if (y && !taken.has(y)) {
        pair(x, y);
        keyed.add(x);
      }
    }
    const kind = (n: XNode) => (isElement(n) ? nameOf(n) : `#${n.nodeType}`);
    let from = 0;
    for (const x of la) {
      const known = pairs.get(x);
      if (known) {
        if (!options.ignoreOrder) from = Math.max(from, lb.indexOf(known) + 1);
        continue;
      }
      const k = keyOf(x, la);
      for (let j = options.ignoreOrder ? 0 : from; j < lb.length; j++) {
        const y = lb[j];
        if (taken.has(y)) {
          if (!options.ignoreOrder && !keyed.has([...pairs].find(([, v]) => v === y)?.[0] as XNode)) break;
          continue;
        }
        if (kind(y) !== kind(x)) continue;
        // Two elements with different keys are two elements.
        if (k && keyOf(y, lb) && keyOf(y, lb) !== k) continue;
        pair(x, y);
        from = j + 1;
        break;
      }
    }
    // Pairs in another order have moved.
    if (!options.ignoreOrder) {
      const seq = la.filter((x) => pairs.has(x));
      const where = seq.map((x) => lb.indexOf(pairs.get(x) as XNode));
      const stay = new Set(rising(where));
      seq.forEach((x, i) => {
        if (stay.has(i)) return;
        const y = pairs.get(x) as XNode;
        out.push({ kind: 'moved', what: what(x), path: pathTo(x), left: pathTo(x), right: pathTo(y), a: place(left, x), b: place(right, y) });
      });
    }
    for (const x of la) {
      const y = pairs.get(x);
      if (!y) gone(x);
      else if (isElement(x) && isElement(y)) compare(x, y);
      else if (hash(x) !== hash(y)) out.push({ kind: 'changed', what: what(x), path: pathTo(x), left: tidy(stringValue(x)), right: tidy(stringValue(y)), a: place(left, x), b: place(right, y) });
    }
    for (const y of lb) if (!taken.has(y)) come(y);
  };

  compare(left.doc.documentElement as XElement, right.doc.documentElement as XElement);
  return out.sort((x, y) => (x.a?.start ?? x.b?.start ?? 0) - (y.a?.start ?? y.b?.start ?? 0));
}

/** The longest run of equal items in both lists, as pairs of places. */
export function common(a: readonly string[], b: readonly string[]): [number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const out: [number, number][] = [];
  for (let i = 0; i < start; i++) out.push([i, i]);
  const n = endA - start;
  const m = endB - start;
  if (n && m) {
    if (n * m > 9_000_000) {
      // Long lists: the first free place further on.
      let from = start;
      const at = new Map<string, number[]>();
      for (let j = start; j < endB; j++) at.set(b[j], [...(at.get(b[j]) ?? []), j]);
      for (let i = start; i < endA; i++) {
        const j = at.get(a[i])?.find((x) => x >= from);
        if (j !== undefined && j - from < 500) {
          out.push([i, j]);
          from = j + 1;
        }
      }
    } else {
      const table = new Uint32Array((n + 1) * (m + 1));
      const w = m + 1;
      for (let i = n - 1; i >= 0; i--)
        for (let j = m - 1; j >= 0; j--) table[i * w + j] = a[start + i] === b[start + j] ? table[(i + 1) * w + j + 1] + 1 : Math.max(table[(i + 1) * w + j], table[i * w + j + 1]);
      for (let i = 0, j = 0; i < n && j < m; ) {
        if (a[start + i] === b[start + j]) {
          out.push([start + i, start + j]);
          i++;
          j++;
        } else if (table[(i + 1) * w + j] >= table[i * w + j + 1]) i++;
        else j++;
      }
    }
  }
  for (let i = endA, j = endB; i < a.length; i++, j++) out.push([i, j]);
  return out;
}

/** The places of a longest rising run. */
function rising(list: readonly number[]): number[] {
  const tails: number[] = [];
  const before = new Array<number>(list.length).fill(-1);
  list.forEach((v, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[tails[mid]] < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) before[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const out: number[] = [];
  for (let i = tails[tails.length - 1] ?? -1; i >= 0; i = before[i]) out.push(i);
  return out.reverse();
}

/** The changes as a report. */
export function diffReport(changes: readonly XmlChange[]): string {
  const short = (t = '') => (t.length > 200 ? `${t.slice(0, 197)}...` : t).replace(/\s+/g, ' ');
  const said = { added: '+', removed: '-', changed: '~', moved: '>' };
  return `${changes.map((c) => `${said[c.kind]} ${c.path}${c.kind === 'changed' ? `: ${short(c.left)} -> ${short(c.right)}` : c.kind === 'moved' ? ` to ${c.right}` : `: ${short(c.left ?? c.right)}`}`).join('\n')}\n`;
}
