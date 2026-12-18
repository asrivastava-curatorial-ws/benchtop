/** Drawing for the Breadboard Router: the board seen from above, its parts and wires, as SVG. */
import type { ComponentChildren } from 'preact';
import { BOARD_BOTTOM, BOARD_TOP, type BoardSpec, holes, isRailRow, type Point, ROWS } from '../../lib/bbrouter/board';
import { defaultProps, LED_HEX, type PartSpec } from '../../lib/bbrouter/catalog';
import { partNumber } from '../../lib/bbrouter/chips';
import { type BbPart, placedPins, specOf } from '../../lib/bbrouter/layout';
import type { PartView } from '../../lib/bbrouter/sim';

/** Pixels per grid unit (0.1 inch). */
export const P = 16;
export const PAD = 48;
/** Room below the board for boards and modules placed beside it, in grid units. */
export const OFF_ROWS = 26;
export const X = (x: number): number => PAD + (x + 1) * P;
export const Y = (y: number): number => PAD + (y - BOARD_TOP) * P;
export const unX = (px: number): number => (px - PAD) / P - 1;
export const unY = (py: number): number => (py - PAD) / P + BOARD_TOP;
export const canvasSize = (board: BoardSpec): { w: number; h: number } => ({ w: X(board.cols) + PAD, h: Y(BOARD_BOTTOM + OFF_ROWS) });

const BANDS = ['#1f1f1f', '#8b4513', '#e0301e', '#ff8c00', '#ffd400', '#2e9e45', '#1f5fd0', '#8a2be2', '#8a8a8a', '#ffffff'];

/** The four colour bands of a resistor: two digits, the multiplier, and gold for 5 %. */
export function resistorBands(ohms: number): string[] {
  if (!(ohms > 0)) return [BANDS[0] as string, BANDS[0] as string, BANDS[0] as string, '#c8a200'];
  let exp = Math.floor(Math.log10(ohms)) - 1;
  let digits = Math.round(ohms / 10 ** exp);
  if (digits >= 100) {
    digits = Math.round(digits / 10);
    exp += 1;
  }
  const mult = exp < 0 ? (exp === -1 ? '#c8a200' : '#b8b8b8') : (BANDS[Math.min(9, exp)] as string);
  return [BANDS[Math.floor(digits / 10)] as string, BANDS[digits % 10] as string, mult, '#c8a200'];
}

/** How bright an LED looks for a current, 0 to 1. */
export const glow = (amps: number): number => Math.max(0, Math.min(1, Math.sqrt(Math.max(0, amps) / 0.012)));

export function BoardHoles({
  board,
  highlight,
  onHole,
  onHover,
}: {
  board: BoardSpec;
  highlight: (c: number, y: number) => string | null;
  onHole?: (c: number, y: number, e: MouseEvent) => void;
  onHover?: (c: number, y: number) => void;
}) {
  const left = X(-0.8);
  const right = X(board.cols - 0.2);
  return (
    <g>
      <rect x={left} y={Y(BOARD_TOP + 0.2)} width={right - left} height={Y(BOARD_BOTTOM - 0.2) - Y(BOARD_TOP + 0.2)} rx={8} class="bbr-board" />
      <rect x={left} y={Y(4.6)} width={right - left} height={Y(6.4) - Y(4.6)} class="bbr-channel" />
      {[-4.75, 15.75].map((y) => (
        <line key={`p${y}`} x1={X(board.railFrom - 1)} x2={X(board.railTo + 1)} y1={Y(y)} y2={Y(y)} class="bbr-rail-plus" />
      ))}
      {[-2.25, 13.25].map((y) => (
        <line key={`m${y}`} x1={X(board.railFrom - 1)} x2={X(board.railTo + 1)} y1={Y(y)} y2={Y(y)} class="bbr-rail-minus" />
      ))}
      {ROWS.filter((r) => !r.rail).map((r) => (
        <g key={r.name}>
          <text x={X(-1.6)} y={Y(r.y) + 3.5} class="bbr-row-label">
            {r.name}
          </text>
          <text x={X(board.cols + 0.1)} y={Y(r.y) + 3.5} class="bbr-row-label">
            {r.name}
          </text>
        </g>
      ))}
      {Array.from({ length: board.cols }, (_, c) => c)
        .filter((c) => c === 0 || (c + 1) % 5 === 0)
        .map((c) => (
          <text key={`n${c}`} x={X(c)} y={Y(-1.3)} class="bbr-col-label" text-anchor="middle">
            {c + 1}
          </text>
        ))}
      {holes(board).map((h) => {
        const mark = highlight(h.c, h.y);
        return (
          <rect
            key={`${h.c},${h.y}`}
            x={X(h.c) - 3.5}
            y={Y(h.y) - 3.5}
            width={7}
            height={7}
            rx={1.5}
            class={`bbr-hole${isRailRow(h.y) ? ' is-rail' : ''}${mark ? ` ${mark}` : ''}`}
            onClick={onHole ? (e) => onHole(h.c, h.y, e as unknown as MouseEvent) : undefined}
            onMouseEnter={onHover ? () => onHover(h.c, h.y) : undefined}
          />
        );
      })}
    </g>
  );
}

const pinXY = (part: BbPart, spec: PartSpec) => placedPins(part, spec).map((p) => ({ name: p.name, x: X(p.point.x), y: Y(p.point.y) }));

function Leads({ pins }: { pins: { x: number; y: number }[] }) {
  return (
    <g>
      {pins.map((p) => (
        <circle key={`${p.x},${p.y}`} cx={p.x} cy={p.y} r={2.6} class="bbr-lead" />
      ))}
    </g>
  );
}

/** A two-lead part drawn along the line between its leads. */
function Axial({ a, b, children, body }: { a: Point; b: Point; children?: ComponentChildren; body: number }) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const half = Math.min(body, Math.max(len / 2 - 3, 4));
  return (
    <g transform={`translate(${(a.x + b.x) / 2} ${(a.y + b.y) / 2}) rotate(${angle})`}>
      <line x1={-len / 2} x2={len / 2} y1={0} y2={0} class="bbr-wire-lead" />
      <g data-half={half}>{children}</g>
    </g>
  );
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** One part on the board. */
export function PartShape({ part, view, selected, problem }: { part: BbPart; view: PartView; selected: boolean; problem: boolean }) {
  const spec = specOf(part);
  if (!spec) return null;
  const pins = pinXY(part, spec);
  const cls = `bbr-part${selected ? ' is-selected' : ''}${problem ? ' has-problem' : ''}`;
  const first = pins[0] ?? { x: 0, y: 0 };
  const last = pins.at(-1) ?? first;
  switch (spec.shape) {
    case 'resistor': {
      const bands = resistorBands(num(part.props.ohms, 330));
      const len = Math.hypot(last.x - first.x, last.y - first.y);
      const w = Math.min(26, Math.max(10, len - 8));
      return (
        <g class={cls} data-part={part.id}>
          <Axial a={first} b={last} body={w / 2}>
            <rect x={-w / 2} y={-4} width={w} height={8} rx={3.5} class="bbr-resistor" />
            {bands.map((c, i) => (
              <rect key={i} x={-w / 2 + 3 + i * ((w - 6) / 4)} y={-4} width={2.4} height={8} fill={c} />
            ))}
          </Axial>
          <Leads pins={pins} />
        </g>
      );
    }
    case 'capacitor':
    case 'electrolytic': {
      const electro = spec.shape === 'electrolytic';
      return (
        <g class={cls} data-part={part.id}>
          <Axial a={first} b={last} body={6}>
            {electro ? (
              <>
                <rect x={-7} y={-7} width={14} height={14} rx={7} class="bbr-electrolytic" />
                <rect x={3} y={-7} width={3} height={14} class="bbr-electrolytic-stripe" />
              </>
            ) : (
              <ellipse cx={0} cy={0} rx={6} ry={5} class="bbr-ceramic" />
            )}
          </Axial>
          <Leads pins={pins} />
        </g>
      );
    }
    case 'led': {
      const colour = LED_HEX[String(part.props.colour ?? 'red')] ?? '#ff3b30';
      const lit = glow(view.leds?.[0] ?? 0);
      const mx = (first.x + last.x) / 2;
      const my = (first.y + last.y) / 2;
      return (
        <g class={cls} data-part={part.id}>
          <line x1={first.x} y1={first.y} x2={last.x} y2={last.y} class="bbr-wire-lead" />
          {lit > 0.02 && <circle cx={mx} cy={my} r={8 + 10 * lit} fill={colour} opacity={0.35 * lit} class="bbr-glow" />}
          <circle cx={mx} cy={my} r={6.5} fill={colour} opacity={0.45 + 0.55 * lit} class="bbr-led" />
          <circle cx={mx - 2} cy={my - 2} r={1.8} class="bbr-led-shine" />
          <Leads pins={pins} />
        </g>
      );
    }
    case 'diode':
      return (
        <g class={cls} data-part={part.id}>
          <Axial a={first} b={last} body={9}>
            <rect x={-9} y={-3.5} width={18} height={7} rx={2} class={part.props.model === '1N4148' ? 'bbr-diode-glass' : 'bbr-diode'} />
            <rect x={5} y={-3.5} width={2.5} height={7} class="bbr-diode-band" />
          </Axial>
          <Leads pins={pins} />
        </g>
      );
    case 'transistor':
    case 'pot':
    case 'slide': {
      const xs = pins.map((p) => p.x);
      const ys = pins.map((p) => p.y);
      const x0 = Math.min(...xs) - 6;
      const y0 = Math.min(...ys) - 7;
      const w = Math.max(...xs) - Math.min(...xs) + 12;
      const h = Math.max(...ys) - Math.min(...ys) + 14;
      const on = view.on ?? (part.props.on ? 1 : 0);
      return (
        <g class={cls} data-part={part.id}>
          {spec.shape === 'transistor' && <path d={`M${x0} ${y0 + h} L${x0} ${y0 + 4} Q${x0 + w / 2} ${y0 - 6} ${x0 + w} ${y0 + 4} L${x0 + w} ${y0 + h} Z`} class="bbr-to92" />}
          {spec.shape === 'pot' && (
            <>
              <rect x={x0} y={y0 - 4} width={w} height={h + 4} rx={3} class="bbr-pot" />
              <circle cx={x0 + w / 2} cy={y0 + h / 2 - 2} r={6} class="bbr-pot-knob" />
              <line
                x1={x0 + w / 2}
                y1={y0 + h / 2 - 2}
                x2={x0 + w / 2 + 6 * Math.cos(Math.PI * (0.75 + 1.5 * num(part.props.position, 0.5)))}
                y2={y0 + h / 2 - 2 + 6 * Math.sin(Math.PI * (0.75 + 1.5 * num(part.props.position, 0.5)))}
                class="bbr-pot-mark"
              />
            </>
          )}
          {spec.shape === 'slide' && (
            <>
              <rect x={x0} y={y0} width={w} height={h} rx={2} class="bbr-slide" />
              <rect x={on ? x0 + w / 2 : x0 + 2} y={y0 + 3} width={w / 2 - 2} height={h - 6} rx={1.5} class="bbr-slide-knob" />
            </>
          )}
          <Leads pins={pins} />
          {spec.shape === 'transistor' && (
            <text x={x0 + w / 2} y={y0 + h - 3} class="bbr-part-text" text-anchor="middle">
              {pins.map((p) => p.name).join('')}
            </text>
          )}
        </g>
      );
    }
    case 'button': {
      const xs = pins.map((p) => p.x);
      const ys = pins.map((p) => p.y);
      const x0 = Math.min(...xs) - 4;
      const y0 = Math.min(...ys) - 4;
      const w = Math.max(...xs) - Math.min(...xs) + 8;
      const h = Math.max(...ys) - Math.min(...ys) + 8;
      return (
        <g class={cls} data-part={part.id}>
          <rect x={x0} y={y0} width={w} height={h} rx={3} class="bbr-button" />
          <circle cx={x0 + w / 2} cy={y0 + h / 2} r={Math.min(w, h) / 3} class={`bbr-button-cap${view.pressed ? ' is-pressed' : ''}`} />
          <Leads pins={pins} />
        </g>
      );
    }
    case 'module':
    case 'offboard':
    case 'dip':
      return <Package part={part} spec={spec} pins={pins} view={view} cls={cls} />;
  }
}

function Package({ part, spec, pins, view, cls }: { part: BbPart; spec: PartSpec; pins: { name: string; x: number; y: number }[]; view: PartView; cls: string }) {
  const xs = pins.map((p) => p.x);
  const ys = pins.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  if (spec.id === 'supply') {
    // A plug on each pair of rails, joined by a bar past the end of the board.
    const top = pins.filter((p) => p.name.startsWith('T'));
    const bottom = pins.filter((p) => p.name.startsWith('B'));
    const bar = X(-2.6);
    return (
      <g class={cls} data-part={part.id}>
        <rect x={bar} y={minY - 8} width={9} height={maxY - minY + 16} rx={3} class="bbr-module" />
        {[top, bottom].map((group, i) => {
          const gy = Math.min(...group.map((p) => p.y));
          const volts = i === 0 ? part.props.top : part.props.bottom;
          return (
            <g key={i}>
              <rect x={bar} y={gy - 8} width={minX - bar + 7} height={P + 16} rx={3} class="bbr-module" />
              <text x={bar + 3} y={gy + P / 2 + 3} class="bbr-module-text">
                {volts === '0' ? 'off' : `${volts}V`}
              </text>
            </g>
          );
        })}
        <Leads pins={pins} />
      </g>
    );
  }
  if (spec.id === 'uno') {
    return (
      <g class={cls} data-part={part.id}>
        <rect x={minX - 10} y={minY - 12} width={maxX - minX + 70} height={maxY - minY + 24} rx={8} class="bbr-pcb" />
        <rect x={minX - 18} y={minY + 30} width={26} height={30} rx={2} class="bbr-usb" />
        <text x={minX + 60} y={(minY + maxY) / 2} class="bbr-pcb-text">
          {part.label} Arduino Uno
        </text>
        {pins.map((p) => (
          <g key={p.name}>
            <rect x={p.x - 5} y={p.y - 5} width={10} height={10} class="bbr-socket" />
            <text x={p.x} y={p.y + (p.y > (minY + maxY) / 2 ? -9 : 15)} class="bbr-pin-text" text-anchor="middle">
              {p.name.replace(/\d$/, '').replace(/^D(\d)/, '$1')}
            </text>
          </g>
        ))}
      </g>
    );
  }
  if (spec.shape === 'module') {
    const lit = view.high === true;
    return (
      <g class={cls} data-part={part.id}>
        <rect x={minX - 8} y={minY - 26} width={maxX - minX + 16} height={maxY - minY + 32} rx={3} class="bbr-module" />
        <circle cx={maxX - 1} cy={minY - 17} r={3.5} class={`bbr-module-led${lit ? ' is-on' : ''}`} />
        <text x={minX - 4} y={minY - 13} class="bbr-module-text">
          {part.props.manual ? 'STEP' : `${num(part.props.hz, 2)} Hz`}
        </text>
        <Leads pins={pins} />
      </g>
    );
  }
  // DIP packages (chips, displays, switches, the Nano) straddle the channel.
  const pad = spec.id === 'nano' ? 9 : 5;
  const x0 = minX - pad;
  const y0 = minY + 4;
  const w = maxX - minX + pad * 2;
  const h = maxY - minY - 8;
  const notchLeft = part.rot !== 2;
  const label = spec.chip ? partNumber(spec.chip.def, spec.chip.family) : spec.id === 'ne555' ? 'NE555' : spec.id === 'nano' ? 'Arduino Nano' : '';
  const body = spec.id === 'nano' ? 'bbr-pcb' : spec.id === 'seg7' || spec.id === 'bargraph' ? 'bbr-display' : spec.id === 'dipswitch' ? 'bbr-dipswitch' : 'bbr-chip';
  return (
    <g class={cls} data-part={part.id}>
      <rect x={x0} y={y0} width={w} height={h} rx={spec.id === 'nano' ? 4 : 2} class={body} />
      {body === 'bbr-chip' && <path d={notchLeft ? `M${x0} ${y0 + h / 2 - 5} a5 5 0 0 1 0 10` : `M${x0 + w} ${y0 + h / 2 - 5} a5 5 0 0 0 0 10`} class="bbr-notch" />}
      {spec.id === 'nano' && <rect x={notchLeft ? x0 - 10 : x0 + w - 2} y={y0 + h / 2 - 9} width={12} height={18} rx={2} class="bbr-usb" />}
      {spec.id === 'seg7' && <Segments x={x0 + w / 2} y={y0 + h / 2} leds={view.leds} colour={String(part.props.colour ?? 'red')} />}
      {spec.id === 'bargraph' && <Bars x0={x0 + 4} y0={y0 + 3} w={w - 8} h={h - 6} leds={view.leds} colour={String(part.props.colour ?? 'green')} />}
      {spec.id === 'dipswitch' &&
        [0, 1, 2, 3].map((k) => {
          const on = ((view.on ?? num(part.props.on, 0)) >> k) & 1;
          const px = (pins[notchLeft ? k : 3 - k] as { x: number }).x;
          return <rect key={k} x={px - 3} y={on ? y0 + 3 : y0 + h / 2} width={6} height={h / 2 - 3} rx={1} class="bbr-dip-lever" data-switch={k} />;
        })}
      {label && (
        <text x={x0 + w / 2} y={y0 + h / 2 + 3.5} class={spec.id === 'nano' ? 'bbr-pcb-text' : 'bbr-chip-text'} text-anchor="middle">
          {part.label} {label}
        </text>
      )}
      {spec.chip && <circle cx={notchLeft ? x0 + 4.5 : x0 + w - 4.5} cy={y0 + h - 4.5} r={1.8} class="bbr-pin1" />}
      {pins.map((p, i) => {
        const level = view.outputs?.[i];
        return (
          <g key={p.name}>
            <circle cx={p.x} cy={p.y} r={2.6} class={`bbr-lead${level === true ? ' is-high' : level === false ? ' is-low' : ''}`} />
          </g>
        );
      })}
    </g>
  );
}

/** Seven segments (a–g) and the point, lit by their currents. */
function Segments({ x, y, leds, colour }: { x: number; y: number; leds?: readonly number[]; colour: string }) {
  const c = LED_HEX[colour] ?? '#ff3b30';
  const s = 9;
  const segs: [number, number, number, number][] = [
    [-s / 2, -s, s / 2, -s],
    [s / 2, -s, s / 2, 0],
    [s / 2, 0, s / 2, s],
    [-s / 2, s, s / 2, s],
    [-s / 2, 0, -s / 2, s],
    [-s / 2, -s, -s / 2, 0],
    [-s / 2, 0, s / 2, 0],
  ];
  return (
    <g transform={`translate(${x} ${y})`}>
      {segs.map(([x1, y1, x2, y2], i) => (
        <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} stroke-width={2.6} stroke-linecap="round" opacity={0.12 + 0.88 * glow(leds?.[i] ?? 0)} />
      ))}
      <circle cx={s / 2 + 3} cy={s + 1} r={1.4} fill={c} opacity={0.12 + 0.88 * glow(leds?.[7] ?? 0)} />
    </g>
  );
}

function Bars({ x0, y0, w, h, leds, colour }: { x0: number; y0: number; w: number; h: number; leds?: readonly number[]; colour: string }) {
  const c = LED_HEX[colour] ?? '#30d158';
  const step = w / 10;
  return (
    <g>
      {Array.from({ length: 10 }, (_, i) => (
        <rect key={i} x={x0 + i * step + 1} y={y0} width={step - 2} height={h} rx={1} fill={c} opacity={0.12 + 0.88 * glow(leds?.[i] ?? 0)} />
      ))}
    </g>
  );
}

/** A part drawn on its own, for the parts bin. */
export function PartIcon({ spec }: { spec: PartSpec }) {
  const part: BbPart = { id: `icon-${spec.id}`, type: spec.id, c: 0, y: 0, rot: spec.turns[0] ?? 0, props: defaultProps(spec), label: '' };
  const pins = placedPins(part, spec);
  const xs = pins.map((p) => X(p.point.x));
  const ys = pins.map((p) => Y(p.point.y));
  const m = spec.offboard ? P * 2.6 : spec.shape === 'dip' ? P * 0.75 : P;
  const x0 = Math.min(...xs) - m;
  const y0 = Math.min(...ys) - m;
  const w = Math.max(...xs) + m - x0;
  const h = Math.max(...ys) + m - y0;
  return (
    <svg class="bbr-icon" viewBox={`${x0} ${y0} ${w} ${h}`} aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      <PartShape part={part} view={{}} selected={false} problem={false} />
    </svg>
  );
}

const INLINE_STYLES = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'visibility',
] as const;

/**
 * The whole board as an SVG file that stands on its own: the page's styles are written onto
 * each element, and the view is the full drawing rather than the part zoomed into.
 */
export function standaloneSvg(el: SVGSVGElement, size: { w: number; h: number }): string {
  const copy = el.cloneNode(true) as SVGSVGElement;
  const from = [el, ...Array.from(el.querySelectorAll('*'))];
  const to = [copy, ...Array.from(copy.querySelectorAll('*'))];
  from.forEach((node, i) => {
    const target = to[i];
    if (!target || node === el) return;
    const computed = getComputedStyle(node);
    target.setAttribute('style', INLINE_STYLES.map((p) => `${p}:${computed.getPropertyValue(p)}`).join(';'));
  });
  for (const n of Array.from(copy.querySelectorAll('.bbr-ghost, .bbr-rubber'))) n.remove();
  copy.setAttribute('viewBox', `0 0 ${size.w} ${size.h}`);
  copy.setAttribute('width', String(size.w));
  copy.setAttribute('height', String(size.h));
  copy.removeAttribute('preserveAspectRatio');
  copy.removeAttribute('role');
  copy.setAttribute('style', `font-family:${getComputedStyle(el).getPropertyValue('font-family')}`);
  return new XMLSerializer().serializeToString(copy);
}
