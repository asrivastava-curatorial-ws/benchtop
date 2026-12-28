/** The timeline of the Audiobook & Podcast Studio: tracks with their clips, drawn on a canvas and edited with the mouse or the keyboard. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { fromDb } from '../../lib/audio/dsp';
import { audio } from '../../lib/audio/engine';
import { peakRange } from '../../lib/audio/peaks';
import { type Clip, clipEnd, curveAt, duration, frames, insertTime, moveClips, newId, playedFades, RATE, removeClips, removeRange, splitAt, trimClip, updateClip } from '../../lib/audio/timeline';
import { clock, type LineWord, timelineWords } from '../../lib/podcast/transcript';
import { type Studio, useStudio } from './_aps-state';
import { clamp, startDrag } from './_shared';

export const ROW = 92;
export const RULER = 44;
const BAR = 17;
const HUES = ['--accent', '--syn-property', '--syn-function', '--syn-number', '--syn-keyword', '--brass'];
export const hueOf = (index: number): string => HUES[index % HUES.length];

interface Look {
  /** Pixels per second, and the first second shown. */
  zoom: number;
  left: number;
}

/** What a stretch of the clipboard holds. */
interface Copied {
  length: number;
  tracks: { id: string; clips: Clip[] }[];
}
let copied: Copied | null = null;

export function copyRange(s: Studio): boolean {
  const { range, clips } = s.selection;
  const t = s.timeline;
  if (range) {
    copied = {
      length: range.to - range.from,
      tracks: t.tracks.map((k) => ({
        id: k.id,
        clips: k.clips.flatMap((c) => {
          const a = Math.max(c.at, range.from);
          const b = Math.min(clipEnd(c), range.to);
          return b > a ? [{ ...c, at: a - range.from, from: c.from + a - c.at, length: b - a, fadeIn: a === c.at ? c.fadeIn : 0, fadeOut: b === clipEnd(c) ? c.fadeOut : 0 }] : [];
        }),
      })),
    };
    return true;
  }
  if (!clips.size) return false;
  const picked = t.tracks.flatMap((k) => k.clips.filter((c) => clips.has(c.id)));
  const first = Math.min(...picked.map((c) => c.at));
  copied = { length: Math.max(...picked.map(clipEnd)) - first, tracks: t.tracks.map((k) => ({ id: k.id, clips: k.clips.filter((c) => clips.has(c.id)).map((c) => ({ ...c, at: c.at - first })) })) };
  return true;
}
export function pasteAt(s: Studio): void {
  if (!copied) return;
  const { length, tracks } = copied;
  const at = s.position;
  s.edit((t) => {
    const open = insertTime(t, at, length);
    return {
      ...open,
      tracks: open.tracks.map((k, i) => {
        const from = tracks.find((c) => c.id === k.id) ?? (tracks.some((c) => t.tracks.some((x) => x.id === c.id)) ? undefined : tracks[i]);
        return from?.clips.length ? { ...k, clips: [...k.clips, ...from.clips.map((c) => ({ ...c, id: newId(), at: c.at + at }))].sort((a, b) => a.at - b.at) } : k;
      }),
    };
  });
  s.select({ range: { from: at, to: at + length }, clips: new Set() });
}
/** Takes out the marked stretch and closes up; or, without one, the chosen clips. */
export function removeSelected(s: Studio, ripple = true): void {
  const { range, clips } = s.selection;
  if (range) {
    s.edit((t) => removeRange(t, range.from, range.to, ripple));
    s.playhead = range.from;
  } else if (clips.size) {
    const picked = s.timeline.tracks.flatMap((k) => k.clips.filter((c) => clips.has(c.id)));
    const from = Math.min(...picked.map((c) => c.at));
    const to = Math.max(...picked.map(clipEnd));
    // Close up only when nothing else plays there.
    const alone = s.timeline.tracks.every((k) => k.clips.every((c) => clips.has(c.id) || c.at >= to || clipEnd(c) <= from));
    s.edit((t) => (ripple && alone ? removeRange(removeClips(t, clips), from, to, true) : removeClips(t, clips)));
  } else return;
  s.select({ range: null, clips: new Set() });
}
export const splitHere = (s: Studio): void => {
  const { range } = s.selection;
  s.edit((t) => (range ? splitAt(splitAt(t, range.from), range.to) : splitAt(t, s.position)));
};
export function addMarker(s: Studio, kind: 'chapter' | 'note' = 'chapter'): void {
  const at = s.position;
  const n = s.timeline.markers.filter((m) => m.kind === 'chapter').length + 1;
  s.edit((t) => ({ ...t, markers: [...t.markers, { id: newId(), at, title: kind === 'chapter' ? `Part ${n}` : 'Listen again', kind }].sort((a, b) => a.at - b.at) }));
}

type Hit = { kind: 'ruler' } | { kind: 'marker'; id: string } | { kind: 'empty'; track: number } | { kind: 'clip' | 'bar' | 'start' | 'end' | 'fadeIn' | 'fadeOut'; clip: Clip; track: number };

export function TimelineView({ words = true, label }: { words?: boolean; label?: string }) {
  const s = useStudio();
  const box = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const map = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(800);
  const [look, setLook] = useState<Look>({ zoom: 40, left: 0 });
  const view = useRef(look);
  view.current = look;
  const follow = useRef(true);
  const fine = useRef(new Map<string, { from: number; data: Float32Array }>());
  const t = s.timeline;
  const total = Math.max(duration(t) / RATE, 1);
  const height = RULER + Math.max(1, t.tracks.length) * ROW;
  const heard = useRef<LineWord[]>([]);
  const { transcripts } = s.project;
  heard.current = useMemo(() => (words ? timelineWords(t, transcripts) : []), [t, transcripts, words]);

  // An empty timeline shows half a minute, room for a first take.
  const whole = useRef(true);
  const showAll = useCallback(() => {
    whole.current = true;
    setLook({ zoom: clamp((width - 30) / (duration(t) ? total * 1.02 : 30), 0.05, 400), left: 0 });
  }, [width, total, duration(t) > 0]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setWidth(Math.max(200, el.clientWidth)));
    watch.observe(el);
    setWidth(Math.max(200, el.clientWidth));
    return () => watch.disconnect();
  }, []);
  // A chapter opened afresh is shown whole, and stays so when the window changes; edits leave the view alone.
  useEffect(() => showAll(), [s.itemId, duration(t) > 0]);
  useEffect(() => {
    if (whole.current) showAll();
  }, [width]);

  const xOf = (frame: number) => (frame / RATE - view.current.left) * view.current.zoom;
  const frameOf = (x: number) => Math.max(0, Math.round((x / view.current.zoom + view.current.left) * RATE));
  const move = (left: number, zoom = view.current.zoom) => {
    whole.current = false;
    setLook({ zoom, left: clamp(left, 0, Math.max(0, total * 1.02 - width / zoom / 2)) });
  };
  const zoomBy = (k: number, x = width / 2) => {
    const zoom = clamp(view.current.zoom * k, 0.05, 3000);
    const at = x / view.current.zoom + view.current.left;
    move(at - x / zoom, zoom);
  };

  /* -------------------------------------------------------------- drawing -- */

  const draw = () => {
    const canvas = base.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const css = getComputedStyle(canvas);
    const colour = (name: string) => css.getPropertyValue(name).trim() || '#888';
    const { zoom, left } = view.current;
    ctx.fillStyle = colour('--panel');
    ctx.fillRect(0, 0, width, height);
    // The ruler: round steps, at least 70 pixels apart.
    const steps = [0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];
    const step = steps.find((v) => v * zoom >= 74) ?? 7200;
    ctx.font = `11px ${css.getPropertyValue('--font-ui') || 'sans-serif'}`;
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = colour('--line');
    ctx.fillStyle = colour('--muted');
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let v = Math.floor(left / step) * step; (v - left) * zoom < width; v += step) {
      const x = Math.round((v - left) * zoom) + 0.5;
      ctx.moveTo(x, 14);
      ctx.lineTo(x, height);
      ctx.fillText(step < 1 ? `${clock(Math.floor(v + 1e-6) * RATE)}${(v % 1).toFixed(step < 0.1 ? 2 : 1).slice(1)}` : clock(v * RATE), x + 4, 8);
    }
    ctx.stroke();

    const { range, clips: chosen } = s.selection;
    // A clip that is a paragraph of the script goes by its words.
    const said = new Map(s.item.script.map((b) => [b.id, b.text.slice(0, 60)]));
    t.tracks.forEach((k, row) => {
      const top = RULER + row * ROW;
      ctx.fillStyle = colour('--line');
      ctx.fillRect(0, top + ROW - 1, width, 1);
      const hue = colour(hueOf(row));
      const quiet = k.mute || (t.tracks.some((q) => q.solo) && !k.solo);
      for (const { clip: c, fadeIn, fadeOut } of playedFades(k.clips)) {
        const x0 = xOf(c.at);
        const x1 = xOf(clipEnd(c));
        if (x1 < 0 || x0 > width) continue;
        const on = chosen.has(c.id);
        ctx.globalAlpha = quiet ? 0.35 : 1;
        ctx.fillStyle = hue;
        ctx.globalAlpha *= on ? 0.32 : 0.15;
        ctx.fillRect(x0, top + 3, Math.max(1, x1 - x0), ROW - 7);
        ctx.globalAlpha = quiet ? 0.35 : 1;
        // The bar on top moves the clip.
        ctx.fillStyle = hue;
        ctx.fillRect(x0, top + 3, Math.max(1, x1 - x0), BAR);
        const name = (c.block && said.get(c.block)) || (c.name ?? s.project.sounds[c.sound]?.name ?? '');
        if (x1 - x0 > 34) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(Math.max(0, x0), top, x1 - Math.max(0, x0) - 3, ROW);
          ctx.clip();
          ctx.fillStyle = colour('--panel');
          ctx.fillText(name, Math.max(0, x0) + 5, top + 3 + BAR / 2 + 0.5);
          ctx.restore();
        }
        // The waveform, as loud as it will be heard.
        const p = s.peaksOf(c.sound);
        const mid = top + 3 + BAR + (ROW - 7 - BAR) / 2;
        const half = (ROW - 7 - BAR) / 2 - 2;
        const g = fromDb(c.gain);
        ctx.fillStyle = hue;
        const a = Math.max(0, Math.floor(x0));
        const b = Math.min(width, Math.ceil(x1));
        const perPixel = RATE / zoom;
        const detail = perPixel < 200 ? fine.current.get(c.id) : undefined;
        if (p || detail)
          for (let x = a; x < b; x++) {
            const f0 = c.from + (x - x0) * perPixel;
            const f1 = Math.min(c.from + c.length, f0 + perPixel);
            let lo = 0;
            let hi = 0;
            if (detail && f0 >= detail.from && f1 < detail.from + detail.data.length) {
              for (let i = Math.floor(f0 - detail.from); i <= f1 - detail.from; i++) {
                const v = detail.data[i];
                if (v < lo) lo = v;
                if (v > hi) hi = v;
              }
            } else if (p) ({ min: lo, max: hi } = peakRange(p, Math.floor(f0), Math.max(Math.floor(f0) + 1, Math.ceil(f1))));
            const at = (x - x0) * perPixel;
            let e = g;
            if (at < fadeIn) e *= Math.sin((at / fadeIn) * (Math.PI / 2));
            if (c.length - at < fadeOut) e *= Math.sin((Math.max(0, c.length - at) / fadeOut) * (Math.PI / 2));
            const y0 = mid - Math.min(1, hi * e) * half;
            const y1 = mid - Math.max(-1, lo * e) * half;
            ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
          }
        // Fades, with their handles.
        ctx.strokeStyle = colour('--text');
        ctx.globalAlpha = 0.7;
        for (const [length, from, way] of [
          [c.fadeIn, x0, 1],
          [c.fadeOut, x1, -1],
        ] as const) {
          if (length > 0) {
            ctx.beginPath();
            ctx.moveTo(from, top + ROW - 5);
            ctx.lineTo(from + (way * length * zoom) / RATE, top + 3 + BAR + 1);
            ctx.stroke();
          }
          if (on && x1 - x0 > 30) {
            ctx.fillStyle = colour('--text');
            ctx.fillRect(from + (way * length * zoom) / RATE - (way > 0 ? 0 : 7), top + 3 + BAR + 1, 7, 7);
          }
        }
        ctx.globalAlpha = 1;
        if (on) {
          ctx.strokeStyle = colour('--text');
          ctx.strokeRect(x0 + 0.5, top + 3.5, Math.max(1, x1 - x0 - 1), ROW - 8);
        }
      }
      // The volume over time, where it was drawn or where music goes down.
      if (k.volume.length) {
        ctx.strokeStyle = colour('--text');
        ctx.beginPath();
        for (let x = 0; x <= width; x += 4) {
          const y = top + 3 + BAR + (clamp(-curveAt(k.volume, frameOf(x)), 0, 40) / 40) * (ROW - 12 - BAR);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    });
    // Words under the sound, once there is room for them.
    if (zoom > 45 && heard.current.length) {
      ctx.fillStyle = colour('--text');
      const f0 = frameOf(0) - RATE;
      const f1 = frameOf(width);
      const last = new Map<string, number>();
      for (const w of heard.current) {
        if (w.to < f0) continue;
        if (w.from > f1) break;
        const row = t.tracks.findIndex((k) => k.id === w.track);
        const x = xOf(w.from);
        if (x < (last.get(w.track) ?? -1e9)) continue;
        ctx.fillText(w.text, x, RULER + row * ROW + ROW - 11);
        last.set(w.track, x + ctx.measureText(w.text).width + 4);
      }
    }
    // Markers.
    for (const m of t.markers) {
      const x = Math.round(xOf(m.at)) + 0.5;
      if (x < -200 || x > width) continue;
      ctx.strokeStyle = m.kind === 'chapter' ? colour('--brass') : colour('--bad');
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.moveTo(x, 18);
      ctx.lineTo(x, height);
      ctx.stroke();
      const w = Math.min(170, ctx.measureText(m.title).width + 12);
      ctx.fillRect(x, 19, w, 18);
      ctx.fillStyle = colour('--panel');
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, 19, w - 4, 18);
      ctx.clip();
      ctx.fillText(m.title, x + 5, 28.5);
      ctx.restore();
    }
    if (range) {
      const x0 = xOf(range.from);
      const x1 = xOf(range.to);
      ctx.fillStyle = colour('--brass');
      ctx.globalAlpha = 0.24;
      ctx.fillRect(x0, 0, x1 - x0, height);
      ctx.globalAlpha = 1;
      ctx.fillRect(x0, 0, 1.5, height);
      ctx.fillRect(x1 - 1.5, 0, 1.5, height);
    }
    // The whole length, small, with the part being shown.
    const small = map.current;
    const m = small?.getContext('2d');
    if (small && m) {
      const h = 30;
      if (small.width !== Math.round(width * ratio)) small.width = Math.round(width * ratio);
      if (small.height !== Math.round(h * ratio)) small.height = Math.round(h * ratio);
      m.setTransform(ratio, 0, 0, ratio, 0, 0);
      m.fillStyle = colour('--panel-2');
      m.fillRect(0, 0, width, h);
      const k = width / total;
      t.tracks.forEach((tr, row) => {
        m.fillStyle = colour(hueOf(row));
        for (const c of tr.clips) {
          const p = s.peaksOf(c.sound);
          const g = fromDb(c.gain);
          const x0 = Math.floor((c.at / RATE) * k);
          const x1 = Math.ceil((clipEnd(c) / RATE) * k);
          for (let x = x0; x < x1; x++) {
            const f = c.from + ((x - x0) / k) * RATE;
            const v = p ? Math.min(1, Math.max(0.04, peakRange(p, Math.floor(f), Math.ceil(f + RATE / k)).max * g)) : 0.2;
            m.fillRect(x, h / 2 - v * (h / 2 - 2), 1, v * (h - 4));
          }
        }
      });
      m.strokeStyle = colour('--text');
      m.lineWidth = 1.5;
      m.strokeRect(Math.max(0.75, left * k), 0.75, Math.max(6, Math.min(width - 1.5, (width / zoom) * k)), h - 1.5);
    }
  };

  /** The line that moves, and a take while it is being recorded. */
  const drawOver = () => {
    const canvas = over.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const css = getComputedStyle(canvas);
    let at = s.position;
    const r = s.recording;
    if (r) {
      const gone = Math.max(0, Math.round((audio().currentTime - r.cut) * RATE));
      if (gone > 0 && !s.player.playing) at = r.at + gone;
      ctx.fillStyle = css.getPropertyValue('--bad').trim();
      for (const take of r.takes) {
        const row = t.tracks.findIndex((k) => k.id === take.track);
        const top = RULER + row * ROW;
        const x0 = xOf(r.at);
        ctx.globalAlpha = 0.18;
        ctx.fillRect(x0, top + 3, (gone / RATE) * view.current.zoom, ROW - 7);
        ctx.globalAlpha = 1;
        const { min, max } = take.writer.peaks;
        const skip = Math.max(0, take.writer.started < 0 ? 0 : (r.cut - take.writer.started) * RATE) / 256;
        const per = RATE / view.current.zoom / 256;
        const mid = top + ROW / 2;
        for (let x = Math.max(0, Math.floor(x0)); x < width; x++) {
          const i = Math.floor(skip + (x - x0) * per);
          if (i >= min.length) break;
          if (i < 0) continue;
          let lo = 0;
          let hi = 0;
          for (let j = i; j < Math.min(min.length, i + Math.max(1, per)); j++) {
            if (min[j] < lo) lo = min[j];
            if (max[j] > hi) hi = max[j];
          }
          ctx.fillRect(x, mid - (hi / 127) * (ROW / 2 - 6), 1, Math.max(1, ((hi - lo) / 127) * (ROW / 2 - 6)));
        }
      }
    }
    const x = xOf(at);
    if ((s.player.playing || r) && follow.current && (x > width * 0.92 || x < 0)) {
      const left = Math.max(0, at / RATE - (width * 0.12) / view.current.zoom);
      // Only a real move draws again; this also runs while drawing.
      if (Math.abs(left - view.current.left) * view.current.zoom > 2) setLook({ zoom: view.current.zoom, left });
    }
    ctx.fillStyle = css.getPropertyValue(r ? '--bad' : '--text').trim();
    ctx.fillRect(Math.round(x) - 0.5, 0, 1.5, height);
    ctx.beginPath();
    ctx.moveTo(x - 6, 0);
    ctx.lineTo(x + 6, 0);
    ctx.lineTo(x, 9);
    ctx.fill();
    canvas.setAttribute('aria-valuenow', String(Math.round(at / RATE)));
    canvas.setAttribute('aria-valuetext', clock(at));
  };

  useLayoutEffect(() => {
    draw();
    drawOver();
  });
  // Another theme has other colours.
  useEffect(() => {
    const watch = new MutationObserver(() => draw());
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
    return () => watch.disconnect();
  });
  const live = s.player.playing || !!s.recording;
  useEffect(() => {
    if (!live) return;
    follow.current = true;
    let id = 0;
    let last = 0;
    const tick = (now: number) => {
      // While recording, drawing less leaves the computer to the sound.
      if (!s.recording || now - last > 50) {
        last = now;
        drawOver();
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  });
  // Close up, the real samples are drawn.
  useEffect(() => {
    if (RATE / look.zoom >= 200) {
      fine.current.clear();
      return;
    }
    let gone = false;
    const f0 = frameOf(0);
    const f1 = frameOf(width);
    void (async () => {
      for (const k of t.tracks)
        for (const c of k.clips) {
          if (clipEnd(c) < f0 || c.at > f1) continue;
          const from = Math.max(0, c.from + Math.max(0, f0 - c.at) - 4000);
          const count = Math.min(RATE * 12, f1 - f0 + 8000);
          const [data] = await s.store.read(c.sound, from, count).catch(() => [new Float32Array(0)]);
          if (gone) return;
          fine.current.set(c.id, { from, data });
        }
      draw();
    })();
    return () => {
      gone = true;
    };
  }, [look.zoom, look.left, t]);

  /* ---------------------------------------------------------------- the mouse -- */

  const hit = (x: number, y: number): Hit => {
    if (y < RULER) {
      const near = [...t.markers].reverse().find((m) => {
        const mx = xOf(m.at);
        return y >= 18 && x >= mx - 3 && x <= mx + 90;
      });
      return near ? { kind: 'marker', id: near.id } : { kind: 'ruler' };
    }
    const row = Math.floor((y - RULER) / ROW);
    const track = t.tracks[row];
    if (!track) return { kind: 'ruler' };
    const inRow = y - RULER - row * ROW - 3;
    for (const c of [...track.clips].reverse()) {
      const x0 = xOf(c.at);
      const x1 = xOf(clipEnd(c));
      if (x < x0 - 4 || x > x1 + 4) continue;
      const on = s.selection.clips.has(c.id);
      if (on && inRow > BAR && inRow < BAR + 10) {
        const i = x0 + (c.fadeIn * view.current.zoom) / RATE;
        const o = x1 - (c.fadeOut * view.current.zoom) / RATE;
        if (Math.abs(x - i - 3) < 7) return { kind: 'fadeIn', clip: c, track: row };
        if (Math.abs(x - o + 3) < 7) return { kind: 'fadeOut', clip: c, track: row };
      }
      if (x1 - x0 > 20) {
        if (Math.abs(x - x0) < 5) return { kind: 'start', clip: c, track: row };
        if (Math.abs(x - x1) < 5) return { kind: 'end', clip: c, track: row };
      }
      if (x < x0 || x > x1) continue;
      return { kind: inRow < BAR ? 'bar' : 'clip', clip: c, track: row };
    }
    return { kind: 'empty', track: row };
  };
  /** Pulls a time to the edges near it, unless Alt is held. */
  const snap = (frame: number, skip: ReadonlySet<string>, off: boolean): number => {
    if (off) return frame;
    const reach = (7 / view.current.zoom) * RATE;
    let best = frame;
    let gap = reach;
    const spots = [0, s.playhead, ...t.markers.map((m) => m.at), ...t.tracks.flatMap((k) => k.clips.filter((c) => !skip.has(c.id)).flatMap((c) => [c.at, clipEnd(c)]))];
    for (const v of spots)
      if (Math.abs(v - frame) < gap) {
        gap = Math.abs(v - frame);
        best = v;
      }
    return best;
  };

  const down = (e: PointerEvent) => {
    if (e.button !== 0 || s.recording) return;
    const canvas = over.current;
    if (!canvas) return;
    canvas.focus({ preventScroll: true });
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const h = hit(x, e.clientY - r.top);
    const at = frameOf(x);
    follow.current = false;
    const NONE = new Set<string>();
    if (h.kind === 'ruler') {
      s.seek(at);
      startDrag(e, canvas, (px) => s.seek(frameOf(px)));
      return;
    }
    if (h.kind === 'marker') {
      const m = t.markers.find((q) => q.id === h.id);
      if (!m) return;
      const start = m.at;
      s.seek(start);
      const drag = `marker${newId()}`;
      startDrag(
        e,
        canvas,
        (px, _py, ev) => {
          if (Math.abs(px - x) < 4) return;
          const to = snap(Math.max(0, start + frameOf(px) - at), NONE, ev.altKey);
          s.edit((q) => ({ ...q, markers: q.markers.map((n) => (n.id === h.id ? { ...n, at: to } : n)).sort((a, b) => a.at - b.at) }), drag);
        },
        () => s.settle(),
      );
      return;
    }
    if (h.kind === 'bar') {
      const ids = s.selection.clips.has(h.clip.id) ? s.selection.clips : e.shiftKey ? new Set([...s.selection.clips, h.clip.id]) : new Set([h.clip.id]);
      s.select({ clips: ids, range: null });
      const origin = t;
      const drag = `move${newId()}`;
      const start = h.clip.at;
      startDrag(
        e,
        canvas,
        (px, py, ev) => {
          if (Math.abs(px - x) < 4 && Math.floor((py - RULER) / ROW) === h.track) return;
          const want = start + Math.round(((px - x) / view.current.zoom) * RATE);
          const a = snap(want, ids, ev.altKey);
          const b = snap(want + h.clip.length, ids, ev.altKey) - h.clip.length;
          const to = Math.abs(a - want) <= Math.abs(b - want) && a !== want ? a : b !== want ? b : want;
          const row = clamp(Math.floor((py - RULER) / ROW), 0, t.tracks.length - 1);
          s.edit(() => moveClips(origin, ids, Math.max(0, to) - start, ids.size === 1 && row !== h.track ? t.tracks[row].id : undefined), drag);
        },
        () => s.settle(),
      );
      return;
    }
    if (h.kind === 'start' || h.kind === 'end') {
      s.select({ clips: new Set([h.clip.id]), range: null });
      const drag = `trim${newId()}`;
      const origin = t;
      const edge = h.kind;
      const size = s.project.sounds[h.clip.sound]?.frames ?? h.clip.from + h.clip.length;
      startDrag(
        e,
        canvas,
        (px, _py, ev) => s.edit(() => trimClip(origin, h.clip.id, edge, snap(frameOf(px), new Set([h.clip.id]), ev.altKey), size), drag),
        () => s.settle(),
      );
      return;
    }
    if (h.kind === 'fadeIn' || h.kind === 'fadeOut') {
      const drag = `fade${newId()}`;
      const { clip: c, kind } = h;
      startDrag(
        e,
        canvas,
        (px) => s.edit((q) => updateClip(q, c.id, kind === 'fadeIn' ? { fadeIn: clamp(frameOf(px) - c.at, 0, c.length) } : { fadeOut: clamp(clipEnd(c) - frameOf(px), 0, c.length) }), drag),
        () => s.settle(),
      );
      return;
    }
    // Inside the sound or beside it: a click sets the playhead, a drag marks a stretch.
    const old = s.selection.range;
    const anchor = e.shiftKey ? (old ? (Math.abs(at - old.from) < Math.abs(at - old.to) ? old.to : old.from) : s.playhead) : at;
    if (e.shiftKey) s.select({ range: { from: Math.min(anchor, at), to: Math.max(anchor, at) }, clips: new Set() });
    let dragged = e.shiftKey;
    startDrag(
      e,
      canvas,
      (px, _py, ev) => {
        if (!dragged && Math.abs(px - x) < 4) return;
        dragged = true;
        const to = snap(frameOf(px), NONE, ev.altKey);
        const from = snap(anchor, NONE, ev.altKey);
        s.select({ range: { from: Math.min(from, to), to: Math.max(from, to) }, clips: new Set() });
        if (px < 0) move(view.current.left - 0.3);
        else if (px > width) move(view.current.left + 30 / view.current.zoom);
      },
      () => {
        if (!dragged) {
          s.select({ range: null, clips: h.kind === 'clip' ? new Set([h.clip.id]) : new Set() });
          s.seek(at);
        } else if (s.selection.range) s.playhead = s.selection.range.from;
        s.emit();
      },
    );
  };
  const hover = (e: PointerEvent) => {
    const canvas = over.current;
    if (!canvas || e.buttons) return;
    const r = canvas.getBoundingClientRect();
    const h = hit(e.clientX - r.left, e.clientY - r.top);
    canvas.style.cursor =
      h.kind === 'bar' || h.kind === 'marker' ? 'grab' : h.kind === 'start' || h.kind === 'end' || h.kind === 'fadeIn' || h.kind === 'fadeOut' ? 'ew-resize' : h.kind === 'ruler' ? 'pointer' : 'text';
  };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const x = e.clientX - el.getBoundingClientRect().left;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomBy(Math.exp(-e.deltaY * 0.0022), x);
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        move(view.current.left + (e.deltaX || e.deltaY) / view.current.zoom);
      }
      follow.current = false;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  });

  /* ------------------------------------------------------------- the keyboard -- */

  const keys = (e: KeyboardEvent) => {
    const ctrl = e.ctrlKey || e.metaKey;
    const at = s.position;
    const step = frames(e.shiftKey ? 0.05 : 1);
    const edges = [...new Set([0, ...t.tracks.flatMap((k) => k.clips.flatMap((c) => [c.at, clipEnd(c)])), ...t.markers.map((m) => m.at)])].sort((a, b) => a - b);
    const actions: Record<string, () => void> = {
      ArrowLeft: () => s.seek(at - step),
      ArrowRight: () => s.seek(at + step),
      Home: () => s.seek(0),
      End: () => s.seek(duration(t)),
      '[': () => s.seek([...edges].reverse().find((v) => v < at - 50) ?? 0),
      ']': () => s.seek(edges.find((v) => v > at + 50) ?? at),
      s: () => splitHere(s),
      m: () => addMarker(s),
      i: () => s.select({ range: { from: at, to: Math.max(at + 1, s.selection.range?.to ?? duration(t)) }, clips: new Set() }),
      o: () => s.select({ range: { from: Math.min(at, s.selection.range?.from ?? 0), to: at }, clips: new Set() }),
      '+': () => zoomBy(1.5, xOf(at)),
      '=': () => zoomBy(1.5, xOf(at)),
      '-': () => zoomBy(1 / 1.5, xOf(at)),
      '0': showAll,
      Delete: () => removeSelected(s, !e.shiftKey),
      Backspace: () => removeSelected(s, !e.shiftKey),
      Escape: () => s.select({ range: null, clips: new Set() }),
      Enter: () => {
        // The clip under the playhead, for the panel beside the timeline.
        const c = t.tracks.flatMap((k) => k.clips).find((q) => at >= q.at && at < clipEnd(q) && !s.selection.clips.has(q.id));
        if (c) s.select({ clips: new Set([c.id]), range: null });
      },
    };
    const run = ctrl
      ? (
          { c: () => copyRange(s), x: () => copyRange(s) && removeSelected(s), v: () => pasteAt(s), a: () => s.select({ range: { from: 0, to: duration(t) }, clips: new Set() }) } as Record<
            string,
            () => void
          >
        )[e.key.toLowerCase()]
      : actions[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!run || e.altKey || s.recording) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };

  const mapDrag = (e: PointerEvent) => {
    const el = map.current;
    if (!el) return;
    const go = (x: number) => move((x / width) * total - width / view.current.zoom / 2);
    go(e.clientX - el.getBoundingClientRect().left);
    follow.current = false;
    startDrag(e, el, go);
  };

  return (
    <div class="aps-line" ref={box}>
      <canvas ref={map} class="aps-map" style={{ width: `${width}px`, height: '30px' }} onPointerDown={mapDrag} />
      <div class="aps-canvas" style={{ height: `${height}px` }}>
        <canvas ref={base} style={{ width: `${width}px`, height: `${height}px` }} />
        <canvas
          ref={over}
          class="aps-over"
          style={{ width: `${width}px`, height: `${height}px` }}
          tabIndex={0}
          role="slider"
          aria-label={label ?? 'Timeline. Arrow keys move, S splits, Delete takes out'}
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(s.position / RATE)}
          onPointerDown={down}
          onPointerMove={hover}
          onKeyDown={keys}
          data-testid="aps-timeline"
        />
      </div>
      <div class="aps-zoom">
        <button type="button" class="button button-small button-quiet" onClick={() => zoomBy(1 / 1.7)} aria-label="Show more time">
          −
        </button>
        <button type="button" class="button button-small button-quiet" onClick={showAll}>
          Fit
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => zoomBy(1.7, clamp(xOf(s.position), 0, width))} aria-label="Zoom in">
          +
        </button>
      </div>
    </div>
  );
}

/** The level being heard, or coming in from a microphone. */
export function Meter({ read, label }: { read: () => { peak: number; rms: number; clipped?: boolean }; label: string }) {
  const bar = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const run = useRef(read);
  run.current = read;
  useEffect(() => {
    let id = 0;
    let shown = 0;
    let last = 0;
    const tick = (now: number) => {
      id = requestAnimationFrame(tick);
      if (now - last < 40) return;
      last = now;
      const { peak, rms, clipped } = run.current();
      const place = (v: number) => clamp((20 * Math.log10(Math.max(v, 1e-4)) + 60) / 60, 0, 1);
      shown = Math.max(place(peak), shown - 0.03);
      if (bar.current) bar.current.style.width = `${place(rms) * 100}%`;
      if (top.current) top.current.style.left = `${shown * 100}%`;
      holder.current?.classList.toggle('is-clipped', !!clipped);
      holder.current?.classList.toggle('is-hot', shown > 0.955);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <div class="aps-meter" ref={holder} role="img" aria-label={label}>
      <div class="aps-meter-good" />
      <div class="aps-meter-bar" ref={bar} />
      <div class="aps-meter-top" ref={top} />
    </div>
  );
}
