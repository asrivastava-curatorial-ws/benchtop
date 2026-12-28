/** Audio Studio: records, edits and mixes sound and notes on many tracks. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { extensionOf, useHandoff } from '../../app/handoff';
import { example } from '../../lib/audio-studio/example';
import { fxInfo } from '../../lib/audio-studio/fx';
import { barsOf, beatFrames, type Clip, clock, lengthOf, RATE, readClock, toBeats } from '../../lib/audio-studio/model';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { isDesktop, pickFiles, saveFile } from '../../platform';
import { pickPaths } from '../../platform/ai';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { ChangeDialog, type ChangeKind, ExportDialog, GenerateDialog, KeysDialog, MendDialog, type MendKind, MicDialog, ProjectsDialog } from './_as-dialogs';
import { LETTERS, NotesPanel } from './_as-notes';
import { ClipPanel, EffectsPanel, LookPanel, MixerPanel } from './_as-panels';
import { Desk, type GridStep } from './_as-state';
import { HEAD, Timeline } from './_as-timeline';
import { clamp } from './_shared';
import { isTyping, keyOf, type Menu, MenuBar, Num, OwnWindow, Pick, Splitter, Tabs } from './_studio';

type Window = 'projects' | 'export' | 'generate' | 'mic' | 'keys' | `change-${ChangeKind}` | `mend-${MendKind}` | null;
type Panel = 'effects' | 'notes' | 'mixer' | 'clip' | 'look';
const SOUNDS = [
  'wav',
  'mp3',
  'flac',
  'ogg',
  'oga',
  'opus',
  'm4a',
  'm4b',
  'aac',
  'wma',
  'aif',
  'aiff',
  'aifc',
  'ac3',
  'amr',
  'ape',
  'wv',
  'mka',
  'caf',
  'au',
  'mp4',
  'mkv',
  'mov',
  'webm',
  'avi',
  'm4v',
  'mpg',
  'mpeg',
  'wmv',
  'flv',
  '3gp',
];
const GRIDS: readonly (readonly [GridStep, string])[] = [
  ['off', 'No grid'],
  ['second', 'Seconds'],
  ['bar', 'Bars'],
  ['1', 'Beats'],
  ['0.5', 'Half beats'],
  ['0.25', 'Quarter beats'],
  ['0.125', 'Eighth beats'],
  ['0.3333', 'Thirds of a beat'],
];

function AudioStudio() {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [, again] = useState(0);
  const [win, setWin] = useState<Window>(null);
  const [panel, setPanel] = useState<Panel>('effects');
  const [low, setLow] = useState(() => Math.round(clamp(innerHeight * 0.35, 210, 310)));
  const [piano, setPiano] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const waiting = useRef<({ name: string; token: string } | File)[]>([]);

  const use = (d: Desk) => {
    void saveDocument('audio-studio:last', d.project.id);
    const hook = globalThis as { __benchtopAudio?: Desk };
    if ('__benchtopAudio' in globalThis) hook.__benchtopAudio = d;
    setDesk(d);
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      const last = await loadDocument<string>('audio-studio:last');
      const d = (last && (await Desk.open(last))) || Desk.fresh('Untitled');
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

  /* --------------------------------------------------------------------- files -- */

  const bring = async (files: readonly ({ name: string; token: string } | File)[], at = 0, track?: string) => {
    if (!desk) {
      waiting.current.push(...files);
      return;
    }
    let where = at;
    const first = !desk.project.tracks.length;
    for (const f of files) {
      const end = extensionOf(f.name);
      if (end === 'mid' || end === 'midi') {
        if (f instanceof File) desk.bringMidi(f.name, new Uint8Array(await f.arrayBuffer()));
        continue;
      }
      const id = await desk.bringIn(f);
      if (!desk.project.tracks.length && desk.project.name === 'Untitled') desk.edit('Name', (p) => ({ ...p, name: desk.sounds[id].name }), 'name');
      desk.place(id, where, track);
      // Several files on one track follow each other.
      if (track) where += desk.sounds[id].frames;
    }
    if (first && desk.project.tracks.length) {
      desk.chosen = new Set();
      all();
    }
  };
  useHandoff((h) => void attempt(() => bring([...(h.picked ?? []), ...(h.files ?? [])])));
  useEffect(() => {
    if (desk && waiting.current.length) void attempt(() => bring(waiting.current.splice(0)));
  }, [desk]);
  const openSounds = () =>
    attempt(async () => {
      const list = isDesktop ? await pickPaths(true, [{ name: 'Sound and video', extensions: SOUNDS }]) : await pickFiles('audio/*,video/*,.opus,.flac');
      await bring(list, desk?.at ?? 0);
    });
  const openMidi = () => attempt(async () => bring(await pickFiles('.mid,.midi,audio/midi')));
  const saveMidi = () =>
    attempt(async () => {
      if (!desk) return;
      const s = await saveFile(`${desk.project.name}.mid`, desk.midiFile(), 'audio/midi');
      if (s.saved) notify(`Saved to ${s.location}`);
    });
  const change = async (next: Desk) => {
    // The old one is closed when the new one is shown.
    use(next);
  };

  /* ---------------------------------------------------------------------- acts -- */

  const zoom = (k: number) => {
    if (!desk) return;
    const width = (lanes.current?.clientWidth ?? 900) - HEAD;
    const at = clamp(desk.x(desk.at), 0, width);
    const second = desk.left + at / desk.zoom;
    desk.zoom = clamp(desk.zoom * k, 0.05, RATE * 12);
    desk.left = Math.max(0, second - at / desk.zoom);
    desk.tell();
  };
  const all = () => {
    if (!desk) return;
    const width = (lanes.current?.clientWidth ?? 900) - HEAD;
    const s = desk.scope();
    const [from, to] = s ? [s.from, s.to] : [0, Math.max(RATE * 4, lengthOf(desk.project))];
    desk.zoom = clamp((width - 40) / Math.max(0.001, (to - from) / RATE), 0.05, RATE * 12);
    desk.left = Math.max(0, from / RATE - (s ? 20 / desk.zoom : 0));
    desk.tell();
  };
  const step = (by: number, grow: boolean) => {
    if (!desk) return;
    const beat = beatFrames(desk.project);
    const unit = desk.grid === 'off' ? RATE / 10 : desk.grid === 'second' ? RATE : desk.grid === 'bar' ? beat * desk.project.beats * (4 / desk.project.unit) : beat * Number(desk.grid);
    const next = Math.max(0, Math.round((by > 0 ? Math.floor(desk.at / unit + 1e-6) + 1 : Math.ceil(desk.at / unit - 1e-6) - 1) * unit));
    if (grow) {
      const r = desk.range;
      const fixed = r ? (Math.abs(desk.at - r.from) < 2 ? r.to : r.from) : desk.at;
      desk.range = { from: Math.min(fixed, next), to: Math.max(fixed, next), tracks: r?.tracks ?? [desk.track] };
    } else desk.range = null;
    desk.goTo(next);
  };
  const toTrack = (by: number) => {
    if (!desk) return;
    const i = desk.project.tracks.findIndex((t) => t.id === desk.track);
    const t = desk.project.tracks[clamp(i + by, 0, desk.project.tracks.length - 1)];
    if (t) desk.track = t.id;
    desk.tell();
  };
  const once = (f: () => unknown) => () => void attempt(async () => void (await f()));
  const cut = () => {
    if (desk?.copy()) desk.remove();
  };
  const openClip = (c: Clip) => {
    if (desk) desk.chosen = new Set([c.id]);
    setPanel(c.kind === 'notes' ? 'notes' : 'clip');
    desk?.tell();
  };

  /* ------------------------------------------------------- playing with the keys -- */

  const down = useRef(new Map<number, { at: number; force: number }>());
  const press = (pitch: number, force: number) => {
    if (desk?.current?.kind !== 'notes' || down.current.has(pitch)) return;
    down.current.set(pitch, { at: desk.at, force });
    void desk.player.key(desk.track, pitch, force);
  };
  const release = (pitch: number) => {
    const n = down.current.get(pitch);
    if (!(desk && n)) return;
    down.current.delete(pitch);
    void desk.player.key(desk.track, pitch, 0);
    if (!desk.player.playing) return;
    // Played while the song runs: the note is written down.
    const beat = toBeats(desk.project, n.at);
    const length = Math.max(0.05, toBeats(desk.project, desk.at - n.at));
    const t = desk.current;
    const clip = t?.clips.find((c) => c.kind === 'notes' && !c.loop && beat >= c.at && beat < c.at + c.length);
    if (clip?.kind === 'notes') {
      const end = beat - clip.at + length;
      desk.setClip(clip.id, 'Played notes', { notes: [...clip.notes, { at: beat - clip.at, length, pitch, force: n.force }], length: Math.max(clip.length, Math.ceil(end)) }, 'played');
    } else {
      const bar = desk.project.beats * (4 / desk.project.unit);
      const made = desk.newNotes();
      if (made) desk.setClip(made.id, 'Played notes', { at: Math.floor(beat / bar) * bar, notes: [{ at: beat - Math.floor(beat / bar) * bar, length, pitch, force: n.force }] }, 'played');
    }
  };
  const [octave, setOctave] = useState(60);
  const [midi, setMidi] = useState(0);
  const hands = useRef({ press, release });
  hands.current = { press, release };
  useEffect(() => {
    if (!piano) return;
    let live = true;
    let access: MIDIAccess | null = null;
    // Keyboards on a cable, where the system's web view knows them.
    void navigator
      .requestMIDIAccess?.()
      .then((a) => {
        if (!live) return;
        access = a;
        const hear = () => {
          setMidi(a.inputs.size);
          for (const i of a.inputs.values())
            i.onmidimessage = (e) => {
              const [kind, pitch, force] = e.data ?? [];
              if ((kind & 0xf0) === 0x90 && force) hands.current.press(pitch, force / 127);
              else if ((kind & 0xf0) === 0x80 || (kind & 0xf0) === 0x90) hands.current.release(pitch);
            };
        };
        hear();
        a.onstatechange = hear;
      })
      .catch(() => {});
    return () => {
      live = false;
      for (const i of access?.inputs.values() ?? []) i.onmidimessage = null;
      setMidi(0);
    };
  }, [piano]);

  /* ---------------------------------------------------------------------- keys -- */

  /** The focus was moved by Tab, not by the mouse. */
  const tabbed = useRef(false);
  const keys = useRef<(e: KeyboardEvent, up: boolean) => void>(() => {});
  keys.current = (e, up) => {
    if (!desk || win || e.defaultPrevented || isTyping(e)) return;
    if (root.current && !root.current.isConnected) return;
    if (piano && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const n = LETTERS[e.key.toUpperCase()];
      if (n !== undefined && desk.current?.kind === 'notes') {
        e.preventDefault();
        if (e.repeat) return;
        if (up) release(octave - 12 + n);
        else press(octave - 12 + n, e.shiftKey ? 1 : 0.75);
        return;
      }
    }
    if (up) return;
    const k = keyOf(e);
    // Space plays, wherever the mouse clicked last; who walks through the buttons with Tab uses it to press them.
    const el = (e.target as HTMLElement).closest('button, a, summary, input, [role="button"], [role="separator"]');
    if (el && tabbed.current && (e.key === ' ' || e.key === 'Enter')) return;
    if (el?.matches('input, [role="separator"]') && e.key.startsWith('Arrow')) return;
    const run: Record<string, () => unknown> = {
      ' ': () => attempt(() => desk.toggle()),
      'Shift+ ': () => desk.player.stop(false),
      R: () => attempt(() => desk.record()),
      Home: () => desk.goTo(0),
      End: () => desk.goTo(lengthOf(desk.project)),
      ArrowLeft: () => step(-1, false),
      ArrowRight: () => step(1, false),
      'Shift+ArrowLeft': () => step(-1, true),
      'Shift+ArrowRight': () => step(1, true),
      ArrowUp: () => toTrack(-1),
      ArrowDown: () => toTrack(1),
      S: () => desk.split(),
      Delete: () => desk.remove(),
      Backspace: () => desk.remove(),
      'Shift+Delete': () => desk.remove(true),
      'Shift+Backspace': () => desk.remove(true),
      'Ctrl+X': cut,
      'Ctrl+C': () => desk.copy(),
      'Ctrl+V': () => desk.paste(),
      'Ctrl+Shift+V': () => desk.paste(true),
      'Ctrl+D': () => desk.duplicate(),
      'Ctrl+A': () => desk.selectAll(),
      'Ctrl+Z': () => desk.undo(),
      'Ctrl+Shift+Z': () => desk.redo(),
      'Ctrl+Y': () => desk.redo(),
      'Ctrl+O': openSounds,
      'Ctrl+S': () => desk.keep().then(() => notify('Kept. Everything is kept by itself as well.')),
      'Ctrl+Shift+E': () => setWin('export'),
      M: () => desk.mark(),
      L: () => desk.loopRange(),
      N: () => desk.newNotes() && setPanel('notes'),
      F: all,
      '+': () => zoom(1.5),
      '=': () => zoom(1.5),
      '-': () => zoom(1 / 1.5),
      'Ctrl+=': () => zoom(1.5),
      'Ctrl++': () => zoom(1.5),
      'Ctrl+-': () => zoom(1 / 1.5),
      'Shift+M': () => desk.current && desk.setTrack(desk.track, 'Mute', { mute: !desk.current.mute }),
      'Shift+S': () => desk.current && desk.setTrack(desk.track, 'Solo', { solo: !desk.current.solo }),
      Escape: () => {
        desk.range = null;
        desk.chosen = new Set();
        desk.tell();
      },
      F1: () => setWin('keys'),
    };
    if (!run[k]) return;
    e.preventDefault();
    run[k]();
  };
  useEffect(() => {
    const d = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbed.current = true;
      keys.current(e, false);
    };
    const u = (e: KeyboardEvent) => keys.current(e, true);
    const mouse = () => {
      tabbed.current = false;
    };
    addEventListener('keydown', d);
    addEventListener('keyup', u);
    addEventListener('pointerdown', mouse, true);
    return () => {
      removeEventListener('pointerdown', mouse, true);
      removeEventListener('keydown', d);
      removeEventListener('keyup', u);
    };
  }, []);

  if (!desk)
    return (
      <div class="tool tool-frame as-studio">
        <p class="tone-muted as-loading">Opening…</p>
      </div>
    );

  /* --------------------------------------------------------------------- menus -- */

  const p = desk.project;
  const t = desk.current;
  const s = desk.scope();
  const sounds = !!s && s.tracks.some((id) => p.tracks.find((x) => x.id === id)?.kind === 'sound');
  const MENUS: Menu[] = [
    {
      label: 'File',
      items: [
        { label: 'New project', run: () => void change(Desk.fresh('Untitled')) },
        { label: 'Projects…', run: () => setWin('projects') },
        {
          label: 'An example',
          run: () => {
            const d = Desk.fresh('An example');
            d.edit('Example', () => ({ ...example(), id: d.project.id }));
            void change(d);
          },
        },
        null,
        { label: 'Open sounds…', keys: 'Ctrl+O', run: openSounds },
        { label: 'Open a MIDI file…', run: openMidi },
        null,
        { label: 'Export…', keys: 'Ctrl+Shift+E', off: !p.tracks.length, run: () => setWin('export') },
        { label: 'Save the notes as MIDI…', off: !p.tracks.some((x) => x.kind === 'notes'), run: saveMidi },
        null,
        { label: 'Free unused sounds', run: once(async () => notify(`${await desk.tidy()} sounds were freed.`)) },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: `Undo${desk.undoName ? ` ${desk.undoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Z', off: !desk.undoName, run: () => desk.undo() },
        { label: `Redo${desk.redoName ? ` ${desk.redoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Shift+Z', off: !desk.redoName, run: () => desk.redo() },
        null,
        { label: 'Cut', keys: 'Ctrl+X', off: !s, run: cut },
        { label: 'Copy', keys: 'Ctrl+C', off: !s, run: () => desk.copy() },
        { label: 'Paste', keys: 'Ctrl+V', off: !desk.clipboard, run: () => desk.paste() },
        { label: 'Paste and move what follows', keys: 'Ctrl+Shift+V', off: !desk.clipboard, run: () => desk.paste(true) },
        { label: 'Once more behind', keys: 'Ctrl+D', off: !s, run: () => desk.duplicate() },
        { label: 'Delete', keys: 'Delete', off: !s, run: () => desk.remove() },
        { label: 'Delete and close the gap', keys: 'Shift+Delete', off: !s, run: () => desk.remove(true) },
        null,
        { label: 'Split', keys: 'S', run: () => desk.split() },
        { label: 'Silence', off: !s, run: () => desk.silence() },
        { label: 'Insert a second of silence', run: () => desk.insertSilence(1) },
        { label: 'Select all', keys: 'Ctrl+A', run: () => desk.selectAll() },
        null,
        {
          label: 'Hold together',
          off: desk.chosen.size < 2,
          run: () => {
            const group = `g-${Date.now().toString(36)}`;
            desk.eachClip('Hold together', (c) => ({ ...c, group }));
          },
        },
        { label: 'Let go of each other', off: !desk.chosen.size, run: () => desk.eachClip('Let go', (c) => ({ ...c, group: '' })) },
        null,
        { label: 'Mark here', keys: 'M', run: () => desk.mark() },
        { label: 'Loop the selection', keys: 'L', run: () => desk.loopRange() },
      ],
    },
    {
      label: 'Track',
      items: [
        { label: 'New sound track', run: () => desk.addTrack('sound') },
        {
          label: 'New instrument',
          run: () => {
            desk.addTrack('notes');
            setPanel('notes');
          },
        },
        {
          label: 'New drums',
          run: () => {
            desk.addTrack('notes', 'drums');
            setPanel('notes');
          },
        },
        { label: 'New bus', run: () => desk.addTrack('bus') },
        null,
        { label: 'Microphone…', off: t?.kind !== 'sound', run: () => setWin('mic') },
        { label: 'Duplicate', off: !t, run: () => desk.copyTrack(desk.track) },
        { label: 'Up', off: !t, run: () => desk.moveTrack(desk.track, -1) },
        { label: 'Down', off: !t, run: () => desk.moveTrack(desk.track, 1) },
        { label: 'Write as sound with its effects', off: !t || t.kind === 'bus' || !t.clips.length, run: once(() => desk.freeze(desk.track)) },
        null,
        { label: 'Delete', off: !t, run: () => desk.removeTrack(desk.track) },
      ],
    },
    {
      label: 'Sound',
      items: [
        { label: 'Fade in', off: !s, run: () => desk.fade(false) },
        { label: 'Fade out', off: !s, run: () => desk.fade(true) },
        { label: 'Normalise to −1 dB', off: !sounds, run: once(() => desk.normalise(-1)) },
        { label: 'Backwards', off: !desk.chosen.size, run: () => desk.eachClip('Backwards', (c) => (c.kind === 'sound' ? { ...c, reverse: !c.reverse } : c)) },
        { label: 'Remove offset', off: !sounds, run: once(() => desk.centre()) },
        null,
        { label: 'Length without pitch…', off: !sounds, run: () => setWin('change-stretch') },
        { label: 'Pitch without length…', off: !sounds, run: () => setWin('change-pitch') },
        { label: 'Speed…', off: !sounds, run: () => setWin('change-speed') },
        null,
        { label: 'Take clicks away…', off: !sounds, run: () => setWin('mend-declick') },
        { label: 'Mend cut-off peaks…', off: !sounds, run: () => setWin('mend-declip') },
        {
          label: 'Take noise away…',
          off: !t,
          run: () => {
            desk.addFx(desk.track, 'noise');
            setPanel('effects');
            notify(`Drag over a place where only the noise is heard, then take its print under ${fxInfo('noise')?.name}.`);
          },
        },
        { label: 'Change some tones only…', off: !sounds, run: () => setWin('mend-spectral') },
        { label: 'Write the track’s effects in…', off: !sounds, run: () => setWin('mend-fx') },
        null,
        { label: 'Generate…', run: () => setWin('generate') },
        { label: 'Find the tempo', off: !sounds, run: once(() => desk.hearTempo()) },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Nearer', keys: '+', run: () => zoom(1.5) },
        { label: 'Farther', keys: '-', run: () => zoom(1 / 1.5) },
        { label: 'All, or the selection', keys: 'F', run: all },
        {
          label: 'Follow while playing',
          on: desk.follow,
          run: () => {
            desk.follow = !desk.follow;
            desk.tell();
          },
        },
        {
          label: 'Snap',
          on: desk.snap,
          run: () => {
            desk.snap = !desk.snap;
            desk.tell();
          },
        },
        null,
        { label: 'Keys…', keys: 'F1', run: () => setWin('keys') },
      ],
    },
  ];
  const work = desk.works[0];
  return (
    <div
      class="tool tool-frame as-studio"
      ref={root}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void attempt(() => bring(files));
      }}
    >
      <header class="is-top">
        <MenuBar label="Audio Studio" menus={MENUS} />
        <input
          class="as-title"
          aria-label="Name of the project"
          value={p.name}
          onChange={(e) => desk.edit('Name', (q) => ({ ...q, name: e.currentTarget.value.trim() || q.name }), 'name')}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <OwnWindow id="audio-studio" title="Audio Studio" />
      </header>
      <Transport desk={desk} piano={piano} midi={midi} octave={octave} onOctave={setOctave} onPiano={setPiano} onZoom={zoom} onAll={all} />
      <div
        class="as-middle"
        ref={lanes}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          const files = [...(e.dataTransfer?.files ?? [])];
          if (!files.length) return;
          e.preventDefault();
          e.stopPropagation();
          const r = lanes.current?.getBoundingClientRect();
          const x = e.clientX - (r?.left ?? 0) - HEAD;
          void attempt(() => bring(files, p.tracks.length && x > 0 ? desk.snapped(desk.frame(x)) : 0));
        }}
      >
        {p.tracks.length ? (
          <Timeline desk={desk} onOpen={openClip} />
        ) : (
          <div class="as-empty" data-testid="as-empty">
            <h2>What will you make?</h2>
            <div class="as-starts">
              <button type="button" class="as-start" onClick={openSounds}>
                <strong>Open sounds</strong>
                <span>Music, recordings{isDesktop ? ', the sound of a film' : ''}. Or drop them here.</span>
              </button>
              <button
                type="button"
                class="as-start"
                onClick={() => {
                  desk.addTrack('sound');
                  setWin('mic');
                }}
              >
                <strong>Record</strong>
                <span>A voice or an instrument, from one or more microphones.</span>
              </button>
              <button
                type="button"
                class="as-start"
                onClick={() => {
                  desk.addTrack('notes', 'drums');
                  desk.newNotes();
                  setPanel('notes');
                }}
              >
                <strong>Make a beat</strong>
                <span>Drums on a grid of steps, with tabla among them.</span>
              </button>
              <button
                type="button"
                class="as-start"
                onClick={() => {
                  desk.addTrack('notes');
                  desk.newNotes();
                  setPanel('notes');
                }}
              >
                <strong>Write notes</strong>
                <span>Synthesiser, organ, plucked strings, or your own sound.</span>
              </button>
              <button
                type="button"
                class="as-start"
                onClick={() => {
                  desk.edit('Example', (q) => ({ ...example(), id: q.id }));
                  all();
                }}
              >
                <strong>Look at an example</strong>
                <span>Eight bars with drums, bass, chords and a room.</span>
              </button>
            </div>
          </div>
        )}
      </div>
      <Splitter label="Height of the lower part" value={low} min={120} max={640} onChange={setLow} side="below" />
      <div class="as-low" style={{ height: `${low}px` }}>
        <Tabs
          label="Lower part"
          value={panel}
          onChange={setPanel}
          items={[
            ['effects', 'Effects'],
            ['notes', 'Notes'],
            ['mixer', 'Mixer'],
            ['clip', desk.project.marks.length && !desk.chosen.size ? 'Marks' : 'Clip'],
            ['look', 'Measure'],
          ]}
        />
        <section class="as-panel" aria-label="Settings" tabIndex={-1}>
          {panel === 'effects' && <EffectsPanel desk={desk} />}
          {panel === 'notes' && <NotesPanel desk={desk} />}
          {panel === 'mixer' && <MixerPanel desk={desk} />}
          {panel === 'clip' && <ClipPanel desk={desk} />}
          {panel === 'look' && <LookPanel desk={desk} />}
        </section>
      </div>
      <footer class="is-status">
        {work ? (
          <>
            <span>{work.text}</span>
            <progress max={1} value={work.part} aria-label={work.text} />
            <button type="button" class="button button-small" onClick={work.stop}>
              Stop
            </button>
          </>
        ) : (
          <span>
            {desk.recording
              ? 'Recording'
              : s
                ? `${clock(s.to - s.from)} chosen on ${s.tracks.length === 1 ? 'one track' : `${s.tracks.length} tracks`}`
                : p.tracks.length
                  ? `${p.tracks.length} track${p.tracks.length === 1 ? '' : 's'}, ${clock(lengthOf(p), 0)}`
                  : ''}
          </span>
        )}
        <span class="is-gap" />
        <span>Kept by itself</span>
      </footer>
      {win === 'projects' && (
        <ProjectsDialog
          desk={desk}
          onClose={() => setWin(null)}
          onNew={() => {
            setWin(null);
            void change(Desk.fresh('Untitled'));
          }}
          onOpen={(id) =>
            void attempt(async () => {
              const d = await Desk.open(id);
              if (!d) throw new Error('This project could not be read.');
              setWin(null);
              await change(d);
            })
          }
          onGone={(id) =>
            void attempt(async () => {
              const d = Desk.fresh('Untitled');
              await desk.close();
              await change(d);
              await Desk.remove(id);
            })
          }
        />
      )}
      {win === 'export' && <ExportDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'generate' && <GenerateDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'mic' && <MicDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'keys' && <KeysDialog onClose={() => setWin(null)} />}
      {win?.startsWith('change-') && <ChangeDialog desk={desk} kind={win.slice(7) as ChangeKind} onClose={() => setWin(null)} />}
      {win?.startsWith('mend-') && <MendDialog desk={desk} kind={win.slice(5) as MendKind} onClose={() => setWin(null)} />}
    </div>
  );
}

function Transport({
  desk,
  piano,
  midi,
  octave,
  onOctave,
  onPiano,
  onZoom,
  onAll,
}: {
  desk: Desk;
  piano: boolean;
  midi: number;
  octave: number;
  onOctave: (o: number) => void;
  onPiano: (on: boolean) => void;
  onZoom: (k: number) => void;
  onAll: () => void;
}) {
  const p = desk.project;
  const time = useRef<HTMLInputElement>(null);
  const bars = useRef<HTMLSpanElement>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const editing = useRef(false);
  editing.current = typed !== null;
  useEffect(() => {
    if (!desk.player.playing) return;
    let live = true;
    const step = () => {
      if (!live) return;
      if (time.current && !editing.current) time.current.value = clock(desk.at);
      if (bars.current) bars.current.textContent = barsOf(desk.project, desk.at);
      requestAnimationFrame(step);
    };
    step();
    return () => {
      live = false;
    };
  }, [desk.player.playing]);
  const playing = desk.player.playing;
  return (
    <div class="as-transport" role="group" aria-label="Playing and recording">
      <button type="button" class="icon-button" aria-label="To the beginning" title="To the beginning (Home)" onClick={() => desk.goTo(0)}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M5 4v12M16 4L8 10l8 6z" />
        </svg>
      </button>
      <button type="button" class="as-play" aria-label={playing ? 'Stop' : 'Play'} title={playing ? 'Stop (Space)' : 'Play (Space)'} onClick={() => void attempt(() => desk.toggle())}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d={playing ? 'M5 5h10v10H5z' : 'M6 3.5l10 6.5-10 6.5z'} />
        </svg>
      </button>
      <button type="button" class="as-rec" aria-label="Record" aria-pressed={!!desk.recording} title="Record (R)" onClick={() => void attempt(() => desk.record())}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="5.5" />
        </svg>
      </button>
      <button
        type="button"
        class="icon-button"
        aria-label="Loop"
        aria-pressed={p.loop.on}
        title="Loop (L)"
        onClick={() => (p.loop.on ? desk.edit('Loop', (q) => ({ ...q, loop: { ...q.loop, on: false } })) : desk.loopRange())}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M4 9a4 4 0 014-4h7m0 0l-3-3m3 3l-3 3M16 11a4 4 0 01-4 4H5m0 0l3 3m-3-3l3-3" />
        </svg>
      </button>
      <input
        ref={time}
        class="as-clock"
        aria-label="Time"
        title="Type a time, or a bar and beat such as 5.1.0"
        value={typed ?? clock(desk.at)}
        onFocus={(e) => {
          setTyped(e.currentTarget.value);
          e.currentTarget.select();
        }}
        onInput={(e) => setTyped(e.currentTarget.value)}
        onBlur={(e) => {
          const f = readClock(p, e.currentTarget.value);
          const same = e.currentTarget.value === clock(desk.at);
          setTyped(null);
          if (f !== null && !same) desk.goTo(f);
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <span class="as-bars" ref={bars} title="Bar, beat">
        {barsOf(p, desk.at)}
      </span>
      <span class="as-line" />
      <Num label="Tempo" value={p.tempo} min={20} max={400} step={0.1} onChange={(tempo) => desk.edit('Tempo', (q) => ({ ...q, tempo }), 'tempo')} width={48} />
      <Pick
        label="Beats in a bar"
        hideLabel
        value={`${p.beats}/${p.unit}`}
        options={['4/4', '3/4', '2/4', '5/4', '7/4', '6/8', '7/8', '9/8', '12/8', '10/8'].map((x) => [x, x] as const)}
        onChange={(v) => desk.edit('Bars', (q) => ({ ...q, beats: Number(v.split('/')[0]), unit: Number(v.split('/')[1]) as typeof q.unit }))}
      />
      <button
        type="button"
        class="button button-small button-quiet as-toggle"
        aria-pressed={desk.click}
        onClick={() => {
          desk.click = !desk.click;
          desk.player.setOptions({ click: desk.click });
          desk.tell();
        }}
      >
        Click
      </button>
      <span class="as-line" />
      <Pick
        label="Grid"
        hideLabel
        value={desk.grid}
        options={GRIDS}
        onChange={(g) => {
          desk.grid = g;
          desk.tell();
        }}
      />
      <button
        type="button"
        class="button button-small button-quiet as-toggle"
        aria-pressed={desk.snap}
        onClick={() => {
          desk.snap = !desk.snap;
          desk.tell();
        }}
      >
        Snap
      </button>
      <button type="button" class="button button-small button-quiet as-toggle" aria-pressed={piano} title="The letters Z to M and Q to P play the chosen instrument" onClick={() => onPiano(!piano)}>
        Keys play notes
      </button>
      {piano && (
        <>
          <Pick label="Octave" hideLabel value={String(octave)} options={[24, 36, 48, 60, 72, 84].map((o) => [String(o), `From C${o / 12 - 2}`] as const)} onChange={(o) => onOctave(Number(o))} />
          {midi > 0 && (
            <span class="tone-muted">
              {midi} MIDI keyboard{midi > 1 ? 's' : ''}
            </span>
          )}
        </>
      )}
      <span class="is-gap" />
      <button type="button" class="button button-small button-quiet" aria-label="Farther" onClick={() => onZoom(1 / 1.5)}>
        −
      </button>
      <button type="button" class="button button-small button-quiet" onClick={onAll}>
        All
      </button>
      <button type="button" class="button button-small button-quiet" aria-label="Nearer" onClick={() => onZoom(1.5)}>
        +
      </button>
    </div>
  );
}
export default defineWorkspaceTool(AudioStudio);
