/** Pages of a book in a frame of their own: styles and pictures are put in, scripts are left out, and it turns like paper or scrolls. */
import { type Book, type Item, itemAt, resolved, XHTML } from '../../lib/ebook/book';
import { changeLinks } from '../../lib/ebook/edit';
import { xhtml } from '../../lib/ebook/epub-write';

export type Theme = 'light' | 'sepia' | 'dark';
export interface Look {
  theme: Theme;
  /** Per cent of the book's own size. */
  size: number;
  /** Letters: the book's own, or one of these. */
  font: '' | 'serif' | 'sans';
  /** Distance of lines; 0 for the book's own. */
  line: number;
  margin: number;
  align: '' | 'left' | 'justify';
  columns: 0 | 1 | 2;
  scroll: boolean;
}
export const LOOK: Look = { theme: 'light', size: 100, font: '', line: 0, margin: 40, align: '', columns: 0, scroll: false };
export const THEMES: Record<Theme, { paper: string; ink: string; link: string; name: string }> = {
  light: { paper: '#ffffff', ink: '#1a1f1c', link: '#0f5a8a', name: 'White' },
  sepia: { paper: '#f6ecd9', ink: '#3a2d1c', link: '#7a4310', name: 'Sepia' },
  dark: { paper: '#15191b', ink: '#cfd6d2', link: '#8ec7ea', name: 'Dark' },
};

/** Addresses for the files of a book, made when they are asked for. */
export class Files {
  private readonly made = new Map<string, string>();
  constructor(readonly book: Book) {}
  close(): void {
    for (const u of this.made.values()) if (u.startsWith('blob:')) URL.revokeObjectURL(u);
    this.made.clear();
  }
  url(path: string): string {
    const known = this.made.get(path);
    if (known !== undefined) return known;
    const i = itemAt(this.book, path);
    let u = '';
    if (i) {
      const text = i.text !== null && i.type === 'image/svg+xml' ? changeLinks(i, (t) => (itemAt(this.book, t) ? this.url(t.replace(/#.*$/, '')) : null)) : i.text;
      const blob = new Blob([(text ?? i.data ?? '') as BlobPart], { type: i.type });
      u = URL.createObjectURL(blob);
    }
    this.made.set(path, u);
    return u;
  }
  /** Fonts have to come as data: that is all the page's policy lets in. */
  private font(path: string): string {
    const i = itemAt(this.book, path);
    if (!i?.data) return '';
    let s = '';
    for (let k = 0; k < i.data.length; k += 0x8000) s += String.fromCharCode(...i.data.subarray(k, k + 0x8000));
    return `data:${i.type};base64,${btoa(s)}`;
  }
  css(item: Item, depth = 0): string {
    const text = (item.text ?? '').replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?[^;]*;/g, (_, u: string) => {
      const i = itemAt(this.book, resolved(item.path, u));
      return i && depth < 5 ? this.css(i, depth + 1) : '';
    });
    return changeLinks({ ...item, type: 'text/css', text }, (t) => {
      const i = itemAt(this.book, t);
      if (!i) return null;
      return /font|opentype|woff/.test(i.type) ? this.font(t) : this.url(t);
    }).replace(/(font-size\s*:\s*)([\d.]+(?:px|pt|cm|mm|in|pc))/g, '$1calc($2 * var(--bt-size, 1))');
  }
}

const NS = 'http://www.w3.org/1999/xhtml';
/** The document of a page, with everything it needs inside.  What was changed can be undone by `cleaned`. */
export function pageDocument(files: Files, item: Item): Document {
  const read = (t: string) => new DOMParser().parseFromString(t, 'application/xhtml+xml');
  let doc = read(item.text ?? '');
  if (doc.querySelector('parsererror')) {
    // A page with mistakes is shown as well as it can be read.
    const body = /<body\b[^>]*>([\s\S]*?)(?:<\/body>|$)/i.exec(item.text ?? '')?.[1] ?? item.text ?? '';
    const head = [...(item.text ?? '').matchAll(/<link\b[^>]*>/gi)].map((m) => m[0].replace(/\/?>$/, '/>')).join('');
    doc = read(`<html xmlns="${NS}"><head>${head}</head><body>${xhtml(body)}</body></html>`);
    if (doc.querySelector('parsererror')) doc = read(`<html xmlns="${NS}"><head></head><body><p>This page cannot be read.</p></body></html>`);
  }
  const { book } = files;
  for (const e of doc.querySelectorAll('script, iframe, object, embed, base, meta[http-equiv]')) e.remove();
  for (const e of doc.querySelectorAll('*')) for (const a of [...e.attributes]) if (/^on/i.test(a.name)) e.removeAttribute(a.name);
  for (const l of doc.querySelectorAll('link')) {
    const path = resolved(item.path, l.getAttribute('href') ?? '');
    const i = itemAt(book, path);
    if (/stylesheet/i.test(l.getAttribute('rel') ?? '') && !/alternate/i.test(l.getAttribute('rel') ?? '') && i) {
      const s = doc.createElementNS(NS, 'style');
      s.setAttribute('data-bt-from', path);
      s.textContent = files.css(i);
      l.replaceWith(s);
    } else l.remove();
  }
  for (const s of doc.querySelectorAll('style:not([data-bt-from])')) s.textContent = files.css({ ...item, text: s.textContent });
  const put = (e: Element, name: string, value: string, ns: string | null = null) => {
    e.setAttribute(`data-bt-${name.replace(':', '-')}`, value);
    const path = resolved(item.path, value).replace(/#.*$/, '');
    const url = itemAt(book, path) ? files.url(path) : '';
    if (ns) e.setAttributeNS(ns, name, url);
    else e.setAttribute(name, url);
  };
  for (const e of doc.querySelectorAll('[src]')) put(e, 'src', e.getAttribute('src') ?? '');
  for (const e of doc.querySelectorAll('[poster]')) put(e, 'poster', e.getAttribute('poster') ?? '');
  for (const e of doc.querySelectorAll('[srcset]')) e.removeAttribute('srcset');
  const XLINK = 'http://www.w3.org/1999/xlink';
  for (const e of doc.getElementsByTagNameNS('http://www.w3.org/2000/svg', 'image')) {
    const x = e.getAttributeNS(XLINK, 'href');
    if (x) put(e, 'xlink:href', x, XLINK);
    else if (e.hasAttribute('href')) put(e, 'href', e.getAttribute('href') ?? '');
  }
  for (const e of doc.querySelectorAll('[style*="url("]'))
    e.setAttribute(
      'style',
      changeLinks({ ...item, type: 'text/css', text: e.getAttribute('style') }, (t) => (itemAt(book, t) ? files.url(t) : null)),
    );
  return doc;
}
export const sourceUrl = (doc: Document): string => URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: XHTML }));

/** How it looks, over what the book says itself. */
export function lookCss(l: Look): string {
  const t = THEMES[l.theme];
  const face = l.font === 'serif' ? 'Georgia, "Noto Serif", "Noto Serif Devanagari", serif' : l.font === 'sans' ? 'system-ui, "Noto Sans", "Noto Sans Devanagari", sans-serif' : '';
  return `:root { --bt-size: ${l.size / 100}; font-size: ${(16 * l.size) / 100}px !important; background: ${t.paper} !important; color: ${t.ink} !important; }
html, body { background: ${t.paper} !important; color: ${t.ink} !important; }
${l.theme === 'light' ? '' : `body *:not(img):not(svg):not(svg *):not(mark):not(video) { background-color: transparent !important; color: inherit !important; border-color: currentColor !important; }`}
a[href], a[href] * { color: ${t.link} !important; }
${face ? `body, body *:not(pre):not(code):not(kbd):not(svg *) { font-family: ${face} !important; }` : ''}
${l.line ? `body, body p, body li, body div, body blockquote, body dd { line-height: ${l.line} !important; }` : ''}
${l.align ? `body p, body li, body div, body blockquote { text-align: ${l.align} !important; }${l.align === 'justify' ? ' body p { hyphens: auto; -webkit-hyphens: auto; }' : ''}` : ''}
mark[data-mark] { color: #17201b !important; cursor: pointer; }
mark[data-mark="yellow"] { background: #ffe574 !important; }
mark[data-mark="green"] { background: #aee6b0 !important; }
mark[data-mark="blue"] { background: #a9d4f7 !important; }
mark[data-mark="pink"] { background: #fbbfd3 !important; }
mark[data-mark="found"] { background: #ff9d2e !important; }
mark[data-note]::after { content: "✎"; font-size: 0.7em; vertical-align: super; }
.-bt-spoken { background: #ffe574 !important; color: #17201b !important; }
::selection { background: rgb(60 140 220 / 35%); }`;
}

/* ------------------------------------------------------------------- places -- */

/** All words of the body as one row of characters; places in it stay when the marks change. */
function* texts(doc: Document): Generator<Text> {
  const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) yield n as Text;
}
export function rangeAt(doc: Document, from: number, to: number): Range | null {
  const r = doc.createRange();
  let at = 0;
  let begun = false;
  let last: Text | null = null;
  for (const n of texts(doc)) {
    last = n;
    const end = at + n.data.length;
    if (!begun && from < end) {
      r.setStart(n, Math.max(0, from - at));
      begun = true;
    }
    if (begun && to <= end) {
      r.setEnd(n, Math.max(0, to - at));
      return r;
    }
    at = end;
  }
  if (!last) return null;
  if (!begun) r.setStart(last, last.data.length);
  r.setEnd(last, last.data.length);
  return r;
}
export function offsetOf(doc: Document, node: Node, offset: number): number {
  const r = doc.createRange();
  r.setStart(doc.body, 0);
  r.setEnd(node, offset);
  // The text of a range counts exactly the characters of its text nodes.
  return r.toString().length;
}
/** Paints a stretch: words are wrapped, so nothing but marks is added. */
export function paint(doc: Document, from: number, to: number, mark: string, id: string, note: boolean): void {
  let at = 0;
  const parts: [Text, number, number][] = [];
  for (const n of texts(doc)) {
    const end = at + n.data.length;
    if (end > from && at < to) parts.push([n, Math.max(0, from - at), Math.min(n.data.length, to - at)]);
    at = end;
    if (at >= to) break;
  }
  parts.forEach(([n, a, b], i) => {
    if (b <= a || (!n.data.slice(a, b).trim() && parts.length > 1)) return;
    const own = a ? n.splitText(a) : n;
    if (b - a < own.data.length) own.splitText(b - a);
    const m = doc.createElementNS(NS, 'mark');
    m.setAttribute('data-mark', mark);
    m.setAttribute('data-id', id);
    if (note && i === parts.length - 1) m.setAttribute('data-note', '');
    own.replaceWith(m);
    m.append(own);
  });
}
export function unpaint(doc: Document, which: string): void {
  for (const m of doc.querySelectorAll(`mark[data-mark]${which}`)) {
    const p = m.parentNode;
    m.replaceWith(...m.childNodes);
    p?.normalize();
  }
}

/* --------------------------------------------------------------------- frame -- */

export interface Where {
  /** Screen and screens of this page of the book. */
  page: number;
  of: number;
  /** First character that is seen. */
  offset: number;
}
/** One page of the book at a time, turned or scrolled. */
export class Frame {
  readonly frame: HTMLIFrameElement;
  private look: Look = LOOK;
  private source = '';
  private at = 0;
  private count = 1;
  private rtl = false;
  private turn = 0;
  /** Something is being loaded: whoever comes later wins. */
  private run = 0;
  constructor(
    private readonly host: HTMLElement,
    private readonly tell: { moved: (w: Where) => void; ready: (doc: Document) => void },
  ) {
    this.frame = document.createElement('iframe');
    // Without scripts, but reachable from here.
    this.frame.sandbox.add('allow-same-origin');
    this.frame.title = 'The book';
    host.replaceChildren(this.frame);
  }
  get doc(): Document | null {
    return this.frame.contentDocument;
  }
  close(): void {
    this.run++;
    clearTimeout(this.turn);
    if (this.source) URL.revokeObjectURL(this.source);
    this.frame.remove();
  }
  async show(files: Files, item: Item, look: Look, to: { offset?: number; id?: string; end?: boolean }): Promise<void> {
    const run = ++this.run;
    this.look = look;
    this.rtl = files.book.rtl;
    const doc = pageDocument(files, item);
    const style = doc.createElementNS(NS, 'style');
    style.id = 'bt-look';
    style.textContent = this.css();
    (doc.head ?? doc.documentElement).append(style);
    if (!doc.documentElement.getAttribute('lang')) doc.documentElement.setAttribute('lang', files.book.meta.language);
    const url = sourceUrl(doc);
    await new Promise<void>((done) => {
      this.frame.onload = () => done();
      this.frame.src = url;
    });
    if (run !== this.run) {
      URL.revokeObjectURL(url);
      return;
    }
    if (this.source) URL.revokeObjectURL(this.source);
    this.source = url;
    const d = this.doc;
    if (!d) return;
    this.tell.ready(d);
    // Letters have to be there before places are measured.
    await Promise.race([d.fonts?.ready, new Promise((ok) => setTimeout(ok, 1500))]);
    if (run !== this.run) return;
    this.lay();
    if (to.id) this.toId(to.id);
    else if (to.end) this.to(this.count - 1);
    else this.toOffset(to.offset ?? 0);
    // Pictures that come later move what follows them.
    const wait = [...d.images].filter((i) => !i.complete);
    if (wait.length) {
      await Promise.all(wait.map((i) => new Promise((ok) => i.addEventListener('load', ok, { once: true }) as undefined)).map((p) => Promise.race([p, new Promise((ok) => setTimeout(ok, 4000))])));
      if (run === this.run) this.again(to);
    }
  }
  private again(to: { offset?: number; id?: string; end?: boolean }): void {
    this.lay();
    if (to.id) this.toId(to.id);
    else if (to.end) this.to(this.count - 1);
    else this.toOffset(to.offset ?? 0);
  }
  private css(): string {
    const l = this.look;
    const [W, H] = [this.host.clientWidth, this.host.clientHeight];
    const base = lookCss(l);
    if (l.scroll)
      return `${base}\nhtml { height: auto !important; overflow: auto !important; } body { box-sizing: border-box; max-width: 46em; margin: 0 auto !important; padding: ${l.margin * 0.7}px ${l.margin}px 30vh !important; } img, svg, video { max-width: 100% !important; height: auto; }`;
    const two = l.columns === 2 || (l.columns === 0 && W > 1050);
    const m = Math.min(l.margin, W / 6);
    const width = two ? (W - 4 * m) / 2 : W - 2 * m;
    const v = Math.min(l.margin * 0.8, H / 8);
    return `${base}
html { height: 100% !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important; }
body { box-sizing: border-box !important; width: ${W}px !important; max-width: none !important; min-width: 0 !important; height: ${H}px !important; max-height: none !important; margin: 0 !important; padding: ${v}px ${m}px !important; column-width: ${Math.floor(width)}px !important; column-count: auto !important; column-gap: ${m * 2}px !important; column-fill: auto !important; overflow: visible !important; position: static !important; float: none !important; }
img, svg, video { max-width: 100% !important; max-height: ${Math.floor(H - 2 * v - 4)}px !important; object-fit: contain; break-inside: avoid; }
h1, h2, h3, h4, h5, h6 { break-after: avoid; break-inside: avoid; }
table { max-width: 100%; }`;
  }
  /** Measures how many screens it takes. */
  private lay(): void {
    const d = this.doc;
    if (!d?.body) return;
    if (this.look.scroll) {
      this.count = 1;
      return;
    }
    d.body.style.setProperty('transform', 'none');
    // Places are measured from the first screen now.
    this.at = 0;
    const W = this.host.clientWidth;
    this.count = Math.max(1, Math.ceil((d.body.scrollWidth - 2) / W));
    // The body is as wide as the screen; what flows out of it is counted by the last thing in it.
    const r = d.createRange();
    r.selectNodeContents(d.body);
    const box = r.getBoundingClientRect();
    const wide = this.rtl ? W - box.left : box.right;
    this.count = Math.max(this.count, Math.ceil((wide - 2) / W), 1);
  }
  restyle(look: Look): void {
    const d = this.doc;
    const style = d?.getElementById('bt-look');
    if (!d || !style) return;
    const offset = this.where().offset;
    this.look = look;
    style.textContent = this.css();
    if (look.scroll) d.body.style.removeProperty('transform');
    this.lay();
    this.toOffset(offset);
  }
  to(page: number, still = false): void {
    const d = this.doc;
    if (!d?.body) return;
    this.at = Math.max(0, Math.min(page, this.count - 1));
    if (!this.look.scroll) {
      const x = (this.rtl ? 1 : -1) * this.at * this.host.clientWidth;
      d.body.style.setProperty('transform', x ? `translateX(${x}px)` : 'none');
      d.documentElement.scrollLeft = 0;
    }
    if (!still) this.say();
  }
  private pageOf(r: Range | Element): number {
    const W = this.host.clientWidth;
    const box = r instanceof Element || 'tagName' in r ? (r as Element).getBoundingClientRect() : ([...(r as Range).getClientRects()][0] ?? (r as Range).getBoundingClientRect());
    const x = this.rtl ? W - box.right : box.left;
    return Math.floor((x + 2) / W) + this.at;
  }
  toOffset(offset: number): void {
    const d = this.doc;
    if (!d?.body) return;
    if (offset <= 0) {
      if (this.look.scroll) d.documentElement.scrollTop = 0;
      this.to(0);
      return;
    }
    const r = rangeAt(d, offset, offset + 1);
    if (!r) return;
    if (this.look.scroll) {
      d.documentElement.scrollTop += r.getBoundingClientRect().top - this.host.clientHeight * 0.15;
      this.say();
    } else this.to(this.pageOf(r));
  }
  toId(id: string): void {
    const d = this.doc;
    let name = id;
    try {
      name = decodeURIComponent(id);
    } catch {
      /* It is written as it is. */
    }
    const e = d?.getElementById(name) ?? d?.getElementsByName(name)[0];
    if (!e) this.to(0);
    else if (this.look.scroll) {
      e.scrollIntoView();
      this.say();
    } else this.to(this.pageOf(e));
  }
  /** One screen on; false when this page of the book ends here. */
  step(by: 1 | -1): boolean {
    const d = this.doc;
    if (!d) return false;
    if (this.look.scroll) {
      const e = d.documentElement;
      const before = e.scrollTop;
      e.scrollTop += by * this.host.clientHeight * 0.88;
      if (Math.abs(e.scrollTop - before) < 2) return false;
      this.say();
      return true;
    }
    if (this.at + by < 0 || this.at + by >= this.count) return false;
    this.to(this.at + by);
    return true;
  }
  say(): void {
    clearTimeout(this.turn);
    this.turn = window.setTimeout(() => this.tell.moved(this.where()), 30);
  }
  where(): Where {
    const d = this.doc;
    if (!d?.body) return { page: 0, of: 1, offset: 0 };
    const W = this.host.clientWidth;
    // The first word that is on the screen, or begins after its top.
    let at = 0;
    const r = d.createRange();
    const seen = (box: DOMRect): boolean => (this.look.scroll ? box.bottom > 4 : this.rtl ? box.left < W - 2 : box.right > 2);
    for (const n of texts(d)) {
      const long = n.data.length;
      if (n.data.trim()) {
        r.selectNodeContents(n);
        const boxes = [...r.getClientRects()];
        if (boxes.some(seen)) {
          let [low, high] = [0, long - 1];
          while (low < high) {
            const mid = (low + high) >> 1;
            r.setStart(n, mid);
            r.setEnd(n, mid + 1);
            const b = r.getClientRects();
            // White space has no box of its own.
            if (b.length ? seen(b[0]) : false) high = mid;
            else low = mid + 1;
          }
          at += low;
          break;
        }
      }
      at += long;
    }
    if (this.look.scroll) {
      const e = d.documentElement;
      return { page: Math.round((e.scrollTop / Math.max(1, e.scrollHeight)) * 1000), of: 1000, offset: at };
    }
    return { page: this.at, of: this.count, offset: at };
  }
  resize(): void {
    this.restyle(this.look);
  }
}
/** Width and height that a page with a fixed size asks for. */
export function fixedSize(item: Item): [number, number] | null {
  const v = /<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*content\s*=\s*["']([^"']+)|<meta\b[^>]*content\s*=\s*["']([^"']+)["'][^>]*name\s*=\s*["']viewport/i.exec(item.text ?? '');
  const c = v?.[1] ?? v?.[2] ?? '';
  const [w, h] = [Number(/width\s*=\s*([\d.]+)/.exec(c)?.[1]), Number(/height\s*=\s*([\d.]+)/.exec(c)?.[1])];
  if (w && h) return [w, h];
  const s = /<svg\b[^>]*viewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(item.text ?? '');
  return s ? [Number(s[1]), Number(s[2])] : null;
}
