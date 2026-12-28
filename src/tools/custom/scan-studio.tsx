/** Scan Studio: paper into clean, searchable documents, from a scanner, a camera, a phone or files. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { LOOKS, type Look } from '../../lib/scan/clean';
import { picturesOf } from '../../lib/scan/engine';
import { type Page, textOf } from '../../lib/scan/model';
import { WHOLE } from '../../lib/scan/pix';
import { PAPERS } from '../../lib/scan/warp';
import { copyText, pickFiles } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { CameraDialog, ExportDialog, LANGUAGES, PhoneDialog, ScannerDialog, ScansDialog } from './_sc-dialogs';
import { CutView, PageView, type Zoom } from './_sc-stage';
import { Desk, type Language, type View } from './_sc-state';
import { Segmented } from './_shared';
import { Check, Dialog, isTyping, keyOf, type Menu, MenuBar, OwnWindow, Pick, Slide, Splitter } from './_studio';

type Window = 'scans' | 'scanner' | 'camera' | 'phone' | 'export' | 'keys' | null;
const ACCEPT = 'image/*,.pdf,.tif,.tiff,.heic,.heif,.webp,.avif,.bmp';

function ScanStudio() {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [, again] = useState(0);
  const [win, setWin] = useState<Window>(null);
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [wiping, setWiping] = useState(false);
  const [language, setLanguage] = useState<Language>('eng');
  const [side, setSide] = useState(290);
  const [before, setBefore] = useState<string | null | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const waiting = useRef<File[]>([]);
  const tabbed = useRef(false);

  const use = (d: Desk) => {
    void saveDocument('scan-studio:last', d.scan.id);
    const hook = globalThis as { __benchtopScan?: Desk };
    if ('__benchtopScan' in globalThis) hook.__benchtopScan = d;
    setDesk(d);
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      const last = await loadDocument<string>('scan-studio:last');
      const d = (last && (await Desk.open(last))) || Desk.fresh('New scan');
      if (live) use(d);
      else void d.close();
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!desk) return;
    const off = desk.listen(() => again((n) => n + 1));
    return () => {
      off();
      void desk.close();
    };
  }, [desk]);

  const bring = async (files: readonly File[]) => {
    if (!desk) {
      waiting.current.push(...files);
      return;
    }
    const all: Awaited<ReturnType<typeof picturesOf>> = [];
    const whole = await desk.through('Opening', files, async (f) => {
      try {
        all.push(...(await picturesOf(f.name, new Uint8Array(await f.arrayBuffer()), f.type)));
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    });
    if (whole && all.length) await desk.add(all, { find: true });
  };
  useIncomingFiles((files) => void attempt(() => bring(files)));
  useEffect(() => {
    if (desk && waiting.current.length) void attempt(() => bring(waiting.current.splice(0)));
  }, [desk]);
  const openFiles = () => attempt(async () => bring(await pickFiles(ACCEPT)));
  const paste = () =>
    attempt(async () => {
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const i of items) {
        const type = i.types.find((t) => t.startsWith('image/'));
        if (type) files.push(new File([await i.getType(type)], 'Pasted.png', { type }));
      }
      if (!files.length) throw new Error('There is no picture in the clipboard.');
      await bring(files);
    });

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (!desk || win || e.defaultPrevented || isTyping(e)) return;
    if (root.current && !root.current.isConnected) return;
    const el = e.target instanceof Element ? e.target.closest('button, a, summary, input, [role="button"], [role="separator"], [role="slider"]') : null;
    if (el && tabbed.current && (e.key === ' ' || e.key === 'Enter')) return;
    if (el?.matches('input, [role="separator"], [role="slider"]') && e.key.startsWith('Arrow')) return;
    const has = !!desk.page;
    const run: Record<string, () => unknown> = {
      ArrowDown: () => desk.go(1),
      ArrowUp: () => desk.go(-1),
      PageDown: () => desk.go(1),
      PageUp: () => desk.go(-1),
      Delete: () => has && desk.remove(),
      Backspace: () => has && desk.remove(),
      R: () => has && desk.turn(1),
      L: () => has && desk.turn(-1),
      '1': () => view('cut'),
      '2': () => view('page'),
      '3': () => view('text'),
      F: () => has && attempt(() => desk.findAgain()),
      W: () => setWiping((v) => !v),
      '+': () => setZoom((z) => (z === 'fit' ? 1.5 : Math.min(6, z * 1.5))),
      '=': () => setZoom((z) => (z === 'fit' ? 1.5 : Math.min(6, z * 1.5))),
      '-': () => setZoom((z) => (z === 'fit' || z <= 1.01 ? 'fit' : z / 1.5)),
      '0': () => setZoom('fit'),
      'Ctrl+A': () => {
        desk.chosen = new Set(desk.scan.pages.map((p) => p.id));
        desk.tell();
      },
      'Ctrl+Z': desk.undo,
      'Ctrl+Shift+Z': desk.redo,
      'Ctrl+Y': desk.redo,
      'Ctrl+O': openFiles,
      'Ctrl+V': paste,
      'Ctrl+D': () => has && desk.twice(),
      'Ctrl+Shift+E': () => has && setWin('export'),
      Escape: () => setWiping(false),
      F1: () => setWin('keys'),
    };
    const f = run[keyOf(e)];
    if (!f) return;
    e.preventDefault();
    f();
  };
  useEffect(() => {
    const d = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbed.current = true;
      keys.current(e);
    };
    const mouse = () => {
      tabbed.current = false;
    };
    addEventListener('keydown', d);
    addEventListener('pointerdown', mouse, true);
    return () => {
      removeEventListener('keydown', d);
      removeEventListener('pointerdown', mouse, true);
    };
  }, []);

  if (!desk) return <div class="tool tool-frame sc-studio" />;
  const view = (v: View) => {
    desk.view = v;
    if (v !== 'page') setWiping(false);
    desk.tell();
  };
  const s = desk.scan;
  const p = desk.page;
  const some = desk.some;
  const MENUS: Menu[] = [
    {
      label: 'File',
      items: [
        { label: 'New scan', run: () => use(Desk.fresh('New scan')) },
        { label: 'Scans…', run: () => setWin('scans') },
        null,
        { label: 'Open files…', keys: 'Ctrl+O', run: openFiles },
        { label: 'From the clipboard', keys: 'Ctrl+V', run: paste },
        { label: 'Scanner…', run: () => setWin('scanner') },
        { label: 'Camera…', run: () => setWin('camera') },
        { label: 'Phone…', run: () => setWin('phone') },
        null,
        { label: 'Export…', keys: 'Ctrl+Shift+E', off: !p, run: () => setWin('export') },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: `Undo${desk.undoName ? ` ${desk.undoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Z', off: !desk.undoName, run: desk.undo },
        { label: `Redo${desk.redoName ? ` ${desk.redoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Shift+Z', off: !desk.redoName, run: desk.redo },
        null,
        {
          label: 'Select all pages',
          keys: 'Ctrl+A',
          off: !p,
          run: () => {
            desk.chosen = new Set(s.pages.map((x) => x.id));
            desk.tell();
          },
        },
        { label: 'Duplicate', keys: 'Ctrl+D', off: !p, run: () => desk.twice() },
        { label: 'Delete', keys: 'Delete', off: !p, run: () => desk.remove() },
      ],
    },
    {
      label: 'Pages',
      items: [
        { label: 'Turn right', keys: 'R', off: !p, run: () => desk.turn(1) },
        { label: 'Turn left', keys: 'L', off: !p, run: () => desk.turn(-1) },
        { label: 'Turn upside down', off: !p, run: () => desk.turn(2) },
        { label: 'Find which way is up', off: !p, run: () => attempt(() => desk.upright()) },
        null,
        { label: 'Find the page', keys: 'F', off: !p, run: () => attempt(() => desk.findAgain()) },
        { label: 'Straighten', off: !p, run: () => attempt(() => desk.straighten()) },
        { label: 'Split a book into two pages', off: !p, run: () => attempt(() => desk.split()) },
        null,
        { label: 'Up', off: !p, run: () => desk.move(s.pages[Math.max(0, s.pages.findIndex((x) => desk.chosen.has(x.id)) - 1)]?.id ?? null) },
        {
          label: 'Down',
          off: !p,
          run: () => {
            const last = s.pages.reduce((n, x, i) => (desk.chosen.has(x.id) ? i : n), -1);
            if (last + 1 < s.pages.length) desk.move(s.pages[last + 2]?.id ?? null);
          },
        },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Cut', keys: '1', run: () => view('cut') },
        { label: 'Finished', keys: '2', run: () => view('page') },
        { label: 'Text', keys: '3', run: () => view('text') },
        null,
        { label: 'Nearer', keys: '+', run: () => setZoom((z) => (z === 'fit' ? 1.5 : Math.min(6, z * 1.5))) },
        { label: 'Farther', keys: '-', run: () => setZoom((z) => (z === 'fit' || z <= 1.01 ? 'fit' : z / 1.5)) },
        { label: 'All of it', keys: '0', run: () => setZoom('fit') },
        null,
        { label: 'Keys…', keys: 'F1', run: () => setWin('keys') },
      ],
    },
  ];
  const ways = (
    <>
      <button type="button" class="sc-way" onClick={() => setWin('scanner')}>
        <strong>Scanner</strong>
        <span>One on the desk or on the network, also with a feeder</span>
      </button>
      <button type="button" class="sc-way" onClick={() => setWin('phone')}>
        <strong>Phone</strong>
        <span>Its pictures come over your Wi-Fi as you take them</span>
      </button>
      <button type="button" class="sc-way" onClick={() => setWin('camera')}>
        <strong>Camera</strong>
        <span>A webcam or document camera; pages are taken by themselves</span>
      </button>
      <button type="button" class="sc-way" onClick={openFiles}>
        <strong>Files</strong>
        <span>Photographs, TIFF and PDF; or drop them here</span>
      </button>
    </>
  );
  return (
    <div
      class="tool tool-frame sc-studio"
      ref={root}
      onDragOver={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void attempt(() => bring(files));
      }}
    >
      <header class="is-top">
        <MenuBar label="Scan Studio" menus={MENUS} />
        <input
          class="as-title"
          aria-label="Name of the scan"
          value={s.name}
          onChange={(e) => desk.edit('Name', (q) => ({ ...q, name: e.currentTarget.value.trim() || q.name }), 'name')}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <OwnWindow id="scan-studio" title="Scan Studio" />
        <button type="button" class="button button-small button-primary" disabled={!p} onClick={() => setWin('export')}>
          Export
        </button>
      </header>
      {p ? (
        <div class="sc-body" style={{ '--side': `${side}px` }}>
          <div class="sc-strip">
            <ol
              aria-label="Pages"
              class="sc-pages"
              onDragOver={(e) => {
                if (!e.dataTransfer?.types.includes('text/benchtop-page')) return;
                e.preventDefault();
                const over = (e.target as Element).closest<HTMLElement>('[data-page]');
                if (!over) {
                  setBefore(null);
                  return;
                }
                const r = over.getBoundingClientRect();
                const i = s.pages.findIndex((x) => x.id === over.dataset.page);
                setBefore((e.clientY < r.top + r.height / 2 ? s.pages[i] : s.pages[i + 1])?.id ?? null);
              }}
              onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setBefore(undefined)}
              onDrop={(e) => {
                if (!e.dataTransfer?.types.includes('text/benchtop-page')) return;
                e.preventDefault();
                e.stopPropagation();
                if (before !== undefined) desk.move(before);
                setBefore(undefined);
              }}
            >
              {s.pages.map((x, i) => {
                const t = desk.thumbs.get(x.id);
                return (
                  <li key={x.id} class={before === x.id ? 'is-before' : before === null && i === s.pages.length - 1 ? 'is-after' : ''}>
                    <button
                      type="button"
                      data-page={x.id}
                      class={`sc-thumb${desk.chosen.has(x.id) ? ' is-on' : ''}${x.id === desk.at ? ' is-now' : ''}`}
                      aria-pressed={desk.chosen.has(x.id)}
                      aria-label={`Page ${i + 1}${desk.empty.has(x.id) ? ', empty' : x.words ? ', read' : ''}`}
                      draggable
                      onDragStart={(e) => {
                        if (!desk.chosen.has(x.id)) desk.choose(x.id);
                        e.dataTransfer?.setData('text/benchtop-page', x.id);
                      }}
                      onClick={(e) => desk.choose(x.id, e.shiftKey ? 'to' : e.ctrlKey || e.metaKey ? 'more' : 'one')}
                    >
                      {t?.url ? <img src={t.url} alt="" /> : <span class="sc-blank" />}
                      <span>
                        {i + 1}
                        {desk.empty.has(x.id) ? ', empty' : x.words ? ', read' : ''}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <button type="button" class="button button-small" onClick={openFiles}>
              Add files…
            </button>
            <div class="is-row">
              <button type="button" class="button button-small button-quiet" onClick={() => setWin('scanner')}>
                Scanner
              </button>
              <button type="button" class="button button-small button-quiet" onClick={() => setWin('camera')}>
                Camera
              </button>
              <button type="button" class="button button-small button-quiet" onClick={() => setWin('phone')}>
                Phone
              </button>
            </div>
          </div>
          <div class="sc-middle">
            <div class="sc-tools" role="toolbar" aria-label="The page">
              <Segmented
                label="What is shown"
                value={desk.view}
                onChange={view}
                choices={[
                  { value: 'cut', label: 'Cut' },
                  { value: 'page', label: 'Finished' },
                  { value: 'text', label: 'Text' },
                ]}
              />
              <span class="is-gap" />
              <button type="button" class="button button-small button-quiet" title="Turn left (L)" onClick={() => desk.turn(-1)}>
                ↺ Left
              </button>
              <button type="button" class="button button-small button-quiet" title="Turn right (R)" onClick={() => desk.turn(1)}>
                ↻ Right
              </button>
              {desk.view === 'page' && (
                <button type="button" class="button button-small button-quiet as-toggle" aria-pressed={wiping} title="Draw boxes over what shall go (W)" onClick={() => setWiping(!wiping)}>
                  White out
                </button>
              )}
              <button type="button" class="button button-small button-quiet" onClick={() => attempt(() => desk.split())} title="An open book becomes two pages">
                Split
              </button>
              <button type="button" class="button button-small button-quiet" onClick={() => desk.remove()}>
                Delete
              </button>
            </div>
            {desk.view === 'cut' ? (
              <CutView key={p.id} desk={desk} page={p} />
            ) : (
              <PageView key={p.id} desk={desk} page={p} zoom={zoom} wiping={wiping && desk.view === 'page'} text={desk.view === 'text'} />
            )}
          </div>
          <Splitter label="Width of the settings" value={side} min={230} max={460} onChange={setSide} side="after" />
          <div class="sc-side">{desk.view === 'text' ? <TextPanel desk={desk} page={p} language={language} onLanguage={setLanguage} /> : <Settings desk={desk} page={p} some={some} />}</div>
        </div>
      ) : (
        <div class="sc-empty" data-testid="sc-empty">
          <h2>Where are the pages?</h2>
          <div class="sc-ways">{ways}</div>
          <p class="tone-muted">Pages are found, straightened, flattened and cleaned here on this computer. Nothing is sent anywhere.</p>
        </div>
      )}
      <footer class="is-status">
        <span>
          {s.pages.length} {s.pages.length === 1 ? 'page' : 'pages'}
          {some.length > 1 ? `, ${some.length} chosen` : ''}
        </span>
        <span class="is-gap" />
        {desk.work && !win && (
          <>
            <span class="tone-muted" role="status">
              {desk.work.text}
            </span>
            <progress max={1} value={desk.work.part} aria-label={desk.work.text} />
            <button type="button" class="button button-small button-quiet" onClick={() => desk.work?.stop()}>
              Stop
            </button>
          </>
        )}
      </footer>
      {win === 'scans' && (
        <ScansDialog
          desk={desk}
          onClose={() => setWin(null)}
          onNew={() => {
            setWin(null);
            use(Desk.fresh('New scan'));
          }}
          onOpen={(id) =>
            void attempt(async () => {
              const d = await Desk.open(id);
              if (!d) throw new Error('This scan could not be read.');
              setWin(null);
              use(d);
            })
          }
        />
      )}
      {win === 'scanner' && <ScannerDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'camera' && <CameraDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'phone' && <PhoneDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'export' && <ExportDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'keys' && (
        <Dialog title="Keys" onClose={() => setWin(null)}>
          <table class="data-table">
            <tbody>
              {(
                [
                  ['↑ ↓', 'The page before or after'],
                  ['1, 2, 3', 'Cut, finished page, text'],
                  ['R, L', 'Turn right, turn left'],
                  ['F', 'Find the page in the picture'],
                  ['W', 'White out'],
                  ['Delete', 'Delete the chosen pages'],
                  ['Ctrl+A, Ctrl+D', 'Select all, duplicate'],
                  ['Shift or Ctrl and click', 'Choose several pages'],
                  ['+ − 0', 'Nearer, farther, all of it'],
                  ['Ctrl+O, Ctrl+V', 'Open files, a picture from the clipboard'],
                  ['Ctrl+Z, Ctrl+Shift+Z', 'Undo, redo'],
                  ['Ctrl+Shift+E', 'Export'],
                ] as const
              ).map(([k, what]) => (
                <tr key={k}>
                  <th scope="row">
                    <kbd>{k}</kbd>
                  </th>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Dialog>
      )}
    </div>
  );
}

function Settings({ desk, page: p, some }: { desk: Desk; page: Page; some: readonly Page[] }) {
  const look = (name: string, change: Partial<Look>, key = '') => desk.each(name, (x) => ({ ...x, look: { ...x.look, ...change } }), key);
  const l = p.look;
  const all = desk.scan.pages.length;
  return (
    <>
      <section class="sc-part" aria-label="Look">
        <h2 class="is-title">Look{some.length > 1 ? ` of ${some.length} pages` : ''}</h2>
        <div class="sc-looks" role="radiogroup" aria-label="Look">
          {LOOKS.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={l.id === x.id} class={l.id === x.id ? 'is-on' : ''} onClick={() => look('Look', x.look)}>
              {x.name}
            </button>
          ))}
        </div>
        {l.id !== 'photo' && <Slide label="Whiter paper" value={l.whiten} min={0} max={100} unit="%" onChange={(whiten) => look('Whiter paper', { whiten }, 'whiten')} />}
        {l.id !== 'ink' && (
          <>
            <Slide label="Light" value={l.light} min={-100} max={100} onChange={(light) => look('Light', { light }, 'light')} />
            <Slide label="Contrast" value={l.contrast} min={-100} max={100} onChange={(contrast) => look('Contrast', { contrast }, 'contrast')} />
          </>
        )}
        <Slide label={l.id === 'ink' ? 'Thinner or bolder' : 'Paler or darker ink'} value={l.weight} min={-100} max={100} onChange={(weight) => look('Weight of the ink', { weight }, 'weight')} />
        {l.id === 'ink' ? (
          <Slide label="Take specks out" value={l.dust} min={0} max={100} unit="%" onChange={(dust) => look('Take specks out', { dust }, 'dust')} />
        ) : (
          <Slide label="Sharper" value={l.sharpen} min={0} max={100} unit="%" onChange={(sharpen) => look('Sharper', { sharpen }, 'sharpen')} />
        )}
        <Check label="Fill dark edges" on={l.edges} onChange={(edges) => look('Dark edges', { edges })} />
        {all > some.length && (
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              desk.each('Same look for all', (x) => ({ ...x, look: l }), '', new Set(desk.scan.pages.map((x) => x.id)));
              notify('All pages have this look now.');
            }}
          >
            The same for all {all} pages
          </button>
        )}
      </section>
      <section class="sc-part" aria-label="Shape">
        <h2 class="is-title">Shape</h2>
        <div class="is-row">
          <button type="button" class="button button-small" onClick={() => attempt(() => desk.findAgain())}>
            Find the page
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => desk.each('Whole picture', (x) => ({ ...x, quad: WHOLE, fine: 0, bend: null }))}>
            Whole picture
          </button>
        </div>
        <Pick label="Paper" value={p.paper} options={[['', 'As the corners tell'], ...PAPERS.map((x) => [x.id, x.name] as const)]} onChange={(paper) => desk.each('Paper', (x) => ({ ...x, paper }))} />
        <Slide label="Straighten" value={p.fine} min={-20} max={20} step={0.1} unit="°" onChange={(fine) => desk.each('Straighten', (x) => ({ ...x, fine }), 'fine')} />
        <Check label={p.bend ? 'Flatten the bent page' : 'Flat already'} on={p.flat && !!p.bend} onChange={(flat) => desk.each('Flatten', (x) => ({ ...x, flat }))} />
        {p.wipes.length > 0 && (
          <button type="button" class="button button-small button-quiet" onClick={() => desk.each('Bring back what was whited out', (x) => ({ ...x, wipes: [] }))}>
            Bring back what was whited out
          </button>
        )}
      </section>
    </>
  );
}

function TextPanel({ desk, page: p, language, onLanguage }: { desk: Desk; page: Page; language: Language; onLanguage: (l: Language) => void }) {
  const text = p.words ? textOf(p.words) : '';
  const unsure = p.words?.filter((w) => w.sure < 60).length ?? 0;
  return (
    <section class="sc-part" aria-label="Text">
      <h2 class="is-title">Text</h2>
      <Pick label="Language" value={language} options={LANGUAGES} onChange={onLanguage} />
      <div class="is-row">
        <button type="button" class="button button-small button-primary" onClick={() => attempt(async () => void (await desk.read(desk.some, language, true)))}>
          Read {desk.some.length > 1 ? `${desk.some.length} pages` : 'this page'}
        </button>
        {desk.scan.pages.length > desk.some.length && (
          <button type="button" class="button button-small" onClick={() => attempt(async () => void (await desk.read(desk.scan.pages, language)))}>
            Read all
          </button>
        )}
      </div>
      {p.words ? (
        <>
          <p class="tone-muted">
            {p.words.length} words{unsure ? `; ${unsure} of them are uncertain, their lines are marked` : ''}. Lines can be changed on the page.
          </p>
          <pre class="sc-text" data-testid="sc-text">
            {text}
          </pre>
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              attempt(async () => {
                await copyText(text);
                notify('Copied.');
              })
            }
          >
            Copy the text
          </button>
        </>
      ) : (
        <p class="tone-muted">What is written on the page is read here, on this computer. PDFs can be searched then, and the text can be copied or saved as a Word document.</p>
      )}
    </section>
  );
}
export default defineWorkspaceTool(ScanStudio);
