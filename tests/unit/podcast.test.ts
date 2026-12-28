import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readId3, writeId3 } from '../../src/lib/audio/id3';
import { mp3Encoder } from '../../src/lib/audio/jobs';
import { newTrack, RATE, type Timeline } from '../../src/lib/audio/timeline';
import { toEpub } from '../../src/lib/markdown-doc';
import { compare, fillTimes, type Heard, lineUp, numberSaid, sameSpeech, tokens } from '../../src/lib/podcast/align';
import { CATEGORIES } from '../../src/lib/podcast/categories';
import { acxChecks, bookChecks, showChecks, worst } from '../../src/lib/podcast/checks';
import { chaptersJson, feedGuid, readFeed, writeFeed } from '../../src/lib/podcast/feed';
import { markdownLines, readManuscript, sayAs, textLines, toChapters } from '../../src/lib/podcast/manuscript';
import { type Block, creditsFor, newItem, newProject, readProject, type Transcript } from '../../src/lib/podcast/model';
import { cleanHtml, notesHtml, toMarkdown } from '../../src/lib/podcast/notes';
import { cue, daisy, epubReadAloud, type FinishedChapter, fileName, m3u, type PackageFile, w3cAudiobook } from '../../src/lib/podcast/packages';
import { labels, website } from '../../src/lib/podcast/site';
import { captions, cutFor, findFillers, findStumbles, paragraphs, timelineWords, toSrt, toTranscriptJson, toVtt } from '../../src/lib/podcast/transcript';
import { parseXml, rootElement } from '../../src/lib/xml-scan';

const titles = (m: { chapters: { title: string }[] }) => m.chapters.map((c) => c.title);
const file = (text: string) => strToU8(text);

describe('reading manuscripts', () => {
  it('finds chapters in plain text, wrapped or not', () => {
    const text = `The Lamp\n\nBy A. Writer\n\nChapter 1\nThe Shop\n\nThe street was dark, and the old man car-\nried a lamp that nobody else could see, or\nso they said in the town.\n\nHe walked on.\n\nCHAPTER TWO\n\nMorning came.\n\nEpilogue\n\nThe end of it.`;
    const m = readManuscript('The Lamp.txt', file(text));
    expect(titles(m)).toEqual(['Beginning', 'Chapter 1', 'CHAPTER TWO', 'Epilogue']);
    expect(m.title).toBe('The Lamp');
    expect(m.chapters[1].blocks.map((b) => b.text)).toEqual([
      'Chapter 1',
      'The Shop',
      'The street was dark, and the old man carried a lamp that nobody else could see, or so they said in the town.',
      'He walked on.',
    ]);
    expect(textLines('one\ntwo\nthree').map((l) => l.text)).toEqual(['one', 'two', 'three']);
  });
  it('knows chapter headings in Indian languages', () => {
    const m = readManuscript('k.txt', file('अध्याय १\n\nएक समय की बात है।\n\nअध्याय २: वापसी\n\nवह लौट आया।'));
    expect(titles(m)).toEqual(['अध्याय १', 'अध्याय २: वापसी']);
    expect(titles(readManuscript('k.txt', file('ಅಧ್ಯಾಯ 1\n\nಒಂದು ದಿನ.\n\nಅಧ್ಯಾಯ 2\n\nಮರುದಿನ.')))).toEqual(['ಅಧ್ಯಾಯ 1', 'ಅಧ್ಯಾಯ 2']);
  });
  it('reads Markdown without its marks', () => {
    const m = readManuscript('book.md', file('# The Tide\n\n## One\n\nA *very* [long](http://x.y) walk.[^1]\n\n- first\n- second\n\n## Two\n\n> Quoted.\n\n***\n\nLast.'));
    expect(m.title).toBe('The Tide');
    expect(titles(m)).toEqual(['One', 'Two']);
    expect(m.chapters[0].blocks.map((b) => b.text)).toEqual(['One', 'A very long walk.', 'first', 'second']);
    expect(markdownLines('Title\n=====\n\ntext').map((l) => [l.level, l.text])).toEqual([
      [1, 'Title'],
      [0, 'text'],
    ]);
  });
  it('reads Word files by their heading styles', () => {
    const p = (style: string, text: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    const docx = zipSync({
      'word/document.xml': file(
        `<w:document><w:body>${p('Berschrift1', 'Eins')}${p('', 'Text &amp; mehr.')}<w:p><w:del><w:r><w:t>gone</w:t></w:r></w:del></w:p>${p('Berschrift1', 'Zwei')}${p('', 'Ende.')}</w:body></w:document>`,
      ),
      'word/styles.xml': file('<w:styles><w:style w:type="paragraph" w:styleId="Berschrift1"><w:name w:val="heading 1"/></w:style></w:styles>'),
      'docProps/core.xml': file('<cp:coreProperties><dc:title>Das Buch</dc:title><dc:creator>Autor</dc:creator></cp:coreProperties>'),
    });
    const m = readManuscript('x.docx', docx);
    expect(m).toMatchObject({ title: 'Das Buch', author: 'Autor' });
    expect(titles(m)).toEqual(['Eins', 'Zwei']);
    expect(m.chapters[0].blocks[1].text).toBe('Text & mehr.');
  });
  it('reads EPUB books in reading order, and leaves the contents page out', () => {
    const m = readManuscript('b.epub', toEpub('# Sea\n\nIt was wide.\n\n# Land\n\nIt was dry.', undefined, { title: 'Two Places', author: 'N. Obody', lang: 'en' }));
    expect(m).toMatchObject({ title: 'Two Places', author: 'N. Obody', language: 'en' });
    expect(titles(m)).toEqual(['Sea', 'Land']);
    expect(m.chapters[1].blocks.map((b) => [b.kind, b.text])).toEqual([
      ['heading', 'Land'],
      ['text', 'It was dry.'],
    ]);
  });
  it('reads untidy web pages', () => {
    const m = readManuscript(
      'p.html',
      file(
        '<html><head><title>Page</title><style>p{}</style></head><body><h1>Light</h1><p>Glows&nbsp;red<sup>1</sup> &mdash; then blue<br>and out<h1>Dark</h1><p>Nothing<script>alert(1)</script> here.',
      ),
    );
    expect(m.chapters.map((c) => c.blocks.map((b) => b.text))).toEqual([
      ['Light', 'Glows red — then blue', 'and out'],
      ['Dark', 'Nothing here.'],
    ]);
  });
  it('joins a number and its name, and says when there is no text', () => {
    expect(
      titles({
        chapters: toChapters(
          [
            { level: 1, text: 'Chapter 1' },
            { level: 1, text: 'The Road' },
            { level: 0, text: 'x' },
            { level: 1, text: 'Chapter 2' },
            { level: 0, text: 'y' },
          ],
          'B',
        ),
      }),
    ).toEqual(['Chapter 1: The Road', 'Chapter 2']);
    expect(() => readManuscript('e.txt', file('  \n '))).toThrow('no text');
    expect(() => readManuscript('e.epub', file('nope'))).toThrow('damaged');
  });
  it('says words the project’s way', () => {
    const rules = [
      { from: 'NCSM', to: 'N C S M' },
      { from: 'colonel', to: 'kernel' },
    ];
    expect(sayAs('The Colonel visited NCSM, not ncsm or colonels.', rules)).toBe('The kernel visited N C S M, not ncsm or colonels.');
  });
});

/* -------------------------------------------------------------- lining up words -- */

const hear = (text: string, start = 0): Heard[] => text.split(/\s+/).map((t, i) => ({ text: t, from: start + i * 1000, to: start + i * 1000 + 800, sure: 0.9 }));
const para = (id: string, text: string, kind: Block['kind'] = 'text'): Block => ({ id, kind, text });

describe('comparing a reading with its script', () => {
  it('sees numbers, spellings and sound-alikes as the same', () => {
    expect(numberSaid(['nineteen', 'forty', 'seven'])).toBe(1947);
    expect(numberSaid(['two', 'thousand', 'and', 'five'])).toBe(2005);
    expect(numberSaid(['21st'])).toBe(numberSaid(['twenty', 'first']));
    expect(numberSaid(['three', 'lakh', 'fifty', 'thousand'])).toBe(350000);
    expect(sameSpeech(['a', 'hundred', 'and', 'nine'], ['109'])).toBe(true);
    expect(numberSaid(['a', 'nine'])).toBeNull();
    expect(sameSpeech(['1947'], ['nineteen', 'forty', 'seven'])).toBe(true);
    expect(sameSpeech(['any', 'one'], ['anyone'])).toBe(true);
    expect(sameSpeech(['their'], ['there'])).toBe(true);
    expect(sameSpeech(['catherine'], ['katherine'])).toBe(true);
    expect(sameSpeech(['house'], ['horse'])).toBe(false);
    expect(sameSpeech(['light'], ['night'])).toBe(false);
  });
  it('finds what was left out, added, misread and said twice', () => {
    const blocks = [para('a', 'The old lamp stood by the narrow window.'), para('n', 'pause here', 'note'), para('b', 'Nobody had lit it since the war ended in 1947.')];
    const said = 'The old lamp stood by the by the window nobody had really lit it since the wall ended in nineteen forty seven';
    const r = compare(blocks, hear(said));
    expect(r.issues.map((i) => [i.kind, i.written, i.heard, i.block])).toEqual([
      ['twice', '', 'by the', 'a'],
      ['missing', 'narrow', '', 'a'],
      ['extra', '', 'really', 'b'],
      ['different', 'war', 'wall', 'b'],
    ]);
    expect(blocks[2].text.slice(r.issues[3].start, r.issues[3].end)).toBe('war');
    expect(r.match).toBeGreaterThan(0.85);
    expect(r.times.a).toEqual({ from: 0, to: 8800 });
    expect(r.times.b?.from).toBe(9000);
    expect('n' in r.times).toBe(false);
  });
  it('is quick on a long chapter, and right about it', () => {
    let seed = 9;
    const rand = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const stock = Array.from({ length: 900 }, () => Array.from({ length: 3 + Math.floor(rand() * 6) }, () => 'abcdefghijklmnoprstuvw'[Math.floor(rand() * 22)]).join(''));
    const text = Array.from({ length: 9000 }, () => stock[Math.floor(rand() ** 2 * 900)]);
    const said = text.filter((_, i) => i < 4000 || i >= 4012);
    said.splice(7000, 0, 'completely', 'new', 'words');
    const t = performance.now();
    const m = lineUp(text, said);
    expect(performance.now() - t).toBeLessThan(6000);
    let wrong = 0;
    for (let i = 0; i < 4000; i++) if (m[i] !== i) wrong++;
    for (let i = 8000; i < 9000; i++) if (m[i] !== i - 12 + 3) wrong++;
    expect(wrong).toBeLessThan(5);
  });
  it('reads words of every script, and shares out time for paragraphs nobody heard', () => {
    expect(tokens('क्या आप, २५ लोग?').map((t) => t.norm)).toEqual(['क्या', 'आप', '25', 'लोग']);
    expect(tokens("Don't—stop").map((t) => t.norm)).toEqual(['dont', 'stop']);
    const blocks = [para('a', 'One two.'), para('b', 'xxxx'), para('c', 'Three.')];
    const t = fillTimes(blocks, { a: { from: 100, to: 1000 }, b: null, c: { from: 5000, to: 6000 } }, 9000);
    expect(t.map((x) => [x.id, x.from, x.to])).toEqual([
      ['a', 100, 1000],
      ['b', 1000, 5000],
      ['c', 5000, 9000],
    ]);
  });
});

/* ------------------------------------------------------------------ transcript -- */

const wordsAt = (list: [string, number, number][]): Transcript => ({ language: 'en', words: list.map(([t, a, b]) => [t, Math.round(a * RATE), Math.round(b * RATE), 0.9] as const) });
const talk: Timeline = {
  tracks: [
    newTrack('voice', 'Asha', { id: 'A', clips: [{ id: 'c1', sound: 's1', at: 0, from: 0, length: RATE * 4, gain: 0, fadeIn: 0, fadeOut: 0 }] }),
    newTrack('voice', 'Ravi', { id: 'B', clips: [{ id: 'c2', sound: 's2', at: RATE * 4, from: RATE, length: RATE * 3, gain: 0, fadeIn: 0, fadeOut: 0 }] }),
  ],
  markers: [],
};
const heard = {
  s1: wordsAt([
    ['So,', 0.2, 0.5],
    ['um,', 0.9, 1.2],
    ['welcome', 1.5, 2.0],
    ['to', 2.05, 2.15],
    ['to', 2.2, 2.3],
    ['the', 2.35, 2.45],
    ['show.', 2.5, 3.0],
    ['Cut', 4.2, 4.5],
  ]),
  s2: wordsAt([
    ['Lost', 0.2, 0.6],
    ['Thank', 1.2, 1.5],
    ['you', 1.55, 1.7],
    ['<all>.', 1.8, 2.2],
  ]),
};

describe('the text of a timeline', () => {
  it('follows the clips', () => {
    const w = timelineWords(talk, heard);
    expect(w.map((x) => x.text).join(' ')).toBe('So, um, welcome to to the show. Thank you <all>.');
    expect(w[7].from / RATE).toBeCloseTo(4.2, 3);
    expect(paragraphs(w).map((p) => [p.speaker, p.words.length])).toEqual([
      ['Asha', 7],
      ['Ravi', 3],
    ]);
  });
  it('finds hesitations and stumbles, and cuts them with one pause left', () => {
    const w = timelineWords(talk, heard);
    expect(findFillers(w, 'um, uh, you know')).toEqual([[1, 2]]);
    expect(findStumbles(w)).toEqual([[3, 4]]);
    const cut = cutFor(w, 1, 2);
    // 0.4 s before and 0.3 s after: a third of a second in all stays.
    const left = cut.from / RATE - 0.5 + (1.5 - cut.to / RATE);
    expect(left).toBeCloseTo(0.35, 2);
    expect(cut.from).toBeLessThanOrEqual(w[1].from);
    expect(cut.to).toBeGreaterThanOrEqual(w[1].to);
    const tight = cutFor(w, 3, 4);
    expect(tight.from).toBeLessThanOrEqual(w[3].from);
    expect(tight.to).toBeGreaterThanOrEqual(w[3].to);
    expect(tight.to).toBeLessThanOrEqual(w[4].from);
  });
  it('breaks long sentences where they breathe', () => {
    const said =
      'She counted them, as she had as a girl, and there were still a hundred and nine. At the top the glass was white with salt. Yes. She wiped a circle clear with her sleeve and through it she saw the ship that nobody had been expecting for eleven years';
    const words = said.split(' ').map((text, i) => ({ text, from: i * 12000, to: i * 12000 + 11000, sure: 1, track: 'v', clip: 'c', speaker: 'A', sound: 's', index: i }));
    expect(captions(words).map((c) => c.text)).toEqual([
      'She counted them, as she had as a girl,',
      'and there were still a hundred and nine.',
      'At the top the glass was white with salt. Yes.',
      'She wiped a circle clear with her sleeve and through it she saw the ship',
      'that nobody had been expecting for eleven years',
    ]);
  });
  it('writes captions and transcripts apps read', () => {
    const c = captions(timelineWords(talk, heard));
    expect(c).toHaveLength(2);
    expect(toSrt(c)).toBe('1\n00:00:00,200 --> 00:00:03,000\nAsha: So, um, welcome to to the show.\n\n2\n00:00:04,200 --> 00:00:05,200\nRavi: Thank you <all>.\n');
    expect(toVtt(c)).toContain('<v Ravi>Thank you &lt;all&gt;.');
    expect(JSON.parse(toTranscriptJson(c)).segments[1]).toEqual({ speaker: 'Ravi', startTime: 4.2, endTime: 5.2, body: 'Thank you <all>.' });
  });
});

/* ------------------------------------------------------------------------ feed -- */

const show = () => {
  const p = newProject('podcast', {
    title: 'Light & Sound',
    description: 'About *museums*.\n\n[Site](https://example.org)',
    author: 'Asha',
    email: 'a@example.org',
    category: 'Science',
    subcategory: 'Physics',
    address: 'https://pod.example.org/show/',
    copyright: '© 2026 Asha',
    items: [],
  });
  p.items = [
    newItem('episode', 'How dynamos work', 'podcast', { number: 1, date: '2026-12-20T06:30:00.000Z', guid: 'g-1', notes: 'Hello **you**' }),
    newItem('episode', 'Old one', 'podcast', {
      number: 2,
      season: 1,
      date: '2026-12-24T06:30:00.000Z',
      guid: 'g-2',
      people: [{ name: 'Ravi', role: 'guest' }],
      remote: { url: 'https://old.example/x.mp3?a=1&b=2', bytes: 123, type: 'audio/mpeg', seconds: 61 },
    }),
    newItem('episode', 'Not ready', 'podcast', { draft: true }),
  ];
  return p;
};
const files = (p: ReturnType<typeof show>) => ({
  [p.items[0].id]: { audio: 'audio/01 dynamo.mp3', bytes: 1000, seconds: 60.4, type: 'audio/mpeg', chapters: 'chapters/01.json', transcripts: [{ path: 'transcripts/01.vtt', type: 'text/vtt' }] },
});

describe('the podcast feed', () => {
  it('gives a show the id the namespace asks for', () => {
    expect(feedGuid('https://mp3s.nashownotes.com/pc20rss.xml')).toBe('917393e3-1b1e-5cef-ace4-edaa54e1f810');
    expect(feedGuid('podnews.net/rss')).toBe('9b024349-ccf0-5f69-a609-6b82873eab3c');
  });
  it('is written with what directories ask, newest first, and reads back', () => {
    const p = show();
    const xml = writeFeed(p, files(p), 'cover.jpg', new Date('2026-12-26T00:00:00Z'));
    const root = rootElement(parseXml(xml));
    expect(root?.name).toBe('rss');
    expect(xml.indexOf('Old one')).toBeLessThan(xml.indexOf('How dynamos work'));
    expect(xml).not.toContain('Not ready');
    expect(xml).toContain('<enclosure url="https://pod.example.org/show/audio/01%20dynamo.mp3" length="1000" type="audio/mpeg"/>');
    expect(xml).toContain('<pubDate>Sun, 20 Dec 2026 06:30:00 GMT</pubDate>');
    expect(xml).toContain('<itunes:category text="Science"><itunes:category text="Physics"/></itunes:category>');
    expect(xml).toContain('<podcast:transcript url="https://pod.example.org/show/transcripts/01.vtt" type="text/vtt" rel="captions"/>');
    expect(xml).toContain('<title>Light &amp; Sound</title>');
    const back = readFeed(xml);
    expect(back).toMatchObject({
      title: 'Light & Sound',
      author: 'Asha',
      email: 'a@example.org',
      category: 'Science',
      subcategory: 'Physics',
      copyright: '© 2026 Asha',
      guid: feedGuid('pod.example.org/show/feed.xml'),
      language: 'en',
    });
    expect(back.items.map((i) => [i.title, i.guid, i.number, i.season])).toEqual([
      ['Old one', 'g-2', 2, 1],
      ['How dynamos work', 'g-1', 1, null],
    ]);
    expect(back.items[0].remote).toEqual({ url: 'https://old.example/x.mp3?a=1&b=2', bytes: 123, type: 'audio/mpeg', seconds: 61 });
    expect(back.items[0].people).toEqual([{ name: 'Ravi', role: 'guest' }]);
    expect(back.items[1].notes).toBe('Hello **you**');
    expect(() => readFeed('<html/>')).toThrow('not a podcast feed');
  });
  it('keeps show notes to tags that are safe', () => {
    expect(notesHtml('# Big\n\nHi <script>alert(1)</script><img src=x onerror=1> [a](javascript:1) [b](https://b.c)')).toBe('<h3>Big</h3>\n<p>Hi  <a>a</a> <a href="https://b.c">b</a></p>');
    expect(cleanHtml('<p>open <b>bold')).toBe('<p>open <b>bold</b></p>');
    expect(toMarkdown('<p>See <a href="https://x.y">this</a></p><ul><li>one</li></ul>')).toBe('See [this](https://x.y)\n\n- one');
  });
  it('has Apple’s categories', () => {
    expect(Object.keys(CATEGORIES)).toHaveLength(19);
    expect(Object.values(CATEGORIES).flat()).toHaveLength(91);
  });
  it('writes chapters for apps', () => {
    expect(JSON.parse(chaptersJson([{ title: 'Intro', start: 0, end: 12.3456 }]))).toEqual({ version: '1.2.0', chapters: [{ startTime: 0, title: 'Intro', endTime: 12.346 }] });
  });
});

describe('checks', () => {
  const l = { integrated: -19, shortTerm: -17, momentary: -15, range: 5, samplePeak: -3.4, truePeak: -3.2, rms: -20.1, noiseFloor: -66, seconds: 600 };
  it('know the audiobook rules', () => {
    expect(worst(acxChecks(l, 1, 3))).toBe('ok');
    expect(acxChecks({ ...l, rms: -25, truePeak: -1, noiseFloor: -50, seconds: 7300 }, 0, 8).every((c) => c.level === 'bad')).toBe(true);
    const p = newProject('audiobook', { title: 'T', author: 'A', narrator: 'N' });
    expect(bookChecks(p, null).find((c) => c.title === 'Chapters')?.level).toBe('bad');
    p.sounds.s = { name: 'x', channels: 1, frames: 10, how: 'spoken' };
    p.items[1].timeline.tracks[0].clips = [{ id: 'c', sound: 's', at: 0, from: 0, length: 10, gain: 0, fadeIn: 0, fadeOut: 0 }];
    expect(bookChecks(p, { width: 2400, height: 2400 }).find((c) => c.title === 'Narration')?.level).toBe('bad');
  });
  it('know the podcast rules', () => {
    const p = show();
    p.items = p.items.slice(1, 2);
    const good = showChecks(p, { width: 3000, height: 3000, bytes: 400_000, type: 'image/jpeg' });
    expect(good.filter((c) => c.level === 'bad')).toEqual([]);
    p.address = '';
    p.category = 'Nope';
    p.items[0].title = 'Episode 4: x';
    const bad = showChecks(p, { width: 3000, height: 2000, bytes: 1, type: 'image/webp' });
    expect(bad.filter((c) => c.level === 'bad').map((c) => c.title)).toEqual(['Category', 'Address', 'Cover']);
    expect(bad.some((c) => c.title === 'Titles')).toBe(true);
  });
});

/* -------------------------------------------------------------------- packages -- */

const book = () =>
  newProject('audiobook', {
    title: 'The Lamp & the Sea',
    author: 'A. Writer',
    narrator: 'N. Reader',
    publisher: 'Museum Press',
    year: '2026',
    copyright: '© 2026 A. Writer',
    description: 'A *short* book.',
  });
const chapters: FinishedChapter[] = [
  { id: '1', title: 'Opening credits', audio: 'audio/01.mp3', seconds: 2, script: [] },
  {
    id: '2',
    title: 'Chapter 1 <One>',
    audio: 'audio/02.mp3',
    seconds: 3,
    script: [
      { block: para('h', 'Chapter 1 <One>', 'heading'), from: 0, to: RATE },
      { block: para('p', 'It was dark & quiet.'), from: RATE, to: RATE * 2.5 },
      { block: para('q', 'ಮರುದಿನ ಬೆಳಕಾಯಿತು.'), from: RATE * 2.5, to: RATE * 3 },
    ],
  },
];

async function silentMp3(seconds: number): Promise<Uint8Array> {
  const e = await mp3Encoder(readFileSync(join(process.cwd(), 'node_modules/wasm-media-encoders/wasm/mp3.wasm')), 1, 64);
  const x = Float32Array.from({ length: seconds * RATE }, (_, i) => 0.1 * Math.sin(i / 20));
  return new Uint8Array(Buffer.concat([e.encode([x]), e.end()]));
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('finished books', () => {
  it('EPUB that reads along passes the official checker', async () => {
    const out = epubReadAloud(book(), chapters, { path: 'cover.png', type: 'image/png' }, new Date('2026-12-26T10:00:00Z'));
    for (const f of out) if (/\.(xhtml|smil|opf|xml)$/.test(f.path)) expect(rootElement(parseXml(f.data as string)), f.path).toBeTruthy();
    const checker = '/usr/share/java/epubcheck.jar';
    if (!existsSync(checker)) return;
    const dir = mkdtempSync(join(tmpdir(), 'bt-epub-'));
    const zip: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
    for (const f of out) zip[f.path] = [typeof f.data === 'string' ? file(f.data) : f.data, { level: f.path === 'mimetype' ? 0 : 6 }];
    zip['OEBPS/cover.png'] = [new Uint8Array(PNG), { level: 0 }];
    zip['OEBPS/audio/01.mp3'] = [await silentMp3(2), { level: 0 }];
    zip['OEBPS/audio/02.mp3'] = [await silentMp3(3), { level: 0 }];
    writeFileSync(join(dir, 'b.epub'), zipSync(zip));
    let said = '';
    try {
      said = execFileSync('sh', ['-c', 'java -jar "$1" "$2" 2>&1', 'sh', checker, join(dir, 'b.epub')], { encoding: 'utf8' });
    } catch (error) {
      said = String((error as { stdout?: string }).stdout);
    }
    rmSync(dir, { recursive: true, force: true });
    expect(said).toContain('No errors or warnings detected');
  }, 60_000);

  it('DAISY book is whole: every link leads somewhere and the times add up', () => {
    const out = daisy(book(), chapters, new Date('2026-12-26T10:00:00Z'));
    const byPath = new Map(out.map((f: PackageFile) => [f.path, String(f.data)]));
    expect([...byPath.keys()].sort()).toEqual(['0001.smil', '0002.smil', 'master.smil', 'ncc.html', 'text.html']);
    const ids = (t: string) => new Set([...t.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const [path, text] of byPath) {
      expect(rootElement(parseXml(text)), path).toBeTruthy();
      for (const [, href] of text.matchAll(/(?:href|src)="([^"]+)"/g)) {
        if (href.endsWith('.mp3')) continue;
        const [f, id] = href.split('#');
        expect(byPath.has(f), `${path} -> ${href}`).toBe(true);
        if (id) expect(ids(byPath.get(f) ?? '').has(id), `${path} -> ${href}`).toBe(true);
      }
    }
    expect(byPath.get('ncc.html')).toContain('content="0:00:05"');
    expect(byPath.get('0002.smil')).toContain('<meta name="ncc:totalElapsedTime" content="0:00:02.000"/>');
    expect(byPath.get('ncc.html')).toContain('<meta name="ncc:files" content="7"/>');
  });

  it('W3C audiobook lists every chapter', () => {
    const out = w3cAudiobook(book(), chapters, { path: 'cover.jpg', type: 'image/jpeg' }, new Date('2026-12-26T10:00:00Z'));
    const m = JSON.parse(String(out[0].data));
    expect(m).toMatchObject({ type: 'Audiobook', name: 'The Lamp & the Sea', duration: 'PT5S', author: { name: 'A. Writer' }, readBy: { name: 'N. Reader' } });
    expect(m.readingOrder).toHaveLength(2);
    expect(m.resources.map((r: { rel: string }) => r.rel)).toEqual(['contents', 'cover']);
  });

  it('names files for shops, and writes lists for players', () => {
    expect(fileName(3, 'Chapter 3: The Café — at Night')).toBe('03-Chapter-3-The-Cafe-at-Night');
    expect(fileName(7, 'अध्याय')).toBe('07');
    expect(fileName(7, 'x', 120)).toBe('007-x');
    expect(m3u([{ title: 'One', audio: '01.mp3', seconds: 61.6 }], 'B')).toBe('#EXTM3U\n#PLAYLIST:B\n#EXTINF:62,One\n01.mp3\n');
    expect(
      cue(book(), 'b.mp3', 'MP3', [
        { title: 'A "b"', start: 0 },
        { title: 'C', start: 61.5 },
      ]),
    ).toContain('INDEX 01 01:01:38');
  });

  it('MP3 tags carry chapters and cover that FFmpeg reads', async () => {
    const tags = writeId3({
      title: 'ಬೆಳಕು',
      artist: 'Asha',
      album: 'Light & Sound',
      year: '2026',
      track: '1/2',
      language: 'kn',
      comment: 'Hi — there',
      cover: { type: 'image/png', bytes: new Uint8Array(PNG) },
      chapters: [
        { title: 'Intro', start: 0, end: 1500 },
        { title: 'भाग', start: 1500, end: 3000, url: 'https://x.y/z' },
      ],
    });
    const back = readId3(tags);
    expect(back).toMatchObject({ title: 'ಬೆಳಕು', artist: 'Asha', album: 'Light & Sound', size: tags.length });
    expect(back?.chapters).toEqual([
      { title: 'Intro', start: 0, end: 1500, url: undefined },
      { title: 'भाग', start: 1500, end: 3000, url: 'https://x.y/z' },
    ]);
    expect(Buffer.from(back?.cover?.bytes ?? []).equals(PNG)).toBe(true);
    if (!existsSync('/usr/bin/ffprobe')) return;
    const dir = mkdtempSync(join(tmpdir(), 'bt-id3-'));
    writeFileSync(join(dir, 'a.mp3'), Buffer.concat([tags, await silentMp3(3)]));
    const said = JSON.parse(execFileSync('/usr/bin/ffprobe', ['-v', 'error', '-show_format', '-show_chapters', '-show_streams', '-of', 'json', join(dir, 'a.mp3')], { encoding: 'utf8' }));
    rmSync(dir, { recursive: true, force: true });
    expect(said.format.tags).toMatchObject({ title: 'ಬೆಳಕು', artist: 'Asha', album: 'Light & Sound' });
    expect(said.chapters.map((c: { tags: { title: string } }) => c.tags.title)).toEqual(['Intro', 'भाग']);
    expect(said.streams.some((s: { codec_name: string }) => s.codec_name === 'png')).toBe(true);
  });
});

describe('projects', () => {
  it('come back whole from storage, also from an older version', () => {
    const p = newProject('audiobook', { title: 'X', author: 'A', narrator: 'B', copyright: '© 2026 A' });
    expect(readProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
    const old = JSON.parse(JSON.stringify(p));
    delete old.pads;
    delete old.items[0].people;
    delete old.items[0].timeline.tracks[0].duck;
    expect(readProject(old)?.items[0].timeline.tracks[0].duck).toBe(0);
    expect(readProject({ v: 2 })).toBeNull();
    expect(creditsFor(p, 'opening').map((b) => b.text)).toEqual(['X.', 'Written by A. Narrated by B.']);
    expect(creditsFor(p, 'closing').at(-1)?.text).toBe('The End.');
  });
});

/* -------------------------------------------------------------------- the website -- */

describe('the finished website', () => {
  const said = (text: string) => [
    { speaker: 'A', track: 'v', from: RATE, to: 2 * RATE, words: [{ text, from: RATE, to: 2 * RATE, sure: 1, track: 'v', speaker: 'A', clip: 'c', sound: 's', index: 0 }] },
  ];
  it('gives an audio guide its numbers, its text and labels', () => {
    const p = newProject('guide', {
      title: 'Engine <Hall>',
      address: 'https://vitm.example/hall',
      items: [newItem('stop', 'The dynamo', 'guide', { number: 7 }), newItem('stop', 'No number', 'guide')],
    });
    const items = p.items.map((item) => ({ item, audio: `MP3/${item.title}.mp3`, seconds: 61, chapters: [], transcript: said('It "turns" & hums.') }));
    const files = Object.fromEntries(website(p, items, 'cover.jpg', { keypad: true, feed: false }).map((f) => [f.path, f.data as string]));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['index.html', 'style.css', 'player.js', 'sw.js', 'manifest.webmanifest']));
    expect(files['index.html']).toContain('data-number="7"');
    expect(files['index.html']).toContain('data-audio="MP3/The%20dynamo.mp3"');
    expect(files['index.html']).toContain('<details class="transcript">');
    expect(files['index.html']).toContain('It &quot;turns&quot; &amp; hums.');
    expect(files['index.html']).not.toContain('<Hall>');
    expect(files['sw.js']).toContain('MP3/The%20dynamo.mp3');
    const codes: string[] = [];
    const page = labels(p, p.items, p.address, (text) => {
      codes.push(text);
      return '<svg></svg>';
    });
    expect(codes).toEqual(['https://vitm.example/hall/?n=7']);
    expect(page).toContain('<b>7</b><h2>The dynamo</h2>');
    expect(page).toContain('Labels for Engine &lt;Hall&gt;');
  });
  it('gives every episode a page with its notes, chapters and transcript', () => {
    const p = show();
    const marks = [
      { title: 'Start', start: 0, end: 30 },
      { title: 'The coil', start: 30, end: 60 },
    ];
    const files = Object.fromEntries(
      website(p, [{ item: p.items[0], audio: 'audio/01.mp3', seconds: 60, page: 'episodes/one.html', chapters: marks, transcript: said('Hello.') }], null, { keypad: false, feed: true }).map((f) => [
        f.path,
        f.data as string,
      ]),
    );
    expect(files['index.html']).toContain('href="episodes/one.html"');
    expect(files['index.html']).toContain('application/rss+xml');
    const one = files['episodes/one.html'];
    expect(one).toContain('data-audio="../audio/01.mp3"');
    expect(one).toContain('Hello <strong>you</strong>');
    expect(one).toContain('data-at="30.00"');
    expect(one).toContain('<h2>Transcript</h2>');
    expect(one).toContain('href="../style.css"');
    // Nothing is loaded from anywhere else.
    expect(
      Object.values(files)
        .join('')
        .match(/(?:src|href)="https?:[^"]*\.(?:js|css|woff2?)"/g),
    ).toBeNull();
  });
});
