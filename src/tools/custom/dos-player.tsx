/** DOS Player: a shelf of DOS programs that run in the window (js-dos's DOSBox and DOSBox-X), with their settings and files. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { type DosFile, type Engine, filesOf, type Look, type Machine } from '../../lib/dos/machine';
import { confOf, DOS_ACCEPT, dosPath, FLOPPIES, MACHINES, makeFloppy, newSetup, openDos, packJsdos, programs, runLines, type Setup, SOUNDS, SPEEDS } from '../../lib/dos/setup';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { isDesktop, pickFiles, readBinaryFile, saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { DosScreen } from './_dos-screen';
import { addProgram, changeProgram, loadFiles, loadShelf, type Program, removeProgram, saveFiles, sizeText } from './_dos-state';
import { openInDosboxX } from './_dos-x';
import { Sure } from './_shared';
import { Dialog, Num, OwnWindow, Pick, Tabs } from './_studio';

const PROMPT: Program = { id: 'prompt', name: 'DOS prompt', setup: newSetup({ run: 'ver' }), added: 0, size: 0 };
type Side = 'settings' | 'files' | 'said';
type Starters = typeof import('../../lib/dos/project');

/** The programs of the DOS Workshop, built here when one is chosen. */
function Samples({ onChoose, onClose }: { onChoose: (make: () => Promise<Program | null>) => void; onClose: () => void }) {
  const [all, setAll] = useState<Starters | null>(null);
  useEffect(() => void attempt(async () => setAll(await import('../../lib/dos/project'))), []);
  return (
    <Dialog title="Programs to try" onClose={onClose}>
      <p>They come from the DOS Workshop, where they can be read and changed.</p>
      <div class="dw-starters">
        {all?.STARTERS.filter((s) => !s.id.startsWith('hello')).map((s) => (
          <button
            key={s.id}
            type="button"
            class="dw-starter"
            onClick={() => {
              onClose();
              onChoose(async () => {
                const b = await all.buildProject({ files: s.files, main: all.mainOf(s.files), model: s.model ?? 'large' });
                if (!b.program) return null;
                const r = all.toRun(s.name, { program: b.program, ext: b.ext }, [], s.speed);
                return addProgram(s.name, r.files, r.setup);
              });
            }}
          >
            <strong>{s.name}</strong>
            <span>{s.what}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function Settings({ setup, files, onChange, disabled }: { setup: Setup; files: readonly { path: string }[]; onChange: (s: Setup) => void; disabled: boolean }) {
  const set = (patch: Partial<Setup>) => onChange({ ...setup, ...patch });
  const runs = programs(files);
  const own = !!setup.conf;
  return (
    <div class="dos-settings">
      {disabled && <p class="tool-note">Changes count from the next start.</p>}
      {own ? (
        <>
          <p>This program came with settings of its own (dosbox.conf).</p>
          <textarea class="input input-mono" rows={16} aria-label="dosbox.conf" spellcheck={false} value={setup.conf} onChange={(e) => set({ conf: e.currentTarget.value })} />
          <button type="button" class="button" onClick={() => set({ conf: '', run: runs[0] ? runLines(runs[0]) : 'dir' })}>
            Use the settings here instead
          </button>
        </>
      ) : (
        <>
          {runs.length > 0 && (
            <Pick
              label="Program"
              value={runs.find((r) => runLines(r) === setup.run) ?? ''}
              options={[...(runs.some((r) => runLines(r) === setup.run) ? [] : [['', 'as written below'] as const]), ...runs.map((r) => [r, dosPath(r)] as const)]}
              onChange={(r) => r && set({ run: runLines(r), boot: '' })}
            />
          )}
          <label class="cl-under">
            <span>What is typed at the start</span>
            <textarea class="input input-mono" rows={3} spellcheck={false} value={setup.run} disabled={!!setup.boot} onChange={(e) => set({ run: e.currentTarget.value })} />
          </label>
          <Pick
            label="Speed"
            value={setup.cycles}
            options={[...SPEEDS, ...(SPEEDS.some(([v]) => v === setup.cycles) ? [] : [[setup.cycles, `${setup.cycles} instructions in a millisecond`] as const])]}
            onChange={(cycles) => set({ cycles })}
          />
          <Pick label="Screen" value={setup.machine} options={MACHINES} onChange={(machine) => set({ machine })} />
          <Pick label="Sound" value={setup.sound} options={SOUNDS} onChange={(sound) => set({ sound })} />
          <Num label="Memory" value={setup.memory} min={1} max={setup.engine === 'dosbox-x' ? 256 : 63} unit="MB" onChange={(memory) => set({ memory })} />
          {setup.disks.length > 0 && (
            <fieldset>
              <legend>Disks</legend>
              {setup.disks.map((d, i) => (
                <div key={d.path} class="dos-disk">
                  <span>{d.path}</span>
                  <Pick
                    label="Drive"
                    hideLabel
                    value={d.drive}
                    options={(['a', 'b', 'c', 'd'] as const).map((x) => [x, `${x.toUpperCase()}:`] as const)}
                    onChange={(drive) => set({ disks: setup.disks.map((x, n) => (n === i ? { ...x, drive } : x)) })}
                  />
                </div>
              ))}
              <Pick
                label="Start from"
                value={setup.boot}
                options={[
                  ['', 'DOS, as always'],
                  setup.disks.some((d) => d.drive === 'a') ? ['a', 'the disk in A:'] : null,
                  setup.disks.some((d) => d.drive === 'c') ? ['c', 'the hard disk C:'] : null,
                ]}
                onChange={(boot) => set({ boot })}
              />
            </fieldset>
          )}
          <Pick
            label="Emulator"
            value={setup.engine}
            options={[
              ['dosbox', 'DOSBox: small and quick'],
              ['dosbox-x', 'DOSBox-X: for hard disks, late games and rare hardware'],
            ]}
            onChange={(engine) => set({ engine: engine as Engine })}
          />
          <label class="cl-under">
            <span>Lines of your own for dosbox.conf</span>
            <textarea class="input input-mono" rows={3} spellcheck={false} placeholder={'[gus]\ngus=true'} value={setup.extra} onChange={(e) => set({ extra: e.currentTarget.value })} />
          </label>
        </>
      )}
    </div>
  );
}

function DosPlayer() {
  const [shelf, setShelf] = useState<readonly Program[]>([]);
  const [at, setAt] = useState('prompt');
  const [files, setFiles] = useState<readonly DosFile[]>([]);
  const [seen, setSeen] = useState<readonly { path: string; size: number }[]>([]);
  const [running, setRunning] = useState('');
  const [busy, setBusy] = useState('');
  const [side, setSide] = useState<Side>('settings');
  const [said, setSaid] = useState<readonly string[]>([]);
  const [look, setLook] = useState<Look>({ smooth: false, aspect: true, lock: false });
  const [promptSetup, setPromptSetup] = useState(PROMPT.setup);
  const [samples, setSamples] = useState(false);
  const machine = useRef<Machine | null>(null);
  const program: Program = shelf.find((p) => p.id === at) ?? { ...PROMPT, setup: promptSetup };
  const on = running === program.id;
  const known = useRef<ReadonlyMap<string, number>>(new Map());

  useEffect(() => {
    void loadShelf().then(setShelf);
    void loadDocument<Look>('dos:look').then((l) => l && setLook(l));
  }, []);
  useEffect(() => {
    let live = true;
    setFiles([]);
    if (at !== 'prompt') void loadFiles(at).then((f) => live && setFiles(f));
    return () => {
      live = false;
    };
  }, [at]);
  const changeLook = (to: Partial<Look>) => {
    const next = { ...look, ...to };
    setLook(next);
    void saveDocument('dos:look', next);
  };
  const setSetup = (setup: Setup) => {
    if (program.id === 'prompt') setPromptSetup(setup);
    else void changeProgram(program.id, { setup }).then(setShelf);
  };
  const refresh = async () => {
    const m = machine.current;
    if (m?.running) setSeen(filesOf(await m.tree()));
  };
  const stop = async () => {
    const m = machine.current;
    if (!m || !running) return;
    if (running !== 'prompt') await keep();
    await m.stop();
    setRunning('');
  };
  /** Games save into files: what is new or changed goes back onto the shelf. */
  const keep = async (): Promise<number> => {
    const m = machine.current;
    if (!m?.running || running === 'prompt') return 0;
    const tree = filesOf(await m.tree());
    const old = new Map((await loadFiles(running)).map((f) => [f.path, f.contents]));
    let n = 0;
    const next: DosFile[] = [];
    for (const f of tree) {
      const was = old.get(f.path);
      // Large files that kept their size are taken as unchanged: a whole CD need not be compared.
      if (was && was.length === f.size && f.size > 8_000_000) {
        next.push({ path: f.path, contents: was });
        continue;
      }
      const contents = (await m.read(f.path)).slice();
      const same = was && was.length === contents.length && was.every((b, i) => b === contents[i]);
      if (!same) n++;
      next.push({ path: f.path, contents: same ? was : contents });
    }
    if (n || next.length !== old.size) {
      await saveFiles(running, next);
      setShelf(await changeProgram(running, { size: next.reduce((s, f) => s + f.contents.length, 0) }));
      if (running === at) setFiles(next);
    }
    return n;
  };
  const start = (p: Program = program) =>
    attempt(async () => {
      const m = machine.current;
      if (!m) return;
      await stop();
      setSaid([]);
      setBusy(`${p.name} is starting…`);
      try {
        const own = p.id === 'prompt' ? [] : await loadFiles(p.id);
        known.current = new Map(own.map((f) => [f.path, f.contents.length]));
        await m.start(p.setup.engine, confOf(p.setup), own);
        setRunning(p.id);
        setSeen(own.map((f) => ({ path: f.path, size: f.contents.length })));
        m.focus();
        if (p.id !== 'prompt') setShelf(await changeProgram(p.id, { ran: Date.now() }));
      } finally {
        setBusy('');
      }
      // Its picture for the shelf, when there is something to see.
      if (p.id !== 'prompt' && !p.picture)
        setTimeout(() => {
          if (machine.current?.running)
            void small(m).then(async (picture) => {
              if (picture) setShelf(await changeProgram(p.id, { picture }));
            });
        }, 6000);
    });
  const take = (list: readonly File[]) =>
    attempt(async () => {
      if (!list.length) return;
      setBusy('Opening…');
      try {
        const given = [];
        for (const f of list) given.push({ name: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, bytes: (await readBinaryFile(f)).bytes });
        const opened = await openDos(given);
        const p = await addProgram(opened.name, opened.files, opened.setup);
        setShelf(await loadShelf());
        setAt(p.id);
        setSide('settings');
        await start(p);
      } finally {
        setBusy('');
      }
    });
  useIncomingFiles((f) => void take(f));
  const list = on ? seen : files.map((f) => ({ path: f.path, size: f.contents.length }));
  return (
    <div
      class="tool tool-frame dos-player"
      onDragOver={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const f = [...(e.dataTransfer?.files ?? [])];
        if (!f.length) return;
        e.preventDefault();
        e.stopPropagation();
        void take(f);
      }}
    >
      <aside class="dos-shelf" aria-label="Programs">
        <button type="button" class="button button-primary" onClick={() => attempt(async () => take(await pickFiles(DOS_ACCEPT)))}>
          Open a program…
        </button>
        <button type="button" class="button" onClick={() => setSamples(true)}>
          Programs to try…
        </button>
        <ul>
          {[{ ...PROMPT, setup: promptSetup }, ...shelf].map((p) => (
            <li key={p.id}>
              <button type="button" class="dos-item" aria-pressed={p.id === program.id} onClick={() => setAt(p.id)} onDblClick={() => void start(p)}>
                {p.picture ? <img src={p.picture} alt="" /> : <span class="dos-blank" aria-hidden="true" />}
                <span>
                  {p.name}
                  <small>{p.id === running ? 'Running' : p.id === 'prompt' ? 'An empty computer' : sizeText(p.size)}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <DosScreen
        name={program.name}
        look={look}
        onLook={changeLook}
        onReady={(m) => {
          machine.current = m;
        }}
        onExit={() => setRunning('')}
        onSaid={(t) => setSaid((l) => [...l.slice(-200), t])}
        idle={
          <>
            <p>{busy || program.name}</p>
            {!busy && (
              <button type="button" class="button button-primary" onClick={() => void start()}>
                Start
              </button>
            )}
          </>
        }
      >
        <button type="button" class="button button-small button-primary" disabled={!!busy} onClick={() => void start()}>
          {on ? 'Start again' : 'Start'}
        </button>
        <button type="button" class="button button-small" disabled={!running} onClick={() => attempt(stop)}>
          Stop
        </button>
      </DosScreen>
      {samples && (
        <Samples
          onClose={() => setSamples(false)}
          onChoose={(make) =>
            void attempt(async () => {
              setBusy('Building…');
              const p = await make().finally(() => setBusy(''));
              if (!p) return;
              setShelf(await loadShelf());
              setAt(p.id);
              await start(p);
            })
          }
        />
      )}
      <section class="dos-side" aria-label="About the program">
        <div class="dos-name">
          {program.id === 'prompt' ? (
            <h2>{program.name}</h2>
          ) : (
            <input class="input" aria-label="Name" value={program.name} onChange={(e) => void changeProgram(program.id, { name: e.currentTarget.value.trim() || program.name }).then(setShelf)} />
          )}
          <OwnWindow id="dos-player" title="DOS Player" />
        </div>
        <Tabs
          label="About the program"
          value={side}
          onChange={(s) => {
            setSide(s);
            if (s === 'files') void refresh();
          }}
          items={[
            ['settings', 'Settings'],
            ['files', 'Files'],
            ['said', 'Messages'],
          ]}
        />
        {side === 'settings' ? (
          <Settings key={program.id} setup={program.setup} files={list} disabled={on} onChange={setSetup} />
        ) : side === 'files' ? (
          <div class="dos-settings">
            <div class="cl-buttons">
              <button
                type="button"
                class="button button-small"
                onClick={() =>
                  attempt(async () => {
                    const added: DosFile[] = [];
                    for (const f of await pickFiles()) added.push({ path: f.name, contents: (await readBinaryFile(f)).bytes });
                    if (!added.length) return;
                    if (on) for (const f of added) await machine.current?.write(f.path, f.contents);
                    else if (program.id !== 'prompt') {
                      const next = [...files.filter((f) => !added.some((a) => a.path === f.path)), ...added];
                      await saveFiles(program.id, next);
                      setFiles(next);
                      setShelf(await changeProgram(program.id, { size: next.reduce((n, f) => n + f.contents.length, 0) }));
                    } else return notify('Start the prompt first: files go into the running computer.');
                    await refresh();
                    if (on) notify('The files are on C:. A running program sees them; the prompt shows them after dir.');
                  })
                }
              >
                Put files in…
              </button>
              {on && (
                <button
                  type="button"
                  class="button button-small"
                  onClick={() =>
                    attempt(async () => {
                      await refresh();
                      const n = await keep();
                      notify(running === 'prompt' ? 'The prompt keeps nothing.' : n ? `${n} changed files are kept.` : 'Nothing has changed.');
                    })
                  }
                >
                  Keep what changed
                </button>
              )}
            </div>
            <ul class="dos-files">
              {list.slice(0, 2000).map((f) => (
                <li key={f.path}>
                  <button
                    type="button"
                    class="cl-link"
                    title="Save this file"
                    onClick={() =>
                      attempt(async () => {
                        const bytes = on ? await machine.current?.read(f.path) : files.find((x) => x.path === f.path)?.contents;
                        if (bytes) await saveFile(f.path.split('/').at(-1) ?? 'FILE', bytes);
                      })
                    }
                  >
                    {dosPath(f.path)}
                  </button>
                  <small>{sizeText(f.size)}</small>
                </li>
              ))}
              {!list.length && <li class="is-muted">No files.</li>}
            </ul>
          </div>
        ) : (
          <pre class="dos-said" role="log">
            {said.join('\n') || 'The emulator has said nothing.'}
          </pre>
        )}
        {program.id !== 'prompt' && (
          <div class="dos-out">
            <h2>Take it with you</h2>
            <div class="cl-buttons">
              <button
                type="button"
                class="button button-small"
                disabled={!files.length}
                onClick={() => attempt(async () => void (await saveFile(`${program.name}.jsdos`, await packJsdos(files, confOf(program.setup)), 'application/zip')))}
              >
                .jsdos…
              </button>
              <button
                type="button"
                class="button button-small"
                disabled={!files.length || program.size > 1_440_000}
                title={program.size > 1_440_000 ? 'It does not fit on a floppy.' : ''}
                onClick={() => attempt(async () => void (await saveFile(`${program.name}.img`, makeFloppy(files, FLOPPIES[0], program.name.replace(/[^\w ]/g, '').slice(0, 11) || 'DISK'))))}
              >
                Floppy…
              </button>
              {isDesktop && (
                <button type="button" class="button button-small" disabled={!files.length} onClick={() => attempt(() => openInDosboxX(program, files))}>
                  Open in DOSBox-X
                </button>
              )}
              <Sure
                sure={`Take “${program.name}” off the shelf, with what it saved?`}
                onConfirm={() =>
                  void attempt(async () => {
                    if (on) {
                      await machine.current?.stop();
                      setRunning('');
                    }
                    await removeProgram(program.id);
                    setShelf(await loadShelf());
                    setAt('prompt');
                  })
                }
              >
                Take off the shelf
              </Sure>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
async function small(m: Machine): Promise<string> {
  try {
    const image = await createImageBitmap(new Blob([(await m.picture()) as BlobPart], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [120, 90];
    const g = canvas.getContext('2d') as CanvasRenderingContext2D;
    g.imageSmoothingQuality = 'high';
    g.drawImage(image, 0, 0, 120, 90);
    return canvas.toDataURL('image/jpeg', 0.75);
  } catch {
    return '';
  }
}
export default defineWorkspaceTool(DosPlayer);
