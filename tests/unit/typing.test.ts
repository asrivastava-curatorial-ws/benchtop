import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../src/lib/text';
import {
  cleanText,
  elapsed,
  fingerHint,
  finish,
  keyMap,
  LAYOUTS,
  LESSONS,
  learned,
  lessonText,
  lessonTitle,
  newChars,
  newSession,
  pause,
  practiceText,
  press,
  resultsCsv,
  score,
  spotOf,
  testText,
  weakest,
} from '../../src/lib/typing';
import { COMMON_WORDS, HOME_ROW_WORDS } from '../../src/lib/typing-words';

const type = (text: string, keys: string, stopOnError = true, step = 200) => {
  let s = newSession(text);
  let t = 1000;
  for (const key of keys) {
    s = press(s, key, t, { stopOnError });
    t += step;
  }
  return s;
};

describe('keyboard layouts', () => {
  it('put every letter, digit and printable symbol on each layout', () => {
    for (const { id } of LAYOUTS) {
      const map = keyMap(id);
      for (let code = 0x20; code < 0x7f; code++) expect(map.has(String.fromCharCode(code)), `${id} ${String.fromCharCode(code)}`).toBe(true);
    }
  });

  it('knows the home keys and fingers', () => {
    expect(spotOf('qwerty', 'f')).toMatchObject({ code: 'KeyF', finger: 'li', shift: false });
    expect(spotOf('dvorak', 'u')).toMatchObject({ code: 'KeyF' });
    expect(spotOf('colemak', 't')).toMatchObject({ code: 'KeyF' });
    expect(spotOf('qwerty', 'A')).toMatchObject({ code: 'KeyA', shift: true });
    expect(fingerHint('qwerty', 'A')).toBe('Shift + A for A: right little finger on Shift, left little finger on A');
    expect(fingerHint('qwerty', ' ')).toBe('Space: either thumb');
  });
});

describe('lessons', () => {
  it('teach at least one letter in every letter lesson, on every layout', () => {
    for (const { id } of LAYOUTS) {
      for (const lesson of LESSONS.filter((l) => l.kind === 'keys')) {
        expect(
          newChars(id, lesson).some((ch) => /[a-z]/.test(ch)),
          `${id} ${lesson.id}`,
        ).toBe(true);
      }
      // All 26 letters are taught by the end of the letter lessons.
      const letters = [
        ...learned(
          id,
          LESSONS.findIndex((l) => l.id === 'all-letters'),
        ),
      ].filter((ch) => /[a-z]/.test(ch));
      expect(letters.length, id).toBe(26);
    }
  });

  it('use only the keys taught so far in letter lessons', () => {
    for (const { id } of LAYOUTS) {
      LESSONS.forEach((lesson, index) => {
        if (lesson.kind !== 'keys' && lesson.kind !== 'review') return;
        const allowed = learned(id, index);
        for (let seed = 1; seed <= 5; seed++) {
          const text = lessonText(id, index, seededRandom(seed));
          expect(text.length).toBeGreaterThan(100);
          for (const ch of text) expect(ch === ' ' || allowed.has(ch), `${id} ${lesson.id}: ${JSON.stringify(ch)} in ${text}`).toBe(true);
        }
      });
    }
  });

  it('write every lesson in characters the layout has', () => {
    for (const { id } of LAYOUTS) {
      LESSONS.forEach((lesson, index) => {
        const text = lessonText(id, index, seededRandom(index + 7));
        expect(text.trim().length, lesson.id).toBeGreaterThan(50);
        for (const ch of text) expect(spotOf(id, ch), `${id} ${lesson.id} ${ch}`).not.toBeNull();
      });
    }
  });

  it('names lessons by the letters on the chosen layout', () => {
    expect(lessonTitle('qwerty', LESSONS[0] as (typeof LESSONS)[number])).toBe('F and J');
    expect(lessonTitle('dvorak', LESSONS[0] as (typeof LESSONS)[number])).toBe('U and H');
    expect(lessonTitle('colemak', LESSONS[0] as (typeof LESSONS)[number])).toBe('T and N');
  });

  it('has clean word lists', () => {
    for (const word of COMMON_WORDS) expect(word).toMatch(/^[a-z]+$/);
    expect(new Set(COMMON_WORDS).size).toBe(COMMON_WORDS.length);
    expect(HOME_ROW_WORDS.length).toBeGreaterThan(20);
  });
});

describe('sessions', () => {
  it('scores a clean run', () => {
    const s = type('ask a lad', 'ask a lad');
    expect(s.endedAt).not.toBeNull();
    const result = score(s, 99_999);
    expect(result.accuracy).toBe(100);
    expect(result.correct).toBe(9);
    // 9 characters in 1.6 s (8 gaps of 200 ms): 9 / 5 / (1.6 / 60) = 67.5 words a minute.
    expect(result.wpm).toBeCloseTo(67.5, 5);
  });

  it('waits for the right key, or takes the wrong one and allows Backspace', () => {
    const waiting = type('fj', 'fkj');
    expect(waiting.typed).toBe('fj');
    expect(waiting.mistakes).toBe(1);
    expect(score(waiting, 0).accuracy).toBeCloseTo((2 / 3) * 100, 5);

    let going = type('fj f', 'fk', false);
    expect(going.typed).toBe('fk');
    expect(going.miss).toBe(-1);
    going = press(going, 'Backspace', 2000, { stopOnError: false });
    expect(going.typed).toBe('f');
    going = press(going, 'j', 2100, { stopOnError: false });
    expect(score(going, 2100).errors).toBe(0);
  });

  it('records misses and reach times per key, and finds the weak ones', () => {
    const s = type('fjfjfjfjfjfj', 'fkjfkjfkjfkjfkjfkj', true, 100);
    expect(s.keys.j?.misses).toBe(6);
    expect(s.keys.j?.hits).toBe(6);
    expect(weakest(s.keys)).toEqual(['j']);
    const text = practiceText(s.keys, seededRandom(3));
    expect(text.split(' ').filter((word) => word.includes('j')).length).toBeGreaterThan(10);
  });

  it('stops the clock while paused and ends timed tests', () => {
    let s = type('abcdef', 'abc', true, 1000);
    expect(elapsed(s, 3000)).toBe(2000);
    s = pause(s, 4000);
    expect(elapsed(s, 60_000)).toBe(3000);
    s = press(s, 'd', 10_000, { stopOnError: true });
    expect(elapsed(s, 10_000)).toBe(3000);
    s = finish(s, 11_000);
    expect(elapsed(s, 99_000)).toBe(4000);
  });
});

describe('texts', () => {
  it('cleans pasted text', () => {
    expect(cleanText('  “Café” — it’s  done…\n\tnext ')).toBe('"Cafe" - it\'s done... next');
  });

  it('makes test texts', () => {
    expect(testText('words', seededRandom(1), 50).split(' ')).toHaveLength(50);
    expect(testText('numbers', seededRandom(2), 40)).toMatch(/\d/);
    expect(testText('sentences', seededRandom(3), 20)).toMatch(/\.$|!$|\?$/);
  });

  it('exports results as CSV', () => {
    const csv = resultsCsv([{ at: Date.UTC(2026, 11, 2), mode: 'test', layout: 'qwerty', label: 'Test: 60 s, words', seconds: 60, wpm: 42.25, accuracy: 97.5, errors: 2 }]);
    expect(csv).toBe('Date,Mode,Layout,What,Seconds,WPM,Accuracy %,Errors\n2026-12-02T00:00:00.000Z,test,qwerty,"Test: 60 s, words",60,42.3,97.5,2\n');
  });
});
