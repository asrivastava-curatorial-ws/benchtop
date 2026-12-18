/**
 * The Breadboard Router's live simulation: the nets of a layout become nodes of Benchtop's circuit
 * solver (modified nodal analysis, see lib/circuit/engine.ts), each part becomes solver elements —
 * logic chips powered through their own supply pins, LEDs, timers, switches and Arduino boards
 * running real firmware in avr8js — and the whole thing is stepped in time.
 */
import { AvrMcu } from '../circuit/avr';
import { AVR_EXAMPLES } from '../circuit/avr-examples';
import { BoardElement, type Mcu, type BoardSpec as McuSpec, NANO, UNO } from '../circuit/boards';
import { Bjt, Capacitor, ChangeoverSwitch, DIODES, Diode, ledModel, Potentiometer, Resistor, Switch, Timer555 } from '../circuit/elements';
import { Circuit, type Context, type Element, type Stamp } from '../circuit/engine';
import type { FirmwareRef } from '../circuit/netlist';
import { type ChipDef, FAMILIES, type Family, inputThreshold } from './chips';
import type { Analysis, BbDoc, BbPart, Problem } from './layout';
import { specOf } from './layout';

export const DT = 1e-4;

/** A fixed supply between two nodes (the power module's rails). */
class DcSupply implements Element {
  nodes = [0, 0];
  readonly sources = 1;
  sourceBase?: number;
  constructor(public volts: number) {}
  stamp(s: Stamp): void {
    s.source(this, 0, this.nodes[0] as number, this.nodes[1] as number, this.volts);
  }
  /** Current delivered out of the + terminal, amperes. */
  delivered(ctx: Context): number {
    return -ctx.sourceCurrent(this, 0);
  }
}

/** A logic chip powered through its own supply pins: inputs are read against its ground pin, outputs switch to its supply pins. */
export class ChipElement implements Element {
  nodes: number[];
  readonly levels: boolean[];
  private readonly previousLevels: boolean[];
  readonly outputs: (boolean | null)[];
  readonly state: number[] = [];
  powered = false;
  supply = 0;
  constructor(
    readonly def: ChipDef,
    readonly family: Family,
  ) {
    const n = def.pins.length;
    this.nodes = Array.from({ length: n }, () => 0);
    this.levels = Array.from({ length: n }, () => false);
    this.previousLevels = Array.from({ length: n }, () => false);
    this.outputs = Array.from({ length: n }, () => null);
  }
  /** Carries over memory and input levels from the same chip in an earlier build. */
  adopt(old: ChipElement): void {
    this.state.push(...old.state);
    old.levels.forEach((v, i) => {
      this.levels[i] = v;
      this.previousLevels[i] = v;
    });
  }
  begin(ctx: Context): void {
    const def = this.def;
    const gnd = ctx.previous(this.nodes[def.gnd - 1] as number);
    this.supply = ctx.previous(this.nodes[def.vcc - 1] as number) - gnd;
    const spec = FAMILIES[this.family];
    this.powered = this.supply >= spec.minVolts * 0.7;
    for (let i = 0; i < this.levels.length; i++) {
      this.previousLevels[i] = this.levels[i] as boolean;
      if (this.outputs[i] !== null && !def.bidirectional?.includes(i + 1)) continue;
      const v = ctx.previous(this.nodes[i] as number) - gnd;
      this.levels[i] = v > inputThreshold(this.family, Math.max(this.supply, 0.5), def.schmitt === true, this.levels[i] as boolean);
    }
    if (!this.powered) {
      this.outputs.fill(null);
      return;
    }
    const io = {
      in: (pin: number) => this.levels[pin - 1] === true,
      rose: (pin: number) => this.levels[pin - 1] === true && this.previousLevels[pin - 1] === false,
      set: (pin: number, level: boolean | null) => {
        this.outputs[pin - 1] = level;
      },
      state: this.state,
    };
    def.logic(io);
  }
  stamp(s: Stamp): void {
    const def = this.def;
    const vcc = this.nodes[def.vcc - 1] as number;
    const gnd = this.nodes[def.gnd - 1] as number;
    const spec = FAMILIES[this.family];
    // The chip's own supply current, so it loads its rails a little.
    s.conductance(vcc, gnd, spec.ttl ? 1 / 1500 : 1 / 1e6);
    this.outputs.forEach((level, i) => {
      const node = this.nodes[i] as number;
      if (level === null) {
        // TTL inputs (and released bus pins) pull themselves up a little: left open they read high.
        if (spec.ttl && this.powered && i + 1 !== def.vcc && i + 1 !== def.gnd) s.conductance(node, vcc, 1 / 20_000);
        return;
      }
      if (level) {
        if (def.openCollector) return;
        const g = 1 / spec.highOhms;
        s.conductance(node, vcc, g);
        if (spec.highDrop) s.current(node, vcc, g * spec.highDrop);
      } else s.conductance(node, gnd, 1 / spec.lowOhms);
    });
  }
}

/** The clock module: a square wave or single steps, driven from its own supply pins. */
class ClockElement implements Element {
  nodes = [0, 0, 0];
  high = false;
  private stepUntil = -1;
  constructor(
    public hz: number,
    public manual: boolean,
  ) {}
  step(now: number): void {
    this.stepUntil = now + Math.max(0.005, Math.min(0.05, 0.25 / Math.max(this.hz, 1)));
  }
  begin(ctx: Context): void {
    this.high = this.manual ? ctx.t < this.stepUntil : (ctx.t * this.hz) % 1 < 0.5;
  }
  stamp(s: Stamp, ctx: Context): void {
    const [vcc, gnd, out] = this.nodes as [number, number, number];
    s.conductance(vcc, gnd, 1 / 1e5);
    const powered = ctx.previous(vcc) - ctx.previous(gnd) > 1.5;
    if (powered) s.conductance(out, this.high ? vcc : gnd, 1 / 40);
  }
}

/** Several LEDs in one package (a 7-segment display, a bar graph): pairs of terminals, anode first. */
class LedArray implements Element {
  nodes: number[];
  readonly nonlinear = true;
  readonly diodes: Diode[];
  constructor(
    terminals: number,
    private readonly pairs: readonly (readonly [number, number])[],
    colour: string,
  ) {
    this.nodes = Array.from({ length: terminals }, () => 0);
    this.diodes = pairs.map(() => new Diode(ledModel(colour)));
  }
  stamp(s: Stamp, ctx: Context): void {
    this.pairs.forEach(([a, k], i) => {
      const d = this.diodes[i] as Diode;
      d.nodes = [this.nodes[a] as number, this.nodes[k] as number];
      d.stamp(s, ctx);
    });
  }
  converged(ctx: Context): boolean {
    return this.diodes.every((d) => d.converged(ctx));
  }
  end(ctx: Context): void {
    for (const d of this.diodes) d.end(ctx);
  }
}

export interface PartView {
  /** Average current through each LED, amperes. */
  readonly leds?: readonly number[];
  readonly powered?: boolean;
  readonly supply?: number;
  /** Chip pins driven this step: true high, false low, null not driving. */
  readonly outputs?: readonly (boolean | null)[];
  readonly high?: boolean;
  readonly pressed?: boolean;
  readonly on?: number;
  /** Firmware state of a board. */
  readonly board?: 'loading' | 'running' | 'stopped';
}

interface Runtime {
  readonly elements: Element[];
  view(): PartView;
  press?(down: boolean): void;
  toggle?(index: number): void;
  setLive?(key: string, value: number | boolean): void;
  step?(now: number): void;
  readonly chip?: ChipElement;
  readonly board?: BoardElement;
  readonly leds?: Diode[];
}

/** Weighted union-find over nets: which nets supplies already fix relative to each other, and by how much. */
class Potentials {
  private readonly parent = new Map<number, number>();
  private readonly offset = new Map<number, number>();
  private find(a: number): [number, number] {
    let total = 0;
    let x = a;
    while (this.parent.has(x)) {
      total += this.offset.get(x) ?? 0;
      x = this.parent.get(x) as number;
    }
    return [x, total];
  }
  /** Records v(pos) − v(neg) = volts; 'same' when already implied, 'conflict' when it contradicts. */
  fix(pos: number, neg: number, volts: number): 'new' | 'same' | 'conflict' {
    const [rp, op] = this.find(pos);
    const [rn, on] = this.find(neg);
    if (rp === rn) return Math.abs(op - on - volts) < 0.05 ? 'same' : 'conflict';
    // v(pos) = v(rp) + op, v(neg) = v(rn) + on: v(rp) = v(rn) + on + volts − op.
    this.parent.set(rp, rn);
    this.offset.set(rp, on + volts - op);
    return 'new';
  }
}

export const firmwareKey = (ref: FirmwareRef | undefined): string =>
  !ref ? 'example:blink' : ref.kind === 'example' ? `example:${ref.id}` : ref.kind === 'hex' ? `hex:${ref.name}:${ref.hex.length}:${ref.hex.slice(-48)}` : ref.kind;

const supplyVolts = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const num = (part: BbPart, key: string, fallback: number) => {
  const v = part.props[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
};

export class BbSim {
  readonly circuit: Circuit;
  readonly problems: Problem[] = [];
  /** Solver node of each net (0 is ground). */
  readonly nodeOf: number[];
  private readonly runtimes = new Map<string, Runtime>();
  private readonly supplies: DcSupply[] = [];
  private boards = new Map<string, { readonly key: string; readonly mcu: Mcu }>();
  private readonly starting = new Map<string, string>();
  private carry = 0;
  private disposed = false;
  ratio = 1;
  failure = '';
  onSerial: ((partId: string, text: string) => void) | null = null;
  onBoardProblem: ((partId: string, message: string) => void) | null = null;

  constructor(
    readonly doc: BbDoc,
    readonly analysis: Analysis,
    previous?: BbSim,
  ) {
    const pin = (part: BbPart, name: string) => analysis.pinNet.get(`${part.id}.${name}`);
    const lonely = (net: number | undefined) => net === undefined || (analysis.nets[net]?.members.length ?? 0) < 2;
    // Ground: the power module's − rail, else a board's GND, else nothing in particular.
    const supply = doc.parts.find((p) => p.type === 'supply');
    const boardsOnBoard = doc.parts.filter((p) => p.type === 'nano' || p.type === 'uno');
    const groundNet = (supply && (pin(supply, 'T-') ?? pin(supply, 'B-'))) ?? (boardsOnBoard[0] ? pin(boardsOnBoard[0], 'GND') : undefined);
    let next = 1;
    this.nodeOf = analysis.nets.map((n) => (n.index === groundNet ? 0 : next++));
    const node = (net: number | undefined) => (net === undefined ? -1 : (this.nodeOf[net] ?? -1));
    const elements: Element[] = [];
    const potentials = new Potentials();
    const addSupply = (owner: string, pos: number | undefined, neg: number | undefined, volts: number): boolean => {
      if (pos === undefined || neg === undefined || volts <= 0) return false;
      if (pos === neg) {
        this.problems.push({ level: 'error', text: `${owner}: its + and − are joined, so it is shorted. Nothing is powered from it.` });
        return false;
      }
      const verdict = potentials.fix(pos, neg, volts);
      if (verdict === 'conflict') {
        this.problems.push({ level: 'error', text: `${owner} (${volts} V) is wired to a supply at another voltage. Only one of them is used.` });
        return false;
      }
      return verdict === 'new';
    };

    if (supply) {
      for (const [side, plus, minus] of [
        ['top', 'T+', 'T-'],
        ['bottom', 'B+', 'B-'],
      ] as const) {
        const volts = supplyVolts(supply.props[side]);
        if (addSupply(`The power module's ${side} rails`, pin(supply, plus), pin(supply, minus), volts)) {
          const source = new DcSupply(volts);
          source.nodes = [node(pin(supply, plus)), node(pin(supply, minus))];
          this.supplies.push(source);
          elements.push(source);
        }
      }
    }

    for (const part of doc.parts) {
      const spec = specOf(part);
      if (!spec || spec.id === 'supply') continue;
      const n = (name: string) => node(pin(part, name));
      let runtime: Runtime | null = null;
      switch (spec.id) {
        case 'resistor': {
          const r = new Resistor(num(part, 'ohms', 330));
          r.nodes = [n('1'), n('2')];
          runtime = { elements: [r], view: () => ({}) };
          break;
        }
        case 'capacitor':
        case 'electrolytic': {
          const c = new Capacitor(num(part, 'farads', 1e-7));
          c.nodes = spec.id === 'capacitor' ? [n('1'), n('2')] : [n('+'), n('−')];
          runtime = { elements: [c], view: () => ({}) };
          break;
        }
        case 'pot': {
          const p = new Potentiometer(num(part, 'ohms', 10_000), num(part, 'position', 0.5));
          p.nodes = [n('1'), n('W'), n('3')];
          runtime = {
            elements: [p],
            view: () => ({}),
            setLive: (key, value) => {
              if (key === 'position' && typeof value === 'number') p.position = Math.min(1, Math.max(0, value));
            },
          };
          break;
        }
        case 'led': {
          const d = new Diode(ledModel(String(part.props.colour ?? 'red')));
          d.nodes = [n('A'), n('K')];
          runtime = { elements: [d], leds: [d], view: () => ({ leds: [d.average] }) };
          break;
        }
        case 'diode': {
          const model = part.props.model === '1N5817' ? DIODES.schottky : DIODES.silicon;
          const d = new Diode({ ...(model as { is: number; n: number }) });
          d.nodes = [n('A'), n('K')];
          runtime = { elements: [d], view: () => ({}) };
          break;
        }
        case 'transistor': {
          const q = new Bjt(part.props.model === '2N3906', { is: 1e-14, betaF: part.props.model === 'BC547' ? 200 : 120, betaR: 1 });
          q.nodes = [n('C'), n('B'), n('E')];
          runtime = { elements: [q], view: () => ({}) };
          break;
        }
        case 'button': {
          const sw = new Switch(false);
          sw.nodes = [n('1'), n('2')];
          runtime = {
            elements: [sw],
            view: () => ({ pressed: sw.closed }),
            press: (down) => {
              sw.closed = down;
            },
          };
          break;
        }
        case 'slide': {
          const sw = new ChangeoverSwitch(part.props.on === true);
          sw.nodes = [n('C'), n('1'), n('2')];
          runtime = {
            elements: [sw],
            view: () => ({ on: sw.toSecond ? 1 : 0 }),
            toggle: () => {
              sw.toSecond = !sw.toSecond;
            },
            setLive: (key, value) => {
              if (key === 'on') sw.toSecond = value === true;
            },
          };
          break;
        }
        case 'dipswitch': {
          let bits = num(part, 'on', 0);
          const switches = [0, 1, 2, 3].map((k) => {
            const sw = new Switch(((bits >> k) & 1) === 1);
            sw.nodes = [n(String(k + 1)), n(String(8 - k))];
            return sw;
          });
          const apply = () =>
            switches.forEach((sw, k) => {
              sw.closed = ((bits >> k) & 1) === 1;
            });
          runtime = {
            elements: switches,
            view: () => ({ on: bits }),
            toggle: (k) => {
              bits ^= 1 << k;
              apply();
            },
            setLive: (key, value) => {
              if (key === 'on' && typeof value === 'number') {
                bits = value;
                apply();
              }
            },
          };
          break;
        }
        case 'ne555': {
          const t = new Timer555();
          t.nodes = ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THR', 'DIS', 'VCC'].map(n);
          runtime = { elements: [t], view: () => ({ high: t.high }) };
          break;
        }
        case 'clock': {
          const c = new ClockElement(num(part, 'hz', 2), part.props.manual === true);
          c.nodes = [n('VCC'), n('GND'), n('CLK')];
          runtime = {
            elements: [c],
            view: () => ({ high: c.high }),
            step: (now) => c.step(now),
            setLive: (key, value) => {
              if (key === 'hz' && typeof value === 'number') c.hz = value;
            },
          };
          break;
        }
        case 'seg7': {
          const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'DP', 'COM'];
          const anode = part.props.anode === true;
          const pairs = names.slice(0, 8).map((_, i) => (anode ? ([8, i] as const) : ([i, 8] as const)));
          const leds = new LedArray(9, pairs, String(part.props.colour ?? 'red'));
          leds.nodes = names.map(n);
          runtime = { elements: [leds], leds: leds.diodes, view: () => ({ leds: leds.diodes.map((d) => d.average) }) };
          break;
        }
        case 'bargraph': {
          const names = [...Array.from({ length: 10 }, (_, i) => `A${i + 1}`), ...Array.from({ length: 10 }, (_, i) => `K${i + 1}`)];
          const leds = new LedArray(
            20,
            Array.from({ length: 10 }, (_, i) => [i, 10 + i] as const),
            String(part.props.colour ?? 'green'),
          );
          leds.nodes = names.map(n);
          runtime = { elements: [leds], leds: leds.diodes, view: () => ({ leds: leds.diodes.map((d) => d.average) }) };
          break;
        }
        case 'nano':
        case 'uno': {
          const base = spec.id === 'nano' ? NANO : UNO;
          const gnd = pin(part, 'GND');
          // The board's own regulators, unless another supply already holds those nets.
          const threeName = spec.id === 'nano' ? '3V3' : '3.3V';
          const powers: string[] = ['GND'];
          const volts: number[] = [];
          const terminals: number[] = [node(gnd)];
          for (const [name, v, label] of [
            ['5V', 5, '5V'],
            [threeName, 3.3, '3.3V'],
          ] as const) {
            const net = pin(part, name);
            if (net === undefined || gnd === undefined) continue;
            if (lonely(net) || addSupply(`${part.label} ${label} pin`, net, gnd, v)) {
              powers.push(label);
              volts.push(v);
              terminals.push(node(net));
            }
          }
          const mcuSpec: McuSpec = { ...base, power: powers, supplies: volts };
          const element = new BoardElement(mcuSpec, null);
          const pinNodes = base.pins.map((p) => {
            const net = pin(part, p.name);
            return lonely(net) ? -1 : node(net);
          });
          element.nodes = [...terminals, ...pinNodes];
          runtime = {
            elements: [element],
            board: element,
            view: () => ({ board: this.boards.has(part.id) ? (this.boards.get(part.id)?.mcu.halted ? 'stopped' : 'running') : 'loading' }),
          };
          break;
        }
        default: {
          if (spec.chip) {
            const chip = new ChipElement(spec.chip.def, spec.chip.family);
            chip.nodes = spec.chip.def.pins.map(n);
            const old = previous?.runtimes.get(part.id)?.chip;
            if (old && old.def === chip.def) chip.adopt(old);
            runtime = { elements: [chip], chip, view: () => ({ powered: chip.powered, supply: chip.supply, outputs: [...chip.outputs] }) };
          }
        }
      }
      if (runtime) {
        this.runtimes.set(part.id, runtime);
        elements.push(...runtime.elements);
      }
    }
    // Nodes left at −1 (pins in no net) go to a node of their own so the solver can still stamp them.
    let extra = next;
    for (const e of elements) e.nodes = e.nodes.map((x) => (x < 0 && !(e instanceof BoardElement) ? extra++ : x));
    this.circuit = new Circuit(extra - 1, elements, DT);
    if (previous) this.circuit.t = previous.circuit.t;
    this.adoptBoards(previous);
  }

  get time(): number {
    return this.circuit.t;
  }

  mcu(partId: string): Mcu | null {
    return this.boards.get(partId)?.mcu ?? null;
  }

  /** Takes over running firmware from the previous build where the board and program are the same, and starts the rest. */
  private adoptBoards(previous?: BbSim): void {
    const inherited = previous ? previous.boards : new Map<string, { readonly key: string; readonly mcu: Mcu }>();
    if (previous) previous.boards = new Map();
    for (const part of this.doc.parts) {
      const board = this.runtimes.get(part.id)?.board;
      if (!board) continue;
      const ref = this.doc.firmware[part.id];
      const key = `${part.type}:${firmwareKey(ref)}`;
      const old = inherited.get(part.id);
      if (old && old.key === key) {
        inherited.delete(part.id);
        this.boards.set(part.id, old);
        board.driver = old.mcu;
        old.mcu.onSerial = (text) => this.onSerial?.(part.id, text);
        continue;
      }
      this.starting.set(part.id, key);
      const spec = part.type === 'nano' ? NANO : UNO;
      const hex =
        !ref || ref.kind === 'example' ? AVR_EXAMPLES.find((e) => e.id === (ref?.kind === 'example' ? ref.id : 'blink') && e.chip === 'atmega328p')?.hex : ref.kind === 'hex' ? ref.hex : undefined;
      if (!hex) {
        this.starting.delete(part.id);
        this.onBoardProblem?.(part.id, 'This program is not for the ATmega328P.');
        continue;
      }
      void AvrMcu.fromHex(hex, spec)
        .then((mcu) => {
          if (this.disposed || this.starting.get(part.id) !== key) {
            mcu.stop();
            return;
          }
          this.starting.delete(part.id);
          this.boards.set(part.id, { key, mcu });
          board.driver = mcu;
          mcu.onSerial = (text) => this.onSerial?.(part.id, text);
        })
        .catch((e: unknown) => {
          this.starting.delete(part.id);
          this.onBoardProblem?.(part.id, e instanceof Error ? e.message : String(e));
        });
    }
    for (const { mcu } of inherited.values()) mcu.stop();
  }

  /** Runs for `wallSeconds` of real time at `speed`, within `budgetMs` of computing; returns simulated seconds. */
  advance(wallSeconds: number, speed: number, budgetMs = 12): number {
    if (this.failure) return 0;
    const circuit = this.circuit;
    const wanted = Math.min(wallSeconds, 0.1) * speed;
    this.carry += wanted / circuit.dt;
    const steps = Math.floor(this.carry);
    this.carry -= steps;
    const started = performance.now();
    const mcus = [...this.boards.values()].map((b) => b.mcu);
    let done = 0;
    for (; done < steps; done++) {
      for (const mcu of mcus) mcu.runUntil(circuit.t + circuit.dt);
      const result = circuit.step();
      if (!result.ok) {
        this.failure = circuit.trouble;
        break;
      }
      if ((done & 15) === 15 && performance.now() - started > budgetMs) {
        done++;
        break;
      }
    }
    if (done < steps) this.carry = 0;
    const covered = done * circuit.dt;
    if (wallSeconds > 0) this.ratio = this.ratio * 0.8 + (covered / Math.min(wallSeconds, 0.1)) * 0.2;
    return covered;
  }

  /** A net's voltage against ground. */
  netVolts(net: number): number {
    const n = this.nodeOf[net];
    return n === undefined ? 0 : this.circuit.v(n);
  }

  view(partId: string): PartView {
    return this.runtimes.get(partId)?.view() ?? {};
  }

  press(partId: string, down: boolean): void {
    this.runtimes.get(partId)?.press?.(down);
  }

  toggle(partId: string, index = 0): void {
    this.runtimes.get(partId)?.toggle?.(index);
  }

  setLive(partId: string, key: string, value: number | boolean): void {
    this.runtimes.get(partId)?.setLive?.(key, value);
  }

  /** One pulse from a clock module set to single steps. */
  stepClock(partId: string): void {
    this.runtimes.get(partId)?.step?.(this.circuit.t);
  }

  /** What is going wrong right now: LEDs taking too much current, chips without the right supply, outputs fighting. */
  liveProblems(): Problem[] {
    const out: Problem[] = [...this.problems];
    if (this.failure) out.push({ level: 'error', text: this.failure });
    for (const part of this.doc.parts) {
      const r = this.runtimes.get(part.id);
      if (!r) continue;
      const leds = r.leds ?? [];
      const worst = Math.max(0, ...leds.map((d) => d.average));
      if (worst > 0.03)
        out.push({
          level: worst > 0.08 ? 'error' : 'warning',
          text: `${part.label} takes ${Math.round(worst * 1000)} mA, more than an LED can stand (about 20 mA): use a bigger resistor.`,
          parts: [part.id],
        });
      if (r.chip) {
        const f = FAMILIES[r.chip.family];
        const s = r.chip.supply;
        if (s > 0.5 && s < f.minVolts - 0.05) out.push({ level: 'warning', text: `${part.label} gets ${s.toFixed(1)} V; a ${f.name} chip needs at least ${f.minVolts} V.`, parts: [part.id] });
        if (s > f.maxVolts + 0.25) out.push({ level: 'error', text: `${part.label} gets ${s.toFixed(1)} V, above its ${f.maxVolts} V maximum.`, parts: [part.id] });
      }
    }
    // Outputs fighting over a net: one drives high while another drives low.
    const drivers = new Map<number, { label: string; pin: number; high: boolean }[]>();
    for (const part of this.doc.parts) {
      const chip = this.runtimes.get(part.id)?.chip;
      if (!chip?.powered) continue;
      chip.outputs.forEach((level, i) => {
        if (level === null || (level && chip.def.openCollector)) return;
        const net = this.analysis.pinNet.get(`${part.id}.${chip.def.pins[i]}`);
        if (net === undefined) return;
        const list = drivers.get(net) ?? [];
        list.push({ label: part.label, pin: i + 1, high: level });
        drivers.set(net, list);
      });
    }
    for (const [net, list] of drivers) {
      if (list.some((d) => d.high) && list.some((d) => !d.high)) {
        out.push({ level: 'error', text: `Outputs fight on ${this.analysis.nets[net]?.name}: ${list.map((d) => `${d.label} pin ${d.pin} ${d.high ? 'high' : 'low'}`).join(', ')}.` });
      }
    }
    for (const s of this.supplies) {
      const amps = s.delivered(this.circuit);
      if (amps > 1) out.push({ level: 'error', text: `The supply is delivering ${amps.toFixed(1)} A: look for a short circuit.` });
    }
    return out;
  }

  /** Current from the power module, amperes. */
  supplyCurrent(): number {
    return this.supplies.reduce((sum, s) => sum + Math.max(0, s.delivered(this.circuit)), 0);
  }

  dispose(): void {
    this.disposed = true;
    for (const { mcu } of this.boards.values()) mcu.stop();
    this.boards.clear();
    this.starting.clear();
  }
}
