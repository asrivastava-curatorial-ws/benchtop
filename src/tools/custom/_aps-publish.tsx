/** The Publish view: which files to make, making them, short videos, and what to do next. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { peakRange } from '../../lib/audio/peaks';
import { duration, frames, RATE } from '../../lib/audio/timeline';
import { wavHeader } from '../../lib/audio/wav';
import { drawGram, type GramScene, SHAPES, type ShapeId } from '../../lib/podcast/audiogram';
import { bookChecks, showChecks } from '../../lib/podcast/checks';
import { isOut, lengthOf, sayDuration, TARGETS, type TargetId, words } from '../../lib/podcast/model';
import { siteColours } from '../../lib/podcast/site';
import { captions, clock, timelineWords } from '../../lib/podcast/transcript';
import { isDesktop, saveFile } from '../../platform';
import { findPrograms, revealResult } from '../../platform/convert';
import { addFrame, addSound, beginFrames, cancelFrames, encodeFrames, endFrames } from '../../platform/frames';
import { revealOut } from '../../platform/sounds';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { Checks } from './_aps-check';
import { useCover } from './_aps-details';
import { type Choices, choicesFor, type Made, publish, ready, safeName, timesKnown } from './_aps-export';
import { useStudio } from './_aps-state';

const chosen = new Map<string, Choices>();

export function PublishView() {
  const s = useStudio();
  const p = s.project;
  const cover = useCover();
  const [want, setWant] = useState<Choices>(() => chosen.get(p.id) ?? choicesFor(p));
  const [made, setMade] = useState<Made | null>(null);
  const [ffmpeg, setFfmpeg] = useState<boolean | null>(null);
  useEffect(() => {
    if (isDesktop)
      void findPrograms()
        .then((f) => setFfmpeg(!!f.programs.ffmpeg))
        .catch(() => setFfmpeg(false));
  }, []);
  const set = (change: Partial<Choices>) =>
    setWant((w) => {
      const next = { ...w, ...change };
      chosen.set(p.id, next);
      return next;
    });
  const items = ready(p);
  const book = p.kind === 'audiobook';
  const guide = p.kind === 'guide';
  const list = p.kind === 'podcast' ? showChecks(p, cover.info) : book ? bookChecks(p, cover.info) : [];
  const open = list.filter((c) => c.level !== 'ok');
  const m4bOff = !isDesktop || ffmpeg === false;
  const guessed = items.filter((i) => !isOut(i) && i.script.length > 1 && !timesKnown(s, i));

  const box = (key: keyof Choices, label: string, hint: string, disabled = false) => (
    <label class={`aps-want${disabled ? ' is-off' : ''}`}>
      <input type="checkbox" checked={!disabled && !!want[key]} disabled={disabled} onChange={(e) => set({ [key]: e.currentTarget.checked })} data-testid={`aps-want-${key}`} />
      <b>{label}</b>
      <span>{hint}</span>
    </label>
  );
  const make = () =>
    attempt(async () => {
      setMade(null);
      const out = await publish(s, { ...want, m4b: want.m4b && !m4bOff, feed: want.feed && !!p.address.trim() });
      if (!out) return;
      setMade(out);
      notify(`Made ${out.files} files.`);
    });

  return (
    <div class="aps-publish">
      <section>
        <h3>Sound</h3>
        <div class="aps-form">
          <label class="control">
            <span class="control-label">Level</span>
            <select class="input" value={p.target} onChange={(e) => s.change((q) => ({ ...q, target: e.currentTarget.value as TargetId }))} data-testid="aps-target">
              {TARGETS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <span class="control-help">{TARGETS.find((t) => t.id === p.target)?.hint}</span>
          </label>
          <label class="control">
            <span class="control-label">Channels</span>
            <select class="input" value={String(p.channels)} onChange={(e) => s.change((q) => ({ ...q, channels: Number(e.currentTarget.value) as 1 | 2 }))}>
              <option value="1">Mono, right for speech</option>
              <option value="2">Stereo, for music</option>
            </select>
          </label>
          <label class="control">
            <span class="control-label">MP3 quality</span>
            <select class="input" value={String(p.bitrate)} onChange={(e) => s.change((q) => ({ ...q, bitrate: Number(e.currentTarget.value) }))}>
              {[64, 96, 128, 160, 192, 256, 320].map((b) => (
                <option key={b} value={b}>
                  {b} kbit/s
                </option>
              ))}
            </select>
            {p.target === 'acx' && p.bitrate < 192 && <span class="control-help tone-bad">ACX takes 192 or more.</span>}
          </label>
          <label class="control">
            <span class="control-label">Quiet before, s</span>
            <input
              class="input"
              type="number"
              min={0}
              max={10}
              step={0.1}
              value={p.head}
              onInput={(e) => s.change((q) => ({ ...q, head: Math.max(0, Math.min(10, Number(e.currentTarget.value) || 0)) }))}
            />
          </label>
          <label class="control">
            <span class="control-label">Quiet after, s</span>
            <input
              class="input"
              type="number"
              min={0}
              max={10}
              step={0.1}
              value={p.tail}
              onInput={(e) => s.change((q) => ({ ...q, tail: Math.max(0, Math.min(10, Number(e.currentTarget.value) || 0)) }))}
            />
          </label>
        </div>
      </section>

      <section>
        <h3>Files</h3>
        <div class="aps-wants">
          {box(
            'mp3',
            book ? 'An MP3 for every chapter' : guide ? 'An MP3 for every stop' : 'An MP3 for every episode',
            book ? 'What Audible, Findaway and most shops ask for, with tags, cover and a playlist' : 'With tags, cover and chapters',
          )}
          {book && box('sample', 'A sample for the shop', 'The first five minutes of chapter one')}
          {book &&
            box(
              'm4b',
              'One M4B audiobook',
              isDesktop
                ? ffmpeg === false
                  ? 'Needs FFmpeg, which is not installed on this computer'
                  : 'For Apple Books, BookPlayer and most players, with chapters and cover'
                : 'Needs the desktop app and FFmpeg',
              m4bOff,
            )}
          {book && box('one', 'One long MP3', 'With chapters inside, and a CUE sheet for players that need one')}
          {book && box('epub', 'EPUB that reads along', 'The text and the voice together; the paragraph being read is marked. Needs scripts')}
          {book && box('daisy', 'DAISY talking book', 'DAISY 2.02, for libraries that serve blind and print-disabled readers')}
          {book && box('w3c', 'W3C audiobook', 'The open web standard, as an .lpf file')}
          {box(
            'site',
            guide ? 'The guide as a web page' : 'A website',
            guide
              ? 'Visitors play the stops on their phones; it can be saved for use without a network'
              : book
                ? 'One page with a player and the chapters'
                : 'A page for the show and one for every episode, with a player, chapters and transcript',
          )}
          {guide && box('keypad', 'Number keys on the page', 'Type the number on the label to hear a stop')}
          {guide &&
            box(
              'labels',
              'Labels to print',
              p.address ? 'Each stop’s number and title, with a QR code that opens it' : 'With QR codes. Give the address of the finished folder in Details first',
              !p.address.trim(),
            )}
          {box('feed', 'The podcast feed', p.address.trim() ? `feed.xml, for ${p.address}` : 'feed.xml. Give the address of the finished folder in Details first', !p.address.trim())}
          {p.kind !== 'guide' && box('transcripts', 'Transcripts', 'VTT, SRT, JSON and text, for what has been written down in Edit')}
        </div>
        {book && (want.epub || want.daisy || want.w3c || want.site || want.feed || want.one) && (
          <label class="aps-check">
            <input type="checkbox" checked={want.small} onChange={(e) => set({ small: e.currentTarget.checked })} /> Smaller sound (64 kbit/s) in everything but the shop files
          </label>
        )}
        {!book && !isDesktop && items.some((i) => i.out) && (
          <label class="aps-check">
            <input type="checkbox" checked={want.changed} onChange={(e) => set({ changed: e.currentTarget.checked })} data-testid="aps-want-changed" /> Leave out sound that has not changed since the
            last time
          </label>
        )}
        {book && (want.epub || want.daisy) && guessed.length > 0 && (
          <p class="aps-warn">
            {guessed.length === 1 ? `“${guessed[0].title}” has` : `${guessed.length} chapters have`} no times for their paragraphs, so those are shared out by length. Write down what is said in Edit
            first, and they will be exact.
          </p>
        )}
        <div class="aps-row">
          <button type="button" class="button button-primary" disabled={!items.length || s.works.length > 0} onClick={make} data-testid="aps-make">
            <Icon name="save" size={14} /> Make the files…
          </button>
          <span class="aps-hint">
            {items.length} {items.length === 1 ? words[p.kind].one : words[p.kind].many.toLowerCase()}, {sayDuration(items.reduce((n, i) => n + lengthOf(i), 0))}
          </span>
        </div>
        {made && (
          <div class="aps-made" data-testid="aps-made">
            <p>
              <b>
                {made.files} files, {sayDuration(made.seconds)} of sound.
              </b>{' '}
              {made.same > 0 && `${made.same} ${made.same === 1 ? `${words[p.kind].one} had` : `${words[p.kind].many.toLowerCase()} had`} not changed. `}
              {made.token ? made.place : 'They are in one ZIP in your downloads folder.'}
            </p>
            {made.token && (
              <button type="button" class="button button-small" onClick={() => attempt(() => revealOut(made.token as string))}>
                Show them
              </button>
            )}
            <NextSteps />
          </div>
        )}
      </section>

      {open.length > 0 && (
        <section>
          <h3>Before you send it</h3>
          <Checks list={open} />
        </section>
      )}
      <Audiogram />
    </div>
  );
}

function NextSteps() {
  const { project: p } = useStudio();
  if (p.kind === 'audiobook')
    return (
      <p class="aps-hint">
        For Audible, upload the files in the MP3 folder one by one at acx.com, then the cover and the sample. {p.address ? 'Upload the whole folder to your web host for the page and the feed.' : ''}
      </p>
    );
  return (
    <p class="aps-hint">
      Upload everything in the folder to {p.address || 'your web host'}, keeping the names.{' '}
      {p.kind === 'podcast'
        ? 'The first time, give the address of feed.xml to Apple Podcasts Connect, Spotify for Creators and podcastindex.org/add. After that, uploading again is enough.'
        : 'Then put the address, or a QR code of it, at the entrance.'}
    </p>
  );
}

/* ------------------------------------------------------------------- short videos -- */

function Audiogram() {
  const s = useStudio();
  const p = s.project;
  const cover = useCover();
  const [shape, setShape] = useState<ShapeId>('square');
  const [from, setFrom] = useState(0);
  const [length, setLength] = useState(30);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<GramScene | null>(null);
  const [film, setFilm] = useState<{ token: string; name: string } | null>(null);
  const has = s.timeline.tracks.some((t) => t.clips.length);
  const range = s.selection.range;
  const end = duration(s.timeline) / RATE;

  const prepare = () =>
    attempt(async () => {
      const item = s.item;
      const { mix, peaks } = await s.layout(item);
      let art: GramScene['cover'] = null;
      if (cover.url) {
        const img = new Image();
        img.src = cover.url;
        await img.decode();
        art = { image: img, width: img.naturalWidth, height: img.naturalHeight };
      }
      await document.fonts?.load('800 40px "Barlow Semi Condensed"');
      const c = siteColours(p);
      const size = SHAPES.find((q) => q.id === shape) ?? SHAPES[0];
      const a = Math.min(mix.frames - RATE, frames(from));
      setScene({
        width: size.width,
        height: size.height,
        paper: c.paper,
        ink: c.ink,
        accent: c.accent,
        title: item.title,
        show: p.title,
        cover: art,
        peaks,
        from: a,
        to: Math.min(mix.frames, a + frames(length)),
        captions: captions(timelineWords(item.timeline, p.transcripts), 60),
      });
    });
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !scene) return;
    c.width = scene.width;
    c.height = scene.height;
    // A moment with words and sound in it, for the preview.
    let at = scene.from + (scene.to - scene.from) / 3;
    const said = scene.captions.find((q) => q.from > scene.from && q.to < scene.to);
    if (said) at = (said.from + said.to) / 2;
    else for (let k = scene.from; k < scene.to; k += RATE / 4) if (peakRange(scene.peaks, k, k + RATE / 4).max > 0.1) at = k;
    drawGram(ctx, scene, at);
  }, [scene]);
  // Another chapter or shape needs another picture.
  useEffect(() => {
    setScene(null);
    setFilm(null);
  }, [s.itemId, shape, from, length]);

  const save = () =>
    attempt(async () => {
      if (!scene) return;
      const parts: Uint8Array[] = [];
      await s.finish(s.item, { format: 'pcm16', bitrate: 0, part: { from: scene.from, to: scene.to }, what: 'Preparing the sound' }, (b) => void parts.push(b));
      const channels = p.channels;
      const bytes = parts.reduce((n, b) => n + b.length, 0);
      const wav = new Uint8Array(44 + bytes);
      wav.set(wavHeader({ rate: RATE, channels, bits: 16, frames: bytes / 2 / channels }));
      let at = 44;
      for (const b of parts) {
        wav.set(b, at);
        at += b.length;
      }
      const name = `${safeName(s.item.title)} clip`;
      const c = document.createElement('canvas');
      c.width = scene.width;
      c.height = scene.height;
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('This system web view cannot draw the video.');
      if (isDesktop) await toVideo(name, wav, c, ctx, scene);
      else await toRecording(name, wav, c, ctx, scene);
    });

  const toVideo = (name: string, wav: Uint8Array, c: HTMLCanvasElement, ctx: CanvasRenderingContext2D, g: GramScene) =>
    s.work('Drawing the video', async (report, onStop) => {
      const fps = 25;
      const count = Math.ceil(((g.to - g.from) / RATE) * fps);
      const id = await beginFrames();
      let stopped = false;
      onStop(() => {
        stopped = true;
        void cancelFrames(id);
      });
      try {
        for (let i = 0; i < count; i++) {
          if (stopped) return;
          drawGram(ctx, g, g.from + (i / fps) * RATE);
          const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
          if (!blob) throw new Error('A picture of the video could not be made.');
          await addFrame(id, i, new Uint8Array(await blob.arrayBuffer()));
          report((i / count) * 0.9);
        }
        await addSound(id, wav, 'audio/wav');
        const out = await encodeFrames(id, { fps, format: 'mp4', name });
        if (out.cancelled || !out.token) return;
        notify(`Saved ${out.name}.`);
        setFilm({ token: out.token, name: out.name ?? name });
      } finally {
        await endFrames(id).catch(() => {});
      }
    });
  /** In a browser the clip is played once and recorded. */
  const toRecording = (name: string, wav: Uint8Array, c: HTMLCanvasElement, ctx: CanvasRenderingContext2D, g: GramScene) =>
    s.work('Recording the video, as long as it plays', async (report, onStop) => {
      if (typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record video; the desktop app can.');
      const audio = new AudioContext();
      const buffer = await audio.decodeAudioData(wav.slice().buffer);
      const node = audio.createBufferSource();
      node.buffer = buffer;
      const out = audio.createMediaStreamDestination();
      node.connect(out);
      const type = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      const stream = new MediaStream([...c.captureStream(25).getVideoTracks(), ...out.stream.getAudioTracks()]);
      const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 6_000_000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => void chunks.push(e.data);
      const ended = new Promise<void>((r) => {
        rec.onstop = () => r();
      });
      let stopped = false;
      onStop(() => {
        stopped = true;
        node.stop();
      });
      rec.start(500);
      const begun = audio.currentTime + 0.05;
      node.start(begun);
      const long = (g.to - g.from) / RATE;
      await new Promise<void>((done) => {
        node.onended = () => done();
        const tick = () => {
          const t = audio.currentTime - begun;
          drawGram(ctx, g, g.from + Math.max(0, t) * RATE);
          report(Math.min(1, t / long));
          if (t < long && !stopped) requestAnimationFrame(tick);
        };
        tick();
      });
      rec.stop();
      await ended;
      await audio.close();
      if (stopped) return;
      const ext = (rec.mimeType || type).includes('mp4') ? 'mp4' : 'webm';
      await saveFile(`${name}.${ext}`, new Blob(chunks, { type: rec.mimeType || 'video/webm' }), rec.mimeType || 'video/webm');
    });

  return (
    <section>
      <h3>A short video of {s.item.title}</h3>
      <p class="aps-hint">For posts and stories: the cover, the moving sound, and the words if they have been written down.</p>
      <div class="aps-form">
        <label class="control">
          <span class="control-label">Shape</span>
          <select class="input" value={shape} onChange={(e) => setShape(e.currentTarget.value as ShapeId)}>
            {SHAPES.map((q) => (
              <option key={q.id} value={q.id}>
                {q.name}
              </option>
            ))}
          </select>
        </label>
        <label class="control">
          <span class="control-label">Starts at {clock(frames(from))}</span>
          <input type="range" min={0} max={Math.max(1, Math.floor(end))} step={0.5} value={from} onInput={(e) => setFrom(Number(e.currentTarget.value))} />
        </label>
        <label class="control">
          <span class="control-label">Runs for {length} s</span>
          <input type="range" min={5} max={120} step={1} value={length} onInput={(e) => setLength(Number(e.currentTarget.value))} />
        </label>
      </div>
      <div class="aps-row">
        {range && (
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              setFrom(Math.round((range.from / RATE) * 2) / 2);
              setLength(Math.max(5, Math.min(120, Math.round((range.to - range.from) / RATE))));
            }}
          >
            Take the marked stretch
          </button>
        )}
        <button type="button" class="button" disabled={!has || s.works.length > 0} onClick={prepare} data-testid="aps-gram">
          Show a picture of it
        </button>
        <button type="button" class="button button-primary" disabled={!scene || s.works.length > 0} onClick={save}>
          Save the video…
        </button>
        {film && (
          <button type="button" class="button button-quiet" onClick={() => attempt(() => revealResult(film.token))}>
            Show {film.name}
          </button>
        )}
      </div>
      {scene && <canvas ref={canvas} class={`aps-gram is-${shape}`} role="img" aria-label="A picture from the video" data-testid="aps-gram-view" />}
    </section>
  );
}
