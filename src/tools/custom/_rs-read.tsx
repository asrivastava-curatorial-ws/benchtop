/** RSS Studio: the reader. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { uid } from '../../lib/kv-store';
import { bodyBytes } from '../../lib/net/http';
import { cleanArticle } from '../../lib/rss/article';
import { addressOf, type FoundFeed, feedsOnPage, knownFeeds, usualFeeds } from '../../lib/rss/find';
import { readOpml, writeOpml } from '../../lib/rss/opml';
import { parseFeed } from '../../lib/rss/read';
import { readable } from '../../lib/rss/readable';
import { type Choice, choose, type Filter, type Head, nameOf, type Subscription, type Text, unreadCounts } from '../../lib/rss/reader';
import { copyText, openLink, pickFile, readTextFile, saveFile } from '../../platform';
import { hubAvailable } from '../../platform/hub';
import { mediaAddress } from '../../platform/media';
import { netFor } from '../../platform/net';
import { scrollRegion } from '../../ui/a11y';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { ago, type Rss, when } from './_rs-state';
import { Sure } from './_shared';
import { fetchPage } from './rss-studio';

const ROW = 78;

/** A few that answered when this version was made. */
const STARTERS: readonly { url: string; title: string; about: string }[] = [
  { url: 'https://www.nasa.gov/feed/', title: 'NASA', about: 'News from the space agency, in the public domain' },
  { url: 'https://www.quantamagazine.org/feed/', title: 'Quanta Magazine', about: 'Mathematics, physics, biology and computing' },
  { url: 'https://www.sciencedaily.com/rss/top/science.xml', title: 'ScienceDaily', about: 'Research news from universities' },
  { url: 'https://www.smithsonianmag.com/rss/latest_articles/', title: 'Smithsonian Magazine', about: 'History, science, museums and travel' },
  { url: 'https://rss.arxiv.org/rss/astro-ph', title: 'arXiv: astrophysics', about: 'New papers, every working day' },
  { url: 'https://xkcd.com/atom.xml', title: 'xkcd', about: 'A web comic of science and language' },
];

const same = (a: Choice, b: Choice) => a.kind === b.kind && a.id === b.id;

export function ReadView({ rss }: { rss: Rss }) {
  const { library, heads, choice, setChoice } = rss;
  const [query, setQuery] = useState('');
  const [unread, setUnread] = useState(false);
  const [oldest, setOldest] = useState(false);
  const [open, setOpen] = useState('');
  const [panel, setPanel] = useState<'' | 'add' | 'feed' | 'filters'>('');
  const search = useRef<HTMLInputElement>(null);
  const counts = useMemo(() => unreadCounts(library, heads), [library, heads]);
  const list = useMemo(() => choose(library, heads, choice, { query, unread, oldest, stay: open }), [library, heads, choice, query, unread, oldest, open]);
  const at = list.findIndex((h) => `${h.feed} ${h.id}` === open);
  const head = at < 0 ? heads.find((h) => `${h.feed} ${h.id}` === open) : list[at];
  const chosenFeed = choice.kind === 'feed' ? library.feeds.find((f) => f.id === choice.id) : undefined;

  const mark = (which: readonly Head[], patch: Partial<Head>) => {
    const keys = new Set(which.map((h) => `${h.feed} ${h.id}`));
    rss.setHeads((all) => all.map((h) => (keys.has(`${h.feed} ${h.id}`) ? { ...h, ...patch } : h)));
  };
  const show = (h: Head | undefined) => {
    if (!h) return;
    setOpen(`${h.feed} ${h.id}`);
    if (!h.read) mark([h], { read: true });
  };
  const keys = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    const act: Record<string, () => void> = {
      j: () => show(list[at + 1] ?? (at < 0 ? list[0] : undefined)),
      k: () => show(list[at - 1]),
      s: () => head && mark([head], { star: !head.star }),
      m: () => head && mark([head], { read: !head.read }),
      o: () => head?.link && void openLink(head.link),
      r: () => void rss.update(),
      '/': () => search.current?.focus(),
    };
    const go = act[e.key];
    if (!go) return;
    e.preventDefault();
    go();
  };

  const folders = [...new Set(library.feeds.map((f) => f.folder))].sort((a, b) => a.localeCompare(b));
  const tags = [...new Set(heads.flatMap((h) => h.tags))].sort((a, b) => a.localeCompare(b));
  const entry = (c: Choice, label: string, count: number, more: { title?: string; problem?: string; indent?: boolean } = {}) => (
    <li key={`${c.kind} ${c.id}`}>
      <button
        type="button"
        class={`rs-entry${more.indent ? ' is-in' : ''}`}
        aria-current={same(c, choice) ? 'true' : undefined}
        title={more.problem || more.title}
        onClick={() => {
          setChoice(c);
          if (panel === 'feed' && c.kind !== 'feed') setPanel('');
        }}
      >
        <span class="rs-entry-name">{label}</span>
        {more.problem && <span class="rs-problem">problem</span>}
        {count > 0 && <span class="rs-count">{count}</span>}
      </button>
    </li>
  );

  if (!library.feeds.length && panel !== 'add')
    return (
      <div class="rs-page">
        <h2 class="rs-h">Nothing to read yet</h2>
        <p>Add a site you like. RSS Studio finds its feed, brings you what is new, and keeps it on this computer.</p>
        <div class="rs-row">
          <button type="button" class="button button-primary" onClick={() => setPanel('add')}>
            Add a feed
          </button>
          <ImportButton rss={rss} />
        </div>
        <h2 class="rs-h">A few to begin with</h2>
        <ul class="rs-starters">
          {STARTERS.map((s) => (
            <li key={s.url}>
              <span>
                <strong>{s.title}</strong>
                <span class="is-muted">{s.about}</span>
              </span>
              <button type="button" class="button button-small" aria-label={`Add ${s.title}`} onClick={() => rss.subscribe([{ url: s.url, title: s.title }])}>
                Add
              </button>
            </li>
          ))}
        </ul>
      </div>
    );

  return (
    <div class={`rs-reader${head ? ' has-open' : ''}`} onKeyDown={keys}>
      <nav class="rs-feeds" aria-label="Feeds">
        <div class="rs-row">
          <button type="button" class="button button-primary button-small" aria-expanded={panel === 'add'} onClick={() => setPanel(panel === 'add' ? '' : 'add')}>
            Add
          </button>
          {rss.updating ? (
            <button type="button" class="button button-small" onClick={rss.stop}>
              Stop ({rss.updating.done}/{rss.updating.all})
            </button>
          ) : (
            <button type="button" class="button button-small" onClick={() => void rss.update()}>
              Update all
            </button>
          )}
        </div>
        <div class="rs-tree" {...scrollRegion('List of feeds')}>
          <ul>
            {entry({ kind: 'all', id: '' }, 'Everything', counts.all)}
            {entry({ kind: 'today', id: '' }, 'Today', counts.today)}
            {entry({ kind: 'star', id: '' }, 'Starred', counts.star)}
            {library.saved.map((s) => entry({ kind: 'saved', id: s.id }, s.name, 0, { title: s.query }))}
            {tags.map((t) => entry({ kind: 'tag', id: t }, `# ${t}`, heads.filter((h) => !h.read && h.tags.includes(t)).length))}
            {folders.map((folder) => {
              const own = library.feeds.filter((f) => f.folder === folder).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
              return [
                folder ? entry({ kind: 'folder', id: folder }, folder, counts.folder.get(folder) ?? 0) : null,
                ...own.map((f) => entry({ kind: 'feed', id: f.id }, nameOf(f), counts.feed.get(f.id) ?? 0, { title: f.url, problem: f.problem, indent: !!folder })),
              ];
            })}
          </ul>
        </div>
        <div class="rs-row">
          <ImportButton rss={rss} small />
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              void attempt(async () => {
                await saveFile(
                  'feeds.opml',
                  writeOpml(
                    'My feeds',
                    library.feeds.map((f) => ({ title: nameOf(f), url: f.url, home: f.home, folder: f.folder })),
                  ),
                  'text/x-opml',
                );
              })
            }
          >
            Export
          </button>
          <button type="button" class="button button-small" aria-expanded={panel === 'filters'} onClick={() => setPanel(panel === 'filters' ? '' : 'filters')}>
            Rules
          </button>
        </div>
      </nav>

      {panel === 'add' ? (
        <AddFeed rss={rss} close={() => setPanel('')} />
      ) : panel === 'filters' ? (
        <Filters rss={rss} close={() => setPanel('')} />
      ) : panel === 'feed' && chosenFeed ? (
        <FeedSettings key={chosenFeed.id} rss={rss} feed={chosenFeed} close={() => setPanel('')} />
      ) : (
        <>
          <section class="rs-list" aria-label="Articles">
            <div class="rs-row">
              <input
                ref={search}
                class="input rs-search"
                type="search"
                aria-label="Search"
                placeholder="Search: words, author:, is:unread…"
                value={query}
                onInput={(e) => setQuery(e.currentTarget.value)}
              />
              {query.trim() && (
                <button
                  type="button"
                  class="button button-small"
                  onClick={() => {
                    const saved = { id: uid(), name: query.trim().slice(0, 40), query: query.trim() };
                    rss.setLibrary((l) => ({ ...l, saved: [...l.saved, saved] }));
                    setChoice({ kind: 'saved', id: saved.id });
                    setQuery('');
                  }}
                >
                  Keep
                </button>
              )}
            </div>
            <div class="rs-row rs-list-bar">
              <label class="check">
                <input type="checkbox" checked={unread} onChange={(e) => setUnread(e.currentTarget.checked)} />
                Unread only
              </label>
              <label class="check">
                <input type="checkbox" checked={oldest} onChange={(e) => setOldest(e.currentTarget.checked)} />
                Oldest first
              </label>
              <span class="rs-gap" />
              {chosenFeed && (
                <button type="button" class="button button-small" onClick={() => setPanel('feed')}>
                  Settings
                </button>
              )}
              {choice.kind === 'saved' && (
                <button
                  type="button"
                  class="button button-small"
                  onClick={() => {
                    rss.setLibrary((l) => ({ ...l, saved: l.saved.filter((s) => s.id !== choice.id) }));
                    setChoice({ kind: 'all', id: '' });
                  }}
                >
                  Remove this search
                </button>
              )}
              <button type="button" class="button button-small" disabled={!list.some((h) => !h.read)} onClick={() => mark(list, { read: true })}>
                Mark all read
              </button>
            </div>
            {chosenFeed?.problem && <p class="tool-note is-error">{chosenFeed.problem}</p>}
            <ArticleList list={list} open={open} at={at} library={rss} show={show} empty={query ? 'Nothing matches.' : unread ? 'All read.' : rss.updating ? 'Fetching…' : 'Nothing here yet.'} />
          </section>
          {head ? (
            <Article
              key={open}
              rss={rss}
              head={head}
              back={() => setOpen('')}
              mark={(patch) => mark([head], patch)}
              next={() => show(list[at + 1])}
              previous={() => show(list[at - 1])}
              more={{ next: at >= 0 && at < list.length - 1, previous: at > 0 }}
            />
          ) : (
            <section class="rs-article rs-none" aria-label="Article">
              <p class="is-muted">Choose an article. J and K go through them, S stars, M marks as unread, O opens the page.</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** Only the rows in sight are drawn, so lists of thousands stay quick. */
function ArticleList({ list, open, at, library, show, empty }: { list: readonly Head[]; open: string; at: number; library: Rss; show: (h: Head) => void; empty: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(700);
  useEffect(() => {
    const e = box.current;
    if (!e) return;
    const watch = new ResizeObserver(() => setHeight(e.clientHeight));
    watch.observe(e);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const e = box.current;
    if (!e || at < 0) return;
    if (at * ROW < e.scrollTop) e.scrollTop = at * ROW;
    else if ((at + 1) * ROW > e.scrollTop + e.clientHeight) e.scrollTop = (at + 1) * ROW - e.clientHeight;
  }, [at]);
  const names = useMemo(() => new Map(library.library.feeds.map((f) => [f.id, nameOf(f)])), [library.library.feeds]);
  const from = Math.max(0, Math.floor(top / ROW) - 6);
  const to = Math.min(list.length, Math.ceil((top + height) / ROW) + 6);
  return (
    <div ref={box} class="rs-rows" {...scrollRegion('List of articles')} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
      {list.length ? (
        <ul style={{ height: `${list.length * ROW}px` }}>
          {list.slice(from, to).map((h, i) => {
            const key = `${h.feed} ${h.id}`;
            return (
              <li key={key} style={{ top: `${(from + i) * ROW}px`, height: `${ROW}px` }} aria-setsize={list.length} aria-posinset={from + i + 1}>
                <button type="button" class={`rs-item${h.read ? '' : ' is-new'}`} aria-current={key === open ? 'true' : undefined} onClick={() => show(h)}>
                  <span class="rs-item-title">
                    {h.star && <span class="rs-star">★ </span>}
                    {h.title}
                  </span>
                  <span class="rs-item-lead">{h.lead}</span>
                  <span class="rs-item-meta">
                    <span class="rs-item-feed">{names.get(h.feed)}</span>
                    {h.media && <span>{h.media === 'audio' ? 'sound' : h.media === 'video' ? 'film' : 'file'}</span>}
                    <time dateTime={new Date(h.date).toISOString()}>{ago(h.date)}</time>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p class="is-muted rs-empty">{empty}</p>
      )}
    </div>
  );
}

const pictures = new Map<string, Promise<string>>();
/** A picture fetched by the app (the page itself may load nothing), kept for this visit. */
export function pictureOf(url: string): Promise<string> {
  let got = pictures.get(url);
  if (!got) {
    got = netFor(url)
      .http({ url, timeoutMs: 30_000, maxBody: 8_000_000, headers: [['Accept', 'image/*']] })
      .then(async (r) => {
        if (r.status < 200 || r.status > 299) throw new Error(`HTTP ${r.status}`);
        const bytes = await bodyBytes(r);
        const type = r.headers.find(([k]) => k === 'content-type')?.[1].split(';')[0] ?? '';
        return URL.createObjectURL(
          new Blob([bytes as BlobPart], { type: /^image\//.test(type) ? type : /^\s*<(\?xml|svg)/.test(new TextDecoder().decode(bytes.slice(0, 200))) ? 'image/svg+xml' : 'image/jpeg' }),
        );
      });
    pictures.set(url, got);
    got.catch(() => pictures.delete(url));
    if (pictures.size > 300) {
      const [old, blob] = [...pictures.entries()][0];
      pictures.delete(old);
      void blob.then((b) => URL.revokeObjectURL(b));
    }
  }
  return got;
}

function Article(props: { rss: Rss; head: Head; back: () => void; mark: (patch: Partial<Head>) => void; next: () => void; previous: () => void; more: { next: boolean; previous: boolean } }) {
  const { rss, head, mark } = props;
  const feed = rss.library.feeds.find((f) => f.id === head.feed);
  const [text, setText] = useState<Text | null>(null);
  const [whole, setWhole] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState('');
  const [playing, setPlaying] = useState<{ url: string; from: string; film: boolean } | null>(null);
  const [tag, setTag] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLElement>(null);

  useEffect(() => {
    let live = true;
    void rss.textsOf(head.feed).then((all) => {
      if (!live) return;
      const own = all[head.id] ?? { content: '', summary: '', enclosures: [] };
      setText(own);
      if (feed?.whole && !own.whole && head.link) void take(own);
      else if (feed?.whole && own.whole) setWhole(true);
    });
    return () => {
      live = false;
    };
  }, []);
  const take = async (own: Text) => {
    setBusy(true);
    setWrong('');
    try {
      const page = await fetchPage(head.link);
      if (page.status > 299) throw new Error(`The site answered HTTP ${page.status}.`);
      const got = readable(page.text, page.url);
      if (!got) throw new Error('No article could be made out on the page.');
      setText({ ...own, whole: got.content });
      setWhole(true);
      await rss.setText(head.feed, head.id, { whole: got.content });
      if (!head.author && got.author) mark({ author: got.author });
    } catch (error) {
      setWrong((error as Error).message ?? String(error));
    } finally {
      setBusy(false);
    }
  };

  const html = useMemo(() => (text ? cleanArticle((whole && text.whole) || text.content || text.summary, head.link || feed?.home || feed?.url || '') : ''), [text, whole]);
  // Pictures are fetched as they come into sight.
  useEffect(() => {
    const root = body.current;
    if (!root || !rss.library.pictures) return;
    const see = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          see.unobserve(e.target);
          const img = e.target as HTMLImageElement;
          pictureOf(img.dataset.picture ?? '').then(
            (blob) => {
              img.src = blob;
              delete img.dataset.picture;
            },
            () => img.classList.add('is-missing'),
          );
        }
      },
      { rootMargin: '600px' },
    );
    for (const img of root.querySelectorAll('img[data-picture]')) see.observe(img);
    return () => see.disconnect();
  }, [html, rss.library.pictures]);

  const follow = (target: EventTarget | null) => {
    const link = (target as HTMLElement | null)?.closest<HTMLElement>('[data-link]')?.dataset.link;
    if (link) void openLink(link);
    return !!link;
  };
  const media = (text?.enclosures ?? []).filter((e) => !e.kind.startsWith('image/'));
  return (
    <article ref={top} class="rs-article" {...scrollRegion('Article')}>
      <div class="rs-row rs-article-bar">
        <button type="button" class="button button-small rs-back" onClick={props.back}>
          Back
        </button>
        <button type="button" class="button button-small" aria-label="Previous article" disabled={!props.more.previous} onClick={props.previous}>
          ↑
        </button>
        <button type="button" class="button button-small" aria-label="Next article" disabled={!props.more.next} onClick={props.next}>
          ↓
        </button>
        <button type="button" class="button button-small" aria-pressed={head.star} onClick={() => mark({ star: !head.star })}>
          {head.star ? '★ Starred' : '☆ Star'}
        </button>
        <button type="button" class="button button-small" onClick={() => mark({ read: !head.read })}>
          {head.read ? 'Mark unread' : 'Mark read'}
        </button>
        {head.link && (
          <>
            <button
              type="button"
              class="button button-small"
              disabled={busy || !text}
              aria-pressed={whole}
              onClick={() => (whole ? setWhole(false) : text?.whole ? setWhole(true) : text && void take(text))}
            >
              {busy ? 'Fetching…' : 'Whole article'}
            </button>
            <button type="button" class="button button-small" onClick={() => void openLink(head.link)}>
              Open the page
            </button>
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                void attempt(async () => {
                  await copyText(head.link);
                  notify('The link was copied.');
                })
              }
            >
              Copy link
            </button>
          </>
        )}
      </div>
      {wrong && <p class="tool-note is-error">{wrong}</p>}
      <h2 class="rs-title">{head.title}</h2>
      <p class="rs-byline">
        <span>{nameOf(feed)}</span>
        {head.author && <span>{head.author}</span>}
        <time dateTime={new Date(head.date).toISOString()}>{when(head.date)}</time>
      </p>
      <div class="rs-tags">
        {head.tags.map((t) => (
          <button key={t} type="button" class="rs-tag" aria-label={`Remove the tag ${t}`} onClick={() => mark({ tags: head.tags.filter((x) => x !== t) })}>
            {t} <Icon name="close" size={10} />
          </button>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const t = tag.trim();
            if (t && !head.tags.includes(t)) mark({ tags: [...head.tags, t] });
            setTag('');
          }}
        >
          <input class="input rs-tag-new" aria-label="Add a tag" placeholder="Add a tag" value={tag} onInput={(e) => setTag(e.currentTarget.value)} />
        </form>
      </div>
      {playing &&
        (playing.film ? (
          // biome-ignore lint/a11y/useMediaCaption: films from feeds come without captions.
          <video class="rs-player" src={playing.url} controls autoPlay />
        ) : (
          // biome-ignore lint/a11y/useMediaCaption: sounds from feeds come without captions.
          <audio class="rs-player" src={playing.url} controls autoPlay />
        ))}
      {media.length > 0 && (
        <ul class="rs-media">
          {media.map((e) => {
            const film = /^video\//.test(e.kind) || /\.(mp4|webm|mkv|mov)(\?|$)/i.test(e.url);
            const sound = /^audio\//.test(e.kind) || /\.(mp3|m4a|ogg|opus|wav|aac)(\?|$)/i.test(e.url);
            const name = decodeURIComponent(/([^/?#]+)(?:[?#].*)?$/.exec(e.url)?.[1] ?? 'file');
            return (
              <li key={e.url}>
                <span>
                  {name}
                  {e.length > 0 && <span class="is-muted"> {(e.length / 1e6).toFixed(1)} MB</span>}
                </span>
                {(film || sound) && hubAvailable() && (
                  <button
                    type="button"
                    class="button button-small"
                    aria-label={`Play ${name}`}
                    onClick={() => void attempt(async () => setPlaying({ url: await mediaAddress(e.url), from: e.url, film }))}
                  >
                    Play
                  </button>
                )}
                <button type="button" class="button button-small" aria-label={`Open ${name}`} onClick={() => void openLink(e.url)}>
                  Open
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div
        ref={body}
        class="rs-body"
        onClick={(e) => follow(e.target) && e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && follow(e.target)) e.preventDefault();
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {text && !html && <p class="is-muted">The feed gives only the title. “Whole article” fetches the page.</p>}
      <label class="rs-note">
        Note
        <textarea class="input" rows={2} value={text?.note ?? ''} onChange={(e) => void rss.setText(head.feed, head.id, { note: e.currentTarget.value })} />
      </label>
    </article>
  );
}

function ImportButton({ rss, small }: { rss: Rss; small?: boolean }) {
  return (
    <button
      type="button"
      class={`button${small ? ' button-small' : ''}`}
      onClick={() =>
        void attempt(async () => {
          const f = await pickFile('.opml,.xml');
          if (!f) return;
          const list = readOpml(await readTextFile(f));
          rss.subscribe(list.map((x) => ({ url: x.url, title: x.title, home: x.home, folder: x.folder })));
          notify(`${list.length} feeds were in the list.`);
        })
      }
    >
      {small ? 'Import' : 'Import a list (OPML)'}
    </button>
  );
}

function AddFeed({ rss, close }: { rss: Rss; close: () => void }) {
  const [typed, setTyped] = useState('');
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState('');
  const [wrong, setWrong] = useState('');
  const [found, setFound] = useState<FoundFeed[] | null>(null);
  const folders = [...new Set(rss.library.feeds.map((f) => f.folder))].filter(Boolean);
  const have = new Set(rss.library.feeds.map((f) => f.url));

  const look = async () => {
    setWrong('');
    setFound(null);
    const url = addressOf(typed);
    if (!url) return setWrong('Type the address of a site or a feed, such as example.org.');
    setBusy('Looking…');
    try {
      const page = await fetchPage(url);
      if (page.status > 299) throw new Error(`The site answered HTTP ${page.status}.`);
      try {
        const feed = parseFeed(page.text, page.url);
        return setFound([{ url: page.url, title: feed.title, how: 'named by the page' }]);
      } catch {
        /* A page: its feeds are looked for. */
      }
      const list = [...feedsOnPage(page.text, page.url), ...knownFeeds(page.url)].filter((f, i, all) => all.findIndex((x) => x.url === f.url) === i);
      if (list.length) return setFound(list);
      setBusy('Trying the usual places…');
      for (const guess of usualFeeds(page.url)) {
        try {
          const got = await fetchPage(guess.url);
          if (got.status > 299) continue;
          const feed = parseFeed(got.text, got.url);
          return setFound([{ ...guess, url: got.url, title: feed.title }]);
        } catch {
          /* Not here. */
        }
      }
      setFound([]);
    } catch (error) {
      const known = knownFeeds(url);
      if (known.length) setFound(known);
      else setWrong((error as Error).message ?? String(error));
    } finally {
      setBusy('');
    }
  };
  return (
    <section class="rs-page rs-panel" aria-label="Add a feed">
      <h2 class="rs-h">Add a feed</h2>
      <form
        class="rs-row"
        onSubmit={(e) => {
          e.preventDefault();
          void look();
        }}
      >
        <label class="rs-grow">
          Address of a site or a feed
          <input class="input" value={typed} placeholder="example.org" onInput={(e) => setTyped(e.currentTarget.value)} />
        </label>
        <label>
          Folder
          <input class="input" list="rs-folders" value={folder} placeholder="none" onInput={(e) => setFolder(e.currentTarget.value)} />
          <datalist id="rs-folders">
            {folders.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </label>
        <button type="submit" class="button button-primary" disabled={!!busy}>
          {busy || 'Find feeds'}
        </button>
        <button type="button" class="button" onClick={close}>
          Close
        </button>
      </form>
      {wrong && <p class="tool-note is-error">{wrong}</p>}
      {found && !found.length && (
        <p class="tool-note">
          This site names no feed.{' '}
          <button type="button" class="button button-small" onClick={() => rss.go('make')}>
            Make one from the page
          </button>
        </p>
      )}
      {!!found?.length && (
        <ul class="rs-found">
          {found.map((f) => (
            <li key={f.url}>
              <span>
                <strong>{f.title || f.url}</strong>
                <span class="is-muted">{f.url}</span>
                <span class="is-muted">{f.how}</span>
              </span>
              <button
                type="button"
                class="button button-small"
                aria-label={`Add ${f.title || f.url}`}
                disabled={have.has(f.url)}
                onClick={() => {
                  const [id] = rss.subscribe([{ url: f.url, title: f.title, folder: folder.trim() }]);
                  rss.setChoice({ kind: 'feed', id });
                  close();
                }}
              >
                {have.has(f.url) ? 'You have it' : 'Add'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FeedSettings({ rss, feed, close }: { rss: Rss; feed: Subscription; close: () => void }) {
  const set = (patch: Partial<Subscription>) => rss.setLibrary((l) => ({ ...l, feeds: l.feeds.map((f) => (f.id === feed.id ? { ...f, ...patch } : f)) }));
  return (
    <section class="rs-page rs-panel" aria-label="Settings of the feed">
      <h2 class="rs-h">{nameOf(feed)}</h2>
      <div class="rs-fields">
        <label>
          Name
          <input class="input" value={feed.name} placeholder={feed.title} onInput={(e) => set({ name: e.currentTarget.value })} />
        </label>
        <label>
          Folder
          <input class="input" value={feed.folder} placeholder="none" onChange={(e) => set({ folder: e.currentTarget.value.trim() })} />
        </label>
        <label>
          Address
          <input class="input" value={feed.url} onChange={(e) => set({ url: e.currentTarget.value.trim(), etag: '', modified: '' })} />
        </label>
        <label>
          Look for news every
          <select class="input" value={String(feed.every)} onChange={(e) => set({ every: Number(e.currentTarget.value) })}>
            <option value="0">as usual ({rss.library.every} minutes)</option>
            <option value="10">10 minutes</option>
            <option value="60">hour</option>
            <option value="360">6 hours</option>
            <option value="1440">day</option>
          </select>
        </label>
        <label class="check">
          <input type="checkbox" checked={feed.whole} onChange={(e) => set({ whole: e.currentTarget.checked })} />
          Fetch the whole article from the page when I open one
        </label>
        <label class="check">
          <input type="checkbox" checked={feed.paused} onChange={(e) => set({ paused: e.currentTarget.checked })} />
          Do not update it for now
        </label>
      </div>
      {feed.problem && <p class="tool-note is-error">{feed.problem}</p>}
      <p class="is-muted">{feed.at ? `Read ${ago(feed.at)}.` : 'Not read yet.'}</p>
      <div class="rs-row">
        <button type="button" class="button" onClick={() => void rss.update([feed.id])}>
          Update now
        </button>
        <button
          type="button"
          class="button"
          onClick={() =>
            void attempt(async () => {
              const got = await fetchPage(feed.url);
              rss.check({ name: nameOf(feed), text: got.text, url: got.url, type: got.kind });
            })
          }
        >
          Check it for mistakes
        </button>
        {feed.home && (
          <button type="button" class="button" onClick={() => void openLink(feed.home)}>
            Open the site
          </button>
        )}
        <Sure class="button button-danger" sure="Remove it and its articles?" onConfirm={() => rss.remove([feed.id])}>
          Unsubscribe
        </Sure>
        <button type="button" class="button button-primary" onClick={close}>
          Done
        </button>
      </div>
    </section>
  );
}

function Filters({ rss, close }: { rss: Rss; close: () => void }) {
  const { library, setLibrary } = rss;
  const set = (id: string, patch: Partial<Filter>) => setLibrary((l) => ({ ...l, filters: l.filters.map((f) => (f.id === id ? { ...f, ...patch } : f)) }));
  return (
    <section class="rs-page rs-panel" aria-label="Rules">
      <h2 class="rs-h">Rules for what arrives</h2>
      <p class="is-muted">They look at new articles as they come in.</p>
      <ul class="rs-rules">
        {library.filters.map((f, n) => (
          <li key={f.id}>
            <span>When</span>
            <select class="input" aria-label={`Rule ${n + 1}: part`} value={f.field} onChange={(e) => set(f.id, { field: e.currentTarget.value as Filter['field'] })}>
              <option value="any">anything</option>
              <option value="title">the title</option>
              <option value="text">the text</option>
              <option value="author">the author</option>
              <option value="category">a category</option>
              <option value="link">the link</option>
            </select>
            <select class="input" aria-label={`Rule ${n + 1}: how`} value={f.how} onChange={(e) => set(f.id, { how: e.currentTarget.value as Filter['how'] })}>
              <option value="contains">contains</option>
              <option value="word">has the word</option>
              <option value="is">is</option>
              <option value="starts">begins with</option>
              <option value="regex">matches the pattern</option>
            </select>
            <input class="input" aria-label={`Rule ${n + 1}: words`} value={f.value} onInput={(e) => set(f.id, { value: e.currentTarget.value })} />
            <span>in</span>
            <select class="input" aria-label={`Rule ${n + 1}: feed`} value={f.feed} onChange={(e) => set(f.id, { feed: e.currentTarget.value })}>
              <option value="">every feed</option>
              {library.feeds.map((x) => (
                <option key={x.id} value={x.id}>
                  {nameOf(x)}
                </option>
              ))}
            </select>
            <select class="input" aria-label={`Rule ${n + 1}: what to do`} value={f.act} onChange={(e) => set(f.id, { act: e.currentTarget.value as Filter['act'] })}>
              <option value="read">mark it read</option>
              <option value="star">star it</option>
              <option value="tag">tag it</option>
              <option value="drop">leave it out</option>
            </select>
            {f.act === 'tag' && <input class="input" aria-label={`Rule ${n + 1}: tag`} placeholder="tag" value={f.tag} onInput={(e) => set(f.id, { tag: e.currentTarget.value })} />}
            <button type="button" class="button button-small" aria-label={`Remove rule ${n + 1}`} onClick={() => setLibrary((l) => ({ ...l, filters: l.filters.filter((x) => x.id !== f.id) }))}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <div class="rs-row">
        <button
          type="button"
          class="button"
          onClick={() => setLibrary((l) => ({ ...l, filters: [...l.filters, { id: uid(), feed: '', folder: '', field: 'any', how: 'contains', value: '', act: 'star', tag: '' }] }))}
        >
          Add a rule
        </button>
      </div>
      <h2 class="rs-h">For all feeds</h2>
      <div class="rs-fields">
        <label>
          Look for news every
          <select class="input" value={String(library.every)} onChange={(e) => setLibrary((l) => ({ ...l, every: Number(e.currentTarget.value) }))}>
            <option value="10">10 minutes</option>
            <option value="30">30 minutes</option>
            <option value="60">hour</option>
            <option value="360">6 hours</option>
            <option value="1440">day</option>
          </select>
        </label>
        <label>
          Articles kept for each feed
          <select class="input" value={String(library.keep)} onChange={(e) => setLibrary((l) => ({ ...l, keep: Number(e.currentTarget.value) }))}>
            {[100, 300, 1000, 3000].map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label class="check">
          <input type="checkbox" checked={library.pictures} onChange={(e) => setLibrary((l) => ({ ...l, pictures: e.currentTarget.checked }))} />
          Load pictures (their sites then see this computer’s address)
        </label>
      </div>
      <div class="rs-row">
        <button type="button" class="button button-primary" onClick={close}>
          Done
        </button>
      </div>
    </section>
  );
}
