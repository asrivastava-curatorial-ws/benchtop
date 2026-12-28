/** A storyboard: scenes made of shots, shots made of panels, and what is drawn, said and heard in each of them. */
import { parseFountain, type ScriptScene, sayingTime, scenesOf } from './fountain';
import type { SetScene } from './set';

export type InkTool = 'pencil' | 'pen' | 'brush' | 'marker' | 'eraser' | 'fill' | 'line' | 'arrow' | 'box' | 'ellipse' | 'text';
/** One thing that was drawn.  Lengths are thousandths of the frame's height, from the stage's top left corner. */
export interface Stroke {
  readonly t: InkTool;
  readonly c: string;
  readonly s: number;
  /** 0 to 1. */
  readonly o: number;
  /** x, y and pressure, one point after the other. */
  readonly p: readonly number[];
  readonly text?: string;
  readonly bubble?: 'speech' | 'thought' | 'box';
  /** Filled as well as drawn, in this colour. */
  readonly fill?: string;
}
export interface Layer {
  readonly id: string;
  readonly name: string;
  readonly kind: 'draw' | 'picture' | 'set';
  readonly opacity: number;
  readonly hidden: boolean;
  readonly locked: boolean;
  readonly strokes: readonly Stroke[];
  /** The kept file of a picture; its middle, size and turn. */
  readonly file: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly turn: number;
  /** Figures and things from which the picture was made. */
  readonly set: SetScene | null;
}
/** What the camera sees of the stage: the middle, the width in frames, and its turn in degrees. */
export interface View {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly turn: number;
}
export type Entry = 'cut' | 'dissolve' | 'fade' | 'white' | 'wipe' | 'slide';
export const ENTRIES: readonly (readonly [Entry, string])[] = [
  ['cut', 'Cut'],
  ['dissolve', 'Dissolve'],
  ['fade', 'Through black'],
  ['white', 'Through white'],
  ['wipe', 'Wipe'],
  ['slide', 'Push'],
];
export interface Sound {
  readonly id: string;
  readonly file: string;
  readonly name: string;
  readonly kind: 'voice' | 'music' | 'effect';
  /** Seconds after the panel's beginning. */
  readonly at: number;
  /** dB. */
  readonly gain: number;
  readonly seconds: number;
}
export interface Panel {
  readonly id: string;
  /** The stage in frames: 2 by 1 is room for a pan. */
  readonly size: readonly [number, number];
  readonly layers: readonly Layer[];
  readonly seconds: number;
  readonly action: string;
  readonly speaker: string;
  readonly dialogue: string;
  readonly sound: string;
  readonly notes: string;
  readonly from: View;
  readonly to: View;
  readonly ease: 'smooth' | 'steady';
  readonly enter: { readonly kind: Entry; readonly seconds: number };
  readonly sounds: readonly Sound[];
  /** A mark of its own: '' or a colour. */
  readonly mark: string;
}
export interface Shot {
  readonly id: string;
  /** Its own name; '' counts. */
  readonly name: string;
  readonly size: string;
  readonly angle: string;
  readonly move: string;
  readonly lens: string;
  readonly support: string;
  readonly camera: string;
  readonly people: string;
  readonly props: string;
  readonly light: string;
  readonly notes: string;
  readonly day: string;
  /** Minutes that it takes to film. */
  readonly minutes: number;
  readonly state: 'open' | 'done' | 'dropped';
  readonly panels: readonly Panel[];
}
export interface Scene {
  readonly id: string;
  /** Its own number; '' counts. */
  readonly number: string;
  readonly heading: string;
  readonly synopsis: string;
  readonly shots: readonly Shot[];
}
export interface Remark {
  readonly id: string;
  readonly panel: string;
  readonly who: string;
  readonly text: string;
  readonly at: number;
  readonly done: boolean;
}
export interface Guide {
  readonly kind: 'none' | 'thirds' | 'cross' | 'one' | 'two' | 'three';
  readonly safe: boolean;
  /** Vanishing points in thousandths of the frame. */
  readonly points: readonly (readonly [number, number])[];
}
export interface Board {
  readonly v: 1;
  readonly id: string;
  readonly name: string;
  readonly author: string;
  readonly version: string;
  readonly aspect: readonly [number, number];
  readonly fps: number;
  readonly counting: 'letters' | 'numbers';
  /** The script, in Fountain. */
  readonly script: string;
  readonly scenes: readonly Scene[];
  readonly guide: Guide;
  readonly remarks: readonly Remark[];
  readonly logo: string;
}

let count = 0;
export const newId = (): string => `${Date.now().toString(36)}${(count++).toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const ASPECTS: readonly (readonly [string, readonly [number, number]])[] = [
  ['16 : 9, films and screens', [16, 9]],
  ['9 : 16, upright', [9, 16]],
  ['4 : 3', [4, 3]],
  ['1 : 1, square', [1, 1]],
  ['4 : 5, upright', [4, 5]],
  ['1.85 : 1, cinema', [1.85, 1]],
  ['2.39 : 1, wide cinema', [2.39, 1]],
  ['2 : 1, dome and 360°', [2, 1]],
  ['32 : 9, two projectors', [32, 9]],
];
export const FRAME = 1000;
export const wideOf = (b: Pick<Board, 'aspect'>): number => (FRAME * b.aspect[0]) / b.aspect[1];

export const newLayer = (more: Partial<Layer> = {}): Layer => ({
  id: newId(),
  name: 'Drawing',
  kind: 'draw',
  opacity: 1,
  hidden: false,
  locked: false,
  strokes: [],
  file: '',
  x: 0,
  y: 0,
  w: 0,
  h: 0,
  turn: 0,
  set: null,
  ...more,
});
export const wholeView = (wide: number, size: readonly [number, number] = [1, 1]): View => ({ x: (wide * Math.min(1, size[0])) / 2, y: (FRAME * Math.min(1, size[1])) / 2, scale: 1, turn: 0 });
export const newPanel = (wide: number, more: Partial<Panel> = {}): Panel => {
  const view = wholeView(wide, more.size);
  return {
    id: newId(),
    size: [1, 1],
    layers: [newLayer()],
    seconds: 2,
    action: '',
    speaker: '',
    dialogue: '',
    sound: '',
    notes: '',
    from: view,
    to: view,
    ease: 'smooth',
    enter: { kind: 'cut', seconds: 0.5 },
    sounds: [],
    mark: '',
    ...more,
  };
};
export const newShot = (panels: readonly Panel[], more: Partial<Shot> = {}): Shot => ({
  id: newId(),
  name: '',
  size: '',
  angle: '',
  move: '',
  lens: '',
  support: '',
  camera: '',
  people: '',
  props: '',
  light: '',
  notes: '',
  day: '',
  minutes: 0,
  state: 'open',
  ...more,
  panels,
});
export const newScene = (shots: readonly Shot[], more: Partial<Scene> = {}): Scene => ({ id: newId(), number: '', heading: '', synopsis: '', ...more, shots });
export function newBoard(name: string, more: Partial<Board> = {}): Board {
  const b: Board = {
    v: 1,
    id: newId(),
    name,
    author: '',
    version: '1',
    aspect: [16, 9],
    fps: 25,
    counting: 'letters',
    script: '',
    scenes: [],
    guide: { kind: 'none', safe: false, points: [] },
    remarks: [],
    logo: '',
    ...more,
  };
  return b.scenes.length ? b : { ...b, scenes: [newScene([newShot([newPanel(wideOf(b))])])] };
}
/** A copy with names of its own. */
export const copyPanel = (p: Panel): Panel => ({ ...p, id: newId(), layers: p.layers.map((l) => ({ ...l, id: newId() })), sounds: p.sounds.map((s) => ({ ...s, id: newId() })) });

/* ------------------------------------------------------------------- words for shots -- */

export const SHOT_SIZES: readonly (readonly [string, string])[] = [
  ['EWS', 'Extreme wide'],
  ['WS', 'Wide'],
  ['FS', 'Full figure'],
  ['MWS', 'Medium wide'],
  ['MS', 'Medium'],
  ['MCU', 'Medium close-up'],
  ['CU', 'Close-up'],
  ['ECU', 'Extreme close-up'],
  ['INS', 'Insert, a detail'],
  ['2S', 'Two people'],
  ['OTS', 'Over the shoulder'],
  ['POV', 'What somebody sees'],
  ['AER', 'From the air'],
];
export const ANGLES = ['Eye level', 'Low', 'High', 'From above', 'From the ground', 'Shoulder', 'Hip', 'Tilted'] as const;
export const MOVES = [
  'Still',
  'Pan left',
  'Pan right',
  'Tilt up',
  'Tilt down',
  'Push in',
  'Pull back',
  'Track left',
  'Track right',
  'Follow',
  'Arc',
  'Crane up',
  'Crane down',
  'Zoom in',
  'Zoom out',
  'Focus pull',
  'Hand-held',
] as const;
export const SUPPORTS = ['Tripod', 'Hand-held', 'Gimbal', 'Slider', 'Dolly', 'Crane', 'Drone', 'Shoulder', 'On the screen'] as const;

/* -------------------------------------------------------------------- where things are -- */

export interface Place {
  readonly panel: Panel;
  readonly shot: Shot;
  readonly scene: Scene;
  /** Counted over the whole board, and inside. */
  readonly index: number;
  readonly sceneAt: number;
  readonly shotAt: number;
  readonly panelAt: number;
}
const lists = new WeakMap<Board, Place[]>();
export function placesOf(b: Board): Place[] {
  const known = lists.get(b);
  if (known) return known;
  const out: Place[] = [];
  b.scenes.forEach((scene, sceneAt) => {
    scene.shots.forEach((shot, shotAt) => {
      shot.panels.forEach((panel, panelAt) => {
        out.push({ panel, shot, scene, index: out.length, sceneAt, shotAt, panelAt });
      });
    });
  });
  lists.set(b, out);
  return out;
}
export const placeOf = (b: Board, id: string): Place | undefined => placesOf(b).find((p) => p.panel.id === id);
/** A, B … Z, AA, AB; the letters I and O are left out, as on a slate. */
export function letters(n: number): string {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return `${n >= L.length ? letters(Math.floor(n / L.length) - 1) : ''}${L[n % L.length]}`;
}
export const sceneNumber = (s: Scene, at: number): string => s.number || String(at + 1);
export function shotLabel(b: Board, p: Pick<Place, 'scene' | 'sceneAt' | 'shot' | 'shotAt'>): string {
  const own = sceneNumber(p.scene, p.sceneAt);
  if (p.shot.name) return `${own}${/^\d/.test(p.shot.name) ? '.' : ''}${p.shot.name}`;
  return b.counting === 'letters' ? `${own}${letters(p.shotAt)}` : `${own}.${p.shotAt + 1}`;
}
export const panelLabel = (b: Board, p: Place): string => `${shotLabel(b, p)}${p.shot.panels.length > 1 ? `-${p.panelAt + 1}` : ''}`;

/* ------------------------------------------------------------------------ changing it -- */

export const changeScene = (b: Board, id: string, f: (s: Scene) => Scene): Board => ({ ...b, scenes: b.scenes.map((s) => (s.id === id ? f(s) : s)) });
export const changeShots = (b: Board, ids: ReadonlySet<string>, f: (s: Shot) => Shot): Board => ({
  ...b,
  scenes: b.scenes.map((s) => (s.shots.some((x) => ids.has(x.id)) ? { ...s, shots: s.shots.map((x) => (ids.has(x.id) ? f(x) : x)) } : s)),
});
export const changePanels = (b: Board, ids: ReadonlySet<string>, f: (p: Panel) => Panel): Board => ({
  ...b,
  scenes: b.scenes.map((s) =>
    s.shots.some((x) => x.panels.some((p) => ids.has(p.id)))
      ? { ...s, shots: s.shots.map((x) => (x.panels.some((p) => ids.has(p.id)) ? { ...x, panels: x.panels.map((p) => (ids.has(p.id) ? f(p) : p)) } : x)) }
      : s,
  ),
});
/** Shots without panels and scenes without shots go; a board keeps one panel. */
function tidy(b: Board, keepScenes = false): Board {
  const scenes = b.scenes.map((s) => ({ ...s, shots: s.shots.filter((x) => x.panels.length) })).filter((s) => s.shots.length || (keepScenes && s.heading));
  const wide = wideOf(b);
  const filled = scenes.map((s) => (s.shots.length ? s : { ...s, shots: [newShot([newPanel(wide)])] }));
  return { ...b, scenes: filled.length ? filled : [newScene([newShot([newPanel(wide)])])] };
}
/** Puts panels after one that is there: into its shot, or as a shot of their own behind it. */
export function addPanels(b: Board, after: string, panels: readonly Panel[], as: 'panel' | 'shot'): Board {
  const at = placeOf(b, after) ?? placesOf(b).at(-1);
  if (!at || !panels.length) return b;
  return changeScene(b, at.scene.id, (s) => ({
    ...s,
    shots: s.shots.flatMap((x) => {
      if (x.id !== at.shot.id) return [x];
      const [before, behind] = [x.panels.slice(0, at.panelAt + 1), x.panels.slice(at.panelAt + 1)];
      if (as === 'panel') return [{ ...x, panels: [...before, ...panels, ...behind] }];
      // A new shot inside of one parts it, and the rest is a shot too.
      return [{ ...x, panels: before }, newShot(panels), ...(behind.length ? [{ ...x, id: newId(), name: '', panels: behind }] : [])];
    }),
  }));
}
export function addScene(b: Board, after: string, more: Partial<Scene> = {}): Board {
  const at = placeOf(b, after)?.sceneAt ?? b.scenes.length - 1;
  const made = newScene([newShot([newPanel(wideOf(b))])], more);
  return { ...b, scenes: [...b.scenes.slice(0, at + 1), made, ...b.scenes.slice(at + 1)] };
}
export const removePanels = (b: Board, ids: ReadonlySet<string>): Board =>
  tidy({ ...b, remarks: b.remarks.filter((r) => !ids.has(r.panel)), scenes: b.scenes.map((s) => ({ ...s, shots: s.shots.map((x) => ({ ...x, panels: x.panels.filter((p) => !ids.has(p.id)) })) })) });
/** Moves panels before or behind another.  Shots that move as a whole stay shots. */
export function movePanels(b: Board, ids: ReadonlySet<string>, target: string, side: 'before' | 'after'): Board {
  if (ids.has(target)) return b;
  const at = placeOf(b, target);
  if (!at) return b;
  const moving = placesOf(b).filter((p) => ids.has(p.panel.id));
  const whole = [...new Map(moving.map((p) => [p.shot.id, p.shot])).values()].filter((x) => x.panels.every((p) => ids.has(p.id)));
  const loose = moving.filter((p) => !whole.some((x) => x.id === p.shot.id)).map((p) => p.panel);
  const cut = b.scenes.map((s) => ({ ...s, shots: s.shots.map((x) => ({ ...x, panels: x.panels.filter((p) => !ids.has(p.id)) })) }));
  const scenes = cut.map((s) =>
    s.id !== at.scene.id
      ? s
      : {
          ...s,
          shots: s.shots.flatMap((x) => {
            if (x.id !== at.shot.id) return [x];
            const i = x.panels.findIndex((p) => p.id === target) + (side === 'after' ? 1 : 0);
            const own = { ...x, panels: [...x.panels.slice(0, i), ...loose, ...x.panels.slice(i)] };
            return side === 'before' ? [...whole, own] : [own, ...whole];
          }),
        },
  );
  return tidy({ ...b, scenes });
}
/** A shot begins at this panel. */
export function partShot(b: Board, id: string): Board {
  const at = placeOf(b, id);
  if (!at?.panelAt) return b;
  return changeScene(b, at.scene.id, (s) => ({
    ...s,
    shots: s.shots.flatMap((x) =>
      x.id === at.shot.id
        ? [
            { ...x, panels: x.panels.slice(0, at.panelAt) },
            { ...x, id: newId(), name: '', panels: x.panels.slice(at.panelAt) },
          ]
        : [x],
    ),
  }));
}
/** The shot becomes a part of the one before it in the scene. */
export function joinShot(b: Board, id: string): Board {
  const at = placeOf(b, id);
  if (!at?.shotAt) return b;
  return changeScene(b, at.scene.id, (s) => ({
    ...s,
    shots: s.shots.flatMap((x, i) => (i === at.shotAt - 1 ? [{ ...x, panels: [...x.panels, ...at.shot.panels] }] : i === at.shotAt ? [] : [x])),
  }));
}
/** A scene begins at the shot with this panel. */
export function partScene(b: Board, id: string, heading = ''): Board {
  const at = placeOf(b, id);
  if (!at || (!at.shotAt && !at.panelAt)) return b;
  const cut = at.panelAt ? partShot(b, id) : b;
  const now = placeOf(cut, id);
  if (!now) return b;
  return { ...cut, scenes: cut.scenes.flatMap((s) => (s.id === now.scene.id ? [{ ...s, shots: s.shots.slice(0, now.shotAt) }, newScene(s.shots.slice(now.shotAt), { heading })] : [s])) };
}
export function joinScene(b: Board, id: string): Board {
  const at = placeOf(b, id);
  if (!at?.sceneAt) return b;
  return { ...b, scenes: b.scenes.flatMap((s, i) => (i === at.sceneAt - 1 ? [{ ...s, shots: [...s.shots, ...at.scene.shots] }] : i === at.sceneAt ? [] : [s])) };
}
export function moveScene(b: Board, id: string, by: -1 | 1): Board {
  const i = b.scenes.findIndex((s) => s.id === id);
  const k = i + by;
  if (i < 0 || k < 0 || k >= b.scenes.length) return b;
  const scenes = [...b.scenes];
  [scenes[i], scenes[k]] = [scenes[k], scenes[i]];
  return { ...b, scenes };
}
/** Everything is moved and sized along when the frame gets another shape. */
export function reshaped(b: Board, aspect: readonly [number, number]): Board {
  const by = (wideOf({ aspect }) - wideOf(b)) / 2;
  if (!by) return { ...b, aspect };
  const view = (v: View): View => ({ ...v, x: v.x + by });
  // The middle stays the middle.
  const layer = (l: Layer): Layer => ({ ...l, x: l.x + by, strokes: l.strokes.map((s) => ({ ...s, p: s.p.map((n, i) => (i % 3 === 0 ? n + by : n)) })) });
  const all = new Set(placesOf(b).map((p) => p.panel.id));
  return { ...changePanels(b, all, (p) => ({ ...p, layers: p.layers.map(layer), from: view(p.from), to: view(p.to) })), aspect };
}

/* --------------------------------------------------------------------------- the script -- */

/** How much a scene of the board looks like one of the script, 0 to 1: by its heading, or by what happens in it. */
function alike(s: ScriptScene, x: Scene): number {
  const words = (t: string) => new Set(t.toUpperCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
  const [a, b] = [words(s.heading), words(x.heading)];
  const heading = a.size && b.size ? (2 * [...a].filter((w) => b.has(w)).length) / (a.size + b.size) : 0;
  const plain = (t: string) => t.replace(/\s+/g, ' ').trim();
  const beats = new Set(beatsOf(s).map((q) => plain(q.dialogue || q.action)));
  const own = x.shots.flatMap((q) => q.panels.map((p) => plain(p.dialogue || p.action))).filter(Boolean);
  const inside = own.length && beats.size ? own.filter((t) => beats.has(t)).length / Math.min(own.length, beats.size) : 0;
  return Math.max(heading, Math.min(1, inside));
}
/** Which scene of the board belongs to which of the script: by heading in order, then by likeness between those. */
export function matched(b: Board, script: readonly ScriptScene[]): (number | null)[] {
  const norm = (t: string) => t.toUpperCase().replace(/\s+/g, ' ').trim();
  const [A, B] = [script.map((s) => norm(s.heading)), b.scenes.map((s) => norm(s.heading))];
  const long: number[][] = Array.from({ length: A.length + 1 }, () => new Array<number>(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) for (let k = B.length - 1; k >= 0; k--) long[i][k] = A[i] && A[i] === B[k] ? long[i + 1][k + 1] + 1 : Math.max(long[i + 1][k], long[i][k + 1]);
  const out: (number | null)[] = A.map(() => null);
  let [i, k] = [0, 0];
  let [i0, k0] = [0, 0];
  const between = (i1: number, k1: number) => {
    const [m, n] = [i1 - i0, k1 - k0];
    // As many on both sides: their headings were changed.
    if (m === n) for (let q = 0; q < m; q++) out[i0 + q] = k0 + q;
    if (m === n || !m || !n) return;
    // Otherwise those that are most alike, in order.
    const like = Array.from({ length: m }, (_, x) => Array.from({ length: n }, (_, y) => alike(script[i0 + x], b.scenes[k0 + y])));
    const best = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
    const pair = (x: number, y: number) => (like[x][y] >= 0.45 ? like[x][y] + best[x + 1][y + 1] : -1);
    for (let x = m - 1; x >= 0; x--) for (let y = n - 1; y >= 0; y--) best[x][y] = Math.max(best[x + 1][y], best[x][y + 1], pair(x, y));
    let [x, y] = [0, 0];
    while (x < m && y < n) {
      if (pair(x, y) === best[x][y]) out[i0 + x++] = k0 + y++;
      else if (best[x + 1][y] >= best[x][y + 1]) x++;
      else y++;
    }
  };
  while (i < A.length && k < B.length) {
    if (A[i] && A[i] === B[k]) {
      between(i, k);
      out[i] = k;
      i++;
      k++;
      [i0, k0] = [i, k];
    } else if (long[i + 1][k] >= long[i][k + 1]) i++;
    else k++;
  }
  between(A.length, B.length);
  return out;
}
export interface Beat {
  readonly action: string;
  readonly speaker: string;
  readonly dialogue: string;
}
/** What happens in a scene, piece by piece: every paragraph and everything that is said. */
export function beatsOf(s: ScriptScene): Beat[] {
  const out: Beat[] = [];
  let who = '';
  let how = '';
  for (const e of s.elements) {
    if (e.kind === 'action' || e.kind === 'centred') out.push({ action: e.text, speaker: '', dialogue: '' });
    else if (e.kind === 'character') [who, how] = [e.text, ''];
    else if (e.kind === 'parenthetical') how = e.text;
    else if (e.kind === 'dialogue' || e.kind === 'lyrics') {
      const last = out[out.length - 1];
      const dialogue = `${how ? `${how} ` : ''}${e.text.replace(/\n/g, ' ')}`;
      if (last && last.speaker === who && last.dialogue && how) out[out.length - 1] = { ...last, dialogue: `${last.dialogue} ${dialogue}` };
      else out.push({ action: '', speaker: who, dialogue });
      how = '';
    }
  }
  return out;
}
export const beatSeconds = (x: Beat): number => {
  const words = x.action.split(/\s+/).filter(Boolean).length;
  return Math.round(Math.min(12, Math.max(1.5, x.dialogue ? sayingTime(x.dialogue) + 0.3 : words / 4)) * 10) / 10;
};
/** Brings the board in step with its script: headings, new scenes with panels for them; nothing that was drawn is lost. */
export function fromScript(b: Board, fill: 'beats' | 'one'): { board: Board; made: number; renamed: number; left: number } {
  const script = scenesOf(parseFountain(b.script));
  const wide = wideOf(b);
  const blank = placesOf(b).length === 1 && isBlank(placesOf(b)[0].panel) && !b.scenes[0].heading;
  const before = blank ? { ...b, scenes: [] } : b;
  const match = matched(before, script);
  let made = 0;
  let renamed = 0;
  const shotsFor = (s: ScriptScene): Shot[] => {
    const beats = beatsOf(s);
    if (fill === 'one' || !beats.length) return [newShot([newPanel(wide, { action: beats[0]?.action ?? '' })], { people: s.people.join(', ') })];
    return beats.map((x) => newShot([newPanel(wide, { ...x, seconds: beatSeconds(x) })], { people: x.speaker ? x.speaker.replace(/\s*\([^)]*\)/g, '') : '' }));
  };
  const own = parseFountain(b.script).elements.filter((e) => e.kind === 'scene');
  const scenes = script.map((s, i): Scene => {
    const at = match[i];
    // Numbers are taken over only when the script gives them.
    const number = own[i]?.number ?? '';
    if (at === null || at === undefined) {
      made++;
      return newScene(shotsFor(s), { heading: s.heading, synopsis: s.synopsis, number });
    }
    const was = before.scenes[at];
    if (was.heading !== s.heading) renamed++;
    return { ...was, heading: s.heading, synopsis: s.synopsis || was.synopsis, number: number || was.number };
  });
  // Scenes that the script does not know stay where they were, behind the one before them.
  const used = new Set(match.filter((x): x is number => x !== null));
  let left = 0;
  before.scenes.forEach((s, k) => {
    if (used.has(k)) return;
    left++;
    const previous = before.scenes
      .slice(0, k)
      .reverse()
      .find((x) => scenes.some((y) => y.id === x.id));
    const at = previous ? scenes.findIndex((y) => y.id === previous.id) + 1 : 0;
    scenes.splice(at, 0, s);
  });
  return { board: tidy({ ...b, scenes }, true), made, renamed, left };
}
export const isBlank = (p: Panel): boolean => !p.action && !p.dialogue && !p.notes && !p.sound && !p.sounds.length && p.layers.every((l) => l.kind === 'draw' && !l.strokes.length);

/* ------------------------------------------------------------------------ kept files -- */

/** The pictures and sounds that a board uses. */
export function filesOf(b: Board): Set<string> {
  const out = new Set<string>(b.logo ? [b.logo] : []);
  for (const { panel } of placesOf(b)) {
    for (const l of panel.layers) if (l.file) out.add(l.file);
    for (const s of panel.sounds) out.add(s.file);
  }
  return out;
}
/** Takes a board that came from a file as it should be, whatever is in there. */
export function readBoard(value: unknown): Board {
  const o = value as Partial<Board> | null;
  if (o?.v !== 1 || !Array.isArray(o.scenes)) throw new Error('This is not a storyboard of the Storyboard Studio.');
  const num = (v: unknown, or: number) => (typeof v === 'number' && Number.isFinite(v) ? v : or);
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const base = newBoard(str(o.name) || 'Storyboard');
  const aspect: [number, number] = Array.isArray(o.aspect) && num(o.aspect[0], 0) > 0 && num(o.aspect[1], 0) > 0 ? [o.aspect[0], o.aspect[1]] : [16, 9];
  const wide = wideOf({ aspect });
  const view = (v: Partial<View> | undefined, or: View): View => ({ x: num(v?.x, or.x), y: num(v?.y, or.y), scale: Math.min(20, Math.max(0.02, num(v?.scale, 1))), turn: num(v?.turn, 0) });
  const strokes = (list: unknown): Stroke[] =>
    (Array.isArray(list) ? list : [])
      .filter((s) => s && Array.isArray(s.p) && s.p.length >= 3 && s.p.every((n: unknown) => typeof n === 'number' && Number.isFinite(n)))
      .map((s) => ({ ...s, t: str(s.t) as InkTool, c: str(s.c) || '#000000', s: num(s.s, 4), o: num(s.o, 1), p: s.p }));
  const panel = (p: Partial<Panel>): Panel => {
    const size: [number, number] = [Math.min(10, Math.max(1, num(p.size?.[0], 1))), Math.min(10, Math.max(1, num(p.size?.[1], 1)))];
    const plain = newPanel(wide, { size });
    return {
      ...plain,
      id: str(p.id) || plain.id,
      seconds: Math.min(600, Math.max(0.04, num(p.seconds, 2))),
      action: str(p.action),
      speaker: str(p.speaker),
      dialogue: str(p.dialogue),
      sound: str(p.sound),
      notes: str(p.notes),
      mark: str(p.mark),
      ease: p.ease === 'steady' ? 'steady' : 'smooth',
      from: view(p.from, plain.from),
      to: view(p.to, plain.to),
      enter: { kind: ENTRIES.find(([k]) => k === p.enter?.kind)?.[0] ?? 'cut', seconds: num(p.enter?.seconds, 0.5) },
      layers: (Array.isArray(p.layers) ? p.layers : []).map((l) => newLayer({ ...l, id: str(l.id) || newId(), strokes: strokes(l.strokes), opacity: num(l.opacity, 1) })),
      sounds: (Array.isArray(p.sounds) ? p.sounds : [])
        .filter((s) => str(s.file))
        .map((s) => ({
          id: str(s.id) || newId(),
          file: str(s.file),
          name: str(s.name),
          kind: s.kind === 'music' || s.kind === 'effect' ? s.kind : 'voice',
          at: num(s.at, 0),
          gain: num(s.gain, 0),
          seconds: num(s.seconds, 0),
        })),
    };
  };
  const shotOf = (x: Partial<Shot>): Shot => {
    const plain = newShot((Array.isArray(x.panels) ? x.panels : []).map(panel));
    const text = Object.fromEntries((['name', 'size', 'angle', 'move', 'lens', 'support', 'camera', 'people', 'props', 'light', 'notes', 'day'] as const).map((k) => [k, str(x[k])]));
    return { ...plain, ...text, id: str(x.id) || plain.id, minutes: num(x.minutes, 0), state: x.state === 'done' || x.state === 'dropped' ? x.state : 'open' };
  };
  return tidy({
    ...base,
    id: str(o.id) || base.id,
    author: str(o.author),
    version: str(o.version) || '1',
    aspect,
    fps: Math.min(120, Math.max(1, num(o.fps, 25))),
    counting: o.counting === 'numbers' ? 'numbers' : 'letters',
    script: str(o.script),
    logo: str(o.logo),
    guide: o.guide && typeof o.guide.kind === 'string' ? { kind: o.guide.kind, safe: !!o.guide.safe, points: Array.isArray(o.guide.points) ? o.guide.points : [] } : base.guide,
    remarks: (Array.isArray(o.remarks) ? o.remarks : []).filter((r) => str(r?.text)),
    scenes: o.scenes.map((s) => ({ id: str(s.id) || newId(), number: str(s.number), heading: str(s.heading), synopsis: str(s.synopsis), shots: (Array.isArray(s.shots) ? s.shots : []).map(shotOf) })),
  });
}
