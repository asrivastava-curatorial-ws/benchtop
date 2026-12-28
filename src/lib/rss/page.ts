/** Feeds from web pages that have none: which parts of a page are its items, and what is in each. */
import { type AnyNode, type ChildNode, type Document, Element, isTag } from 'domhandler';
import { textContent } from 'domutils';
import { parseDocument } from 'htmlparser2';
import { parseDate } from './dates';
import { emptyItem, type Feed, type Item, type PageRules } from './model';
import { absolute, squash } from './read';
import { pick, pickOne } from './select';
import { escapeHtml } from './tree';

export const noRules = (more: Partial<PageRules> = {}): PageRules => ({ item: '', title: '', link: '', date: '', summary: '', image: '', ...more });
export const USUAL: Omit<PageRules, 'item' | 'watch'> = { title: 'h1, h2, h3, h4, h5, a', link: 'a[href]', date: 'time', summary: 'p', image: 'img' };

const words = (n: AnyNode | null | undefined): string => (n ? squash(textContent(n)) : '');

export function pageTitle(doc: Document): string {
  return words(pickOne('head > title, title', doc));
}

function imageOf(e: Element): string {
  const a = e.attribs;
  const own = [a['data-src'], a.src].find((v) => v?.trim() && !v.startsWith('data:'));
  return own ?? a.srcset?.split(/[\s,]+/).find(Boolean) ?? '';
}

function itemOf(box: Element, base: string, rules: PageRules): Item {
  const find = (selector: string, usual: string) => pick(selector.trim() || usual, box.children);
  const title = find(rules.title, USUAL.title).map(words).find(Boolean) ?? '';
  const href = find(rules.link, USUAL.link)
    .map((l) => l.attribs.href ?? '')
    .find((h) => h.trim() && !h.startsWith('#') && !h.startsWith('javascript:'));
  const link = absolute(base, href ?? box.attribs.href ?? '');
  const when = find(rules.date, USUAL.date);
  const summary = find(rules.summary, USUAL.summary).map(words).find(Boolean) ?? '';
  const image = find(rules.image, USUAL.image).map(imageOf).find(Boolean) ?? '';
  return emptyItem({
    id: link || title,
    title: title || [...summary].slice(0, 90).join(''),
    link,
    date: parseDate(when.map((t) => t.attribs.datetime ?? '').find(Boolean) ?? '') ?? parseDate(when.map(words).find(Boolean) ?? ''),
    content: escapeHtml(summary),
    image: absolute(base, image),
  });
}

/** The items of a page, as the server takes them. */
export function pageItems(html: string, base: string, rules: PageRules): Feed {
  const doc = parseDocument(html);
  if (!rules.item.trim()) throw new Error('Say which part of the page is an item (its CSS selector).');
  let boxes: Element[];
  try {
    boxes = pick(rules.item, doc);
  } catch (error) {
    throw new Error(`The selector “${rules.item}” cannot be used: ${(error as Error).message}`);
  }
  // An item inside an item belongs to the outer one.
  const inside = new Set(boxes);
  const outer = boxes.filter((b) => {
    for (let p = b.parent; p; p = p.parent) if (p instanceof Element && inside.has(p)) return false;
    return true;
  });
  return { title: pageTitle(doc), link: base, description: '', image: '', items: outer.map((b) => itemOf(b, base, rules)).filter((i) => i.title) };
}

const USEFUL_CLASS = /^-?[_a-zA-Z][\w-]*$/;
/** Classes that say something about the design or the state, or that a build tool made up, do not find items for long. */
const FLEETING =
  /^(active|current|first|last|odd|even|open|show|hidden|visible|selected|col(umn)?s?-|row|is-|has-|js-|w-|h-|m[trblxy]?-|p[trblxy]?-|text-|bg-|flex|grid|d-)|\d{3,}|[a-z0-9]{0,4}\d[a-z0-9]*\d|^css-|^sc-|__[\w-]*_[a-z0-9]{5,}$/i;
const classes = (e: Element): string[] => (e.attribs.class ?? '').split(/\s+/).filter((c) => USEFUL_CLASS.test(c) && !FLEETING.test(c));

const step = (e: Element): string => {
  const c = classes(e);
  return c.length ? `${e.name}.${c[0]}` : e.name;
};
const count = (selector: string, doc: Document): number => {
  try {
    return pick(selector, doc).length;
  } catch {
    return 0;
  }
};

/** A short selector for a group of elements, made longer until it finds no more than them. */
function selectorFor(group: readonly Element[], doc: Document): string {
  const shared = classes(group[0]).filter((c) => group.every((e) => classes(e).includes(c)));
  let best = shared.length ? `${group[0].name}.${shared[0]}` : group[0].name;
  if (shared.length > 1 && count(best, doc) > group.length) best = `${group[0].name}.${shared.slice(0, 2).join('.')}`;
  let left = count(best, doc);
  let joint = ' > ';
  for (let p = group[0].parent, depth = 0; left > group.length && depth < 6 && p instanceof Element && p.name !== 'html'; p = p.parent, depth++) {
    const id = p.attribs.id;
    const longer = `${id && USEFUL_CLASS.test(id) && !/\d{3,}/.test(id) ? `#${id}` : step(p)}${joint}${best}`;
    joint = ' ';
    const now = count(longer, doc);
    // Only what narrows it down belongs in it.
    if (now < left && now >= group.length) [best, left] = [longer, now];
  }
  return best;
}

export interface Suggestion {
  rules: PageRules;
  items: Item[];
  score: number;
}

const FRAME = new Set(['nav', 'header', 'footer', 'aside', 'form', 'select', 'button', 'svg', 'script', 'style', 'noscript', 'template']);

/** Finds the lists of a page: elements of one kind under one parent, each with a link. */
export function suggestRules(html: string, base: string, most = 4): Suggestion[] {
  const doc = parseDocument(html);
  const groups: Element[][] = [];
  const walk = (nodes: readonly ChildNode[]) => {
    const kinds = new Map<string, Element[]>();
    for (const n of nodes) {
      if (!isTag(n) || FRAME.has(n.name)) continue;
      const key = step(n);
      kinds.set(key, [...(kinds.get(key) ?? []), n]);
      walk(n.children);
    }
    for (const list of kinds.values()) if (list.length >= 3) groups.push(list);
  };
  // Rows of cards: the same kind under several parents of the same kind.
  const byKind = new Map<string, Element[]>();
  for (const e of pick('article, li[class], div[class], section[class], tr[class], a[class]', doc)) {
    if (!classes(e).length) continue;
    const key = step(e);
    byKind.set(key, [...(byKind.get(key) ?? []), e]);
  }
  for (const list of byKind.values()) if (list.length >= 3 && new Set(list.map((e) => e.parent)).size > 1) groups.push(list);
  walk(doc.children);
  const seen = new Set<string>();
  const out: Suggestion[] = [];
  for (const group of groups) {
    let framed = false;
    for (let p: AnyNode | null = group[0]; p; p = p.parent) if (p instanceof Element && FRAME.has(p.name)) framed = true;
    if (framed) continue;
    const linked = group.filter((e) => e.name === 'a' || pickOne('a[href]', e.children));
    if (linked.length < 3 || linked.length < group.length * 0.6) continue;
    const item = selectorFor(group, doc);
    if (seen.has(item)) continue;
    seen.add(item);
    const has = (selector: string) => group.filter((e) => pickOne(selector, e.children)).length >= group.length * 0.6;
    const heading = ['h1', 'h2', 'h3', 'h4', 'h5'].find(has) ?? '';
    const titled = heading || ['[class*="title"]', '[class*="heading"]', '[class*="headline"]'].find(has) || '';
    const date = has('time') ? 'time' : (['[class*="date"]', '[class*="time"]', '[class*="posted"]'].find(has) ?? '');
    const rules = noRules({
      item,
      title: titled,
      date,
      link: titled && has(`${titled} a[href]`) ? `${titled} a[href]` : '',
      summary: has('p') ? 'p' : (['[class*="summary"]', '[class*="excerpt"]', '[class*="description"]'].find(has) ?? ''),
      image: has('img') ? 'img' : '',
    });
    let items: Item[];
    try {
      items = pageItems(html, base, rules).items;
    } catch {
      continue;
    }
    if (items.length < 3) continue;
    const long = items.reduce((n, i) => n + Math.min(70, i.title.length), 0) / items.length;
    const different = new Set(items.map((i) => i.link || i.title)).size / items.length;
    if (long < 12 || different < 0.6) continue;
    const score = long * different * Math.log2(1 + Math.min(40, items.length)) * (1 + (heading ? 0.5 : 0) + (date ? 0.5 : 0) + (rules.summary ? 0.25 : 0) + (rules.image ? 0.15 : 0));
    out.push({ rules, items, score });
  }
  out.sort((a, b) => b.score - a.score);
  // The same articles found through another wrapper add nothing.
  return out.filter((s, i) => !out.slice(0, i).some((b) => b.items.length === s.items.length && b.items[0].link === s.items[0].link)).slice(0, most);
}

const BLOCKS = new Set(
  'address article aside blockquote br dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table tbody td th thead tr ul'.split(' '),
);
/** The words of a page or a part of it, a line for each block: what "watch" compares. */
export function pageText(html: string, selector = ''): string {
  const doc = parseDocument(html);
  const parts = selector.trim() ? pick(selector, doc) : [pickOne('body', doc) ?? doc];
  let out = '';
  const walk = (n: AnyNode) => {
    if (n.type === 'text') out += (n as unknown as { data: string }).data;
    if (!('children' in n)) return;
    if (n instanceof Element && /^(script|style|noscript|template|svg|head)$/.test(n.name)) return;
    const block = n instanceof Element && BLOCKS.has(n.name);
    if (block) out += '\n';
    n.children.forEach(walk);
    if (block) out += '\n';
  };
  parts.forEach(walk);
  return out.split('\n').map(squash).filter(Boolean).join('\n');
}

/* ---------------------------------------------------------- choosing by clicking -- */

export interface PickPage {
  doc: Document;
  /** The page without anything that runs, each element numbered in data-n. */
  html: string;
  element: (n: number) => Element | undefined;
}

const HARMFUL = new Set(['script', 'noscript', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'frame', 'frameset', 'template', 'audio', 'video']);

/** The page as it can be shown for choosing: its own styles, no scripts, no links that lead away. */
export function pickPage(source: string, styles: readonly string[]): PickPage {
  const doc = parseDocument(source);
  const list: Element[] = [];
  const shown = (nodes: readonly ChildNode[]): string =>
    nodes
      .map((n) => {
        if (n.type === 'text') return escapeHtml(n.data);
        if (!isTag(n)) return '';
        if (HARMFUL.has(n.name)) return '';
        if (n.name === 'style') return `<style>${textContent(n).replaceAll('</', '<\\/')}</style>`;
        const number = list.push(n) - 1;
        const attributes = Object.entries(n.attribs)
          .filter(([k]) => /^(class|id|style|alt|title|colspan|rowspan|datetime|lang|dir)$/.test(k))
          .map(([k, v]) => ` ${k}="${escapeHtml(v).replaceAll('"', '&quot;')}"`)
          .join('');
        const name = n.name === 'a' ? 'a href="#"' : n.name;
        const alone = /^(area|br|col|hr|img|input|source|track|wbr)$/.test(n.name);
        const picture = n.name === 'img' ? ' data-img' : '';
        return `<${name} data-n="${number}"${picture}${attributes}>${alone ? '' : `${shown(n.children)}</${n.name}>`}`;
      })
      .join('');
  const root = pickOne('html', doc);
  const head = pickOne('head', doc);
  const body = pickOne('body', doc);
  const sheets = [...(head ? pick('style', head).map((s) => textContent(s)) : []), ...styles].map((s) => `<style>${s.replaceAll('</', '<\\/')}</style>`).join('');
  const classed = (e: Element | null) => (e?.attribs.class ? ` class="${escapeHtml(e.attribs.class).replaceAll('"', '&quot;')}"` : '');
  const inside = shown(body ? body.children : doc.children);
  return {
    doc,
    html: `<!doctype html><html${classed(root)}><head><meta charset="utf-8">${sheets}<style>[data-img]{min-width:40px;min-height:30px;background:rgba(128,128,128,.25)}.rs-pick-over{outline:2px solid #2f81f7 !important;outline-offset:-1px;cursor:crosshair !important}.rs-pick-item{outline:2px solid #1a7f37 !important;outline-offset:-1px}.rs-pick-part{background:rgba(210,153,34,.45) !important}*{pointer-events:auto !important;animation:none !important}</style></head><body${classed(body)}>${inside}</body></html>`,
    element: (n) => list[n],
  };
}

/** From an element somewhere in an item to the selector of all items like it: the outermost box that every entry has one of. */
export function itemFrom(doc: Document, from: Element): string | null {
  let best: { selector: string; count: number } | null = null;
  for (let e: Element | null = from; e && !/^(body|html)$/.test(e.name); e = e.parent instanceof Element ? e.parent : null) {
    const own = step(e);
    let found = '';
    if (classes(e).length && !FRAME.has(e.name)) {
      const like = pick(own, doc);
      if (like.length >= 3 && like.length <= 400 && (e.name === 'a' || pickOne('a[href]', e.children))) found = own;
    }
    if (!found) {
      const beside = e.parent?.children.filter((c): c is Element => isTag(c) && step(c) === own) ?? [];
      if (beside.length >= 3 && (e.name === 'a' || pickOne('a[href]', e.children) || beside.some((b) => words(b).length > 40))) found = selectorFor(beside, doc);
    }
    if (!found) continue;
    const n = count(found, doc);
    if (best && n !== best.count) break;
    best = { selector: found, count: n };
  }
  return best?.selector ?? null;
}

/** The selector of a part inside an item: short, and the same in most items. */
export function partFrom(doc: Document, item: string, from: Element): string | null {
  const items = pick(item, doc);
  let box: AnyNode | null = from;
  while (box && !items.includes(box as Element)) box = box.parent;
  if (!box) return null;
  const good = (selector: string) => {
    const [found] = pick(selector, (box as Element).children);
    return found === from && items.filter((i) => pickOne(selector, i.children)).length >= items.length * 0.5;
  };
  const own = classes(from);
  const tries = [from.name, ...own.map((c) => `${from.name}.${c}`), ...own.map((c) => `.${c}`)];
  for (let p = from.parent; p && p !== box; p = p.parent) if (p instanceof Element) tries.push(`${step(p)} ${from.name}`, `${step(p)} > ${step(from)}`);
  return tries.find(good) ?? null;
}
