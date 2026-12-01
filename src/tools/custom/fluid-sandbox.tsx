/** Fluid flow sandbox: Jos Stam's stable fluids on a grid — stir dye, draw obstacles, run a wind tunnel and look at speed or vorticity. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { defineWorkspaceTool } from '../types';
import { Segmented } from './_shared';

const N = 96;
const SIZE = (N + 2) * (N + 2);
const IX = (i: number, j: number): number => i + (N + 2) * j;

export class Fluid {
  u = new Float32Array(SIZE);
  v = new Float32Array(SIZE);
  u0 = new Float32Array(SIZE);
  v0 = new Float32Array(SIZE);
  d = new Float32Array(SIZE);
  d0 = new Float32Array(SIZE);
  solid = new Uint8Array(SIZE);
  inflow = 0;

  private bound(b: number, x: Float32Array): void {
    for (let i = 1; i <= N; i++) {
      x[IX(0, i)] = b === 1 ? -(x[IX(1, i)] as number) : (x[IX(1, i)] as number);
      x[IX(N + 1, i)] = b === 1 ? -(x[IX(N, i)] as number) : (x[IX(N, i)] as number);
      x[IX(i, 0)] = b === 2 ? -(x[IX(i, 1)] as number) : (x[IX(i, 1)] as number);
      x[IX(i, N + 1)] = b === 2 ? -(x[IX(i, N)] as number) : (x[IX(i, N)] as number);
    }
    if (this.inflow) {
      // Wind tunnel: fixed inflow on the left, free outflow on the right.
      for (let j = 1; j <= N; j++) {
        if (b === 1) {
          x[IX(0, j)] = this.inflow;
          x[IX(N + 1, j)] = x[IX(N, j)] as number;
        }
        if (b === 2) x[IX(0, j)] = 0;
      }
    }
    for (let k = 0; k < SIZE; k++) if (this.solid[k] && b > 0) x[k] = 0;
  }

  private linear(b: number, x: Float32Array, x0: Float32Array, a: number, c: number): void {
    for (let it = 0; it < 14; it++) {
      for (let j = 1; j <= N; j++)
        for (let i = 1; i <= N; i++) {
          const k = IX(i, j);
          x[k] = ((x0[k] as number) + a * ((x[k - 1] as number) + (x[k + 1] as number) + (x[k - N - 2] as number) + (x[k + N + 2] as number))) / c;
        }
      this.bound(b, x);
    }
  }

  private advect(b: number, d: Float32Array, d0: Float32Array, u: Float32Array, v: Float32Array, dt: number): void {
    const dt0 = dt * N;
    for (let j = 1; j <= N; j++)
      for (let i = 1; i <= N; i++) {
        const k = IX(i, j);
        if (this.solid[k]) {
          d[k] = 0;
          continue;
        }
        let x = i - dt0 * (u[k] as number);
        let y = j - dt0 * (v[k] as number);
        x = Math.min(N + 0.5, Math.max(0.5, x));
        y = Math.min(N + 0.5, Math.max(0.5, y));
        const i0 = Math.floor(x);
        const j0 = Math.floor(y);
        const s1 = x - i0;
        const t1 = y - j0;
        d[k] = (1 - s1) * ((1 - t1) * (d0[IX(i0, j0)] as number) + t1 * (d0[IX(i0, j0 + 1)] as number)) + s1 * ((1 - t1) * (d0[IX(i0 + 1, j0)] as number) + t1 * (d0[IX(i0 + 1, j0 + 1)] as number));
      }
    this.bound(b, d);
  }

  private project(): void {
    const { u, v } = this;
    const p = this.u0;
    const div = this.v0;
    const h = 1 / N;
    for (let j = 1; j <= N; j++)
      for (let i = 1; i <= N; i++) {
        const k = IX(i, j);
        div[k] = -0.5 * h * ((u[k + 1] as number) - (u[k - 1] as number) + (v[k + N + 2] as number) - (v[k - N - 2] as number));
        p[k] = 0;
      }
    this.bound(0, div);
    this.bound(0, p);
    this.linear(0, p, div, 1, 4);
    for (let j = 1; j <= N; j++)
      for (let i = 1; i <= N; i++) {
        const k = IX(i, j);
        u[k] = (u[k] as number) - (0.5 * ((p[k + 1] as number) - (p[k - 1] as number))) / h;
        v[k] = (v[k] as number) - (0.5 * ((p[k + N + 2] as number) - (p[k - N - 2] as number))) / h;
      }
    this.bound(1, u);
    this.bound(2, v);
  }

  step(dt: number, viscosity: number, diffusion: number): void {
    const swap = (a: 'u' | 'v' | 'd', b: 'u0' | 'v0' | 'd0') => {
      const t = this[a];
      this[a] = this[b];
      this[b] = t;
    };
    // velocity
    swap('u', 'u0');
    swap('v', 'v0');
    const av = dt * viscosity * N * N;
    this.linear(1, this.u, this.u0, av, 1 + 4 * av);
    this.linear(2, this.v, this.v0, av, 1 + 4 * av);
    this.project();
    swap('u', 'u0');
    swap('v', 'v0');
    this.advect(1, this.u, this.u0, this.u0, this.v0, dt);
    this.advect(2, this.v, this.v0, this.u0, this.v0, dt);
    this.project();
    // dye
    swap('d', 'd0');
    const ad = dt * diffusion * N * N;
    this.linear(0, this.d, this.d0, ad, 1 + 4 * ad);
    swap('d', 'd0');
    this.advect(0, this.d, this.d0, this.u, this.v, dt);
    for (let k = 0; k < SIZE; k++) this.d[k] = (this.d[k] as number) * 0.999;
  }

  splat(cx: number, cy: number, du: number, dv: number, dye: number, radius = 4): void {
    for (let j = Math.max(1, Math.floor(cy - radius)); j <= Math.min(N, Math.ceil(cy + radius)); j++)
      for (let i = Math.max(1, Math.floor(cx - radius)); i <= Math.min(N, Math.ceil(cx + radius)); i++) {
        const w = Math.exp(-((i - cx) ** 2 + (j - cy) ** 2) / (radius * radius * 0.5));
        const k = IX(i, j);
        if (this.solid[k]) continue;
        this.u[k] = (this.u[k] as number) + du * w;
        this.v[k] = (this.v[k] as number) + dv * w;
        this.d[k] = Math.min(4, (this.d[k] as number) + dye * w);
      }
  }

  paintSolid(cx: number, cy: number, radius: number, on: boolean): void {
    for (let j = 1; j <= N; j++) for (let i = 1; i <= N; i++) if ((i - cx) ** 2 + (j - cy) ** 2 <= radius * radius) this.solid[IX(i, j)] = on ? 1 : 0;
  }

  curl(i: number, j: number): number {
    return ((this.v[IX(i + 1, j)] as number) - (this.v[IX(i - 1, j)] as number) - (this.u[IX(i, j + 1)] as number) + (this.u[IX(i, j - 1)] as number)) * 0.5 * N;
  }
}

type Preset = 'box' | 'cylinder' | 'plate' | 'slit';
type Show = 'dye' | 'speed' | 'vorticity';
type Brush = 'stir' | 'wall' | 'erase';

function setup(f: Fluid, preset: Preset): void {
  f.u.fill(0);
  f.v.fill(0);
  f.d.fill(0);
  f.solid.fill(0);
  f.inflow = preset === 'box' ? 0 : 0.6;
  if (preset === 'cylinder') f.paintSolid(N * 0.3, N / 2 + 0.5, N * 0.07, true);
  if (preset === 'plate') for (let j = Math.floor(N * 0.35); j <= Math.ceil(N * 0.65); j++) for (let i = Math.floor(N * 0.3); i < Math.floor(N * 0.3) + 3; i++) f.solid[IX(i, j)] = 1;
  if (preset === 'slit') for (let j = 1; j <= N; j++) if (Math.abs(j - N / 2) > N * 0.08) for (let i = Math.floor(N * 0.25); i < Math.floor(N * 0.25) + 3; i++) f.solid[IX(i, j)] = 1;
}

function FluidSandbox() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fluid = useRef(new Fluid());
  const [preset, setPreset] = useState<Preset>('cylinder');
  const [show, setShow] = useState<Show>('dye');
  const [brush, setBrush] = useState<Brush>('stir');
  const [viscosity, setViscosity] = useState(0.00002);
  const [running, setRunning] = useState(true);
  const settings = useRef({ show, brush, viscosity, running });
  settings.current = { show, brush, viscosity, running };
  const pointer = useRef<{ x: number; y: number; down: boolean }>({ x: 0, y: 0, down: false });

  useEffect(() => setup(fluid.current, preset), [preset]);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const image = ctx.createImageData(N, N);
    const off = document.createElement('canvas');
    off.width = N;
    off.height = N;
    const offCtx = off.getContext('2d');
    let raf = 0;
    const draw = () => {
      const f = fluid.current;
      const s = settings.current;
      if (s.running) {
        if (f.inflow) for (let j = 4; j <= N - 4; j += 8) f.splat(1.5, j, 0, 0, 0.9, 1.2);
        f.step(0.1, s.viscosity, 0.00001);
      }
      for (let j = 1; j <= N; j++)
        for (let i = 1; i <= N; i++) {
          const k = IX(i, j);
          const p = ((j - 1) * N + (i - 1)) * 4;
          let r: number;
          let g: number;
          let b: number;
          if (f.solid[k]) {
            r = 110;
            g = 118;
            b = 129;
          } else if (s.show === 'dye') {
            const t = Math.min(1, f.d[k] as number);
            r = 13 + t * 220;
            g = 17 + t * 160;
            b = 23 + t * 60;
          } else if (s.show === 'speed') {
            const t = Math.min(1, Math.hypot(f.u[k] as number, f.v[k] as number) * 1.2);
            r = 13 + t * 240;
            g = 17 + t * 200 * (1 - t * 0.4);
            b = 60 + (1 - t) * 120;
          } else {
            const c = Math.max(-1, Math.min(1, f.curl(i, j) / 30));
            r = c > 0 ? 240 : 240 + c * 200;
            g = 240 - Math.abs(c) * 200;
            b = c < 0 ? 240 : 240 - c * 200;
          }
          image.data[p] = r;
          image.data[p + 1] = g;
          image.data[p + 2] = b;
          image.data[p + 3] = 255;
        }
      offCtx?.putImageData(image, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, 0, 0, el.width, el.height);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const toGrid = (e: PointerEvent): { x: number; y: number } => {
    const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * N + 0.5, y: ((e.clientY - r.top) / r.height) * N + 0.5 };
  };
  const apply = (e: PointerEvent) => {
    const p = toGrid(e);
    const f = fluid.current;
    const s = settings.current;
    if (s.brush === 'stir') f.splat(p.x, p.y, (p.x - pointer.current.x) * 0.5, (p.y - pointer.current.y) * 0.5, 1.5);
    else f.paintSolid(p.x, p.y, 2.2, s.brush === 'wall');
    pointer.current = { ...p, down: true };
  };

  return (
    <section class="ws-main" data-testid="fluid-sandbox">
      <div class="ws-toolbar">
        <Segmented
          value={preset}
          onChange={setPreset}
          label="Scene"
          choices={[
            { value: 'cylinder', label: 'Cylinder' },
            { value: 'plate', label: 'Flat plate' },
            { value: 'slit', label: 'Slit' },
            { value: 'box', label: 'Still tank' },
          ]}
        />
        <Segmented
          value={show}
          onChange={setShow}
          label="Show"
          choices={[
            { value: 'dye', label: 'Dye' },
            { value: 'speed', label: 'Speed' },
            { value: 'vorticity', label: 'Vorticity' },
          ]}
        />
        <Segmented
          value={brush}
          onChange={setBrush}
          label="Brush"
          choices={[
            { value: 'stir', label: 'Stir' },
            { value: 'wall', label: 'Draw wall' },
            { value: 'erase', label: 'Erase wall' },
          ]}
        />
        <label class="ws-toolbar">
          Viscosity
          <input type="range" min={0} max={6} step={0.5} value={Math.log10(viscosity * 1e7)} aria-label="Viscosity" onInput={(e) => setViscosity(10 ** Number(e.currentTarget.value) / 1e7)} />
        </label>
        <button type="button" class="button button-small" data-testid="fs-run" onClick={() => setRunning(!running)}>
          {running ? 'Pause' : 'Run'}
        </button>
        <button type="button" class="button button-small button-quiet" onClick={() => setup(fluid.current, preset)}>
          Reset
        </button>
      </div>
      <canvas
        ref={canvas}
        width={576}
        height={576}
        class="fs-canvas"
        data-testid="fs-canvas"
        aria-label="Fluid simulation; drag to stir or draw walls"
        onPointerDown={(e) => {
          (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
          pointer.current = { ...toGrid(e), down: true };
          apply(e);
        }}
        onPointerMove={(e) => {
          if (pointer.current.down) apply(e);
        }}
        onPointerUp={() => {
          pointer.current.down = false;
        }}
      />
      <p class="ws-muted">
        A {N}×{N} grid of incompressible flow (semi-Lagrangian advection with a pressure projection). It shows the character of flows — wakes, vortex shedding, jets — not design numbers.
      </p>
    </section>
  );
}

export default defineWorkspaceTool(FluidSandbox);
