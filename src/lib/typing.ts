/**
 * Touch typing: keyboard layouts, which finger presses which key, a course of lessons from the home
 * row outwards, practice text that leans on the keys you miss, and the scoring of a typing session.
 *
 * Lessons are defined by physical keys (KeyboardEvent.code), so one course serves QWERTY, Dvorak and
 * Colemak: the first lesson is always the two index-finger home keys, whatever letters they carry.
 */
import { COMMON_WORDS, HOME_ROW_WORDS, NAMES, SENTENCES } from './typing-words';

export type LayoutId = 'qwerty' | 'dvorak' | 'colemak';

export const LAYOUTS: readonly { readonly id: LayoutId; readonly name: string }[] = [
  { id: 'qwerty', name: 'QWERTY' },
  { id: 'dvorak', name: 'Dvorak' },
  { id: 'colemak', name: 'Colemak' },
];

export const isLayout = (value: unknown): value is LayoutId => value === 'qwerty' || value === 'dvorak' || value === 'colemak';

/** Left or right hand: little, ring, middle and index finger; and the thumbs. */
export type Finger = 'lp' | 'lr' | 'lm' | 'li' | 'ri' | 'rm' | 'rr' | 'rp' | 'th';

export const FINGER_NAMES: Readonly<Record<Finger, string>> = {
  lp: 'left little finger',
  lr: 'left ring finger',
  lm: 'left middle finger',
  li: 'left index finger',
  ri: 'right index finger',
  rm: 'right middle finger',
  rr: 'right ring finger',
  rp: 'right little finger',
  th: 'thumb',
};

/** The keys of each row, left to right, by position on a US keyboard. */
export const ROWS: readonly (readonly string[])[] = [
  ['Backquote', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal'],
  ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight', 'Backslash'],
  ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'],
  ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
];

/** What each row types, without and with Shift. */
const CHARS: Readonly<Record<LayoutId, readonly (readonly [string, string])[]>> = {
  qwerty: [
    ['`1234567890-=', '~!@#$%^&*()_+'],
    ['qwertyuiop[]\\', 'QWERTYUIOP{}|'],
    ["asdfghjkl;'", 'ASDFGHJKL:"'],
    ['zxcvbnm,./', 'ZXCVBNM<>?'],
  ],
  dvorak: [
    ['`1234567890[]', '~!@#$%^&*(){}'],
    ["',.pyfgcrl/=\\", '"<>PYFGCRL?+|'],
    ['aoeuidhtns-', 'AOEUIDHTNS_'],
    [';qjkxbmwvz', ':QJKXBMWVZ'],
  ],
  colemak: [
    ['`1234567890-=', '~!@#$%^&*()_+'],
    ['qwfpgjluy;[]\\', 'QWFPGJLUY:{}|'],
    ["arstdhneio'", 'ARSTDHNEIO"'],
    ['zxcvbkm,./', 'ZXCVBKM<>?'],
  ],
};

const FINGERS: Readonly<Record<string, Finger>> = {
  Backquote: 'lp',
  Digit1: 'lp',
  KeyQ: 'lp',
  KeyA: 'lp',
  KeyZ: 'lp',
  Digit2: 'lr',
  KeyW: 'lr',
  KeyS: 'lr',
  KeyX: 'lr',
  Digit3: 'lm',
  KeyE: 'lm',
  KeyD: 'lm',
  KeyC: 'lm',
  Digit4: 'li',
  Digit5: 'li',
  KeyR: 'li',
  KeyT: 'li',
  KeyF: 'li',
  KeyG: 'li',
  KeyV: 'li',
  KeyB: 'li',
  Digit6: 'ri',
  Digit7: 'ri',
  KeyY: 'ri',
  KeyU: 'ri',
  KeyH: 'ri',
  KeyJ: 'ri',
  KeyN: 'ri',
  KeyM: 'ri',
  Digit8: 'rm',
  KeyI: 'rm',
  KeyK: 'rm',
  Comma: 'rm',
  Digit9: 'rr',
  KeyO: 'rr',
  KeyL: 'rr',
  Period: 'rr',
  Space: 'th',
};

export const fingerOf = (code: string): Finger => FINGERS[code] ?? (code.startsWith('Shift') ? (code === 'ShiftLeft' ? 'lp' : 'rp') : 'rp');

/** Where a character is typed: the key, whether Shift is held, and the finger. */
export interface KeySpot {
  readonly code: string;
  readonly shift: boolean;
  readonly finger: Finger;
}

const maps = new Map<LayoutId, Map<string, KeySpot>>();

export function keyMap(layout: LayoutId): ReadonlyMap<string, KeySpot> {
  const cached = maps.get(layout);
  if (cached) return cached;
  const map = new Map<string, KeySpot>([[' ', { code: 'Space', shift: false, finger: 'th' }]]);
  CHARS[layout].forEach(([plain, shifted], row) => {
    (ROWS[row] ?? []).forEach((code, i) => {
      const finger = fingerOf(code);
      if (plain[i]) map.set(plain[i] as string, { code, shift: false, finger });
      if (shifted[i]) map.set(shifted[i] as string, { code, shift: true, finger });
    });
  });
  maps.set(layout, map);
  return map;
}

export const spotOf = (layout: LayoutId, ch: string): KeySpot | null => keyMap(layout).get(ch) ?? null;

/** What a key types without and with Shift on a layout. */
export function labelsOf(layout: LayoutId, code: string): readonly [string, string] | null {
  const row = ROWS.findIndex((codes) => codes.includes(code));
  if (row < 0) return null;
  const i = (ROWS[row] as readonly string[]).indexOf(code);
  const [plain, shifted] = CHARS[layout][row] as readonly [string, string];
  return [plain[i] ?? '', shifted[i] ?? ''];
}

/** The Shift key that goes with a key: the one under the other hand. */
export const shiftFor = (finger: Finger): 'ShiftLeft' | 'ShiftRight' => (finger.startsWith('l') ? 'ShiftRight' : 'ShiftLeft');

const keyName = (ch: string): string => (ch === ' ' ? 'Space' : /[a-z]/.test(ch) ? ch.toUpperCase() : ch);

/** "J: right index finger", "Shift + A: right little finger on Shift, left little finger on A". */
export function fingerHint(layout: LayoutId, ch: string): string {
  const spot = spotOf(layout, ch);
  if (!spot) return `${keyName(ch)} is not on the ${LAYOUTS.find((l) => l.id === layout)?.name ?? layout} keyboard`;
  if (spot.code === 'Space') return 'Space: either thumb';
  if (!spot.shift) return `${keyName(ch)}: ${FINGER_NAMES[spot.finger]}`;
  const shift = shiftFor(spot.finger);
  const plain = labelsOf(layout, spot.code)?.[0] ?? '';
  return `Shift + ${keyName(plain)} for ${ch}: ${shift === 'ShiftLeft' ? 'left' : 'right'} little finger on Shift, ${FINGER_NAMES[spot.finger]} on ${keyName(plain)}`;
}

/* ---------------------------------------------------------------- lessons -- */

export type LessonKind = 'keys' | 'review' | 'capitals' | 'numbers' | 'symbols' | 'sentences';

export interface Lesson {
  readonly id: string;
  readonly group: string;
  readonly kind: LessonKind;
  /** New keys, by position (letter lessons and numbers). */
  readonly codes?: readonly string[];
  /** New characters (symbol lessons). */
  readonly symbols?: string;
  readonly title?: string;
}

const MORE = 'Shift, numbers and symbols';

export const LESSONS: readonly Lesson[] = [
  { id: 'home-1', group: 'Home row', kind: 'keys', codes: ['KeyF', 'KeyJ'] },
  { id: 'home-2', group: 'Home row', kind: 'keys', codes: ['KeyD', 'KeyK'] },
  { id: 'home-3', group: 'Home row', kind: 'keys', codes: ['KeyS', 'KeyL'] },
  { id: 'home-4', group: 'Home row', kind: 'keys', codes: ['KeyA', 'Semicolon'] },
  { id: 'home-5', group: 'Home row', kind: 'keys', codes: ['KeyG', 'KeyH'] },
  { id: 'home-review', group: 'Home row', kind: 'review', title: 'Home row review' },
  { id: 'top-1', group: 'Top row', kind: 'keys', codes: ['KeyE', 'KeyI'] },
  { id: 'top-2', group: 'Top row', kind: 'keys', codes: ['KeyR', 'KeyU'] },
  { id: 'top-3', group: 'Top row', kind: 'keys', codes: ['KeyT', 'KeyY'] },
  { id: 'top-4', group: 'Top row', kind: 'keys', codes: ['KeyW', 'KeyO'] },
  { id: 'top-5', group: 'Top row', kind: 'keys', codes: ['KeyQ', 'KeyP'] },
  { id: 'top-review', group: 'Top row', kind: 'review', title: 'Top row review' },
  { id: 'bottom-1', group: 'Bottom row', kind: 'keys', codes: ['KeyC', 'Comma'] },
  { id: 'bottom-2', group: 'Bottom row', kind: 'keys', codes: ['KeyV', 'KeyM'] },
  { id: 'bottom-3', group: 'Bottom row', kind: 'keys', codes: ['KeyB', 'KeyN'] },
  { id: 'bottom-4', group: 'Bottom row', kind: 'keys', codes: ['KeyX', 'Period'] },
  { id: 'bottom-5', group: 'Bottom row', kind: 'keys', codes: ['KeyZ', 'Slash'] },
  { id: 'all-letters', group: 'Bottom row', kind: 'review', title: 'Every letter' },
  { id: 'capitals', group: MORE, kind: 'capitals', title: 'Capital letters' },
  { id: 'numbers-1', group: MORE, kind: 'numbers', codes: ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'], title: 'Numbers 1 to 5' },
  { id: 'numbers-2', group: MORE, kind: 'numbers', codes: ['Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'], title: 'Numbers 6 to 0' },
  { id: 'punctuation', group: MORE, kind: 'symbols', symbols: '\'"-?!:', title: 'Punctuation' },
  { id: 'brackets', group: MORE, kind: 'symbols', symbols: '()[]{}<>/\\', title: 'Brackets and slashes' },
  { id: 'symbols', group: MORE, kind: 'symbols', symbols: '@#$%^&*_+=|`~', title: 'Symbols' },
  { id: 'sentences', group: 'Sentences', kind: 'sentences', title: 'Sentences' },
];

/** A lesson passes with at least this accuracy, in percent. */
export const PASS_ACCURACY = 92;

/** The characters a lesson introduces on a layout. */
export function newChars(layout: LayoutId, lesson: Lesson): string[] {
  if (lesson.symbols) return [...lesson.symbols];
  return (lesson.codes ?? []).map((code) => labelsOf(layout, code)?.[0] ?? '').filter(Boolean);
}

export function lessonTitle(layout: LayoutId, lesson: Lesson): string {
  if (lesson.title) return lesson.title;
  const keys = newChars(layout, lesson).map(keyName);
  return keys.length <= 2 ? keys.join(' and ') : `${keys.slice(0, -1).join(', ')} and ${keys.at(-1)}`;
}

/** Every character learned up to and including lesson `index`. */
export function learned(layout: LayoutId, index: number): Set<string> {
  const set = new Set<string>();
  LESSONS.slice(0, index + 1).forEach((lesson) => {
    for (const ch of newChars(layout, lesson)) set.add(ch);
  });
  return set;
}

const isLetter = (ch: string): boolean => /^[a-z]$/i.test(ch);
type Random = () => number;
const pick = <T>(items: readonly T[], random: Random): T => items[Math.floor(random() * items.length)] as T;

const wordCache = new Map<string, readonly string[]>();
const ALL_WORDS = [...new Set([...HOME_ROW_WORDS, ...COMMON_WORDS])];

/** Real words made only of the letters given. */
export function wordsWith(letters: Iterable<string>): readonly string[] {
  const set = new Set(letters);
  const key = [...set].sort().join('');
  let words = wordCache.get(key);
  if (!words) {
    words = ALL_WORDS.filter((word) => [...word].every((ch) => set.has(ch)));
    wordCache.set(key, words);
  }
  return words;
}

function drill(letters: readonly string[], fresh: readonly string[], random: Random): string {
  const length = 2 + Math.floor(random() * 3);
  let word = '';
  for (let i = 0; i < length; i++) word += fresh.length > 0 && random() < 0.55 ? pick(fresh, random) : pick(letters, random);
  if (fresh.length > 0 && ![...word].some((ch) => fresh.includes(ch))) word = pick(fresh, random) + word.slice(1);
  return word;
}

/** Adds a punctuation key the lesson has taught to a word, the way it is used in writing. */
function punctuate(token: string, marks: readonly string[], fresh: readonly string[], letters: ReadonlySet<string>, random: Random, next: () => string): string {
  if (marks.length === 0) return token;
  const freshMarks = marks.filter((mark) => fresh.includes(mark));
  if (random() >= (freshMarks.length > 0 ? 0.45 : 0.18)) return token;
  const mark = freshMarks.length > 0 && random() < 0.75 ? pick(freshMarks, random) : pick(marks, random);
  if (mark === '/') return `${token}/${next()}`;
  if (mark === "'") return letters.has('s') ? `${token}'s` : `'${token}'`;
  if (mark === '-') return `${token}-${next()}`;
  return token + mark;
}

const capitalise = (word: string): string => (word ? (word[0] as string).toUpperCase() + word.slice(1) : word);

/** Text for a letter or review lesson: real words where the letters allow, drills where they do not. */
function keysText(layout: LayoutId, index: number, random: Random, target: number): string {
  const lesson = LESSONS[index] as Lesson;
  const allowed = learned(layout, index);
  const letters = [...allowed].filter(isLetter);
  const letterSet = new Set(letters);
  const marks = [...allowed].filter((ch) => !isLetter(ch));
  const fresh = lesson.kind === 'keys' ? newChars(layout, lesson) : [];
  const freshLetters = fresh.filter(isLetter);
  const words = wordsWith(letters);
  const freshWords = freshLetters.length > 0 ? words.filter((word) => [...word].some((ch) => freshLetters.includes(ch))) : [];
  const real = words.length >= 8;
  const word = () => {
    if (real && random() < (lesson.kind === 'review' ? 0.95 : 0.7)) return freshWords.length > 0 && random() < 0.65 ? pick(freshWords, random) : pick(words, random);
    return drill(letters, freshLetters.length > 0 ? freshLetters : letters, random);
  };
  const tokens: string[] = [];
  let length = 0;
  while (length < target) {
    const token = punctuate(word(), marks, fresh, letterSet, random, word);
    tokens.push(token);
    length += token.length + 1;
  }
  return tokens.join(' ');
}

const digitsOf = (layout: LayoutId, index: number) => [...learned(layout, index)].filter((ch) => /\d/.test(ch));

function number(digits: readonly string[], random: Random): string {
  const length = 1 + Math.floor(random() * 4);
  let out = '';
  for (let i = 0; i < length; i++) out += pick(digits, random);
  return out;
}

const shortWords = COMMON_WORDS.filter((word) => word.length <= 6).slice(0, 400);

/** Words around templates that use each symbol the way it is written. */
const TEMPLATES: readonly string[] = [
  "W's",
  "'W'",
  '"W"',
  '"W W"',
  'W-W',
  'N-N',
  'W?',
  'W!',
  'W:',
  'N:N',
  '(W)',
  '(N)',
  '[W]',
  '[N]',
  '{W}',
  '{ W: N }',
  '<W>',
  'N < N',
  'N > N',
  'W/W',
  'W\\W',
  '@W',
  'W@W.com',
  '#W',
  '#N',
  '$N',
  'N%',
  'N^N',
  'W & W',
  'N * N',
  '*W*',
  'W_W',
  'N + N',
  'W = N',
  'W | W',
  '`W`',
  '~W',
  '~/W',
];

const symbolsIn = (template: string): string[] => [...new Set([...template].filter((ch) => !/[A-Za-z0-9 ]/.test(ch)))];

function symbolsText(layout: LayoutId, index: number, random: Random, target: number): string {
  const lesson = LESSONS[index] as Lesson;
  const allowed = learned(layout, index);
  const fresh = newChars(layout, lesson);
  const usable = TEMPLATES.filter((template) => symbolsIn(template).every((ch) => allowed.has(ch)));
  const freshOnes = usable.filter((template) => symbolsIn(template).some((ch) => fresh.includes(ch)));
  const digits = digitsOf(layout, index);
  const fill = (template: string) => template.replace(/W|N/g, (slot) => (slot === 'W' ? pick(shortWords, random) : digits.length ? number(digits, random) : String(1 + Math.floor(random() * 99))));
  const tokens: string[] = [];
  let length = 0;
  while (length < target) {
    const token = random() < 0.6 && usable.length > 0 ? fill(freshOnes.length > 0 && random() < 0.75 ? pick(freshOnes, random) : pick(usable, random)) : pick(shortWords, random);
    tokens.push(token);
    length += token.length + 1;
  }
  return tokens.join(' ');
}

function sentencesText(random: Random, target: number): string {
  const out: string[] = [];
  let length = 0;
  let last = '';
  while (length < target) {
    let sentence = pick(SENTENCES, random);
    if (sentence === last) sentence = pick(SENTENCES, random);
    last = sentence;
    out.push(sentence);
    length += sentence.length + 1;
  }
  return out.join(' ');
}

/** The text for lesson `index` (a new one each time, unless `random` is seeded). */
export function lessonText(layout: LayoutId, index: number, random: Random = Math.random, target = 170): string {
  const lesson = LESSONS[index];
  if (!lesson) return '';
  if (lesson.kind === 'keys' || lesson.kind === 'review') return keysText(layout, index, random, target);
  if (lesson.kind === 'symbols') return symbolsText(layout, index, random, target);
  if (lesson.kind === 'sentences') return sentencesText(random, target);
  const tokens: string[] = [];
  let length = 0;
  const digits = digitsOf(layout, index);
  while (length < target) {
    let token: string;
    if (lesson.kind === 'numbers' && random() < 0.5) token = number(digits, random);
    else if (random() < 0.3) token = pick(NAMES, random);
    else token = random() < (lesson.kind === 'capitals' ? 0.35 : 0.1) ? capitalise(pick(shortWords, random)) : pick(shortWords, random);
    tokens.push(token);
    length += token.length + 1;
  }
  return tokens.join(' ');
}

/* --------------------------------------------------------------- practice -- */

export interface KeyStat {
  readonly hits: number;
  readonly misses: number;
  /** Time spent reaching this key after the previous one, over `timed` presses. */
  readonly ms: number;
  readonly timed: number;
}

export type KeyStats = Readonly<Record<string, KeyStat>>;

const MIN_SAMPLES = 6;

/** How sure the hands are of a letter: accuracy and speed, for letters with enough presses. */
export function keyScores(stats: KeyStats): { readonly key: string; readonly accuracy: number; readonly ms: number; readonly score: number }[] {
  let ms = 0;
  let timed = 0;
  for (const stat of Object.values(stats)) {
    ms += stat.ms;
    timed += stat.timed;
  }
  const mean = timed > 0 ? ms / timed : 0;
  return Object.entries(stats)
    .filter(([key, stat]) => isLetter(key) && key === key.toLowerCase() && stat.hits + stat.misses >= MIN_SAMPLES)
    .map(([key, stat]) => {
      const presses = stat.hits + stat.misses;
      const accuracy = (stat.hits / presses) * 100;
      const average = stat.timed > 0 ? stat.ms / stat.timed : mean;
      const slow = mean > 0 ? Math.max(0, average / mean - 1) : 0;
      return { key, accuracy, ms: average, score: (stat.misses / presses) * 6 + slow };
    })
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
}

/** The letters that most need practice (none until there is enough to go on). */
export const weakest = (stats: KeyStats, count = 4): string[] =>
  keyScores(stats)
    .filter((entry) => entry.score > 0.12)
    .slice(0, count)
    .map((entry) => entry.key);

/** Everyday words, most of them with the letters that need practice. */
export function practiceText(stats: KeyStats, random: Random = Math.random, count = 32): string {
  const weak = weakest(stats);
  const pool = weak.length > 0 ? COMMON_WORDS.filter((word) => weak.some((ch) => word.includes(ch))) : [];
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(pool.length > 0 && random() < 0.75 ? pick(pool, random) : pick(shortWords, random));
  return out.join(' ');
}

/* ------------------------------------------------------------------- tests -- */

export type TestKind = 'words' | 'sentences' | 'numbers' | 'custom';

const common = COMMON_WORDS.slice(0, 400);

/** Text for a timed test: everyday words, sentences, or words with numbers and punctuation. */
export function testText(kind: Exclude<TestKind, 'custom'>, random: Random = Math.random, words = 160): string {
  if (kind === 'sentences') return sentencesText(random, words * 6);
  const out: string[] = [];
  if (kind === 'words') {
    for (let i = 0; i < words; i++) out.push(pick(common, random));
    return out.join(' ');
  }
  while (out.length < words) {
    const length = 5 + Math.floor(random() * 8);
    const sentence: string[] = [];
    for (let i = 0; i < length; i++) {
      const roll = random();
      let token = roll < 0.2 ? String(Math.floor(random() * (random() < 0.5 ? 100 : 10_000))) : roll < 0.26 ? `${Math.floor(random() * 100)}%` : pick(common, random);
      if (i === 0) token = capitalise(token);
      else if (random() < 0.12) token += ',';
      else if (random() < 0.04) token = `(${token})`;
      sentence.push(token);
    }
    sentence[sentence.length - 1] += pick(['.', '.', '.', '?', '!', ';'], random);
    out.push(...sentence);
  }
  return out.join(' ');
}

/** Pasted text made typeable: plain quotes and dashes, single spaces, no accents or symbols the keyboards lack. */
export function cleanText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/* ----------------------------------------------------------------- session -- */

export interface Session {
  readonly text: string;
  /** What was typed at each position so far (equal to the text's start when mistakes must be fixed). */
  readonly typed: string;
  /** Character keys pressed, and how many of them were wrong. */
  readonly keystrokes: number;
  readonly mistakes: number;
  readonly startedAt: number | null;
  readonly lastAt: number | null;
  readonly endedAt: number | null;
  readonly pausedAt: number | null;
  readonly pausedMs: number;
  readonly keys: KeyStats;
  /** Where a wrong key was just pressed while waiting for the right one, or -1. */
  readonly miss: number;
}

export interface Rules {
  /** Wait for the right key after a mistake (true), or take the wrong one and go on. */
  readonly stopOnError: boolean;
}

export const newSession = (text: string): Session => ({ text, typed: '', keystrokes: 0, mistakes: 0, startedAt: null, lastAt: null, endedAt: null, pausedAt: null, pausedMs: 0, keys: {}, miss: -1 });

const EMPTY_STAT: KeyStat = { hits: 0, misses: 0, ms: 0, timed: 0 };

/** One key press: a character, or Backspace (which only undoes when wrong keys are taken). */
export function press(session: Session, key: string, now: number, rules: Rules): Session {
  if (session.endedAt !== null) return session;
  if (key === 'Backspace') {
    if (rules.stopOnError || session.typed.length === 0) return session;
    return { ...session, typed: session.typed.slice(0, -1), lastAt: now, miss: -1 };
  }
  if ([...key].length !== 1) return session;
  const position = session.typed.length;
  const expected = session.text[position];
  if (expected === undefined) return session;
  const right = key === expected;
  const stat = session.keys[expected] ?? EMPTY_STAT;
  const gap = session.lastAt === null || session.pausedAt !== null ? null : now - session.lastAt;
  const timed = right && gap !== null && gap < 2000;
  const nextStat: KeyStat = right
    ? { hits: stat.hits + 1, misses: stat.misses, ms: stat.ms + (timed ? (gap as number) : 0), timed: stat.timed + (timed ? 1 : 0) }
    : { ...stat, misses: stat.misses + 1 };
  const advance = right || !rules.stopOnError;
  const typed = advance ? session.typed + key : session.typed;
  return {
    ...session,
    typed,
    keystrokes: session.keystrokes + 1,
    mistakes: session.mistakes + (right ? 0 : 1),
    startedAt: session.startedAt ?? now,
    lastAt: now,
    endedAt: typed.length >= session.text.length ? now : null,
    pausedAt: null,
    pausedMs: session.pausedAt === null ? session.pausedMs : session.pausedMs + (now - session.pausedAt),
    keys: { ...session.keys, [expected]: nextStat },
    miss: advance ? -1 : position,
  };
}

/** Stops the clock while the typing area does not have the focus. */
export const pause = (session: Session, now: number): Session => (session.startedAt === null || session.endedAt !== null || session.pausedAt !== null ? session : { ...session, pausedAt: now });

/** Ends a session early (a timed test running out). */
export const finish = (session: Session, now: number): Session => (session.endedAt !== null ? session : { ...session, endedAt: session.pausedAt ?? now });

/** More text for a timed test that is running out of words. */
export const extend = (session: Session, more: string): Session => ({ ...session, text: `${session.text} ${more}` });

export function elapsed(session: Session, now: number): number {
  if (session.startedAt === null) return 0;
  const end = session.endedAt ?? session.pausedAt ?? now;
  return Math.max(0, end - session.startedAt - session.pausedMs);
}

export interface Score {
  readonly seconds: number;
  /** Words a minute, counting only characters typed right (five characters to a word). */
  readonly wpm: number;
  /** Words a minute counting every character typed. */
  readonly raw: number;
  /** Share of key presses that were right, in percent. */
  readonly accuracy: number;
  readonly correct: number;
  readonly typed: number;
  /** Wrong characters left in the text. */
  readonly errors: number;
  readonly mistakes: number;
}

export function score(session: Session, now: number): Score {
  let correct = 0;
  for (let i = 0; i < session.typed.length; i++) if (session.typed[i] === session.text[i]) correct++;
  const ms = elapsed(session, now);
  const minutes = Math.max(ms, 1000) / 60_000;
  return {
    seconds: ms / 1000,
    wpm: correct / 5 / minutes,
    raw: session.typed.length / 5 / minutes,
    accuracy: session.keystrokes > 0 ? ((session.keystrokes - session.mistakes) / session.keystrokes) * 100 : 100,
    correct,
    typed: session.typed.length,
    errors: session.typed.length - correct,
    mistakes: session.mistakes,
  };
}

export function mergeStats(total: KeyStats, add: KeyStats): KeyStats {
  const out: Record<string, KeyStat> = { ...total };
  for (const [key, stat] of Object.entries(add)) {
    const before = out[key] ?? EMPTY_STAT;
    out[key] = { hits: before.hits + stat.hits, misses: before.misses + stat.misses, ms: before.ms + stat.ms, timed: before.timed + stat.timed };
  }
  return out;
}

/* ----------------------------------------------------------------- history -- */

export interface TypingResult {
  readonly at: number;
  readonly mode: 'lesson' | 'practice' | 'test';
  readonly layout: LayoutId;
  readonly label: string;
  readonly lesson?: string;
  readonly seconds: number;
  readonly wpm: number;
  readonly accuracy: number;
  readonly errors: number;
}

const csvCell = (value: string | number): string => (typeof value === 'number' ? String(value) : /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

export function resultsCsv(results: readonly TypingResult[]): string {
  const rows: (string | number)[][] = [['Date', 'Mode', 'Layout', 'What', 'Seconds', 'WPM', 'Accuracy %', 'Errors']];
  for (const r of results) {
    rows.push([new Date(r.at).toISOString(), r.mode, r.layout, r.label, Number(r.seconds.toFixed(1)), Number(r.wpm.toFixed(1)), Number(r.accuracy.toFixed(1)), r.errors]);
  }
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`;
}
