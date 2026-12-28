/** Beside the paper: what happens in the panel, how the shot is filmed, the layers, and the scene's part of the script. */
import { useState } from 'preact/hooks';
import { Input } from '../../lib/audio/recorder';
import { encodePcm, wavHeader } from '../../lib/audio/wav';
import { nameOf, parseFountain, sayingTime, scenesOf } from '../../lib/storyboard/fountain';
import {
  ANGLES,
  beatSeconds,
  beatsOf,
  changePanels,
  changeShots,
  ENTRIES,
  type Layer,
  MOVES,
  matched,
  newId,
  newLayer,
  type Panel,
  placesOf,
  SHOT_SIZES,
  type Shot,
  type Sound,
  SUPPORTS,
  shotLabel,
  wholeView,
  wideOf,
} from '../../lib/storyboard/model';
import { moved, same } from '../../lib/storyboard/time';
import { pickFiles } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { Mark, Words } from './_sb-parts';
import type { Desk } from './_sb-state';
import { Check, Num, Pick, Slide, Tabs } from './_studio';

type Tab = 'panel' | 'shot' | 'layers' | 'script' | 'remarks';
export function Side({ desk, onSet }: { desk: Desk; onSet: (layer: string) => void }) {
  const [tab, setTab] = useState<Tab>('panel');
  const own = desk.board.remarks.filter((r) => !r.done).length;
  const now = tab === 'remarks' && !desk.board.remarks.length ? 'panel' : tab;
  return (
    <div class="sb-side">
      <Tabs
        label="About the panel"
        value={now}
        onChange={setTab}
        items={[['panel', 'Panel'], ['shot', 'Shot'], ['layers', 'Layers'], ['script', 'Script'], ...(desk.board.remarks.length ? ([['remarks', `Remarks${own ? ` (${own})` : ''}`]] as const) : [])]}
      />
      <div class="sb-side-body">
        {now === 'panel' && <PanelPart desk={desk} />}
        {now === 'shot' && <ShotPart desk={desk} />}
        {now === 'layers' && <LayerPart desk={desk} onSet={onSet} />}
        {now === 'script' && <ScriptPart desk={desk} />}
        {now === 'remarks' && <RemarkPart desk={desk} />}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------- the panel -- */

const STAGES: readonly (readonly [string, string])[] = [
  ['1x1', 'As the frame'],
  ['1.5x1.5', 'Half as large again'],
  ['2x1', 'Twice as wide, for a pan'],
  ['3x1', 'Three times as wide'],
  ['1x2', 'Twice as high, for a tilt'],
  ['1x3', 'Three times as high'],
  ['2x2', 'Twice as wide and high'],
];
function PanelPart({ desk }: { desk: Desk }) {
  const { panel: p, board } = desk;
  const wide = wideOf(board);
  const many = desk.chosen.size;
  const set = (name: string, change: Partial<Panel>, key = '') => desk.setPanel(name, change, key, new Set([desk.at]));
  const all = (name: string, change: Partial<Panel>, key = '') => desk.setPanel(name, change, key, desk.chosen);
  const people = [
    ...new Set(
      [
        ...parseFountain(board.script)
          .elements.filter((e) => e.kind === 'character')
          .map((e) => nameOf(e.text)),
        ...placesOf(board).map((x) => x.panel.speaker),
      ].filter(Boolean),
    ),
  ];
  const said = p.dialogue ? Math.round((sayingTime(p.dialogue) + 0.3) * 10) / 10 : 0;
  const stage = `${p.size[0]}x${p.size[1]}`;
  return (
    <>
      <div class="sb-row">
        <Num label="Seconds" value={p.seconds} min={1 / board.fps} max={600} step={0.1} onChange={(v) => all('Change the time', { seconds: v }, 'seconds')} />
        {said > 0 && Math.abs(said - p.seconds) > 0.25 && (
          <button type="button" class="button button-small" title="As long as it takes to say it" onClick={() => set('Time for the words', { seconds: said })}>
            {said} s for the words
          </button>
        )}
        {many > 1 && <span class="is-muted">for {many} panels</span>}
      </div>
      <Words label="What happens" value={p.action} rows={3} onChange={(v) => set('Describe', { action: v }, 'action')} onDone={() => desk.pause()} />
      <Words label="Who speaks" value={p.speaker} rows={1} list={people} onChange={(v) => set('Who speaks', { speaker: v }, 'speaker')} onDone={() => desk.pause()} />
      <Words label="Dialogue or narration" value={p.dialogue} rows={3} onChange={(v) => set('Dialogue', { dialogue: v }, 'dialogue')} onDone={() => desk.pause()} />
      <Words label="Sounds and music" value={p.sound} rows={1} onChange={(v) => set('Sound', { sound: v }, 'sound')} onDone={() => desk.pause()} />
      <Words label="Notes" value={p.notes} onChange={(v) => set('Notes', { notes: v }, 'notes')} onDone={() => desk.pause()} />
      <h3>Camera</h3>
      <div class="sb-row">
        <label class="st-pick">
          <span>Movement</span>
          <select
            class="select"
            value=""
            onChange={(e) => {
              const name = e.currentTarget.value;
              e.currentTarget.value = '';
              if (!name) return;
              const shots = desk.shots;
              desk.edit('Camera movement', (b) =>
                changeShots(
                  changePanels(b, desk.chosen, (x) => ({ ...x, to: moved(name, x.from, wide, x.size) })),
                  shots,
                  (x) => ({ ...x, move: name }),
                ),
              );
            }}
          >
            <option value="">{same(p.from, p.to) ? 'Still' : 'Moves'}</option>
            {MOVES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          class="button button-small"
          onClick={() => {
            desk.tool = 'camera';
            desk.tell();
          }}
        >
          Move the frames
        </button>
      </div>
      {!same(p.from, p.to) && (
        <div class="sb-row">
          <Check label="Begins and ends softly" on={p.ease === 'smooth'} onChange={(on) => all('Softness', { ease: on ? 'smooth' : 'steady' })} />
          <button type="button" class="button button-small button-quiet" onClick={() => desk.setPanel('Turn the movement round', (x) => ({ ...x, from: x.to, to: x.from }), '', desk.chosen)}>
            Turn round
          </button>
        </div>
      )}
      <div class="sb-row">
        <Pick
          label="Paper"
          value={stage}
          options={[...STAGES, ...(STAGES.some(([k]) => k === stage) ? [] : ([[stage, `${p.size[0]} × ${p.size[1]}`]] as const))]}
          onChange={(v) => {
            const [w, h] = v.split('x').map(Number);
            const view = wholeView(wide, [w, h]);
            desk.setPanel('Size of the paper', (x) => ({ ...x, size: [w, h], from: view, to: view }), '', desk.chosen);
          }}
        />
        {(p.from.scale !== 1 || !same(p.from, p.to) || p.from.turn !== 0) && (
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() => desk.setPanel('Whole frame', (x) => ({ ...x, from: wholeView(wide, x.size), to: wholeView(wide, x.size) }), '', desk.chosen)}
          >
            Whole frame
          </button>
        )}
      </div>
      <div class="sb-row">
        <Pick label="Comes in" value={p.enter.kind} options={ENTRIES} onChange={(kind) => all('How it comes in', { enter: { ...p.enter, kind } })} />
        {p.enter.kind !== 'cut' && (
          <Num label="Takes" unit="s" value={p.enter.seconds} min={0.1} max={10} step={0.1} onChange={(v) => all('How it comes in', { enter: { ...p.enter, seconds: v } }, 'enter')} />
        )}
      </div>
      <Sounds desk={desk} />
      <h3>Mark</h3>
      <div class="sb-colours" role="group" aria-label="Mark">
        {['', '#d2452f', '#d98a1f', '#e3c22f', '#2f8a57', '#1f6fbf', '#7a4fb0'].map((c) => (
          <button
            key={c}
            type="button"
            class={`sb-colour${c ? '' : ' is-none'}${c === p.mark ? ' is-on' : ''}`}
            style={c ? { background: c } : undefined}
            aria-pressed={c === p.mark}
            aria-label={c ? `Mark: ${c}` : 'No mark'}
            onClick={() => all('Mark', { mark: c })}
          >
            {c ? '' : '×'}
          </button>
        ))}
      </div>
    </>
  );
}

function Sounds({ desk }: { desk: Desk }) {
  const { panel: p } = desk;
  const [on, setOn] = useState<{ stop: () => Promise<void> } | null>(null);
  const [level, setLevel] = useState(0);
  const put = (s: Sound) => desk.setPanel('Add a sound', (x) => ({ ...x, sounds: [...x.sounds, s] }), '', new Set([p.id]));
  const change = (id: string, name: string, c: Partial<Sound>, key = '') =>
    desk.setPanel(name, (x) => ({ ...x, sounds: x.sounds.map((s) => (s.id === id ? { ...s, ...c } : s)) }), key && `${key} ${id}`);
  const record = () =>
    attempt(async () => {
      const input = await Input.open({ device: '', label: '', channel: 0 });
      const pieces: Float32Array[] = [];
      input.onSound = (s) => {
        pieces.push(s[0].slice());
        setLevel(input.level.peak);
      };
      // The film runs along from this panel on, so that the words fit it.
      void desk.play(desk.time);
      setOn({
        stop: async () => {
          await input.flush();
          input.close();
          desk.stop();
          setOn(null);
          const n = pieces.reduce((a, x) => a + x.length, 0);
          if (n < 2000) return;
          const sound = new Float32Array(n);
          let at = 0;
          for (const x of pieces) {
            sound.set(x, at);
            at += x.length;
          }
          const wav = new Blob([wavHeader({ rate: 44100, channels: 1, bits: 16, frames: n }) as BlobPart, encodePcm([sound], 16) as BlobPart], { type: 'audio/wav' });
          const seconds = n / 44100;
          put({ id: newId(), file: await desk.bring(wav), name: p.speaker || 'Voice', kind: 'voice', at: 0, gain: 0, seconds });
          if (seconds > p.seconds) notify('The words are longer than the panel. They go on over the next one.');
        },
      });
    });
  const add = () =>
    attempt(async () => {
      for (const f of await pickFiles('audio/*,.wav,.mp3,.ogg,.opus,.m4a,.flac')) {
        const file = await desk.bring(f);
        const b = await desk.files.hear(file);
        if (!b) {
          notify(`${f.name} is no sound this window can read.`, 'error');
          continue;
        }
        put({ id: newId(), file, name: f.name.replace(/\.[^.]+$/, ''), kind: b.duration > 20 ? 'music' : 'effect', at: 0, gain: 0, seconds: b.duration });
      }
    });
  return (
    <>
      <h3>Heard</h3>
      {p.sounds.map((s) => (
        <div key={s.id} class="sb-sound">
          <input class="input" aria-label="Name of the sound" value={s.name} onInput={(e) => change(s.id, 'Name a sound', { name: e.currentTarget.value }, 'name')} />
          <button type="button" class="icon-button" aria-label={`Remove ${s.name}`} onClick={() => desk.setPanel('Remove a sound', (x) => ({ ...x, sounds: x.sounds.filter((y) => y.id !== s.id) }))}>
            ×
          </button>
          <div class="sb-row">
            <Num label="Begins after" unit="s" value={s.at} min={-600} max={600} step={0.1} onChange={(v) => change(s.id, 'Move a sound', { at: v }, 'at')} />
            <Num label="Loudness" unit="dB" value={s.gain} min={-40} max={12} onChange={(v) => change(s.id, 'Loudness', { gain: v }, 'gain')} />
            <Pick
              label="Kind"
              hideLabel
              value={s.kind}
              options={[
                ['voice', 'Voice'],
                ['music', 'Music'],
                ['effect', 'Effect'],
              ]}
              onChange={(kind) => change(s.id, 'Kind of sound', { kind })}
            />
          </div>
        </div>
      ))}
      <div class="sb-row">
        {on ? (
          <button type="button" class="button button-small button-primary" onClick={() => void attempt(on.stop)}>
            Stop recording
          </button>
        ) : (
          <button type="button" class="button button-small" onClick={record}>
            Record the voice
          </button>
        )}
        {on && <meter min={0} max={1} low={0.5} high={0.9} value={level} aria-label="Level of the microphone" />}
        {!on && (
          <button type="button" class="button button-small" onClick={add}>
            Add a sound file…
          </button>
        )}
      </div>
    </>
  );
}

/* ---------------------------------------------------------------------------- the shot -- */

export const STATES: readonly (readonly [Shot['state'], string])[] = [
  ['open', 'To film'],
  ['done', 'Done'],
  ['dropped', 'Dropped'],
];
function ShotPart({ desk }: { desk: Desk }) {
  const { shot, scene } = desk.place;
  const { board } = desk;
  const many = desk.shots.size;
  const text = (name: string, k: 'lens' | 'camera' | 'people' | 'props' | 'light' | 'notes' | 'day' | 'name', rows = 1) => (
    <Words label={name} value={shot[k]} rows={rows} onChange={(v) => desk.setShot(name, { [k]: v }, k, k === 'name' ? new Set([shot.id]) : desk.shots)} onDone={() => desk.pause()} />
  );
  const pick = (name: string, k: 'angle' | 'move' | 'support', list: readonly string[]) => (
    <Pick
      label={name}
      value={shot[k]}
      options={[['', '–'], ...list.map((x) => [x, x] as const), ...(shot[k] && !list.includes(shot[k]) ? ([[shot[k], shot[k]]] as const) : [])]}
      onChange={(v) => desk.setShot(name, { [k]: v })}
    />
  );
  return (
    <>
      <p class="sb-label">
        <strong>{shotLabel(board, desk.place)}</strong> {many > 1 && <span class="is-muted">and {many - 1} more: changes go to all of them</span>}
      </p>
      <div class="sb-picks">
        <Pick label="Size" value={shot.size} options={[['', '–'], ...SHOT_SIZES.map(([k, n]) => [k, `${k}, ${n.toLowerCase()}`] as const)]} onChange={(v) => desk.setShot('Size', { size: v })} />
        {pick('Angle', 'angle', ANGLES)}
        {pick('Movement', 'move', MOVES)}
        {pick('Support', 'support', SUPPORTS)}
        <Pick label="State" value={shot.state} options={STATES} onChange={(v) => desk.setShot('State', { state: v })} />
      </div>
      {text('Lens', 'lens')}
      {text('Camera', 'camera')}
      {text('People', 'people')}
      {text('Props', 'props')}
      {text('Light', 'light')}
      <div class="sb-row">
        <Num label="Minutes to film" value={shot.minutes} min={0} max={2000} onChange={(v) => desk.setShot('Minutes to film', { minutes: v }, 'minutes')} />
      </div>
      {text('Day', 'day')}
      {text('Notes', 'notes', 3)}
      {many < 2 && text('A number of its own', 'name')}
      <h3>Scene</h3>
      <Words
        label="Heading"
        value={scene.heading}
        rows={1}
        onChange={(v) => desk.edit('Heading', (b) => ({ ...b, scenes: b.scenes.map((s) => (s.id === scene.id ? { ...s, heading: v } : s)) }), `heading ${scene.id}`)}
        onDone={() => desk.pause()}
      />
      <Words
        label="In short"
        value={scene.synopsis}
        onChange={(v) => desk.edit('Scene in short', (b) => ({ ...b, scenes: b.scenes.map((s) => (s.id === scene.id ? { ...s, synopsis: v } : s)) }), `synopsis ${scene.id}`)}
        onDone={() => desk.pause()}
      />
      <Words
        label="Scene number"
        value={scene.number}
        rows={1}
        onChange={(v) => desk.edit('Scene number', (b) => ({ ...b, scenes: b.scenes.map((s) => (s.id === scene.id ? { ...s, number: v.trim() } : s)) }), `number ${scene.id}`)}
        onDone={() => desk.pause()}
      />
    </>
  );
}

/* --------------------------------------------------------------------------- the layers -- */

/** Puts a picture on a layer of its own, as large as the frame lets it. */
export async function addPicture(desk: Desk, blob: Blob, name: string, more: Partial<Layer> = {}): Promise<void> {
  const b = await createImageBitmap(blob).catch(() => null);
  if (!b) throw new Error(`${name} is no picture this window can read.`);
  const file = await desk.bring(blob);
  const wide = wideOf(desk.board);
  const { size } = desk.panel;
  const s = Math.min((wide * size[0]) / b.width, (1000 * size[1]) / b.height);
  const l = newLayer({ name, kind: 'picture', file, x: (wide * size[0]) / 2, y: 500 * size[1], w: b.width * s, h: b.height * s, ...more });
  desk.setPanel('Add a picture', (p) => {
    // Below what is drawn: pictures are mostly drawn over.
    const at = Math.max(
      0,
      p.layers.findIndex((x) => x.id === desk.layer),
    );
    return { ...p, layers: [...p.layers.slice(0, at), l, ...p.layers.slice(at)] };
  });
}
export const IMAGES = 'image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp,.svg,.avif';
function LayerPart({ desk, onSet }: { desk: Desk; onSet: (layer: string) => void }) {
  const { panel: p } = desk;
  const list = [...p.layers].reverse();
  const own = desk.own;
  const at = p.layers.findIndex((l) => l.id === desk.layer);
  const order = (name: string, change: (l: Layer[]) => Layer[]) => desk.setPanel(name, (x) => ({ ...x, layers: change([...x.layers]) }));
  const add = (l: Layer) => {
    order('New layer', (x) => [...x.slice(0, at + 1), l, ...x.slice(at + 1)]);
    desk.layer = l.id;
    desk.picked = new Set();
    desk.tell();
  };
  const swap = (by: number) =>
    order(by > 0 ? 'Layer up' : 'Layer down', (x) => {
      [x[at], x[at + by]] = [x[at + by], x[at]];
      return x;
    });
  return (
    <>
      <ul class="sb-layers">
        {list.map((l) => (
          <li key={l.id} class={l.id === desk.layer ? 'is-on' : ''}>
            <button
              type="button"
              class="is-icon"
              aria-pressed={!l.hidden}
              aria-label={`${l.name} is seen`}
              onClick={() => desk.setLayer(l.hidden ? 'Show a layer' : 'Hide a layer', { hidden: !l.hidden }, '', l.id)}
            >
              <Mark name={l.hidden ? 'hidden' : 'eye'} size={16} />
            </button>
            <button
              type="button"
              class="sb-layer"
              aria-pressed={l.id === desk.layer}
              onClick={() => {
                desk.layer = l.id;
                desk.picked = new Set();
                desk.tell();
              }}
            >
              <Mark name={l.kind === 'set' ? 'figure' : l.kind === 'picture' ? 'picture' : 'pencil'} size={15} />
              <span>{l.name}</span>
            </button>
            <button
              type="button"
              class={`is-icon${l.locked ? ' is-on' : ' sb-faint'}`}
              aria-pressed={l.locked}
              aria-label={`${l.name} is locked`}
              onClick={() => desk.setLayer(l.locked ? 'Unlock a layer' : 'Lock a layer', { locked: !l.locked }, '', l.id)}
            >
              <Mark name="lock" size={15} />
            </button>
          </li>
        ))}
      </ul>
      <div class="sb-row">
        <button type="button" class="button button-small" onClick={() => add(newLayer({ name: `Drawing ${p.layers.length + 1}` }))}>
          New layer
        </button>
        <button
          type="button"
          class="button button-small"
          onClick={() =>
            attempt(async () => {
              for (const f of await pickFiles(IMAGES)) await addPicture(desk, f, f.name.replace(/\.[^.]+$/, ''));
            })
          }
        >
          Picture…
        </button>
        <button type="button" class="button button-small" onClick={() => onSet(own?.kind === 'set' ? own.id : '')}>
          {own?.kind === 'set' ? 'Change the figures…' : 'Figures and set…'}
        </button>
      </div>
      {own && (
        <>
          <h3>{own.name}</h3>
          <Words label="Name" rows={1} value={own.name} onChange={(v) => desk.setLayer('Name a layer', { name: v }, 'layer name')} onDone={() => desk.pause()} />
          <Slide label="Strength" unit="%" min={0} max={100} value={Math.round(own.opacity * 100)} onChange={(v) => desk.setLayer('Strength of a layer', { opacity: v / 100 }, 'layer opacity')} />
          <div class="sb-row">
            <button type="button" class="button button-small button-quiet" disabled={at >= p.layers.length - 1} onClick={() => swap(1)}>
              Up
            </button>
            <button type="button" class="button button-small button-quiet" disabled={at <= 0} onClick={() => swap(-1)}>
              Down
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => add({ ...own, id: newId(), name: `${own.name}, copy` })}>
              Duplicate
            </button>
            <button
              type="button"
              class="button button-small button-quiet"
              disabled={at <= 0 || own.kind !== 'draw' || p.layers[at - 1].kind !== 'draw' || own.strokes.some((s) => s.t === 'eraser') || own.opacity !== p.layers[at - 1].opacity}
              title="Puts its strokes on the layer below"
              onClick={() =>
                order('Join layers', (x) => {
                  x[at - 1] = { ...x[at - 1], strokes: [...x[at - 1].strokes, ...own.strokes] };
                  x.splice(at, 1);
                  return x;
                })
              }
            >
              Join with the one below
            </button>
            <button type="button" class="button button-small button-quiet" disabled={p.layers.length < 2} onClick={() => order('Remove a layer', (x) => x.filter((l) => l.id !== own.id))}>
              Remove
            </button>
          </div>
          <div class="sb-row">
            <button
              type="button"
              class="button button-small button-quiet"
              disabled={!own.strokes.length && !own.file}
              onClick={() => {
                const wide = wideOf(desk.board) * p.size[0];
                desk.setLayer('Mirror a layer', (l) => ({ ...l, x: wide - l.x, turn: -l.turn, strokes: l.strokes.map((s) => ({ ...s, p: s.p.map((n, i) => (i % 3 === 0 ? wide - n : n)) })) }));
              }}
            >
              Mirror
            </button>
            <button type="button" class="button button-small button-quiet" disabled={!own.strokes.length} onClick={() => desk.setLayer('Clear a layer', { strokes: [] })}>
              Clear
            </button>
          </div>
        </>
      )}
    </>
  );
}

/* --------------------------------------------------------------------- the scene's script -- */

function ScriptPart({ desk }: { desk: Desk }) {
  const { board, panel: p, place } = desk;
  const script = scenesOf(parseFountain(board.script));
  const i = matched(board, script).indexOf(place.sceneAt);
  const scene = script[i];
  if (!board.script.trim()) return <p class="is-muted">There is no script yet. Write or open one under Script, and the lines of this scene stand here.</p>;
  if (!scene) return <p class="is-muted">The script has no scene for this one.</p>;
  const used = new Set(board.scenes[place.sceneAt].shots.flatMap((s) => s.panels.map((x) => (x.dialogue ? `${x.speaker}: ${x.dialogue}` : x.action))));
  return (
    <>
      <p class="sb-label">
        <strong>{scene.heading}</strong>
      </p>
      <p class="is-muted">Click a line to put it into the panel.</p>
      <ul class="sb-beats">
        {beatsOf(scene).map((x, k) => {
          const text = x.dialogue ? `${x.speaker}: ${x.dialogue}` : x.action;
          return (
            <li key={`${k}-${text}`}>
              <button
                type="button"
                class={used.has(text) ? 'is-used' : ''}
                title={used.has(text) ? 'A panel of this scene has it already' : undefined}
                onClick={() =>
                  desk.setPanel(
                    'Take a line of the script',
                    x.dialogue ? { speaker: x.speaker, dialogue: x.dialogue, seconds: Math.max(p.seconds, beatSeconds(x)) } : { action: p.action ? `${p.action}\n${x.action}` : x.action },
                  )
                }
              >
                {x.dialogue ? (
                  <>
                    <b>{x.speaker}</b> {x.dialogue}
                  </>
                ) : (
                  x.action
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/* --------------------------------------------------------------------------- the remarks -- */

function RemarkPart({ desk }: { desk: Desk }) {
  const { board } = desk;
  const places = new Map(placesOf(board).map((p) => [p.panel.id, p]));
  return (
    <ul class="sb-remarks">
      {[...board.remarks]
        .sort((a, b) => Number(a.done) - Number(b.done) || b.at - a.at)
        .map((r) => {
          const p = places.get(r.panel);
          return (
            <li key={r.id} class={r.done ? 'is-done' : ''}>
              <button type="button" disabled={!p} onClick={() => desk.show(r.panel)}>
                <b>{p ? shotLabel(board, p) : 'A panel that is gone'}</b> {r.text}
                <span class="is-muted">
                  {r.who || 'Without a name'}, {new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                </span>
              </button>
              <Check label="Done" on={r.done} onChange={(done) => desk.edit('Remark', (b) => ({ ...b, remarks: b.remarks.map((x) => (x.id === r.id ? { ...x, done } : x)) }))} />
            </li>
          );
        })}
    </ul>
  );
}
