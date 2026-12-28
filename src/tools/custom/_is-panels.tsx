/** The panels at the side of the Image Studio. */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ADJUSTMENTS } from '../../lib/image-studio/adjust';
import { FILTERS, filterOf } from '../../lib/image-studio/filters';
import { BLENDS, type Blend, type Effect, type FillLayer, findLayer, type Layer, type LayerFilter, moveLayers, placeOf, type ShapeStyle, type TextStyle, walk } from '../../lib/image-studio/model';
import { defaults, type Param, type Values } from '../../lib/image-studio/params';
import { bitmap, hasBitmap, versionOf } from '../../lib/image-studio/pixels';
import { pickFile, readBinaryFile } from '../../platform';
import { fontFamilies, useFontFile } from '../../platform/fonts';
import { attempt } from '../../ui/toast';
import { type Act, type Desk, nameOf, type Script } from './_is-desk';
import { Sign } from './_is-icons';
import { ColourField, type Counts, GradientEditor, Histogram, ParamFields } from './_is-parts';
import type { Hands } from './_is-tools';
import { Check, Num, Pick, Slide } from './_studio';

export interface PanelProps {
  desk: Desk;
  hands: Hands;
}
export const paramsOf = (effect: string): readonly Param[] => (ADJUSTMENTS.find((a) => a.id === effect) ?? filterOf(effect))?.params ?? [];
export const IconButton = ({ sign, label, onClick, on, off, testId }: { sign: string; label: string; onClick: () => void; on?: boolean; off?: boolean; testId?: string }) => (
  <button type="button" class={`is-icon${on ? ' is-on' : ''}`} aria-label={label} aria-pressed={on} title={label} disabled={off} onClick={onClick} data-testid={testId}>
    <Sign name={sign} size={16} />
  </button>
);

/* ------------------------------------------------------------------------ layers -- */

function LayerThumb({ desk, layer, mask }: { desk: Desk; layer: Layer; mask?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const id = mask ? layer.mask?.bitmap : layer.kind === 'raster' ? layer.bitmap : null;
  const got = !id && (layer.kind === 'text' || layer.kind === 'shape') ? desk.studio.drawn(layer) : null;
  const key = id ? versionOf(id) : got ? versionOf(got.bitmap.id) : '';
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    const b = id && hasBitmap(id) ? bitmap(id) : got?.bitmap;
    if (!ctx) return;
    const [W, H] = [36, 28];
    ctx.clearRect(0, 0, W, H);
    if (!b) return;
    const k = Math.min(W / b.width, H / b.height);
    const [w, h] = [Math.max(1, Math.round(b.width * k)), Math.max(1, Math.round(b.height * k))];
    const image = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        // Four places of each part, so that thin lines do not vanish.
        const o = (y * w + x) * 4;
        const sum = [0, 0, 0, 0];
        for (let n = 0; n < 4; n++) {
          const i = (Math.min(b.height - 1, Math.floor((y + 0.25 + 0.5 * (n >> 1)) / k)) * b.width + Math.min(b.width - 1, Math.floor((x + 0.25 + 0.5 * (n & 1)) / k))) * b.channels;
          if (b.channels === 1) for (let z = 0; z < 3; z++) sum[z] += b.data[i] * 255;
          else for (let z = 0; z < 3; z++) sum[z] += b.data[i + z] * b.data[i + 3];
          sum[3] += b.channels === 1 ? 255 : b.data[i + 3];
        }
        for (let z = 0; z < 3; z++) image.data[o + z] = sum[3] ? sum[z] / sum[3] : 0;
        image.data[o + 3] = sum[3] / 4;
      }
    ctx.putImageData(image, Math.round((W - w) / 2), Math.round((H - h) / 2));
  }, [key]);
  return <canvas ref={canvas} width={36} height={28} class={mask ? 'is-thumb is-mask' : 'is-thumb'} />;
}

const KIND: Record<Layer['kind'], string> = { raster: '', text: 'text', shape: 'shape', fill: 'gradient', adjust: 'adjust', group: 'folder' };

function LayerRow({ desk, layer, deep, over, onDrag }: { desk: Desk; layer: Layer; deep: number; over: string; onDrag: (e: PointerEvent, id: string) => void }) {
  const st = desk.studio;
  const active = st.doc.active.includes(layer.id);
  const [naming, setNaming] = useState(false);
  const pick = (e: MouseEvent, target: 'layer' | 'mask') => {
    if (e.ctrlKey || e.metaKey) st.activate(active ? st.doc.active.filter((x) => x !== layer.id) : [...st.doc.active, layer.id]);
    else if (e.shiftKey && st.active) {
      const order: string[] = [];
      walk(st.doc.layers, (l) => order.push(l.id));
      const [a, b] = [order.indexOf(st.active.id), order.indexOf(layer.id)].sort((x, y) => x - y);
      st.activate([...order.slice(a, b + 1).filter((x) => x !== layer.id), layer.id]);
    } else st.activate([layer.id]);
    desk.target = target;
    desk.tell();
  };
  return (
    <li>
      <div
        class={`is-layer${active ? ' is-active' : ''}${over ? ` is-over-${over}` : ''}${layer.visible ? '' : ' is-off'}`}
        data-layer={layer.id}
        style={{ '--deep': deep, '--tag': layer.tag || 'transparent' }}
        onPointerDown={(e) => onDrag(e, layer.id)}
      >
        <button
          type="button"
          class="is-eye"
          aria-pressed={layer.visible}
          aria-label={`Show ${layer.name}`}
          title="Show or hide; with Alt this layer alone"
          onClick={(e) => {
            if (e.altKey) {
              // This one alone, and the same again for all.
              const others = st.doc.layers.filter((l) => l.id !== layer.id);
              const alone = others.every((l) => !l.visible);
              st.commit('Show layers', { ...st.doc, layers: st.doc.layers.map((l) => (l.id === layer.id ? { ...l, visible: true } : { ...l, visible: alone })) as Layer[] });
            } else st.change(layer.id, layer.visible ? 'Hide layer' : 'Show layer', (l) => ({ ...l, visible: !l.visible }));
          }}
        >
          <Sign name={layer.visible ? 'eye' : 'hidden'} size={15} />
        </button>
        {layer.kind === 'group' && (
          <button
            type="button"
            class="is-fold"
            aria-expanded={layer.open}
            aria-label={`${layer.open ? 'Close' : 'Open'} ${layer.name}`}
            onClick={() => st.change(layer.id, 'Open group', (l) => ({ ...l, open: !(l as { open: boolean }).open }) as Layer, 'fold')}
          >
            {layer.open ? '▾' : '▸'}
          </button>
        )}
        {layer.clip && (
          <span class="is-clip" title="Shown only where the layer below is" aria-hidden="true">
            ↳
          </span>
        )}
        {naming ? (
          <input
            class="input is-name-field"
            aria-label="Name of the layer"
            value={layer.name}
            ref={(el) => el?.focus()}
            onBlur={(e) => {
              setNaming(false);
              const name = e.currentTarget.value.trim();
              if (name && name !== layer.name) st.change(layer.id, 'Rename layer', (l) => ({ ...l, name }));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              else if (e.key === 'Escape') setNaming(false);
              e.stopPropagation();
            }}
          />
        ) : (
          <button
            type="button"
            class={`is-layer-name${active && desk.target === 'layer' ? ' is-target' : ''}`}
            aria-current={active ? 'true' : undefined}
            onClick={(e) => pick(e, 'layer')}
            onDblClick={() => setNaming(true)}
          >
            {layer.kind === 'raster' ? (
              <LayerThumb desk={desk} layer={layer} />
            ) : layer.kind === 'fill' && !layer.gradient ? (
              <span class="is-thumb" style={{ background: layer.colour }} />
            ) : (
              <span class="is-thumb">
                <Sign name={KIND[layer.kind]} size={16} />
              </span>
            )}
            <span class="is-layer-text">
              {layer.name}
              {(layer.filters.length > 0 || layer.effects.length > 0 || (layer.kind === 'raster' && layer.matrix)) && (
                <small>
                  {[
                    layer.kind === 'raster' && layer.matrix ? 'smart' : '',
                    layer.filters.length ? `${layer.filters.length} filter${layer.filters.length > 1 ? 's' : ''}` : '',
                    layer.effects.length ? `${layer.effects.length} effect${layer.effects.length > 1 ? 's' : ''}` : '',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </small>
              )}
            </span>
          </button>
        )}
        {layer.mask && (
          <button
            type="button"
            class={`is-mask-button${active && desk.target === 'mask' ? ' is-target' : ''}${layer.mask.on ? '' : ' is-off'}`}
            aria-label={`Mask of ${layer.name}`}
            aria-pressed={active && desk.target === 'mask'}
            title="Paint on the mask; with Shift it is switched off or on"
            onClick={(e) => (e.shiftKey ? st.change(layer.id, 'Mask on or off', (l) => ({ ...l, mask: l.mask && { ...l.mask, on: !l.mask.on } })) : pick(e, 'mask'))}
          >
            <LayerThumb desk={desk} layer={layer} mask />
          </button>
        )}
        {layer.locked && (
          <span class="is-locked" role="img" aria-label="Locked">
            <Sign name="lock" size={13} />
          </span>
        )}
      </div>
      {layer.kind === 'group' && layer.open && <LayerList desk={desk} layers={layer.layers} deep={deep + 1} over={over ? '' : ''} drag={onDrag} />}
    </li>
  );
}
let hovering: { id: string; where: 'above' | 'below' | 'into' } | null = null;
function LayerList({ desk, layers, deep, drag }: { desk: Desk; layers: readonly Layer[]; deep: number; over: string; drag: (e: PointerEvent, id: string) => void }) {
  return (
    <ul class="is-layers">
      {[...layers].reverse().map((l) => (
        <LayerRow key={l.id} desk={desk} layer={l} deep={deep} over={hovering?.id === l.id ? hovering.where : ''} onDrag={drag} />
      ))}
    </ul>
  );
}

export function LayersPanel({ desk, onMenu }: PanelProps & { onMenu: (what: 'adjust') => void }) {
  const st = desk.studio;
  const [, again] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  if (!st.now) return null;
  const l = st.active;
  const drag = (e: PointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.is-eye, .is-fold, input')) return;
    const from = { x: e.clientX, y: e.clientY };
    let on = false;
    const move = (m: PointerEvent) => {
      if (!on && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 5) return;
      on = true;
      const row = (document.elementFromPoint(m.clientX, m.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-layer]');
      const to = row?.dataset.layer;
      if (!row || !to || to === id) hovering = null;
      else {
        const r = row.getBoundingClientRect();
        const t = (m.clientY - r.top) / r.height;
        const group = findLayer(st.doc.layers, to)?.kind === 'group';
        hovering = { id: to, where: group && t > 0.25 && t < 0.75 ? 'into' : t < 0.5 ? 'above' : 'below' };
      }
      again((n) => n + 1);
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      const h = hovering;
      hovering = null;
      again((n) => n + 1);
      if (!on || !h) return;
      const ids = st.doc.active.includes(id) ? st.doc.active : [id];
      const next = moveLayers(st.doc, ids, h.id, h.where);
      if (next !== st.doc) st.commit('Move layer', next);
      // The click that ends a drag chooses nothing.
      list.current?.addEventListener('click', (c) => c.stopPropagation(), { capture: true, once: true });
      setTimeout(() => list.current?.dispatchEvent(new Event('click')), 0);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  };
  return (
    <div class="is-panel is-layers-panel">
      <div class="is-row is-layer-head">
        <Pick
          label="Blend mode"
          hideLabel
          value={l?.blend ?? 'normal'}
          disabled={!l}
          options={[...(l?.kind === 'group' ? [['pass', 'Pass through'] as const] : []), ...BLENDS.map((b) => (b ? ([b.id, b.name] as const) : null))]}
          onChange={(v) => desk.act('blend', { value: v as Blend })}
        />
        <Num label="Opacity" value={Math.round((l?.opacity ?? 1) * 100)} min={0} max={100} unit="%" disabled={!l} onChange={(v) => desk.act('opacity', { value: v / 100 })} width={44} />
      </div>
      <div class="is-row is-lock-row">
        <Check label="Lock" on={!!l?.locked} disabled={!l} onChange={(locked) => l && st.change(l.id, locked ? 'Lock layer' : 'Unlock layer', (x) => ({ ...x, locked }))} />
        <Check
          label="Keep transparent"
          title="Painting changes only what is already there"
          on={!!l?.lockAlpha}
          disabled={l?.kind !== 'raster'}
          onChange={(lockAlpha) => l && st.change(l.id, 'Lock transparency', (x) => ({ ...x, lockAlpha }))}
        />
        <Check
          label="Clip"
          title="Show it only where the layer below is"
          on={!!l?.clip}
          disabled={!l || placeOf(st.doc.layers, l.id)?.at === 0}
          onChange={(clip) => l && st.change(l.id, clip ? 'Clip to below' : 'Unclip', (x) => ({ ...x, clip }))}
        />
      </div>
      <div class="is-layer-scroll" ref={list} data-testid="is-layers">
        {st.doc.layers.length ? (
          <LayerList desk={desk} layers={st.doc.layers} deep={0} over="" drag={drag} />
        ) : (
          <p class="tone-muted is-pad">No layers. Add one with the + below, or drop a picture here.</p>
        )}
      </div>
      <div class="is-row is-layer-foot">
        <IconButton sign="plus" label="New layer" onClick={() => desk.act('new-layer')} />
        <IconButton sign="folder" label="Group the chosen layers" onClick={() => desk.act('group')} />
        <IconButton sign="mask" label={st.selection ? 'Mask from the selection' : 'Add a mask'} off={!l || !!l.mask} onClick={() => desk.act('mask', { how: st.selection ? 'selection' : 'show' })} />
        <IconButton sign="adjust" label="New adjustment layer" onClick={() => onMenu('adjust')} />
        <IconButton sign="copy" label="Duplicate" off={!l} onClick={() => desk.act('duplicate')} />
        <span class="is-gap" />
        <IconButton sign="up" label="Move up" off={!l} onClick={() => step(desk, 1)} />
        <IconButton sign="down" label="Move down" off={!l} onClick={() => step(desk, -1)} />
        <IconButton sign="bin" label="Delete" off={!l} onClick={() => desk.act('delete')} />
      </div>
    </div>
  );
}
/** One place up or down in its list, or out of its group. */
export function step(desk: Desk, by: 1 | -1): void {
  const st = desk.studio;
  const l = st.active;
  const p = l && placeOf(st.doc.layers, l.id);
  if (!l || !p) return;
  const other = p.list[p.at + by];
  const next = other
    ? moveLayers(st.doc, [l.id], other.id, other.kind === 'group' && other.open ? 'into' : by > 0 ? 'above' : 'below')
    : p.parent
      ? moveLayers(st.doc, [l.id], p.parent.id, by > 0 ? 'above' : 'below')
      : st.doc;
  if (next !== st.doc) st.commit(by > 0 ? 'Layer up' : 'Layer down', next);
}

/* -------------------------------------------------------------------- properties -- */

let fontList: string[] = [];
export function FontPick({ value, onChange }: { value: string; onChange: (f: string) => void }) {
  const [list, setList] = useState(fontList);
  useEffect(() => {
    void fontFamilies().then((l) => {
      fontList = l;
      setList(l);
    });
  }, []);
  return (
    <div class="is-row">
      <Pick label="Font" value={value} options={(list.includes(value) ? list : [value, ...list]).map((f) => [f, f] as const)} onChange={onChange} />
      <button
        type="button"
        class="button button-small button-quiet"
        onClick={() =>
          attempt(async () => {
            const f = await pickFile('.ttf,.otf,.woff,.woff2');
            if (!f) return;
            const name = await useFontFile(f.name, (await readBinaryFile(f)).bytes);
            fontList = [name, ...fontList];
            setList(fontList);
            onChange(name);
          })
        }
      >
        Font file
      </button>
    </div>
  );
}
export function TextFields({ style, onChange, typing }: { style: TextStyle; onChange: (s: Partial<TextStyle>, done: boolean) => void; typing: boolean }) {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (typing) area.current?.focus();
  }, [typing]);
  return (
    <div class="is-params">
      <label class="is-text">
        <span>Text</span>
        <textarea ref={area} class="input" rows={3} value={style.text} data-testid="is-text" onInput={(e) => onChange({ text: e.currentTarget.value }, false)} />
      </label>
      <FontPick value={style.font} onChange={(font) => onChange({ font }, true)} />
      <Slide label="Size" value={style.size} min={4} max={800} unit="px" curve onChange={(size, d) => onChange({ size }, d)} />
      <div class="is-row">
        <Pick
          label="Weight"
          value={String(style.weight)}
          options={[
            ['100', 'Thin'],
            ['300', 'Light'],
            ['400', 'Regular'],
            ['500', 'Medium'],
            ['600', 'Semi bold'],
            ['700', 'Bold'],
            ['900', 'Black'],
          ]}
          onChange={(w) => onChange({ weight: Number(w) }, true)}
        />
        <ColourField label="Colour" value={style.colour} onChange={(colour, d) => onChange({ colour }, d)} />
      </div>
      <div class="is-row">
        <Check label="Italic" on={style.italic} onChange={(italic) => onChange({ italic }, true)} />
        <Check label="Underline" on={style.underline} onChange={(underline) => onChange({ underline }, true)} />
        <Check label="Strike" on={style.strike} onChange={(strike) => onChange({ strike }, true)} />
      </div>
      <div class="is-row">
        <Pick
          label="Align"
          value={style.align}
          options={[
            ['left', 'Left'],
            ['center', 'Centre'],
            ['right', 'Right'],
            ['justify', 'Justified'],
          ]}
          onChange={(align) => onChange({ align }, true)}
        />
        <Num label="Width" value={style.width} min={0} max={20000} unit="px" onChange={(width, d) => onChange({ width }, d)} width={56} />
      </div>
      <Slide label="Line height" value={style.leading} min={0.5} max={3} step={0.05} onChange={(leading, d) => onChange({ leading }, d)} />
      <Slide label="Letter spacing" value={style.tracking} min={-200} max={1000} step={5} onChange={(tracking, d) => onChange({ tracking }, d)} />
      <Slide label="Bend" value={style.arc} min={-100} max={100} unit="%" onChange={(arc, d) => onChange({ arc }, d)} />
      <div class="is-row">
        <Num label="Outline" value={style.outlineWidth} min={0} max={200} step={0.5} unit="px" onChange={(outlineWidth, d) => onChange({ outlineWidth }, d)} width={48} />
        <ColourField label="in" value={style.outline} onChange={(outline, d) => onChange({ outline }, d)} />
        <Check label="Upright" title="Letters below each other" on={style.vertical} onChange={(vertical) => onChange({ vertical }, true)} />
      </div>
    </div>
  );
}
export function ShapeFields({ style, onChange }: { style: ShapeStyle; onChange: (s: Partial<ShapeStyle>, done: boolean) => void }) {
  const line = style.form === 'line' || style.form === 'arrow';
  return (
    <div class="is-params">
      {!line && (
        <div class="is-row">
          <Check label="Fill" on={style.fill !== null} onChange={(on) => onChange({ fill: on ? '#2f81f7' : null, gradient: on ? style.gradient : null }, true)} />
          {style.fill !== null && !style.gradient && <ColourField label="Fill colour" hideLabel value={style.fill} onChange={(fill, d) => onChange({ fill }, d)} />}
          {style.fill !== null && (
            <Check
              label="Gradient"
              on={!!style.gradient}
              onChange={(on) =>
                onChange(
                  {
                    gradient: on
                      ? {
                          kind: 'linear',
                          stops: [
                            { at: 0, colour: style.fill ?? '#000000' },
                            { at: 1, colour: '#ffffff' },
                          ],
                        }
                      : null,
                  },
                  true,
                )
              }
            />
          )}
        </div>
      )}
      {style.gradient && !line && (
        <>
          <GradientEditor value={style.gradient.stops} onChange={(stops, d) => onChange({ gradient: { kind: style.gradient?.kind ?? 'linear', stops } }, d)} />
          <Slide label="Direction" value={style.angle} min={-180} max={180} unit="°" onChange={(angle, d) => onChange({ angle }, d)} />
        </>
      )}
      <div class="is-row">
        <Check label="Line" on={style.stroke !== null} onChange={(on) => onChange({ stroke: on ? '#000000' : null }, true)} />
        {style.stroke !== null && <ColourField label="Line colour" hideLabel value={style.stroke} onChange={(stroke, d) => onChange({ stroke }, d)} />}
        <Num label="Width" value={style.strokeWidth} min={0} max={500} step={0.5} unit="px" onChange={(strokeWidth, d) => onChange({ strokeWidth }, d)} width={48} />
      </div>
      {style.stroke !== null && (
        <div class="is-row">
          <Pick
            label="Dashes"
            value={style.dash}
            options={[
              ['solid', 'None'],
              ['dash', 'Dashes'],
              ['dot', 'Dots'],
            ]}
            onChange={(dash) => onChange({ dash }, true)}
          />
          <Pick
            label="Ends"
            value={style.cap}
            options={[
              ['butt', 'Flat'],
              ['round', 'Round'],
              ['square', 'Square'],
            ]}
            onChange={(cap) => onChange({ cap }, true)}
          />
        </div>
      )}
      {style.form === 'rect' && <Slide label="Round corners" value={style.radius} min={0} max={500} unit="px" curve onChange={(radius, d) => onChange({ radius }, d)} />}
      {(style.form === 'polygon' || style.form === 'star') && (
        <Slide label={style.form === 'star' ? 'Points' : 'Sides'} value={style.sides} min={3} max={24} onChange={(sides, d) => onChange({ sides }, d)} />
      )}
      {style.form === 'star' && <Slide label="Inner size" value={Math.round(style.inner * 100)} min={5} max={95} unit="%" onChange={(v, d) => onChange({ inner: v / 100 }, d)} />}
      {style.form !== 'path' && (
        <div class="is-row">
          <Num label="Size" value={style.width} min={1} max={20000} unit="×" onChange={(width, d) => onChange({ width }, d)} width={56} />
          <Num label="Height" hideLabel value={style.height} min={1} max={20000} unit="px" onChange={(height, d) => onChange({ height }, d)} width={56} />
        </div>
      )}
    </div>
  );
}

const EFFECTS: readonly (readonly [Effect['kind'], string, () => Effect])[] = [
  ['shadow', 'Shadow', () => ({ kind: 'shadow', on: true, blend: 'multiply', colour: '#000000', opacity: 60, angle: 120, distance: 8, spread: 0, size: 12 })],
  ['inner-shadow', 'Inner shadow', () => ({ kind: 'inner-shadow', on: true, blend: 'multiply', colour: '#000000', opacity: 60, angle: 120, distance: 5, spread: 0, size: 8 })],
  ['glow', 'Glow', () => ({ kind: 'glow', on: true, blend: 'screen', colour: '#ffe9a8', opacity: 80, spread: 0, size: 18 })],
  ['inner-glow', 'Inner glow', () => ({ kind: 'inner-glow', on: true, blend: 'screen', colour: '#ffe9a8', opacity: 80, spread: 0, size: 12 })],
  [
    'bevel',
    'Bevel',
    () => ({ kind: 'bevel', on: true, angle: 120, altitude: 30, depth: 100, size: 6, soften: 0, light: '#ffffff', dark: '#000000', lightOpacity: 70, darkOpacity: 60, form: 'inner' }),
  ],
  ['overlay', 'Colour over it', () => ({ kind: 'overlay', on: true, blend: 'normal', colour: '#2f81f7', opacity: 100 })],
  [
    'gradient',
    'Gradient over it',
    () => ({
      kind: 'gradient',
      on: true,
      blend: 'normal',
      gradient: {
        kind: 'linear',
        stops: [
          { at: 0, colour: '#000000' },
          { at: 1, colour: '#ffffff' },
        ],
      },
      angle: 90,
      scale: 100,
      opacity: 100,
    }),
  ],
  ['stroke', 'Outline', () => ({ kind: 'stroke', on: true, blend: 'normal', colour: '#ffffff', opacity: 100, size: 4, place: 'outside' })],
];
function EffectFields({ effect: e, onChange }: { effect: Effect; onChange: (e: Effect, done: boolean) => void }) {
  const put = (change: object, d: boolean) => onChange({ ...e, ...change } as Effect, d);
  return (
    <div class="is-params">
      {'colour' in e && (
        <div class="is-row">
          <ColourField label="Colour" value={e.colour} onChange={(colour, d) => put({ colour }, d)} />
          <Pick label="Blend" value={e.blend} options={BLENDS.map((b) => (b ? ([b.id, b.name] as const) : null))} onChange={(blend) => put({ blend }, true)} />
        </div>
      )}
      {'opacity' in e && <Slide label="Opacity" value={e.opacity} min={0} max={100} unit="%" onChange={(opacity, d) => put({ opacity }, d)} />}
      {e.kind === 'gradient' && (
        <>
          <GradientEditor value={e.gradient.stops} onChange={(stops, d) => put({ gradient: { ...e.gradient, stops } }, d)} />
          <Pick label="Kind" value={e.gradient.kind} options={KINDS} onChange={(kind) => put({ gradient: { ...e.gradient, kind } }, true)} />
          <Slide label="Scale" value={e.scale} min={10} max={400} unit="%" onChange={(scale, d) => put({ scale }, d)} />
        </>
      )}
      {'angle' in e && <Slide label="Angle" value={e.angle} min={-180} max={180} unit="°" onChange={(angle, d) => put({ angle }, d)} />}
      {e.kind === 'bevel' && (
        <>
          <Pick
            label="Kind"
            value={e.form}
            options={[
              ['inner', 'Inner bevel'],
              ['outer', 'Outer bevel'],
              ['emboss', 'Emboss'],
            ]}
            onChange={(form) => put({ form }, true)}
          />
          <Slide label="Height of the light" value={e.altitude} min={0} max={90} unit="°" onChange={(altitude, d) => put({ altitude }, d)} />
          <Slide label="Depth" value={e.depth} min={1} max={500} unit="%" onChange={(depth, d) => put({ depth }, d)} />
          <Slide label="Soften" value={e.soften} min={0} max={30} unit="px" onChange={(soften, d) => put({ soften }, d)} />
          <div class="is-row">
            <ColourField label="Light" value={e.light} onChange={(light, d) => put({ light }, d)} />
            <Num label="at" value={e.lightOpacity} min={0} max={100} unit="%" onChange={(lightOpacity, d) => put({ lightOpacity }, d)} width={44} />
            <ColourField label="Dark" value={e.dark} onChange={(dark, d) => put({ dark }, d)} />
            <Num label="at" value={e.darkOpacity} min={0} max={100} unit="%" onChange={(darkOpacity, d) => put({ darkOpacity }, d)} width={44} />
          </div>
        </>
      )}
      {'distance' in e && <Slide label="Distance" value={e.distance} min={0} max={300} unit="px" curve onChange={(distance, d) => put({ distance }, d)} />}
      {'spread' in e && <Slide label="Spread" value={e.spread} min={0} max={100} unit="%" onChange={(spread, d) => put({ spread }, d)} />}
      {'size' in e && <Slide label="Size" value={e.size} min={0} max={250} unit="px" curve onChange={(size, d) => put({ size }, d)} />}
      {e.kind === 'stroke' && (
        <Pick
          label="Place"
          value={e.place}
          options={[
            ['outside', 'Outside'],
            ['centre', 'Centre'],
            ['inside', 'Inside'],
          ]}
          onChange={(place) => put({ place }, true)}
        />
      )}
    </div>
  );
}
export const KINDS = [
  ['linear', 'Linear'],
  ['radial', 'Radial'],
  ['angle', 'Angle'],
  ['reflected', 'Reflected'],
  ['diamond', 'Diamond'],
] as const;

function Fold({
  title,
  on,
  onSwitch,
  onRemove,
  children,
  open: first = true,
}: {
  title: string;
  on?: boolean;
  onSwitch?: (on: boolean) => void;
  onRemove?: () => void;
  children: ComponentChildren;
  open?: boolean;
}) {
  const [open, setOpen] = useState(first);
  return (
    <section class="is-fold-box">
      <div class="is-fold-head">
        {onSwitch && <input type="checkbox" aria-label={`${title} on`} checked={on} onChange={(e) => onSwitch(e.currentTarget.checked)} />}
        <button type="button" class="is-fold-title" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span aria-hidden="true">{open ? '▾' : '▸'}</span> {title}
        </button>
        {onRemove && <IconButton sign="bin" label={`Remove ${title.toLowerCase()}`} onClick={onRemove} />}
      </div>
      {open && children}
    </section>
  );
}

export function PropertiesPanel({ desk, counts }: PanelProps & { counts: Counts | null }) {
  const st = desk.studio;
  const t = desk.trial;
  const l = st.now ? st.active : null;
  if (t)
    return (
      <div class="is-panel is-pad" data-testid="is-trial">
        <h2 class="is-title">{nameOf(t.effect)}</h2>
        <ParamFields params={paramsOf(t.effect)} values={t.values} counts={counts} onChange={(v) => desk.changeTrial(v)} />
        <Check label="Keep it changeable on the layer" on={desk.set.keep} onChange={(keep) => desk.put({ keep })} />
        <div class="is-row">
          <button type="button" class="button button-small button-primary" onClick={() => desk.applyTrial(desk.set.keep ? 'layer-filter' : 'pixels')}>
            Apply
          </button>
          <button type="button" class="button button-small" title="A layer that changes everything below it" onClick={() => desk.applyTrial('layer')}>
            As a layer
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => desk.stopTrial()}>
            Cancel
          </button>
          <button
            type="button"
            class="button button-small button-quiet"
            onPointerDown={() => desk.peek(true)}
            onPointerUp={() => desk.peek(false)}
            onPointerLeave={() => desk.peek(false)}
            title="Hold to see the picture without it"
          >
            Before
          </button>
        </div>
      </div>
    );
  if (!st.now || !l) return <p class="tone-muted is-pad">Choose a layer to see what can be set.</p>;
  const change = (name: string, f: (x: Layer) => Layer, merge?: string) => st.change(l.id, name, f, merge);
  const setFilters = (filters: LayerFilter[], merge?: string) => change('Filter', (x) => ({ ...x, filters }), merge);
  const setEffects = (effects: Effect[], merge?: string) => change('Effect', (x) => ({ ...x, effects }), merge);
  const mask = l.mask;
  return (
    <div class="is-panel is-pad" key={l.id}>
      <h2 class="is-title">{l.name}</h2>
      {l.kind === 'adjust' && (
        <ParamFields params={paramsOf(l.effect)} values={l.values} counts={counts} onChange={(values: Values) => change(nameOf(l.effect), (x) => ({ ...x, values }) as Layer, 'values')} />
      )}
      {l.kind === 'text' && (
        <TextFields
          style={l.style}
          typing={desk.typing === l.id}
          onChange={(s) => {
            change(
              'Text',
              (x) => ({ ...x, name: s.text !== undefined ? s.text.replace(/\s+/g, ' ').slice(0, 40) || 'Text' : x.name, style: { ...(x as { style: TextStyle }).style, ...s } }) as Layer,
              `text ${Object.keys(s)[0]}`,
            );
            const { text: _, ...rest } = s;
            if (Object.keys(rest).length) desk.put({ text: { ...desk.set.text, ...rest }, ...(rest.colour ? { fore: rest.colour } : {}) });
          }}
        />
      )}
      {l.kind === 'shape' && (
        <ShapeFields
          style={l.shape}
          onChange={(s) => {
            change('Shape', (x) => ({ ...x, shape: { ...(x as { shape: ShapeStyle }).shape, ...s } }) as Layer, `shape ${Object.keys(s)[0]}`);
            const { width: _w, height: _h, ...rest } = s;
            desk.put({ shape: { ...desk.set.shape, ...rest } });
          }}
        />
      )}
      {l.kind === 'fill' && <FillFields layer={l} change={(s, merge) => change('Fill', (x) => ({ ...x, ...s }) as Layer, merge)} />}
      {l.kind === 'raster' && (
        <p class="tone-muted">
          {l.matrix ? 'A smart layer: its pixels stay as they are, however it is sized or turned.' : `${bitmap(l.bitmap).width} × ${bitmap(l.bitmap).height} pixels at ${l.x}, ${l.y}`}
        </p>
      )}
      {mask && (
        <Fold title="Mask">
          <div class="is-params">
            <div class="is-row">
              <Check label="On" on={mask.on} onChange={(on) => change('Mask on or off', (x) => ({ ...x, mask: x.mask && { ...x.mask, on } }))} />
              <Check label="Moves with the layer" on={mask.linked} onChange={(linked) => change('Link mask', (x) => ({ ...x, mask: x.mask && { ...x.mask, linked } }))} />
            </div>
            <div class="is-row">
              <button type="button" class="button button-small" onClick={() => desk.act('invert-mask')}>
                Invert
              </button>
              <button type="button" class="button button-small" onClick={() => st.select(bitmap(mask.bitmap).data.slice(), 'new', 'Mask to selection')}>
                To selection
              </button>
              {l.kind === 'raster' && !l.matrix && (
                <button type="button" class="button button-small" onClick={() => desk.act('unmask', { apply: true })}>
                  Apply
                </button>
              )}
              <button type="button" class="button button-small button-quiet" onClick={() => desk.act('unmask')}>
                Remove
              </button>
            </div>
          </div>
        </Fold>
      )}
      {l.filters.map((f, i) => (
        <Fold
          key={f.id}
          title={nameOf(f.effect)}
          on={f.on}
          onSwitch={(on) => setFilters(l.filters.map((x) => (x.id === f.id ? { ...x, on } : x)))}
          onRemove={() => setFilters(l.filters.filter((x) => x.id !== f.id))}
          open={i === l.filters.length - 1}
        >
          <ParamFields
            params={paramsOf(f.effect)}
            values={f.values}
            counts={counts}
            onChange={(values) =>
              setFilters(
                l.filters.map((x) => (x.id === f.id ? { ...x, values } : x)),
                `filter ${f.id}`,
              )
            }
          />
        </Fold>
      ))}
      {l.effects.map((e, i) => (
        <Fold
          key={`${e.kind}-${i}`}
          title={EFFECTS.find(([k]) => k === e.kind)?.[1] ?? e.kind}
          on={e.on}
          onSwitch={(on) => setEffects(l.effects.map((x, j) => (j === i ? { ...x, on } : x)))}
          onRemove={() => setEffects(l.effects.filter((_, j) => j !== i))}
          open={i === l.effects.length - 1}
        >
          <EffectFields
            effect={e}
            onChange={(next) =>
              setEffects(
                l.effects.map((x, j) => (j === i ? next : x)),
                `effect ${i}`,
              )
            }
          />
        </Fold>
      ))}
      <div class="is-row">
        {l.kind !== 'adjust' && (
          <Pick
            label="Add an effect"
            hideLabel
            value=""
            options={[['', 'Add an effect…'], ...EFFECTS.map(([k, n]) => [k, n] as const)]}
            onChange={(k) => {
              const made = EFFECTS.find(([x]) => x === k)?.[2]();
              if (made) setEffects([...l.effects, made]);
            }}
          />
        )}
        <Pick
          label="Add a filter"
          hideLabel
          value=""
          options={[['', 'Add a filter…'], ...ADJUSTMENTS.map((a) => [a.id, a.name] as const), null, ...FILTERS.map((f) => [f.id, f.name] as const)]}
          onChange={(id) => id && setFilters([...l.filters, { id: Math.random().toString(36).slice(2), effect: id, values: defaults(paramsOf(id)), on: true, mask: null }])}
        />
      </div>
      <div class="is-row">
        <Pick
          label="Mark"
          value={l.tag}
          options={[
            ['', 'No colour'],
            ['#e5534b', 'Red'],
            ['#d29922', 'Orange'],
            ['#e3b341', 'Yellow'],
            ['#46a758', 'Green'],
            ['#4c8df6', 'Blue'],
            ['#986ee2', 'Violet'],
          ]}
          onChange={(tag) => change('Mark layer', (x) => ({ ...x, tag }))}
        />
      </div>
    </div>
  );
}
function FillFields({ layer: l, change }: { layer: FillLayer; change: (s: Partial<FillLayer>, merge?: string) => void }) {
  return (
    <div class="is-params">
      <div class="is-row">
        {!l.gradient && <ColourField label="Colour" value={l.colour} onChange={(colour) => change({ colour }, 'colour')} />}
        <Check
          label="Gradient"
          on={!!l.gradient}
          onChange={(on) =>
            change({
              gradient: on
                ? {
                    kind: 'linear',
                    stops: [
                      { at: 0, colour: l.colour },
                      { at: 1, colour: '#ffffff' },
                    ],
                  }
                : null,
            })
          }
        />
      </div>
      {l.gradient && (
        <>
          <GradientEditor value={l.gradient.stops} onChange={(stops) => change({ gradient: { kind: l.gradient?.kind ?? 'linear', stops } }, 'stops')} />
          <Pick label="Kind" value={l.gradient.kind} options={KINDS} onChange={(kind) => change({ gradient: { stops: l.gradient?.stops ?? [], kind } })} />
          <Slide label="Angle" value={l.angle} min={-180} max={180} unit="°" onChange={(angle) => change({ angle }, 'angle')} />
          <Slide label="Scale" value={l.scale} min={10} max={400} unit="%" onChange={(scale) => change({ scale }, 'scale')} />
        </>
      )}
    </div>
  );
}

/* ----------------------------------------------------- history, selections, frames -- */

export function HistoryPanel({ desk }: PanelProps) {
  const s = desk.studio.now;
  if (!s) return null;
  return (
    <div class="is-panel">
      <ol class="is-history" data-testid="is-history">
        {s.steps.map((x, i) => (
          <li key={i} class={i > s.at ? 'is-undone' : ''}>
            <button type="button" aria-current={i === s.at ? 'step' : undefined} onClick={() => desk.studio.jump(i)}>
              {x.name}
            </button>
            <button
              type="button"
              class="is-from"
              aria-pressed={desk.historyFrom === i}
              aria-label={`The history brush paints with “${x.name}”`}
              title="The history brush paints with this step"
              onClick={() => {
                desk.historyFrom = i;
                desk.tell();
              }}
            >
              <Sign name="history" size={13} />
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function SelectionsPanel({ desk }: PanelProps) {
  const st = desk.studio;
  const [name, setName] = useState('');
  if (!st.now) return null;
  const { channels, paths, guides } = st.doc;
  return (
    <div class="is-panel is-pad">
      <h2 class="is-title">Kept selections</h2>
      <form
        class="is-row"
        onSubmit={(e) => {
          e.preventDefault();
          desk.keepSelection(name.trim() || `Selection ${channels.length + 1}`);
          setName('');
        }}
      >
        <input class="input" aria-label="Name for the selection" placeholder={`Selection ${channels.length + 1}`} value={name} onInput={(e) => setName(e.currentTarget.value)} />
        <button type="submit" class="button button-small" disabled={!st.selection}>
          Keep
        </button>
      </form>
      <ul class="is-list">
        {channels.map((c) => (
          <li key={c.id}>
            <span>{c.name}</span>
            {(['new', 'add', 'subtract', 'intersect'] as const).map((how) => (
              <button key={how} type="button" class="button button-small button-quiet" onClick={() => st.select(bitmap(c.bitmap).data.slice(), how, 'Kept selection')}>
                {{ new: 'Use', add: 'Add', subtract: 'Take away', intersect: 'Overlap' }[how]}
              </button>
            ))}
            <IconButton sign="bin" label={`Forget ${c.name}`} onClick={() => st.commit('Forget selection', { ...st.doc, channels: channels.filter((x) => x.id !== c.id) })} />
          </li>
        ))}
      </ul>
      <h2 class="is-title">Kept paths</h2>
      <ul class="is-list">
        {paths.map((p) => (
          <li key={p.id}>
            <span>{p.name}</span>
            <button
              type="button"
              class="button button-small button-quiet"
              onClick={() => {
                desk.use('pen');
                desk.path = p.path;
                desk.tell();
              }}
            >
              Edit
            </button>
            <IconButton sign="bin" label={`Forget ${p.name}`} onClick={() => st.commit('Forget path', { ...st.doc, paths: paths.filter((x) => x.id !== p.id) })} />
          </li>
        ))}
        {!paths.length && <li class="tone-muted">Draw one with the Pen, then choose Keep in the bar above the picture.</li>}
      </ul>
      <h2 class="is-title">Guides</h2>
      <div class="is-row">
        <button type="button" class="button button-small" onClick={() => st.commit('Guide', { ...st.doc, guides: [...guides, { axis: 'x', at: Math.round(st.doc.width / 2) }] })}>
          Upright
        </button>
        <button type="button" class="button button-small" onClick={() => st.commit('Guide', { ...st.doc, guides: [...guides, { axis: 'y', at: Math.round(st.doc.height / 2) }] })}>
          Level
        </button>
      </div>
      <ul class="is-list">
        {guides.map((g, i) => (
          <li key={i}>
            <Num
              label={g.axis === 'x' ? 'Upright at' : 'Level at'}
              value={g.at}
              unit="px"
              onChange={(at) => st.commit('Guide', { ...st.doc, guides: guides.map((x, j) => (j === i ? { ...x, at } : x)) }, { merge: `guide ${i}`, changed: { x: 0, y: 0, w: 1, h: 1 } })}
              width={60}
            />
            <IconButton sign="bin" label="Remove the guide" onClick={() => st.commit('Guide', { ...st.doc, guides: guides.filter((_, j) => j !== i) })} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HistogramBox({ counts, colour, position }: { counts: Counts | null; colour: string | null; position: { x: number; y: number } | null }) {
  return (
    <div class="is-info">
      <Histogram counts={counts} channel="colours" height={56} />
      <p class="is-where">
        <span class="is-dot" style={{ background: colour ?? 'transparent' }} />
        {position ? `${Math.floor(position.x)}, ${Math.floor(position.y)}` : ' '} {colour ?? ''}
      </p>
    </div>
  );
}

/** A film from the layers: each layer of the first level is one frame. */
export function FramesPanel({ desk, onExport }: PanelProps & { onExport: () => void }) {
  const st = desk.studio;
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const doc = st.now?.doc;
  const frames = doc?.frames ?? [];
  const only = (id: string) => (doc ? { ...doc, layers: doc.layers.map((l) => (frames.some((f) => f.layer === l.id) ? { ...l, visible: l.id === id } : l)) as Layer[] } : null);
  useEffect(() => {
    if (!playing || !frames.length) return;
    let live = true;
    let i = at;
    let timer = 0;
    const next = () => {
      if (!live) return;
      const f = frames[i % frames.length];
      setAt(i % frames.length);
      st.try(only(f.layer));
      i++;
      timer = window.setTimeout(next, Math.max(20, f.ms));
    };
    next();
    return () => {
      live = false;
      clearTimeout(timer);
      st.try(null);
    };
  }, [playing, doc]);
  if (!doc) return null;
  const put = (list: typeof frames, name = 'Frames', merge?: string) => st.commit(name, { ...doc, frames: list }, { merge });
  return (
    <div class="is-panel is-pad">
      <h2 class="is-title">Frames of a film</h2>
      {!frames.length ? (
        <>
          <p class="tone-muted">Every layer becomes one frame, the lowest first. Layers that should always be seen can stay out of the list.</p>
          <button type="button" class="button button-small" disabled={doc.layers.length < 2} onClick={() => put(doc.layers.map((l) => ({ layer: l.id, ms: 100 })))}>
            Make frames from the layers
          </button>
        </>
      ) : (
        <>
          <div class="is-row">
            <button type="button" class="button button-small" onClick={() => setPlaying(!playing)}>
              {playing ? 'Stop' : 'Play'}
            </button>
            <Num
              label="Each"
              value={frames[0].ms}
              min={20}
              max={60000}
              step={10}
              unit="ms"
              onChange={(ms) =>
                put(
                  frames.map((f) => ({ ...f, ms })),
                  'Frame time',
                  'all',
                )
              }
              width={56}
            />
            <button type="button" class="button button-small" onClick={onExport}>
              Export the film
            </button>
            <button
              type="button"
              class="button button-small button-quiet"
              onClick={() => {
                setPlaying(false);
                put([]);
              }}
            >
              No film
            </button>
          </div>
          <ol class="is-frames">
            {frames.map((f, i) => {
              const l = findLayer(doc.layers, f.layer);
              return (
                <li key={f.layer} class={at === i ? 'is-now' : ''}>
                  <button
                    type="button"
                    onClick={() => {
                      setAt(i);
                      const d = only(f.layer);
                      if (d) st.commit('Show frame', d, { merge: 'frame' });
                      st.activate([f.layer]);
                    }}
                  >
                    {i + 1}. {l?.name ?? 'gone'}
                  </button>
                  <Num
                    label={`Time of frame ${i + 1}`}
                    hideLabel
                    value={f.ms}
                    min={20}
                    max={60000}
                    step={10}
                    unit="ms"
                    onChange={(ms) =>
                      put(
                        frames.map((x, j) => (j === i ? { ...x, ms } : x)),
                        'Frame time',
                        `f${i}`,
                      )
                    }
                    width={52}
                  />
                  <IconButton sign="up" label="Earlier" off={i === 0} onClick={() => put(frames.map((x, j) => (j === i ? frames[i - 1] : j === i - 1 ? f : x)))} />
                  <IconButton sign="bin" label="Take out of the film" onClick={() => put(frames.filter((_, j) => j !== i))} />
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------------- actions -- */

const WORDS: Record<string, string> = {
  effect: 'Effect',
  'effect-layer': 'Effect layer',
  fill: 'Fill',
  clear: 'Clear',
  size: 'Image size',
  canvas: 'Canvas size',
  turn: 'Turn',
  trim: 'Trim',
  flatten: 'Flatten',
  stamp: 'Merged copy',
  'new-layer': 'New layer',
  'fill-layer': 'Fill layer',
  duplicate: 'Duplicate',
  delete: 'Delete layer',
  merge: 'Merge',
  group: 'Group',
  ungroup: 'Ungroup',
  rasterise: 'To pixels',
  smart: 'Smart layer',
  mask: 'Add mask',
  unmask: 'Remove mask',
  'invert-mask': 'Invert mask',
  'select-all': 'Select all',
  deselect: 'Deselect',
  'invert-selection': 'Invert selection',
  reshape: 'Change selection',
  'select-layer': 'Select layer',
  opacity: 'Opacity',
  blend: 'Blend mode',
  text: 'Text',
  'copy-layer': 'Layer from copy',
};
export function sayAct(a: Act): string {
  const v = a.args;
  if (a.id === 'effect' || a.id === 'effect-layer') return `${nameOf(String(v.effect))}${a.id === 'effect-layer' ? ' (layer)' : ''}`;
  if (a.id === 'size')
    return v.how === 'percent'
      ? `Size ${v.percent} %`
      : v.how === 'fit'
        ? `Fit into ${v.width} × ${v.height}`
        : v.how === 'width'
          ? `Width ${v.width}`
          : v.how === 'height'
            ? `Height ${v.height}`
            : `Size ${v.width} × ${v.height}`;
  if (a.id === 'turn') return { right: 'Turn right', left: 'Turn left', half: 'Turn half round', across: 'Mirror left to right', down: 'Mirror top to bottom' }[String(v.how)] ?? 'Turn';
  if (a.id === 'opacity') return `Opacity ${Math.round(Number(v.value) * 100)} %`;
  if (a.id === 'text') return `Text “${(v.style as { text?: string } | undefined)?.text ?? ''}”`;
  return WORDS[a.id] ?? a.id;
}
export function ActionsPanel({ desk, scripts, onScripts, onBatch }: PanelProps & { scripts: readonly Script[]; onScripts: (s: Script[]) => void; onBatch: (s: Script) => void }) {
  const [open, setOpen] = useState('');
  const rec = desk.recording;
  return (
    <div class="is-panel is-pad">
      <h2 class="is-title">Actions</h2>
      <p class="tone-muted">Record what you do through the menus and panels, then do it again on this or on many pictures. Strokes of a brush are not recorded.</p>
      <div class="is-row">
        {rec ? (
          <button
            type="button"
            class="button button-small button-primary"
            onClick={() => {
              const made: Script = { id: Math.random().toString(36).slice(2), name: `Action ${scripts.length + 1}`, acts: rec };
              desk.recording = null;
              if (rec.length) onScripts([...scripts, made]);
              setOpen(made.id);
              desk.tell();
            }}
          >
            Stop recording ({rec.length})
          </button>
        ) : (
          <button
            type="button"
            class="button button-small"
            disabled={!desk.open}
            onClick={() => {
              desk.recording = [];
              desk.tell();
            }}
          >
            Record
          </button>
        )}
      </div>
      <ul class="is-list is-scripts">
        {scripts.map((s) => (
          <li key={s.id}>
            <div class="is-row">
              <button type="button" class="is-fold" aria-expanded={open === s.id} aria-label={`Steps of ${s.name}`} onClick={() => setOpen(open === s.id ? '' : s.id)}>
                {open === s.id ? '▾' : '▸'}
              </button>
              <input class="input" aria-label="Name of the action" value={s.name} onInput={(e) => onScripts(scripts.map((x) => (x.id === s.id ? { ...x, name: e.currentTarget.value } : x)))} />
              <button
                type="button"
                class="button button-small"
                disabled={!desk.open || !!rec}
                onClick={() => {
                  for (const a of s.acts) desk.act(a.id, a.args);
                }}
              >
                Do it
              </button>
              <button type="button" class="button button-small" onClick={() => onBatch(s)}>
                Many
              </button>
              <IconButton sign="bin" label={`Delete ${s.name}`} onClick={() => onScripts(scripts.filter((x) => x.id !== s.id))} />
            </div>
            {open === s.id && (
              <ol class="is-acts">
                {s.acts.map((a, i) => (
                  <li key={i}>
                    {sayAct(a)}
                    <IconButton sign="bin" label="Remove this step" onClick={() => onScripts(scripts.map((x) => (x.id === s.id ? { ...x, acts: x.acts.filter((_, j) => j !== i) } : x)))} />
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
