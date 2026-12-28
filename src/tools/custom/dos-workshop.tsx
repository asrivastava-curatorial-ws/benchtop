/** DOS Workshop: write DOS programs in C, Pascal, BASIC and assembler, run them beside the text, and change finished ones. */
import { unzipSync, zipSync } from 'fflate';
import { useEffect, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { fromSource, toSource } from '../../lib/dos/ctext';
import { applied } from '../../lib/dos/exe';
import { filesOf, type Look, type Machine } from '../../lib/dos/machine';
import { buildProject, canBuild, dosName, EMPTY, errorsOf, extOf, LANGS, type Lang, langOf, mainOf, type Project, type Source, STARTERS, toRun } from '../../lib/dos/project';
import { confOf, FLOPPIES, makeFloppy, newSetup, openDos, packJsdos, programs, runLines, type Setup, SPEEDS, startsAlone } from '../../lib/dos/setup';
import { type Built, type Message, MODELS, type Model } from '../../lib/dos/tools';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { pickFiles, readBinaryFile, saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import type { EditorHandle } from './_codepad';
import { DosScreen } from './_dos-screen';
import { addProgram, loadFiles, loadShelf, type Program, saveFiles, sizeText } from './_dos-state';
import { DosEditor } from './_dw-editor';
import { Help } from './_dw-help';
import { type Inside, InsideView } from './_dw-inside';
import { emptyProject, fromStarter, type Kept, lastProject, loadList, loadProject, newProject, removeProject, saveProject } from './_dw-state';
import { Sure } from './_shared';
import { Ask, type Asked, Dialog, keyOf, type Menu, MenuBar, OwnWindow, Tabs } from './_studio';

const OPEN = '.c,.h,.pas,.inc,.bas,.bi,.asm,.zip,.exe,.com,.jsdos';
const LANGUAGE: Readonly<Record<Lang, string>> = { c: 'C', pas: 'Pascal', bas: 'BASIC', asm: 'Assembler' };
interface Prefs {
  classic: boolean;
  size: number;
}
type Window = 'new' | 'kept' | 'help' | 'data' | 'shelf' | null;
/** A name for a file as the compilers and DOS can both use it. */
const cleaned = (name: string): string =>
  name
    .trim()
    .replace(/[^\w.-]/g, '_')
    .slice(0, 40);

function DosWorkshop() {
  const [project, setProject] = useState<Project>(() => emptyProject('c'));
  const [ready, setReady] = useState(false);
  const [kept, setKept] = useState<readonly Kept[]>([]);
  const [open, setOpen] = useState('main.c');
  const [mode, setMode] = useState<'write' | 'inside'>('write');
  const [messages, setMessages] = useState<readonly Message[]>([]);
  const [built, setBuilt] = useState<{ bytes: Uint8Array; ext: Built['ext']; of: readonly Source[] } | null>(null);
  const [busy, setBusy] = useState('');
  const [running, setRunning] = useState('');
  const [inside, setInside] = useState<Inside | null>(null);
  const [dialog, setDialog] = useState<Window>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [shelf, setShelf] = useState<readonly Program[]>([]);
  const [look, setLook] = useState<Look>({ smooth: false, aspect: true, lock: false });
  const [prefs, setPrefs] = useState<Prefs>({ classic: false, size: 14 });
  const [place, setPlace] = useState([1, 1]);
  const machine = useRef<Machine | null>(null);
  const editor = useRef<EditorHandle | null>(null);
  const latest = useRef(project);
  latest.current = project;
  const waiting = useRef(0);
  const file = project.files.find((f) => f.name === open) ?? project.files[0];
  const lang = langOf(project.main) ?? 'c';

  /* ---------------------------------------------------------------- keeping -- */
  useEffect(() => {
    void (async () => {
      const [last, list, l, p] = await Promise.all([lastProject(), loadList(), loadDocument<Look>('dos:look'), loadDocument<Prefs>('dosw:prefs')]);
      if (l) setLook(l);
      if (p) setPrefs(p);
      setKept(list);
      show(last ?? fromStarter(STARTERS[0]));
      setReady(true);
      setTimeout(() => editor.current?.focus(), 50);
    })();
    return () => {
      // What was typed in the last moment is kept too.
      if (waiting.current) {
        clearTimeout(waiting.current);
        void saveProject(latest.current);
      }
    };
  }, []);
  const show = (p: Project) => {
    setProject(p);
    setOpen(p.main);
    setMessages([]);
    setBuilt(null);
    setMode('write');
  };
  const flush = async () => {
    if (!waiting.current) return;
    clearTimeout(waiting.current);
    waiting.current = 0;
    setKept(await saveProject(latest.current));
  };
  const change = (patch: Partial<Project>) => {
    const next = { ...latest.current, ...patch, changed: Date.now() };
    latest.current = next;
    setProject(next);
    clearTimeout(waiting.current);
    waiting.current = window.setTimeout(() => {
      waiting.current = 0;
      void saveProject(latest.current).then(setKept);
    }, 500);
  };
  const begin = (p: Project) =>
    attempt(async () => {
      await flush();
      setDialog(null);
      show(p);
      setKept(await saveProject(p));
    });
  const prefer = (to: Partial<Prefs>) => {
    const next = { ...prefs, ...to };
    setPrefs(next);
    void saveDocument('dosw:prefs', next);
  };
  const write = (name: string, text: string) => change({ files: latest.current.files.map((f) => (f.name === name ? { ...f, text } : f)) });

  /* --------------------------------------------------------------- building -- */
  const build = async (): Promise<Built | null> => {
    const p = latest.current;
    setBusy('Building…');
    try {
      const b = await buildProject(p);
      setMessages(b.messages);
      if (!b.program) {
        const first = b.messages.find((m) => m.kind === 'error' && m.line && p.files.some((f) => f.name === m.file));
        if (first) goTo(first);
        setBuilt(null);
        return null;
      }
      setBuilt({ bytes: b.program, ext: b.ext, of: p.files });
      return b;
    } finally {
      setBusy('');
    }
  };
  const buildOnly = async () => {
    if (await build()) notify('Built, without mistakes.');
  };
  const goTo = (m: Message) => {
    setMode('write');
    if (latest.current.files.some((f) => f.name === m.file)) setOpen(m.file);
    // The other file has to be there before the pen can go to its line.
    setTimeout(() => editor.current?.go(m.line || 1, m.col), 30);
  };
  const start = async (name: string, files: Parameters<Machine['start']>[2], setup: Setup) => {
    const m = machine.current;
    if (!m) return;
    if (m.running) await m.stop();
    await m.start(setup.engine, confOf(setup), files);
    setRunning(name);
    m.focus();
  };
  const run = () =>
    attempt(async () => {
      if (busy) return;
      if (mode === 'inside') {
        if (inside) await tryInside(inside);
        return;
      }
      const b = await build();
      if (!b?.program) return;
      const p = latest.current;
      const r = toRun(p.name, { program: b.program, ext: b.ext }, p.data, p.speed);
      await start(p.name, r.files, r.setup);
    });
  const program = async (): Promise<{ bytes: Uint8Array; ext: string } | null> => {
    if (built && built.of === latest.current.files) return built;
    const b = await build();
    return b?.program ? { bytes: b.program, ext: b.ext } : null;
  };
  const withProgram = (use: (p: { bytes: Uint8Array; ext: string }, all: Project) => Promise<unknown>) =>
    attempt(async () => {
      const p = await program();
      if (p) await use(p, latest.current);
      else notify('The program has mistakes: they are listed under the text.', 'error');
    });

  /* --------------------------------------------------------- finished programs -- */
  const tryInside = async (i: Inside) => {
    const now = applied(i.bytes, i.changes);
    const files = i.files.map((f) => (f.path === i.path ? { ...f, contents: now } : f));
    await start(i.name, files, i.setup ?? newSetup({ run: runLines(i.path) }));
  };
  const openInside = (name: string, files: Inside['files'], setup: Setup | null, more: Partial<Inside> = {}) => {
    const path = more.path ?? programs(files).find((p) => /\.(exe|com)$/i.test(p)) ?? '';
    const bytes = files.find((f) => f.path === path)?.contents;
    if (!bytes) return notify('There is no .exe or .com in it.', 'error');
    setInside({ name, path, files, setup, bytes, changes: [], undone: [], ...more });
    setMode('inside');
  };
  const take = (list: readonly File[]) =>
    attempt(async () => {
      if (!list.length) return;
      const given: { name: string; bytes: Uint8Array }[] = [];
      for (const f of list) given.push({ name: f.name, bytes: (await readBinaryFile(f)).bytes });
      const sources: Source[] = [];
      const data: { path: string; contents: Uint8Array }[] = [];
      const add = (name: string, bytes: Uint8Array) => {
        if (langOf(name)) sources.push({ name: cleaned(name.split('/').at(-1) ?? name), text: fromSource(bytes).replace(/\r\n?/g, '\n') });
        else if (!/(^|\/)\.|\.(o|obj|bak)$/i.test(name)) data.push({ path: name, contents: bytes });
      };
      for (const g of given) {
        if (extOf(g.name) !== 'zip') add(g.name, g.bytes);
        else for (const [n, b] of Object.entries(unzipSync(g.bytes))) if (!n.endsWith('/')) add(n, b);
      }
      if (sources.length) {
        const name = (given.length === 1 ? given[0].name : mainOf(sources)).replace(/\.[^.]+$/, '');
        await begin(newProject(name, sources, { data }));
        return;
      }
      const o = await openDos(given);
      openInside(o.name, o.files, o.setup);
    });
  useIncomingFiles((f) => void take(f));

  /* ------------------------------------------------------------------- menus -- */
  const openKept = async () => {
    await flush();
    setKept(await loadList());
    setDialog('kept');
  };
  const openShelf = async () => {
    setShelf(await loadShelf());
    setDialog('shelf');
  };
  const addFile = () =>
    setAsked({
      title: 'New file',
      label: 'Its name, with .c, .h, .pas, .bas or .asm',
      value: `part.${lang}`,
      done: (v) => {
        const name = cleaned(v);
        if (project.files.some((f) => f.name.toLowerCase() === name.toLowerCase())) return notify(`There is a ${name} already.`, 'error');
        const l = langOf(name);
        if (!l) return notify('The name says which language it is: it ends in .c, .h, .pas, .bas or .asm.', 'error');
        const word = name.replace(/\.[^.]+$/, '');
        const text =
          l === 'pas'
            ? `unit ${word};\n\ninterface\n\nimplementation\n\nend.\n`
            : l === 'asm' && lang === 'c'
              ? 'section .text\n\nglobal _name\n_name:\n        ret\n'
              : l === lang || extOf(name) === 'h'
                ? '\n'
                : EMPTY[l].text;
        change({ files: [...project.files, { name, text }] });
        setOpen(name);
      },
    });
  const renameFile = () =>
    setAsked({
      title: 'Rename the file',
      label: 'New name',
      value: file.name,
      done: (v) => {
        const name = cleaned(v);
        if (name === file.name) return;
        if (project.files.some((f) => f.name.toLowerCase() === name.toLowerCase() && f !== file) || !langOf(name)) return notify(`${name} cannot be used here.`, 'error');
        change({ files: project.files.map((f) => (f === file ? { ...f, name } : f)), ...(project.main === file.name ? { main: name } : {}) });
        setOpen(name);
      },
    });
  const speeds = SPEEDS.map(([v, name]) => ({ label: name, on: project.speed === v, run: () => change({ speed: v }) }));
  const menus: Menu[] = [
    {
      label: 'Program',
      items: [
        { label: 'New…', run: () => setDialog('new') },
        { label: 'My programs…', run: () => void attempt(openKept) },
        { label: 'Open from the computer…', run: () => void attempt(async () => take(await pickFiles(OPEN))) },
        { label: 'Rename…', run: () => setAsked({ title: 'Rename the program', label: 'Its name', value: project.name, done: (name) => change({ name }) }) },
        null,
        {
          label: project.files.length > 1 || project.data.length ? 'Save the sources as .zip…' : 'Save the source…',
          run: () =>
            void attempt(async () => {
              const text = (s: Source) => toSource(s.text.replace(/\r?\n/g, '\r\n'));
              if (project.files.length === 1 && !project.data.length) await saveFile(file.name, text(file), 'text/plain');
              else
                await saveFile(
                  `${project.name}.zip`,
                  zipSync(Object.fromEntries([...project.files.map((f) => [f.name, text(f)]), ...project.data.map((d) => [d.path, d.contents])])),
                  'application/zip',
                );
            }),
        },
        {
          label: 'Save the finished program…',
          run: () =>
            void withProgram((p, all) =>
              saveFile(
                startsAlone(p.bytes) ? `${dosName(all.name)}.IMG` : `${dosName(all.name)}.${p.ext.toUpperCase()}`,
                startsAlone(p.bytes) ? toRun(all.name, { program: p.bytes, ext: p.ext }).files[0].contents : p.bytes,
              ),
            ),
        },
        {
          label: 'As a floppy disk…',
          run: () =>
            void withProgram((p, all) => {
              const r = toRun(all.name, { program: p.bytes, ext: p.ext }, all.data);
              return saveFile(`${all.name}.img`, r.setup.boot ? r.files[0].contents : makeFloppy(r.files, FLOPPIES[0], dosName(all.name)));
            }),
        },
        {
          label: 'For js-dos (.jsdos)…',
          run: () =>
            void withProgram(async (p, all) => {
              const r = toRun(all.name, { program: p.bytes, ext: p.ext }, all.data, all.speed);
              await saveFile(`${all.name}.jsdos`, await packJsdos(r.files, confOf(r.setup)), 'application/zip');
            }),
        },
        {
          label: 'Put it on the DOS Player’s shelf',
          run: () =>
            void withProgram(async (p, all) => {
              const r = toRun(all.name, { program: p.bytes, ext: p.ext }, all.data, all.speed);
              await addProgram(all.name, r.files, r.setup);
              notify(`“${all.name}” is on the shelf of the DOS Player.`);
            }),
        },
      ],
    },
    {
      label: 'Files',
      items: [
        { label: 'New file…', run: addFile },
        {
          label: 'Add from the computer…',
          run: () =>
            void attempt(async () => {
              const added: Source[] = [];
              const data = [...project.data];
              for (const f of await pickFiles()) {
                const b = (await readBinaryFile(f)).bytes;
                if (langOf(f.name)) added.push({ name: cleaned(f.name), text: fromSource(b).replace(/\r\n?/g, '\n') });
                else data.push({ path: f.name, contents: b });
              }
              change({ files: [...project.files.filter((f) => !added.some((a) => a.name === f.name)), ...added], data: data.filter((d, i) => data.findLastIndex((x) => x.path === d.path) === i) });
              if (added[0]) setOpen(added[0].name);
            }),
        },
        { label: 'Rename this file…', run: renameFile },
        {
          label: 'Remove this file…',
          off: project.files.length < 2,
          run: () =>
            setAsked({
              title: 'Remove this file',
              label: `${file.name} is gone after this: what was written in it does not come back.`,
              ok: 'Remove',
              done: () => {
                const files = project.files.filter((f) => f !== file);
                change({ files, ...(project.main === file.name ? { main: mainOf(files) } : {}) });
                setOpen(files[0].name);
              },
            }),
        },
        null,
        { label: 'The program is this file', on: project.main === file.name, off: !canBuild(file.name), run: () => change({ main: file.name }) },
        { label: 'Files the program reads…', run: () => setDialog('data') },
      ],
    },
    {
      label: 'Build',
      items: [
        { label: 'Build and run', keys: 'F9', run: () => void run() },
        { label: 'Build only', keys: 'Alt+F9', run: () => void attempt(buildOnly) },
        { label: 'Look inside what was built', run: () => void withProgram(async (p, all) => openInside(all.name, toRun(all.name, { program: p.bytes, ext: p.ext }, all.data).files, null)) },
        null,
        ...MODELS.map(([m, name]) => ({ label: name, on: project.model === m, off: lang !== 'c', run: () => change({ model: m as Model }) })),
        null,
        { label: 'Speed of the computer', items: speeds },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Blue, as it used to be', on: prefs.classic, run: () => prefer({ classic: !prefs.classic }) },
        { label: 'Larger letters', off: prefs.size >= 24, run: () => prefer({ size: prefs.size + 1 }) },
        { label: 'Smaller letters', off: prefs.size <= 10, run: () => prefer({ size: prefs.size - 1 }) },
        { label: 'Find in the text', keys: 'Ctrl+F', run: () => editor.current?.find() },
      ],
    },
    { label: 'Help', items: [{ label: 'What the languages know here…', keys: 'F1', run: () => setDialog('help') }] },
  ];
  /* The keys of the old editors work wherever the focus is; the running program has its own. */
  const keys = useRef<(k: string) => boolean>(() => false);
  keys.current = (k) => {
    if (dialog || asked) return false;
    if (k === 'F9' || k === 'Ctrl+F9') void run();
    else if (k === 'Alt+F9') void attempt(buildOnly);
    else if (k === 'F1') setDialog('help');
    else return false;
    return true;
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog[open]') || !keys.current(keyOf(e))) return;
      e.preventDefault();
    };
    addEventListener('keydown', down);
    return () => removeEventListener('keydown', down);
  }, []);
  const errors = errorsOf(messages);
  const current = built && built.of === project.files ? built : null;
  const status = busy || (errors ? `${errors} ${errors === 1 ? 'mistake' : 'mistakes'}` : current ? `Built: ${current.bytes.length.toLocaleString('en-IN')} bytes` : 'Not built yet');
  return (
    <div
      class={`tool tool-frame dw${prefs.classic ? ' is-classic' : ''}`}
      style={{ '--editor-font-size': `${prefs.size}px` }}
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
        <MenuBar label="Menu of the workshop" menus={menus} />
        <h2>{mode === 'inside' && inside ? inside.name : project.name}</h2>
        <Tabs
          label="What to do"
          value={mode}
          onChange={setMode}
          items={[
            ['write', 'Write a program'],
            ['inside', 'Change a finished one'],
          ]}
        />
        <OwnWindow id="dos-workshop" title="DOS Workshop" />
      </header>
      <section class="dw-left" aria-label={mode === 'write' ? 'The text of the program' : 'The finished program'}>
        {mode === 'write' ? (
          <>
            <div class="dw-tabs">
              <Tabs label="Files" value={file.name} onChange={setOpen} items={project.files.map((f) => [f.name, f.name] as const)} />
              <button type="button" class="st-tab" title="New file" aria-label="New file" onClick={addFile}>
                +
              </button>
            </div>
            {ready && <DosEditor project={project.id} file={file} messages={messages} onChange={write} onPlace={(l, c) => setPlace([l, c])} handle={editor} />}
            {messages.length > 0 && (
              <ul class="dw-messages" aria-label="Mistakes and remarks">
                {messages.slice(0, 200).map((m, i) => (
                  <li key={i} class={m.kind === 'error' ? 'is-error' : ''}>
                    <button type="button" class="cl-link" disabled={!m.line} onClick={() => goTo(m)}>
                      {m.line ? `${project.files.length > 1 ? `${m.file} ` : ''}line ${m.line}` : m.file || 'Program'}
                    </button>
                    <span>{m.text}</span>
                  </li>
                ))}
              </ul>
            )}
            <footer class="dw-status">
              <span role="status">{status}</span>
              <span>
                {LANGUAGE[lang]}
                {lang === 'c' ? `, ${project.model === 'com' ? '.COM' : project.model}` : ''}
              </span>
              <span>
                Line {place[0]}, column {place[1]}
              </span>
            </footer>
          </>
        ) : (
          <>
            <div class="dw-row dw-open">
              <button type="button" class="button button-primary" onClick={() => void attempt(async () => take(await pickFiles('.exe,.com,.zip,.jsdos,.img')))}>
                Open a program…
              </button>
              <button type="button" class="button" onClick={() => void attempt(openShelf)}>
                From the DOS Player…
              </button>
              <button type="button" class="button" onClick={() => void withProgram(async (p, all) => openInside(all.name, toRun(all.name, { program: p.bytes, ext: p.ext }, all.data).files, null))}>
                What was written here
              </button>
            </div>
            {inside ? (
              <>
                {programs(inside.files).filter((p) => /\.(exe|com)$/i.test(p)).length > 1 && (
                  <label class="dw-row st-pick">
                    <span>Program</span>
                    <select class="select" value={inside.path} onChange={(e) => openInside(inside.name, inside.files, inside.setup, { path: e.currentTarget.value, shelf: inside.shelf })}>
                      {programs(inside.files)
                        .filter((p) => /\.(exe|com)$/i.test(p))
                        .map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                <InsideView it={inside} onChange={setInside} />
                <footer class="dw-status">
                  <button
                    type="button"
                    class="button button-small"
                    disabled={!inside.changes.length}
                    onClick={() => setInside({ ...inside, changes: inside.changes.slice(0, -1), undone: [...inside.undone, inside.changes[inside.changes.length - 1]] })}
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    class="button button-small"
                    disabled={!inside.undone.length}
                    onClick={() => setInside({ ...inside, changes: [...inside.changes, inside.undone[inside.undone.length - 1]], undone: inside.undone.slice(0, -1) })}
                  >
                    Redo
                  </button>
                  <button
                    type="button"
                    class="button button-small button-primary"
                    onClick={() => void attempt(async () => void (await saveFile(inside.path.split('/').at(-1) ?? 'PROGRAM.EXE', applied(inside.bytes, inside.changes))))}
                  >
                    Save the program…
                  </button>
                  {inside.shelf && (
                    <button
                      type="button"
                      class="button button-small"
                      disabled={!inside.changes.length}
                      onClick={() =>
                        void attempt(async () => {
                          const now = applied(inside.bytes, inside.changes);
                          const files = (await loadFiles(inside.shelf as string)).map((f) => (f.path === inside.path ? { ...f, contents: now } : f));
                          await saveFiles(inside.shelf as string, files);
                          setInside({ ...inside, files, bytes: now, changes: [], undone: [] });
                          notify('The changed program is on the shelf.');
                        })
                      }
                    >
                      Put it back on the shelf
                    </button>
                  )}
                </footer>
              </>
            ) : (
              <p class="tool-note dw-hint">
                Open an .exe or .com: its texts can be changed in place, its bytes and its machine code too, and it can be tried at once. The language it was written in does not come back from it.
              </p>
            )}
          </>
        )}
      </section>
      <DosScreen
        name={running || project.name}
        look={look}
        onLook={(to) => {
          const next = { ...look, ...to };
          setLook(next);
          void saveDocument('dos:look', next);
        }}
        onReady={(m) => {
          machine.current = m;
        }}
        onExit={() => setRunning('')}
        idle={<p>{busy || (mode === 'write' ? 'F9 builds the program and runs it here.' : 'The program runs here.')}</p>}
      >
        <button type="button" class="button button-small button-primary" disabled={!!busy || (mode === 'inside' && !inside)} onClick={() => void run()}>
          {mode === 'write' ? 'Build and run' : 'Try it'}
        </button>
        <button
          type="button"
          class="button button-small"
          disabled={!running}
          onClick={() =>
            void attempt(async () => {
              await machine.current?.stop();
              setRunning('');
            })
          }
        >
          Stop
        </button>
      </DosScreen>

      {asked && <Ask asked={asked} onClose={() => setAsked(null)} />}
      {dialog === 'help' && <Help lang={lang} onClose={() => setDialog(null)} />}
      {dialog === 'new' && (
        <Dialog title="New program" wide onClose={() => setDialog(null)}>
          <div class="dw-starters">
            {LANGS.map(([l, name]) => (
              <section key={l} aria-label={name}>
                <h3>{name}</h3>
                {STARTERS.filter((s) => s.lang === l).map((s) => (
                  <button key={s.id} type="button" class="dw-starter" onClick={() => void begin(fromStarter(s))}>
                    <strong>{s.name}</strong>
                    <span>{s.what}</span>
                  </button>
                ))}
                <button type="button" class="dw-starter" onClick={() => void begin(emptyProject(l))}>
                  <strong>Empty</strong>
                  <span>Only what every {name} program has.</span>
                </button>
              </section>
            ))}
          </div>
        </Dialog>
      )}
      {dialog === 'kept' && (
        <Dialog title="My programs" onClose={() => setDialog(null)}>
          <ul class="dw-kept">
            {kept.map((k) => (
              <li key={k.id}>
                <button
                  type="button"
                  class="dw-starter"
                  onClick={() =>
                    void attempt(async () => {
                      const p = await loadProject(k.id);
                      if (p) await begin(p);
                      else notify('This program could not be read.', 'error');
                    })
                  }
                >
                  <strong>{k.name}</strong>
                  <span>
                    {LANGUAGE[k.lang]}, {new Date(k.changed).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    {k.id === project.id ? ', open now' : ''}
                  </span>
                </button>
                {k.id !== project.id && (
                  <Sure sure={`Delete “${k.name}” with its files?`} onConfirm={() => void attempt(async () => setKept(await removeProject(k.id)))}>
                    Delete
                  </Sure>
                )}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
      {dialog === 'shelf' && (
        <Dialog title="From the DOS Player" onClose={() => setDialog(null)}>
          <ul class="dw-kept">
            {shelf.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  class="dw-starter"
                  onClick={() =>
                    void attempt(async () => {
                      const files = await loadFiles(p.id);
                      setDialog(null);
                      openInside(p.name, files, p.setup, { shelf: p.id });
                    })
                  }
                >
                  <strong>{p.name}</strong>
                  <span>{sizeText(p.size)}</span>
                </button>
              </li>
            ))}
            {!shelf.length && <li class="is-muted">The shelf of the DOS Player is empty.</li>}
          </ul>
        </Dialog>
      )}
      {dialog === 'data' && (
        <Dialog title="Files the program reads" onClose={() => setDialog(null)}>
          <p>They stand beside the program when it runs, on a floppy and in a .jsdos file.</p>
          <ul class="dos-files">
            {project.data.map((d) => (
              <li key={d.path}>
                <button type="button" class="cl-link" title="Save this file" onClick={() => void attempt(async () => void (await saveFile(d.path.split('/').at(-1) ?? 'FILE', d.contents)))}>
                  {d.path}
                </button>
                <small>{sizeText(d.contents.length)}</small>
                <button type="button" class="button button-small" aria-label={`Remove ${d.path}`} onClick={() => change({ data: project.data.filter((x) => x !== d) })}>
                  Remove
                </button>
              </li>
            ))}
            {!project.data.length && <li class="is-muted">None yet.</li>}
          </ul>
          <div class="cl-buttons">
            <button
              type="button"
              class="button"
              onClick={() =>
                void attempt(async () => {
                  const added: { path: string; contents: Uint8Array }[] = [];
                  for (const f of await pickFiles()) added.push({ path: f.name, contents: (await readBinaryFile(f)).bytes });
                  if (added.length) change({ data: [...latest.current.data.filter((d) => !added.some((a) => a.path === d.path)), ...added] });
                })
              }
            >
              Add files…
            </button>
            <button
              type="button"
              class="button"
              disabled={running !== project.name}
              title="Files the running program has made or changed"
              onClick={() =>
                void attempt(async () => {
                  const m = machine.current;
                  if (!m?.running) return;
                  const own = `${dosName(project.name)}.`;
                  const added: { path: string; contents: Uint8Array }[] = [];
                  for (const f of filesOf(await m.tree())) if (!f.path.toUpperCase().startsWith(own) && f.size < 4_000_000) added.push({ path: f.path, contents: (await m.read(f.path)).slice() });
                  change({ data: added });
                  notify(added.length ? `${added.length} files are kept with the program.` : 'It has written nothing.');
                })
              }
            >
              Take over what it has written
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
export default defineWorkspaceTool(DosWorkshop);
