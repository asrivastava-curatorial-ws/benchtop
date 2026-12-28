/** The bar above the picture: what the tool in use can be told. */
import type { Tip } from '../../lib/image-studio/brush';
import { tracePath } from '../../lib/image-studio/draw';
import { apply, boundsOf, chain, shift, turned } from '../../lib/image-studio/matrix';
import { BLENDS, findLayer, newId } from '../../lib/image-studio/model';
import { type Combine, pathMask } from '../../lib/image-studio/select';
import type { Desk, ToolId } from './_is-desk';
import { FontPick, KINDS } from './_is-panels';
import { ColourField, cssGradient, GRADIENTS } from './_is-parts';
import { type Hands, hasTip } from './_is-tools';
import { Segmented } from './_shared';
import { Check, Num, Pick } from './_studio';

const BLEND_LIST = BLENDS.map((b) => (b ? ([b.id, b.name] as const) : null));
const HOW = [
  { value: 'new', label: 'New' },
  { value: 'add', label: 'Add' },
  { value: 'subtract', label: 'Take away' },
  { value: 'intersect', label: 'Overlap' },
] as const;
const RATIOS = [
  ['free', 'Free'],
  ['as-is', 'As the picture'],
  ['1:1', '1 : 1'],
  ['5:4', '5 : 4'],
  ['4:3', '4 : 3'],
  ['3:2', '3 : 2'],
  ['16:9', '16 : 9'],
  ['21:9', '21 : 9'],
  ['2:3', '2 : 3'],
  ['3:4', '3 : 4'],
  ['9:16', '9 : 16'],
  ['210:297', 'A4, upright'],
  ['297:210', 'A4, level'],
  ['35:45', 'Passport photo'],
] as const;

function TipFields({ desk, brush }: { desk: Desk; brush: boolean }) {
  const t = desk.tip;
  const put = (c: Partial<Tip>) => desk.putTip(c);
  return (
    <>
      <Num label="Size" value={t.size} min={1} max={2000} unit="px" onChange={(size) => put({ size })} width={48} />
      {brush && <Num label="Hardness" value={t.hardness} min={0} max={100} unit="%" onChange={(hardness) => put({ hardness })} width={40} />}
      <Num label="Strength" value={t.opacity} min={1} max={100} unit="%" onChange={(opacity) => put({ opacity })} width={40} />
      {brush && (
        <details class="is-more">
          <summary class="button button-small">Brush form</summary>
          <div class="is-popover">
            <Pick
              label="Tip"
              value={t.form}
              options={[['round', 'Round'], ['square', 'Square'], ['spray', 'Spray'], ['chalk', 'Chalk'], ['bristle', 'Bristle'], ...(t.own ? ([['own', 'My own']] as const) : [])]}
              onChange={(form) => put({ form })}
            />
            <Num label="Flow" value={t.flow} min={1} max={100} unit="%" onChange={(flow) => put({ flow })} width={44} />
            <Num label="Spacing" value={t.spacing} min={1} max={400} unit="%" onChange={(spacing) => put({ spacing })} width={44} />
            <Num label="Angle" value={t.angle} min={-180} max={180} unit="°" onChange={(angle) => put({ angle })} width={44} />
            <Num label="Roundness" value={t.roundness} min={5} max={100} unit="%" onChange={(roundness) => put({ roundness })} width={44} />
            <Num label="Scatter" value={t.scatter} min={0} max={200} unit="%" onChange={(scatter) => put({ scatter })} width={44} />
            <Num label="Vary size" value={t.jitterSize} min={0} max={100} unit="%" onChange={(jitterSize) => put({ jitterSize })} width={44} />
            <Num label="Vary angle" value={t.jitterAngle} min={0} max={100} unit="%" onChange={(jitterAngle) => put({ jitterAngle })} width={44} />
            <Num label="Vary colour" value={t.jitterHue} min={0} max={100} unit="%" onChange={(jitterHue) => put({ jitterHue })} width={44} />
            <Num label="Steady hand" value={t.smooth} min={0} max={100} unit="%" onChange={(smooth) => put({ smooth })} width={44} />
            <Check label="Turn with the way" on={t.follow} onChange={(follow) => put({ follow })} />
            <Check label="Pen pressure changes the size" on={t.penSize} onChange={(penSize) => put({ penSize })} />
            <Check label="Pen pressure changes the strength" on={t.penOpacity} onChange={(penOpacity) => put({ penOpacity })} />
          </div>
        </details>
      )}
    </>
  );
}

function PlacingFields({ desk, hands }: { desk: Desk; hands: Hands }) {
  const p = desk.placing;
  if (!p) return null;
  const q = p.quad;
  const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const c = { x: (q[0].x + q[2].x) / 2, y: (q[0].y + q[2].y) / 2 };
  const b = boundsOf(q);
  const [w, h] = [far(q[0], q[1]), far(q[0], q[3])];
  const angle = (Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x) * 180) / Math.PI;
  const sized = (kx: number, ky: number) => {
    const t = turned(angle);
    const back = turned(-angle);
    desk.changeQuad(chain(shift(c.x, c.y), t, [kx, 0, 0, 0, ky, 0, 0, 0, 1], back, shift(-c.x, -c.y)));
  };
  return (
    <>
      <Num label="X" value={Math.round(b.x * 10) / 10} step={1} onChange={(v) => desk.changeQuad(shift(v - b.x, 0))} width={52} />
      <Num label="Y" value={Math.round(b.y * 10) / 10} step={1} onChange={(v) => desk.changeQuad(shift(0, v - b.y))} width={52} />
      <Num label="Width" value={Math.round(w * 10) / 10} min={0.1} step={1} unit="px" onChange={(v) => sized(v / w, 1)} width={56} />
      <Num label="Height" value={Math.round(h * 10) / 10} min={0.1} step={1} unit="px" onChange={(v) => sized(1, v / h)} width={56} />
      <Num
        label="Size"
        value={Math.round((w / Math.max(0.01, far(p.from[0], p.from[1]))) * 1000) / 10}
        min={0.1}
        step={0.1}
        unit="%"
        onChange={(v) => {
          const k = (v / 100) * (far(p.from[0], p.from[1]) / w);
          sized(k, k);
        }}
        width={52}
      />
      <Num label="Angle" value={Math.round(angle * 10) / 10} step={0.1} unit="°" onChange={(v) => desk.changeQuad(chain(shift(c.x, c.y), turned(v - angle), shift(-c.x, -c.y)))} width={48} />
      <Pick
        label="Corners"
        hideLabel
        value={hands.placeMode}
        options={[
          ['free', 'Size and turn'],
          ['distort', 'Distort'],
          ['perspective', 'Perspective'],
        ]}
        onChange={(m) => {
          hands.placeMode = m;
          desk.tell();
        }}
      />
      <button type="button" class="button button-small" onClick={() => desk.changeQuad([-1, 0, 2 * c.x, 0, 1, 0, 0, 0, 1])}>
        Mirror ↔
      </button>
      <button type="button" class="button button-small" onClick={() => desk.changeQuad([1, 0, 0, 0, -1, 2 * c.y, 0, 0, 1])}>
        Mirror ↕
      </button>
      <button type="button" class="button button-small button-primary" onClick={() => desk.place()}>
        Done
      </button>
      <button type="button" class="button button-small button-quiet" onClick={() => desk.leave()}>
        Cancel
      </button>
    </>
  );
}

const SELECTS: readonly ToolId[] = ['marquee', 'lasso', 'wand', 'quick'];

export function OptionsBar({ desk, hands }: { desk: Desk; hands: Hands }) {
  const { set, tool, studio: st } = desk;
  if (desk.placing) return <PlacingFields desk={desk} hands={hands} />;
  const paints = ['brush', 'pencil', 'eraser', 'clone', 'heal', 'spot', 'history', 'tone', 'focus', 'smudge', 'recolour'].includes(tool);
  const all = <Check label="All layers" title="Look at everything that is seen, not at this layer alone" on={set.all} onChange={(v) => desk.put({ all: v })} />;
  return (
    <>
      {SELECTS.includes(tool) && (
        <Segmented
          label="A new selection"
          value={hands.how}
          choices={HOW}
          onChange={(v: Combine) => {
            hands.how = v;
            desk.tell();
          }}
        />
      )}
      {tool === 'move' && (
        <>
          <Check label="Choose the layer by clicking" on={set.autoSelect} onChange={(autoSelect) => desk.put({ autoSelect })} />
          <Check label="Show handles" on={set.box} onChange={(box) => desk.put({ box })} />
          <Check label="Snap" on={set.snap} onChange={(snap) => desk.put({ snap })} />
          <Align desk={desk} />
        </>
      )}
      {tool === 'marquee' && (
        <>
          <Pick
            label="Form"
            hideLabel
            value={set.marquee}
            options={[
              ['rect', 'Box'],
              ['ellipse', 'Ellipse'],
            ]}
            onChange={(marquee) => desk.put({ marquee })}
          />
          <Pick
            label="Size"
            hideLabel
            value={set.marqueeStyle}
            options={[
              ['free', 'Any size'],
              ['ratio', 'Proportions'],
              ['fixed', 'Fixed size'],
            ]}
            onChange={(marqueeStyle) => desk.put({ marqueeStyle })}
          />
          {set.marqueeStyle !== 'free' && (
            <>
              <Num label="Width" value={set.marqueeW} min={1} onChange={(marqueeW) => desk.put({ marqueeW })} width={52} />
              <Num label="Height" value={set.marqueeH} min={1} onChange={(marqueeH) => desk.put({ marqueeH })} width={52} />
            </>
          )}
        </>
      )}
      {tool === 'lasso' && (
        <Pick
          label="Kind"
          hideLabel
          value={set.lasso}
          options={[
            ['free', 'Free hand'],
            ['polygon', 'Corners'],
            ['magnetic', 'Magnetic'],
          ]}
          onChange={(lasso) => {
            hands.dropLasso();
            desk.put({ lasso });
          }}
        />
      )}
      {tool === 'quick' && <Num label="Size" value={desk.tip.size} min={1} max={1000} unit="px" onChange={(size) => desk.putTip({ size })} width={48} />}
      {(tool === 'wand' || tool === 'bucket' || tool === 'recolour') && <Num label="Tolerance" value={set.tolerance} min={0} max={255} onChange={(tolerance) => desk.put({ tolerance })} width={44} />}
      {(tool === 'wand' || tool === 'bucket') && <Check label="Joined only" on={set.joined} onChange={(joined) => desk.put({ joined })} />}
      {['lasso', 'marquee'].includes(tool) && <Num label="Feather" value={set.feather} min={0} max={250} step={0.5} unit="px" onChange={(feather) => desk.put({ feather })} width={44} />}
      {SELECTS.includes(tool) && tool !== 'quick' && <Check label="Soft edge" on={set.soft} onChange={(soft) => desk.put({ soft })} />}
      {paints && <TipFields desk={desk} brush={tool !== 'pencil'} />}
      {(tool === 'brush' || tool === 'pencil' || tool === 'clone') && <Pick label="Blend" value={set.blend} options={BLEND_LIST} onChange={(blend) => desk.put({ blend })} />}
      {tool === 'tone' && (
        <>
          <Pick
            label="Do"
            value={set.tone}
            options={[
              ['dodge', 'Lighten'],
              ['burn', 'Darken'],
              ['saturate', 'Stronger colour'],
              ['desaturate', 'Weaker colour'],
            ]}
            onChange={(tone) => desk.put({ tone })}
          />
          {(set.tone === 'dodge' || set.tone === 'burn') && (
            <Pick
              label="In"
              value={set.range}
              options={[
                ['shadows', 'Shadows'],
                ['midtones', 'Middle tones'],
                ['highlights', 'Highlights'],
              ]}
              onChange={(range) => desk.put({ range })}
            />
          )}
        </>
      )}
      {tool === 'focus' && (
        <Pick
          label="Do"
          value={set.focus}
          options={[
            ['blur', 'Blur'],
            ['sharpen', 'Sharpen'],
          ]}
          onChange={(focus) => desk.put({ focus })}
        />
      )}
      {tool === 'warp' && (
        <>
          <Pick
            label="Do"
            value={set.warp}
            options={[
              ['push', 'Push'],
              ['grow', 'Swell'],
              ['shrink', 'Shrink'],
              ['twist', 'Twist left'],
              ['untwist', 'Twist right'],
              ['restore', 'Put back'],
            ]}
            onChange={(warp) => desk.put({ warp })}
          />
          <TipFields desk={desk} brush={false} />
        </>
      )}
      {(tool === 'clone' || tool === 'heal') && <Check label="Keep the distance" title="The next stroke goes on beside the last" on={set.aligned} onChange={(aligned) => desk.put({ aligned })} />}
      {(tool === 'clone' || tool === 'heal') && <span class="tone-muted">{desk.source ? 'Copies from the cross' : 'Alt and a click sets the source'}</span>}
      {['quick', 'wand', 'bucket', 'clone', 'heal', 'spot'].includes(tool) && all}
      {tool === 'redeye' && <Num label="Pupil" value={set.tips.spot?.size ?? 30} min={4} max={400} unit="px" onChange={(size) => desk.putTip({ size }, 'spot')} width={48} />}
      {tool === 'history' && <span class="tone-muted">Paints with “{st.now?.steps[desk.historyFrom]?.name ?? 'Open'}”; choose another step in History</span>}
      {tool === 'crop' && (
        <>
          <Pick
            label="Proportions"
            value={RATIOS.some(([r]) => r === set.cropRatio) ? set.cropRatio : 'free'}
            options={RATIOS}
            onChange={(cropRatio) => {
              desk.put({ cropRatio });
              desk.startCrop();
              desk.tell();
            }}
          />
          <Pick
            label="Lines"
            value={set.cropGrid}
            options={[
              ['none', 'None'],
              ['thirds', 'Thirds'],
              ['golden', 'Golden ratio'],
              ['fine', 'Fine'],
            ]}
            onChange={(cropGrid) => desk.put({ cropGrid })}
          />
          <Check
            label="Free corners"
            title="Puts something seen at an angle straight"
            on={set.cropFree}
            onChange={(cropFree) => {
              desk.put({ cropFree });
              desk.startCrop();
              desk.tell();
            }}
          />
          <Check label="Cut off for good" on={set.cropDrop} onChange={(cropDrop) => desk.put({ cropDrop })} />
          {desk.crop && (
            <span class="is-size-now">
              {Math.round(Math.hypot(desk.crop.quad[1].x - desk.crop.quad[0].x, desk.crop.quad[1].y - desk.crop.quad[0].y))} ×{' '}
              {Math.round(Math.hypot(desk.crop.quad[3].x - desk.crop.quad[0].x, desk.crop.quad[3].y - desk.crop.quad[0].y))}
            </span>
          )}
          <button type="button" class="button button-small button-primary" disabled={!desk.crop} onClick={() => desk.doCrop()}>
            Crop
          </button>
        </>
      )}
      {tool === 'pick' && (
        <Pick
          label="Average of"
          value={String(set.pickSize)}
          options={[
            ['1', 'one pixel'],
            ['3', '3 × 3'],
            ['5', '5 × 5'],
            ['11', '11 × 11'],
            ['31', '31 × 31'],
          ]}
          onChange={(v) => desk.put({ pickSize: Number(v) })}
        />
      )}
      {tool === 'ruler' && <Measured desk={desk} />}
      {tool === 'gradient' && (
        <>
          <Pick label="Kind" value={set.gradient.kind} options={KINDS} onChange={(kind) => desk.put({ gradient: { ...set.gradient, kind } })} />
          <span class="is-gradient-now" style={{ background: cssGradient(set.gradient.stops) }} />
          <Pick
            label="Colours"
            hideLabel
            value=""
            options={[['', 'Colours…'], ['own', 'First to second colour'], ['clear', 'First colour to nothing'], ...GRADIENTS.map(([n]) => [n, n] as const)]}
            onChange={(v) => {
              const list = v === 'own' ? [set.fore, set.back] : v === 'clear' ? [set.fore, `${set.fore}00`] : GRADIENTS.find(([n]) => n === v)?.[1];
              if (list) desk.put({ gradient: { ...set.gradient, stops: list.map((colour, i) => ({ at: i / (list.length - 1), colour })) } });
            }}
          />
          <button
            type="button"
            class="button button-small button-quiet"
            onClick={() => desk.put({ gradient: { ...set.gradient, stops: set.gradient.stops.map((s) => ({ ...s, at: 1 - s.at })).reverse() } })}
          >
            Turn round
          </button>
          <Num label="Strength" value={set.gradientOpacity} min={1} max={100} unit="%" onChange={(gradientOpacity) => desk.put({ gradientOpacity })} width={40} />
        </>
      )}
      {tool === 'shape' && (
        <>
          <Pick
            label="Form"
            hideLabel
            value={set.shape.form}
            options={[
              ['rect', 'Rectangle'],
              ['ellipse', 'Ellipse'],
              ['polygon', 'Polygon'],
              ['star', 'Star'],
              ['line', 'Line'],
              ['arrow', 'Arrow'],
            ]}
            onChange={(form) => desk.put({ shape: { ...set.shape, form } })}
          />
          <Check label="Fill" on={set.shape.fill !== null} onChange={(on) => desk.put({ shape: { ...set.shape, fill: on ? set.fore : null } })} />
          {set.shape.fill !== null && <ColourField label="Fill colour" hideLabel value={set.shape.fill} onChange={(fill) => desk.put({ shape: { ...set.shape, fill, gradient: null } })} />}
          <Check label="Line" on={set.shape.stroke !== null} onChange={(on) => desk.put({ shape: { ...set.shape, stroke: on ? set.back : null } })} />
          {set.shape.stroke !== null && <ColourField label="Line colour" hideLabel value={set.shape.stroke} onChange={(stroke) => desk.put({ shape: { ...set.shape, stroke } })} />}
          <Num label="Width" value={set.shape.strokeWidth} min={0} max={500} unit="px" onChange={(strokeWidth) => desk.put({ shape: { ...set.shape, strokeWidth } })} width={44} />
          {set.shape.form === 'rect' && <Num label="Corners" value={set.shape.radius} min={0} max={1000} unit="px" onChange={(radius) => desk.put({ shape: { ...set.shape, radius } })} width={44} />}
          {(set.shape.form === 'polygon' || set.shape.form === 'star') && (
            <Num label="Points" value={set.shape.sides} min={3} max={40} onChange={(sides) => desk.put({ shape: { ...set.shape, sides } })} width={36} />
          )}
        </>
      )}
      {tool === 'text' && (
        <>
          <FontPick value={set.text.font} onChange={(font) => desk.put({ text: { ...set.text, font } })} />
          <Num label="Size" value={set.text.size} min={4} max={2000} unit="px" onChange={(size) => desk.put({ text: { ...set.text, size } })} width={48} />
          <span class="tone-muted">Click in the picture and type at the right</span>
        </>
      )}
      {tool === 'pen' && <PenFields desk={desk} />}
      {hasTip(tool) && desk.target === 'mask' && <span class="is-badge">Paints on the mask</span>}
      {desk.target === 'selection' && <span class="is-badge">Paints the selection (Q ends it)</span>}
      {(tool === 'hand' || tool === 'zoom') && (
        <>
          <button type="button" class="button button-small" onClick={() => st.fitView()}>
            All of it
          </button>
          <button type="button" class="button button-small" onClick={() => st.zoomTo(1)}>
            100 %
          </button>
          <Num
            label="Turn the view"
            value={st.now?.view.turn ?? 0}
            min={-180}
            max={180}
            unit="°"
            onChange={(turn) => {
              if (st.now) st.now.view = { ...st.now.view, turn };
              st.draw();
              desk.tell();
            }}
            width={44}
          />
        </>
      )}
    </>
  );
}

function Align({ desk }: { desk: Desk }) {
  const st = desk.studio;
  const place = (ax: number | null, ay: number | null) => {
    const d = st.doc;
    let doc = d;
    const list = d.active.flatMap((id) => {
      const l = st.now && d.layers.length ? findIn(desk, id) : null;
      const b = l && st.boxOf(l);
      return l && b && !l.locked ? [{ id, box: boundsOf([0, 1, 2, 3].map((i) => corner(b, i))) }] : [];
    });
    if (!list.length) return;
    // One layer lines up with the picture, several with each other.
    const all = boundsOf(
      list.flatMap((x) => [
        { x: x.box.x, y: x.box.y },
        { x: x.box.x + x.box.w, y: x.box.y + x.box.h },
      ]),
    );
    const to = list.length > 1 ? all : { x: 0, y: 0, w: d.width, h: d.height };
    for (const x of list) doc = st.move(ax === null ? 0 : to.x + (to.w - x.box.w) * ax - x.box.x, ay === null ? 0 : to.y + (to.h - x.box.h) * ay - x.box.y, [x.id], doc);
    st.commit('Align', doc);
  };
  return (
    <Pick
      label="Align"
      hideLabel
      value=""
      options={[
        ['', 'Align…'],
        ['l', 'Left'],
        ['c', 'Centre'],
        ['r', 'Right'],
        ['t', 'Top'],
        ['m', 'Middle'],
        ['b', 'Bottom'],
        ['cm', 'Centre and middle'],
      ]}
      onChange={(v) => {
        if (v === 'cm') place(0.5, 0.5);
        else if ('lcr'.includes(v) && v) place({ l: 0, c: 0.5, r: 1 }[v as 'l'] ?? 0, null);
        else if (v) place(null, { t: 0, m: 0.5, b: 1 }[v as 't'] ?? 0);
      }}
    />
  );
}
const findIn = (desk: Desk, id: string) => findLayer(desk.studio.doc.layers, id);
const corner = (b: { matrix: Parameters<typeof apply>[0]; width: number; height: number }, i: number) => apply(b.matrix, i === 1 || i === 2 ? b.width : 0, i >= 2 ? b.height : 0);

function Measured({ desk }: { desk: Desk }) {
  const r = desk.ruler;
  if (!r) return <span class="tone-muted">Drag along something, for example the horizon</span>;
  const [dx, dy] = [r.b.x - r.a.x, r.b.y - r.a.y];
  const long = Math.hypot(dx, dy);
  const { dpi, width, height } = desk.studio.doc;
  const angle = (Math.atan2(-dy, dx) * 180) / Math.PI;
  // The smallest turn that makes the line level or upright.
  const off = ((((-angle % 90) + 135) % 90) - 45) as number;
  return (
    <>
      <span class="is-size-now">
        {long.toFixed(1)} px, {((long / dpi) * 2.54).toFixed(2)} cm, {angle.toFixed(1)}°, across {Math.abs(dx).toFixed(0)}, down {Math.abs(dy).toFixed(0)}
      </span>
      <button
        type="button"
        class="button button-small"
        disabled={Math.abs(off) < 0.05}
        onClick={() => {
          // The largest upright box inside the turned picture.
          const a = Math.abs((off * Math.PI) / 180);
          const [s, c] = [Math.sin(a), Math.cos(a)];
          const [l, k] = [Math.max(width, height), Math.min(width, height)];
          let [w, h] =
            k <= 2 * s * c * l || Math.abs(s - c) < 1e-6
              ? width >= height
                ? [(0.5 * k) / s, (0.5 * k) / c]
                : [(0.5 * k) / c, (0.5 * k) / s]
              : [(width * c - height * s) / (c * c - s * s), (height * c - width * s) / (c * c - s * s)];
          [w, h] = [Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h))];
          const m = chain(shift(width / 2, height / 2), turned(-off), shift(-w / 2, -h / 2));
          desk.studio.cropTo(
            [
              [0, 0],
              [w, 0],
              [w, h],
              [0, h],
            ].map(([x, y]) => apply(m, x, y)),
            w,
            h,
          );
          desk.ruler = null;
          desk.tell();
        }}
      >
        Make it level
      </button>
    </>
  );
}

function PenFields({ desk }: { desk: Desk }) {
  const st = desk.studio;
  const ready = desk.path.some((p) => p.anchors.length > 1);
  const { set } = desk;
  const area = () =>
    pathMask(
      st.doc.width,
      st.doc.height,
      (c) =>
        tracePath(
          c,
          desk.path.map((p) => ({ ...p, closed: true })),
        ),
      true,
      'evenodd',
    );
  return (
    <>
      <Pick
        label="Makes"
        value={set.penMakes}
        options={[
          ['path', 'a path'],
          ['shape', 'a shape layer'],
        ]}
        onChange={(penMakes) => desk.put({ penMakes })}
      />
      <button
        type="button"
        class="button button-small"
        disabled={!ready}
        onClick={() => {
          st.select(area(), 'new', 'Path to selection');
          desk.path = [];
          desk.anchor = null;
          desk.tell();
        }}
      >
        To selection
      </button>
      <button type="button" class="button button-small" disabled={!ready} onClick={() => desk.shapeFromPath()}>
        To shape
      </button>
      <button
        type="button"
        class="button button-small"
        disabled={!ready}
        onClick={() => {
          const own = desk.path.filter((p) => p.anchors.length > 1);
          st.commit('Keep path', { ...st.doc, paths: [...st.doc.paths, { id: newId(), name: `Path ${st.doc.paths.length + 1}`, path: own }] });
        }}
      >
        Keep
      </button>
      <button
        type="button"
        class="button button-small button-quiet"
        disabled={!desk.path.length}
        onClick={() => {
          desk.path = [];
          desk.anchor = null;
          desk.tell();
          st.overlay();
        }}
      >
        Clear
      </button>
    </>
  );
}
