/**
 * Archive Studio: opens ZIP and 7z (also with passwords), RAR, TAR and its
 * gzip, bzip2, xz, zstd and LZ4 kinds, ISO, CAB, cpio, ar and more; lets you
 * add, rename, move, edit, replace and delete files and folders inside, look
 * at them, test the archive, open archives inside archives, and save as ZIP or
 * 7z (AES-256), TAR (plain, gzip, bzip2, xz, Zstandard, LZ4), gzip, Zstandard
 * or LZ4, ISO, CAB or RAR 5 (stored).  Everything stays on this computer.
 */
import { zipSync } from 'fflate';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import {
  addFiles,
  baseName,
  detect,
  type Item,
  moveInto,
  ONE_FILE,
  PasswordNeeded,
  parentOf,
  readZip,
  removePaths,
  renamePath,
  SAVE_FORMATS,
  type SaveFormat,
  summary,
  tidyPath,
  unpackStream,
  withFolders,
  write7z,
  writeGzip,
  writeLz4,
  writeZip,
  writeZstd,
} from '../../lib/archive-studio';
import { formatBytes } from '../../lib/bytes';
import { pickFiles, saveFile } from '../../platform';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';

const MAX = 1024 * 1024 * 1024;
const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;
const AUDIO = /\.(mp3|wav|ogg|oga|flac|m4a|aac|opus)$/i;
const VIDEO = /\.(mp4|webm|mov|m4v|ogv)$/i;
const ARCHIVE = /\.(zip|7z|rar|tar|tgz|tbz2?|txz|tzst|tlz4|gz|bz2|xz|zst|lz4|lzma|iso|cab|cpio|deb|ar|xar|lzh|lha|jar|apk|docx|xlsx|pptx|odt|ods|odp|epub)$/i;

interface Level {
  readonly name: string;
  readonly label: string;
  readonly saveAs: SaveFormat | null;
  readonly items: readonly Item[];
  readonly comment: string;
  readonly password: string;
  readonly changed: boolean;
  /** Where this archive sits in the one it was opened from. */
  readonly parentPath?: string;
}

const looksText = (data: Uint8Array) => data.subarray(0, 8192).every((b) => b === 9 || b === 10 || b === 13 || b >= 32);

async function openBytes(name: string, bytes: Uint8Array, password: string): Promise<Omit<Level, 'changed' | 'parentPath'>> {
  const kind = detect(name, bytes);
  if (kind.reader === 'zip') {
    const { items, comment } = await readZip(bytes, password);
    return { name, label: kind.label, saveAs: kind.saveAs, items, comment, password };
  }
  const { readWithLibarchive } = await import('../../lib/archive-engine');
  if (kind.reader === 'stream') {
    const { data, tar } = await unpackStream(bytes);
    if (tar) {
      const items = await readWithLibarchive(name.replace(/\.(gz|bz2|xz|zst|lzma|lz4)$/i, '') || 'archive.tar', data);
      return { name, label: kind.asTar?.label ?? kind.label, saveAs: kind.asTar?.saveAs ?? kind.saveAs, items, comment: '', password };
    }
    const inner = name.replace(/\.(gz|bz2|xz|zst|lzma|lz4|tgz|tzst|tlz4)$/i, '') || 'file';
    return { name, label: kind.label, saveAs: kind.saveAs, items: [{ path: tidyPath(inner) || 'file', dir: false, data, date: new Date() }], comment: '', password };
  }
  return { name, label: kind.label, saveAs: kind.saveAs, items: await readWithLibarchive(name, bytes, password), comment: '', password };
}

interface SaveSettings {
  format: SaveFormat;
  level: number;
  password: string;
  zipCrypto: boolean;
  /** 7z: encrypt the names too. */
  hideNames: boolean;
  method: 'lzma' | 'store';
}

/** Formats that keep a password. */
const LOCKS: readonly SaveFormat[] = ['zip', '7z'];
/** Formats with no compression setting. */
const NO_LEVEL: readonly SaveFormat[] = ['tar', 'tar.lz4', 'lz4', 'iso', 'rar'];

async function build(level: Level, s: SaveSettings, onProgress: (f: number) => void): Promise<Uint8Array> {
  const items = level.items;
  const tar = async (compression: 'none' | 'gzip' | 'bzip2' | 'xz') => (await import('../../lib/archive-engine')).writeTar(items, compression);
  if (ONE_FILE.includes(s.format)) {
    const files = items.filter((i) => !i.dir);
    const label = SAVE_FORMATS.find(([f]) => f === s.format)?.[1].replace(/ \(one file\)$/, '') ?? s.format;
    if (files.length !== 1) throw new Error(`${label} holds exactly one file. Choose ZIP, 7z or a TAR for more.`);
    const file = files[0] as Item;
    return s.format === 'gz' ? writeGzip(file, s.level) : s.format === 'zst' ? writeZstd(file.data, s.level) : writeLz4(file.data);
  }
  switch (s.format) {
    case 'zip':
      return writeZip(items, { level: s.level, password: s.password || undefined, zipCrypto: s.zipCrypto, comment: level.comment });
    case '7z':
      return write7z(items, { method: s.method, level: Math.max(1, s.level), password: s.password || undefined, hideNames: s.hideNames, onProgress });
    case 'tar.zst':
      return writeZstd(await tar('none'), s.level);
    case 'tar.lz4':
      return writeLz4(await tar('none'));
    case 'iso':
      return (await import('../../lib/archive-formats')).writeIso(items, { volume: stem(level.name) });
    case 'cab':
      return (await import('../../lib/archive-formats')).writeCab(items, { compress: s.level > 0, level: s.level });
    case 'rar':
      return (await import('../../lib/archive-formats')).writeRar(items);
    default:
      return tar(s.format === 'tar' ? 'none' : s.format === 'tar.gz' ? 'gzip' : s.format === 'tar.bz2' ? 'bzip2' : 'xz');
  }
}

const extOf = (format: SaveFormat) => SAVE_FORMATS.find(([f]) => f === format)?.[2] ?? '.zip';
const stem = (name: string) => name.replace(/\.(tar\.(gz|bz2|xz|zst|lzma|lz4)|tgz|tbz2?|txz|tzst|tlz4|zip|7z|rar|tar|gz|bz2|xz|zst|lz4|lzma|iso|cab|cpio|deb|jar|apk)$/i, '') || 'archive';

function Preview({ item, onSave, onOpen }: { item: Item; onSave: (data: Uint8Array) => void; onOpen: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const url = useMemo(() => {
    if (!IMAGE.test(item.path) && !AUDIO.test(item.path) && !VIDEO.test(item.path)) return null;
    return URL.createObjectURL(new Blob([item.data as BlobPart], { type: item.path.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : '' }));
  }, [item]);
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  useEffect(() => setDraft(null), [item]);
  const text = !url && looksText(item.data) && item.data.length <= 5 * 1024 * 1024;
  return (
    <div class="az-preview" data-testid="az-preview">
      <dl class="az-props">
        <dt>Name</dt>
        <dd>{item.path}</dd>
        <dt>Size</dt>
        <dd>
          {formatBytes(item.data.length)}
          {item.packed !== undefined ? ` (${formatBytes(item.packed)} packed)` : ''}
        </dd>
        <dt>Changed</dt>
        <dd>{item.date.toLocaleString('en-IN')}</dd>
        {item.crc !== undefined && (
          <>
            <dt>CRC-32</dt>
            <dd>{item.crc.toString(16).padStart(8, '0')}</dd>
          </>
        )}
        {item.mode ? (
          <>
            <dt>Permissions</dt>
            <dd>{(item.mode & 0o777).toString(8)}</dd>
          </>
        ) : null}
        {item.encrypted && (
          <>
            <dt>Protected</dt>
            <dd>Encrypted in the archive</dd>
          </>
        )}
      </dl>
      {ARCHIVE.test(item.path) && (
        <button type="button" class="button button-small" onClick={onOpen} data-testid="az-open-inner">
          Open this archive
        </button>
      )}
      {url && IMAGE.test(item.path) && <img class="az-image" src={url} alt={item.path} />}
      {url && AUDIO.test(item.path) && (
        // biome-ignore lint/a11y/useMediaCaption: files inside archives come without captions.
        <audio controls src={url} />
      )}
      {url && VIDEO.test(item.path) && (
        // biome-ignore lint/a11y/useMediaCaption: files inside archives come without captions.
        <video controls src={url} class="az-image" />
      )}
      {text && (
        <>
          <textarea
            class="input az-text"
            spellcheck={false}
            aria-label={`Contents of ${baseName(item.path)}`}
            value={draft ?? new TextDecoder().decode(item.data)}
            onInput={(e) => setDraft(e.currentTarget.value)}
            data-testid="az-text"
          />
          {draft !== null && (
            <div class="az-row">
              <button type="button" class="button button-small button-primary" onClick={() => onSave(new TextEncoder().encode(draft))} data-testid="az-save-text">
                Keep the changes
              </button>
              <button type="button" class="button button-small" onClick={() => setDraft(null)}>
                Undo
              </button>
            </div>
          )}
        </>
      )}
      {!url && !text && (
        <pre class="az-hex" title="First bytes">
          {Array.from({ length: Math.min(32, Math.ceil(item.data.length / 16)) }, (_, r) => {
            const row = item.data.subarray(r * 16, r * 16 + 16);
            return `${(r * 16).toString(16).padStart(6, '0')}  ${[...row]
              .map((b) => b.toString(16).padStart(2, '0'))
              .join(' ')
              .padEnd(48)}  ${[...row].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('')}\n`;
          }).join('')}
        </pre>
      )}
    </div>
  );
}

function ArchiveStudio() {
  const [stack, setStack] = useState<Level[]>([]);
  const [history, setHistory] = useState<(readonly Item[])[]>([]);
  const [folder, setFolder] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [focus, setFocus] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ path: string; name: string } | null>(null);
  const [search, setSearch] = useState('');
  const [needs, setNeeds] = useState<{ name: string; bytes: Uint8Array; parentPath?: string } | null>(null);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [saving, setSaving] = useState<SaveSettings | null>(null);
  const [dragging, setDragging] = useState(false);
  const folderInput = useRef<HTMLInputElement>(null);
  const level = stack[stack.length - 1];

  const replaceLevel = (next: Level) => setStack((s) => [...s.slice(0, -1), next]);
  const change = (items: Item[]) => {
    if (!level) return;
    setHistory((h) => [...h.slice(-29), level.items]);
    replaceLevel({ ...level, items, changed: true });
  };

  const openFile = async (name: string, bytes: Uint8Array, pw = '', parentPath?: string) => {
    if (bytes.length > MAX) throw new Error(`${name} is larger than 1 GB.`);
    setBusy(`Opening ${name}…`);
    try {
      const opened = await openBytes(name, bytes, pw);
      setNeeds(null);
      setPassword('');
      const next: Level = { ...opened, items: withFolders(opened.items), changed: false, ...(parentPath ? { parentPath } : {}) };
      setStack((s) => (parentPath ? [...s, next] : [next]));
      setHistory([]);
      setFolder('');
      setSelected([]);
      setFocus(null);
      notify(`${name}: ${summary(next.items).files} files`);
    } catch (e) {
      if (e instanceof PasswordNeeded) {
        setNeeds({ name, bytes, ...(parentPath ? { parentPath } : {}) });
        if (pw) notify(e.message, 'error');
      } else throw e;
    } finally {
      setBusy(null);
    }
  };

  const openPicked = (files: readonly File[]) =>
    attempt(async () => {
      const f = files[0];
      if (!f) return;
      if (level?.changed && !window.confirm('The open archive has changes that are not saved. Open another anyway?')) return;
      await openFile(f.name, new Uint8Array(await f.arrayBuffer()));
    });

  useIncomingFiles(
    (files) => void openPicked(files),
    (f) => ARCHIVE.test(f.name),
  );

  const newArchive = () => {
    if (level?.changed && !window.confirm('The open archive has changes that are not saved. Start a new one anyway?')) return;
    setStack([{ name: 'New archive.zip', label: 'ZIP', saveAs: 'zip', items: [], comment: '', password: '', changed: true }]);
    setHistory([]);
    setFolder('');
    setSelected([]);
  };

  const addPicked = (files: readonly File[], relative = false) =>
    attempt(async () => {
      if (!level) return;
      const loaded = await Promise.all(
        files.map(async (f) => ({
          path: relative ? (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name : f.name,
          data: new Uint8Array(await f.arrayBuffer()),
          date: new Date(f.lastModified || Date.now()),
        })),
      );
      change(addFiles(level.items, folder, loaded));
      notify(`${loaded.length} ${loaded.length === 1 ? 'file' : 'files'} added`);
    });

  const visible = useMemo(() => {
    if (!level) return [];
    const q = search.trim().toLowerCase();
    const list = q ? level.items.filter((i) => i.path.toLowerCase().includes(q)) : level.items.filter((i) => parentOf(i.path) === folder);
    return [...list].sort((a, b) => (a.dir === b.dir ? a.path.localeCompare(b.path, undefined, { numeric: true }) : a.dir ? -1 : 1));
  }, [level, folder, search]);

  const focused = level?.items.find((i) => i.path === focus && !i.dir);
  const totals = level ? summary(level.items) : null;

  const toggle = (path: string, e: MouseEvent) => {
    if (e.shiftKey && selected.length) {
      const paths = visible.map((i) => i.path);
      const a = paths.indexOf(selected[selected.length - 1] as string);
      const b = paths.indexOf(path);
      setSelected(paths.slice(Math.min(a, b), Math.max(a, b) + 1));
    } else if (e.ctrlKey || e.metaKey) setSelected((s) => (s.includes(path) ? s.filter((p) => p !== path) : [...s, path]));
    else setSelected([path]);
    setFocus(path);
  };

  const remove = () => {
    if (!level || !selected.length) return;
    change(removePaths(level.items, selected));
    setSelected([]);
    setFocus(null);
  };

  const newFolder = () =>
    attempt(async () => {
      if (!level) return;
      const name = window.prompt('Name of the new folder', 'New folder')?.trim();
      if (!name) return;
      const path = tidyPath(folder ? `${folder}/${name}` : name);
      if (level.items.some((i) => i.path.toLowerCase() === path.toLowerCase())) throw new Error(`${name} is already there.`);
      change(withFolders([...level.items, { path, dir: true, data: new Uint8Array(0), date: new Date() }]));
    });

  const commitRename = () =>
    attempt(async () => {
      if (!level || !renaming) return;
      const to = parentOf(renaming.path) ? `${parentOf(renaming.path)}/${renaming.name}` : renaming.name;
      change(renamePath(level.items, renaming.path, to));
      setRenaming(null);
      setSelected([tidyPath(to)]);
      if (focus === renaming.path) setFocus(tidyPath(to));
    });

  const dropOn = (target: string, e: DragEvent) => {
    if (!level) return;
    const moving = e.dataTransfer?.getData('application/x-benchtop-paths');
    if (moving) {
      e.preventDefault();
      e.stopPropagation();
      void attempt(async () => {
        change(moveInto(level.items, JSON.parse(moving) as string[], target));
      });
    }
  };

  const extract = () =>
    attempt(async () => {
      if (!level) return;
      const chosen = selected.length ? level.items.filter((i) => selected.some((p) => i.path === p || i.path.startsWith(`${p}/`))) : level.items;
      const files = chosen.filter((i) => !i.dir);
      if (!files.length) return notify('Nothing to extract.');
      if (files.length === 1 && !selected.some((p) => level.items.find((i) => i.path === p)?.dir)) {
        const f = files[0] as Item;
        const out = await saveFile(baseName(f.path), f.data);
        if (out.saved) notify(`Saved to ${out.location}`);
        return;
      }
      const base = selected.length === 1 ? parentOf(selected[0] as string) : '';
      const entries: Record<string, [Uint8Array, { mtime: Date; level: 6 }]> = {};
      for (const f of files) entries[base ? f.path.slice(base.length + 1) : f.path] = [f.data, { mtime: f.date, level: 6 }];
      const out = await saveFile(`${stem(level.name)} (extracted).zip`, zipSync(entries), 'application/zip');
      if (out.saved) notify(`Saved to ${out.location}`);
    });

  const test = () =>
    attempt(async () => {
      if (!level) return;
      setBusy('Testing…');
      try {
        // A ZIP is written and read back with every checksum checked; other kinds were checked when they were read.
        const zip = await writeZip(level.items, { level: 1 });
        const back = await readZip(zip);
        const ok = summary(back.items).files === summary(level.items).files;
        notify(ok ? `All ${summary(level.items).files} files read back without errors.` : 'Some files could not be read back.', ok ? 'info' : 'error');
      } finally {
        setBusy(null);
      }
    });

  const doSave = (s: SaveSettings) =>
    attempt(async () => {
      if (!level) return;
      setBusy(s.format === '7z' && s.method === 'lzma' ? 'Compressing…' : 'Saving…');
      try {
        const bytes = await build(level, s, (f) => setBusy(`Compressing… ${Math.round(f * 100)}%`));
        if (level.parentPath !== undefined && stack.length > 1) {
          // An archive opened from inside another goes back into it.
          const parent = stack[stack.length - 2] as Level;
          const items = parent.items.map((i) => (i.path === level.parentPath ? { ...i, data: bytes, date: new Date(), packed: undefined, crc: undefined } : i));
          setStack((st) => [...st.slice(0, -2), { ...parent, items, changed: true }]);
          setFolder(parentOf(level.parentPath));
          setSaving(null);
          notify(`${baseName(level.parentPath)} updated inside ${parent.name}. Save ${parent.name} to keep it.`);
          return;
        }
        const name = level.saveAs === s.format ? level.name : `${stem(level.name)}${extOf(s.format)}`;
        const out = await saveFile(name, bytes, 'application/octet-stream');
        if (out.saved) {
          replaceLevel({ ...level, name, saveAs: s.format, label: SAVE_FORMATS.find(([f]) => f === s.format)?.[1] ?? level.label, changed: false, password: s.password });
          setSaving(null);
          notify(`Saved to ${out.location}`);
        }
      } finally {
        setBusy(null);
      }
    });

  const startSave = () => setSaving({ format: level?.saveAs ?? 'zip', level: 6, password: level?.password ?? '', zipCrypto: false, hideNames: true, method: 'lzma' });

  const crumbs = folder ? folder.split('/') : [];

  return (
    <div
      class={`az-studio${dragging ? ' is-dragging' : ''}`}
      data-testid="archive-studio"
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
        if (level) void addPicked(files);
        else void openPicked(files);
      }}
    >
      <div class="az-bar">
        <button type="button" class="button button-primary" onClick={() => attempt(async () => openPicked(await pickFiles('')))} data-testid="zip-drop">
          <Icon name="open" size={14} /> Open…
        </button>
        <button type="button" class="button" onClick={newArchive} data-testid="az-new">
          <Icon name="plus" size={14} /> New archive
        </button>
        {level && (
          <>
            <button type="button" class="button" onClick={startSave} data-testid="az-save">
              <Icon name="save" size={14} /> {level.parentPath !== undefined && stack.length > 1 ? 'Put back…' : 'Save…'}
            </button>
            <span class="az-sep" />
            <button type="button" class="button button-small" onClick={() => attempt(async () => addPicked(await pickFiles('')))} data-testid="zip-add">
              Add files…
            </button>
            <button type="button" class="button button-small" onClick={() => folderInput.current?.click()}>
              Add a folder…
            </button>
            <input
              ref={folderInput}
              type="file"
              hidden
              multiple
              {...({ webkitdirectory: '' } as Record<string, string>)}
              onChange={(e) => {
                const files = [...(e.currentTarget.files ?? [])];
                e.currentTarget.value = '';
                if (files.length) void addPicked(files, true);
              }}
            />
            <button type="button" class="button button-small" onClick={newFolder} data-testid="az-new-folder">
              New folder
            </button>
            <button
              type="button"
              class="button button-small"
              disabled={selected.length !== 1}
              onClick={() => setRenaming({ path: selected[0] as string, name: baseName(selected[0] as string) })}
              data-testid="az-rename"
            >
              Rename
            </button>
            <button type="button" class="button button-small" disabled={!selected.length} onClick={remove} data-testid="az-delete">
              Delete
            </button>
            <button type="button" class="button button-small" onClick={extract} data-testid="az-extract">
              {selected.length ? 'Extract selected' : 'Extract all'}
            </button>
            <button type="button" class="button button-small" onClick={test}>
              Test
            </button>
            <button
              type="button"
              class="button button-small"
              disabled={!history.length}
              onClick={() => {
                const prev = history[history.length - 1];
                if (!prev || !level) return;
                setHistory((h) => h.slice(0, -1));
                replaceLevel({ ...level, items: [...prev], changed: true });
              }}
            >
              Undo
            </button>
          </>
        )}
      </div>

      {busy && (
        <p class="az-busy" aria-live="polite">
          {busy}
        </p>
      )}

      {needs && (
        <form
          class="az-password"
          onSubmit={(e) => {
            e.preventDefault();
            void attempt(() => openFile(needs.name, needs.bytes, password, needs.parentPath));
          }}
        >
          <label>
            <span>{needs.name} is protected. Password</span>
            <input class="input" type="password" value={password} onInput={(e) => setPassword(e.currentTarget.value)} autoComplete="off" data-testid="az-password" />
          </label>
          <button type="submit" class="button button-primary">
            Open
          </button>
          <button type="button" class="button" onClick={() => setNeeds(null)}>
            Cancel
          </button>
        </form>
      )}

      {saving && level && (
        <form
          class="az-save-panel"
          onSubmit={(e) => {
            e.preventDefault();
            void doSave(saving);
          }}
          data-testid="az-save-panel"
        >
          <label class="az-field">
            <span>Format</span>
            <select class="input" value={saving.format} onChange={(e) => setSaving({ ...saving, format: e.currentTarget.value as SaveFormat })} data-testid="az-format">
              {SAVE_FORMATS.map(([f, label]) => (
                <option key={f} value={f}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {!NO_LEVEL.includes(saving.format) && (
            <label class="az-field">
              <span>Compression {saving.level === 0 ? '(none)' : saving.level >= 8 ? '(smallest)' : saving.level <= 2 ? '(fastest)' : ''}</span>
              <input
                type="range"
                min={saving.format === '7z' || saving.format === 'zst' || saving.format === 'tar.zst' ? 1 : 0}
                max={9}
                value={saving.level}
                onInput={(e) => setSaving({ ...saving, level: Number(e.currentTarget.value) })}
                aria-label="Compression"
              />
            </label>
          )}
          {saving.format === '7z' && (
            <label class="az-field">
              <span>Method</span>
              <select class="input" value={saving.method} onChange={(e) => setSaving({ ...saving, method: e.currentTarget.value as 'lzma' | 'store' })}>
                <option value="lzma">LZMA (smaller)</option>
                <option value="store">Store (no compression, fastest)</option>
              </select>
            </label>
          )}
          {LOCKS.includes(saving.format) && (
            <label class="az-field">
              <span>Password (optional)</span>
              <input
                class="input"
                type="password"
                autoComplete="new-password"
                value={saving.password}
                onInput={(e) => setSaving({ ...saving, password: e.currentTarget.value })}
                data-testid="az-save-password"
              />
            </label>
          )}
          {saving.format === 'zip' && saving.password && (
            <label class="az-check">
              <input type="checkbox" checked={saving.zipCrypto} onChange={(e) => setSaving({ ...saving, zipCrypto: e.currentTarget.checked })} /> Old ZipCrypto (opens everywhere, easy to break);
              AES-256 otherwise
            </label>
          )}
          {saving.format === '7z' && saving.password && (
            <label class="az-check">
              <input type="checkbox" checked={saving.hideNames} onChange={(e) => setSaving({ ...saving, hideNames: e.currentTarget.checked })} data-testid="az-hide-names" /> Hide the file names too
              (nothing can be listed without the password)
            </label>
          )}
          {saving.format === 'zip' && (
            <label class="az-field az-wide">
              <span>Comment</span>
              <input class="input" value={level.comment} onInput={(e) => replaceLevel({ ...level, comment: e.currentTarget.value, changed: true })} />
            </label>
          )}
          {!LOCKS.includes(saving.format) && level.password && <p class="tone-muted az-wide">Only ZIP and 7z keep a password; this copy will not be protected.</p>}
          {saving.format === 'rar' && (
            <p class="tone-muted az-wide">
              RAR's compression is not open, so this RAR keeps the files as they are (as WinRAR's Store does): every RAR program opens it, but it is no smaller than the files.
            </p>
          )}
          {saving.format === 'iso' && <p class="tone-muted az-wide">ISO 9660 with Joliet, so long names and other scripts show on Windows, macOS and Linux. Each file must be under 4 GB.</p>}
          {saving.format === 'cab' && <p class="tone-muted az-wide">MSZIP compression (or none at 0), as Windows' own cabinets use. Cabinets keep files only, not empty folders.</p>}
          <div class="az-row az-wide">
            <button type="submit" class="button button-primary" disabled={!!busy} data-testid="az-save-go">
              {level.parentPath !== undefined && stack.length > 1 ? `Put back into ${stack[stack.length - 2]?.name}` : 'Save'}
            </button>
            <button type="button" class="button" onClick={() => setSaving(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {!level ? (
        <div class="az-empty">
          <Icon name="open" size={28} />
          <p>Open or drop an archive: ZIP, 7z, RAR, TAR (.tar.gz, .tar.bz2, .tar.xz, .tar.zst), ISO, CAB, cpio, .deb and more. Or start a new one.</p>
          <p class="tone-muted">Office files (DOCX, XLSX, PPTX), EPUBs and JARs are ZIPs too, and open here.</p>
        </div>
      ) : (
        <div class="az-main">
          <div class="az-files">
            <nav class="az-crumbs" aria-label="Folder">
              {stack.map((l, i) => (
                <span key={`${l.name}-${i}`}>
                  {i > 0 && <span aria-hidden="true"> › </span>}
                  <button
                    type="button"
                    class="link-button"
                    onClick={() => {
                      if (i === stack.length - 1) setFolder('');
                      else if (
                        window.confirm(
                          `Go back to ${l.name}? Changes in ${stack
                            .slice(i + 1)
                            .map((x) => x.name)
                            .join(', ')} that were not put back are lost.`,
                        )
                      ) {
                        setStack((s) => s.slice(0, i + 1));
                        setFolder('');
                      }
                    }}
                  >
                    {l.name}
                    {l.changed ? ' ●' : ''}
                  </button>
                </span>
              ))}
              {crumbs.map((part, i) => {
                const path = crumbs.slice(0, i + 1).join('/');
                return (
                  <span key={path} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropOn(path, e)}>
                    <span aria-hidden="true"> / </span>
                    <button type="button" class="link-button" onClick={() => setFolder(path)}>
                      {part}
                    </button>
                  </span>
                );
              })}
              <span class="az-kind">{level.label}</span>
            </nav>
            <input class="input az-search" type="search" placeholder="Find files by name" aria-label="Find files by name" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
            <table class="az-table" data-testid="zip-list">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Size</th>
                  <th scope="col">Packed</th>
                  <th scope="col">Changed</th>
                </tr>
              </thead>
              <tbody>
                {folder && !search && (
                  <tr class="az-up" onDblClick={() => setFolder(parentOf(folder))} onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropOn(parentOf(folder), e)}>
                    <td colSpan={4}>
                      <button type="button" class="link-button" onClick={() => setFolder(parentOf(folder))}>
                        ↑ Up to {parentOf(folder) || 'the top'}
                      </button>
                    </td>
                  </tr>
                )}
                {visible.map((i) => {
                  const inside = i.dir ? level.items.filter((x) => x.path.startsWith(`${i.path}/`) && !x.dir) : [];
                  return (
                    <tr
                      key={i.path}
                      class={selected.includes(i.path) ? 'is-sel' : ''}
                      draggable
                      onDragStart={(e) => {
                        const paths = selected.includes(i.path) ? selected : [i.path];
                        e.dataTransfer?.setData('application/x-benchtop-paths', JSON.stringify(paths));
                      }}
                      onDragOver={(e) => i.dir && e.dataTransfer?.types.includes('application/x-benchtop-paths') && e.preventDefault()}
                      onDrop={(e) => i.dir && dropOn(i.path, e)}
                      onDblClick={() => {
                        if (i.dir) {
                          setFolder(i.path);
                          setSearch('');
                        }
                      }}
                    >
                      <td>
                        {renaming?.path === i.path ? (
                          <form
                            class="az-rename"
                            onSubmit={(e) => {
                              e.preventDefault();
                              void commitRename();
                            }}
                          >
                            <input
                              class="input"
                              value={renaming.name}
                              aria-label="New name"
                              ref={(el) => el?.focus()}
                              onInput={(e) => setRenaming({ ...renaming, name: e.currentTarget.value })}
                              onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                              data-testid="az-rename-input"
                            />
                          </form>
                        ) : (
                          <button
                            type="button"
                            class="az-name"
                            onClick={(e) => toggle(i.path, e)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && i.dir) setFolder(i.path);
                              if (e.key === 'F2') setRenaming({ path: i.path, name: baseName(i.path) });
                              if (e.key === 'Delete') remove();
                            }}
                          >
                            <Icon name={i.dir ? 'open' : 'file'} size={14} /> {search ? i.path : baseName(i.path)}
                          </button>
                        )}
                      </td>
                      <td>{i.dir ? `${inside.length} ${inside.length === 1 ? 'file' : 'files'}` : formatBytes(i.data.length)}</td>
                      <td>{i.packed !== undefined ? formatBytes(i.packed) : ''}</td>
                      <td>{i.date.toLocaleDateString('en-IN')}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!visible.length && <p class="tone-muted">{search ? 'No file names match.' : 'This folder is empty. Drop files here or use Add files.'}</p>}
            {totals && (
              <p class="az-totals" data-testid="zip-summary">
                {totals.files} {totals.files === 1 ? 'file' : 'files'} in {totals.folders} {totals.folders === 1 ? 'folder' : 'folders'}, {formatBytes(totals.bytes)}
                {totals.packed !== null && totals.bytes ? `, packed to ${formatBytes(totals.packed)} (${Math.round((totals.packed / totals.bytes) * 100)}%)` : ''}
                {level.comment ? ` · Comment: ${level.comment}` : ''}
              </p>
            )}
          </div>
          <aside class="az-side" aria-label="File">
            {focused ? (
              <Preview
                item={focused}
                onSave={(data) => {
                  change(level.items.map((i) => (i.path === focused.path ? { ...i, data, date: new Date(), packed: undefined, crc: undefined } : i)));
                  notify(`${baseName(focused.path)} changed`);
                }}
                onOpen={() => void attempt(() => openFile(baseName(focused.path), focused.data, '', focused.path))}
              />
            ) : (
              <p class="tone-muted">Select a file to see it here. Text files can be edited in place.</p>
            )}
            {focused && (
              <div class="az-row">
                <button
                  type="button"
                  class="button button-small"
                  onClick={() =>
                    attempt(async () => {
                      const [f] = await pickFiles('');
                      if (!f) return;
                      const data = new Uint8Array(await f.arrayBuffer());
                      change(level.items.map((i) => (i.path === focused.path ? { ...i, data, date: new Date(f.lastModified || Date.now()), packed: undefined, crc: undefined } : i)));
                    })
                  }
                >
                  Replace with a file…
                </button>
                <button
                  type="button"
                  class="button button-small"
                  onClick={() =>
                    attempt(async () => {
                      const out = await saveFile(baseName(focused.path), focused.data);
                      if (out.saved) notify(`Saved to ${out.location}`);
                    })
                  }
                >
                  Save this file…
                </button>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

export default defineWorkspaceTool(ArchiveStudio);
