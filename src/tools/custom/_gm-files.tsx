/** The files of a game as a tree, and a look at those that are not text. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { contentsOf, extOf, type GameFile, kindOf, loadLine, nameOf, sizeOf } from '../../lib/game/project';
import { copyText } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { sizeText } from './_dos-state';

interface Folder {
  readonly path: string;
  readonly folders: Folder[];
  readonly files: GameFile[];
}
function treeOf(files: readonly GameFile[]): Folder {
  const root: Folder = { path: '', folders: [], files: [] };
  const at = new Map<string, Folder>([['', root]]);
  const need = (path: string): Folder => {
    const known = at.get(path);
    if (known) return known;
    const f: Folder = { path, folders: [], files: [] };
    at.set(path, f);
    need(path.split('/').slice(0, -1).join('/')).folders.push(f);
    return f;
  };
  for (const f of files) need(f.path.split('/').slice(0, -1).join('/')).files.push(f);
  return root;
}

export function FileTree({ files, open, main, onOpen }: { files: readonly GameFile[]; open: string; main: string; onOpen: (path: string) => void }) {
  const tree = useMemo(() => treeOf(files), [files]);
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const show = (f: Folder) => (
    <ul>
      {f.folders.map((d) => (
        <li key={d.path}>
          <button
            type="button"
            class="gm-folder"
            aria-expanded={!shut.has(d.path)}
            onClick={() => {
              const next = new Set(shut);
              if (!next.delete(d.path)) next.add(d.path);
              setShut(next);
            }}
          >
            {nameOf(d.path)}
          </button>
          {!shut.has(d.path) && show(d)}
        </li>
      ))}
      {f.files.map((x) => (
        <li key={x.path}>
          <button
            type="button"
            class="gm-file"
            aria-current={x.path === open ? 'true' : undefined}
            onClick={() => onOpen(x.path)}
            title={x.path === main ? 'The game begins with this file' : undefined}
          >
            {nameOf(x.path)}
            {x.path === main && <span class="gm-main"> begins</span>}
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <nav class="gm-tree" aria-label="Files of the game">
      {show(tree)}
    </nav>
  );
}

const TYPES: Readonly<Record<string, string>> = { svg: 'image/svg+xml', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm' };
/** A picture, a sound, a film or letters, with the line that loads it. */
export function Preview({ file, onPut }: { file: GameFile; onPut: ((line: string) => void) | null }) {
  const [url, setUrl] = useState('');
  const [size, setSize] = useState<readonly [number, number] | null>(null);
  const [letters, setLetters] = useState('');
  const kind = extOf(file.path) === 'svg' ? 'picture' : kindOf(file.path);
  useEffect(() => {
    const u = URL.createObjectURL(new Blob([contentsOf(file) as BlobPart], { type: TYPES[extOf(file.path)] ?? '' }));
    setUrl(u);
    setSize(null);
    setLetters('');
    if (kind === 'font') {
      const name = `gm-${Math.random().toString(36).slice(2)}`;
      const face = new FontFace(name, `url(${u})`);
      face.load().then(
        () => {
          document.fonts.add(face);
          setLetters(name);
        },
        () => undefined,
      );
      return () => {
        document.fonts.delete(face);
        URL.revokeObjectURL(u);
      };
    }
    return () => URL.revokeObjectURL(u);
  }, [file]);
  const line = loadLine(file.path, size ?? undefined);
  return (
    <div class="gm-preview">
      <div class="gm-look">
        {url && kind === 'picture' && <img src={url} alt={nameOf(file.path)} onLoad={(e) => setSize([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])} />}
        {url && kind === 'sound' && (
          // biome-ignore lint/a11y/useMediaCaption: it is the person's own sound, just to hear which one it is
          <audio controls src={url} aria-label={nameOf(file.path)} />
        )}
        {url && kind === 'video' && (
          // biome-ignore lint/a11y/useMediaCaption: it is the person's own film, just to see which one it is
          <video controls src={url} aria-label={nameOf(file.path)} onLoadedMetadata={(e) => setSize([e.currentTarget.videoWidth, e.currentTarget.videoHeight])} />
        )}
        {letters && <p style={{ fontFamily: letters }}>Aa Bb Cc 0123 नमस्ते ನಮಸ್ಕಾರ</p>}
        {kind === 'other' && <p>This file is kept as it is.</p>}
      </div>
      <p>
        {size && `${size[0]} × ${size[1]} px, `}
        {sizeText(sizeOf(file))}
      </p>
      {kind !== 'other' && (
        <div class="gm-line">
          <code>{line}</code>
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              void attempt(async () => {
                await copyText(line);
                notify('Copied. It belongs into preload() of a scene.');
              })
            }
          >
            Copy
          </button>
          {onPut && (
            <button type="button" class="button button-small" onClick={() => onPut(line)}>
              Write it into the code
            </button>
          )}
        </div>
      )}
    </div>
  );
}
