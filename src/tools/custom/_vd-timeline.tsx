/** The time line of the Video Studio: a ruler, a head for every track, and the clips with their small pictures and waves. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { peakRange } from '../../lib/audio/peaks';
import { RATE } from '../../lib/audio-studio/model';
import { transitionName } from '../../lib/video-studio/fx';
import { moving, type Num } from '../../lib/video-studio/keys';
import { type Clip, COLOURS, type Cut, clock, cutRange, endOf, findClip, lengthOf, type Project, place, type Track, type TrimMode, trim } from '../../lib/video-studio/model';
import { clamp } from './_shared';
import type { Desk } from './_vd-state';

export const HEAD = 176;
const RULER = 34;
const CAPTION = 24;
const NAME = 15;

type Hit =
  | { kind: 'clip' | 'left' | 'right' | 'fadeIn' | 'fadeOut'; clip: Clip; track: Track }
  | { kind: 'cut'; cut: Cut; track: Track; edge?: 'from' | 'to' }
  | { kind: 'empty'; track: Track }
  | { kind: 'caption'; id: string; edge: 'left' | 'right' | 'all' }
  | { kind: 'mark'; id: string }
  | { kind: 'ruler' }
  | null;

export function Timeline({
  desk,
  onOpen,
  onDropMedia,
  onDropFiles,
}: {
  desk: Desk;
  onOpen: (hit: 'clip' | 'cut' | 'caption', id: string) => void;
  onDropMedia: (id: string, frame: number, track: string) => void;
  onDropFiles: (files: readonly File[], frame: number, track: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [top, setTop] = useState(0);
  const hover = useRef<Hit>(null);
  const rough = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const drop = useRef<{ x: number; track: string } | null>(null);
  const drawRef = useRef<() => void>(() => {});
  const p = desk.project;
  const lines = p.captions.lines.length ? CAPTION : 0;
  const content = RULER + lines + p.tracks.reduce((n, t) => n + t.height, 0) + 30;

  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    const seen = new ResizeObserver(() => setWidth(Math.max(100, b.clientWidth - HEAD)));
    seen.observe(b);
    setWidth(Math.max(100, b.clientWidth - HEAD));
    return () => seen.disconnect();
  }, []);

  const yOf = (id: string): number => {
    let y = RULER + lines - top;
    for (const t of p.tracks) {
      if (t.id === id) return y;
      y += t.height;
    }
    return y;
  };
  const trackAt = (y: number): Track | null => {
    let at = RULER + lines - top;
    for (const t of desk.project.tracks) {
      if (y >= at && y < at + t.height) return t;
      at += t.height;
    }
    return null;
  };

  /* ------------------------------------------------------------------- drawing -- */

  const draw = () => {
    const c = canvas.current;
    const g = c?.getContext('2d');
    if (!c || !g) return;
    const dpr = Math.min(3, devicePixelRatio || 1);
    const [w, h] = [c.clientWidth, c.clientHeight];
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(c);
    const v = (name: string) => css.getPropertyValue(name).trim();
    const col = {
      bg: v('--panel-2'),
      panel: v('--panel'),
      line: v('--line'),
      strong: v('--line-strong'),
      text: v('--text'),
      muted: v('--muted'),
      accent: v('--accent'),
      warn: v('--warn'),
      bad: v('--bad'),
    };
    const q = desk.project;
    g.fillStyle = col.bg;
    g.fillRect(0, 0, w, h);
    const px = desk.zoom / desk.fps;
    let y = RULER + lines - top;
    for (const t of q.tracks) {
      if (y + t.height > RULER && y < h) {
        g.fillStyle = t.id === desk.track ? col.panel : col.bg;
        g.fillRect(0, y, w, t.height);
      }
      y += t.height;
    }
    // Behind the end there is nothing.
    const end = desk.x(lengthOf(q));
    g.fillStyle = 'rgb(0 0 0 / 10%)';
    g.fillRect(Math.max(0, end), RULER, w, h);
    g.save();
    g.beginPath();
    g.rect(0, RULER + lines, w, h);
    g.clip();
    y = RULER + lines - top;
    for (const t of q.tracks) {
      if (y + t.height > RULER && y < h) {
        for (const clip of t.clips) {
          const [a, b] = [desk.x(clip.at), desk.x(endOf(clip))];
          if (b > -2 && a < w + 2) drawClip(g, t, clip, a, b, y, w, col);
        }
        for (const cut of t.cuts) {
          const r = cutRange(t, cut);
          if (!r) continue;
          const [a, b] = [desk.x(r.from), desk.x(r.to)];
          if (b < 0 || a > w) continue;
          const on = desk.cut === cut.id;
          g.fillStyle = on ? col.accent : 'rgb(255 255 255 / 55%)';
          g.globalAlpha = 0.75;
          g.fillRect(a, y + 2, b - a, NAME);
          g.globalAlpha = 1;
          g.strokeStyle = on ? col.accent : '#fff';
          g.lineWidth = on ? 2 : 1;
          g.strokeRect(a + 0.5, y + 2.5, b - a - 1, t.height - 5);
          g.beginPath();
          g.moveTo(a, y + t.height - 3);
          g.lineTo(b, y + 2 + NAME);
          g.moveTo(a, y + 2 + NAME);
          g.lineTo(b, y + t.height - 3);
          g.stroke();
          g.lineWidth = 1;
          if (b - a > 60) {
            g.fillStyle = '#111';
            g.font = '10.5px "Barlow", sans-serif';
            g.textBaseline = 'middle';
            g.fillText(transitionName(cut.kind), a + 4, y + 2 + NAME / 2 + 0.5, b - a - 6);
          }
        }
        if (t.locked || t.off) {
          g.fillStyle = col.bg;
          g.globalAlpha = 0.45;
          g.fillRect(0, y, w, t.height);
          g.globalAlpha = 1;
        }
      }
      y += t.height;
      g.strokeStyle = col.strong;
      g.beginPath();
      g.moveTo(0, Math.round(y) - 0.5);
      g.lineTo(w, Math.round(y) - 0.5);
      g.stroke();
    }
    if (desk.range) {
      const [a, b] = [desk.x(desk.range.from), desk.x(desk.range.to)];
      g.fillStyle = col.accent;
      g.globalAlpha = 0.16;
      g.fillRect(a, RULER, b - a, h);
      g.globalAlpha = 1;
    }
    const d = drop.current;
    if (d) {
      const t = q.tracks.find((x) => x.id === d.track);
      g.fillStyle = col.accent;
      g.fillRect(d.x - 1, t ? yOf(t.id) : RULER, 3, t?.height ?? h);
    }
    const r = rough.current;
    if (r) {
      g.strokeStyle = col.accent;
      g.fillStyle = col.accent;
      g.globalAlpha = 0.15;
      g.fillRect(Math.min(r.x0, r.x1), Math.min(r.y0, r.y1), Math.abs(r.x1 - r.x0), Math.abs(r.y1 - r.y0));
      g.globalAlpha = 1;
      g.strokeRect(Math.min(r.x0, r.x1) + 0.5, Math.min(r.y0, r.y1) + 0.5, Math.abs(r.x1 - r.x0), Math.abs(r.y1 - r.y0));
    }
    g.restore();

    // Captions have a row of their own.
    if (lines) {
      g.fillStyle = col.panel;
      g.fillRect(0, RULER, w, CAPTION);
      g.font = '11px "Barlow", sans-serif';
      g.textBaseline = 'middle';
      for (const l of q.captions.lines) {
        const [a, b] = [desk.x(l.at), desk.x(l.to)];
        if (b < 0 || a > w) continue;
        const now = desk.frame >= l.at && desk.frame < l.to;
        g.fillStyle = now ? col.accent : col.strong;
        g.globalAlpha = q.captions.on ? (now ? 0.5 : 0.7) : 0.3;
        g.fillRect(a + 0.5, RULER + 3, Math.max(2, b - a - 1), CAPTION - 6);
        g.globalAlpha = 1;
        if (b - a > 14) {
          g.save();
          g.beginPath();
          g.rect(a, RULER, b - a - 2, CAPTION);
          g.clip();
          g.fillStyle = col.text;
          g.fillText(l.text.replace(/\n/g, ' '), Math.max(a, 0) + 5, RULER + CAPTION / 2 + 0.5);
          g.restore();
        }
      }
      g.strokeStyle = col.strong;
      g.beginPath();
      g.moveTo(0, RULER + CAPTION - 0.5);
      g.lineTo(w, RULER + CAPTION - 0.5);
      g.stroke();
    }

    // The ruler.
    g.fillStyle = col.panel;
    g.fillRect(0, 0, w, RULER);
    const fps = Math.round(desk.fps);
    const steps = [1, 2, 5, 10, fps, fps * 2, fps * 5, fps * 10, fps * 30, fps * 60, fps * 120, fps * 300, fps * 600, fps * 1800, fps * 3600];
    const fine = steps.find((s) => s * px >= 8) ?? steps[steps.length - 1];
    const label = steps.find((s) => s >= fine && s * px >= 78 && s % fine === 0) ?? steps[steps.length - 1];
    if (desk.range) {
      g.fillStyle = col.accent;
      g.globalAlpha = 0.4;
      g.fillRect(desk.x(desk.range.from), 0, desk.x(desk.range.to) - desk.x(desk.range.from), 9);
      g.globalAlpha = 1;
    }
    g.strokeStyle = col.strong;
    g.fillStyle = col.muted;
    g.font = '10.5px "JetBrains Mono Variable", "JetBrains Mono", monospace';
    g.textBaseline = 'middle';
    for (let f = Math.floor(desk.left / fine) * fine; desk.x(f) < w; f += fine) {
      const x = Math.round(desk.x(f)) + 0.5;
      const big = f % label === 0;
      g.beginPath();
      g.moveTo(x, big ? 19 : 27);
      g.lineTo(x, RULER);
      g.stroke();
      if (big) g.fillText(clock(q, f).replace(label >= fps ? /\.00$/ : /^$/, ''), x + 4, 23);
    }
    for (const m of q.marks) {
      const x = desk.x(m.at);
      if (x < -200 || x > w) continue;
      g.fillStyle = col.warn;
      g.beginPath();
      g.moveTo(x - 5, 3);
      g.lineTo(x + 5, 3);
      g.lineTo(x + 5, 10);
      g.lineTo(x, 15);
      g.lineTo(x - 5, 10);
      g.fill();
      g.fillStyle = col.text;
      g.font = '11px "Barlow", sans-serif';
      g.fillText(m.name, x + 8, 9);
      g.font = '10.5px "JetBrains Mono Variable", "JetBrains Mono", monospace';
    }
    g.beginPath();
    g.moveTo(0, RULER - 0.5);
    g.lineTo(w, RULER - 0.5);
    g.stroke();
    // Where one is.
    const x = Math.round(desk.x(desk.player.playing ? (desk.player.at / RATE) * desk.fps : desk.frame)) + 0.5;
    g.strokeStyle = col.bad;
    g.fillStyle = col.bad;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x - 6, 0);
    g.lineTo(x + 6, 0);
    g.lineTo(x + 6, 8);
    g.lineTo(x, 14);
    g.lineTo(x - 6, 8);
    g.fill();
  };

  type Colours = Record<'bg' | 'panel' | 'line' | 'strong' | 'text' | 'muted' | 'accent' | 'warn' | 'bad', string>;
  const drawClip = (g: CanvasRenderingContext2D, t: Track, c: Clip, a: number, b: number, y: number, w: number, col: Colours) => {
    const on = desk.chosen.has(c.id);
    const [l, r] = [Math.max(-2, a), Math.min(w + 2, b)];
    const [cy, ch] = [y + 2, t.height - 5];
    const base = COLOURS[c.kind];
    const m = desk.project.media[c.media];
    g.save();
    g.beginPath();
    g.roundRect(a + 0.5, cy, Math.max(1.5, b - a - 1), ch, Math.min(4, (b - a) / 2));
    g.clip();
    g.globalAlpha = c.off ? 0.4 : 1;
    g.fillStyle = c.kind === 'colour' ? c.colour : base;
    g.fillRect(l, cy, r - l, ch);
    const inner = ch - NAME;
    if ((c.kind === 'film' || c.kind === 'picture') && m && inner > 14) {
      g.fillStyle = '#15181c';
      g.fillRect(l, cy + NAME, r - l, inner);
      const wide = Math.max(12, (inner * m.width) / Math.max(1, m.height));
      // Pictures stand at fixed places of the clip, so that they stay when it moves.
      const from = Math.max(0, Math.floor((l - a) / wide));
      const per = (wide / desk.zoom) * c.speed;
      const every = Math.max(1 / 25, 2 ** Math.round(Math.log2(per)));
      for (let k = from; a + k * wide < r; k++) {
        const s = c.kind === 'picture' || c.still ? c.from : c.reverse ? c.from + ((b - a) / desk.zoom) * c.speed - k * per : c.from + k * per;
        const pic = desk.thumbs.get(c.media, Math.min(Math.max(0, m.seconds - 0.1), s), c.kind === 'picture' ? 1 : every);
        if (pic) g.drawImage(pic, a + k * wide, cy + NAME, wide, inner);
      }
    }
    if (c.kind === 'title' && inner > 12) {
      g.fillStyle = 'rgb(255 255 255 / 85%)';
      g.font = `600 ${Math.min(15, inner * 0.5)}px "Barlow", sans-serif`;
      g.textBaseline = 'middle';
      g.fillText(c.text.replace(/\n/g, ' / '), Math.max(a, 0) + 6, cy + NAME + inner / 2);
    }
    if (c.kind === 'adjust') {
      g.strokeStyle = 'rgb(255 255 255 / 20%)';
      for (let x = Math.floor(l / 12) * 12; x < r + ch; x += 12) {
        g.beginPath();
        g.moveTo(x, cy + NAME);
        g.lineTo(x - inner, cy + ch);
        g.stroke();
      }
    }
    if (m?.audio && !c.mute && !c.still && (c.kind === 'film' || c.kind === 'sound')) {
      const wave = c.kind === 'sound' ? inner - 2 : Math.min(inner * 0.45, 40);
      if (wave > 6) drawWave(g, c, m.sound, a, l, r, cy + ch - wave, wave, c.kind === 'sound');
    }
    g.fillStyle = base;
    g.fillRect(l, cy, r - l, NAME);
    g.fillStyle = '#fff';
    g.font = '600 10.5px "Barlow", sans-serif';
    g.textBaseline = 'middle';
    g.shadowColor = 'rgb(0 0 0 / 55%)';
    g.shadowBlur = 2;
    const signs = `${c.speed !== 1 ? ` ${Math.round(c.speed * 100)} %` : ''}${c.reverse ? ' ◂' : ''}${c.still ? ' ❚❚' : ''}${c.fx.length ? ' fx' : ''}${c.mute && m?.audio ? ' (no sound)' : ''}${c.group ? ' ∞' : ''}`;
    if (b - a > 16) g.fillText(`${c.kind === 'title' ? c.text.split('\n')[0] : c.name}${signs}`, Math.max(a, 0) + 5, cy + NAME / 2 + 0.5);
    g.shadowBlur = 0;
    if (desk.files[c.media]?.missing) {
      g.fillStyle = 'rgb(160 20 20 / 60%)';
      g.fillRect(l, cy + NAME, r - l, inner);
    }
    // Coming and going, louder and quieter.
    const wedge = (frames: number, right: boolean) => {
      if (frames <= 0) return;
      const n = (frames / desk.fps) * desk.zoom;
      g.fillStyle = 'rgb(0 0 0 / 42%)';
      g.beginPath();
      if (right) {
        g.moveTo(b - n, cy + NAME);
        g.lineTo(b, cy + NAME);
        g.lineTo(b, cy + ch);
      } else {
        g.moveTo(a + n, cy + NAME);
        g.lineTo(a, cy + NAME);
        g.lineTo(a, cy + ch);
      }
      g.fill();
    };
    wedge(Math.max(c.fadeIn, c.enter?.length ?? 0), false);
    wedge(Math.max(c.fadeOut, c.leave?.length ?? 0), true);
    const keys = new Set<number>();
    const see = (n: Num | undefined) => {
      if (n !== undefined && moving(n)) for (const k of n) keys.add(k.at);
    };
    if (on) {
      for (const n of Object.values(c.look)) see(n as Num);
      see(c.gain);
      for (const f of c.fx) for (const x of Object.values(f.values)) if (typeof x !== 'string' && typeof x !== 'boolean') see(x);
      if (c.mask) for (const n of [c.mask.x, c.mask.y, c.mask.w, c.mask.h, c.mask.turn, c.mask.feather]) see(n);
      g.fillStyle = '#fff';
      g.strokeStyle = '#000';
      for (const k of keys) {
        const x = desk.x(c.at + k);
        g.beginPath();
        g.moveTo(x, cy + ch - 10);
        g.lineTo(x + 4, cy + ch - 6);
        g.lineTo(x, cy + ch - 2);
        g.lineTo(x - 4, cy + ch - 6);
        g.closePath();
        g.fill();
        g.stroke();
      }
    }
    g.restore();
    g.strokeStyle = on ? col.text : 'rgb(0 0 0 / 45%)';
    g.lineWidth = on ? 2 : 1;
    g.beginPath();
    g.roundRect(a + 0.5, cy + 0.5, Math.max(1.5, b - a - 1), ch - 1, Math.min(4, (b - a) / 2));
    g.stroke();
    g.lineWidth = 1;
    const h = hover.current;
    if (c.kind === 'sound' && (on || (h && 'clip' in h && h.clip.id === c.id)) && b - a > 26)
      for (const x of [a + (c.fadeIn / desk.fps) * desk.zoom, b - (c.fadeOut / desk.fps) * desk.zoom]) {
        g.fillStyle = '#fff';
        g.strokeStyle = '#000';
        g.beginPath();
        g.arc(x, cy + NAME, 4, 0, Math.PI * 2);
        g.fill();
        g.stroke();
      }
  };
  const drawWave = (g: CanvasRenderingContext2D, c: Clip, sound: string, a: number, l: number, r: number, y: number, h: number, alone: boolean) => {
    const peaks = desk.peaks.get(sound);
    if (!peaks) return;
    const per = (RATE / desk.zoom) * c.speed;
    const all = (c.length / desk.fps) * RATE * c.speed;
    const loud = 10 ** ((typeof c.gain === 'number' ? c.gain : 0) / 20);
    g.fillStyle = alone ? 'rgb(255 255 255 / 85%)' : 'rgb(190 240 210 / 80%)';
    if (!alone) {
      g.fillStyle = 'rgb(0 0 0 / 45%)';
      g.fillRect(l, y, r - l, h);
      g.fillStyle = 'rgb(150 235 185 / 95%)';
    }
    const mid = y + h / 2;
    for (let x = Math.floor(l); x < r; x++) {
      const k = (x - a) * per;
      if (k < 0 || k > all) continue;
      const from = c.from * RATE + (c.reverse ? all - k - per : k);
      const v = peakRange(peaks, from, from + per);
      const top2 = Math.min(1, Math.max(v.max, -v.min) * loud) * (h / 2 - 1);
      g.fillRect(x, mid - top2, 1, Math.max(1, top2 * 2));
    }
  };
  drawRef.current = draw;
  useEffect(draw);
  useEffect(() => desk.paint(() => drawRef.current()), [desk]);
  // While it plays the line moves, and the view goes along.
  useEffect(() => {
    if (!desk.player.playing) return;
    let live = true;
    const step = () => {
      if (!live) return;
      const x = desk.x(desk.frame);
      if (x > width * 0.94 || x < 0) {
        desk.left = Math.max(0, desk.frame - (width * 0.06 * desk.fps) / desk.zoom);
        desk.tell();
      }
      drawRef.current();
      requestAnimationFrame(step);
    };
    step();
    return () => {
      live = false;
    };
  }, [desk.player.playing, width]);

  /* ------------------------------------------------------------------- pointer -- */

  const hitAt = (x: number, y: number): Hit => {
    const q = desk.project;
    if (y < RULER) {
      const m = q.marks.find((k) => Math.abs(desk.x(k.at) - x) < 7 && y < 16);
      return m ? { kind: 'mark', id: m.id } : { kind: 'ruler' };
    }
    if (y < RULER + lines) {
      const l = [...q.captions.lines].reverse().find((k) => x >= desk.x(k.at) - 3 && x <= desk.x(k.to) + 3);
      if (!l) return { kind: 'ruler' };
      const [a, b] = [desk.x(l.at), desk.x(l.to)];
      return { kind: 'caption', id: l.id, edge: b - a > 14 && x - a < 5 ? 'left' : b - a > 14 && b - x < 5 ? 'right' : 'all' };
    }
    const track = trackAt(y);
    if (!track) return null;
    const ty = yOf(track.id);
    for (const cut of track.cuts) {
      const r = cutRange(track, cut);
      if (r && x >= desk.x(r.from) && x <= desk.x(r.to) && y < ty + 4 + NAME)
        return { kind: 'cut', cut, track, edge: Math.abs(x - desk.x(r.to)) < 6 ? 'to' : Math.abs(x - desk.x(r.from)) < 6 ? 'from' : undefined };
    }
    for (const clip of track.clips) {
      const [a, b] = [desk.x(clip.at), desk.x(endOf(clip))];
      if (x < a || x > b) continue;
      if (clip.kind === 'sound' && Math.abs(y - ty - 2 - NAME) < 7 && b - a > 26) {
        if (Math.abs(x - a - (clip.fadeIn / desk.fps) * desk.zoom) < 6 && (clip.fadeIn || x > a + 1)) return { kind: 'fadeIn', clip, track };
        if (Math.abs(x - b + (clip.fadeOut / desk.fps) * desk.zoom) < 6 && (clip.fadeOut || x < b - 1)) return { kind: 'fadeOut', clip, track };
      }
      const near = Math.min(7, (b - a) / 4);
      if (x - a < near) return { kind: 'left', clip, track };
      if (b - x < near) return { kind: 'right', clip, track };
      return { kind: 'clip', clip, track };
    }
    return { kind: 'empty', track };
  };
  const spot = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.current?.getBoundingClientRect();
    return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
  };
  const drag = (e: PointerEvent, move: (x: number, y: number, m: PointerEvent) => void, end: (moved: boolean) => void = () => {}) => {
    const el = canvas.current;
    if (!el) return;
    el.setPointerCapture(e.pointerId);
    const [x0, y0] = spot(e);
    let moved = false;
    let last: PointerEvent | null = null;
    // At the edge the view goes on by itself.
    const roll = setInterval(() => {
      if (!last || !moved) return;
      const [x, y] = spot(last);
      const by = x > width - 16 ? 1 : x < 16 && desk.left > 0 ? -1 : 0;
      if (!by) return;
      desk.left = Math.max(0, desk.left + (by * 14 * desk.fps) / desk.zoom);
      move(x, y, last);
      desk.tell();
    }, 40);
    const go = (m: PointerEvent) => {
      last = m;
      const [x, y] = spot(m);
      if (!moved && Math.hypot(x - x0, y - y0) < 3) return;
      moved = true;
      move(x, y, m);
    };
    const up = () => {
      clearInterval(roll);
      el.removeEventListener('pointermove', go);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      end(moved);
    };
    el.addEventListener('pointermove', go);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    canvas.current?.parentElement?.focus({ preventScroll: true });
    const [x, y] = spot(e);
    const hit = hitAt(x, y);
    const start = desk.project;
    const key = `drag ${Date.now()}`;
    const live = (name: string, next: Project) => desk.edit(name, () => next, key);
    const first = desk.frameAt(x);
    if (!hit) {
      desk.chosen = new Set();
      desk.cut = '';
      desk.range = null;
      desk.tell();
      return;
    }
    if (hit.kind === 'mark') {
      drag(
        e,
        (nx) => live('Move mark', { ...start, marks: start.marks.map((m) => (m.id === hit.id ? { ...m, at: desk.snapped(desk.frameAt(nx)) } : m)).sort((a, b) => a.at - b.at) }),
        (moved) => !moved && desk.goTo(start.marks.find((m) => m.id === hit.id)?.at ?? 0),
      );
      return;
    }
    if (hit.kind === 'ruler') {
      if (e.shiftKey) {
        const from = desk.snapped(first);
        drag(e, (nx) => {
          const now = desk.snapped(desk.frameAt(nx));
          desk.range = now === from ? null : { from: Math.min(from, now), to: Math.max(from, now) };
          desk.tell();
        });
        return;
      }
      desk.goTo(desk.snapped(first));
      drag(e, (nx) => desk.goTo(Math.max(0, desk.frameAt(clamp(nx, 0, width)))));
      return;
    }
    if (hit.kind === 'caption') {
      onOpen('caption', hit.id);
      const l = start.captions.lines.find((k) => k.id === hit.id);
      if (!l) return;
      drag(
        e,
        (nx) => {
          const by = desk.frameAt(nx) - first;
          const next =
            hit.edge === 'left'
              ? { ...l, at: clamp(desk.snapped(l.at + by), 0, l.to - 2) }
              : hit.edge === 'right'
                ? { ...l, to: Math.max(l.at + 2, desk.snapped(l.to + by)) }
                : { ...l, at: Math.max(0, l.at + by), to: Math.max(0, l.at + by) + l.to - l.at };
          live('Caption', {
            ...start,
            captions: {
              ...start.captions,
              lines: start.captions.lines
                .map((k) => (k.id === l.id ? { ...next, words: hit.edge === 'all' ? l.words?.map((q) => ({ ...q, at: q.at + next.at - l.at, to: q.to + next.at - l.at })) : l.words } : k))
                .sort((a, b) => a.at - b.at),
            },
          });
        },
        (moved) => !moved && desk.goTo(l.at),
      );
      return;
    }
    desk.track = hit.track.id;
    if (hit.kind === 'cut') {
      desk.cut = hit.cut.id;
      desk.chosen = new Set();
      onOpen('cut', hit.cut.id);
      desk.tell();
      drag(e, (nx) => {
        const r = cutRange(hit.track, hit.cut);
        if (!r) return;
        const f = desk.frameAt(nx);
        const both = hit.cut.left && hit.cut.right;
        const middle = (r.from + r.to) / 2;
        const most = Math.min(...[hit.cut.left, hit.cut.right].flatMap((id) => hit.track.clips.find((c) => c.id === id)?.length ?? []));
        const length = clamp(Math.round(both ? Math.abs(f - middle) * 2 : hit.cut.right ? f - r.from : r.to - f), 2, most);
        live('Length of the transition', { ...start, tracks: start.tracks.map((t) => (t.id === hit.track.id ? { ...t, cuts: t.cuts.map((c) => (c.id === hit.cut.id ? { ...c, length } : c)) } : t)) });
      });
      return;
    }
    desk.cut = '';
    if (hit.kind === 'empty') {
      if (!e.shiftKey && !e.ctrlKey) desk.chosen = new Set();
      const kept = new Set(desk.chosen);
      if (!desk.player.playing) desk.goTo(desk.snapped(first));
      desk.tell();
      drag(
        e,
        (nx, ny) => {
          rough.current = { x0: x, y0: y, x1: nx, y1: ny };
          const [a, b] = [desk.frameAt(Math.min(x, nx)), desk.frameAt(Math.max(x, nx))];
          const [ya, yb] = [Math.min(y, ny), Math.max(y, ny)];
          const ids = desk.project.tracks.flatMap((t) => {
            const ty = yOf(t.id);
            return ty + t.height > ya && ty < yb && !t.locked ? t.clips.filter((c) => c.at < b && endOf(c) > a).map((c) => c.id) : [];
          });
          desk.chosen = desk.whole([...kept, ...ids]);
          desk.tell();
        },
        () => {
          rough.current = null;
          desk.tell();
        },
      );
      return;
    }
    const { clip, track } = hit;
    if (track.locked) {
      desk.goTo(desk.snapped(first));
      return;
    }
    if (desk.tool === 'blade') {
      const at = desk.snapped(first);
      desk.goTo(at);
      desk.chosen = new Set([clip.id]);
      desk.split();
      return;
    }
    if (hit.kind === 'fadeIn' || hit.kind === 'fadeOut') {
      desk.chosen = new Set([clip.id]);
      drag(e, (nx) => {
        const f = desk.frameAt(nx);
        const n = clamp(hit.kind === 'fadeIn' ? f - clip.at : endOf(clip) - f, 0, clip.length);
        desk.set(clip.id, 'Fade', { [hit.kind]: n }, key);
      });
      desk.tell();
      return;
    }
    if (hit.kind === 'left' || hit.kind === 'right' || desk.tool === 'slip' || desk.tool === 'slide') {
      desk.chosen = e.altKey ? new Set([clip.id]) : desk.whole([clip.id]);
      const edge = hit.kind === 'left' ? 'start' : 'end';
      const partners = [...desk.chosen];
      drag(e, (nx, _, m) => {
        const inner = desk.tool === 'slip' || desk.tool === 'slide';
        const mode: TrimMode = inner && hit.kind === 'clip' ? (desk.tool as TrimMode) : m.ctrlKey || m.metaKey ? 'roll' : m.shiftKey !== desk.ripple ? 'ripple' : 'trim';
        const own = edge === 'start' ? clip.at : endOf(clip);
        const by = inner && hit.kind === 'clip' ? desk.frameAt(nx) - first : desk.snapped(own + desk.frameAt(nx) - first, new Set(partners)) - own;
        let next = start;
        for (const id of partners) next = trim(next, id, edge, by, mode);
        live({ slip: 'Slip', slide: 'Slide', roll: 'Roll', ripple: 'Trim and close up', trim: 'Trim' }[mode], next);
      });
      desk.tell();
      return;
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      const mine = desk.whole([clip.id]);
      desk.chosen = desk.chosen.has(clip.id) ? new Set([...desk.chosen].filter((id) => !mine.has(id))) : new Set([...desk.chosen, ...mine]);
    } else if (!desk.chosen.has(clip.id)) desk.chosen = desk.whole([clip.id]);
    else desk.chosen = new Set([...[...desk.chosen].filter((id) => id !== clip.id), clip.id]);
    desk.tell();
    const ids = desk.chosen;
    if (!ids.has(clip.id)) return;
    const list = start.tracks.flatMap((t, row) => (t.locked ? [] : t.clips.filter((c) => ids.has(c.id)).map((c) => ({ row, c }))));
    const lowest = Math.min(...list.map((l) => l.c.at));
    const home = start.tracks.findIndex((t) => t.id === track.id);
    let made: string[] = [];
    drag(
      e,
      (nx, ny, m) => {
        const raw = clip.at + desk.frameAt(nx) - first;
        const [a, b] = [desk.snapped(raw, ids), desk.snapped(raw + clip.length, ids) - clip.length];
        const at = Math.abs(b - raw) < Math.abs(a - raw) || a === Math.round(raw) ? b : a;
        const by = Math.max(-lowest, at - clip.at);
        const over = trackAt(ny);
        const to = over && !over.locked && over.kind === track.kind ? start.tracks.findIndex((t) => t.id === over.id) - home : 0;
        // All of them must find a track of their kind.
        const fits = to !== 0 && list.every((l) => start.tracks[l.row + (l.c.kind === clip.kind || start.tracks[l.row].kind === track.kind ? to : 0)]?.kind === start.tracks[l.row].kind);
        const copies = m.altKey;
        const placed = list.map((l, i) => {
          const row = l.row + (fits && start.tracks[l.row].kind === track.kind ? to : 0);
          const id = copies ? (made[i] ?? `${l.c.id}-${Date.now().toString(36)}`) : l.c.id;
          if (copies) made[i] = id;
          return { track: start.tracks[row].id, clip: { ...l.c, id, at: l.c.at + by } };
        });
        if (!copies) made = [];
        live(copies ? 'Copy clip' : 'Move clip', place(start, placed));
        desk.chosen = new Set(placed.map((l) => l.clip.id));
        if (over && fits) desk.track = over.id;
      },
      (moved) => {
        if (moved || e.shiftKey || e.ctrlKey || e.metaKey) return;
        desk.chosen = desk.whole([clip.id]);
        if (!desk.player.playing) desk.goTo(desk.snapped(first));
        desk.tell();
      },
    );
  };
  const move = (e: PointerEvent) => {
    if (e.buttons) return;
    const h = hitAt(...spot(e));
    const before = hover.current;
    hover.current = h;
    const c = canvas.current;
    if (!c) return;
    const locked = h && 'track' in h && h.track.locked;
    c.style.cursor =
      !h || locked
        ? 'default'
        : h.kind === 'clip'
          ? ({ select: 'grab', blade: 'crosshair', slip: 'ew-resize', slide: 'ew-resize' } as const)[desk.tool]
          : h.kind === 'left' || h.kind === 'right'
            ? desk.tool === 'blade'
              ? 'crosshair'
              : 'col-resize'
            : h.kind === 'cut'
              ? h.edge
                ? 'ew-resize'
                : 'pointer'
              : h.kind === 'caption'
                ? h.edge === 'all'
                  ? 'grab'
                  : 'col-resize'
                : h.kind === 'fadeIn'
                  ? 'nwse-resize'
                  : h.kind === 'fadeOut'
                    ? 'nesw-resize'
                    : 'default';
    if ((before && 'clip' in before ? before.clip.id : '') !== (h && 'clip' in h ? h.clip.id : '')) draw();
  };
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const k = e.deltaMode === 1 ? 24 : 1;
      const [x] = spot(e);
      if (e.ctrlKey || e.metaKey) {
        const at = desk.left + (x / desk.zoom) * desk.fps;
        desk.zoom = clamp(desk.zoom * Math.exp(-e.deltaY * k * (Math.abs(e.deltaY) < 30 ? 0.01 : 0.003)), 0.05, desk.fps * 60);
        desk.left = Math.max(0, at - (x / desk.zoom) * desk.fps);
        desk.tell();
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        desk.left = Math.max(0, desk.left + ((e.deltaX || e.deltaY) * k * desk.fps) / desk.zoom);
        desk.tell();
      } else setTop((t) => clamp(t + e.deltaY * k, 0, Math.max(0, content - (box.current?.clientHeight ?? 0))));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [content, desk]);
  useEffect(() => {
    const most = Math.max(0, content - (box.current?.clientHeight ?? 0));
    if (top > most) setTop(most);
  }, [content]);

  const chosen = desk.current;
  return (
    <div class="vd-arrange" ref={box}>
      <div class="vd-heads">
        <div class="vd-corner">{chosen ? `${clock(p, chosen.length)} long` : `${p.tracks.length} tracks`}</div>
        <div class="vd-heads-in" style={{ transform: `translateY(${-top}px)` }}>
          {lines > 0 && (
            <div class="vd-head is-captions" style={{ height: `${CAPTION}px` }}>
              <span>Captions</span>
              <button
                type="button"
                class="as-letter"
                aria-pressed={!p.captions.on}
                aria-label="Hide captions"
                title="Hide captions"
                onClick={() => desk.edit('Captions on or off', (q) => ({ ...q, captions: { ...q.captions, on: !q.captions.on } }))}
              >
                ⊘
              </button>
            </div>
          )}
          {p.tracks.map((t) => (
            <Head key={t.id} desk={desk} track={t} />
          ))}
        </div>
      </div>
      <div
        class="vd-lanes"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the time line takes keys (arrows, S, Delete, I and O) like any editor
        tabIndex={0}
        role="application"
        aria-label={`Time line with ${p.tracks.reduce((n, t) => n + t.clips.length, 0)} clips on ${p.tracks.length} tracks, at ${clock(p, desk.frame)}.${chosen ? ` ${chosen.name} is chosen.` : ''} Arrow keys move by frames, Tab chooses the next clip, S splits, Delete removes.`}
        onKeyDown={(e) => {
          if (e.key !== 'Tab' || e.ctrlKey) return;
          const all = p.tracks.flatMap((t) => t.clips).sort((a, b) => a.at - b.at);
          const i = chosen ? all.findIndex((c) => c.id === chosen.id) : -1;
          const next = all[i + (e.shiftKey ? -1 : 1)];
          // At the end Tab leaves the time line.
          if (!next) return;
          e.preventDefault();
          desk.chosen = desk.whole([next.id]);
          desk.track = findClip(p, next.id)?.track.id ?? desk.track;
          desk.goTo(next.at);
        }}
      >
        <canvas
          ref={canvas}
          onPointerDown={down}
          onPointerMove={move}
          onPointerLeave={() => {
            hover.current = null;
            draw();
          }}
          onDblClick={(e) => {
            const h = hitAt(...spot(e));
            if (h && 'clip' in h) onOpen('clip', h.clip.id);
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer?.types.some((t) => t === 'text/benchtop-media' || t === 'Files')) return;
            e.preventDefault();
            const [x, y] = spot(e);
            drop.current = { x: desk.x(desk.snapped(desk.frameAt(x))), track: trackAt(y)?.id ?? '' };
            draw();
          }}
          onDragLeave={() => {
            drop.current = null;
            draw();
          }}
          onDrop={(e) => {
            const id = e.dataTransfer?.getData('text/benchtop-media');
            const files = [...(e.dataTransfer?.files ?? [])];
            drop.current = null;
            if (!id && !files.length) return;
            e.preventDefault();
            e.stopPropagation();
            const [x, y] = spot(e);
            const [frame, track] = [desk.snapped(desk.frameAt(x)), trackAt(y)?.id ?? ''];
            if (id) onDropMedia(id, frame, track);
            else onDropFiles(files, frame, track);
          }}
        />
      </div>
    </div>
  );
}

function Head({ desk, track: t }: { desk: Desk; track: Track }) {
  const choose = () => {
    if (desk.track === t.id) return;
    desk.track = t.id;
    desk.tell();
  };
  return (
    <div role="group" class={`vd-head${desk.track === t.id ? ' is-on' : ''}`} style={{ height: `${t.height}px` }} aria-label={t.name} onPointerDown={choose} onFocusCapture={choose}>
      <input
        class="as-name"
        aria-label={`Name of the track ${t.name}`}
        value={t.name}
        onChange={(e) => desk.setTrack(t.id, 'Rename track', { name: e.currentTarget.value.trim() || t.name })}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
      <span class="vd-head-buttons">
        <button
          type="button"
          class="as-letter"
          aria-pressed={t.off}
          title={t.kind === 'picture' ? 'Hide' : 'Mute'}
          aria-label={`${t.kind === 'picture' ? 'Hide' : 'Mute'} ${t.name}`}
          onClick={() => desk.setTrack(t.id, t.kind === 'picture' ? 'Hide track' : 'Mute track', { off: !t.off })}
        >
          {t.kind === 'picture' ? '⊘' : 'M'}
        </button>
        <button type="button" class="as-letter is-solo" aria-pressed={t.solo} title="Only this" aria-label={`Only ${t.name}`} onClick={() => desk.setTrack(t.id, 'Only this track', { solo: !t.solo })}>
          S
        </button>
        <button
          type="button"
          class="as-letter is-lock"
          aria-pressed={t.locked}
          title="Lock: nothing on it changes"
          aria-label={`Lock ${t.name}`}
          onClick={() => desk.setTrack(t.id, 'Lock track', { locked: !t.locked })}
        >
          <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
            <path d={`M3 7h10v7H3z M5 7V5a3 3 0 0 1 6 0${t.locked ? 'v2' : ''}`} fill="none" stroke="currentColor" stroke-width="1.6" />
          </svg>
        </button>
      </span>
      <div
        class="as-grip"
        role="separator"
        aria-orientation="horizontal"
        aria-label={`Height of ${t.name}`}
        aria-valuenow={t.height}
        aria-valuemin={28}
        aria-valuemax={240}
        tabIndex={0}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowDown' ? 8 : e.key === 'ArrowUp' ? -8 : 0;
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          desk.setTrack(t.id, 'Height', { height: clamp(t.height + by, 28, 240) }, 'height');
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          const el = e.currentTarget;
          const from = e.clientY;
          el.setPointerCapture(e.pointerId);
          const go = (m: PointerEvent) => desk.setTrack(t.id, 'Height', { height: clamp(t.height + m.clientY - from, 28, 240) }, 'height');
          const up = () => {
            el.removeEventListener('pointermove', go);
            el.removeEventListener('pointerup', up);
          };
          el.addEventListener('pointermove', go);
          el.addEventListener('pointerup', up);
        }}
      />
    </div>
  );
}
