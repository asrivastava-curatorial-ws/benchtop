/** Takes the article out of a web page: the part with the most running text, without menus, adverts and sharing buttons. */
import { type AnyNode, type Document, Element, isTag } from 'domhandler';
import { getElementsByTagName, getOuterHTML, removeElement, textContent } from 'domutils';
import { parseDocument } from 'htmlparser2';
import { absolute, squash } from './read';
import { pickOne } from './select';

const OUT = new Set('script style noscript template iframe object embed form button input select textarea svg canvas nav aside footer dialog menu link meta'.split(' '));
const UNLIKELY =
  /\b(comment|disqus|share|social|related|recommend|promo|advert|ad-|ads\b|sponsor|sidebar|breadcrumb|pagination|pager|newsletter|subscribe|signup|popup|modal|cookie|consent|banner|toolbar|menu|navbar|footer|masthead|byline-share|print-only|sr-only|visually-hidden|skip-link|tags?-list|taboola|outbrain)/i;
const LIKELY = /\b(article|body|content|entry|hentry|main|page|post|story|text|blog|column)\b/i;

export interface Article {
  title: string;
  author: string;
  /** HTML with whole addresses; it still has to be made safe before it is shown. */
  content: string;
  image: string;
  words: number;
}

const names = (e: Element) => `${e.attribs.class ?? ''} ${e.attribs.id ?? ''}`;
const words = (n: AnyNode | readonly AnyNode[]): string => squash(textContent(n as AnyNode));
const meta = (doc: Document, ...keys: string[]): string => {
  for (const k of keys) {
    const m = pickOne(`meta[property="${k}"], meta[name="${k}"]`, doc);
    const v = m?.attribs.content?.trim();
    if (v) return v;
  }
  return '';
};

function linkShare(e: Element): number {
  const total = words(e).length || 1;
  return getElementsByTagName('a', e, true).reduce((n, a) => n + words(a).length, 0) / total;
}

/** JSON-LD often has the whole text, or at least the author. */
function said(doc: Document): { author: string; title: string } {
  for (const s of getElementsByTagName('script', doc, true)) {
    if (s.attribs.type !== 'application/ld+json') continue;
    try {
      const value = JSON.parse(textContent(s)) as unknown;
      const list = (Array.isArray(value) ? value : [value]).flatMap((v) => ((v as { '@graph'?: unknown[] })['@graph'] ?? [v]) as Record<string, unknown>[]);
      const article = list.find((v) => /Article|Posting|Report/.test(String(v?.['@type'] ?? '')));
      if (!article) continue;
      const by = (Array.isArray(article.author) ? article.author : [article.author])
        .map((a) => (typeof a === 'string' ? a : String((a as { name?: unknown } | undefined)?.name ?? '')))
        .filter(Boolean);
      return { author: by.join(', '), title: String(article.headline ?? '') };
    } catch {
      /* Broken data is common; the page itself is read instead. */
    }
  }
  return { author: '', title: '' };
}

export function readable(html: string, base: string): Article | null {
  const doc = parseDocument(html);
  const known = said(doc);
  const title = meta(doc, 'og:title', 'twitter:title') || known.title || words(pickOne('h1', doc) ?? []) || words(pickOne('title', doc) ?? []);
  const author = known.author || meta(doc, 'author', 'article:author', 'parsely-author').replace(/^https?:.*$/, '');
  const image = absolute(base, meta(doc, 'og:image', 'twitter:image'));
  const body = pickOne('body', doc) ?? doc;

  const strip = (parent: AnyNode) => {
    if (!('children' in parent)) return;
    for (const c of [...parent.children]) {
      if (c.type === 'comment') removeElement(c);
      if (!isTag(c)) continue;
      const hidden = c.attribs.hidden !== undefined || c.attribs['aria-hidden'] === 'true' || /display\s*:\s*none/i.test(c.attribs.style ?? '');
      const doubtful =
        UNLIKELY.test(names(c)) &&
        !LIKELY.test(names(c)) &&
        !['article', 'main', 'body'].includes(c.name) &&
        words(c).length < 4000 * (linkShare(c) > 0.3 ? 5 : 1) &&
        !(words(c).length > 1500 && linkShare(c) < 0.15);
      // The figures and pictures of lazy loaders keep their real source in noscript.
      if (OUT.has(c.name) || hidden || doubtful) removeElement(c);
      else strip(c);
    }
  };
  strip(body);

  const score = new Map<Element, number>();
  const give = (e: AnyNode | null, points: number) => {
    if (!(e instanceof Element)) return;
    if (!score.has(e)) score.set(e, (e.name === 'article' ? 12 : e.name === 'main' ? 8 : e.name === 'div' ? 5 : /^(ul|ol|dl|li|td|form)$/.test(e.name) ? -3 : 0) + (LIKELY.test(names(e)) ? 15 : 0));
    score.set(e, (score.get(e) ?? 0) + points);
  };
  for (const p of getElementsByTagName((n) => /^(p|pre|blockquote|td|section|div)$/.test(n), body, true)) {
    if (/^(td|section|div)$/.test(p.name) && p.children.some((c) => isTag(c) && /^(p|div|section|article|table|ul|ol|pre|blockquote|h[1-6]|figure)$/.test(c.name))) continue;
    const text = words(p);
    if (text.length < 25) continue;
    const points = 1 + (text.match(/[,،、।]/g)?.length ?? 0) + Math.min(3, Math.floor(text.length / 100));
    give(p.parent, points);
    give(p.parent?.parent ?? null, points / 2);
    give(p.parent?.parent?.parent ?? null, points / 4);
  }
  let best: Element | null = null;
  let most = 0;
  for (const [e, s] of score) {
    const value = s * (1 - linkShare(e));
    if (value > most) [best, most] = [e, value];
  }
  if (!best) return null;
  // Parts beside the best one belong to it when they are written in the same way.
  const parts: Element[] = [];
  const beside = best.parent instanceof Element ? best.parent.children.filter(isTag) : [best];
  for (const b of beside) {
    const own = b === best;
    const good = (score.get(b) ?? 0) * (1 - linkShare(b)) >= Math.max(10, most * 0.2) || (b.name === 'p' && words(b).length > 80 && linkShare(b) < 0.25);
    if (own || good) parts.push(b);
  }
  for (const part of parts) {
    for (const e of getElementsByTagName((n) => /^(div|section|ul|ol|table|figure|p|span|h[1-6])$/.test(n), part, true)) {
      const media = getElementsByTagName('img', e, true).length + getElementsByTagName('video', e, true).length + getElementsByTagName('picture', e, true).length;
      if (!words(e) && !media && !getElementsByTagName('br', e, true).length) removeElement(e);
      else if (/^(ul|ol|div|section|table)$/.test(e.name) && linkShare(e) > 0.6 && words(e).length < 600 && !media) removeElement(e);
    }
    for (const e of getElementsByTagName('*', part, true)) {
      if (e.name === 'img' || e.name === 'source' || e.name === 'video') {
        const lazy = e.attribs['data-src'] ?? e.attribs['data-lazy-src'] ?? e.attribs['data-original'];
        if (lazy && (!e.attribs.src || e.attribs.src.startsWith('data:'))) e.attribs.src = lazy;
        const set = e.attribs.srcset ?? e.attribs['data-srcset'];
        if (set && !e.attribs.src) e.attribs.src = set.trim().split(/[\s,]+/)[0];
        if (e.attribs.src) e.attribs.src = absolute(base, e.attribs.src);
      }
      if (e.attribs.href) e.attribs.href = absolute(base, e.attribs.href);
      const keep = new Set(['href', 'src', 'alt', 'title', 'colspan', 'rowspan', 'datetime', 'lang', 'dir']);
      for (const k of Object.keys(e.attribs)) if (!keep.has(k)) delete e.attribs[k];
    }
  }
  const content = parts
    .map((p) => getOuterHTML(p, { encodeEntities: 'utf8' }))
    .join('\n')
    .trim();
  const count = words(parts).split(/\s+/).filter(Boolean).length;
  return count < 40 ? null : { title: squash(title), author: squash(author), content, image, words: count };
}
