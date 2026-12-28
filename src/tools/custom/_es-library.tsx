/** The shelf: covers, searching and sorting, and giving books to e-readers on the network. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { opdsFeed, type Shelved, shelfPage } from '../../lib/ebook/out';
import { hubAddresses, hubAvailable, hubPublish, hubUnpublish, newSite } from '../../platform/hub';
import { attempt, notify } from '../../ui/toast';
import { Desk, forShelf, type Listed, listBooks } from './_es-state';
import { CopyAddress, HubPanel, QrCode, useHub } from './_hub';
import { Sure } from './_shared';
import { Dialog, Pick } from './_studio';

type Sort = 'opened' | 'title' | 'author' | 'added' | 'series';
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const authorKey = (b: Listed): string => (b.authors[0] ?? '\uffff').split(' ').slice(-1)[0];
const ORDER: Record<Sort, (a: Listed, b: Listed) => number> = {
  opened: (a, b) => b.opened - a.opened,
  added: (a, b) => b.added - a.added,
  title: (a, b) => collator.compare(a.title, b.title),
  author: (a, b) => collator.compare(authorKey(a), authorKey(b)) || collator.compare(a.title, b.title),
  series: (a, b) => collator.compare(a.series || '\uffff', b.series || '\uffff') || Number(a.number || 0) - Number(b.number || 0),
};
export function Library({
  version,
  current,
  onRead,
  onEdit,
  onAdd,
  onNew,
  onExport,
  onGone,
}: {
  version: number;
  current: string;
  onRead: (id: string) => void;
  onEdit: (id: string) => void;
  onAdd: () => void;
  onNew: () => void;
  onExport: (ids: string[]) => void;
  onGone: (ids: ReadonlySet<string>) => Promise<void>;
}) {
  const [list, setList] = useState<Listed[] | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('opened');
  const [subject, setSubject] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [shelf, setShelf] = useState(false);
  useEffect(() => {
    void listBooks().then(setList);
  }, [version]);
  const subjects = useMemo(() => [...new Set((list ?? []).flatMap((b) => b.subjects))].filter(Boolean).sort(collator.compare), [list]);
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (list ?? [])
      .filter((b) => (!subject || b.subjects.includes(subject)) && words.every((w) => `${b.title} ${b.authors.join(' ')} ${b.series} ${b.subjects.join(' ')}`.toLowerCase().includes(w)))
      .sort(ORDER[sort]);
  }, [list, query, sort, subject]);
  const own = shown.filter((b) => chosen.has(b.id));
  if (!list) return <div class="es-library" />;
  if (!list.length)
    return (
      <div class="es-library is-empty" data-testid="es-empty">
        <h2>The shelf is empty</h2>
        <p>
          Books are read, changed and made here, on this computer. EPUB, Kindle books without copy protection (MOBI, AZW3), FictionBook, comics (CBZ), Word and OpenDocument files, web pages, Markdown
          and plain text can be opened, or dropped here.
        </p>
        <span class="is-row">
          <button type="button" class="button button-primary" onClick={onAdd}>
            Add books…
          </button>
          <button type="button" class="button" onClick={onNew}>
            Write a new one…
          </button>
        </span>
      </div>
    );
  return (
    <div class="es-library">
      <div class="es-bar" role="toolbar" aria-label="Shelf">
        <input class="input" type="search" aria-label="Search the shelf" placeholder="Search" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
        <Pick
          label="Sorted by"
          value={sort}
          options={[
            ['opened', 'Last opened'],
            ['added', 'Last added'],
            ['title', 'Title'],
            ['author', 'Author'],
            ['series', 'Series'],
          ]}
          onChange={setSort}
        />
        {subjects.length > 0 && <Pick label="Subject" value={subject} options={[['', 'All'], ...subjects.slice(0, 300).map((s) => [s, s] as const)]} onChange={setSubject} />}
        <span class="is-gap" />
        {own.length > 0 ? (
          <>
            <span>{own.length} chosen</span>
            <button type="button" class="button button-small" onClick={() => onExport(own.map((b) => b.id))}>
              Export…
            </button>
            <Sure
              sure={own.length === 1 ? 'With its notes?' : `All ${own.length}, with their notes?`}
              onConfirm={() =>
                void attempt(async () => {
                  const ids = new Set(own.map((b) => b.id));
                  await onGone(ids);
                  setChosen(new Set());
                  setList(await listBooks());
                })
              }
            >
              Delete
            </Sure>
            <button type="button" class="button button-small button-quiet" onClick={() => setChosen(new Set())}>
              None
            </button>
          </>
        ) : (
          <>
            <button type="button" class="button button-small" onClick={() => setShelf(true)}>
              For e-readers…
            </button>
            <button type="button" class="button button-small" onClick={onNew}>
              New…
            </button>
            <button type="button" class="button button-small button-primary" onClick={onAdd}>
              Add books…
            </button>
          </>
        )}
      </div>
      <ul class="es-shelf" aria-label="Books">
        {shown.map((b) => (
          <li key={b.id} class={`${chosen.has(b.id) ? 'is-chosen' : ''}${b.id === current ? ' is-now' : ''}`}>
            <button type="button" class="es-book" onClick={() => onRead(b.id)} title={`Read ${b.title}`}>
              {b.cover ? <img src={b.cover} alt="" loading="lazy" /> : <span class="es-blank">{b.title}</span>}
              <strong>{b.title || 'Without a title'}</strong>
              <span>{b.authors.join(', ')}</span>
              {b.series && (
                <span>
                  {b.series}
                  {b.number ? ` ${b.number}` : ''}
                </span>
              )}
            </button>
            <progress max={1} value={b.read} aria-label={`${b.title}: ${Math.round(b.read * 100)} per cent read`} />
            <span class="es-book-tools">
              <label>
                <input
                  type="checkbox"
                  aria-label={`Choose ${b.title}`}
                  checked={chosen.has(b.id)}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.currentTarget.checked) next.add(b.id);
                    else next.delete(b.id);
                    setChosen(next);
                  }}
                />
              </label>
              <button type="button" class="button button-small button-quiet" aria-label={`Edit ${b.title}`} onClick={() => onEdit(b.id)}>
                Edit
              </button>
            </span>
          </li>
        ))}
      </ul>
      {!shown.length && <p class="tone-muted">No book fits.</p>}
      {shelf && <ShelfDialog books={shown} onClose={() => setShelf(false)} />}
    </div>
  );
}

const SLUG = 'books';
function ShelfDialog({ books, onClose }: { books: readonly Listed[]; onClose: () => void }) {
  const [status, setStatus] = useHub();
  const [title, setTitle] = useState('Our books');
  const [busy, setBusy] = useState('');
  const site = status?.sites.find((s) => s.slug === SLUG);
  const url = status ? `${hubAddresses(status)[0]}/s/${SLUG}/` : '';
  const publish = () =>
    attempt(async () => {
      setBusy('Packing');
      try {
        const shelved: Shelved[] = [];
        const files: { path: string; data: Uint8Array | string }[] = [];
        for (const [i, b] of books.entries()) {
          setBusy(`Packing ${i + 1} of ${books.length}`);
          const one = await forShelf(b);
          if (!one) continue;
          shelved.push(one.about);
          files.push(...one.files);
        }
        files.push({ path: 'opds.xml', data: opdsFeed(title, shelved, new Date()) }, { path: 'index.html', data: shelfPage(title, shelved) });
        setStatus(await hubPublish(newSite({ slug: SLUG, kind: 'files', title, description: `${shelved.length} books` }), files, (n) => setBusy(`Putting them there: ${n} of ${files.length}`)));
        notify('The books are on the shelf.');
      } finally {
        setBusy('');
      }
    });
  return (
    <Dialog title="For e-readers on the network" onClose={onClose} wide testId="es-net">
      <p>Telephones, tablets and e-readers on your network can open this shelf: in a browser, or as a catalogue (OPDS) in KOReader, Moon+ Reader, Foliate, Thorium and others.</p>
      <HubPanel status={status} onStatus={setStatus} about="Books are given out as they were when you put them there." />
      {hubAvailable() && status && (
        <>
          <label class="fs-words">
            Name of the shelf
            <input class="input" value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
          </label>
          <div class="is-row">
            <button type="button" class="button button-primary" disabled={!!busy || !books.length} onClick={publish}>
              {site ? 'Renew the shelf with' : 'Put on it'} {books.length === 1 ? 'this book' : `these ${books.length} books`}
            </button>
            {site && (
              <button type="button" class="button" disabled={!!busy} onClick={() => attempt(async () => setStatus(await hubUnpublish(SLUG, true)))}>
                Take it down
              </button>
            )}
            {busy && (
              <span class="tone-muted" role="status">
                {busy}
              </span>
            )}
          </div>
          {site && (
            <div class="fs-live">
              <div>
                <CopyAddress url={url} />
                <CopyAddress url={`${url}opds.xml`}>
                  <span class="tone-muted">for e-reader apps</span>
                </CopyAddress>
              </div>
              {status.config.lan && status.lanAddress && <QrCode text={url} label={`QR code of ${url}`} />}
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}

export { Desk };
