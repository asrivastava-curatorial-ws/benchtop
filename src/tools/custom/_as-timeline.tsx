/** The time line of the Audio Studio: a ruler, a head and a lane for every track, and the clips on them. */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { peakRange } from '../../lib/audio/peaks';
import { fxInfo } from '../../lib/audio-studio/fx';
import {
  barsOf,
  beatFrames,
  type Clip,
  changeClip,
  changeTrack,
  clipFrom,
  clipTo,
  clock,
  fadeAt,
  faded,
  findClip,
  type Lane,
  type LoopedClip,
  laneAt,
  newId,
  type Point,
  type Project,
  RATE,
  type SoundClip,
  shifted,
  type Track,
  toBeats,
  trimClip,
  unrolled,
} from '../../lib/audio-studio/model';
import { spectrogram } from '../../lib/audio-studio/process';
import type { Desk } from './_as-state';
import { clamp } from './_shared';

export const HEAD = 232;
const RULER = 40;
const NAME = 15;

/** What a lane can move, with the ends of its scale. */
export function laneRange(t: Track, param: string): { min: number; max: number; usual: number; name: string; unit: string } {
  if (param === 'gain') return { min: -48, max: 12, usual: t.gain, name: 'Volume', unit: 'dB' };
  if (param === 'pan') return { min: -1, max: 1, usual: t.pan, name: 'Left to right', unit: '' };
  const [id, key] = [param.slice(0, param.indexOf('.')), param.slice(param.indexOf('.') + 1)];
  const slot = t.fx.find((f) => f.id === id);
  const p = slot && fxInfo(slot.fx)?.params.find((x) => x.id === key);
  if (slot && p?.kind === 'range') return { min: p.min, max: p.max, usual: Number(slot.values[key] ?? p.value), name: `${fxInfo(slot.fx)?.name}: ${p.name}`, unit: p.unit ?? '' };
  return { min: 0, max: 1, usual: 0, name: 'Gone', unit: '' };
}
export const laneChoices = (t: Track): (readonly [string, string])[] => [
  ['', 'Clips'],
  ['gain', 'Volume line'],
  ['pan', 'Left to right line'],
  ...t.fx.flatMap((s) => (fxInfo(s.fx)?.params ?? []).flatMap((p) => (p.kind === 'range' ? [[`${s.id}.${p.id}`, `${fxInfo(s.fx)?.name}: ${p.name}`] as const] : []))),
];

type Hit =
  | { kind: 'name' | 'body' | 'left' | 'right' | 'fadeIn' | 'fadeOut'; clip: Clip; track: Track }
  | { kind: 'point'; lane: Lane; at: number; track: Track }
  | { kind: 'line'; track: Track; param: string }
  | { kind: 'empty'; track: Track }
  | { kind: 'ruler' }
  | { kind: 'mark'; id: string }
  | null;

/** Pictures of the spectrum, made a little at a time. */
class Spectra {
  private readonly made = new Map<string, HTMLCanvasElement>();
  private readonly busy = new Set<string>();
  constructor(
    private readonly desk: Desk,
    private readonly redraw: () => void,
  ) {}
  /** The part of a sound between two frames as a picture, or null while it is made. */
  get(sound: string, from: number, to: number): HTMLCanvasElement | null {
    const key = `${sound}:${from}:${to}`;
    const got = this.made.get(key);
    if (got) return got;
    if (!this.busy.has(key) && this.busy.size < 3) {
      this.busy.add(key);
      void this.make(key, sound, from, to).finally(() => {
        this.busy.delete(key);
        this.redraw();
      });
    }
    return null;
  }
  private async make(key: string, sound: string, from: number, to: number): Promise<void> {
    const [W, H] = [256, 128];
    // An eighth more on both sides, so that one tile goes on where the last one ends.
    const [n, pad] = [to - from, Math.ceil((to - from) / 8)];
    const x = await this.desk.store.read(sound, from - pad, n + pad * 2);
    const mono = x[1] ? x[0].map((v, i) => (v + x[1][i]) / 2) : x[0];
    await new Promise((r) => setTimeout(r));
    const all = Math.round((W * (n + pad * 2)) / n);
    const wide = spectrogram(mono, all, H);
    const first = Math.round((W * pad) / n);
    const s = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) s.set(wide.subarray(y * all + first, y * all + first + W), y * W);
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(W, H);
    for (let i = 0; i < s.length; i++) {
      const v = s[i] / 255;
      // Dark violet over red to yellow, as heat.
      image.data[i * 4] = 255 * Math.min(1, v * 1.9) * (0.15 + 0.85 * v);
      image.data[i * 4 + 1] = 255 * Math.max(0, v * 1.7 - 0.7);
      image.data[i * 4 + 2] = 255 * Math.max(0, Math.sin(v * 3.1) * 0.55);
      image.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    this.made.set(key, c);
    if (this.made.size > 240) this.made.delete(this.made.keys().next().value as string);
  }
}
/** Single samples, for when one looks closely. */
class Close {
  private readonly kept = new Map<string, Float32Array>();
  private readonly busy = new Set<string>();
  constructor(
    private readonly desk: Desk,
    private readonly redraw: () => void,
  ) {}
  get(sound: string, index: number): Float32Array | null {
    const key = `${sound}:${index}`;
    const got = this.kept.get(key);
    if (got) return got;
    if (!this.busy.has(key)) {
      this.busy.add(key);
      void this.desk.store
        .read(sound, index * 16384, 16384)
        .then((x) => {
          this.kept.set(key, x[1] ? x[0].map((v, i) => (v + x[1][i]) / 2) : x[0]);
          if (this.kept.size > 160) this.kept.delete(this.kept.keys().next().value as string);
          this.redraw();
        })
        .finally(() => this.busy.delete(key));
    }
    return null;
  }
}

export function Timeline({ desk, onOpen }: { desk: Desk; onOpen: (clip: Clip) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const heads = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [top, setTop] = useState(0);
  const close = useRef<Close | null>(null);
  const spectra = useRef<Spectra | null>(null);
  const drawRef = useRef<() => void>(() => {});
  const hover = useRef<Hit>(null);
  close.current ??= new Close(desk, () => drawRef.current());
  spectra.current ??= new Spectra(desk, () => drawRef.current());
  const p = desk.project;
  const rows = p.tracks.map((t) => t.height);
  const content = RULER + rows.reduce((a, b) => a + b, 0) + 60;

  useLayoutEffect(() => {
    const b = box.current;
    if (!b) return;
    const seen = new ResizeObserver(() => setWidth(Math.max(100, b.clientWidth - HEAD)));
    seen.observe(b);
    setWidth(Math.max(100, b.clientWidth - HEAD));
    return () => seen.disconnect();
  }, []);
  const height = box.current?.clientHeight ?? 300;

  const yOf = (id: string): number => {
    let y = RULER - top;
    for (const t of p.tracks) {
      if (t.id === id) return y;
      y += t.height;
    }
    return y;
  };
  const trackAt = (y: number): Track | null => {
    let at = RULER - top;
    for (const t of p.tracks) {
      if (y >= at && y < at + t.height) return t;
      at += t.height;
    }
    return null;
  };

  /* ------------------------------------------------------------------- drawing -- */

  const draw = () => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = Math.min(3, devicePixelRatio || 1);
    const [w, h] = [c.clientWidth, c.clientHeight];
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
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
      soft: v('--accent-soft'),
      warn: v('--warn'),
      bad: v('--bad'),
    };
    ctx.fillStyle = col.bg;
    ctx.fillRect(0, 0, w, h);
    const { project } = desk;
    const [first, last] = [desk.frame(0), desk.frame(w)];

    // The grid: bars and beats, or seconds when no beat is wanted.
    const beat = beatFrames(project) * (4 / project.unit);
    const seconds = desk.grid === 'second' || desk.grid === 'off';
    const unit = seconds ? RATE : beat;
    const px = (unit / RATE) * desk.zoom;
    const many = seconds
      ? [0.001, 0.01, 0.1, 1, 5, 10, 30, 60, 300, 600, 1800, 3600]
      : [0.125, 0.25, 0.5, 1, project.beats, project.beats * 2, project.beats * 4, project.beats * 8, project.beats * 16, project.beats * 64];
    const fine = many.find((m) => m * px >= 11) ?? many[many.length - 1];
    const label = many.find((m) => m >= fine && m * px >= 74) ?? many[many.length - 1];
    let y = RULER - top;
    for (const t of project.tracks) {
      if (y + t.height > RULER && y < h) {
        ctx.fillStyle = t.id === desk.track ? col.panel : col.bg;
        ctx.fillRect(0, Math.max(RULER, y), w, t.height);
      }
      y += t.height;
    }
    for (let k = Math.floor(first / unit / fine); k * fine * unit <= last; k++) {
      const x = Math.round(desk.x(k * fine * unit)) + 0.5;
      const bar = seconds ? Math.abs((k * fine) / label - Math.round((k * fine) / label)) < 1e-6 : Math.abs(((k * fine) / project.beats) % 1) < 1e-6;
      ctx.strokeStyle = bar ? col.strong : col.line;
      ctx.globalAlpha = bar ? 0.9 : 0.6;
      ctx.beginPath();
      ctx.moveTo(x, RULER);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, RULER, w, h - RULER);
    ctx.clip();
    y = RULER - top;
    for (const t of project.tracks) {
      if (y + t.height > RULER && y < h) drawTrack(ctx, t, y, w, first, last, col);
      y += t.height;
      ctx.strokeStyle = col.strong;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(y) - 0.5);
      ctx.lineTo(w, Math.round(y) - 0.5);
      ctx.stroke();
    }
    // What is being recorded grows while it runs.
    if (desk.recording) {
      for (const r of desk.recording.takes) {
        const ty = yOf(r.track);
        const t = project.tracks.find((x) => x.id === r.track);
        if (!t) continue;
        const a = desk.x(desk.recording.from);
        const b = desk.x(Math.max(desk.recording.from, desk.at));
        ctx.fillStyle = col.bad;
        ctx.globalAlpha = 0.25;
        ctx.fillRect(a, ty + 2, b - a, t.height - 4);
        ctx.globalAlpha = 1;
        const { min, max } = r.writer.peaks;
        const late = Math.max(0, (desk.at - desk.recording.from) / 256);
        ctx.fillStyle = col.bad;
        const mid = ty + t.height / 2;
        for (let x = Math.max(0, a); x < b; x++) {
          const from = min.length - late + ((x - a) / desk.zoom) * (RATE / 256);
          const to = from + RATE / 256 / desk.zoom;
          let [lo, hi] = [0, 0];
          for (let i = Math.max(0, Math.floor(from)); i < Math.min(min.length, Math.ceil(to)); i++) {
            lo = Math.min(lo, min[i]);
            hi = Math.max(hi, max[i]);
          }
          ctx.fillRect(x, mid - (hi / 127) * (t.height / 2 - 4), 1, Math.max(1, ((hi - lo) / 127) * (t.height / 2 - 4)));
        }
      }
    }
    // The chosen stretch.
    const r = desk.range;
    if (r && r.to > r.from) {
      ctx.fillStyle = col.accent;
      ctx.globalAlpha = 0.22;
      for (const id of r.tracks) {
        const t = project.tracks.find((x) => x.id === id);
        if (t) ctx.fillRect(desk.x(r.from), yOf(id), desk.x(r.to) - desk.x(r.from), t.height - 1);
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    // The ruler.
    ctx.fillStyle = col.panel;
    ctx.fillRect(0, 0, w, RULER);
    if (project.loop.to > project.loop.from) {
      const [a, b] = [desk.x(project.loop.from), desk.x(project.loop.to)];
      ctx.fillStyle = project.loop.on ? col.accent : col.muted;
      ctx.globalAlpha = project.loop.on ? 0.45 : 0.25;
      ctx.fillRect(a, 0, b - a, 12);
      ctx.globalAlpha = 1;
    }
    ctx.font = '11px "JetBrains Mono Variable", "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = col.strong;
    for (let k = Math.floor(first / unit / fine); k * fine * unit <= last; k++) {
      const at = k * fine;
      if (at < 0) continue;
      const x = Math.round(desk.x(at * unit)) + 0.5;
      const big = Math.abs(at / label - Math.round(at / label)) < 1e-6;
      ctx.beginPath();
      ctx.moveTo(x, big ? 24 : 33);
      ctx.lineTo(x, RULER);
      ctx.stroke();
      if (!big) continue;
      ctx.fillStyle = col.muted;
      ctx.fillText(
        seconds
          ? clock(at * RATE, label < 1 ? 3 : 0)
          : barsOf(project, at * unit)
              .replace(/\.00$/, '')
              .replace(label >= project.beats ? /\.1$/ : /^$/, ''),
        x + 4,
        30,
      );
    }
    for (const m of project.marks) {
      const x = desk.x(m.at);
      ctx.fillStyle = col.warn;
      if (m.length) {
        ctx.globalAlpha = 0.25;
        ctx.fillRect(x, 12, desk.x(m.at + m.length) - x, 10);
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.moveTo(x, 12);
      ctx.lineTo(x + 9, 12);
      ctx.lineTo(x + 5, 17);
      ctx.lineTo(x + 9, 22);
      ctx.lineTo(x, 22);
      ctx.fill();
      ctx.fillRect(x, 12, 1, RULER - 12);
      ctx.fillStyle = col.text;
      ctx.font = '11px "Barlow", sans-serif';
      ctx.fillText(m.name, x + 12, 17);
      ctx.font = '11px "JetBrains Mono Variable", "JetBrains Mono", monospace';
    }
    ctx.strokeStyle = col.strong;
    ctx.beginPath();
    ctx.moveTo(0, RULER - 0.5);
    ctx.lineTo(w, RULER - 0.5);
    ctx.stroke();
    // Where it plays.
    const x = Math.round(desk.x(desk.at)) + 0.5;
    ctx.strokeStyle = desk.recording ? col.bad : col.text;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    ctx.moveTo(x - 6, 0);
    ctx.lineTo(x + 6, 0);
    ctx.lineTo(x, 9);
    ctx.fill();
  };

  type Colours = Record<'bg' | 'panel' | 'line' | 'strong' | 'text' | 'muted' | 'accent' | 'soft' | 'warn' | 'bad', string>;
  const drawTrack = (ctx: CanvasRenderingContext2D, t: Track, y: number, w: number, first: number, last: number, col: Colours) => {
    const { project } = desk;
    const fades = new Map(faded(t.clips).map((f) => [f.clip.id, f]));
    const dim = !!desk.lanes[t.id];
    for (const c of t.clips) {
      const [a, b] = [clipFrom(project, c), clipTo(project, c)];
      if (b < first || a > last) continue;
      const [x0, x1] = [desk.x(a), desk.x(b)];
      const [l, r] = [Math.max(-2, x0), Math.min(w + 2, x1)];
      const [cy, ch] = [y + 2, t.height - 5];
      const on = desk.chosen.has(c.id);
      ctx.globalAlpha = c.muted || t.mute ? 0.35 : dim ? 0.55 : 1;
      ctx.fillStyle = t.colour;
      ctx.globalAlpha *= 0.26;
      ctx.fillRect(l, cy, r - l, ch);
      ctx.globalAlpha = c.muted || t.mute ? 0.4 : 1;
      ctx.fillStyle = t.colour;
      ctx.fillRect(l, cy, r - l, NAME);
      ctx.save();
      ctx.beginPath();
      ctx.rect(l, cy, r - l, ch);
      ctx.clip();
      ctx.fillStyle = '#fff';
      ctx.font = '600 11px "Barlow", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgb(0 0 0 / 60%)';
      ctx.shadowBlur = 2;
      ctx.fillText(
        `${c.name}${c.loop ? ' ↻' : ''}${c.kind === 'sound' && c.reverse ? ' ◂' : ''}${c.kind === 'sound' && c.gain ? ` ${c.gain > 0 ? '+' : ''}${c.gain.toFixed(1)} dB` : ''}`,
        Math.max(4, x0 + 5),
        cy + NAME / 2 + 0.5,
      );
      ctx.shadowBlur = 0;
      if (c.kind === 'sound') drawWave(ctx, t, c, x0, l, r, cy + NAME, ch - NAME);
      else {
        const notes = unrolled(c);
        if (notes.length) {
          const [low, high] = notes.reduce(([lo, hi], n) => [Math.min(lo, n.pitch), Math.max(hi, n.pitch)], [127, 0]);
          const span = Math.max(8, high - low + 1);
          const row = (ch - NAME - 6) / span;
          ctx.fillStyle = t.colour;
          for (const n of notes) {
            const nx = desk.x((c.at + n.at) * beatFrames(project));
            const nw = Math.max(2, ((n.length * beatFrames(project)) / RATE) * desk.zoom - 1);
            if (nx > r || nx + nw < l) continue;
            ctx.globalAlpha = 0.45 + 0.55 * n.force;
            ctx.fillRect(nx, cy + NAME + 3 + (high - n.pitch + (span - (high - low + 1)) / 2) * row, nw, Math.max(2, row - 0.5));
          }
          ctx.globalAlpha = 1;
        }
        if (c.loop)
          for (let k = 1; k * c.loop < c.length; k++) {
            ctx.fillStyle = col.text;
            ctx.globalAlpha = 0.35;
            ctx.fillRect(desk.x((c.at + k * c.loop) * beatFrames(project)), cy + NAME, 1, ch);
            ctx.globalAlpha = 1;
          }
      }
      const f = fades.get(c.id);
      if (f && c.kind === 'sound') {
        const span = ch - NAME;
        const shade = (from: number, n: number, out: boolean) => {
          if (n <= 0) return;
          const [fx, fw] = [desk.x(from), (n / RATE) * desk.zoom];
          ctx.beginPath();
          ctx.moveTo(fx, cy + NAME);
          for (let i = 0; i <= 24; i++) ctx.lineTo(fx + (fw * i) / 24, cy + NAME + span * (1 - fadeAt(out ? c.curveOut : c.curveIn, out ? 1 - i / 24 : i / 24)));
          ctx.lineTo(fx + fw, cy + NAME);
          ctx.closePath();
          ctx.fillStyle = col.bg;
          ctx.globalAlpha = 0.6;
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.strokeStyle = col.text;
          ctx.beginPath();
          for (let i = 0; i <= 24; i++) ctx.lineTo(fx + (fw * i) / 24, cy + NAME + span * (1 - fadeAt(out ? c.curveOut : c.curveIn, out ? 1 - i / 24 : i / 24)));
          ctx.stroke();
        };
        shade(c.at, f.fadeIn, false);
        shade(c.at + c.length - f.fadeOut, f.fadeOut, true);
        const h = hover.current;
        if (on || (h && 'clip' in h && h.clip.id === c.id))
          for (const fx of [x0 + (c.fadeIn / RATE) * desk.zoom, x1 - (c.fadeOut / RATE) * desk.zoom]) {
            ctx.fillStyle = '#fff';
            ctx.strokeStyle = '#000';
            ctx.beginPath();
            ctx.arc(fx, cy + NAME, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
      }
      ctx.restore();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = on ? col.text : t.colour;
      ctx.lineWidth = on ? 2 : 1;
      ctx.strokeRect(l + 0.5, cy + 0.5, r - l - 1, ch - 1);
      ctx.lineWidth = 1;
    }
    const param = desk.lanes[t.id];
    if (!param) return;
    const lane = t.lanes.find((x) => x.param === param);
    const range = laneRange(t, param);
    const yy = (value: number) => y + t.height - 8 - ((value - range.min) / (range.max - range.min)) * (t.height - 18);
    ctx.strokeStyle = col.warn;
    ctx.fillStyle = col.warn;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const points = lane?.points ?? [];
    if (!points.length) {
      ctx.setLineDash([5, 4]);
      ctx.moveTo(0, yy(range.usual));
      ctx.lineTo(w, yy(range.usual));
    } else {
      ctx.moveTo(0, yy(laneAt(points, first)));
      for (const q of points) if (q.at > first && q.at < last) ctx.lineTo(desk.x(q.at), yy(q.value));
      ctx.lineTo(w, yy(laneAt(points, last)));
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    for (const q of points) {
      const x = desk.x(q.at);
      if (x < -6 || x > w + 6) continue;
      ctx.beginPath();
      ctx.arc(x, yy(q.value), 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#000';
      ctx.stroke();
    }
    ctx.font = '11px "Barlow", sans-serif';
    ctx.fillStyle = col.text;
    ctx.fillText(range.name, 6, y + t.height - 9);
  };

  const drawWave = (ctx: CanvasRenderingContext2D, t: Track, c: SoundClip, x0: number, l: number, r: number, y: number, h: number) => {
    const per = RATE / desk.zoom;
    const mid = y + h / 2;
    const g = 10 ** (c.gain / 20);
    const half = h / 2 - 2;
    const shift = (c as LoopedClip).shift ?? 0;
    /** The sound's frame under a pixel. */
    const at = (x: number): number => {
      const rel = (x - x0) * per;
      const k = c.loop ? (((rel + shift) % c.loop) + c.loop) % c.loop : rel;
      return c.reverse ? c.from + (c.loop || c.length) - k : c.from + k;
    };
    if (t.view === 'spectrum' && !c.loop && !c.reverse) {
      // Tiles of a size that suits the zoom, so that moving about makes nothing new.
      const tile = Math.max(8192, 2 ** Math.round(Math.log2(per * 256)));
      const all = desk.sounds[c.sound]?.frames ?? 0;
      for (let k = Math.floor(Math.max(c.from, at(l)) / tile); k * tile < Math.min(all, c.from + c.length, at(r)); k++) {
        const pic = spectra.current?.get(c.sound, k * tile, Math.min(all, (k + 1) * tile));
        const px = x0 + (k * tile - c.from) / per;
        const pw = (Math.min(all, (k + 1) * tile) - k * tile) / per;
        if (pic) ctx.drawImage(pic, px, y, pw + 0.5, h);
      }
      return;
    }
    ctx.fillStyle = t.colour;
    ctx.strokeStyle = t.colour;
    ctx.fillRect(l, mid, r - l, 0.6);
    const [from, to] = [Math.floor(l), Math.ceil(r)];
    if (per < 90) {
      // Close enough to see the wave itself.
      ctx.beginPath();
      let begun = false;
      const step = per < 1 ? 1 / Math.ceil(1 / per) : 0.5;
      void step;
      if (per < 1.5) {
        const [f0, f1] = [Math.floor((l - x0) * per), Math.ceil((r - x0) * per)];
        for (let f = Math.max(0, f0); f <= Math.min(c.length - 1, f1); f++) {
          const k = Math.round(at(x0 + f / per));
          const piece = close.current?.get(c.sound, Math.floor(k / 16384));
          if (!piece) continue;
          const yy = mid - Math.max(-1, Math.min(1, (piece[k % 16384] ?? 0) * g)) * half;
          if (begun) ctx.lineTo(x0 + f / per, yy);
          else ctx.moveTo(x0 + f / per, yy);
          begun = true;
          if (per < 0.18) ctx.rect(x0 + f / per - 1.5, yy - 1.5, 3, 3);
        }
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.lineWidth = 1;
        return;
      }
      for (let x = from; x < to; x++) {
        const [a, b] = [at(x), at(x + 1)].sort((p, q) => p - q);
        let [lo, hi] = [2, -2];
        for (let f = Math.max(0, Math.floor(a)); f <= b; f++) {
          const piece = close.current?.get(c.sound, Math.floor(f / 16384));
          const v = piece?.[f % 16384] ?? 0;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        if (hi < lo) continue;
        const [yh, yl] = [mid - Math.min(1, hi * g) * half, mid - Math.max(-1, lo * g) * half];
        ctx.fillRect(x, yh, 1, Math.max(1, yl - yh));
      }
      return;
    }
    const peaks = desk.peaks.get(c.sound);
    if (!peaks) return;
    for (let x = from; x < to; x++) {
      const [a, b] = [at(x), at(x + 1)].sort((p, q) => p - q);
      if (c.loop && b - a > c.loop / 2) continue;
      const v = peakRange(peaks, a, b);
      const [hi, lo] = [Math.min(1, v.max * g), Math.max(-1, v.min * g)];
      ctx.globalAlpha = 0.62;
      ctx.fillRect(x, mid - hi * half, 1, Math.max(1, (hi - lo) * half));
      const m = Math.min(1, 10 ** (v.db / 20) * g) * half;
      ctx.globalAlpha = 1;
      ctx.fillRect(x, mid - m, 1, m * 2);
    }
  };
  drawRef.current = draw;
  useEffect(draw);

  // While it plays the line moves, and the view goes along.
  useEffect(() => {
    if (!desk.player.playing) return;
    let live = true;
    const step = () => {
      if (!live) return;
      if (desk.follow) {
        const x = desk.x(desk.at);
        if (x > width * 0.92 || x < 0) {
          desk.left = Math.max(0, desk.at / RATE - (width * 0.08) / desk.zoom);
          desk.tell();
        }
      }
      draw();
      requestAnimationFrame(step);
    };
    step();
    return () => {
      live = false;
    };
  }, [desk.player.playing, width, p, desk.zoom, desk.left, top]);

  /* ------------------------------------------------------------------- pointer -- */

  const hitAt = (x: number, y: number): Hit => {
    if (y < RULER) {
      const m = desk.project.marks.find((q) => Math.abs(desk.x(q.at) + 5 - x) < 8 && y >= 11 && y < 24);
      return m ? { kind: 'mark', id: m.id } : { kind: 'ruler' };
    }
    const track = trackAt(y);
    if (!track) return null;
    const ty = yOf(track.id);
    const param = desk.lanes[track.id];
    if (param) {
      const lane = track.lanes.find((l) => l.param === param);
      const range = laneRange(track, param);
      if (lane)
        for (let i = 0; i < lane.points.length; i++) {
          const q = lane.points[i];
          const qy = ty + track.height - 8 - ((q.value - range.min) / (range.max - range.min)) * (track.height - 18);
          if (Math.hypot(desk.x(q.at) - x, qy - y) < 9) return { kind: 'point', lane, at: i, track };
        }
      return { kind: 'line', track, param };
    }
    for (const clip of [...track.clips].reverse()) {
      const [a, b] = [desk.x(clipFrom(desk.project, clip)), desk.x(clipTo(desk.project, clip))];
      if (x < a - 4 || x > b + 4) continue;
      const inName = y < ty + 2 + NAME;
      if (clip.kind === 'sound' && Math.abs(y - ty - 2 - NAME) < 8 && b - a > 24) {
        if (Math.abs(x - a - (clip.fadeIn / RATE) * desk.zoom) < 7 && (clip.fadeIn > 0 || x > a + 1)) return { kind: 'fadeIn', clip, track };
        if (Math.abs(x - b + (clip.fadeOut / RATE) * desk.zoom) < 7 && (clip.fadeOut > 0 || x < b - 1)) return { kind: 'fadeOut', clip, track };
      }
      if (Math.abs(x - a) < 6 && b - a > 14) return { kind: 'left', clip, track };
      if (Math.abs(x - b) < 6 && b - a > 14) return { kind: 'right', clip, track };
      if (x >= a && x <= b) return { kind: inName ? 'name' : 'body', clip, track };
    }
    return { kind: 'empty', track };
  };
  const place = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.current?.getBoundingClientRect();
    return [e.clientX - (r?.left ?? 0), e.clientY - (r?.top ?? 0)];
  };
  /** Follows a drag: `move` is given pixels, `end` comes once. */
  const drag = (e: PointerEvent, move: (x: number, y: number, m: PointerEvent) => void, end: (moved: boolean) => void) => {
    const el = canvas.current;
    if (!el) return;
    el.setPointerCapture(e.pointerId);
    const [x0, y0] = place(e);
    let moved = false;
    let last: PointerEvent | null = null;
    // At the edge the view goes on by itself.
    const roll = setInterval(() => {
      if (!last || !moved) return;
      const [x] = place(last);
      const by = x > width - 20 ? 1 : x < 20 && desk.left > 0 ? -1 : 0;
      if (!by) return;
      desk.left = Math.max(0, desk.left + (by * 14) / desk.zoom);
      move(x, place(last)[1], last);
      desk.tell();
    }, 40);
    const go = (m: PointerEvent) => {
      last = m;
      const [x, y] = place(m);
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
    const [x, y] = place(e);
    const hit = hitAt(x, y);
    const start = desk.project;
    const key = `drag ${Date.now()}`;
    const live = (name: string, next: Project) => desk.edit(name, () => next, key);
    if (!hit) {
      desk.range = null;
      desk.chosen = new Set();
      desk.tell();
      return;
    }
    if (hit.kind === 'mark') {
      drag(
        e,
        (nx) => live('Move mark', { ...start, marks: start.marks.map((m) => (m.id === hit.id ? { ...m, at: desk.snapped(desk.frame(nx)) } : m)).sort((a, b) => a.at - b.at) }),
        (moved) => !moved && desk.goTo(start.marks.find((m) => m.id === hit.id)?.at ?? 0),
      );
      return;
    }
    if (hit.kind === 'ruler') {
      const from = desk.snapped(desk.frame(x));
      if (y < 13 || e.shiftKey) {
        const { loop } = start;
        const inside = loop.to > loop.from && desk.frame(x) > loop.from && desk.frame(x) < loop.to && y < 13;
        const grab = inside && Math.abs(desk.x(loop.to) - x) < 7 ? 'to' : inside && Math.abs(desk.x(loop.from) - x) < 7 ? 'from' : inside ? 'all' : 'new';
        drag(
          e,
          (nx) => {
            const now = desk.snapped(desk.frame(nx));
            const by = now - desk.frame(x);
            const next =
              grab === 'new'
                ? { from: Math.min(from, now), to: Math.max(from, now) }
                : grab === 'to'
                  ? { from: loop.from, to: Math.max(loop.from + 512, now) }
                  : grab === 'from'
                    ? { from: Math.min(loop.to - 512, now), to: loop.to }
                    : { from: Math.max(0, loop.from + by), to: Math.max(0, loop.from + by) + loop.to - loop.from };
            live('Loop', { ...start, loop: { ...next, on: true } });
          },
          (moved) => !moved && inside && desk.edit('Loop', (q) => ({ ...q, loop: { ...q.loop, on: !q.loop.on } })),
        );
        return;
      }
      desk.goTo(from);
      drag(
        e,
        (nx) => {
          const now = desk.snapped(desk.frame(nx));
          desk.range = { from: Math.min(from, now), to: Math.max(from, now), tracks: start.tracks.map((t) => t.id) };
          desk.tell();
        },
        (moved) => {
          if (!moved) desk.range = null;
          desk.tell();
        },
      );
      return;
    }
    desk.track = hit.track.id;
    if (hit.kind === 'point') {
      const range = laneRange(hit.track, hit.lane.param);
      const ty = yOf(hit.track.id);
      const put = (points: Point[]) =>
        live(
          'Line',
          changeTrack(start, hit.track.id, (t) => ({ ...t, lanes: t.lanes.map((l) => (l.id === hit.lane.id ? { ...l, points } : l)) })),
        );
      if (e.altKey) {
        put(hit.lane.points.filter((_, i) => i !== hit.at));
        return;
      }
      drag(
        e,
        (nx, ny, m) => {
          const [lo, hi] = [hit.lane.points[hit.at - 1]?.at ?? 0, hit.lane.points[hit.at + 1]?.at ?? Infinity];
          const value = clamp(range.min + ((ty + hit.track.height - 8 - ny) / (hit.track.height - 18)) * (range.max - range.min), range.min, range.max);
          put(hit.lane.points.map((q, i) => (i === hit.at ? { at: clamp(m.shiftKey ? q.at : desk.snapped(desk.frame(nx)), lo, hi), value: Number(value.toFixed(2)) } : q)));
        },
        () => {},
      );
      desk.tell();
      return;
    }
    if (hit.kind === 'line') {
      const range = laneRange(hit.track, hit.param);
      const ty = yOf(hit.track.id);
      const at = desk.snapped(desk.frame(x));
      const value = Number(clamp(range.min + ((ty + hit.track.height - 8 - y) / (hit.track.height - 18)) * (range.max - range.min), range.min, range.max).toFixed(2));
      const old = hit.track.lanes.find((l) => l.param === hit.param);
      const lane: Lane = old ?? { id: newId(), param: hit.param, on: true, points: [] };
      const points = [...lane.points.filter((q) => q.at !== at), { at, value }].sort((a, b) => a.at - b.at);
      const made = { ...lane, points };
      desk.edit('Line', (q) => changeTrack(q, hit.track.id, (t) => ({ ...t, lanes: old ? t.lanes.map((l) => (l.id === old.id ? made : l)) : [...t.lanes, made] })));
      return;
    }
    if (hit.kind === 'body' || hit.kind === 'empty') {
      const from = desk.snapped(desk.frame(x));
      if (hit.kind === 'body') desk.chosen = e.shiftKey || e.ctrlKey ? new Set([...desk.chosen, hit.clip.id]) : new Set([hit.clip.id]);
      else if (!e.shiftKey) desk.chosen = new Set();
      if (e.shiftKey && desk.range) {
        const r = desk.range;
        const f = desk.snapped(desk.frame(x));
        desk.range = { from: Math.min(r.from, f), to: Math.max(r.to, f), tracks: [...new Set([...r.tracks, hit.track.id])] };
        desk.tell();
        return;
      }
      desk.range = null;
      if (!desk.player.playing) desk.goTo(from);
      const wasPlaying = desk.player.playing;
      desk.tell();
      drag(
        e,
        (nx, ny) => {
          const now = desk.snapped(desk.frame(nx));
          const last2 = trackAt(clamp(ny, RULER, height)) ?? hit.track;
          const [a, b] = [start.tracks.findIndex((t) => t.id === hit.track.id), start.tracks.findIndex((t) => t.id === last2.id)].sort((m, n) => m - n);
          desk.chosen = new Set();
          desk.range = { from: Math.min(from, now), to: Math.max(from, now), tracks: start.tracks.slice(a, b + 1).map((t) => t.id) };
          desk.tell();
        },
        (moved) => {
          if (!moved && wasPlaying) desk.goTo(from);
          else if (moved && desk.range && !desk.player.playing) desk.goTo(desk.range.from);
        },
      );
      return;
    }
    const { clip, track } = hit;
    if (hit.kind === 'left' || hit.kind === 'right') {
      desk.chosen = new Set([clip.id]);
      drag(
        e,
        (nx) =>
          live(
            'Trim',
            trimClip(start, clip.id, hit.kind === 'left' ? 'start' : 'end', desk.snapped(desk.frame(nx), new Set([clip.id])), (s) => desk.sounds[s]?.frames ?? 0),
          ),
        () => {},
      );
      desk.tell();
      return;
    }
    if ((hit.kind === 'fadeIn' || hit.kind === 'fadeOut') && clip.kind === 'sound') {
      desk.chosen = new Set([clip.id]);
      drag(
        e,
        (nx) => {
          const f = desk.frame(nx);
          const n = hit.kind === 'fadeIn' ? f - clip.at : clip.at + clip.length - f;
          live(
            'Fade',
            changeClip(start, clip.id, (c) => ({ ...c, [hit.kind]: Math.round(clamp(n, 0, clip.length)) }) as Clip),
          );
        },
        () => {},
      );
      desk.tell();
      return;
    }
    // By its name a clip is moved, with all others that are chosen.
    if (e.shiftKey || e.ctrlKey) desk.chosen = desk.chosen.has(clip.id) ? new Set([...desk.chosen].filter((c) => c !== clip.id)) : new Set([...desk.chosen, clip.id]);
    else if (!desk.chosen.has(clip.id)) desk.chosen = new Set(clip.group ? start.tracks.flatMap((t) => t.clips.filter((c) => c.group === clip.group).map((c) => c.id)) : [clip.id]);
    desk.range = null;
    desk.tell();
    const ids = desk.chosen;
    let base = start;
    let moving = ids;
    if (e.altKey) {
      // A copy is dragged, the first stays.
      const names = new Map<string, string>();
      base = {
        ...start,
        tracks: start.tracks.map((t) => ({
          ...t,
          clips: t.clips.flatMap((c) => {
            if (!ids.has(c.id)) return [c];
            const id = newId();
            names.set(c.id, id);
            return [c, { ...c, id }];
          }),
        })),
      };
      moving = new Set(names.values());
    }
    const from = clipFrom(start, clip);
    const lowest = Math.min(
      ...[...ids].flatMap((id) => {
        const f = findClip(start, id);
        return f ? [clipFrom(start, f.clip)] : [];
      }),
    );
    const list = start.tracks.filter((t) => t.kind === track.kind);
    drag(
      e,
      (nx, ny, m) => {
        const want = from + desk.frame(nx) - desk.frame(x);
        const end = want + clipTo(start, clip) - from;
        const [a, b] = [desk.snapped(want, moving), desk.snapped(end, moving)];
        let by = (Math.abs(b - end) < Math.abs(a - want) ? b - (clipTo(start, clip) - from) : a) - from;
        if (m.shiftKey) by = 0;
        by = Math.max(-lowest, by);
        const over = trackAt(ny);
        const rowsBy = over?.kind === track.kind ? list.indexOf(over as Track) - list.indexOf(track) : 0;
        const step = over && list.some((t) => t.id === over.id) ? list.findIndex((t) => t.id === over.id) - list.findIndex((t) => t.id === track.id) : rowsBy > 0 ? 0 : 0;
        let next: Project = { ...base, tracks: base.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (moving.has(c.id) ? shifted(base, c, by) : c)) })) };
        if (step) {
          const taken = new Map<string, Clip[]>();
          const fits = next.tracks.every((t) => !t.clips.some((c) => moving.has(c.id)) || (t.kind === track.kind && !!list[list.findIndex((q) => q.id === t.id) + step]));
          if (fits) {
            next = {
              ...next,
              tracks: next.tracks.map((t) => {
                const mine = t.clips.filter((c) => moving.has(c.id));
                if (!mine.length) return t;
                const to = list[list.findIndex((q) => q.id === t.id) + step].id;
                taken.set(to, [...(taken.get(to) ?? []), ...mine]);
                return { ...t, clips: t.clips.filter((c) => !moving.has(c.id)) };
              }),
            };
            next = { ...next, tracks: next.tracks.map((t) => (taken.has(t.id) ? { ...t, clips: [...t.clips, ...(taken.get(t.id) ?? [])] } : t)) };
          }
        }
        live(e.altKey ? 'Copy clip' : 'Move clip', next);
        desk.chosen = moving;
      },
      (moved) => {
        if (!moved && !e.shiftKey && !e.ctrlKey) {
          desk.chosen = new Set([clip.id]);
          desk.tell();
        }
      },
    );
  };
  const move = (e: PointerEvent) => {
    if (e.buttons) return;
    const [x, y] = place(e);
    const h = hitAt(x, y);
    const before = hover.current;
    hover.current = h;
    const c = canvas.current;
    if (c)
      c.style.cursor = !h
        ? 'default'
        : {
            name: 'grab',
            body: 'text',
            empty: 'text',
            left: 'ew-resize',
            right: 'ew-resize',
            fadeIn: 'nwse-resize',
            fadeOut: 'nesw-resize',
            ruler: 'pointer',
            mark: 'grab',
            point: 'move',
            line: 'copy',
          }[h.kind];
    if ((before && 'clip' in before ? before.clip.id : '') !== (h && 'clip' in h ? h.clip.id : '')) draw();
  };
  const zoomBy = (k: number, x = width / 2) => {
    const at = desk.left + x / desk.zoom;
    desk.zoom = clamp(desk.zoom * k, 0.05, RATE * 12);
    desk.left = Math.max(0, at - x / desk.zoom);
    desk.tell();
  };
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const k = e.deltaMode === 1 ? 24 : 1;
      const [x] = place(e);
      if (e.ctrlKey || e.metaKey) zoomBy(Math.exp(-e.deltaY * k * (Math.abs(e.deltaY) < 30 ? 0.01 : 0.003)), x);
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        desk.left = Math.max(0, desk.left + ((e.deltaX || e.deltaY) * k) / desk.zoom);
        desk.tell();
      } else setTop((t) => clamp(t + e.deltaY * k, 0, Math.max(0, content - (box.current?.clientHeight ?? 0))));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [content, width]);
  useEffect(() => {
    const most = Math.max(0, content - (box.current?.clientHeight ?? 0));
    if (top > most) setTop(most);
  }, [content]);

  const said = desk.scope();
  return (
    <div class="as-arrange" ref={box}>
      <div class="as-heads" ref={heads}>
        <div class="as-corner">
          <span data-testid="as-where">{said ? `${clock(said.from)} to ${clock(said.to)}` : clock(desk.at)}</span>
        </div>
        <div class="as-heads-in" style={{ transform: `translateY(${-top}px)` }}>
          {p.tracks.map((t, i) => (
            <TrackHead key={t.id} desk={desk} track={t} index={i} />
          ))}
        </div>
      </div>
      <div
        class="as-lanes"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the time line takes keys (arrows, S, M, Delete) like any editor
        tabIndex={0}
        role="application"
        aria-label={`Time line with ${p.tracks.length} tracks, at ${clock(desk.at)}${said ? `, ${clock(said.from)} to ${clock(said.to)} chosen` : ''}. Arrow keys move along and between tracks, Space plays, S splits, Delete removes.`}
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
            const h = hitAt(...place(e));
            if (h && 'clip' in h) onOpen(h.clip);
            else if (h?.kind === 'empty' && h.track.kind === 'notes') {
              desk.track = h.track.id;
              const made = desk.newNotes(h.track.id);
              if (made) onOpen(made);
            }
          }}
        />
      </div>
    </div>
  );
}

function TrackHead({ desk, track: t, index }: { desk: Desk; track: Track; index: number }) {
  const meter = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!desk.player.playing && !desk.recording) {
      if (meter.current) meter.current.style.setProperty('--level', '0');
      return;
    }
    let live = true;
    let shown = 0;
    const step = () => {
      if (!live) return;
      const rec = desk.recording?.takes.find((x) => x.track === t.id);
      const v = rec ? rec.input.level.peak : Math.max(desk.player.meters[2 + index * 2] ?? 0, desk.player.meters[3 + index * 2] ?? 0);
      const level = Math.max(0, Math.min(1, (20 * Math.log10(Math.max(1e-5, v)) + 60) / 60));
      shown = Math.max(level, shown - 0.02);
      meter.current?.style.setProperty('--level', String(shown));
      requestAnimationFrame(step);
    };
    step();
    return () => {
      live = false;
    };
  }, [desk.player.playing, !!desk.recording, index]);
  const on = desk.track === t.id;
  const choose = () => {
    if (desk.track === t.id) return;
    desk.track = t.id;
    desk.tell();
  };
  const small = t.height < 60;
  return (
    <div role="group" class={`as-head${on ? ' is-on' : ''}`} style={{ height: `${t.height}px`, '--track': t.colour }} aria-label={t.name} onPointerDown={choose} onFocusCapture={choose}>
      <div class="as-head-row">
        <input
          class="as-name"
          aria-label={`Name of track ${index + 1}`}
          value={t.name}
          onChange={(e) => desk.setTrack(t.id, 'Rename track', { name: e.currentTarget.value.trim() || t.name })}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <button type="button" class="as-letter" aria-pressed={t.mute} title="Mute (M)" aria-label={`Mute ${t.name}`} onClick={() => desk.setTrack(t.id, t.mute ? 'Unmute' : 'Mute', { mute: !t.mute })}>
          M
        </button>
        <button
          type="button"
          class="as-letter is-solo"
          aria-pressed={t.solo}
          title="Solo: only this is heard"
          aria-label={`Solo ${t.name}`}
          onClick={() => desk.setTrack(t.id, 'Solo', { solo: !t.solo })}
        >
          S
        </button>
        {t.kind === 'sound' && (
          <button
            type="button"
            class="as-letter is-rec"
            aria-pressed={t.armed}
            title="Ready to record"
            aria-label={`Record on ${t.name}`}
            onClick={() => desk.setTrack(t.id, 'Arm', { armed: !t.armed })}
          >
            R
          </button>
        )}
      </div>
      {!small && (
        <div class="as-head-row">
          <input
            type="range"
            class="as-vol"
            aria-label={`Volume of ${t.name}`}
            aria-valuetext={`${t.gain.toFixed(1)} dB`}
            title={`${t.gain.toFixed(1)} dB; double click for 0`}
            min={0}
            max={1}
            step={0.005}
            value={toPart(t.gain)}
            onInput={(e) => desk.setTrack(t.id, 'Volume', { gain: fromPart(Number(e.currentTarget.value)) }, 'gain')}
            onDblClick={() => desk.setTrack(t.id, 'Volume', { gain: 0 })}
          />
          <span class="as-db">{t.gain <= -100 ? '-∞' : t.gain.toFixed(1)}</span>
          <input
            type="range"
            class="as-pan"
            aria-label={`Left to right of ${t.name}`}
            aria-valuetext={t.pan === 0 ? 'middle' : `${Math.abs(Math.round(t.pan * 100))} % ${t.pan < 0 ? 'left' : 'right'}`}
            title="Left to right; double click for the middle"
            min={-1}
            max={1}
            step={0.02}
            value={t.pan}
            onInput={(e) => desk.setTrack(t.id, 'Left to right', { pan: Number(e.currentTarget.value) }, 'pan')}
            onDblClick={() => desk.setTrack(t.id, 'Left to right', { pan: 0 })}
          />
        </div>
      )}
      {t.height >= 80 && (
        <div class="as-head-row">
          <select
            class="select as-lane"
            aria-label={`What is shown on ${t.name}`}
            value={desk.lanes[t.id] ?? ''}
            onChange={(e) => {
              desk.lanes = { ...desk.lanes, [t.id]: e.currentTarget.value };
              desk.tell();
            }}
          >
            {laneChoices(t).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          {t.kind === 'sound' && (
            <button
              type="button"
              class="as-letter is-wide"
              aria-pressed={t.view === 'spectrum'}
              title="Show which tones there are"
              onClick={() => desk.setTrack(t.id, 'Look', { view: t.view === 'wave' ? 'spectrum' : 'wave' })}
            >
              Tones
            </button>
          )}
        </div>
      )}
      <span class="as-meter" ref={meter} aria-hidden="true" />
      <div
        class="as-grip"
        role="separator"
        aria-orientation="horizontal"
        aria-label={`Height of ${t.name}`}
        aria-valuenow={t.height}
        aria-valuemin={34}
        aria-valuemax={400}
        tabIndex={0}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowDown' ? 10 : e.key === 'ArrowUp' ? -10 : 0;
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          desk.setTrack(t.id, 'Height', { height: clamp(t.height + by, 34, 400) }, 'height');
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          const el = e.currentTarget;
          const from = e.clientY;
          el.setPointerCapture(e.pointerId);
          const go = (m: PointerEvent) => desk.setTrack(t.id, 'Height', { height: clamp(t.height + m.clientY - from, 34, 400) }, 'height');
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
/** A fader that is fine near 0 dB. */
export const toPart = (db: number): number => (db <= -80 ? 0 : db >= 12 ? 1 : ((db + 80) / 92) ** 2.2);
export const fromPart = (p: number): number => (p <= 0.0005 ? -120 : Math.round((p ** (1 / 2.2) * 92 - 80) * 10) / 10);
export { toBeats };
