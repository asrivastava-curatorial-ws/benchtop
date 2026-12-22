/**
 * Email Studio: opens e-mail files (.eml, Apple Mail .emlx, Outlook .msg, .mbox
 * mailboxes, winmail.dat), shows them safely (no scripts, no pictures from the
 * internet), and edits them: the people, subject, date, priority, the body as
 * formatted text, HTML or plain text, the attachments and every other header.
 * Saves .eml (also as a draft that mail programs open for editing), .msg,
 * .mbox, HTML, PDF and text.
 */
import DOMPurify from 'dompurify';
import { zipSync } from 'fflate';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { isCfb } from '../../lib/cfb';
import {
  authResults,
  buildEml,
  buildMsg,
  emptyMail,
  joinMbox,
  type Mail,
  type MailFile,
  mailFileName,
  mailPage,
  type Priority,
  parseEml,
  parseEmlx,
  parseMsg,
  parseTnef,
  receivedHops,
  rfcDate,
  splitMbox,
} from '../../lib/mail';
import { htmlToPdf, isDesktop, pickFiles, saveFile } from '../../platform';
import { Icon } from '../../ui/icons';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';

const ACCEPT = '.eml,.emlx,.msg,.mbox,.mbx,.mbs,.dat,.tnef,.mht,.mhtml,message/rfc822,application/vnd.ms-outlook';
const MAX = 512 * 1024 * 1024;

interface Item {
  readonly key: string;
  readonly file: string;
  readonly mail: Mail;
  readonly changed: boolean;
}

let keys = 0;
const nextKey = () => `m${++keys}`;

/** The messages in a file, whatever kind of e-mail file it is. */
async function readMailFile(name: string, bytes: Uint8Array): Promise<Mail[]> {
  const lower = name.toLowerCase();
  if (isCfb(bytes)) return [await parseMsg(bytes)];
  if (bytes.length >= 4 && bytes[0] === 0x78 && bytes[1] === 0x9f && bytes[2] === 0x3e && bytes[3] === 0x22) {
    const t = parseTnef(bytes);
    return [{ ...emptyMail(), draft: false, subject: t.subject ?? name, text: t.text ?? '', html: t.html ?? '', files: t.files }];
  }
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 64));
  if (/\.(mbox|mbx|mbs)$/.test(lower) || /^From [^\r\n]*\r?\n/.test(start)) return splitMbox(bytes).map(parseEml);
  if (lower.endsWith('.emlx') || /^\s*\d+\s*\r?\n/.test(start)) return [parseEmlx(bytes)];
  return [parseEml(bytes)];
}

const purify = DOMPurify(window);

/** Message HTML made safe to edit inside the app: no scripts, styles or frames; pictures from the internet kept but not loaded. */
function editableHtml(html: string, files: readonly MailFile[], urls: Map<string, string>): string {
  const body = /<body\b[^>]*>([\s\S]*?)(?:<\/body>|$)/i.exec(html)?.[1] ?? html;
  const clean = purify.sanitize(body, {
    FORBID_TAGS: ['style', 'link', 'meta', 'base', 'title', 'form', 'input', 'button', 'textarea', 'select'],
    FORBID_ATTR: ['srcset'],
    ALLOW_DATA_ATTR: true,
    ADD_DATA_URI_TAGS: ['img'],
  });
  const doc = new DOMParser().parseFromString(`<div>${clean}</div>`, 'text/html');
  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '';
    const cid = /^cid:(.+)$/i.exec(src)?.[1];
    if (cid) {
      const f = files.find((x) => x.cid === cid);
      if (f) {
        let url = urls.get(f.id);
        if (!url) {
          url = URL.createObjectURL(new Blob([f.bytes as BlobPart], { type: f.type }));
          urls.set(f.id, url);
        }
        img.setAttribute('src', url);
        img.setAttribute('data-cid', cid);
      }
    } else if (/^https?:/i.test(src)) {
      img.setAttribute('data-remote-src', src);
      img.removeAttribute('src');
      img.setAttribute('alt', img.getAttribute('alt') || 'Picture from the internet (not loaded)');
    }
  }
  return doc.body.firstElementChild?.innerHTML ?? '';
}

/** The editor's HTML back as message HTML: pictures by Content-ID, internet pictures where they were. */
function messageHtml(edited: string): string {
  const doc = new DOMParser().parseFromString(`<div>${edited}</div>`, 'text/html');
  for (const img of doc.querySelectorAll('img')) {
    const cid = img.getAttribute('data-cid');
    if (cid) {
      img.setAttribute('src', `cid:${cid}`);
      img.removeAttribute('data-cid');
    }
    const remote = img.getAttribute('data-remote-src');
    if (remote) {
      img.setAttribute('src', remote);
      img.removeAttribute('data-remote-src');
      if (img.getAttribute('alt') === 'Picture from the internet (not loaded)') img.removeAttribute('alt');
    }
  }
  return doc.body.firstElementChild?.innerHTML ?? '';
}

const sizeText = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);

function Field({ label, value, onInput, placeholder, testId }: { label: string; value: string; onInput: (v: string) => void; placeholder?: string; testId?: string }) {
  return (
    <label class="em-field">
      <span>{label}</span>
      <input class="input" value={value} placeholder={placeholder} onInput={(e) => onInput(e.currentTarget.value)} data-testid={testId} />
    </label>
  );
}

function FormattedEditor({ mail, update }: { mail: Mail; update: (patch: Partial<Mail>) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const urls = useRef(new Map<string, string>());
  const shown = useRef('');
  useEffect(() => {
    const el = ref.current;
    // While typing, the editor holds the text; it is only refilled when the message changes elsewhere.
    if (!el || shown.current === mail.html || document.activeElement === el) return;
    el.innerHTML = editableHtml(mail.html, mail.files, urls.current);
    shown.current = mail.html;
  }, [mail.html]);
  useEffect(
    () => () => {
      for (const url of urls.current.values()) URL.revokeObjectURL(url);
    },
    [],
  );
  const run = (command: string, value?: string) => {
    ref.current?.focus();
    document.execCommand(command, false, value);
    sync();
  };
  const sync = () => {
    const el = ref.current;
    if (!el) return;
    const html = messageHtml(el.innerHTML);
    shown.current = html;
    update({ html });
  };
  return (
    <div class="em-rich">
      <div class="em-rich-bar" role="toolbar" aria-label="Formatting">
        {(
          [
            ['B', 'bold', 'Bold'],
            ['I', 'italic', 'Italic'],
            ['U', 'underline', 'Underline'],
            ['•', 'insertUnorderedList', 'Bulleted list'],
            ['1.', 'insertOrderedList', 'Numbered list'],
            ['❝', 'formatBlock', 'Quote'],
            ['⌫', 'removeFormat', 'Clear formatting'],
          ] as const
        ).map(([label, command, title]) => (
          <button
            key={command + label}
            type="button"
            class="button button-small"
            title={title}
            aria-label={title}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => run(command, command === 'formatBlock' ? 'blockquote' : undefined)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          class="button button-small"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const url = window.prompt('Link address', 'https://');
            if (url && /^(https?:|mailto:)/i.test(url)) run('createLink', url);
          }}
        >
          Link
        </button>
      </div>
      <div ref={ref} class="em-rich-body" contentEditable role="textbox" aria-multiline="true" aria-label="Message" tabIndex={0} onInput={sync} data-testid="em-body" />
    </div>
  );
}

type Tab = 'read' | 'edit' | 'headers' | 'source';
type BodyMode = 'formatted' | 'html' | 'text';

function EmailStudio() {
  const [items, setItems] = useState<Item[]>([]);
  const [at, setAt] = useState(0);
  const [tab, setTab] = useState<Tab>('read');
  const [mode, setMode] = useState<BodyMode>('formatted');
  const [dragging, setDragging] = useState(false);
  const item = items[at];
  const mail = item?.mail;

  const open = (files: readonly File[]) =>
    attempt(async () => {
      const added: Item[] = [];
      for (const file of files) {
        if (file.size > MAX) throw new Error(`${file.name} is larger than 512 MB.`);
        const mails = await readMailFile(file.name, new Uint8Array(await file.arrayBuffer()));
        for (const m of mails) added.push({ key: nextKey(), file: file.name, mail: m, changed: false });
      }
      if (!added.length) return;
      setItems((list) => [...list, ...added]);
      setAt(items.length);
      setTab('read');
      notify(added.length === 1 ? `Opened ${added[0]?.mail.subject || files[0]?.name}` : `${added.length} messages opened`);
    });

  useIncomingFiles(
    (files) => void open(files),
    (f) => /\.(eml|emlx|msg|mbox|mbx|mbs|dat|tnef)$/i.test(f.name),
  );

  const update = (patch: Partial<Mail>) => setItems((list) => list.map((x, i) => (i === at ? { ...x, mail: { ...x.mail, ...patch }, changed: true } : x)));

  const newMessage = () => {
    setItems((list) => [...list, { key: nextKey(), file: 'New message.eml', mail: { ...emptyMail(), date: '' }, changed: true }]);
    setAt(items.length);
    setTab('edit');
  };

  const closeCurrent = () => {
    if (item?.changed && !window.confirm('This message has changes that are not saved. Close it anyway?')) return;
    setItems((list) => list.filter((_, i) => i !== at));
    setAt((n) => Math.max(0, n - 1));
  };

  const save = (format: 'eml' | 'draft' | 'msg' | 'html' | 'pdf' | 'txt' | 'files') =>
    attempt(async () => {
      if (!mail) return;
      let outcome: Awaited<ReturnType<typeof saveFile>> | null = null;
      if (format === 'eml' || format === 'draft') {
        const m = format === 'draft' ? { ...mail, draft: true } : mail;
        outcome = await saveFile(mailFileName(m, 'eml'), buildEml(m), 'message/rfc822');
      } else if (format === 'msg') outcome = await saveFile(mailFileName(mail, 'msg'), buildMsg(mail), 'application/vnd.ms-outlook');
      else if (format === 'txt') {
        const head = [`From: ${mail.from}`, `To: ${mail.to}`, mail.cc ? `Cc: ${mail.cc}` : '', `Date: ${mail.date}`, `Subject: ${mail.subject}`].filter(Boolean).join('\n');
        const body = mail.text || new DOMParser().parseFromString(mail.html, 'text/html').body.textContent || '';
        outcome = await saveFile(mailFileName(mail, 'txt'), `${head}\n\n${body}\n`, 'text/plain');
      } else if (format === 'files') {
        if (!mail.files.length) return notify('This message has no attachments.');
        const entries: Record<string, Uint8Array> = {};
        for (const f of mail.files) {
          let name = f.name.replace(/[\\/:*?"<>|]/g, '_');
          for (let n = 2; entries[name]; n++) name = name.replace(/(\.[^.]*)?$/, ` (${n})$1`);
          entries[name] = f.bytes;
        }
        outcome = await saveFile(mailFileName(mail, 'zip').replace(/\.zip$/, ' attachments.zip'), zipSync(entries), 'application/zip');
      } else {
        const table = [
          ['From', mail.from],
          ['To', mail.to],
          ['Cc', mail.cc],
          ['Date', mail.date],
          ['Subject', mail.subject],
        ]
          .filter(([, v]) => v)
          .map(([k, v]) => `<tr><th>${k}</th><td>${(v as string).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</td></tr>`)
          .join('');
        const page = mailPage(mail).replace('<body>', `<body><table style="margin-bottom:16px;border-bottom:1px solid #ccc;padding-bottom:8px;font-size:13px">${table}</table>`);
        if (format === 'html') outcome = await saveFile(mailFileName(mail, 'html'), page, 'text/html');
        else if (!isDesktop) printDocument(page);
        else outcome = await saveFile(mailFileName(mail, 'pdf'), await htmlToPdf(page), 'application/pdf');
      }
      if (outcome?.saved) {
        notify(`Saved to ${outcome.location}`);
        if (format === 'eml' || format === 'msg' || format === 'draft') setItems((list) => list.map((x, i) => (i === at ? { ...x, changed: false } : x)));
      }
    });

  const saveAll = (format: 'mbox' | 'zip') =>
    attempt(async () => {
      if (!items.length) return;
      const emls = items.map((x) => buildEml(x.mail));
      if (format === 'mbox') {
        const out = await saveFile('Mailbox.mbox', joinMbox(emls), 'application/mbox');
        if (out.saved) notify(`Saved to ${out.location}`);
      } else {
        const entries: Record<string, Uint8Array> = {};
        items.forEach((x, i) => {
          entries[`${String(i + 1).padStart(3, '0')} ${mailFileName(x.mail, 'eml')}`] = emls[i] as Uint8Array;
        });
        const out = await saveFile('Messages.zip', zipSync(entries), 'application/zip');
        if (out.saved) notify(`Saved to ${out.location}`);
      }
      setItems((list) => list.map((x) => ({ ...x, changed: false })));
    });

  const addFiles = () =>
    attempt(async () => {
      const files = await pickFiles('');
      if (!files.length || !mail) return;
      const added: MailFile[] = [];
      for (const f of files) added.push({ id: nextKey(), name: f.name, type: f.type || 'application/octet-stream', bytes: new Uint8Array(await f.arrayBuffer()) });
      update({ files: [...mail.files, ...added] });
    });

  const page = useMemo(() => (mail ? mailPage(mail) : ''), [mail]);
  const source = useMemo(() => {
    if (tab !== 'source' || !mail) return '';
    const text = new TextDecoder('latin1').decode(buildEml(mail));
    return text.length > 400_000 ? `${text.slice(0, 400_000)}\n…` : text;
  }, [tab, mail]);
  const hops = useMemo(() => (mail ? receivedHops(mail.headers) : []), [mail?.headers]);
  const auth = useMemo(() => (mail ? authResults(mail.headers) : []), [mail?.headers]);

  return (
    <div
      class={`em-studio${dragging ? ' is-dragging' : ''}`}
      data-testid="email-studio"
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        setDragging(false);
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        void open(files);
      }}
    >
      <div class="em-bar">
        <button type="button" class="button button-primary" onClick={() => attempt(async () => open(await pickFiles(ACCEPT)))} data-testid="em-open">
          <Icon name="open" size={14} /> Open…
        </button>
        <button type="button" class="button" onClick={newMessage} data-testid="em-new">
          <Icon name="plus" size={14} /> New message
        </button>
        {mail && (
          <>
            <button type="button" class="button" onClick={() => save('eml')} data-testid="em-save-eml">
              <Icon name="save" size={14} /> Save .eml
            </button>
            <select
              class="input em-more"
              aria-label="Save as"
              value=""
              onChange={(e) => {
                const v = e.currentTarget.value as Parameters<typeof save>[0];
                e.currentTarget.value = '';
                if (v) void save(v);
              }}
              data-testid="em-save-as"
            >
              <option value="">Save as…</option>
              <option value="draft">Draft .eml (opens for editing in Outlook)</option>
              <option value="msg">Outlook message (.msg)</option>
              <option value="html">Web page (.html)</option>
              <option value="pdf">PDF</option>
              <option value="txt">Text (.txt)</option>
              <option value="files">Attachments (.zip)</option>
            </select>
          </>
        )}
        {items.length > 1 && (
          <>
            <button type="button" class="button" onClick={() => saveAll('mbox')} data-testid="em-save-mbox">
              Save all as .mbox
            </button>
            <button type="button" class="button" onClick={() => saveAll('zip')}>
              Save all as .eml (ZIP)
            </button>
          </>
        )}
      </div>

      {!items.length ? (
        <div class="em-empty">
          <Icon name="file" size={28} />
          <p>Open or drop e-mail files: .eml, Apple Mail .emlx, Outlook .msg, .mbox mailboxes and winmail.dat. Or start a new message.</p>
          <p class="tone-muted">Messages are shown without running scripts or loading pictures from the internet. Nothing leaves this computer.</p>
        </div>
      ) : (
        <div class={`em-main${items.length > 1 ? ' has-list' : ''}`}>
          {items.length > 1 && (
            <ul class="em-list" aria-label="Messages">
              {items.map((x, i) => (
                <li key={x.key}>
                  <button type="button" class={`em-list-item${i === at ? ' is-on' : ''}`} aria-current={i === at} onClick={() => setAt(i)}>
                    <strong>
                      {x.changed ? '● ' : ''}
                      {x.mail.subject || '(no subject)'}
                    </strong>
                    <span>{x.mail.from || x.file}</span>
                    <small>{x.mail.date}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {mail && (
            <div class="em-message">
              <div class="em-tabs" role="tablist" aria-label="Message">
                {(
                  [
                    ['read', 'Read'],
                    ['edit', 'Edit'],
                    ['headers', 'Headers'],
                    ['source', 'Source'],
                  ] as const
                ).map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} class={`em-tab${tab === k ? ' is-on' : ''}`} onClick={() => setTab(k)} data-testid={`em-tab-${k}`}>
                    {label}
                  </button>
                ))}
                <span class="em-file">
                  {item?.file}
                  {item?.changed ? ' · changed' : ''}
                </span>
                <button type="button" class="icon-button" title="Close this message" aria-label="Close this message" onClick={closeCurrent}>
                  <Icon name="close" size={14} />
                </button>
              </div>

              {tab === 'read' && (
                <div class="em-read">
                  <h2 class="em-subject">{mail.subject || '(no subject)'}</h2>
                  <dl class="em-people">
                    {(
                      [
                        ['From', mail.from],
                        ['To', mail.to],
                        ['Cc', mail.cc],
                        ['Bcc', mail.bcc],
                        ['Reply to', mail.replyTo],
                        ['Date', mail.date],
                      ] as const
                    )
                      .filter(([, v]) => v)
                      .map(([k, v]) => (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd>{v}</dd>
                        </div>
                      ))}
                    {mail.priority !== 'normal' && (
                      <div>
                        <dt>Priority</dt>
                        <dd>{mail.priority === 'high' ? 'High' : 'Low'}</dd>
                      </div>
                    )}
                  </dl>
                  <iframe class="em-frame" title="Message" sandbox="" srcdoc={page} data-testid="em-frame" />
                  {mail.files.length > 0 && <Attachments mail={mail} onOpenMessage={(f) => void open([new File([f.bytes as BlobPart], f.name)])} />}
                </div>
              )}

              {tab === 'edit' && (
                <div class="em-edit">
                  <div class="em-fields">
                    <Field label="From" value={mail.from} onInput={(v) => update({ from: v })} placeholder="Name <address@example.org>" testId="em-from" />
                    <Field label="To" value={mail.to} onInput={(v) => update({ to: v })} placeholder="Separate people with commas" testId="em-to" />
                    <Field label="Cc" value={mail.cc} onInput={(v) => update({ cc: v })} />
                    <Field label="Bcc" value={mail.bcc} onInput={(v) => update({ bcc: v })} />
                    <Field label="Reply to" value={mail.replyTo} onInput={(v) => update({ replyTo: v })} />
                    <Field label="Subject" value={mail.subject} onInput={(v) => update({ subject: v })} testId="em-subject" />
                    <div class="em-field">
                      <span>Date</span>
                      <div class="em-row">
                        <input class="input" aria-label="Date" value={mail.date} placeholder="Set when saved" onInput={(e) => update({ date: e.currentTarget.value })} />
                        <button type="button" class="button button-small" onClick={() => update({ date: rfcDate(new Date()) })}>
                          Now
                        </button>
                      </div>
                    </div>
                    <div class="em-row em-options">
                      <label class="em-check">
                        <span>Priority</span>
                        <select class="input" value={mail.priority} onChange={(e) => update({ priority: e.currentTarget.value as Priority })}>
                          <option value="high">High</option>
                          <option value="normal">Normal</option>
                          <option value="low">Low</option>
                        </select>
                      </label>
                      <label class="em-check">
                        <input type="checkbox" checked={mail.receipt} onChange={(e) => update({ receipt: e.currentTarget.checked })} /> Ask for a read receipt
                      </label>
                      <label class="em-check">
                        <input type="checkbox" checked={mail.draft} onChange={(e) => update({ draft: e.currentTarget.checked })} /> Draft (unsent)
                      </label>
                    </div>
                  </div>
                  <div class="em-body-modes" role="radiogroup" aria-label="Body">
                    {(
                      [
                        ['formatted', 'Formatted'],
                        ['html', 'HTML'],
                        ['text', 'Plain text'],
                      ] as const
                    ).map(([k, label]) => (
                      <button key={k} type="button" role="radio" aria-checked={mode === k} class={`button button-small${mode === k ? ' is-on' : ''}`} onClick={() => setMode(k)}>
                        {label}
                      </button>
                    ))}
                    {mail.html && (
                      <button
                        type="button"
                        class="button button-small"
                        onClick={() =>
                          update({
                            text:
                              new DOMParser()
                                .parseFromString(mail.html, 'text/html')
                                .body.textContent?.replace(/\n{3,}/g, '\n\n')
                                .trim() ?? '',
                          })
                        }
                      >
                        Make plain text from formatted
                      </button>
                    )}
                    {mail.html && (
                      <button type="button" class="button button-small" onClick={() => window.confirm('Remove the formatted (HTML) version and keep only plain text?') && update({ html: '' })}>
                        Plain text only
                      </button>
                    )}
                  </div>
                  {mode === 'formatted' && <FormattedEditor mail={mail} update={update} />}
                  {mode === 'html' && <textarea class="input em-code" rows={14} aria-label="HTML" value={mail.html} onInput={(e) => update({ html: e.currentTarget.value })} />}
                  {mode === 'text' && (
                    <textarea
                      class="input em-code"
                      rows={14}
                      aria-label="Plain text"
                      value={mail.text}
                      placeholder={mail.html ? 'Made from the formatted text when saved, if left empty' : ''}
                      onInput={(e) => update({ text: e.currentTarget.value })}
                      data-testid="em-text"
                    />
                  )}
                  <div class="em-files">
                    <div class="em-row">
                      <strong>Attachments</strong>
                      <button type="button" class="button button-small" onClick={addFiles} data-testid="em-attach">
                        <Icon name="plus" size={12} /> Add files…
                      </button>
                    </div>
                    {mail.files.map((f) => (
                      <div key={f.id} class="em-file-row">
                        <input
                          class="input"
                          aria-label="Attachment name"
                          value={f.name}
                          onInput={(e) => update({ files: mail.files.map((x) => (x.id === f.id ? { ...x, name: e.currentTarget.value } : x)) })}
                        />
                        <span class="tone-muted">
                          {f.type} · {sizeText(f.bytes.length)}
                          {f.cid ? ' · in the text' : ''}
                        </span>
                        <button type="button" class="icon-button" aria-label={`Remove ${f.name}`} onClick={() => update({ files: mail.files.filter((x) => x.id !== f.id) })}>
                          <Icon name="trash" size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'headers' && (
                <div class="em-headers">
                  {auth.length > 0 && (
                    <div class="em-auth" role="group" aria-label="Sender checks recorded by the receiving server">
                      {auth.map((r, i) => (
                        <span key={`${r.method}${i}`} class={`em-badge ${r.result === 'pass' ? 'is-ok' : r.result === 'none' || r.result === 'neutral' ? '' : 'is-bad'}`} title={r.detail}>
                          {r.method.toUpperCase()} {r.result}
                        </span>
                      ))}
                    </div>
                  )}
                  {hops.length > 0 && (
                    <table class="em-hops">
                      <caption>Route (oldest first)</caption>
                      <thead>
                        <tr>
                          <th scope="col">#</th>
                          <th scope="col">From</th>
                          <th scope="col">By</th>
                          <th scope="col">With</th>
                          <th scope="col">When</th>
                          <th scope="col">Delay</th>
                        </tr>
                      </thead>
                      <tbody>
                        {hops.map((h, i) => (
                          <tr key={i}>
                            <td>{i + 1}</td>
                            <td>{h.from}</td>
                            <td>{h.by}</td>
                            <td>{h.with}</td>
                            <td>{h.date?.toLocaleString('en-IN') ?? ''}</td>
                            <td>{h.delay === null ? '' : `${h.delay} s`}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  <p class="tone-muted">Other headers, kept when saving. Changing a signed message's headers or text means its DKIM signature no longer matches.</p>
                  {mail.headers.map(([k, v], i) => (
                    <div key={i} class="em-header-row">
                      <input class="input" aria-label="Header name" value={k} onInput={(e) => update({ headers: mail.headers.map((h, j) => (j === i ? [e.currentTarget.value, h[1]] : h)) })} />
                      <input class="input" aria-label={`${k} value`} value={v} onInput={(e) => update({ headers: mail.headers.map((h, j) => (j === i ? [h[0], e.currentTarget.value] : h)) })} />
                      <button type="button" class="icon-button" aria-label={`Remove ${k}`} onClick={() => update({ headers: mail.headers.filter((_, j) => j !== i) })}>
                        <Icon name="close" size={12} />
                      </button>
                    </div>
                  ))}
                  <button type="button" class="button button-small" onClick={() => update({ headers: [...mail.headers, ['X-Note', '']] })}>
                    + Header
                  </button>
                </div>
              )}

              {tab === 'source' && (
                <pre class="em-source" data-testid="em-source">
                  {source}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Attachments({ mail, onOpenMessage }: { mail: Mail; onOpenMessage: (f: MailFile) => void }) {
  return (
    <ul class="em-attachments" aria-label="Attachments">
      {mail.files.map((f) => (
        <li key={f.id}>
          <Icon name="file" size={14} />
          <span class="em-att-name">{f.name}</span>
          <span class="tone-muted">{sizeText(f.bytes.length)}</span>
          {/\.(eml|msg)$/i.test(f.name) || f.type === 'message/rfc822' ? (
            <button type="button" class="button button-small" onClick={() => onOpenMessage(f)}>
              Open
            </button>
          ) : null}
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              attempt(async () => {
                const out = await saveFile(f.name, f.bytes, f.type || 'application/octet-stream');
                if (out.saved) notify(`Saved to ${out.location}`);
              })
            }
          >
            Save
          </button>
        </li>
      ))}
    </ul>
  );
}

export default defineWorkspaceTool(EmailStudio);
