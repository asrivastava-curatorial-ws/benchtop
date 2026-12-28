/** Font Studio's table of all letters: what there is, what is missing, and what is done to many at once. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { addGlyphs, byCode, drawn, type Font, isEmpty, nameOf, newGlyph, SETS } from '../../lib/font/model';
import { pathData } from '../../lib/vector';
import { charOf, type Desk } from './_ft-state';
import { clamp } from './_shared';
import { isTyping, keyOf } from './_studio';

type Show = 'all' | 'own' | 'empty' | 'parts' | 'nocode' | `set:${string}`;
interface Cell {
  readonly name: string;
  readonly code: number;
  /** Not in the font yet. */
  readonly ghost: boolean;
}
const SHOWS: readonly (readonly [Show, string])[] = [
  ['all', 'All letters'],
  ['own', 'Changed here'],
  ['empty', 'Not drawn yet'],
  ['parts', 'Made of others'],
  ['nocode', 'Without a character'],
];
const hex = (c: number) => `U+${c.toString(16).toUpperCase().padStart(4, '0')}`;

function cellsOf(f: Font, show: Show, search: string): Cell[] {
  const cell = (n: string): Cell => ({ name: n, code: f.glyphs[n].codes[0] ?? -1, ghost: false });
  let list: Cell[];
  if (show.startsWith('set:')) {
    const have = byCode(f);
    const set = SETS.find((s) => s.id === show.slice(4));
    list = (set?.codes ?? []).map((c) => {
      const n = have.get(c);
      return n ? cell(n) : { name: nameOf(c), code: c, ghost: true };
    });
  } else
    list = f.order
      .filter((n) => {
        const g = f.glyphs[n];
        if (show === 'own') return g.own && !isEmpty(g);
        if (show === 'empty') return isEmpty(g) && g.codes.some((c) => c > 0x20 && c !== 0xa0);
        if (show === 'parts') return g.parts.length > 0;
        if (show === 'nocode') return !g.codes.length && n !== '.notdef';
        return true;
      })
      .map(cell);
  const q = search.trim();
  if (!q) return list;
  const one = [...q].length === 1 ? (q.codePointAt(0) as number) : /^(?:U\+|0x|uni)([0-9a-f]{4,6})$/i.exec(q) ? Number.parseInt(q.replace(/^(?:U\+|0x|uni)/i, ''), 16) : -1;
  return list.filter((c) => (one >= 0 && (c.code === one || (!c.ghost && f.glyphs[c.name].codes.includes(one)))) || (one < 0 && c.name.toLowerCase().includes(q.toLowerCase())));
}

const W = 78;
const H = 92;

/** One letter, drawn as it stands in its width. */
export function LetterShape({ font, name, w, h }: { font: Font; name: string; w: number; h: number }) {
  const d = drawn(font, name);
  const g = font.glyphs[name];
  const { ascender, descender } = font.lines;
  const tall = Math.max(1, ascender - descender) * 1.12;
  const wide = Math.max(1, g?.width ?? 0, d.box?.w ?? 0);
  const k = Math.min(h / tall, w / wide);
  const path = useMemo(() => pathData(d.paths, 1), [d]);
  const x = (w - (g?.width ?? 0) * k) / 2;
  const y = h - (h - tall * k) / 2 + descender * 1.06 * k;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <path d={path} transform={`matrix(${k} 0 0 ${-k} ${x} ${y})`} />
    </svg>
  );
}

export function LettersView({ desk, onOpen }: { desk: Desk; onOpen: (name: string) => void }) {
  const f = desk.font;
  const [show, setShow] = useState<Show>('all');
  const [search, setSearch] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [top, setTop] = useState(0);
  const anchor = useRef('');
  const cells = useMemo(() => cellsOf(f, show, search), [f, show, search]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const across = Math.max(1, Math.floor((size.w - 12) / W));
  const rows = Math.ceil(cells.length / across);
  const first = Math.max(0, Math.floor(top / H) - 1);
  const last = Math.min(rows, Math.ceil((top + size.h) / H) + 1);
  const at = cells.findIndex((c) => c.name === desk.at && !c.ghost);
  // The open letter is in sight when the table comes up, and when it is another one.
  useEffect(() => {
    const el = box.current;
    if (!el || at < 0) return;
    const y = Math.floor(at / across) * H;
    if (y < el.scrollTop || y + H > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, y - el.clientHeight / 2 + H / 2);
  }, [desk.at, show, search]);

  const count = (s: Show) => {
    if (s.startsWith('set:')) {
      const have = byCode(f);
      const set = SETS.find((x) => x.id === s.slice(4)) as (typeof SETS)[number];
      const n = set.codes.filter((c) => have.has(c) && !isEmpty(f.glyphs[have.get(c) as string])).length;
      return `${n}/${set.codes.length}`;
    }
    return String(cellsOf(f, s, '').length);
  };
  const add = (c: Cell) => {
    desk.edit('New letter', (x) => addGlyphs(x, [newGlyph(c.name, { codes: [c.code], width: Math.round(x.upm * 0.6) })]));
    desk.choose(c.name);
  };
  const click = (c: Cell, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    if (c.ghost) return;
    if (e.shiftKey && anchor.current) {
      const [a, b] = [cells.findIndex((x) => x.name === anchor.current), cells.indexOf(c)].sort((p, q) => p - q);
      desk.pick([
        ...desk.picked,
        ...cells
          .slice(Math.max(0, a), b + 1)
          .filter((x) => !x.ghost)
          .map((x) => x.name),
      ]);
    } else if (e.ctrlKey || e.metaKey) {
      const next = new Set(desk.picked.size ? desk.picked : [desk.at]);
      if (next.has(c.name)) next.delete(c.name);
      else next.add(c.name);
      desk.pick(next);
      anchor.current = c.name;
    } else {
      anchor.current = c.name;
      desk.picked = new Set();
    }
    desk.choose(c.name);
  };
  const keys = (e: KeyboardEvent) => {
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across, Home: -Infinity, End: Infinity } as Record<string, number>)[e.key];
    if (step !== undefined && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const to = clamp((at === -1 ? 0 : at) + step, 0, Math.max(0, cells.length - 1));
      const c = cells[to];
      if (c && !c.ghost) click(c, e.shiftKey ? { shiftKey: true, ctrlKey: false, metaKey: false } : { shiftKey: false, ctrlKey: false, metaKey: false });
    } else if (e.key === 'Enter' && at >= 0) {
      e.preventDefault();
      onOpen(desk.at);
    } else if (e.key === 'Escape') desk.pick([]);
  };
  const all = useRef(() => {});
  all.current = () => desk.pick(cells.filter((c) => !c.ghost).map((c) => c.name));
  useEffect(() => {
    // Wherever the focus is: all letters, not all words of the page.
    const d = (e: KeyboardEvent) => {
      if (keyOf(e) !== 'Ctrl+A' || isTyping(e) || e.defaultPrevented || !box.current?.isConnected) return;
      e.preventDefault();
      all.current();
    };
    addEventListener('keydown', d);
    return () => removeEventListener('keydown', d);
  }, []);
  const missing = cells.filter((c) => c.ghost);
  return (
    <div class="ft-letters">
      <nav class="ft-shows" aria-label="Which letters">
        {[...SHOWS, null, ...SETS.map((s): readonly [Show, string] => [`set:${s.id}`, s.name])].map((s) =>
          s ? (
            <button key={s[0]} type="button" class="ft-show" aria-pressed={show === s[0]} title={SETS.find((x) => `set:${x.id}` === s[0])?.about} onClick={() => setShow(s[0])}>
              <span>{s[1]}</span>
              <small>{count(s[0])}</small>
            </button>
          ) : (
            <hr key="line" />
          ),
        )}
      </nav>
      <div class="ft-table">
        <div class="ft-bar">
          <input class="input" type="search" aria-label="Find a letter" placeholder="a, Aacute or U+0915" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
          <span class="ft-note" aria-live="polite">
            {desk.picked.size > 1 ? `${desk.picked.size} chosen` : `${cells.length - missing.length} letters`}
            {missing.length > 0 && `, ${missing.length} missing`}
          </span>
          {missing.length > 0 && (
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                desk.edit('New letters', (x) =>
                  addGlyphs(
                    x,
                    missing.map((c) => newGlyph(c.name, { codes: [c.code], width: Math.round(x.upm * 0.6) })),
                  ),
                )
              }
            >
              Add the missing {missing.length === 1 ? 'one' : missing.length}
            </button>
          )}
        </div>
        <div
          class="ft-grid"
          ref={box}
          role="listbox"
          aria-label="Letters"
          aria-multiselectable="true"
          aria-activedescendant={at >= 0 ? `ft-cell-${at}` : undefined}
          tabIndex={0}
          data-testid="ft-grid"
          onScroll={(e) => setTop(e.currentTarget.scrollTop)}
          onKeyDown={keys}
        >
          <div style={{ height: `${rows * H + 8}px`, position: 'relative' }}>
            {cells.slice(first * across, last * across).map((c, i) => {
              const k = first * across + i;
              const g = c.ghost ? null : f.glyphs[c.name];
              const picked = desk.picked.size ? desk.picked.has(c.name) : c.name === desk.at;
              return (
                <div
                  key={c.name}
                  id={`ft-cell-${k}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={!c.ghost && picked}
                  class={`ft-cell${c.ghost ? ' is-ghost' : ''}${c.name === desk.at && !c.ghost ? ' is-open' : ''}`}
                  style={{ transform: `translate(${(k % across) * W + 6}px, ${Math.floor(k / across) * H + 4}px)`, ...(g?.mark ? { '--mark': g.mark } : {}) }}
                  title={`${c.name}${c.code >= 0 ? `  ${hex(c.code)}` : ''}${c.ghost ? '\nMissing: click to add it' : ''}`}
                  onClick={(e) => (c.ghost ? add(c) : click(c, e))}
                  onDblClick={() => !c.ghost && onOpen(c.name)}
                >
                  {g && !isEmpty(g) ? (
                    <LetterShape font={f} name={c.name} w={W - 10} h={H - 28} />
                  ) : (
                    <span class="ft-ghost">{c.code > 0x20 ? `${/^\p{M}/u.test(String.fromCodePoint(c.code)) ? '◌' : ''}${String.fromCodePoint(c.code)}` : ''}</span>
                  )}
                  <small>{g ? (charOf(g) && c.name.startsWith('uni') ? charOf(g) : c.name) : c.name}</small>
                  {(c.ghost || (g && isEmpty(g))) && <span class="visually-hidden">{c.ghost ? 'missing' : 'not drawn'}</span>}
                </div>
              );
            })}
          </div>
          {!cells.length && <p class="ft-nothing">{search ? 'No letter of that name or character is in this list.' : 'There is no such letter in this font.'}</p>}
        </div>
      </div>
    </div>
  );
}
