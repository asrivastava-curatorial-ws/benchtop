/**
 * A Breadboard Router layout: the parts on the board, the wires between holes, and what the board
 * makes of them: nets, placement mistakes and wiring warnings found without running anything.
 */
import type { FirmwareRef } from '../circuit/netlist';
import { BOARDS, type BoardSize, type BoardSpec, type CutSettings, DEFAULT_CUT, type Hole, holeKey, holeName, isHole, isRailRow, type Point, type Route, rowAt, stripOf, turn } from './board';
import { PART_BY_ID, type PartSpec, type PinSpec, type Props, type PropValue } from './catalog';
import { FAMILIES } from './chips';

export interface BbPart {
  readonly id: string;
  readonly type: string;
  /** The hole of the first pin (or, for parts beside the board, where their outline starts). */
  readonly c: number;
  readonly y: number;
  readonly rot: number;
  readonly props: Readonly<Record<string, PropValue>>;
  readonly label: string;
}

/** A wire end: a hole on the board, or a header socket of a part beside it. */
export type End = { readonly c: number; readonly y: number } | { readonly part: string; readonly pin: string };

export interface BbWire {
  readonly id: string;
  readonly a: End;
  readonly b: End;
  readonly route: Route;
  readonly colour: string;
}

export interface BbDoc {
  readonly version: 1;
  readonly title: string;
  readonly board: BoardSize;
  readonly splitRails: boolean;
  readonly parts: readonly BbPart[];
  readonly wires: readonly BbWire[];
  /** Programs for the Arduino boards, by part id. */
  readonly firmware: Readonly<Record<string, FirmwareRef>>;
  readonly cut: CutSettings;
}

export const isSocket = (e: End): e is { readonly part: string; readonly pin: string } => 'part' in e;

export const emptyDoc = (board: BoardSize = 'full'): BbDoc => ({
  version: 1,
  title: 'Untitled breadboard',
  board,
  splitRails: false,
  parts: [{ id: 'ps', type: 'supply', c: BOARDS[board].railFrom, y: -4, rot: 0, props: { top: '5', bottom: '5' }, label: 'PS1' }],
  wires: [],
  firmware: {},
  cut: DEFAULT_CUT,
});

export const specOf = (part: BbPart): PartSpec | undefined => PART_BY_ID.get(part.type);

export interface PlacedPin {
  readonly name: string;
  /** Where the pin is, in grid units. */
  readonly point: Point;
  /** Its hole, for parts on the board. */
  readonly hole: Hole | null;
}

/** Where each pin of a part goes. */
export function placedPins(part: BbPart, spec: PartSpec | undefined = specOf(part)): PlacedPin[] {
  if (!spec) return [];
  return spec.pins(part.props).map((p: PinSpec) => {
    if (spec.offboard) return { name: p.name, point: { x: part.c + p.dx, y: part.y + p.dy }, hole: null };
    const [dx, dy] = turn(p.dx, p.dy, part.rot);
    const hole = { c: part.c + dx, y: part.y + dy };
    return { name: p.name, point: { x: hole.c, y: hole.y }, hole };
  });
}

/** The point of a wire end (null when it names a part or pin that is gone). */
export function endPoint(doc: BbDoc, end: End): Point | null {
  if (!isSocket(end)) return { x: end.c, y: end.y };
  const part = doc.parts.find((p) => p.id === end.part);
  if (!part) return null;
  return placedPins(part).find((p) => p.name === end.pin)?.point ?? null;
}

export function endName(doc: BbDoc, end: End): string {
  if (!isSocket(end)) return holeName(end);
  const part = doc.parts.find((p) => p.id === end.part);
  return `${part?.label ?? end.part} ${end.pin.replace(/\d$/, '')}`;
}

export type Level = 'error' | 'warning' | 'note';

export interface Problem {
  readonly level: Level;
  readonly text: string;
  /** Parts and holes to highlight. */
  readonly parts?: readonly string[];
  readonly holes?: readonly Hole[];
}

export interface Net {
  readonly index: number;
  readonly name: string;
  /** "R1.1", "U2.VCC"… */
  readonly members: readonly string[];
  /** Whether it includes a rail, and which. */
  readonly rails: readonly string[];
}

export interface Analysis {
  readonly board: BoardSpec;
  readonly nets: readonly Net[];
  /** Net of each pin, by "partId.pin". */
  readonly pinNet: ReadonlyMap<string, number>;
  /** Net of each hole that has something in it or is joined to something, by holeKey. */
  readonly stripNet: (h: Hole) => number | undefined;
  /** Net of a wire end. */
  readonly endNet: (e: End) => number | undefined;
  readonly problems: readonly Problem[];
  /** Holes with a lead in them, by holeKey: what is there. */
  readonly used: ReadonlyMap<string, string>;
}

class Joins {
  private readonly parent = new Map<string, string>();
  find(a: string): string {
    let root = a;
    for (let next = this.parent.get(root); next !== undefined && next !== root; next = this.parent.get(root)) root = next;
    this.parent.set(a, root);
    return root;
  }
  join(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

const pinKey = (partId: string, pin: string) => `${partId}.${pin}`;
const socketKey = (partId: string, pin: string) => `socket:${partId}:${pin}`;

/** Pins that drive their net: rails, supplies, chip outputs, board pins, timers and clocks. */
function isDriver(part: BbPart, spec: PartSpec, pin: string): boolean {
  if (spec.chip) return spec.chip.def.outputs.includes(spec.chip.def.pins.indexOf(pin) + 1) || pin === spec.chip.def.pins[spec.chip.def.vcc - 1] || pin === spec.chip.def.pins[spec.chip.def.gnd - 1];
  switch (spec.id) {
    case 'supply':
      return part.props[pin.startsWith('T') ? 'top' : 'bottom'] !== '0';
    case 'ne555':
      return ['OUT', 'VCC', 'GND', 'DIS'].includes(pin);
    case 'clock':
      return true;
    case 'nano':
    case 'uno':
      return !['AREF', 'IOREF', 'VIN', 'RESET', 'RST', 'RST2'].includes(pin);
    case 'resistor':
    case 'pot':
      return true;
    default:
      return false;
  }
}

/** The nets the board and the wires make, with placement mistakes and wiring warnings. */
export function analyse(doc: BbDoc): Analysis {
  const board = BOARDS[doc.board];
  const joins = new Joins();
  const problems: Problem[] = [];
  const used = new Map<string, string>();
  const pinStrip = new Map<string, string>();
  const strip = (h: Hole) => `strip:${stripOf(board, h, doc.splitRails)}`;

  for (const part of doc.parts) {
    const spec = specOf(part);
    if (!spec) {
      problems.push({ level: 'error', text: `${part.label} is a part this version does not know (${part.type}).`, parts: [part.id] });
      continue;
    }
    for (const pin of placedPins(part, spec)) {
      const key = pinKey(part.id, pin.name);
      if (!pin.hole) {
        pinStrip.set(key, socketKey(part.id, pin.name));
        joins.find(socketKey(part.id, pin.name));
        continue;
      }
      if (!isHole(board, pin.hole)) {
        problems.push({ level: 'error', text: `${part.label} pin ${pin.name} is not in a hole (${holeName(pin.hole)}). Move or turn it.`, parts: [part.id] });
        continue;
      }
      const hk = holeKey(pin.hole);
      const other = used.get(hk);
      if (other) problems.push({ level: 'error', text: `${part.label} pin ${pin.name} and ${other} are both in hole ${holeName(pin.hole)}.`, parts: [part.id], holes: [pin.hole] });
      used.set(hk, `${part.label} pin ${pin.name}`);
      pinStrip.set(key, strip(pin.hole));
      joins.find(strip(pin.hole));
    }
    for (const [a, b] of spec.internal ?? []) {
      const ka = pinStrip.get(pinKey(part.id, a));
      const kb = pinStrip.get(pinKey(part.id, b));
      if (ka && kb) joins.join(ka, kb);
    }
  }

  const endKey = (e: End): string | null => {
    if (isSocket(e)) {
      const part = doc.parts.find((p) => p.id === e.part);
      return part &&
        specOf(part)
          ?.pins(part.props)
          .some((p) => p.name === e.pin)
        ? socketKey(e.part, e.pin)
        : null;
    }
    return isHole(board, e) ? strip(e) : null;
  };

  for (const w of doc.wires) {
    const ka = endKey(w.a);
    const kb = endKey(w.b);
    if (!ka || !kb) {
      problems.push({ level: 'error', text: `A wire from ${endName(doc, w.a)} to ${endName(doc, w.b)} has an end that is not in a hole or socket.` });
      continue;
    }
    for (const e of [w.a, w.b]) {
      if (isSocket(e)) continue;
      const hk = holeKey(e);
      const other = used.get(hk);
      if (other) problems.push({ level: 'error', text: `A wire and ${other} are both in hole ${holeName(e)}.`, holes: [e] });
      used.set(hk, `a wire (${endName(doc, w.a)} to ${endName(doc, w.b)})`);
    }
    if (ka === kb && !isSocket(w.a) && !isSocket(w.b))
      problems.push({ level: 'note', text: `The wire from ${holeName(w.a)} to ${holeName(w.b)} joins holes the board already joins; it can go.`, holes: [w.a, w.b] });
    joins.join(ka, kb);
  }

  // Number the nets: one per group of joined strips and sockets that something uses.
  const index = new Map<string, number>();
  const members: string[][] = [];
  const railsOf: string[][] = [];
  const netOfKey = (k: string) => {
    const root = joins.find(k);
    let n = index.get(root);
    if (n === undefined) {
      n = members.length;
      index.set(root, n);
      members.push([]);
      railsOf.push([]);
    }
    return n;
  };
  const pinNet = new Map<string, number>();
  for (const part of doc.parts) {
    const spec = specOf(part);
    if (!spec) continue;
    for (const pin of spec.pins(part.props)) {
      const k = pinStrip.get(pinKey(part.id, pin.name));
      if (!k) continue;
      const n = netOfKey(k);
      pinNet.set(pinKey(part.id, pin.name), n);
      (members[n] as string[]).push(`${part.label}.${pin.name}`);
    }
  }
  for (const w of doc.wires)
    for (const e of [w.a, w.b]) {
      const k = endKey(e);
      if (k) netOfKey(k);
    }
  for (const row of ['T+', 'T-', 'B-', 'B+']) {
    for (const half of doc.splitRails ? ['', ':R'] : ['']) {
      const k = `strip:${row}${half}`;
      if (joins.find(k) !== k || index.has(k)) (railsOf[netOfKey(k)] as string[]).push(`${row}${half}`);
    }
  }

  const supply = doc.parts.find((p) => p.type === 'supply');
  const volts = (rail: string) => (supply ? Number(supply.props[rail.startsWith('T') ? 'top' : 'bottom'] ?? 0) : 0);
  const names = members.map((m, i) => {
    const rails = railsOf[i] as string[];
    const plus = rails.filter((r) => r.includes('+'));
    const minus = rails.filter((r) => r.includes('-'));
    if (plus.length && !minus.length) {
      const v = Math.max(...plus.map((r) => volts(r.replace(':R', ''))));
      return v > 0 ? `+${v} V` : '+ rail (no supply)';
    }
    if (minus.length && !plus.length) return 'GND';
    const boardPin = m.find((x) => /^A\d+\.(D\d+|A\d+|5V|3V3|3\.3V|GND\d?)$/.test(x));
    if (boardPin) return boardPin.replace(/^A\d+\./, '').replace(/GND\d$/, 'GND');
    return `Net ${i + 1}`;
  });
  const nets: Net[] = members.map((m, i) => ({ index: i, name: names[i] as string, members: m, rails: railsOf[i] as string[] }));

  problems.push(...checks(doc, nets, pinNet));

  return {
    board,
    nets,
    pinNet,
    stripNet: (h) => {
      if (!isHole(board, h)) return undefined;
      const root = joins.find(strip(h));
      return index.get(root);
    },
    endNet: (e) => {
      const k = endKey(e);
      return k ? index.get(joins.find(k)) : undefined;
    },
    problems,
    used,
  };
}

const isPlus = (n: Net | undefined) => Boolean(n?.rails.some((r) => r.includes('+')) && !n.rails.some((r) => r.includes('-')));
const isMinus = (n: Net | undefined) => Boolean(n?.rails.some((r) => r.includes('-')) && !n.rails.some((r) => r.includes('+')));

/** Wiring warnings that need no simulation. */
function checks(doc: BbDoc, nets: readonly Net[], pinNet: ReadonlyMap<string, number>): Problem[] {
  const out: Problem[] = [];
  const netOf = (part: BbPart, pin: string) => {
    const n = pinNet.get(pinKey(part.id, pin));
    return n === undefined ? undefined : nets[n];
  };
  for (const n of nets) {
    if (n.rails.some((r) => r.includes('+')) && n.rails.some((r) => r.includes('-'))) out.push({ level: 'error', text: `Short circuit: a + rail and a − rail are joined (${n.rails.join(', ')}).` });
  }
  for (const part of doc.parts) {
    const spec = specOf(part);
    if (!spec) continue;
    const pins = placedPins(part, spec);
    const netIds = pins.map((p) => pinNet.get(pinKey(part.id, p.name)));
    // Parts whose pins are all in one strip are shorted out by the board.
    if (!spec.internal && pins.length > 1 && netIds.every((n) => n !== undefined && n === netIds[0]) && spec.shape !== 'dip' && spec.shape !== 'module') {
      out.push({ level: 'warning', text: `${part.label} is shorted: all its leads are in one strip. Turn it, or move a lead to another column.`, parts: [part.id] });
    }
    if (spec.shape === 'dip') {
      const top = pins.filter((p) => p.hole && p.hole.y <= 4).length;
      const across = pins.some((p) => p.hole && p.hole.y <= 4) && pins.some((p) => p.hole && p.hole.y >= 7 && p.hole.y <= 11);
      if (!across && top > 0) out.push({ level: 'error', text: `${part.label} must straddle the centre channel, or the board joins its opposite pins.`, parts: [part.id] });
    }
    if (spec.shape === 'led') {
      const a = netOf(part, 'A');
      const k = netOf(part, 'K');
      if (isMinus(a) && isPlus(k)) out.push({ level: 'warning', text: `${part.label} is in backwards: its anode (longer leg) goes to the + side.`, parts: [part.id] });
      else if (a && k && stiff(doc, pinNet, a) && stiff(doc, pinNet, k) && a.index !== k.index)
        out.push({ level: 'warning', text: `${part.label} has no resistor in series: it will take too much current. Put a resistor (220–1 kΩ) in line with it.`, parts: [part.id] });
    }
    if (spec.id === 'electrolytic' && isMinus(netOf(part, '+')) && isPlus(netOf(part, '−')))
      out.push({ level: 'warning', text: `${part.label} is connected the wrong way round: its + lead goes to the + side.`, parts: [part.id] });
    const chip = spec.chip?.def;
    const vccPin = chip ? (chip.pins[chip.vcc - 1] as string) : spec.id === 'ne555' ? 'VCC' : null;
    const gndPin = chip ? (chip.pins[chip.gnd - 1] as string) : spec.id === 'ne555' ? 'GND' : null;
    if (vccPin && gndPin) {
      const vcc = netOf(part, vccPin);
      const gnd = netOf(part, gndPin);
      if (isMinus(vcc) && isPlus(gnd)) out.push({ level: 'error', text: `${part.label} is in backwards: its supply pins are swapped. Turn it so the notch faces the other way.`, parts: [part.id] });
      else {
        if (!vcc || vcc.members.length < 2) out.push({ level: 'warning', text: `${part.label} pin ${chip ? chip.vcc : 8} (${vccPin}) is not connected to the supply.`, parts: [part.id] });
        if (!gnd || gnd.members.length < 2) out.push({ level: 'warning', text: `${part.label} pin ${chip ? chip.gnd : 1} (${gndPin}) is not connected to ground.`, parts: [part.id] });
        if (vcc && gnd && vcc.members.length >= 2 && gnd.members.length >= 2 && !hasDecoupling(doc, pinNet, vcc.index, gnd.index))
          out.push({ level: 'note', text: `${part.label} has no decoupling capacitor: put 100 nF across its supply pins, close to the chip.`, parts: [part.id] });
      }
    }
    if (chip && spec.chip) {
      const floating: string[] = [];
      chip.pins.forEach((name, i) => {
        const number = i + 1;
        if (number === chip.vcc || number === chip.gnd || (chip.outputs.includes(number) && !chip.bidirectional?.includes(number))) return;
        const n = netOf(part, name);
        if (!n || !driven(doc, pinNet, n, part.id)) floating.push(`${number} (${name})`);
      });
      if (floating.length) {
        const ttl = FAMILIES[spec.chip.family].ttl;
        out.push({
          level: ttl ? 'note' : 'warning',
          text: `${part.label} input${floating.length > 1 ? 's' : ''} ${floating.join(', ')} ${floating.length > 1 ? 'are' : 'is'} not driven: ${ttl ? 'TTL inputs left open read high, but tie them to + or −' : 'CMOS inputs left open float and can make the chip misbehave; tie them to + or −'}.`,
          parts: [part.id],
        });
      }
      for (const number of chip.outputs) {
        if (chip.bidirectional?.includes(number)) continue;
        const n = netOf(part, chip.pins[number - 1] as string);
        if (isPlus(n) || isMinus(n))
          out.push({ level: 'error', text: `${part.label} output pin ${number} (${chip.pins[number - 1]}) is wired straight to a rail: it would short when it switches.`, parts: [part.id] });
      }
    }
    if (spec.id === 'button') {
      const sides = [netOf(part, '1'), netOf(part, '2')];
      for (const n of sides) {
        if (!n) continue;
        const other = sides.find((x) => x !== n);
        const toChip = n.members.some((m) => isChipInput(doc, m));
        if (toChip && other && (isPlus(other) || isMinus(other)) && !n.members.some((m) => /^R/.test(m)))
          out.push({ level: 'warning', text: `${part.label} leaves its input floating while it is up: add a 10 kΩ pull-${isPlus(other) ? 'down' : 'up'} resistor.`, parts: [part.id] });
      }
    }
  }
  // A board's ground should be the circuit's ground when its pins are wired to anything.
  for (const b of doc.parts.filter((p) => p.type === 'nano' || p.type === 'uno')) {
    const own = (n: Net | undefined) => !n || n.members.every((m) => m.startsWith(`${b.label}.`));
    const pins = specOf(b)?.pins(b.props) ?? [];
    const wired = pins.some((p) => !/GND/.test(p.name) && !own(netOf(b, p.name)));
    if (wired && own(netOf(b, 'GND'))) out.push({ level: 'warning', text: `${b.label}'s GND is not connected to the circuit's ground, so its pins have no return path.`, parts: [b.id] });
  }
  return out;
}

/** Nets something holds at a level without a resistor: rails, supplies, outputs and board pins. */
function stiff(doc: BbDoc, pinNet: ReadonlyMap<string, number>, net: Net): boolean {
  if (net.rails.length) return true;
  for (const part of doc.parts) {
    const spec = specOf(part);
    if (!spec || spec.id === 'resistor' || spec.id === 'pot') continue;
    for (const pin of spec.pins(part.props)) {
      if (pinNet.get(pinKey(part.id, pin.name)) !== net.index) continue;
      if (spec.chip?.def.outputs.includes(spec.chip.def.pins.indexOf(pin.name) + 1)) return true;
      if ((spec.id === 'nano' || spec.id === 'uno') && /^(D\d+|A\d|5V|3V3|3\.3V|GND)/.test(pin.name)) return true;
      if (spec.id === 'ne555' && pin.name === 'OUT') return true;
      if (spec.id === 'clock' && pin.name !== 'GND') return true;
    }
  }
  return false;
}

function driven(doc: BbDoc, pinNet: ReadonlyMap<string, number>, net: Net, self: string): boolean {
  if (net.rails.length) return true;
  for (const part of doc.parts) {
    const spec = specOf(part);
    if (!spec) continue;
    for (const pin of spec.pins(part.props)) {
      if (pinNet.get(pinKey(part.id, pin.name)) !== net.index) continue;
      if (part.id === self && !(spec.chip?.def.outputs.includes(spec.chip.def.pins.indexOf(pin.name) + 1) && !spec.chip.def.bidirectional)) continue;
      if (isDriver(part, spec, pin.name) || spec.id === 'slide' || spec.id === 'dipswitch' || spec.id === 'transistor' || spec.id === 'button') return true;
    }
  }
  return false;
}

function isChipInput(doc: BbDoc, member: string): boolean {
  const [label, pin] = member.split('.') as [string, string];
  const part = doc.parts.find((p) => p.label === label);
  const chip = part ? specOf(part)?.chip?.def : undefined;
  if (!chip) return part?.type === 'nano' || part?.type === 'uno';
  const number = chip.pins.indexOf(pin) + 1;
  return number > 0 && !chip.outputs.includes(number) && number !== chip.vcc && number !== chip.gnd;
}

function hasDecoupling(doc: BbDoc, pinNet: ReadonlyMap<string, number>, vcc: number, gnd: number): boolean {
  return doc.parts.some((p) => {
    if (p.type !== 'capacitor' && p.type !== 'electrolytic') return false;
    const pins = specOf(p)?.pins(p.props) ?? [];
    const ns = new Set(pins.map((x) => pinNet.get(pinKey(p.id, x.name))));
    return ns.has(vcc) && ns.has(gnd);
  });
}

/** The row label for a hole, for lists ("e12"). */
export const holeLabel = holeName;

/** Whether a part's props differ only in what can change while it runs (switches, the wiper). */
export const LIVE_PROPS: ReadonlySet<string> = new Set(['on', 'position']);

/** A key that changes when the circuit's structure changes (not when a switch is flipped). */
export function structureKey(doc: BbDoc): string {
  return JSON.stringify({
    b: doc.board,
    s: doc.splitRails,
    p: doc.parts.map((p) => [p.id, p.type, p.label, p.c, p.y, p.rot, Object.entries(p.props).filter(([k]) => !LIVE_PROPS.has(k))]),
    w: doc.wires.map((w) => [w.a, w.b]),
    f: doc.firmware,
  });
}

/** Rails a hole belongs to, for colouring wires that start on one. */
export function railOf(h: Hole): '+' | '-' | null {
  return isRailRow(h.y) ? (rowAt(h.y)?.rail ?? null) : null;
}

export const propsOf = (part: BbPart): Props => part.props;
