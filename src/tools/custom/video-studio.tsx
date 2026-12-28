/** Video Studio: films, pictures, titles and sounds on many tracks, put together frame by frame on this computer. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useHandoff } from '../../app/handoff';
import { writePng } from '../../lib/image-studio/files';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import type { Key } from '../../lib/video-studio/keys';
import { addCut, clock, cutOut, endOf, findClip, lengthOf, type Media, newClip, newId, newTrack, secondsAt } from '../../lib/video-studio/model';
import { matrixOf, placeAt } from '../../lib/video-studio/scene';
import { fromTemplate, TEMPLATES } from '../../lib/video-studio/templates';
import { saveFile } from '../../platform';
import type { PickedFile } from '../../platform/ai';
import { followSpot, stopFilm } from '../../platform/film';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { clamp } from './_shared';
import { isTyping, keyOf, type Menu, MenuBar, OwnWindow, Splitter, Tabs } from './_studio';
import { ExportDialog, KeysDialog, NewDialog, ProjectsDialog, WorkDialog } from './_vd-dialogs';
import { Inspector } from './_vd-inspector';
import { CaptionsPanel, chooseFiles, FilesPanel, MarksPanel, TitlesPanel, TransitionsPanel } from './_vd-side';
import { Desk, type Tool } from './_vd-state';
import { HEAD, Timeline } from './_vd-timeline';
import { type Aim, seat, Viewer } from './_vd-viewer';

type Window = 'new' | 'projects' | 'export' | 'keys' | { kind: 'cuts' | 'steady' | 'smooth'; media: Media } | null;
type Side = 'files' | 'titles' | 'cuts' | 'captions' | 'marks';
const TOOLS: readonly { id: Tool; name: string; key: string; what: string; d: string }[] = [
  { id: 'select', name: 'Choose', key: 'V', what: 'Choose, move, trim', d: 'M5 3l10 8-5 .6 3 5-2 1-2.6-5L5 16z' },
  { id: 'blade', name: 'Blade', key: 'B', what: 'Cuts where you click', d: 'M10 2v16M6 5l8 3M6 12l8 3' },
  { id: 'slip', name: 'Slip', key: 'Y', what: 'Another part of the film in the same clip', d: 'M3 6h14v8H3zM7 10h6M9 8l-2 2 2 2M11 8l2 2-2 2' },
  { id: 'slide', name: 'Slide', key: 'U', what: 'The clip moves, its neighbours give way', d: 'M7 6h6v8H7zM5 10H1m2-2l-2 2 2 2M15 10h4m-2-2l2 2-2 2' },
];

function VideoStudio() {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [, again] = useState(0);
  const [win, setWin] = useState<Window>(null);
  const [side, setSide] = useState<Side>('files');
  const [aim, setAim] = useState<Aim>('move');
  const [line, setLine] = useState('');
  const [low, setLow] = useState(() => Math.round(clamp(innerHeight * 0.34, 200, 330)));
  const [left, setLeft] = useState(280);
  const [right, setRight] = useState(330);
  const root = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const colour = useRef<(c: string) => void>(() => {});
  const waiting = useRef<(PickedFile | File)[]>([]);
  const tabbed = useRef(false);

  const use = (d: Desk) => {
    void saveDocument('video-studio:last', d.project.id);
    const hook = globalThis as { __benchtopVideo?: Desk };
    if ('__benchtopVideo' in globalThis) hook.__benchtopVideo = d;
    setDesk(d);
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      const last = await loadDocument<string>('video-studio:last');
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
    // A font that has arrived changes how titles look.
    const fonts = () => desk.shelf.renew();
    document.fonts?.addEventListener?.('loadingdone', fonts);
    return () => {
      off();
      document.fonts?.removeEventListener?.('loadingdone', fonts);
      void desk.close();
    };
  }, [desk]);

  const bring = async (files: readonly (PickedFile | File)[], at?: number, track?: string) => {
    if (!desk) {
      waiting.current.push(...files);
      return;
    }
    const empty = !desk.project.tracks.some((t) => t.clips.length);
    const made = await desk.bringIn(files);
    if (!made.length) return;
    setSide('files');
    if (at !== undefined) desk.lay(made, 'over', at, track);
    else if (empty) desk.lay(made, 'append');
    if (empty) all();
  };
  useHandoff((h) => void attempt(() => bring([...(h.picked ?? []), ...(h.files ?? [])])));
  useEffect(() => {
    if (desk && waiting.current.length) void attempt(() => bring(waiting.current.splice(0)));
  }, [desk]);
  const openFiles = () => attempt(async () => bring(await chooseFiles()));

  /* ---------------------------------------------------------------------- acts -- */

  const width = () => (lanes.current?.clientWidth ?? 900) - HEAD;
  const zoom = (k: number) => {
    if (!desk) return;
    const x = clamp(desk.x(desk.frame), 0, width());
    const at = desk.left + (x / desk.zoom) * desk.fps;
    desk.zoom = clamp(desk.zoom * k, 0.05, desk.fps * 60);
    desk.left = Math.max(0, at - (x / desk.zoom) * desk.fps);
    desk.tell();
  };
  function all() {
    if (!desk) return;
    const long = Math.max(desk.fps * 4, lengthOf(desk.project));
    desk.zoom = clamp(((width() - 40) * desk.fps) / long, 0.05, desk.fps * 60);
    desk.left = 0;
    desk.tell();
  }
  const edges = (): number[] => {
    const p = desk?.project;
    if (!p) return [];
    return [...new Set([0, ...p.tracks.filter((t) => t.kind === 'picture' || t.id === desk?.track).flatMap((t) => t.clips.flatMap((c) => [c.at, endOf(c)]))])].sort((a, b) => a - b);
  };
  const toEdge = (by: number) => {
    if (!desk) return;
    const list = edges();
    const next = by > 0 ? list.find((f) => f > desk.frame) : [...list].reverse().find((f) => f < desk.frame);
    if (next !== undefined) desk.goTo(next);
  };
  /** Cuts away the part of the clip under the line that lies before or behind it. */
  const topTail = (how: 'before' | 'after') => {
    if (!desk) return;
    const t = desk.project.tracks.find((x) => x.id === desk.track);
    const at = desk.frame;
    const c = t?.clips.find((x) => x.at < at && endOf(x) > at);
    if (!c) return;
    const [a, b] = how === 'before' ? [c.at, at] : [at, endOf(c)];
    desk.edit(how === 'before' ? 'Cut away before' : 'Cut away behind', (p) => cutOut(p, a, b));
    desk.goTo(a);
  };
  const title = () => {
    if (!desk) return;
    desk.add(fromTemplate(TEMPLATES[0], desk.frame, desk.fps));
    setSide('titles');
  };
  const dissolve = () => {
    if (!desk) return;
    const t = desk.project.tracks.find((x) => x.id === desk.track && x.kind === 'picture') ?? desk.project.tracks.find((x) => x.kind === 'picture' && x.clips.length > 1);
    const ends = (t?.clips ?? []).filter((c) => t?.clips.some((x) => x.at === endOf(c))).sort((a, b) => Math.abs(endOf(a) - desk.frame) - Math.abs(endOf(b) - desk.frame));
    if (!ends[0]) {
      notify('There is no place where two clips meet on this track.');
      return;
    }
    desk.edit('Dissolve', (p) => addCut(p, ends[0].id, 'end', 'dissolve', Math.round(desk.fps * 0.8)));
  };
  const together = () => {
    if (!desk?.chosen.size) return;
    const held = [...desk.chosen].every((id) => findClip(desk.project, id)?.clip.group);
    const group = held ? '' : `g-${newId()}`;
    desk.each(held ? 'Let go of each other' : 'Hold together', (c) => ({ ...c, group }));
  };
  const range = (which: 'from' | 'to') => {
    if (!desk) return;
    const at = desk.frame;
    const r = desk.range;
    const end = Math.max(at + 1, lengthOf(desk.project));
    desk.range = which === 'from' ? { from: at, to: r && r.to > at ? r.to : end } : { from: r && r.from < at ? r.from : 0, to: Math.max(1, at) };
    desk.tell();
  };
  const still = () =>
    attempt(async () => {
      if (!desk) return;
      const { width: w, height: h, name } = desk.project;
      const scene = desk.sceneAt(desk.frame, w, h);
      await desk.shelf.ready();
      const data = await desk.stage.frame(scene, desk.frame);
      const s = await saveFile(`${name} ${clock(desk.project, desk.frame).replace(/[:.]/g, '-')}.png`, new Blob([(await writePng(w, h, data)) as BlobPart], { type: 'image/png' }), 'image/png');
      if (s.saved) notify(`Saved to ${s.location}`);
    });
  const freeze = () => {
    if (!desk) return;
    const c = desk.current;
    if (c?.kind !== 'film' || c.still || desk.frame < c.at || desk.frame >= endOf(c)) {
      notify('Choose a film clip and put the line on the frame that shall stand still.');
      return;
    }
    const at = desk.frame;
    const own = newClip('film', {
      media: c.media,
      name: `${c.name}, still`,
      still: true,
      from: secondsAt(desk.project, c, at),
      length: Math.round(desk.fps * 2),
      at,
      look: c.look,
      fit: c.fit,
      grade: c.grade,
      fx: c.fx,
      mute: true,
    });
    const track = findClip(desk.project, c.id)?.track.id ?? '';
    void import('../../lib/video-studio/model').then(({ insert }) => {
      desk.edit('Freeze', (p) => insert(p, at, own.length, [{ track, clip: own }]));
      desk.chosen = new Set([own.id]);
      desk.tell();
    });
  };
  /** The chosen clip, or its mask, goes where a spot of the film goes. */
  const follow = (r: { x: number; y: number; w: number; h: number }) =>
    attempt(async () => {
      const c = desk?.current;
      if (!desk || !c) return;
      const p = desk.project;
      const at = desk.frame;
      const film =
        [...p.tracks]
          .filter((t) => t.kind === 'picture' && !t.off)
          .flatMap((t) => t.clips)
          .find((x) => x.id !== c.id && x.kind === 'film' && !x.still && at >= x.at && at < endOf(x)) ?? (c.kind === 'film' && c.mask ? c : null);
      if (!film) throw new Error('There is no film under this clip to follow.');
      const [W, H] = [p.width, p.height];
      const { size } = seat(desk, film, W, H);
      const on = (f: number) => matrixOf(placeAt(p, film, f - film.at, W, H, size), film.flipX, film.flipY);
      const inv = (m: ReturnType<typeof on>, x: number, y: number) => {
        const d = m[0] * m[3] - m[1] * m[2] || 1e-9;
        return [(m[3] * (x - m[4]) - m[2] * (y - m[5])) / d, (m[0] * (y - m[5]) - m[1] * (x - m[4])) / d];
      };
      const m0 = on(at);
      const middle = [(r.x + r.w / 2) * W, (r.y + r.h / 2) * H];
      const [u, v] = inv(m0, middle[0], middle[1]);
      const count = Math.min(endOf(film), endOf(c)) - at;
      const job = `follow-${newId()}`;
      const got = await desk.work('Following', (report, onStop) => {
        onStop(() => void stopFilm(job));
        return followSpot(
          job,
          film.media,
          { at: secondsAt(p, film, at), step: ((film.reverse ? -1 : 1) * film.speed) / desk.fps, count, x: u, y: v, w: (r.w * W) / Math.hypot(m0[0], m0[1]), h: (r.h * H) / Math.hypot(m0[2], m0[3]) },
          report,
        );
      });
      const path = got.map(([x, y], i) => {
        const m = on(at + i);
        return [(m[0] * x + m[2] * y + m[4] - middle[0]) / W, (m[1] * x + m[3] * y + m[5] - middle[1]) / H] as const;
      });
      const keys = (which: 0 | 1, base: number): Key[] =>
        thin(
          path.map((q, i) => ({ at: at - c.at + i, v: base + q[which] })),
          0.0012,
        ).map((k) => ({ ...k, ease: 'line' as const }));
      const k = at - c.at;
      const { valueAt } = await import('../../lib/video-studio/keys');
      const inMask = c.mask && (c.kind === 'adjust' || film.id === c.id);
      desk.set(c.id, 'Follow', (x) => {
        if (inMask && x.mask) {
          // The mask is told in parts of its own picture.
          const own = x.kind === 'adjust' ? [W, H] : [Math.hypot(m0[0], m0[1]), Math.hypot(m0[2], m0[3])];
          const scale = [W / own[0], H / own[1]];
          const part = (which: 0 | 1) =>
            thin(
              path.map((q, i) => ({ at: k + i, v: valueAt(which ? (x.mask?.y ?? 0) : (x.mask?.x ?? 0), k) + q[which] * scale[which] })),
              0.0012,
            ).map((z) => ({ ...z, ease: 'line' as const }));
          return { ...x, mask: { ...x.mask, x: part(0), y: part(1) } };
        }
        return { ...x, look: { ...x.look, x: keys(0, valueAt(x.look.x, k)), y: keys(1, valueAt(x.look.y, k)) } };
      });
      notify(got.length < count ? `Followed for ${clock(p, got.length)}; then the spot was lost.` : 'It follows the spot now. The keys can be changed as any others.');
    });

  /* ---------------------------------------------------------------------- keys -- */

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (!desk || win || e.defaultPrevented || isTyping(e)) return;
    if (root.current && !root.current.isConnected) return;
    const el = e.target instanceof Element ? e.target.closest('button, a, summary, input, [role="slider"], [role="separator"]') : null;
    if (el && tabbed.current && (e.key === ' ' || e.key === 'Enter')) return;
    if (el?.matches('input, [role="separator"], [role="slider"]') && e.key.startsWith('Arrow')) return;
    const second = Math.round(desk.fps);
    const run: Record<string, () => unknown> = {
      ' ': () => attempt(() => desk.toggle()),
      ArrowLeft: () => desk.goTo(desk.frame - 1),
      ArrowRight: () => desk.goTo(desk.frame + 1),
      'Shift+ArrowLeft': () => desk.goTo(desk.frame - second),
      'Shift+ArrowRight': () => desk.goTo(desk.frame + second),
      ArrowUp: () => toEdge(-1),
      ArrowDown: () => toEdge(1),
      Home: () => desk.goTo(0),
      End: () => desk.goTo(lengthOf(desk.project)),
      S: () => desk.split(),
      Delete: () => desk.remove(),
      Backspace: () => desk.remove(),
      'Shift+Delete': () => desk.remove(true),
      'Shift+Backspace': () => desk.remove(true),
      Q: () => topTail('before'),
      W: () => topTail('after'),
      I: () => range('from'),
      O: () => range('to'),
      X: () => {
        desk.range = null;
        desk.tell();
      },
      T: title,
      K: dissolve,
      M: () => desk.mark(),
      G: together,
      R: () => {
        desk.ripple = !desk.ripple;
        desk.tell();
      },
      N: () => {
        desk.snap = !desk.snap;
        desk.tell();
      },
      F: all,
      '+': () => zoom(1.5),
      '=': () => zoom(1.5),
      '-': () => zoom(1 / 1.5),
      'Ctrl+=': () => zoom(1.5),
      'Ctrl++': () => zoom(1.5),
      'Ctrl+-': () => zoom(1 / 1.5),
      'Ctrl+A': () => {
        desk.chosen = new Set(desk.project.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.map((c) => c.id)));
        desk.tell();
      },
      'Ctrl+X': () => desk.copy() && desk.remove(),
      'Ctrl+C': () => desk.copy(),
      'Ctrl+V': () => desk.paste(),
      'Ctrl+Shift+V': () => desk.paste(true),
      'Ctrl+D': () => {
        if (!desk.copy()) return;
        const end = Math.max(...[...desk.chosen].map((id) => endOf(findClip(desk.project, id)?.clip ?? newClip('colour'))));
        desk.goTo(end);
        desk.paste(true);
      },
      'Ctrl+Z': () => desk.undo(),
      'Ctrl+Shift+Z': () => desk.redo(),
      'Ctrl+Y': () => desk.redo(),
      'Ctrl+O': openFiles,
      'Ctrl+N': () => setWin('new'),
      'Ctrl+S': () => desk.keep().then(() => notify('Kept. Everything is kept by itself as well.')),
      'Ctrl+Shift+E': () => setWin('export'),
      Escape: () => {
        setAim('move');
        desk.chosen = new Set();
        desk.cut = '';
        desk.tell();
      },
      F1: () => setWin('keys'),
    };
    const tool = TOOLS.find((t) => t.key === keyOf(e));
    if (tool) {
      e.preventDefault();
      desk.tool = tool.id;
      desk.tell();
      return;
    }
    const f = run[keyOf(e)];
    if (!f) return;
    e.preventDefault();
    f();
  };
  useEffect(() => {
    const d = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbed.current = true;
      keys.current(e);
    };
    const mouse = () => {
      tabbed.current = false;
    };
    addEventListener('keydown', d);
    addEventListener('pointerdown', mouse, true);
    return () => {
      removeEventListener('keydown', d);
      removeEventListener('pointerdown', mouse, true);
    };
  }, []);

  if (!desk)
    return (
      <div class="tool tool-frame vd-studio">
        <p class="tone-muted as-loading">Opening…</p>
      </div>
    );

  const p = desk.project;
  const has = p.tracks.some((t) => t.clips.length);
  const c = desk.current;
  const some = desk.chosen.size > 0;
  const MENUS: Menu[] = [
    {
      label: 'File',
      items: [
        { label: 'New film…', keys: 'Ctrl+N', run: () => setWin('new') },
        { label: 'Projects…', run: () => setWin('projects') },
        null,
        { label: 'Open films, pictures, sounds…', keys: 'Ctrl+O', run: openFiles },
        null,
        { label: 'Export…', keys: 'Ctrl+Shift+E', off: !has, run: () => setWin('export') },
        { label: 'Save this frame as a picture…', off: !has, run: still },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: `Undo${desk.undoName ? ` ${desk.undoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Z', off: !desk.undoName, run: () => desk.undo() },
        { label: `Redo${desk.redoName ? ` ${desk.redoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Shift+Z', off: !desk.redoName, run: () => desk.redo() },
        null,
        { label: 'Cut', keys: 'Ctrl+X', off: !some, run: () => desk.copy() && desk.remove() },
        { label: 'Copy', keys: 'Ctrl+C', off: !some, run: () => desk.copy() },
        { label: 'Paste', keys: 'Ctrl+V', off: !desk.clipboard, run: () => desk.paste() },
        { label: 'Paste and move what follows', keys: 'Ctrl+Shift+V', off: !desk.clipboard, run: () => desk.paste(true) },
        { label: 'Delete', keys: 'Delete', off: !some && !desk.range && !desk.cut, run: () => desk.remove() },
        { label: 'Delete and close the gap', keys: 'Shift+Delete', off: !some, run: () => desk.remove(true) },
        null,
        { label: 'Split', keys: 'S', off: !has, run: () => desk.split() },
        { label: 'Cut away before the line', keys: 'Q', off: !has, run: () => topTail('before') },
        { label: 'Cut away behind the line', keys: 'W', off: !has, run: () => topTail('after') },
        null,
        {
          label: 'What follows moves along',
          keys: 'R',
          on: desk.ripple,
          run: () => {
            desk.ripple = !desk.ripple;
            desk.tell();
          },
        },
        {
          label: 'Snap',
          keys: 'N',
          on: desk.snap,
          run: () => {
            desk.snap = !desk.snap;
            desk.tell();
          },
        },
      ],
    },
    {
      label: 'Clip',
      items: [
        { label: 'New title', keys: 'T', run: title },
        { label: 'New colour', run: () => desk.add(newClip('colour', { at: desk.frame, length: Math.round(desk.fps * 4) })) },
        { label: 'New adjustment', run: () => desk.add(newClip('adjust', { at: desk.frame, length: Math.round(desk.fps * 5) })) },
        null,
        { label: 'Dissolve at the nearest cut', keys: 'K', off: !has, run: dissolve },
        { label: 'Freeze this frame', off: c?.kind !== 'film', run: freeze },
        { label: 'Take its sound off', off: c?.kind !== 'film', run: () => desk.detach() },
        { label: some && [...desk.chosen].every((id) => findClip(p, id)?.clip.group) ? 'Let go of each other' : 'Hold together', keys: 'G', off: !some, run: together },
        { label: 'On or off', off: !some, run: () => desk.each('Clip on or off', (x) => ({ ...x, off: !x.off })) },
        null,
        {
          label: 'Give it the look of the copied clip',
          off: !some || !desk.clipboard,
          run: () => {
            const from = desk.clipboard?.clips[0]?.clip;
            if (from)
              desk.each('Look of another clip', (x) => ({
                ...x,
                look: from.look,
                fit: from.fit,
                grade: from.grade,
                fx: from.fx.map((f) => ({ ...f, id: newId() })),
                mask: from.mask,
                blend: from.blend,
                border: from.border,
                shadow: from.shadow,
                behind: from.behind,
                enter: from.enter,
                leave: from.leave,
              }));
          },
        },
      ],
    },
    {
      label: 'Track',
      items: [
        {
          label: 'New track for pictures',
          run: () => desk.edit('New track', (q) => ({ ...q, tracks: [newTrack('picture', `Pictures ${q.tracks.filter((t) => t.kind === 'picture').length + 1}`), ...q.tracks] })),
        },
        {
          label: 'New track for sounds',
          run: () => desk.edit('New track', (q) => ({ ...q, tracks: [...q.tracks, newTrack('sound', `Sound ${q.tracks.filter((t) => t.kind === 'sound').length + 1}`)] })),
        },
        null,
        ...(
          [
            ['Up', -1],
            ['Down', 1],
          ] as const
        ).map(([label, by]) => ({
          label,
          run: () =>
            desk.edit('Move track', (q) => {
              const i = q.tracks.findIndex((t) => t.id === desk.track);
              const to = i + by;
              // Pictures stay above the sounds.
              if (i < 0 || q.tracks[to]?.kind !== q.tracks[i].kind) return q;
              const list = [...q.tracks];
              list.splice(to, 0, ...list.splice(i, 1));
              return { ...q, tracks: list };
            }),
        })),
        { label: 'Delete', off: p.tracks.length < 2, run: () => desk.edit('Delete track', (q) => ({ ...q, tracks: q.tracks.filter((t) => t.id !== desk.track) })) },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Nearer', keys: '+', run: () => zoom(1.5) },
        { label: 'Farther', keys: '-', run: () => zoom(1 / 1.5) },
        { label: 'The whole film', keys: 'F', run: all },
        null,
        { label: 'In: begin here', keys: 'I', run: () => range('from') },
        { label: 'Out: end here', keys: 'O', run: () => range('to') },
        {
          label: 'Neither',
          keys: 'X',
          off: !desk.range,
          run: () => {
            desk.range = null;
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
      class="tool tool-frame vd-studio"
      ref={root}
      onDragOver={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void attempt(() => bring(files));
      }}
    >
      <header class="is-top">
        <MenuBar label="Video Studio" menus={MENUS} />
        <input
          class="as-title"
          aria-label="Name of the film"
          value={p.name}
          onChange={(e) => desk.edit('Name', (q) => ({ ...q, name: e.currentTarget.value.trim() || q.name }), 'name')}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <OwnWindow id="video-studio" title="Video Studio" />
      </header>
      <div class="vd-upper" style={{ '--left': `${left}px`, '--right': `${right}px` }}>
        <div class="vd-side">
          <Tabs
            label="What can be added"
            value={side}
            onChange={setSide}
            items={[
              ['files', 'Files'],
              ['titles', 'Titles'],
              ['cuts', 'Transitions'],
              ['captions', 'Captions'],
              ['marks', 'Marks'],
            ]}
          />
          <div class="vd-scroll" key={side}>
            {side === 'files' && <FilesPanel desk={desk} onOpen={openFiles} onWork={(kind, media) => setWin({ kind, media })} />}
            {side === 'titles' && <TitlesPanel desk={desk} />}
            {side === 'cuts' && <TransitionsPanel desk={desk} />}
            {side === 'captions' && <CaptionsPanel desk={desk} at={line} onAt={setLine} />}
            {side === 'marks' && <MarksPanel desk={desk} />}
          </div>
        </div>
        <Splitter label="Width of the left panel" value={left} min={200} max={520} onChange={setLeft} side="before" />
        <Viewer desk={desk} aim={aim} onAim={setAim} onPick={(v) => colour.current(v)} onSpot={follow} />
        <Splitter label="Width of the right panel" value={right} min={240} max={560} onChange={setRight} side="after" />
        <div class="vd-scroll">
          <Inspector
            desk={desk}
            aim={aim}
            onAim={setAim}
            onPick={(then) => {
              colour.current = then;
              setAim('pick');
              notify('Click on the colour in the picture.');
            }}
            onFollow={() => {
              setAim('spot');
              notify('Draw a box around the spot in the picture.');
            }}
          />
        </div>
      </div>
      <Splitter label="Height of the time line" value={low} min={130} max={640} onChange={setLow} side="below" />
      <div class="vd-lower" style={{ height: `${low}px` }}>
        <div class="vd-tools" role="toolbar" aria-label="Tools of the time line">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              class="icon-button"
              aria-label={t.name}
              aria-pressed={desk.tool === t.id}
              title={`${t.name} (${t.key}): ${t.what}`}
              onClick={() => {
                desk.tool = t.id;
                desk.tell();
              }}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d={t.d} />
              </svg>
            </button>
          ))}
          <span class="as-line" />
          <button type="button" class="button button-small button-quiet" disabled={!has} onClick={() => desk.split()}>
            Split
          </button>
          <button
            type="button"
            class="button button-small button-quiet as-toggle"
            aria-pressed={desk.ripple}
            title="What follows moves along (R)"
            onClick={() => {
              desk.ripple = !desk.ripple;
              desk.tell();
            }}
          >
            Close gaps
          </button>
          <button
            type="button"
            class="button button-small button-quiet as-toggle"
            aria-pressed={desk.snap}
            title="Clips catch each other’s edges (N)"
            onClick={() => {
              desk.snap = !desk.snap;
              desk.tell();
            }}
          >
            Snap
          </button>
          {desk.range && (
            <span class="tone-muted" data-testid="vd-range">
              In {clock(p, desk.range.from)}, Out {clock(p, desk.range.to)}
            </span>
          )}
          <span class="is-gap" />
          {desk.trouble && (
            <span class="tone-bad" title={desk.trouble}>
              {desk.trouble.slice(0, 120)}
            </span>
          )}
          {work && (
            <>
              <span class="tone-muted">{work.text}</span>
              <progress max={1} value={work.part} aria-label={work.text} />
              <button type="button" class="button button-small button-quiet" onClick={work.stop}>
                Stop
              </button>
            </>
          )}
          <button type="button" class="button button-small button-quiet" aria-label="Farther" onClick={() => zoom(1 / 1.5)}>
            −
          </button>
          <button type="button" class="button button-small button-quiet" onClick={all}>
            All
          </button>
          <button type="button" class="button button-small button-quiet" aria-label="Nearer" onClick={() => zoom(1.5)}>
            +
          </button>
        </div>
        <div class="vd-middle" ref={lanes}>
          <Timeline
            desk={desk}
            onOpen={(what, id) => {
              if (what === 'caption') {
                setSide('captions');
                setLine(id);
              } else if (what === 'cut') setSide('cuts');
            }}
            onDropMedia={(id, frame, track) => {
              const m = desk.project.media[id];
              if (m) desk.lay([m], desk.ripple ? 'insert' : 'over', frame, track);
            }}
            onDropFiles={(files, frame, track) => void attempt(() => bring(files, frame, track))}
          />
        </div>
      </div>
      {win === 'new' && (
        <NewDialog
          onClose={() => setWin(null)}
          onMake={(name, w, h, rate) => {
            setWin(null);
            use(Desk.fresh(name, { width: w, height: h, rate }));
          }}
        />
      )}
      {win === 'projects' && (
        <ProjectsDialog
          desk={desk}
          onClose={() => setWin(null)}
          onNew={() => setWin('new')}
          onOpen={(id) =>
            void attempt(async () => {
              const d = await Desk.open(id);
              if (!d) throw new Error('This project could not be read.');
              setWin(null);
              use(d);
            })
          }
          onGone={(id) =>
            void attempt(async () => {
              const d = Desk.fresh('Untitled');
              await desk.close();
              use(d);
              await Desk.remove(id);
            })
          }
        />
      )}
      {win === 'export' && <ExportDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'keys' && <KeysDialog onClose={() => setWin(null)} />}
      {win && typeof win === 'object' && <WorkDialog desk={desk} kind={win.kind} media={win.media} onClose={() => setWin(null)} />}
    </div>
  );
}
/** Fewer keys for the same way: points that lie on the line between others are left out. */
export function thin(list: readonly { at: number; v: number }[], by: number): { at: number; v: number }[] {
  if (list.length < 3) return [...list];
  const [a, b] = [list[0], list[list.length - 1]];
  let [far, most] = [0, 0];
  for (let i = 1; i < list.length - 1; i++) {
    const d = Math.abs(list[i].v - (a.v + ((b.v - a.v) * (list[i].at - a.at)) / (b.at - a.at)));
    if (d > most) [far, most] = [i, d];
  }
  if (most <= by) return [a, b];
  return [...thin(list.slice(0, far + 1), by).slice(0, -1), ...thin(list.slice(far), by)];
}
export default defineWorkspaceTool(VideoStudio);
