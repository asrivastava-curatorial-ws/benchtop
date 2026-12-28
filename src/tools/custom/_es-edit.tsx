/** Changing a book: its files, pages in letters or as code, contents, what is said about it, search and replace, and checks. */
import { EditorView } from '@codemirror/view';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatBytes } from '../../lib/bytes';
import {
  type Book,
  extension,
  freePath,
  type Group,
  groupOf,
  type Item,
  itemAt,
  newItem,
  type Person,
  pageShell,
  pagesOf,
  putItem,
  relative,
  typeOf,
  withCover,
  written,
  XHTML,
} from '../../lib/ebook/book';
import { FIXES, mended, type Remark, withAccess } from '../../lib/ebook/check';
import {
  type At,
  bodyOf,
  changeEntry,
  entryAt,
  type Found,
  findAll,
  headingPlaces,
  headingsOf,
  joined,
  moveEntry,
  renamed,
  replaceAll,
  type Search,
  splitAt,
  titleOf,
  tocFromHeadings,
  unused,
  withBody,
  without,
} from '../../lib/ebook/edit';
import { letters } from '../../lib/ebook/epub-write';
import { pickFiles } from '../../platform';
import { CodeEditor } from '../../ui/CodeEditor';
import { attempt, notify } from '../../ui/toast';
import { Files, LOOK, lookCss, pageDocument, sourceUrl } from './_es-frame';
import type { Desk } from './_es-state';
import { Segmented, Sure } from './_shared';
import { Check, Dialog, Pick, Splitter, Tabs } from './_studio';

/** What the window's keys may ask of the editor. */
export interface EditorHands {
  find: () => void;
  goTo: (item: string, at: number, to?: number) => void;
}
const NS = 'http://www.w3.org/1999/xhtml';

/* ------------------------------------------------------------------ in letters -- */

/** The body as it is written: what the frame put in is taken out again. */
function bodyFrom(doc: Document): string {
  const body = doc.body.cloneNode(true) as HTMLElement;
  for (const e of body.querySelectorAll('*')) {
    for (const a of [...e.attributes]) {
      if (!a.name.startsWith('data-bt-')) continue;
      const name = a.name.slice(8);
      if (name === 'xlink-href') e.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', a.value);
      else e.setAttribute(name, a.value);
      e.removeAttribute(a.name);
    }
  }
  const s = new XMLSerializer();
  return letters(
    [...body.childNodes]
      .map((n) => s.serializeToString(n))
      .join('')
      .replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '')
      .replace(/ xmlns:epub="http:\/\/www\.idpf\.org\/2007\/ops"/g, ''),
  );
}
const STYLES = [
  ['p', 'Paragraph'],
  ['h1', 'Heading 1'],
  ['h2', 'Heading 2'],
  ['h3', 'Heading 3'],
  ['h4', 'Heading 4'],
  ['blockquote', 'Quotation'],
  ['pre', 'As typed'],
] as const;
function Visual({ desk, item, onText, editable }: { desk: Desk; item: Item; onText: (t: string) => void; editable: boolean }) {
  const host = useRef<HTMLIFrameElement>(null);
  const own = useRef('');
  const timer = useRef(0);
  const [style, setStyle] = useState('p');
  const files = useMemo(
    () => new Files(desk.book),
    [
      desk.book.items
        .filter((i) => i.id !== item.id && i.type !== XHTML)
        .map((i) => i.path)
        .join('|'),
    ],
  );
  useEffect(() => () => files.close(), [files]);
  const put = useRef(onText);
  put.current = onText;
  useEffect(() => {
    // What was typed here is there already.
    if (own.current === item.text) return;
    const f = host.current;
    if (!f) return;
    const wait = window.setTimeout(
      () => {
        const top = f.contentDocument?.documentElement.scrollTop ?? 0;
        const doc = pageDocument(files, { ...item, text: item.text ?? '' });
        const s = doc.createElementNS(NS, 'style');
        s.textContent = `${lookCss(LOOK)} body { padding: 20px 28px 40vh; margin: 0 auto !important; max-width: 46em; box-sizing: border-box; outline: none; } img { max-width: 100%; }`;
        (doc.head ?? doc.documentElement).append(s);
        const url = sourceUrl(doc);
        f.onload = () => {
          URL.revokeObjectURL(url);
          const d = f.contentDocument;
          if (!d?.body) return;
          d.documentElement.scrollTop = top;
          if (!editable) return;
          d.body.contentEditable = 'true';
          d.body.setAttribute('role', 'textbox');
          d.body.setAttribute('aria-multiline', 'true');
          d.body.setAttribute('aria-label', 'The page');
          const save = () => {
            clearTimeout(timer.current);
            timer.current = window.setTimeout(() => {
              const text = withBody(item.text ?? '', bodyFrom(d));
              if (text === own.current) return;
              own.current = text;
              put.current(text);
            }, 350);
          };
          d.addEventListener('input', save);
          d.addEventListener('keydown', (e) => {
            const k = e.key.toLowerCase();
            if ((e.ctrlKey || e.metaKey) && ['b', 'i', 'u'].includes(k)) {
              e.preventDefault();
              d.execCommand({ b: 'bold', i: 'italic', u: 'underline' }[k] ?? '');
              save();
            } else if (e.key === 'F3' || ((e.ctrlKey || e.metaKey) && ['z', 'y', 'f', 's'].includes(k))) {
              const copy = new KeyboardEvent('keydown', { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, bubbles: true, cancelable: true });
              if (!window.dispatchEvent(copy)) e.preventDefault();
            }
          });
          d.addEventListener('selectionchange', () => {
            const n = d.getSelection()?.anchorNode;
            const b = (n instanceof Element || (n && 'tagName' in n) ? (n as Element) : n?.parentElement)?.closest(STYLES.map((x) => x[0]).join(','));
            setStyle(b?.tagName.toLowerCase() ?? 'p');
          });
          d.addEventListener('click', (e) => (e.target as Element | null)?.closest('a') && e.preventDefault());
        };
        f.src = url;
        own.current = item.text ?? '';
      },
      own.current ? 450 : 0,
    );
    return () => clearTimeout(wait);
  }, [item.text, item.id, files, editable]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  const run = (command: string, value?: string) => {
    const d = host.current?.contentDocument;
    if (!d) return;
    host.current?.contentWindow?.focus();
    d.execCommand('defaultParagraphSeparator', false, 'p');
    d.execCommand(command, false, value);
    d.dispatchEvent(new Event('input'));
  };
  const tool = (label: string, title: string, f: () => void) => (
    // The words stay selected when a button is pressed.
    <button type="button" class="button button-small button-quiet" title={title} aria-label={title} onMouseDown={(e) => e.preventDefault()} onClick={f}>
      {label}
    </button>
  );
  const link = () => {
    const d = host.current?.contentDocument;
    const n = d?.getSelection()?.anchorNode;
    const was = (n instanceof Element ? n : n?.parentElement)?.closest('a')?.getAttribute('href') ?? '';
    setAsk({ was });
  };
  const [ask, setAsk] = useState<{ was: string } | null>(null);
  return (
    <div class="es-visual">
      {editable && (
        <div class="es-bar" role="toolbar" aria-label="Writing">
          <Pick label="Kind of paragraph" hideLabel value={style as (typeof STYLES)[number][0]} options={STYLES} onChange={(v) => run('formatBlock', `<${v}>`)} />
          {tool('B', 'Bold (Ctrl+B)', () => run('bold'))}
          {tool('I', 'Italic (Ctrl+I)', () => run('italic'))}
          {tool('U', 'Underlined (Ctrl+U)', () => run('underline'))}
          {tool('x²', 'x², raised', () => run('superscript'))}
          {tool('x₂', 'x₂, lowered', () => run('subscript'))}
          {tool('•', 'List', () => run('insertUnorderedList'))}
          {tool('1.', '1. Numbered list', () => run('insertOrderedList'))}
          {tool('Link', 'Link…', link)}
          {tool(
            'Picture',
            'Put in a picture…',
            () =>
              void attempt(async () => {
                const [f] = await pickFiles('image/*');
                if (!f) return;
                const data = new Uint8Array(await f.arrayBuffer());
                const path = freePath(desk.book, `images/${f.name.replace(/[^\w.-]+/g, '-')}`);
                const pic = newItem(desk.book, path, { data, text: null, type: f.type || typeOf(path) });
                desk.edit('Put in a picture', (b) => ({ ...b, items: [...b.items, pic] }));
                run('insertHTML', `<img src="${relative(item.path, path)}" alt="" data-bt-src="${relative(item.path, path)}"/>`);
                notify('Say in the code what the picture shows: alt="…".');
              }),
          )}
          {tool('—', 'Line across', () => run('insertHorizontalRule'))}
          {tool('Plain', 'Plain: take the marks off', () => run('removeFormat'))}
        </div>
      )}
      <iframe ref={host} sandbox="allow-same-origin" title={editable ? 'The page, to write in' : 'The page as it is read'} class="es-visual-page" data-testid="es-visual" />
      {ask && (
        <LinkDialog
          book={desk.book}
          from={item}
          was={ask.was}
          onClose={() => setAsk(null)}
          onLink={(href) => {
            setAsk(null);
            setTimeout(() => (href ? run('createLink', href) : run('unlink')), 30);
          }}
        />
      )}
    </div>
  );
}
function LinkDialog({ book, from, was, onClose, onLink }: { book: Book; from: Item; was: string; onClose: () => void; onLink: (href: string) => void }) {
  const [href, setHref] = useState(was);
  const places = useMemo(
    () =>
      pagesOf(book).flatMap((p) => [
        [relative(from.path, p.path), titleOf(p.text ?? '') || p.path] as const,
        ...headingsOf({ ...book, spine: book.spine.filter((s) => s.item === p.id) })
          .filter((h) => h.id)
          .map((h) => [relative(from.path, `${p.path}#${h.id}`), `    ${h.title}`] as const),
      ]),
    [book],
  );
  return (
    <Dialog
      title="Link"
      onClose={onClose}
      actions={
        <>
          {was && (
            <button type="button" class="button" onClick={() => onLink('')}>
              Take the link off
            </button>
          )}
          <button type="button" class="button button-primary" disabled={!href.trim()} onClick={() => onLink(href.trim())}>
            Link
          </button>
        </>
      }
    >
      <Pick label="To a place in the book" value={places.some((p) => p[0] === href) ? href : ''} options={[['', '–'], ...places]} onChange={setHref} />
      <label class="fs-words">
        Or to an address
        <input class="input input-mono" value={href} onInput={(e) => setHref(e.currentTarget.value)} />
      </label>
    </Dialog>
  );
}

/* ------------------------------------------------------------------------ files -- */

const GROUPS: readonly Group[] = ['Styles', 'Pictures', 'Fonts', 'Sound and film', 'Other'];
function FileList({ desk }: { desk: Desk }) {
  const { book } = desk;
  const [naming, setNaming] = useState('');
  const [adding, setAdding] = useState(false);
  const [before, setBefore] = useState<string | null | undefined>(undefined);
  const pages = pagesOf(book);
  const others = book.items.filter((i) => i.type === XHTML && !pages.includes(i));
  const open = book.items.find((i) => i.id === desk.at);
  const inSpine = pages.some((p) => p.id === desk.at);
  const choose = (id: string) => {
    desk.at = id;
    desk.pause();
    desk.tell();
  };
  const rename = (i: Item, name: string) => {
    setNaming('');
    const clean = name.trim().replace(/^\/+/, '');
    if (!clean || clean === i.path) return;
    if (itemAt(book, clean)) {
      notify('There is a file of this name already.', 'error');
      return;
    }
    desk.edit('Rename', (b) => renamed(b, new Map([[i.path, clean]])));
  };
  const row = (i: Item, n = 0) => (
    <li key={i.id} class={before === i.id ? 'is-before' : before === null && n === pages.length ? 'is-after' : ''}>
      {naming === i.id ? (
        <input
          class="input"
          aria-label="New name"
          ref={(e) => e?.focus()}
          defaultValue={i.path}
          onBlur={(e) => rename(i, e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            else if (e.key === 'Escape') setNaming('');
          }}
        />
      ) : (
        <button
          type="button"
          data-file={i.id}
          class={i.id === desk.at ? 'is-on' : ''}
          aria-current={i.id === desk.at}
          title={i.path}
          draggable={!!n}
          onDragStart={(e) => n && e.dataTransfer?.setData('text/benchtop-page-file', i.id)}
          onClick={() => choose(i.id)}
          onDblClick={() => setNaming(i.id)}
        >
          {n ? <span class="fs-n">{n}</span> : null}
          <span>{(n && titleOf(i.text ?? '')) || i.path.replace(/^.*\//, '')}</span>
        </button>
      )}
    </li>
  );
  const add = async (kind: string) => {
    setAdding(false);
    if (kind === 'page' || kind === 'style') {
      const at = book.spine.findIndex((s) => s.item === desk.at);
      const base = open?.type === XHTML ? open.path.replace(/[^/]*$/, '') : (pages[0]?.path.replace(/[^/]*$/, '') ?? 'text/');
      const path = freePath(book, kind === 'page' ? `${base}page.xhtml` : 'styles/style.css');
      const css = book.items.find((i) => i.type === 'text/css');
      const item = newItem(book, path, {
        text: kind === 'page' ? pageShell('New page', '<h1>New page</h1>\n<p></p>', { language: book.meta.language, css: css ? relative(path, css.path) : undefined }) : '/* Styles */\n',
      });
      desk.edit(kind === 'page' ? 'New page' : 'New style', (b) => ({
        ...b,
        items: [...b.items, item],
        spine: kind === 'page' ? [...b.spine.slice(0, at < 0 ? b.spine.length : at + 1), { item: item.id, linear: true, props: [] }, ...b.spine.slice(at < 0 ? b.spine.length : at + 1)] : b.spine,
      }));
      choose(item.id);
      return;
    }
    const files = await pickFiles('');
    if (!files.length) return;
    let next = desk.book;
    let last = '';
    for (const f of files) {
      const type = f.type && f.type !== 'text/html' ? f.type : typeOf(f.name);
      const data = new Uint8Array(await f.arrayBuffer());
      const where = type === XHTML ? 'text' : type.startsWith('image/') ? 'images' : /font/.test(type) ? 'fonts' : type === 'text/css' ? 'styles' : 'files';
      const item = newItem(next, freePath(next, `${where}/${f.name.replace(/[^\w.-]+/g, '-')}`), written(type) ? { type, text: new TextDecoder().decode(data) } : { type, data, text: null });
      next = { ...next, items: [...next.items, item], spine: type === XHTML ? [...next.spine, { item: item.id, linear: true, props: [] }] : next.spine };
      last = item.id;
    }
    desk.edit('Add files', () => next);
    choose(last);
  };
  return (
    <div class="es-files">
      <div
        class="es-tree"
        onDragOver={(e) => {
          if (!e.dataTransfer?.types.includes('text/benchtop-page-file')) return;
          e.preventDefault();
          const over = (e.target as Element).closest<HTMLElement>('[data-file]');
          const i = pages.findIndex((p) => p.id === over?.dataset.file);
          if (!over || i < 0) return;
          const r = over.getBoundingClientRect();
          setBefore((e.clientY < r.top + r.height / 2 ? pages[i] : pages[i + 1])?.id ?? null);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setBefore(undefined)}
        onDrop={(e) => {
          const id = e.dataTransfer?.getData('text/benchtop-page-file');
          if (!id) return;
          e.preventDefault();
          e.stopPropagation();
          if (before !== undefined && before !== id)
            desk.edit('Move the page', (b) => {
              const own = b.spine.find((s) => s.item === id);
              if (!own) return b;
              const rest = b.spine.filter((s) => s !== own);
              const i = before ? rest.findIndex((s) => s.item === before) : rest.length;
              return { ...b, spine: [...rest.slice(0, i), own, ...rest.slice(i)] };
            });
          setBefore(undefined);
        }}
      >
        <h3>Pages</h3>
        <ol aria-label="Pages">{pages.map((p, i) => row(p, i + 1))}</ol>
        {others.length > 0 && (
          <>
            <h3>Pages nobody turns to</h3>
            <ul aria-label="Pages out of the order">{others.map((i) => row(i))}</ul>
          </>
        )}
        {GROUPS.map((g) => {
          const list = book.items.filter((i) => groupOf(i) === g);
          return list.length ? (
            <div key={g}>
              <h3>{g}</h3>
              <ul aria-label={g}>{list.map((i) => row(i))}</ul>
            </div>
          ) : null;
        })}
      </div>
      <div class="es-file-tools">
        <button type="button" class="button button-small" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          Add…
        </button>
        {open && (
          <>
            <button type="button" class="button button-small button-quiet" onClick={() => setNaming(open.id)}>
              Rename
            </button>
            <Sure sure="Really?" class="button button-small button-quiet" onConfirm={() => desk.edit('Delete the file', (b) => without(b, new Set([open.id])))}>
              Delete
            </Sure>
          </>
        )}
        {adding && (
          <span class="is-row">
            <button type="button" class="button button-small" onClick={() => void add('page')}>
              Page
            </button>
            <button type="button" class="button button-small" onClick={() => void add('style')}>
              Style
            </button>
            <button type="button" class="button button-small" onClick={() => attempt(() => add('files'))}>
              Files…
            </button>
          </span>
        )}
        {inSpine && (
          <>
            <button
              type="button"
              class="button button-small button-quiet"
              title="A page of its own for every heading of the first two levels"
              onClick={() =>
                desk.edit('Split the page', (b) => {
                  const p = b.items.find((i) => i.id === desk.at);
                  const next = p ? splitAt(b, p.id, headingPlaces(p.text ?? '', new Set([1, 2]))) : b;
                  if (next === b) notify('There is no heading inside this page to split it at.');
                  return next;
                })
              }
            >
              Split at headings
            </button>
            <button
              type="button"
              class="button button-small button-quiet"
              disabled={pages[pages.length - 1]?.id === desk.at}
              onClick={() =>
                desk.edit('Join two pages', (b) => {
                  const i = b.spine.findIndex((s) => s.item === desk.at);
                  return joined(b, [desk.at, b.spine[i + 1]?.item ?? '']);
                })
              }
            >
              Join with the next
            </button>
          </>
        )}
      </div>
    </div>
  );
}
function PictureView({ desk, item }: { desk: Desk; item: Item }) {
  const [size, setSize] = useState('');
  const url = useMemo(() => URL.createObjectURL(new Blob([(item.data ?? '') as BlobPart], { type: item.type })), [item.data]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <div class="es-picture">
      <img src={url} alt="" onLoad={(e) => setSize(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight}`)} />
      <p class="tone-muted">
        {item.path}, {size}, {formatBytes(item.data?.length ?? 0)}
      </p>
      <span class="is-row">
        <button
          type="button"
          class="button button-small"
          onClick={() =>
            attempt(async () => {
              const [f] = await pickFiles('image/*');
              if (!f) return;
              const data = new Uint8Array(await f.arrayBuffer());
              desk.edit('Another picture', (b) => {
                const type = f.type || item.type;
                const next = putItem(b, { ...item, data, type });
                // Its name says what kind it is.
                const ext = extension(f.name);
                return ext && type !== item.type ? renamed(next, new Map([[item.path, freePath(next, item.path.replace(/\.[^.]+$/, `.${ext}`))]])) : next;
              });
            })
          }
        >
          Another picture in its place…
        </button>
        {desk.book.cover !== item.path && (
          <button type="button" class="button button-small" onClick={() => desk.edit('Cover', (b) => ({ ...b, cover: item.path }))}>
            Make it the cover
          </button>
        )}
      </span>
    </div>
  );
}
function FontView({ item }: { item: Item }) {
  const [name] = useState(() => `bt-font-${Math.random().toString(36).slice(2)}`);
  const [good, setGood] = useState(true);
  useEffect(() => {
    const f = new FontFace(name, (item.data ?? new Uint8Array(0)) as BufferSource);
    f.load().then(
      () => document.fonts.add(f),
      () => setGood(false),
    );
    return () => void document.fonts.delete(f);
  }, []);
  return good ? (
    <div class="es-font" style={{ fontFamily: `"${name}"` }}>
      <p style={{ fontSize: '44px' }}>The steam engine, 1763</p>
      <p style={{ fontSize: '22px' }}>ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 .,;:!?()“”‘’–— विज्ञान ವಿಜ್ಞಾನ</p>
    </div>
  ) : (
    <p class="tone-muted">This font cannot be shown here.</p>
  );
}

/* -------------------------------------------------------------------- right side -- */

export const ROLES: readonly (readonly [string, string])[] = [
  ['aut', 'Author'],
  ['edt', 'Editor'],
  ['trl', 'Translator'],
  ['ill', 'Illustrator'],
  ['art', 'Artist'],
  ['pht', 'Photographer'],
  ['aui', 'Foreword'],
  ['nrt', 'Narrator'],
  ['ctb', 'Contributor'],
];
export const BOOK_LANGUAGES: readonly (readonly [string, string])[] = [
  ['en', 'English'],
  ['en-IN', 'English (India)'],
  ['hi', 'Hindi'],
  ['kn', 'Kannada'],
  ['ta', 'Tamil'],
  ['te', 'Telugu'],
  ['ml', 'Malayalam'],
  ['mr', 'Marathi'],
  ['bn', 'Bengali'],
  ['gu', 'Gujarati'],
  ['pa', 'Punjabi'],
  ['or', 'Odia'],
  ['as', 'Assamese'],
  ['sa', 'Sanskrit'],
  ['ne', 'Nepali'],
  ['ur', 'Urdu'],
  ['fr', 'French'],
  ['de', 'German'],
  ['es', 'Spanish'],
  ['pt', 'Portuguese'],
  ['it', 'Italian'],
  ['ru', 'Russian'],
  ['ar', 'Arabic'],
  ['zh', 'Chinese'],
  ['ja', 'Japanese'],
  ['ko', 'Korean'],
];
function Field({ label, value, onChange, lines, mono }: { label: string; value: string; onChange: (v: string) => void; lines?: number; mono?: boolean }) {
  if (lines)
    return (
      <label class="fs-words">
        {label}
        <textarea class="input" rows={lines} value={value} onInput={(e) => onChange(e.currentTarget.value)} />
      </label>
    );
  return (
    <label class="fs-words">
      {label}
      <input class={`input${mono ? ' input-mono' : ''}`} value={value} onInput={(e) => onChange(e.currentTarget.value)} />
    </label>
  );
}
function About({ desk, onCover }: { desk: Desk; onCover: () => void }) {
  const { meta: m, cover } = desk.book;
  const set = (name: string, patch: Partial<Book['meta']>, key = '') => desk.edit(name, (b) => ({ ...b, meta: { ...b.meta, ...patch } }), key);
  const person = (i: number, patch: Partial<Person> | null) => set('People', { people: m.people.flatMap((p, k) => (k === i ? (patch ? [{ ...p, ...patch }] : []) : [p])) }, patch ? `person ${i}` : '');
  const picture = itemAt(desk.book, cover);
  const url = useMemo(() => (picture ? URL.createObjectURL(new Blob([(picture.text ?? picture.data ?? '') as BlobPart], { type: picture.type })) : ''), [picture]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <>
      <section class="fs-part" aria-label="Cover">
        <div class="es-cover">
          {url ? <img src={url} alt="" /> : <span class="tone-muted">No cover</span>}
          <span>
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                attempt(async () => {
                  const [f] = await pickFiles('image/jpeg,image/png,image/webp,image/svg+xml');
                  if (!f) return;
                  const data = new Uint8Array(await f.arrayBuffer());
                  desk.edit('Cover', (b) => withCover(b, data, f.type));
                })
              }
            >
              Choose a picture…
            </button>
            <button type="button" class="button button-small" onClick={onCover}>
              Design one…
            </button>
          </span>
        </div>
      </section>
      <section class="fs-part" aria-label="About the book">
        <Field label="Title" value={m.title} onChange={(title) => set('Title', { title }, 'title')} />
        <Field label="Subtitle" value={m.subtitle} onChange={(subtitle) => set('Subtitle', { subtitle }, 'subtitle')} />
        <fieldset class="es-people">
          <legend>People</legend>
          {m.people.map((p, i) => (
            <div key={i}>
              <input class="input" aria-label={`Name ${i + 1}`} value={p.name} onInput={(e) => person(i, { name: e.currentTarget.value })} />
              <Pick
                label={`What ${p.name || 'this person'} did`}
                hideLabel
                value={p.role}
                options={ROLES.some((r) => r[0] === p.role) ? ROLES : [...ROLES, [p.role, p.role]]}
                onChange={(role) => person(i, { role })}
              />
              <button type="button" class="icon-button" aria-label={`Remove ${p.name || 'this person'}`} onClick={() => person(i, null)}>
                ×
              </button>
            </div>
          ))}
          <button type="button" class="button button-small button-quiet" onClick={() => set('People', { people: [...m.people, { name: '', role: m.people.length ? 'ctb' : 'aut', fileAs: '' }] })}>
            Add a person
          </button>
        </fieldset>
        <Pick
          label="Language"
          value={m.language}
          options={BOOK_LANGUAGES.some((l) => l[0] === m.language) ? BOOK_LANGUAGES : [...BOOK_LANGUAGES, [m.language, m.language]]}
          onChange={(language) => set('Language', { language })}
        />
        <div class="fs-two">
          <Field label="Series" value={m.series} onChange={(series) => set('Series', { series }, 'series')} />
          <Field label="Number in it" value={m.number} onChange={(number) => set('Number', { number }, 'number')} />
          <Field label="Publisher" value={m.publisher} onChange={(publisher) => set('Publisher', { publisher }, 'publisher')} />
          <Field label="Date" value={m.date} onChange={(date) => set('Date', { date }, 'date')} />
          <Field label="ISBN" mono value={m.isbn} onChange={(isbn) => set('ISBN', { isbn }, 'isbn')} />
          <Field label="Rights" value={m.rights} onChange={(rights) => set('Rights', { rights }, 'rights')} />
        </div>
        <Field label="Subjects, separated by commas" value={m.subjects.join(', ')} onChange={(v) => set('Subjects', { subjects: v.split(',').map((s) => s.trimStart()) }, 'subjects')} />
        <Field label="Description" lines={4} value={m.description} onChange={(description) => set('Description', { description }, 'description')} />
        <Field label="Identifier" mono value={m.id} onChange={(id) => set('Identifier', { id }, 'id')} />
        <Check label="Read from right to left" on={desk.book.rtl} onChange={(rtl) => desk.edit('Direction', (b) => ({ ...b, rtl }))} />
      </section>
      <section class="fs-part" aria-label="Accessibility">
        <h3>Accessibility</h3>
        <Field label="In words" lines={3} value={m.access.accessibilitySummary?.[0] ?? ''} onChange={(v) => set('Accessibility', { access: { ...m.access, accessibilitySummary: [v] } }, 'access')} />
        <button type="button" class="button button-small" onClick={() => desk.edit('Accessibility', withAccess)}>
          Describe it from what is in the book
        </button>
      </section>
    </>
  );
}
function TocEditor({ desk }: { desk: Desk }) {
  const { book } = desk;
  const [at, setAt] = useState<At | null>(null);
  const [levels, setLevels] = useState('2');
  const own = at ? entryAt(book.toc, at) : undefined;
  const move = (how: 'up' | 'down' | 'in' | 'out') => {
    if (!at) return;
    const m = moveEntry(book.toc, at, how);
    desk.edit('Move in the contents', (b) => ({ ...b, toc: m.list }));
    setAt(m.at);
  };
  const targets = useMemo(() => {
    const list: [string, string][] = [];
    for (const p of pagesOf(book)) list.push([p.path, titleOf(p.text ?? '') || p.path]);
    for (const h of headingsOf(book)) if (h.id) list.push([`${book.items.find((i) => i.id === h.item)?.path}#${h.id}`, `    ${h.title}`]);
    return list;
  }, [book]);
  const rows = (list: Book['toc'], path: At): preact.JSX.Element[] =>
    list.flatMap((e, i) => {
      const here = [...path, i];
      return [
        <li key={here.join('.')}>
          <button
            type="button"
            class={at?.join() === here.join() ? 'is-on' : ''}
            aria-current={at?.join() === here.join()}
            style={{ paddingLeft: `${10 + path.length * 14}px` }}
            onClick={() => setAt(here)}
          >
            {e.title || 'Without a title'}
          </button>
        </li>,
        ...rows(e.inside, here),
      ];
    });
  return (
    <>
      <section class="fs-part" aria-label="Contents">
        <div class="is-row">
          <Pick
            label="From headings"
            value={levels}
            options={[
              ['1', 'Level 1'],
              ['2', 'Levels 1 and 2'],
              ['3', 'Levels 1 to 3'],
              ['4', 'Levels 1 to 4'],
            ]}
            onChange={setLevels}
          />
          <button
            type="button"
            class="button button-small"
            onClick={() => {
              setAt(null);
              desk.edit('Contents from the headings', (b) => tocFromHeadings(b, new Set(Array.from({ length: Number(levels) }, (_, i) => i + 1))));
            }}
          >
            Make them
          </button>
        </div>
        <ol class="es-toc is-editing" aria-label="Contents of the book">
          {rows(book.toc, [])}
        </ol>
        <div class="is-row">
          {(
            [
              ['up', '↑', 'Up'],
              ['down', '↓', 'Down'],
              ['out', '←', 'A level up'],
              ['in', '→', 'A level down'],
            ] as const
          ).map(([how, sign, name]) => (
            <button key={how} type="button" class="button button-small" aria-label={name} title={name} disabled={!own} onClick={() => move(how)}>
              {sign}
            </button>
          ))}
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() => {
              const p = book.items.find((i) => i.id === desk.at && i.type === XHTML) ?? pagesOf(book)[0];
              const e = { title: (p && titleOf(p.text ?? '')) || 'New entry', href: p?.path ?? '', inside: [] };
              desk.edit('Add to the contents', (b) => ({ ...b, toc: [...b.toc, e] }));
              setAt([book.toc.length]);
            }}
          >
            Add the open page
          </button>
          {own && at && (
            <button
              type="button"
              class="button button-small button-quiet"
              onClick={() => {
                desk.edit('Take out of the contents', (b) => ({ ...b, toc: changeEntry(b.toc, at, () => null) }));
                setAt(null);
              }}
            >
              Remove
            </button>
          )}
        </div>
      </section>
      {own && at && (
        <section class="fs-part" aria-label="Entry">
          <Field label="Words" value={own.title} onChange={(title) => desk.edit('Contents', (b) => ({ ...b, toc: changeEntry(b.toc, at, (e) => ({ ...e, title })) }), `toc ${at.join('.')}`)} />
          <Pick
            label="Leads to"
            value={own.href}
            options={targets.some((t) => t[0] === own.href) ? targets : [[own.href, own.href || '–'], ...targets]}
            onChange={(href) => desk.edit('Contents', (b) => ({ ...b, toc: changeEntry(b.toc, at, (e) => ({ ...e, href })) }))}
          />
        </section>
      )}
    </>
  );
}
function FindPanel({ desk, hands, field }: { desk: Desk; hands: EditorHands; field: { current: HTMLInputElement | null } }) {
  const [s, setS] = useState<Search & { where: string }>({ find: '', to: '', pattern: false, exact: false, whole: false, words: true, where: 'pages' });
  const [list, setList] = useState<Found[] | null>(null);
  const [wrong, setWrong] = useState('');
  const scope = (b: Book): Item[] =>
    s.where === 'file'
      ? b.items.filter((i) => i.id === desk.at)
      : s.where === 'pages'
        ? pagesOf(b)
        : s.where === 'styles'
          ? b.items.filter((i) => i.type === 'text/css')
          : b.items.filter((i) => i.text !== null);
  const look = () => {
    try {
      setList(findAll(scope(desk.book), s));
      setWrong('');
    } catch (e) {
      setList(null);
      setWrong(`The pattern cannot be read: ${(e as Error).message.replace(/^Invalid regular expression: /, '')}`);
    }
  };
  useEffect(() => {
    if (list) look();
  }, [desk.book]);
  const set = (patch: Partial<typeof s>) => {
    setS({ ...s, ...patch });
    setList(null);
  };
  return (
    <section class="fs-part" aria-label="Find and replace">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          look();
        }}
        class="es-find"
      >
        <label class="fs-words">
          Find
          <input ref={field} class="input input-mono" value={s.find} onInput={(e) => set({ find: e.currentTarget.value })} />
        </label>
        <Field label="Replace by" mono value={s.to} onChange={(to) => setS({ ...s, to })} />
        <Pick
          label="In"
          value={s.where}
          options={[
            ['file', 'The open file'],
            ['pages', 'All pages'],
            ['styles', 'All styles'],
            ['all', 'Everything written'],
          ]}
          onChange={(where) => set({ where })}
        />
        <Check label="Only what people read, not the marks" on={s.words} onChange={(words) => set({ words })} />
        <Check label="Whole words" on={s.whole} onChange={(whole) => set({ whole })} />
        <Check label="Large and small letters matter" on={s.exact} onChange={(exact) => set({ exact })} />
        <Check label="As a pattern (regular expression; $1 in the replacement)" on={s.pattern} onChange={(pattern) => set({ pattern })} />
        <div class="is-row">
          <button type="submit" class="button button-small button-primary" disabled={!s.find}>
            Find all
          </button>
          <button
            type="button"
            class="button button-small"
            disabled={!s.find}
            onClick={() =>
              attempt(async () => {
                let n = 0;
                desk.edit('Replace', (b) => {
                  const r = replaceAll(b, new Set(scope(b).map((i) => i.id)), s);
                  n = r.count;
                  return r.book;
                });
                notify(n ? (n === 1 ? 'Replaced once.' : `Replaced ${n} times.`) : 'Nothing to replace.');
              })
            }
          >
            Replace all
          </button>
        </div>
      </form>
      {wrong && <p class="tone-bad">{wrong}</p>}
      {list && (
        <p class="tone-muted" role="status">
          {list.length === 0 ? 'Not found.' : list.length === 1 ? 'One place' : `${list.length} places`}
        </p>
      )}
      <ul class="es-found">
        {list?.slice(0, 300).map((f) => (
          <li key={`${f.item} ${f.from}`}>
            <button type="button" onClick={() => hands.goTo(f.item, f.from, f.to)}>
              {f.around[0]}
              <mark>{f.around[1]}</mark>
              {f.around[2]}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
const GRADE = { error: 'Mistake', warning: 'Look at it', hint: 'Could be better' } as const;
function CheckPanel({ desk, hands }: { desk: Desk; hands: EditorHands }) {
  const list = desk.remarks;
  const kinds = [...new Set(list.map((r) => r.kind))];
  const can = kinds.filter((k) => FIXES[k]);
  const group = (k: string): Remark[] => list.filter((r) => r.kind === k);
  return (
    <section class="fs-part" aria-label="Check">
      {!list.length ? (
        <p>Nothing to complain about.</p>
      ) : (
        <>
          <p>
            {(['error', 'warning', 'hint'] as const)
              .map((g) => [g, list.filter((r) => r.grade === g).length] as const)
              .filter(([, n]) => n)
              .map(([g, n]) => `${n} ${{ error: n === 1 ? 'mistake' : 'mistakes', warning: 'to look at', hint: n === 1 ? 'hint' : 'hints' }[g]}`)
              .join(', ')}
          </p>
          {can.length > 0 && (
            <button type="button" class="button button-primary" onClick={() => desk.edit('Mend', (b) => mended(b, can))}>
              Mend all that can be mended
            </button>
          )}
        </>
      )}
      {kinds.map((k) => {
        const g = group(k);
        return (
          <div key={k} class={`es-remark is-${g[0].grade}`}>
            <span class="is-row">
              <strong>
                {GRADE[g[0].grade]}
                {g.length > 1 ? ` (${g.length})` : ''}
              </strong>
              <span class="is-gap" />
              {FIXES[k] && (
                <button type="button" class="button button-small" onClick={() => desk.edit(FIXES[k].name, (b) => FIXES[k].fix(b))}>
                  {FIXES[k].name}
                </button>
              )}
            </span>
            <ul>
              {g.slice(0, 8).map((r, i) => (
                <li key={i}>
                  {r.item ? (
                    <button type="button" class="link-button" onClick={() => hands.goTo(r.item, r.at)}>
                      {r.text}
                    </button>
                  ) : (
                    r.text
                  )}
                </li>
              ))}
              {g.length > 8 && <li class="tone-muted">and {g.length - 8} more</li>}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

/* ----------------------------------------------------------------------- editor -- */

type Side = 'about' | 'toc' | 'find' | 'check';
export function Editor({ desk, hands, goal, onCover }: { desk: Desk; hands: { current: EditorHands | null }; goal: { path: string; text: string } | null; onCover: () => void }) {
  const [side, setSide] = useState<Side>('about');
  const [how, setHow] = useState<'visual' | 'code' | 'both'>('both');
  const [left, setLeft] = useState(230);
  const [right, setRight] = useState(330);
  const view = useRef<EditorView | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const wanted = useRef<{ item: string; at: number; to: number } | null>(null);
  const item = desk.book.items.find((i) => i.id === desk.at) ?? null;
  const page = item?.type === XHTML;
  const show = () => {
    const w = wanted.current;
    const v = view.current;
    if (!w || !v || w.item !== desk.at) return;
    wanted.current = null;
    const long = v.state.doc.length;
    const [a, b] = [Math.min(w.at, long), Math.min(w.to, long)];
    v.dispatch({ selection: { anchor: a, head: b }, effects: EditorView.scrollIntoView(a, { y: 'center' }) });
    v.focus();
  };
  const own: EditorHands = {
    find: () => {
      setSide('find');
      setTimeout(() => field.current?.select(), 30);
    },
    goTo: (id, at, to = at) => {
      wanted.current = { item: id, at, to };
      if (how === 'visual') setHow('both');
      desk.at = id;
      desk.pause();
      desk.tell();
      setTimeout(show, 60);
    },
  };
  hands.current = own;
  useEffect(() => {
    if (!goal) return;
    const i = itemAt(desk.book, goal.path);
    if (!i?.text) return;
    // The words can be cut by marks in the code; their beginning is enough.
    const start = i.text.search(/<body/i);
    const words = goal.text.split(' ');
    let at = -1;
    for (let n = Math.min(8, words.length); n > 0 && at < 0; n--) {
      const re = new RegExp(
        words
          .slice(0, n)
          .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/&/g, '&amp;'))
          .join('(?:\\s|<[^>]*>)+'),
      );
      const m = re.exec(i.text.slice(start));
      if (m) at = start + m.index;
    }
    own.goTo(i.id, Math.max(0, at));
  }, [goal]);
  const setText = (text: string) => {
    if (item) desk.edit('Write', (b) => putItem(b, { ...(b.items.find((i) => i.id === item.id) ?? item), text }), `text ${item.id}`);
  };
  const remarks = desk.remarks;
  const bad = remarks.filter((r) => r.grade !== 'hint').length;
  const here = item ? remarks.filter((r) => r.item === item.id && r.grade === 'error') : [];
  const line = here[0] && item?.text ? item.text.slice(0, here[0].at).split('\n').length : undefined;
  return (
    <div class="es-edit" style={{ '--left': `${left}px`, '--right': `${right}px` }}>
      <FileList desk={desk} />
      <Splitter label="Width of the files" value={left} min={150} max={420} onChange={setLeft} side="before" />
      <div class="es-middle">
        {item && (
          <div class="es-bar" role="toolbar" aria-label="The file">
            <span class="es-where">{item.path}</span>
            {page && (
              <Segmented
                label="Shown as"
                value={how}
                onChange={setHow}
                choices={[
                  { value: 'visual', label: 'Page' },
                  { value: 'both', label: 'Both' },
                  { value: 'code', label: 'Code' },
                ]}
              />
            )}
          </div>
        )}
        {here.length > 0 && (
          <button type="button" class="es-wrong" onClick={() => own.goTo(item?.id ?? '', here[0].at)}>
            {here[0].text}
          </button>
        )}
        {!item ? (
          <p class="tone-muted">Choose a file on the left.</p>
        ) : item.text !== null ? (
          <div class={`es-panes${page && how === 'both' ? ' is-both' : ''}`}>
            {page && how !== 'code' && <Visual key={`v${item.id}`} desk={desk} item={item} onText={setText} editable />}
            {(!page || how !== 'visual') && (
              <div class="es-code">
                <CodeEditor
                  key={item.id}
                  value={item.text}
                  onChange={setText}
                  language={item.type === 'text/css' ? 'css' : /javascript/.test(item.type) ? 'javascript' : /json/.test(item.type) ? 'json' : page ? 'html' : 'xml'}
                  label={`Code of ${item.path}`}
                  wrap
                  errorLine={line}
                  viewRef={view}
                  testId="es-code"
                />
              </div>
            )}
          </div>
        ) : item.type.startsWith('image/') ? (
          <PictureView key={item.id} desk={desk} item={item} />
        ) : /font|opentype|woff/.test(item.type) ? (
          <FontView key={item.id} item={item} />
        ) : (
          <p class="tone-muted">
            {item.path}, {item.type}, {formatBytes(item.data?.length ?? 0)}
          </p>
        )}
      </div>
      <Splitter label="Width of the settings" value={right} min={260} max={560} onChange={setRight} side="after" />
      <div class="es-side">
        <Tabs
          label="The book"
          value={side}
          onChange={setSide}
          items={[
            ['about', 'About'],
            ['toc', 'Contents'],
            ['find', 'Find'],
            ['check', bad ? `Check (${bad})` : 'Check'],
          ]}
        />
        <div>
          {side === 'about' && <About desk={desk} onCover={onCover} />}
          {side === 'toc' && <TocEditor desk={desk} />}
          {side === 'find' && <FindPanel desk={desk} hands={own} field={field} />}
          {side === 'check' && <CheckPanel desk={desk} hands={own} />}
        </div>
      </div>
    </div>
  );
}
export { bodyOf, unused };
