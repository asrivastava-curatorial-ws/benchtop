/**
 * Office editor: word documents, spreadsheets and presentations in the bundled ONLYOFFICE
 * editors (ranuts/document, which runs them and their file converter entirely in the page).
 * Benchtop's bar starts and opens documents and saves them through its own Save dialog; the
 * editors' own Save and "Download as" come here too.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { pickFile, saveFile } from '../../platform';
import { Icon } from '../../ui/icons';
import { notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { BundledFrame, type Hosted, MissingApp, useBundledApp } from './bundled-app';

const HOSTED: Hosted = { app: 'office-editor', title: 'Office editor', hint: '' };

type Kind = 'word' | 'cell' | 'slide' | 'pdf';

interface KindInfo {
  readonly label: string;
  readonly ext: string;
  /** Formats it can be saved in, its own first. */
  readonly formats: readonly string[];
}

export const KINDS: Readonly<Record<Kind, KindInfo>> = {
  word: { label: 'Document', ext: '.docx', formats: ['DOCX', 'ODT', 'RTF', 'TXT', 'PDF'] },
  cell: { label: 'Spreadsheet', ext: '.xlsx', formats: ['XLSX', 'ODS', 'CSV', 'PDF'] },
  slide: { label: 'Presentation', ext: '.pptx', formats: ['PPTX', 'ODP', 'PDF'] },
  pdf: { label: 'PDF', ext: '.pdf', formats: ['PDF'] },
};

const EXTENSIONS: Readonly<Record<string, Kind>> = {
  docx: 'word',
  doc: 'word',
  odt: 'word',
  rtf: 'word',
  txt: 'word',
  xlsx: 'cell',
  xls: 'cell',
  ods: 'cell',
  csv: 'cell',
  pptx: 'slide',
  ppt: 'slide',
  odp: 'slide',
  pdf: 'pdf',
};

export const ACCEPT = Object.keys(EXTENSIONS)
  .map((ext) => `.${ext}`)
  .join(',');

/** What kind of document a file name is, by its extension. */
export function kindOf(name: string): Kind | null {
  return EXTENSIONS[name.split('.').pop()?.toLowerCase() ?? ''] ?? null;
}

/** The file name with another extension. */
export function renamed(name: string, format: string): string {
  const base = name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name;
  return `${base || 'Untitled'}.${format.toLowerCase()}`;
}

/** The format a document is saved in by default: its own, or the current one for old formats. */
export function ownFormat(name: string): string {
  const ext = name.split('.').pop()?.toUpperCase() ?? '';
  return ({ DOC: 'DOCX', XLS: 'XLSX', PPT: 'PPTX' } as Record<string, string>)[ext] ?? ext;
}

interface Reply {
  readonly id?: string;
  readonly type?: string;
  readonly payload?: Record<string, unknown>;
}

function OfficeEditor() {
  const meta = useBundledApp(HOSTED.app);
  const target = useRef<Window | null>(null);
  const waiting = useRef(new Map<string, (reply: Reply) => void>());
  const [ready, setReady] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      const reply = event.data as Reply | null;
      if (!reply || typeof reply.type !== 'string' || !reply.type.startsWith('document:')) return;
      if (target.current && event.source !== target.current) return;
      if (reply.type === 'document:ready') {
        // The editor says so on its load event: answer the window that spoke.
        target.current = event.source as Window;
        setReady(true);
        return;
      }
      if (reply.type === 'document:dirty-changed') setDirty(Boolean(reply.payload?.dirty));
      if (reply.type === 'document:export') {
        const file = reply.payload?.file;
        if (file instanceof Blob) void store(String(reply.payload?.fileName ?? 'document'), file);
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

  useEffect(() => {
    // A new frame (after Reload) says hello again.
    target.current = null;
    setReady(false);
    setName(null);
    setDirty(false);
  }, [reload]);

  if (meta === undefined) return <p class="tool-loading">Loading…</p>;
  if (meta === null) return <MissingApp name="The office editor" />;

  const ask = (type: string, payload: Record<string, unknown> = {}) =>
    new Promise<Reply>((resolve, reject) => {
      const frame = target.current;
      if (!frame) {
        reject(new Error('The editor is still starting.'));
        return;
      }
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const timer = setTimeout(() => {
        waiting.current.delete(id);
        reject(new Error('The editor did not answer.'));
      }, 180_000);
      waiting.current.set(id, (reply) => {
        clearTimeout(timer);
        if (reply.type === 'document:error') reject(new Error(String(reply.payload?.message ?? 'The editor could not do that.')));
        else resolve(reply);
      });
      frame.postMessage({ id, type, payload }, '*');
    });

  const run = async (label: string, job: () => Promise<void>) => {
    setBusy(label);
    try {
      await job();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setBusy('');
    }
  };

  const leave = () => !dirty || window.confirm('Leave this document? Its unsaved changes will be lost.');

  async function store(fileName: string, file: Blob) {
    const outcome = await saveFile(fileName, file, file.type || 'application/octet-stream');
    if (outcome.saved) notify(`Saved ${outcome.location}`);
  }

  const create = (kind: Kind) => {
    if (!leave()) return;
    void run(`Starting a new ${KINDS[kind].label.toLowerCase()}…`, async () => {
      const reply = await ask('document:new', { ext: KINDS[kind].ext });
      setName(String(reply.payload?.fileName ?? `Untitled${KINDS[kind].ext}`));
      setDirty(false);
    });
  };

  const open = async () => {
    if (!leave()) return;
    const file = await pickFile(ACCEPT);
    if (!file) return;
    if (!kindOf(file.name)) {
      notify(`${file.name} is not a document, spreadsheet, presentation or PDF this editor opens.`, 'error');
      return;
    }
    await run(`Opening ${file.name}…`, async () => {
      const reply = await ask('document:open', { buffer: await file.arrayBuffer(), fileName: file.name });
      setName(String(reply.payload?.fileName ?? file.name));
      setDirty(false);
    });
  };

  const save = (format: string) => {
    if (!name) return;
    void run(`Saving as ${format}…`, async () => {
      const reply = await ask('document:save', { targetExt: format });
      const file = reply.payload?.file;
      if (!(file instanceof Blob)) throw new Error('The editor did not hand over the file.');
      await store(format === ownFormat(name) ? String(reply.payload?.fileName ?? renamed(name, format)) : renamed(name, format), file);
    });
  };

  const kind = name ? kindOf(name) : null;
  const version = meta.version ?? meta.commit?.slice(0, 7);
  return (
    <div class="tool bundled-app office-tool" data-testid="office-editor">
      <div class="bundled-bar office-bar">
        <div class="office-group" role="group" aria-label="New">
          {(['word', 'cell', 'slide'] as const).map((k) => (
            <button key={k} type="button" class="button button-small" disabled={!ready || busy !== ''} onClick={() => create(k)} data-testid={`office-new-${k}`}>
              <Icon name="plus" size={14} /> {KINDS[k].label}
            </button>
          ))}
        </div>
        <button type="button" class="button button-small" disabled={!ready || busy !== ''} onClick={() => void open()} data-testid="office-open">
          <Icon name="open" size={14} /> Open…
        </button>
        <button
          type="button"
          class="button button-small button-primary"
          disabled={!name || busy !== ''}
          onClick={() => name && save(ownFormat(name))}
          data-testid="office-save"
          title="Save in the document's own format"
        >
          <Icon name="save" size={14} /> Save
        </button>
        <select
          class="select select-small office-format"
          aria-label="Save as another format"
          disabled={!name || !kind || busy !== ''}
          value=""
          onChange={(event) => {
            const format = event.currentTarget.value;
            event.currentTarget.value = '';
            if (format) save(format);
          }}
          data-testid="office-save-as"
        >
          <option value="">Save as…</option>
          {(kind ? KINDS[kind].formats : []).map((format) => (
            <option key={format} value={format}>
              {format}
            </option>
          ))}
        </select>
        <p class="bundled-hint office-status" data-testid="office-status" aria-live="polite">
          {busy || (name ? `${name}${dirty ? ' — unsaved changes' : ''}` : ready ? 'Start a document, spreadsheet or presentation, or open a file.' : 'Starting the editor…')}
        </p>
        <span class="bundled-meta" title={meta.homepage}>
          {meta.name} {version} · {meta.licence}
        </span>
        <button
          type="button"
          class="button button-small"
          onClick={() => {
            if (leave()) setReload(reload + 1);
          }}
          title="Start the editor again (unsaved work is lost)"
        >
          <Icon name="refresh" size={14} /> Reload
        </button>
      </div>
      <div class="office-stage">
        <BundledFrame key={reload} hosted={HOSTED} meta={meta} />
        {!name && (
          <div class="office-empty" data-testid="office-empty">
            <p>{ready ? 'Word documents, spreadsheets, presentations and PDFs, edited here and saved where you choose.' : 'Starting the editor…'}</p>
            <p class="control-help">Opens DOCX, DOC, ODT, RTF, TXT, XLSX, XLS, ODS, CSV, PPTX, PPT, ODP and PDF files.</p>
          </div>
        )}
      </div>
    </div>
  );
}

export default defineWorkspaceTool(OfficeEditor);
