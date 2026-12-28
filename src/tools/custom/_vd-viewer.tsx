/** The picture, and the handles to move, turn, size, crop and mask a clip on it. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { put, valueAt } from '../../lib/video-studio/keys';
import { type Clip, clock, endOf, type Look, lengthOf, readClock } from '../../lib/video-studio/model';
import { fitted, maskPoints, matrixOf, type Place, placeAt, shownTracks } from '../../lib/video-studio/scene';
import { attempt } from '../../ui/toast';
import { clamp } from './_shared';
import { Pick } from './_studio';
import type { Desk } from './_vd-state';

export type Aim = 'move' | 'crop' | 'mask' | 'spot' | 'pick';
type Matrix = ReturnType<typeof matrixOf>;
const back = (m: Matrix, x: number, y: number): [number, number] => {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-9;
  const [u, v] = [x - m[4], y - m[5]];
  return [(m[3] * u - m[2] * v) / d, (m[0] * v - m[1] * u) / d];
};
const out = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Where a clip lies in a frame of this size, without its coming and going. */
export function seat(desk: Desk, c: Clip, W: number, H: number): { place: Place; m: Matrix; size: [number, number] } {
  const p = desk.project;
  const k = desk.frame - c.at;
  let size: [number, number] = fitted(p, c, W, H);
  if (c.kind === 'title' && c.title) {
    const [w, h] = desk.previewSize();
    const t = desk.shelf.title(c.text, c.title, w, h);
    size = [(t.w * W) / w, (t.h * H) / h];
  }
  const plain = { ...c, fx: c.fx.filter((f) => f.fx !== 'shake') };
  const place = placeAt(p, plain, k, W, H, size);
  return { place, m: matrixOf(place, c.flipX, c.flipY), size };
}

export function Viewer({
  desk,
  aim,
  onAim,
  onPick,
  onSpot,
}: {
  desk: Desk;
  aim: Aim;
  onAim: (a: Aim) => void;
  onPick: (colour: string) => void;
  onSpot: (r: { x: number; y: number; w: number; h: number }) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [room, setRoom] = useState({ w: 640, h: 360 });
  const [guides, setGuides] = useState<'none' | 'thirds' | 'safe'>('none');
  const [lines, setLines] = useState<{ x?: number; y?: number }>({});
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const p = desk.project;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const see = () => {
      const r = { w: Math.max(80, el.clientWidth), h: Math.max(60, el.clientHeight) };
      setRoom(r);
      const dpr = Math.min(2, devicePixelRatio || 1);
      desk.view = { width: r.w * dpr, height: r.h * dpr };
      desk.refresh();
    };
    const seen = new ResizeObserver(see);
    seen.observe(el);
    see();
    return () => seen.disconnect();
  }, [desk]);
  useEffect(() => {
    desk.onPicture = (data, w, h) => {
      const c = canvas.current;
      if (!c) return;
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      c.getContext('2d')?.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
    };
    desk.refresh();
    return () => {
      desk.onPicture = () => {};
    };
  }, [desk]);

  const s = Math.min(room.w / p.width, room.h / p.height);
  const [W, H] = [p.width * s, p.height * s];
  const c = desk.current;
  const frame = desk.frame;
  const k = c ? frame - c.at : 0;
  const here = c && c.kind !== 'sound' && c.kind !== 'adjust' && !desk.player.playing && frame >= c.at && frame < endOf(c) && !p.tracks.find((t) => t.clips.includes(c))?.locked ? c : null;
  const set = here && seat(desk, here, W, H);

  const spot = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.current?.getBoundingClientRect();
    return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
  };
  const follow = (e: PointerEvent, move: (x: number, y: number, m: PointerEvent) => void, end: () => void = () => {}) => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as Element;
    el.setPointerCapture(e.pointerId);
    const go = (m: Event) => move(...spot(m as PointerEvent), m as PointerEvent);
    const up = () => {
      el.removeEventListener('pointermove', go);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      end();
    };
    el.addEventListener('pointermove', go);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const look = (id: string, name: string, change: Partial<Record<keyof Look, number>>, key: string) =>
    desk.set(
      id,
      name,
      (x) => {
        const next = { ...x.look };
        for (const [n, v] of Object.entries(change)) next[n as keyof Look] = put(next[n as keyof Look], frame - x.at, v as number);
        return { ...x, look: next };
      },
      key,
    );

  /** The uppermost clip under a point. */
  const clipAt = (x: number, y: number): Clip | null => {
    for (const t of shownTracks(p)) {
      if (t.locked) continue;
      const q = t.clips.find((z) => frame >= z.at && frame < endOf(z));
      if (!q || q.off || q.kind === 'adjust') continue;
      const [u, v] = back(seat(desk, q, W, H).m, x, y);
      const l = q.look;
      if (u >= valueAt(l.cropL, frame - q.at) && v >= valueAt(l.cropT, frame - q.at) && u <= 1 - valueAt(l.cropR, frame - q.at) && v <= 1 - valueAt(l.cropB, frame - q.at)) return q;
    }
    return null;
  };
  const drag = (e: PointerEvent, q: Clip) => {
    const [x0, y0] = spot(e);
    const at = [valueAt(q.look.x, frame - q.at), valueAt(q.look.y, frame - q.at)];
    const base = seat(desk, q, W, H).place;
    const key = `place ${Date.now()}`;
    follow(
      e,
      (x, y, m) => {
        let [nx, ny] = [at[0] + (x - x0) / W, at[1] + (y - y0) / H];
        if (m.shiftKey) {
          if (Math.abs(x - x0) > Math.abs(y - y0)) ny = at[1];
          else nx = at[0];
        }
        const near = 7;
        const guide: { x?: number; y?: number } = {};
        if (!m.ctrlKey) {
          // Its middle and its edges catch the middle and the edges of the frame.
          const [bw, bh] = Math.abs(base.turn % 180) < 1 ? [base.w, base.h] : [0, 0];
          for (const [own, want] of [
            [0, 0.5],
            [-bw / 2 / W, 0],
            [bw / 2 / W, 1],
          ])
            if (Math.abs((0.5 + nx + own - want) * W) < near && guide.x === undefined) {
              nx = want - own - 0.5;
              guide.x = want;
            }
          for (const [own, want] of [
            [0, 0.5],
            [-bh / 2 / H, 0],
            [bh / 2 / H, 1],
          ])
            if (Math.abs((0.5 + ny + own - want) * H) < near && guide.y === undefined) {
              ny = want - own - 0.5;
              guide.y = want;
            }
        }
        setLines(guide);
        look(q.id, 'Move picture', { x: nx, y: ny }, key);
      },
      () => setLines({}),
    );
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || desk.player.playing) return;
    const [x, y] = spot(e);
    box.current?.focus({ preventScroll: true });
    if (aim === 'pick') {
      const pic = desk.picture;
      if (!pic) return;
      const i = (clamp(Math.floor((y / H) * pic.height), 0, pic.height - 1) * pic.width + clamp(Math.floor((x / W) * pic.width), 0, pic.width - 1)) * 4;
      onPick(`#${[0, 1, 2].map((j) => pic.data[i + j].toString(16).padStart(2, '0')).join('')}`);
      onAim('move');
      return;
    }
    if (aim === 'spot') {
      let last = { x, y, w: 0, h: 0 };
      follow(
        e,
        (nx, ny) => {
          last = { x: Math.min(x, nx), y: Math.min(y, ny), w: Math.abs(nx - x), h: Math.abs(ny - y) };
          setRect(last);
        },
        () => {
          setRect(null);
          onAim('move');
          if (last.w > 6 && last.h > 6) onSpot({ x: last.x / W, y: last.y / H, w: last.w / W, h: last.h / H });
        },
      );
      return;
    }
    const q = clipAt(x, y);
    if (!q) {
      desk.chosen = new Set();
      desk.tell();
      return;
    }
    if (!desk.chosen.has(q.id)) {
      desk.chosen = desk.whole([q.id]);
      desk.cut = '';
      desk.tell();
    }
    if (aim === 'move') drag(e, q);
  };

  const corners = set
    ? (
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ] as const
      ).map(([u, v]) => out(set.m, u, v))
    : [];
  const poly = (list: readonly (readonly [number, number])[]) => list.map((q) => q.map((v) => v.toFixed(1)).join(',')).join(' ');
  const mask = here?.mask && set ? maskPoints(here, k, set.size[0] / set.size[1]).map(([x, y]) => out(set.m, x, y)) : [];

  const cropHandles = () => {
    if (!here || !set) return null;
    const l = here.look;
    const v = { L: valueAt(l.cropL, k), T: valueAt(l.cropT, k), R: valueAt(l.cropR, k), B: valueAt(l.cropB, k) };
    const mid = { L: [v.L, (v.T + 1 - v.B) / 2], R: [1 - v.R, (v.T + 1 - v.B) / 2], T: [(v.L + 1 - v.R) / 2, v.T], B: [(v.L + 1 - v.R) / 2, 1 - v.B] } as const;
    return (
      <>
        <polygon
          class="vd-mask"
          points={poly(
            (
              [
                [v.L, v.T],
                [1 - v.R, v.T],
                [1 - v.R, 1 - v.B],
                [v.L, 1 - v.B],
              ] as const
            ).map(([x, y]) => out(set.m, x, y)),
          )}
        />
        {(['L', 'T', 'R', 'B'] as const).map((side) => {
          const [x, y] = out(set.m, mid[side][0], mid[side][1]);
          return (
            <rect
              key={side}
              class="vd-handle"
              x={x - 6}
              y={y - 6}
              width={12}
              height={12}
              onPointerDown={(e) => {
                const key = `crop ${Date.now()}`;
                follow(e, (nx, ny) => {
                  const [a, b] = back(set.m, nx, ny);
                  const n = side === 'L' ? clamp(a, 0, 0.99 - v.R) : side === 'R' ? clamp(1 - a, 0, 0.99 - v.L) : side === 'T' ? clamp(b, 0, 0.99 - v.B) : clamp(1 - b, 0, 0.99 - v.T);
                  look(here.id, 'Crop', { [`crop${side}`]: n }, key);
                });
              }}
            />
          );
        })}
      </>
    );
  };
  const maskHandles = () => {
    const q = here?.mask;
    if (!here || !set || !q) return null;
    const put2 = (name: string, change: Partial<Record<'x' | 'y' | 'w' | 'h' | 'turn', number>>, key: string) =>
      desk.set(
        here.id,
        name,
        (x) => {
          if (!x.mask) return x;
          const next = { ...x.mask };
          for (const [n, v] of Object.entries(change)) next[n as 'x'] = put(next[n as 'x'], k, v as number);
          return { ...x, mask: next };
        },
        key,
      );
    const [cx, cy] = [valueAt(q.x, k), valueAt(q.y, k)];
    const middle = out(set.m, cx, cy);
    const wide = set.size[0] / set.size[1];
    if (q.kind === 'path')
      return (
        <>
          {q.points.map(([x, y], i) => {
            const at = out(set.m, x + cx - 0.5, y + cy - 0.5);
            return (
              <circle
                key={`${i}-${q.points.length}`}
                class="vd-handle"
                cx={at[0]}
                cy={at[1]}
                r={6}
                onDblClick={(e) => {
                  e.stopPropagation();
                  if (q.points.length > 3) desk.set(here.id, 'Mask', (z) => (z.mask ? { ...z, mask: { ...z.mask, points: z.mask.points.filter((_, j) => j !== i) } } : z));
                }}
                onPointerDown={(e) => {
                  const key = `mask ${Date.now()}`;
                  follow(e, (nx, ny) => {
                    const [a, b] = back(set.m, nx, ny);
                    desk.set(here.id, 'Mask', (z) => (z.mask ? { ...z, mask: { ...z.mask, points: z.mask.points.map((o, j) => (j === i ? ([a - cx + 0.5, b - cy + 0.5] as const) : o)) } } : z), key);
                  });
                }}
              />
            );
          })}
          {q.points.map(([x, y], i) => {
            const [x2, y2] = q.points[(i + 1) % q.points.length];
            const at = out(set.m, (x + x2) / 2 + cx - 0.5, (y + y2) / 2 + cy - 0.5);
            return (
              <circle
                key={`m${i}-${q.points.length}`}
                class="vd-handle is-small"
                cx={at[0]}
                cy={at[1]}
                r={4}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  desk.set(here.id, 'Mask', (z) =>
                    z.mask ? { ...z, mask: { ...z.mask, points: [...z.mask.points.slice(0, i + 1), [(x + x2) / 2, (y + y2) / 2] as const, ...z.mask.points.slice(i + 1)] } } : z,
                  );
                }}
              />
            );
          })}
        </>
      );
    const [w, h, turn] = [valueAt(q.w, k), valueAt(q.h, k), (valueAt(q.turn, k) * Math.PI) / 180];
    const at = (u: number, v: number) => {
      const [px, py] = [u * w * wide, v * h];
      return out(set.m, cx + (px * Math.cos(turn) - py * Math.sin(turn)) / wide, cy + px * Math.sin(turn) + py * Math.cos(turn));
    };
    const size = (side: 'w' | 'h') => (e: PointerEvent) => {
      const key = `mask ${Date.now()}`;
      follow(e, (nx, ny) => {
        const [a, b] = back(set.m, nx, ny);
        const [dx, dy] = [(a - cx) * wide, b - cy];
        const [u, v] = [dx * Math.cos(turn) + dy * Math.sin(turn), -dx * Math.sin(turn) + dy * Math.cos(turn)];
        put2('Mask', side === 'w' ? { w: Math.max(0.01, (Math.abs(u) * 2) / wide) } : { h: Math.max(0.01, Math.abs(v) * 2) }, key);
      });
    };
    const [r1, t1, up] = [at(0.5, 0), at(0, -0.5), at(0, -0.5 - 0.12 / Math.max(0.1, h))];
    return (
      <>
        <circle
          class="vd-handle"
          cx={middle[0]}
          cy={middle[1]}
          r={7}
          onPointerDown={(e) => {
            const key = `mask ${Date.now()}`;
            follow(e, (nx, ny) => {
              const [a, b] = back(set.m, nx, ny);
              put2('Mask', { x: a, y: b }, key);
            });
          }}
        />
        <circle class="vd-handle" cx={r1[0]} cy={r1[1]} r={6} onPointerDown={size('w')} />
        <circle class="vd-handle" cx={t1[0]} cy={t1[1]} r={6} onPointerDown={size('h')} />
        <circle
          class="vd-handle is-turn"
          cx={up[0]}
          cy={up[1]}
          r={5}
          onPointerDown={(e) => {
            const key = `mask ${Date.now()}`;
            follow(e, (nx, ny) => put2('Mask', { turn: Math.round((Math.atan2(ny - middle[1], nx - middle[0]) * 180) / Math.PI + 90) }, key));
          }}
        />
      </>
    );
  };
  const moveHandles = () => {
    if (!here || !set) return null;
    const q = set.place;
    const top = [(corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2];
    const away = Math.hypot(top[0] - q.cx, top[1] - q.cy) || 1;
    const turn = [top[0] + ((top[0] - q.cx) / away) * 26, top[1] + ((top[1] - q.cy) / away) * 26];
    return (
      <>
        <line class="vd-frame" x1={top[0]} y1={top[1]} x2={turn[0]} y2={turn[1]} />
        <circle
          class="vd-handle is-turn"
          cx={turn[0]}
          cy={turn[1]}
          r={6}
          onPointerDown={(e) => {
            const key = `turn ${Date.now()}`;
            const from = valueAt(here.look.turn, k);
            const [x0, y0] = spot(e);
            const a0 = Math.atan2(y0 - q.cy, x0 - q.cx);
            follow(e, (nx, ny, m) => {
              let a = from + ((Math.atan2(ny - q.cy, nx - q.cx) - a0) * 180) / Math.PI;
              a = ((((a + 180) % 360) + 360) % 360) - 180;
              if (m.shiftKey) a = Math.round(a / 15) * 15;
              else if (Math.abs(a - Math.round(a / 90) * 90) < 2) a = Math.round(a / 90) * 90;
              look(here.id, 'Turn picture', { turn: Math.round(a * 10) / 10 }, key);
            });
          }}
        />
        {corners.map(([x, y], i) => (
          <rect
            key={`c${i}`}
            class="vd-handle"
            x={x - 5.5}
            y={y - 5.5}
            width={11}
            height={11}
            onPointerDown={(e) => {
              const key = `size ${Date.now()}`;
              const from = valueAt(here.look.scale, k);
              const d0 = Math.hypot(x - q.cx, y - q.cy) || 1;
              follow(e, (nx, ny) => look(here.id, 'Size of the picture', { scale: clamp((from * Math.hypot(nx - q.cx, ny - q.cy)) / d0, 0.01, 20) }, key));
            }}
          />
        ))}
      </>
    );
  };

  return (
    <div class="vd-viewer">
      <div
        class="vd-stage"
        ref={box}
        role="application"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the chosen clip is moved with the arrow keys here
        tabIndex={0}
        data-testid="vd-stage"
        aria-label={`Picture at ${clock(p, frame)}${here ? `. ${here.name} is chosen; the arrow keys move it.` : ''}`}
        onKeyDown={(e) => {
          if (!here || e.ctrlKey || e.altKey) return;
          const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          const n = e.shiftKey ? 10 : 1;
          look(here.id, 'Move picture', { x: valueAt(here.look.x, k) + (by[0] * n) / p.width, y: valueAt(here.look.y, k) + (by[1] * n) / p.height }, 'nudge');
        }}
      >
        <div class={`vd-picture${aim === 'pick' || aim === 'spot' ? ' is-aiming' : ''}`} style={{ width: `${W}px`, height: `${H}px` }} onPointerDown={down}>
          <canvas ref={canvas} data-testid="vd-picture" />
          <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
            {guides === 'thirds' &&
              [1 / 3, 2 / 3].map((t) => (
                <g key={t} class="vd-guide">
                  <line x1={W * t} y1={0} x2={W * t} y2={H} />
                  <line x1={0} y1={H * t} x2={W} y2={H * t} />
                </g>
              ))}
            {guides === 'safe' && [0.05, 0.1].map((t) => <rect key={t} class="vd-guide" x={W * t} y={H * t} width={W * (1 - 2 * t)} height={H * (1 - 2 * t)} />)}
            {lines.x !== undefined && <line class="vd-snap" x1={W * lines.x} y1={0} x2={W * lines.x} y2={H} />}
            {lines.y !== undefined && <line class="vd-snap" x1={0} y1={H * lines.y} x2={W} y2={H * lines.y} />}
            {corners.length > 0 && aim !== 'pick' && <polygon class="vd-frame" points={poly(corners)} />}
            {mask.length > 0 && <polygon class="vd-mask" points={poly(mask)} />}
            {aim === 'move' && moveHandles()}
            {aim === 'crop' && cropHandles()}
            {aim === 'mask' && maskHandles()}
            {rect && <rect class="vd-mask" x={rect.x} y={rect.y} width={rect.w} height={rect.h} />}
          </svg>
        </div>
      </div>
      <Transport desk={desk} guides={guides} onGuides={setGuides} onFull={() => attempt(async () => void (await box.current?.parentElement?.requestFullscreen()))} />
    </div>
  );
}

function Transport({ desk, guides, onGuides, onFull }: { desk: Desk; guides: string; onGuides: (g: 'none' | 'thirds' | 'safe') => void; onFull: () => void }) {
  const p = desk.project;
  const time = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const editing = useRef(false);
  editing.current = typed !== null;
  const playing = desk.player.playing;
  useEffect(() => {
    if (!playing) return;
    let live = true;
    const step = () => {
      if (!live) return;
      if (time.current && !editing.current) time.current.value = clock(desk.project, desk.frame);
      requestAnimationFrame(step);
    };
    step();
    return () => {
      live = false;
    };
  }, [playing]);
  const B = ({ name, title, d, run }: { name: string; title: string; d: string; run: () => void }) => (
    <button type="button" class="icon-button" aria-label={name} title={title} onClick={run}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d={d} />
      </svg>
    </button>
  );
  return (
    <div class="vd-transport as-transport" role="group" aria-label="Playing">
      <input
        ref={time}
        class="as-clock"
        aria-label="Time"
        title="Minutes, seconds and frames; or a number of frames such as 250f"
        value={typed ?? clock(p, desk.frame)}
        onFocus={(e) => {
          setTyped(e.currentTarget.value);
          e.currentTarget.select();
        }}
        onInput={(e) => setTyped(e.currentTarget.value)}
        onBlur={(e) => {
          const f = readClock(p, e.currentTarget.value);
          setTyped(null);
          if (f !== null && f !== desk.frame) desk.goTo(f);
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <span class="tone-muted">/ {clock(p, lengthOf(p))}</span>
      <span class="is-gap" />
      <B name="To the beginning" title="To the beginning (Home)" d="M5 4v12M16 4L8 10l8 6z" run={() => desk.goTo(0)} />
      <B name="One frame back" title="One frame back (←)" d="M12 5l-6 5 6 5M15 5v10" run={() => desk.goTo(desk.frame - 1)} />
      <button type="button" class="as-play" aria-label={playing ? 'Stop' : 'Play'} title={playing ? 'Stop (Space)' : 'Play (Space)'} onClick={() => void attempt(() => desk.toggle())}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d={playing ? 'M5 5h10v10H5z' : 'M6 3.5l10 6.5-10 6.5z'} />
        </svg>
      </button>
      <B name="One frame on" title="One frame on (→)" d="M8 5l6 5-6 5M5 5v10" run={() => desk.goTo(desk.frame + 1)} />
      <B name="To the end" title="To the end (End)" d="M15 4v12M4 4l8 6-8 6z" run={() => desk.goTo(lengthOf(p))} />
      <span class="is-gap" />
      {playing && desk.pace > 0 && <span class="tone-muted vd-pace">{desk.pace} a second</span>}
      <Pick
        label="Preview"
        hideLabel
        value={String(desk.quality)}
        options={[
          ['1', 'Full preview'],
          ['0.5', 'Half'],
          ['0.25', 'A quarter'],
        ]}
        onChange={(q) => {
          desk.quality = Number(q);
          desk.refresh();
          desk.tell();
        }}
      />
      <Pick
        label="Guides"
        hideLabel
        value={guides as 'none'}
        options={[
          ['none', 'No guides'],
          ['thirds' as 'none', 'Thirds'],
          ['safe' as 'none', 'Safe area'],
        ]}
        onChange={onGuides}
      />
      <B name="Full screen" title="Full screen" d="M4 8V4h4M16 8V4h-4M4 12v4h4M16 12v4h-4" run={onFull} />
    </div>
  );
}
