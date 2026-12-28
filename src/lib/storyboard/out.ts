/** What goes out: shot lists, captions, cutting lists for other programs, a page that plays, and Storyboarder's files coming in. */
import { type Cue, writeSubtitles } from '../subtitles';
import { escapeHtml, escapeXml } from '../text';
import { type Board, newBoard, newLayer, newPanel, newScene, newShot, type Panel, panelLabel, type Scene, SHOT_SIZES, type Shot, sceneNumber, shotLabel, wideOf } from './model';
import { clock, laid, lengthOf } from './time';

/* ------------------------------------------------------------------------ shot list -- */

export interface ShotRow {
  readonly id: string;
  readonly scene: Scene;
  readonly shot: Shot;
  readonly label: string;
  readonly heading: string;
  readonly seconds: number;
  readonly what: string;
  readonly said: string;
  readonly heard: string;
  readonly from: number;
}
export function shotRows(b: Board): ShotRow[] {
  const list = laid(b);
  return b.scenes.flatMap((scene, sceneAt) =>
    scene.shots.map((shot, shotAt): ShotRow => {
      const own = list.filter((p) => p.shot.id === shot.id);
      const joined = (f: (p: Panel) => string) => shot.panels.map(f).filter(Boolean).join(' ');
      return {
        id: shot.id,
        scene,
        shot,
        label: shotLabel(b, { scene, sceneAt, shot, shotAt }),
        heading: scene.heading,
        seconds: shot.panels.reduce((n, p) => n + p.seconds, 0),
        what: joined((p) => p.action),
        said: joined((p) => (p.dialogue ? `${p.speaker ? `${p.speaker}: ` : ''}${p.dialogue}` : '')),
        heard: joined((p) => p.sound),
        from: own[0]?.from ?? 0,
      };
    }),
  );
}
export const sizeName = (id: string): string => SHOT_SIZES.find(([k]) => k === id)?.[1] ?? id;
export const COLUMNS = [
  'Shot',
  'Scene',
  'Size',
  'Angle',
  'Movement',
  'Lens',
  'Support',
  'Camera',
  'What happens',
  'Dialogue',
  'Sound',
  'People',
  'Props',
  'Light',
  'Day',
  'Minutes',
  'Seconds',
  'State',
  'Notes',
] as const;
export function tableOf(b: Board): (string | number)[][] {
  const state = { open: 'To film', done: 'Done', dropped: 'Dropped' };
  return shotRows(b).map((r) => [
    r.label,
    r.heading || sceneNumber(r.scene, b.scenes.indexOf(r.scene)),
    sizeName(r.shot.size),
    r.shot.angle,
    r.shot.move,
    r.shot.lens,
    r.shot.support,
    r.shot.camera,
    r.what,
    r.said,
    r.heard,
    r.shot.people,
    r.shot.props,
    r.shot.light,
    r.shot.day,
    r.shot.minutes || '',
    Math.round(r.seconds * 10) / 10,
    state[r.shot.state],
    r.shot.notes,
  ]);
}

/* ------------------------------------------------------------------------- captions -- */

/** What is said, as captions: long lines are parted by their words. */
export function captionsOf(b: Board, format: 'srt' | 'vtt' = 'srt'): string {
  const cues: Cue[] = [];
  for (const p of laid(b)) {
    const text = p.panel.dialogue
      .replace(/\([^)]*\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    const words = text.split(' ');
    const parts: string[] = [''];
    for (const w of words) {
      const now = parts[parts.length - 1];
      if (now && now.length + w.length + 1 > 84) parts.push(w);
      else parts[parts.length - 1] = now ? `${now} ${w}` : w;
    }
    let at = p.from;
    for (const t of parts) {
      const long = ((p.to - p.from) * t.length) / parts.reduce((n, x) => n + x.length, 0);
      cues.push({ start: Math.round(at * 1000), end: Math.round((at + long) * 1000), text: t });
      at += long;
    }
  }
  return writeSubtitles(cues, format);
}

/* ---------------------------------------------------------------------- cutting lists -- */

/** Name of the picture file of a panel. */
export const fileName = (b: Board, index: number): string => {
  const p = laid(b)[index];
  return `${String(index + 1).padStart(3, '0')}_${panelLabel(b, p).replace(/[^\w.-]+/g, '_')}.png`;
};
interface Frames {
  from: number;
  to: number;
  label: string;
  file: string;
  panel: Panel;
}
/** Panels in whole frames, without gaps. */
export function inFrames(b: Board): Frames[] {
  const at = (s: number) => Math.round(s * b.fps);
  return laid(b).map((p, i) => ({ from: at(p.from), to: Math.max(at(p.from) + 1, at(p.to)), label: panelLabel(b, p), file: fileName(b, i), panel: p.panel }));
}
const timecode = (frames: number, fps: number): string => {
  const f = Math.max(1, Math.round(fps));
  const s = Math.floor(frames / f);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60, frames % f].map((n) => String(n).padStart(2, '0')).join(':');
};
/** CMX 3600, which every cutting program reads. */
export function writeEdl(b: Board): string {
  const start = Math.round(b.fps) * 3600;
  const lines = inFrames(b).map((p, i) => {
    const long = p.to - p.from;
    const tc = (n: number) => timecode(n, b.fps);
    return `${String(i + 1).padStart(3, '0')}  AX       V     C        ${tc(0)} ${tc(long)} ${tc(start + p.from)} ${tc(start + p.to)}\n* FROM CLIP NAME: ${p.file}${p.panel.dialogue ? `\n* COMMENT: ${p.panel.dialogue.replace(/\s+/g, ' ').slice(0, 120)}` : ''}`;
  });
  return `TITLE: ${b.name.replace(/\s+/g, ' ')}\nFCM: NON-DROP FRAME\n\n${lines.join('\n')}\n`;
}
/** OpenTimelineIO, the open format for time lines. */
export function writeOtio(b: Board, sounds: readonly { file: string; name: string; from: number; seconds: number }[]): string {
  const time = (value: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate: b.fps, value });
  const range = (from: number, long: number) => ({ OTIO_SCHEMA: 'TimeRange.1', start_time: time(from), duration: time(long) });
  const clip = (name: string, url: string, long: number, metadata: Record<string, unknown>) => ({
    OTIO_SCHEMA: 'Clip.2',
    name,
    metadata,
    enabled: true,
    effects: [],
    markers: [],
    source_range: range(0, long),
    active_media_reference_key: 'DEFAULT_MEDIA',
    media_references: { DEFAULT_MEDIA: { OTIO_SCHEMA: 'ExternalReference.1', name, metadata: {}, available_range: range(0, long), available_image_bounds: null, target_url: url } },
  });
  const track = (kind: string, name: string, children: unknown[]) => ({ OTIO_SCHEMA: 'Track.1', name, kind, metadata: {}, enabled: true, effects: [], markers: [], source_range: null, children });
  // Sounds that overlap need tracks of their own.
  const rows: { end: number; children: unknown[] }[] = [];
  for (const s of [...sounds].sort((x, y) => x.from - y.from)) {
    const [from, long] = [Math.round(s.from * b.fps), Math.max(1, Math.round(s.seconds * b.fps))];
    let row = rows.find((r) => r.end <= from);
    if (!row) {
      row = { end: 0, children: [] };
      rows.push(row);
    }
    if (from > row.end) row.children.push({ OTIO_SCHEMA: 'Gap.1', name: '', metadata: {}, enabled: true, effects: [], markers: [], source_range: range(0, from - row.end) });
    row.children.push(clip(s.name, `sounds/${s.file}`, long, {}));
    row.end = from + long;
  }
  return JSON.stringify(
    {
      OTIO_SCHEMA: 'Timeline.1',
      name: b.name,
      metadata: {},
      global_start_time: null,
      tracks: {
        OTIO_SCHEMA: 'Stack.1',
        name: 'tracks',
        metadata: {},
        enabled: true,
        effects: [],
        markers: [],
        source_range: null,
        children: [
          track(
            'Video',
            'Panels',
            inFrames(b).map((p) => clip(p.label, `pictures/${p.file}`, p.to - p.from, { storyboard: { action: p.panel.action, dialogue: p.panel.dialogue, notes: p.panel.notes } })),
          ),
          ...rows.map((r, i) => track('Audio', `Sound ${i + 1}`, r.children)),
        ],
      },
    },
    null,
    1,
  );
}
/** Final Cut Pro 7's XML, which Premiere and Resolve take. */
export function writeXmeml(b: Board, width: number, height: number, sounds: readonly { file: string; name: string; from: number; seconds: number }[]): string {
  const base = Math.max(1, Math.round(b.fps));
  const rate = `<rate><timebase>${base}</timebase><ntsc>${Math.abs(b.fps - base) > 0.001 ? 'TRUE' : 'FALSE'}</ntsc></rate>`;
  const all = inFrames(b);
  const end = all.at(-1)?.to ?? 0;
  const url = (path: string) => `file://localhost/${path.split('/').map(encodeURIComponent).join('/')}`;
  const picture = all
    .map(
      (p, i) =>
        `<clipitem id="p${i + 1}"><name>${escapeXml(p.label)}</name><duration>${p.to - p.from}</duration>${rate}<start>${p.from}</start><end>${p.to}</end><in>0</in><out>${p.to - p.from}</out><stillframe>TRUE</stillframe><file id="f${i + 1}"><name>${escapeXml(p.file)}</name><pathurl>${escapeXml(url(`pictures/${p.file}`))}</pathurl>${rate}<duration>${p.to - p.from}</duration><media><video><samplecharacteristics><width>${width}</width><height>${height}</height></samplecharacteristics></video></media></file><comments><mastercomment1>${escapeXml(p.panel.action)}</mastercomment1><mastercomment2>${escapeXml(p.panel.dialogue)}</mastercomment2></comments></clipitem>`,
    )
    .join('\n');
  const sound = sounds
    .map((s, i) => {
      const [from, long] = [Math.round(s.from * b.fps), Math.max(1, Math.round(s.seconds * b.fps))];
      return `<track><clipitem id="s${i + 1}"><name>${escapeXml(s.name)}</name><duration>${long}</duration>${rate}<start>${from}</start><end>${from + long}</end><in>0</in><out>${long}</out><file id="a${i + 1}"><name>${escapeXml(s.file)}</name><pathurl>${escapeXml(url(`sounds/${s.file}`))}</pathurl>${rate}<duration>${long}</duration><media><audio><channelcount>1</channelcount></audio></media></file></clipitem></track>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="5"><sequence id="storyboard"><name>${escapeXml(b.name)}</name><duration>${end}</duration>${rate}
<media><video><format><samplecharacteristics>${rate}<width>${width}</width><height>${height}</height><pixelaspectratio>square</pixelaspectratio></samplecharacteristics></format><track>
${picture}
</track></video><audio>${sound}</audio></media>
<timecode>${rate}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode></sequence></xmeml>
`;
}

/* --------------------------------------------------------------------- a page that plays -- */

export interface PageSound {
  readonly src: string;
  readonly from: number;
  readonly gain: number;
}
/**
 * One page with all panels: it plays, it shows them on one sheet, and viewers can leave remarks when `ask` is set
 * (then it belongs on the Benchtop server, which takes them).
 */
export function playerPage(b: Board, pictures: readonly string[], sounds: readonly PageSound[], ask: boolean, logo = ''): string {
  const list = laid(b).map((p, i) => ({
    id: p.panel.id,
    n: panelLabel(b, p),
    h: p.shotAt === 0 && p.panelAt === 0 ? p.scene.heading : '',
    a: p.from,
    b: p.to,
    x: p.panel.action,
    w: p.panel.speaker,
    d: p.panel.dialogue,
    s: p.panel.sound,
    o: p.panel.notes,
    p: pictures[i],
  }));
  const data = JSON.stringify({ list, sounds, long: lengthOf(b), ask }).replace(/</g, '\\u003c');
  const ratio = `${b.aspect[0]} / ${b.aspect[1]}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(b.name)}</title>
<style>
:root { color-scheme: light dark; --back: #eef1ef; --card: #fff; --ink: #17211c; --soft: #5a665f; --line: #d3dad6; --own: #126a4a; }
@media (prefers-color-scheme: dark) { :root { --back: #14191b; --card: #1d2326; --ink: #e6ece8; --soft: #9aa7a0; --line: #343d40; --own: #4fc294; } }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.5 system-ui, "Noto Sans", sans-serif; background: var(--back); color: var(--ink); }
header { display: flex; flex-wrap: wrap; gap: 6px 16px; align-items: baseline; padding: 14px 20px; }
header img { height: 34px; align-self: center; }
h1 { font-size: 22px; margin: 0; }
header p { margin: 0; color: var(--soft); }
main { max-width: 1240px; margin: 0 auto; padding: 0 16px 40px; }
#stage { position: relative; background: #000; aspect-ratio: ${ratio}; max-height: 72vh; margin: 0 auto; max-width: 100%; }
#stage img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
#bar { display: flex; gap: 10px; align-items: center; padding: 10px 0; }
button { font: inherit; padding: 8px 16px; border: 1px solid var(--line); border-radius: 8px; background: var(--card); color: var(--ink); cursor: pointer; }
button.main { background: var(--own); border-color: var(--own); color: var(--card); }
button:focus-visible, input:focus-visible, textarea:focus-visible, a:focus-visible { outline: 3px solid var(--own); outline-offset: 2px; }
#bar input { flex: 1; accent-color: var(--own); }
#words { min-height: 4.5em; }
#words p { margin: 0 0 4px; }
.who { font-weight: 600; }
.soft { color: var(--soft); }
#all { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; list-style: none; padding: 0; margin: 24px 0 0; }
#all li { background: var(--card); border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
#all li.now { outline: 3px solid var(--own); }
#all button { all: unset; display: block; width: 100%; cursor: pointer; }
#all button:focus-visible { outline: 3px solid var(--own); outline-offset: -3px; }
#all img { display: block; width: 100%; aspect-ratio: ${ratio}; object-fit: contain; background: #fff; border-bottom: 1px solid var(--line); }
#all div { padding: 8px 12px 12px; font-size: 14px; }
#all p { margin: 2px 0; }
h2 { font-size: 15px; margin: 0; }
form { display: grid; gap: 8px; max-width: 640px; margin: 14px 0; padding: 14px; background: var(--card); border: 1px solid var(--line); border-radius: 10px; }
form input, form textarea { font: inherit; width: 100%; padding: 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--back); color: var(--ink); }
@media print { #stage, #bar, #words, form { display: none; } #all { grid-template-columns: repeat(3, 1fr); } #all li { break-inside: avoid; } }
</style>
</head>
<body>
<header>${logo ? `<img src="${logo}" alt="">` : ''}<h1>${escapeHtml(b.name)}</h1><p>${escapeHtml([b.author, b.version ? `Version ${b.version}` : '', clock(lengthOf(b)).replace(/\.\d$/, '')].filter(Boolean).join(', '))}</p></header>
<main>
<div id="stage"><img id="now" alt=""></div>
<div id="bar"><button id="play" class="main" type="button">Play</button><input id="at" type="range" min="0" step="0.01" value="0" aria-label="Place in the film"><span id="time" class="soft"></span></div>
<div id="words" aria-live="polite"></div>
${ask ? '<form id="say"><label>Your remark on <b id="on"></b><textarea name="text" rows="3" required></textarea></label><label>Your name<input name="who" autocomplete="name"></label><div><button class="main">Send</button> <span id="said" role="status"></span></div></form>' : ''}
<ol id="all"></ol>
</main>
<script>
(function () {
  var D = ${data};
  var by = function (id) { return document.getElementById(id); };
  var at = 0, on = -1, playing = false, last = 0, all = by('all'), sounds = D.sounds.map(function (s) { var a = new Audio(s.src); a.preload = 'auto'; a.volume = Math.min(1, Math.pow(10, s.gain / 20)); return { a: a, from: s.from }; });
  var line = function (into, name, text) { if (!text) return; var p = document.createElement('p'); if (name) { var b = document.createElement('span'); b.className = 'who'; b.textContent = name + ': '; p.append(b); } p.append(text); into.append(p); };
  D.list.forEach(function (p, i) {
    var li = document.createElement('li'), b = document.createElement('button'), img = document.createElement('img'), d = document.createElement('div'), h = document.createElement('h2');
    b.type = 'button'; img.src = p.p; img.alt = p.x || ('Panel ' + p.n); img.loading = 'lazy'; h.textContent = p.n + (p.h ? '  ' + p.h : '');
    b.append(img); b.onclick = function () { go(p.a); scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
    d.append(h); line(d, '', p.x); line(d, p.w || (p.d ? 'Voice' : ''), p.d); line(d, p.s ? 'Sound' : '', p.s);
    li.append(b, d); all.append(li);
  });
  var clock = function (s) { s = Math.floor(s); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); };
  var show = function () {
    var i = D.list.findIndex(function (p) { return at < p.b; }); if (i < 0) i = D.list.length - 1;
    if (i !== on) {
      on = i; var p = D.list[i], w = by('words'); by('now').src = p.p; by('now').alt = p.x || ('Panel ' + p.n); w.textContent = '';
      line(w, p.n, p.x || p.h || ' '); line(w, p.w || (p.d ? 'Voice' : ''), p.d); line(w, p.s ? 'Sound' : '', p.s);
      [].forEach.call(all.children, function (li, k) { li.classList.toggle('now', k === i); });
      if (by('on')) by('on').textContent = p.n;
    }
    by('at').value = at; by('time').textContent = clock(at) + ' / ' + clock(D.long);
  };
  var hush = function () { sounds.forEach(function (s) { s.a.pause(); }); };
  var sound = function () { sounds.forEach(function (s) { var t = at - s.from; if (t >= 0 && (!s.a.duration || t < s.a.duration)) { if (s.a.paused) { s.a.currentTime = t; s.a.play().catch(function () {}); } } else if (!s.a.paused) s.a.pause(); }); };
  var go = function (t) { at = Math.max(0, Math.min(D.long, t)); hush(); show(); };
  var step = function (now) { if (!playing) return; at += (now - last) / 1000; last = now; if (at >= D.long) { at = D.long; stop(); } else sound(); show(); if (playing) requestAnimationFrame(step); };
  var stop = function () { playing = false; hush(); by('play').textContent = 'Play'; };
  var play = function () { if (playing) return stop(); if (at >= D.long - 0.01) at = 0; playing = true; last = performance.now(); by('play').textContent = 'Stop'; requestAnimationFrame(step); };
  by('play').onclick = play; by('at').max = D.long; by('at').oninput = function () { go(+this.value); };
  addEventListener('keydown', function (e) { if (/INPUT|TEXTAREA|BUTTON/.test(e.target.tagName)) return; if (e.key === ' ') { e.preventDefault(); play(); } if (e.key === 'ArrowRight') go(D.list[Math.min(on + 1, D.list.length - 1)].a); if (e.key === 'ArrowLeft') go(D.list[Math.max(on - 1, 0)].a); });
  if (D.ask) by('say').onsubmit = function (e) {
    e.preventDefault(); var f = e.target, p = D.list[on], said = by('said'), token = Date.now().toString(36) + Math.random().toString(36).slice(2); said.textContent = 'Sending…';
    fetch(location.pathname.replace(/\\/?(index\\.html)?$/, '/') + 'send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token, data: { panel: p.id, label: p.n, text: f.text.value, who: f.who.value } }) })
      .then(function (r) { if (!r.ok) throw 0; said.textContent = 'Sent. Thank you.'; f.text.value = ''; })
      .catch(function () { said.textContent = 'It could not be sent. Please try again.'; });
  };
  go(0);
})();
</script>
</body>
</html>
`;
}

/* ------------------------------------------------------------------- Storyboarder's files -- */

interface Theirs {
  readonly fps?: number;
  readonly aspectRatio?: number;
  readonly defaultBoardTiming?: number;
  readonly boards?: readonly {
    readonly url?: string;
    readonly uid?: string;
    readonly newShot?: boolean;
    readonly duration?: number;
    readonly dialogue?: string;
    readonly action?: string;
    readonly notes?: string;
    readonly layers?: Readonly<Record<string, { readonly url?: string; readonly opacity?: number }>>;
    readonly audio?: { readonly filename?: string };
  }[];
}
/** Reads a .storyboarder file; its pictures lie beside it in a folder called images.  `keep` gives a name to a file that is there. */
export function readStoryboarder(text: string, name: string, keep: (path: string) => string | null): { board: Board; missing: number } {
  let o: Theirs;
  try {
    o = JSON.parse(text) as Theirs;
  } catch {
    throw new Error('This Storyboarder file cannot be read.');
  }
  const boards = o.boards;
  if (!boards || !Array.isArray(boards)) throw new Error('This is not a Storyboarder file.');
  const aspect: [number, number] = [Math.min(10, Math.max(0.1, Number(o.aspectRatio) || 16 / 9)), 1];
  const wide = wideOf({ aspect });
  let missing = 0;
  const shots: Panel[][] = [];
  for (const [i, x] of (boards as NonNullable<Theirs['boards']>).entries()) {
    const layers = Object.entries(x.layers ?? {})
      .filter(([, l]) => l?.url)
      // Theirs lie in this order, the first at the bottom.
      .sort(([a], [z]) => ['reference', 'fill', 'tone', 'pencil', 'ink', 'notes'].indexOf(a) - ['reference', 'fill', 'tone', 'pencil', 'ink', 'notes'].indexOf(z))
      .flatMap(([kind, l]) => {
        const file = keep(`images/${l.url}`);
        if (!file) {
          missing++;
          return [];
        }
        return [newLayer({ name: kind[0].toUpperCase() + kind.slice(1), kind: 'picture', file, opacity: typeof l.opacity === 'number' ? l.opacity : 1, x: wide / 2, y: 500, w: wide, h: 1000 })];
      });
    if (!layers.length && x.url) {
      const file = keep(`images/${x.url}`) ?? keep(`images/${x.url.replace(/\.png$/, '-posterframe.jpg')}`);
      if (file) layers.push(newLayer({ name: 'Picture', kind: 'picture', file, x: wide / 2, y: 500, w: wide, h: 1000 }));
    }
    const sound = x.audio?.filename ? keep(`images/${x.audio.filename}`) : null;
    const panel = newPanel(wide, {
      layers: [...layers, newLayer()],
      seconds: Math.max(0.1, (Number(x.duration) || Number(o.defaultBoardTiming) || 2000) / 1000),
      action: x.action ?? '',
      dialogue: x.dialogue ?? '',
      notes: x.notes ?? '',
      sounds: sound ? [{ id: `v${i}`, file: sound, name: x.audio?.filename ?? 'Voice', kind: 'voice', at: 0, gain: 0, seconds: 0 }] : [],
    });
    if (!shots.length || x.newShot) shots.push([panel]);
    else shots[shots.length - 1].push(panel);
  }
  if (!shots.length) throw new Error('There are no panels in this Storyboarder file.');
  return { board: newBoard(name, { aspect, fps: Number(o.fps) || 24, scenes: [newScene(shots.map((p) => newShot(p)))] }), missing };
}
