/** Game Studio: write games with Phaser, draw their scenes in Phaser Editor 3, run them beside the code and give them away. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { compile, served } from '../../lib/game/compile';
import type { Reference } from '../../lib/game/docs';
import {
  cleanPath,
  contentsOf,
  extOf,
  fileOf,
  freePath,
  type Game,
  type GameFile,
  kindOf,
  type Message,
  mainOf,
  nameOf,
  openZip,
  PHASER,
  packGame,
  placeFor,
  type Version,
  withFiles,
  zipOf,
} from '../../lib/game/project';
import { asOnePage, forServer, phaserFiles } from '../../lib/game/publish';
import { newScene, STARTERS } from '../../lib/game/starters';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { openLink, pickFiles, readBinaryFile, saveFile } from '../../platform';
import { phaserParts } from '../../platform/phaser';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { CodePad, type EditorHandle } from './_codepad';
import { FileTree, Preview } from './_gm-files';
import { About, Help } from './_gm-help';
import { habits, type Place, ReferenceView } from './_gm-ref';
import { GameConsole, GameScreen, type Line, type Run, SCREENS, type Screen } from './_gm-run';
import { type FromEditor, Scenes, type ScenesHandle } from './_gm-scenes';
import { fromStarter, type Kept, lastGame, library, loadGame, loadList, loadStorage, newGame, reference, removeGame, saveGame, saveStorage } from './_gm-state';
import { clamp, Sure } from './_shared';
import { Ask, type Asked, Dialog, keyOf, type Menu, MenuBar, OwnWindow, Pick, Splitter, Tabs } from './_studio';
import { MissingApp, useBundledApp } from './bundled-app';

const OPEN = '.zip,.js,.mjs,.ts,.jsx,.tsx,.json,.html,.css,.png,.jpg,.jpeg,.webp,.gif,.svg,.mp3,.ogg,.wav,.m4a,.mp4,.webm,.ttf,.otf,.woff,.woff2,.xml,.fnt,.txt,.csv,.scene,.glsl';
type Tab = 'code' | 'scenes' | 'reference';
interface Prefs {
  size: number;
  /** The part of the width that the game takes, in hundredths. */
  part: number;
  screen: Screen;
  shapes: boolean;
  again: boolean;
}

let runs = 0;

function GameStudio() {
  const [game, setGame] = useState<Game>(() => ({ id: '', name: 'My game', phaser: '4', main: '', files: [], changed: 0 }));
  const [kept, setKept] = useState<readonly Kept[]>([]);
  const [open, setOpen] = useState('');
  const [tab, setTab] = useState<Tab>('code');
  /** The scene editor starts when it is first asked for, and stays. */
  const [drawn, setDrawn] = useState(false);
  const [messages, setMessages] = useState<readonly Message[]>([]);
  const [run, setRun] = useState<Run | null>(null);
  const [lines, setLines] = useState<readonly Line[]>([]);
  const [busy, setBusy] = useState('');
  const [dialog, setDialog] = useState<'new' | 'kept' | 'help' | 'about' | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [prefs, setPrefs] = useState<Prefs>({ size: 14, part: 45, screen: '', shapes: false, again: false });
  const [at, setAt] = useState([1, 1]);
  const [book, setBook] = useState<Reference | null>(null);
  const [bookFailed, setBookFailed] = useState('');
  const [question, setQuestion] = useState('');
  const [place, setPlace] = useState<Place | null>(null);
  const phaser = useBundledApp('phaser');
  const drawer = useBundledApp('phaser-editor');
  const latest = useRef(game);
  latest.current = game;
  const files = useRef<readonly GameFile[]>(game.files);
  files.current = game.files;
  const editor = useRef<EditorHandle | null>(null);
  const scenes = useRef<ScenesHandle | null>(null);
  const glass = useRef<HTMLDivElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const waiting = useRef(0);
  const keeping = useRef(0);
  /** The reference as the editor reads it while one writes. */
  const words = useRef<Reference | null>(null);
  words.current = book;
  const language = useMemo(() => habits(words, files), []);
  const file = game.files.find((f) => f.path === open) ?? null;
  const isText = file?.text !== undefined && extOf(file.path) !== 'svg';

  /* ---------------------------------------------------------------- keeping -- */
  useEffect(() => {
    void (async () => {
      const [last, list, p] = await Promise.all([lastGame(), loadList(), loadDocument<Prefs>('game:prefs')]);
      if (p) setPrefs((was) => ({ ...was, ...p }));
      setKept(list);
      const robot = STARTERS.find((s) => s.id === 'robot') ?? STARTERS[0];
      show(last ?? fromStarter(robot), last ? undefined : robot.open);
    })();
    return () => {
      // What was typed in the last moment is kept too.
      if (waiting.current) {
        clearTimeout(waiting.current);
        void saveGame(latest.current);
      }
    };
  }, []);
  const show = (g: Game, first?: string) => {
    latest.current = g;
    setGame(g);
    setOpen(first ?? (g.main || g.files[0]?.path) ?? '');
    setMessages([]);
    setLines([]);
    setRun(null);
    setTab('code');
    setDrawn(false);
  };
  const flush = async () => {
    if (!waiting.current) return;
    clearTimeout(waiting.current);
    waiting.current = 0;
    setKept(await saveGame(latest.current));
  };
  const change = (patch: Partial<Game>) => {
    const next = { ...latest.current, ...patch, changed: Date.now() };
    latest.current = next;
    setGame(next);
    clearTimeout(waiting.current);
    waiting.current = window.setTimeout(() => {
      waiting.current = 0;
      void saveGame(latest.current).then(setKept);
    }, 500);
  };
  const begin = (g: Game, first?: string) =>
    attempt(async () => {
      await flush();
      setDialog(null);
      show(g, first);
      setKept(await saveGame(g));
    });
  const prefer = (to: Partial<Prefs>) => {
    const next = { ...prefs, ...to };
    setPrefs(next);
    clearTimeout(keeping.current);
    keeping.current = window.setTimeout(() => void saveDocument('game:prefs', next), 300);
  };
  const put = (more: readonly GameFile[]) => change({ files: withFiles(latest.current.files, more) });
  const write = (path: string, text: string) => change({ files: latest.current.files.map((f) => (f.path === path ? { path, text } : f)) });

  /* -------------------------------------------------------------- the reference -- */
  useEffect(() => {
    if (!phaser || !game.id) return;
    let live = true;
    setBook(null);
    setBookFailed('');
    // After the page has settled: it is a few megabytes to read.
    const soon = setTimeout(
      () =>
        reference(game.phaser).then(
          (r) => live && setBook(r),
          (e) => live && setBookFailed(e instanceof Error ? e.message : String(e)),
        ),
      600,
    );
    return () => {
      live = false;
      clearTimeout(soon);
    };
  }, [phaser, game.phaser, game.id !== '']);
  const lookUp = () => {
    const word = tab === 'code' ? (editor.current?.word() ?? '') : '';
    setTab('reference');
    if (word) {
      setQuestion(word);
      setPlace(null);
    }
  };

  /* ---------------------------------------------------------------- running -- */
  const goTo = (path: string, line: number, col?: number) => {
    if (!latest.current.files.some((f) => f.path === path)) return;
    setTab('code');
    setOpen(path);
    // The other file has to be there before the pen can go to its line.
    setTimeout(() => editor.current?.go(line || 1, col), 30);
  };
  const start = (scene = '', focus = true) =>
    attempt(async () => {
      if (busy || !phaser) return;
      setBusy('Getting ready…');
      try {
        await scenes.current?.save();
        const g = latest.current;
        const made = await compile(g);
        setMessages(made.messages);
        heard.current.lines = [];
        setLines([]);
        if (!made.page) {
          setRun(null);
          const first = made.messages.find((m) => m.kind === 'error');
          if (first?.file) goTo(first.file, first.line, first.col);
          return;
        }
        setRun({ id: ++runs, page: made.page, phaser: await library(made.page.phaser), files: served(g.files), storage: await loadStorage(g.id), scene, shapes: prefs.shapes, focus });
      } finally {
        setBusy('');
      }
    });
  /** A game may write sixty times a second: what it says is shown ten times a second. */
  const heard = useRef<{ lines: Line[]; soon: number }>({ lines: [], soon: 0 });
  const alike = (a: Line | undefined, b: Omit<Line, 'times'> | undefined) => !!a && !!b && a.text === b.text && a.kind === b.kind;
  const hear = (l: Omit<Line, 'times'>) => {
    const h = heard.current;
    const last = h.lines[h.lines.length - 1];
    if (alike(last, l)) h.lines[h.lines.length - 1] = { ...last, times: last.times + 1 };
    else h.lines.push({ ...l, times: 1 });
    h.soon ||= window.setTimeout(() => {
      h.soon = 0;
      const more = h.lines.splice(0);
      setLines((was) => {
        const end = was[was.length - 1];
        const all = alike(end, more[0]) ? [...was.slice(0, -1), { ...end, times: end.times + more[0].times }, ...more.slice(1)] : [...was, ...more];
        return all.slice(-500);
      });
    }, 100);
  };
  // For those who like to see at once what a change does.
  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    if (!prefs.again || !run) return;
    const t = setTimeout(() => void startRef.current(run.scene, false), 900);
    return () => clearTimeout(t);
  }, [game.files]);

  /* ------------------------------------------------------------------ files -- */
  const take = (list: readonly File[]) =>
    attempt(async () => {
      if (!list.length) return;
      const given: { name: string; bytes: Uint8Array }[] = [];
      for (const f of list) given.push({ name: f.name, bytes: (await readBinaryFile(f)).bytes });
      if (given.length === 1 && extOf(given[0].name) === 'zip') {
        await begin(newGame(openZip(given[0].name.replace(/\.zip$/i, ''), given[0].bytes)));
        return;
      }
      if (given.some((g) => extOf(g.name) === 'zip')) notify('A .zip is a game of its own: open it alone.');
      add(given.filter((g) => extOf(g.name) !== 'zip'));
    });
  const add = (given: readonly { name: string; bytes: Uint8Array }[]) => {
    const now = latest.current.files;
    const more: GameFile[] = [];
    for (const g of given) {
      const path = freePath(placeFor(cleanPath(g.name) ?? 'file', now), (p) => [...now, ...more].some((f) => f.path === p));
      more.push(fileOf(path, g.bytes));
    }
    if (!more.length) return;
    put(more);
    setTab('code');
    setOpen(more[0].path);
    if (more.length > 1) notify(`${more.length} files are in the game now.`);
  };
  useIncomingFiles((f) => void take(f));
  const taken = (p: string) => latest.current.files.some((f) => f.path.toLowerCase() === p.toLowerCase());
  const addFile = () =>
    setAsked({
      title: 'New file',
      label: 'Its name; folders with a slash, as in data/words.json',
      value: 'part.js',
      done: (v) => {
        const path = cleanPath(v);
        if (!path || taken(path)) return notify(path ? `There is a ${path} already.` : 'This name cannot be used.', 'error');
        put([{ path, text: extOf(path) === 'json' ? '{\n}\n' : '' }]);
        setTab('code');
        setOpen(path);
      },
    });
  const addScene = () =>
    setAsked({
      title: 'New scene',
      label: 'Its name, one word with a capital letter',
      value: 'Garden',
      done: (v) => {
        const word = v.replace(/[^\w$]/g, '').replace(/^\d+/, '');
        const ts = /\.tsx?$/.test(latest.current.main);
        const path = `scenes/${word}.${ts ? 'ts' : 'js'}`;
        if (!word || taken(path)) return notify(word ? `There is a ${path} already.` : 'This name cannot be used.', 'error');
        put([{ path, text: newScene(word, ts) }]);
        setTab('code');
        setOpen(path);
        notify(`Import it in ${latest.current.main} and put ${word} into the list “scene: […]”.`);
      },
    });
  const rename = () =>
    file &&
    setAsked({
      title: 'Rename or move',
      label: 'New name, with its folder',
      value: file.path,
      done: (v) => {
        const path = cleanPath(v);
        if (!path || path === file.path) return;
        if (taken(path) && path.toLowerCase() !== file.path.toLowerCase()) return notify(`There is a ${path} already.`, 'error');
        change({
          files: withFiles(
            game.files.filter((f) => f !== file),
            [{ ...file, path }],
          ),
          ...(game.main === file.path ? { main: path } : {}),
        });
        setOpen(path);
      },
    });
  const remove = () => {
    if (!file) return;
    setAsked({
      title: 'Remove this file',
      label: `${file.path} is gone after this: what is in it does not come back.`,
      ok: 'Remove',
      done: () => {
        const rest = latest.current.files.filter((f) => f.path !== file.path);
        change({ files: rest, ...(latest.current.main === file.path ? { main: mainOf(rest) } : {}) });
        setOpen(mainOf(rest) || (rest[0]?.path ?? ''));
      },
    });
  };
  const fromEditor = (c: FromEditor) => {
    const now = latest.current;
    if (c.write) put([c.write]);
    else if (c.remove) {
      const rest = now.files.filter((f) => f.path !== c.remove);
      change({ files: rest, ...(now.main === c.remove ? { main: mainOf(rest) } : {}) });
    } else if (c.move) {
      const [from, to] = c.move;
      const f = now.files.find((x) => x.path === from);
      if (!f) return;
      change({
        files: withFiles(
          now.files.filter((x) => x !== f),
          [{ ...f, path: to }],
        ),
        ...(now.main === from ? { main: to } : {}),
      });
      setOpen((o) => (o === from ? to : o));
    }
  };

  /* ----------------------------------------------------------------- giving away -- */
  const give = (how: 'server' | 'page') =>
    attempt(async () => {
      await scenes.current?.save();
      const g = latest.current;
      setBusy('Putting it together…');
      try {
        const got = await phaserParts(phaserFiles(g));
        const text = (n: string) => new TextDecoder().decode(got[n]);
        const parts = { phaser: text(PHASER[g.phaser].file), player: text('player.js'), licence: text('LICENSE.txt') };
        const made = how === 'page' ? await asOnePage(g, parts) : await forServer(g, parts);
        setMessages(made.messages);
        if (!made.made) {
          const first = made.messages.find((m) => m.kind === 'error');
          if (first?.file) goTo(first.file, first.line, first.col);
          notify('The game has mistakes: they are listed under the code.', 'error');
          return;
        }
        const name = cleanPath(g.name)?.replaceAll('/', '-') ?? 'game';
        if (typeof made.made === 'string') await saveFile(`${name}.html`, made.made, 'text/html');
        else await saveFile(`${name}-web.zip`, zipOf(made.made), 'application/zip');
      } finally {
        setBusy('');
      }
    });

  const menus: Menu[] = [
    {
      label: 'Game',
      items: [
        { label: 'New…', run: () => setDialog('new') },
        {
          label: 'My games…',
          run: () =>
            void attempt(async () => {
              await flush();
              setKept(await loadList());
              setDialog('kept');
            }),
        },
        { label: 'Open a project (.zip)…', run: () => void attempt(async () => take(await pickFiles('.zip'))) },
        { label: 'Rename…', run: () => setAsked({ title: 'Rename the game', label: 'Its name', value: game.name, done: (name) => change({ name }) }) },
        null,
        {
          label: 'Save the project (.zip)…',
          run: () =>
            void attempt(async () => {
              await scenes.current?.save();
              await saveFile(`${cleanPath(latest.current.name)?.replaceAll('/', '-') ?? 'game'}.zip`, packGame(latest.current), 'application/zip');
            }),
        },
        { label: 'The finished game as one page (.html)…', off: !phaser, run: () => void give('page') },
        { label: 'The finished game for a web server (.zip)…', off: !phaser, run: () => void give('server') },
      ],
    },
    {
      label: 'Files',
      items: [
        { label: 'New file…', run: addFile },
        { label: 'New scene written in code…', run: addScene },
        { label: 'Add from the computer…', run: () => void attempt(async () => take(await pickFiles(OPEN))) },
        null,
        { label: 'Rename or move…', off: !file, run: () => void rename() },
        { label: 'Save this file…', off: !file, run: () => void attempt(async () => void (file && (await saveFile(nameOf(file.path), contentsOf(file))))) },
        { label: 'Remove…', off: !file, run: remove },
        null,
        {
          label: 'The game begins with this file',
          on: !!file && game.main === file.path,
          off: !file || (kindOf(file.path) !== 'code' && extOf(file.path) !== 'html'),
          run: () => file && change({ main: file.path }),
        },
      ],
    },
    {
      label: 'Run',
      items: [
        { label: 'Run', keys: 'F9', off: !phaser, run: () => void start() },
        { label: 'Stop', off: !run, run: () => setRun(null) },
        { label: 'Run again after every change', on: prefs.again, run: () => prefer({ again: !prefs.again }) },
        { label: 'Show the outlines of physics', on: prefs.shapes, run: () => prefer({ shapes: !prefs.shapes }) },
        null,
        ...(['4', '3'] as const).map((v: Version) => ({ label: `Phaser ${PHASER[v].version}`, on: game.phaser === v, run: () => change({ phaser: v }) })),
        null,
        {
          label: 'Forget what the game has stored',
          run: () =>
            void attempt(async () => {
              await saveStorage(game.id, null);
              notify('The game begins as if it were new.');
            }),
        },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Larger letters', off: prefs.size >= 24, run: () => prefer({ size: prefs.size + 1 }) },
        { label: 'Smaller letters', off: prefs.size <= 10, run: () => prefer({ size: prefs.size - 1 }) },
        {
          label: 'Find in the text',
          keys: 'Ctrl+F',
          off: !isText,
          run: () => {
            setTab('code');
            setTimeout(() => editor.current?.find(), 30);
          },
        },
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'Look up the word at the pen', keys: 'F1', run: lookUp },
        { label: 'Pieces to take over…', run: () => setDialog('help') },
        { label: 'Phaser and its editor…', run: () => setDialog('about') },
      ],
    },
  ];
  /* The keys work wherever the focus is; the running game has its own, but for F9. */
  const keys = useRef<(k: string) => boolean>(() => false);
  keys.current = (k) => {
    if (dialog || asked) return false;
    if (k === 'F9' || k === 'Ctrl+Enter') void start();
    else if (k === 'F1') lookUp();
    else return false;
    return true;
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog[open]') || !keys.current(keyOf(e))) return;
      e.preventDefault();
    };
    addEventListener('keydown', down, true);
    return () => removeEventListener('keydown', down, true);
  }, []);

  const errors = messages.filter((m) => m.kind === 'error').length;
  const writing = tab === 'code' && isText && kindOf(open) === 'code';
  /** Pieces go into the script that was open, or the one with which the game begins. */
  const putCode = (code: string) => {
    if (writing) editor.current?.put(code);
    else {
      const to = kindOf(open) === 'code' ? open : game.main;
      setTab('code');
      setOpen(to);
      setTimeout(() => editor.current?.put(code), 40);
    }
  };
  const room = body.current?.clientWidth || 1200;
  // The scene editor has the whole width until a game runs.
  const wide = tab === 'scenes' && !run;
  return (
    <div
      class={`tool tool-frame gm${wide ? ' is-wide' : ''}`}
      ref={body}
      style={{ '--editor-font-size': `${prefs.size}px`, '--gm-part': `${prefs.part}%` }}
      onDragOver={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const f = [...(e.dataTransfer?.files ?? [])];
        if (!f.length) return;
        e.preventDefault();
        e.stopPropagation();
        void take(f);
      }}
    >
      <header class="dw-head">
        <MenuBar label="Menu of the studio" menus={menus} />
        <h2>{game.name}</h2>
        <Tabs
          label="What to do"
          value={tab}
          onChange={(t) => {
            setTab(t);
            if (t === 'scenes') setDrawn(true);
          }}
          items={[
            ['code', 'Code'],
            ['scenes', 'Scenes'],
            ['reference', 'Reference'],
          ]}
        />
        <OwnWindow id="game-studio" title="Game Studio" />
      </header>
      <div class="gm-work">
        <section class={`gm-code${tab === 'code' ? '' : ' is-off'}`} aria-label="Files and code">
          <aside class="gm-side">
            <FileTree
              files={game.files}
              open={open}
              main={game.main}
              onOpen={(p) => {
                setOpen(p);
              }}
            />
            <div class="gm-add">
              <button type="button" class="button button-small" onClick={addFile}>
                New file
              </button>
              <button type="button" class="button button-small" onClick={() => void attempt(async () => take(await pickFiles(OPEN)))}>
                Add files…
              </button>
            </div>
          </aside>
          <div class="gm-text">
            {file && !isText && <Preview file={file} onPut={kindOf(game.main) === 'code' ? putCode : null} />}
            {file && isText && (
              <CodePad
                project={game.id}
                file={{ name: file.path, text: file.text ?? '' }}
                messages={messages}
                onChange={write}
                onPlace={(l, c) => setAt([l, c])}
                handle={editor}
                extensions={language}
                testId="game-editor"
              />
            )}
            {!file && <p class="tool-note dw-hint">Choose a file on the left.</p>}
            {messages.length > 0 && (
              <ul class="dw-messages" aria-label="Mistakes and remarks">
                {messages.slice(0, 200).map((m, i) => (
                  <li key={i} class={m.kind === 'error' ? 'is-error' : ''}>
                    <button type="button" class="cl-link" disabled={!m.line} onClick={() => goTo(m.file, m.line, m.col)}>
                      {m.line ? `${m.file} line ${m.line}` : m.file || 'Game'}
                    </button>
                    <span>{m.text}</span>
                  </li>
                ))}
              </ul>
            )}
            <footer class="dw-status">
              <span role="status">{busy || (errors ? `${errors} ${errors === 1 ? 'mistake' : 'mistakes'}` : run ? 'Running' : 'Kept on this computer')}</span>
              <span>Phaser {PHASER[game.phaser].version}</span>
              {isText && (
                <span>
                  Line {at[0]}, column {at[1]}
                </span>
              )}
            </footer>
          </div>
        </section>
        {tab === 'reference' && (
          <section class="gm-book" aria-label="Phaser’s reference">
            {phaser === null ? <MissingApp name="Phaser" /> : <ReferenceView reference={book} failed={bookFailed} question={question} onQuestion={setQuestion} place={place} onPlace={setPlace} />}
          </section>
        )}
        {tab === 'scenes' && drawer === null && <MissingApp name="Phaser Editor" />}
        {drawn && drawer && game.id && (
          <Scenes
            key={game.id}
            game={game}
            shown={tab === 'scenes'}
            handle={scenes}
            onChange={fromEditor}
            onPlay={(scene) => void start(scene)}
            onLink={(url) => void attempt(() => openLink(url))}
            note={
              game.phaser === '4' && (
                <p class="gm-note">
                  Scenes drawn here are for Phaser 3, and this game runs with Phaser {PHASER['4'].version}.{' '}
                  <button type="button" class="button button-small" onClick={() => change({ phaser: '3' })}>
                    Run it with Phaser {PHASER['3'].version}
                  </button>
                </p>
              )
            }
          />
        )}
      </div>
      {!wide && (
        <>
          <Splitter label="Width of the game" value={(prefs.part / 100) * room} min={0.2 * room} max={0.75 * room} side="after" onChange={(v) => prefer({ part: clamp((v / room) * 100, 20, 75) })} />
          <section class="gm-run" aria-label="The game">
            <div class="dos-bar">
              <button type="button" class="button button-small button-primary" disabled={!!busy || !phaser} onClick={() => void start(run?.scene)}>
                Run
              </button>
              <button type="button" class="button button-small" disabled={!run} onClick={() => setRun(null)}>
                Stop
              </button>
              <Pick label="Screen" hideLabel value={prefs.screen} options={SCREENS} onChange={(screen) => prefer({ screen })} />
              <button type="button" class="button button-small" disabled={!run} onClick={() => void attempt(async () => glass.current?.requestFullscreen())}>
                Full screen
              </button>
            </div>
            {phaser === null ? (
              <MissingApp name="Phaser" />
            ) : (
              <GameScreen
                run={run}
                name={game.name}
                screen={prefs.screen}
                glass={glass}
                onLine={hear}
                onStorage={(d) => void saveStorage(game.id, d)}
                onAgain={() => void start(run?.scene)}
                idle={<p>{busy || (errors ? 'The mistakes under the code have to go first.' : 'F9 runs the game here.')}</p>}
              />
            )}
            <GameConsole lines={lines} onClear={() => setLines([])} known={(p) => game.files.some((f) => f.path === p)} onGo={goTo} />
          </section>
        </>
      )}

      {asked && <Ask asked={asked} onClose={() => setAsked(null)} />}
      {dialog === 'help' && <Help onClose={() => setDialog(null)} onPut={kindOf(game.main) === 'code' ? putCode : null} />}
      {dialog === 'about' && <About onClose={() => setDialog(null)} />}
      {dialog === 'new' && (
        <Dialog title="New game" onClose={() => setDialog(null)}>
          <div class="dw-kept">
            {STARTERS.map((s) => (
              <button key={s.id} type="button" class="dw-starter" onClick={() => void begin(fromStarter(s), s.open)}>
                <strong>{s.name}</strong>
                <span>{s.what}</span>
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {dialog === 'kept' && (
        <Dialog title="My games" onClose={() => setDialog(null)}>
          <ul class="dw-kept">
            {kept.map((k) => (
              <li key={k.id}>
                <button
                  type="button"
                  class="dw-starter"
                  onClick={() =>
                    void attempt(async () => {
                      const g = await loadGame(k.id);
                      if (g) await begin(g);
                      else notify('This game could not be read.', 'error');
                    })
                  }
                >
                  <strong>{k.name}</strong>
                  <span>
                    Phaser {k.phaser}, {new Date(k.changed).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    {k.id === game.id ? ', open now' : ''}
                  </span>
                </button>
                {k.id !== game.id && (
                  <Sure sure={`Delete “${k.name}” with its files?`} onConfirm={() => void attempt(async () => setKept(await removeGame(k.id)))}>
                    Delete
                  </Sure>
                )}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </div>
  );
}

export default defineWorkspaceTool(GameStudio);
