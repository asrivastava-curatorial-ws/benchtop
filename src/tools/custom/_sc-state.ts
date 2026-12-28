/** Scan Studio's stack of pages at work: pictures, automatic steps, thumbnails, reading and history. */
import { loadDocument, saveDocument } from '../../lib/kv-store';
import type { Look } from '../../lib/scan/clean';
import { canvasOf, Engine, type Made, type Picture } from '../../lib/scan/engine';
import { halves, newPage, newScan, type Page, poseOf, type Scan, shapeKey, turned, type Word, withoutDirt } from '../../lib/scan/model';
import { WHOLE } from '../../lib/scan/pix';
import { notify } from '../../ui/toast';

export interface Listed {
  id: string;
  name: string;
  pages: number;
  changed: number;
}
export type View = 'cut' | 'page' | 'text';
export type Language = 'eng' | 'hin' | 'eng+hin';
interface Step {
  scan: Scan;
  name: string;
  at: string;
  chosen: ReadonlySet<string>;
}
const LIST = 'scan-studio:scans';
const keyOf = (id: string) => `scan-studio:scan:${id}`;
const fileOf = (id: string) => `scan-studio:picture:${id}`;
export const listScans = async (): Promise<Listed[]> => ((await loadDocument<Listed[]>(LIST)) ?? []).filter((x) => typeof x?.id === 'string').sort((a, b) => b.changed - a.changed);

/** What a page looks like now depends on these. */
const lookKey = (p: Page): string => `${shapeKey(p)}|${JSON.stringify(p.look)}|${JSON.stringify(p.wipes)}`;

export class Desk {
  scan: Scan;
  /** The page that is open. */
  at = '';
  chosen = new Set<string>();
  view: View = 'page';
  /** What is done now, and how far it is. */
  work: { text: string; part: number; stop: () => void } | null = null;
  readonly thumbs = new Map<string, { key: string; url: string; w: number; h: number }>();
  /** Pages with nothing on them. */
  empty = new Set<string>();
  readonly engine = new Engine((file) => this.picture(file));
  private past: Step[] = [];
  private future: Step[] = [];
  private lastKey = '';
  private readonly listeners = new Set<() => void>();
  private timer = 0;
  private closed = false;
  private drawing = false;
  private asked = 0;

  constructor(scan: Scan) {
    this.scan = scan;
    this.at = scan.pages[0]?.id ?? '';
    if (this.at) this.chosen = new Set([this.at]);
    void this.draw();
  }
  static async open(id: string): Promise<Desk | null> {
    const s = await loadDocument<Scan>(keyOf(id));
    return s?.v === 1 ? new Desk(s) : null;
  }
  static fresh(name: string): Desk {
    return new Desk(newScan(name));
  }
  static async remove(id: string): Promise<void> {
    const s = await loadDocument<Scan>(keyOf(id));
    for (const f of new Set(s?.pages.map((p) => p.file) ?? [])) await saveDocument(fileOf(f), null);
    await saveDocument(keyOf(id), null);
    await saveDocument(
      LIST,
      (await listScans()).filter((x) => x.id !== id),
    );
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.work?.stop();
    clearTimeout(this.timer);
    await this.keep();
    this.engine.close();
    this.listeners.clear();
  }
  listen(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  tell(): void {
    if (this.asked) return;
    this.asked = 1;
    queueMicrotask(() => {
      this.asked = 0;
      for (const f of this.listeners) f();
    });
  }
  async keep(): Promise<void> {
    // A stack nobody put anything in is not worth a line in the list.
    if (!this.scan.pages.length && !this.past.length) return;
    await saveDocument(keyOf(this.scan.id), this.scan);
    const own: Listed = { id: this.scan.id, name: this.scan.name, pages: this.scan.pages.length, changed: Date.now() };
    await saveDocument(LIST, [own, ...(await listScans()).filter((x) => x.id !== own.id)]);
  }
  private keepSoon(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.keep(), 600);
  }
  picture(file: string): Promise<Blob | null> {
    return loadDocument<Blob>(fileOf(file)).then((b) => b ?? null);
  }

  /* -------------------------------------------------------------------- history -- */

  edit(name: string, change: (s: Scan) => Scan, key = ''): void {
    const next = change(this.scan);
    if (next === this.scan) return;
    if (!key || key !== this.lastKey) {
      this.past.push({ scan: this.scan, name, at: this.at, chosen: this.chosen });
      if (this.past.length > 200) this.past.shift();
    }
    this.lastKey = key;
    this.future = [];
    this.take(next);
  }
  private take(s: Scan): void {
    this.scan = s;
    const ids = new Set(s.pages.map((p) => p.id));
    if (!ids.has(this.at)) this.at = s.pages[0]?.id ?? '';
    const left = [...this.chosen].filter((c) => ids.has(c));
    this.chosen = new Set(left.length ? left : this.at ? [this.at] : []);
    this.keepSoon();
    void this.draw();
    this.tell();
  }
  get undoName(): string {
    return this.past[this.past.length - 1]?.name ?? '';
  }
  get redoName(): string {
    return this.future[this.future.length - 1]?.name ?? '';
  }
  private step(from: Step[], to: Step[]): void {
    const s = from.pop();
    if (!s) return;
    to.push({ scan: this.scan, name: s.name, at: this.at, chosen: this.chosen });
    this.lastKey = '';
    this.at = s.at;
    this.chosen = new Set(s.chosen);
    this.take(s.scan);
  }
  undo = (): void => this.step(this.past, this.future);
  redo = (): void => this.step(this.future, this.past);

  /* ---------------------------------------------------------------------- pages -- */

  get page(): Page | null {
    return this.scan.pages.find((p) => p.id === this.at) ?? null;
  }
  get some(): Page[] {
    return this.scan.pages.filter((p) => this.chosen.has(p.id));
  }
  choose(id: string, how: 'one' | 'more' | 'to' = 'one'): void {
    const list = this.scan.pages.map((p) => p.id);
    if (how === 'to' && this.at) {
      const [a, b] = [list.indexOf(this.at), list.indexOf(id)].sort((x, y) => x - y);
      this.chosen = new Set(list.slice(a, b + 1));
    } else if (how === 'more') {
      const next = new Set(this.chosen);
      if (next.has(id) && next.size > 1) next.delete(id);
      else next.add(id);
      this.chosen = next;
      this.at = next.has(id) ? id : [...next][0];
    } else {
      this.chosen = new Set([id]);
      this.at = id;
    }
    this.tell();
  }
  go(by: number): void {
    const list = this.scan.pages;
    const next = list[list.findIndex((p) => p.id === this.at) + by];
    if (next) this.choose(next.id);
  }
  /** The same change on every chosen page. */
  each(name: string, change: (p: Page) => Page, key = '', ids: ReadonlySet<string> = this.chosen): void {
    this.edit(name, (s) => ({ ...s, pages: s.pages.map((p) => (ids.has(p.id) ? change(p) : p)) }), key && `${key} ${[...ids].join()}`);
  }
  turn(by: 1 | -1 | 2): void {
    this.each(by === 1 ? 'Turn right' : by === -1 ? 'Turn left' : 'Turn upside down', (p) => turned(p, by));
  }
  remove(): void {
    const ids = this.chosen;
    const list = this.scan.pages;
    const first = list.findIndex((p) => ids.has(p.id));
    this.edit('Delete pages', (s) => ({ ...s, pages: s.pages.filter((p) => !ids.has(p.id)) }));
    const next = this.scan.pages[Math.min(first, this.scan.pages.length - 1)];
    if (next) this.choose(next.id);
  }
  /** Puts the chosen pages before another one, or at the end. */
  move(before: string | null): void {
    const ids = this.chosen;
    if (before && ids.has(before)) return;
    this.edit('Move pages', (s) => {
      const moved = s.pages.filter((p) => ids.has(p.id));
      const rest = s.pages.filter((p) => !ids.has(p.id));
      const i = before ? rest.findIndex((p) => p.id === before) : rest.length;
      const pages = [...rest.slice(0, i), ...moved, ...rest.slice(i)];
      return pages.every((p, k) => p === s.pages[k]) ? s : { ...s, pages };
    });
  }
  twice(): void {
    const ids = this.chosen;
    this.edit('Duplicate', (s) => ({ ...s, pages: s.pages.flatMap((p) => (ids.has(p.id) ? [p, { ...p, id: newPage({ file: '', width: 1, height: 1 }).id }] : [p])) }));
  }

  /** Works through a list, one after the other, with a way to stop. */
  async through<T>(text: string, list: readonly T[], run: (x: T, i: number) => Promise<void>): Promise<boolean> {
    let stopped = false;
    this.work?.stop();
    const own = { text, part: 0, stop: () => (stopped = true) };
    this.work = { ...own, stop: () => void own.stop() };
    this.tell();
    try {
      for (const [i, x] of list.entries()) {
        if (stopped || this.closed) return false;
        this.work = { text: list.length > 1 ? `${text}, ${i + 1} of ${list.length}` : text, part: i / list.length, stop: () => void own.stop() };
        this.tell();
        await run(x, i);
      }
      return true;
    } finally {
      this.work = null;
      this.tell();
    }
  }
  /** Takes pictures in as pages.  Photographs are cut to the page that is on them; what a scanner gave is only straightened. */
  async add(pictures: readonly Picture[], how: { find: boolean; look?: Look; paper?: string; before?: string | null } = { find: true }): Promise<Page[]> {
    const made: Page[] = [];
    for (const p of pictures) {
      const page = newPage({ file: '', name: p.name, width: p.width, height: p.height, dpi: p.dpi, paper: how.paper ?? '', ...(how.look ? { look: how.look } : {}) });
      const own = { ...page, file: page.id };
      await saveDocument(fileOf(own.file), p.blob);
      made.push(own);
    }
    if (!made.length) return made;
    // What is found out about them belongs to the same step.
    const step = `add ${made[0].id}`;
    this.edit('Add pages', (s) => ({ ...s, name: s.pages.length || s.name !== 'New scan' ? s.name : pictures[0].name || s.name, pages: [...s.pages, ...made] }), step);
    this.choose(made[0].id);
    await this.settle(made, how.find, step);
    return made;
  }
  /** Finds the page, straightens it and measures its bend, for pages that have just come (no step of their own in the history). */
  async settle(pages: readonly Page[], find: boolean, step: string): Promise<void> {
    await this.through('Looking at the pages', pages, async (page) => {
      let p = this.scan.pages.find((x) => x.id === page.id);
      if (!p) return;
      if (find && !p.dpi) {
        const got = await this.engine.find(p.file);
        if (got && got.sure > 0.2) p = { ...p, quad: got.quad };
      }
      const m = await this.engine.measure(p.file, { ...poseOf(p), bend: null, fine: 0, turn: 0 });
      p = { ...p, fine: Math.abs(m.fine) < 0.1 ? 0 : m.fine, bend: m.bend };
      if (m.empty) this.empty.add(p.id);
      const done = p;
      this.edit('Add pages', (s) => ({ ...s, pages: s.pages.map((x) => (x.id === done.id ? { ...x, quad: done.quad, fine: done.fine, bend: done.bend } : x)) }), step);
    });
  }
  /** Finds the page anew for the chosen ones, as a step of its own. */
  async findAgain(): Promise<void> {
    const list = this.some;
    const found = new Map<string, Partial<Page>>();
    let missed = 0;
    await this.through('Finding the page', list, async (p) => {
      const got = await this.engine.find(p.file);
      if (!got) missed++;
      const quad = got?.quad ?? WHOLE;
      const m = await this.engine.measure(p.file, { ...poseOf({ ...p, quad }), bend: null, fine: 0, turn: 0 });
      found.set(p.id, { quad, fine: Math.abs(m.fine) < 0.1 ? 0 : m.fine, bend: m.bend });
    });
    if (missed) notify(missed === 1 ? 'No page stands out in one picture; draw its corners by hand.' : `No page stands out in ${missed} pictures; draw their corners by hand.`);
    this.each('Find the page', (p) => ({ ...p, ...found.get(p.id) }));
  }
  async straighten(): Promise<void> {
    const found = new Map<string, Partial<Page>>();
    await this.through('Straightening', this.some, async (p) => {
      const m = await this.engine.measure(p.file, { ...poseOf(p), bend: null, fine: 0, turn: 0 });
      found.set(p.id, { fine: Math.abs(m.fine) < 0.1 ? 0 : m.fine, bend: m.bend });
    });
    this.each('Straighten', (p) => ({ ...p, ...found.get(p.id) }));
  }
  /** Two pages of an open book become two pages here. */
  async split(): Promise<void> {
    const places = new Map<string, number>();
    await this.through('Finding the fold', this.some, async (p) => {
      places.set(p.id, (await this.engine.gutter(p.file, { ...poseOf(p), turn: 0 })) ?? 0.5);
    });
    if (!places.size) return;
    const made: Page[] = [];
    const step = `split ${this.at} ${Date.now()}`;
    this.edit(
      'Split into two pages',
      (s) => ({
        ...s,
        pages: s.pages.flatMap((p) => {
          const at = places.get(p.id);
          if (at === undefined) return [p];
          const two = halves(p, at);
          made.push(...two);
          // Upside down, the right half comes first.
          return p.turn === 2 ? [two[1], two[0]] : two;
        }),
      }),
      step,
    );
    this.chosen = new Set(made.map((p) => p.id));
    this.at = made[0].id;
    await this.settle(made, false, step);
  }
  /** Reads a small copy in four directions; the one with the most sense is up. */
  async upright(): Promise<void> {
    const [{ recogniseWords }] = await Promise.all([import('../../lib/pdf-studio')]);
    const turns = new Map<string, 0 | 1 | 2 | 3>();
    await this.through('Finding which way is up', this.some, async (p) => {
      let [best, most] = [0 as 0 | 1 | 2 | 3, 0];
      for (const t of [0, 2, 1, 3] as const) {
        const m = await this.engine.make(p.file, { ...poseOf(p), turn: t }, { ...p.look, id: 'grey', whiten: 90 }, [], 1100);
        const words = await recogniseWords(canvasOf(m.w, m.h, new Uint8ClampedArray(m.data)), 'eng+hin');
        const worth = words.reduce((n, w) => n + (w.confidence > 60 && w.text.length > 1 ? w.text.length * (w.confidence / 100) : 0), 0);
        if (worth > most) [best, most] = [t, worth];
        // Clearly readable: the other ways need no look.
        if (worth > 150 && t === 0) break;
      }
      if (most > 12) turns.set(p.id, best);
    });
    this.each('Turn upright', (p) => {
      const t = turns.get(p.id);
      return t === undefined || t === p.turn ? p : turned(p, (((t - p.turn + 4) % 4) - ((t - p.turn + 4) % 4 === 3 ? 4 : 0)) as 1 | -1 | 2);
    });
  }

  /* ------------------------------------------------------------------- pictures -- */

  finished(p: Page, most = Infinity, fax = false): Promise<Made> {
    return this.engine.make(p.file, poseOf(p), p.look, p.wipes, most, fax);
  }
  /** Small pictures for the strip, the open page first. */
  private async draw(): Promise<void> {
    if (this.drawing) return;
    this.drawing = true;
    try {
      for (;;) {
        if (this.closed) return;
        const wanted = (p: Page) => this.thumbs.get(p.id)?.key !== lookKey(p);
        const own = this.page;
        const next = own && wanted(own) ? own : this.scan.pages.find(wanted);
        if (!next) return;
        const key = lookKey(next);
        try {
          const m = await this.finished(next, 260);
          const url = canvasOf(m.w, m.h, new Uint8ClampedArray(m.data)).toDataURL('image/jpeg', 0.8);
          this.thumbs.set(next.id, { key, url, w: m.w, h: m.h });
        } catch {
          this.thumbs.set(next.id, { key, url: '', w: 210, h: 297 });
        }
        this.tell();
      }
    } finally {
      this.drawing = false;
    }
  }

  /* -------------------------------------------------------------------- reading -- */

  /** Reads the writing on pages that have not been read as they are now.  Resolves false when it was stopped. */
  async read(pages: readonly Page[], language: Language, again = false): Promise<boolean> {
    const key = (p: Page) => `${language}|${shapeKey(p)}`;
    const list = pages.filter((p) => again || !p.words || p.read !== key(p));
    if (!list.length) return true;
    const { recogniseWords } = await import('../../lib/pdf-studio');
    return this.through('Reading', list, async (p) => {
      const now = this.scan.pages.find((x) => x.id === p.id) ?? p;
      // About 300 dots per inch read best; more only takes longer.
      const m = await this.finished({ ...now, look: now.look.id === 'photo' ? { ...now.look, id: 'grey', whiten: 80, contrast: 20 } : now.look }, 3300);
      const found = await recogniseWords(canvasOf(m.w, m.h, new Uint8ClampedArray(m.data)), language);
      const words = found.map((w): Word => ({ text: w.text, x: w.x / m.w, y: w.y / m.h, w: w.w / m.w, h: w.h / m.h, sure: Math.round(w.confidence), line: w.line, paragraph: w.paragraph }));
      this.each('Read the text', (x) => ({ ...x, words: withoutDirt(words), read: key(x) }), 'read', new Set([p.id]));
    });
  }
}
