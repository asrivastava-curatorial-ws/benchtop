/** Drawing a panel: the tools, the paper, and what is said about it beside. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { FONT } from '../../lib/storyboard/ink';
import { type Guide, type InkTool, panelLabel, wideOf } from '../../lib/storyboard/model';
import { Easel, NAMES } from './_sb-easel';
import { Colours, Mark } from './_sb-parts';
import { Side } from './_sb-side';
import type { Desk, ToolId } from './_sb-state';
import { Strip } from './_sb-time';
import { Segmented } from './_shared';
import { Pick, Slide, Splitter } from './_studio';

export interface DrawHands {
  easel: Easel | null;
}
const TOOLS: readonly (readonly [ToolId, string, string, string])[] = [
  ['pencil', 'pencil', 'Pencil', 'P'],
  ['pen', 'ink', 'Pen', 'N'],
  ['brush', 'brush', 'Brush', 'B'],
  ['marker', 'marker', 'Marker', 'M'],
  ['eraser', 'eraser', 'Eraser', 'E'],
  ['fill', 'fill', 'Tone: draw round an area', 'G'],
  ['line', 'line', 'Line', 'L'],
  ['arrow', 'arrow', 'Arrow', 'A'],
  ['box', 'box', 'Box', 'R'],
  ['ellipse', 'ellipse', 'Ellipse', 'O'],
  ['text', 'text', 'Text and speech bubbles', 'T'],
  ['pick', 'pick', 'Take a colour', 'I'],
  ['select', 'select', 'Choose, move, resize', 'V'],
  ['camera', 'camera', 'Camera frames', 'C'],
  ['hand', 'hand', 'Move the paper', 'H'],
];
export const TOOL_KEYS: Record<string, ToolId> = Object.fromEntries(TOOLS.map(([id, , , k]) => [k, id]));

export const guideOf = (kind: Guide['kind'], wide: number): Guide['points'] =>
  kind === 'one'
    ? [[wide / 2, 420]]
    : kind === 'two'
      ? [
          [-wide * 0.25, 420],
          [wide * 1.25, 420],
        ]
      : kind === 'three'
        ? [
            [-wide * 0.25, 340],
            [wide * 1.25, 340],
            [wide / 2, 2600],
          ]
        : [];

function Options({ desk }: { desk: Desk }) {
  const { tool, board } = desk;
  const pen = desk.pens[tool as InkTool];
  const set = (change: () => void) => {
    change();
    desk.tell();
  };
  const name = TOOLS.find(([id]) => id === tool)?.[2].split(':')[0] ?? '';
  return (
    <div class="is-options sb-options">
      <span class="is-tool-name">{name}</span>
      {pen && tool !== 'fill' && <Slide label={tool === 'text' ? 'Letters' : 'Size'} value={pen.size} min={1} max={tool === 'text' ? 300 : 200} curve onChange={(v) => set(() => (pen.size = v))} />}
      {pen && tool !== 'eraser' && <Slide label="Strength" value={Math.round(pen.opacity * 100)} min={5} max={100} step={5} unit="%" onChange={(v) => set(() => (pen.opacity = v / 100))} />}
      {pen && tool !== 'eraser' && <Colours label="Colour" value={desk.colour} onChange={(c) => set(() => (desk.colour = c))} />}
      {(tool === 'box' || tool === 'ellipse') && <Colours label="Filled with" none value={desk.fill} onChange={(c) => set(() => (desk.fill = c))} />}
      {tool === 'text' && (
        <Segmented
          label="Around it"
          value={desk.bubble}
          choices={[
            { value: '', label: 'Nothing' },
            { value: 'speech', label: 'Speech' },
            { value: 'thought', label: 'Thought' },
            { value: 'box', label: 'Box' },
          ]}
          onChange={(b) => set(() => (desk.bubble = b))}
        />
      )}
      <span class="is-gap" />
      <Pick
        label="Shining through"
        value={desk.onion}
        options={[
          ['none', 'Nothing'],
          ['before', 'Panel before'],
          ['after', 'Panel after'],
          ['both', 'Both'],
        ]}
        onChange={(v) => set(() => (desk.onion = v))}
      />
      <Pick
        label="Guides"
        value={board.guide.kind}
        options={[
          ['none', 'None'],
          ['thirds', 'Thirds'],
          ['cross', 'Cross'],
          ['one', 'One vanishing point'],
          ['two', 'Two vanishing points'],
          ['three', 'Three vanishing points'],
        ]}
        onChange={(kind) => desk.edit('Guides', (b) => ({ ...b, guide: { ...b.guide, kind, points: guideOf(kind, wideOf(b)) } }))}
      />
    </div>
  );
}

function Paper({ desk, hands }: { desk: Desk; hands: { current: DrawHands } }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const easel = useRef<Easel | null>(null);
  const [, again] = useState(0);
  const words = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const e = new Easel(c, desk);
    easel.current = e;
    hands.current.easel = e;
    e.onChange = () => again((n) => n + 1);
    e.resize();
    e.look();
    const size = new ResizeObserver(() => {
      e.resize();
      again((n) => n + 1);
    });
    size.observe(c);
    const off = [desk.listen(() => e.look()), desk.watch(() => e.ask())];
    again((n) => n + 1);
    return () => {
      e.finishWriting();
      for (const f of off) f();
      size.disconnect();
      e.dispose();
      hands.current.easel = null;
    };
  }, [desk]);
  const e = easel.current;
  const w = e?.writing;
  useEffect(() => {
    if (!w) return;
    // The click that began it must not take the place back.
    const t = setTimeout(() => {
      const el = words.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }, 0);
    if (e) e.typed = w.stroke.text ?? '';
    return () => clearTimeout(t);
  }, [w]);
  const at = w && e ? e.toScreen([w.stroke.p[0], w.stroke.p[1]]) : [0, 0];
  const p = desk.place;
  return (
    <div class="sb-paper">
      <canvas ref={canvas} data-testid="sb-canvas" role="img" aria-label={`Panel ${panelLabel(desk.board, p)}`} />
      {w && e && (
        <textarea
          ref={words}
          class="sb-writing"
          data-testid="sb-writing"
          aria-label="Text on the panel"
          defaultValue={w.stroke.text}
          style={{ left: `${at[0]}px`, top: `${at[1]}px`, font: `${w.stroke.s * e.s}px/1.25 ${FONT}`, color: w.stroke.c === '#ffffff' ? '#5b6670' : w.stroke.c }}
          onInput={(x) => {
            e.typed = x.currentTarget.value;
          }}
          onBlur={() => e.finishWriting()}
          onKeyDown={(x) => {
            if (x.key === 'Escape' || (x.key === 'Enter' && (x.ctrlKey || x.metaKey))) {
              x.preventDefault();
              e.finishWriting();
            }
            x.stopPropagation();
          }}
        />
      )}
      {desk.tool === 'camera' && e && !desk.playing && (
        <div class="sb-float">
          <Segmented
            label="Frame that is moved"
            value={e.view}
            choices={[
              { value: 'both', label: 'Both' },
              { value: 'from', label: 'Start' },
              { value: 'to', label: 'End' },
            ]}
            onChange={(v) => {
              e.view = v;
              again((n) => n + 1);
            }}
          />
        </div>
      )}
    </div>
  );
}

export function DrawView({ desk, hands, onSet }: { desk: Desk; hands: { current: DrawHands }; onSet: (layer: string) => void }) {
  const [side, setSide] = useState(300);
  const [low, setLow] = useState(196);
  // Where there is no room for one row of tools they stand in two.
  const tools = useRef<HTMLDivElement>(null);
  const [two, setTwo] = useState(false);
  useEffect(() => {
    const el = tools.current;
    if (!el) return;
    const o = new ResizeObserver(() => setTwo(el.clientHeight < TOOLS.length * 33 + 10));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return (
    <div class="sb-draw" style={{ gridTemplateRows: `auto minmax(0, 1fr) 6px ${low}px` }}>
      <Options desk={desk} />
      <div class="sb-middle" style={{ gridTemplateColumns: `auto minmax(0, 1fr) 6px ${side}px` }}>
        <div class={`sb-tools${two ? ' is-low' : ''}`} ref={tools} role="toolbar" aria-label="Tools">
          {TOOLS.map(([id, sign, name, key]) => (
            <button
              key={id}
              type="button"
              class={`is-tool${desk.tool === id ? ' is-on' : ''}`}
              aria-pressed={desk.tool === id}
              aria-label={name}
              title={`${name} (${key})`}
              onClick={() => {
                desk.tool = id;
                desk.tell();
              }}
            >
              <Mark name={sign} />
            </button>
          ))}
        </div>
        <Paper desk={desk} hands={hands} />
        <Splitter label="Width of the details" side="after" value={side} min={240} max={520} onChange={setSide} />
        <Side desk={desk} onSet={onSet} />
      </div>
      <Splitter label="Height of the time line" side="below" value={low} min={120} max={420} onChange={setLow} />
      <Strip desk={desk} height={low} onZoom={(by) => (by ? hands.current.easel?.zoom(by) : hands.current.easel?.fit())} />
    </div>
  );
}
export { NAMES };
