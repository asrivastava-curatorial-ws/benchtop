/** Audiobook & Podcast Studio: books, shows and audio guides, from the script to the finished files. */
import { useEffect, useReducer, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { duration, newId } from '../../lib/audio/timeline';
import { PROJECT_FILE, readBundle, writeBundle } from '../../lib/podcast/bundle';
import { feedCover, readFeed } from '../../lib/podcast/feed';
import { creditsFor, type Item, isOut, lengthOf, newItem, newProject, type Project, type ProjectKind, sayDuration, voiceTrack, words } from '../../lib/podcast/model';
import { isDesktop, pickFile, pickFiles, readTextFile, saveFile } from '../../platform';
import { pickPaths, stageFile } from '../../platform/ai';
import { netFor } from '../../platform/net';
import { pickOut, soundsFor, writeOut } from '../../platform/sounds';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { CheckView } from './_aps-check';
import { DetailsView } from './_aps-details';
import { EditView, placeSounds, SOUND_FILES } from './_aps-edit';
import { safeName } from './_aps-export';
import { PublishView } from './_aps-publish';
import { RecordView } from './_aps-record';
import { dropProject, keepProject, type Listed, listProjects, openProject, Studio, StudioContext, useStudio, type View } from './_aps-state';
import { MANUSCRIPTS, openManuscript, WriteView, withChapters } from './_aps-write';

const MANUSCRIPT = /\.(epub|docx|docm|odt|pdf|html?|xhtml|md|markdown|txt)$/i;
const FEED = /\.(xml|rss)$/i;
const PROJECT = /\.(bookcast|zip)$/i;
/** The project that was open when the tool was left, opened again on the way back. */
let left: string | null = null;

type SoundFile = { name: string; token: string } | File;

function AudiobookPodcast() {
  const [studio, setStudio] = useState<Studio | null>(null);
  const [list, setList] = useState<Listed[] | null>(null);
  const [busy, setBusy] = useState<{ what: string; fraction: number | null; stop?: () => void } | null>(null);
  const current = useRef<Studio | null>(null);
  current.current = studio;

  const refresh = () => listProjects().then(setList, () => setList([]));
  const enter = async (p: Project, view?: View, item?: string): Promise<Studio> => {
    await current.current?.close();
    const s = new Studio(p);
    s.problem = (error) => notify(error.message, 'error');
    if (view) s.view = view;
    if (item) s.itemId = item;
    await s.begin();
    left = p.id;
    setStudio(s);
    const n = await s.recover();
    if (n) notify(`${n === 1 ? 'A take that was not finished was' : `${n} takes that were not finished were`} put back where ${n === 1 ? 'it was' : 'they were'} being recorded.`);
    return s;
  };
  const open = (id: string) =>
    attempt(async () => {
      const p = await openProject(id);
      if (!p) throw new Error('This project could not be read.');
      await enter(p);
    });
  const leave = () =>
    attempt(async () => {
      await studio?.close();
      left = null;
      setStudio(null);
      await refresh();
    });
  useEffect(() => {
    void refresh();
    if (left) void open(left);
    return () => void current.current?.close();
  }, []);

  /* ------------------------------------------------------------- new projects -- */

  const start = (kind: ProjectKind) =>
    attempt(async () => {
      const p = newProject(kind);
      await keepProject(p);
      // A book is begun with its first chapter; the credits come when the title is known.
      await enter(p, undefined, p.items.find((i) => i.role === 'chapter')?.id);
    });
  const fromManuscript = (file: File) =>
    attempt(async () => {
      setBusy({ what: `Reading ${file.name}`, fraction: null });
      try {
        const m = await openManuscript(file);
        let p = withChapters(newProject('audiobook'), m);
        p = { ...p, items: p.items.map((i) => (i.role === 'opening' || i.role === 'closing' ? { ...i, script: creditsFor(p, i.role) } : i)) };
        if (m.cover) {
          const name = `cover-${newId()}.${m.cover.type === 'image/png' ? 'png' : 'jpg'}`;
          await soundsFor(p.id).put(name, m.cover.bytes);
          p = { ...p, cover: name };
        }
        await keepProject(p);
        await enter(p, 'write', p.items.find((i) => i.role === 'chapter')?.id);
        notify(`${m.chapters.length} ${m.chapters.length === 1 ? 'chapter' : 'chapters'} from ${file.name}.`);
      } finally {
        setBusy(null);
      }
    });
  const fromSounds = (files: readonly SoundFile[]) =>
    attempt(async () => {
      if (!files.length) return;
      const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      const p = newProject('audiobook', { items: [], target: 'book' });
      p.items = sorted.map((f) => {
        const title = titleOf(f.name);
        const role = /open(ing)? credits?|^intro credits/i.test(title) ? 'opening' : /clos(e|ing) credits?|end credits/i.test(title) ? 'closing' : 'chapter';
        const item = newItem(role, title, 'audiobook');
        // Finished files are left as they are.
        return { ...item, timeline: { ...item.timeline, tracks: [voiceTrack('Narrator', 'plain')] } };
      });
      await keepProject(p);
      const s = await enter(p, 'edit');
      for (const [i, f] of sorted.entries()) {
        const item = p.items[i];
        const sound = await s.bringIn(f);
        const info = s.project.sounds[sound];
        s.edit(
          (t) => ({ ...t, tracks: t.tracks.map((k, n) => (n === 0 ? { ...k, clips: [{ id: newId(), sound, at: 0, from: 0, length: info.frames, gain: 0, fadeIn: 0, fadeOut: 0 }] } : k)) }),
          undefined,
          item.id,
        );
      }
    });
  const fromFeed = (xml: string, address = '') =>
    attempt(async () => {
      let p = readFeed(xml);
      const image = feedCover(xml);
      if (isDesktop && image) {
        const got = await netFor(image)
          .http({ url: image, maxBody: 8 << 20 })
          .catch(() => null);
        const type = got?.headers.find(([k]) => k === 'content-type')?.[1] ?? '';
        if (got && got.status === 200 && !got.truncated && /^image\/(jpeg|png)/.test(type)) {
          const name = `cover-${newId()}.${type.startsWith('image/png') ? 'png' : 'jpg'}`;
          await soundsFor(p.id).put(
            name,
            Uint8Array.from(atob(got.body), (c) => c.charCodeAt(0)),
          );
          p = { ...p, cover: name };
        }
      }
      const base = address.replace(/[^/]*$/, '');
      p = { ...p, address: /feed\.xml$/i.test(address) ? base : p.address };
      if (!p.items.length) p = { ...p, items: [newItem('episode', 'Episode 1', 'podcast', { number: 1 })] };
      await keepProject(p);
      await enter(p, 'details');
      notify(`${p.title}: ${p.items.length} ${p.items.length === 1 ? 'episode' : 'episodes'}.`);
    });
  const fromFile = (file: File) =>
    attempt(async () => {
      let stop = false;
      setBusy({ what: `Opening ${file.name}`, fraction: null, stop: () => (stop = true) });
      try {
        const known = new Set((await listProjects()).map((l) => l.id));
        const p = await readBundle(
          file,
          soundsFor,
          (id) => known.has(id),
          (fraction) => setBusy((b) => b && { ...b, fraction }),
          () => stop,
        );
        await keepProject(p);
        await enter(p);
      } catch (error) {
        if (!stop) throw error;
      } finally {
        setBusy(null);
      }
    });

  const receive = (files: readonly File[]) => {
    const project = files.find((f) => PROJECT.test(f.name));
    const text = files.find((f) => MANUSCRIPT.test(f.name));
    const feed = files.find((f) => FEED.test(f.name));
    if (project) void fromFile(project);
    else if (text && !current.current) void fromManuscript(text);
    else if (feed) void attempt(async () => void (await fromFeed(await readTextFile(feed))));
    else
      void attempt(async () => {
        const sounds: readonly SoundFile[] = isDesktop ? await Promise.all(files.map(stageFile)) : files;
        const s = current.current;
        if (!s) await fromSounds(sounds);
        else {
          s.show('edit');
          await placeSounds(s, sounds, s.playhead);
        }
      });
  };
  useIncomingFiles(receive);
  /** Files let go anywhere in the studio are for the studio. */
  const drop = (e: DragEvent) => {
    const files = [...(e.dataTransfer?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    receive(files);
  };

  return (
    <div onDrop={drop}>
      {studio ? (
        <StudioContext.Provider value={studio}>
          <Open onLeave={leave} />
        </StudioContext.Provider>
      ) : (
        <Home list={list} busy={busy} onStart={start} onOpen={open} onManuscript={fromManuscript} onSounds={fromSounds} onFeed={fromFeed} onFile={fromFile} onRemoved={refresh} />
      )}
    </div>
  );
}

/** A chapter's title from a file name: "03 - The_River.mp3" is "The River". */
const titleOf = (name: string): string => {
  const plain = name
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .trim();
  const rest = plain.replace(/^\d{1,3}[\s.)-]+(?=\S)/, '').trim();
  return rest || plain || 'Chapter';
};

/* ------------------------------------------------------------------- the shelf -- */

const KINDS: { kind: ProjectKind; name: string; hint: string; bars: string }[] = [
  { kind: 'audiobook', name: 'Audiobook', hint: 'Chapters read from a script, finished for Audible, Apple Books and libraries', bars: '3465763432576' },
  { kind: 'podcast', name: 'Podcast', hint: 'Episodes with several voices, music and show notes, and the feed that carries them', bars: '2738372837263' },
  { kind: 'guide', name: 'Audio guide', hint: 'Numbered stops for a museum, a trail or a gallery, on a page visitors open by phone', bars: '5500770066005' },
];

function Home({
  list,
  busy,
  onStart,
  onOpen,
  onManuscript,
  onSounds,
  onFeed,
  onFile,
  onRemoved,
}: {
  list: readonly Listed[] | null;
  busy: { what: string; fraction: number | null; stop?: () => void } | null;
  onStart: (kind: ProjectKind) => void;
  onOpen: (id: string) => void;
  onManuscript: (file: File) => void;
  onSounds: (files: readonly SoundFile[]) => void;
  onFeed: (xml: string, address?: string) => void;
  onFile: (file: File) => void;
  onRemoved: () => void;
}) {
  const [feed, setFeed] = useState(false);
  const [address, setAddress] = useState('');
  const pick = async (accept: string, use: (file: File) => void) => {
    const f = await pickFile(accept);
    if (f) use(f);
  };
  return (
    <div class="aps aps-home">
      <section>
        <h2>Start something new</h2>
        <div class="aps-kinds">
          {KINDS.map((k) => (
            <button key={k.kind} type="button" class="aps-kind" onClick={() => onStart(k.kind)} disabled={!!busy} data-testid={`aps-new-${k.kind}`}>
              <svg viewBox="0 0 104 40" aria-hidden="true">
                {[...k.bars].map((b, i) => (
                  <rect key={i} x={i * 8 + 1} y={20 - Number(b) * 2.4 - 1} width="5" height={Number(b) * 4.8 + 2} />
                ))}
              </svg>
              <b>{k.name}</b>
              <span>{k.hint}</span>
            </button>
          ))}
        </div>
        <h3>Or begin with what you have</h3>
        <div class="aps-row">
          <button
            type="button"
            class="button"
            disabled={!!busy}
            onClick={() => pick(MANUSCRIPTS, onManuscript)}
            title="EPUB, Word, OpenDocument, PDF, HTML, Markdown or text"
            data-testid="aps-from-manuscript"
          >
            A manuscript…
          </button>
          <button
            type="button"
            class="button"
            disabled={!!busy}
            onClick={() => attempt(async () => onSounds(isDesktop ? await pickPaths(true, [{ name: 'Sound', extensions: SOUND_FILES }]) : await pickFiles('audio/*')))}
            data-testid="aps-from-sounds"
          >
            Finished sound files…
          </button>
          <button type="button" class="button" disabled={!!busy} aria-expanded={feed} onClick={() => setFeed(!feed)} data-testid="aps-from-feed">
            A podcast that is already out…
          </button>
          <button type="button" class="button" disabled={!!busy} onClick={() => pick(`${PROJECT_FILE},.zip`, onFile)} data-testid="aps-open-file">
            A project file…
          </button>
        </div>
        {feed && (
          <form
            class="aps-row aps-feed"
            onSubmit={(e) => {
              e.preventDefault();
              void attempt(async () => {
                const url = /^https?:/i.test(address.trim()) ? address.trim() : `https://${address.trim()}`;
                const got = await netFor(url).http({ url, maxBody: 8 << 20 });
                if (got.status !== 200) throw new Error(`The address answered ${got.status} ${got.reason}.`);
                if (got.truncated) throw new Error('This feed is over 8 MB. Save it from a browser and open the file.');
                onFeed(new TextDecoder().decode(Uint8Array.from(atob(got.body), (c) => c.charCodeAt(0))), url);
              });
            }}
          >
            {isDesktop && (
              <>
                <input
                  class="input"
                  type="text"
                  inputMode="url"
                  value={address}
                  onInput={(e) => setAddress(e.currentTarget.value)}
                  placeholder="https://example.org/feed.xml"
                  aria-label="Address of the feed"
                />
                <button type="submit" class="button button-primary" disabled={!address.trim()}>
                  Get it
                </button>
              </>
            )}
            <button
              type="button"
              class="button"
              onClick={() => pick('.xml,.rss,application/rss+xml,text/xml', (f) => void attempt(async () => onFeed(await readTextFile(f))))}
              data-testid="aps-feed-file"
            >
              Open a feed file…
            </button>
            <span class="aps-hint">Its episodes stay where they are; you add new ones and get a new feed with all of them.</span>
          </form>
        )}
        {busy && <Progress what={busy.what} fraction={busy.fraction} onStop={busy.stop} />}
      </section>
      {list && list.length > 0 && (
        <section>
          <h2>Your projects</h2>
          <ul class="aps-shelf" data-testid="aps-shelf">
            {list.map((l) => (
              <Shelved key={l.id} entry={l} onOpen={() => onOpen(l.id)} onRemoved={onRemoved} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Shelved({ entry: l, onOpen, onRemoved }: { entry: Listed; onOpen: () => void; onRemoved: () => void }) {
  const [url, setUrl] = useState('');
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!l.cover) return;
    let made = '';
    let on = true;
    void soundsFor(l.id)
      .get(l.cover)
      .then((bytes) => {
        if (!bytes || !on) return;
        made = URL.createObjectURL(new Blob([bytes as BlobPart], { type: l.cover?.endsWith('.png') ? 'image/png' : 'image/jpeg' }));
        setUrl(made);
      })
      .catch(() => {});
    return () => {
      on = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [l.id, l.cover]);
  const kind = KINDS.find((k) => k.kind === l.kind) ?? KINDS[0];
  return (
    <li class="aps-shelved">
      <button type="button" class="aps-tile" onClick={onOpen}>
        <span class="aps-face">
          {url ? (
            <img src={url} alt="" />
          ) : (
            <svg viewBox="0 0 104 40" aria-hidden="true">
              {[...kind.bars].map((b, i) => (
                <rect key={i} x={i * 8 + 1} y={20 - Number(b) * 2.4 - 1} width="5" height={Number(b) * 4.8 + 2} />
              ))}
            </svg>
          )}
        </span>
        <b>{l.title || 'Untitled'}</b>
        <span>
          {kind.name}, {new Date(l.updated).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}
        </span>
      </button>
      {asking ? (
        <span class="aps-row">
          <button
            type="button"
            class="button button-small button-danger"
            onClick={() =>
              attempt(async () => {
                await dropProject(l.id);
                onRemoved();
              })
            }
          >
            Remove it and its recordings
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => setAsking(false)}>
            Keep it
          </button>
        </span>
      ) : (
        <button type="button" class="button button-small button-quiet aps-bin" aria-label={`Remove ${l.title}`} onClick={() => setAsking(true)}>
          <Icon name="trash" size={14} />
        </button>
      )}
    </li>
  );
}

function Progress({ what, fraction, onStop }: { what: string; fraction: number | null; onStop?: () => void }) {
  return (
    <div class="aps-work">
      <span>{what}</span>
      <progress max={1} value={fraction ?? undefined} aria-label={what} />
      <output>{fraction === null ? '' : `${Math.round(fraction * 100)}%`}</output>
      {onStop && (
        <button type="button" class="button button-small" onClick={onStop}>
          Stop
        </button>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------- one project -- */

const VIEWS: { id: View; name: string }[] = [
  { id: 'write', name: 'Write' },
  { id: 'record', name: 'Record' },
  { id: 'edit', name: 'Edit' },
  { id: 'check', name: 'Check' },
  { id: 'details', name: 'Details' },
  { id: 'publish', name: 'Publish' },
];

function Open({ onLeave }: { onLeave: () => void }) {
  const s = useStudio();
  const { project: p } = s;
  const main = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : document.body;
      const typing = !!el.closest('input:not([type="range"], [type="checkbox"], [type="radio"]), select, textarea, [contenteditable="true"], [role="dialog"]');
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (typing || e.altKey || s.recording) return;
      if (ctrl && (k === 'z' || k === 'y')) s.undo(k === 'z' && !e.shiftKey);
      else if (!ctrl && k === ' ' && s.view !== 'record' && !el.closest('button, a, summary, input')) s.toggle();
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  }, [s]);
  // Another view starts at its top.
  useEffect(() => main.current?.scrollTo(0, 0), [s.view, s.itemId]);

  const save = () =>
    attempt(async () => {
      const name = `${safeName(p.title)}${PROJECT_FILE}`;
      let saved = '';
      await s.work(`Saving ${name}`, async (report, onStop) => {
        let stop = false;
        onStop(() => {
          stop = true;
        });
        if (isDesktop) {
          const out = await pickOut(name, true);
          if (!out) return;
          await writeOut(out.token, '', new Uint8Array(0));
          await writeBundle(
            s.project,
            s.store,
            (bytes) => writeOut(out.token, '', bytes, true),
            report,
            () => stop,
          );
          if (!stop) saved = out.path;
          return;
        }
        const parts: BlobPart[] = [];
        await writeBundle(
          s.project,
          s.store,
          (bytes) => void parts.push(bytes as BlobPart),
          report,
          () => stop,
        );
        if (stop) return;
        const done = await saveFile(name, new Blob(parts, { type: 'application/zip' }), 'application/zip');
        if (done.saved) saved = done.location;
      });
      if (saved) notify(`Saved ${saved}.`);
    });

  return (
    <div class="aps aps-open">
      <header class="aps-bar">
        <button type="button" class="button button-quiet" onClick={onLeave} data-testid="aps-leave">
          <Icon name="left" size={15} /> Projects
        </button>
        <b class="aps-project">{p.title || 'Untitled'}</b>
        <div class="segmented aps-views" role="tablist" aria-label="Step">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              id={`aps-tab-${v.id}`}
              aria-selected={s.view === v.id}
              aria-controls="aps-view"
              tabIndex={s.view === v.id ? 0 : -1}
              class={s.view === v.id ? 'is-active' : ''}
              disabled={!!s.recording && v.id !== 'record'}
              onClick={() => s.show(v.id)}
              onKeyDown={(e) => {
                const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                if (!by) return;
                const next = VIEWS[(VIEWS.indexOf(v) + by + VIEWS.length) % VIEWS.length];
                s.show(next.id);
                (e.currentTarget.parentElement?.querySelector(`#aps-tab-${next.id}`) as HTMLElement | null)?.focus();
                e.preventDefault();
              }}
              data-testid={`aps-view-${v.id}`}
            >
              {v.name}
            </button>
          ))}
        </div>
        <button type="button" class="button button-quiet" onClick={save} disabled={s.works.length > 0} title="Everything in one file, to keep or to take to another computer" data-testid="aps-save">
          <Icon name="save" size={14} /> Project file
        </button>
      </header>
      <div class="aps-body">
        <Contents />
        <div class="aps-main" ref={main} id="aps-view" role="tabpanel" aria-labelledby={`aps-tab-${s.view}`}>
          {s.view === 'write' && <WriteView />}
          {s.view === 'record' && <RecordView />}
          {s.view === 'edit' && <EditView />}
          {s.view === 'check' && <CheckView />}
          {s.view === 'details' && <DetailsView />}
          {s.view === 'publish' && <PublishView />}
        </div>
      </div>
      {s.works.length > 0 && (
        <div class="aps-works" aria-live="polite">
          {s.works.map((w) => (
            <Progress key={w.id} what={w.what} fraction={w.fraction} onStop={w.stop} />
          ))}
        </div>
      )}
    </div>
  );
}

/** How far an item has come. */
const stageOf = (i: Item): { mark: string; say: string } =>
  isOut(i)
    ? { mark: 'out', say: 'already out' }
    : i.draft
      ? { mark: 'draft', say: 'not ready' }
      : duration(i.timeline) > 0
        ? { mark: 'sound', say: 'has sound' }
        : i.script.length
          ? { mark: 'text', say: 'has a script' }
          : { mark: 'none', say: 'empty' };

/** The chapters, episodes or stops, in their order. */
function Contents() {
  const s = useStudio();
  const { project: p } = s;
  const [asking, setAsking] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const label = words[p.kind];
  const newest = p.kind === 'podcast';
  const shown = newest ? [...p.items].reverse() : p.items;
  // The question belongs to the item it was asked about.
  useEffect(() => setAsking(false), [s.itemId]);

  const move = (id: string, to: number) =>
    s.change((q) => {
      const from = q.items.findIndex((i) => i.id === id);
      if (from < 0 || to < 0 || to >= q.items.length || from === to) return q;
      const items = [...q.items];
      items.splice(to, 0, ...items.splice(from, 1));
      return { ...q, items };
    });
  const add = () => {
    const role = p.kind === 'audiobook' ? 'chapter' : p.kind === 'guide' ? 'stop' : 'episode';
    const n = p.items.filter((i) => i.role === role).length + 1;
    const most = Math.max(0, ...p.items.map((i) => i.number ?? 0));
    const like = [...p.items].reverse().find((i) => i.role === role && !isOut(i));
    const item = newItem(
      role,
      p.kind === 'audiobook' ? `Chapter ${n}` : p.kind === 'guide' ? `Stop ${most + 1}` : `Episode ${most + 1}`,
      p.kind,
      p.kind === 'audiobook' ? {} : { number: most + 1, season: like?.season ?? null },
    );
    // The new one starts with the tracks and voices of the one before it, without their sound.
    if (like) item.timeline = { tracks: like.timeline.tracks.map((t) => ({ ...t, id: newId(), clips: [], volume: [] })), markers: [] };
    s.change((q) => {
      const end = q.items.findIndex((i) => i.role === 'closing');
      const items = [...q.items];
      items.splice(end < 0 ? items.length : end, 0, item);
      return { ...q, items };
    });
    s.open(item.id, s.view === 'details' || s.view === 'publish' || s.view === 'check' ? 'write' : s.view);
  };
  const remove = (id: string) => {
    const at = p.items.findIndex((i) => i.id === id);
    // There is always one to work on.
    const rest = p.items.length > 1 ? p.items.filter((i) => i.id !== id) : newProject(p.kind).items.filter((i) => i.role !== 'opening' && i.role !== 'closing');
    s.change((q) => ({ ...q, items: rest }));
    s.open((rest[at] ?? rest[rest.length - 1]).id);
  };
  const total = p.items.reduce((n, i) => n + lengthOf(i), 0);
  return (
    <nav class="aps-contents" aria-label={label.many}>
      <ol>
        {shown.map((i) => {
          const now = i.id === s.item.id;
          const stage = stageOf(i);
          const at = p.items.indexOf(i);
          const secs = lengthOf(i);
          return (
            <li
              key={i.id}
              class={`${now ? 'is-now' : ''}${dragged === i.id ? ' is-dragged' : ''}`}
              draggable={!s.recording}
              onDragStart={(e) => {
                e.dataTransfer?.setData('text/plain', i.title);
                setDragged(i.id);
              }}
              onDragOver={(e) => {
                if (!dragged) return;
                e.preventDefault();
                if (dragged !== i.id) {
                  move(dragged, at);
                  redraw(0);
                }
              }}
              onDragEnd={() => setDragged(null)}
              onDrop={(e) => {
                if (!dragged) return;
                e.preventDefault();
                e.stopPropagation();
                setDragged(null);
              }}
            >
              {now ? (
                <div class="aps-entry">
                  <i class={`aps-dot is-${stage.mark}`} title={stage.say} />
                  <input class="aps-title" value={i.title} aria-label={`Title of this ${label.one}`} onInput={(e) => s.changeItem({ title: e.currentTarget.value })} data-testid="aps-title" />
                  <span>{secs ? sayDuration(secs) : ''}</span>
                </div>
              ) : (
                <button type="button" class="aps-entry" disabled={!!s.recording} onClick={() => s.open(i.id)}>
                  <i class={`aps-dot is-${stage.mark}`} title={stage.say} />
                  <b>{i.title || 'Untitled'}</b>
                  <span>{secs ? sayDuration(secs) : ''}</span>
                </button>
              )}
              {now &&
                (asking ? (
                  <div class="aps-row">
                    <button type="button" class="button button-small button-danger" onClick={() => remove(i.id)}>
                      Remove it
                    </button>
                    <button type="button" class="button button-small button-quiet" onClick={() => setAsking(false)}>
                      Keep it
                    </button>
                  </div>
                ) : (
                  <div class="aps-row">
                    <button
                      type="button"
                      class="button button-small button-quiet"
                      aria-label="Move up"
                      disabled={newest ? at === p.items.length - 1 : at === 0}
                      onClick={() => move(i.id, at + (newest ? 1 : -1))}
                    >
                      <Icon name="up" size={13} />
                    </button>
                    <button
                      type="button"
                      class="button button-small button-quiet"
                      aria-label="Move down"
                      disabled={newest ? at === 0 : at === p.items.length - 1}
                      onClick={() => move(i.id, at + (newest ? -1 : 1))}
                    >
                      <Icon name="down" size={13} />
                    </button>
                    <button type="button" class="button button-small button-quiet" aria-label={`Remove ${i.title}`} disabled={!!s.recording} onClick={() => setAsking(true)} data-testid="aps-remove">
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                ))}
            </li>
          );
        })}
      </ol>
      <button type="button" class="button button-small" onClick={add} disabled={!!s.recording} data-testid="aps-add-item">
        <Icon name="plus" size={13} /> {label.add}
      </button>
      {total > 0 && <p class="aps-hint">{sayDuration(total)} in all</p>}
    </nav>
  );
}

export default defineWorkspaceTool(AudiobookPodcast);
