/** Where frames are made: by the desktop app's engine, or in a plainer way by the browser. */
import type { Layer, Scene } from './scene';

export interface Stage {
  /** Colours, effects and most transitions are only made by the desktop engine. */
  readonly full: boolean;
  frame(scene: Scene, seed: number): Promise<Uint8ClampedArray>;
  still(id: string, width: number, height: number, data: Uint8ClampedArray): Promise<void>;
  table(id: string, size: number, data: Float32Array): Promise<void>;
  forget(ids: readonly string[]): Promise<void>;
  rest(): Promise<void>;
  thumb(id: string, at: number, height: number): Promise<Blob | null>;
}

const MODES: Record<string, GlobalCompositeOperation> = {
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  add: 'lighter',
  difference: 'difference',
  exclusion: 'exclusion',
  'hard-light': 'hard-light',
  'soft-light': 'soft-light',
  'colour-dodge': 'color-dodge',
  'colour-burn': 'color-burn',
};

/** Films and pictures as the browser itself shows them.  Enough to cut, place and title. */
export class BrowserStage implements Stage {
  readonly full = false;
  private readonly stills = new Map<string, HTMLCanvasElement>();
  private readonly films = new Map<string, HTMLVideoElement>();
  private readonly pictures = new Map<string, ImageBitmap>();
  /** `file` gives the file behind an id. */
  constructor(private readonly file: (id: string) => Promise<File | null>) {}

  private async film(id: string, clip: string): Promise<HTMLVideoElement | ImageBitmap | null> {
    const held = this.pictures.get(id) ?? this.films.get(`${id} ${clip}`);
    if (held) return held;
    const f = await this.file(id);
    if (!f) return null;
    if (f.type.startsWith('image/')) {
      const p = await createImageBitmap(f);
      this.pictures.set(id, p);
      return p;
    }
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.src = URL.createObjectURL(f);
    await new Promise<void>((resolve, reject) => {
      v.onloadeddata = () => resolve();
      v.onerror = () => reject(new Error(`${f.name} is not a film this browser can show. The desktop app reads more formats.`));
    });
    this.films.set(`${id} ${clip}`, v);
    return v;
  }
  private async at(id: string, clip: string, seconds: number): Promise<HTMLVideoElement | ImageBitmap | null> {
    const v = await this.film(id, clip);
    if (!(v instanceof HTMLVideoElement)) return v;
    // A little into the frame, so that rounding does not show the one before.
    const to = Math.min(Math.max(0, v.duration - 0.01), seconds + 0.004);
    if (Math.abs(v.currentTime - to) > 0.002)
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          v.removeEventListener('seeked', done);
          resolve();
        };
        const timer = setTimeout(done, 1500);
        v.addEventListener('seeked', done);
        v.currentTime = to;
      });
    return v;
  }
  private async lay(g: CanvasRenderingContext2D, layers: readonly Layer[], W: number, H: number): Promise<void> {
    for (const l of layers) {
      const f = l.from;
      if (f.t === 'below') continue;
      let source: CanvasImageSource | null = null;
      let fill = '';
      if (f.t === 'film') source = await this.at(f.id, f.clip, f.at);
      else if (f.t === 'still') source = this.stills.get(f.id) ?? null;
      else if (f.t === 'colour') fill = `rgb(${f.c[0]} ${f.c[1]} ${f.c[2]} / ${f.c[3] / 255})`;
      else {
        const c = document.createElement('canvas');
        c.width = W;
        c.height = H;
        const own = c.getContext('2d');
        if (!own) continue;
        if (f.t === 'group') await this.lay(own, f.layers, W, H);
        else {
          own.globalAlpha = 1 - f.p;
          await this.lay(own, f.a, W, H);
          const d = document.createElement('canvas');
          d.width = W;
          d.height = H;
          const other = d.getContext('2d');
          if (other) await this.lay(other, f.b, W, H);
          own.globalAlpha = f.p;
          own.globalCompositeOperation = 'lighter';
          own.drawImage(d, 0, 0);
        }
        source = c;
      }
      if (!source && !fill) continue;
      const m = l.m ?? [W, 0, 0, H, 0, 0];
      g.save();
      g.globalAlpha *= l.opacity ?? 1;
      g.globalCompositeOperation = MODES[l.blend ?? ''] ?? 'source-over';
      if (l.mask) {
        g.beginPath();
        if (l.mask.invert) g.rect(0, 0, W, H);
        l.mask.points.forEach(([x, y], i) => {
          if (i) g.lineTo(x, y);
          else g.moveTo(x, y);
        });
        g.closePath();
        g.clip('evenodd');
      }
      g.transform(...m);
      const [a, b, c, d] = l.crop ?? [0, 0, 0, 0];
      g.beginPath();
      g.rect(a, b, Math.max(0, 1 - a - c), Math.max(0, 1 - b - d));
      g.clip();
      if (fill) {
        g.fillStyle = fill;
        g.fillRect(0, 0, 1, 1);
      } else if (source) g.drawImage(source, 0, 0, 1, 1);
      g.restore();
    }
  }
  async frame(scene: Scene): Promise<Uint8ClampedArray> {
    const c = document.createElement('canvas');
    c.width = scene.width;
    c.height = scene.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) throw new Error('This browser cannot draw.');
    const [r, gr, b, a] = scene.back;
    g.fillStyle = `rgb(${r} ${gr} ${b} / ${a / 255})`;
    g.fillRect(0, 0, c.width, c.height);
    await this.lay(g, scene.layers, c.width, c.height);
    return g.getImageData(0, 0, c.width, c.height).data;
  }
  async still(id: string, width: number, height: number, data: Uint8ClampedArray): Promise<void> {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    c.getContext('2d')?.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    this.stills.set(id, c);
  }
  async table(): Promise<void> {}
  async forget(ids: readonly string[]): Promise<void> {
    for (const id of ids) this.stills.delete(id);
  }
  async rest(): Promise<void> {
    for (const v of this.films.values()) {
      URL.revokeObjectURL(v.src);
      v.removeAttribute('src');
    }
    this.films.clear();
  }
  async thumb(id: string, at: number, height: number): Promise<Blob | null> {
    const v = await this.at(id, 'small', at).catch(() => null);
    if (!v) return null;
    const [w, h] = v instanceof HTMLVideoElement ? [v.videoWidth, v.videoHeight] : [v.width, v.height];
    const c = document.createElement('canvas');
    c.height = height;
    c.width = Math.max(1, Math.round((w * height) / h));
    c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
    return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.8));
  }
}
