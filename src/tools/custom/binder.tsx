/**
 * Binder: Word documents, spreadsheets, presentations, PDFs, pictures and
 * notes kept together as the ordered sections of one file, as Microsoft
 * Office Binder did.  Opens and saves Office Binder files (.obd, .obt) and
 * Benchtop binders (.bbinder, for sections of any kind); sections are edited
 * in the bundled Office Editor, reordered, renamed, hidden and printed as one
 * PDF with page numbers running through, or unbound into separate files.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { type Binder, emptyBinder, fitsObd, readBinder, type Section, sectionId, unbind, writeBbinder, writeObd } from '../../lib/binder';
import { formatBytes } from '../../lib/bytes';
import { mimeOf } from '../../lib/notes-format';
import { pickFiles, saveFile } from '../../platform';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { BundledFrame, type Hosted, useBundledApp } from './bundled-app';
import { ownFormat } from './office-editor';

const OFFICE: Hosted = { app: 'office-editor', title: 'Office editor', hint: '' };
const OFFICE_FILE = /\.(docx?|xlsx?|pptx?|odt|ods|odp|rtf|csv)$/i;
const TEXT_FILE = /\.(txt|md|markdown|csv|tsv|json|xml|ya?ml|ini|log)$/i;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

interface Reply {
  readonly id?: string;
  readonly type?: string;
  readonly payload?: Record<string, unknown>;
}

/** Talks to the bundled Office Editor in its frame: open a file, save it in a format. */
function useOffice() {
  const meta = useBundledApp(OFFICE.app);
  const target = useRef<Window | null>(null);
  const waiting = useRef(new Map<string, (reply: Reply) => void>());
  const exported = useRef<((file: Blob, name: string) => void) | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const reply = event.data as Reply | null;
      if (!reply || typeof reply.type !== 'string' || !reply.type.startsWith('document:')) return;
      if (target.current && event.source !== target.current) return;
      if (reply.type === 'document:ready') {
        target.current = event.source as Window;
        setReady(true);
        return;
      }
      if (reply.type === 'document:export') {
        const file = reply.payload?.file;
        if (file instanceof Blob) exported.current?.(file, String(reply.payload?.fileName ?? 'document'));
        return;
      }
      const done = reply.id ? waiting.current.get(reply.id) : undefined;
      if (done && reply.id) {
        waiting.current.delete(reply.id);
        done(reply);
      }
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, []);
  const ask = (type: string, payload: Record<string, unknown> = {}) =>
    new Promise<Reply>((resolve, reject) => {
      const frame = target.current;
      if (!frame) return reject(new Error('The Office Editor is still starting.'));
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => {
        waiting.current.delete(id);
        reject(new Error('The Office Editor did not answer.'));
      }, 180_000);
      waiting.current.set(id, (reply) => {
        clearTimeout(timer);
        if (reply.type === 'document:error') reject(new Error(String(reply.payload?.message ?? 'The Office Editor could not do that.')));
        else resolve(reply);
      });
      frame.postMessage({ id, type, payload }, '*');
    });
  return { meta, ready, ask, exported };
}

const kindIcon = (s: Section) => (/\.pdf$/i.test(s.fileName) ? 'file' : IMAGE_FILE.test(s.fileName) ? 'image' : 'file');

function kindLabel(s: Section): string {
  const ext = s.fileName.split('.').pop()?.toLowerCase() ?? '';
  return (
    (
      {
        doc: 'Word document',
        docx: 'Word document',
        odt: 'Text document',
        rtf: 'Rich text',
        xls: 'Excel workbook',
        xlsx: 'Excel workbook',
        ods: 'Spreadsheet',
        csv: 'CSV table',
        ppt: 'PowerPoint presentation',
        pptx: 'PowerPoint presentation',
        odp: 'Presentation',
        pdf: 'PDF',
        vsd: 'Visio drawing',
        txt: 'Text',
        md: 'Markdown',
        ole: 'OLE object',
      } as Record<string, string>
    )[ext] ?? (IMAGE_FILE.test(s.fileName) ? 'Picture' : ext.toUpperCase() || 'File')
  );
}

function PdfPages({ bytes }: { bytes: Uint8Array }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    let close: (() => Promise<void>) | null = null;
    void (async () => {
      const { openPdf, renderPage } = await import('../../lib/pdf-render');
      const opened = await openPdf(bytes);
      close = opened.close;
      const el = host.current;
      if (!el) return;
      el.replaceChildren();
      for (let n = 1; n <= Math.min(opened.doc.numPages, 30) && live; n++) {
        const canvas = await renderPage(opened.doc, n, 1);
        canvas.className = 'bd-page';
        if (live) el.append(canvas);
      }
    })().catch(() => {
      if (host.current) host.current.textContent = 'This PDF could not be shown.';
    });
    return () => {
      live = false;
      void close?.();
    };
  }, [bytes]);
  return <div ref={host} class="bd-pages" role="group" aria-label="Pages" />;
}

function ImageView({ s }: { s: Section }) {
  const url = useMemo(() => URL.createObjectURL(new Blob([s.bytes as BlobPart], { type: mimeOf(s.fileName, s.type) })), [s.bytes]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img class="bd-image" src={url} alt={s.name} />;
}

async function blankSection(kind: 'word' | 'cell' | 'slide' | 'text', name: string): Promise<Section> {
  if (kind === 'word') {
    const { Document, HeadingLevel, Packer, Paragraph } = await import('docx');
    const doc = new Document({ sections: [{ children: [new Paragraph({ text: name, heading: HeadingLevel.HEADING_1 }), new Paragraph('')] }] });
    const bytes = new Uint8Array(await (await Packer.toBlob(doc)).arrayBuffer());
    return { id: sectionId(), name, hidden: false, fileName: `${name}.docx`, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes };
  }
  if (kind === 'cell') {
    const { writeXlsx } = await import('../../lib/xlsx-write');
    return {
      id: sectionId(),
      name,
      hidden: false,
      fileName: `${name}.xlsx`,
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      bytes: writeXlsx([{ name: 'Sheet1', rows: [[{ value: name, bold: true }]] }]),
    };
  }
  if (kind === 'slide') {
    const { default: PptxGenJS } = await import('pptxgenjs');
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_16x9';
    pptx.addSlide().addText(name, { x: 0.5, y: 2, w: 9, h: 1.5, fontSize: 36, bold: true, align: 'center' });
    return {
      id: sectionId(),
      name,
      hidden: false,
      fileName: `${name}.pptx`,
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      bytes: (await pptx.write({ outputType: 'uint8array' })) as Uint8Array,
    };
  }
  return { id: sectionId(), name, hidden: false, fileName: `${name}.txt`, type: 'text/plain', bytes: new TextEncoder().encode('') };
}

function BinderTool() {
  const [binder, setBinder] = useState<Binder | null>(null);
  const [fileName, setFileName] = useState('Binder.bbinder');
  const [changed, setChanged] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [showProps, setShowProps] = useState(false);
  const office = useOffice();
  const current = binder?.sections.find((s) => s.id === at) ?? null;

  const update = (next: Binder) => {
    setBinder(next);
    setChanged(true);
  };
  const setSection = (id: string, patch: Partial<Section>) => binder && update({ ...binder, sections: binder.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)) });

  const leave = () => !changed || window.confirm('This binder has changes that are not saved. Leave it anyway?');

  const openFile = (files: readonly File[]) =>
    attempt(async () => {
      const f = files[0];
      if (!f || !leave()) return;
      const opened = readBinder(new Uint8Array(await f.arrayBuffer()));
      setBinder(opened);
      setFileName(f.name);
      setChanged(false);
      setAt(opened.sections[0]?.id ?? null);
      setEditing(null);
      notify(`${f.name}: ${opened.sections.length} ${opened.sections.length === 1 ? 'section' : 'sections'}`);
    });

  useIncomingFiles(
    (files) => void openFile(files),
    (f) => /\.(obd|obt|bbinder)$/i.test(f.name),
  );

  const addSections = (files: readonly File[]) =>
    attempt(async () => {
      if (!binder) return;
      const added: Section[] = [];
      for (const f of files) {
        if (f.size > 256 * 1024 * 1024) throw new Error(`${f.name} is larger than 256 MB.`);
        added.push({ id: sectionId(), name: f.name.replace(/\.[^.]+$/, ''), hidden: false, fileName: f.name, type: mimeOf(f.name, f.type), bytes: new Uint8Array(await f.arrayBuffer()) });
      }
      const index = current ? binder.sections.findIndex((s) => s.id === current.id) + 1 : binder.sections.length;
      update({ ...binder, sections: [...binder.sections.slice(0, index), ...added, ...binder.sections.slice(index)] });
      if (added[0]) setAt(added[0].id);
    });

  const addBlank = (kind: 'word' | 'cell' | 'slide' | 'text') =>
    attempt(async () => {
      if (!binder) return;
      const names = { word: 'Document', cell: 'Spreadsheet', slide: 'Presentation', text: 'Notes' };
      let name = names[kind];
      for (let n = 2; binder.sections.some((s) => s.name === name); n++) name = `${names[kind]} ${n}`;
      const s = await blankSection(kind, name);
      const index = current ? binder.sections.findIndex((x) => x.id === current.id) + 1 : binder.sections.length;
      update({ ...binder, sections: [...binder.sections.slice(0, index), s, ...binder.sections.slice(index)] });
      setAt(s.id);
    });

  const move = (id: string, by: number) => {
    if (!binder) return;
    const list = [...binder.sections];
    const i = list.findIndex((s) => s.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j] as Section, list[i] as Section];
    update({ ...binder, sections: list });
  };

  const remove = (id: string) => {
    if (!binder) return;
    const s = binder.sections.find((x) => x.id === id);
    if (!s || !window.confirm(`Remove the section ${s.name} from the binder?`)) return;
    const rest = binder.sections.filter((x) => x.id !== id);
    update({ ...binder, sections: rest });
    if (at === id) setAt(rest[0]?.id ?? null);
    if (editing === id) setEditing(null);
  };

  const save = (as: 'obd' | 'bbinder' | 'obt') =>
    attempt(async () => {
      if (!binder) return;
      const base = fileName.replace(/\.(obd|obt|bbinder)$/i, '') || 'Binder';
      if (as === 'bbinder') {
        const out = await saveFile(`${base}.bbinder`, writeBbinder(binder), 'application/vnd.benchtop.binder+zip');
        if (out.saved) {
          setFileName(`${base}.bbinder`);
          setChanged(false);
          notify(`Saved to ${out.location}`);
        }
        return;
      }
      const misfits = binder.sections.filter((s) => !fitsObd(s));
      if (misfits.length) {
        notify(
          `An Office Binder file holds Word, Excel, PowerPoint and Visio 97–2003 files only. ${misfits.map((s) => s.name).join(', ')} ${misfits.length === 1 ? 'is' : 'are'} not; save this binder as a Benchtop binder, or save ${misfits.length === 1 ? 'that section' : 'those sections'} as .doc, .xls or .ppt first.`,
          'error',
        );
        return;
      }
      const out = await saveFile(`${base}.${as}`, writeObd(binder), 'application/x-msbinder');
      if (out.saved) {
        setFileName(`${base}.${as}`);
        setChanged(false);
        notify(`Saved to ${out.location}`);
      }
    });

  /** An Office section as a PDF, through the Office Editor. */
  const toPdf = async (s: Section): Promise<Uint8Array | null> => {
    if (!office.meta || !office.ready || !OFFICE_FILE.test(s.fileName)) return null;
    await office.ask('document:open', { buffer: s.bytes.slice().buffer, fileName: s.fileName });
    const reply = await office.ask('document:save', { targetExt: 'PDF' });
    const file = reply.payload?.file;
    return file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : null;
  };

  const print = () =>
    attempt(async () => {
      if (!binder) return;
      setBusy('Making the PDF…');
      try {
        const { binderPdf } = await import('../../lib/binder-print');
        const { pdf, skipped } = await binderPdf(binder, toPdf);
        if (editing) {
          const s = binder.sections.find((x) => x.id === editing);
          if (s) await office.ask('document:open', { buffer: s.bytes.slice().buffer, fileName: s.fileName }).catch(() => undefined);
        }
        const out = await saveFile(`${(binder.title || fileName.replace(/\.[^.]+$/, '') || 'Binder').replace(/[\\/:*?"<>|]/g, '_')}.pdf`, pdf, 'application/pdf');
        if (out.saved) notify(skipped.length ? `Saved to ${out.location}. Not printed: ${skipped.join(', ')}.` : `Saved to ${out.location}`);
      } finally {
        setBusy('');
      }
    });

  const editInOffice = (s: Section) =>
    attempt(async () => {
      if (!office.meta) throw new Error('The Office Editor is not part of this build. Save the section as a file, edit it elsewhere, then use Replace.');
      setEditing(s.id);
      setBusy(`Opening ${s.name}…`);
      try {
        await office.ask('document:open', { buffer: s.bytes.slice().buffer, fileName: s.fileName });
      } finally {
        setBusy('');
      }
    });

  const keepEdits = () =>
    attempt(async () => {
      const s = binder?.sections.find((x) => x.id === editing);
      if (!s) return;
      setBusy('Keeping the changes…');
      try {
        const format = ownFormat(s.fileName);
        const reply = await office.ask('document:save', { targetExt: format });
        const file = reply.payload?.file;
        if (!(file instanceof Blob)) throw new Error('The Office Editor did not hand over the document.');
        const name = s.fileName.replace(/\.[^.]+$/, `.${format.toLowerCase()}`);
        setSection(s.id, { bytes: new Uint8Array(await file.arrayBuffer()), fileName: name, type: mimeOf(name, file.type) });
        notify(
          name === s.fileName
            ? `${s.name} updated`
            : `${s.name} updated (now ${format}; save it as ${s.fileName.split('.').pop()?.toUpperCase()} again from the editor to put it back in an Office Binder file)`,
        );
      } finally {
        setBusy('');
      }
    });

  // The editor's own Save button hands the document over too: it goes into the section being edited.
  office.exported.current = (file, name) => {
    const s = binder?.sections.find((x) => x.id === editing);
    if (!s) return;
    void file.arrayBuffer().then((buffer) => setSection(s.id, { bytes: new Uint8Array(buffer), fileName: name, type: mimeOf(name, file.type) }));
  };

  if (!binder)
    return (
      <div class="bd-start" data-testid="binder">
        <Icon name="open" size={28} />
        <p>Keep documents, spreadsheets, presentations, PDFs and pictures together as the sections of one binder.</p>
        <div class="bd-row">
          <button
            type="button"
            class="button button-primary"
            onClick={() => {
              setBinder({ ...emptyBinder(), title: '' });
              setFileName('Binder.bbinder');
              setChanged(true);
            }}
            data-testid="bd-new"
          >
            <Icon name="plus" size={14} /> New binder
          </button>
          <button type="button" class="button" onClick={() => attempt(async () => openFile(await pickFiles('.obd,.obt,.bbinder')))} data-testid="bd-open">
            <Icon name="open" size={14} /> Open a binder…
          </button>
        </div>
        <p class="tone-muted">Opens Microsoft Office Binder files (.obd, .obt) from Office 95, 97 and 2000, and Benchtop binders (.bbinder).</p>
      </div>
    );

  return (
    <div class="bd-studio" data-testid="binder">
      <div class="bd-bar">
        <button
          type="button"
          class="button"
          onClick={() => {
            if (!leave()) return;
            setBinder(null);
            setChanged(false);
          }}
        >
          Close
        </button>
        <button type="button" class="button" onClick={() => attempt(async () => openFile(await pickFiles('.obd,.obt,.bbinder')))}>
          <Icon name="open" size={14} /> Open…
        </button>
        <button
          type="button"
          class="button button-primary"
          onClick={() => save(/\.(obd|obt)$/i.test(fileName) ? (fileName.toLowerCase().endsWith('.obt') ? 'obt' : 'obd') : 'bbinder')}
          data-testid="bd-save"
        >
          <Icon name="save" size={14} /> Save
        </button>
        <select
          class="input bd-more"
          aria-label="Save as"
          value=""
          onChange={(e) => {
            const v = e.currentTarget.value as 'obd' | 'obt' | 'bbinder';
            e.currentTarget.value = '';
            if (v) void save(v);
          }}
          data-testid="bd-save-as"
        >
          <option value="">Save as…</option>
          <option value="bbinder">Benchtop binder (.bbinder) — any files</option>
          <option value="obd">Office Binder (.obd) — Office 97–2003 files</option>
          <option value="obt">Office Binder template (.obt)</option>
        </select>
        <button type="button" class="button" onClick={print} data-testid="bd-print">
          Print to PDF
        </button>
        <button
          type="button"
          class="button"
          onClick={() =>
            attempt(async () => {
              const out = await saveFile(`${fileName.replace(/\.[^.]+$/, '')} (unbound).zip`, unbind(binder), 'application/zip');
              if (out.saved) notify(`Saved to ${out.location}`);
            })
          }
        >
          Unbind
        </button>
        <span class="bd-file">
          {fileName}
          {changed ? ' ●' : ''}
        </span>
      </div>
      {busy && (
        <p class="bd-busy" aria-live="polite">
          {busy}
        </p>
      )}
      <div class="bd-main">
        <aside class="bd-side">
          <div class="bd-row">
            <button type="button" class="button button-small" onClick={() => attempt(async () => addSections(await pickFiles('')))} data-testid="bd-add">
              <Icon name="plus" size={12} /> Add files…
            </button>
            <select
              class="input bd-new"
              aria-label="New section"
              value=""
              onChange={(e) => {
                const v = e.currentTarget.value as 'word' | 'cell' | 'slide' | 'text';
                e.currentTarget.value = '';
                if (v) void addBlank(v);
              }}
              data-testid="bd-new-section"
            >
              <option value="">New section…</option>
              <option value="word">Document (Word)</option>
              <option value="cell">Spreadsheet (Excel)</option>
              <option value="slide">Presentation (PowerPoint)</option>
              <option value="text">Text</option>
            </select>
          </div>
          <ol class="bd-sections" aria-label="Sections" data-testid="bd-sections">
            {binder.sections.map((s, i) => (
              <li
                key={s.id}
                class={`${s.id === at ? 'is-on' : ''}${s.hidden ? ' is-hidden' : ''}`}
                draggable
                onDragStart={(e) => e.dataTransfer?.setData('application/x-benchtop-section', s.id)}
                onDragOver={(e) => e.dataTransfer?.types.includes('application/x-benchtop-section') && e.preventDefault()}
                onDrop={(e) => {
                  const id = e.dataTransfer?.getData('application/x-benchtop-section');
                  if (!id || id === s.id) return;
                  e.preventDefault();
                  const list = binder.sections.filter((x) => x.id !== id);
                  const moving = binder.sections.find((x) => x.id === id);
                  if (!moving) return;
                  list.splice(
                    list.findIndex((x) => x.id === s.id),
                    0,
                    moving,
                  );
                  update({ ...binder, sections: list });
                }}
              >
                {renaming === s.id ? (
                  <input
                    class="input"
                    aria-label="Section name"
                    value={s.name}
                    ref={(el) => el?.focus()}
                    onInput={(e) => setSection(s.id, { name: e.currentTarget.value })}
                    onBlur={() => setRenaming(null)}
                    onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && setRenaming(null)}
                  />
                ) : (
                  <button type="button" class="bd-section" aria-current={s.id === at} onClick={() => setAt(s.id)} onDblClick={() => setRenaming(s.id)}>
                    <span class="bd-num">{i + 1}</span>
                    <Icon name={kindIcon(s)} size={14} />
                    <span class="bd-name">{s.name}</span>
                    {s.hidden && <span class="bd-tag">hidden</span>}
                  </button>
                )}
              </li>
            ))}
          </ol>
          {!binder.sections.length && <p class="tone-muted">No sections yet. Add files, or start a new document, spreadsheet or presentation.</p>}
          <button type="button" class="link-button" onClick={() => setShowProps(!showProps)} aria-expanded={showProps}>
            Binder properties, header and footer
          </button>
          {showProps && (
            <div class="bd-props">
              {(['title', 'author', 'subject', 'keywords', 'comments'] as const).map((k) => (
                <label key={k} class="bd-field">
                  <span>{k[0]?.toUpperCase() + k.slice(1)}</span>
                  <input class="input" value={binder[k]} onInput={(e) => update({ ...binder, [k]: e.currentTarget.value })} data-testid={`bd-${k}`} />
                </label>
              ))}
              <label class="bd-field">
                <span>Header on every printed page</span>
                <input class="input" value={binder.header} placeholder="{binder} — {section}" onInput={(e) => update({ ...binder, header: e.currentTarget.value })} />
              </label>
              <label class="bd-field">
                <span>Footer</span>
                <input class="input" value={binder.footer} placeholder="Page {page} of {pages}" onInput={(e) => update({ ...binder, footer: e.currentTarget.value })} />
              </label>
              <p class="tone-muted">{'{page}, {pages}, {section} and {binder} are filled in when printing.'}</p>
            </div>
          )}
        </aside>
        <section class="bd-view" aria-label="Section">
          {current ? (
            <>
              <div class="bd-row">
                <strong class="bd-title">{current.name}</strong>
                <span class="tone-muted">
                  {kindLabel(current)} · {formatBytes(current.bytes.length)} · {current.fileName}
                </span>
              </div>
              <div class="bd-row">
                <button type="button" class="button button-small" onClick={() => setRenaming(current.id)}>
                  Rename
                </button>
                <button type="button" class="button button-small" aria-label="Move section up" onClick={() => move(current.id, -1)}>
                  ↑
                </button>
                <button type="button" class="button button-small" aria-label="Move section down" onClick={() => move(current.id, 1)}>
                  ↓
                </button>
                <button type="button" class="button button-small" onClick={() => setSection(current.id, { hidden: !current.hidden })} data-testid="bd-hide">
                  {current.hidden ? 'Show' : 'Hide'}
                </button>
                <button
                  type="button"
                  class="button button-small"
                  onClick={() => {
                    const copy = { ...current, id: sectionId(), name: `${current.name} (copy)` };
                    const i = binder.sections.findIndex((x) => x.id === current.id);
                    update({ ...binder, sections: [...binder.sections.slice(0, i + 1), copy, ...binder.sections.slice(i + 1)] });
                    setAt(copy.id);
                  }}
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  class="button button-small"
                  onClick={() =>
                    attempt(async () => {
                      const [f] = await pickFiles('');
                      if (!f) return;
                      setSection(current.id, { bytes: new Uint8Array(await f.arrayBuffer()), fileName: f.name, type: mimeOf(f.name, f.type) });
                    })
                  }
                >
                  Replace…
                </button>
                <button
                  type="button"
                  class="button button-small"
                  onClick={() =>
                    attempt(async () => {
                      const out = await saveFile(current.fileName, current.bytes, current.type);
                      if (out.saved) notify(`Saved to ${out.location}`);
                    })
                  }
                >
                  Save as a file…
                </button>
                <button type="button" class="button button-small button-danger" onClick={() => remove(current.id)}>
                  Remove
                </button>
              </div>
              {OFFICE_FILE.test(current.fileName) && (
                <div class="bd-row">
                  {editing === current.id ? (
                    <>
                      <button type="button" class="button button-small button-primary" disabled={!!busy} onClick={keepEdits} data-testid="bd-keep">
                        Keep the changes in the binder
                      </button>
                      <button type="button" class="button button-small" onClick={() => setEditing(null)}>
                        Stop editing
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      class="button button-small"
                      disabled={office.meta === undefined || (!!office.meta && !office.ready)}
                      onClick={() => editInOffice(current)}
                      data-testid="bd-edit"
                    >
                      Edit in the Office Editor
                    </button>
                  )}
                </div>
              )}
              {editing !== current.id && (
                <div class="bd-preview" data-testid="bd-preview">
                  {/\.pdf$/i.test(current.fileName) ? (
                    <PdfPages bytes={current.bytes} />
                  ) : IMAGE_FILE.test(current.fileName) ? (
                    <ImageView s={current} />
                  ) : TEXT_FILE.test(current.fileName) ? (
                    <textarea
                      class="input bd-text"
                      aria-label={`Text of ${current.name}`}
                      value={new TextDecoder().decode(current.bytes)}
                      onChange={(e) => setSection(current.id, { bytes: new TextEncoder().encode(e.currentTarget.value) })}
                    />
                  ) : (
                    <p class="tone-muted">
                      {OFFICE_FILE.test(current.fileName)
                        ? office.meta === null
                          ? 'The Office Editor is not part of this build, so this section cannot be shown here. Save it as a file to open it elsewhere.'
                          : 'Press “Edit in the Office Editor” to see and change this section.'
                        : 'This kind of section cannot be shown here. Save it as a file to open it in its own program.'}
                    </p>
                  )}
                </div>
              )}
            </>
          ) : (
            <p class="tone-muted">Choose a section on the left.</p>
          )}
          {office.meta && (
            // The editor stays loaded (out of sight when not editing), so printing can turn Office sections into pages.
            <div class={`bd-office${editing && editing === current?.id ? '' : ' is-parked'}`}>
              <BundledFrame hosted={OFFICE} meta={office.meta} />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default defineWorkspaceTool(BinderTool);
