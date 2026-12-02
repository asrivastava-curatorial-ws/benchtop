/**
 * Touch Typing Tutor: lessons from the home row to symbols with a keyboard that shows which finger to
 * use, practice that leans on the keys you miss, timed speed tests (on your own text too), and your
 * speed and accuracy over time.  QWERTY, Dvorak and Colemak; everything stays on this computer.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import {
  cleanText,
  elapsed,
  extend,
  type Finger,
  fingerHint,
  fingerOf,
  finish,
  isLayout,
  type KeyStats,
  keyScores,
  LAYOUTS,
  type LayoutId,
  LESSONS,
  labelsOf,
  lessonText,
  lessonTitle,
  mergeStats,
  newSession,
  PASS_ACCURACY,
  pause,
  practiceText,
  press,
  ROWS,
  resultsCsv,
  type Score,
  type Session,
  score,
  shiftFor,
  spotOf,
  type TestKind,
  type TypingResult,
  testText,
  weakest,
} from '../../lib/typing';
import { saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool, type Values } from '../types';
import { Segmented, Sure, usePersistentState } from './_shared';

type View = 'lessons' | 'practice' | 'test' | 'progress';

interface Prefs {
  readonly view: View;
  readonly layout: LayoutId;
  readonly stopOnError: boolean;
  readonly keyboard: boolean;
  readonly lesson: number;
  readonly seconds: number;
  readonly testKind: TestKind;
  readonly custom: string;
}

const SECONDS = [15, 30, 60, 120] as const;
const VIEWS: readonly View[] = ['lessons', 'practice', 'test', 'progress'];
const KINDS: readonly TestKind[] = ['words', 'sentences', 'numbers', 'custom'];

function readPrefs(stored: Values | undefined): Prefs {
  const s = stored ?? {};
  return {
    view: VIEWS.includes(s.view as View) ? (s.view as View) : 'lessons',
    layout: isLayout(s.layout) ? s.layout : 'qwerty',
    stopOnError: s.stopOnError !== false,
    keyboard: s.keyboard !== false,
    lesson: typeof s.lesson === 'number' && s.lesson >= 0 && s.lesson < LESSONS.length ? Math.floor(s.lesson) : 0,
    seconds: SECONDS.includes(s.seconds as (typeof SECONDS)[number]) ? (s.seconds as number) : 60,
    testKind: KINDS.includes(s.testKind as TestKind) ? (s.testKind as TestKind) : 'words',
    custom: typeof s.custom === 'string' ? s.custom.slice(0, 20_000) : '',
  };
}

const writePrefs = (prefs: Prefs): Values => ({ ...prefs });

interface LessonBest {
  readonly wpm: number;
  readonly accuracy: number;
  readonly passed: boolean;
}

interface Progress {
  readonly results: readonly TypingResult[];
  readonly keys: Partial<Record<LayoutId, KeyStats>>;
  readonly lessons: Readonly<Record<string, LessonBest>>;
}

const EMPTY: Progress = { results: [], keys: {}, lessons: {} };
const MAX_RESULTS = 500;

function validProgress(stored: unknown): Progress | null {
  if (!stored || typeof stored !== 'object') return null;
  const p = stored as Partial<Progress>;
  return {
    results: Array.isArray(p.results) ? p.results.filter((r) => r && typeof r.wpm === 'number' && typeof r.at === 'number').slice(-MAX_RESULTS) : [],
    keys: p.keys && typeof p.keys === 'object' ? p.keys : {},
    lessons: p.lessons && typeof p.lessons === 'object' ? p.lessons : {},
  };
}

const lessonKey = (layout: LayoutId, index: number) => `${layout}:${LESSONS[index]?.id ?? index}`;
const round = (n: number) => Math.round(n);

/* --------------------------------------------------------------- keyboard -- */

const LEFT_KEYS: readonly ({ code: string; label: string; grow: number } | null)[] = [
  null,
  { code: 'Tab', label: 'Tab', grow: 1.5 },
  { code: 'CapsLock', label: 'Caps', grow: 1.75 },
  { code: 'ShiftLeft', label: 'Shift', grow: 2.25 },
];
const RIGHT_KEYS: readonly ({ code: string; label: string; grow: number } | null)[] = [
  { code: 'Backspace', label: 'Back', grow: 2 },
  null,
  { code: 'Enter', label: 'Enter', grow: 2.25 },
  { code: 'ShiftRight', label: 'Shift', grow: 2.75 },
];

function Keyboard({ layout, next, heat }: { layout: LayoutId; next?: string | null; heat?: KeyStats }) {
  const spot = next ? spotOf(layout, next) : null;
  const lit = new Set<string>(spot ? [spot.code, ...(spot.shift ? [shiftFor(spot.finger)] : [])] : []);
  const shade = (code: string): string | undefined => {
    if (!heat) return undefined;
    const ch = labelsOf(layout, code)?.[0] ?? '';
    const stat = heat[ch];
    if (!stat || stat.hits + stat.misses < 4) return undefined;
    const miss = stat.misses / (stat.hits + stat.misses);
    return miss > 0 ? `rgb(214 69 65 / ${Math.min(0.55, 0.1 + miss * 2.5).toFixed(2)})` : undefined;
  };
  const key = (code: string, label: string | null, grow = 1) => {
    const labels = label === null ? labelsOf(layout, code) : null;
    const plain = labels?.[0] ?? '';
    const letter = /^[a-z]$/.test(plain);
    const finger: Finger = fingerOf(code);
    const heatTitle = (() => {
      if (!heat || label !== null) return undefined;
      const stat = heat[plain];
      return stat && stat.hits + stat.misses > 0 ? `${plain}: ${round((stat.hits / (stat.hits + stat.misses)) * 100)}% right of ${stat.hits + stat.misses}` : `${plain}: not typed yet`;
    })();
    return (
      <div
        key={code}
        class={`typ-key${heat ? '' : ` typ-f-${finger}`}${lit.has(code) ? ' is-next' : ''}${label !== null ? ' typ-key-wide' : ''}`}
        style={{ flexGrow: grow, background: shade(code) }}
        title={heatTitle}
        data-code={code}
      >
        {label !== null ? (
          <span class="typ-key-main">{label}</span>
        ) : letter ? (
          <span class="typ-key-main">{plain.toUpperCase()}</span>
        ) : (
          <>
            <span class="typ-key-shift">{labels?.[1]}</span>
            <span class="typ-key-main">{plain}</span>
          </>
        )}
      </div>
    );
  };
  return (
    <div class="typ-keyboard" aria-hidden="true">
      {ROWS.map((codes, row) => {
        const left = LEFT_KEYS[row];
        const right = RIGHT_KEYS[row];
        return (
          <div key={row} class="typ-krow">
            {left && key(left.code, left.label, left.grow)}
            {codes.map((code) => key(code, null, code === 'Backslash' ? 1.5 : 1))}
            {right && key(right.code, right.label, right.grow)}
          </div>
        );
      })}
      <div class="typ-krow">
        <div class="typ-key-gap" style={{ flexGrow: 4 }} />
        {key('Space', '', 7)}
        <div class="typ-key-gap" style={{ flexGrow: 4 }} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ typing area -- */

function TextView({ session }: { session: Session }) {
  const { text, typed, miss } = session;
  const box = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLSpanElement>(null);
  const [offset, setOffset] = useState(0);
  const words = useMemo(() => {
    const out: { start: number; end: number }[] = [];
    let start = 0;
    for (let i = 0; i <= text.length; i++) {
      if (i === text.length || text[i] === ' ') {
        // A word and the space after it go together, so a line breaks after the space.
        const end = Math.min(text.length, i + 1);
        out.push({ start, end });
        start = end;
        if (i === text.length) break;
      }
    }
    return out.filter((w) => w.end > w.start);
  }, [text]);

  useLayoutEffect(() => {
    const el = caret.current;
    if (!el) return;
    const line = el.offsetHeight || 34;
    const target = Math.max(0, el.offsetTop - line);
    if (Math.abs(target - offset) > 2) setOffset(target);
  });

  const at = typed.length;
  return (
    <div class="typ-view">
      <div class="typ-text" ref={box} style={{ transform: `translateY(${-offset}px)` }}>
        {words.map((word) => {
          if (word.start > at) return <span key={word.start}>{text.slice(word.start, word.end)}</span>;
          let clean = word.end <= at;
          if (clean) for (let i = word.start; i < word.end; i++) if (typed[i] !== text[i]) clean = false;
          if (clean)
            return (
              <span key={word.start} class="is-ok">
                {text.slice(word.start, word.end)}
              </span>
            );
          const chars = [];
          for (let i = word.start; i < word.end; i++) {
            const ch = text[i] as string;
            const cls = i < at ? (typed[i] === ch ? 'is-ok' : ch === ' ' ? 'is-bad is-space' : 'is-bad') : i === at ? `is-next${miss === at ? ' is-miss' : ''}` : '';
            chars.push(
              <span key={i} class={cls} ref={i === at ? caret : undefined}>
                {ch}
              </span>,
            );
          }
          return <span key={word.start}>{chars}</span>;
        })}
        {at >= text.length && <span ref={caret} />}
      </div>
    </div>
  );
}

function TypingArea({
  session,
  layout,
  keyboard,
  onKey,
  onBlur,
  status,
  autoFocus,
}: {
  session: Session;
  layout: LayoutId;
  keyboard: boolean;
  onKey: (key: string) => void;
  onBlur: () => void;
  status: ComponentChildren;
  autoFocus: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  const next = session.endedAt === null ? (session.text[session.typed.length] ?? null) : null;
  return (
    <div class="typ-area">
      <div
        class={`typ-board${focused ? ' is-focused' : ''}`}
        onMouseDown={(event) => {
          event.preventDefault();
          input.current?.focus({ preventScroll: true });
        }}
      >
        <input
          ref={input}
          class="typ-input"
          aria-label="Type the text shown"
          aria-describedby="typ-plain"
          autocomplete="off"
          autocapitalize="off"
          spellcheck={false}
          data-testid="typ-input"
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            onBlur();
          }}
          onKeyDown={(event) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.key === 'Backspace' || [...event.key].length === 1) {
              event.preventDefault();
              onKey(event.key);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              onKey('Escape');
            }
          }}
          onInput={(event) => {
            event.currentTarget.value = '';
          }}
        />
        <TextView session={session} />
        {!focused && session.endedAt === null && (
          <button type="button" class="typ-resume" onClick={() => input.current?.focus({ preventScroll: true })} data-testid="typ-focus">
            {session.startedAt === null ? 'Click here, then start typing' : 'Paused: click here to carry on'}
          </button>
        )}
      </div>
      <p id="typ-plain" class="visually-hidden">
        Text to type: {session.text}
      </p>
      <div class="typ-under">
        {status}
        {next !== null && (
          <p class="typ-hint" data-testid="typ-hint">
            {fingerHint(layout, next)}
          </p>
        )}
      </div>
      {keyboard && <Keyboard layout={layout} next={next} />}
    </div>
  );
}

function Live({ session, now, limit }: { session: Session; now: number; limit?: number }) {
  const s = score(session, now);
  const started = session.startedAt !== null;
  const time = limit ? Math.max(0, limit - s.seconds) : s.seconds;
  return (
    <dl class="typ-live" data-testid="typ-live">
      <div>
        <dt>Speed</dt>
        <dd>{started && (s.seconds >= 2 || session.typed.length >= 5) ? `${round(s.wpm)} wpm` : '–'}</dd>
      </div>
      <div>
        <dt>Accuracy</dt>
        <dd>{started ? `${round(s.accuracy)}%` : '–'}</dd>
      </div>
      <div>
        <dt>{limit ? 'Time left' : 'Time'}</dt>
        <dd>{`${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}`}</dd>
      </div>
      {!limit && (
        <div>
          <dt>Done</dt>
          <dd>{`${round((session.typed.length / Math.max(1, session.text.length)) * 100)}%`}</dd>
        </div>
      )}
    </dl>
  );
}

function ResultCard({ result, passed, onAgain, onNext, nextLabel }: { result: Score; passed?: boolean; onAgain: () => void; onNext?: () => void; nextLabel?: string }) {
  return (
    <section class="typ-result" aria-live="polite" data-testid="typ-result">
      <h2>{passed === undefined ? 'Finished' : passed ? 'Lesson passed' : 'Nearly there'}</h2>
      <dl class="typ-figures">
        <div>
          <dt>Speed</dt>
          <dd data-testid="typ-wpm">{round(result.wpm)} wpm</dd>
        </div>
        <div>
          <dt>Accuracy</dt>
          <dd>{result.accuracy.toFixed(1)}%</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>{result.seconds.toFixed(1)} s</dd>
        </div>
        <div>
          <dt>Mistakes</dt>
          <dd>{result.mistakes}</dd>
        </div>
      </dl>
      {passed === false && <p class="tone-muted">Aim for {PASS_ACCURACY}% accuracy to pass: slow down a little and keep your eyes on the screen.</p>}
      <div class="button-row">
        <button type="button" class={onNext ? 'button' : 'button button-primary'} onClick={onAgain} data-testid="typ-again">
          Try again
        </button>
        {onNext && (
          <button type="button" class="button button-primary" onClick={onNext} data-testid="typ-next">
            {nextLabel ?? 'Next'}
          </button>
        )}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- progress -- */

function SpeedChart({ results }: { results: readonly TypingResult[] }) {
  const recent = results.slice(-40);
  if (recent.length < 2) return <p class="tone-muted">Your speed over time appears here after a few results.</p>;
  const w = 640;
  const h = 200;
  const pad = { l: 40, r: 12, t: 12, b: 26 };
  const top = Math.max(20, Math.ceil(Math.max(...recent.map((r) => r.wpm)) / 10) * 10);
  const x = (i: number) => pad.l + (i / (recent.length - 1)) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / top) * (h - pad.t - pad.b);
  const ticks = [0, top / 2, top];
  const line = recent.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r.wpm).toFixed(1)}`).join(' ');
  return (
    <figure class="typ-chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Speed in words a minute for the last ${recent.length} results, from ${round(recent[0]?.wpm ?? 0)} to ${round(recent.at(-1)?.wpm ?? 0)}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} class="typ-grid" />
            <text x={pad.l - 6} y={y(t) + 4} text-anchor="end" class="typ-axis">
              {round(t)}
            </text>
          </g>
        ))}
        <text x={pad.l} y={h - 6} class="typ-axis">
          older
        </text>
        <text x={w - pad.r} y={h - 6} text-anchor="end" class="typ-axis">
          latest
        </text>
        <path d={line} class="typ-line" />
        {recent.map((r, i) => (
          <circle key={r.at} cx={x(i)} cy={y(r.wpm)} r={4} class="typ-dot">
            <title>{`${new Date(r.at).toLocaleString()}: ${round(r.wpm)} wpm, ${round(r.accuracy)}% (${r.label})`}</title>
          </circle>
        ))}
      </svg>
      <figcaption class="tone-muted">Words a minute, last {recent.length} results</figcaption>
    </figure>
  );
}

function ProgressView({ progress, layout, onClear }: { progress: Progress; layout: LayoutId; onClear: () => void }) {
  const results = progress.results;
  const last10 = results.slice(-10);
  const avg = (list: readonly TypingResult[], pick: (r: TypingResult) => number) => (list.length ? list.reduce((sum, r) => sum + pick(r), 0) / list.length : 0);
  const minutes = results.reduce((sum, r) => sum + r.seconds, 0) / 60;
  const passed = LESSONS.filter((_, i) => progress.lessons[lessonKey(layout, i)]?.passed).length;
  const stats = progress.keys[layout] ?? {};
  const scores = keyScores(stats);
  const weak = scores.filter((k) => k.score > 0.12).slice(0, 6);
  return (
    <div class="typ-progress" data-testid="typ-progress">
      <dl class="typ-figures">
        <div>
          <dt>Best speed</dt>
          <dd>{results.length ? `${round(Math.max(...results.map((r) => r.wpm)))} wpm` : '–'}</dd>
        </div>
        <div>
          <dt>Last 10, average</dt>
          <dd>{last10.length ? `${round(avg(last10, (r) => r.wpm))} wpm, ${round(avg(last10, (r) => r.accuracy))}%` : '–'}</dd>
        </div>
        <div>
          <dt>Time practised</dt>
          <dd>{minutes >= 60 ? `${(minutes / 60).toFixed(1)} h` : `${round(minutes)} min`}</dd>
        </div>
        <div>
          <dt>Lessons passed ({LAYOUTS.find((l) => l.id === layout)?.name})</dt>
          <dd>
            {passed} of {LESSONS.length}
          </dd>
        </div>
      </dl>
      <SpeedChart results={results} />
      <section>
        <h2 class="typ-h">Keys to work on</h2>
        {weak.length ? (
          <p>
            {weak.map((k, i) => (
              <span key={k.key} class="typ-weak">
                {i > 0 && ' · '}
                <strong>{k.key.toUpperCase()}</strong> {round(k.accuracy)}%{k.ms ? `, ${round(k.ms)} ms` : ''}
              </span>
            ))}
          </p>
        ) : (
          <p class="tone-muted">
            {scores.length
              ? 'None stand out: every key you have typed is accurate and quick. Keys you miss appear here, darker on the keyboard the more often they are missed.'
              : 'Type a few lessons or tests and the keys you miss or reach slowly appear here, darker on the keyboard the more often they are missed.'}
          </p>
        )}
        <Keyboard layout={layout} heat={stats} />
      </section>
      <section>
        <h2 class="typ-h">Recent results</h2>
        {results.length ? (
          <div class="typ-table-wrap">
            <table class="data-table typ-table">
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">What</th>
                  <th scope="col">Speed</th>
                  <th scope="col">Accuracy</th>
                  <th scope="col">Time</th>
                </tr>
              </thead>
              <tbody>
                {results
                  .slice(-15)
                  .reverse()
                  .map((r) => (
                    <tr key={r.at}>
                      <td>{new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</td>
                      <td>{r.label}</td>
                      <td>{round(r.wpm)} wpm</td>
                      <td>{r.accuracy.toFixed(1)}%</td>
                      <td>{round(r.seconds)} s</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p class="tone-muted">Nothing yet: finish a lesson, a practice round or a test.</p>
        )}
        <div class="button-row">
          <button
            type="button"
            class="button button-small"
            disabled={!results.length}
            onClick={() => attempt(async () => void (await saveFile('typing-results.csv', resultsCsv(results), 'text/csv')))}
          >
            Save as CSV
          </button>
          <Sure sure="Clear every result and key statistic?" onConfirm={onClear} disabled={!results.length && !Object.keys(progress.keys).length}>
            Clear history
          </Sure>
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------- tool -- */

function TypingTutor({ toolId }: { toolId: string }) {
  const [prefs, setPrefs] = usePersistentState<Prefs>(toolId, readPrefs, writePrefs);
  const [progress, setProgress] = useDocument<Progress>('typing-tutor', () => EMPTY, validProgress);
  const [round_, setRound] = useState(0);
  const [session, setSession] = useState<Session>(() => newSession(''));
  const [result, setResult] = useState<{ score: Score; passed?: boolean } | null>(null);
  const [now, setNow] = useState(Date.now());
  const latest = useRef(session);
  latest.current = session;
  const patch = (next: Partial<Prefs>) => setPrefs((p) => ({ ...p, ...next }));
  const { view, layout, lesson } = prefs;
  const limit = view === 'test' && prefs.testKind !== 'custom' ? prefs.seconds : undefined;

  // A fresh text whenever what is being practised changes, or on "Try again" and "New text".
  useEffect(() => {
    if (view === 'progress') return;
    let text: string;
    if (view === 'lessons') text = lessonText(layout, lesson);
    else if (view === 'practice') text = practiceText(progress.keys[layout] ?? {});
    else if (prefs.testKind === 'custom') text = cleanText(prefs.custom);
    else text = testText(prefs.testKind);
    setSession(newSession(text));
    setResult(null);
  }, [view, layout, lesson, prefs.testKind, prefs.seconds, view === 'test' && prefs.testKind === 'custom' ? prefs.custom : '', round_]);

  const running = session.startedAt !== null && session.endedAt === null && session.pausedAt === null;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [running]);

  const complete = (done: Session) => {
    const at = Date.now();
    const s = score(done, at);
    if (s.typed === 0) return;
    const label =
      view === 'lessons'
        ? `Lesson ${lesson + 1}: ${lessonTitle(layout, LESSONS[lesson] as (typeof LESSONS)[number])}`
        : view === 'practice'
          ? 'Practice'
          : `Test: ${prefs.testKind === 'custom' ? 'your text' : `${prefs.seconds} s of ${prefs.testKind}`}`;
    const record: TypingResult = {
      at,
      mode: view === 'lessons' ? 'lesson' : view === 'practice' ? 'practice' : 'test',
      layout,
      label,
      ...(view === 'lessons' ? { lesson: LESSONS[lesson]?.id } : {}),
      seconds: Number(s.seconds.toFixed(1)),
      wpm: Number(s.wpm.toFixed(1)),
      accuracy: Number(s.accuracy.toFixed(1)),
      errors: s.errors,
    };
    const passed = view === 'lessons' ? s.accuracy >= PASS_ACCURACY && s.typed >= done.text.length : undefined;
    setProgress((p) => {
      const key = lessonKey(layout, lesson);
      const best = p.lessons[key];
      const lessons =
        view === 'lessons'
          ? { ...p.lessons, [key]: { wpm: Math.max(best?.wpm ?? 0, record.wpm), accuracy: Math.max(best?.accuracy ?? 0, record.accuracy), passed: (best?.passed ?? false) || passed === true } }
          : p.lessons;
      return { results: [...p.results, record].slice(-MAX_RESULTS), keys: { ...p.keys, [layout]: mergeStats(p.keys[layout] ?? {}, done.keys) }, lessons };
    });
    setResult({ score: s, ...(passed !== undefined ? { passed } : {}) });
  };

  // A timed test ends when its time is up.
  useEffect(() => {
    if (!limit || session.endedAt !== null || session.startedAt === null) return;
    if (elapsed(session, now) >= limit * 1000) {
      const done = finish(session, session.startedAt + session.pausedMs + limit * 1000);
      setSession(done);
      complete(done);
    }
  }, [now, limit, session]);

  const onKey = (key: string) => {
    if (key === 'Escape') {
      setRound((n) => n + 1);
      return;
    }
    const current = latest.current;
    if (current.endedAt !== null) return;
    const t = Date.now();
    let next = press(current, key, t, { stopOnError: prefs.stopOnError });
    if (view === 'test' && prefs.testKind !== 'custom' && next.text.length - next.typed.length < 80) next = extend(next, testText(prefs.testKind, Math.random, 60));
    latest.current = next;
    setSession(next);
    setNow(t);
    if (next.endedAt !== null && current.endedAt === null) complete(next);
  };

  const lessonsDone = (index: number) => progress.lessons[lessonKey(layout, index)];
  const groups = useMemo(() => [...new Set(LESSONS.map((l) => l.group))], []);
  const weak = weakest(progress.keys[layout] ?? {});

  const area = (
    <TypingArea
      session={session}
      layout={layout}
      keyboard={prefs.keyboard}
      onKey={onKey}
      onBlur={() => setSession((s) => pause(s, Date.now()))}
      autoFocus={round_ + LESSONS.length * VIEWS.indexOf(view) + lesson}
      status={<Live session={session} now={now} limit={limit} />}
    />
  );

  return (
    <div class="tool typ-tool" data-testid="tool" data-state="done">
      <div class="typ-bar">
        <Segmented
          label="Mode"
          value={view}
          onChange={(v) => patch({ view: v })}
          choices={[
            { value: 'lessons', label: 'Lessons' },
            { value: 'practice', label: 'Practice' },
            { value: 'test', label: 'Speed test' },
            { value: 'progress', label: 'Progress' },
          ]}
        />
        <label class="typ-field">
          <span>Keyboard layout</span>
          <select class="select select-small" value={layout} onChange={(e) => patch({ layout: e.currentTarget.value as LayoutId })} data-testid="typ-layout">
            {LAYOUTS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        {view !== 'progress' && (
          <>
            <Segmented
              label="After a wrong key"
              value={prefs.stopOnError ? 'stop' : 'go'}
              onChange={(v) => patch({ stopOnError: v === 'stop' })}
              choices={[
                { value: 'stop', label: 'Wait for the right key' },
                { value: 'go', label: 'Keep going' },
              ]}
            />
            <label class="typ-check">
              <input type="checkbox" checked={prefs.keyboard} onChange={(e) => patch({ keyboard: e.currentTarget.checked })} />
              Show the keyboard
            </label>
          </>
        )}
      </div>

      {view === 'lessons' && (
        <div class="typ-lessons-layout">
          <nav class="typ-lessons" aria-label="Lessons">
            {groups.map((group) => (
              <section key={group}>
                <h2 class="typ-h">{group}</h2>
                <ol>
                  {LESSONS.map((l, i) =>
                    l.group !== group ? null : (
                      <li key={l.id}>
                        <button type="button" class={i === lesson ? 'is-active' : ''} aria-current={i === lesson ? 'step' : undefined} onClick={() => patch({ lesson: i })}>
                          <span class="typ-num">{i + 1}</span>
                          <span class="typ-title">{lessonTitle(layout, l)}</span>
                          {lessonsDone(i)?.passed && <span class="typ-badge">{round(lessonsDone(i)?.wpm ?? 0)} wpm</span>}
                        </button>
                      </li>
                    ),
                  )}
                </ol>
              </section>
            ))}
          </nav>
          <div class="typ-main">
            <h2 class="typ-lesson-title" data-testid="typ-lesson-title">
              Lesson {lesson + 1}: {lessonTitle(layout, LESSONS[lesson] as (typeof LESSONS)[number])}
            </h2>
            {result ? (
              <ResultCard
                result={result.score}
                passed={result.passed}
                onAgain={() => setRound((n) => n + 1)}
                onNext={lesson + 1 < LESSONS.length ? () => patch({ lesson: lesson + 1 }) : undefined}
                nextLabel="Next lesson"
              />
            ) : (
              area
            )}
          </div>
        </div>
      )}

      {view === 'practice' && (
        <div class="typ-main">
          <p class="tone-muted">
            {weak.length ? (
              <>
                Most words below use the keys you miss or reach slowly: <strong>{weak.map((k) => k.toUpperCase()).join(', ')}</strong>.
              </>
            ) : (
              'Everyday words. After a few lessons or tests, practice leans on the keys you miss most.'
            )}
          </p>
          {result ? <ResultCard result={result.score} onAgain={() => setRound((n) => n + 1)} /> : area}
          {!result && (
            <div class="button-row">
              <button type="button" class="button button-small" onClick={() => setRound((n) => n + 1)}>
                New text
              </button>
            </div>
          )}
        </div>
      )}

      {view === 'test' && (
        <div class="typ-main">
          <div class="typ-bar typ-bar-quiet">
            <Segmented
              label="Text"
              value={prefs.testKind}
              onChange={(v) => patch({ testKind: v })}
              choices={[
                { value: 'words', label: 'Everyday words' },
                { value: 'sentences', label: 'Sentences' },
                { value: 'numbers', label: 'Numbers and punctuation' },
                { value: 'custom', label: 'My text' },
              ]}
            />
            {prefs.testKind !== 'custom' && (
              <Segmented
                label="Length"
                value={String(prefs.seconds)}
                onChange={(v) => patch({ seconds: Number(v) })}
                choices={SECONDS.map((s) => ({ value: String(s), label: s < 60 ? `${s} s` : `${s / 60} min` }))}
              />
            )}
          </div>
          {prefs.testKind === 'custom' && (
            <label class="typ-custom">
              <span class="control-label">Your text (curly quotes, dashes and accents become plain ones)</span>
              <textarea class="input" rows={4} value={prefs.custom} placeholder="Paste a paragraph to type" onChange={(e) => patch({ custom: e.currentTarget.value })} data-testid="typ-custom" />
            </label>
          )}
          {session.text === '' ? <p class="tone-muted">Paste some text above to type it.</p> : result ? <ResultCard result={result.score} onAgain={() => setRound((n) => n + 1)} /> : area}
          <p class="tone-muted typ-note">The clock starts with your first key and stops while the typing area does not have the focus. Esc starts again.</p>
        </div>
      )}

      {view === 'progress' && (
        <ProgressView
          progress={progress}
          layout={layout}
          onClear={() => {
            setProgress(EMPTY);
            notify('Typing history cleared.');
          }}
        />
      )}
    </div>
  );
}

export default defineCustomTool(TypingTutor);
