/** RSS Studio: articles gathered into an e-book, a page, an e-mail or a table. */
import { useMemo, useState } from 'preact/hooks';
import { bodyBytes } from '../../lib/net/http';
import { cleanArticle } from '../../lib/rss/article';
import { type Digest, type Entry, groups, toCsv, toEpub, toMail, toMarkdown, toPage } from '../../lib/rss/digest';
import { readable } from '../../lib/rss/readable';
import { type Choice, choose, nameOf } from '../../lib/rss/reader';
import { htmlToPdf, isDesktop, saveFile } from '../../platform';
import { hubAvailable } from '../../platform/hub';
import { netFor } from '../../platform/net';
import { scrollRegion } from '../../ui/a11y';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import { ago, type Rss } from './_rs-state';
import { fetchPage } from './rss-studio';

type Format = 'epub' | 'print' | 'html' | 'eml' | 'md' | 'csv';
const FORMATS: readonly { value: Format; label: string; about: string }[] = [
  { value: 'epub', label: 'E-book (EPUB)', about: 'For an e-reader, a tablet or a phone' },
  { value: 'print', label: 'Print or PDF', about: 'A newspaper of your own' },
  { value: 'html', label: 'Web page', about: 'One file with everything in it' },
  { value: 'eml', label: 'E-mail newsletter', about: 'Opens in your mail program, ready to send' },
  { value: 'md', label: 'Markdown', about: 'For notes and wikis' },
  { value: 'csv', label: 'Table (CSV)', about: 'For a spreadsheet' },
];

export function DigestView({ rss }: { rss: Rss }) {
  const { library, heads } = rss;
  const [from, setFrom] = useState('all:');
  const [span, setSpan] = useState(7);
  const [unread, setUnread] = useState(false);
  const [most, setMost] = useState(50);
  const [title, setTitle] = useState('My digest');
  const [intro, setIntro] = useState('');
  const [group, setGroup] = useState<'feed' | 'date'>('feed');
  const [whole, setWhole] = useState(false);
  const [withPictures, setWithPictures] = useState(true);
  const [format, setFormat] = useState<Format>('epub');
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState('');
  const folders = [...new Set(library.feeds.map((f) => f.folder))].filter(Boolean);
  const tags = [...new Set(heads.flatMap((h) => h.tags))];
  const choice: Choice = { kind: from.split(':')[0] as Choice['kind'], id: from.slice(from.indexOf(':') + 1) };
  const list = useMemo(() => {
    const since = span ? Date.now() - span * 86_400_000 : 0;
    return choose(library, heads, choice, { unread })
      .filter((h) => h.date >= since)
      .slice(0, most);
  }, [library, heads, from, unread, span, most]);
  const key = (h: { feed: string; id: string }) => `${h.feed} ${h.id}`;
  const picked = list.filter((h) => !left.has(key(h)));

  const make = () =>
    void attempt(async () => {
      try {
        const names = new Map(library.feeds.map((f) => [f.id, nameOf(f)]));
        const entries: Entry[] = [];
        const wanted = new Set<string>();
        for (const [n, h] of picked.entries()) {
          setBusy(`Reading ${n + 1} of ${picked.length}…`);
          const own = (await rss.textsOf(h.feed))[h.id] ?? { content: '', summary: '', enclosures: [] };
          let html = own.whole || own.content || own.summary;
          if (whole && !own.whole && h.link && hubAvailable())
            try {
              const page = await fetchPage(h.link);
              const got = page.status < 300 ? readable(page.text, page.url) : null;
              if (got) {
                html = got.content;
                await rss.setText(h.feed, h.id, { whole: got.content });
              }
            } catch {
              /* The text of the feed stays. */
            }
          const safe = cleanArticle(html, h.link);
          for (const m of safe.matchAll(/data-picture="([^"]*)"/g)) wanted.add(m[1].replaceAll('&amp;', '&'));
          entries.push({ title: h.title, feed: names.get(h.feed) ?? '', author: h.author, date: h.date, link: h.link, html: safe, note: own.note ?? '' });
        }
        const pictures: Digest['pictures'] = new Map();
        if (withPictures && hubAvailable() && ['epub', 'print', 'html'].includes(format)) {
          const queue = [...wanted];
          let done = 0;
          await Promise.all(
            Array.from({ length: 6 }, async () => {
              for (let url = queue.shift(); url; url = queue.shift()) {
                setBusy(`Pictures: ${++done} of ${wanted.size}…`);
                try {
                  const r = await netFor(url).http({ url, timeoutMs: 20_000, maxBody: 8_000_000 });
                  const type = r.headers.find(([k]) => k === 'content-type')?.[1].split(';')[0] ?? '';
                  if (r.status < 300 && /^image\//.test(type)) pictures.set(url, { type, data: await bodyBytes(r) });
                } catch {
                  /* This one is left out. */
                }
              }
            }),
          );
        }
        setBusy('Writing…');
        const digest: Digest = { title: title.trim() || 'My digest', intro: intro.trim(), language: 'en', group, entries, pictures, now: Date.now() };
        const file = digest.title.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'digest';
        if (format === 'epub') await saveFile(`${file}.epub`, toEpub(digest), 'application/epub+zip');
        else if (format === 'html') await saveFile(`${file}.html`, toPage(digest), 'text/html');
        else if (format === 'eml') await saveFile(`${file}.eml`, toMail(digest), 'message/rfc822');
        else if (format === 'csv') await saveFile(`${file}.csv`, toCsv(digest), 'text/csv');
        else if (format === 'print') {
          if (isDesktop) await saveFile(`${file}.pdf`, await htmlToPdf(toPage(digest)), 'application/pdf');
          else printDocument(toPage(digest));
        } else {
          const { default: Turndown } = await import('turndown');
          const turndown = new Turndown({ headingStyle: 'atx', bulletListMarker: '-' });
          await saveFile(
            `${file}.md`,
            toMarkdown(digest, (html) => turndown.turndown(html)),
            'text/markdown',
          );
        }
        if (format !== 'print') notify(`${groups(digest).reduce((n, g) => n + g.entries.length, 0)} articles were written.`);
      } finally {
        setBusy('');
      }
    });

  if (!heads.length)
    return (
      <div class="rs-page">
        <h2 class="rs-h">A digest of what you read</h2>
        <p>Turn a week of articles into an e-book, a printed paper or a newsletter. Add some feeds first.</p>
        <button type="button" class="button button-primary" onClick={() => rss.go('read')}>
          Go to the reader
        </button>
      </div>
    );
  return (
    <div class="rs-digest">
      <div class="rs-page">
        <div class="rs-fields">
          <label>
            Title
            <input class="input" value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
          </label>
          <label>
            A few words first
            <input class="input" value={intro} onInput={(e) => setIntro(e.currentTarget.value)} />
          </label>
          <label>
            Articles from
            <select class="input" value={from} onChange={(e) => setFrom(e.currentTarget.value)}>
              <option value="all:">everything</option>
              <option value="star:">starred articles</option>
              {folders.map((f) => (
                <option key={f} value={`folder:${f}`}>
                  {f}
                </option>
              ))}
              {tags.map((t) => (
                <option key={t} value={`tag:${t}`}>
                  # {t}
                </option>
              ))}
              {library.saved.map((s) => (
                <option key={s.id} value={`saved:${s.id}`}>
                  {s.name}
                </option>
              ))}
              {library.feeds.map((f) => (
                <option key={f.id} value={`feed:${f.id}`}>
                  {nameOf(f)}
                </option>
              ))}
            </select>
          </label>
          <label>
            From the last
            <select class="input" value={String(span)} onChange={(e) => setSpan(Number(e.currentTarget.value))}>
              <option value="1">day</option>
              <option value="7">week</option>
              <option value="31">month</option>
              <option value="0">any time</option>
            </select>
          </label>
          <label>
            At most
            <input class="input" type="number" min={1} max={500} value={most} onChange={(e) => setMost(Math.max(1, Math.min(500, Number(e.currentTarget.value) || 50)))} />
          </label>
          <label>
            Arranged by
            <select class="input" value={group} onChange={(e) => setGroup(e.currentTarget.value as 'feed' | 'date')}>
              <option value="feed">feed</option>
              <option value="date">day</option>
            </select>
          </label>
          <label class="check">
            <input type="checkbox" checked={unread} onChange={(e) => setUnread(e.currentTarget.checked)} />
            Unread only
          </label>
          <label class="check">
            <input type="checkbox" checked={whole} disabled={!hubAvailable()} onChange={(e) => setWhole(e.currentTarget.checked)} />
            Whole articles, fetched from their pages
          </label>
          <label class="check">
            <input type="checkbox" checked={withPictures} disabled={!hubAvailable()} onChange={(e) => setWithPictures(e.currentTarget.checked)} />
            With pictures
          </label>
        </div>
        <fieldset class="rs-formats">
          <legend>Make it</legend>
          {FORMATS.map((f) => (
            <label key={f.value}>
              <input type="radio" name="rs-format" value={f.value} checked={format === f.value} onChange={() => setFormat(f.value)} />
              <span>
                <strong>{f.label}</strong>
                <span class="is-muted">{f.about}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <button type="button" class="button button-primary" disabled={!!busy || !picked.length} onClick={make}>
          {busy || `Make it from ${picked.length} article${picked.length === 1 ? '' : 's'}`}
        </button>
        <p class="is-muted">For yourself: what you pass on belongs to its authors, so ask before you publish whole articles.</p>
      </div>
      <div class="rs-chosen" {...scrollRegion('Articles in the digest')}>
        <ul>
          {list.map((h) => (
            <li key={key(h)}>
              <label class="check">
                <input
                  type="checkbox"
                  checked={!left.has(key(h))}
                  onChange={() =>
                    setLeft((s) => {
                      const next = new Set(s);
                      if (!next.delete(key(h))) next.add(key(h));
                      return next;
                    })
                  }
                />
                <span>
                  {h.title} <span class="is-muted">{ago(h.date)}</span>
                </span>
              </label>
            </li>
          ))}
          {!list.length && <li class="is-muted">Nothing fits.</li>}
        </ul>
      </div>
    </div>
  );
}
