/** RSS Studio: feeds made here — mixed from others, taken from pages that have none, or written by hand. */
import { marked } from 'marked';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { cleanHtml } from '../../lib/podcast/notes';
import { addressOf } from '../../lib/rss/find';
import { type Built, newRecipe, newRule, type PageRules, type Recipe, type Rule, type Source, slugOf } from '../../lib/rss/model';
import { itemFrom, noRules, type PickPage, pageItems, pageTitle, partFrom, pickPage, type Suggestion, suggestRules, USUAL } from '../../lib/rss/page';
import { nameOf } from '../../lib/rss/reader';
import { newWritten, toAtom, toJsonFeed, toRss, type WrittenFeed, type WrittenItem } from '../../lib/rss/write';
import { openLink, saveFile } from '../../platform';
import { hubAddresses, hubAvailable, hubMake, hubSaveRecipes, hubWriteFeed } from '../../platform/hub';
import { scrollRegion } from '../../ui/a11y';
import { attempt, notify } from '../../ui/toast';
import { CopyAddress } from './_hub';
import { ago, type Made, type Rss } from './_rs-state';
import { Segmented, Sure } from './_shared';
import { fetchPage } from './rss-studio';

const KINDS = [
  { value: 'xml', label: 'RSS' },
  { value: 'atom', label: 'Atom' },
  { value: 'json', label: 'JSON Feed' },
] as const;
type Kind = (typeof KINDS)[number]['value'];

/** What can be served as it is; the rest waits until it is finished. */
const complete = (m: Made): boolean => !!m.recipe.title.trim() && (m.written ? true : m.recipe.sources.some((s) => /^https?:\/\//.test(s.url)));

const htmlOf = (text: string): string => cleanHtml(marked.parse(text, { async: false, gfm: true, breaks: true }) as string);
/** The text of an article written here is Markdown; the feed carries HTML. */
export const finished = (f: WrittenFeed): WrittenFeed => ({ ...f, items: [...f.items].sort((a, b) => (b.date ?? 0) - (a.date ?? 0)).map((i) => ({ ...i, content: htmlOf(i.content) })) });

const asWritten = (r: Recipe, b: Built): WrittenFeed =>
  newWritten({
    title: r.title,
    description: r.description,
    link: r.home || b.feed.link,
    language: '',
    items: b.feed.items.map((i) => ({ ...i, title: r.label && i.source ? `${i.source}: ${i.title}` : i.title })),
  });
const write = (f: WrittenFeed, kind: Kind, self: string): string => (kind === 'xml' ? toRss(f, { self }) : kind === 'atom' ? toAtom(f, { self }) : toJsonFeed(f, { self }));

export function MakeView({ rss }: { rss: Rss }) {
  const { made, setMade } = rss;
  const [chosen, setChosen] = useState(made[0]?.recipe.slug ?? '');
  const [wrong, setWrong] = useState('');
  const current = made.find((m) => m.recipe.slug === chosen);
  const taken = made.map((m) => m.recipe.slug);

  // The server gets what is finished, a moment after the last change, and also when this view is left before that.
  const waiting = useRef<(() => void) | null>(null);
  useEffect(() => () => waiting.current?.(), []);
  useEffect(() => {
    if (!hubAvailable()) return;
    const send = () => {
      waiting.current = null;
      const ready = made.filter(complete);
      const files = ready.filter((m) => m.written);
      Promise.all(
        files.map((m) => {
          const f = finished(m.written as WrittenFeed);
          const self = (ext: string) => `{{base}}/feeds/${m.recipe.slug}.${ext}`;
          return hubWriteFeed(m.recipe.slug, { xml: write(f, 'xml', self('xml')), atom: write(f, 'atom', self('atom')), json: write(f, 'json', self('json')) });
        }),
      )
        .then(() => hubSaveRecipes(ready.map((m) => m.recipe)))
        .then(
          () => setWrong(''),
          (error) => setWrong(String((error as Error).message ?? error)),
        );
    };
    const timer = setTimeout(send, 700);
    waiting.current = send;
    return () => clearTimeout(timer);
  }, [made]);

  const add = (m: Omit<Made, 'recipe'> & { recipe: Partial<Recipe> }) => {
    const slug = slugOf(m.recipe.title || 'feed', taken);
    setMade((all) => [...all, { recipe: newRecipe({ ...m.recipe, slug }), written: m.written }]);
    setChosen(slug);
  };
  const change = (next: (m: Made) => Made) => setMade((all) => all.map((m) => (m.recipe.slug === chosen ? next(m) : m)));

  return (
    <div class="rs-make">
      <nav class="rs-feeds" aria-label="Feeds made here">
        <ul class="rs-tree">
          {made.map((m) => (
            <li key={m.recipe.slug}>
              <button type="button" class="rs-entry" aria-current={m.recipe.slug === chosen ? 'true' : undefined} onClick={() => setChosen(m.recipe.slug)}>
                <span class="rs-entry-name">{m.recipe.title || 'Without a name'}</span>
                <span class="rs-kind">{m.written ? 'written' : m.recipe.sources.some((s) => s.page) ? 'page' : 'mix'}</span>
              </button>
            </li>
          ))}
        </ul>
        <div class="rs-column">
          <button type="button" class="button button-small" onClick={() => add({ recipe: { title: made.length ? '' : 'My mix' }, written: null })}>
            Join and filter feeds
          </button>
          <button type="button" class="button button-small" onClick={() => add({ recipe: { title: '', sources: [{ url: '', name: '', page: noRules() }], every: 60 }, written: null })}>
            From a page without a feed
          </button>
          <button type="button" class="button button-small" onClick={() => add({ recipe: { title: '', kind: 'written' }, written: newWritten() })}>
            Write one by hand
          </button>
        </div>
        {wrong && <p class="tool-note is-error">{wrong}</p>}
      </nav>
      {current ? (
        <Editor
          key={current.recipe.slug}
          rss={rss}
          made={current}
          change={change}
          remove={() => {
            setMade((all) => all.filter((m) => m.recipe.slug !== chosen));
            setChosen(made.find((m) => m.recipe.slug !== chosen)?.recipe.slug ?? '');
          }}
          rename={(slug) => {
            setMade((all) => all.map((m) => (m.recipe.slug === chosen ? { ...m, recipe: { ...m.recipe, slug } } : m)));
            setChosen(slug);
          }}
          taken={taken}
        />
      ) : (
        <div class="rs-page">
          <h2 class="rs-h">Make a feed</h2>
          <p>
            Join several feeds into one and keep only what matters; make a feed from a page that has none, or have it tell you when a page changes; or write one yourself, for a museum’s news or a
            class. Any feed reader, website or screen can then use it.
          </p>
        </div>
      )}
    </div>
  );
}

function Editor({
  rss,
  made,
  change,
  remove,
  rename,
  taken,
}: {
  rss: Rss;
  made: Made;
  change: (next: (m: Made) => Made) => void;
  remove: () => void;
  rename: (slug: string) => void;
  taken: readonly string[];
}) {
  const { recipe, written } = made;
  const set = (patch: Partial<Recipe>) =>
    change((m) => ({
      ...m,
      recipe: { ...m.recipe, ...patch },
      written: m.written ? { ...m.written, title: patch.title ?? m.written.title, description: patch.description ?? m.written.description, link: patch.home ?? m.written.link } : null,
    }));
  const [built, setBuilt] = useState<Built | null>(null);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Kind>('xml');
  const [self, setSelf] = useState('');
  const mix = !written;
  const preview = () =>
    void attempt(async () => {
      setBusy(true);
      try {
        setBuilt(await hubMake(recipe, false));
      } finally {
        setBusy(false);
      }
    });
  const base = rss.hub?.server?.ready ? hubAddresses(rss.hub)[0] : '';
  const save = () =>
    void attempt(async () => {
      const f = written ? finished(written) : built && asWritten(recipe, built);
      if (f) await saveFile(`${recipe.slug}.${kind}`, write(f, kind, self.trim()), kind === 'json' ? 'application/feed+json' : 'application/xml');
    });
  return (
    <div class="rs-editor" {...scrollRegion('Settings of this feed')}>
      <div class="rs-fields">
        <label>
          Title
          <input
            class="input"
            value={recipe.title}
            onInput={(e) => set({ title: e.currentTarget.value })}
            onChange={(e) => {
              // The address follows the first title given.
              if (/^feed(-\d+)?$|^my-mix$/.test(recipe.slug) && e.currentTarget.value.trim())
                rename(
                  slugOf(
                    e.currentTarget.value,
                    taken.filter((t) => t !== recipe.slug),
                  ),
                );
            }}
          />
        </label>
        <label>
          What it is about
          <input class="input" value={recipe.description} onInput={(e) => set({ description: e.currentTarget.value })} />
        </label>
        <label>
          Its web page
          <input class="input" value={recipe.home} placeholder="https://" onInput={(e) => set({ home: e.currentTarget.value })} />
        </label>
      </div>
      {written ? <WrittenEditor feed={written} change={(next) => change((m) => ({ ...m, written: next(m.written ?? newWritten()) }))} /> : <Mixer rss={rss} recipe={recipe} set={set} />}

      <h2 class="rs-h">Use it</h2>
      {base ? (
        <div class="rs-addresses">
          {KINDS.map((k) => (
            <p key={k.value}>
              <span>{k.label}</span> <CopyAddress url={`${base}/feeds/${recipe.slug}.${k.value}`} />
            </p>
          ))}
          <div class="rs-row">
            <button
              type="button"
              class="button button-small"
              onClick={() => {
                const [id] = rss.subscribe([{ url: `http://127.0.0.1:${rss.hub?.server?.port}/feeds/${recipe.slug}.xml`, title: recipe.title }]);
                rss.setChoice({ kind: 'feed', id });
                rss.go('read');
              }}
            >
              Read it here
            </button>
            <button type="button" class="button button-small" onClick={() => void openLink(`${base}/feeds/${recipe.slug}.xml`)}>
              Open it in the browser
            </button>
          </div>
        </div>
      ) : (
        <p class="tool-note">
          {hubAvailable() ? 'Start the server, and any program on this computer or your network can read this feed. ' : 'The desktop app can serve this feed to your network. '}
          {hubAvailable() && (
            <button type="button" class="button button-small" onClick={() => rss.go('server')}>
              Go to the server
            </button>
          )}
        </p>
      )}
      <div class="rs-row">
        <label>
          As a file
          <select class="input" value={kind} onChange={(e) => setKind(e.currentTarget.value as Kind)}>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label class="rs-grow">
          Where the file will be (its own address)
          <input class="input" value={self} placeholder="https://example.org/feed.xml" onInput={(e) => setSelf(e.currentTarget.value)} />
        </label>
        <button type="button" class="button" disabled={!written && !built} onClick={save}>
          Save
        </button>
        {written && (
          <button
            type="button"
            class="button"
            onClick={() => rss.check({ name: recipe.title || 'Your feed', text: write(finished(written), kind, self.trim() || `${base || 'https://example.org'}/feeds/${recipe.slug}.${kind}`) })}
          >
            Check
          </button>
        )}
      </div>

      {mix && (
        <>
          <div class="rs-row">
            <h2 class="rs-h">What is in it</h2>
            <button type="button" class="button button-primary" disabled={busy || !complete({ ...made, recipe: { ...recipe, title: recipe.title || 'x' } }) || !hubAvailable()} onClick={preview}>
              {busy ? 'Fetching…' : 'Try it'}
            </button>
          </div>
          {built?.problems.map((p) => (
            <p key={p} class="tool-note is-error">
              {p}
            </p>
          ))}
          {built && (
            <ul class="rs-preview" data-testid="rs-preview">
              {built.feed.items.slice(0, 40).map((i) => (
                <li key={`${i.sourceUrl} ${i.id}`}>
                  <strong>{recipe.label && i.source ? `${i.source}: ${i.title}` : i.title}</strong>
                  <span class="is-muted">{[i.source, i.author, i.date ? ago(i.date) : 'no date'].filter(Boolean).join(', ')}</span>
                </li>
              ))}
              {!built.feed.items.length && <li class="is-muted">Nothing is left: the rules leave everything out.</li>}
            </ul>
          )}
        </>
      )}
      <div class="rs-row">
        <label class="check">
          <input type="checkbox" checked={recipe.listed} onChange={(e) => set({ listed: e.currentTarget.checked })} />
          Listed on the server’s front page
        </label>
        <span class="rs-gap" />
        <Sure class="button button-danger" sure="Remove this feed?" onConfirm={remove}>
          Remove
        </Sure>
      </div>
    </div>
  );
}

function Mixer({ rss, recipe, set }: { rss: Rss; recipe: Recipe; set: (patch: Partial<Recipe>) => void }) {
  const put = (n: number, patch: Partial<Source>) => set({ sources: recipe.sources.map((s, i) => (i === n ? { ...s, ...patch } : s)) });
  const have = new Set(recipe.sources.map((s) => s.url));
  const folders = [...new Set(rss.library.feeds.map((f) => f.folder))].filter(Boolean);
  const rule = (n: number, patch: Partial<Rule>) => set({ rules: recipe.rules.map((r, i) => (i === n ? { ...r, ...patch } : r)) });
  return (
    <>
      <h2 class="rs-h">Where it comes from</h2>
      <ul class="rs-sources">
        {recipe.sources.map((s, n) => (
          <li key={n}>
            <div class="rs-row">
              <label class="rs-grow">
                {s.page ? 'Page' : 'Feed'}
                <input class="input" value={s.url} placeholder="https://" onChange={(e) => put(n, { url: addressOf(e.currentTarget.value) || e.currentTarget.value.trim() })} />
              </label>
              <label>
                Called
                <input class="input" value={s.name} placeholder="its own title" onInput={(e) => put(n, { name: e.currentTarget.value })} />
              </label>
              <button type="button" class="button button-small" aria-label={`Remove source ${n + 1}`} onClick={() => set({ sources: recipe.sources.filter((_, i) => i !== n) })}>
                Remove
              </button>
            </div>
            {s.page && <PageSource url={s.url} rules={s.page} set={(page) => put(n, { page })} title={(t) => !recipe.title && set({ title: t })} />}
          </li>
        ))}
      </ul>
      <div class="rs-row">
        <button type="button" class="button button-small" onClick={() => set({ sources: [...recipe.sources, { url: '', name: '', page: null }] })}>
          Add a feed
        </button>
        <button type="button" class="button button-small" onClick={() => set({ sources: [...recipe.sources, { url: '', name: '', page: noRules() }] })}>
          Add a page
        </button>
        {rss.library.feeds.length > 0 && (
          <label>
            From those you read
            <select
              class="input"
              value=""
              onChange={(e) => {
                const v = e.currentTarget.value;
                const list = rss.library.feeds.filter((f) => (v.startsWith('/') ? f.folder === v.slice(1) : f.id === v)).filter((f) => !have.has(f.url));
                set({ sources: [...recipe.sources.filter((s) => s.url || s.page), ...list.map((f) => ({ url: f.url, name: nameOf(f), page: null }))] });
                e.currentTarget.value = '';
              }}
            >
              <option value="">choose…</option>
              {folders.map((f) => (
                <option key={f} value={`/${f}`}>
                  All in {f}
                </option>
              ))}
              {rss.library.feeds.map((f) => (
                <option key={f.id} value={f.id}>
                  {nameOf(f)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <h2 class="rs-h">What stays</h2>
      <ul class="rs-rules">
        {recipe.rules.map((r, n) => (
          <li key={n}>
            <select class="input" aria-label={`Rule ${n + 1}: what to do`} value={r.action} onChange={(e) => rule(n, { action: e.currentTarget.value as Rule['action'] })}>
              <option value="keep">Keep only</option>
              <option value="drop">Leave out</option>
              <option value="replace">Replace</option>
            </select>
            <span>{r.action === 'replace' ? 'in' : 'where'}</span>
            <select class="input" aria-label={`Rule ${n + 1}: part`} value={r.field} onChange={(e) => rule(n, { field: e.currentTarget.value as Rule['field'] })}>
              {r.action !== 'replace' && <option value="any">anything</option>}
              <option value="title">the title</option>
              <option value="text">the text</option>
              <option value="author">the author</option>
              <option value="category">a category</option>
              <option value="link">the link</option>
              {r.action !== 'replace' && <option value="source">the source</option>}
            </select>
            <select class="input" aria-label={`Rule ${n + 1}: how`} value={r.how} onChange={(e) => rule(n, { how: e.currentTarget.value as Rule['how'] })}>
              <option value="contains">contains</option>
              <option value="word">has the word</option>
              <option value="is">is</option>
              <option value="starts">begins with</option>
              <option value="regex">matches the pattern</option>
            </select>
            <input class="input" aria-label={`Rule ${n + 1}: words`} value={r.value} onInput={(e) => rule(n, { value: e.currentTarget.value })} />
            {r.action === 'replace' && (
              <>
                <span>by</span>
                <input class="input" aria-label={`Rule ${n + 1}: replacement`} value={r.with} onInput={(e) => rule(n, { with: e.currentTarget.value })} />
              </>
            )}
            <label class="check">
              <input type="checkbox" checked={r.case} onChange={(e) => rule(n, { case: e.currentTarget.checked })} />
              Aa
            </label>
            <button type="button" class="button button-small" aria-label={`Remove rule ${n + 1}`} onClick={() => set({ rules: recipe.rules.filter((_, i) => i !== n) })}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <div class="rs-row">
        <button type="button" class="button button-small" onClick={() => set({ rules: [...recipe.rules, newRule()] })}>
          Add a rule
        </button>
      </div>
      <div class="rs-fields">
        <label>
          At most
          <input class="input" type="number" min={1} max={2000} value={recipe.limit} onChange={(e) => set({ limit: Math.max(1, Math.min(2000, Number(e.currentTarget.value) || 100)) })} />
        </label>
        <label>
          Not older than, in days (0: any age)
          <input class="input" type="number" min={0} max={3650} value={recipe.days} onChange={(e) => set({ days: Math.max(0, Number(e.currentTarget.value) || 0) })} />
        </label>
        <label>
          Looked for every
          <select class="input" value={String(recipe.every)} onChange={(e) => set({ every: Number(e.currentTarget.value) })}>
            {[5, 15, 30, 60, 180, 360, 1440].map((n) => (
              <option key={n} value={String(n)}>
                {n < 60 ? `${n} minutes` : n === 60 ? 'hour' : n === 1440 ? 'day' : `${n / 60} hours`}
              </option>
            ))}
          </select>
        </label>
        <label class="check">
          <input type="checkbox" checked={recipe.dedupe} onChange={(e) => set({ dedupe: e.currentTarget.checked })} />
          The same article once
        </label>
        <label class="check">
          <input type="checkbox" checked={recipe.label} onChange={(e) => set({ label: e.currentTarget.checked })} />
          The source’s name before each title
        </label>
      </div>
    </>
  );
}

const PARTS = [
  { value: 'item', label: 'Item' },
  { value: 'title', label: 'Title' },
  { value: 'link', label: 'Link' },
  { value: 'date', label: 'Date' },
  { value: 'summary', label: 'Text' },
  { value: 'image', label: 'Picture' },
] as const;
type Part = (typeof PARTS)[number]['value'];

function PageSource({ url, rules, set, title }: { url: string; rules: PageRules; set: (r: PageRules) => void; title: (t: string) => void }) {
  const [page, setPage] = useState<{ text: string; url: string; pick: PickPage } | null>(null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState('');
  const [list, setList] = useState<Suggestion[]>([]);
  const [part, setPart] = useState<Part>('item');
  const frame = useRef<HTMLIFrameElement>(null);

  const load = async () => {
    setBusy(true);
    setWrong('');
    try {
      const got = await fetchPage(url);
      if (got.status > 299) throw new Error(`The site answered HTTP ${got.status}.`);
      // The page's own style sheets make it easier to know again.
      const links = [...got.text.matchAll(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*>/gi)].map((m) => /href=["']?([^"'\s>]+)/i.exec(m[0])?.[1] ?? '').filter(Boolean);
      const sheets = await Promise.all(
        links.slice(0, 8).map(async (l) => {
          try {
            const css = await fetchPage(new URL(l.replaceAll('&amp;', '&'), got.url).href);
            return css.status < 300 && css.text.length < 600_000 ? css.text : '';
          } catch {
            return '';
          }
        }),
      );
      const pick = pickPage(got.text, sheets.filter(Boolean));
      setPage({ text: got.text, url: got.url, pick });
      const found = suggestRules(got.text, got.url);
      setList(found);
      title(pageTitle(pick.doc));
      if (!rules.item && !rules.watch && found[0]) set({ ...found[0].rules });
    } catch (error) {
      setWrong((error as Error).message ?? String(error));
    } finally {
      setBusy(false);
    }
  };

  const items = useMemo(() => {
    if (!page || rules.watch || !rules.item) return null;
    try {
      return pageItems(page.text, page.url, rules).items;
    } catch (error) {
      return (error as Error).message;
    }
  }, [page, rules]);

  // Clicks inside the page choose what they fall on.
  const now = useRef({ part, rules, set });
  now.current = { part, rules, set };
  const wire = () => {
    const doc = frame.current?.contentDocument;
    if (!doc || !page) return;
    const at = (e: Event) => (e.target as Element | null)?.closest?.('[data-n]') ?? null;
    doc.addEventListener('mouseover', (e) => {
      for (const o of doc.querySelectorAll('.rs-pick-over')) o.classList.remove('rs-pick-over');
      at(e)?.classList.add('rs-pick-over');
    });
    doc.addEventListener('click', (e) => {
      e.preventDefault();
      const el = page.pick.element(Number(at(e)?.getAttribute('data-n')));
      if (!el) return;
      const { part: p, rules: r, set: put } = now.current;
      if (p === 'item') {
        const selector = itemFrom(page.pick.doc, el);
        if (selector) put({ ...noRules({ item: selector }) });
        else notify('There are not three of these on the page. Click inside one entry of the list.', 'error');
        return;
      }
      if (!r.item) return notify('Choose an item first.', 'error');
      const selector = partFrom(page.pick.doc, r.item, el);
      if (selector) put({ ...r, [p]: selector });
      else notify('That is not inside an item, or not in most of them.', 'error');
    });
    paint();
  };
  const paint = () => {
    const doc = frame.current?.contentDocument;
    if (!doc) return;
    for (const c of ['rs-pick-item', 'rs-pick-part']) for (const o of doc.querySelectorAll(`.${c}`)) o.classList.remove(c);
    try {
      if (!rules.item) return;
      for (const i of doc.querySelectorAll(rules.item)) {
        i.classList.add('rs-pick-item');
        if (part !== 'item') i.querySelector(rules[part] || USUAL[part])?.classList.add('rs-pick-part');
      }
    } catch {
      /* A selector being typed. */
    }
  };
  useEffect(paint, [rules, part, page]);

  return (
    <div class="rs-pagepick">
      <div class="rs-row">
        <button type="button" class="button button-primary" disabled={busy || !/^https?:/.test(url)} onClick={() => void load()}>
          {busy ? 'Fetching…' : page ? 'Fetch it again' : 'Look at the page'}
        </button>
        <label class="check">
          <input type="checkbox" checked={!!rules.watch} onChange={(e) => set({ ...rules, watch: e.currentTarget.checked })} />
          Only tell me when it changes
        </label>
      </div>
      {wrong && <p class="tool-note is-error">{wrong}</p>}
      {list.length > 1 && !rules.watch && (
        <div class="rs-row">
          <span>Lists on this page:</span>
          {list.map((s) => (
            <button key={s.rules.item} type="button" class="button button-small" aria-pressed={s.rules.item === rules.item} onClick={() => set({ ...s.rules })}>
              {s.items.length} × “{s.items[0].title.slice(0, 32)}
              {s.items[0].title.length > 32 ? '…' : ''}”
            </button>
          ))}
        </div>
      )}
      {page && (
        <>
          <div class="rs-row">
            <span>A click on the page chooses the</span>
            <Segmented label="A click chooses" value={part} choices={rules.watch ? [PARTS[0]] : PARTS} onChange={setPart} />
          </div>
          <iframe ref={frame} class="rs-pickframe" title="The page, to choose from" sandbox="allow-same-origin" srcdoc={page.pick.html} onLoad={wire} />
        </>
      )}
      <div class="rs-fields">
        <label>
          {rules.watch ? 'Part to watch (CSS selector; empty for all of it)' : 'Items (CSS selector)'}
          <input class="input input-mono" value={rules.item} placeholder={rules.watch ? 'main' : 'article'} onChange={(e) => set({ ...rules, item: e.currentTarget.value.trim() })} />
        </label>
        {!rules.watch &&
          PARTS.slice(1).map((p) => (
            <label key={p.value}>
              {p.label} in it
              <input class="input input-mono" value={rules[p.value]} placeholder={USUAL[p.value as keyof typeof USUAL]} onChange={(e) => set({ ...rules, [p.value]: e.currentTarget.value.trim() })} />
            </label>
          ))}
      </div>
      {typeof items === 'string' && <p class="tool-note is-error">{items}</p>}
      {Array.isArray(items) && (
        <ul class="rs-preview" data-testid="rs-page-items">
          {items.slice(0, 8).map((i) => (
            <li key={i.id}>
              <strong>{i.title}</strong>
              <span class="is-muted">{[i.link, i.date ? new Date(i.date).toLocaleDateString() : 'no date'].filter(Boolean).join(', ')}</span>
            </li>
          ))}
          <li class="is-muted">{items.length ? `${items.length} items in all.` : 'No items are found this way.'}</li>
        </ul>
      )}
    </div>
  );
}

const local = (at: number | null): string => {
  if (at === null) return '';
  const d = new Date(at);
  return new Date(at - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function WrittenEditor({ feed, change }: { feed: WrittenFeed; change: (next: (f: WrittenFeed) => WrittenFeed) => void }) {
  const [open, setOpen] = useState(feed.items[0]?.id ?? '');
  const set = (patch: Partial<WrittenFeed>) => change((f) => ({ ...f, ...patch }));
  const item = feed.items.find((i) => i.id === open);
  const put = (patch: Partial<WrittenItem>) => change((f) => ({ ...f, items: f.items.map((i) => (i.id === open ? { ...i, ...patch } : i)) }));
  const add = () => {
    const id = `urn:uuid:${crypto.randomUUID()}`;
    change((f) => ({ ...f, items: [{ id, title: '', link: '', date: Date.now(), author: f.author, summary: '', content: '', categories: [], enclosures: [], image: '' }, ...f.items] }));
    setOpen(id);
  };
  const enclosure = item?.enclosures[0];
  return (
    <>
      <div class="rs-fields">
        <label>
          Author
          <input class="input" value={feed.author} onInput={(e) => set({ author: e.currentTarget.value })} />
        </label>
        <label>
          E-mail
          <input class="input" value={feed.email} onInput={(e) => set({ email: e.currentTarget.value })} />
        </label>
        <label>
          Language
          <input class="input" value={feed.language} placeholder="en-IN" onInput={(e) => set({ language: e.currentTarget.value.trim() })} />
        </label>
        <label>
          Picture (address)
          <input class="input" value={feed.image} placeholder="https://" onInput={(e) => set({ image: e.currentTarget.value.trim() })} />
        </label>
        <label>
          Rights
          <input class="input" value={feed.copyright} placeholder={`© ${new Date().getFullYear()}`} onInput={(e) => set({ copyright: e.currentTarget.value })} />
        </label>
      </div>
      <div class="rs-row">
        <h2 class="rs-h">Articles</h2>
        <button type="button" class="button button-primary button-small" onClick={add}>
          New article
        </button>
      </div>
      <div class="rs-written">
        <ul class="rs-tree">
          {[...feed.items]
            .sort((a, b) => (b.date ?? 0) - (a.date ?? 0))
            .map((i) => (
              <li key={i.id}>
                <button type="button" class="rs-entry" aria-current={i.id === open ? 'true' : undefined} onClick={() => setOpen(i.id)}>
                  <span class="rs-entry-name">{i.title || 'Without a title'}</span>
                </button>
              </li>
            ))}
        </ul>
        {item ? (
          <div class="rs-fields" key={item.id}>
            <label class="rs-wide">
              Title of the article
              <input class="input" value={item.title} onInput={(e) => put({ title: e.currentTarget.value })} />
            </label>
            <label class="rs-wide">
              Text (Markdown)
              <textarea class="input" rows={9} value={item.content} onInput={(e) => put({ content: e.currentTarget.value })} />
            </label>
            <label>
              Link
              <input class="input" value={item.link} placeholder="https://" onInput={(e) => put({ link: e.currentTarget.value.trim() })} />
            </label>
            <label>
              Date
              <input class="input" type="datetime-local" value={local(item.date)} onChange={(e) => put({ date: e.currentTarget.value ? new Date(e.currentTarget.value).getTime() : null })} />
            </label>
            <label>
              By
              <input class="input" value={item.author} onInput={(e) => put({ author: e.currentTarget.value })} />
            </label>
            <label>
              Categories, with commas
              <input
                class="input"
                value={item.categories.join(', ')}
                onChange={(e) =>
                  put({
                    categories: e.currentTarget.value
                      .split(',')
                      .map((c) => c.trim())
                      .filter(Boolean),
                  })
                }
              />
            </label>
            <label>
              Picture (address)
              <input class="input" value={item.image} placeholder="https://" onInput={(e) => put({ image: e.currentTarget.value.trim() })} />
            </label>
            <label>
              Attached file (address)
              <input
                class="input"
                value={enclosure?.url ?? ''}
                placeholder="https://…/talk.mp3"
                onInput={(e) => put({ enclosures: e.currentTarget.value.trim() ? [{ url: e.currentTarget.value.trim(), kind: enclosure?.kind || 'audio/mpeg', length: enclosure?.length ?? 0 }] : [] })}
              />
            </label>
            {enclosure && (
              <>
                <label>
                  Its type
                  <input class="input" value={enclosure.kind} onInput={(e) => put({ enclosures: [{ ...enclosure, kind: e.currentTarget.value.trim() }] })} />
                </label>
                <label>
                  Its size in bytes
                  <input
                    class="input"
                    type="number"
                    min={0}
                    value={enclosure.length}
                    onChange={(e) => put({ enclosures: [{ ...enclosure, length: Math.max(0, Number(e.currentTarget.value) || 0) }] })}
                  />
                </label>
              </>
            )}
            <div class="rs-row rs-wide">
              <Sure sure="Remove this article?" onConfirm={() => change((f) => ({ ...f, items: f.items.filter((i) => i.id !== item.id) }))}>
                Remove the article
              </Sure>
            </div>
          </div>
        ) : (
          <p class="is-muted">Nothing is written yet.</p>
        )}
      </div>
    </>
  );
}
