/** Font Studio's font at work: history, what is chosen, and the file that was opened. */

import { writeFont } from '../../lib/font/engine';
import { byCode, changeGlyph, type Font, type Glyph, nameOf, newFont, SETS } from '../../lib/font/model';
import { type Air, airOf } from '../../lib/font/spacing';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import type { SubPath } from '../../lib/vector';

export interface Listed {
  id: string;
  name: string;
  letters: number;
  changed: number;
}
interface Step {
  font: Font;
  name: string;
  at: string;
}
const LIST = 'font-studio:fonts';
const keyOf = (id: string) => `font-studio:font:${id}`;
export const listFonts = async (): Promise<Listed[]> => ((await loadDocument<Listed[]>(LIST)) ?? []).filter((x) => typeof x?.id === 'string').sort((a, b) => b.changed - a.changed);
const isFont = (f: unknown): f is Font => !!f && (f as Font).v === 1 && Array.isArray((f as Font).order) && typeof (f as Font).glyphs === 'object';

/** A picture behind the letter that is being drawn. */
export interface Behind {
  readonly image: ImageBitmap;
  readonly x: number;
  readonly y: number;
  /** Units for one of its points. */
  readonly k: number;
  readonly seen: number;
}

export class Desk {
  font: Font;
  /** The letter that is open. */
  at: string;
  picked: ReadonlySet<string> = new Set();
  /** Points of the open letter that are chosen, as "line:point". */
  nodes: ReadonlySet<string> = new Set();
  /** Behind letters: by the letter's name. */
  behind = new Map<string, Behind>();
  text = 'nonnoon HAMBURGEFONTS hamburgefonts';
  /** The pair whose distance is being set: how many letters stand before the gap, or -1. */
  gap = -1;
  base: Uint8Array | null = null;
  ready: Promise<void>;
  changed = 0;
  private past: Step[] = [];
  private future: Step[] = [];
  private lastKey = '';
  private readonly listeners = new Set<() => void>();
  private timer = 0;
  private closed = false;
  private asked = false;
  /** The font as a file, for as long as nothing changes. */
  private made: { font: Font; kind: string; file: Promise<Uint8Array> } | null = null;

  constructor(
    font: Font,
    base: Uint8Array | null = null,
    private listed = false,
  ) {
    this.font = font;
    this.base = base;
    const letter = (n: string) => font.glyphs[n].codes.some((c) => /\p{L}/u.test(String.fromCodePoint(c)));
    this.at = byCode(font).get(0x61) ?? font.order.find(letter) ?? font.order.find((n) => n !== '.notdef') ?? font.order[0];
    this.ready =
      base || !font.base
        ? Promise.resolve()
        : loadDocument<Uint8Array>(font.base).then((b) => {
            this.base = b ?? null;
            this.tell();
          });
  }
  static async open(id: string): Promise<Desk | null> {
    const f = await loadDocument<Font>(keyOf(id));
    return isFont(f) ? new Desk(f, null, true) : null;
  }
  static async remove(id: string): Promise<void> {
    const f = await loadDocument<Font>(keyOf(id));
    if (f?.base) await saveDocument(f.base, null);
    await saveDocument(keyOf(id), null);
    await saveDocument(
      LIST,
      (await listFonts()).filter((x) => x.id !== id),
    );
  }
  static fresh = (): Desk => new Desk(newFont('My Font', (SETS.find((s) => s.id === 'basic') as (typeof SETS)[number]).codes));
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    await this.keep();
    this.listeners.clear();
  }
  listen(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  tell(): void {
    if (this.asked) return;
    this.asked = true;
    queueMicrotask(() => {
      this.asked = false;
      for (const f of this.listeners) f();
    });
  }
  async keep(): Promise<void> {
    if (!this.listed && !this.past.length && !this.font.base) return;
    const first = !this.listed;
    this.listed = true;
    if (first && this.font.base && this.base) await saveDocument(this.font.base, this.base);
    await saveDocument(keyOf(this.font.id), this.font);
    const own: Listed = {
      id: this.font.id,
      name: `${this.font.info.family} ${this.font.info.style}`.trim(),
      letters: this.font.order.length,
      changed: this.changed || Date.now(),
    };
    await saveDocument(LIST, [own, ...(await listFonts()).filter((x) => x.id !== own.id)]);
  }
  private keepSoon(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.keep(), 900);
  }

  /* -------------------------------------------------------------------- history -- */

  /** One step of the history; changes with the same key grow together. */
  edit(name: string, change: (f: Font) => Font, key = ''): void {
    const next = change(this.font);
    if (next === this.font) return;
    if (!key || key !== this.lastKey) {
      this.past.push({ font: this.font, name, at: this.at });
      if (this.past.length > 200) this.past.shift();
    }
    this.lastKey = key;
    this.future = [];
    this.take(next);
  }
  /** Ends a run of changes: the next one is a step of its own. */
  settle(): void {
    this.lastKey = '';
  }
  private take(f: Font): void {
    this.font = f;
    this.changed = Date.now();
    if (!f.glyphs[this.at]) this.at = f.order[0];
    if ([...this.picked].some((n) => !f.glyphs[n])) this.picked = new Set([...this.picked].filter((n) => f.glyphs[n]));
    this.nodes = keptNodes(f.glyphs[this.at], this.nodes);
    this.keepSoon();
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
    to.push({ font: this.font, name: s.name, at: this.at });
    this.lastKey = '';
    if (s.at !== this.at) this.nodes = new Set();
    this.at = s.at;
    this.take(s.font);
  }
  undo = (): void => this.step(this.past, this.future);
  redo = (): void => this.step(this.future, this.past);

  /* -------------------------------------------------------------------- letters -- */

  get glyph(): Glyph {
    return this.font.glyphs[this.at];
  }
  choose(name: string): void {
    if (!this.font.glyphs[name]) return;
    this.at = name;
    this.nodes = new Set();
    this.lastKey = '';
    this.tell();
  }
  /** The letter before or after, as they stand in the font. */
  go(by: number): void {
    const o = this.font.order;
    this.choose(o[(o.indexOf(this.at) + by + o.length) % o.length]);
  }
  pick(names: Iterable<string>): void {
    this.picked = new Set(names);
    this.tell();
  }
  pickNodes(keys: Iterable<string>): void {
    this.nodes = new Set(keys);
    this.tell();
  }
  /** Those chosen in the table, or the open one. */
  get chosen(): string[] {
    return this.picked.size ? this.font.order.filter((n) => this.picked.has(n)) : [this.at];
  }
  draw(name: string, change: (g: Glyph) => Glyph, key = ''): void {
    this.edit(name, (f) => changeGlyph(f, this.at, change), key);
  }
  drawPaths(name: string, change: (p: readonly SubPath[]) => readonly SubPath[], key = ''): void {
    this.draw(
      name,
      (g) => {
        const paths = change(g.paths);
        return paths === g.paths ? g : { ...g, paths };
      },
      key,
    );
  }
  nameFor = (code: number): string => byCode(this.font).get(code) ?? nameOf(code);
  get air(): Air {
    return airOf(this.font);
  }
  /** The font as a file; made anew only when something has changed. */
  file(kind: 'ttf' | 'otf' = this.font.baseKind || 'ttf'): Promise<Uint8Array> {
    if (this.made?.font === this.font && this.made.kind === kind) return this.made.file;
    const font = this.font;
    const file = this.ready.then(() => {
      if (font.base && !this.base) throw new Error('The font file that was opened is no longer kept. Open it once more.');
      return writeFont(font, this.base, kind);
    });
    this.made = { font, kind, file };
    file.catch(() => {
      this.made = null;
    });
    return file;
  }
}
function keptNodes(g: Glyph | undefined, nodes: ReadonlySet<string>): ReadonlySet<string> {
  if (!nodes.size) return nodes;
  const left = [...nodes].filter((k) => {
    const [p, n] = k.split(':').map(Number);
    return !!g?.paths[p]?.nodes[n];
  });
  return left.length === nodes.size ? nodes : new Set(left);
}
/** The character of a letter, for showing it. */
export const charOf = (g: Glyph): string => {
  const c = g.codes.find((x) => x > 0x20);
  return c === undefined ? '' : String.fromCodePoint(c);
};
export const slugOf = (f: Font): string => `${f.info.family}-${f.info.style}`.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'font';
