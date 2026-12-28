/** Making a new book, designing a cover, and taking books out in other formats. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { sendToTool } from '../../app/handoff';
import { type Book, packEpub, withCover } from '../../lib/ebook/book';
import { COVER, COVER_LAYOUTS, type CoverLayout, drawBookCover } from '../../lib/ebook/cover';
import { toOnePage, toText } from '../../lib/ebook/out';
import { PALETTES } from '../../lib/podcast/cover';
import { isDesktop, pickFiles, saveFile } from '../../platform';
import { stageFile } from '../../platform/ai';
import { findPrograms, runConversion } from '../../platform/convert';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import { BOOK_LANGUAGES } from './_es-edit';
import { Desk } from './_es-state';
import { Check, Dialog, Pick } from './_studio';

export function NewDialog({ onClose, onMade }: { onClose: () => void; onMade: (d: Desk) => void }) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [language, setLanguage] = useState('en');
  return (
    <Dialog
      title="A new book"
      onClose={onClose}
      testId="es-new"
      actions={
        <button type="button" class="button button-primary" disabled={!title.trim()} onClick={() => attempt(async () => onMade(await Desk.fresh(title.trim(), author.trim(), language)))}>
          Begin
        </button>
      }
    >
      <label class="fs-words">
        Title
        <input class="input" value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
      </label>
      <label class="fs-words">
        Author
        <input class="input" value={author} onInput={(e) => setAuthor(e.currentTarget.value)} />
      </label>
      <Pick label="Language" value={language} options={BOOK_LANGUAGES} onChange={setLanguage} />
      <p class="tone-muted">
        To make a book of something that is written already (Word, OpenDocument, Markdown, a web page or text), add that file to the shelf instead: its headings become chapters.
      </p>
    </Dialog>
  );
}

export function CoverDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const { meta } = desk.book;
  const [layout, setLayout] = useState<CoverLayout>('rings');
  const [palette, setPalette] = useState(0);
  const [title, setTitle] = useState(meta.title);
  const [subtitle, setSubtitle] = useState(meta.subtitle);
  const [author, setAuthor] = useState(
    meta.people
      .filter((p) => p.role === 'aut')
      .map((p) => p.name)
      .join(', '),
  );
  const [picture, setPicture] = useState<ImageBitmap | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cover = { layout, palette, title, subtitle, author };
  const own = picture ? { image: picture, width: picture.width, height: picture.height } : null;
  useEffect(() => {
    const draw = () => {
      const g = canvas.current?.getContext('2d');
      if (g) drawBookCover(g, cover, own, 0.2);
    };
    draw();
    void document.fonts.ready.then(draw);
  }, [layout, palette, title, subtitle, author, picture]);
  return (
    <Dialog
      title="Design a cover"
      onClose={onClose}
      wide
      testId="es-cover"
      actions={
        <button
          type="button"
          class="button button-primary"
          onClick={() =>
            attempt(async () => {
              const c = document.createElement('canvas');
              [c.width, c.height] = COVER;
              const g = c.getContext('2d');
              if (!g) throw new Error('There is not enough memory for the cover.');
              drawBookCover(g, cover, own);
              const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
              if (!b) throw new Error('The cover could not be drawn.');
              const data = new Uint8Array(await b.arrayBuffer());
              desk.edit('Cover', (x) => withCover(x, data, 'image/jpeg'));
              onClose();
            })
          }
        >
          Put it on the book
        </button>
      }
    >
      <div class="es-design">
        <canvas ref={canvas} width={COVER[0] * 0.2} height={COVER[1] * 0.2} role="img" aria-label="The cover" />
        <div>
          <Pick label="Layout" value={layout} options={COVER_LAYOUTS.map((l) => [l.id, l.name] as const)} onChange={setLayout} />
          <div class="fs-colours" role="radiogroup" aria-label="Colours">
            {PALETTES.map((p, i) => (
              <button
                key={p.name}
                type="button"
                role="radio"
                aria-checked={i === palette}
                aria-label={p.name}
                title={p.name}
                style={{ background: `linear-gradient(135deg, ${p.paper} 50%, ${p.accent} 50%)` }}
                onClick={() => setPalette(i)}
              />
            ))}
          </div>
          <label class="fs-words">
            Title
            <input class="input" value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
          </label>
          <label class="fs-words">
            Subtitle
            <input class="input" value={subtitle} onInput={(e) => setSubtitle(e.currentTarget.value)} />
          </label>
          <label class="fs-words">
            Author
            <input class="input" value={author} onInput={(e) => setAuthor(e.currentTarget.value)} />
          </label>
          {COVER_LAYOUTS.find((l) => l.id === layout)?.picture && (
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                attempt(async () => {
                  const [f] = await pickFiles('image/*');
                  if (f) setPicture(await createImageBitmap(f));
                })
              }
            >
              {picture ? 'Another picture…' : 'Choose a picture…'}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

type Format = 'epub' | 'html' | 'print' | 'txt' | 'md' | 'docx' | 'azw3' | 'mobi' | 'pdf' | 'fb2';
const CALIBRE = new Set<Format>(['azw3', 'mobi', 'pdf', 'fb2']);
export const fileBase = (b: Book): string =>
  `${b.meta.title}${
    b.meta.people.find((p) => p.role === 'aut')
      ? ` - ${b.meta.people
          .filter((p) => p.role === 'aut')
          .map((p) => p.name)
          .join(', ')}`
      : ''
  }`
    .replace(/[^\p{L}\p{M}\p{N} ,._()-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'Book';
async function toMarkdown(book: Book): Promise<string> {
  const [{ default: Turndown }, { gfm }] = await Promise.all([import('turndown'), import('turndown-plugin-gfm')]);
  const t = new Turndown({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*' });
  t.use(gfm);
  const doc = new DOMParser().parseFromString(toOnePage(book, { contents: false }), 'text/html');
  for (const e of doc.querySelectorAll('style, title')) e.remove();
  // Places inside of the book mean nothing in Markdown.
  for (const a of doc.querySelectorAll('a[href^="#"]')) a.replaceWith(...a.childNodes);
  return `${t.turndown(doc.body)}\n`;
}
export function ExportDialog({ books, onClose, before }: { books: readonly { id: string }[]; onClose: () => void; before?: Book }) {
  const [format, setFormat] = useState<Format>('epub');
  const [old, setOld] = useState(true);
  const [calibre, setCalibre] = useState(false);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    if (isDesktop)
      void findPrograms().then(
        (p) => setCalibre(!!p.programs.calibre),
        () => {},
      );
  }, []);
  const one = async (book: Book): Promise<boolean> => {
    const name = fileBase(book);
    if (format === 'epub') return (await saveFile(`${name}.epub`, packEpub(book, { old }), 'application/epub+zip')).saved;
    if (format === 'html') return (await saveFile(`${name}.html`, toOnePage(book), 'text/html')).saved;
    if (format === 'print') {
      printDocument(toOnePage(book));
      return true;
    }
    if (format === 'txt') return (await saveFile(`${name}.txt`, toText(book), 'text/plain')).saved;
    if (format === 'md') return (await saveFile(`${name}.md`, await toMarkdown(book), 'text/markdown')).saved;
    if (format === 'docx') {
      const { toDocx } = await import('../../lib/markdown-doc');
      const load = async (src: string) => {
        const b = await (await fetch(src)).blob();
        if (!/^image\/(png|jpeg|gif)$/.test(b.type)) return null;
        const img = await createImageBitmap(b);
        const k = Math.min(1, 600 / img.width);
        const size = { width: Math.round(img.width * k), height: Math.round(img.height * k) };
        img.close();
        return { data: new Uint8Array(await b.arrayBuffer()), type: b.type === 'image/jpeg' ? ('jpg' as const) : b.type === 'image/gif' ? ('gif' as const) : ('png' as const), ...size };
      };
      return (
        await saveFile(
          `${name}.docx`,
          await toDocx(await toMarkdown(book), load as Parameters<typeof toDocx>[1], undefined, { title: book.meta.title }),
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        )
      ).saved;
    }
    const staged = await stageFile(new File([packEpub(book) as BlobPart], `${name}.epub`, { type: 'application/epub+zip' }));
    return !!(await runConversion({ id: `ebook-${Date.now()}`, recipe: 'ebook', inputs: [staged.token], options: { to: format }, destination: 'ask' }));
  };
  const run = () =>
    attempt(async () => {
      try {
        let n = 0;
        for (const [i, b] of books.entries()) {
          setBusy(books.length > 1 ? `Book ${i + 1} of ${books.length}` : 'Working');
          const d = before && books.length === 1 ? { book: before } : await Desk.open(b.id);
          if (d && (await one(d.book))) n++;
        }
        if (n) onClose();
      } finally {
        setBusy('');
      }
    });
  return (
    <Dialog
      title={books.length === 1 ? 'Export the book' : `Export ${books.length} books`}
      onClose={onClose}
      testId="es-export"
      actions={
        <>
          {busy && (
            <span class="tone-muted" role="status">
              {busy}
            </span>
          )}
          <button type="button" class="button button-primary" disabled={!!busy} onClick={run}>
            {format === 'print' ? 'Print' : 'Export'}
          </button>
        </>
      }
    >
      <Pick
        label="As"
        value={format}
        options={[
          ['epub', 'EPUB, for every e-reader (Kindle takes it by “Send to Kindle”)'],
          ['html', 'One web page (.html)'],
          ['print', 'Paper or PDF, through the print window'],
          ['docx', 'Word (.docx)'],
          ['md', 'Markdown (.md)'],
          ['txt', 'Plain text (.txt)'],
          ...(calibre
            ? ([null, ['azw3', 'Kindle (.azw3), by Calibre'], ['mobi', 'Older Kindle (.mobi), by Calibre'], ['pdf', 'PDF, by Calibre'], ['fb2', 'FictionBook (.fb2), by Calibre']] as const)
            : []),
        ]}
        onChange={setFormat}
      />
      {format === 'epub' && <Check label="Also for old readers that only know EPUB 2 contents" on={old} onChange={setOld} />}
      {(format === 'docx' || format === 'md') && <p class="tone-muted">Headings, lists, tables, pictures and links stay; the book’s own styles do not.</p>}
      {isDesktop && !calibre && <p class="tone-muted">With Calibre on this computer, AZW3, MOBI, FB2 and PDF files can be made here too.</p>}
    </Dialog>
  );
}
/** The book goes to the studio that makes audiobooks. */
export function toAudiobook(book: Book): void {
  sendToTool('audiobook-podcast', { files: [new File([packEpub(book) as BlobPart], `${fileBase(book)}.epub`, { type: 'application/epub+zip' })] });
  notify('The book is in the Audiobook & Podcast Studio.');
}
export { CALIBRE };
