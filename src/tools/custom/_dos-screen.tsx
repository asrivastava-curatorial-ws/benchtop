/** The screen of the DOS computer with its switches: used by the DOS Player and the DOS Workshop. */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { type Look, Machine } from '../../lib/dos/machine';
import { readClipboardText, saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';

export interface ScreenHandle {
  machine: Machine;
  running: boolean;
  paused: boolean;
}
const KEYBOARD: readonly (readonly (readonly [string, string, number?])[])[] = [
  [['Escape', 'Esc'], ...Array.from({ length: 10 }, (_, i) => [`F${i + 1}`, `F${i + 1}`] as const)],
  [...'1234567890']
    .map((d) => [`Digit${d}`, d] as const)
    .concat([
      ['Minus', '-'],
      ['Equal', '='],
      ['Backspace', '⌫'],
    ] as never),
  [['Tab', 'Tab'], ...[...'QWERTYUIOP'].map((k) => [`Key${k}`, k] as const), ['BracketLeft', '['], ['BracketRight', ']'], ['Backslash', '\\']],
  [...[...'ASDFGHJKL'].map((k) => [`Key${k}`, k] as const), ['Semicolon', ';'], ['Quote', "'"], ['Enter', 'Enter', 2]],
  [['ShiftLeft', 'Shift', 2], ...[...'ZXCVBNM'].map((k) => [`Key${k}`, k] as const), ['Comma', ','], ['Period', '.'], ['Slash', '/'], ['ArrowUp', '↑']],
  [
    ['ControlLeft', 'Ctrl'],
    ['AltLeft', 'Alt'],
    ['Space', 'Space', 5],
    ['ArrowLeft', '←'],
    ['ArrowDown', '↓'],
    ['ArrowRight', '→'],
  ],
];
const HOLD = new Set(['ShiftLeft', 'ControlLeft', 'AltLeft']);

function Keys({ machine }: { machine: Machine }) {
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const press = (code: string, down: boolean) => {
    if (!HOLD.has(code)) {
      void machine.key(code, down);
      if (!down && held.size) {
        for (const h of held) void machine.key(h, false);
        setHeld(new Set());
      }
      return;
    }
    if (!down) return;
    const next = new Set(held);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    void machine.key(code, next.has(code));
    setHeld(next);
  };
  return (
    <div class="dos-keys" role="group" aria-label="Keyboard on the screen">
      {KEYBOARD.map((row, i) => (
        <div key={i}>
          {row.map(([code, name, wide]) => (
            <button
              key={code}
              type="button"
              style={wide ? { flexGrow: wide } : undefined}
              aria-pressed={HOLD.has(code) ? held.has(code) : undefined}
              onPointerDown={(e) => {
                e.preventDefault();
                press(code, true);
              }}
              onPointerUp={() => press(code, false)}
              onPointerLeave={(e) => e.buttons && !HOLD.has(code) && press(code, false)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                press(code, true);
                setTimeout(() => press(code, false), 60);
              }}
            >
              {name}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

export function DosScreen({
  onReady,
  onExit,
  onOut,
  onSaid,
  name,
  look,
  onLook,
  children,
  idle,
}: {
  onReady: (m: Machine) => void;
  onExit: () => void;
  onOut?: (text: string) => void;
  onSaid?: (text: string) => void;
  name: string;
  look: Look;
  onLook: (to: Partial<Look>) => void;
  children?: ComponentChildren;
  idle?: ComponentChildren;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [machine, setMachine] = useState<Machine | null>(null);
  const [state, setState] = useState<'off' | 'on' | 'paused'>('off');
  const [quiet, setQuiet] = useState(false);
  const [fast, setFast] = useState(false);
  const [keys, setKeys] = useState(false);
  const calls = useRef({ onExit, onOut, onSaid });
  calls.current = { onExit, onOut, onSaid };
  useEffect(() => {
    if (!frame.current) return;
    const m = new Machine(frame.current, {
      size: () => setState('on'),
      out: (t) => calls.current.onOut?.(t),
      said: (_k, t) => calls.current.onSaid?.(t),
      exit: () => {
        setState('off');
        setFast(false);
        calls.current.onExit();
      },
      leave: () => box.current?.querySelector<HTMLElement>('.dos-bar button')?.focus(),
    });
    setMachine(m);
    onReady(m);
    return () => {
      void m.ask('stop').catch(() => undefined);
      m.dispose();
    };
  }, []);
  useEffect(() => void machine?.look(look), [machine, look]);
  const on = state !== 'off';
  return (
    <div class="dos-screen" ref={box}>
      <div class="dos-bar" role="toolbar" aria-label="The computer">
        {children}
        <button
          type="button"
          class="button button-small"
          disabled={!on}
          onClick={() => {
            void machine?.ask(state === 'paused' ? 'resume' : 'pause');
            setState(state === 'paused' ? 'on' : 'paused');
          }}
        >
          {state === 'paused' ? 'Go on' : 'Pause'}
        </button>
        <button
          type="button"
          class="button button-small"
          aria-pressed={fast}
          disabled={!on}
          title="For loading and waiting"
          onClick={() => {
            void machine?.signal(`fast_forward:${fast ? 0 : 1}`);
            setFast(!fast);
          }}
        >
          Faster
        </button>
        <button
          type="button"
          class="button button-small"
          aria-pressed={!quiet}
          onClick={() => {
            void machine?.ask('mute', { on: !quiet });
            setQuiet(!quiet);
          }}
        >
          Sound
        </button>
        <button type="button" class="button button-small" aria-pressed={keys} onClick={() => setKeys(!keys)}>
          Keys
        </button>
        <button
          type="button"
          class="button button-small"
          disabled={!on}
          title="Types the text of the clipboard into the program"
          onClick={() =>
            attempt(async () => {
              const t = await readClipboardText();
              if (!t) return notify('The clipboard holds no text.');
              await machine?.type(t.slice(0, 5000));
            })
          }
        >
          Type
        </button>
        <button
          type="button"
          class="button button-small"
          disabled={!on}
          onClick={() =>
            attempt(async () => {
              if (machine) await saveFile(`${name || 'DOS'}.png`, await machine.picture(), 'image/png');
            })
          }
        >
          Picture…
        </button>
        <button type="button" class="button button-small" aria-pressed={look.smooth} onClick={() => onLook({ smooth: !look.smooth })}>
          Soft
        </button>
        <button type="button" class="button button-small" aria-pressed={look.lock} title="Games that turn with the mouse. Ctrl+F10 gives it back." onClick={() => onLook({ lock: !look.lock })}>
          Catch the mouse
        </button>
        <button
          type="button"
          class="button button-small"
          disabled={!on}
          onClick={() =>
            attempt(async () => {
              await frame.current?.requestFullscreen();
              machine?.focus();
            })
          }
        >
          Whole screen
        </button>
      </div>
      <div class="dos-glass">
        {/* js-dos's emulators, a program of their own */}
        <iframe ref={frame} title={`${name || 'DOS'}: the screen. Ctrl+F10 leaves it.`} allow="fullscreen; autoplay; gamepad" class={on ? '' : 'is-off'} />
        {!on && <div class="dos-idle">{idle}</div>}
      </div>
      {keys && machine && <Keys machine={machine} />}
    </div>
  );
}
