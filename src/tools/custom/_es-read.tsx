/** Reading: pages that turn, contents, search, marks and notes, footnotes on the spot, and books that are read along. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type Book, type Entry, type Item, itemAt, pagesOf, resolved } from '../../lib/ebook/book';
import { copyText } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { Files, Frame, fixedSize, LOOK, type Look, offsetOf, pageDocument, paint, sourceUrl, THEMES, type Theme, unpaint, type Where } from './_es-frame';
import type { Colour, Desk, Highlight } from './_es-state';
import { Segmented, usePersistentState } from './_shared';
import { Pick, Slide } from './_studio';

const COLOURS: readonly (readonly [Colour, string, string])[] = [
  ['yellow', 'Yellow', '#ffe574'],
  ['green', 'Green', '#aee6b0'],
  ['blue', 'Blue', '#a9d4f7'],
  ['pink', 'Pink', '#fbbfd3'],
];
export interface ReaderKeys {
  next: () => void;
  back: () => void;
  home: () => void;
  end: () => void;
  search: () => void;
  bookmark: () => void;
  size: (by: number) => void;
  escape: () => void;
}
type To = { offset?: number; id?: string; end?: boolean };

const readLook = (v: Record<string, unknown> | undefined): Look => ({
  // Until something is chosen the paper is as bright as the app.
  theme: v?.theme === 'dark' || v?.theme === 'sepia' || v?.theme === 'light' ? v.theme : document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  size: Math.min(300, Math.max(60, Number(v?.size) || 100)),
  font: v?.font === 'serif' || v?.font === 'sans' ? v.font : '',
  line: Number(v?.line) || 0,
  margin: Number.isFinite(Number(v?.margin)) && v?.margin !== undefined ? Number(v.margin) : LOOK.margin,
  align: v?.align === 'left' || v?.align === 'justify' ? v.align : '',
  columns: v?.columns === 1 || v?.columns === 2 ? v.columns : 0,
  scroll: v?.scroll === true,
});

/** The words of a page as the reader counts them. */
const words = new WeakMap<Item, string>();
function wordsOf(files: Files, item: Item): string {
  const known = words.get(item);
  if (known !== undefined) return known;
  const doc = new DOMParser().parseFromString(item.text ?? '', 'application/xhtml+xml');
  let text: string;
  if (doc.querySelector('parsererror')) text = pageDocument(files, item).body?.textContent ?? '';
  else {
    for (const e of doc.querySelectorAll('script, iframe, object, embed, base')) e.remove();
    text = doc.body?.textContent ?? '';
  }
  words.set(item, text);
  return text;
}
interface Found {
  readonly path: string;
  readonly from: number;
  readonly to: number;
  readonly around: readonly [string, string, string];
}
function searchBook(book: Book, files: Files, query: string, most: number): Found[] {
  const out: Found[] = [];
  const plain = (t: string) =>
    t
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const wanted = plain(query.trim());
  if (wanted.length < 2) return out;
  for (const p of pagesOf(book)) {
    const text = wordsOf(files, p);
    // Letters without their accents, with the way back to where they stood.
    let folded = '';
    const back: number[] = [];
    for (let i = 0; i < text.length; i++) {
      const f = plain(text[i]);
      for (const c of f) {
        folded += c;
        back.push(i);
      }
    }
    for (let i = folded.indexOf(wanted); i >= 0; i = folded.indexOf(wanted, i + wanted.length)) {
      const [from, to] = [back[i], back[i + wanted.length - 1] + 1];
      const tidy = (t: string) => t.replace(/\s+/g, ' ');
      out.push({ path: p.path, from, to, around: [tidy(text.slice(Math.max(0, from - 40), from)).replace(/^\S*\s/, ''), tidy(text.slice(from, to)), tidy(text.slice(to, to + 60))] });
      if (out.length >= most) return out;
    }
  }
  return out;
}
/** The entry of the contents that a place belongs to. */
function entryFor(book: Book, path: string): Entry | null {
  const order = pagesOf(book).map((p) => p.path);
  const at = order.indexOf(path);
  let best: Entry | null = null;
  let where = -1;
  const go = (list: readonly Entry[]) => {
    for (const e of list) {
      const n = order.indexOf(e.href.replace(/#.*$/, ''));
      if (n >= 0 && n <= at && n > where) {
        best = e;
        where = n;
      }
      go(e.inside);
    }
  };
  go(book.toc);
  return best;
}

/* ------------------------------------------------------------------- read along -- */

interface Par {
  readonly id: string;
  readonly audio: string;
  readonly from: number;
  readonly to: number;
}
const clock = (t: string): number => {
  const s = t.trim();
  if (/ms$/.test(s)) return Number.parseFloat(s) / 1000;
  if (/min$/.test(s)) return Number.parseFloat(s) * 60;
  if (/h$/.test(s)) return Number.parseFloat(s) * 3600;
  return s
    .replace(/s$/, '')
    .split(':')
    .reduce((n, p) => n * 60 + Number(p), 0);
};
export function overlayOf(book: Book, item: Item): Par[] {
  const smil = book.items.find((i) => i.id === item.overlay);
  if (!smil?.text) return [];
  const doc = new DOMParser().parseFromString(smil.text, 'application/xml');
  return [...doc.getElementsByTagName('par')].flatMap((p) => {
    const [t, a] = [p.getElementsByTagName('text')[0], p.getElementsByTagName('audio')[0]];
    if (!t || !a) return [];
    const [path, id = ''] = resolved(smil.path, t.getAttribute('src') ?? '').split('#');
    if (path !== item.path) return [];
    return [
      {
        id,
        audio: resolved(smil.path, a.getAttribute('src') ?? ''),
        from: clock(a.getAttribute('clipBegin') ?? '0'),
        to: a.getAttribute('clipEnd') ? clock(a.getAttribute('clipEnd') ?? '') : Infinity,
      },
    ];
  });
}

/* ----------------------------------------------------------------------- parts -- */

export function Contents({ list, at, onGo, level = 0 }: { list: readonly Entry[]; at: Entry | null; onGo: (href: string) => void; level?: number }) {
  return (
    <ol class="es-toc">
      {list.map((e, i) => (
        <li key={i}>
          <button type="button" style={{ paddingLeft: `${10 + level * 14}px` }} class={e === at ? 'is-on' : ''} aria-current={e === at} disabled={!e.href} onClick={() => onGo(e.href)}>
            {e.title || 'Without a title'}
          </button>
          {e.inside.length > 0 && <Contents list={e.inside} at={at} onGo={onGo} level={level + 1} />}
        </li>
      ))}
    </ol>
  );
}
function LookPanel({ look, onLook, fixed }: { look: Look; onLook: (patch: Partial<Look>) => void; fixed: boolean }) {
  return (
    <div class="es-look" role="group" aria-label="How it looks">
      <div class="es-themes" role="radiogroup" aria-label="Paper">
        {(Object.keys(THEMES) as Theme[]).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={look.theme === t} style={{ background: THEMES[t].paper, color: THEMES[t].ink }} onClick={() => onLook({ theme: t })}>
            {THEMES[t].name}
          </button>
        ))}
      </div>
      {fixed ? (
        <Segmented
          label="Pages"
          value={look.columns === 1 ? '1' : '0'}
          onChange={(v) => onLook({ columns: Number(v) as 0 | 1 })}
          choices={[
            { value: '0', label: 'Two side by side' },
            { value: '1', label: 'One' },
          ]}
        />
      ) : (
        <>
          <Slide label="Size" value={look.size} min={60} max={300} step={5} unit="%" onChange={(size) => onLook({ size })} />
          <Pick
            label="Letters"
            value={look.font}
            options={[
              ['', 'As in the book'],
              ['serif', 'With serifs'],
              ['sans', 'Without serifs'],
            ]}
            onChange={(font) => onLook({ font })}
          />
          <Slide label="Lines apart" value={look.line} min={0} max={2.4} step={0.1} onChange={(line) => onLook({ line: line < 1 ? 0 : line })} />
          <Slide label="Margin" value={look.margin} min={8} max={160} step={4} onChange={(margin) => onLook({ margin })} />
          <Pick
            label="Edges"
            value={look.align}
            options={[
              ['', 'As in the book'],
              ['left', 'Left'],
              ['justify', 'Both sides'],
            ]}
            onChange={(align) => onLook({ align })}
          />
          <Segmented
            label="Pages"
            value={look.scroll ? 's' : String(look.columns)}
            onChange={(v) => onLook(v === 's' ? { scroll: true } : { scroll: false, columns: Number(v) as 0 | 1 | 2 })}
            choices={[
              { value: '0', label: 'Auto' },
              { value: '1', label: 'One' },
              { value: '2', label: 'Two' },
              { value: 's', label: 'Scroll' },
            ]}
          />
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------- reader -- */

interface Selected {
  readonly from: number;
  readonly to: number;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly mark: Highlight | null;
}
interface Aside {
  readonly text: string;
  readonly href: string;
  readonly far: boolean;
  readonly x: number;
  readonly y: number;
}
export function Reader({ desk, keys, onEdit }: { desk: Desk; keys: { current: ReaderKeys | null }; onEdit: (path: string, text: string) => void }) {
  const { book } = desk;
  const [look, setLook] = usePersistentState<Look>('ebook-studio:look', readLook, (v) => ({ ...v }));
  const [panel, setPanel] = useState<'' | 'toc' | 'search' | 'marks'>('toc');
  const [looking, setLooking] = useState(false);
  const [path, setPath] = useState(desk.reading.path && itemAt(book, desk.reading.path) ? desk.reading.path : (pagesOf(book)[0]?.path ?? ''));
  const [where, setWhere] = useState<Where>({ page: 0, of: 1, offset: 0 });
  const [sel, setSel] = useState<Selected | null>(null);
  const [aside, setAside] = useState<Aside | null>(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; list: Found[] } | null>(null);
  const [jumps, setJumps] = useState<{ path: string; offset: number }[]>([]);
  const [playing, setPlaying] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<Frame | null>(null);
  const files = useRef<Files | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const shine = useRef<Found | null>(null);
  const now = useRef({ path, look, where, marks: desk.reading.marks });
  now.current = { path, look, where, marks: desk.reading.marks };
  const line = useMemo(() => book.spine.filter((s) => s.linear).map((s) => book.items.find((i) => i.id === s.item)?.path ?? ''), [book]);

  const repaint = (doc: Document | null) => {
    if (!doc?.body) return;
    unpaint(doc, '');
    for (const m of now.current.marks) if (m.path === now.current.path) paint(doc, m.from, m.to, m.colour, m.id, !!m.note);
    const s = shine.current;
    if (s?.path === now.current.path) paint(doc, s.from, s.to, 'found', 'found', false);
  };
  const open = (to: string, place: To, remember = false) => {
    const [file, id] = to.split('#');
    const item = itemAt(book, file);
    if (!item || !frame.current || !files.current) return;
    if (remember) setJumps((j) => [...j.slice(-30), { path: now.current.path, offset: now.current.where.offset }]);
    setSel(null);
    setAside(null);
    const want: To = id ? { id } : place;
    if (file === now.current.path && frame.current.doc?.body?.childNodes.length && !place.end) {
      repaint(frame.current.doc);
      if (want.id) frame.current.toId(want.id);
      else frame.current.toOffset(want.offset ?? 0);
      return;
    }
    now.current.path = file;
    setPath(file);
    void frame.current.show(files.current, item, now.current.look, want);
  };
  const turn = (by: 1 | -1) => {
    setSel(null);
    setAside(null);
    if (frame.current?.step(by)) return;
    const i = line.indexOf(now.current.path);
    const next = line[i + by];
    if (next) open(next, by > 0 ? { offset: 0 } : { end: true });
  };
  const jumpBack = () => {
    const last = jumps[jumps.length - 1];
    if (!last) return;
    setJumps(jumps.slice(0, -1));
    open(last.path, { offset: last.offset });
  };

  useEffect(() => {
    const h = host.current;
    if (!h || book.fixed) return;
    const f = new Files(book);
    files.current = f;
    const listen = (doc: Document) => {
      repaint(doc);
      const at = (x: number, y: number) => ({ x: Math.max(8, Math.min(x, h.clientWidth - 250)), y: Math.max(8, Math.min(y, h.clientHeight - 60)) });
      doc.addEventListener('keydown', (e) => {
        // The studio's keys work while the book has the focus.
        const copy = new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, bubbles: true, cancelable: true });
        if (!window.dispatchEvent(copy)) e.preventDefault();
      });
      doc.addEventListener('click', (e) => {
        const target = e.target as Element | null;
        const a = target?.closest('a[href]');
        if (a) {
          e.preventDefault();
          const raw = a.getAttribute('href') ?? '';
          const to = resolved(now.current.path, raw);
          if (/^[a-z][a-z0-9+.-]*:/i.test(to)) {
            setAside({ text: to, href: to, far: true, ...at(e.clientX, e.clientY + 14) });
            return;
          }
          const [file, id] = to.split('#');
          const kind = `${a.getAttribute('epub:type') ?? a.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? ''} ${a.getAttribute('role') ?? ''}`;
          // A year is no footnote: a number counts when it is raised or in square brackets.
          const own = (a.textContent ?? '').trim();
          const small = (!!(a.closest('sup') || a.querySelector('sup')) && /^\W?[\d*†‡a-z]{1,4}\W?$/i.test(own)) || /^\[[\d*†‡]{1,3}\]$/.test(own);
          const item = itemAt(book, file);
          if (id && item && (/noteref/.test(kind) || small) && !/backlink/.test(kind)) {
            const d = new DOMParser().parseFromString(item.text ?? '', 'application/xhtml+xml');
            const e1 = d.getElementById(id);
            const box = e1?.closest('aside, li, [role="doc-footnote"], [role="doc-endnote"]') ?? (e1 && (e1.textContent ?? '').trim().length < 6 ? e1.closest('p, div, td') : e1);
            const text = (box?.textContent ?? '')
              .replace(/\s+/g, ' ')
              .replace(/\s*[↩⮌]\s*$/, '')
              .trim();
            if (text) {
              setAside({ text: text.slice(0, 1500), href: to, far: false, ...at(e.clientX, e.clientY + 14) });
              return;
            }
          }
          open(to, { offset: 0 }, true);
          return;
        }
        const m = target?.closest('mark[data-id]:not([data-mark="found"])');
        if (m) {
          const own = now.current.marks.find((x) => x.id === m.getAttribute('data-id'));
          if (own) setSel({ from: own.from, to: own.to, text: own.text, mark: own, ...at(e.clientX - 90, e.clientY + 14) });
          return;
        }
        if (!(doc.getSelection()?.isCollapsed ?? true)) return;
        setSel(null);
        setAside(null);
        setLooking(false);
        if (now.current.look.scroll) return;
        const part = e.clientX / h.clientWidth;
        if (part < 0.28) turn(book.rtl ? 1 : -1);
        else if (part > 0.72) turn(book.rtl ? -1 : 1);
      });
      const chosen = () => {
        const s = doc.getSelection();
        if (!s || s.isCollapsed || !s.rangeCount) return;
        const r = s.getRangeAt(0);
        const text = r.toString();
        if (!text.trim()) return;
        const from = offsetOf(doc, r.startContainer, r.startOffset);
        const box = r.getBoundingClientRect();
        setAside(null);
        setSel({ from, to: from + text.length, text: text.replace(/\s+/g, ' ').trim(), mark: null, ...at(box.left + box.width / 2 - 110, box.bottom + 10) });
      };
      doc.addEventListener('pointerup', () => setTimeout(chosen));
      doc.addEventListener('keyup', (e) => e.shiftKey && chosen());
      let wheel = 0;
      doc.addEventListener(
        'wheel',
        (e) => {
          if (now.current.look.scroll) return;
          e.preventDefault();
          if (Date.now() < wheel) return;
          const by = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
          if (Math.abs(by) < 6) return;
          wheel = Date.now() + 260;
          turn(by > 0 ? 1 : -1);
        },
        { passive: false },
      );
      let touch: [number, number] | null = null;
      doc.addEventListener('touchstart', (e) => {
        touch = [e.touches[0].clientX, e.touches[0].clientY];
      });
      doc.addEventListener('touchend', (e) => {
        if (!touch || now.current.look.scroll) return;
        const [dx, dy] = [e.changedTouches[0].clientX - touch[0], e.changedTouches[0].clientY - touch[1]];
        touch = null;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) turn(dx < 0 !== book.rtl ? 1 : -1);
      });
      doc.addEventListener('scroll', () => frame.current?.say());
    };
    const fr = new Frame(h, {
      ready: listen,
      moved: (w) => {
        setWhere(w);
        const own = now.current.path;
        const item = itemAt(book, own);
        const long = item ? Math.max(1, wordsOf(f, item).length) : 1;
        desk.moved(own, w.offset, w.page + 1 >= w.of ? 1 : w.offset / long);
      },
    });
    frame.current = fr;
    const item = itemAt(book, now.current.path) ?? pagesOf(book)[0];
    if (item) {
      now.current.path = item.path;
      setPath(item.path);
      void fr.show(f, item, now.current.look, { offset: desk.reading.path === item.path ? desk.reading.offset : 0 });
    }
    let size = 0;
    const watch = new ResizeObserver(() => {
      clearTimeout(size);
      size = window.setTimeout(() => fr.resize(), 120);
    });
    watch.observe(h);
    return () => {
      watch.disconnect();
      clearTimeout(size);
      audio.current?.pause();
      fr.close();
      f.close();
      frame.current = null;
      files.current = null;
    };
  }, [book]);
  useEffect(() => frame.current?.restyle(look), [look]);
  useEffect(() => repaint(frame.current?.doc ?? null), [desk.reading.marks]);

  // Reading along: the sound leads, and the words are shown as they are heard.
  const item = itemAt(book, path);
  const pars = useMemo(() => (item ? overlayOf(book, item) : []), [book, item]);
  const along = useRef<{ pars: Par[]; at: number }>({ pars, at: 0 });
  useEffect(() => {
    along.current = { pars, at: 0 };
    if (playing) void playFrom(0);
  }, [pars]);
  const playFrom = async (i: number) => {
    const p = along.current.pars[i];
    const f = files.current;
    if (!p || !f) {
      setPlaying(false);
      return;
    }
    along.current.at = i;
    audio.current ??= new Audio();
    const a = audio.current;
    const url = f.url(p.audio);
    if (a.src !== url) a.src = url;
    if (Math.abs(a.currentTime - p.from) > 0.25) a.currentTime = p.from;
    const show = () => {
      const d = frame.current?.doc;
      for (const e of d?.querySelectorAll('.-bt-spoken') ?? []) e.classList.remove('-bt-spoken');
      const own = along.current.pars[along.current.at];
      const e = own?.id ? d?.getElementById(own.id) : null;
      e?.classList.add('-bt-spoken');
      if (e && frame.current) frame.current.toId(own.id);
    };
    const past = () => {
      const own = along.current.pars[along.current.at];
      if (!own || a.currentTime < own.to - 0.02) return;
      const next = along.current.pars[along.current.at + 1];
      if (!next) return finished();
      if (next.audio !== own.audio || Math.abs(next.from - own.to) > 0.3) void playFrom(along.current.at + 1);
      else {
        along.current.at++;
        show();
      }
    };
    const finished = () => {
      a.pause();
      const next = line[line.indexOf(now.current.path) + 1];
      const n = next ? itemAt(book, next) : undefined;
      if (next && n?.overlay) open(next, { offset: 0 });
      else setPlaying(false);
    };
    a.ontimeupdate = past;
    a.onended = finished;
    show();
    try {
      await a.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
      notify('The sound of this book cannot be played here.', 'error');
    }
  };
  const playPause = () => {
    if (playing) {
      audio.current?.pause();
      setPlaying(false);
      return;
    }
    // From the first words that are on the screen.
    const d = frame.current?.doc;
    const W = host.current?.clientWidth ?? 0;
    const i = along.current.pars.findIndex((p) => {
      const e = p.id ? d?.getElementById(p.id) : null;
      const b = e?.getBoundingClientRect();
      return b ? (look.scroll ? b.bottom > 0 : b.right > 0 && b.left < W) : false;
    });
    void playFrom(Math.max(0, i));
  };

  const search = (q: string) => {
    shine.current = null;
    if (!files.current && !book.fixed) return;
    const f = files.current ?? new Files(book);
    setFound(q.trim().length > 1 ? { query: q, list: searchBook(book, f, q, 400) } : null);
  };
  const save = (colour: Colour, note = sel?.mark?.note ?? '') => {
    if (!sel) return;
    const id = sel.mark?.id ?? `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const m: Highlight = { id, path, from: sel.from, to: sel.to, text: sel.text.slice(0, 2000), colour, note, at: sel.mark?.at ?? Date.now() };
    desk.mark(m);
    frame.current?.doc?.getSelection()?.removeAllRanges();
    setSel(null);
  };
  const hint = () => {
    const f = files.current;
    const own =
      f && item
        ? wordsOf(f, item)
            .slice(where.offset, where.offset + 90)
            .replace(/\s+/g, ' ')
            .trim()
        : '';
    desk.bookmark({ path, offset: where.offset, text: own, at: Date.now() });
  };
  keys.current = {
    next: () => turn(1),
    back: () => turn(-1),
    home: () => open(path, { offset: 0 }),
    end: () => frame.current?.to(1e6),
    search: () => {
      setPanel('search');
      setTimeout(() => field.current?.select(), 30);
    },
    bookmark: hint,
    size: (by) => setLook((l) => ({ ...l, size: Math.min(300, Math.max(60, l.size + by)) })),
    escape: () => {
      setSel(null);
      setAside(null);
      setLooking(false);
    },
  };
  const entry = entryFor(book, path);
  const sizes = desk.sizes;
  const long = sizes.list.get(path) ?? 1;
  const left = item && files.current ? Math.max(0, 1 - where.offset / Math.max(1, wordsOf(files.current, item).length)) * long : 0;
  const minutes = Math.round(left / 5.7 / 220);
  const marked = desk.reading.places.some((p) => p.path === path && Math.abs(p.offset - where.offset) < 40);
  const goPart = (v: number) => {
    let n = v * sizes.all;
    for (const [p, l] of sizes.list) {
      if (n <= l) {
        const i = itemAt(book, p);
        open(p, { offset: Math.floor((n / l) * (i && files.current ? wordsOf(files.current, i).length : 0)) }, true);
        return;
      }
      n -= l;
    }
  };
  if (book.fixed) return <FixedView desk={desk} keys={keys} look={look} onLook={(p) => setLook((l) => ({ ...l, ...p }))} />;
  const marks = [...desk.reading.marks].sort((a, b) => line.indexOf(a.path) - line.indexOf(b.path) || a.from - b.from);
  return (
    <div class={`es-read${panel ? ' has-panel' : ''}`}>
      <div class="es-bar" role="toolbar" aria-label="Reading">
        <button type="button" class="button button-small button-quiet as-toggle" aria-pressed={panel === 'toc'} onClick={() => setPanel(panel === 'toc' ? '' : 'toc')}>
          Contents
        </button>
        <button type="button" class="button button-small button-quiet as-toggle" aria-pressed={panel === 'search'} onClick={() => (panel === 'search' ? setPanel('') : keys.current?.search())}>
          Search
        </button>
        <button type="button" class="button button-small button-quiet as-toggle" aria-pressed={panel === 'marks'} onClick={() => setPanel(panel === 'marks' ? '' : 'marks')}>
          Marks{desk.reading.marks.length + desk.reading.places.length ? ` (${desk.reading.marks.length + desk.reading.places.length})` : ''}
        </button>
        <span class="es-where">{entry?.title ?? ''}</span>
        {jumps.length > 0 && (
          <button type="button" class="button button-small" onClick={jumpBack}>
            Back to where I was
          </button>
        )}
        {pars.length > 0 && (
          <button type="button" class="button button-small" onClick={playPause}>
            {playing ? 'Stop reading' : 'Read along'}
          </button>
        )}
        <button type="button" class="button button-small button-quiet as-toggle" aria-pressed={marked} title="Bookmark (B)" onClick={hint}>
          Bookmark
        </button>
        <button type="button" class="button button-small button-quiet as-toggle" aria-expanded={looking} onClick={() => setLooking(!looking)}>
          Look
        </button>
      </div>
      {panel && (
        <div class="es-panel">
          {panel === 'toc' &&
            (book.toc.length ? (
              <Contents list={book.toc} at={entry} onGo={(h) => open(h, { offset: 0 }, true)} />
            ) : (
              <p class="tone-muted">This book has no contents. The editor can make them from its headings.</p>
            ))}
          {panel === 'search' && (
            <>
              <form
                class="es-search"
                onSubmit={(e) => {
                  e.preventDefault();
                  search(query);
                }}
              >
                <input ref={field} class="input" type="search" aria-label="Search in the book" placeholder="Search in the book" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
                <button type="submit" class="button button-small">
                  Search
                </button>
              </form>
              {found && (
                <>
                  <p class="tone-muted" role="status">
                    {found.list.length === 0 ? 'Not found.' : found.list.length >= 400 ? 'The first 400 places' : found.list.length === 1 ? 'One place' : `${found.list.length} places`}
                  </p>
                  <ul class="es-found">
                    {found.list.map((f) => (
                      <li key={`${f.path} ${f.from}`}>
                        <button
                          type="button"
                          onClick={() => {
                            shine.current = f;
                            open(f.path, { offset: f.from }, true);
                          }}
                        >
                          {f.around[0]}
                          <mark>{f.around[1]}</mark>
                          {f.around[2]}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
          {panel === 'marks' && (
            <>
              {!marks.length && !desk.reading.places.length && <p class="tone-muted">Select words in the book to mark them or to write a note. B sets a bookmark.</p>}
              {desk.reading.places.length > 0 && (
                <ul class="es-found" aria-label="Bookmarks">
                  {desk.reading.places.map((p) => (
                    <li key={`${p.path} ${p.offset}`}>
                      <button type="button" onClick={() => open(p.path, { offset: p.offset }, true)}>
                        <strong>Bookmark</strong> {p.text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <ul class="es-found" aria-label="Marks and notes">
                {marks.map((m) => (
                  <li key={m.id} style={{ '--mark': COLOURS.find((c) => c[0] === m.colour)?.[2] }} class="is-mark">
                    <button type="button" onClick={() => open(m.path, { offset: m.from }, true)}>
                      {m.text}
                      {m.note && <em>{m.note}</em>}
                    </button>
                  </li>
                ))}
              </ul>
              {marks.length > 0 && (
                <button
                  type="button"
                  class="button button-small"
                  onClick={() =>
                    attempt(async () => {
                      await copyText(`${book.meta.title}\n\n${marks.map((m) => `“${m.text}”${m.note ? `\n${m.note}` : ''}`).join('\n\n')}\n`);
                      notify('All marks and notes are copied.');
                    })
                  }
                >
                  Copy all
                </button>
              )}
            </>
          )}
        </div>
      )}
      <div class="es-stage" style={{ background: THEMES[look.theme].paper }}>
        <div ref={host} class="es-host" data-testid="es-page" data-path={path} data-screen={`${where.page + 1}/${where.of}`} />
        {looking && <LookPanel look={look} onLook={(p) => setLook((l) => ({ ...l, ...p }))} fixed={false} />}
        {sel && (
          <div class="es-pop" role="toolbar" aria-label="These words" style={{ left: `${sel.x}px`, top: `${sel.y}px` }}>
            {COLOURS.map(([c, name, hex]) => (
              <button
                key={c}
                type="button"
                class="es-dot"
                aria-label={`Mark ${name.toLowerCase()}`}
                title={name}
                aria-pressed={sel.mark?.colour === c}
                style={{ background: hex }}
                onClick={() => save(c)}
              />
            ))}
            <NoteButton
              value={sel.mark?.note ?? ''}
              onSave={(note) => {
                const id = sel.mark?.id ?? `m${Date.now().toString(36)}`;
                desk.mark({ id, path, from: sel.from, to: sel.to, text: sel.text.slice(0, 2000), colour: sel.mark?.colour ?? 'yellow', note, at: sel.mark?.at ?? Date.now() });
                setSel(null);
              }}
            />
            <button
              type="button"
              class="button button-small button-quiet"
              onClick={() =>
                attempt(async () => {
                  await copyText(sel.text);
                  notify('Copied.');
                  setSel(null);
                })
              }
            >
              Copy
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => onEdit(path, sel.text)}>
              Edit
            </button>
            {sel.mark && (
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() => {
                  desk.mark(null, sel.mark?.id);
                  setSel(null);
                }}
              >
                Remove
              </button>
            )}
          </div>
        )}
        {aside && (
          <div class="es-pop es-aside" role="note" style={{ left: `${aside.x}px`, top: `${aside.y}px` }}>
            <p>{aside.far ? <code>{aside.text}</code> : aside.text}</p>
            <span class="is-row">
              {aside.far ? (
                <button
                  type="button"
                  class="button button-small"
                  onClick={() =>
                    attempt(async () => {
                      await copyText(aside.href);
                      notify('Copied. It leads out of the book, to the internet.');
                      setAside(null);
                    })
                  }
                >
                  Copy the address
                </button>
              ) : (
                <button type="button" class="button button-small" onClick={() => open(aside.href, { offset: 0 }, true)}>
                  Go there
                </button>
              )}
              <button type="button" class="button button-small button-quiet" onClick={() => setAside(null)}>
                Close
              </button>
            </span>
          </div>
        )}
      </div>
      <div class="es-foot">
        <button type="button" class="button button-small button-quiet" aria-label="Page before" onClick={() => turn(-1)}>
          ‹
        </button>
        <input
          type="range"
          min={0}
          max={1000}
          aria-label="Place in the book"
          value={Math.round(desk.part * 1000)}
          aria-valuetext={`${Math.round(desk.part * 100)} per cent`}
          onChange={(e) => goPart(Number(e.currentTarget.value) / 1000)}
        />
        <button type="button" class="button button-small button-quiet" aria-label="Page after" onClick={() => turn(1)}>
          ›
        </button>
        <span role="status">
          {look.scroll ? '' : `Page ${where.page + 1} of ${where.of} in this part. `}
          {minutes > 1 ? `${minutes} minutes left in it. ` : ''}
          {Math.round(desk.part * 100)} %
        </span>
      </div>
    </div>
  );
}
function NoteButton({ value, onSave }: { value: string; onSave: (t: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => box.current?.focus(), [text === null]);
  if (text === null)
    return (
      <button type="button" class="button button-small button-quiet" onClick={() => setText(value)}>
        {value ? 'Note…' : 'Add a note…'}
      </button>
    );
  return (
    <span class="es-note">
      <textarea ref={box} class="input" rows={3} aria-label="Note" value={text} onInput={(e) => setText(e.currentTarget.value)} />
      <button type="button" class="button button-small button-primary" onClick={() => onSave(text.trim())}>
        Save the note
      </button>
    </span>
  );
}

/* --------------------------------------------------------- pages of a fixed size -- */

/** Pages that lie beside each other: a cover alone, then pairs. */
export function spreads(book: Book, single: boolean): Item[][] {
  const out: Item[][] = [];
  let open: Item[] | null = null;
  book.spine.forEach((s, i) => {
    const p = book.items.find((x) => x.id === s.item);
    if (!p) return;
    const props = s.props.map((x) => x.replace(/^rendition:/, ''));
    const alone = single || props.includes('page-spread-center');
    const begins = props.includes(book.rtl ? 'page-spread-right' : 'page-spread-left');
    const ends = props.includes(book.rtl ? 'page-spread-left' : 'page-spread-right');
    if (alone || (i === 0 && !begins)) {
      out.push([p]);
      open = null;
    } else if (open && !begins) {
      open.push(p);
      open = null;
    } else {
      out.push([p]);
      open = ends ? null : out[out.length - 1];
    }
  });
  return out;
}
function FixedView({ desk, keys, look, onLook }: { desk: Desk; keys: { current: ReaderKeys | null }; look: Look; onLook: (p: Partial<Look>) => void }) {
  const { book } = desk;
  const host = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<[number, number]>([0, 0]);
  const [panel, setPanel] = useState(false);
  const [looking, setLooking] = useState(false);
  const files = useMemo(() => new Files(book), [book]);
  useEffect(() => () => files.close(), [files]);
  const single = look.columns === 1 || box[0] < box[1] * 1.1;
  const list = useMemo(() => spreads(book, single), [book, single]);
  const at = Math.max(
    0,
    list.findIndex((s) => s.some((p) => p.path === desk.reading.path)),
  );
  const go = (i: number) => {
    const s = list[Math.max(0, Math.min(i, list.length - 1))];
    if (s) desk.moved(s[0].path, 0, s === list[list.length - 1] ? 1 : 0);
  };
  useEffect(() => {
    const h = host.current;
    if (!h) return;
    const watch = new ResizeObserver(() => setBox([h.clientWidth, h.clientHeight]));
    watch.observe(h);
    return () => watch.disconnect();
  }, []);
  keys.current = {
    next: () => go(at + 1),
    back: () => go(at - 1),
    home: () => go(0),
    end: () => go(list.length - 1),
    search: () => {},
    bookmark: () => {},
    size: () => {},
    escape: () => setLooking(false),
  };
  const shown = book.rtl ? [...(list[at] ?? [])].reverse() : (list[at] ?? []);
  const sizes = shown.map((p) => fixedSize(p) ?? [1000, 1400]);
  const wide = sizes.reduce((n, s) => n + s[0], 0) || 1;
  const high = Math.max(...sizes.map((s) => s[1]), 1);
  const scale = Math.min(box[0] / wide, box[1] / high) || 0.1;
  const number = book.spine.findIndex((s) => s.item === list[at]?.[0].id) + 1;
  const entry = entryFor(book, list[at]?.[0].path ?? '');
  return (
    <div class={`es-read${panel ? ' has-panel' : ''}`}>
      <div class="es-bar" role="toolbar" aria-label="Reading">
        <button type="button" class="button button-small button-quiet as-toggle" aria-pressed={panel} onClick={() => setPanel(!panel)}>
          Contents
        </button>
        <span class="es-where">{entry?.title ?? ''}</span>
        <button type="button" class="button button-small button-quiet as-toggle" aria-expanded={looking} onClick={() => setLooking(!looking)}>
          Look
        </button>
      </div>
      {panel && (
        <div class="es-panel">
          <Contents list={book.toc} at={entry} onGo={(h) => desk.moved(h.replace(/#.*$/, ''), 0, 0)} />
        </div>
      )}
      <div class="es-stage" style={{ background: look.theme === 'light' ? '#d9dcda' : THEMES[look.theme].paper }}>
        <div
          ref={host}
          class="es-host es-fixed"
          data-testid="es-page"
          data-path={list[at]?.map((p) => p.path).join(' ')}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const right = e.clientX > r.left + r.width / 2;
            go(at + (right !== book.rtl ? 1 : -1));
          }}
        >
          {shown.map((p, i) => (
            <FixedPage key={p.id} files={files} item={p} size={sizes[i] as [number, number]} scale={scale} />
          ))}
        </div>
        {looking && <LookPanel look={look} onLook={onLook} fixed />}
      </div>
      <div class="es-foot">
        <button type="button" class="button button-small button-quiet" aria-label="Page before" onClick={() => go(at - 1)}>
          ‹
        </button>
        <input type="range" min={0} max={Math.max(1, list.length - 1)} aria-label="Place in the book" value={at} onInput={(e) => go(Number(e.currentTarget.value))} />
        <button type="button" class="button button-small button-quiet" aria-label="Page after" onClick={() => go(at + 1)}>
          ›
        </button>
        <span role="status">
          Page {number}
          {shown.length > 1 ? ` and ${number + 1}` : ''} of {book.spine.length}
        </span>
      </div>
    </div>
  );
}
function FixedPage({ files, item, size: [w, h], scale }: { files: Files; item: Item; size: [number, number]; scale: number }) {
  const url = useMemo(() => {
    if (item.type === 'image/svg+xml') return files.url(item.path);
    return sourceUrl(pageDocument(files, item));
  }, [files, item]);
  useEffect(() => () => (item.type === 'image/svg+xml' ? undefined : URL.revokeObjectURL(url)), [url]);
  return (
    <span class="es-sheet" style={{ width: `${w * scale}px`, height: `${h * scale}px` }}>
      <iframe src={url} sandbox="allow-same-origin" title={`Page ${item.path.replace(/^.*\//, '')}`} width={w} height={h} style={{ transform: `scale(${scale})` }} tabIndex={-1} />
    </span>
  );
}
