/** Datasheet library: keep component PDFs on this computer with part numbers, makers and tags, search inside every page, and read them here. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { loadDocument, saveDocument, uid, useDocument } from '../../lib/kv-store';
import { openPdf, renderPage } from '../../lib/pdf-render';
import { pickFiles, saveFile } from '../../platform';
import { defineWorkspaceTool } from '../types';
import { Sure } from './_shared';

export interface Sheet {
  readonly id: string;
  name: string;
  part: string;
  maker: string;
  category: string;
  tags: string;
  notes: string;
  pages: number;
  size: number;
  added: string;
}

const CATEGORIES = ['Microcontroller', 'Sensor', 'Power', 'Op-amp / analogue', 'Logic', 'Discrete', 'Motor / driver', 'Display', 'Communication', 'Connector', 'Mechanical', 'Other'];

/** Pulls a likely part number out of a datasheet's first page or its file name. */
export function guessPart(text: string, fileName: string): string {
  const fromName = /([A-Z]{1,5}[-]?\d{2,6}[A-Z0-9-]*)/i.exec(fileName.replace(/\.pdf$/i, ''))?.[1];
  const fromText = /\b([A-Z]{2,5}\d{2,5}[A-Z0-9-]{0,8})\b/.exec(text)?.[1];
  return (fromName ?? fromText ?? fileName.replace(/\.pdf$/i, '')).toUpperCase();
}

const MAKERS = [
  'Texas Instruments',
  'STMicroelectronics',
  'Microchip',
  'Analog Devices',
  'NXP',
  'Infineon',
  'ON Semiconductor',
  'onsemi',
  'Espressif',
  'Nordic',
  'Renesas',
  'Vishay',
  'Bosch',
  'Maxim',
  'Toshiba',
  'ROHM',
  'Diodes Incorporated',
  'Nexperia',
  'Raspberry Pi',
  'Silicon Labs',
  'Allegro',
  'Murata',
  'TDK',
];
export const guessMaker = (text: string): string => MAKERS.find((m) => text.toLowerCase().includes(m.toLowerCase())) ?? '';

export interface Hit {
  readonly id: string;
  readonly page: number;
  readonly snippet: string;
}

/** Finds every query word (all must appear on the page); returns page hits with a snippet. */
export function searchPages(texts: Record<string, string[]>, query: string, limit = 200): Hit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: Hit[] = [];
  for (const [id, pages] of Object.entries(texts)) {
    pages.forEach((page, i) => {
      const lower = page.toLowerCase();
      if (!words.every((w) => lower.includes(w))) return;
      const at = lower.indexOf(words[0] as string);
      hits.push({ id, page: i + 1, snippet: `${at > 60 ? '…' : ''}${page.slice(Math.max(0, at - 60), at + 140).replace(/\s+/g, ' ')}…` });
    });
    if (hits.length >= limit) break;
  }
  return hits.slice(0, limit);
}

function PageView({ id, page, onPages }: { id: string; page: number; onPages: (n: number) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void (async () => {
      const bytes = await loadDocument<Uint8Array>(`datasheet-file:${id}`);
      if (!bytes || !live) return setError('The file is missing from the library.');
      const { doc, close } = await openPdf(bytes);
      try {
        onPages(doc.numPages);
        const canvas = await renderPage(doc, Math.min(doc.numPages, Math.max(1, page)), 1.4);
        canvas.style.width = '100%';
        if (live && host.current) {
          host.current.replaceChildren(canvas);
          setError('');
        }
      } finally {
        await close();
      }
    })().catch((e: unknown) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [id, page]);
  return (
    <>
      {error && <p class="tool-note is-warning">{error}</p>}
      <div ref={host} class="ds-page" data-testid="ds-page" />
    </>
  );
}

function DatasheetLibrary() {
  const [sheets, setSheets, ready] = useDocument<Sheet[]>(
    'datasheet-index',
    () => [],
    (v) => (Array.isArray(v) ? (v as Sheet[]) : null),
  );
  const [texts, setTexts] = useState<Record<string, string[]>>({});
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [open, setOpen] = useState<{ id: string; page: number } | null>(null);
  const [pages, setPages] = useState(1);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void Promise.all(sheets.map(async (s) => [s.id, (await loadDocument<string[]>(`datasheet-text:${s.id}`)) ?? []] as const)).then((pairs) => live && setTexts(Object.fromEntries(pairs)));
    return () => {
      live = false;
    };
  }, [ready, sheets.length]);
  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    return sheets.filter((s) => (!category || s.category === category) && (!q || `${s.part} ${s.name} ${s.maker} ${s.tags} ${s.notes}`.toLowerCase().includes(q)));
  }, [sheets, query, category]);
  const hits = useMemo(
    () => (query.trim().length >= 2 ? searchPages(category ? Object.fromEntries(Object.entries(texts).filter(([id]) => sheets.find((s) => s.id === id)?.category === category)) : texts, query) : []),
    [texts, query, category, sheets],
  );
  if (!ready) return <p class="ws-muted">Opening…</p>;

  const add = async () => {
    const files = await pickFiles('.pdf,application/pdf');
    const added: Sheet[] = [];
    for (const f of files) {
      setBusy(`Reading ${f.name}…`);
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const { doc, close } = await openPdf(bytes);
        const pageTexts: string[] = [];
        try {
          for (let i = 1; i <= Math.min(doc.numPages, 400); i++) {
            const page = await doc.getPage(i);
            const content = await page.getTextContent();
            pageTexts.push(content.items.map((it) => ('str' in it ? it.str : '')).join(' '));
            page.cleanup();
          }
        } finally {
          await close();
        }
        const id = uid();
        await saveDocument(`datasheet-file:${id}`, bytes);
        await saveDocument(`datasheet-text:${id}`, pageTexts);
        const first = pageTexts.slice(0, 2).join(' ');
        added.push({
          id,
          name: f.name,
          part: guessPart(first, f.name),
          maker: guessMaker(first),
          category: 'Other',
          tags: '',
          notes: '',
          pages: pageTexts.length,
          size: f.size,
          added: new Date().toLocaleDateString('en-CA'),
        });
        setTexts((t) => ({ ...t, [id]: pageTexts }));
      } catch (e) {
        setBusy(`${f.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (added.length) setSheets((all) => [...added, ...all]);
    setBusy(added.length ? `Added ${added.length} datasheet${added.length === 1 ? '' : 's'}.` : busy);
  };
  const edit = (id: string, patch: Partial<Sheet>) => setSheets(sheets.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const current = open ? sheets.find((s) => s.id === open.id) : undefined;

  return (
    <section class="ws" data-testid="datasheet-library">
      <aside class="ws-side">
        <button type="button" class="button" data-testid="ds-add" onClick={() => void add()}>
          Add PDFs…
        </button>
        <input type="search" value={query} placeholder="Part, maker, tag or any text inside" aria-label="Search datasheets" onInput={(e) => setQuery(e.currentTarget.value)} data-testid="ds-search" />
        <select value={category} aria-label="Category" onChange={(e) => setCategory(e.currentTarget.value)}>
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        {busy && <p class="ws-muted">{busy}</p>}
        <ul class="ws-tree" data-testid="ds-list">
          {filtered.map((s) => (
            <li key={s.id}>
              <button type="button" class={open?.id === s.id ? 'is-active' : ''} onClick={() => setOpen({ id: s.id, page: 1 })}>
                <strong>{s.part}</strong> <span class="ws-muted">{s.maker || s.name}</span>
              </button>
            </li>
          ))}
        </ul>
        {!sheets.length && <p class="ws-muted">Add the PDFs you use; they are copied into Benchtop's storage on this computer and their text is indexed for search.</p>}
      </aside>
      <div class="ws-main">
        {hits.length > 0 && (
          <details open={!open} data-testid="ds-hits">
            <summary>
              {hits.length} page{hits.length === 1 ? '' : 's'} mention “{query}”
            </summary>
            <ul class="ws-tree">
              {hits.slice(0, 60).map((h) => (
                <li key={`${h.id}-${h.page}`}>
                  <button type="button" onClick={() => setOpen({ id: h.id, page: h.page })}>
                    <strong>{sheets.find((s) => s.id === h.id)?.part}</strong> p. {h.page}: <span class="ws-muted">{h.snippet}</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        {current && open ? (
          <>
            <div class="ws-grid2">
              <label>
                Part number
                <input class="mono" value={current.part} onInput={(e) => edit(current.id, { part: e.currentTarget.value })} />
              </label>
              <label>
                Maker
                <input value={current.maker} onInput={(e) => edit(current.id, { maker: e.currentTarget.value })} />
              </label>
              <label>
                Category
                <select value={current.category} onChange={(e) => edit(current.id, { category: e.currentTarget.value })}>
                  {CATEGORIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                Tags
                <input value={current.tags} placeholder="e.g. i2c, 3.3V, stock: drawer 4" onInput={(e) => edit(current.id, { tags: e.currentTarget.value })} />
              </label>
            </div>
            <label>
              Notes
              <textarea rows={2} value={current.notes} onInput={(e) => edit(current.id, { notes: e.currentTarget.value })} />
            </label>
            <div class="ws-toolbar">
              <button type="button" class="button button-small" disabled={open.page <= 1} onClick={() => setOpen({ ...open, page: open.page - 1 })}>
                ◀
              </button>
              <span>
                Page {open.page} of {pages}
              </span>
              <button type="button" class="button button-small" disabled={open.page >= pages} onClick={() => setOpen({ ...open, page: open.page + 1 })}>
                ▶
              </button>
              <span class="grow ws-muted">
                {current.name} · {(current.size / 1e6).toFixed(1)} MB · added {current.added}
              </span>
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={async () => {
                  const bytes = await loadDocument<Uint8Array>(`datasheet-file:${current.id}`);
                  if (bytes) await saveFile(current.name, bytes, 'application/pdf');
                }}
              >
                Save a copy
              </button>
              <Sure
                class="button button-small button-quiet"
                sure="Remove from the library?"
                onConfirm={() => {
                  void saveDocument(`datasheet-file:${current.id}`, null);
                  void saveDocument(`datasheet-text:${current.id}`, null);
                  setSheets(sheets.filter((s) => s.id !== current.id));
                  setOpen(null);
                }}
              >
                Remove
              </Sure>
            </div>
            <PageView id={open.id} page={open.page} onPages={setPages} />
          </>
        ) : (
          <p class="ws-muted">{sheets.length ? 'Choose a datasheet, or search across all of them.' : 'No datasheets yet.'}</p>
        )}
      </div>
    </section>
  );
}

export default defineWorkspaceTool(DatasheetLibrary);
