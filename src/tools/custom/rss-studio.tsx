/** RSS Studio: read feeds, make them, check them, turn them into something to print, send or show on a wall. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { uid, useDocument } from '../../lib/kv-store';
import { newRecipe, type Recipe } from '../../lib/rss/model';
import { readOpml } from '../../lib/rss/opml';
import {
  arrive,
  type Choice,
  due,
  HEADS,
  type Head,
  type Library,
  loadHeads,
  loadTexts,
  newLibrary,
  newSubscription,
  readLibrary,
  type Subscription,
  saveHeads,
  saveTexts,
  type Text,
  textKey,
} from '../../lib/rss/reader';
import { newWritten, type WrittenFeed } from '../../lib/rss/write';
import { isDesktop, readTextFile } from '../../platform';
import { type HubPage, hubAvailable, hubFetch } from '../../platform/hub';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { HubPanel, useHub } from './_hub';
import { CheckView } from './_rs-check';
import { DigestView } from './_rs-digest';
import { MakeView } from './_rs-make';
import { ReadView } from './_rs-read';
import type { Made, Rss, RssView } from './_rs-state';
import { WallView } from './_rs-wall';
import { Segmented } from './_shared';

const VIEWS: readonly { value: RssView; label: string }[] = [
  { value: 'read', label: 'Read' },
  { value: 'make', label: 'Make feeds' },
  { value: 'check', label: 'Check' },
  { value: 'digest', label: 'Digest' },
  { value: 'wall', label: 'News wall' },
  { value: 'server', label: 'Server' },
];

/** In a browser only the sites that allow it can be read; the desktop app reads any. */
export async function fetchPage(url: string, etag = '', modified = ''): Promise<HubPage> {
  if (hubAvailable()) return hubFetch(url, etag, modified);
  let response: Response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error('A web page may not read other sites. The desktop app can.');
  }
  return {
    url: response.url || url,
    status: response.status,
    kind: response.headers.get('content-type') ?? '',
    text: await response.text(),
    etag: response.headers.get('etag') ?? '',
    modified: response.headers.get('last-modified') ?? '',
  };
}

const readMade = (stored: unknown): Made[] | null =>
  Array.isArray(stored)
    ? stored.filter((m) => m?.recipe?.slug).map((m) => ({ recipe: newRecipe(m.recipe as Partial<Recipe>), written: m.written ? newWritten(m.written as Partial<WrittenFeed>) : null }))
    : null;

function RssStudio() {
  const [library, setLibrary, ready] = useDocument<Library>('rss-library', newLibrary, readLibrary);
  const [made, setMade, madeReady] = useDocument<Made[]>('rss-made', () => [], readMade);
  const [heads, setHeadList] = useState<Head[] | null>(null);
  const [view, setView] = useState<RssView>('read');
  const [choice, setChoice] = useState<Choice>({ kind: 'all', id: '' });
  const [checked, setChecked] = useState<Rss['checked']>(null);
  const [updating, setUpdating] = useState<Rss['updating']>(null);
  const [hub, setHub] = useHub();
  const latest = useRef({ library, heads: [] as Head[] });
  latest.current.library = library;
  const stopped = useRef(false);
  const running = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    void loadHeads().then((h) => {
      latest.current.heads = h;
      setHeadList(h);
    });
    return () => {
      stopped.current = true;
      if (timer.current !== undefined) {
        clearTimeout(timer.current);
        void saveHeads(latest.current.heads);
      }
    };
  }, []);
  const setHeads = (next: (h: Head[]) => Head[]) => {
    latest.current.heads = next(latest.current.heads);
    setHeadList(latest.current.heads);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      void saveHeads(latest.current.heads);
    }, 500);
  };

  const texts = useRef(new Map<string, Promise<Record<string, Text>>>());
  const textsOf = (feed: string) => {
    let got = texts.current.get(feed);
    if (!got) {
      got = loadTexts(feed);
      texts.current.set(feed, got);
      if (texts.current.size > 12) texts.current.delete([...texts.current.keys()][0]);
    }
    return got;
  };
  const setText = async (feed: string, id: string, patch: Partial<Text>) => {
    const all = await textsOf(feed);
    const next = { ...all, [id]: { ...(all[id] ?? { content: '', summary: '', enclosures: [] }), ...patch } };
    texts.current.set(feed, Promise.resolve(next));
    await saveTexts(feed, next);
  };

  const change = (id: string, patch: Partial<Subscription>) => setLibrary((l) => ({ ...l, feeds: l.feeds.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));

  const updateOne = async (feed: Subscription): Promise<number> => {
    try {
      const got = await fetchPage(feed.url, feed.etag, feed.modified);
      const now = Date.now();
      if (got.status === 304) {
        change(feed.id, { at: now, problem: '' });
        return 0;
      }
      if (got.status === 410) throw new Error('The site says this feed is gone for good.');
      if (got.status < 200 || got.status > 299) throw new Error(`The site answered HTTP ${got.status}.`);
      const own = await textsOf(feed.id);
      const { library: lib, heads: all } = latest.current;
      const result = arrive(lib, lib.feeds.find((f) => f.id === feed.id) ?? feed, all, own, got.text, got.url, now);
      texts.current.set(feed.id, Promise.resolve(result.texts));
      await saveTexts(feed.id, result.texts);
      setHeads((h) => [...h.filter((x) => x.feed !== feed.id), ...result.heads]);
      setLibrary((l) => ({
        ...l,
        feeds: l.feeds.map((f) =>
          f.id === feed.id ? { ...f, title: result.feed.title, home: result.feed.home, at: now, fresh: result.feed.fresh, problem: '', etag: got.etag, modified: got.modified } : f,
        ),
        gone: { ...l.gone, [feed.id]: result.gone },
      }));
      return result.added;
    } catch (error) {
      change(feed.id, { at: Date.now(), problem: (error as Error).message ?? String(error) });
      return 0;
    }
  };
  const update = async (ids?: readonly string[]) => {
    if (running.current) return;
    running.current = true;
    stopped.current = false;
    const list = latest.current.library.feeds.filter((f) => (ids ? ids.includes(f.id) : !f.paused));
    let done = 0;
    setUpdating({ done, all: list.length });
    const queue = [...list];
    // Six at a time: quick, and no burden for anybody.
    await Promise.all(
      Array.from({ length: Math.min(6, queue.length) }, async () => {
        for (let f = queue.shift(); f && !stopped.current; f = queue.shift()) {
          await updateOne(f);
          setUpdating({ done: ++done, all: list.length });
        }
      }),
    );
    running.current = false;
    setUpdating(null);
  };

  // What is due is fetched when the tool opens and every minute after.
  useEffect(() => {
    if (!ready || !heads || !hubAvailable()) return;
    const look = () => {
      const now = Date.now();
      const { feeds } = latest.current.library;
      const list = feeds.filter((f) => due(latest.current.library, f, now)).map((f) => f.id);
      if (list.length) void update(list);
    };
    look();
    const every = setInterval(look, 60_000);
    return () => clearInterval(every);
  }, [ready, heads === null]);

  const subscribe: Rss['subscribe'] = (list) => {
    const have = latest.current.library.feeds;
    const fresh: Subscription[] = [];
    const ids = list.map((f) => {
      const known = [...have, ...fresh].find((x) => x.url === f.url);
      if (known) return known.id;
      const own = newSubscription({ ...f, id: uid() });
      fresh.push(own);
      return own.id;
    });
    if (fresh.length) {
      setLibrary((l) => ({ ...l, feeds: [...l.feeds, ...fresh] }));
      latest.current.library = { ...latest.current.library, feeds: [...have, ...fresh] };
      setTimeout(() => void update(fresh.map((f) => f.id)), 0);
    }
    return ids;
  };
  const remove = (ids: readonly string[]) => {
    setHeads((h) => h.filter((x) => !ids.includes(x.feed)));
    setLibrary((l) => ({
      ...l,
      feeds: l.feeds.filter((f) => !ids.includes(f.id)),
      filters: l.filters.filter((f) => !ids.includes(f.feed)),
      gone: Object.fromEntries(Object.entries(l.gone).filter(([k]) => !ids.includes(k))),
    }));
    for (const id of ids) {
      texts.current.delete(id);
      void saveTexts(id, {});
    }
    setChoice({ kind: 'all', id: '' });
  };

  const rss: Rss = {
    library,
    setLibrary,
    heads: heads ?? [],
    setHeads,
    textsOf,
    setText,
    subscribe,
    remove,
    update,
    updating,
    stop: () => {
      stopped.current = true;
    },
    made,
    setMade,
    hub,
    setHub,
    go: setView,
    check: (what) => {
      setChecked(what);
      setView('check');
    },
    checked,
    choice,
    setChoice,
  };

  const take = (files: readonly File[]) =>
    void attempt(async () => {
      for (const f of files) {
        const text = await readTextFile(f);
        if (/<opml\b/i.test(text.slice(0, 2000))) {
          const list = readOpml(text);
          const before = latest.current.library.feeds.length;
          subscribe(list.map((x) => ({ url: x.url, title: x.title, home: x.home, folder: x.folder })));
          const added = latest.current.library.feeds.length - before;
          notify(added ? `${added} feeds were added.` : 'You have all of these feeds already.');
          setView('read');
        } else rss.check({ name: f.name, text });
      }
    });
  useIncomingFiles(take);

  if (!ready || !madeReady || !heads) return <p class="is-muted">Opening…</p>;
  return (
    <div
      class="rs"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        take(files);
      }}
    >
      <Segmented label="Part" value={view} choices={VIEWS} onChange={setView} />
      {!isDesktop && !hubAvailable() && view !== 'check' && view !== 'server' && (
        <p class="tool-note">A web page may read only the few sites that allow it. The desktop app reads every feed, and can serve yours.</p>
      )}
      {view === 'read' && <ReadView rss={rss} />}
      {view === 'make' && <MakeView rss={rss} />}
      {view === 'check' && <CheckView rss={rss} />}
      {view === 'digest' && <DigestView rss={rss} />}
      {view === 'wall' && <WallView rss={rss} />}
      {view === 'server' && (
        <div class="rs-page">
          <HubPanel
            status={hub}
            onStatus={setHub}
            about="It serves the feeds you make, keeps them fresh while Benchtop is closed, and lets any feed reader, website or screen on your network use them."
          />
        </div>
      )}
    </div>
  );
}

export { HEADS, textKey };
export default defineWorkspaceTool(RssStudio);
