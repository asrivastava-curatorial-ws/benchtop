/** Everything that can be set for the chosen clip, transition, or the project itself. */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { fxDefaults, RACKS } from '../../lib/audio-studio/fx';
import { saveDocument } from '../../lib/kv-store';
import { MOVES, newEffect, TRANSITIONS, VIDEO_FX, type VideoParam, videoFx } from '../../lib/video-studio/fx';
import { curve, isPlain, LOOKS, readCube, tableOf, withLook, writeCube } from '../../lib/video-studio/grade';
import { EASES, type Ease, moving, put, toggle, type Num as Value, valueAt } from '../../lib/video-studio/keys';
import {
  BLENDS,
  type Clip,
  type Effect,
  fpsOf,
  GRADE,
  type Grade,
  LOOK,
  type Look,
  type Mask,
  newId,
  RATES,
  SIZES,
  STRAIGHT,
  setSpeed,
  TITLE,
  type TitleLook,
  type Wheel,
} from '../../lib/video-studio/model';
import { pickFile, readTextFile, saveFile } from '../../platform';
import { fontFamilies, useFontFile } from '../../platform/fonts';
import { attempt, notify } from '../../ui/toast';
import { clamp } from './_shared';
import { Check, Num, Pick, Slide, shown, Tabs } from './_studio';
import type { Desk } from './_vd-state';
import type { Aim } from './_vd-viewer';

/* ------------------------------------------------------- numbers that may move -- */

interface Field {
  get: (c: Clip) => Value;
  set: (c: Clip, v: Value) => Clip;
}
/** A number with a diamond: pressed, it changes along the clip. `times`: how it is shown. */
export function Key({
  desk,
  clip,
  label,
  field,
  min,
  max,
  step = 1,
  unit = '',
  times = 1,
  curve: bent,
}: {
  desk: Desk;
  clip: Clip;
  label: string;
  field: Field;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  times?: number;
  curve?: boolean;
}) {
  const n = field.get(clip);
  const at = clamp(desk.frame - clip.at, 0, clip.length);
  const here = moving(n) ? n.find((k) => k.at === at) : undefined;
  const before = moving(n) ? [...n].reverse().find((k) => k.at < at) : undefined;
  const after = moving(n) ? n.find((k) => k.at > at) : undefined;
  const change = (v: number) => desk.each(label, (c) => (c.kind === clip.kind || c.id === clip.id ? field.set(c, put(field.get(c), clamp(desk.frame - c.at, 0, c.length), v / times)) : c), label);
  return (
    <div class={`vd-key${moving(n) ? ' is-moving' : ''}`}>
      <span class="vd-key-tools">
        <button
          type="button"
          class="vd-diamond"
          aria-pressed={!!here}
          aria-label={`${label}: ${here ? 'remove the key here' : 'add a key here'}`}
          title={here ? 'Remove the key here' : 'A key here: the value changes along the clip'}
          onClick={() => desk.set(clip.id, `Key: ${label}`, (c) => field.set(c, toggle(field.get(c), at)))}
        >
          ◆
        </button>
        {moving(n) && (
          <>
            <button type="button" class="vd-step" aria-label={`${label}: key before`} disabled={!before} onClick={() => before && desk.goTo(clip.at + before.at)}>
              ‹
            </button>
            <button type="button" class="vd-step" aria-label={`${label}: key after`} disabled={!after} onClick={() => after && desk.goTo(clip.at + after.at)}>
              ›
            </button>
          </>
        )}
      </span>
      <Slide label={label} value={Number((valueAt(n, at) * times).toFixed(3))} min={min} max={max} step={step} unit={unit} curve={bent} onChange={change} />
      {here && after && (
        <Pick
          label={`${label}: the way to the next key`}
          hideLabel
          value={here.ease}
          options={EASES}
          onChange={(ease: Ease) =>
            desk.set(clip.id, 'Way to the next key', (c) => {
              const v = field.get(c);
              return moving(v)
                ? field.set(
                    c,
                    v.map((k) => (k.at === at ? { ...k, ease } : k)),
                  )
                : c;
            })
          }
        />
      )}
    </div>
  );
}
const ofLook = (k: keyof Look): Field => ({ get: (c) => c.look[k], set: (c, v) => ({ ...c, look: { ...c.look, [k]: v } }) });
const ofMask = (k: 'x' | 'y' | 'w' | 'h' | 'turn' | 'feather'): Field => ({ get: (c) => c.mask?.[k] ?? 0, set: (c, v) => (c.mask ? { ...c, mask: { ...c.mask, [k]: v } } : c) });
const ofFx = (id: string, k: string): Field => ({
  get: (c) => {
    const v = c.fx.find((e) => e.id === id)?.values[k];
    return typeof v === 'string' || typeof v === 'boolean' || v === undefined ? 0 : v;
  },
  set: (c, v) => ({ ...c, fx: c.fx.map((e) => (e.id === id ? { ...e, values: { ...e.values, [k]: v } } : e)) }),
});
const GAIN: Field = { get: (c) => c.gain, set: (c, gain) => ({ ...c, gain }) };

export function Colour({ label, value, onChange, alpha }: { label: string; value: string; onChange: (v: string) => void; alpha?: boolean }) {
  const [hex, a] = [value.slice(0, 7), value.length > 7 ? Number.parseInt(value.slice(7, 9), 16) / 255 : 1];
  const two = (n: number) =>
    Math.round(n * 255)
      .toString(16)
      .padStart(2, '0');
  return (
    <span class="is-row vd-colour">
      <label class="is-colour">
        <span>{label}</span>
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(hex) ? hex : '#000000'} onInput={(e) => onChange(alpha ? `${e.currentTarget.value}${two(a)}` : e.currentTarget.value)} />
      </label>
      {alpha && <Num label={`${label}, strength`} hideLabel value={Math.round(a * 100)} min={0} max={100} unit="%" onChange={(v) => onChange(`${hex}${two(v / 100)}`)} width={40} />}
    </span>
  );
}
function Part({ title, children, open = true, tools }: { title: string; children: ComponentChildren; open?: boolean; tools?: ComponentChildren }) {
  const [on, setOn] = useState(open);
  return (
    <section class="vd-part">
      <header>
        <button type="button" aria-expanded={on} onClick={() => setOn(!on)}>
          <span aria-hidden="true">{on ? '▾' : '▸'}</span> {title}
        </button>
        {tools}
      </header>
      {on && <div class="vd-part-body">{children}</div>}
    </section>
  );
}

/* --------------------------------------------------------------------- picture -- */

function PictureTab({ desk, clip: c, aim, onAim, onFollow }: { desk: Desk; clip: Clip; aim: Aim; onAim: (a: Aim) => void; onFollow: () => void }) {
  const set = (name: string, change: Partial<Clip>, key = '') => desk.each(name, (x) => ({ ...x, ...change }), key);
  const placed = c.kind !== 'adjust';
  const media = c.kind === 'film' || c.kind === 'picture';
  const mask = (kind: Mask['kind'] | '') =>
    set('Mask', {
      mask: kind
        ? {
            kind,
            x: 0.5,
            y: 0.5,
            w: 0.5,
            h: 0.6,
            turn: 0,
            points: [
              [0.3, 0.25],
              [0.7, 0.25],
              [0.7, 0.75],
              [0.3, 0.75],
            ],
            feather: 0.02,
            invert: false,
            ...(c.mask ? { feather: c.mask.feather, invert: c.mask.invert } : {}),
          }
        : null,
    });
  return (
    <>
      {placed && (
        <Part
          title="Place"
          tools={
            <button type="button" class="button button-small button-quiet" onClick={() => set('As it was', { look: LOOK, flipX: false, flipY: false })}>
              Reset
            </button>
          }
        >
          {media && (
            <Pick
              label="Size to the frame"
              value={c.fit}
              options={[
                ['fit', 'All of it is seen'],
                ['fill', 'Fills the frame'],
                ['stretch', 'Stretched to the frame'],
                ['own', 'Its own size'],
              ]}
              onChange={(fit) => set('Size to the frame', { fit })}
            />
          )}
          <Key desk={desk} clip={c} label="Across" field={ofLook('x')} min={-150} max={150} step={0.1} unit="%" times={100} />
          <Key desk={desk} clip={c} label="Down" field={ofLook('y')} min={-150} max={150} step={0.1} unit="%" times={100} />
          <Key desk={desk} clip={c} label="Size" field={ofLook('scale')} min={1} max={800} step={0.5} unit="%" times={100} curve />
          <Key desk={desk} clip={c} label="Turn" field={ofLook('turn')} min={-180} max={180} step={0.5} unit="°" />
          <div class="is-row">
            <Check label="Mirrored" on={c.flipX} onChange={(flipX) => set('Mirror', { flipX })} />
            <Check label="Upside down" on={c.flipY} onChange={(flipY) => set('Upside down', { flipY })} />
            {media && <Check label="Blurred copy behind it" on={c.behind === 'blur'} onChange={(on) => set('Copy behind', { behind: on ? 'blur' : 'none' })} />}
          </div>
          {c.kind === 'picture' && (
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                desk.each('Slow journey', (x) => {
                  const way = Math.random() < 0.5 ? 1 : -1;
                  return {
                    ...x,
                    fit: 'fill',
                    look: {
                      ...x.look,
                      scale: [
                        { at: 0, v: way > 0 ? 1.02 : 1.22, ease: 'line' },
                        { at: x.length, v: way > 0 ? 1.22 : 1.02, ease: 'line' },
                      ],
                      x: [
                        { at: 0, v: -0.03 * way, ease: 'line' },
                        { at: x.length, v: 0.03 * way, ease: 'line' },
                      ],
                    },
                  };
                })
              }
            >
              Slow journey over the picture
            </button>
          )}
        </Part>
      )}
      <Part title="How it is laid over">
        <Key desk={desk} clip={c} label="Opacity" field={ofLook('opacity')} min={0} max={100} unit="%" times={100} />
        <Pick label="Blending" value={c.blend} options={BLENDS} onChange={(blend) => set('Blending', { blend })} />
      </Part>
      {placed && (
        <Part
          title="Crop and corners"
          open={false}
          tools={
            <button type="button" class="button button-small button-quiet" aria-pressed={aim === 'crop'} onClick={() => onAim(aim === 'crop' ? 'move' : 'crop')}>
              On the picture
            </button>
          }
        >
          <Key desk={desk} clip={c} label="Left" field={ofLook('cropL')} min={0} max={99} step={0.1} unit="%" times={100} />
          <Key desk={desk} clip={c} label="Top" field={ofLook('cropT')} min={0} max={99} step={0.1} unit="%" times={100} />
          <Key desk={desk} clip={c} label="Right" field={ofLook('cropR')} min={0} max={99} step={0.1} unit="%" times={100} />
          <Key desk={desk} clip={c} label="Bottom" field={ofLook('cropB')} min={0} max={99} step={0.1} unit="%" times={100} />
          <Key desk={desk} clip={c} label="Round corners" field={ofLook('round')} min={0} max={50} step={0.5} unit="%" times={100} />
        </Part>
      )}
      <Part
        title="Mask"
        open={!!c.mask}
        tools={
          c.mask && (
            <button type="button" class="button button-small button-quiet" aria-pressed={aim === 'mask'} onClick={() => onAim(aim === 'mask' ? 'move' : 'mask')}>
              On the picture
            </button>
          )
        }
      >
        <Pick
          label="Shape"
          value={c.mask?.kind ?? ''}
          options={[
            ['', 'None'],
            ['box', 'Box'],
            ['ellipse', 'Ellipse'],
            ['path', 'Own outline'],
          ]}
          onChange={(k) => {
            mask(k);
            onAim(k ? 'mask' : 'move');
          }}
        />
        {c.mask && (
          <>
            <Key desk={desk} clip={c} label="Mask across" field={ofMask('x')} min={-50} max={150} step={0.1} unit="%" times={100} />
            <Key desk={desk} clip={c} label="Mask down" field={ofMask('y')} min={-50} max={150} step={0.1} unit="%" times={100} />
            {c.mask.kind !== 'path' && (
              <>
                <Key desk={desk} clip={c} label="Mask width" field={ofMask('w')} min={0.5} max={200} step={0.1} unit="%" times={100} />
                <Key desk={desk} clip={c} label="Mask height" field={ofMask('h')} min={0.5} max={200} step={0.1} unit="%" times={100} />
                <Key desk={desk} clip={c} label="Mask turned" field={ofMask('turn')} min={-180} max={180} unit="°" />
              </>
            )}
            <Key desk={desk} clip={c} label="Soft edge" field={ofMask('feather')} min={0} max={50} step={0.1} unit="%" times={100} />
            <Check label="The other way round" on={c.mask.invert} onChange={(invert) => desk.set(c.id, 'Mask', (x) => (x.mask ? { ...x, mask: { ...x.mask, invert } } : x))} />
          </>
        )}
      </Part>
      {placed && (
        <Part title="Edge and shadow" open={!!(c.border ?? c.shadow)}>
          <div class="is-row">
            <Check label="Edge" on={!!c.border} onChange={(on) => set('Edge', { border: on ? { width: 0.008, colour: '#ffffff' } : null })} />
            {c.border && (
              <>
                <Num
                  label="Width"
                  value={Math.round(c.border.width * 1000) / 10}
                  min={0.1}
                  max={20}
                  step={0.1}
                  unit="%"
                  onChange={(v) => c.border && set('Edge', { border: { ...c.border, width: v / 100 } }, 'border')}
                  width={44}
                />
                <Colour label="Colour" value={c.border.colour} alpha onChange={(colour) => c.border && set('Edge', { border: { ...c.border, colour } }, 'border')} />
              </>
            )}
          </div>
          <div class="is-row">
            <Check label="Shadow" on={!!c.shadow} onChange={(on) => set('Shadow', { shadow: on ? { x: 0.01, y: 0.015, blur: 0.03, colour: '#000000a0' } : null })} />
            {c.shadow && (
              <>
                <Num
                  label="Soft"
                  value={Math.round(c.shadow.blur * 1000) / 10}
                  min={0}
                  max={30}
                  step={0.1}
                  unit="%"
                  onChange={(v) => c.shadow && set('Shadow', { shadow: { ...c.shadow, blur: v / 100 } }, 'shadow')}
                  width={44}
                />
                <Num
                  label="Right"
                  value={Math.round(c.shadow.x * 1000) / 10}
                  min={-30}
                  max={30}
                  step={0.1}
                  unit="%"
                  onChange={(v) => c.shadow && set('Shadow', { shadow: { ...c.shadow, x: v / 100 } }, 'shadow')}
                  width={44}
                />
                <Num
                  label="Down"
                  value={Math.round(c.shadow.y * 1000) / 10}
                  min={-30}
                  max={30}
                  step={0.1}
                  unit="%"
                  onChange={(v) => c.shadow && set('Shadow', { shadow: { ...c.shadow, y: v / 100 } }, 'shadow')}
                  width={44}
                />
                <Colour label="Colour" value={c.shadow.colour} alpha onChange={(colour) => c.shadow && set('Shadow', { shadow: { ...c.shadow, colour } }, 'shadow')} />
              </>
            )}
          </div>
        </Part>
      )}
      <Part title="Coming and going" open={!!(c.enter ?? c.leave)}>
        <MoveRow desk={desk} clip={c} side="enter" label="Comes" />
        <MoveRow desk={desk} clip={c} side="leave" label="Goes" />
      </Part>
      {(placed || c.mask) && (
        <Part title="Follow something" open={false}>
          <p class="tone-muted">Draw a box around a spot of the film below; {placed ? 'this clip' : 'the mask'} then goes where the spot goes.</p>
          <button type="button" class="button button-small" onClick={onFollow}>
            Choose the spot on the picture
          </button>
        </Part>
      )}
    </>
  );
}
function MoveRow({ desk, clip, side, label }: { desk: Desk; clip: Clip; side: 'enter' | 'leave'; label: string }) {
  const m = clip[side];
  const fps = desk.fps;
  return (
    <div class="is-row">
      <Pick
        label={label}
        value={m?.kind ?? ''}
        options={[['', 'At once'], ...MOVES.filter(([id]) => id !== 'type' || clip.kind === 'title')]}
        onChange={(kind) => desk.each(label, (c) => ({ ...c, [side]: kind ? { kind, length: c[side]?.length ?? Math.min(Math.round(fps * 0.5), Math.floor(c.length / 2)) } : null }))}
      />
      {m && (
        <Num
          label={`${label}: how long`}
          hideLabel
          value={Math.round((m.length / fps) * 100) / 100}
          min={0.04}
          max={clip.length / fps}
          step={0.05}
          unit="s"
          onChange={(v) => desk.each(label, (c) => (c[side] ? { ...c, [side]: { ...c[side], length: Math.max(1, Math.round(v * fps)) } } : c), side)}
          width={48}
        />
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------- colour -- */

function WheelView({ label, value, onChange }: { label: string; value: Wheel; onChange: (w: Wheel) => void }) {
  const drag = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const go = (m: PointerEvent) => {
      const r = el.getBoundingClientRect();
      let [x, y] = [((m.clientX - r.left) / r.width) * 2 - 1, ((m.clientY - r.top) / r.height) * 2 - 1];
      const d = Math.hypot(x, y);
      if (d > 1) [x, y] = [x / d, y / d];
      if (d < 0.05) [x, y] = [0, 0];
      onChange({ ...value, x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 });
    };
    const up = () => {
      el.removeEventListener('pointermove', go);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', go);
    el.addEventListener('pointerup', up);
    go(e);
  };
  return (
    <div class="vd-wheel">
      <div
        class="vd-disc"
        role="slider"
        tabIndex={0}
        aria-label={`${label}: colour`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(Math.hypot(value.x, value.y) * 100)}
        aria-valuetext={`${Math.round(value.x * 100)} across, ${Math.round(value.y * 100)} down`}
        onPointerDown={drag}
        onDblClick={() => onChange({ ...value, x: 0, y: 0 })}
        onKeyDown={(e) => {
          const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          onChange({ ...value, x: clamp(Math.round((value.x + by[0] * 0.02) * 100) / 100, -1, 1), y: clamp(Math.round((value.y + by[1] * 0.02) * 100) / 100, -1, 1) });
        }}
      >
        <span style={{ left: `${(value.x + 1) * 50}%`, top: `${(value.y + 1) * 50}%` }} />
      </div>
      <Num label={label} value={Math.round(value.level * 100)} min={-100} max={100} onChange={(v) => onChange({ ...value, level: v / 100 })} width={44} />
    </div>
  );
}
const LINES = ['var(--text)', '#e5534b', '#46a758', '#4c8df6'];
function Curves({ value, onChange }: { value: Grade['curves']; onChange: (c: Grade['curves'], done: boolean) => void }) {
  const [at, setAt] = useState(0);
  const svg = useRef<SVGSVGElement>(null);
  const points = value[at] ?? STRAIGHT;
  const place = (list: readonly (readonly [number, number])[]) =>
    onChange(
      [0, 1, 2, 3].map((i) => (i === at ? list : (value[i] ?? STRAIGHT))),
      false,
    );
  const spot = (e: PointerEvent): [number, number] => {
    const r = svg.current?.getBoundingClientRect();
    return [clamp((e.clientX - (r?.left ?? 0)) / (r?.width || 1), 0, 1), clamp(1 - (e.clientY - (r?.top ?? 0)) / (r?.height || 1), 0, 1)];
  };
  const hold = (e: PointerEvent, list: readonly (readonly [number, number])[], i: number) => {
    const el = svg.current;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    const go = (m: PointerEvent) => {
      const [x, y] = spot(m);
      const low = i > 0 ? list[i - 1][0] + 0.01 : 0;
      const high = i < list.length - 1 ? list[i + 1][0] - 0.01 : 1;
      place(list.map((q, j) => (j === i ? ([i === 0 || i === list.length - 1 ? q[0] : clamp(x, low, high), y] as const) : q)));
    };
    const up = () => {
      el.removeEventListener('pointermove', go);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', go);
    el.addEventListener('pointerup', up);
  };
  const path = (list: readonly (readonly [number, number])[]) => {
    const f = curve(list);
    return Array.from({ length: 51 }, (_, i) => `${i * 4} ${200 - clamp(f(i / 50), 0, 1) * 200}`).join('L');
  };
  return (
    <div class="vd-curves">
      <Pick
        label="Curve"
        value={String(at)}
        options={[
          ['0', 'All colours'],
          ['1', 'Red'],
          ['2', 'Green'],
          ['3', 'Blue'],
        ]}
        onChange={(v) => setAt(Number(v))}
      />
      <svg
        ref={svg}
        viewBox="0 0 200 200"
        role="img"
        aria-label="Curve: click to add a point, drag to move it, double click to remove it"
        onPointerDown={(e) => {
          const [x, y] = spot(e);
          const list = [...points, [x, y] as const].sort((a, b) => a[0] - b[0]);
          place(list);
          hold(
            e,
            list,
            list.findIndex((q) => q[0] === x),
          );
        }}
      >
        <path d="M50 0V200M100 0V200M150 0V200M0 50H200M0 100H200M0 150H200M0 200L200 0" class="as-eq-grid" />
        {[0, 1, 2, 3]
          .filter((i) => i !== at && value[i] && value[i].length + Number(value[i][0][1] !== 0 || value[i][value[i].length - 1][1] !== 1) > 2)
          .map((i) => (
            <path key={i} d={`M${path(value[i])}`} fill="none" stroke={LINES[i]} opacity={0.4} />
          ))}
        <path d={`M${path(points)}`} fill="none" stroke={LINES[at]} stroke-width="2" />
        {points.map((q, i) => (
          <circle
            key={`${i}-${points.length}`}
            cx={q[0] * 200}
            cy={200 - q[1] * 200}
            r={5}
            class="as-eq-point"
            onPointerDown={(e) => hold(e, points, i)}
            onDblClick={() => i > 0 && i < points.length - 1 && place(points.filter((_, j) => j !== i))}
          />
        ))}
      </svg>
    </div>
  );
}
/** What is in the picture: how bright, and which colours. */
export function Scope({ desk }: { desk: Desk }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [kind, setKind] = useState<'waves' | 'bars' | 'round'>('waves');
  useEffect(() => {
    const timer = setInterval(draw, 160);
    draw();
    return () => clearInterval(timer);
  }, [kind, desk]);
  const last = useRef<unknown>(null);
  const draw = () => {
    const pic = desk.picture;
    const g = canvas.current?.getContext('2d');
    if (!pic || !g || last.current === pic.data) return;
    last.current = pic.data;
    const [W, H] = [g.canvas.width, g.canvas.height];
    const { data, width, height } = pic;
    const image = g.createImageData(W, H);
    const count = new Uint32Array(W * H * 3);
    const step = Math.max(1, Math.round(Math.sqrt((width * height) / 60000)));
    if (kind === 'waves')
      for (let y = 0; y < height; y += step)
        for (let x = 0; x < width; x += step) {
          const i = (y * width + x) * 4;
          for (let c = 0; c < 3; c++) count[(Math.floor((1 - data[i + c] / 256) * H) * W + Math.floor(((c + x / width) / 3) * W)) * 3 + c]++;
        }
    else if (kind === 'round')
      for (let y = 0; y < height; y += step)
        for (let x = 0; x < width; x += step) {
          const i = (y * width + x) * 4;
          const [r, gg, b] = [data[i], data[i + 1], data[i + 2]];
          const cb = (-0.1146 * r - 0.3854 * gg + 0.5 * b) / 256;
          const cr = (0.5 * r - 0.4542 * gg - 0.0458 * b) / 256;
          const [px, py] = [Math.floor(W / 2 + cb * H * 0.95), Math.floor(H / 2 - cr * H * 0.95)];
          if (px >= 0 && px < W && py >= 0 && py < H) for (let c = 0; c < 3; c++) count[(py * W + px) * 3 + c]++;
        }
    else {
      const bars = new Uint32Array(256 * 3);
      for (let i = 0; i < data.length; i += 4 * step) for (let c = 0; c < 3; c++) bars[data[i + c] * 3 + c]++;
      const most = Math.max(...[...bars].sort((a, b) => b - a).slice(4, 5), 1);
      for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) for (let y = H - 1; y >= H - Math.min(1, bars[Math.floor((x / W) * 256) * 3 + c] / most) * (H - 4); y--) count[(y * W + x) * 3 + c] = 6;
    }
    for (let i = 0; i < W * H; i++) {
      for (let c = 0; c < 3; c++) image.data[i * 4 + c] = Math.min(255, 18 + count[i * 3 + c] * (kind === 'bars' ? 25 : 34));
      image.data[i * 4 + 3] = 255;
    }
    g.putImageData(image, 0, 0);
    g.strokeStyle = 'rgb(255 255 255 / 25%)';
    if (kind === 'round') {
      g.beginPath();
      g.arc(W / 2, H / 2, H * 0.46, 0, Math.PI * 2);
      g.moveTo(W / 2, 0);
      g.lineTo(W / 2, H);
      g.moveTo(0, H / 2);
      g.lineTo(W, H / 2);
      // Skin of every colour lies along this line.
      g.moveTo(W / 2, H / 2);
      g.lineTo(W / 2 - H * 0.24, H / 2 - H * 0.39);
      g.stroke();
    }
  };
  return (
    <div class="vd-scope">
      <Pick
        label="Shows"
        hideLabel
        value={kind}
        options={[
          ['waves', 'Red, green and blue from left to right'],
          ['bars', 'How many pixels are how bright'],
          ['round', 'Which colours, and how strong'],
        ]}
        onChange={setKind}
      />
      <canvas ref={canvas} width={300} height={140} role="img" aria-label="Colours in this picture" />
    </div>
  );
}

function ColourTab({ desk, clip: c }: { desk: Desk; clip: Clip }) {
  const g = c.grade ?? GRADE;
  const set = (change: Partial<Grade>, key: string) => desk.each('Colours', (x) => ({ ...x, grade: { ...(x.grade ?? GRADE), ...change } }), `grade ${key}`);
  const slide = (label: string, key: keyof Grade, min = -100, max = 100, step = 1, unit = '') => (
    <Slide key={key} label={label} value={g[key] as number} min={min} max={max} step={step} unit={unit} onChange={(v) => set({ [key]: v }, key)} />
  );
  return (
    <>
      {!desk.stage.full && <p class="tone-warn">Colours are seen in the desktop app.</p>}
      <div class="is-row">
        <Pick
          label="Ready-made"
          hideLabel
          value=""
          options={[['', 'A ready look…'], ...LOOKS.map((l) => [l.name, l.name] as const)]}
          onChange={(n) => n && desk.each(n, (x) => ({ ...x, grade: withLook({ ...(LOOKS.find((l) => l.name === n)?.grade ?? {}), table: x.grade?.table ?? '', amount: x.grade?.amount ?? 100 }) }))}
        />
        <button type="button" class="button button-small button-quiet" disabled={isPlain(g)} onClick={() => desk.each('Colours as they were', (x) => ({ ...x, grade: null }))}>
          Reset
        </button>
      </div>
      <Scope desk={desk} />
      <Part title="Light">
        {slide('Exposure', 'exposure', -3, 3, 0.05, 'stops')}
        {slide('Contrast', 'contrast')}
        {slide('Bright parts', 'highlights')}
        {slide('Dark parts', 'shadows')}
        {slide('White', 'whites')}
        {slide('Black', 'blacks')}
        {slide('Faded', 'fade', 0, 100)}
      </Part>
      <Part title="Colour">
        {slide('Cold to warm', 'temperature')}
        {slide('Green to pink', 'tint')}
        {slide('Strength', 'saturation')}
        {slide('Pale ones only', 'vibrance')}
        {slide('Turn all colours', 'hue', -180, 180, 1, '°')}
      </Part>
      <Part title="Dark, middle and bright" open={false}>
        <div class="vd-wheels">
          <WheelView label="Dark" value={g.lift} onChange={(lift) => set({ lift }, 'lift')} />
          <WheelView label="Middle" value={g.gamma} onChange={(gamma) => set({ gamma }, 'gamma')} />
          <WheelView label="Bright" value={g.gain} onChange={(gain) => set({ gain }, 'gain')} />
        </div>
      </Part>
      <Part title="Curves" open={false}>
        <Curves value={g.curves} onChange={(curves) => set({ curves }, 'curves')} />
      </Part>
      <Part title="Colour table (LUT)" open={!!g.table}>
        <div class="is-row">
          <Pick label="Table" hideLabel value={g.table} options={[['', 'None'], ...Object.entries(desk.project.tables)]} onChange={(table) => set({ table }, 'table')} />
          <button
            type="button"
            class="button button-small"
            onClick={() =>
              attempt(async () => {
                const f = await pickFile('.cube');
                if (!f) return;
                const cube = readCube(await readTextFile(f));
                const id = newId();
                await saveDocument(`video-studio:table:${id}`, cube);
                desk.shelf.cubes.set(id, cube);
                desk.edit('Open colour table', (p) => ({ ...p, tables: { ...p.tables, [id]: f.name.replace(/\.cube$/i, '') } }));
                set({ table: id }, 'table');
              })
            }
          >
            Open a .cube file…
          </button>
        </div>
        {g.table && slide('Amount', 'amount', 0, 100, 1, '%')}
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() =>
            attempt(async () => {
              const s = await saveFile(`${c.name} colours.cube`, writeCube(tableOf(g, desk.shelf.cubes.get(g.table) ?? null), c.name), 'text/plain');
              if (s.saved) notify(`Saved to ${s.location}`);
            })
          }
        >
          Save these colours as a table…
        </button>
      </Part>
    </>
  );
}

/* --------------------------------------------------------------------- effects -- */

function ParamRow({ desk, clip, effect: e, param: p, onPick }: { desk: Desk; clip: Clip; effect: Effect; param: VideoParam; onPick: (then: (colour: string) => void) => void }) {
  const set = (v: string | boolean) =>
    desk.set(clip.id, videoFx(e.fx)?.name ?? 'Effect', (c) => ({ ...c, fx: c.fx.map((x) => (x.id === e.id ? { ...x, values: { ...x.values, [p.id]: v } } : x)) }), `${e.id} ${p.id}`);
  switch (p.kind) {
    case 'range':
      return <Key desk={desk} clip={clip} label={p.name} field={ofFx(e.id, p.id)} min={p.min} max={p.max} step={p.step} unit={p.unit} curve={p.curve} />;
    case 'pick':
      return <Pick label={p.name} value={String(e.values[p.id] ?? p.value)} options={p.options} onChange={set} />;
    case 'check':
      return <Check label={p.name} on={!!e.values[p.id]} onChange={set} />;
    default:
      return (
        <div class="is-row">
          <Colour label={p.name} value={String(e.values[p.id] ?? p.value)} onChange={set} />
          <button type="button" class="button button-small" onClick={() => onPick(set)}>
            Take it from the picture
          </button>
        </div>
      );
  }
}
function EffectsTab({ desk, clip: c, onPick }: { desk: Desk; clip: Clip; onPick: (then: (colour: string) => void) => void }) {
  const groups = [...new Set(VIDEO_FX.map((f) => f.group))];
  const change = (name: string, f: (l: Effect[]) => Effect[]) => desk.set(c.id, name, (x) => ({ ...x, fx: f(x.fx) }));
  return (
    <>
      {!desk.stage.full && <p class="tone-warn">Effects are seen in the desktop app.</p>}
      <Pick
        label="Add an effect"
        hideLabel
        value=""
        options={[['', 'Add an effect…'], ...groups.flatMap((g, i) => [...(i ? [null] : []), ...VIDEO_FX.filter((f) => f.group === g).map((f) => [f.id, f.name] as const)])]}
        onChange={(id) => id && desk.each(`Add ${videoFx(id)?.name.toLowerCase()}`, (x) => ({ ...x, fx: [...x.fx, newEffect(id)] }))}
      />
      {c.fx.length === 0 && <p class="tone-muted">Effects work from the top of this list to the bottom. On an adjustment clip they change everything below it.</p>}
      {c.fx.map((e, i) => {
        const info = videoFx(e.fx);
        if (!info) return null;
        return (
          <Part
            key={e.id}
            title={info.name}
            tools={
              <>
                <Check label="On" on={e.on} onChange={(on) => change('Effect on or off', (l) => l.map((x) => (x.id === e.id ? { ...x, on } : x)))} />
                <button
                  type="button"
                  class="vd-step"
                  aria-label={`${info.name} earlier`}
                  disabled={i === 0}
                  onClick={() => change('Order of effects', (l) => l.map((x, j) => (j === i - 1 ? l[i] : j === i ? l[i - 1] : x)))}
                >
                  ▴
                </button>
                <button type="button" class="vd-step" aria-label={`Remove ${info.name}`} onClick={() => change('Remove effect', (l) => l.filter((x) => x.id !== e.id))}>
                  ×
                </button>
              </>
            }
          >
            <p class="tone-muted">{info.what}</p>
            {info.params.map((p) => (
              <ParamRow key={p.id} desk={desk} clip={c} effect={e} param={p} onPick={onPick} />
            ))}
          </Part>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------- sound and speed -- */

function SoundTab({ desk, clip: c }: { desk: Desk; clip: Clip }) {
  const t = desk.project.tracks.find((x) => x.clips.includes(c));
  const fps = desk.fps;
  return (
    <>
      <Part title="This clip">
        <Key desk={desk} clip={c} label="Volume" field={GAIN} min={-60} max={24} step={0.5} unit="dB" />
        <Slide
          label="Louder at first"
          value={c.fadeIn / fps}
          min={0}
          max={Math.min(20, c.length / fps)}
          step={0.05}
          unit="s"
          onChange={(v) => desk.each('Fade in', (x) => ({ ...x, fadeIn: Math.min(x.length, Math.round(v * fps)) }), 'fadeIn')}
        />
        <Slide
          label="Quieter at the end"
          value={c.fadeOut / fps}
          min={0}
          max={Math.min(20, c.length / fps)}
          step={0.05}
          unit="s"
          onChange={(v) => desk.each('Fade out', (x) => ({ ...x, fadeOut: Math.min(x.length, Math.round(v * fps)) }), 'fadeOut')}
        />
        <div class="is-row">
          <Check label="Muted" on={c.mute} onChange={(mute) => desk.each('Mute clip', (x) => ({ ...x, mute }))} />
          {c.kind === 'film' && !c.mute && (
            <button type="button" class="button button-small" onClick={() => desk.detach()}>
              As a clip of its own
            </button>
          )}
          {c.kind === 'sound' && (
            <button type="button" class="button button-small" title="Quieter where somebody speaks on the other tracks" onClick={() => attempt(() => duck(desk, c))}>
              Make room for speech
            </button>
          )}
        </div>
      </Part>
      {t && (
        <Part title={`Track: ${t.name}`}>
          <Slide label="Volume of the track" value={t.gain} min={-60} max={12} step={0.5} unit="dB" onChange={(gain) => desk.setTrack(t.id, 'Volume of the track', { gain }, 'gain')} />
          <Slide label="Left to right" value={Math.round(t.pan * 100)} min={-100} max={100} onChange={(v) => desk.setTrack(t.id, 'Left to right', { pan: v / 100 }, 'pan')} />
          <Pick
            label="Sound of the track"
            value={RACKS.find((r) => r.slots.length === t.fx.length && r.slots.every(([fx], i) => t.fx[i].fx === fx))?.name ?? ''}
            options={[['', t.fx.length ? 'Own' : 'As it is'], ...RACKS.map((r) => [r.name, r.name] as const)]}
            onChange={(n) =>
              desk.setTrack(t.id, 'Sound of the track', {
                fx: (RACKS.find((r) => r.name === n)?.slots ?? []).map(([fx, values]) => ({ id: newId(), fx, on: true, values: { ...fxDefaults(fx), ...values } })),
              })
            }
          />
        </Part>
      )}
    </>
  );
}
/** Lowers a sound where there is speech on other tracks, with keys that can be moved. */
async function duck(desk: Desk, c: Clip): Promise<void> {
  const { soundingParts } = await import('../../lib/audio/peaks');
  const fps = desk.fps;
  const spoken: { from: number; to: number }[] = [];
  for (const t of desk.project.tracks)
    for (const x of t.clips) {
      if (x.id === c.id || x.mute || x.off || (x.kind !== 'film' && x.kind !== 'sound') || t.name === desk.project.tracks.find((q) => q.clips.includes(c))?.name) continue;
      const m = desk.project.media[x.media];
      const peaks = m && desk.peaks.get(m.sound);
      if (!peaks || x.still) continue;
      const [a, b] = [x.from * 44100, (x.from + (x.length / fps) * x.speed) * 44100];
      for (const p of soundingParts(peaks, a, b, -42, 44100 * 0.8, 44100 * 0.25)) spoken.push({ from: x.at + ((p.from - a) / 44100 / x.speed) * fps, to: x.at + ((p.to - a) / 44100 / x.speed) * fps });
    }
  const [soft, quick] = [Math.round(fps * 0.6), Math.round(fps * 0.25)];
  const list = spoken
    .map((s) => ({ from: Math.round(s.from - c.at - quick), to: Math.round(s.to - c.at) }))
    .filter((s) => s.to > 0 && s.from < c.length)
    .sort((a, b) => a.from - b.from)
    .reduce<{ from: number; to: number }[]>((out, s) => {
      const last = out[out.length - 1];
      if (last && s.from - last.to < soft + quick * 2) last.to = Math.max(last.to, s.to);
      else out.push({ ...s });
      return out;
    }, []);
  if (!list.length) {
    notify('Nobody speaks on the other tracks while this sound plays.');
    return;
  }
  const full = typeof c.gain === 'number' ? c.gain : valueAt(c.gain, 0);
  const keys = new Map<number, number>([[0, list[0].from <= 0 ? full - 14 : full]]);
  for (const s of list) {
    if (s.from > 0) keys.set(s.from, full);
    keys.set(Math.max(0, s.from + quick), full - 14);
    keys.set(Math.min(c.length, s.to), full - 14);
    if (s.to + soft < c.length) keys.set(s.to + soft, full);
  }
  desk.set(c.id, 'Room for speech', { gain: [...keys].sort((a, b) => a[0] - b[0]).map(([at, v]) => ({ at, v, ease: 'smooth' as const })) });
}

function SpeedTab({ desk, clip: c }: { desk: Desk; clip: Clip }) {
  const fps = desk.fps;
  const m = desk.project.media[c.media];
  const speed = (v: number) => desk.edit('Speed', (p) => [...desk.chosen].reduce((q, id) => setSpeed(q, id, v / 100, desk.ripple), p), `speed ${[...desk.chosen].join()}`);
  return (
    <Part title="Time">
      {!c.still && <Slide label="Speed" value={Math.round(c.speed * 1000) / 10} min={5} max={2000} step={1} unit="%" curve onChange={speed} />}
      <div class="is-row">
        {[25, 50, 100, 200, 400].map((v) => (
          <button key={v} type="button" class="button button-small button-quiet" disabled={c.still} onClick={() => speed(v)}>
            {v} %
          </button>
        ))}
      </div>
      <div class="is-row">
        <Num
          label="Length"
          value={Math.round((c.length / fps) * 100) / 100}
          min={1 / fps}
          step={0.1}
          unit="s"
          onChange={(v) => (c.still || c.kind === 'picture' ? desk.set(c.id, 'Length', { length: Math.max(1, Math.round(v * fps)) }) : speed(((c.length * c.speed) / Math.max(1, v * fps)) * 100))}
          width={56}
        />
        <Num
          label="From"
          value={Math.round(c.from * 100) / 100}
          min={0}
          max={m?.seconds ?? 0}
          step={0.1}
          unit="s"
          onChange={(from) => desk.set(c.id, 'Where it begins', { from: clamp(from, 0, Math.max(0, (m?.seconds ?? 0) - (c.still ? 0 : (c.length / fps) * c.speed))) }, 'from')}
          width={56}
        />
      </div>
      <div class="is-row">
        <Check label="Backwards" on={c.reverse} onChange={(reverse) => desk.each('Backwards', (x) => ({ ...x, reverse }))} />
        <Check label="The voice keeps its pitch" on={c.keepPitch} onChange={(keepPitch) => desk.each('Pitch', (x) => ({ ...x, keepPitch }))} />
        {c.kind === 'film' && (
          <Check
            label="One still picture"
            on={c.still}
            onChange={(still) => desk.set(c.id, 'Still', (x) => ({ ...x, still, from: still ? x.from + (clamp(desk.frame - x.at, 0, x.length) / fps) * x.speed : x.from }))}
          />
        )}
      </div>
      {m && (
        <p class="tone-muted">
          {m.name}: {m.width ? `${m.width} × ${m.height}, ` : ''}
          {m.fps ? `${shown(m.fps, 0.01)} frames a second, ` : ''}
          {m.seconds.toFixed(1)} s
        </p>
      )}
    </Part>
  );
}

/* ---------------------------------------------------------------------- titles -- */

export function TitleFields({ look: l, onChange }: { look: TitleLook; onChange: (change: Partial<TitleLook>, key: string) => void }) {
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => {
    void fontFamilies().then(setFonts);
  }, []);
  return (
    <>
      <div class="is-row">
        <Pick label="Font" value={l.font} options={[...new Set([l.font, ...fonts])].map((f) => [f, f] as const)} onChange={(font) => onChange({ font }, 'font')} />
        <button
          type="button"
          class="button button-small button-quiet"
          onClick={() =>
            attempt(async () => {
              const f = await pickFile('.ttf,.otf,.woff,.woff2');
              if (!f) return;
              const font = await useFontFile(f.name, new Uint8Array(await f.arrayBuffer()));
              setFonts([font, ...fonts]);
              onChange({ font }, 'font');
            })
          }
        >
          Font file…
        </button>
      </div>
      <Slide label="Size" value={Math.round(l.size * 1000) / 10} min={1} max={60} step={0.1} unit="%" curve onChange={(v) => onChange({ size: v / 100 }, 'size')} />
      <div class="is-row">
        <Pick
          label="Weight"
          value={String(l.weight)}
          options={[
            ['300', 'Light'],
            ['400', 'Normal'],
            ['500', 'Medium'],
            ['600', 'Strong'],
            ['700', 'Bold'],
            ['800', 'Heavy'],
            ['900', 'Black'],
          ]}
          onChange={(w) => onChange({ weight: Number(w) }, 'weight')}
        />
        <Pick
          label="Lines"
          value={l.align}
          options={[
            ['left', 'Left'],
            ['center', 'Middle'],
            ['right', 'Right'],
          ]}
          onChange={(align) => onChange({ align }, 'align')}
        />
        <Check label="Slanted" on={l.italic} onChange={(italic) => onChange({ italic }, 'italic')} />
        <Check label="Capitals" on={l.caps} onChange={(caps) => onChange({ caps }, 'caps')} />
      </div>
      <Colour label="Colour" value={l.colour} alpha onChange={(colour) => onChange({ colour }, 'colour')} />
      <Slide label="Between lines" value={Math.round(l.leading * 100)} min={70} max={250} unit="%" onChange={(v) => onChange({ leading: v / 100 }, 'leading')} />
      <Slide label="Between letters" value={Math.round(l.spacing * 100)} min={-10} max={80} unit="%" onChange={(v) => onChange({ spacing: v / 100 }, 'spacing')} />
      <Slide label="Widest line" value={Math.round(l.width * 100)} min={10} max={100} unit="%" onChange={(v) => onChange({ width: v / 100 }, 'width')} />
      <Slide label="Shadow" value={Math.round(l.shadow * 100)} min={0} max={100} unit="%" onChange={(v) => onChange({ shadow: v / 100 }, 'shadow')} />
      <Slide label="Outline" value={Math.round(l.outline * 100)} min={0} max={300} unit="%" onChange={(v) => onChange({ outline: v / 100 }, 'outline')} />
      {l.outline > 0 && <Colour label="Its colour" value={l.outlineColour} alpha onChange={(outlineColour) => onChange({ outlineColour }, 'outlineColour')} />}
      <div class="is-row">
        <Check label="Box behind" on={!!l.box} onChange={(on) => onChange({ box: on ? '#000000b0' : '' }, 'box')} />
        {l.box && (
          <>
            <Colour label="Its colour" value={l.box} alpha onChange={(box) => onChange({ box }, 'box')} />
            <Num label="Room" value={Math.round(l.boxPad * 100)} min={0} max={200} unit="%" onChange={(v) => onChange({ boxPad: v / 100 }, 'boxPad')} width={44} />
            <Num label="Round" value={Math.round(l.boxRound * 100)} min={0} max={200} unit="%" onChange={(v) => onChange({ boxRound: v / 100 }, 'boxRound')} width={44} />
          </>
        )}
      </div>
      <div class="is-row">
        <Check label="Line beside" on={!!l.bar} onChange={(on) => onChange({ bar: on ? '#ffb347' : '' }, 'bar')} />
        {l.bar && (
          <>
            <Colour label="Its colour" value={l.bar} alpha onChange={(bar) => onChange({ bar }, 'bar')} />
            <Pick
              label="Where"
              value={l.barSide}
              options={[
                ['left', 'At the left'],
                ['below', 'Below'],
                ['above', 'Above'],
              ]}
              onChange={(barSide) => onChange({ barSide }, 'barSide')}
            />
          </>
        )}
      </div>
    </>
  );
}
function TitleTab({ desk, clip: c }: { desk: Desk; clip: Clip }) {
  return (
    <>
      <label class="vd-text">
        <span>Text</span>
        <textarea class="input" rows={4} value={c.text} onInput={(e) => desk.set(c.id, 'Text', { text: e.currentTarget.value }, 'text')} />
      </label>
      <p class="tone-muted">{'{count} counts down, {clock} shows the time that has passed.'}</p>
      <TitleFields look={c.title ?? TITLE} onChange={(change, key) => desk.each('Title', (x) => (x.title ? { ...x, title: { ...x.title, ...change } } : x), `title ${key}`)} />
    </>
  );
}
function PaperTab({ desk, clip: c }: { desk: Desk; clip: Clip }) {
  return (
    <Part title="Colour">
      <Colour label="Colour" value={c.colour} alpha onChange={(colour) => desk.each('Colour', (x) => ({ ...x, colour }), 'colour')} />
      <Check label="Turns into another one" on={!!c.colour2} onChange={(on) => desk.each('Second colour', (x) => ({ ...x, colour2: on ? '#101820' : '' }))} />
      {c.colour2 && (
        <>
          <Colour label="The other" value={c.colour2} alpha onChange={(colour2) => desk.each('Colour', (x) => ({ ...x, colour2 }), 'colour2')} />
          <Slide label="Direction" value={c.angle} min={-180} max={180} unit="°" onChange={(angle) => desk.each('Direction', (x) => ({ ...x, angle }), 'angle')} />
        </>
      )}
    </Part>
  );
}

/* ------------------------------------------------------------- the whole panel -- */

type TabId = 'title' | 'paper' | 'picture' | 'colour' | 'effects' | 'sound' | 'speed';
export function Inspector({ desk, aim, onAim, onPick, onFollow }: { desk: Desk; aim: Aim; onAim: (a: Aim) => void; onPick: (then: (colour: string) => void) => void; onFollow: () => void }) {
  const [tab, setTab] = useState<TabId>('picture');
  const c = desk.current;
  const cut = desk.chosenCut;
  if (cut) {
    const x = cut.cut;
    const set = (name: string, change: Partial<typeof x>) =>
      desk.edit(name, (p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === cut.track.id ? { ...t, cuts: t.cuts.map((q) => (q.id === x.id ? { ...q, ...change } : q)) } : t)) }), name);
    return (
      <div class="vd-inspector">
        <h2 class="is-title">Transition</h2>
        <Pick label="Kind" value={x.kind} options={TRANSITIONS.flatMap((g, i) => [...(i ? [null] : []), ...g.items])} onChange={(kind) => set('Kind of transition', { kind })} />
        <Slide
          label="Length"
          value={Math.round((x.length / desk.fps) * 100) / 100}
          min={0.08}
          max={5}
          step={0.04}
          unit="s"
          onChange={(v) =>
            set('Length of the transition', { length: Math.max(2, Math.min(Math.round(v * desk.fps), ...[x.left, x.right].flatMap((id) => cut.track.clips.find((k) => k.id === id)?.length ?? []))) })
          }
        />
        <Slide label="Soft edge" value={Math.round(x.soft * 100)} min={0} max={100} unit="%" onChange={(v) => set('Soft edge', { soft: v / 100 })} />
        <button type="button" class="button button-small" onClick={() => desk.remove()}>
          Remove
        </button>
      </div>
    );
  }
  if (!c) return <ProjectPanel desk={desk} />;
  const m = desk.project.media[c.media];
  const seen = c.kind !== 'sound';
  const tabs: (readonly [TabId, string])[] = [
    ...(c.kind === 'title' ? [['title', 'Text'] as const] : []),
    ...(c.kind === 'colour' ? [['paper', 'Colour'] as const] : []),
    ...(seen ? [['picture', c.kind === 'adjust' ? 'Mask' : 'Picture'] as const] : []),
    ...(seen && c.kind !== 'colour' ? [['colour', 'Colours'] as const] : []),
    ...(seen ? [['effects', 'Effects'] as const] : []),
    ...(m?.audio ? [['sound', 'Sound'] as const] : []),
    ...(c.kind === 'film' || c.kind === 'sound' ? [['speed', 'Speed'] as const] : []),
  ];
  const now = tabs.some(([id]) => id === tab) ? tab : tabs[0][0];
  return (
    <div class="vd-inspector">
      <div class="is-row">
        <input
          class="as-name vd-clip-name"
          aria-label="Name of the clip"
          value={c.name}
          onChange={(e) => desk.set(c.id, 'Rename clip', { name: e.currentTarget.value.trim() || c.name })}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        {desk.chosen.size > 1 && <span class="tone-muted">and {desk.chosen.size - 1} more</span>}
        <Check label="Off" on={c.off} onChange={(off) => desk.each('Clip on or off', (x) => ({ ...x, off }))} />
      </div>
      <Tabs label="Settings of the clip" value={now} items={tabs} onChange={setTab} />
      <div class="vd-tab" key={now}>
        {now === 'title' && <TitleTab desk={desk} clip={c} />}
        {now === 'paper' && <PaperTab desk={desk} clip={c} />}
        {now === 'picture' && <PictureTab desk={desk} clip={c} aim={aim} onAim={onAim} onFollow={onFollow} />}
        {now === 'colour' && <ColourTab desk={desk} clip={c} />}
        {now === 'effects' && <EffectsTab desk={desk} clip={c} onPick={onPick} />}
        {now === 'sound' && <SoundTab desk={desk} clip={c} />}
        {now === 'speed' && <SpeedTab desk={desk} clip={c} />}
      </div>
    </div>
  );
}
function ProjectPanel({ desk }: { desk: Desk }) {
  const p = desk.project;
  const size = SIZES.find((s) => s.width === p.width && s.height === p.height);
  const rate = `${p.rate[0]}/${p.rate[1]}`;
  return (
    <div class="vd-inspector">
      <h2 class="is-title">The film</h2>
      <Pick
        label="Size"
        value={size?.name ?? ''}
        options={[...(size ? [] : [['', `${p.width} × ${p.height}`] as const]), ...SIZES.map((s) => [s.name, `${s.name} (${s.width} × ${s.height})`] as const)]}
        onChange={(n) => {
          const s = SIZES.find((x) => x.name === n);
          if (s) desk.edit('Size of the film', (q) => ({ ...q, width: s.width, height: s.height }));
        }}
      />
      <div class="is-row">
        <Num label="Width" value={p.width} min={16} max={8192} step={2} onChange={(width) => desk.edit('Size of the film', (q) => ({ ...q, width }))} width={60} />
        <Num label="Height" value={p.height} min={16} max={8192} step={2} onChange={(height) => desk.edit('Size of the film', (q) => ({ ...q, height }))} width={60} />
      </div>
      <Pick
        label="Frames a second"
        value={rate}
        options={[...(RATES.some(([r]) => r === rate) ? [] : [[rate, rate] as const]), ...RATES]}
        onChange={(r) =>
          desk.edit('Frames a second', (q) => {
            const [a, b] = r.split('/').map(Number);
            const k = a / b / fpsOf(q);
            const n = (v: number) => Math.round(v * k);
            // Everything stays where it was in seconds.
            return {
              ...q,
              rate: [a, b],
              tracks: q.tracks.map((t) => ({
                ...t,
                cuts: t.cuts.map((c) => ({ ...c, length: Math.max(2, n(c.length)) })),
                clips: t.clips.map((c) => ({
                  ...c,
                  at: n(c.at),
                  length: Math.max(1, n(c.at + c.length) - n(c.at)),
                  fadeIn: n(c.fadeIn),
                  fadeOut: n(c.fadeOut),
                  enter: c.enter && { ...c.enter, length: Math.max(1, n(c.enter.length)) },
                  leave: c.leave && { ...c.leave, length: Math.max(1, n(c.leave.length)) },
                })),
              })),
              marks: q.marks.map((m) => ({ ...m, at: n(m.at) })),
              captions: { ...q.captions, lines: q.captions.lines.map((l) => ({ ...l, at: n(l.at), to: n(l.to), words: l.words?.map((w) => ({ ...w, at: n(w.at), to: n(w.to) })) })) },
            };
          })
        }
      />
      <Colour label="Behind everything" value={p.back} onChange={(back) => desk.edit('Background', (q) => ({ ...q, back }), 'back')} />
      <Slide
        label="Volume of everything"
        value={p.master.gain}
        min={-40}
        max={12}
        step={0.5}
        unit="dB"
        onChange={(gain) => desk.edit('Volume of everything', (q) => ({ ...q, master: { ...q.master, gain } }), 'master')}
      />
      <p class="tone-muted">Choose a clip to change it. {desk.stage.full ? '' : 'In a browser films are only cut and placed; colours, effects and export need the desktop app.'}</p>
    </div>
  );
}
