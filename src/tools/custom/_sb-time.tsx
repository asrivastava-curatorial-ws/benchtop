/** The time line below the paper: scenes, panels as long as they last, and what is heard. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { movePanels, panelLabel, placesOf, sceneNumber } from '../../lib/storyboard/model';
import { clock, type Heard, heard, laid, lengthOf } from '../../lib/storyboard/time';
import { Mark, Thumb } from './_sb-parts';
import type { Desk } from './_sb-state';

/** Sounds in as few rows as they need. */
export function rowsOf(list: readonly Heard[]): Heard[][] {
  const rows: { end: number; list: Heard[] }[] = [];
  for (const h of [...list].sort((a, b) => a.from - b.from)) {
    const row = rows.find((r) => r.end <= h.from + 0.001);
    if (row) {
      row.list.push(h);
      row.end = h.from + h.sound.seconds;
    } else rows.push({ end: h.from + h.sound.seconds, list: [h] });
  }
  return rows.map((r) => r.list);
}
function Wave({ desk, file, width }: { desk: Desk; file: string; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const buffer = desk.files.sound(file);
  useEffect(() => {
    const c = ref.current;
    if (!c || !buffer) return;
    const w = Math.min(2000, Math.max(8, Math.round(width)));
    c.width = w;
    c.height = 24;
    const g = c.getContext('2d');
    if (!g) return;
    g.fillStyle = getComputedStyle(c).color;
    const d = buffer.getChannelData(0);
    const per = d.length / w;
    for (let x = 0; x < w; x++) {
      let peak = 0;
      const step = Math.max(1, Math.floor(per / 60));
      for (let i = Math.floor(x * per); i < (x + 1) * per; i += step) peak = Math.max(peak, Math.abs(d[i] ?? 0));
      g.fillRect(x, 12 - peak * 11, 1, Math.max(1, peak * 22));
    }
  }, [buffer, width]);
  return (
    <span aria-hidden="true">
      <canvas ref={ref} />
    </span>
  );
}

/** `onZoom` sizes the paper above: by a factor, or 0 for all of it. */
export function Strip({ desk, height, onZoom }: { desk: Desk; height: number; onZoom: (by: number) => void }) {
  const { board, zoom } = desk;
  const list = laid(board);
  const long = lengthOf(board);
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLOutputElement>(null);
  const [drop, setDrop] = useState<{ id: string; side: 'before' | 'after' } | null>(null);
  const rows = rowsOf(heard(board));
  const tall = Math.max(34, height - 86 - Math.min(rows.length, 3) * 28);

  useLayoutEffect(() => {
    const show = () => {
      const x = desk.time * desk.zoom;
      if (line.current) line.current.style.transform = `translateX(${x}px)`;
      if (time.current) time.current.textContent = `${clock(desk.time)} / ${clock(lengthOf(desk.board))}`;
      const b = box.current;
      if (b && desk.playing && (x < b.scrollLeft + 20 || x > b.scrollLeft + b.clientWidth - 60)) b.scrollLeft = x - 60;
    };
    show();
    return desk.watch(show);
  });
  // The chosen panel is brought into sight.
  useEffect(() => {
    const b = box.current;
    const p = list[desk.place.index];
    if (!b || !p || desk.playing) return;
    const [x0, x1] = [p.from * zoom, p.to * zoom];
    if (x0 < b.scrollLeft) b.scrollLeft = x0 - 20;
    else if (x1 > b.scrollLeft + b.clientWidth) b.scrollLeft = Math.min(x0 - 20, x1 - b.clientWidth + 20);
  }, [desk.at, zoom]);

  const drag = (e: PointerEvent, move: (dx: number, m: PointerEvent) => void, done: (moved: boolean) => void) => {
    const el = e.currentTarget as HTMLElement;
    const from = e.clientX;
    let went = false;
    el.setPointerCapture(e.pointerId);
    const on = (m: PointerEvent) => {
      if (!went && Math.abs(m.clientX - from) < 4) return;
      went = true;
      move(m.clientX - from, m);
    };
    const up = () => {
      el.removeEventListener('pointermove', on);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      done(went);
    };
    el.addEventListener('pointermove', on);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const seek = (e: PointerEvent) => {
    const at = (x: number) => {
      const r = box.current?.getBoundingClientRect();
      return r ? (x - r.left + (box.current?.scrollLeft ?? 0)) / desk.zoom : 0;
    };
    desk.seek(at(e.clientX));
    drag(
      e,
      (_, m) => desk.seek(at(m.clientX)),
      () => {},
    );
  };
  const step = zoom > 90 ? 1 : zoom > 40 ? 2 : zoom > 16 ? 5 : 10;
  return (
    <div class="sb-strip">
      <div class="sb-transport">
        <button type="button" class="button button-small button-primary" onClick={desk.toggle} title="Space">
          <Mark name={desk.playing ? 'stop' : 'play'} size={14} /> {desk.playing ? 'Stop' : 'Play'}
        </button>
        <button type="button" class="button button-small button-quiet" aria-label="To the beginning" onClick={() => desk.seek(0)}>
          ⏮
        </button>
        <output ref={time} class="input-mono" />
        <span class="is-gap" />
        <div class="sb-row" role="group" aria-label="Size of the paper">
          <button type="button" class="button button-small button-quiet" aria-label="Paper smaller" onClick={() => onZoom(1 / 1.25)}>
            −
          </button>
          <button type="button" class="button button-small button-quiet" title="All of the paper (0)" onClick={() => onZoom(0)}>
            Whole paper
          </button>
          <button type="button" class="button button-small button-quiet" aria-label="Paper larger" onClick={() => onZoom(1.25)}>
            +
          </button>
        </div>
        <span class="is-muted">
          {list.length} {list.length === 1 ? 'panel' : 'panels'}
        </span>
        <label class="sb-scale">
          <span class="visually-hidden">Scale of the time line</span>
          <input
            type="range"
            min={8}
            max={220}
            value={zoom}
            onInput={(e) => {
              desk.zoom = Number(e.currentTarget.value);
              desk.tell();
            }}
          />
        </label>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
      <section class="sb-lane" ref={box} aria-label="Time line" tabIndex={0}>
        <div class="sb-long" style={{ width: `${long * zoom + 120}px` }}>
          <div class="sb-ruler" onPointerDown={seek}>
            {Array.from({ length: Math.floor(long / step) + 1 }, (_, i) => (
              <span key={i} style={{ left: `${i * step * zoom}px` }}>
                {clock(i * step).replace(/\.0$/, '')}
              </span>
            ))}
          </div>
          <div class="sb-scenes">
            {board.scenes.map((s, i) => {
              const own = list.filter((p) => p.scene.id === s.id);
              if (!own.length) return null;
              return (
                <button
                  key={s.id}
                  type="button"
                  style={{ left: `${own[0].from * zoom}px`, width: `${(own[own.length - 1].to - own[0].from) * zoom - 2}px` }}
                  onClick={() => desk.show(own[0].panel.id)}
                >
                  {sceneNumber(s, i)} {s.heading}
                </button>
              );
            })}
          </div>
          <div class="sb-panels" style={{ height: `${tall}px` }}>
            {list.map((p) => {
              const id = p.panel.id;
              const wide = p.panel.seconds * zoom;
              return (
                <div
                  key={id}
                  class={`sb-block${desk.chosen.has(id) ? ' is-chosen' : ''}${id === desk.at ? ' is-on' : ''}${p.panelAt === 0 ? ' is-first' : ''}${drop?.id === id ? ` is-${drop.side}` : ''}`}
                  style={{ left: `${p.from * zoom}px`, width: `${wide - 2}px` }}
                >
                  <button
                    type="button"
                    data-panel={id}
                    aria-pressed={desk.chosen.has(id)}
                    aria-label={`Panel ${panelLabel(board, p)}, ${p.panel.seconds} seconds`}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      drag(
                        e,
                        (_, m) => {
                          const el = document.elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>('[data-panel]');
                          const to = el?.dataset.panel;
                          if (!el || !to || to === id) return setDrop(null);
                          const r = el.getBoundingClientRect();
                          setDrop({ id: to, side: m.clientX < r.left + r.width / 2 ? 'before' : 'after' });
                        },
                        (went) => {
                          if (!went) return;
                          setDrop((d) => {
                            if (d) {
                              const ids = desk.chosen.has(id) ? desk.chosen : new Set([id]);
                              // After this render: the state must not change while another is set.
                              queueMicrotask(() => desk.edit(ids.size > 1 ? 'Move panels' : 'Move a panel', (b) => movePanels(b, ids, d.id, d.side)));
                            }
                            return null;
                          });
                        },
                      );
                    }}
                    onClick={(e) => {
                      desk.stop();
                      desk.show(id, e.shiftKey ? 'to' : e.ctrlKey || e.metaKey ? 'add' : 'one');
                    }}
                  >
                    {wide > 26 && <Thumb desk={desk} panel={p.panel} height={Math.min(150, tall - 18)} />}
                    <span class="sb-block-name">
                      {p.panel.mark && <i style={{ background: p.panel.mark }} />}
                      {panelLabel(board, p)}
                    </span>
                  </button>
                  <div
                    class="sb-edge"
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.preventDefault();
                      const was = p.panel.seconds;
                      drag(
                        e,
                        (dx) => {
                          const s = Math.max(1 / board.fps, was + dx / zoom);
                          desk.setPanel('Change the time', { seconds: Math.round(s * 10) / 10 || 0.1 }, 'edge', new Set([id]));
                        },
                        () => desk.pause(),
                      );
                    }}
                  />
                </div>
              );
            })}
          </div>
          {rows.map((row, i) => (
            <div key={i} class="sb-sounds">
              {row.map((h) => (
                <button
                  key={h.sound.id}
                  type="button"
                  class={`sb-tone is-${h.sound.kind}`}
                  style={{ left: `${h.from * zoom}px`, width: `${Math.max(10, h.sound.seconds * zoom)}px` }}
                  title={h.sound.name}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    const was = h.sound.at;
                    drag(
                      e,
                      (dx) =>
                        desk.setPanel(
                          'Move a sound',
                          (p) => ({ ...p, sounds: p.sounds.map((s) => (s.id === h.sound.id ? { ...s, at: Math.round((was + dx / zoom) * 20) / 20 } : s)) }),
                          'tone',
                          new Set([h.panel]),
                        ),
                      () => desk.pause(),
                    );
                  }}
                  onClick={() => desk.show(h.panel)}
                >
                  <Wave desk={desk} file={h.sound.file} width={h.sound.seconds * zoom} />
                  <span>{h.sound.name}</span>
                </button>
              ))}
            </div>
          ))}
          <div class="sb-now" ref={line} aria-hidden="true" />
        </div>
      </section>
    </div>
  );
}
export const lastOf = (desk: Desk): string => placesOf(desk.board).at(-1)?.panel.id ?? '';
