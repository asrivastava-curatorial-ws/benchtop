/**
 * Scientific Calculator (keypad, every trigonometric, hyperbolic, bitwise and Boolean function,
 * degrees, radians or gradians, memory, history) and
 * Graphing Calculator (plot several functions, pan, zoom, trace, roots).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type Answer, calculate, formatNumber, loadEngines, normaliseExpression } from '../../lib/calc/engine';
import { ANGLE_UNITS, type AngleUnit, inBase, WORD_SIZES, type WordSize } from '../../lib/calc/functions';
import { saveFile } from '../../platform';
import { context2d } from '../../ui/canvas';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool, type Values } from '../types';
import { usePersistentState } from './_shared';

export { normaliseExpression } from '../../lib/calc/engine';

/* ------------------------------------------------------------ scientific -- */

type PanelId = 'trig' | 'hyp' | 'bits' | 'logic' | 'more';

interface CalcPrefs {
  readonly angle: AngleUnit;
  readonly bits: WordSize;
  readonly panel: PanelId;
  readonly memory: number;
  readonly history: readonly { readonly expr: string; readonly result: string }[];
}

const KEYS: readonly (readonly [label: string, insert: string, kind?: 'fn' | 'op' | 'num' | 'eq' | 'act'])[] = [
  ['sin', 'sin(', 'fn'],
  ['cos', 'cos(', 'fn'],
  ['tan', 'tan(', 'fn'],
  ['π', 'π', 'fn'],
  ['e', 'e', 'fn'],
  ['(', '(', 'op'],
  [')', ')', 'op'],
  ['asin', 'asin(', 'fn'],
  ['acos', 'acos(', 'fn'],
  ['atan', 'atan(', 'fn'],
  ['x²', '^2', 'fn'],
  ['xʸ', '^', 'fn'],
  ['√', '√(', 'fn'],
  ['∛', '∛(', 'fn'],
  ['ln', 'log(', 'fn'],
  ['log', 'log10(', 'fn'],
  ['10ˣ', '10^', 'fn'],
  ['eˣ', 'exp(', 'fn'],
  ['n!', '!', 'fn'],
  ['1/x', '1/', 'fn'],
  ['|x|', 'abs(', 'fn'],
  ['7', '7', 'num'],
  ['8', '8', 'num'],
  ['9', '9', 'num'],
  ['÷', '÷', 'op'],
  ['C', 'clear', 'act'],
  ['⌫', 'back', 'act'],
  ['%', '%', 'op'],
  ['4', '4', 'num'],
  ['5', '5', 'num'],
  ['6', '6', 'num'],
  ['×', '×', 'op'],
  ['MC', 'mc', 'act'],
  ['MR', 'mr', 'act'],
  ['M+', 'm+', 'act'],
  ['1', '1', 'num'],
  ['2', '2', 'num'],
  ['3', '3', 'num'],
  ['−', '−', 'op'],
  ['M−', 'm-', 'act'],
  ['Ans', 'Ans', 'fn'],
  ['EE', 'E', 'fn'],
  ['0', '0', 'num'],
  ['.', '.', 'num'],
  ['±', 'neg', 'act'],
  ['+', '+', 'op'],
  ['=', '=', 'eq'],
];

/** The function keys beyond the keypad, by group: label, what it types, and what it does. */
const PANELS: readonly { readonly id: PanelId; readonly label: string; readonly keys: readonly (readonly [string, string, string])[] }[] = [
  {
    id: 'trig',
    label: 'Trigonometry',
    keys: [
      ['sin', 'sin(', 'Sine'],
      ['cos', 'cos(', 'Cosine'],
      ['tan', 'tan(', 'Tangent'],
      ['cot', 'cot(', 'Cotangent: cos / sin'],
      ['sec', 'sec(', 'Secant: 1 / cos'],
      ['csc', 'csc(', 'Cosecant: 1 / sin'],
      ['sin⁻¹', 'asin(', 'Inverse sine (arcsine)'],
      ['cos⁻¹', 'acos(', 'Inverse cosine (arccosine)'],
      ['tan⁻¹', 'atan(', 'Inverse tangent (arctangent)'],
      ['cot⁻¹', 'acot(', 'Inverse cotangent'],
      ['sec⁻¹', 'asec(', 'Inverse secant'],
      ['csc⁻¹', 'acsc(', 'Inverse cosecant'],
      ['atan2', 'atan2(', 'atan2(y, x): the angle of the point (x, y), in the right quadrant'],
      ['versin', 'versin(', 'Versine: 1 − cos'],
      ['vercos', 'vercos(', 'Vercosine: 1 + cos'],
      ['coversin', 'coversin(', 'Coversine: 1 − sin'],
      ['covercos', 'covercos(', 'Covercosine: 1 + sin'],
      ['crd', 'crd(', 'Chord: 2 sin(θ / 2)'],
      ['haversin', 'haversin(', 'Haversine: (1 − cos) / 2'],
      ['havercos', 'havercos(', 'Havercosine: (1 + cos) / 2'],
      ['hacoversin', 'hacoversin(', 'Hacoversine: (1 − sin) / 2'],
      ['hacovercos', 'hacovercos(', 'Hacovercosine: (1 + sin) / 2'],
      ['exsec', 'exsec(', 'Exsecant: sec − 1'],
      ['excsc', 'excsc(', 'Excosecant: csc − 1'],
      ['aversin', 'aversin(', 'Inverse versine'],
      ['avercos', 'avercos(', 'Inverse vercosine'],
      ['acoversin', 'acoversin(', 'Inverse coversine'],
      ['acovercos', 'acovercos(', 'Inverse covercosine'],
      ['acrd', 'acrd(', 'Inverse chord'],
      ['ahaversin', 'ahaversin(', 'Inverse haversine'],
      ['ahavercos', 'ahavercos(', 'Inverse havercosine'],
      ['ahacoversin', 'ahacoversin(', 'Inverse hacoversine'],
      ['ahacovercos', 'ahacovercos(', 'Inverse hacovercosine'],
      ['aexsec', 'aexsec(', 'Inverse exsecant'],
      ['aexcsc', 'aexcsc(', 'Inverse excosecant'],
      ['sinc', 'sinc(', 'sinc(x) = sin(x) / x, with x in radians'],
      ['deg→rad', 'deg2rad(', 'Degrees to radians'],
      ['rad→deg', 'rad2deg(', 'Radians to degrees'],
      ['deg→grad', 'deg2grad(', 'Degrees to gradians'],
      ['grad→deg', 'grad2deg(', 'Gradians to degrees'],
      ['DMS', 'dms(', 'dms(d, m, s): degrees, minutes and seconds as decimal degrees'],
    ],
  },
  {
    id: 'hyp',
    label: 'Hyperbolic',
    keys: [
      ['sinh', 'sinh(', 'Hyperbolic sine'],
      ['cosh', 'cosh(', 'Hyperbolic cosine'],
      ['tanh', 'tanh(', 'Hyperbolic tangent'],
      ['coth', 'coth(', 'Hyperbolic cotangent'],
      ['sech', 'sech(', 'Hyperbolic secant'],
      ['csch', 'csch(', 'Hyperbolic cosecant'],
      ['sinh⁻¹', 'asinh(', 'Inverse hyperbolic sine'],
      ['cosh⁻¹', 'acosh(', 'Inverse hyperbolic cosine'],
      ['tanh⁻¹', 'atanh(', 'Inverse hyperbolic tangent'],
      ['coth⁻¹', 'acoth(', 'Inverse hyperbolic cotangent'],
      ['sech⁻¹', 'asech(', 'Inverse hyperbolic secant'],
      ['csch⁻¹', 'acsch(', 'Inverse hyperbolic cosecant'],
      ['gd', 'gd(', 'Gudermannian: the circular angle of a hyperbolic one'],
      ['gd⁻¹', 'agd(', 'Inverse Gudermannian (lambertian)'],
    ],
  },
  {
    id: 'bits',
    label: 'Bitwise',
    keys: [
      ['AND', ' & ', 'Bitwise AND (also bitAnd(a, b, …))'],
      ['OR', ' | ', 'Bitwise OR (also bitOr(a, b, …))'],
      ['XOR', ' ^| ', 'Bitwise XOR (also bitXor(a, b, …))'],
      ['NOT', '~', 'Bitwise NOT (also bitNot(a))'],
      ['NAND', 'bitNand(', 'Bitwise NAND'],
      ['NOR', 'bitNor(', 'Bitwise NOR'],
      ['XNOR', 'bitXnor(', 'Bitwise XNOR'],
      ['<<', ' << ', 'Shift left'],
      ['>>', ' >> ', 'Shift right, keeping the sign (arithmetic)'],
      ['>>>', ' >>> ', 'Shift right, filling with zeros (logical)'],
      ['ROL', 'rol(', 'rol(a, n): rotate left by n bits'],
      ['ROR', 'ror(', 'ror(a, n): rotate right by n bits'],
      ['popcount', 'popcount(', 'How many bits are 1'],
      ['parity', 'parity(', '1 when an odd number of bits are 1'],
      ['clz', 'clz(', 'Leading zero bits'],
      ['ctz', 'ctz(', 'Trailing zero bits'],
      ['bit', 'getbit(', 'getbit(a, n): bit n (0 is the lowest)'],
      ['set', 'setbit(', 'setbit(a, n): bit n made 1'],
      ['clear', 'clearbit(', 'clearbit(a, n): bit n made 0'],
      ['flip', 'flipbit(', 'flipbit(a, n): bit n turned over'],
      ['bitrev', 'bitrev(', 'The bits in reverse order'],
      ['bswap', 'bswap(', 'The bytes in reverse order'],
      ['0x', '0x', 'A hexadecimal number follows'],
      ['0b', '0b', 'A binary number follows'],
      ['0o', '0o', 'An octal number follows'],
      ['A', 'A', 'Hex digit A (10)'],
      ['B', 'B', 'Hex digit B (11)'],
      ['C', 'C', 'Hex digit C (12)'],
      ['D', 'D', 'Hex digit D (13)'],
      ['E', 'E', 'Hex digit E (14)'],
      ['F', 'F', 'Hex digit F (15)'],
    ],
  },
  {
    id: 'logic',
    label: 'Logic',
    keys: [
      ['and', ' and ', 'True when both are true'],
      ['or', ' or ', 'True when either is true'],
      ['not', 'not ', 'The opposite'],
      ['xor', ' xor ', 'True when exactly one is true'],
      ['nand', 'nand(', 'nand(a, b): not (a and b)'],
      ['nor', 'nor(', 'nor(a, b): not (a or b)'],
      ['xnor', 'xnor(', 'xnor(a, b): true when both are the same'],
      ['→', 'implies(', 'implies(a, b): if a then b'],
      ['↔', 'iff(', 'iff(a, b): a if and only if b'],
      ['=', ' == ', 'Equal'],
      ['≠', ' != ', 'Not equal'],
      ['<', ' < ', 'Less than'],
      ['>', ' > ', 'Greater than'],
      ['≤', ' <= ', 'Less than or equal'],
      ['≥', ' >= ', 'Greater than or equal'],
      ['true', 'true', 'True (1)'],
      ['false', 'false', 'False (0)'],
      ['? :', ' ? ', 'a ? b : c: b when a is true, c otherwise'],
      [':', ' : ', 'The other choice of ? :'],
    ],
  },
  {
    id: 'more',
    label: 'More',
    keys: [
      ['x³', '^3', 'Cube'],
      ['ʸ√x', 'nthRoot(', 'nthRoot(x, n): the nth root'],
      ['2ˣ', '2^', 'Two to the power'],
      ['log₂', 'log2(', 'Logarithm to base 2'],
      ['logₙ', 'log(', 'log(x, base): logarithm to any base'],
      ['Γ', 'gamma(', 'Gamma function'],
      ['n!!', 'dfact(', 'Double factorial: n · (n − 2) · …'],
      ['nPr', 'permutations(', 'permutations(n, r)'],
      ['nCr', 'combinations(', 'combinations(n, r)'],
      ['mod', ' mod ', 'Remainder after division'],
      ['gcd', 'gcd(', 'Greatest common divisor'],
      ['lcm', 'lcm(', 'Least common multiple'],
      ['floor', 'floor(', 'Round down'],
      ['ceil', 'ceil(', 'Round up'],
      ['round', 'round(', 'round(x) or round(x, decimals)'],
      ['trunc', 'trunc(', 'The whole-number part'],
      ['frac', 'frac(', 'The fractional part'],
      ['sign', 'sign(', '−1, 0 or 1'],
      ['min', 'min(', 'The smallest of the values'],
      ['max', 'max(', 'The largest of the values'],
      ['hypot', 'hypot(', 'hypot(a, b, …): the square root of the sum of squares'],
      ['Σ', 'sum(', 'sum(a, b, …)'],
      ['mean', 'mean(', 'mean(a, b, …)'],
      ['median', 'median(', 'median(a, b, …)'],
      ['σ', 'std(', 'std(a, b, …): sample standard deviation'],
      ['erf', 'erf(', 'Error function'],
      ['rand', 'random()', 'A random number from 0 to 1'],
      ['randInt', 'randomInt(', 'randomInt(a, b): a whole number from a up to b, not including b'],
      ['φ', 'phi', 'Golden ratio'],
      ['τ', 'tau', 'Tau: 2π'],
      ['i', 'i', 'The imaginary unit'],
    ],
  },
];

const ANGLE_NAMES: Readonly<Record<AngleUnit, string>> = { deg: 'degrees', rad: 'radians', grad: 'gradians' };
const next = <T,>(list: readonly T[], value: T): T => list[(list.indexOf(value) + 1) % list.length] as T;
/** Whether the number bases are worth showing: a bitwise or number-base expression, or the Bitwise keys out. */
const BITWISE = /0[xbo]|[&|~]|<<|>>|\bbit|\b(rol|ror|popcount|parity|clz|ctz|getbit|setbit|clearbit|flipbit|bswap)\(/i;

function Scientific({ toolId }: { toolId: string }) {
  const [prefs, setPrefs] = usePersistentState(
    toolId,
    (s: Values | undefined): CalcPrefs => ({
      angle: ANGLE_UNITS.includes(s?.angle as AngleUnit) ? (s?.angle as AngleUnit) : 'deg',
      bits: WORD_SIZES.includes(s?.bits as WordSize) ? (s?.bits as WordSize) : 32,
      panel: PANELS.some((p) => p.id === s?.panel) ? (s?.panel as PanelId) : 'trig',
      memory: typeof s?.memory === 'number' ? s.memory : 0,
      history: Array.isArray(s?.history) ? (s.history as CalcPrefs['history']).slice(0, 30) : [],
    }),
    (p: CalcPrefs): Values => ({ ...p }),
  );
  const [expr, setExpr] = useState('');
  const [answer, setAnswer] = useState<Answer>({ text: '0', number: 0 });
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const ans = prefs.history[0]?.result ?? '0';

  const compute = (text: string): Promise<Answer> => calculate(text.replace(/\bAns\b/g, `(${ans})`), prefs.angle, prefs.bits);

  const equals = () =>
    void (async () => {
      if (!expr.trim()) return;
      try {
        const a = await compute(expr);
        setAnswer(a);
        setError('');
        setPrefs((p) => ({ ...p, history: [{ expr, result: a.text }, ...p.history].slice(0, 30) }));
        setExpr(a.text);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();

  // A live answer while typing.
  useEffect(() => {
    let live = true;
    if (!expr.trim()) {
      setError('');
      return;
    }
    void compute(expr).then(
      (a) => {
        if (!live) return;
        setAnswer(a);
        setError('');
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [expr, prefs.angle, prefs.bits]);

  // The caret goes behind what a key put in, before anything else can be typed.
  const caretTo = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caretTo.current === null) return;
    input.current?.focus();
    input.current?.setSelectionRange(caretTo.current, caretTo.current);
    caretTo.current = null;
  });
  const press = (insert: string) => {
    const el = input.current;
    const start = el?.selectionStart ?? expr.length;
    const end = el?.selectionEnd ?? expr.length;
    const put = (text: string, caret = start + text.length) => {
      const next = expr.slice(0, start) + text + expr.slice(end);
      // Without a change nothing is drawn, and the caret would wait for the next one.
      if (next === expr) el?.focus();
      else caretTo.current = caret;
      setExpr(next);
    };
    switch (insert) {
      case 'clear':
        setExpr('');
        setAnswer({ text: '0', number: 0 });
        setError('');
        return;
      case 'back':
        if (start === end && start > 0) {
          caretTo.current = start - 1;
          setExpr(expr.slice(0, start - 1) + expr.slice(end));
        } else put('');
        return;
      case 'neg':
        setExpr(expr.startsWith('-(') && expr.endsWith(')') ? expr.slice(2, -1) : `-(${expr || '0'})`);
        return;
      case 'mc':
        setPrefs((p) => ({ ...p, memory: 0 }));
        return;
      case 'mr':
        put(String(prefs.memory));
        return;
      case 'm+':
      case 'm-':
        void compute(expr || answer.text)
          .then(
            (a) => {
              if (a.number === undefined) throw new Error('Only a real number can go into memory.');
              const v = a.number;
              setPrefs((p) => ({ ...p, memory: p.memory + (insert === 'm+' ? v : -v) }));
            },
            (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
          )
          .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
        return;
      case '=':
        equals();
        return;
      default:
        put(insert);
    }
  };

  const panel = PANELS.find((p) => p.id === prefs.panel) ?? (PANELS[0] as (typeof PANELS)[number]);
  const whole = !error && answer.number !== undefined && Number.isInteger(answer.number) && Math.abs(answer.number) < 2 ** 64;
  const showBases = whole && (prefs.panel === 'bits' || BITWISE.test(expr));

  return (
    <section class="tool sci-tool" data-testid="tool" data-state="done">
      <div class="sci-body">
        <div class="sci-calc">
          <div class="sci-display">
            <div class="sci-flags">
              <button
                type="button"
                class="sci-flag is-on"
                onClick={() => setPrefs((p) => ({ ...p, angle: next(ANGLE_UNITS, p.angle) }))}
                aria-label={`${prefs.angle.toUpperCase()}: angles in ${ANGLE_NAMES[prefs.angle]}, press for ${ANGLE_NAMES[next(ANGLE_UNITS, prefs.angle)]}`}
                title="Angle unit: degrees, radians or gradians"
                data-testid="sci-angle"
              >
                {prefs.angle.toUpperCase()}
              </button>
              <button
                type="button"
                class={`sci-flag${prefs.panel === 'bits' ? ' is-on' : ''}`}
                onClick={() => setPrefs((p) => ({ ...p, bits: next(WORD_SIZES, p.bits) }))}
                aria-label={`${prefs.bits}-bit: bitwise operations on ${prefs.bits}-bit whole numbers, press for ${next(WORD_SIZES, prefs.bits)}-bit`}
                title="Word size for bitwise operations (two's complement)"
                data-testid="sci-bits"
              >
                {prefs.bits}-BIT
              </button>
              {prefs.memory !== 0 && <span class="sci-flag is-on">M = {formatNumber(prefs.memory)}</span>}
            </div>
            <input
              ref={input}
              class="sci-input"
              value={expr}
              onInput={(e) => setExpr(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  equals();
                } else if (e.key === 'Escape') press('clear');
              }}
              aria-label="Expression"
              spellcheck={false}
              autocomplete="off"
              placeholder="0"
              data-testid="sci-input"
            />
            <output class={`sci-result${error ? ' is-error' : ''}`} data-testid="sci-result" aria-live="polite">
              {error || `= ${answer.text}`}
            </output>
            {showBases && answer.number !== undefined && (
              <dl class="sci-bases" data-testid="sci-bases" aria-label={`In other bases, as ${prefs.bits}-bit words`}>
                {(
                  [
                    ['HEX', 16],
                    ['OCT', 8],
                    ['BIN', 2],
                  ] as const
                ).map(([name, base]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{inBase(answer.number as number, base, prefs.bits)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
          <div class="sci-more">
            <div class="tabs sci-tabs" role="tablist" aria-label="More functions">
              {PANELS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={prefs.panel === p.id}
                  class={prefs.panel === p.id ? 'is-active' : ''}
                  onClick={() => setPrefs((s) => ({ ...s, panel: p.id }))}
                  data-testid={`sci-panel-${p.id}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div class="sci-fnkeys" role="tabpanel" aria-label={panel.label}>
              {panel.keys.map(([label, insert, title]) => (
                <button key={`${panel.id}-${label}`} type="button" class="sci-key is-fn" onClick={() => press(insert)} title={title} aria-label={`${label}: ${title}`}>
                  {label}
                </button>
              ))}
              <button type="button" class="sci-key is-op" onClick={() => press(', ')} title="Between a function's values, as in atan2(y, x)" aria-label="Comma">
                ,
              </button>
            </div>
            <p class="control-help sci-note">
              {prefs.panel === 'bits'
                ? `Bitwise keys work on whole numbers as ${prefs.bits}-bit words in two's complement (press ${prefs.bits}-BIT to change), exact up to 2⁵³.`
                : prefs.panel === 'logic'
                  ? 'Any number but 0 counts as true; answers show as true or false.'
                  : prefs.panel === 'trig'
                    ? `Angles are in ${ANGLE_NAMES[prefs.angle]}; press ${prefs.angle.toUpperCase()} to change. Inverse functions answer in the same unit.`
                    : prefs.panel === 'hyp'
                      ? 'Hyperbolic functions take plain numbers, whatever the angle unit; gd answers in the angle unit.'
                      : 'Functions with several values take them separated by commas.'}
            </p>
          </div>
          <div class="sci-keys">
            {KEYS.map(([label, insert, kind]) => (
              <button key={label} type="button" class={`sci-key is-${kind ?? 'num'}`} onClick={() => press(insert)} aria-label={label === '⌫' ? 'Delete' : label}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <aside class="sci-history" aria-label="History">
          <h3>History</h3>
          {prefs.history.length === 0 && <p class="control-help">Results appear here. Click one to use it again.</p>}
          <ol>
            {prefs.history.map((h, i) => (
              <li key={`${i}-${h.expr}`}>
                <button type="button" onClick={() => setExpr(h.expr)} title="Use this expression">
                  <span>{h.expr}</span>
                  <strong>= {h.result}</strong>
                </button>
              </li>
            ))}
          </ol>
          {prefs.history.length > 0 && (
            <button type="button" class="button button-small button-quiet" onClick={() => setPrefs((p) => ({ ...p, history: [] }))}>
              Clear history
            </button>
          )}
        </aside>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- graphing -- */

interface Fn {
  readonly expr: string;
  readonly color: string;
  readonly on: boolean;
}
interface View {
  readonly cx: number;
  readonly cy: number;
  /** Pixels per unit. */
  readonly scale: number;
}

const COLOURS = ['#1f77b4', '#d62728', '#2ca02c', '#9467bd', '#ff7f0e', '#17becf'];

const niceStep = (pixelsPerUnit: number) => {
  const raw = 80 / pixelsPerUnit;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
};

function Graphing({ toolId }: { toolId: string }) {
  const [state, setState] = usePersistentState(
    toolId,
    (s: Values | undefined) => ({
      fns:
        Array.isArray(s?.fns) && (s.fns as Fn[]).length
          ? (s.fns as Fn[]).slice(0, 6)
          : [
              { expr: 'sin(x)', color: COLOURS[0] as string, on: true },
              { expr: 'x^2/4 - 1', color: COLOURS[1] as string, on: true },
            ],
      angle: s?.angle === 'deg' ? 'deg' : 'rad',
    }),
    (p: { fns: Fn[]; angle: string }): Values => ({ ...p }),
  );
  const [view, setView] = useState<View>({ cx: 0, cy: 0, scale: 60 });
  const [trace, setTrace] = useState<{ x: number; px: number } | null>(null);
  const [compiled, setCompiled] = useState<({ f: (x: number) => number } | { error: string } | null)[]>([]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useRef({ w: 800, h: 520 });
  const drag = useRef<{ x: number; y: number; view: View } | null>(null);

  useEffect(() => {
    let live = true;
    void loadEngines().then(({ rad, deg }) => {
      if (!live) return;
      const engine = state.angle === 'deg' ? deg : rad;
      setCompiled(
        state.fns.map((fn) => {
          if (!fn.expr.trim()) return null;
          try {
            const code = engine.compile(normaliseExpression(fn.expr.replace(/^\s*y\s*=\s*/, '')));
            // A point with no real value is a gap in the curve, not an error.
            const f = (x: number) => {
              try {
                const v = code.evaluate({ x });
                return typeof v === 'number' ? v : Number.NaN;
              } catch {
                return Number.NaN;
              }
            };
            code.evaluate({ x: 0.5 });
            return { f };
          } catch (e) {
            return { error: e instanceof Error ? e.message : String(e) };
          }
        }),
      );
    });
    return () => {
      live = false;
    };
  }, [state.fns, state.angle]);

  const toScreen = (x: number, y: number) => ({ px: size.current.w / 2 + (x - view.cx) * view.scale, py: size.current.h / 2 - (y - view.cy) * view.scale });
  const toWorld = (px: number, py: number) => ({ x: view.cx + (px - size.current.w / 2) / view.scale, y: view.cy - (py - size.current.h / 2) / view.scale });

  /** Real roots of each function in view, by sign changes and bisection. */
  const roots = useMemo(() => {
    const out: { i: number; x: number }[] = [];
    const left = view.cx - size.current.w / 2 / view.scale;
    const right = view.cx + size.current.w / 2 / view.scale;
    compiled.forEach((c, i) => {
      if (!c || 'error' in c || !state.fns[i]?.on) return;
      const n = 800;
      let px = left;
      let py = c.f(px);
      for (let k = 1; k <= n; k++) {
        const x = left + ((right - left) * k) / n;
        const y = c.f(x);
        if (Number.isFinite(py) && Number.isFinite(y) && py * y <= 0 && Math.abs(py - y) < 1e3) {
          let a = px;
          let b = x;
          for (let t = 0; t < 60; t++) {
            const m = (a + b) / 2;
            if (c.f(a) * c.f(m) <= 0) b = m;
            else a = m;
          }
          const found = (a + b) / 2;
          // Bisection lands within rounding of zero rather than on it; show 0, not 1e-21.
          const root = Math.abs(found) < (right - left) * 1e-12 ? 0 : found;
          if (Math.abs(c.f(root)) < 1e-6 && !out.some((r) => r.i === i && Math.abs(r.x - root) < 1e-6)) out.push({ i, x: root });
        }
        px = x;
        py = y;
      }
    });
    return out.slice(0, 40);
  }, [compiled, view, state.fns]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = el.clientWidth || 800;
    const h = el.clientHeight || 520;
    size.current = { w, h };
    el.width = Math.round(w * ratio);
    el.height = Math.round(h * ratio);
    const ctx = context2d(el);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    const step = niceStep(view.scale);
    const tl = toWorld(0, 0);
    const br = toWorld(w, h);
    ctx.lineWidth = 1;
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillStyle = '#5f6b75';
    for (let x = Math.ceil(tl.x / step) * step; x <= br.x; x += step) {
      const { px } = toScreen(x, 0);
      ctx.strokeStyle = Math.abs(x) < step / 2 ? '#5f6b75' : '#e3e7ea';
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
      if (Math.abs(x) > step / 2) ctx.fillText(String(Number(x.toPrecision(6))), px + 3, Math.min(h - 4, Math.max(12, toScreen(0, 0).py + 13)));
    }
    for (let y = Math.ceil(br.y / step) * step; y <= tl.y; y += step) {
      const { py } = toScreen(0, y);
      ctx.strokeStyle = Math.abs(y) < step / 2 ? '#5f6b75' : '#e3e7ea';
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
      ctx.stroke();
      if (Math.abs(y) > step / 2) ctx.fillText(String(Number(y.toPrecision(6))), Math.min(w - 40, Math.max(3, toScreen(0, 0).px + 4)), py - 3);
    }
    compiled.forEach((c, i) => {
      const fn = state.fns[i];
      if (!c || 'error' in c || !fn?.on) return;
      ctx.strokeStyle = fn.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      let pen = false;
      let lastPy = 0;
      for (let px = 0; px <= w; px += 0.5) {
        const { x } = toWorld(px, 0);
        const y = c.f(x);
        const { py } = toScreen(x, y);
        if (!Number.isFinite(py) || Math.abs(py - lastPy) > h * 2) {
          pen = false;
          lastPy = Number.isFinite(py) ? py : lastPy;
          continue;
        }
        if (pen) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
        pen = true;
        lastPy = py;
      }
      ctx.stroke();
    });
    ctx.fillStyle = '#111';
    for (const r of roots) {
      const { px, py } = toScreen(r.x, 0);
      ctx.beginPath();
      ctx.arc(px, py, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    if (trace) {
      ctx.strokeStyle = 'rgb(0 0 0 / 0.35)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(trace.px, 0);
      ctx.lineTo(trace.px, h);
      ctx.stroke();
      ctx.setLineDash([]);
      compiled.forEach((c, i) => {
        const fn = state.fns[i];
        if (!c || 'error' in c || !fn?.on) return;
        const y = c.f(trace.x);
        if (!Number.isFinite(y)) return;
        const { py } = toScreen(trace.x, y);
        ctx.fillStyle = fn.color;
        ctx.beginPath();
        ctx.arc(trace.px, py, 4, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }, [compiled, view, trace, roots, state.fns]);

  const setFn = (i: number, patch: Partial<Fn>) => setState((s) => ({ ...s, fns: s.fns.map((f, k) => (k === i ? { ...f, ...patch } : f)) }));
  const zoom = (k: number) => setView((v) => ({ ...v, scale: Math.min(20000, Math.max(0.5, v.scale * k)) }));
  const traced = trace
    ? compiled.map((c, i) => {
        const fn = state.fns[i];
        if (!c || 'error' in c || !fn?.on) return null;
        const y = c.f(trace.x);
        return { color: fn.color, label: fn.expr, y };
      })
    : [];

  return (
    <section class="tool gr-tool" data-testid="tool" data-state="done">
      <div class="gr-body">
        <div class="gr-side">
          {state.fns.map((fn, i) => {
            const c = compiled[i];
            return (
              <div class="gr-fn" key={`fn-${i}`}>
                <input type="checkbox" checked={fn.on} onChange={(e) => setFn(i, { on: e.currentTarget.checked })} aria-label={`Show function ${i + 1}`} />
                <input class="color-swatch" type="color" value={fn.color} onInput={(e) => setFn(i, { color: e.currentTarget.value })} aria-label={`Colour of function ${i + 1}`} />
                <span class="gr-y">y =</span>
                <input
                  class={`input input-mono${c && 'error' in c ? ' is-invalid' : ''}`}
                  value={fn.expr}
                  onInput={(e) => setFn(i, { expr: e.currentTarget.value })}
                  aria-label={`Function ${i + 1}`}
                  spellcheck={false}
                  data-testid={`gr-fn-${i}`}
                />
                <button type="button" class="icon-button" aria-label={`Remove function ${i + 1}`} onClick={() => setState((s) => ({ ...s, fns: s.fns.filter((_, k) => k !== i) }))}>
                  <Icon name="close" size={14} />
                </button>
                {c && 'error' in c && <span class="recipe-error gr-error">{c.error}</span>}
              </div>
            );
          })}
          <div class="button-row">
            {state.fns.length < 6 && (
              <button
                type="button"
                class="button button-small"
                onClick={() => setState((s) => ({ ...s, fns: [...s.fns, { expr: '', color: COLOURS[s.fns.length % COLOURS.length] as string, on: true }] }))}
              >
                <Icon name="plus" size={14} /> Add a function
              </button>
            )}
            <button type="button" class="button button-small button-quiet" onClick={() => setState((s) => ({ ...s, angle: s.angle === 'deg' ? 'rad' : 'deg' }))}>
              Angles: {state.angle === 'deg' ? 'degrees' : 'radians'}
            </button>
          </div>
          <p class="control-help">Use x, and functions such as sin, sqrt, abs, log, exp. Drag to move, scroll or use the buttons to zoom.</p>
          {roots.length > 0 && (
            <div class="gr-roots" data-testid="gr-roots">
              <h3>Where they cross y = 0</h3>
              <ul>
                {roots.map((r, k) => (
                  <li key={k}>
                    <span class="gr-dot" style={{ background: state.fns[r.i]?.color }} /> x = {Number(r.x.toPrecision(10))}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div class="gr-plot">
          <div class="gr-toolbar">
            <button type="button" class="icon-button" aria-label="Zoom in" onClick={() => zoom(1.5)}>
              <Icon name="plus" size={16} />
            </button>
            <button type="button" class="button button-small button-quiet" aria-label="Zoom out" onClick={() => zoom(1 / 1.5)}>
              −
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => setView({ cx: 0, cy: 0, scale: 60 })}>
              Reset view
            </button>
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                attempt(async () => {
                  const el = canvas.current;
                  if (!el) return;
                  const blob = await new Promise<Blob | null>((res) => el.toBlob(res, 'image/png'));
                  if (!blob) throw new Error('Could not make the picture.');
                  const saved = await saveFile('graph.png', blob, 'image/png');
                  if (saved.saved) notify(`Saved to ${saved.location}`);
                })
              }
            >
              <Icon name="save" size={14} /> PNG
            </button>
            {trace && (
              <span class="gr-trace" data-testid="gr-trace">
                x = {Number(trace.x.toPrecision(6))}
                {traced.map((t, k) =>
                  t && Number.isFinite(t.y) ? (
                    <span key={k} style={{ color: t.color }}>
                      {' '}
                      · y = {Number(t.y.toPrecision(6))}
                    </span>
                  ) : null,
                )}
              </span>
            )}
          </div>
          <canvas
            ref={canvas}
            class="gr-canvas"
            role="img"
            aria-label={`Graph of ${state.fns
              .filter((f) => f.on && f.expr)
              .map((f) => `y = ${f.expr}`)
              .join(', ')}`}
            onPointerDown={(e) => {
              drag.current = { x: e.clientX, y: e.clientY, view };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const px = e.clientX - box.left;
              if (drag.current) {
                const d = drag.current;
                setView({ ...d.view, cx: d.view.cx - (e.clientX - d.x) / d.view.scale, cy: d.view.cy + (e.clientY - d.y) / d.view.scale });
              }
              setTrace({ x: toWorld(px, 0).x, px });
            }}
            onPointerUp={() => {
              drag.current = null;
            }}
            onPointerLeave={() => setTrace(null)}
            onWheel={(e) => {
              e.preventDefault();
              const box = e.currentTarget.getBoundingClientRect();
              const before = toWorld(e.clientX - box.left, e.clientY - box.top);
              const k = e.deltaY < 0 ? 1.15 : 1 / 1.15;
              setView((v) => {
                const scale = Math.min(20000, Math.max(0.5, v.scale * k));
                // Keep the point under the pointer still.
                return { scale, cx: before.x - (e.clientX - box.left - size.current.w / 2) / scale, cy: before.y + (e.clientY - box.top - size.current.h / 2) / scale };
              });
            }}
            data-testid="gr-canvas"
          />
        </div>
      </div>
    </section>
  );
}

function MathTools({ toolId }: { toolId: string }) {
  return toolId === 'graphing-calculator' ? <Graphing toolId={toolId} /> : <Scientific toolId={toolId} />;
}

export default defineCustomTool(MathTools);
