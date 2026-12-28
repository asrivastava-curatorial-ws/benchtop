/** Phaser Editor 3 in its frame, with the files of the game: what changes on one side is told to the other. */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { contentsOf, fileOf, type Game, type GameFile } from '../../lib/game/project';
import { appUrl } from '../../platform/apps';

export interface ScenesHandle {
  /** What is drawn and not yet saved is written into the game. */
  save: () => Promise<void>;
}
export interface FromEditor {
  readonly write?: GameFile;
  readonly remove?: string;
  readonly move?: readonly [from: string, to: string];
}
/** The editor looks for this file: it marks the folder from which a game is served. */
const markOf = (files: readonly GameFile[]): string | null => {
  const at = files.some((f) => f.path.startsWith('public/')) ? 'public/publicroot' : 'publicroot';
  return files.some((f) => f.path === at) ? null : at;
};

export function Scenes({
  game,
  shown,
  handle,
  onChange,
  onPlay,
  onLink,
  note,
}: {
  game: Game;
  shown: boolean;
  handle: { current: ScenesHandle | null };
  onChange: (c: FromEditor) => void;
  onPlay: (scene: string) => void;
  onLink: (url: string) => void;
  note?: ComponentChildren;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const port = useRef<MessagePort | null>(null);
  /** The files as the editor has them. */
  const there = useRef(new Map<string, GameFile>());
  const [ready, setReady] = useState(false);
  const latest = useRef({ game, onChange, onPlay, onLink });
  latest.current = { game, onChange, onPlay, onLink };
  // Before the frame can say that it is there.
  useLayoutEffect(() => {
    let saved: (() => void)[] = [];
    const hear = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.data !== 'phaser-editor-ready' || port.current) return;
      const c = new MessageChannel();
      port.current = c.port1;
      c.port1.onmessage = ({ data }) => {
        const { onChange, onPlay, onLink } = latest.current;
        if (data.event === 'write') {
          const f = fileOf(String(data.path), data.contents as Uint8Array);
          there.current.set(f.path, f);
          onChange({ write: f });
        } else if (data.event === 'remove') {
          there.current.delete(data.path);
          onChange({ remove: data.path });
        } else if (data.event === 'move') {
          const f = there.current.get(data.path);
          there.current.delete(data.path);
          if (f) there.current.set(data.to, { ...f, path: data.to });
          onChange({ move: [data.path, data.to] });
        } else if (data.event === 'play') onPlay(String(data.scene ?? ''));
        else if (data.event === 'link') onLink(String(data.url));
        else if (data.event === 'saved') {
          for (const ok of saved) ok();
          saved = [];
        }
      };
      frame.current?.contentWindow?.postMessage('phaser-editor-port', '*', [c.port2]);
      const { files, name } = latest.current.game;
      const mark = markOf(files);
      there.current = new Map(files.map((f) => [f.path, f]));
      c.port1.postMessage({ do: 'open', name, files: [...files.map((f) => ({ path: f.path, contents: contentsOf(f) })), ...(mark ? [{ path: mark, contents: new Uint8Array() }] : [])] });
      setReady(true);
    };
    addEventListener('message', hear);
    handle.current = {
      save: () =>
        new Promise((ok) => {
          if (!port.current) return ok();
          saved.push(ok);
          port.current.postMessage({ do: 'save' });
          // A game can also be tried while the editor has its own difficulties.
          setTimeout(ok, 4000);
        }),
    };
    return () => {
      removeEventListener('message', hear);
      port.current?.close();
      port.current = null;
      handle.current = null;
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    const later = setTimeout(() => {
      const p = port.current;
      if (!p) return;
      const now = new Map(game.files.map((f) => [f.path, f]));
      for (const [path, f] of now)
        if (there.current.get(path) !== f) {
          const was = there.current.get(path);
          if (!was || was.text !== f.text || was.bytes !== f.bytes) p.postMessage({ do: 'write', path, contents: contentsOf(f) });
        }
      for (const path of there.current.keys()) if (!now.has(path)) p.postMessage({ do: 'remove', path });
      there.current = now;
    }, 300);
    return () => clearTimeout(later);
  }, [game.files, ready]);
  return (
    <div class={`gm-scenes${shown ? '' : ' is-off'}`}>
      {note}
      <iframe
        ref={frame}
        title="Phaser Editor"
        data-testid="phaser-editor"
        src={appUrl('phaser-editor', 'index.html')}
        sandbox="allow-scripts allow-same-origin allow-downloads allow-forms allow-modals allow-pointer-lock"
        allow="fullscreen; clipboard-read; clipboard-write"
        referrerpolicy="no-referrer"
        aria-hidden={!shown}
        tabIndex={shown ? 0 : -1}
      />
    </div>
  );
}
