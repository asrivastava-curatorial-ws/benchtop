/** The script: written in Fountain, seen as pages while one writes, and turned into scenes with panels. */
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { type Extension, RangeSetBuilder } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { readFdx, writeFdx } from '../../lib/storyboard/fdx';
import { type Element, known, parseFountain, plain, type Run, scenesOf, voicesOf } from '../../lib/storyboard/fountain';
import type { Surface } from '../../lib/storyboard/ink';
import { fromScript } from '../../lib/storyboard/model';
import { eighths, eighthsOf, PAGES, PAPER, type PageChoice, pagesOf, type ScriptPage } from '../../lib/storyboard/pages';
import { drawScriptPage, drawTitlePage } from '../../lib/storyboard/sheets';
import { minutes } from '../../lib/storyboard/time';
import { escapeHtml } from '../../lib/text';
import { pickFiles, saveFile } from '../../platform';
import { CodeEditor } from '../../ui/CodeEditor';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import { safe } from './_as-export';
import { makeCanvas } from './_sb-easel';
import { blobOf, type Desk } from './_sb-state';
import { Check, Pick, Splitter, Tabs } from './_studio';

/* ------------------------------------------------------------- the look of the text -- */

const marks = Object.fromEntries(
  (['scene', 'character', 'dialogue', 'parenthetical', 'transition', 'centred', 'section', 'synopsis', 'note', 'lyrics', 'break'] as const).map((k) => [k, Decoration.line({ class: `sb-l-${k}` })]),
) as Partial<Record<Element['kind'], Decoration>>;
function decorate(view: EditorView): DecorationSet {
  const build = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  for (const e of parseFountain(doc.toString()).elements) {
    const mark = marks[e.kind];
    if (!mark) continue;
    for (let l = e.line; l <= e.to && l < doc.lines; l++) {
      const at = doc.line(l + 1).from;
      build.add(at, at, mark);
    }
  }
  return build.finish();
}
const looks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorate(view);
    }
    update(u: ViewUpdate): void {
      if (u.docChanged) this.decorations = decorate(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);
/** Names and headings that were there before. */
function complete(c: CompletionContext): CompletionResult | null {
  const line = c.state.doc.lineAt(c.pos);
  const before = line.text.slice(0, c.pos - line.from);
  if (!before.trim() || (line.number > 1 && c.state.doc.line(line.number - 1).text.trim())) return null;
  const s = parseFountain(c.state.doc.toString());
  const heading = /^(\.|INT|EXT|I\/E|EST)/i.test(before);
  if (!heading && !/^(@|[\p{Lu}\p{N} .'-]+$)/u.test(before)) return null;
  const list = known(s, heading ? 'scene' : 'character', before, line.number - 1);
  if (!list.length) return null;
  return { from: line.from + (/^[@.]/.test(before) ? 1 : 0), options: list.map((label) => ({ label })), filter: false };
}
/** The Tab key goes round the kinds of line, as in other programs for scripts. */
const LINES: readonly (readonly [string, string])[] = [
  ['action', 'Action'],
  ['scene', 'Scene heading'],
  ['character', 'Character'],
  ['parenthetical', 'How it is said'],
  ['transition', 'Transition'],
  ['centred', 'In the middle'],
  ['section', 'Section'],
  ['synopsis', 'In short'],
  ['note', 'Note'],
];
const bare = (t: string): string =>
  t
    .trim()
    .replace(/^(?:[.@!~>=]|#+|\[\[)\s*/, '')
    .replace(/\s*(?:<|\]\]|\^)$/, '');
export function asKind(text: string, kind: string): string {
  const t = bare(text);
  const upper = t.toUpperCase();
  const cased = /[\p{Ll}\p{Lu}]/u.test(t);
  switch (kind) {
    case 'scene':
      return /^(INT|EXT|EST|I\/E)[. ]/i.test(t) ? upper : t ? `.${upper}` : 'INT. ';
    case 'character':
      return cased || !t ? upper : `@${t}`;
    case 'parenthetical':
      return `(${t.replace(/^\(|\)$/g, '')})`;
    case 'transition':
      return /TO:$/.test(upper) ? upper : `> ${upper || 'CUT TO:'}`;
    case 'centred':
      return `> ${t} <`;
    case 'section':
      return `# ${t}`;
    case 'synopsis':
      return `= ${t}`;
    case 'note':
      return `[[${t}]]`;
    default:
      return t;
  }
}
function turnInto(view: EditorView, kind: string): void {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const text = asKind(line.text, kind);
  const at = kind === 'parenthetical' && text === '()' ? 1 : kind === 'note' && text === '[[]]' ? 2 : kind === 'centred' && text === '>  <' ? 2 : text.length;
  // A new kind of line needs an empty one before it.
  const gap = !['parenthetical', 'dialogue'].includes(kind) && line.number > 1 && view.state.doc.line(line.number - 1).text.trim() ? '\n' : '';
  view.dispatch({ changes: { from: line.from, to: line.to, insert: gap + text }, selection: { anchor: line.from + gap.length + at }, scrollIntoView: true });
  view.focus();
}
const around = (sign: string) => (view: EditorView) => {
  const { from, to } = view.state.selection.main;
  const text = view.state.sliceDoc(from, to);
  const on = text.startsWith(sign) && text.endsWith(sign) && text.length > sign.length * 2;
  const next = on ? text.slice(sign.length, -sign.length) : `${sign}${text}${sign}`;
  view.dispatch({ changes: { from, to, insert: next }, selection: { anchor: from + (text ? 0 : sign.length), head: from + (text ? next.length : sign.length) } });
  return true;
};
const extras: Extension = [
  looks,
  autocompletion({ override: [complete], icons: false }),
  keymap.of([
    { key: 'Mod-b', run: around('**') },
    { key: 'Mod-i', run: around('*') },
    { key: 'Mod-u', run: around('_') },
  ]),
];

/* -------------------------------------------------------------------------- the pages -- */

function PageLines({ page, onLine }: { page: ScriptPage; onLine: (line: number) => void }) {
  return (
    <>
      {page.lines.map((l, i) => {
        if (!l) return <div key={i} class="sb-pl" />;
        const long = l.runs.reduce((n, r) => n + r.text.length, 0);
        const left = l.right ? `calc(60ch - ${long}ch)` : l.middle ? `calc(30ch - ${long / 2}ch)` : `${l.at}ch`;
        return (
          <div key={i} class="sb-pl" onClick={() => l.line >= 0 && onLine(l.line)}>
            {l.number && <span class="sb-pl-left">{l.number}</span>}
            <span style={{ marginLeft: left }}>
              {l.runs.map((r, k) => (
                <span key={k} class={`${r.bold ? 'is-bold' : ''}${r.italic ? ' is-italic' : ''}${r.under ? ' is-under' : ''}`}>
                  {r.text}
                </span>
              ))}
            </span>
            {l.number && <span class="sb-pl-right">{l.number}</span>}
          </div>
        );
      })}
    </>
  );
}

const readChoice = (v: unknown): PageChoice => {
  const o = (v ?? {}) as Partial<PageChoice>;
  return { paper: o.paper === 'letter' ? 'letter' : 'a4', numbers: o.numbers !== false, bold: o.bold !== false, notes: o.notes === true };
};
const EMPTY = `INT. ENGINE HALL - DAY

The great beam rests. Dust hangs in the light.

ASHA
Does it still move?

MR IYER
(smiles)
It has moved since 1785.
`;
export const SCRIPTS = '.fountain,.fdx,.txt,.md,.spmd';
export async function readScript(f: File): Promise<string> {
  const text = await f.text();
  if (/\.fdx$/i.test(f.name) || /<FinalDraft/.test(text.slice(0, 400))) {
    const { toFountain } = await import('../../lib/storyboard/fountain');
    return toFountain(readFdx(text));
  }
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

const latin = (t: string): boolean => {
  // Letters that the plain Courier of a PDF has.
  for (const c of t) {
    const n = c.codePointAt(0) ?? 0;
    if (n > 0xff && !'‘’“”–—…•€™ŒœŠšŽžŸƒˆ˜†‡‹›„‚‰'.includes(c)) return false;
    if (n < 0x20 && n !== 10) return false;
  }
  return true;
};
/** The script as a PDF: real letters where Courier has them, pictures of the pages for other scripts. */
export async function scriptPdf(script: string, c: PageChoice, title: string): Promise<Uint8Array> {
  const s = parseFountain(script);
  const pages = pagesOf(s, c);
  const { w, h } = PAPER[c.paper];
  const first = Object.keys(s.title).length > 0;
  if (latin(script)) {
    const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    doc.setTitle(s.title.Title || title);
    if (s.title.Author) doc.setAuthor(s.title.Author);
    doc.setCreator('Benchtop Storyboard Studio');
    const fonts = await Promise.all([StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique].map((f) => doc.embedFont(f)));
    const [W, H] = [w * 72, h * 72];
    const put = (page: ReturnType<typeof doc.addPage>, r: Run, x: number, y: number): number => {
      const font = fonts[(r.bold ? 1 : 0) + (r.italic ? 2 : 0)];
      page.drawText(r.text, { x, y, size: 12, font });
      const wide = r.text.length * 7.2;
      if (r.under) page.drawLine({ start: { x, y: y - 1.8 }, end: { x: x + wide, y: y - 1.8 }, thickness: 0.6, color: rgb(0, 0, 0) });
      return wide;
    };
    const plain = (text: string, bold = false): Run => ({ text, bold, italic: false, under: false });
    if (first) {
      const page = doc.addPage([W, H]);
      let y = H * 0.66;
      const middle = (t: string | undefined, bold = false, gap = 2) => {
        for (const l of (t ?? '').split('\n').filter(Boolean)) {
          const own = l.replace(/[*_]/g, '');
          put(page, plain(own, bold), W / 2 + 18 - (own.length * 7.2) / 2, y);
          y -= 12;
        }
        if (t) y -= 12 * gap;
      };
      middle(s.title.Title?.toUpperCase(), true);
      middle(s.title.Credit ?? (s.title.Author ? 'Written by' : ''), false, 1);
      middle(s.title.Author ?? s.title.Authors);
      middle(s.title.Source);
      const contact = (s.title.Contact ?? '').split('\n').filter(Boolean);
      contact.forEach((l, i) => {
        put(page, plain(l), 108, 72 + (contact.length - 1 - i) * 12);
      });
      const right = [s.title['Draft date'], s.title.Copyright].filter(Boolean);
      right.forEach((l, i) => {
        put(page, plain(l), W - 72 - l.length * 7.2, 72 + (right.length - 1 - i) * 12);
      });
    }
    for (const p of pages) {
      const page = doc.addPage([W, H]);
      if (p.number > 1) put(page, plain(`${p.number}.`), W - 72 - `${p.number}.`.length * 7.2, H - 48);
      p.lines.forEach((l, i) => {
        if (!l) return;
        const y = H - 72 - 9 - i * 12;
        const long = l.runs.reduce((n, r) => n + r.text.length, 0);
        let x = 108 + (l.right ? 60 - long : l.middle ? 30 - long / 2 : l.at) * 7.2;
        for (const r of l.runs) x += put(page, r, x, y);
        if (l.number) {
          put(page, plain(l.number, true), 108 - (4 + l.number.length) * 7.2, y);
          put(page, plain(l.number, true), 108 + 62 * 7.2, y);
        }
      });
    }
    return doc.save();
  }
  await document.fonts.ready;
  const { writePdf } = await import('../../lib/scan/out');
  const dots = 200;
  async function* all() {
    for (let i = first ? -1 : 0; i < pages.length; i++) {
      const g = makeCanvas(Math.round(w * dots), Math.round(h * dots));
      const said = i < 0 ? drawTitlePage(g.getContext('2d') as Surface, s.title, c.paper) : drawScriptPage(g.getContext('2d') as Surface, pages[i], c.paper);
      const jpeg = new Uint8Array(await (await blobOf(g, 'image/jpeg', 0.86)).arrayBuffer());
      yield { w: g.width, h: g.height, mm: [w * 25.4, h * 25.4] as const, jpeg, ink: null, words: said.map((t, n) => ({ ...t, sure: 100, line: n, paragraph: n })) };
    }
  }
  return writePdf(all(), { title: s.title.Title || title, author: s.title.Author ?? '', text: true, archive: false, language: '' });
}
/** The script as a page for the printer, or for other programs. */
export function scriptHtml(script: string, c: PageChoice, title: string): string {
  const s = parseFountain(script);
  const { w, h } = PAPER[c.paper];
  const run = (r: Run) => {
    let t = escapeHtml(r.text);
    if (r.bold) t = `<b>${t}</b>`;
    if (r.italic) t = `<i>${t}</i>`;
    if (r.under) t = `<u>${t}</u>`;
    return t;
  };
  const pages = pagesOf(s, c).map(
    (p) =>
      `<section>${p.number > 1 ? `<p class="n">${p.number}.</p>` : ''}${p.lines
        .map((l) => {
          if (!l) return '<div>&nbsp;</div>';
          const long = l.runs.reduce((n, r) => n + r.text.length, 0);
          const left = l.right ? 60 - long : l.middle ? 30 - long / 2 : l.at;
          return `<div style="margin-left:${left}ch">${l.number ? `<b class="l">${escapeHtml(l.number)}</b><b class="r">${escapeHtml(l.number)}</b>` : ''}${l.runs.map(run).join('')}</div>`;
        })
        .join('')}</section>`,
  );
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(s.title.Title || title)}</title><style>
@page { size: ${w}in ${h}in; margin: 0; }
body { margin: 0; font: 12pt/12pt "Courier Prime", "Courier New", Courier, monospace; }
section { position: relative; box-sizing: border-box; width: ${w}in; height: ${h}in; padding: 1in 1in 1in 1.5in; page-break-after: always; overflow: hidden; }
section div { position: relative; white-space: pre; height: 12pt; }
.n { position: absolute; top: 0.5in; right: 1in; margin: 0; }
.l { position: absolute; left: -5ch; } .r { position: absolute; left: 62ch; }
</style></head><body>${pages.join('')}</body></html>`;
}

/* --------------------------------------------------------------------------- the view -- */

export function ScriptView({ desk, onBoards }: { desk: Desk; onBoards: () => void }) {
  const { script } = desk.board;
  const [choice, setChoice] = useState<PageChoice>(() => readChoice(PAGES));
  const [side, setSide] = useState(520);
  const [tab, setTab] = useState<'pages' | 'scenes' | 'people'>('pages');
  const editor = useRef<EditorView | null>(null);
  // The pages wait until one pauses.
  const [slow, setSlow] = useState(script);
  useEffect(() => {
    const t = setTimeout(() => setSlow(script), script.length > 20_000 ? 350 : 90);
    return () => clearTimeout(t);
  }, [script]);
  const s = useMemo(() => parseFountain(slow), [slow]);
  const pages = useMemo(() => pagesOf(s, choice), [s, choice]);
  const scenes = useMemo(() => scenesOf(s), [s]);
  const parts = useMemo(() => (tab === 'scenes' ? eighthsOf(s, choice) : []), [s, choice, tab]);
  const voices = useMemo(() => (tab === 'people' ? voicesOf(s) : []), [s, tab]);
  const name = safe(s.title.Title || desk.board.name);
  const write = (v: string) => desk.edit('Write the script', (b) => ({ ...b, script: v }), 'script');
  const go = (line: number) => {
    const v = editor.current;
    if (!v || line + 1 > v.state.doc.lines) return;
    const at = v.state.doc.line(line + 1).from;
    v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    v.focus();
  };
  const make = (fill: 'beats' | 'one') => {
    // What was typed a moment ago counts too.
    const now = parseFountain(desk.board.script);
    if (!scenesOf(now).length) {
      notify('Write a scene first: a line such as INT. HALL - DAY begins one.');
      return;
    }
    let said = '';
    desk.edit('Panels from the script', (b) => {
      const r = fromScript(b, fill);
      said = [
        r.made && `${r.made} ${r.made === 1 ? 'scene was' : 'scenes were'} made`,
        r.renamed && `${r.renamed} ${r.renamed === 1 ? 'heading was' : 'headings were'} changed`,
        r.left && `${r.left} ${r.left === 1 ? 'scene of the board is' : 'scenes of the board are'} not in the script and stayed`,
      ]
        .filter(Boolean)
        .join(', ');
      // A board without a name of its own takes that of the script.
      return now.title.Title && b.name === 'Storyboard' ? { ...r.board, name: plain(now.title.Title.replace(/\n/g, ' ')) } : r.board;
    });
    notify(said ? `${said[0].toUpperCase()}${said.slice(1)}.` : 'The board is in step with the script.');
    if (said) onBoards();
  };
  const save = (as: 'fountain' | 'fdx' | 'pdf' | 'html') =>
    attempt(async () => {
      const file =
        as === 'fountain'
          ? new Blob([script], { type: 'text/plain' })
          : as === 'fdx'
            ? new Blob([writeFdx(parseFountain(script))], { type: 'application/xml' })
            : as === 'html'
              ? new Blob([scriptHtml(script, choice, desk.board.name)], { type: 'text/html' })
              : new Blob([(await scriptPdf(script, choice, desk.board.name)) as BlobPart], { type: 'application/pdf' });
      const r = await saveFile(`${name}.${as}`, file, '');
      if (r.saved) notify(`Saved as ${r.location}.`);
    });
  const set = (c: Partial<PageChoice>) => setChoice({ ...choice, ...c });
  return (
    <div class="sb-script" style={{ gridTemplateColumns: `minmax(0, 1fr) 6px ${side}px` }}>
      <div class="sb-write">
        <div class="es-bar">
          <label class="st-pick">
            <span>This line is</span>
            <select
              class="select"
              value=""
              onChange={(e) => {
                const kind = e.currentTarget.value;
                e.currentTarget.value = '';
                if (kind && editor.current) turnInto(editor.current, kind);
              }}
            >
              <option value="">…</option>
              {LINES.map(([k, n]) => (
                <option key={k} value={k}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              attempt(async () => {
                const [f] = await pickFiles(SCRIPTS);
                if (!f) return;
                const text = await readScript(f);
                desk.edit('Open a script', (b) => ({ ...b, script: text }));
              })
            }
          >
            Open a script…
          </button>
          {!script.trim() && (
            <button type="button" class="button button-small" onClick={() => write(EMPTY)}>
              Show me how
            </button>
          )}
          <span class="is-gap" />
          <button type="button" class="button button-small button-primary" title="A panel for every paragraph and every line that is said" onClick={() => make('beats')}>
            Make panels
          </button>
          <button type="button" class="button button-small" title="One empty panel for every scene" onClick={() => make('one')}>
            One panel a scene
          </button>
        </div>
        <div class="sb-code">
          <CodeEditor
            label="Script"
            value={script}
            onChange={write}
            wrap
            testId="sb-script"
            viewRef={editor}
            extensions={extras}
            placeholder={'INT. ENGINE HALL - DAY\n\nWhat is seen.\n\nNAME\nWhat is said.'}
          />
        </div>
      </div>
      <Splitter label="Width of the pages" side="after" value={side} min={300} max={860} onChange={setSide} />
      <div class="sb-pages">
        <Tabs
          label="The script as"
          value={tab}
          onChange={setTab}
          items={[
            ['pages', `Pages (${pages.length})`],
            ['scenes', `Scenes (${scenes.length})`],
            ['people', 'Voices'],
          ]}
        />
        {tab === 'pages' && (
          <>
            <div class="sb-row sb-page-bar">
              <Pick
                label="Paper"
                hideLabel
                value={choice.paper}
                options={[
                  ['a4', 'A4'],
                  ['letter', 'Letter'],
                ]}
                onChange={(paper) => set({ paper })}
              />
              <Check label="Numbers" on={choice.numbers} onChange={(numbers) => set({ numbers })} />
              <Check label="Notes" on={choice.notes} onChange={(notes) => set({ notes })} />
              <span class="is-gap" />
              <button type="button" class="button button-small" onClick={() => save('pdf')}>
                PDF
              </button>
              <button type="button" class="button button-small" onClick={() => save('fountain')}>
                Fountain
              </button>
              <button type="button" class="button button-small" onClick={() => save('fdx')}>
                Final Draft
              </button>
              <button type="button" class="button button-small" onClick={() => printDocument(scriptHtml(script, choice, desk.board.name))}>
                Print
              </button>
            </div>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
            <section class="sb-sheets" aria-label="Pages of the script" tabIndex={0}>
              {pages.map((p) => (
                <div key={p.number} class={`sb-page is-${choice.paper}`} style={{ '--sb-page': `${side - 44}px` }}>
                  {p.number > 1 && <span class="sb-page-number">{p.number}.</span>}
                  <PageLines page={p} onLine={go} />
                </div>
              ))}
            </section>
          </>
        )}
        {tab === 'scenes' && (
          <ol class="sb-found">
            {scenes.map((x, i) => (
              <li key={`${x.line}`}>
                <button type="button" onClick={() => go(x.line)}>
                  <b>
                    {x.number} {x.heading || 'Without a heading'}
                  </b>
                  {x.synopsis && <span>{x.synopsis}</span>}
                  <span class="is-muted">
                    {eighths(parts[i] ?? 1)} of a page{x.people.length > 0 && `, ${x.people.join(', ')}`}
                  </span>
                </button>
              </li>
            ))}
            {!scenes.length && <li class="is-muted">A line such as INT. HALL - DAY begins a scene.</li>}
          </ol>
        )}
        {tab === 'people' && (
          <div class="sb-voices">
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Lines</th>
                  <th scope="col">Words</th>
                  <th scope="col">Time</th>
                  <th scope="col">Scenes</th>
                </tr>
              </thead>
              <tbody>
                {voices.map((v) => (
                  <tr key={v.name}>
                    <th scope="row">{v.name}</th>
                    <td>{v.lines}</td>
                    <td>{v.words}</td>
                    <td>{minutes(v.seconds)}</td>
                    <td>{v.scenes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p class="is-muted">The whole script is {pages.length === 1 ? 'one page' : `${pages.length} pages`}: about as many minutes.</p>
          </div>
        )}
      </div>
    </div>
  );
}
