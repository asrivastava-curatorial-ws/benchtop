/** The open page: its cut on the picture, how it looks when it is finished, and what is written on it. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { canvasOf } from '../../lib/scan/engine';
import { type Page, poseOf, rewritten, type Word } from '../../lib/scan/model';
import type { Point, Quad } from '../../lib/scan/pix';
import type { Desk } from './_sc-state';
import { clamp } from './_shared';

export type Zoom = 'fit' | number;

function useRoom() {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 600, h: 600 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const see = () => setRoom({ w: Math.max(120, el.clientWidth - 32), h: Math.max(120, el.clientHeight - 32) });
    const seen = new ResizeObserver(see);
    seen.observe(el);
    see();
    return () => seen.disconnect();
  }, []);
  return [box, room] as const;
}
/** Follows a pointer until it is let go; gives places in parts of the element. */
function follow(e: PointerEvent, box: Element, move: (x: number, y: number) => void, end: () => void = () => {}): void {
  e.preventDefault();
  e.stopPropagation();
  const el = e.currentTarget as Element;
  el.setPointerCapture(e.pointerId);
  const go = (m: Event) => {
    const r = box.getBoundingClientRect();
    const p = m as PointerEvent;
    move((p.clientX - r.left) / r.width, (p.clientY - r.top) / r.height);
  };
  const up = () => {
    el.removeEventListener('pointermove', go);
    el.removeEventListener('pointerup', up);
    el.removeEventListener('pointercancel', up);
    end();
  };
  el.addEventListener('pointermove', go);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}

const CORNERS = ['Top left', 'Top right', 'Bottom right', 'Bottom left'] as const;
const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;
/** The picture as it came, with the four corners of the page to drag. */
export function CutView({ desk, page }: { desk: Desk; page: Page }) {
  const [box, room] = useRoom();
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const bitmap = useRef<ImageBitmap | null>(null);
  const [near, setNear] = useState<Point | null>(null);
  const [ready, setReady] = useState(0);
  const s = Math.min(room.w / page.width, room.h / page.height);
  const [W, H] = [page.width * s, page.height * s];
  useEffect(() => {
    let live = true;
    void desk.picture(page.file).then(async (b) => {
      if (!b || !live) return;
      const got = await createImageBitmap(b, { imageOrientation: 'from-image' }).catch(() => null);
      if (!live) return;
      bitmap.current = got;
      setReady((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [desk, page.file]);
  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext('2d');
    if (!c || !g || !bitmap.current) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    c.width = Math.round(W * dpr);
    c.height = Math.round(H * dpr);
    g.imageSmoothingQuality = 'high';
    g.drawImage(bitmap.current, 0, 0, c.width, c.height);
  }, [ready, W, H]);
  const set = (quad: Quad) => desk.each('Cut', (p) => ({ ...p, quad }), 'cut', new Set([page.id]));
  const corner = (i: number, x: number, y: number) => {
    const p: Point = [clamp(x, 0, 1), clamp(y, 0, 1)];
    set(page.quad.map((q, k) => (k === i ? p : q)) as unknown as Quad);
    setNear(p);
  };
  const q = page.quad;
  const at = (p: Point) => [p[0] * W, p[1] * H] as const;
  const path = q.map(at);
  const keys = (e: KeyboardEvent, go: (dx: number, dy: number) => void) => {
    const by = e.shiftKey ? 0.02 : 0.002;
    const step = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    go(step[0], step[1]);
  };
  return (
    <div class="sc-room" ref={box}>
      <div class="sc-frame" ref={frame} style={{ width: `${W}px`, height: `${H}px` }} data-testid="sc-cut">
        <canvas ref={canvas} role="img" aria-label="The page as it was taken" />
        <svg viewBox={`0 0 ${W} ${H}`} class="sc-lines" role="group" aria-label="Edges of the page">
          <path class="sc-shade" d={`M0 0H${W}V${H}H0Z M${path.map((p) => p.join(' ')).join('L')}Z`} fill-rule="evenodd" />
          <path class="sc-edge" d={`M${path.map((p) => p.join(' ')).join('L')}Z`} />
          {SIDES.map((name, i) => {
            const [a, b] = [path[i], path[(i + 1) % 4]];
            const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            const both = (dx: number, dy: number, from: Quad = q) => set(from.map((p, k) => (k === i || k === (i + 1) % 4 ? [clamp(p[0] + dx, 0, 1), clamp(p[1] + dy, 0, 1)] : p)) as unknown as Quad);
            return (
              <rect
                key={name}
                class="sc-handle is-side"
                x={m[0] - 7}
                y={m[1] - 7}
                width={14}
                height={14}
                rx={3}
                role="button"
                tabIndex={0}
                aria-label={`${name} edge: arrow keys move it`}
                transform={`rotate(${(Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI} ${m[0]} ${m[1]})`}
                onPointerDown={(e) => {
                  if (!frame.current) return;
                  const start = q;
                  const r = frame.current.getBoundingClientRect();
                  const [x0, y0] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
                  follow(e, frame.current, (x, y) => both(x - x0, y - y0, start));
                }}
                onKeyDown={(e) => keys(e, (dx, dy) => both(dx, dy))}
              />
            );
          })}
          {CORNERS.map((name, i) => (
            <circle
              key={name}
              class="sc-handle"
              cx={path[i][0]}
              cy={path[i][1]}
              r={9}
              role="button"
              tabIndex={0}
              aria-label={`${name} corner: arrow keys move it`}
              onPointerDown={(e) => {
                if (frame.current)
                  follow(
                    e,
                    frame.current,
                    (x, y) => corner(i, x, y),
                    () => setNear(null),
                  );
              }}
              onKeyDown={(e) => keys(e, (dx, dy) => corner(i, q[i][0] + dx, q[i][1] + dy))}
              onBlur={() => setNear(null)}
            />
          ))}
        </svg>
        {near && <Glass picture={bitmap.current} at={near} side={near[0] < 0.5 ? 'right' : 'left'} />}
      </div>
    </div>
  );
}
/** What is under the finger, enlarged. */
function Glass({ picture, at, side }: { picture: ImageBitmap | null; at: Point; side: 'left' | 'right' }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = canvas.current?.getContext('2d');
    if (!g || !picture) return;
    g.fillStyle = '#888';
    g.fillRect(0, 0, 150, 150);
    g.imageSmoothingEnabled = false;
    const wide = Math.max(40, picture.width / 22);
    g.drawImage(picture, at[0] * picture.width - wide / 2, at[1] * picture.height - wide / 2, wide, wide, 0, 0, 150, 150);
    g.strokeStyle = '#0f0';
    g.beginPath();
    g.moveTo(75, 0);
    g.lineTo(75, 150);
    g.moveTo(0, 75);
    g.lineTo(150, 75);
    g.stroke();
  }, [picture, at]);
  return <canvas ref={canvas} class={`sc-glass is-${side}`} width={150} height={150} role="img" aria-label="The corner, enlarged" />;
}

/** The finished page.  With `wiping` one draws boxes that become white; `text` shows and changes what was read. */
export function PageView({ desk, page, zoom, wiping, text }: { desk: Desk; page: Page; zoom: Zoom; wiping: boolean; text: boolean }) {
  const [box, room] = useRoom();
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 210, h: 297 });
  const [busy, setBusy] = useState(false);
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const key = JSON.stringify([poseOf(page), page.look, page.wipes, page.file]);
  const most = zoom === 'fit' ? Math.max(700, Math.round(Math.max(room.w, room.h) * Math.min(2, devicePixelRatio || 1))) : 4000;
  useEffect(() => {
    let live = true;
    setBusy(true);
    // While a slider moves, only the last picture counts.
    const timer = setTimeout(() => {
      desk
        .finished(page, most)
        .then((m) => {
          const c = canvas.current;
          if (!live || !c) return;
          const own = canvasOf(m.w, m.h, new Uint8ClampedArray(m.data));
          c.width = m.w;
          c.height = m.h;
          c.getContext('2d')?.drawImage(own, 0, 0);
          setSize({ w: m.w, h: m.h });
          setBusy(false);
        })
        .catch(() => live && setBusy(false));
    }, 60);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [desk, key, most]);
  const s = zoom === 'fit' ? Math.min(room.w / size.w, room.h / size.h) : zoom * (Math.max(room.w, 600) / size.w);
  const [W, H] = [size.w * s, size.h * s];
  return (
    <div class="sc-room" ref={box}>
      <div
        class={`sc-frame${wiping ? ' is-wiping' : ''}`}
        ref={frame}
        style={{ width: `${W}px`, height: `${H}px` }}
        data-testid="sc-page"
        data-busy={busy ? 'yes' : 'no'}
        onPointerDown={(e) => {
          if (!wiping || e.button !== 0 || !frame.current) return;
          const r = frame.current.getBoundingClientRect();
          const [x0, y0] = [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
          let now = { x: x0, y: y0, w: 0, h: 0 };
          follow(
            e,
            frame.current,
            (x, y) => {
              const [a, b] = [clamp(x, 0, 1), clamp(y, 0, 1)];
              now = { x: Math.min(x0, a), y: Math.min(y0, b), w: Math.abs(a - x0), h: Math.abs(b - y0) };
              setRect(now);
            },
            () => {
              setRect(null);
              if (now.w > 0.004 && now.h > 0.004) desk.each('White out', (p) => ({ ...p, wipes: [...p.wipes, now] }), '', new Set([page.id]));
            },
          );
        }}
      >
        <canvas ref={canvas} role="img" aria-label={`Page ${desk.scan.pages.indexOf(page) + 1}, finished`} />
        {rect && <span class="sc-wipe" style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }} />}
        {text && page.words && <Words desk={desk} page={page} words={page.words} high={H} />}
      </div>
    </div>
  );
}

/** Every line as a field over its place on the page. */
function Words({ desk, page, words, high }: { desk: Desk; page: Page; words: readonly Word[]; high: number }) {
  const lines = new Map<number, Word[]>();
  for (const w of words) lines.set(w.line, [...(lines.get(w.line) ?? []), w]);
  return (
    <div class="sc-words" role="group" aria-label="What was read">
      {[...lines.entries()].map(([n, list]) => {
        const [x0, x1] = [Math.min(...list.map((w) => w.x)), Math.max(...list.map((w) => w.x + w.w))];
        const [y0, y1] = [Math.min(...list.map((w) => w.y)), Math.max(...list.map((w) => w.y + w.h))];
        const sure = Math.min(...list.map((w) => w.sure));
        return (
          <input
            key={n}
            class={sure < 70 ? 'is-unsure' : ''}
            style={{ left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%`, fontSize: `${Math.max(7, (y1 - y0) * high * 0.72)}px` }}
            value={list.map((w) => w.text).join(' ')}
            aria-label={`Line ${n + 1}`}
            title={sure < 70 ? 'Not sure about this line' : ''}
            onChange={(e) => {
              const text = e.currentTarget.value;
              desk.each('Change the text', (p) => ({ ...p, words: p.words && rewritten(p.words, n, text) }), '', new Set([page.id]));
            }}
          />
        );
      })}
    </div>
  );
}
