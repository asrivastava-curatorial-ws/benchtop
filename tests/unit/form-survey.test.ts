/** Form & Survey Studio: conditions, checks, points, numbers, and sheets of paper that are read back. */
import { describe, expect, it } from 'vitest';
import { choices, type Form, newForm, newQuestion, slugOf, TEMPLATES, texts, troubles } from '../../src/lib/form/model';
import { formPage, onColour } from '../../src/lib/form/page';
import { codeOf, type Measure, PAGE, readSheet, type Sheet, sheetsOf } from '../../src/lib/form/paper';
import { type Answer, answerFrom, byDay, chiUpper, columnsOf, crossed, filtered, histogram, numbersOf, said, statsOf, tableOf, toCsv, wordsIn } from '../../src/lib/form/results';
import { holds, LANGUAGE_NAMES, score, shown, WORDS, wrong } from '../../src/lib/form/runtime';
import { questionsFrom, toText } from '../../src/lib/form/text';
import type { Colour, Quad } from '../../src/lib/scan/pix';
import { through, viewOf } from '../../src/lib/scan/warp';

const answer = (data: Record<string, unknown>, more: Partial<Answer> = {}): Answer => ({
  id: Math.random().toString(36),
  at: 0,
  source: 'file',
  data,
  files: [],
  lang: 'en',
  seconds: 30,
  score: null,
  ...more,
});

describe('the form', () => {
  it('has templates without any trouble', () => {
    for (const t of TEMPLATES.slice(1)) expect([t.name, troubles(t.make())]).toEqual([t.name, []]);
    expect(troubles(newForm())[0].text).toMatch(/no question/);
  });
  it('says what is wrong with it', () => {
    const later = newQuestion('yesno', { title: 'Later' });
    const f = newForm({
      quiz: true,
      items: [
        newQuestion('one', { title: 'Pick', choices: choices('Same', 'same '), show: { how: 'all', rules: [{ q: later.id, how: 'is', value: 'yes' }] } }),
        newQuestion('scale', { title: 'Scale', min: '5', max: '1' }),
        newQuestion('text', { title: '' }),
        newQuestion('note', { title: 'See', picture: 'data:image/png;base64,AA==' }),
        later,
      ],
    });
    const said = troubles(f).map((t) => t.text);
    for (const part of ['same words', 'comes later', 'small number to a larger', 'no words', 'cannot see it', 'marked as right']) expect(said.join('\n')).toContain(part);
  });
  it('makes an address of the title', () => {
    expect(slugOf('  Crème brûlée & Co: visitors 2026! ')).toBe('creme-brulee-co-visitors-2026');
    expect(slugOf('ವಿಜ್ಞಾನ')).toBe('form');
    expect(slugOf('x'.repeat(39) + ' yy')).toBe('x'.repeat(39));
  });
  it('knows every text that can be said in another language', () => {
    const f = TEMPLATES[1].make();
    const keys = texts(f).map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('title');
    expect(keys.filter((k) => k.includes('.r.')).length).toBe(5);
  });
  it('has the same words in every language as far as they go', () => {
    for (const [lang, own] of Object.entries(WORDS)) {
      expect(LANGUAGE_NAMES[lang]).toBeTruthy();
      for (const [key, text] of Object.entries(own)) {
        expect([lang, key, Object.keys(WORDS.en).includes(key)]).toEqual([lang, key, true]);
        // What is filled in must be there in every language.
        for (const part of ['{n}', '{of}', '{why}', '{a}']) expect([lang, key, part, text.includes(part)]).toEqual([lang, key, part, WORDS.en[key].includes(part)]);
      }
    }
  });
});

describe('answers while they are given', () => {
  const again = newQuestion('yesno', { title: 'Again?' });
  const why = newQuestion('long', { title: 'Why not?', show: { how: 'all', rules: [{ q: again.id, how: 'is', value: 'no' }] } });
  const deep = newQuestion('text', { title: 'More', show: { how: 'all', rules: [{ q: why.id, how: 'filled', value: '' }] } });
  const f = newForm({ items: [again, why, deep] });
  it('shows what depends on others, and forgets what is hidden', () => {
    expect(shown(f, {}).map((q) => q.id)).toEqual([again.id]);
    expect(shown(f, { [again.id]: 'no' }).map((q) => q.id)).toEqual([again.id, why.id]);
    expect(shown(f, { [again.id]: 'no', [why.id]: 'Too loud' }).length).toBe(3);
    // The hidden answer does not decide about the next.
    expect(shown(f, { [again.id]: 'yes', [why.id]: 'Too loud' }).map((q) => q.id)).toEqual([again.id]);
  });
  it('compares numbers as numbers and lists by what is in them', () => {
    expect(holds({ q: 'a', how: 'more', value: '9' }, { a: '10' })).toBe(true);
    expect(holds({ q: 'a', how: 'less', value: '2026-05-01' }, { a: '2026-04-30' })).toBe(true);
    expect(holds({ q: 'a', how: 'is', value: 'x' }, { a: ['y', 'x'] })).toBe(true);
    expect(holds({ q: 'a', how: 'not', value: 'x' }, {})).toBe(true);
    expect(holds({ q: 'a', how: 'more', value: '1' }, {})).toBe(false);
    expect(holds({ q: 'a', how: 'empty', value: '' }, { a: { r: '' } })).toBe(true);
  });
  it('checks what is typed', () => {
    const q = (kind: Parameters<typeof newQuestion>[0], more = {}) => newQuestion(kind, { title: 'x', ...more });
    expect(wrong(q('text', { required: true }), undefined)).toEqual(['needed']);
    expect(wrong(q('text'), undefined)).toBeNull();
    expect(wrong(q('number', { min: '5' }), '4')).toEqual(['least', '5']);
    expect(wrong(q('number'), '4,x')?.[0]).toBe('number');
    expect(wrong(q('number', { max: '9.5' }), '9.5')).toBeNull();
    for (const bad of ['a@b', 'a b@c.de', '@c.de', 'a@c.d']) expect([bad, wrong(q('email'), bad)?.[0]]).toEqual([bad, 'email']);
    expect(wrong(q('email'), 'asha.rao+museum@example.org')).toBeNull();
    expect(wrong(q('phone'), '+91 80 2286 6200')).toBeNull();
    expect(wrong(q('phone'), '12345')?.[0]).toBe('phone');
    expect(wrong(q('many', { max: '1' }), ['a', 'b'])).toEqual(['mostChoices', '1']);
    expect(wrong(q('time', { min: '09:30' }), '08:00')).toEqual(['least', '09:30']);
    const g = q('grid', { required: true });
    expect(wrong(g, { [g.rows[0].id]: g.choices[0].id })).toEqual(['needed']);
    expect(wrong(g, Object.fromEntries(g.rows.map((r) => [r.id, g.choices[0].id])))).toBeNull();
  });
  it('counts points', () => {
    const quiz = TEMPLATES.find((t) => t.name === 'Quiz')?.make() as Form;
    const [a, b, c] = quiz.items;
    expect(score(quiz, {})).toMatchObject({ got: 0, of: 5 });
    const half = score(quiz, { [a.id]: a.right[0], [b.id]: [b.right[0]], [c.id]: 'yes' });
    expect(half.got).toBe(2);
    expect(half.each[b.id]).toBe(false);
    expect(score(quiz, { [b.id]: [...b.right].reverse() }).got).toBe(2);
    const text = newForm({ quiz: true, items: [newQuestion('text', { title: 'Who?', right: ['C. V. Raman', 'Raman'] })] });
    expect(score(text, { [text.items[0].id]: ' raman ' }).got).toBe(1);
  });
});

describe('the page of its own', () => {
  it('is one file with a script that can be read, and shuts nothing in the form out of the script', () => {
    const f = newForm({ title: 'A </script><b>"x"', items: [newQuestion('text', { title: '</script><script>alert(1)</script>\u2028' })] });
    const html = formPage(f, { server: true });
    expect(html.match(/<\/script>/g)?.length).toBe(1);
    expect(html).toContain('<title>A &#60;/script&#62;');
    const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
    expect(script).not.toMatch(/^export /m);
    expect(() => new Function(script)).not.toThrow();
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });
  it('writes in black or white on its colour', () => {
    expect(onColour('#17694a')).toBe('#fff');
    expect(onColour('#ffd400')).toBe('#000');
  });
});

describe('results', () => {
  const [a, b, c] = choices('Alone', 'Family', 'School');
  const who = newQuestion('one', { title: 'With', choices: [a, b, c], other: true });
  const seen = newQuestion('many', { title: 'Seen', choices: choices('Engines', 'Space') });
  const like = newQuestion('scale', { title: 'Recommend' });
  const grid = newQuestion('grid', { title: 'Parts' });
  const order = newQuestion('order', { title: 'Order' });
  const f = newForm({ items: [who, seen, like, grid, order, newQuestion('note', { title: 'Only words' })] });
  const list = [
    answer({ [who.id]: a.id, [seen.id]: [seen.choices[0].id], [like.id]: '10', [grid.id]: { [grid.rows[0].id]: grid.choices[3].id }, [order.id]: order.choices.map((x) => x.id) }),
    answer({ [who.id]: b.id, [seen.id]: seen.choices.map((x) => x.id), [like.id]: '9', [order.id]: [...order.choices].reverse().map((x) => x.id) }),
    answer({ [who.id]: 'other:My robot', [like.id]: '7' }),
    answer({ [like.id]: '3' }),
  ];
  it('counts choices of those who answered', () => {
    const s = statsOf(who, list);
    expect(s.n).toBe(3);
    expect(s.bars.map((x) => x.n)).toEqual([1, 1, 0, 1]);
    expect(s.texts).toEqual([{ id: list[2].id, text: 'My robot' }]);
    expect(statsOf(seen, list).bars.map((x) => x.part)).toEqual([1, 0.5]);
  });
  it('works out the Net Promoter Score, means and places', () => {
    const s = statsOf(like, list);
    expect(s.nps).toEqual({ score: 25, for: 2, between: 1, against: 1 });
    expect(s.numbers).toMatchObject({ mean: 7.25, median: 8, min: 3, max: 10 });
    expect(statsOf(grid, list).rows[0]).toMatchObject({ mean: 4 });
    expect(statsOf(grid, list).n).toBe(1);
    expect(statsOf(order, list).rows.map((r) => r.mean)).toEqual([2, 2, 2]);
    // 2, 4, 4, 4, 5, 5, 7, 9: the usual example; its spread as a sample is 2.138.
    expect(numbersOf([2, 4, 4, 4, 5, 5, 7, 9])?.sd).toBeCloseTo(2.13809, 4);
  });
  it('makes a table, also with a column for each of several choices', () => {
    const t = tableOf(f, list, false);
    expect(t.head).toEqual(['Time', 'With', 'Seen', 'Recommend', 'Parts: First thing', 'Parts: Second thing', 'Order', 'Language', 'Seconds', 'Came by']);
    expect(t.rows[1].slice(1, 4)).toEqual(['Family', 'Engines, Space', 9]);
    expect(t.rows[0][6]).toBe('First > Second > Third');
    expect(columnsOf(f, true).map((x) => x.name)).toContain('Seen: Space');
    expect(tableOf(f, list, true).rows[0].slice(2, 4)).toEqual([1, 0]);
    expect(said(grid, { [grid.rows[1].id]: grid.choices[0].id })).toBe('Second thing: Poor');
  });
  it('writes CSV that no spreadsheet runs as a formula', () => {
    const csv = toCsv({
      head: ['a', 'b"c'],
      rows: [
        ['=HYPERLINK("x")', '+91 80 2286'],
        ['two\nlines', -5],
        ['@x', 'कन्नड'],
      ],
    });
    expect(csv).toBe('\uFEFFa,"b""c"\r\n"\'=HYPERLINK(""x"")",+91 80 2286\r\n"two\nlines",-5\r\n\'@x,कन्नड\r\n');
  });
  it('tests whether two questions have to do with each other', () => {
    // Values of the usual tables.
    expect(chiUpper(3.841, 1)).toBeCloseTo(0.05, 3);
    expect(chiUpper(9.488, 4)).toBeCloseTo(0.05, 3);
    expect(chiUpper(2.706, 1)).toBeCloseTo(0.1, 3);
    expect(chiUpper(29.588, 10)).toBeCloseTo(0.001, 4);
    const q = newQuestion('yesno', { title: 'Again' });
    // 30 and 10 against 15 and 25: chi-square is 11.43 without any correction.
    const people = [...Array(30).fill([a.id, 'yes']), ...Array(10).fill([a.id, 'no']), ...Array(15).fill([b.id, 'yes']), ...Array(25).fill([b.id, 'no'])].map(([x, y]) =>
      answer({ [who.id]: x, [q.id]: y }),
    );
    const t = crossed(who, q, people);
    expect(t.rows).toEqual(['Alone', 'Family']);
    expect(t.counts).toEqual([
      [30, 10],
      [15, 25],
    ]);
    expect(t.chi).toBeCloseTo(11.4286, 3);
    expect(t).toMatchObject({ n: 80, df: 1, few: false });
    expect(t.p).toBeCloseTo(0.000723, 5);
    expect(t.v).toBeCloseTo(0.378, 3);
  });
  it('filters, and counts by day with the empty days between', () => {
    expect(filtered(list, [{ q: who.id, value: 'other:' }], 0, 0)).toEqual([list[2]]);
    const at = (d: string) => new Date(`${d}T10:00:00`).getTime();
    expect(byDay([answer({}, { at: at('2026-03-01') }), answer({}, { at: at('2026-03-04') }), answer({}, { at: at('2026-03-04') })])).toEqual([
      { day: '2026-03-01', n: 1 },
      { day: '2026-03-02', n: 0 },
      { day: '2026-03-03', n: 0 },
      { day: '2026-03-04', n: 2 },
    ]);
  });
  it('puts numbers into steps, and finds the words that come often', () => {
    const h = histogram([1, 2, 3, 14, 15, 29, 70]);
    expect(h.reduce((s, x) => s + x.n, 0)).toBe(7);
    expect(h[0].text).toBe('0 to 9');
    expect(histogram([4, 4]).length).toBe(1);
    expect(histogram([0.1, 0.25, 0.9]).reduce((s, x) => s + x.n, 0)).toBe(3);
    expect(wordsIn(['The steam engine was loud', 'Loved the steam, loved the steam!', 'ಸ್ಟೀಮ್ engine'])).toEqual([
      { word: 'engine', n: 2 },
      { word: 'steam', n: 2 },
    ]);
  });
  it('reads an entry as a device kept it', () => {
    expect(answerFrom({ token: 'abc', at: 5, data: { x: '1', _: { lang: 'kn', seconds: 40, score: 3 } } }, 'file')).toEqual({
      id: 'abc',
      at: 5,
      source: 'file',
      data: { x: '1' },
      files: [],
      lang: 'kn',
      seconds: 40,
      score: 3,
    });
  });
});

/* ---------------------------------------------------------------------- paper -- */

const measure: Measure = (t, size, bold) => t.length * size * (bold ? 0.56 : 0.5);
const DOTS = 6;
/** Prints a sheet without its letters (dashes stand for them) and fills circles in. */
function printed(s: Sheet, filled: (b: Sheet['bubbles'][number]) => number, more: { x: number; y: number }[] = []): Uint8Array {
  const [w, h] = [PAGE.w * DOTS, PAGE.h * DOTS];
  const out = new Uint8Array(w * h).fill(252);
  const box = (x: number, y: number, bw: number, bh: number) => {
    for (let j = Math.round(y * DOTS); j < Math.round((y + bh) * DOTS); j++)
      for (let i = Math.round(x * DOTS); i < Math.round((x + bw) * DOTS); i++) if (i >= 0 && j >= 0 && i < w && j < h) out[j * w + i] = 12;
  };
  const disc = (x: number, y: number, from: number, to: number, value: number) => {
    for (let j = Math.floor((y - to) * DOTS); j <= (y + to) * DOTS; j++)
      for (let i = Math.floor((x - to) * DOTS); i <= (x + to) * DOTS; i++) {
        const d = Math.hypot(i / DOTS - x, j / DOTS - y);
        if (d >= from && d <= to) out[j * w + i] = value;
      }
  };
  for (const m of s.marks) {
    if (m.t === 'box' && m.full) box(m.x, m.y, m.w, m.h);
    else if (m.t === 'box') {
      box(m.x, m.y, m.w, 0.2);
      if (m.h)
        for (const [x, y, bw, bh] of [
          [m.x, m.y + m.h, m.w, 0.2],
          [m.x, m.y, 0.2, m.h],
          [m.x + m.w, m.y, 0.2, m.h],
        ])
          box(x, y, bw, bh);
    } else if (m.t === 'ring') disc(m.x, m.y, m.r - 0.13, m.r + 0.13, 12);
    else {
      const x0 = m.middle ? m.x - measure(m.text, m.size, m.bold) / 2 : m.x;
      for (let k = 0; k < m.text.length; k++) if (m.text[k] !== ' ') box(x0 + k * m.size * 0.5, m.y - m.size * 0.6, m.size * 0.1, m.size * 0.6);
    }
  }
  for (const b of s.bubbles) if (filled(b)) disc(b.x, b.y, 0, 2.0, Math.round(250 - 215 * filled(b)));
  for (const p of more) box(p.x, p.y, 14, 0.7);
  return out;
}
/** A photograph of it on a table. */
function photo(page: Uint8Array, quad: Quad, w: number, h: number): Colour {
  let seed = 11;
  const d = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const data = new Uint8ClampedArray(w * h * 4);
  const [a, b, c, e, f, g, i, j, k] = viewOf(quad.map(([x, y]) => [x * w, y * h] as const));
  const back = [f * k - g * j, c * j - b * k, b * g - c * f, g * i - e * k, a * k - c * i, c * e - a * g, e * j - f * i, b * i - a * j, a * f - b * e];
  const [pw, ph] = [PAGE.w * DOTS, PAGE.h * DOTS];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [u, t] = through(back, x + 0.5, y + 0.5);
      const on = u >= 0 && t >= 0 && u < 1 && t < 1;
      const v = (on ? page[Math.floor(t * ph) * pw + Math.floor(u * pw)] : 90 + 12 * Math.sin(x / 7)) * (0.7 + 0.3 * (x / w)) + (d() - 0.5) * 12;
      data.set([v, v * 0.98, v * 0.93, 255], (y * w + x) * 4);
    }
  return { w, h, data };
}
const FLAT: Quad = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

describe('sheets of paper', () => {
  const f = TEMPLATES[1].make();
  const sheets = sheetsOf(f, 'en', measure);
  const [rate, seenQ, parts, withQ, again, , recommend] = f.items;
  const wanted: Record<string, unknown> = {
    [rate.id]: '4',
    [seenQ.id]: [seenQ.choices[1].id, seenQ.choices[2].id],
    [parts.id]: Object.fromEntries(parts.rows.map((r, i) => [r.id, parts.choices[i % 4].id])),
    [withQ.id]: withQ.choices[3].id,
    [again.id]: 'yes',
    [recommend.id]: '8',
  };
  const fill = (b: Sheet['bubbles'][number]): number => {
    const v = b.row ? (wanted[b.q] as Record<string, string>)[b.row] : wanted[b.q];
    return (Array.isArray(v) ? v.includes(b.value) : v === b.value) ? 1 : 0;
  };
  it('puts every question on them, and nothing over another or over the edge', () => {
    expect(sheets.length).toBe(2);
    const on = new Set(sheets.flatMap((s) => [...s.bubbles.map((b) => b.q), ...s.areas.map((x) => x.q)]));
    for (const q of f.items) expect([q.title, on.has(q.id)]).toEqual([q.title, true]);
    for (const s of sheets) {
      for (const b of s.bubbles) {
        expect(b.x).toBeGreaterThan(18);
        expect(b.x).toBeLessThan(192);
        expect(b.y).toBeLessThan(276);
      }
      for (let i = 0; i < s.bubbles.length; i++)
        for (let j = i + 1; j < s.bubbles.length; j++) expect(Math.hypot(s.bubbles[i].x - s.bubbles[j].x, s.bubbles[i].y - s.bubbles[j].y)).toBeGreaterThan(4.6);
    }
  });
  it('reads them from a clean scan', () => {
    const got: Record<string, unknown> = {};
    for (const s of sheets) {
      const r = readSheet(photo(printed(s, fill), FLAT, 1240, 1754), f, sheets);
      expect(r?.page).toBe(s.page);
      expect(r?.unsure).toEqual([]);
      Object.assign(got, r?.data);
    }
    expect(got).toEqual(wanted);
  });
  it('reads them from a photograph at an angle, upside down, and tells written answers from empty lines', () => {
    const quads: Quad[] = [
      [
        [0.12, 0.08],
        [0.86, 0.12],
        [0.94, 0.95],
        [0.05, 0.9],
      ],
      // Turned by half: its first corner is at the lower right.
      [
        [0.93, 0.92],
        [0.08, 0.95],
        [0.13, 0.07],
        [0.88, 0.1],
      ],
    ];
    for (const quad of quads) {
      const got: Record<string, unknown> = {};
      const used: string[] = [];
      for (const s of sheets) {
        const area = s.areas.find((x) => x.q === f.items[7].id);
        const r = readSheet(
          photo(
            printed(
              s,
              fill,
              area
                ? [
                    { x: area.x + 8, y: area.y + 6 },
                    { x: area.x + 30, y: area.y + 7 },
                  ]
                : [],
            ),
            quad,
            1500,
            2000,
          ),
          f,
          sheets,
        );
        expect(r?.page).toBe(s.page);
        Object.assign(got, r?.data);
        used.push(...(r?.areas.filter((x) => x.used).map((x) => x.q) ?? []));
      }
      expect(got).toEqual(wanted);
      expect(used).toEqual([f.items[7].id]);
    }
  });
  it('asks a person when two circles are filled where one is allowed, or a mark is faint', () => {
    const s = sheets[0];
    const two = readSheet(
      photo(
        printed(s, (b) => (b.q === rate.id ? (b.value === '2' || b.value === '5' ? 1 : 0) : fill(b))),
        FLAT,
        1240,
        1754,
      ),
      f,
      sheets,
    );
    expect(two?.unsure).toEqual([rate.id]);
    const faint = readSheet(
      photo(
        printed(s, (b) => (b.q === rate.id && b.value === '3' ? 0.14 : b.q === rate.id ? 0 : fill(b))),
        FLAT,
        1240,
        1754,
      ),
      f,
      sheets,
    );
    expect(faint?.unsure).toEqual([rate.id]);
    expect(faint?.data[rate.id]).toBe('3');
  });
  it('knows a sheet of another form, and a picture that is no sheet', () => {
    const other = newForm({ items: [newQuestion('yesno', { title: 'Other' })] });
    const own = sheetsOf(other, 'en', measure);
    expect(codeOf(other.id, 0)).not.toEqual(codeOf(f.id, 0));
    expect(
      readSheet(
        photo(
          printed(own[0], () => 0),
          FLAT,
          900,
          1273,
        ),
        f,
        sheets,
      ),
    ).toBeNull();
    expect(readSheet({ w: 300, h: 400, data: new Uint8ClampedArray(300 * 400 * 4).fill(200) }, f, sheets)).toBeNull();
  });
  it('reads places given to things as an order', () => {
    const q = newQuestion('order', { title: 'Order', choices: choices('Engines', 'Space', 'Films') });
    const o = newForm({ items: [q] });
    const s = sheetsOf(o, 'en', measure);
    const place = ['2', '3', '1'];
    const r = readSheet(
      photo(
        printed(s[0], (b) => (place[q.choices.findIndex((x) => x.id === b.row)] === b.value ? 1 : 0)),
        FLAT,
        1240,
        1754,
      ),
      o,
      s,
    );
    expect(r?.data[q.id]).toEqual([q.choices[2].id, q.choices[0].id, q.choices[1].id]);
    expect(r?.unsure).toEqual([]);
  });
  it('writes in the other language', () => {
    const q = newQuestion('yesno', { title: 'Good?' });
    const g = newForm({ items: [q], languages: ['en', 'kn'], tr: { kn: { [`${q.id}.title`]: 'ಚೆನ್ನಾಗಿದೆಯೇ?' } } });
    const words = sheetsOf(g, 'kn', measure)[0].marks.flatMap((m) => (m.t === 'text' ? [m.text] : []));
    expect(words).toContain('ಚೆನ್ನಾಗಿದೆಯೇ?');
    expect(words).toContain('ಹೌದು');
  });
});

describe('questions from text', () => {
  it('reads a letter with numbers, letters and boxes', () => {
    const { items, quiz } = questionsFrom(`1. How did you hear of us? *
a) Newspaper
b) Friends
c) Other: ________

2. What would you like to see
   next year? (as many as fit)
☐ Robots
☐ Space

3) How likely are you to come back, 0 to 10?
4) Would you come again?
( ) Yes
( ) No
5. E-mail
6. Please describe your visit ______________________
`);
    expect(quiz).toBe(false);
    expect(items.map((q) => q.kind)).toEqual(['one', 'many', 'scale', 'yesno', 'email', 'long']);
    expect(items[0]).toMatchObject({ title: 'How did you hear of us?', required: true, other: true });
    expect(items[0].choices.map((c) => c.text)).toEqual(['Newspaper', 'Friends']);
    expect(items[1].title).toBe('What would you like to see next year? (as many as fit)');
    expect(items[2]).toMatchObject({ min: '0', max: '10' });
    expect(items[5].title).toBe('Please describe your visit');
  });
  it('reads quizzes in Aiken format and with crosses', () => {
    const { items, quiz } = questionsFrom(`Which planet is the hottest?
A. Mars
B. Venus
ANSWER: B

Which of these are metals?
[x] Copper
[ ] Glass
[x] Tin
`);
    expect(quiz).toBe(true);
    expect(items.map((q) => q.kind)).toEqual(['one', 'many']);
    expect(items[0].right).toEqual([items[0].choices[1].id]);
    expect(items[1].right).toEqual([items[1].choices[0].id, items[1].choices[2].id]);
  });
  it('comes back from the text it writes', () => {
    const f = TEMPLATES[1].make();
    const again = questionsFrom(toText({ ...f, title: '', intro: '' }));
    expect(again.items.filter((q) => ['one', 'many', 'yesno'].includes(q.kind)).map((q) => q.title)).toEqual(f.items.filter((q) => ['one', 'many', 'yesno'].includes(q.kind)).map((q) => q.title));
  });
});
