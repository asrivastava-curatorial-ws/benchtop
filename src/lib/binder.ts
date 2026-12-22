/**
 * Binders: documents, spreadsheets, presentations and other files kept as the
 * ordered sections of one file, as Microsoft Office Binder (Office 95-2000)
 * did.  Reads and writes Office Binder files (.obd, templates .obt), and
 * Benchtop's own open format (.bbinder, a ZIP) for sections of any kind, and
 * prints a whole binder as one PDF with page numbers running through it.
 *
 * The .obd layout was worked out from Office 95, 97 and 2000 binders: a
 * compound file whose root has Binder's class id, a "Binder" stream listing
 * the sections in order (name, storage, hidden or not), a "HdrFtr" stream,
 * the summary streams, and one storage per section ("1", "2"…) holding that
 * document's own compound file under its program's class id.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { type CfbNode, type CfbStorage, child, clsidBytes, clsidText, isCfb, readCfb, storage, stream, writeCfb } from './cfb';

export const BINDER_CLSID = '59850400-6664-101B-B21C-00AA004BA90B';
export const BBINDER_MIME = 'application/vnd.benchtop.binder+zip';

export interface Section {
  readonly id: string;
  readonly name: string;
  readonly hidden: boolean;
  /** The section's own file. */
  readonly fileName: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

export interface Binder {
  readonly title: string;
  readonly author: string;
  readonly subject: string;
  readonly keywords: string;
  readonly comments: string;
  /** Printed on every page; {page}, {pages}, {section} and {binder} are filled in. */
  readonly header: string;
  readonly footer: string;
  readonly sections: readonly Section[];
}

export const emptyBinder = (): Binder => ({ title: '', author: '', subject: '', keywords: '', comments: '', header: '', footer: 'Page {page} of {pages}', sections: [] });

let counter = 0;
export const sectionId = (): string => `s${Date.now().toString(36)}${(counter++).toString(36)}`;

/* -------------------------------------------------------------- kinds -- */

interface Kind {
  readonly clsid: string;
  readonly ext: string;
  readonly type: string;
  readonly label: string;
  /** A stream every file of this kind has, to tell the kind when the class id is missing. */
  readonly stream: string;
}

export const OLE_KINDS: readonly Kind[] = [
  { clsid: '00020906-0000-0000-C000-000000000046', ext: 'doc', type: 'application/msword', label: 'Word 97–2003 document', stream: 'WordDocument' },
  { clsid: '00020900-0000-0000-C000-000000000046', ext: 'doc', type: 'application/msword', label: 'Word 6/95 document', stream: 'WordDocument' },
  { clsid: '00020820-0000-0000-C000-000000000046', ext: 'xls', type: 'application/vnd.ms-excel', label: 'Excel 97–2003 workbook', stream: 'Workbook' },
  { clsid: '00020810-0000-0000-C000-000000000046', ext: 'xls', type: 'application/vnd.ms-excel', label: 'Excel 5/95 workbook', stream: 'Book' },
  { clsid: '64818D10-4F9B-11CF-86EA-00AA00B929E8', ext: 'ppt', type: 'application/vnd.ms-powerpoint', label: 'PowerPoint 97–2003 presentation', stream: 'PowerPoint Document' },
  { clsid: 'EA7BAE70-FB3B-11CD-A903-00AA00510EA3', ext: 'ppt', type: 'application/vnd.ms-powerpoint', label: 'PowerPoint 95 presentation', stream: 'PowerPoint Document' },
  { clsid: '00021A12-0000-0000-C000-000000000046', ext: 'vsd', type: 'application/vnd.visio', label: 'Visio drawing', stream: 'VisioDocument' },
  { clsid: '00021A13-0000-0000-C000-000000000046', ext: 'vsd', type: 'application/vnd.visio', label: 'Visio drawing', stream: 'VisioDocument' },
  { clsid: '00021A14-0000-0000-C000-000000000046', ext: 'vsd', type: 'application/vnd.visio', label: 'Visio drawing', stream: 'VisioDocument' },
  { clsid: '00021201-0000-0000-00C0-000000000046', ext: 'pub', type: 'application/x-mspublisher', label: 'Publisher document', stream: 'Contents' },
];

/** The kind of a compound-file document: by its class id, or by the streams it has. */
export function oleKind(root: CfbStorage): Kind | null {
  const id = clsidText(root.clsid);
  const byId = OLE_KINDS.find((k) => k.clsid === id);
  if (byId) return byId;
  if (id !== '00000000-0000-0000-0000-000000000000') return null;
  if (child(root, 'WordDocument')) return OLE_KINDS[0] as Kind;
  if (child(root, 'Workbook')) return OLE_KINDS[2] as Kind;
  if (child(root, 'Book')) return OLE_KINDS[3] as Kind;
  if (child(root, 'PowerPoint Document')) return OLE_KINDS[4] as Kind;
  if (child(root, 'VisioDocument')) return OLE_KINDS[6] as Kind;
  return null;
}

/** Whether a section can go into an Office Binder file: Office's own compound-file documents can. */
export function fitsObd(section: Section): boolean {
  if (!isCfb(section.bytes)) return false;
  try {
    return oleKind(readCfb(section.bytes)) !== null;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------- Binder stream -- */

interface Record_ {
  readonly name: string;
  readonly storage: number;
  readonly hidden: boolean;
}

const HIDDEN = 0x01000000;

/** The sections listed in a "Binder" stream, in order. */
export function parseBinderStream(bytes: Uint8Array): { version: number; records: Record_[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 0x90) throw new Error('This binder\u2019s section list is damaged.');
  const headerSize = view.getUint32(0, true);
  const version = view.getUint32(4, true);
  const count = view.getUint32(0x24, true);
  const records: Record_[] = [];
  let at = headerSize;
  for (let i = 0; i < count && at + 0x38 <= bytes.length; i++) {
    const size = view.getUint32(at, true);
    if (size < 0x38 || at + size > bytes.length) break;
    const flags = view.getUint32(at + 0x14, true);
    const storageNo = view.getUint32(at + 0x18, true);
    const nameAt = view.getUint32(at + 0x2c, true);
    const nameBytes = view.getUint32(at + nameAt, true);
    let name = '';
    for (let j = 0; j + 1 < nameBytes; j += 2) {
      const c = view.getUint16(at + nameAt + 4 + j, true);
      if (!c) break;
      name += String.fromCharCode(c);
    }
    records.push({ name, storage: storageNo, hidden: (flags & HIDDEN) !== 0 });
    at += size;
  }
  return { version, records };
}

const filetime = (d: Date) => BigInt(d.getTime()) * 10_000n + 116_444_736_000_000_000n;

function guid(): Uint8Array {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[7] = ((b[7] as number) & 0x0f) | 0x40;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  return b;
}

/** A "Binder" stream for these sections (Office 97/2000 layout). */
export function binderStream(sections: readonly { name: string; hidden: boolean }[], created: Date, modified: Date): Uint8Array {
  const records = sections.map((s, i) => {
    const name = s.name.slice(0, 255);
    const nameBytes = (name.length + 1) * 2;
    const size = 0x38 + nameBytes + 24;
    const r = new Uint8Array(size);
    const v = new DataView(r.buffer);
    v.setUint32(0, size, true);
    r.set(guid(), 4);
    v.setUint32(0x14, s.hidden ? HIDDEN | 1 : 1, true);
    v.setUint32(0x18, i + 1, true);
    v.setUint32(0x2c, 0x34, true);
    v.setUint32(0x30, 0x38 + nameBytes, true);
    v.setUint32(0x34, nameBytes, true);
    for (let j = 0; j < name.length; j++) v.setUint16(0x38 + j * 2, name.charCodeAt(j), true);
    v.setUint32(0x38 + nameBytes, 1, true);
    r.set(guid(), 0x38 + nameBytes + 8);
    return r;
  });
  const head = new Uint8Array(0x90);
  const v = new DataView(head.buffer);
  v.setUint32(0, 0x90, true);
  v.setUint32(4, 8, true);
  v.setUint32(0x0c, 8, true);
  head.set(guid(), 0x14);
  v.setUint32(0x24, sections.length, true);
  v.setUint32(0x2c, sections.filter((s) => !s.hidden).length, true);
  v.setUint32(0x30, sections.length ? 1 : 0, true);
  v.setBigUint64(0x3c, filetime(created), true);
  v.setBigUint64(0x4c, filetime(modified), true);
  v.setUint32(0x54, 9, true);
  // The window's place on screen (a WINDOWPLACEMENT), as Binder leaves it.
  v.setUint32(0x64, 44, true);
  v.setUint32(0x6c, 1, true);
  for (let i = 0x70; i < 0x80; i++) head[i] = 0xff;
  v.setUint32(0x80, 22, true);
  v.setUint32(0x84, 22, true);
  v.setUint32(0x88, 830, true);
  v.setUint32(0x8c, 564, true);
  const out = new Uint8Array(head.length + records.reduce((s, r) => s + r.length, 0));
  out.set(head);
  let at = head.length;
  for (const r of records) {
    out.set(r, at);
    at += r.length;
  }
  return out;
}

/* ------------------------------------------------- summary properties -- */

const SUMMARY = 'F29F85E0-4FF9-1068-AB91-08002B27B3D9';
const DOC_SUMMARY = 'D5CDD502-2E9C-101B-9397-08002B2CF9AE';
const PROPS = { title: 2, subject: 3, author: 4, keywords: 5, comments: 6 } as const;

function codepageName(cp: number): string {
  return cp === 65001
    ? 'utf-8'
    : cp === 1200
      ? 'utf-16le'
      : cp >= 1250 && cp <= 1258
        ? `windows-${cp}`
        : cp === 932
          ? 'shift_jis'
          : cp === 936
            ? 'gbk'
            : cp === 949
              ? 'euc-kr'
              : cp === 950
                ? 'big5'
                : 'windows-1252';
}

/** The text properties of a SummaryInformation stream (title, subject, author, keywords, comments). */
export function readSummary(bytes: Uint8Array): Partial<Record<keyof typeof PROPS, string>> {
  const out: Partial<Record<keyof typeof PROPS, string>> = {};
  if (bytes.length < 48) return out;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const section = v.getUint32(44, true);
  if (section + 8 > bytes.length) return out;
  const count = v.getUint32(section + 4, true);
  const offsets = new Map<number, number>();
  for (let i = 0; i < count && section + 8 + i * 8 + 8 <= bytes.length; i++) offsets.set(v.getUint32(section + 8 + i * 8, true), section + v.getUint32(section + 12 + i * 8, true));
  const cpAt = offsets.get(1);
  const codepage = cpAt !== undefined && cpAt + 6 <= bytes.length ? v.getUint16(cpAt + 4, true) : 1252;
  for (const [key, pid] of Object.entries(PROPS) as [keyof typeof PROPS, number][]) {
    const at = offsets.get(pid);
    if (at === undefined || at + 8 > bytes.length) continue;
    const type = v.getUint16(at, true);
    const size = v.getUint32(at + 4, true);
    if (type === 0x1e && at + 8 + size <= bytes.length) out[key] = new TextDecoder(codepageName(codepage)).decode(bytes.subarray(at + 8, at + 8 + size)).replace(/\0[\s\S]*$/, '');
    else if (type === 0x1f && at + 8 + size * 2 <= bytes.length) out[key] = new TextDecoder('utf-16le').decode(bytes.subarray(at + 8, at + 8 + size * 2)).replace(/\0[\s\S]*$/, '');
  }
  return out;
}

/** A property set stream with a code page (1252) and the given text properties. */
export function writeSummary(fmtid: string, props: readonly (readonly [number, string])[]): Uint8Array {
  const encode1252 = (s: string) => Uint8Array.from([...s].map((c) => (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 0x3f)));
  const values: Uint8Array[] = [];
  const cp = new Uint8Array(8);
  new DataView(cp.buffer).setUint16(0, 2, true);
  new DataView(cp.buffer).setInt16(4, 1252, true);
  values.push(cp);
  for (const [, text] of props) {
    const raw = encode1252(text);
    const size = raw.length + 1;
    const padded = Math.ceil(size / 4) * 4;
    const b = new Uint8Array(8 + padded);
    const dv = new DataView(b.buffer);
    dv.setUint16(0, 0x1e, true);
    dv.setUint32(4, size, true);
    b.set(raw, 8);
    values.push(b);
  }
  const ids = [1, ...props.map(([id]) => id)];
  const tableSize = 8 + ids.length * 8;
  const sectionSize = tableSize + values.reduce((s, x) => s + x.length, 0);
  const out = new Uint8Array(48 + sectionSize);
  const v = new DataView(out.buffer);
  v.setUint16(0, 0xfffe, true);
  v.setUint16(2, 0, true);
  v.setUint32(4, 0x00020005, true);
  v.setUint32(24, 1, true);
  out.set(clsidBytes(fmtid), 28);
  v.setUint32(44, 48, true);
  v.setUint32(48, sectionSize, true);
  v.setUint32(52, ids.length, true);
  let at = tableSize;
  ids.forEach((id, i) => {
    v.setUint32(56 + i * 8, id, true);
    v.setUint32(60 + i * 8, at, true);
    out.set(values[i] as Uint8Array, 48 + at);
    at += (values[i] as Uint8Array).length;
  });
  return out;
}

/* ----------------------------------------------------------- .obd read -- */

const safe = (name: string) =>
  [...name]
    .map((c) => (c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? '_' : c))
    .join('')
    .trim() || 'Section';

/** Reads an Office Binder file (.obd, .obt): its properties and its sections, each as a file of its own. */
export function readObd(bytes: Uint8Array): Binder {
  const root = readCfb(bytes);
  if (clsidText(root.clsid) !== BINDER_CLSID && !child(root, 'Binder')) throw new Error('This is not an Office Binder file.');
  const list = child(root, 'Binder');
  if (list?.kind !== 'stream') throw new Error('This binder has no list of sections.');
  const { records } = parseBinderStream(list.data);
  const summaryNode = child(root, '\u0005SummaryInformation');
  const info = summaryNode?.kind === 'stream' ? readSummary(summaryNode.data) : {};
  const sections: Section[] = [];
  const used = new Set<string>();
  const add = (st: CfbStorage, name: string, hidden: boolean) => {
    used.add(st.name);
    const kind = oleKind(st);
    // The section's own compound file: its streams and storages, minus what only Binder uses.
    const children = st.children.filter((c) => c.name !== '\u0003View000' && c.name !== '\u0001Ole');
    const file = writeCfb(storage('Root Entry', children, st.clsid));
    const ext = kind?.ext ?? 'ole';
    sections.push({
      id: sectionId(),
      name: name || `Section ${sections.length + 1}`,
      hidden,
      fileName: `${safe(name || `Section ${sections.length + 1}`)}.${ext}`,
      type: kind?.type ?? 'application/x-ole-storage',
      bytes: file,
    });
  };
  for (const r of records) {
    const st = child(root, String(r.storage));
    if (st?.kind === 'storage') add(st, r.name, r.hidden);
  }
  // Section storages the list leaves out are kept too, after the listed ones.
  for (const c of root.children) if (c.kind === 'storage' && /^\d+$/.test(c.name) && !used.has(c.name)) add(c, `Section ${c.name}`, false);
  return { ...emptyBinder(), title: info.title ?? '', author: info.author ?? '', subject: info.subject ?? '', keywords: info.keywords ?? '', comments: info.comments ?? '', footer: '', sections };
}

/* ---------------------------------------------------------- .obd write -- */

/** The section as the storage it becomes inside an Office Binder file. */
function sectionStorage(section: Section, index: number): CfbStorage {
  const doc = isCfb(section.bytes) ? readCfb(section.bytes) : null;
  const kind = doc && oleKind(doc);
  if (!doc || !kind) throw new Error(`${section.name} is not a Word, Excel, PowerPoint or Visio file of the kind Office Binder holds (97–2003 formats).`);
  const children: CfbNode[] = doc.children.filter((c) => c.name !== '\u0003View000' && c.name !== '\u0001Ole');
  const ole = new Uint8Array(20);
  new DataView(ole.buffer).setUint32(0, 0x02000001, true);
  children.push(stream('\u0001Ole', ole), stream('\u0003View000', new Uint8Array(0)));
  const clsid = clsidText(doc.clsid) === '00000000-0000-0000-0000-000000000000' ? clsidBytes(kind.clsid) : doc.clsid;
  return storage(String(index + 1), children, clsid);
}

/** Writes an Office Binder file (Office 97/2000 layout); every section must be an Office compound-file document. */
export function writeObd(binder: Binder, now = new Date()): Uint8Array {
  const sections = binder.sections.map(sectionStorage);
  const summary = writeSummary(SUMMARY, [
    [PROPS.title, binder.title],
    [PROPS.subject, binder.subject],
    [PROPS.author, binder.author],
    [PROPS.keywords, binder.keywords],
    [PROPS.comments, binder.comments],
  ]);
  return writeCfb(
    storage(
      'Root Entry',
      [
        stream('\u0005SummaryInformation', summary),
        stream('\u0005DocumentSummaryInformation', writeSummary(DOC_SUMMARY, [])),
        stream('Binder', binderStream(binder.sections, now, now)),
        stream('HdrFtr', new Uint8Array(28)),
        ...sections,
      ],
      clsidBytes(BINDER_CLSID),
    ),
  );
}

/* -------------------------------------------------------------- .bbinder -- */

/** Benchtop's own binder file: a ZIP with binder.json and each section's file. */
export function writeBbinder(binder: Binder): Uint8Array {
  const entries: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = { mimetype: [strToU8(BBINDER_MIME), { level: 0 }] };
  const manifest = binder.sections.map((s, i) => {
    const path = `sections/${String(i + 1).padStart(3, '0')} ${safe(s.fileName)}`;
    entries[path] = s.bytes;
    return { name: s.name, hidden: s.hidden, file: path, fileName: s.fileName, type: s.type };
  });
  const { sections: _sections, ...props } = binder;
  entries['binder.json'] = strToU8(JSON.stringify({ format: 'benchtop-binder', version: 1, ...props, sections: manifest }, null, 1));
  return zipSync(entries as Parameters<typeof zipSync>[0]);
}

export function readBbinder(bytes: Uint8Array): Binder {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new Error('This is not a Benchtop binder (.bbinder).');
  }
  const manifest = entries['binder.json'];
  if (!manifest) throw new Error('This archive has no binder.json, so it is not a Benchtop binder.');
  const data = JSON.parse(strFromU8(manifest)) as Record<string, unknown>;
  if (data.format !== 'benchtop-binder') throw new Error('This archive is not a Benchtop binder.');
  if (typeof data.version === 'number' && data.version > 1) throw new Error('This binder was made by a newer Benchtop. Update Benchtop to open it.');
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const sections = (Array.isArray(data.sections) ? data.sections : []).flatMap((s: Record<string, unknown>) => {
    const file = entries[str(s.file)];
    return file
      ? [
          {
            id: sectionId(),
            name: str(s.name) || 'Section',
            hidden: s.hidden === true,
            fileName: str(s.fileName) || str(s.file).split('/').pop() || 'section',
            type: str(s.type) || 'application/octet-stream',
            bytes: file,
          },
        ]
      : [];
  });
  return {
    title: str(data.title),
    author: str(data.author),
    subject: str(data.subject),
    keywords: str(data.keywords),
    comments: str(data.comments),
    header: str(data.header),
    footer: str(data.footer),
    sections,
  };
}

/** Reads a binder file of either kind. */
export function readBinder(bytes: Uint8Array): Binder {
  if (isCfb(bytes)) return readObd(bytes);
  return readBbinder(bytes);
}

/** Every section's file in one ZIP (what Office's Unbind tool did). */
export function unbind(binder: Binder): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  binder.sections.forEach((s, i) => {
    entries[`${String(i + 1).padStart(2, '0')} ${safe(s.fileName)}`] = s.bytes;
  });
  return zipSync(entries);
}
