/** Small parts of the Storyboard Studio: signs, thumbs, words with a field, colours. */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { drawPanel, type Surface } from '../../lib/storyboard/ink';
import { FRAME, type Panel, wideOf } from '../../lib/storyboard/model';
import { Sign } from './_is-icons';
import type { Desk } from './_sb-state';

const SIGNS: Record<string, ComponentChildren> = {
  marker: <path d="M4 16.5h6M6 13.5l-1.5 3M6 13.5 13 3.5l3.5 2.5-7 10zM6 13.5l3.5 2.5" />,
  ink: <path d="M4 16l2.2-6.5L13 3l4 4-6.5 6.8zM4 16l5-5M9.6 10.4h.01" />,
  fill: <path d="M4 6c2-3 7-4 10-2s3 7 1 9-8 4-11 1S2 9 4 6ZM6 12l5-6M9 13.5l5-6" />,
  line: <path d="M3.5 16.5l13-13" />,
  arrow: <path d="M3.5 16.5 16 4M16 4h-6M16 4v6" />,
  box: <rect x="3" y="5" width="14" height="10" />,
  ellipse: <ellipse cx="10" cy="10" rx="7.5" ry="5.5" />,
  select: <path d="M5 3l10.5 7-5 1L13 16l-2.2 1-2.3-5L5 15z" />,
  camera: <path d="M2.5 6h10v8h-10zM12.5 9l5-3v8l-5-3" />,
  figure: <path d="M10 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM10 6.5V12M10 8l-4 2.5M10 8l4 2.5M10 12l-3 5.5M10 12l3 5.5" />,
  picture: (
    <>
      <rect x="2.5" y="4" width="15" height="12" />
      <path d="M3 14l4.5-4.5 3.5 3.5 2-2 4 4M13 8h.01" stroke-width="1.6" />
    </>
  ),
  microphone: <path d="M10 2.5a2.2 2.2 0 0 1 2.2 2.2v4.6a2.2 2.2 0 0 1-4.4 0V4.7A2.2 2.2 0 0 1 10 2.5ZM5.2 9.5a4.8 4.8 0 0 0 9.6 0M10 14.3V17.5M7 17.5h6" />,
};
export const Mark = ({ name, size = 18 }: { name: string; size?: number }) =>
  SIGNS[name] ? (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {SIGNS[name]}
    </svg>
  ) : (
    <Sign name={name} size={size} />
  );

/** A panel as the camera sees it first.  It is drawn when it comes into sight. */
export function Thumb({ desk, panel, height }: { desk: Desk; panel: Panel; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  const wide = wideOf(desk.board);
  const here = panel.layers.filter((l) => l.file && !l.hidden && desk.files.picture(l.file)).length;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const o = new IntersectionObserver((list) => {
      if (!list.some((x) => x.isIntersecting)) return;
      setSeen(true);
      o.disconnect();
    });
    o.observe(el);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    const c = ref.current;
    if (!c || !seen) return;
    const r = Math.min(2, devicePixelRatio || 1);
    c.height = Math.round(height * r);
    c.width = Math.round(((height * wide) / FRAME) * r);
    drawPanel(c.getContext('2d') as Surface, panel, panel.from, wide, c.width, c.height, desk.files.picture);
  }, [panel, seen, here, height, wide]);
  return (
    <span class="sb-thumb" aria-hidden="true">
      <canvas ref={ref} style={{ aspectRatio: `${desk.board.aspect[0]} / ${desk.board.aspect[1]}` }} />
    </span>
  );
}

/** Words that grow downwards; what is typed counts as one step until the field is left. */
export function Words({
  label,
  value,
  onChange,
  rows = 2,
  placeholder,
  list,
  onDone,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
  list?: readonly string[];
  onDone?: () => void;
}) {
  const id = `sb-${label.replace(/\W+/g, '-').toLowerCase()}`;
  if (rows > 1)
    return (
      <label class="sb-field">
        <span>{label}</span>
        <textarea class="input" rows={rows} value={value} placeholder={placeholder} onInput={(e) => onChange(e.currentTarget.value)} onBlur={onDone} />
      </label>
    );
  return (
    <div class="sb-field">
      <label>
        <span>{label}</span>
        <input class="input" value={value} placeholder={placeholder} list={list ? id : undefined} onInput={(e) => onChange(e.currentTarget.value)} onBlur={onDone} />
      </label>
      {list && (
        <datalist id={id}>
          {list.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      )}
    </div>
  );
}
export const INKS = ['#1d2226', '#5b6670', '#97a1a9', '#c9d0d5', '#ffffff', '#1f6fbf', '#c2402b', '#d98a1f', '#2f8a57', '#7a4fb0'] as const;
export function Colours({ label, value, onChange, none }: { label: string; value: string; onChange: (c: string) => void; none?: boolean }) {
  return (
    <div class="sb-colours" role="group" aria-label={label}>
      {none && (
        <button type="button" class={`sb-colour is-none${value ? '' : ' is-on'}`} aria-pressed={!value} aria-label={`${label}: none`} title="None" onClick={() => onChange('')}>
          ×
        </button>
      )}
      {INKS.map((c) => (
        <button
          key={c}
          type="button"
          class={`sb-colour${c === value ? ' is-on' : ''}`}
          style={{ background: c }}
          aria-pressed={c === value}
          aria-label={`${label}: ${c}`}
          onClick={() => onChange(c)}
        />
      ))}
      <input type="color" aria-label={`${label}: any other`} value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#1d2226'} onInput={(e) => onChange(e.currentTarget.value)} />
    </div>
  );
}
