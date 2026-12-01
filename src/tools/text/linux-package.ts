import { compression, decompress } from '../../lib/decompress';
import { ToolError } from '../../lib/errors';
import { readTar } from '../../lib/tar';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `[Application]
name=org.example.GalleryGuide
runtime=org.freedesktop.Platform/x86_64/24.08
sdk=org.freedesktop.Sdk/x86_64/24.08
command=gallery-guide

[Context]
shared=network;ipc;
sockets=x11;wayland;pulseaudio;
devices=dri;all;
filesystems=home;xdg-download;
`;

const human = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} kB` : `${n} B`);
const mode = (m: number, type: string): string =>
  `${type === '5' ? 'd' : type === '2' ? 'l' : '-'}${['r', 'w', m & 0o4000 ? 's' : 'x', 'r', 'w', m & 0o2000 ? 's' : 'x', 'r', 'w', 'x'].map((c, i) => (m & (1 << (8 - i)) ? c : c === 's' ? 'S' : '-')).join('')}`;

interface Report {
  readonly kind: string;
  readonly fields: Field[];
  readonly sections: [string, string][];
  readonly warnings: string[];
}

function controlFields(text: string): Map<string, string> {
  const out = new Map<string, string>();
  let last = '';
  for (const line of text.split('\n')) {
    const m = /^([\w-]+):\s?(.*)$/.exec(line);
    if (m?.[1]) {
      last = m[1];
      out.set(last, m[2] ?? '');
    } else if (/^\s/.test(line) && last) out.set(last, `${out.get(last) ?? ''}\n${line.trim() === '.' ? '' : line.trim()}`);
  }
  return out;
}

function fileList(entries: { name: string; size: number; mode: number; type: string; link: string }[], warnings: string[]): string {
  const lines = entries.map((e) => `${mode(e.mode, e.type)} ${human(e.size).padStart(9)}  ${e.name.replace(/^\.\//, '/')}${e.type === '2' ? ` -> ${e.link}` : ''}`);
  for (const e of entries) {
    if (e.type === '0' && e.mode & 0o4000) warnings.push(`setuid file: ${e.name.replace(/^\.\//, '/')}`);
    if (e.type === '0' && e.mode & 0o002) warnings.push(`world-writable file: ${e.name.replace(/^\.\//, '/')}`);
  }
  return lines.join('\n');
}

async function deb(bytes: Uint8Array): Promise<Report> {
  const members = new Map<string, Uint8Array>();
  let at = 8;
  while (at + 60 <= bytes.length) {
    const name = new TextDecoder()
      .decode(bytes.subarray(at, at + 16))
      .trim()
      .replace(/\/$/, '');
    const size = Number(new TextDecoder().decode(bytes.subarray(at + 48, at + 58)).trim());
    members.set(name, bytes.subarray(at + 60, at + 60 + size));
    at += 60 + size + (size % 2);
  }
  const controlName = [...members.keys()].find((n) => n.startsWith('control.tar'));
  const dataName = [...members.keys()].find((n) => n.startsWith('data.tar'));
  if (!controlName) throw new ToolError('This .deb has no control archive.');
  const warnings: string[] = [];
  const control = new Map<string, string>();
  for (const e of readTar(await decompress(members.get(controlName) ?? new Uint8Array())))
    if (e.type === '0' || e.type === '\0') control.set(e.name.replace(/^\.\//, ''), new TextDecoder().decode(e.data));
  const fieldsMap = controlFields(control.get('control') ?? '');
  const sections: [string, string][] = [['control', control.get('control') ?? '']];
  for (const script of ['preinst', 'postinst', 'prerm', 'postrm', 'config', 'triggers']) {
    const body = control.get(script);
    if (!body) continue;
    sections.push([`${script} (runs as root during installation)`, body]);
    if (/curl|wget|https?:\/\//.test(body)) warnings.push(`${script} downloads from the network.`);
  }
  if (control.get('conffiles')) sections.push(['conffiles', control.get('conffiles') ?? '']);
  let dataCount = 0;
  let dataSize = 0;
  if (dataName) {
    const entries: { name: string; size: number; mode: number; type: string; link: string }[] = [];
    try {
      for (const e of readTar(await decompress(members.get(dataName) ?? new Uint8Array()))) {
        entries.push({ name: e.name, size: e.size, mode: e.mode, type: e.type, link: e.link });
        if (e.type === '0' || e.type === '\0') {
          dataCount++;
          dataSize += e.size;
        }
      }
      sections.push([`files (${dataName})`, fileList(entries, warnings)]);
    } catch (error) {
      warnings.push(`The file list could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return {
    kind: 'Debian package (.deb)',
    fields: [
      { label: 'Package', value: fieldsMap.get('Package') ?? '?' },
      { label: 'Version', value: fieldsMap.get('Version') ?? '?' },
      { label: 'Architecture', value: fieldsMap.get('Architecture') ?? '?' },
      { label: 'Maintainer', value: fieldsMap.get('Maintainer') ?? '?' },
      { label: 'Depends', value: fieldsMap.get('Depends') ?? 'none' },
      { label: 'Installed size', value: fieldsMap.get('Installed-Size') ? `${fieldsMap.get('Installed-Size')} KiB` : '?' },
      { label: 'Files', value: `${dataCount} (${human(dataSize)})` },
      { label: 'Compression', value: `${controlName.split('.').pop()} / ${dataName?.split('.').pop() ?? '?'}` },
    ],
    sections,
    warnings,
  };
}

const RPM_TAGS: Record<number, string> = {
  1000: 'Name',
  1001: 'Version',
  1002: 'Release',
  1003: 'Epoch',
  1004: 'Summary',
  1005: 'Description',
  1006: 'Build time',
  1007: 'Build host',
  1009: 'Size',
  1014: 'License',
  1016: 'Group',
  1020: 'URL',
  1021: 'OS',
  1022: 'Arch',
  1023: 'pre-install script',
  1024: 'post-install script',
  1025: 'pre-uninstall script',
  1026: 'post-uninstall script',
  1028: 'File sizes',
  1030: 'File modes',
  1047: 'Provides',
  1049: 'Requires',
  1050: 'Require versions',
  1116: 'Dir indexes',
  1117: 'Base names',
  1118: 'Dir names',
  1124: 'Payload format',
  1125: 'Payload compressor',
};

function rpmHeader(bytes: Uint8Array, at: number): { tags: Map<number, unknown>; end: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[at] !== 0x8e || bytes[at + 1] !== 0xad || bytes[at + 2] !== 0xe8) throw new ToolError('The RPM header is damaged.');
  const count = view.getUint32(at + 8, false);
  const size = view.getUint32(at + 12, false);
  const store = at + 16 + count * 16;
  const tags = new Map<number, unknown>();
  const cstr = (p: number): [string, number] => {
    let e = p;
    while (e < bytes.length && bytes[e] !== 0) e++;
    return [new TextDecoder().decode(bytes.subarray(p, e)), e + 1];
  };
  for (let i = 0; i < count; i++) {
    const e = at + 16 + i * 16;
    const tag = view.getUint32(e, false);
    const type = view.getUint32(e + 4, false);
    const offset = store + view.getUint32(e + 8, false);
    const n = view.getUint32(e + 12, false);
    if (type === 6) tags.set(tag, cstr(offset)[0]);
    else if (type === 8 || type === 9) {
      const list: string[] = [];
      let p = offset;
      for (let k = 0; k < n; k++) {
        const [s, next] = cstr(p);
        list.push(s);
        p = next;
      }
      tags.set(tag, type === 9 ? list[0] : list);
    } else if (type === 4)
      tags.set(
        tag,
        Array.from({ length: n }, (_, k) => view.getUint32(offset + k * 4, false)),
      );
    else if (type === 3)
      tags.set(
        tag,
        Array.from({ length: n }, (_, k) => view.getUint16(offset + k * 2, false)),
      );
  }
  return { tags, end: store + size };
}

async function rpm(bytes: Uint8Array): Promise<Report> {
  const sig = rpmHeader(bytes, 96);
  const mainAt = Math.ceil(sig.end / 8) * 8;
  const { tags, end } = rpmHeader(bytes, mainAt);
  const t = (n: number): string => {
    const v = tags.get(n);
    return Array.isArray(v) ? v.join(', ') : v === undefined ? '' : String(v);
  };
  const warnings: string[] = [];
  const sections: [string, string][] = [];
  sections.push(['description', t(1005)]);
  for (const tag of [1023, 1024, 1025, 1026]) if (tags.get(tag)) sections.push([`${RPM_TAGS[tag]} (runs as root)`, t(tag)]);
  const names = (tags.get(1117) as string[] | undefined) ?? [];
  const dirs = (tags.get(1118) as string[] | undefined) ?? [];
  const index = (tags.get(1116) as number[] | undefined) ?? [];
  const sizes = (tags.get(1028) as number[] | undefined) ?? [];
  const modes = (tags.get(1030) as number[] | undefined) ?? [];
  const files = names.map((n, i) => ({
    name: `${dirs[index[i] ?? 0] ?? ''}${n}`,
    size: sizes[i] ?? 0,
    mode: modes[i] ?? 0,
    type: ((modes[i] ?? 0) & 0o170000) === 0o040000 ? '5' : ((modes[i] ?? 0) & 0o170000) === 0o120000 ? '2' : '0',
    link: '',
  }));
  sections.push(['files', fileList(files, warnings)]);
  const requires = (tags.get(1049) as string[] | undefined) ?? [];
  const versions = (tags.get(1050) as string[] | undefined) ?? [];
  sections.push([
    'requires',
    requires
      .map((r, i) => `${r}${versions[i] ? ` ${versions[i]}` : ''}`)
      .filter((r) => !r.startsWith('rpmlib('))
      .join('\n'),
  ]);
  return {
    kind: 'RPM package',
    fields: [
      { label: 'Package', value: t(1000) },
      { label: 'Version', value: `${tags.get(1003) ? `${t(1003)}:` : ''}${t(1001)}-${t(1002)}` },
      { label: 'Architecture', value: t(1022) },
      { label: 'Summary', value: t(1004) },
      { label: 'License', value: t(1014) },
      { label: 'URL', value: t(1020) || '—' },
      { label: 'Files', value: `${files.filter((f) => f.type === '0').length} (${human(sizes.reduce((s, x) => s + x, 0))})` },
      { label: 'Payload', value: `${t(1124) || 'cpio'} / ${t(1125) || compression(bytes.subarray(end))}` },
    ],
    sections,
    warnings,
  };
}

function appImage(bytes: Uint8Array): Report {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = bytes[8] === 0x41 && bytes[9] === 0x49 ? (bytes[10] ?? 0) : 0;
  const is64 = bytes[4] === 2;
  const machine = view.getUint16(18, true);
  const arch = ({ 62: 'x86_64', 3: 'i386', 183: 'aarch64', 40: 'armhf' } as Record<number, string>)[machine] ?? `machine ${machine}`;
  const shoff = is64 ? Number(view.getBigUint64(40, true)) : view.getUint32(32, true);
  const shentsize = view.getUint16(is64 ? 58 : 46, true);
  const shnum = view.getUint16(is64 ? 60 : 48, true);
  const elfEnd = shoff + shentsize * shnum;
  let sq = elfEnd;
  while (sq < Math.min(bytes.length - 4, elfEnd + 1_000_000) && !(bytes[sq] === 0x68 && bytes[sq + 1] === 0x73 && bytes[sq + 2] === 0x71 && bytes[sq + 3] === 0x73)) sq++;
  const fields: Field[] = [
    { label: 'AppImage type', value: type ? String(type) : 'not marked (plain ELF?)' },
    { label: 'Runtime architecture', value: arch },
    { label: 'Runtime size', value: human(elfEnd) },
  ];
  const warnings: string[] = [];
  if (sq < bytes.length - 96 && bytes[sq] === 0x68) {
    const inodes = view.getUint32(sq + 4, true);
    const created = new Date(view.getUint32(sq + 8, true) * 1000);
    const blockSize = view.getUint32(sq + 12, true);
    const comp = ({ 1: 'gzip', 2: 'lzma', 3: 'lzo', 4: 'xz', 5: 'lz4', 6: 'zstd' } as Record<number, string>)[view.getUint16(sq + 20, true)] ?? '?';
    const used = Number(view.getBigUint64(sq + 40, true));
    fields.push(
      { label: 'SquashFS offset', value: String(sq) },
      { label: 'Files and folders', value: inodes.toLocaleString('en') },
      { label: 'Compression', value: `${comp}, ${blockSize / 1024} KiB blocks` },
      { label: 'Image size', value: human(used) },
      { label: 'Built', value: created.toISOString().slice(0, 10) },
    );
  } else warnings.push('No SquashFS image was found after the runtime.');
  const tail = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, elfEnd + 4096)));
  const update = /(zsync\|[^\0]+|gh-releases-zsync\|[^\0]+)/.exec(tail)?.[1];
  if (update) fields.push({ label: 'Update information', value: update });
  if (!tail.includes('.sha256_sig')) warnings.push('The runtime has no .sha256_sig section, so the AppImage is not signed.');
  return { kind: 'AppImage', fields, sections: [['note', 'Run "./App.AppImage --appimage-extract" to unpack the files, then inspect the squashfs-root folder.']], warnings };
}

function flatpak(text: string, kind: string): Report {
  const groups = new Map<string, Map<string, string>>();
  let group = '';
  for (const line of text.split('\n')) {
    const g = /^\[(.+)\]\s*$/.exec(line.trim());
    if (g?.[1]) {
      group = g[1];
      groups.set(group, new Map());
      continue;
    }
    const kv = /^([\w.-]+)\s*=\s*(.*)$/.exec(line.trim());
    if (kv?.[1] && group) groups.get(group)?.set(kv[1], kv[2] ?? '');
  }
  const app = groups.get('Application') ?? groups.get('Flatpak Ref') ?? new Map<string, string>();
  const ctx = groups.get('Context') ?? new Map<string, string>();
  const warnings: string[] = [];
  const list = (key: string): string[] => (ctx.get(key) ?? '').split(';').filter(Boolean);
  const fs = list('filesystems');
  if (fs.some((f) => /^(host|home|host-os|host-etc)(:rw)?$/.test(f))) warnings.push(`Broad file access: ${fs.filter((f) => /^(host|home|host-os|host-etc)/.test(f)).join(', ')}.`);
  if (list('devices').includes('all')) warnings.push('Access to all devices (devices=all).');
  if (list('sockets').includes('x11') && !list('sockets').includes('fallback-x11')) warnings.push('X11 access lets the app read other windows and keystrokes; prefer wayland with fallback-x11.');
  if ((groups.get('Session Bus Policy')?.size ?? 0) > 0 || list('sockets').includes('session-bus')) warnings.push('Session bus access beyond the defaults.');
  const fields: Field[] = [
    { label: 'Application', value: app.get('name') ?? app.get('Name') ?? '?' },
    { label: 'Runtime', value: app.get('runtime') ?? app.get('RuntimeRepo') ?? '?' },
    { label: 'Shares', value: list('shared').join(', ') || 'none' },
    { label: 'Sockets', value: list('sockets').join(', ') || 'none' },
    { label: 'Devices', value: list('devices').join(', ') || 'none' },
    { label: 'Files', value: fs.join(', ') || 'none' },
  ];
  return { kind, fields, sections: [['metadata', text.trim()]], warnings };
}

export default defineTextTool({
  input: { label: 'Package (.deb, .rpm, .AppImage, .flatpak) or Flatpak metadata', binary: true, accept: '.deb,.rpm,.appimage,.AppImage,.flatpak,.flatpakref', sample: SAMPLE },
  output: { label: 'Package contents' },
  options: [{ key: 'files', label: 'Include the file list', type: 'toggle', default: true }],
  async run(input, o, ctx) {
    const bytes = ctx.file?.bytes ?? null;
    let report: Report;
    if (!bytes) report = flatpak(input, 'Flatpak metadata');
    else if (new TextDecoder().decode(bytes.subarray(0, 8)) === '!<arch>\n') report = await deb(bytes);
    else if (bytes[0] === 0xed && bytes[1] === 0xab && bytes[2] === 0xee && bytes[3] === 0xdb) report = await rpm(bytes);
    else if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) report = appImage(bytes);
    else {
      const text = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 4_000_000)));
      const metadata = /\[Application\][\s\S]*?(?=\0|$)/.exec(text)?.[0];
      if (/^\[Flatpak Ref\]/m.test(text)) report = flatpak(text, 'Flatpak reference (.flatpakref)');
      else if (metadata) {
        report = flatpak(metadata, 'Flatpak bundle (.flatpak)');
        const ref = /(app|runtime)\/[\w.-]+\/[\w]+\/[\w.-]+/.exec(text)?.[0];
        if (ref) report.fields.unshift({ label: 'Ref', value: ref });
      } else throw new ToolError('This is not a .deb, .rpm, AppImage or Flatpak file.');
    }
    const sections = report.sections.filter(([title]) => o.files || !title.startsWith('files'));
    return { output: sections.map(([title, body]) => `── ${title} ──\n${body}`).join('\n\n'), fields: [{ label: 'Kind', value: report.kind }, ...report.fields], warnings: report.warnings };
  },
});
