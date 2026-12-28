/** Storyboard Studio: the script, drawn panels with a camera, the animatic, the shot list, and sheets for paper. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { navigate, toolHref } from '../../app/router';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { parseFountain } from '../../lib/storyboard/fountain';
import { addPanels, isBlank, newBoard } from '../../lib/storyboard/model';
import { lengthOf } from '../../lib/storyboard/time';
import { pickFiles } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { BoardsView, handsOf } from './_sb-boards';
import { BoardDialog, ExportDialog, OpenDialog, ShareDialog } from './_sb-dialogs';
import { type DrawHands, DrawView, TOOL_KEYS } from './_sb-draw';
import { BOARDS, isBoard, openBoard, panelsFrom } from './_sb-out';
import { readScript, ScriptView } from './_sb-script';
import { SetDialog } from './_sb-set';
import { SheetsView } from './_sb-sheets';
import { ShotsView } from './_sb-shots';
import { addPicture } from './_sb-side';
import { Desk, LAST } from './_sb-state';
import { Dialog, isTyping, keyOf, type Menu, MenuBar, OwnWindow, Tabs } from './_studio';

type Tab = 'script' | 'draw' | 'boards' | 'shots' | 'sheets';
type Window = 'new' | 'about' | 'open' | 'export' | 'share' | 'keys' | null;
const SCRIPT = /\.(fountain|fdx|txt|md|spmd)$/i;

function StoryboardStudio() {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [, again] = useState(0);
  const [tab, setTab] = useState<Tab>('draw');
  const [win, setWin] = useState<Window>(null);
  const [set, setSet] = useState<string | null>(null);
  const [out, setOut] = useState<Parameters<typeof ExportDialog>[0]['first']>('film');
  const hands = useRef<DrawHands>({ easel: null });
  const root = useRef<HTMLDivElement>(null);
  const tabbed = useRef(false);
  const holding = useRef<{ used: boolean } | null>(null);
  const toggle = useRef<() => void>(() => {});

  const use = (d: Desk, to?: Tab) => {
    void saveDocument(LAST, { id: d.board.id, tab: to ?? tab });
    const hook = globalThis as { __benchtopBoard?: Desk };
    if ('__benchtopBoard' in globalThis) hook.__benchtopBoard = d;
    setDesk(d);
    if (to) setTab(to);
    setWin(null);
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      const last = await loadDocument<{ id: string; tab: Tab }>(LAST);
      const d = (last?.id ? await Desk.open(last.id) : null) ?? (await Desk.add(newBoard('Storyboard')));
      if (live) use(d, last?.tab ?? 'draw');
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
  const go = (t: Tab) => {
    desk?.stop();
    desk?.pause();
    if (desk) void saveDocument(LAST, { id: desk.board.id, tab: t });
    setTab(t);
  };
  const open = (id: string) =>
    attempt(async () => {
      if (id === desk?.board.id) {
        setWin(null);
        return;
      }
      // What is open is kept first: the list shows it as it is.
      const d = await Desk.open(id);
      if (!d) throw new Error('This board could not be read.');
      use(d);
    });
  const bring = async (files: readonly File[]) => {
    if (!files.length) return;
    if (files.some(isBoard)) {
      try {
        use(await openBoard(files), 'boards');
      } catch (e) {
        const d = (e as { desk?: Desk }).desk;
        if (d) use(d, 'boards');
        throw e;
      }
      return;
    }
    const script = files.find((f) => SCRIPT.test(f.name));
    if (script) {
      const text = await readScript(script);
      // An untouched board takes the script; a board with work in it is left alone.
      const own = desk && !desk.board.script.trim() && desk.board.scenes.length === 1 && isBlank(desk.panel) && !desk.board.scenes[0].heading;
      const title = parseFountain(text).title.Title || script.name.replace(/\.[^.]+$/, '');
      if (own) {
        desk.edit('Open a script', (b) => ({ ...b, script: text, name: b.name === 'Storyboard' ? title : b.name }));
        go('script');
      } else use(await Desk.start(title, { script: text }), 'script');
      return;
    }
    if (!desk) return;
    const panels = await panelsFrom(desk, files);
    const blank = desk.board.scenes.length === 1 && desk.board.scenes[0].shots.length === 1 && isBlank(desk.panel);
    const was = desk.at;
    desk.edit('Open pictures', (b) => {
      const next = addPanels(b, was, panels, 'panel');
      return blank ? { ...next, scenes: next.scenes.map((s) => ({ ...s, shots: s.shots.map((x) => ({ ...x, panels: x.panels.filter((p) => p.id !== was) })) })) } : next;
    });
    if (panels[0]) desk.show(panels[0].id);
    notify(panels.length === 1 ? 'The picture is a panel now.' : `${panels.length} panels were made.`);
  };
  useIncomingFiles((files) => void attempt(() => bring(files)));
  const file = () => attempt(async () => bring(await pickFiles(BOARDS)));

  const h = desk && handsOf(desk);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (win || set !== null || e.defaultPrevented || !desk || !h) return;
    if (root.current && !root.current.isConnected) return;
    const k = keyOf(e);
    if (isTyping(e)) return;
    const el = e.target instanceof Element ? e.target.closest('button, a, summary, input, select, [role="button"], [role="separator"]') : null;
    if (el && tabbed.current && (e.key === ' ' || e.key === 'Enter')) return;
    if (el?.matches('input, select, [role="separator"], [role="tab"]') && /^(Arrow|Home|End|Page)/.test(e.key)) return;
    const draws = tab === 'draw';
    const list = draws || tab === 'boards';
    const size = (by: number) => {
      const pen = desk.pens[desk.tool as keyof typeof desk.pens];
      if (!pen) return;
      pen.size = Math.min(300, Math.max(1, Math.round(pen.size * by + (by > 1 ? 0.6 : -0.6))));
      desk.tell();
    };
    const run: Record<string, (() => unknown) | undefined> = {
      'Ctrl+O': () => setWin('open'),
      'Ctrl+Z': desk.undo,
      'Ctrl+Shift+Z': desk.redo,
      'Ctrl+Y': desk.redo,
      'Ctrl+Shift+E': () => setWin('export'),
      F1: () => setWin('keys'),
      'Ctrl+Enter': h.panel,
      'Ctrl+Shift+Enter': h.shot,
      'Ctrl+D': list ? h.twice : undefined,
      'Ctrl+C': list ? () => (draws && desk.picked.size ? copyInk(desk) : h.copy()) : undefined,
      'Ctrl+X': list
        ? () => {
            if (!draws || !desk.picked.size) {
              h.cut();
              return;
            }
            copyInk(desk);
            removeInk(desk);
          }
        : undefined,
      'Ctrl+V': list ? () => paste(desk, h.paste) : undefined,
      'Ctrl+A': draws ? () => hands.current.easel?.pickAll() : tab === 'boards' ? h.all : undefined,
      Delete: list ? () => (draws && desk.picked.size ? removeInk(desk) : h.remove()) : undefined,
      Backspace: list ? () => (draws && desk.picked.size ? removeInk(desk) : h.remove()) : undefined,
      ArrowRight: list ? () => desk.next(1) : undefined,
      ArrowLeft: list ? () => desk.next(-1) : undefined,
      Home: list ? () => desk.seek(0) : undefined,
      End: list ? () => desk.seek(lengthOf(desk.board) - 0.01) : undefined,
      Enter: tab === 'boards' ? () => go('draw') : undefined,
      Escape: draws
        ? () => {
            desk.stop();
            desk.picked = new Set();
            desk.tell();
          }
        : undefined,
      '[': draws ? () => size(1 / 1.2) : undefined,
      ']': draws ? () => size(1.2) : undefined,
      '0': draws ? () => hands.current.easel?.fit() : undefined,
      '+': draws ? () => hands.current.easel?.zoom(1.25) : undefined,
      '=': draws ? () => hands.current.easel?.zoom(1.25) : undefined,
      '-': draws ? () => hands.current.easel?.zoom(0.8) : undefined,
    };
    // The space bar moves the paper while it is held, and plays when it is only tapped.
    if (e.key === ' ' && list && !e.ctrlKey) {
      e.preventDefault();
      if (!e.repeat) holding.current = { used: false };
      if (draws && hands.current.easel) hands.current.easel.space = true;
      return;
    }
    const f = run[k];
    if (f) {
      e.preventDefault();
      f();
      return;
    }
    const tool = draws && k.length === 1 ? TOOL_KEYS[k] : undefined;
    if (tool) {
      e.preventDefault();
      desk.tool = tool;
      desk.tell();
    }
  };
  useEffect(() => {
    const d = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbed.current = true;
      keys.current(e);
    };
    const u = (e: KeyboardEvent) => {
      if (e.key !== ' ' || !holding.current) return;
      const tapped = !holding.current.used;
      holding.current = null;
      if (hands.current.easel) hands.current.easel.space = false;
      if (tapped) toggle.current();
    };
    const mouse = () => {
      tabbed.current = false;
      if (holding.current) holding.current.used = true;
    };
    const paste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, [contenteditable="true"], .cm-editor, dialog')) return;
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
      if (f) pasted.current?.(f, e);
    };
    addEventListener('keydown', d);
    addEventListener('keyup', u);
    addEventListener('pointerdown', mouse, true);
    addEventListener('paste', paste);
    return () => {
      removeEventListener('keydown', d);
      removeEventListener('keyup', u);
      removeEventListener('pointerdown', mouse, true);
      removeEventListener('paste', paste);
    };
  }, []);
  const pasted = useRef<((f: File, e: ClipboardEvent) => void) | null>(null);
  pasted.current = (f, e) => {
    if (!desk || (tab !== 'draw' && tab !== 'boards')) return;
    e.preventDefault();
    void attempt(() => addPicture(desk, f, 'Pasted picture'));
  };
  toggle.current = () => desk?.toggle();
  if (!desk || !h) return <div class="tool tool-frame sb-studio" />;

  const b = desk.board;
  const at = desk.place;
  const exportAs = (k: typeof out) => {
    setOut(k);
    setWin('export');
  };
  const MENUS: Menu[] = [
    {
      label: 'File',
      items: [
        { label: 'New storyboard…', run: () => setWin('new') },
        { label: 'Storyboards…', keys: 'Ctrl+O', run: () => setWin('open') },
        { label: 'Open a file…', run: file },
        null,
        { label: 'About this board…', run: () => setWin('about') },
        { label: 'Save a copy as a file…', run: () => exportAs('board') },
        null,
        { label: 'Export…', keys: 'Ctrl+Shift+E', run: () => setWin('export') },
        { label: 'On to the Video Studio…', run: () => exportAs('studio') },
        { label: 'Show it on the network…', run: () => setWin('share') },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: `Undo${desk.undoName ? ` ${desk.undoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Z', off: !desk.undoName, run: desk.undo },
        { label: `Redo${desk.redoName ? ` ${desk.redoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Shift+Z', off: !desk.redoName, run: desk.redo },
        null,
        { label: 'Cut panels', keys: 'Ctrl+X', run: h.cut },
        { label: 'Copy panels', keys: 'Ctrl+C', run: h.copy },
        { label: 'Paste', keys: 'Ctrl+V', run: () => paste(desk, h.paste) },
        { label: 'Duplicate panels', keys: 'Ctrl+D', run: h.twice },
        { label: 'Remove panels', keys: 'Delete', run: h.remove },
        null,
        { label: 'Choose all panels', run: h.all },
      ],
    },
    {
      label: 'Panel',
      items: [
        { label: 'New panel', keys: 'Ctrl+Enter', run: h.panel },
        { label: 'New shot', keys: 'Ctrl+Shift+Enter', run: h.shot },
        { label: 'New scene', run: h.scene },
        null,
        { label: 'A shot begins here', off: !at.panelAt, run: h.part },
        { label: 'Join with the shot before', off: !at.shotAt, run: h.join },
        { label: 'A scene begins here', off: !at.shotAt && !at.panelAt, run: h.partScene },
        { label: 'Join with the scene before', off: !at.sceneAt, run: h.joinScene },
        null,
        { label: 'Figures and set…', run: () => setSet('') },
        { label: 'Safe areas', on: b.guide.safe, run: () => desk.edit('Safe areas', (x) => ({ ...x, guide: { ...x.guide, safe: !x.guide.safe } })) },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Script', run: () => go('script') },
        { label: 'Draw', run: () => go('draw') },
        { label: 'Panels', run: () => go('boards') },
        { label: 'Shots', run: () => go('shots') },
        { label: 'Sheets', run: () => go('sheets') },
        null,
        { label: desk.playing ? 'Stop' : 'Play', keys: 'Space', run: desk.toggle },
        { label: 'Whole paper', keys: '0', off: tab !== 'draw', run: () => hands.current.easel?.fit() },
        null,
        { label: 'Keys…', keys: 'F1', run: () => setWin('keys') },
      ],
    },
  ];
  return (
    <div
      class="tool tool-frame sb-studio"
      ref={root}
      onDragOver={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        // A picture on the paper goes into this panel; everything else is opened.
        const here = tab === 'draw' && (e.target as Element).closest('.sb-paper') && files.every((f) => f.type.startsWith('image/'));
        void attempt(async () => {
          if (here) for (const f of files) await addPicture(desk, f, f.name.replace(/\.[^.]+$/, ''));
          else await bring(files);
        });
      }}
    >
      <header class="is-top">
        <MenuBar label="Storyboard Studio" menus={MENUS} />
        <button type="button" class="sb-title" title="About this board" onClick={() => setWin('about')}>
          {b.name}
        </button>
        <Tabs
          label="Storyboard Studio"
          value={tab}
          onChange={go}
          items={[
            ['script', 'Script'],
            ['draw', 'Draw'],
            ['boards', 'Panels'],
            ['shots', 'Shots'],
            ['sheets', 'Sheets'],
          ]}
        />
        <button type="button" class="button button-small button-primary" onClick={() => setWin('export')}>
          Export
        </button>
        <OwnWindow id="storyboard-studio" title="Storyboard Studio" />
      </header>
      {tab === 'script' && <ScriptView key={b.id} desk={desk} onBoards={() => go('boards')} />}
      {tab === 'draw' && <DrawView key={b.id} desk={desk} hands={hands} onSet={setSet} />}
      {tab === 'boards' && <BoardsView desk={desk} onDraw={() => go('draw')} />}
      {tab === 'shots' && <ShotsView desk={desk} onDraw={() => go('draw')} />}
      {tab === 'sheets' && <SheetsView desk={desk} />}
      {win === 'new' && <BoardDialog desk={null} onClose={() => setWin(null)} onMade={(d) => use(d, 'draw')} />}
      {win === 'about' && <BoardDialog desk={desk} onClose={() => setWin(null)} onMade={use} />}
      {win === 'open' && (
        <OpenDialog
          current={b.id}
          onClose={() => setWin(null)}
          onOpen={open}
          onNew={() => setWin('new')}
          onFile={() => {
            setWin(null);
            file();
          }}
        />
      )}
      {win === 'export' && <ExportDialog desk={desk} first={out} onClose={() => setWin(null)} onStudio={() => navigate(toolHref('video-studio'))} />}
      {win === 'share' && <ShareDialog desk={desk} onClose={() => setWin(null)} />}
      {set !== null && <SetDialog desk={desk} layer={set} onClose={() => setSet(null)} />}
      {win === 'keys' && (
        <Dialog title="Keys" onClose={() => setWin(null)}>
          <table class="data-table">
            <tbody>
              {(
                [
                  ['Space', 'Play and stop; held, the mouse moves the paper'],
                  ['← →', 'Panel before, panel after'],
                  ['Ctrl+Enter', 'New panel; with Shift a new shot'],
                  ['Ctrl+D, C, X, V', 'Duplicate, copy, cut, paste panels or what is chosen'],
                  ['P N B M E G', 'Pencil, pen, brush, marker, eraser, tone'],
                  ['L A R O T', 'Line, arrow, box, ellipse, text'],
                  ['V C H I', 'Choose, camera, move the paper, take a colour'],
                  ['[ ]', 'Smaller and larger pen'],
                  ['Shift', 'Straight lines, also towards a vanishing point; even boxes; turns in steps'],
                  ['Alt+click', 'Takes the colour there'],
                  ['Ctrl+wheel, + − 0', 'Nearer, farther, whole paper'],
                  ['Ctrl+Z, Ctrl+Shift+Z', 'Undo, redo'],
                  ['Ctrl+B, I, U', 'Bold, italic, underlined in the script'],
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

/* -------------------------------------------------------- what was drawn, on the clipboard -- */

let ink: { strokes: readonly import('../../lib/storyboard/model').Stroke[]; at: number } | null = null;
let panels = 0;
function copyInk(desk: Desk): void {
  const own = desk.own;
  if (!own) return;
  ink = { strokes: [...desk.picked].sort((a, b) => a - b).map((i) => own.strokes[i]), at: ++panels };
}
function removeInk(desk: Desk): void {
  const picked = desk.picked;
  desk.picked = new Set();
  desk.setLayer('Remove what is chosen', (l) => ({ ...l, strokes: l.strokes.filter((_, i) => !picked.has(i)) }));
}
function paste(desk: Desk, whole: () => void): void {
  if (!ink || (desk.tool !== 'select' && desk.shelf.length)) {
    whole();
    return;
  }
  const own = desk.own;
  if (!own || own.locked) return;
  const n = own.strokes.length;
  const list = ink.strokes;
  desk.setLayer('Paste', (l) => ({ ...l, strokes: [...l.strokes, ...list] }));
  desk.tool = 'select';
  desk.picked = new Set(list.map((_, i) => n + i));
  desk.tell();
}
export default defineWorkspaceTool(StoryboardStudio);
