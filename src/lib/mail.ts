/**
 * E-mail files: reading .eml (MIME), .emlx (Apple Mail), .mbox mailboxes,
 * Outlook .msg and TNEF (winmail.dat) into one editable message, and writing a
 * message back as .eml (MIME), .msg (MS-OXMSG) or into an .mbox.
 */
import { type CfbNode, readCfb, storage, stream, writeCfb } from './cfb';
import { decodeCharset, decodeWords, type MimePart, parseMime, parseParams } from './eml';

export interface MailFile {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
  /** The Content-ID the HTML refers to it by (cid:…), for pictures inside the message. */
  readonly cid?: string;
}

export type Priority = 'high' | 'normal' | 'low';

export interface Mail {
  readonly from: string;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly replyTo: string;
  readonly subject: string;
  /** As written in the message (RFC 5322), or empty. */
  readonly date: string;
  readonly priority: Priority;
  /** Asks for a read receipt (Disposition-Notification-To). */
  readonly receipt: boolean;
  /** An unsent draft: mail programs open it for editing (X-Unsent: 1). */
  readonly draft: boolean;
  readonly html: string;
  readonly text: string;
  readonly files: readonly MailFile[];
  /** The other headers, in order, kept as they were (Message-ID, Received, …). */
  readonly headers: readonly (readonly [string, string])[];
}

export const emptyMail = (): Mail => ({
  from: '',
  to: '',
  cc: '',
  bcc: '',
  replyTo: '',
  subject: '',
  date: '',
  priority: 'normal',
  receipt: false,
  draft: true,
  html: '',
  text: '',
  files: [],
  headers: [],
});

let counter = 0;
const fileId = () => `f${Date.now().toString(36)}${(counter++).toString(36)}`;

const latin1 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
};
const fromLatin1 = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 255;
  return out;
};
const utf8 = (text: string) => new TextEncoder().encode(text);

/* ---------------------------------------------------------- reading eml -- */

/** Every header of a message head, in order, unfolded (repeats kept). */
export function headerList(head: string): [string, string][] {
  const out: [string, string][] = [];
  for (const line of head.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && out.length) {
      const last = out[out.length - 1] as [string, string];
      last[1] += ` ${line.trim()}`;
      continue;
    }
    const colon = line.indexOf(':');
    if (colon > 0) out.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return out;
}

const MAIN = new Set([
  'from',
  'to',
  'cc',
  'bcc',
  'reply-to',
  'subject',
  'date',
  'x-priority',
  'importance',
  'priority',
  'x-msmail-priority',
  'disposition-notification-to',
  'x-unsent',
  'mime-version',
]);
const isContentHeader = (name: string) => name.toLowerCase().startsWith('content-');

const textOf = (part: MimePart) => decodeCharset(part.body, part.params.charset ?? 'utf-8');
const dispositionOf = (part: MimePart) => parseParams(part.headers.get('content-disposition') ?? '');
const nameOf = (part: MimePart) => dispositionOf(part).params.filename ?? part.params.name ?? '';
const contentId = (part: MimePart) => (part.headers.get('content-id') ?? '').trim().replace(/^<|>$/g, '');

function extensionFor(type: string): string {
  const known: Record<string, string> = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'application/pdf': 'pdf',
    'text/plain': 'txt',
    'text/html': 'html',
    'message/rfc822': 'eml',
    'text/calendar': 'ics',
  };
  return known[type] ?? 'bin';
}

interface Collected {
  html: string[];
  text: string[];
  files: MailFile[];
}

function collect(part: MimePart, out: Collected, inAlternative = false): void {
  if (part.type === 'multipart/alternative') {
    for (const p of part.parts) collect(p, out, true);
    return;
  }
  if (part.type.startsWith('multipart/')) {
    for (const p of part.parts) collect(p, out, inAlternative);
    return;
  }
  const disposition = dispositionOf(part).value.toLowerCase();
  const name = nameOf(part);
  const cid = contentId(part);
  const isText = part.type === 'text/plain' || part.type === 'text/html';
  if (isText && disposition !== 'attachment' && !(name && !inAlternative && (out.html.length || out.text.length))) {
    if (part.type === 'text/html') out.html.push(textOf(part));
    else out.text.push(textOf(part));
    return;
  }
  if (part.type === 'application/ms-tnef' || /^winmail\.dat$/i.test(name)) {
    try {
      const t = parseTnef(part.body);
      if (t.html && !out.html.length) out.html.push(t.html);
      if (t.text && !out.text.length) out.text.push(t.text);
      out.files.push(...t.files);
      return;
    } catch {
      // Kept as a plain attachment below.
    }
  }
  let fileName = name;
  if (!fileName && part.type === 'message/rfc822') {
    const subject = decodeWords(headerList(latin1(part.body).split(/\r?\n\r?\n/)[0] ?? '').find(([k]) => k.toLowerCase() === 'subject')?.[1] ?? '');
    fileName = `${subject.replace(/[\\/:*?"<>|]/g, '_').trim() || 'message'}.eml`;
  }
  out.files.push({
    id: fileId(),
    name: fileName || `${cid ? 'picture' : 'attachment'}-${out.files.length + 1}.${extensionFor(part.type)}`,
    type: part.type,
    bytes: part.body,
    ...(cid ? { cid } : {}),
  });
}

function priorityOf(headers: readonly (readonly [string, string])[]): Priority {
  const get = (n: string) => headers.find(([k]) => k.toLowerCase() === n)?.[1] ?? '';
  const x = get('x-priority');
  const imp = `${get('importance')} ${get('priority')} ${get('x-msmail-priority')}`.toLowerCase();
  if (/^[12]/.test(x) || /high|urgent/.test(imp)) return 'high';
  if (/^[45]/.test(x) || /low|non-urgent/.test(imp)) return 'low';
  return 'normal';
}

/** A MIME message (.eml) as an editable message. */
export function parseEml(bytes: Uint8Array): Mail {
  const text = latin1(bytes);
  const blank = /\r?\n\r?\n/.exec(text);
  const head = blank ? text.slice(0, blank.index) : text;
  const all = headerList(head);
  const get = (n: string) => decodeWords(all.find(([k]) => k.toLowerCase() === n)?.[1] ?? '');
  const root = parseMime(bytes);
  const out: Collected = { html: [], text: [], files: [] };
  collect(root, out);
  return {
    from: get('from'),
    to: get('to'),
    cc: get('cc'),
    bcc: get('bcc'),
    replyTo: get('reply-to'),
    subject: get('subject'),
    date: get('date'),
    priority: priorityOf(all),
    receipt: all.some(([k]) => k.toLowerCase() === 'disposition-notification-to'),
    draft: get('x-unsent') === '1',
    html: out.html.join('\n<hr>\n'),
    text: out.text.join('\n\n'),
    files: out.files,
    headers: all.filter(([k]) => !MAIN.has(k.toLowerCase()) && !isContentHeader(k)).map(([k, v]) => [k, v] as const),
  };
}

/** Apple Mail's .emlx: a byte count, the message, then a property list. */
export function parseEmlx(bytes: Uint8Array): Mail {
  const nl = bytes.indexOf(10);
  const count = Number(latin1(bytes.subarray(0, nl)).trim());
  if (nl < 0 || !Number.isFinite(count) || count <= 0) throw new Error('This is not an Apple Mail message (.emlx).');
  return parseEml(bytes.subarray(nl + 1, nl + 1 + count));
}

/* ------------------------------------------------------------------ mbox -- */

/** The messages of an mbox mailbox, each as the bytes of an .eml. */
export function splitMbox(bytes: Uint8Array): Uint8Array[] {
  const text = latin1(bytes);
  const starts: number[] = [];
  const re = /^From [^\r\n]*\r?\n/gm;
  for (const m of text.matchAll(re)) if (m.index === 0 || text[m.index - 1] === '\n') starts.push(m.index);
  if (!starts.length) throw new Error('This is not an mbox mailbox: no "From " line starts a message.');
  return starts.map((start, i) => {
    const end = starts[i + 1] ?? text.length;
    const chunk = text.slice(start, end);
    const body = chunk
      .slice(chunk.indexOf('\n') + 1)
      .replace(/^>(>*From )/gm, '$1')
      .replace(/\r?\n$/, '');
    return fromLatin1(body);
  });
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n: number) => String(n).padStart(2, '0');

/** Messages (.eml bytes) as one mbox mailbox (mboxrd: "From " lines in bodies get a ">"). */
export function joinMbox(messages: readonly Uint8Array[], when = new Date()): Uint8Array {
  const stamp = `${DAYS[when.getUTCDay()]} ${MONTHS[when.getUTCMonth()]} ${String(when.getUTCDate()).padStart(2, ' ')} ${p2(when.getUTCHours())}:${p2(when.getUTCMinutes())}:${p2(when.getUTCSeconds())} ${when.getUTCFullYear()}`;
  const parts = messages.map((m) => {
    const text = latin1(m)
      .replace(/\r\n/g, '\n')
      .replace(/^(>*From )/gm, '>$1');
    const from = /^Return-Path:\s*<?([^>\s]+)>?/im.exec(text)?.[1] ?? /^From:.*?<?([^<>\s]+@[^<>\s]+)>?/im.exec(text)?.[1] ?? 'MAILER-DAEMON';
    return `From ${from} ${stamp}\n${text.replace(/\n*$/, '\n')}\n`;
  });
  return fromLatin1(parts.join(''));
}

/* ------------------------------------------------------------------ TNEF -- */

interface Tnef {
  subject?: string;
  text?: string;
  html?: string;
  files: MailFile[];
}

/** MAPI properties (inside TNEF): the few this reader uses, by property id. */
function mapiProps(data: Uint8Array): Map<number, Uint8Array | string | number> {
  const out = new Map<number, Uint8Array | string | number>();
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let at = 0;
  const u32 = () => {
    const v = view.getUint32(at, true);
    at += 4;
    return v;
  };
  const count = u32();
  for (let n = 0; n < count && at + 4 <= data.length; n++) {
    const type = view.getUint16(at, true);
    const id = view.getUint16(at + 2, true);
    at += 4;
    if (id >= 0x8000) {
      at += 16;
      const kind = u32();
      if (kind === 0) at += 4;
      else {
        const len = u32();
        at += len + ((4 - (len % 4)) % 4);
      }
    }
    const multi = (type & 0x1000) !== 0;
    const base = type & 0x0fff;
    const values = multi || [0x001e, 0x001f, 0x0102, 0x000d].includes(base) ? u32() : 1;
    for (let v = 0; v < values; v++) {
      if ([0x001e, 0x001f, 0x0102, 0x000d].includes(base)) {
        const len = u32();
        const bytes = data.subarray(at, at + len);
        at += len + ((4 - (len % 4)) % 4);
        if (v === 0) out.set(id, base === 0x001f ? new TextDecoder('utf-16le').decode(bytes).replace(/\0+$/, '') : base === 0x001e ? latin1(bytes).replace(/\0+$/, '') : bytes);
      } else {
        const size = base === 0x0048 ? 16 : [0x0005, 0x0006, 0x0007, 0x0014, 0x0040].includes(base) ? 8 : 4;
        if (v === 0 && size === 4) out.set(id, view.getUint32(at, true));
        at += size;
      }
    }
  }
  return out;
}

/** The body and attachments of a TNEF stream (winmail.dat). */
export function parseTnef(bytes: Uint8Array): Tnef {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 6 || view.getUint32(0, true) !== 0x223e9f78) throw new Error('This is not a TNEF file (winmail.dat).');
  let at = 6;
  const out: Tnef = { files: [] };
  let current: { name?: string; long?: string; data?: Uint8Array; type?: string; cid?: string } | null = null;
  const flush = () => {
    if (current?.data)
      out.files.push({
        id: fileId(),
        name: current.long || current.name || `attachment-${out.files.length + 1}`,
        type: current.type || 'application/octet-stream',
        bytes: current.data,
        ...(current.cid ? { cid: current.cid } : {}),
      });
    current = null;
  };
  while (at + 9 <= bytes.length) {
    const level = bytes[at] as number;
    const id = view.getUint32(at + 1, true);
    const length = view.getUint32(at + 5, true);
    const data = bytes.subarray(at + 9, at + 9 + length);
    at += 9 + length + 2;
    const attr = id & 0xffff;
    if (level === 2) {
      if (attr === 0x9002) {
        flush();
        current = {};
      } else if (current && attr === 0x8010) current.name = latin1(data).replace(/\0+$/, '');
      else if (current && attr === 0x800f) current.data = data;
      else if (current && attr === 0x9005) {
        const props = mapiProps(data);
        const long = props.get(0x3707);
        if (typeof long === 'string') current.long = long;
        const mime = props.get(0x370e);
        if (typeof mime === 'string') current.type = mime;
        const cid = props.get(0x3712);
        if (typeof cid === 'string') current.cid = cid;
        const bin = props.get(0x3701);
        if (!current.data && bin instanceof Uint8Array) current.data = bin;
      }
    } else if (level === 1) {
      if (attr === 0x8004) out.subject = latin1(data).replace(/\0+$/, '');
      else if (attr === 0x800c) out.text = latin1(data).replace(/\0+$/, '');
      else if (attr === 0x9003) {
        const props = mapiProps(data);
        const html = props.get(0x1013);
        if (html instanceof Uint8Array) out.html = decodeCharset(html, 'utf-8');
        else if (typeof html === 'string') out.html = html;
        const body = props.get(0x1000);
        if (typeof body === 'string' && !out.text) out.text = body;
      }
    }
  }
  flush();
  return out;
}

/* ------------------------------------------------------------------ .msg -- */

/** An Outlook message (.msg) as an editable message. */
export async function parseMsg(bytes: Uint8Array): Promise<Mail> {
  const module = await import('@kenjiuno/msgreader');
  // The package is CommonJS: bundlers give its class as `default`, or as `default.default`.
  const nested = module.default as unknown as { default?: typeof module.default };
  const MsgReader = nested.default ?? module.default;
  const reader = new MsgReader(bytes.slice().buffer as ArrayBuffer);
  const data = reader.getFileData() as unknown as Record<string, unknown> & { error?: string };
  if (data.error) throw new Error(`This Outlook message could not be read: ${data.error}`);
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const address = (name: string, email: string) => (name && email && name !== email ? `${/[",;<>@]/.test(name) ? `"${name.replace(/"/g, "'")}"` : name} <${email}>` : email || name);
  const recipients = (Array.isArray(data.recipients) ? data.recipients : []) as Record<string, unknown>[];
  const list = (kind: string) =>
    recipients
      .filter((r) => (str(r.recipType) || 'to') === kind)
      .map((r) => address(str(r.name), str(r.smtpAddress) || str(r.email)))
      .filter(Boolean)
      .join(', ');
  const headers = headerList(str(data.headers));
  const files: MailFile[] = [];
  const attachments = (Array.isArray(data.attachments) ? data.attachments : []) as Record<string, unknown>[];
  for (const a of attachments) {
    try {
      const got = reader.getAttachment(a as never) as { fileName: string; content: Uint8Array };
      const cid = str(a.pidContentId);
      files.push({
        id: fileId(),
        name: got.fileName || str(a.fileName) || `attachment-${files.length + 1}`,
        type: str(a.attachMimeTag) || 'application/octet-stream',
        bytes: got.content,
        ...(cid ? { cid } : {}),
      });
    } catch {
      // An attachment this reader cannot unpack (an embedded message, say) is left out.
    }
  }
  let html = str(data.bodyHtml);
  if (!html && data.html instanceof Uint8Array) html = decodeCharset(data.html, 'utf-8');
  const sent = str(data.clientSubmitTime) || str(data.messageDeliveryTime) || str(data.creationTime);
  const date = sent ? rfcDate(new Date(sent)) : (headers.find(([k]) => k.toLowerCase() === 'date')?.[1] ?? '');
  return {
    from: address(str(data.senderName), str(data.senderSmtpAddress) || str(data.senderEmail)),
    to: list('to'),
    cc: list('cc'),
    bcc: list('bcc'),
    replyTo: decodeWords(headers.find(([k]) => k.toLowerCase() === 'reply-to')?.[1] ?? ''),
    subject: str(data.subject),
    date,
    priority: priorityOf(headers),
    receipt: headers.some(([k]) => k.toLowerCase() === 'disposition-notification-to'),
    draft: !sent && !headers.length,
    html,
    text: str(data.body),
    files,
    headers: headers.filter(([k]) => !MAIN.has(k.toLowerCase()) && !isContentHeader(k)),
  };
}

/* -------------------------------------------------------- writing .eml -- */

/** A date as RFC 5322 writes it: "Mon, 21 Dec 2026 22:30:00 +0530". */
export function rfcDate(d: Date): string {
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return `${DAYS[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())} ${sign}${p2(Math.floor(abs / 60))}${p2(abs % 60)}`;
}

function base64Lines(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return (btoa(binary).match(/.{1,76}/g) ?? []).join('\r\n');
}

/** Text as quoted-printable (UTF-8), lines of at most 76 characters. */
export function quotedPrintable(text: string): string {
  const out: string[] = [];
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const bytes = utf8(line);
    let encoded = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i] as number;
      const last = i === bytes.length - 1;
      const plain = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last);
      encoded += plain ? String.fromCharCode(b) : `=${b.toString(16).toUpperCase().padStart(2, '0')}`;
    }
    // Soft line breaks keep every line within 76 characters, never splitting an =XX.
    while (encoded.length > 76) {
      let cut = 75;
      if (encoded[cut - 1] === '=') cut -= 1;
      else if (encoded[cut - 2] === '=') cut -= 2;
      out.push(`${encoded.slice(0, cut)}=`);
      encoded = encoded.slice(cut);
    }
    out.push(encoded);
  }
  return out.join('\r\n');
}

const ASCII = /^[\x20-\x7e]*$/;

/** Header text with non-ASCII words written as RFC 2047 encoded words. */
export function encodeWords(text: string): string {
  if (ASCII.test(text)) return text;
  const words: string[] = [];
  let chunk = '';
  for (const ch of text) {
    // Encoded words stay well under 75 characters (39 bytes of text each), so the
    // first one fits on the header's own line.
    if (utf8(chunk + ch).length > 39) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${btoa(latin1(utf8(w)))}?=`).join(' ');
}

/** Splits an address list at commas outside quotes and angle brackets. */
export function splitAddresses(list: string): string[] {
  const out: string[] = [];
  let current = '';
  let quoted = false;
  let angle = 0;
  for (const ch of list) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '<') angle++;
    else if (!quoted && ch === '>') angle = Math.max(0, angle - 1);
    if ((ch === ',' || ch === ';') && !quoted && !angle) {
      if (current.trim()) out.push(current.trim());
      current = '';
    } else current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** One address split into its name and e-mail address. */
export function parseAddress(text: string): { name: string; address: string } {
  const m = /^(.*?)<([^<>]*)>\s*$/.exec(text.trim());
  if (m) return { name: (m[1] as string).trim().replace(/^"|"$/g, '').replace(/\\"/g, '"'), address: (m[2] as string).trim() };
  return { name: '', address: text.trim() };
}

function encodeAddresses(list: string): string {
  return splitAddresses(list)
    .map((one) => {
      const { name, address } = parseAddress(one);
      if (!name) return address;
      if (!ASCII.test(name)) return `${encodeWords(name)} <${address}>`;
      return /[()<>[\]:;@\\,."]/.test(name) ? `"${name.replace(/(["\\])/g, '\\$1')}" <${address}>` : `${name} <${address}>`;
    })
    .join(', ');
}

/** A header line folded at spaces to stay near 78 characters. */
function fold(name: string, value: string): string {
  const words = `${name}: ${value}`.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if (line && line.length + 1 + w.length > 76) {
      lines.push(line);
      line = ` ${w}`;
    } else line = line ? `${line} ${w}` : w;
  }
  lines.push(line);
  return lines.join('\r\n');
}

function fileParams(name: string): { type: string; disposition: string } {
  if (ASCII.test(name) && !/["\\]/.test(name)) return { type: `; name="${name}"`, disposition: `; filename="${name}"` };
  const star = `UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
  return { type: `; name="${encodeWords(name).replace(/"/g, '')}"`, disposition: `; filename*=${star}` };
}

const boundary = () => `----=_Benchtop_${crypto.randomUUID().replace(/-/g, '')}`;

/** Plain text made from HTML, for the text part of a message written in HTML. */
export function htmlToPlain(html: string): string {
  const doc = typeof DOMParser !== 'undefined' ? new DOMParser().parseFromString(html, 'text/html') : null;
  if (doc) {
    for (const el of doc.querySelectorAll('script,style,head')) el.remove();
    for (const br of doc.querySelectorAll('br')) br.replaceWith('\n');
    for (const block of doc.querySelectorAll('p,div,li,tr,h1,h2,h3,h4,h5,h6,blockquote')) block.append('\n');
    for (const a of doc.querySelectorAll('a[href^="http"]')) if (a.textContent !== a.getAttribute('href')) a.append(` (${a.getAttribute('href')})`);
    return (doc.body.textContent ?? '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return html
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

/** A message as MIME (.eml). */
export function buildEml(mail: Mail, now = new Date()): Uint8Array {
  const lines: string[] = [];
  const kept = mail.headers.filter(([k]) => !MAIN.has(k.toLowerCase()) && !isContentHeader(k));
  // Trace headers (Received and the like) stay at the top, where mail programs expect them.
  const trace = /^(return-path|received|delivered-to|x-received|authentication-results|arc-|dkim-signature|x-google-dkim-signature|received-spf)/i;
  for (const [k, v] of kept.filter(([k]) => trace.test(k))) lines.push(fold(k, v));
  if (mail.from) lines.push(fold('From', encodeAddresses(mail.from)));
  if (mail.to) lines.push(fold('To', encodeAddresses(mail.to)));
  if (mail.cc) lines.push(fold('Cc', encodeAddresses(mail.cc)));
  // Only drafts carry Bcc; a sent message's copy does not show them.
  if (mail.bcc && mail.draft) lines.push(fold('Bcc', encodeAddresses(mail.bcc)));
  if (mail.replyTo) lines.push(fold('Reply-To', encodeAddresses(mail.replyTo)));
  lines.push(fold('Subject', encodeWords(mail.subject)));
  lines.push(`Date: ${mail.date || rfcDate(now)}`);
  if (!kept.some(([k]) => k.toLowerCase() === 'message-id')) lines.push(`Message-ID: <${crypto.randomUUID()}@benchtop.local>`);
  for (const [k, v] of kept.filter(([k]) => !trace.test(k))) lines.push(fold(k, v));
  if (mail.priority !== 'normal') lines.push(mail.priority === 'high' ? 'X-Priority: 1 (Highest)' : 'X-Priority: 5 (Lowest)', `Importance: ${mail.priority === 'high' ? 'High' : 'Low'}`);
  if (mail.receipt && mail.from) lines.push(fold('Disposition-Notification-To', encodeAddresses(splitAddresses(mail.from)[0] ?? mail.from)));
  if (mail.draft) lines.push('X-Unsent: 1');
  lines.push('MIME-Version: 1.0');

  const textPart = (type: 'plain' | 'html', body: string) => [`Content-Type: text/${type}; charset=utf-8`, 'Content-Transfer-Encoding: quoted-printable', '', quotedPrintable(body)].join('\r\n');
  const filePart = (f: MailFile, inline: boolean) => {
    const p = fileParams(f.name);
    return [
      `Content-Type: ${f.type || 'application/octet-stream'}${p.type}`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: ${inline ? 'inline' : 'attachment'}${p.disposition}`,
      ...(f.cid ? [`Content-ID: <${f.cid}>`] : []),
      '',
      base64Lines(f.bytes),
    ].join('\r\n');
  };
  const multipart = (type: string, parts: string[]) => {
    const b = boundary();
    return [`Content-Type: multipart/${type}; boundary="${b}"`, '', ...parts.map((p) => `--${b}\r\n${p}`), `--${b}--`, ''].join('\r\n');
  };

  const html = mail.html.trim() ? mail.html : '';
  const text = mail.text || (html ? htmlToPlain(html) : '');
  const used = new Set<string>();
  if (html) for (const f of mail.files) if (f.cid && html.includes(`cid:${f.cid}`)) used.add(f.id);
  const inline = mail.files.filter((f) => used.has(f.id));
  const attached = mail.files.filter((f) => !used.has(f.id));

  let body = html ? multipart('alternative', [textPart('plain', text), textPart('html', html)]) : textPart('plain', text);
  if (inline.length) body = multipart('related', [body, ...inline.map((f) => filePart(f, true))]);
  if (attached.length) body = multipart('mixed', [body, ...attached.map((f) => filePart(f, false))]);
  return fromLatin1(`${lines.join('\r\n')}\r\n${body.endsWith('\r\n') ? body : `${body}\r\n`}`);
}

/* -------------------------------------------------------- writing .msg -- */

const PT_INT = 0x0003;
const PT_BOOL = 0x000b;
const PT_TIME = 0x0040;
const PT_STRING = 0x001f;
const PT_BINARY = 0x0102;

type Prop =
  | { id: number; type: typeof PT_INT | typeof PT_BOOL | typeof PT_TIME; value: number | Date | boolean }
  | { id: number; type: typeof PT_STRING; value: string }
  | { id: number; type: typeof PT_BINARY; value: Uint8Array };

const tagName = (id: number, type: number) => `__substg1.0_${id.toString(16).toUpperCase().padStart(4, '0')}${type.toString(16).toUpperCase().padStart(4, '0')}`;

/** A property stream and the streams of its variable-length properties. */
function propertyStreams(props: readonly Prop[], header: Uint8Array): CfbNode[] {
  const entries = new Uint8Array(header.length + props.length * 16);
  entries.set(header);
  const view = new DataView(entries.buffer);
  const nodes: CfbNode[] = [];
  props.forEach((p, i) => {
    const at = header.length + i * 16;
    view.setUint32(at, ((p.id << 16) | p.type) >>> 0, true);
    view.setUint32(at + 4, 0x6, true);
    if (p.type === PT_STRING) {
      const bytes = new Uint8Array(p.value.length * 2);
      for (let j = 0; j < p.value.length; j++) {
        const c = p.value.charCodeAt(j);
        bytes[j * 2] = c & 255;
        bytes[j * 2 + 1] = c >> 8;
      }
      view.setUint32(at + 8, bytes.length + 2, true);
      nodes.push(stream(tagName(p.id, p.type), bytes));
    } else if (p.type === PT_BINARY) {
      view.setUint32(at + 8, p.value.length, true);
      nodes.push(stream(tagName(p.id, p.type), p.value));
    } else if (p.type === PT_TIME) {
      const ft = BigInt((p.value as Date).getTime()) * 10_000n + 116_444_736_000_000_000n;
      view.setBigUint64(at + 8, ft, true);
    } else view.setUint32(at + 8, p.type === PT_BOOL ? (p.value ? 1 : 0) : (p.value as number) >>> 0, true);
  });
  return [stream('__properties_version1.0', entries), ...nodes];
}

/** A message as an Outlook .msg file (MS-OXMSG), with its recipients and attachments. */
export function buildMsg(mail: Mail, now = new Date()): Uint8Array {
  const people = (list: string, kind: number) => splitAddresses(list).map((a) => ({ ...parseAddress(a), kind }));
  const recipients = [...people(mail.to, 1), ...people(mail.cc, 2), ...people(mail.bcc, 3)];
  const from = parseAddress(splitAddresses(mail.from)[0] ?? '');
  const sent = mail.date ? new Date(mail.date) : now;
  const when = Number.isNaN(sent.getTime()) ? now : sent;
  const html = mail.html.trim();
  const text = mail.text || (html ? htmlToPlain(html) : '');
  const display = (kind: number) =>
    recipients
      .filter((r) => r.kind === kind)
      .map((r) => r.name || r.address)
      .join('; ');
  const messageId = mail.headers.find(([k]) => k.toLowerCase() === 'message-id')?.[1];
  const props: Prop[] = [
    { id: 0x001a, type: PT_STRING, value: 'IPM.Note' },
    { id: 0x0037, type: PT_STRING, value: mail.subject },
    { id: 0x0e1d, type: PT_STRING, value: mail.subject },
    { id: 0x003d, type: PT_STRING, value: '' },
    { id: 0x1000, type: PT_STRING, value: text },
    { id: 0x0e04, type: PT_STRING, value: display(1) },
    { id: 0x0e03, type: PT_STRING, value: display(2) },
    { id: 0x0e02, type: PT_STRING, value: display(3) },
    { id: 0x0017, type: PT_INT, value: mail.priority === 'high' ? 2 : mail.priority === 'low' ? 0 : 1 },
    { id: 0x0e07, type: PT_INT, value: mail.draft ? 0x8 : 0x1 },
    { id: 0x340d, type: PT_INT, value: 0x40000 },
    { id: 0x3fde, type: PT_INT, value: 65001 },
    { id: 0x0e1b, type: PT_BOOL, value: mail.files.length > 0 },
    { id: 0x3007, type: PT_TIME, value: now },
    { id: 0x3008, type: PT_TIME, value: now },
  ];
  if (html) props.push({ id: 0x1013, type: PT_BINARY, value: utf8(html) });
  if (from.address || from.name) {
    for (const id of [0x0c1a, 0x0042]) props.push({ id, type: PT_STRING, value: from.name || from.address });
    for (const id of [0x0c1f, 0x0065, 0x5d01, 0x5d02]) props.push({ id, type: PT_STRING, value: from.address });
    for (const id of [0x0c1e, 0x0064]) props.push({ id, type: PT_STRING, value: 'SMTP' });
  }
  if (!mail.draft) for (const id of [0x0039, 0x0e06]) props.push({ id, type: PT_TIME, value: when });
  if (messageId) props.push({ id: 0x1035, type: PT_STRING, value: messageId });
  if (mail.receipt) props.push({ id: 0x0029, type: PT_BOOL, value: true });
  const transport = [...mail.headers.map(([k, v]) => `${k}: ${v}`), mail.replyTo ? `Reply-To: ${mail.replyTo}` : ''].filter(Boolean).join('\r\n');
  if (transport) props.push({ id: 0x007d, type: PT_STRING, value: `${transport}\r\n` });

  const top = new Uint8Array(32);
  const tv = new DataView(top.buffer);
  tv.setUint32(8, recipients.length, true);
  tv.setUint32(12, mail.files.length, true);
  tv.setUint32(16, recipients.length, true);
  tv.setUint32(20, mail.files.length, true);

  const children: CfbNode[] = [
    ...propertyStreams(props, top),
    storage('__nameid_version1.0', [stream('__substg1.0_00020102', new Uint8Array(0)), stream('__substg1.0_00030102', new Uint8Array(0)), stream('__substg1.0_00040102', new Uint8Array(0))]),
  ];
  recipients.forEach((r, i) => {
    const rp: Prop[] = [
      { id: 0x0c15, type: PT_INT, value: r.kind },
      { id: 0x3000, type: PT_INT, value: i },
      { id: 0x3001, type: PT_STRING, value: r.name || r.address },
      { id: 0x3002, type: PT_STRING, value: 'SMTP' },
      { id: 0x3003, type: PT_STRING, value: r.address },
      { id: 0x39fe, type: PT_STRING, value: r.address },
      { id: 0x0ffe, type: PT_INT, value: 6 },
    ];
    children.push(storage(`__recip_version1.0_#${i.toString(16).toUpperCase().padStart(8, '0')}`, propertyStreams(rp, new Uint8Array(8))));
  });
  mail.files.forEach((f, i) => {
    const inline = !!(f.cid && html.includes(`cid:${f.cid}`));
    const dot = f.name.lastIndexOf('.');
    const ap: Prop[] = [
      { id: 0x3705, type: PT_INT, value: 1 },
      { id: 0x0e21, type: PT_INT, value: i },
      { id: 0x370b, type: PT_INT, value: 0xffffffff },
      { id: 0x3701, type: PT_BINARY, value: f.bytes },
      { id: 0x3707, type: PT_STRING, value: f.name },
      { id: 0x3704, type: PT_STRING, value: f.name.length <= 12 ? f.name : `${f.name.slice(0, 6)}~1${dot > 0 ? f.name.slice(dot, dot + 4) : ''}` },
      { id: 0x3001, type: PT_STRING, value: f.name },
      { id: 0x3703, type: PT_STRING, value: dot > 0 ? f.name.slice(dot) : '' },
      { id: 0x370e, type: PT_STRING, value: f.type || 'application/octet-stream' },
      { id: 0x0ffe, type: PT_INT, value: 7 },
    ];
    if (f.cid) ap.push({ id: 0x3712, type: PT_STRING, value: f.cid });
    if (inline) ap.push({ id: 0x7ffe, type: PT_BOOL, value: true });
    children.push(storage(`__attach_version1.0_#${i.toString(16).toUpperCase().padStart(8, '0')}`, propertyStreams(ap, new Uint8Array(8))));
  });
  return writeCfb(storage('Root Entry', children));
}

/** Whether bytes look like an Outlook message (a compound file with message properties). */
export function looksLikeMsg(bytes: Uint8Array): boolean {
  try {
    const root = readCfb(bytes);
    return root.children.some((c) => c.name === '__properties_version1.0') && root.children.some((c) => c.name.startsWith('__substg1.0_'));
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------- headers -- */

export interface Hop {
  readonly from: string;
  readonly by: string;
  readonly with: string;
  readonly date: Date | null;
  /** Seconds since the hop before it. */
  readonly delay: number | null;
}

/** The servers a message passed through, from the first to the last (its Received headers, oldest first). */
export function receivedHops(headers: readonly (readonly [string, string])[]): Hop[] {
  const received = headers.filter(([k]) => k.toLowerCase() === 'received').map(([, v]) => v);
  const hops = received.reverse().map((v) => {
    const at = v.lastIndexOf(';');
    const date =
      at >= 0
        ? new Date(
            v
              .slice(at + 1)
              .trim()
              .replace(/\s*\(.*\)\s*$/, ''),
          )
        : null;
    const part = (word: string) => new RegExp(`\\b${word}\\s+([^\\s;]+(?:\\s*\\([^)]*\\))?)`, 'i').exec(v)?.[1]?.trim() ?? '';
    return { from: part('from'), by: part('by'), with: part('with'), date: date && !Number.isNaN(date.getTime()) ? date : null, delay: null as number | null };
  });
  for (let i = 1; i < hops.length; i++) {
    const a = hops[i - 1]?.date;
    const b = hops[i]?.date;
    if (a && b) (hops[i] as { delay: number | null }).delay = Math.round((b.getTime() - a.getTime()) / 1000);
  }
  return hops;
}

export interface AuthResult {
  readonly method: string;
  readonly result: string;
  readonly detail: string;
}

/** SPF, DKIM, DMARC and ARC verdicts from Authentication-Results headers. */
export function authResults(headers: readonly (readonly [string, string])[]): AuthResult[] {
  const out: AuthResult[] = [];
  for (const [k, v] of headers) {
    if (k.toLowerCase() !== 'authentication-results' && k.toLowerCase() !== 'arc-authentication-results') continue;
    for (const piece of v.split(';').slice(1)) {
      const m = /^\s*(spf|dkim|dmarc|arc|bimi|dkim-atps|auth|iprev)\s*=\s*([a-z]+)\s*(.*)$/i.exec(piece);
      if (m) out.push({ method: (m[1] as string).toLowerCase(), result: (m[2] as string).toLowerCase(), detail: (m[3] as string).trim() });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ view -- */

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

function dataUrl(f: MailFile): string {
  return `data:${f.type || 'application/octet-stream'};base64,${base64Lines(f.bytes).replace(/\r\n/g, '')}`;
}

/** The message as a page to show in a sandboxed frame: scripts never run, remote pictures only when asked. */
export function mailPage(mail: Mail, options: { remote?: boolean } = {}): string {
  let body = mail.html
    ? mail.html
        .replace(/<script\b[\s\S]*?<\/script>/gi, '')
        .replace(/<(?:iframe|object|embed|base|meta|link)\b[^>]*>/gi, '')
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    : `<div class="mail-text">${escapeHtml(mail.text).replace(/\bhttps?:\/\/[^\s<>&"']+[^\s<>&"'.,;:!?)]/g, (url) => `<a href="${url}">${url}</a>`)}</div>`;
  for (const f of mail.files) if (f.cid) body = body.split(`cid:${f.cid}`).join(dataUrl(f));
  const policy = `default-src 'none'; img-src data:${options.remote ? ' https: http:' : ''}; media-src data:; style-src 'unsafe-inline'${options.remote ? ' https:' : ''}; font-src data:`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><base target="_blank"><style>
body { margin: 0; padding: 16px; font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: #1a1f24; background: #fff; overflow-wrap: anywhere; }
.mail-text { white-space: pre-wrap; }
img { max-width: 100%; height: auto; }
</style></head><body>${body}</body></html>`;
}

/** The file name a message would be saved under. */
export function mailFileName(mail: Mail, ext: string): string {
  return `${
    (mail.subject || 'message')
      .replace(/[\\/:*?"<>|\r\n]/g, '_')
      .trim()
      .slice(0, 100) || 'message'
  }.${ext}`;
}
