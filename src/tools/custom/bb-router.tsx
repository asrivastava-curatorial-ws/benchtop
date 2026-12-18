/**
 * Breadboard Router: lay out a circuit on a real breadboard (top view or 3D), with jumpers cut to
 * length, a simulation that runs as you build — 74HC/74LS/CD4000 logic, 555 timers, LEDs, switches,
 * a clock module and Arduino Nano or Uno boards running real firmware — wiring warnings, and a
 * printable build sheet.  Benchtop's own, in the style of BBRouter.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BOARD_BOTTOM, BOARD_TOP, BOARDS, type BoardSize, type BoardSpec, type Hole, holeName, isHole, type Route } from '../../lib/bbrouter/board';
import { CATALOG, defaultProps, GROUPS, PART_BY_ID, type PartSpec, type PropSpec, searchParts } from '../../lib/bbrouter/catalog';
import { FAMILIES, type Family, partNumber } from '../../lib/bbrouter/chips';
import { EXAMPLES } from '../../lib/bbrouter/examples';
import { analyse, type BbDoc, type BbPart, type BbWire, type End, emptyDoc, endName, isSocket, LIVE_PROPS, type Problem, placedPins, railOf, specOf, structureKey } from '../../lib/bbrouter/layout';
import { billOfMaterials, buildSheetHtml, buildSheetText, WIRE_COLOURS, wireCuts, wirePoints } from '../../lib/bbrouter/sheet';
import { BbSim, DT } from '../../lib/bbrouter/sim';
import { AVR_EXAMPLES } from '../../lib/circuit/avr-examples';
import { uid, useDocument } from '../../lib/kv-store';
import { formatSi, parseSi } from '../../lib/si';
import { pickFile, readTextFile, saveFile } from '../../platform';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool } from '../types';
import type { BoardScene } from './_bb-3d';
import { BoardHoles, canvasSize, P, PartIcon, PartShape, standaloneSvg, unX, unY, X, Y } from './_bb-draw';
import { Segmented } from './_shared';

type Tool = { readonly kind: 'select' } | { readonly kind: 'wire' } | { readonly kind: 'place'; readonly type: string };

function validDoc(stored: unknown): BbDoc | null {
  const d = stored as Partial<BbDoc> | null;
  if (d?.version !== 1 || !Array.isArray(d.parts) || !Array.isArray(d.wires)) return null;
  return { ...emptyDoc(d.board === 'half' ? 'half' : 'full'), ...d, firmware: d.firmware ?? {} } as BbDoc;
}

const nextLabel = (doc: BbDoc, prefix: string) => {
  const used = doc.parts
    .map((p) => new RegExp(`^${prefix}(\\d+)$`).exec(p.label)?.[1])
    .filter(Boolean)
    .map(Number);
  return `${prefix}${Math.max(0, ...used) + 1}`;
};

/** Where a DIP's first pin goes when the pointer is over a column: it straddles the channel. */
function anchorFor(spec: PartSpec, hole: { c: number; y: number }, rot: number): { c: number; y: number } {
  if (spec.shape === 'dip') {
    const w = spec.dipWidth ?? 3;
    const bottom = w === 6 ? 9 : 7;
    const top = w === 6 ? 3 : 4;
    return { c: hole.c, y: rot === 2 ? top : bottom };
  }
  if (spec.id === 'supply') return { c: hole.c, y: -4 };
  return hole;
}

const TRACE_COLOURS = ['#0969da', '#cf222e', '#1a7f37', '#9a6700'];
const TRACE_LENGTH = 400;

type Cam = { readonly x: number; readonly y: number; readonly k: number };
type Tab = 'part' | 'checks' | 'sheet' | 'nets' | 'logic';

const FAMILY_CHOICES: readonly { value: Family; label: string }[] = [
  { value: 'HC', label: '74HC' },
  { value: 'HCT', label: '74HCT' },
  { value: 'LS', label: '74LS' },
  { value: 'CD', label: '4000' },
];

const TABS: readonly { id: Tab; label: string }[] = [
  { id: 'part', label: 'Inspect' },
  { id: 'checks', label: 'Checks' },
  { id: 'sheet', label: 'Build sheet' },
  { id: 'nets', label: 'Nets' },
  { id: 'logic', label: 'Scope' },
];

const KEYS: readonly (readonly [string, string])[] = [
  ['V', 'Select and move parts'],
  ['W', 'Draw wires: click one hole, then another'],
  ['F', 'While wiring: flat across, flat down or flying'],
  ['R', 'Turn the selected part (or the one being placed)'],
  ['Delete', 'Remove the selection'],
  ['Ctrl+Z, Ctrl+Y', 'Undo, redo'],
  ['Wheel, + and −', 'Zoom; 0 fits the board'],
  ['Drag empty space', 'Move around (or hold Space, or the middle button)'],
  ['Shift+click', 'Keep placing the same part'],
  ['Esc', 'Stop placing or wiring, then leave the full window'],
];

/** The part of the drawing worth showing: the board, its power module and anything plugged in beside it. */
function contentBox(doc: BbDoc, board: BoardSpec): { x: number; y: number; w: number; h: number } {
  let x0 = X(-3.4);
  let x1 = X(board.cols + 0.8);
  let y0 = Y(BOARD_TOP - 0.4);
  let y1 = Y(BOARD_BOTTOM + 0.4);
  for (const part of doc.parts) {
    const spec = specOf(part);
    if (!spec?.offboard) continue;
    for (const pin of placedPins(part, spec)) {
      x0 = Math.min(x0, X(pin.point.x) - 3 * P);
      x1 = Math.max(x1, X(pin.point.x) + 3 * P);
      y0 = Math.min(y0, Y(pin.point.y) - 3 * P);
      y1 = Math.max(y1, Y(pin.point.y) + 3 * P);
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 6;
const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

function fitCam(box: { x: number; y: number; w: number; h: number }, size: { w: number; h: number }): Cam {
  if (!size.w || !size.h) return { x: box.x, y: box.y, k: 1 };
  const k = clampZoom(Math.min(size.w / box.w, size.h / box.h) * 0.96);
  return { k, x: box.x + box.w / 2 - size.w / (2 * k), y: box.y + box.h / 2 - size.h / (2 * k) };
}

/** The cutting mat under the board moves and scales with it: a line every centimetre, a stronger one every five. */
function matStyle(c: Cam): Record<string, string> {
  const cm = (P / 2.54) * 10 * c.k;
  const at = `${(-c.x * c.k).toFixed(1)}px ${(-c.y * c.k).toFixed(1)}px`;
  const major = `${(cm * 5).toFixed(2)}px ${(cm * 5).toFixed(2)}px`;
  const minor = `${cm.toFixed(2)}px ${cm.toFixed(2)}px`;
  return { backgroundSize: `${major}, ${major}, ${minor}, ${minor}`, backgroundPosition: `${at}, ${at}, ${at}, ${at}` };
}

const shortName = (spec: PartSpec) => (spec.chip ? partNumber(spec.chip.def, spec.chip.family) : spec.name.replace(/\s*\(.*\)\s*$/, ''));

function BreadboardRouter() {
  const [doc, setDocRaw, ready] = useDocument<BbDoc>('bb-router', () => (EXAMPLES[1] as (typeof EXAMPLES)[number]).make(), validDoc);
  const analysis = useMemo(() => analyse(doc), [doc]);
  const board = BOARDS[doc.board];
  const [tool, setTool] = useState<Tool>({ kind: 'select' });
  const [rot, setRot] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState<End | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [route, setRoute] = useState<Route>('h');
  const [colour, setColour] = useState(WIRE_COLOURS[2]?.[0] as string);
  const [view, setView] = useState<'board' | '3d'>('board');
  const [tab, setTab] = useState<Tab>('part');
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [search, setSearch] = useState('');
  const [family, setFamily] = useState<Family>('HC');
  const [maxed, setMaxed] = useState(false);
  const [showParts, setShowParts] = useState(true);
  const [showSide, setShowSide] = useState(true);
  const [cam, setCam] = useState<Cam | null>(null);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [panning, setPanning] = useState(false);
  const [, setTick] = useState(0);
  const [serial, setSerial] = useState<Record<string, string>>({});
  const [serialLine, setSerialLine] = useState('');
  const [traces, setTraces] = useState<(number | null)[]>([null, null, null, null]);
  const traceData = useRef<number[][]>([[], [], [], []]);
  const drag = useRef<{ id: string; start: { x: number; y: number }; moved: boolean; part: BbPart } | null>(null);
  const pan = useRef<{ x: number; y: number; from: Cam; moved: boolean; deselect: boolean } | null>(null);
  const spaceHeld = useRef(false);
  const dragType = useRef<string | null>(null);
  const [dragAt, setDragAt] = useState<{ dc: number; dy: number } | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas3d = useRef<HTMLCanvasElement>(null);
  const scene = useRef<BoardScene | null>(null);
  const sim = useRef<BbSim | null>(null);
  const history = useRef<{ undo: BbDoc[]; redo: BbDoc[] }>({ undo: [], redo: [] });
  const docRef = useRef(doc);
  docRef.current = doc;
  const camNow = cam ?? fitCam(contentBox(doc, board), stageSize);
  const camRef = useRef(camNow);
  camRef.current = camNow;

  const setDoc = (next: BbDoc, remember = true) => {
    if (remember) {
      history.current.undo.push(docRef.current);
      if (history.current.undo.length > 100) history.current.undo.shift();
      history.current.redo = [];
    }
    setDocRaw(next);
  };
  const undo = () => {
    const prev = history.current.undo.pop();
    if (!prev) return;
    history.current.redo.push(docRef.current);
    setDocRaw(prev);
  };
  const redo = () => {
    const next = history.current.redo.pop();
    if (!next) return;
    history.current.undo.push(docRef.current);
    setDocRaw(next);
  };
  /** Replaces the whole layout (an example, a new board or an opened file) and shows all of it. */
  const replaceDoc = (next: BbDoc) => {
    // A different layout starts its simulation from the beginning.
    fresh.current = true;
    setDoc(next);
    setSelected(null);
    setPending(null);
    setCam(null);
  };

  // The simulation is rebuilt when the circuit changes (not when a switch is flipped).
  const fresh = useRef(false);
  const structure = structureKey(doc);
  useEffect(() => {
    if (!ready) return;
    const old = sim.current;
    const next = new BbSim(docRef.current, analyse(docRef.current), fresh.current ? undefined : (old ?? undefined));
    fresh.current = false;
    next.onSerial = (partId, text) => setSerial((s) => ({ ...s, [partId]: ((s[partId] ?? '') + text).slice(-4000) }));
    next.onBoardProblem = (partId, message) => notify(`${docRef.current.parts.find((p) => p.id === partId)?.label ?? 'Board'}: ${message}`, 'error');
    sim.current = next;
    old?.dispose();
  }, [structure, ready]);
  useEffect(() => () => sim.current?.dispose(), []);

  // Run the circuit against the clock and redraw about 20 times a second.
  useEffect(() => {
    if (!running || !ready) return;
    let frame = 0;
    let last = performance.now();
    let drawn = 0;
    const loop = (now: number) => {
      const s = sim.current;
      if (s) {
        s.advance((now - last) / 1000, speed, 12);
        const t = traceData.current;
        traces.forEach((net, i) => {
          if (net === null) return;
          const list = t[i] as number[];
          list.push(s.netVolts(net));
          if (list.length > TRACE_LENGTH) list.shift();
        });
        scene.current?.update((id) => s.view(id));
      }
      last = now;
      if (now - drawn > 50) {
        drawn = now;
        setTick((n) => n + 1);
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [running, speed, ready, traces]);

  // The 3D view is built from the layout and kept in step with the LEDs.
  useEffect(() => {
    if (view !== '3d' || !canvas3d.current) return;
    let live = true;
    const el = canvas3d.current;
    void import('./_bb-3d')
      .then(({ makeBoardScene }) => {
        if (!live) return;
        try {
          scene.current = makeBoardScene(el, docRef.current, BOARDS[docRef.current.board], document.documentElement.dataset.theme === 'dark');
        } catch {
          notify('The 3D view needs WebGL, which this system does not offer.', 'error');
        }
      })
      .catch(() => notify('The 3D view could not be loaded.', 'error'));
    return () => {
      live = false;
      scene.current?.dispose();
      scene.current = null;
    };
  }, [view, structure]);

  // The stage's size decides how much of the board fits.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setStageSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [ready]);

  // The wheel zooms about the pointer (a listener of its own, so the page does not scroll).
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const c = camRef.current;
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        setCam({ ...c, x: c.x + e.deltaX / c.k });
        return;
      }
      const k = clampZoom(c.k * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)));
      setCam({ k, x: c.x + sx / c.k - sx / k, y: c.y + sy / c.k - sy / k });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [view, ready]);

  const zoomBy = (factor: number) => {
    const c = camRef.current;
    const k = clampZoom(c.k * factor);
    const sx = stageSize.w / 2;
    const sy = stageSize.h / 2;
    setCam({ k, x: c.x + sx / c.k - sx / k, y: c.y + sy / c.k - sy / k });
  };

  const s = sim.current;
  const liveProblems = useMemo<Problem[]>(() => (running && s ? s.liveProblems() : []), [running, s, s?.time]);
  const problems = [...analysis.problems, ...liveProblems];
  const serious = problems.filter((p) => p.level !== 'note');
  const errorParts = new Set(serious.flatMap((p) => p.parts ?? []));
  const cuts = useMemo(() => wireCuts(doc), [doc]);

  const selectedPart = doc.parts.find((p) => p.id === selected) ?? null;
  const selectedWire = doc.wires.find((w) => w.id === selected) ?? null;
  const supply = doc.parts.find((p) => p.type === 'supply') ?? null;
  const highlightNet = (() => {
    if (pending) return analysis.endNet(pending);
    if (hover) return analysis.stripNet({ c: Math.round(hover.x), y: Math.round(hover.y) });
    return undefined;
  })();

  /* ----------------------------------------------------------- editing -- */

  const placePart = (type: string, at: { c: number; y: number }) => {
    const spec = PART_BY_ID.get(type);
    if (!spec) return;
    const anchor = spec.offboard ? at : anchorFor(spec, at, rot);
    const part: BbPart = { id: uid(), type, c: anchor.c, y: anchor.y, rot: spec.turns.includes(rot) ? rot : (spec.turns[0] as number), props: defaultProps(spec), label: nextLabel(doc, spec.prefix) };
    if (!spec.offboard) {
      const bad = placedPins(part, spec).find((p) => !p.hole || !isHole(board, p.hole) || analysis.used.has(`${p.hole.c},${p.hole.y}`));
      if (bad)
        return notify(`${spec.name} does not fit there: pin ${bad.name} would be ${bad.hole && isHole(board, bad.hole) ? `in ${holeName(bad.hole)}, which is taken` : 'off the board'}.`, 'error');
    }
    setDoc({ ...doc, parts: [...doc.parts, part] });
    setSelected(part.id);
    setTab('part');
  };

  const placeAt = (type: string, p: { x: number; y: number }, keep: boolean) => {
    const spec = PART_BY_ID.get(type);
    if (spec?.offboard) placePart(type, { c: Math.round(p.x), y: Math.max(17, Math.round(p.y)) });
    else placePart(type, holeNear(p) ?? { c: Math.round(p.x), y: Math.round(p.y) });
    if (!keep) setTool({ kind: 'select' });
  };

  const pickPart = (spec: PartSpec) => {
    setPending(null);
    setRot(spec.turns[0] as number);
    setTool({ kind: 'place', type: spec.id });
    setView('board');
  };

  const finishWire = (end: End) => {
    if (!pending) {
      setPending(end);
      return;
    }
    if (JSON.stringify(pending) === JSON.stringify(end)) {
      setPending(null);
      return;
    }
    const rails = [pending, end].map((e) => (isSocket(e) ? null : railOf(e)));
    const auto = rails.includes('+') ? (WIRE_COLOURS[0]?.[0] as string) : rails.includes('-') ? (WIRE_COLOURS[1]?.[0] as string) : colour;
    const wire: BbWire = { id: uid(), a: pending, b: end, route, colour: auto };
    setDoc({ ...doc, wires: [...doc.wires, wire] });
    setPending(null);
  };

  const removeSelected = () => {
    if (!selected) return;
    setDoc({
      ...doc,
      parts: doc.parts.filter((p) => p.id !== selected),
      wires: doc.wires.filter((w) => w.id !== selected && !(isSocket(w.a) && w.a.part === selected) && !(isSocket(w.b) && w.b.part === selected)),
    });
    setSelected(null);
  };

  const rotateSelected = () => {
    if (!selectedPart || tool.kind === 'place') return setRot((r) => (r + 1) % 4);
    const spec = specOf(selectedPart);
    if (!spec || spec.turns.length < 2) return;
    const i = spec.turns.indexOf(selectedPart.rot);
    const nextRot = spec.turns[(i + 1) % spec.turns.length] as number;
    const anchor = spec.shape === 'dip' ? anchorFor(spec, selectedPart, nextRot) : selectedPart;
    updatePart(selectedPart.id, { rot: nextRot, c: anchor.c, y: anchor.y });
  };

  const updatePart = (id: string, change: Partial<BbPart>) => setDoc({ ...doc, parts: doc.parts.map((p) => (p.id === id ? { ...p, ...change } : p)) });

  const setProp = (part: BbPart, key: string, value: string | number | boolean) => {
    if (LIVE_PROPS.has(key) && typeof value !== 'string') sim.current?.setLive(part.id, key, value);
    if (key === 'hz' && typeof value === 'number') sim.current?.setLive(part.id, key, value);
    setDoc({ ...doc, parts: doc.parts.map((p) => (p.id === part.id ? { ...p, props: { ...p.props, [key]: value } } : p)) }, !LIVE_PROPS.has(key));
  };

  const chooseTool = (next: 'select' | 'wire') => {
    setPending(null);
    setTool({ kind: next });
    if (next === 'wire') setView('board');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
      const key = e.key.toLowerCase();
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if ((e.ctrlKey || e.metaKey) && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && key === 'y') {
        e.preventDefault();
        redo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selected) {
          e.preventDefault();
          removeSelected();
        }
      } else if (e.key === 'Escape') {
        if (pending || tool.kind !== 'select') {
          setPending(null);
          setTool({ kind: 'select' });
        } else if (maxed) setMaxed(false);
        else setSelected(null);
      } else if (e.key === ' ' && plain) {
        e.preventDefault();
        spaceHeld.current = true;
      } else if (plain && key === 'r') rotateSelected();
      else if (plain && key === 'w') chooseTool('wire');
      else if (plain && key === 'v') chooseTool('select');
      else if (plain && key === 'f') setRoute((r) => (r === 'h' ? 'v' : r === 'v' ? 'direct' : 'h'));
      else if (plain && (e.key === '+' || e.key === '=')) zoomBy(1.25);
      else if (plain && (e.key === '-' || e.key === '_')) zoomBy(0.8);
      else if (plain && (e.key === '0' || e.key === 'Home')) setCam(null);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') spaceHeld.current = false;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  });

  /* ------------------------------------------------------ board events -- */

  const pointAt = (e: { clientX: number; clientY: number }) => {
    const rect = (svg.current as SVGSVGElement).getBoundingClientRect();
    const c = camRef.current;
    return { x: unX(c.x + (e.clientX - rect.left) / c.k), y: unY(c.y + (e.clientY - rect.top) / c.k) };
  };

  const socketNear = (p: { x: number; y: number }): End | null => {
    for (const part of doc.parts) {
      if (!specOf(part)?.offboard) continue;
      for (const pin of placedPins(part)) if (Math.abs(pin.point.x - p.x) < 0.5 && Math.abs(pin.point.y - p.y) < 0.5) return { part: part.id, pin: pin.name };
    }
    return null;
  };

  const holeNear = (p: { x: number; y: number }): Hole | null => {
    const h = { c: Math.round(p.x), y: Math.round(p.y) };
    return isHole(board, h) && Math.abs(p.x - h.c) < 0.45 && Math.abs(p.y - h.y) < 0.45 ? h : null;
  };

  const startPan = (e: PointerEvent, deselect: boolean) => {
    pan.current = { x: e.clientX, y: e.clientY, from: camRef.current, moved: false, deselect };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button === 1 || (e.button === 0 && spaceHeld.current)) {
      e.preventDefault();
      startPan(e, false);
      return;
    }
    if (e.button !== 0) return;
    const p = pointAt(e);
    const target = e.target as Element;
    const partId = target.closest('[data-part]')?.getAttribute('data-part');
    const wireId = target.closest('[data-wire]')?.getAttribute('data-wire');
    if (tool.kind === 'wire') {
      const end = socketNear(p) ?? holeNear(p);
      if (end) finishWire(end);
      else startPan(e, false);
      return;
    }
    if (tool.kind === 'place') {
      placeAt(tool.type, p, e.shiftKey);
      return;
    }
    if (partId) {
      setSelected(partId);
      setTab('part');
      const part = doc.parts.find((x) => x.id === partId);
      if (part && running) {
        if (part.type === 'button') {
          sim.current?.press(part.id, true);
          const up = () => {
            sim.current?.press(part.id, false);
            window.removeEventListener('pointerup', up);
          };
          window.addEventListener('pointerup', up);
        } else if (part.type === 'slide') setProp(part, 'on', !part.props.on);
        else if (part.type === 'dipswitch') {
          const k = target.getAttribute('data-switch');
          if (k !== null) setProp(part, 'on', Number(part.props.on ?? 0) ^ (1 << Number(k)));
        } else if (part.type === 'clock' && part.props.manual) sim.current?.stepClock(part.id);
      }
      if (part) {
        drag.current = { id: partId, start: p, moved: false, part };
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
      }
      return;
    }
    if (wireId) {
      setSelected(wireId);
      setTab('part');
      return;
    }
    startPan(e, true);
  };

  const onPointerMove = (e: PointerEvent) => {
    const pn = pan.current;
    if (pn) {
      const dx = e.clientX - pn.x;
      const dy = e.clientY - pn.y;
      if (!pn.moved && Math.hypot(dx, dy) > 3) {
        pn.moved = true;
        setPanning(true);
      }
      if (pn.moved) setCam({ ...pn.from, x: pn.from.x - dx / pn.from.k, y: pn.from.y - dy / pn.from.k });
      return;
    }
    const p = pointAt(e);
    setHover(p);
    const d = drag.current;
    if (!d) return;
    const dc = Math.round(p.x - d.start.x);
    const dy = Math.round(p.y - d.start.y);
    if (dc !== 0 || dy !== 0) d.moved = true;
    if (d.moved) setDragAt({ dc, dy });
  };

  const onPointerUp = () => {
    const pn = pan.current;
    if (pn) {
      pan.current = null;
      setPanning(false);
      if (!pn.moved && pn.deselect) setSelected(null);
      return;
    }
    const d = drag.current;
    drag.current = null;
    const at = dragAt;
    setDragAt(null);
    if (!d?.moved || !at) return;
    const moved: BbPart = { ...d.part, c: d.part.c + at.dc, y: d.part.y + at.dy };
    const spec = specOf(moved);
    if (spec && !spec.offboard) {
      const others = new Set<string>();
      for (const [k, what] of analyse({ ...doc, parts: doc.parts.filter((x) => x.id !== d.id) }).used) if (what) others.add(k);
      const bad = placedPins(moved, spec).find((x) => !x.hole || !isHole(board, x.hole) || others.has(`${x.hole.c},${x.hole.y}`));
      if (bad) return notify(`It does not fit there: pin ${bad.name} would be off the board or in a taken hole.`, 'error');
    }
    // Wires plugged into a board beside the breadboard move with it.
    setDoc({ ...doc, parts: doc.parts.map((x) => (x.id === d.id ? moved : x)) });
  };

  /* ---------------------------------------------------------- outputs -- */

  const pictureSvg = () => (svg.current ? standaloneSvg(svg.current, canvasSize(board)) : '');
  const fileName = (ext: string) => `${doc.title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'breadboard'}.${ext}`;

  const openLayout = () =>
    attempt(async () => {
      const file = await pickFile('.json,.bbr.json');
      if (!file) return;
      const parsed = validDoc(JSON.parse(await readTextFile(file)));
      if (!parsed) throw new Error('That file is not a Breadboard Router layout.');
      replaceDoc(parsed);
    });

  const openHex = (part: BbPart) =>
    attempt(async () => {
      const file = await pickFile('.hex,.ihex');
      if (!file) return;
      const hex = await readTextFile(file);
      if (!/^:[0-9A-Fa-f]{10}/m.test(hex)) throw new Error('That is not an Intel HEX file (compile with "Export compiled binary" in the Arduino IDE).');
      setDoc({ ...doc, firmware: { ...doc.firmware, [part.id]: { kind: 'hex', name: file.name, hex } } });
    });

  if (!ready) return <p class="tone-muted">Opening…</p>;

  const ghost = (() => {
    if (tool.kind !== 'place' || !hover) return null;
    const spec = PART_BY_ID.get(tool.type);
    if (!spec) return null;
    const h = { c: Math.round(hover.x), y: Math.round(hover.y) };
    const anchor = spec.offboard ? { c: h.c, y: Math.max(17, h.y) } : anchorFor(spec, h, rot);
    return { id: 'ghost', type: tool.type, c: anchor.c, y: anchor.y, rot: spec.turns.includes(rot) ? rot : (spec.turns[0] as number), props: defaultProps(spec), label: '' } as BbPart;
  })();
  const netOptions = analysis.nets.filter((n) => n.members.length > 1);
  const placing = tool.kind === 'place' ? PART_BY_ID.get(tool.type) : undefined;
  const cutTotal = cuts.filter((c) => !c.dupont).reduce((n, c) => n + c.cut, 0);
  const emptyBoard = doc.parts.every((p) => p.type === 'supply') && doc.wires.length === 0;
  const columns = [showParts ? 'var(--bbr-bin)' : '', 'minmax(0, 1fr)', showSide ? 'var(--bbr-side)' : ''].filter(Boolean).join(' ');
  const status = pending
    ? `Wire from ${endName(doc, pending)}: click the other end (Esc cancels)`
    : hover && view === 'board'
      ? holeStatus(hover, analysis, s, running)
      : placing
        ? `Placing ${shortName(placing)}: click a hole, R turns it, Shift keeps placing, Esc stops`
        : tool.kind === 'wire'
          ? 'Click a hole or a socket to start a wire'
          : 'Drag parts to move them; drag empty space to move around';

  return (
    <div class={`tool bbr-tool${maxed ? ' is-max' : ''}`} data-testid="tool" data-state="done">
      <div class="bbr-toolbar" role="toolbar" aria-label="Breadboard Router">
        <div class="bbr-group">
          <ToolButton glyph="panelLeft" label={showParts ? 'Hide the parts' : 'Show the parts'} pressed={showParts} onClick={() => setShowParts((v) => !v)} />
          <select
            class="select select-small bbr-examples"
            aria-label="Open an example"
            data-testid="bbr-example"
            value=""
            onChange={(e) => {
              const ex = EXAMPLES.find((x) => x.id === e.currentTarget.value);
              if (ex) replaceDoc(ex.make());
            }}
          >
            <option value="">Examples…</option>
            {EXAMPLES.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          <ToolButton glyph="newFile" label="New layout" onClick={() => replaceDoc(emptyDoc(doc.board))} />
          <ToolButton glyph="open" label="Open a layout" onClick={() => void openLayout()} />
          <ToolButton glyph="save" label="Save the layout" onClick={() => void saveFile(fileName('bbr.json'), JSON.stringify(doc, null, 2), 'application/json')} />
        </div>
        <div class="bbr-group">
          <ToolButton glyph="undo" label="Undo" shortcut="Ctrl+Z" disabled={!history.current.undo.length} onClick={undo} />
          <ToolButton glyph="redo" label="Redo" shortcut="Ctrl+Y" disabled={!history.current.redo.length} onClick={redo} />
        </div>
        <div class="bbr-group">
          <ToolButton glyph="pointer" label="Select" shortcut="V" text pressed={tool.kind === 'select'} onClick={() => chooseTool('select')} testId="bbr-tool-select" />
          <ToolButton glyph="wire" label="Wire" shortcut="W" text pressed={tool.kind === 'wire'} onClick={() => chooseTool('wire')} testId="bbr-tool-wire" />
          <ToolButton glyph="turn" label="Turn" shortcut="R" disabled={!selectedPart && tool.kind !== 'place'} onClick={rotateSelected} />
          <ToolButton glyph="trash" label="Remove" shortcut="Delete" disabled={!selected} onClick={removeSelected} />
        </div>
        <span class="bbr-grow" />
        <div class="bbr-group">
          <ToolButton glyph="top" label="Top" text pressed={view === 'board'} onClick={() => setView('board')} />
          <ToolButton glyph="cube" label="3D" text pressed={view === '3d'} onClick={() => setView('3d')} />
        </div>
        <div class="bbr-group">
          <button
            type="button"
            class={`bbr-run${running ? ' is-running' : ''}`}
            data-testid="bbr-run"
            aria-pressed={running}
            title={running ? 'Pause the simulation' : 'Run the simulation'}
            onClick={() => setRunning((r) => !r)}
          >
            <Glyph name={running ? 'pause' : 'play'} />
            {running ? 'Pause' : 'Run'}
          </button>
          <select class="select select-small" aria-label="Speed" title="Simulation speed" value={String(speed)} onChange={(e) => setSpeed(Number(e.currentTarget.value))}>
            {[0.1, 0.25, 0.5, 1, 2, 5].map((x) => (
              <option key={x} value={String(x)}>
                {x}×
              </option>
            ))}
          </select>
        </div>
        <div class="bbr-group">
          <ToolButton glyph="panelRight" label={showSide ? 'Hide the inspector' : 'Show the inspector'} pressed={showSide} onClick={() => setShowSide((v) => !v)} />
          <ToolButton
            glyph={maxed ? 'shrink' : 'expand'}
            label={maxed ? 'Leave the full window' : 'Use the full window'}
            shortcut={maxed ? 'Esc' : undefined}
            pressed={maxed}
            onClick={() => setMaxed((v) => !v)}
          />
        </div>
      </div>

      <div class="bbr-main" style={{ '--bbr-columns': columns }}>
        {showParts && (
          <PartsBin
            search={search}
            onSearch={setSearch}
            family={family}
            onFamily={setFamily}
            active={placing?.id ?? null}
            onPick={pickPart}
            onDragPart={(spec) => {
              dragType.current = spec.id;
              pickPart(spec);
            }}
            onDragEnd={() => {
              if (!dragType.current) return;
              dragType.current = null;
              setTool({ kind: 'select' });
              setHover(null);
            }}
            onPower={supply ? null : () => placePart('supply', { c: board.railFrom, y: -4 })}
          />
        )}

        <div
          ref={stage}
          class={`bbr-stage is-${tool.kind}${panning ? ' is-panning' : ''}${view === '3d' ? ' is-3d' : ''}`}
          style={view === 'board' ? matStyle(camNow) : undefined}
          onDragOver={(e) => {
            if (!dragType.current || view !== 'board') return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
            setHover(pointAt(e));
          }}
          onDragLeave={() => setHover(null)}
          onDrop={(e) => {
            const type = dragType.current;
            dragType.current = null;
            if (!type || view !== 'board') return;
            e.preventDefault();
            placeAt(type, pointAt(e), false);
            setHover(null);
          }}
        >
          {view === 'board' ? (
            <svg
              ref={svg}
              xmlns="http://www.w3.org/2000/svg"
              class="bbr-svg"
              width="100%"
              height="100%"
              viewBox={`${camNow.x} ${camNow.y} ${(stageSize.w || 1) / camNow.k} ${(stageSize.h || 1) / camNow.k}`}
              preserveAspectRatio="xMinYMin meet"
              data-testid="bbr-board"
              aria-label={`Breadboard: ${doc.parts.length} parts, ${doc.wires.length} wires`}
              role="application"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onPointerLeave={() => setHover(null)}
            >
              <BoardHoles
                board={board}
                highlight={(c, y) => {
                  if (pending && !isSocket(pending) && pending.c === c && pending.y === y) return 'is-pending';
                  if (highlightNet !== undefined && analysis.stripNet({ c, y }) === highlightNet) return 'is-net';
                  return null;
                }}
              />
              {doc.parts.map((part) => {
                const moving = dragAt && drag.current?.id === part.id;
                const shown = moving ? { ...part, c: part.c + dragAt.dc, y: part.y + dragAt.dy } : part;
                return <PartShape key={part.id} part={shown} view={running && s ? s.view(part.id) : {}} selected={selected === part.id} problem={errorParts.has(part.id)} />;
              })}
              {doc.wires.map((w) => {
                const pts = wirePoints(doc, w);
                if (!pts) return null;
                const d =
                  pts.length === 2 && (w.route === 'direct' || isSocket(w.a) || isSocket(w.b))
                    ? arc(pts[0] as { x: number; y: number }, pts[1] as { x: number; y: number })
                    : `M${pts.map((p) => `${X(p.x)} ${Y(p.y)}`).join(' L')}`;
                return (
                  <g key={w.id} data-wire={w.id} class={`bbr-wire${selected === w.id ? ' is-selected' : ''}`}>
                    <path d={d} class="bbr-wire-shadow" />
                    <path d={d} stroke={w.colour} class="bbr-wire-core" />
                    {pts
                      .filter((_, i) => i === 0 || i === pts.length - 1)
                      .map((p) => (
                        <circle key={`${p.x},${p.y}`} cx={X(p.x)} cy={Y(p.y)} r={2.4} class="bbr-wire-end" />
                      ))}
                  </g>
                );
              })}
              {ghost && (
                <g class="bbr-ghost">
                  <PartShape part={ghost} view={{}} selected={false} problem={false} />
                </g>
              )}
              {pending && hover && tool.kind === 'wire' && <line x1={X(endXY(doc, pending).x)} y1={Y(endXY(doc, pending).y)} x2={X(hover.x)} y2={Y(hover.y)} class="bbr-rubber" stroke={colour} />}
            </svg>
          ) : (
            <canvas ref={canvas3d} class="bbr-canvas3d" data-testid="bbr-3d" aria-label="The breadboard in 3D: drag to turn, scroll to zoom" />
          )}

          {view === 'board' && tool.kind === 'wire' && (
            <div class="bbr-float bbr-float-top" role="group" aria-label="Wire options">
              <select class="select select-small" aria-label="How wires run" title="How wires run (F)" value={route} onChange={(e) => setRoute(e.currentTarget.value as Route)}>
                <option value="h">Flat: across, then down</option>
                <option value="v">Flat: down, then across</option>
                <option value="direct">Flying, straight over</option>
              </select>
              <span class="bbr-swatches">
                {WIRE_COLOURS.map(([hex, name]) => (
                  <button
                    key={hex}
                    type="button"
                    class={`bbr-swatch${hex === colour ? ' is-on' : ''}`}
                    style={{ background: hex }}
                    aria-label={`${name} wire`}
                    title={`${name} (wires to the rails take red and black by themselves)`}
                    aria-pressed={hex === colour}
                    onClick={() => setColour(hex)}
                  />
                ))}
              </span>
            </div>
          )}
          {view === 'board' && placing && (
            <div class="bbr-float bbr-float-top">
              <strong>{shortName(placing)}</strong>
              <span class="tone-muted">Click a hole · R turns it · Esc stops</span>
              <button type="button" class="button button-small button-quiet" onClick={() => setTool({ kind: 'select' })}>
                Stop
              </button>
            </div>
          )}
          {view === 'board' && emptyBoard && tool.kind === 'select' && (
            <div class="bbr-empty">
              <p>
                <strong>Pick a part on the left</strong> and click a hole to place it, or drag it onto the board. Then press <kbd>W</kbd> and click two holes to run a wire.
              </p>
            </div>
          )}
          {view === 'board' && (
            <div class="bbr-float bbr-zoom" role="group" aria-label="Zoom">
              <button type="button" class="bbr-tb" aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoomBy(0.8)}>
                <Glyph name="minus" />
              </button>
              <button type="button" class="bbr-zoom-level" title="Fit the board (0)" onClick={() => setCam(null)}>
                {Math.round(camNow.k * 100)}%
              </button>
              <button type="button" class="bbr-tb" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomBy(1.25)}>
                <Glyph name="plus" />
              </button>
              <button type="button" class="bbr-tb" aria-label="Fit the board" title="Fit the board (0)" onClick={() => setCam(null)}>
                <Glyph name="fit" />
              </button>
            </div>
          )}
        </div>

        {showSide && (
          <aside class="bbr-side" aria-label="Inspector">
            <div class="bbr-tabs" role="tablist" aria-label="Panels">
              {TABS.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} class={`bbr-tab${tab === t.id ? ' is-on' : ''}`} onClick={() => setTab(t.id)} data-testid={`bbr-tab-${t.id}`}>
                  {t.label}
                  {t.id === 'checks' && serious.length > 0 && <span class={`bbr-badge${serious.some((p) => p.level === 'error') ? ' is-bad' : ''}`}>{serious.length}</span>}
                </button>
              ))}
            </div>
            <div class="bbr-side-body">
              {tab === 'part' && (
                <div class="bbr-panel" data-testid="bbr-selection">
                  {selectedPart ? (
                    <PartPanel
                      part={selectedPart}
                      doc={doc}
                      sim={s}
                      running={running}
                      analysis={analysis}
                      serial={serial[selectedPart.id] ?? ''}
                      serialLine={serialLine}
                      onSerialLine={setSerialLine}
                      onLabel={(label) => updatePart(selectedPart.id, { label })}
                      onProp={(key, value) => setProp(selectedPart, key, value)}
                      onRotate={rotateSelected}
                      onRemove={removeSelected}
                      onFirmware={(id) => setDoc({ ...doc, firmware: { ...doc.firmware, [selectedPart.id]: { kind: 'example', id } } })}
                      onHex={() => void openHex(selectedPart)}
                    />
                  ) : selectedWire ? (
                    <WirePanel
                      wire={selectedWire}
                      doc={doc}
                      onChange={(change) => setDoc({ ...doc, wires: doc.wires.map((w) => (w.id === selectedWire.id ? { ...w, ...change } : w)) })}
                      onRemove={removeSelected}
                    />
                  ) : (
                    <div class="bbr-part-panel">
                      <h3 class="bbr-panel-title">Layout</h3>
                      <label class="bbr-field">
                        <span class="control-label">Title</span>
                        <input class="input input-small" value={doc.title} onChange={(e) => setDoc({ ...doc, title: e.currentTarget.value })} />
                      </label>
                      <label class="bbr-field">
                        <span class="control-label">Breadboard</span>
                        <select
                          class="select select-small"
                          value={doc.board}
                          onChange={(e) => {
                            const size2 = e.currentTarget.value as BoardSize;
                            setDoc({ ...doc, board: size2, parts: doc.parts.map((p) => (p.type === 'supply' ? { ...p, c: BOARDS[size2].railFrom } : p)) });
                            setCam(null);
                          }}
                        >
                          {Object.values(BOARDS).map((b) => (
                            <option key={b.size} value={b.size}>
                              {b.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label class="bbr-check">
                        <input type="checkbox" checked={doc.splitRails} onChange={(e) => setDoc({ ...doc, splitRails: e.currentTarget.checked })} /> Power rails split in the middle
                      </label>
                      {supply ? (
                        <button type="button" class="button button-small button-quiet" onClick={() => setSelected(supply.id)}>
                          Power module settings
                        </button>
                      ) : (
                        <button type="button" class="button button-small" onClick={() => placePart('supply', { c: board.railFrom, y: -4 })}>
                          Add the power module
                        </button>
                      )}
                      <p class="tone-muted">
                        {doc.parts.length} parts and {doc.wires.length} wires; {cutTotal} mm of wire to cut. The circuit is worked out every {DT * 1e3} ms of simulated time.
                      </p>
                      <h3 class="bbr-panel-title">Keys and mouse</h3>
                      <dl class="bbr-keys">
                        {KEYS.map(([k, what]) => (
                          <div key={k}>
                            <dt>{k}</dt>
                            <dd>{what}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                </div>
              )}
              {tab === 'checks' && (
                <ul class="bbr-panel bbr-problems" data-testid="bbr-checks">
                  {problems.length === 0 && <li class="tone-muted">No problems found.</li>}
                  {problems.map((p, i) => (
                    <li key={`${i}-${p.text}`} class={`bbr-problem is-${p.level}`}>
                      <button
                        type="button"
                        class="bbr-problem-text"
                        onClick={() => {
                          if (p.parts?.[0]) {
                            setSelected(p.parts[0]);
                            setTab('part');
                          }
                        }}
                      >
                        <span class="bbr-level">{p.level === 'error' ? 'Error' : p.level === 'warning' ? 'Warning' : 'Note'}</span> {p.text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {tab === 'sheet' && (
                <div class="bbr-panel" data-testid="bbr-sheet">
                  <div class="button-row">
                    <button
                      type="button"
                      class="button button-small"
                      disabled={view !== 'board'}
                      title={view !== 'board' ? 'Switch to the top view first' : undefined}
                      onClick={() => printDocument(buildSheetHtml(doc, pictureSvg()))}
                    >
                      Print build sheet
                    </button>
                    <button type="button" class="button button-small button-quiet" onClick={() => void saveFile(fileName('txt'), buildSheetText(doc), 'text/plain')}>
                      Save as text
                    </button>
                    <button type="button" class="button button-small button-quiet" disabled={view !== 'board'} onClick={() => void saveFile(fileName('svg'), pictureSvg(), 'image/svg+xml')}>
                      Save picture (SVG)
                    </button>
                  </div>
                  <label class="bbr-check">
                    Strip
                    <input
                      class="input input-small bbr-num"
                      type="number"
                      min={2}
                      max={15}
                      value={doc.cut.strip}
                      onChange={(e) => setDoc({ ...doc, cut: { ...doc.cut, strip: Number(e.currentTarget.value) || 6 } })}
                    />{' '}
                    mm at each end
                  </label>
                  <table class="data-table bbr-table" data-testid="bbr-cuts">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Wire</th>
                        <th>From</th>
                        <th>To</th>
                        <th class="num">Cut</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cuts.map((c, i) => (
                        <tr key={c.id} class={selected === c.id ? 'is-selected' : ''} onClick={() => setSelected(c.id)}>
                          <td class="num">{i + 1}</td>
                          <td>
                            <span class="bbr-dot" style={{ background: c.colour }} /> {c.colourName}
                          </td>
                          <td>{c.from}</td>
                          <td>{c.to}</td>
                          <td class="num">{c.dupont ? 'jumper' : `${c.cut} mm`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <h4 class="bbr-h">Parts</h4>
                  <ul class="bbr-bom">
                    {billOfMaterials(doc).map((b) => (
                      <li key={b.what}>
                        {b.count} × {b.what}
                        {b.refs.length ? <span class="tone-muted"> ({b.refs.join(', ')})</span> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {tab === 'nets' && (
                <ul class="bbr-panel bbr-nets" data-testid="bbr-nets">
                  {netOptions.map((n) => (
                    <li key={n.index}>
                      <strong>{n.name}</strong>
                      {running && s ? <span class="num"> {s.netVolts(n.index).toFixed(2)} V</span> : null}
                      <span class="tone-muted"> {n.members.join(', ')}</span>
                    </li>
                  ))}
                </ul>
              )}
              {tab === 'logic' && (
                <div class="bbr-panel" data-testid="bbr-scope">
                  <p class="tone-muted">Pick up to four nets to watch; set the clock module to single steps and press Step to go one pulse at a time.</p>
                  {traces.map((net, i) => (
                    <label key={i} class="bbr-trace-pick">
                      <span class="bbr-dot" style={{ background: TRACE_COLOURS[i] }} />
                      <select
                        class="select select-small"
                        aria-label={`Trace ${i + 1}`}
                        value={net === null ? '' : String(net)}
                        onChange={(e) => {
                          traceData.current[i] = [];
                          const v = e.currentTarget.value;
                          setTraces((t) => t.map((x, k) => (k === i ? (v === '' ? null : Number(v)) : x)));
                        }}
                      >
                        <option value="">Off</option>
                        {netOptions.map((n) => (
                          <option key={n.index} value={String(n.index)}>
                            {n.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                  {doc.parts
                    .filter((p) => p.type === 'clock' && p.props.manual)
                    .map((p) => (
                      <button key={p.id} type="button" class="button button-small" onClick={() => sim.current?.stepClock(p.id)}>
                        Step {p.label}
                      </button>
                    ))}
                  <Scope traces={traces} data={traceData.current} />
                  <p class="tone-muted">One screen is about {((TRACE_LENGTH * 50) / 1000).toFixed(0)} s of real time.</p>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      <div class="bbr-statusbar">
        <span class="bbr-status" data-testid="bbr-status">
          {status}
        </span>
        <span class="bbr-grow" />
        {serious.length > 0 && (
          <button
            type="button"
            class={`bbr-status-issues${serious.some((p) => p.level === 'error') ? ' is-bad' : ''}`}
            onClick={() => {
              setShowSide(true);
              setTab('checks');
            }}
          >
            {serious.length} {serious.length === 1 ? 'problem' : 'problems'}
          </button>
        )}
        <span class="bbr-status-item">
          {doc.parts.length} parts, {doc.wires.length} wires, {cutTotal} mm to cut
        </span>
        <span class="bbr-status-item bbr-time" data-testid="bbr-time">
          {running ? '' : 'Paused at '}
          {(s?.time ?? 0).toFixed(1)} s{running && s && s.ratio < 0.8 * speed ? ` (${s.ratio.toFixed(2)}× real time)` : ''}
        </span>
      </div>
    </div>
  );
}

function PartsBin(props: {
  search: string;
  onSearch: (text: string) => void;
  family: Family;
  onFamily: (f: Family) => void;
  active: string | null;
  onPick: (spec: PartSpec) => void;
  onDragPart: (spec: PartSpec) => void;
  onDragEnd: () => void;
  onPower: (() => void) | null;
}) {
  const searching = props.search.trim() !== '';
  const list = searching ? searchParts(props.search).filter((p) => p.id !== 'supply') : CATALOG.filter((p) => p.id !== 'supply' && (!p.chip || p.chip.family === props.family));
  return (
    <nav class="bbr-bin" aria-label="Parts">
      <div class="bbr-bin-head">
        <input
          class="input input-small"
          type="search"
          placeholder="Find a part: 74HC595, LED…"
          aria-label="Find a part"
          value={props.search}
          data-testid="bbr-search"
          onInput={(e) => props.onSearch(e.currentTarget.value)}
        />
      </div>
      <div class="bbr-bin-scroll">
        {GROUPS.filter((g) => g !== 'Power').map((g) => {
          const items = list.filter((p) => p.group === g);
          const chips = g === 'Logic chips' && !searching;
          if (!items.length && !chips) return null;
          return (
            <section key={g} class="bbr-bin-group" aria-label={g}>
              <h3 class="bbr-bin-title">{g}</h3>
              {chips && <Segmented label="Logic family" value={props.family} choices={FAMILY_CHOICES} onChange={props.onFamily} />}
              <div class="bbr-tiles">
                {items.map((p) => (
                  <PartTile key={p.id} spec={p} active={props.active === p.id} onPick={props.onPick} onDrag={props.onDragPart} onDragEnd={props.onDragEnd} />
                ))}
              </div>
              {chips && !items.length && <p class="tone-muted bbr-bin-note">No chips in this family yet.</p>}
            </section>
          );
        })}
        {searching && !list.length && <p class="tone-muted bbr-bin-note">No part matches “{props.search.trim()}”.</p>}
        {props.onPower && (
          <button type="button" class="button button-small bbr-bin-power" onClick={props.onPower}>
            Add the power module
          </button>
        )}
      </div>
    </nav>
  );
}

function PartTile({ spec, active, onPick, onDrag, onDragEnd }: { spec: PartSpec; active: boolean; onPick: (s: PartSpec) => void; onDrag: (s: PartSpec) => void; onDragEnd: () => void }) {
  const icon = useMemo(() => <PartIcon spec={spec} />, [spec.id]);
  const title = spec.chip ? `${partNumber(spec.chip.def, spec.chip.family)}: ${spec.chip.def.title}` : spec.name;
  return (
    <button
      type="button"
      class={`bbr-tile${active ? ' is-active' : ''}`}
      title={`${title}. Click, then click a hole; or drag it onto the board.`}
      aria-pressed={active}
      data-testid={`bbr-part-${spec.id}`}
      draggable
      onClick={() => onPick(spec)}
      onDragStart={(e) => {
        e.dataTransfer?.setData('text/plain', spec.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
        onDrag(spec);
      }}
      onDragEnd={onDragEnd}
    >
      {icon}
      <span class="bbr-tile-name">{shortName(spec)}</span>
      {spec.chip && <span class="bbr-tile-sub">{spec.chip.def.title}</span>}
    </button>
  );
}

const GLYPHS = {
  pointer: <path d="M4 2.5v10.6l2.7-2.5 1.9 4.2 1.9-.9-1.9-4.1 3.6-.3z" fill="currentColor" stroke="none" />,
  wire: (
    <>
      <path d="M3.2 12.3c3.4 0 3-8.6 6.6-8.6h3" />
      <circle cx="3" cy="12.4" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="13" cy="3.7" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  undo: <path d="M5.5 3.8 2.6 6.7l2.9 2.9M2.9 6.7h6.4a3.4 3.4 0 0 1 0 6.8H7.2" />,
  redo: <path d="m10.5 3.8 2.9 2.9-2.9 2.9m2.6-2.9H6.7a3.4 3.4 0 0 0 0 6.8h2.1" />,
  turn: <path d="M13 8.5a5 5 0 1 1-1.4-3.6M13.2 2.6v3.1h-3.1" />,
  trash: <path d="M3 4.5h10M6.4 4.5V2.8h3.2v1.7M4.4 4.5l.7 9h5.8l.7-9" />,
  fit: <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  plus: <path d="M8 3.5v9M3.5 8h9" />,
  minus: <path d="M3.5 8h9" />,
  expand: <path d="M9.5 2.5h4v4m0-4L9 7M6.5 13.5h-4v-4m0 4L7 9" />,
  shrink: <path d="M13.5 2.5 9.3 6.7m0-3.7v3.7H13M2.5 13.5l4.2-4.2m0 3.7V9.3H3" />,
  panelLeft: (
    <>
      <rect x="2.5" y="2.8" width="11" height="10.4" rx="1.6" />
      <path d="M6.3 2.8v10.4" />
    </>
  ),
  panelRight: (
    <>
      <rect x="2.5" y="2.8" width="11" height="10.4" rx="1.6" />
      <path d="M9.7 2.8v10.4" />
    </>
  ),
  play: <path d="M5 3.3v9.4L12.4 8z" fill="currentColor" />,
  pause: <path d="M5.6 3.5v9M10.4 3.5v9" stroke-width="2.2" />,
  newFile: <path d="M4 2.5h5l3 3v8H4zM9 2.5v3h3M8 7.8v3.8M6.1 9.7h3.8" />,
  open: <path d="M2.5 12.8V3.5h3.8l1.3 1.4h5.9v2M2.5 12.8l1.8-5h10l-1.9 5z" />,
  save: <path d="M3 2.5h8.2l1.8 1.8v9.2H3zM5.5 2.5v3.3h4.6V2.5M5 13.5V9.6h6v3.9" />,
  cube: <path d="M8 2 13.5 5v6L8 14l-5.5-3V5zM2.5 5 8 8l5.5-3M8 8v6" />,
  top: (
    <>
      <rect x="2.5" y="4" width="11" height="8" rx="1" />
      <path d="M5.2 6.6h0M8 6.6h0M10.8 6.6h0M5.2 9.4h0M8 9.4h0M10.8 9.4h0" stroke-width="1.9" />
    </>
  ),
} as const;

type GlyphName = keyof typeof GLYPHS;

function Glyph({ name }: { name: GlyphName }) {
  return (
    <svg class="bbr-glyph" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      {GLYPHS[name]}
    </svg>
  );
}

function ToolButton(props: { glyph: GlyphName; label: string; shortcut?: string | undefined; pressed?: boolean; disabled?: boolean; text?: boolean; onClick: () => void; testId?: string }) {
  return (
    <button
      type="button"
      class={`bbr-tb${props.pressed ? ' is-on' : ''}${props.text ? ' has-text' : ''}`}
      aria-pressed={props.pressed === undefined ? undefined : props.pressed}
      aria-label={props.text ? undefined : props.label}
      title={props.shortcut ? `${props.label} (${props.shortcut})` : props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      data-testid={props.testId}
    >
      <Glyph name={props.glyph} />
      {props.text && <span>{props.label}</span>}
    </button>
  );
}

const arc = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  const lift = Math.min(3, Math.hypot(b.x - a.x, b.y - a.y) / 4);
  return `M${X(a.x)} ${Y(a.y)} Q${X((a.x + b.x) / 2)} ${Y((a.y + b.y) / 2 - lift)} ${X(b.x)} ${Y(b.y)}`;
};

const endXY = (doc: BbDoc, e: End) => {
  if (!isSocket(e)) return { x: e.c, y: e.y };
  const part = doc.parts.find((p) => p.id === e.part);
  return (part && placedPins(part).find((p) => p.name === e.pin)?.point) ?? { x: 0, y: 0 };
};

function holeStatus(p: { x: number; y: number }, analysis: ReturnType<typeof analyse>, s: BbSim | null, running: boolean): string {
  const h = { c: Math.round(p.x), y: Math.round(p.y) };
  if (!isHole(analysis.board, h)) return '';
  const net = analysis.stripNet(h);
  const name = net === undefined ? '' : analysis.nets[net]?.name;
  const volts = net !== undefined && running && s ? ` ${s.netVolts(net).toFixed(2)} V` : '';
  return `${holeName(h)}${name ? ` · ${name}` : ''}${volts}`;
}

function PropEditor({ spec, value, onChange }: { spec: PropSpec; value: unknown; onChange: (v: string | number | boolean) => void }) {
  if (spec.kind === 'boolean') {
    return (
      <label class="bbr-check">
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.currentTarget.checked)} /> {spec.label}
      </label>
    );
  }
  if (spec.kind === 'choice') {
    return (
      <label class="bbr-field">
        <span class="control-label">{spec.label}</span>
        <select class="select select-small" value={String(value)} onChange={(e) => onChange(e.currentTarget.value)}>
          {spec.choices?.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const n = typeof value === 'number' ? value : Number(spec.default);
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: every branch below puts its control inside the label
    <label class="bbr-field">
      <span class="control-label">
        {spec.label}
        {spec.unit ? ` (${spec.unit})` : ''}
      </span>
      {spec.key === 'position' ? (
        <input type="range" min={0} max={1} step={0.01} value={n} onInput={(e) => onChange(Number(e.currentTarget.value))} />
      ) : (
        <input
          class="input input-small"
          value={spec.unit ? formatSi(n, '', 4).trim() : String(n)}
          data-testid={`bbr-prop-${spec.key}`}
          onChange={(e) => {
            const parsed = spec.unit ? parseSi(e.currentTarget.value, spec.unit) : Number(e.currentTarget.value);
            if (parsed === null || !Number.isFinite(parsed)) return notify(`"${e.currentTarget.value}" is not a value for ${spec.label.toLowerCase()}.`, 'error');
            const clamped = Math.min(spec.max ?? Number.POSITIVE_INFINITY, Math.max(spec.min ?? Number.NEGATIVE_INFINITY, parsed));
            onChange(spec.key === 'span' ? Math.round(clamped) : clamped);
          }}
        />
      )}
    </label>
  );
}

function PartPanel(props: {
  part: BbPart;
  doc: BbDoc;
  sim: BbSim | null;
  running: boolean;
  analysis: ReturnType<typeof analyse>;
  serial: string;
  serialLine: string;
  onSerialLine: (s: string) => void;
  onLabel: (label: string) => void;
  onProp: (key: string, value: string | number | boolean) => void;
  onRotate: () => void;
  onRemove: () => void;
  onFirmware: (id: string) => void;
  onHex: () => void;
}) {
  const { part, doc, sim, running, analysis } = props;
  const spec = specOf(part);
  if (!spec) return null;
  const view = running && sim ? sim.view(part.id) : {};
  const chip = spec.chip?.def;
  const firmware = doc.firmware[part.id];
  return (
    <div class="bbr-part-panel">
      <div class="bbr-row">
        <input class="input input-small bbr-label" aria-label="Reference" value={part.label} onChange={(e) => props.onLabel(e.currentTarget.value)} />
        <span class="tone-muted">{spec.chip ? `${spec.chip.def.title} (${FAMILIES[spec.chip.family].name})` : spec.name}</span>
      </div>
      {spec.props.map((p) => (
        <PropEditor key={p.key} spec={p} value={part.props[p.key] ?? p.default} onChange={(v) => props.onProp(p.key, v)} />
      ))}
      <div class="button-row">
        {spec.turns.length > 1 && (
          <button type="button" class="button button-small button-quiet" onClick={props.onRotate}>
            Turn (R)
          </button>
        )}
        {part.type === 'clock' && part.props.manual && (
          <button type="button" class="button button-small" onClick={() => sim?.stepClock(part.id)}>
            Step
          </button>
        )}
        <button type="button" class="button button-small button-quiet" onClick={props.onRemove}>
          Remove
        </button>
      </div>
      {view.powered === false && chip && (
        <p class="tone-bad">
          Not powered: connect pin {chip.vcc} to + and pin {chip.gnd} to −.
        </p>
      )}
      {(part.type === 'nano' || part.type === 'uno') && (
        <div class="bbr-firmware">
          <label class="bbr-field">
            <span class="control-label">Program</span>
            <select
              class="select select-small"
              value={firmware?.kind === 'example' ? firmware.id : firmware?.kind === 'hex' ? 'hex' : 'blink'}
              onChange={(e) => (e.currentTarget.value === 'hex' ? props.onHex() : props.onFirmware(e.currentTarget.value))}
            >
              {AVR_EXAMPLES.filter((e) => e.chip === 'atmega328p').map((e) => (
                <option key={e.id} value={e.id}>
                  Example: {e.id}
                </option>
              ))}
              <option value="hex">{firmware?.kind === 'hex' ? firmware.name : 'Open a .hex file…'}</option>
            </select>
          </label>
          <p class="tone-muted">{view.board === 'running' ? 'Running.' : view.board === 'stopped' ? 'Stopped.' : running ? 'Starting…' : 'Paused.'}</p>
          <pre class="bbr-serial" role="log" aria-label="Serial monitor">
            {props.serial || 'Serial output appears here.'}
          </pre>
          <form
            class="bbr-row"
            onSubmit={(e) => {
              e.preventDefault();
              sim?.mcu(part.id)?.serialSend(`${props.serialLine}\n`);
              props.onSerialLine('');
            }}
          >
            <input class="input input-small" aria-label="Send to the serial port" value={props.serialLine} onInput={(e) => props.onSerialLine(e.currentTarget.value)} />
            <button type="submit" class="button button-small button-quiet">
              Send
            </button>
          </form>
        </div>
      )}
      <table class="data-table bbr-table" data-testid="bbr-pins">
        <thead>
          <tr>
            <th>Pin</th>
            <th>Hole</th>
            <th>Net</th>
            {running && <th class="num">Volts</th>}
          </tr>
        </thead>
        <tbody>
          {placedPins(part, spec).map((pin, i) => {
            const net = analysis.pinNet.get(`${part.id}.${pin.name}`);
            const level = view.outputs?.[i];
            return (
              <tr key={pin.name}>
                <td>
                  {chip ? `${i + 1} ` : ''}
                  {pin.name.replace(/^(GND|RST|COM)\d$/, '$1')}
                  {level === true ? ' ↑' : level === false ? ' ↓' : ''}
                </td>
                <td>{pin.hole ? holeName(pin.hole) : 'socket'}</td>
                <td>{net === undefined ? '—' : analysis.nets[net]?.name}</td>
                {running && <td class="num">{net === undefined || !sim ? '' : sim.netVolts(net).toFixed(2)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function WirePanel({ wire, doc, onChange, onRemove }: { wire: BbWire; doc: BbDoc; onChange: (c: Partial<BbWire>) => void; onRemove: () => void }) {
  const cut = wireCuts({ ...doc, wires: [wire] })[0];
  return (
    <div class="bbr-part-panel">
      <p>
        Wire from <strong>{endName(doc, wire.a)}</strong> to <strong>{endName(doc, wire.b)}</strong>
      </p>
      {cut && <p class="tone-muted">{cut.dupont ? `A ready-made jumper, at least ${Math.ceil((cut.span * 1.3) / 10)} cm.` : `Cut ${cut.cut} mm (it spans ${cut.span.toFixed(1)} mm).`}</p>}
      <div class="bbr-row">
        {WIRE_COLOURS.map(([hex, name]) => (
          <button
            key={hex}
            type="button"
            class={`bbr-swatch${hex === wire.colour ? ' is-on' : ''}`}
            style={{ background: hex }}
            aria-label={`${name}`}
            aria-pressed={hex === wire.colour}
            onClick={() => onChange({ colour: hex })}
          />
        ))}
      </div>
      <label class="bbr-field">
        <span class="control-label">Runs</span>
        <select class="select select-small" value={wire.route} onChange={(e) => onChange({ route: e.currentTarget.value as Route })}>
          <option value="h">Flat: across, then down</option>
          <option value="v">Flat: down, then across</option>
          <option value="direct">Flying, straight over</option>
        </select>
      </label>
      <button type="button" class="button button-small button-quiet" onClick={onRemove}>
        Remove wire
      </button>
    </div>
  );
}

/** Up to four nets over the last few seconds, as voltage traces. */
function Scope({ traces, data }: { traces: (number | null)[]; data: number[][] }) {
  const w = 300;
  const rowH = 46;
  const shown = traces.map((t, i) => [t, i] as const).filter(([t]) => t !== null);
  return (
    <svg class="bbr-scope" viewBox={`0 0 ${w} ${Math.max(1, shown.length) * rowH}`} role="img" aria-label="Logic traces">
      {shown.map(([, i], row) => {
        const values = data[i] ?? [];
        const top = row * rowH + 4;
        const pts = values.map((v, k) => `${((k / TRACE_LENGTH) * w).toFixed(1)},${(top + (1 - Math.min(1, Math.max(0, v / 5.5))) * (rowH - 10)).toFixed(1)}`).join(' ');
        return (
          <g key={i}>
            <line x1={0} x2={w} y1={top + rowH - 10} y2={top + rowH - 10} class="bbr-scope-axis" />
            <polyline points={pts} fill="none" stroke={TRACE_COLOURS[i]} stroke-width={1.6} />
          </g>
        );
      })}
    </svg>
  );
}

export default defineCustomTool(BreadboardRouter);
