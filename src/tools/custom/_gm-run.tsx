/** The running game: a frame of its own, the messages it writes, and screens of other sizes to try it on. */
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Page } from '../../lib/game/compile';
import { appUrl } from '../../platform/apps';

export interface Run {
  readonly id: number;
  readonly page: Page;
  /** Phaser itself: the frame can read no file, so it is handed over. */
  readonly phaser: Uint8Array | null;
  readonly files: readonly { readonly path: string; readonly contents: Uint8Array }[];
  readonly storage: Readonly<Record<string, string>>;
  /** The scene to begin with. */
  readonly scene: string;
  /** Show the outlines that physics works with. */
  readonly shapes: boolean;
  /** The keys belong to the game at once. */
  readonly focus: boolean;
}
export interface Line {
  readonly kind: 'log' | 'info' | 'warn' | 'error' | 'debug';
  readonly text: string;
  readonly times: number;
  readonly file?: string;
  readonly line?: number;
  readonly col?: number;
}
export const SCREENS = [
  ['', 'As large as there is room'],
  ['1920x1080', 'Full HD, 1920 × 1080'],
  ['1080x1920', 'Full HD upright, for a kiosk'],
  ['1280x800', 'Tablet, 1280 × 800'],
  ['800x1280', 'Tablet upright'],
  ['844x390', 'Phone, 844 × 390'],
  ['390x844', 'Phone upright'],
] as const;
export type Screen = (typeof SCREENS)[number][0];

export function GameScreen({
  run,
  name,
  screen,
  onLine,
  onStorage,
  onAgain,
  idle,
  glass,
}: {
  run: Run | null;
  name: string;
  screen: Screen;
  onLine: (l: Omit<Line, 'times'>) => void;
  onStorage: (data: Record<string, string>) => void;
  onAgain: () => void;
  idle: ComponentChildren;
  /** What is shown on the full screen. */
  glass: { current: HTMLDivElement | null };
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const calls = useRef({ onLine, onStorage, onAgain });
  calls.current = { onLine, onStorage, onAgain };
  const [room, setRoom] = useState([0, 0]);
  // Before the frame can say that it is there.
  useLayoutEffect(() => {
    if (!run) return;
    let port: MessagePort | null = null;
    const hear = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.data !== 'game-ready' || port) return;
      const c = new MessageChannel();
      port = c.port1;
      port.onmessage = ({ data }) => {
        if (data.event === 'console')
          calls.current.onLine({ kind: data.kind, text: String(data.text), ...(data.file ? { file: String(data.file), line: Number(data.line), col: Number(data.col ?? 1) } : {}) });
        else if (data.event === 'storage') calls.current.onStorage(data.data);
        else if (data.event === 'again') calls.current.onAgain();
        else if (data.event === 'started' && run.focus) frame.current?.focus();
      };
      // The frame has no origin of its own, so it cannot be named here.
      frame.current?.contentWindow?.postMessage('game-port', '*', [c.port2]);
      port.postMessage({ do: 'start', game: { ...run.page, phaser: run.phaser, files: run.files, storage: run.storage, shapes: run.shapes } });
    };
    addEventListener('message', hear);
    return () => {
      removeEventListener('message', hear);
      port?.close();
    };
  }, [run?.id]);
  useLayoutEffect(() => {
    const el = glass.current;
    if (!el) return;
    const o = new ResizeObserver(() => setRoom([el.clientWidth, el.clientHeight]));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const size = /^(\d+)x(\d+)$/.exec(screen);
  const [w, h] = size ? [Number(size[1]), Number(size[2])] : room;
  const scale = size && room[0] ? Math.min(room[0] / w, room[1] / h) : 1;
  return (
    <div class="gm-glass" ref={glass}>
      {run ? (
        <iframe
          key={run.id}
          ref={frame}
          title={`${name}, running`}
          data-testid="game-frame"
          src={appUrl('phaser', `player.html${run.scene ? `?start=${encodeURIComponent(run.scene)}` : ''}`)}
          // Without allow-same-origin a game reaches neither Benchtop nor what other games keep.
          sandbox="allow-scripts allow-pointer-lock"
          allow="fullscreen; gamepad; autoplay"
          referrerpolicy="no-referrer"
          style={size ? { width: `${w}px`, height: `${h}px`, transform: `translate(${(room[0] - w * scale) / 2}px, ${(room[1] - h * scale) / 2}px) scale(${scale})` } : undefined}
          class={size ? 'is-sized' : undefined}
        />
      ) : (
        <div class="gm-idle">{idle}</div>
      )}
    </div>
  );
}

export function GameConsole({
  lines,
  onGo,
  onClear,
  known,
}: {
  lines: readonly Line[];
  onGo: (file: string, line: number, col?: number) => void;
  onClear: () => void;
  known: (file: string) => boolean;
}) {
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);
  if (!lines.length) return null;
  return (
    <div class="gm-said">
      <header>
        <h2>What the game writes</h2>
        <button type="button" class="button button-small button-quiet" onClick={onClear}>
          Clear
        </button>
      </header>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a list that scrolls has to be reachable with the keyboard */}
      <ul class="gm-console" ref={list} tabIndex={0} aria-label="Messages of the game">
        {lines.map((l, i) => (
          <li key={i} class={`is-${l.kind}`}>
            {l.times > 1 && <span class="gm-times">{l.times}×</span>}
            <pre>{l.text}</pre>
            {l.file && known(l.file) && (
              <button type="button" class="cl-link" onClick={() => onGo(l.file as string, l.line ?? 1, l.col)}>
                {l.file}:{l.line}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
