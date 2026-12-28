/** Font Studio: fonts drawn, opened, spaced, given rules, looked at, and written; and fonts from handwriting. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { type OpenChoice, stopEngine, warmUp } from '../../lib/font/engine';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { pickFiles, readBinaryFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { ACCEPT, AddDialog, type Asked, FontsDialog, HandDialog, ManyDialog, makeAccents, OpenDialog, tryOpen } from './_ft-dialogs';
import { BOARD, type BoardChoice, TOOLS } from './_ft-draw';
import { FontView } from './_ft-font';
import { copyLines, GlyphView, pasteLines } from './_ft-glyph';
import { LettersView } from './_ft-letters';
import { ProofView, RulesView } from './_ft-rules';
import { SpaceView } from './_ft-space';
import { Desk } from './_ft-state';
import { Dialog, isTyping, keyOf, type Menu, MenuBar, OwnWindow, Tabs } from './_studio';

type Tab = 'letters' | 'letter' | 'space' | 'rules' | 'proof' | 'font';
type Window = 'fonts' | 'add' | 'many' | 'hand' | 'keys' | null;

function FontStudio() {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [, again] = useState(0);
  const [tab, setTab] = useState<Tab>('letters');
  const [win, setWin] = useState<Window>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [choice, setChoice] = useState<BoardChoice>(BOARD);
  const [busy, setBusy] = useState('');
  const root = useRef<HTMLDivElement>(null);

  const use = (d: Desk) => {
    void d.keep().then(() => saveDocument('font-studio:last', d.font.id));
    if ('__benchtopFont' in globalThis) (globalThis as { __benchtopFont?: Desk }).__benchtopFont = d;
    setDesk(d);
    setWin(null);
    setAsked(null);
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      const last = await loadDocument<string>('font-studio:last');
      const d = (last && (await Desk.open(last))) || Desk.fresh();
      if (live) use(d);
      else void d.close();
    })();
    return () => {
      live = false;
      stopEngine();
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
  // Python takes a moment to start: it does so while the first letters are looked at.
  useEffect(() => {
    if (tab === 'rules' || tab === 'proof' || tab === 'font') warmUp();
  }, [tab, desk]);

  const opened = (name: string, bytes: Uint8Array, choice1?: OpenChoice) =>
    attempt(async () => {
      setBusy(`Opening ${name}…`);
      try {
        const r = await tryOpen(name, bytes, choice1);
        if (r instanceof Desk) {
          use(r);
          setTab('letters');
          notify(`${r.font.info.family} ${r.font.info.style}: ${r.font.order.length} letters.`);
        } else {
          setWin(null);
          setAsked(r);
        }
      } finally {
        setBusy('');
      }
    });
  const bring = async (files: readonly File[]) => {
    const file = files.find((f) => /\.(ttf|otf|ttc|otc|woff2?|zip|ufoz)$/i.test(f.name)) ?? files[0];
    if (!file) return;
    if (/^image\/(?!svg)/.test(file.type) && desk) {
      const image = await createImageBitmap(file);
      desk.behind.set(desk.at, { image, x: 0, y: 0, k: (desk.font.lines.caps * 1.1) / image.height, seen: 0.45 });
      setTab('letter');
      desk.tell();
      return;
    }
    const { bytes } = await readBinaryFile(file);
    await opened(file.name, bytes);
  };
  useIncomingFiles((files) => void attempt(() => bring(files)));
  const openFiles = () => attempt(async () => bring(await pickFiles(ACCEPT)));
  const open = (name: string) => {
    desk?.choose(name);
    setTab('letter');
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (!desk || win || asked || e.defaultPrevented) return;
    if (root.current && !root.current.isConnected) return;
    const k = keyOf(e);
    const mine: Record<string, () => unknown> = {
      'Ctrl+Z': desk.undo,
      'Ctrl+Shift+Z': desk.redo,
      'Ctrl+Y': desk.redo,
      'Ctrl+O': openFiles,
      ...(isTyping(e)
        ? {}
        : {
            F1: () => setWin('keys'),
            Insert: () => setWin('add'),
            'Ctrl+C': () => (tab === 'letter' || tab === 'letters') && attempt(() => copyLines(desk)),
            'Ctrl+V': () => (tab === 'letter' || tab === 'letters') && attempt(() => pasteLines(desk)),
          }),
    };
    // Text fields undo by themselves.
    if (isTyping(e) && !['Ctrl+O'].includes(k)) return;
    const f = mine[k];
    if (!f) return;
    e.preventDefault();
    f();
  };
  useEffect(() => {
    const d = (e: KeyboardEvent) => keys.current(e);
    addEventListener('keydown', d);
    return () => removeEventListener('keydown', d);
  }, []);

  if (!desk) return <div class="tool tool-frame ft-studio" />;
  const f = desk.font;
  const many = desk.picked.size > 1;
  const MENUS: Menu[] = [
    {
      label: 'File',
      items: [
        { label: 'New or open…', run: () => setWin('fonts') },
        { label: 'Open a font file…', keys: 'Ctrl+O', run: openFiles },
        { label: 'From handwriting…', run: () => setWin('hand') },
        null,
        { label: 'Save as a font…', run: () => setTab('font') },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: `Undo${desk.undoName ? ` ${desk.undoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Z', off: !desk.undoName, run: desk.undo },
        { label: `Redo${desk.redoName ? ` ${desk.redoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Shift+Z', off: !desk.redoName, run: desk.redo },
        null,
        { label: 'Copy the outline', keys: 'Ctrl+C', run: () => attempt(() => copyLines(desk)) },
        { label: 'Paste an outline or a drawing', keys: 'Ctrl+V', run: () => attempt(() => pasteLines(desk)) },
        null,
        { label: 'Choose all letters', run: () => desk.pick(f.order) },
        { label: 'Choose none', off: !desk.picked.size, run: () => desk.pick([]) },
      ],
    },
    {
      label: 'Letters',
      items: [
        { label: 'Add letters…', keys: 'Insert', run: () => setWin('add') },
        { label: 'Make accented letters', run: () => makeAccents(desk) },
        { label: many ? `Change ${desk.picked.size} letters…` : `Change ${desk.at}…`, run: () => setWin('many') },
        null,
        { label: 'Space and distances', run: () => setTab('space') },
        { label: 'Checks', run: () => setTab('font') },
        { label: 'Keys…', keys: 'F1', run: () => setWin('keys') },
      ],
    },
  ];
  return (
    <div
      class="tool tool-frame ft-studio"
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
        <MenuBar label="Font Studio" menus={MENUS} />
        <span class="as-title ft-name" title={`${f.info.family} ${f.info.style}`}>
          {f.info.family} {f.info.style}
        </span>
        <Tabs
          label="The font"
          value={tab}
          onChange={setTab}
          items={[
            ['letters', 'Letters'],
            ['letter', 'Draw'],
            ['space', 'Spacing'],
            ['rules', 'Rules'],
            ['proof', 'Try it'],
            ['font', 'Font and files'],
          ]}
        />
        <OwnWindow id="font-studio" title="Font Studio" />
      </header>
      {tab === 'letters' ? (
        <LettersView key={f.id} desk={desk} onOpen={open} />
      ) : tab === 'letter' ? (
        <GlyphView desk={desk} choice={choice} onChoice={setChoice} />
      ) : tab === 'space' ? (
        <SpaceView desk={desk} onOpen={open} />
      ) : tab === 'rules' ? (
        <RulesView desk={desk} />
      ) : tab === 'proof' ? (
        <ProofView desk={desk} />
      ) : (
        <FontView
          desk={desk}
          onShow={(names) => {
            desk.pick(names);
            desk.choose(names[0]);
            setTab('letters');
          }}
        />
      )}
      {busy && (
        <p class="ft-busy" role="status">
          {busy}
        </p>
      )}
      {win === 'fonts' && (
        <FontsDialog
          desk={desk}
          onClose={() => setWin(null)}
          onDesk={use}
          onFiles={openFiles}
          onAsk={(a) => {
            setWin(null);
            setAsked(a);
          }}
          onHand={() => setWin('hand')}
        />
      )}
      {win === 'add' && <AddDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'many' && <ManyDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'hand' && <HandDialog onClose={() => setWin(null)} onDesk={use} />}
      {asked && <OpenDialog asked={asked} onClose={() => setAsked(null)} onOpen={(c) => void opened(asked.name, asked.bytes, c)} />}
      {win === 'keys' && (
        <Dialog title="Keys" onClose={() => setWin(null)}>
          <dl class="ft-keys">
            {(
              [
                ...TOOLS.map((t) => [t.key, t.name] as const),
                ['Arrow keys', 'Move the chosen points by 1; with Shift by 10, with Ctrl by 100. With none chosen: the next letter'],
                ['Double-click', 'A point: corner or smooth. A line: all of its points'],
                ['Alt + click', 'A new point on a line'],
                ['Alt + drag', 'A handle that leaves the other one alone'],
                ['Shift + drag', 'Level or upright'],
                ['Ctrl+A, Delete', 'All points; delete the chosen ones'],
                ['Ctrl+D, Ctrl+J', 'Duplicate lines; join ends'],
                ['Page Up, Page Down', 'The letter before, the next one'],
                ['Wheel, 0', 'Larger and smaller; the whole letter'],
                ['Space bar', 'Hold it to move the paper'],
                ['Enter', 'In the table: draw the letter. With the points: end the line'],
              ] as const
            ).map(([k, what]) => (
              <div key={k}>
                <dt>
                  <kbd>{k}</kbd>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      )}
    </div>
  );
}
export default defineWorkspaceTool(FontStudio);
