/** The storyboard on paper: how a sheet looks, page by page, as PDF, print or pictures. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { drawPanel, type Surface } from '../../lib/storyboard/ink';
import { wideOf } from '../../lib/storyboard/model';
import { type DrawPicture, drawSheet, LAYOUTS, type Planned, paperOf, plan, SHEET, type SheetChoice } from '../../lib/storyboard/sheets';
import { saveFile } from '../../platform';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import { safe } from './_as-export';
import { makeCanvas } from './_sb-easel';
import { blobOf, type Desk } from './_sb-state';
import { Check, Num, Pick } from './_studio';

const KEY = 'storyboard-studio:sheet';
/** Draws a panel into a place of the sheet, as sharp as the sheet is. */
const pictureFor =
  (desk: Desk): DrawPicture =>
  (g, p, x, y, w, h) => {
    const m = g.getTransform();
    const c = makeCanvas(Math.max(2, Math.round(w * m.a)), Math.max(2, Math.round(h * m.d)));
    drawPanel(c.getContext('2d') as Surface, p, p.from, wideOf(desk.board), c.width, c.height, desk.files.picture);
    g.drawImage(c, x, y, w, h);
  };
const today = (): string => new Date().toLocaleDateString(undefined, { dateStyle: 'medium' });
function pagesFor(desk: Desk, c: SheetChoice): Planned[] {
  return plan(desk.board, c, pictureFor(desk), makeCanvas(8, 8).getContext('2d') as Surface);
}
async function* drawn(desk: Desk, c: SheetChoice, dots: number) {
  await document.fonts.ready;
  await desk.files.ready(desk.board.scenes.flatMap((s) => s.shots.flatMap((x) => x.panels)));
  const pages = pagesFor(desk, c);
  const mm = paperOf(c);
  const logo = desk.board.logo ? await desk.files.blob(desk.board.logo).then((b) => (b ? createImageBitmap(b) : null)) : null;
  for (const p of pages) {
    const canvas = makeCanvas(Math.round((mm[0] / 25.4) * dots), Math.round((mm[1] / 25.4) * dots));
    const said = drawSheet(canvas.getContext('2d') as Surface, desk.board, c, p, pages.length, logo, today());
    yield { canvas, said, mm, number: p.number };
    await new Promise((ok) => setTimeout(ok, 0));
  }
}
export async function sheetsPdf(desk: Desk, c: SheetChoice): Promise<Uint8Array> {
  const { writePdf } = await import('../../lib/scan/out');
  async function* all() {
    for await (const p of drawn(desk, c, 220)) {
      const jpeg = new Uint8Array(await (await blobOf(p.canvas, 'image/jpeg', 0.88)).arrayBuffer());
      yield { w: p.canvas.width, h: p.canvas.height, mm: p.mm, jpeg, ink: null, words: p.said.map((t, n) => ({ ...t, sure: 100, line: n, paragraph: n })) };
    }
  }
  return writePdf(all(), { title: desk.board.name, author: desk.board.author, text: true, archive: false, language: '' });
}

function Preview({ desk, choice, page, of, logo }: { desk: Desk; choice: SheetChoice; page: Planned; of: number; logo: ImageBitmap | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(page.number < 3);
  const [w, h] = paperOf(choice);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const o = new IntersectionObserver((list) => list.some((x) => x.isIntersecting) && setSeen(true), { rootMargin: '300px' });
    o.observe(el);
    return () => o.disconnect();
  }, [seen]);
  useEffect(() => {
    const c = ref.current;
    if (!c || !seen) return;
    c.width = 1100;
    c.height = Math.round((1100 * h) / w);
    drawSheet(c.getContext('2d') as Surface, desk.board, choice, page, of, logo, today());
  });
  return <canvas ref={ref} role="img" aria-label={`Sheet ${page.number} of ${of}`} style={{ aspectRatio: `${w} / ${h}` }} />;
}

export function SheetsView({ desk }: { desk: Desk }) {
  const [c, setC] = useState<SheetChoice>(SHEET);
  const [busy, setBusy] = useState(false);
  const [logo, setLogo] = useState<ImageBitmap | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void loadDocument<SheetChoice>(KEY).then((v) => v && setC({ ...SHEET, ...v }));
    void document.fonts.ready.then(() => setReady(true));
  }, []);
  useEffect(() => {
    let live = true;
    void (async () => {
      const b = desk.board.logo ? await desk.files.blob(desk.board.logo) : null;
      const p = b ? await createImageBitmap(b).catch(() => null) : null;
      if (live) setLogo(p);
    })();
    return () => {
      live = false;
    };
  }, [desk.board.logo]);
  const set = (x: Partial<SheetChoice>) => {
    const next = { ...c, ...x };
    setC(next);
    void saveDocument(KEY, next);
  };
  const pages = useMemo(() => pagesFor(desk, c), [desk.board, c, ready]);
  const run = (job: () => Promise<void>) =>
    void attempt(async () => {
      setBusy(true);
      try {
        await job();
      } finally {
        setBusy(false);
      }
    });
  const name = safe(desk.board.name);
  const grid = c.layout === 'cards' || c.layout === 'pictures';
  return (
    <div class="sb-print">
      <div class="sb-print-choice">
        <fieldset class="sb-layouts">
          <legend>Layout</legend>
          {LAYOUTS.map(([id, title, what]) => (
            <label key={id} class={c.layout === id ? 'is-on' : ''}>
              <input type="radio" name="sb-layout" checked={c.layout === id} onChange={() => set({ layout: id })} />
              <b>{title}</b>
              <span>{what}</span>
            </label>
          ))}
        </fieldset>
        <div class="sb-picks">
          <Pick
            label="Paper"
            value={c.paper}
            options={[
              ['a4', 'A4'],
              ['a3', 'A3'],
              ['letter', 'Letter'],
            ]}
            onChange={(paper) => set({ paper })}
          />
          <Pick
            label="Held"
            value={c.upright ? 'up' : 'wide'}
            options={[
              ['wide', 'Wide'],
              ['up', 'Upright'],
            ]}
            onChange={(v) => set({ upright: v === 'up' })}
          />
        </div>
        {grid && (
          <div class="sb-row">
            <Num label="Side by side" value={c.across} min={1} max={8} onChange={(across) => set({ across })} />
            <Num label="Rows" value={c.down} min={1} max={8} onChange={(down) => set({ down })} />
          </div>
        )}
        {c.layout !== 'list' && c.layout !== 'pictures' && (
          <div class="sb-checks">
            <Check label="What happens" on={c.action} onChange={(action) => set({ action })} />
            <Check label="Dialogue" on={c.dialogue} onChange={(dialogue) => set({ dialogue })} />
            <Check label="Sounds" on={c.sound} onChange={(sound) => set({ sound })} />
            <Check label="Notes" on={c.notes} onChange={(notes) => set({ notes })} />
            <Check label="Size, angle, movement" on={c.shot} onChange={(shot) => set({ shot })} />
            <Check label="Lines for writing by hand" on={c.lines} onChange={(lines) => set({ lines })} />
          </div>
        )}
        <div class="sb-checks">
          <Check label="Times" on={c.times} onChange={(times) => set({ times })} />
          <Check label="Every scene on a new sheet" on={c.parted} onChange={(parted) => set({ parted })} />
        </div>
        <div class="sb-row">
          <button
            type="button"
            class="button button-primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const s = await saveFile(`${name}.pdf`, new Blob([(await sheetsPdf(desk, c)) as BlobPart], { type: 'application/pdf' }), '');
                if (s.saved) notify(`Saved as ${s.location}.`);
              })
            }
          >
            {busy ? 'Drawing…' : 'Save as PDF'}
          </button>
          <button
            type="button"
            class="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const [w, h] = paperOf(c);
                const list: string[] = [];
                for await (const p of drawn(desk, c, 200)) list.push(p.canvas.toDataURL('image/jpeg', 0.88));
                printDocument(
                  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${name}</title><style>@page { size: ${w}mm ${h}mm; margin: 0 } body { margin: 0 } img { display: block; width: ${w}mm; height: ${h - 0.5}mm; page-break-after: always }</style></head><body>${list.map((u) => `<img src="${u}">`).join('')}</body></html>`,
                );
              })
            }
          >
            Print
          </button>
          <button
            type="button"
            class="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const { zipSync } = await import('fflate');
                const files: Record<string, Uint8Array> = {};
                for await (const p of drawn(desk, c, 200)) files[`${name} ${String(p.number).padStart(2, '0')}.png`] = new Uint8Array(await (await blobOf(p.canvas)).arrayBuffer());
                const one = Object.keys(files);
                const s =
                  one.length === 1
                    ? await saveFile(one[0], new Blob([files[one[0]] as BlobPart], { type: 'image/png' }), '')
                    : await saveFile(`${name} sheets.zip`, new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }), '');
                if (s.saved) notify(`Saved as ${s.location}.`);
              })
            }
          >
            Pictures
          </button>
        </div>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
      <section class="sb-previews" aria-label="Sheets" tabIndex={0}>
        {pages.map((p) => (
          <Preview key={p.number} desk={desk} choice={c} page={p} of={pages.length} logo={logo} />
        ))}
      </section>
    </div>
  );
}
