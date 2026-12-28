/** DOSBox-X: the full emulator in its own window, started from a list of setups. */
import { useEffect, useState } from 'preact/hooks';
import { type Disk, SPEEDS } from '../../lib/dos/setup';
import { newXSetup, X_CPUS, X_MACHINES, type XSetup, xConf } from '../../lib/dos/setup-x';
import { uid } from '../../lib/kv-store';
import { openLink, saveFile } from '../../platform';
import { type DosXStatus, dosXAvailable, dosXMessages, dosXPick, dosXRemove, dosXStart, dosXStatus, dosXStop } from '../../platform/dosboxx';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { loadX, saveX } from './_dos-x';
import { Sure } from './_shared';
import { Check, Num, Pick } from './_studio';

const kindOf = (path: string): Disk['kind'] => (/\.(iso|cue|mdf|chd)$/i.test(path) ? 'cd' : /\.(ima|vfd|fdi|d88)$/i.test(path) || /\.img$/i.test(path) ? 'floppy' : 'hard');
const last = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p;

function DosboxX() {
  const [list, setList] = useState<readonly XSetup[]>([]);
  const [at, setAt] = useState('');
  const [status, setStatus] = useState<DosXStatus | null>(null);
  const [messages, setMessages] = useState('');
  const here = dosXAvailable();
  const look = () =>
    here &&
    dosXStatus().then(setStatus, () => {
      /* Asked again in a moment. */
    });
  useEffect(() => {
    void loadX().then((l) => {
      setList(l);
      setAt(l[0]?.id ?? '');
    });
    look();
    const timer = setInterval(look, 3000);
    return () => clearInterval(timer);
  }, []);
  const keep = (next: readonly XSetup[]) => {
    setList(next);
    void saveX(next);
  };
  const s = list.find((x) => x.id === at);
  const set = (patch: Partial<XSetup>) => keep(list.map((x) => (x.id === at ? { ...x, ...patch } : x)));
  const add = (more: Partial<XSetup>, name: string) => {
    const x = newXSetup(uid(), name, more);
    keep([x, ...list]);
    setAt(x.id);
    setMessages('');
  };
  const running = !!s && !!status?.running.includes(s.id);
  const pickFolder = () =>
    attempt(async () => {
      const [folder] = await dosXPick(true);
      if (folder) add({ folder }, last(folder));
    });
  const pickDisks = (into: boolean) =>
    attempt(async () => {
      const paths = await dosXPick(false);
      if (!paths.length) return;
      const disks: Disk[] = into && s ? [...s.disks] : [];
      for (const path of paths) {
        const kind = kindOf(path);
        const wanted: Disk['drive'][] = kind === 'cd' ? ['d', 'b'] : kind === 'floppy' ? ['a', 'b'] : ['c', 'd'];
        const drive = wanted.find((d) => !disks.some((x) => x.drive === d)) ?? wanted[0];
        disks.push({ path, kind, drive });
      }
      if (into && s) set({ disks });
      else add({ disks, boot: disks.some((d) => d.kind === 'hard') ? 'c' : '' }, last(paths[0]).replace(/\.[^.]+$/, ''));
    });
  if (!here)
    return (
      <div class="tool dos-x">
        <p class="tool-note">DOSBox-X is a program with a window of its own, so it needs the desktop app. The DOS Player runs DOS programs here in the page, with the same emulator.</p>
      </div>
    );
  return (
    <div class="tool tool-frame dos-x">
      <aside class="dos-shelf" aria-label="Setups">
        <button type="button" class="button button-primary" onClick={pickFolder}>
          A folder as drive C…
        </button>
        <button type="button" class="button" onClick={() => pickDisks(false)}>
          Disk images…
        </button>
        <button type="button" class="button" onClick={() => add({}, 'DOS prompt')}>
          An empty computer
        </button>
        <ul>
          {list.map((x) => (
            <li key={x.id}>
              <button
                type="button"
                class="dos-item"
                aria-pressed={x.id === at}
                onClick={() => {
                  setAt(x.id);
                  setMessages('');
                }}
              >
                <span>
                  {x.name}
                  <small>
                    {status?.running.includes(x.id) ? 'Running' : x.folder && x.folder !== '{{files}}' ? x.folder : x.disks.length ? last(x.disks[0].path) : x.folder ? 'From the DOS Player' : 'Empty'}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section class="dos-form" aria-label="The setup">
        {status && !status.path && (
          <div class="tool-note">
            <p>DOSBox-X is not in this copy of Benchtop and not on this computer. Any of these brings it, and Benchtop finds it by itself:</p>
            <ul>
              <li>
                Ubuntu, Debian: <code>sudo apt install dosbox-x</code>
              </li>
              <li>
                Any Linux with Flatpak: <code>flatpak install flathub com.dosbox_x.DOSBox-X</code>
              </li>
              <li>
                Windows and macOS:{' '}
                <button type="button" class="cl-link" onClick={() => attempt(() => openLink('https://dosbox-x.com'))}>
                  dosbox-x.com
                </button>
              </li>
            </ul>
          </div>
        )}
        {s ? (
          <>
            <div class="cl-buttons">
              <label class="cl-under">
                <span>Name</span>
                <input class="input" value={s.name} onInput={(e) => set({ name: e.currentTarget.value })} />
              </label>
              <button
                type="button"
                class="button button-primary"
                disabled={!status?.path || running}
                onClick={() =>
                  attempt(async () => {
                    await dosXStart(s.id, xConf(s));
                    look();
                    // A setting it does not like ends it at once: then its words are shown.
                    setTimeout(async () => {
                      const now = await dosXStatus();
                      setStatus(now);
                      if (!now.running.includes(s.id)) setMessages(await dosXMessages(s.id));
                    }, 1500);
                  })
                }
              >
                Start
              </button>
              {running && (
                <button
                  type="button"
                  class="button"
                  onClick={() =>
                    attempt(async () => {
                      await dosXStop(s.id);
                      look();
                    })
                  }
                >
                  End it
                </button>
              )}
            </div>
            <h2>Drives</h2>
            <p>
              {s.folder ? <>C: is {s.folder === '{{files}}' ? 'the folder with the files from the DOS Player' : <code>{s.folder}</code>}. </> : 'No folder is drive C. '}
              <button
                type="button"
                class="button button-small"
                onClick={() =>
                  attempt(async () => {
                    const [folder] = await dosXPick(true);
                    if (folder) set({ folder });
                  })
                }
              >
                {s.folder ? 'Another folder…' : 'Choose a folder…'}
              </button>{' '}
              <button type="button" class="button button-small" onClick={() => pickDisks(true)}>
                Add disk images…
              </button>
            </p>
            {s.disks.map((d, i) => (
              <div key={`${d.path}${i}`} class="dos-disk">
                <code>{d.path}</code>
                <Pick
                  label="Drive"
                  hideLabel
                  value={d.drive}
                  options={(['a', 'b', 'c', 'd'] as const).map((x) => [x, `${x.toUpperCase()}:`] as const)}
                  onChange={(drive) => set({ disks: s.disks.map((x, n) => (n === i ? { ...x, drive } : x)) })}
                />
                <Pick
                  label="It is a"
                  hideLabel
                  value={d.kind}
                  options={[
                    ['floppy', 'floppy'],
                    ['cd', 'CD'],
                    ['hard', 'hard disk'],
                  ]}
                  onChange={(kind) => set({ disks: s.disks.map((x, n) => (n === i ? { ...x, kind } : x)) })}
                />
                <button
                  type="button"
                  class="icon-button"
                  aria-label={`Take out ${last(d.path)}`}
                  onClick={() => set({ disks: s.disks.filter((_, n) => n !== i), boot: d.drive === s.boot ? '' : s.boot })}
                >
                  ×
                </button>
              </div>
            ))}
            <div class="cl-grid">
              <Pick
                label="Start"
                value={s.boot}
                options={[
                  ['', 'DOS, then the lines below'],
                  s.disks.some((d) => d.drive === 'a') ? ['a', 'from the disk in A:'] : null,
                  s.disks.some((d) => d.drive === 'c' && d.kind === 'hard') ? ['c', 'from the hard disk C:'] : null,
                ]}
                onChange={(boot) => set({ boot })}
              />
              <label class="cl-under is-wide">
                <span>What is typed at the start</span>
                <textarea
                  class="input input-mono"
                  rows={3}
                  spellcheck={false}
                  disabled={!!s.boot}
                  placeholder={'cd GAMES\nGAME.EXE'}
                  value={s.run}
                  onInput={(e) => set({ run: e.currentTarget.value })}
                />
              </label>
            </div>
            <h2>The computer</h2>
            <div class="cl-grid">
              <Pick label="Screen" value={s.machine} options={X_MACHINES} onChange={(machine) => set({ machine })} />
              <Pick label="Processor" value={s.cpu} options={X_CPUS} onChange={(cpu) => set({ cpu })} />
              <Pick label="Speed" value={s.cycles} options={SPEEDS} onChange={(cycles) => set({ cycles })} />
              <Num label="Memory" unit="MB" value={s.memory} min={1} max={1024} onChange={(memory) => set({ memory })} />
              <Pick
                label="Sound"
                value={s.sound}
                options={[
                  ['sb16', 'Sound Blaster 16'],
                  ['sb16vibra', 'Sound Blaster 16 Vibra'],
                  ['sbpro2', 'Sound Blaster Pro 2'],
                  ['sb2', 'Sound Blaster 2'],
                  ['ess688', 'ESS 688'],
                  ['none', 'Only the speaker'],
                ]}
                onChange={(sound) => set({ sound })}
              />
              <Pick
                label="Picture"
                value={s.output}
                options={[
                  ['opengl', 'Drawn by the graphics card'],
                  ['surface', 'Plain, for old graphics cards'],
                  ['ttf', 'Sharp letters, for text programs'],
                ]}
                onChange={(output) => set({ output })}
              />
            </div>
            <div class="cl-buttons">
              <Check label="Gravis Ultrasound" on={s.gus} onChange={(gus) => set({ gus })} />
              <Check label="3dfx card" on={s.voodoo} onChange={(voodoo) => set({ voodoo })} />
              <Check label="Windows 95 or 98 is on the disk" on={s.windows} onChange={(windows) => set({ windows, ...(windows ? { cpu: 'pentium_mmx', memory: Math.max(64, s.memory) } : {}) })} />
              <Check label="Whole screen" on={s.full} onChange={(full) => set({ full })} />
              <Check label="As wide as on an old monitor" on={s.aspect} onChange={(aspect) => set({ aspect })} />
            </div>
            <label class="cl-under">
              <span>Lines of your own for its settings file</span>
              <textarea
                class="input input-mono"
                rows={3}
                spellcheck={false}
                placeholder={'[midi]\nmididevice=mt32\nmt32.romdir=/home/me/roms'}
                value={s.extra}
                onInput={(e) => set({ extra: e.currentTarget.value })}
              />
            </label>
            <div class="cl-buttons">
              <button
                type="button"
                class="button button-small"
                onClick={() => attempt(async () => void (await saveFile(`${s.name}.conf`, xConf(s).replaceAll('{{files}}', `${status?.folder ?? ''}/${s.id}/files`), 'text/plain')))}
              >
                Save the settings file…
              </button>
              <button type="button" class="button button-small" onClick={() => attempt(async () => setMessages((await dosXMessages(s.id)) || 'It has said nothing yet.'))}>
                What it said last
              </button>
              <Sure
                sure={s.folder === '{{files}}' ? `Delete “${s.name}” with the files and saved games it has here?` : `Take “${s.name}” off the list? The folder and the disks stay.`}
                onConfirm={() =>
                  void attempt(async () => {
                    await dosXRemove(s.id);
                    const next = list.filter((x) => x.id !== s.id);
                    keep(next);
                    setAt(next[0]?.id ?? '');
                    notify(`${s.name} is off the list.`);
                  })
                }
              >
                Take off the list
              </Sure>
            </div>
            {messages && (
              <pre class="dos-said" role="log">
                {messages}
              </pre>
            )}
          </>
        ) : (
          <p class="is-muted">Choose a folder with DOS programs, or the image of a disk. Each becomes a setup in the list, with a screen, a processor and sound of its own.</p>
        )}
        {status?.path && (
          <p class="is-muted">
            {status.bundled ? 'DOSBox-X came with Benchtop' : 'DOSBox-X on this computer'}: <code>{status.path}</code>. In its window F11 or F12 with a letter does things such as whole screen (F); its
            menu has everything else.
          </p>
        )}
      </section>
    </div>
  );
}
export default defineWorkspaceTool(DosboxX);
