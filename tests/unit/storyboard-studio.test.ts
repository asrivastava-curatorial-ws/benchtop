/** Storyboard Studio: scripts in Fountain and Final Draft, pages, the board, times, and what goes out. */
import { describe, expect, it } from 'vitest';
import { readFdx, writeFdx } from '../../src/lib/storyboard/fdx';
import { headingParts, known, parseFountain, plain, runsOf, sayingTime, scenesOf, toFountain, voicesOf } from '../../src/lib/storyboard/fountain';
import { boxAround, caught, shifted, strokeAt, thinned, towards } from '../../src/lib/storyboard/ink';
import {
  addPanels,
  addScene,
  type Board,
  beatsOf,
  changePanels,
  fromScript,
  joinScene,
  joinShot,
  letters,
  matched,
  movePanels,
  newBoard,
  newPanel,
  newScene,
  newShot,
  panelLabel,
  partScene,
  partShot,
  placesOf,
  readBoard,
  removePanels,
  reshaped,
  type Stroke,
  wideOf,
} from '../../src/lib/storyboard/model';
import { captionsOf, fileName, playerPage, readStoryboarder, shotRows, tableOf, writeEdl, writeOtio, writeXmeml } from '../../src/lib/storyboard/out';
import { broken, eighths, eighthsOf, PAGES, pagesOf } from '../../src/lib/storyboard/pages';
import { cornersOf, laid, laidAt, lengthOf, moved, viewAt } from '../../src/lib/storyboard/time';

const SCRIPT = `Title: The Beam Engine
Credit: Written by
Author: Asha Rao
Contact:
    VITM, Bengaluru
    asha@example.org

FADE IN:

INT. ENGINE HALL - DAY

= Asha meets the engine.

The great beam rests. Dust in the light.

ASHA
(quietly)
Does it still move?

MR IYER (O.S.)
It has moved since 1785.
  
And it will again.

EXT./INT. BOILER HOUSE – NIGHT #12A#

Steam. A valve _opens_ with a **bang**.

.THE MODEL

@McKay
Look!

RAVI ^
Look!

~The wheels go round

[[Ask the workshop
for the wheel.]]

/* Not this scene:
INT. CAFE - DAY
*/

> CUT TO:

> The end <

!INT. is only a word here.
`;

describe('Fountain', () => {
  const s = parseFountain(SCRIPT);
  const kinds = s.elements.map((e) => e.kind);
  it('reads every kind of line', () => {
    expect(s.title).toEqual({ Title: 'The Beam Engine', Credit: 'Written by', Author: 'Asha Rao', Contact: 'VITM, Bengaluru\nasha@example.org' });
    expect(kinds).toEqual([
      // The page begins with it at the left: no transition.
      'action',
      'scene',
      'synopsis',
      'action',
      'character',
      'parenthetical',
      'dialogue',
      'character',
      'dialogue',
      'scene',
      'action',
      'scene',
      'character',
      'dialogue',
      'character',
      'dialogue',
      'lyrics',
      'note',
      'transition',
      'centred',
      'action',
    ]);
    expect(s.elements[8].text).toBe('It has moved since 1785.\n\nAnd it will again.');
    expect(s.elements[9]).toMatchObject({ text: 'EXT./INT. BOILER HOUSE – NIGHT', number: '12A' });
    expect(s.elements[11].text).toBe('THE MODEL');
    expect(s.elements[14]).toMatchObject({ text: 'RAVI', dual: true });
    expect(s.elements[17].text).toBe('Ask the workshop\nfor the wheel.');
    expect(s.elements.at(-1)?.text).toBe('INT. is only a word here.');
    // Lines are where they were, although a part is left out.
    expect(SCRIPT.split('\n')[s.elements[18].line]).toBe('> CUT TO:');
  });
  it('writes what it read', () => {
    const again = parseFountain(toFountain(s));
    expect(again.title).toEqual(s.title);
    expect(again.elements.map(({ kind, text, number, dual }) => ({ kind, text, number, dual }))).toEqual(s.elements.map(({ kind, text, number, dual }) => ({ kind, text, number, dual })));
  });
  it('knows shouting from speaking, in scripts without capitals too', () => {
    expect(parseFountain('A sound!\n\nBANG\n\nSILENCE.').elements.map((e) => e.kind)).toEqual(['action', 'action', 'action']);
    expect(parseFountain('@राम\nचलो।').elements.map((e) => [e.kind, e.text])).toEqual([
      ['character', 'राम'],
      ['dialogue', 'चलो।'],
    ]);
    expect(parseFountain('राम\nचलो।').elements).toHaveLength(1);
    expect(toFountain({ title: {}, elements: [{ kind: 'character', text: 'राम', line: 0, to: 0 }] })).toBe('@राम\n');
  });
  it('knows emphasis', () => {
    expect(runsOf('a *b* **c** ***d*** _e *f*_ 2 * 3 \\*g').map((r) => [r.text, `${r.bold ? 'b' : ''}${r.italic ? 'i' : ''}${r.under ? 'u' : ''}`])).toEqual([
      ['a ', ''],
      ['b', 'i'],
      [' ', ''],
      ['c', 'b'],
      [' ', ''],
      ['d', 'bi'],
      [' ', ''],
      ['e ', 'u'],
      ['f', 'iu'],
      [' 2 * 3 *g', ''],
    ]);
    expect(plain('He *stops* [[why?]].')).toBe('He stops.');
  });
  it('gives scenes, voices and times', () => {
    const scenes = scenesOf(s);
    expect(scenes.map((x) => [x.number, x.inside, x.place, x.time])).toEqual([
      ['1', 'INT', 'ENGINE HALL', 'DAY'],
      ['12A', 'EXT/INT', 'BOILER HOUSE', 'NIGHT'],
      ['3', '', 'THE MODEL', ''],
    ]);
    expect(scenes[0]).toMatchObject({ synopsis: 'Asha meets the engine.', people: ['ASHA', 'MR IYER'] });
    expect(voicesOf(s)[0]).toMatchObject({ name: 'MR IYER', lines: 1, words: 9 });
    expect(sayingTime('one two three four five')).toBeCloseTo(2.4);
    expect(headingParts('INT. LAB - THE NEXT DAY - LATER')).toEqual({ inside: 'INT', place: 'LAB - THE NEXT DAY', time: 'LATER' });
    expect(known(s, 'character', '@mr')).toEqual(['MR IYER']);
  });
});

describe('Final Draft', () => {
  it('goes out and comes back', () => {
    const s = parseFountain(SCRIPT);
    const xml = writeFdx(s);
    expect(xml).toContain('<Paragraph Number="12A" Type="Scene Heading"><Text>EXT./INT. BOILER HOUSE – NIGHT</Text></Paragraph>');
    expect(xml).toContain('<Text Style="Bold">bang</Text>');
    const back = readFdx(xml);
    expect(back.title).toMatchObject({ Title: 'The Beam Engine', Author: 'Asha Rao' });
    const kept = (x: typeof s) => x.elements.filter((e) => !['note', 'centred', 'synopsis'].includes(e.kind)).map((e) => [e.kind, e.text.replace(/\n+/g, '\n'), !!e.dual]);
    expect(kept(back).filter(([, t]) => t !== 'The end')).toEqual(kept(s));
    expect(back.elements.find((e) => e.kind === 'synopsis')?.text).toBe('Asha meets the engine.');
  });
  it('takes nothing else', () => {
    expect(() => readFdx('<a/>')).toThrow('not a Final Draft');
  });
});

describe('pages', () => {
  it('break lines as a typewriter would', () => {
    const r = (t: string) => broken(runsOf(t), 10).map((l) => l.map((x) => x.text).join(''));
    expect(r('one two three four')).toEqual(['one two', 'three four']);
    expect(r('a **bold**ly said')).toEqual(['a boldly', 'said']);
    expect(r('abcdefghijklmnop q')).toEqual(['abcdefghij', 'klmnop q']);
    expect(r('कंप्यूटर नहीं चला')).toEqual(['कंप्यूटर नहीं', 'चला']);
  });
  it('hold about a minute, and never leave a name alone', () => {
    const talk = Array.from({ length: 40 }, (_, i) => `ASHA\nLine ${i + 1} is said by her, and it is long enough to fill more than one line of the column.`).join('\n\n');
    const s = parseFountain(`INT. HALL - DAY\n\n${talk}`);
    const pages = pagesOf(s);
    expect(pages.length).toBe(4);
    for (const p of pages) {
      expect(p.lines.length).toBeLessThanOrEqual(57);
      const last = p.lines.at(-1);
      expect(last?.kind === 'character' || last?.kind === 'scene').toBe(false);
    }
    // Nothing is lost.
    const words = pages.flatMap((p) => p.lines.filter((l) => l?.kind === 'dialogue').map((l) => l?.runs.map((x) => x.text).join(''))).join(' ');
    for (let i = 1; i <= 40; i++) expect(words).toContain(`Line ${i} is said`);
  });
  it('part a long speech with a word to the reader', () => {
    const s = parseFountain(`${'Rain.\n\n'.repeat(25)}ASHA\n${'word '.repeat(120)}`);
    const [one, two] = pagesOf(s);
    expect(one.lines.at(-1)?.runs[0].text).toBe('(MORE)');
    expect(two.lines[0]?.runs[0].text).toBe("ASHA (CONT'D)");
  });
  it('set two voices side by side', () => {
    const line = pagesOf(parseFountain(SCRIPT))[0].lines.find((l) => l?.runs.some((r) => r.text.includes('McKay')));
    expect(line?.runs.map((r) => r.text).join('')).toMatch(/^McKay {20,}RAVI$/);
  });
  it('are counted in eighths', () => {
    expect(eighthsOf(parseFountain(SCRIPT))).toEqual([2, 1, 1]);
    expect([1, 8, 11, 16].map(eighths)).toEqual(['1/8', '1', '1 3/8', '2']);
    expect(pagesOf(parseFountain(''), PAGES)).toHaveLength(1);
  });
});

const label = (b: Board) => placesOf(b).map((p) => panelLabel(b, p));
const three = (): Board => {
  const b = newBoard('Engine');
  const w = wideOf(b);
  const p = (action: string, seconds = 2) => newPanel(w, { id: action, action, seconds });
  return { ...b, scenes: [newScene([newShot([p('a'), p('b')]), newShot([p('c')])], { heading: 'INT. HALL' }), newScene([newShot([p('d', 4)])], { heading: 'EXT. YARD' })] };
};
const order = (b: Board) => b.scenes.map((s) => s.shots.map((x) => x.panels.map((p) => p.id).join('')).join(' ')).join(' | ');

describe('the board', () => {
  it('counts like a slate', () => {
    expect(label(three())).toEqual(['1A-1', '1A-2', '1B', '2A']);
    expect(label({ ...three(), counting: 'numbers' })).toEqual(['1.1-1', '1.1-2', '1.2', '2.1']);
    expect([0, 7, 8, 12, 23, 24, 25].map(letters)).toEqual(['A', 'H', 'J', 'N', 'Z', 'AA', 'AB']);
  });
  it('is changed without losing order', () => {
    const b = three();
    const n = newPanel(wideOf(b), { id: 'n' });
    expect(order(addPanels(b, 'a', [n], 'panel'))).toBe('anb c | d');
    expect(order(addPanels(b, 'a', [n], 'shot'))).toBe('a n b c | d');
    expect(order(partShot(b, 'b'))).toBe('a b c | d');
    expect(order(joinShot(b, 'c'))).toBe('abc | d');
    expect(order(partScene(b, 'b'))).toBe('a | b c | d');
    expect(order(joinScene(b, 'd'))).toBe('ab c d');
    expect(order(movePanels(b, new Set(['a']), 'c', 'after'))).toBe('b ca | d');
    expect(order(movePanels(b, new Set(['a', 'b']), 'd', 'before'))).toBe('c | ab d');
    expect(order(movePanels(b, new Set(['d']), 'a', 'after'))).toBe('ab d c');
    expect(order(removePanels(b, new Set(['c', 'd'])))).toBe('ab');
    expect(placesOf(removePanels(b, new Set(['a', 'b', 'c', 'd'])))).toHaveLength(1);
    expect(addScene(b, 'a', { heading: 'X' }).scenes.map((s) => s.heading)).toEqual(['INT. HALL', 'X', 'EXT. YARD']);
  });
  it('keeps the middle when the frame gets another shape', () => {
    const b = changePanels(three(), new Set(['a']), (p) => ({
      ...p,
      layers: [{ ...p.layers[0], strokes: [{ t: 'pen', c: '#000', s: 5, o: 1, p: [wideOf(three()) / 2, 500, 0.5] } satisfies Stroke] }],
    }));
    const up = reshaped(b, [9, 16]);
    const p = placesOf(up)[0].panel;
    expect(p.layers[0].strokes[0].p[0]).toBeCloseTo(wideOf(up) / 2);
    expect(p.from.x).toBeCloseTo(wideOf(up) / 2);
  });
  it('is read back from a file, whatever is in there', () => {
    const b = three();
    expect(readBoard(JSON.parse(JSON.stringify(b)))).toEqual(b);
    expect(() => readBoard({ v: 2 })).toThrow('not a storyboard');
    const odd = readBoard({ v: 1, aspect: ['x', 0], scenes: [{ shots: [{ panels: [{ seconds: 'NaN', layers: [{ strokes: [{ t: 'pen', p: ['a'] }] }] }, { size: [99, 0] }] }] }] });
    expect(odd.aspect).toEqual([16, 9]);
    expect(placesOf(odd).map((p) => [p.panel.seconds, p.panel.size, p.panel.layers.length])).toEqual([
      [2, [1, 1], 1],
      [2, [10, 1], 0],
    ]);
  });
});

describe('a script becomes a board', () => {
  const from = (script: string, b = newBoard('x')) => fromScript({ ...b, script }, 'beats');
  it('with a panel for all that happens', () => {
    const { board, made } = from(SCRIPT);
    expect(made).toBe(3);
    expect(board.scenes.map((s) => [s.heading, s.number])).toEqual([
      ['INT. ENGINE HALL - DAY', ''],
      ['EXT./INT. BOILER HOUSE – NIGHT', '12A'],
      ['THE MODEL', ''],
    ]);
    expect(beatsOf(scenesOf(parseFountain(SCRIPT))[0])).toEqual([
      { action: 'The great beam rests. Dust in the light.', speaker: '', dialogue: '' },
      { action: '', speaker: 'ASHA', dialogue: '(quietly) Does it still move?' },
      { action: '', speaker: 'MR IYER (O.S.)', dialogue: 'It has moved since 1785.  And it will again.' },
    ]);
    expect(board.scenes[0].shots.map((s) => s.people)).toEqual(['', 'ASHA', 'MR IYER']);
    expect(placesOf(board)[2].panel.seconds).toBeGreaterThan(3);
  });
  it('and follows it when it is changed', () => {
    const first = from('INT. A\n\nOne.\n\nINT. B\n\nTwo.\n\nINT. C\n\nThree.').board;
    const drawn = first.scenes.map((s) => s.shots[0].panels[0].id);
    const next = from('INT. A\n\nOne.\n\nINT. NEW\n\nMore.\n\nINT. B2\n\nTwo.\n\nINT. C\n\nThree.', first);
    // B2 is B: the same happens in it.
    expect([next.made, next.renamed, next.left]).toEqual([1, 1, 0]);
    expect(next.board.scenes.map((s) => s.heading)).toEqual(['INT. A', 'INT. NEW', 'INT. B2', 'INT. C']);
    expect(next.board.scenes[2].shots[0].panels[0].id).toBe(drawn[1]);
    const gone = from('INT. A\n\nOne.\n\nINT. C\n\nThree.', first);
    expect([gone.made, gone.renamed, gone.left]).toEqual([0, 0, 1]);
    expect(gone.board.scenes.map((s) => s.heading)).toEqual(['INT. A', 'INT. B', 'INT. C']);
    const renamed = from('INT. A\n\nOne.\n\nINT. B2\n\nTwo.\n\nINT. C\n\nThree.', first);
    expect([renamed.made, renamed.renamed, renamed.left]).toEqual([0, 1, 0]);
    expect(renamed.board.scenes.map((s) => s.shots[0].panels[0].id)).toEqual(drawn);
    expect(matched(first, scenesOf(parseFountain('INT. C\n\nThree.')))).toEqual([2]);
  });
});

describe('time', () => {
  it('runs from panel to panel', () => {
    const b = three();
    expect(laid(b).map((p) => [p.from, p.to])).toEqual([
      [0, 2],
      [2, 4],
      [4, 6],
      [6, 10],
    ]);
    expect(lengthOf(b)).toBe(10);
    expect([0, 1.99, 2, 9, 50].map((t) => laidAt(b, t).panel.id)).toEqual(['a', 'a', 'b', 'd', 'd']);
  });
  it('moves the camera evenly', () => {
    const w = 1600;
    const from = { x: 800, y: 500, scale: 1, turn: 0 };
    const to = moved('Push in', from, w, [1, 1]);
    expect(to).toEqual({ ...from, scale: 0.6 });
    const half = viewAt({ from, to: { ...to, x: 400 }, ease: 'steady' }, 0.5);
    expect(half.scale).toBeCloseTo(Math.sqrt(0.6));
    // The point that stays still does so at every moment.
    const still = (v: typeof from) => (400 - v.x) / v.scale;
    const pin = { from, to: { x: 640, y: 500, scale: 0.6, turn: 0 }, ease: 'steady' as const };
    expect(still(viewAt(pin, 0.3))).toBeCloseTo(still(from));
    expect(still(viewAt(pin, 0.8))).toBeCloseTo(still(from));
    expect(moved('Pan right', { ...from, x: 800 }, w, [2, 1]).x).toBe(2400);
    expect(moved('Pull back', { ...from, scale: 0.6, x: 480, y: 300 }, w, [1, 1])).toEqual({ x: 800, y: 500, scale: 1, turn: 0 });
    expect(cornersOf({ x: 800, y: 500, scale: 1, turn: 90 }, w)[0].map(Math.round)).toEqual([1300, -300]);
  });
});

describe('ink', () => {
  const line = (...p: number[]): Stroke => ({ t: 'pen', c: '#000000', s: 10, o: 1, p });
  it('is found, caught in a loop, and moved', () => {
    const list = [line(0, 0, 0.5, 100, 0, 0.5), line(300, 300, 0.5, 320, 330, 0.5), { ...line(500, 500, 1, 700, 600, 1), t: 'box' as const }];
    expect([strokeAt(list, 50, 3, 2), strokeAt(list, 50, 30, 2), strokeAt(list, 500, 550, 4), strokeAt(list, 600, 550, 4)]).toEqual([0, -1, 2, -1]);
    expect(
      caught(list, [
        [250, 250],
        [400, 250],
        [400, 400],
        [250, 400],
      ]),
    ).toEqual([1]);
    expect(shifted(list[0], [2, 0, 0, 2, 10, 20])).toMatchObject({ s: 20, p: [10, 20, 0.5, 210, 20, 0.5] });
    expect(boxAround([list[0]])).toEqual({ x0: -5, y0: -5, x1: 105, y1: 5 });
    expect(thinned([0, 0, 0.5, 0.2, 0.2, 0.5, 5, 0, 0.523, 5.1, 0, 0.6])).toEqual([0, 0, 0.5, 5, 0, 0.52, 5.1, 0, 0.6]);
  });
  it('runs straight, also towards a vanishing point', () => {
    expect(towards([0, 0], [100, 12], [])).toEqual([100, 0]);
    expect(towards([0, 0], [80, 90], []).map(Math.round)).toEqual([85, 85]);
    const [x, y] = towards([0, 0], [90, 60], [[300, 150]]);
    expect(y / x).toBeCloseTo(0.5);
  });
});

describe('what goes out', () => {
  const b: Board = changePanels(three(), new Set(['b']), (p) => ({ ...p, speaker: 'ASHA', dialogue: '(softly) It moves!', sound: 'Steam' }));
  it('is a list of shots', () => {
    const rows = shotRows(b);
    expect(rows.map((r) => [r.label, r.seconds, r.what, r.said, r.heard])).toEqual([
      ['1A', 4, 'a b', 'ASHA: (softly) It moves!', 'Steam'],
      ['1B', 2, 'c', '', ''],
      ['2A', 4, 'd', '', ''],
    ]);
    expect(tableOf(b)[0]).toHaveLength(19);
  });
  it('has captions and cutting lists', () => {
    expect(captionsOf(b)).toBe('1\n00:00:02,000 --> 00:00:04,000\nIt moves!\n');
    expect(fileName(b, 1)).toBe('002_1A-2.png');
    const edl = writeEdl(b);
    expect(edl).toContain('002  AX       V     C        00:00:00:00 00:00:02:00 01:00:02:00 01:00:04:00\n* FROM CLIP NAME: 002_1A-2.png\n* COMMENT: (softly) It moves!');
    const otio = JSON.parse(writeOtio(b, [{ file: 'v.wav', name: 'V', from: 2, seconds: 1.5 }]));
    expect(otio.tracks.children.map((t: { children: unknown[] }) => t.children.length)).toEqual([4, 2]);
    expect(writeXmeml(b, 1920, 1080, [])).toContain('<start>50</start><end>100</end>');
  });
  it('is a page that plays', () => {
    const page = playerPage({ ...b, name: 'A <b>' }, ['data:1', 'data:2', 'data:3', 'data:4'], [], true);
    expect(page).toContain('<title>A &lt;b&gt;</title>');
    expect(page).toContain('"w":"ASHA","d":"(softly) It moves!"');
    expect(page).not.toContain('</script><');
  });
  it('comes in from Storyboarder', () => {
    const text = JSON.stringify({
      version: '3.0.0',
      aspectRatio: 1.7777,
      fps: 24,
      defaultBoardTiming: 2000,
      boards: [
        { uid: 'A', url: 'board-1-A.png', newShot: true, duration: 1500, action: 'She turns.', layers: { notes: { url: 'n.png' }, pencil: { url: 'p.png', opacity: 0.5 } } },
        { uid: 'B', url: 'board-2-B.png', newShot: false },
        { uid: 'C', url: 'board-3-C.png', newShot: true, dialogue: 'Hello' },
      ],
    });
    const { board, missing } = readStoryboarder(text, 'x', (p) => (p.includes('n.png') ? null : p));
    expect(missing).toBe(1);
    expect(label(board)).toEqual(['1A-1', '1A-2', '1B']);
    expect(placesOf(board).map((p) => [p.panel.seconds, p.panel.action, p.panel.dialogue, p.panel.layers.map((l) => [l.file, l.opacity])])).toEqual([
      [
        1.5,
        'She turns.',
        '',
        [
          ['images/p.png', 0.5],
          ['', 1],
        ],
      ],
      [
        2,
        '',
        '',
        [
          ['images/board-2-B.png', 1],
          ['', 1],
        ],
      ],
      [
        2,
        '',
        'Hello',
        [
          ['images/board-3-C.png', 1],
          ['', 1],
        ],
      ],
    ]);
  });
});
