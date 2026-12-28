/** The Record view: microphones and their levels, the script to read from, and taking a paragraph again. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { listMicrophones } from '../../lib/audio/recorder';
import { type Clip, clipEnd, frames, newId, newTrack, RATE, type Track, updateTrack } from '../../lib/audio/timeline';
import { type Block, sayDuration, words } from '../../lib/podcast/model';
import { pickFiles } from '../../platform';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { type Studio, useStudio } from './_aps-state';
import { Meter, TimelineView } from './_aps-timeline';

/** The clips a paragraph was read in, in order. */
const clipsOf = (s: Studio, block: string): Clip[] => s.timeline.tracks.flatMap((k) => k.clips.filter((c) => c.block === block)).sort((a, b) => a.at - b.at);

/** Where a paragraph's reading goes: in place of the old one, or after the paragraph before it. */
export function placeFor(s: Studio, script: readonly Block[], block: string): { at: number; until: number | null } {
  const old = clipsOf(s, block);
  if (old.length) return { at: old[0].at, until: Math.max(...old.map(clipEnd)) };
  const i = script.findIndex((b) => b.id === block);
  for (let k = i - 1; k >= 0; k--) {
    const before = clipsOf(s, script[k].id);
    if (!before.length) continue;
    const end = Math.max(...before.map(clipEnd));
    const last = Math.max(0, ...s.timeline.tracks.flatMap((t) => t.clips.map(clipEnd)));
    const at = end + frames(script[k].kind === 'heading' ? 0.9 : 0.45);
    // Something follows already: it moves out of the way.
    return end < last - 100 ? { at: end, until: end } : { at, until: null };
  }
  const later = script.slice(i + 1).some((b) => clipsOf(s, b.id).length);
  if (later) return { at: 0, until: 0 };
  return s.target();
}

export function RecordView() {
  const s = useStudio();
  const { item, project } = s;
  const script = item.script;
  const read = script.filter((b) => b.kind !== 'note');
  const [at, setAt] = useState<string | null>(null);
  const [size, setSize] = useState(24);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [ready, setReady] = useState(s.inputs.size > 0);
  const [room, setRoom] = useState<number | null>(null);
  const prompt = useRef<HTMLDivElement>(null);
  const clockBox = useRef<HTMLSpanElement>(null);
  const on = !!s.recording;
  const current = at && script.some((b) => b.id === at) ? at : (read.find((b) => !clipsOf(s, b.id).length)?.id ?? null);

  useEffect(
    () => () => {
      if (!s.recording) s.closeInputs();
    },
    [s],
  );
  // Another chapter starts at its own first paragraph.
  useEffect(() => setAt(null), [item.id]);
  useEffect(() => {
    if (!current) return;
    prompt.current?.querySelector(`[data-block="${current}"]`)?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [current]);
  useEffect(() => {
    let id = 0;
    const tick = () => {
      if (clockBox.current) {
        const r = s.recorded;
        const text = !s.recording ? '' : r < 0 ? `Starts in ${Math.ceil(-r)}` : sayDuration(r);
        if (clockBox.current.textContent !== text) clockBox.current.textContent = text;
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [s]);

  const open = () =>
    attempt(async () => {
      setMics(await listMicrophones(true));
      await s.listen();
      setReady(true);
    });
  const start = (block = current) =>
    attempt(async () => {
      if (!mics.length) setMics(await listMicrophones(true));
      if (block) {
        setAt(block);
        await s.record(block, placeFor(s, script, block));
      } else await s.record();
      setReady(true);
    });
  const stop = () =>
    attempt(async () => {
      const made = await s.stopRecording();
      s.retire(made);
      const last = made[made.length - 1]?.block;
      if (last) {
        const i = read.findIndex((b) => b.id === last);
        setAt(read[i + 1]?.id ?? last);
      }
      if (!made.length) notify('That take was too short to keep.');
    });
  const next = () => {
    const i = read.findIndex((b) => b.id === current);
    const to = read[i + 1];
    if (!to) return;
    if (s.recording) s.mark(to.id);
    setAt(to.id);
  };
  /** Throws away what was read of this paragraph and starts it again, with the words before it to pick up from. */
  const again = () =>
    attempt(async () => {
      const block = current;
      if (s.recording) {
        const made = await s.stopRecording();
        const bad = made.filter((c) => c.block === block);
        s.retire(made);
        if (bad.length && made.length > 1) {
          const ids = new Set(bad.map((c) => c.id));
          s.edit((t) => ({ ...t, tracks: t.tracks.map((k) => ({ ...k, clips: k.clips.filter((c) => !ids.has(c.id)) })) }));
        }
      }
      if (block) await start(block);
    });

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : document.body;
      if (el.closest('input, select, textarea, [role="dialog"]') || e.ctrlKey || e.metaKey || e.altKey) return;
      const button = el.closest('button');
      const k = e.key.toLowerCase();
      if (k === 'r') void (s.recording ? stop() : start());
      else if (s.recording && (k === 'arrowdown' || k === 'enter' || (k === ' ' && !button))) next();
      else if (s.recording && k === 'backspace') void again();
      else if (s.recording && k === 'escape') void stop();
      else if (!s.recording && k === ' ' && !button) s.toggle();
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  });

  const voices = s.timeline.tracks.filter((t) => t.kind === 'voice');
  const armed = s.armed();
  const inputOf = (t: Track) => `${t.input?.device ?? ''}/${t.input?.channel ?? 0}`;
  const twins = armed
    .flatMap((a, i) =>
      armed
        .slice(i + 1)
        .filter((b) => inputOf(a) === inputOf(b))
        .map((b) => `${a.name} and ${b.name}`),
    )
    .at(0);

  return (
    <div class="aps-record">
      <div class="aps-prompt-side">
        <div class="aps-row">
          {on ? (
            <button type="button" class="button aps-rec is-on" onClick={stop} data-testid="aps-stop">
              <Icon name="stop" size={15} /> Stop
            </button>
          ) : (
            <button type="button" class="button aps-rec" onClick={() => start()} data-testid="aps-record">
              <Icon name="record" size={15} /> Record
            </button>
          )}
          <button type="button" class="button" onClick={again} disabled={!current || (!on && !clipsOf(s, current).length)} data-testid="aps-again">
            <Icon name="undo" size={14} /> Read this again
          </button>
          {read.length > 0 && (
            <button type="button" class="button" onClick={next} disabled={!current || read[read.length - 1]?.id === current}>
              Next paragraph
            </button>
          )}
          <button type="button" class="button" onClick={() => s.toggle()} disabled={on}>
            <Icon name={s.player.playing ? 'pause' : 'play'} size={14} /> {s.player.playing ? 'Pause' : 'Listen'}
          </button>
          <span class="aps-clock" ref={clockBox} role="timer" />
        </div>
        <p class="aps-hint">
          <kbd>R</kbd> records and stops. While recording, <kbd>↓</kbd> goes to the next paragraph and <kbd>Backspace</kbd> reads this one again.
        </p>
        {read.length ? (
          <div class="aps-prompt" ref={prompt} style={{ fontSize: `${size}px` }} lang={project.language} data-testid="aps-prompt">
            {script.map((b) =>
              b.kind === 'note' ? (
                <p key={b.id} class="aps-note">
                  {b.text}
                </p>
              ) : (
                <button
                  key={b.id}
                  type="button"
                  data-block={b.id}
                  class={`aps-para${b.kind === 'heading' ? ' is-heading' : ''}${b.id === current ? ' is-now' : ''}${clipsOf(s, b.id).length ? ' is-done' : ''}`}
                  aria-current={b.id === current ? 'step' : undefined}
                  onClick={() => {
                    if (on) return;
                    setAt(b.id);
                    const [c] = clipsOf(s, b.id);
                    if (c) s.seek(c.at);
                  }}
                >
                  {b.text}
                </button>
              ),
            )}
          </div>
        ) : (
          <div class="aps-prompt aps-empty">
            <p>There is no script for this {words[project.kind].one}, so recording starts at the playhead.</p>
            <button type="button" class="button" onClick={() => s.show('write')}>
              Write one
            </button>
          </div>
        )}
        <TimelineView words={false} label="Timeline of what is recorded" />
      </div>
      <aside class="aps-side" aria-label="Microphones">
        <h3>{voices.length > 1 ? 'Microphones' : 'Microphone'}</h3>
        {voices.map((t) => {
          const input = s.inputs.get(t.id);
          const isArmed = armed.some((a) => a.id === t.id);
          const key = t.input ? `${t.input.device}` : '';
          return (
            <div key={t.id} class="aps-mic">
              {voices.length > 1 && (
                <label class="aps-check">
                  <input type="checkbox" checked={isArmed} disabled={on} onChange={(e) => s.edit((q) => updateTrack(q, t.id, { armed: e.currentTarget.checked }))} /> {t.name}
                </label>
              )}
              <select
                class="input"
                aria-label={`Microphone of ${t.name}`}
                value={key}
                disabled={on}
                onFocus={() => !mics.length && void listMicrophones().then(setMics, () => {})}
                onChange={(e) => {
                  const device = e.currentTarget.value;
                  const label = mics.find((m) => m.deviceId === device)?.label ?? '';
                  s.edit((q) => updateTrack(q, t.id, { input: { device, label, channel: t.input?.channel ?? 0 } }));
                  if (ready) void attempt(() => s.listen());
                }}
              >
                <option value="">The system’s microphone</option>
                {t.input?.device && !mics.some((m) => m.deviceId === t.input?.device) && <option value={t.input.device}>{t.input.label || 'Chosen before'}</option>}
                {mics
                  .filter((m) => m.deviceId && m.deviceId !== 'default')
                  .map((m, i) => (
                    <option key={m.deviceId} value={m.deviceId}>
                      {m.label || `Microphone ${i + 1}`}
                    </option>
                  ))}
              </select>
              <select
                class="input"
                aria-label={`Channel of ${t.name}`}
                value={String(t.input?.channel ?? 0)}
                disabled={on}
                onChange={(e) => {
                  s.edit((q) => updateTrack(q, t.id, { input: { device: t.input?.device ?? '', label: t.input?.label ?? '', channel: Number(e.currentTarget.value) } }));
                  if (ready) void attempt(() => s.listen());
                }}
              >
                <option value="0">Mono, first input</option>
                <option value="1">Mono, second input</option>
                <option value="2">Stereo, both inputs</option>
              </select>
              {input ? (
                <>
                  <Meter read={() => input.level} label={`Level of ${t.name}`} />
                  {input.level.clipped && <p class="aps-warn">Too loud: it distorted. Turn the microphone down.</p>}
                </>
              ) : null}
            </div>
          );
        })}
        {twins && <p class="aps-warn">{twins} listen to the same input, so both would record the same sound. Give one of them another microphone, or the second input.</p>}
        {!ready && (
          <button type="button" class="button" onClick={open} data-testid="aps-mic">
            <Icon name="mic" size={14} /> Turn on the microphone
          </button>
        )}
        {ready && !on && <p class="aps-hint">Speak as you will while recording. The bar should stay in the marked part and never reach the end.</p>}
        <h3>The room</h3>
        <p class="aps-hint">Five seconds of quiet teach the noise reduction what to take out.</p>
        <button
          type="button"
          class="button"
          disabled={on || s.works.length > 0}
          onClick={() =>
            attempt(async () => {
              setRoom(await s.captureRoom());
              setReady(true);
            })
          }
          data-testid="aps-room"
        >
          Listen to the quiet room
        </button>
        {room !== null && (
          <p class={room > -50 ? 'aps-warn' : 'aps-hint'}>
            The room is at {room.toFixed(0)} dB.{' '}
            {room <= -60
              ? 'That is quiet enough for an audiobook as it is.'
              : room <= -50
                ? 'Noise reduction will bring it under the -60 dB that audiobooks need.'
                : 'That is loud. Turn off fans, close windows, or move closer to the microphone.'}
          </p>
        )}
        <h3>While recording</h3>
        <label class="aps-slide">
          Hear the last {s.preroll} s first
          <input
            type="range"
            min={0}
            max={8}
            step={1}
            value={s.preroll}
            onInput={(e) => {
              s.preroll = Number(e.currentTarget.value);
              s.emit();
            }}
          />
        </label>
        {s.timeline.tracks.length > 1 && (
          <label class="aps-check">
            <input
              type="checkbox"
              checked={s.overdub}
              onChange={(e) => {
                s.overdub = e.currentTarget.checked;
                s.emit();
              }}
            />{' '}
            Play the other tracks
          </label>
        )}
        {s.overdub && s.timeline.tracks.length > 1 && (
          <>
            <button
              type="button"
              class="button button-small"
              disabled={on || s.works.length > 0}
              onClick={() =>
                attempt(async () => {
                  const secs = await s.measureDelay();
                  setReady(true);
                  notify(`Takes will be moved ${Math.round(secs * 1000)} ms earlier.`);
                })
              }
              data-testid="aps-delay"
            >
              Measure the delay
            </button>
            <p class="aps-hint">
              {(() => {
                const known = s.delays[s.inputs.get(armed[0]?.id ?? '')?.label ?? ''];
                return known === undefined
                  ? 'Every computer hears a little late. This plays a short tone through the speakers and listens for it, so that takes fall exactly in place.'
                  : `This microphone is ${Math.round(known * 1000)} ms late; its takes are moved by that much.`;
              })()}
            </p>
          </>
        )}
        {read.length > 0 && (
          <label class="aps-slide">
            Text size
            <input type="range" min={15} max={56} value={size} onInput={(e) => setSize(Number(e.currentTarget.value))} />
          </label>
        )}
        <Pads />
      </aside>
    </div>
  );
}

/** Sounds to play at the press of a key while recording; they land on a track of their own. */
function Pads() {
  const s = useStudio();
  const { pads } = s.project;
  const hit = (n: number) => {
    const pad = pads[n];
    if (!pad) return;
    const at = s.recording ? s.recording.at + Math.max(0, Math.round(s.recorded * RATE)) : s.position;
    const url = heard.current.get(pad.sound);
    void (async () => {
      const src = url ?? (await padUrl(s, pad.sound));
      heard.current.set(pad.sound, src);
      await new Audio(src).play().catch(() => {});
    })();
    if (!s.recording && !s.player.playing) return;
    const info = s.project.sounds[pad.sound];
    if (!info) return;
    const clip: Clip = { id: newId(), sound: pad.sound, at, from: 0, length: info.frames, gain: 0, fadeIn: 0, fadeOut: 0, name: pad.name };
    s.edit((t) => {
      const track = t.tracks.find((k) => k.kind === 'effects');
      return track ? updateTrack(t, track.id, (k) => ({ ...k, clips: [...k.clips, clip] })) : { ...t, tracks: [...t.tracks, newTrack('effects', 'Sounds', { clips: [clip] })] };
    });
  };
  const heard = useRef(new Map<string, string>());
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : document.body;
      if (!/^[1-8]$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey || el.closest('input, select, textarea, [role="dialog"]')) return;
      hit(Number(e.key) - 1);
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  });
  return (
    <>
      <h3>Sounds on keys</h3>
      <div class="aps-pads">
        {pads.map((p, i) => (
          <span key={p.id} class="aps-pad">
            <button type="button" class="button button-small" onClick={() => hit(i)}>
              <kbd>{i + 1}</kbd> {p.name}
            </button>
            <button type="button" class="button button-small button-quiet" aria-label={`Remove ${p.name}`} onClick={() => s.change((q) => ({ ...q, pads: q.pads.filter((x) => x.id !== p.id) }))}>
              <Icon name="close" size={12} />
            </button>
          </span>
        ))}
      </div>
      {pads.length < 8 && (
        <button
          type="button"
          class="button button-small"
          onClick={() =>
            attempt(async () => {
              for (const f of (await pickFiles('audio/*')).slice(0, 8 - pads.length)) {
                const sound = await s.bringIn(f);
                s.change((q) => ({ ...q, pads: [...q.pads, { id: newId(), name: s.project.sounds[sound]?.name.slice(0, 24) ?? 'Sound', sound }] }));
              }
            })
          }
        >
          Add a jingle or sound…
        </button>
      )}
    </>
  );
}

/** A short sound as something the browser plays at once. */
async function padUrl(s: Studio, sound: string): Promise<string> {
  const { encodePcm, wavHeader } = await import('../../lib/audio/wav');
  const info = s.project.sounds[sound];
  const data = await s.store.read(sound, 0, Math.min(info.frames, RATE * 60));
  return URL.createObjectURL(new Blob([wavHeader({ rate: RATE, channels: data.length, bits: 16, frames: data[0].length }) as BlobPart, encodePcm(data, 16) as BlobPart], { type: 'audio/wav' }));
}
