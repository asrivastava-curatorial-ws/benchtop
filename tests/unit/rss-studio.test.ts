import { describe, expect, test } from 'vitest';
import { checkFeed } from '../../src/lib/rss/check';
import { parseDate, rfc822, rfc3339 } from '../../src/lib/rss/dates';
import { addressOf, feedsOnPage, knownFeeds } from '../../src/lib/rss/find';
import { slugOf } from '../../src/lib/rss/model';
import { readOpml, writeOpml } from '../../src/lib/rss/opml';
import { noRules, pageItems, pageText, suggestRules } from '../../src/lib/rss/page';
import { parseFeed, plain } from '../../src/lib/rss/read';
import { readable } from '../../src/lib/rss/readable';
import { arrive, choose, due, newLibrary, newSubscription, searchFor, unreadCounts } from '../../src/lib/rss/reader';
import { newWritten, toAtom, toJsonFeed, toRss } from '../../src/lib/rss/write';

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:x="http://purl.org/dc/elements/1.1/"
 xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:media="http://search.yahoo.com/mrss/">
<channel><title>Museum &amp; News</title><link>https://m.example/</link><description>What&nbsp;is on</description>
<item><title><![CDATA[Tesla coil <b>show</b>]]></title><link>/shows/tesla?utm_source=rss</link>
  <guid isPermaLink="false">a1</guid><pubDate>Fri, 25 Dec 2026 10:30:00 +0530</pubDate><x:creator>Asha</x:creator>
  <category>Shows</category><description>Short</description><content:encoded><![CDATA[<p>Long &amp; full</p>]]></content:encoded>
  <enclosure url="https://m.example/a.mp3" length="1200" type="audio/mpeg"/><itunes:image href="/a.jpg"/></item>
<item><title>R & D open day</title><guid>https://m.example/open</guid><description>Come & see &hellip;</description></item>
</channel></rss>`;

const ATOM = `<?xml version="1.0"?>
<a:feed xmlns:a="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><a:title type="html">Videos &amp;amp; more</a:title>
<a:link rel="self" href="https://v.example/feed"/><a:link href="https://v.example/"/>
<a:entry><a:id>yt:1</a:id><a:title>Pendulum</a:title><a:link rel="alternate" href="https://v.example/1"/>
<a:author><a:name>Ravi</a:name></a:author><a:published>2026-12-24T08:00:00+00:00</a:published>
<a:content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Swings<br/>back</p></div></a:content>
<media:group><media:thumbnail url="https://v.example/1.jpg"/><media:content url="https://v.example/1.mp4" type="video/mp4"/></media:group></a:entry>
</a:feed>`;

const iso = (n: number | null) => (n === null ? null : rfc3339(n));

describe('reading feeds', () => {
  test('RSS with extensions and mistakes', () => {
    const f = parseFeed(RSS, 'https://m.example/feed.xml');
    expect([f.kind, f.title, f.description, f.items.length]).toEqual(['rss', 'Museum & News', 'What is on', 2]);
    const [a, b] = f.items;
    expect(a).toMatchObject({
      title: 'Tesla coil show',
      link: 'https://m.example/shows/tesla?utm_source=rss',
      id: 'a1',
      author: 'Asha',
      summary: 'Short',
      content: '<p>Long &amp; full</p>',
      image: 'https://m.example/a.jpg',
      categories: ['Shows'],
    });
    expect(iso(a.date)).toBe('2026-12-25T05:00:00Z');
    expect(a.enclosures).toEqual([{ url: 'https://m.example/a.mp3', kind: 'audio/mpeg', length: 1200 }]);
    expect(b).toMatchObject({ title: 'R & D open day', link: 'https://m.example/open' });
    expect(plain(b.content)).toBe('Come & see …');
  });
  test('Atom, RDF and JSON Feed', () => {
    const f = parseFeed(ATOM, 'https://v.example/feed');
    expect([f.title, f.link]).toEqual(['Videos & more', 'https://v.example/']);
    expect(f.items[0]).toMatchObject({ id: 'yt:1', link: 'https://v.example/1', author: 'Ravi', content: '<p>Swings<br>back</p>', image: 'https://v.example/1.jpg' });
    expect(f.items[0].enclosures[0].kind).toBe('video/mp4');
    const rdf = parseFeed(
      '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel rdf:about="x"><title>Old</title></channel><item rdf:about="1"><title>One</title><link>https://o.example/1</link><dc:date>2005-02-03</dc:date></item></rdf:RDF>',
      'https://o.example/rss',
    );
    expect([rdf.kind, rdf.items[0].title, iso(rdf.items[0].date)]).toEqual(['rdf', 'One', '2005-02-03T00:00:00Z']);
    const j = parseFeed(
      '{"version":"https://jsonfeed.org/version/1.1","title":"J","items":[{"id":7,"content_text":"a < b","url":"/7","tags":["t"],"attachments":[{"url":"/7.mp3","mime_type":"audio/mpeg","size_in_bytes":9}]}]}',
      'https://j.example/feed.json',
    );
    expect(j.items[0]).toMatchObject({ id: '7', link: 'https://j.example/7', content: 'a &lt; b', title: 'a < b' });
    expect(() => parseFeed('<!doctype html><html><body>hi</body></html>')).toThrow('web page');
    expect(() => parseFeed('{"a":1}')).toThrow('JSON');
    expect(() => parseFeed('')).toThrow();
  });
  test('dates in many forms', () => {
    for (const [text, want] of [
      ['Fri, 25 Dec 2026 10:30:00 IST', '2026-12-25T05:00:00Z'],
      ['25 Dec 26 23:59 EST', '2026-12-26T04:59:00Z'],
      ['2026-12-25T10:30:00.123+05:30', '2026-12-25T05:00:00Z'],
      ['2026-12-25 10:30', '2026-12-25T10:30:00Z'],
      ['2024-02-29', '2024-02-29T00:00:00Z'],
      ['March 5, 2026', '2026-03-05T00:00:00Z'],
      ['5th March 2026', '2026-03-05T00:00:00Z'],
      ['05/03/2026', '2026-03-05T00:00:00Z'],
      ['Mar 5, 2026 4:05 pm', '2026-03-05T16:05:00Z'],
      ['12-Aug-2025', '2025-08-12T00:00:00Z'],
      ['Thursday, 1 January 1970 00:00:01 GMT', '1970-01-01T00:00:01Z'],
    ])
      expect(iso(parseDate(text)), text).toBe(want);
    for (const text of ['', 'yesterday', '32 March 2026', '2026-13-01', '31 June 2026', 'soon 2026']) expect(parseDate(text), text).toBeNull();
    expect(rfc822(1_798_174_800_000)).toBe('Fri, 25 Dec 2026 05:00:00 GMT');
  });
});

describe('writing feeds', () => {
  const feed = newWritten({
    title: 'Notes & News',
    link: 'https://n.example/',
    description: 'What we do',
    author: 'Asha Rao',
    email: 'asha@n.example',
    image: 'https://n.example/logo.png',
    items: [
      {
        id: 'https://n.example/1',
        title: 'Mix <1>',
        link: 'https://n.example/1',
        date: 1_798_174_800_000,
        author: 'Ravi',
        summary: 'In short',
        content: '<p>a ]]> b &amp; c</p>',
        categories: ['Night & day'],
        enclosures: [{ url: 'https://n.example/1.mp3', kind: 'audio/mpeg', length: 1234 }],
        image: 'https://n.example/1.jpg',
      },
      { id: 'two', title: 'Two', link: '', date: null, author: '', summary: '', content: '<p>Only text</p>', categories: [], enclosures: [], image: '' },
    ],
  });
  test('what is written can be read back, and has no mistakes', () => {
    for (const [name, text] of [
      ['rss', toRss(feed, { self: 'https://n.example/feed.xml', now: 1_798_180_000_000 })],
      ['atom', toAtom(feed, { self: 'https://n.example/feed.atom', now: 1_798_180_000_000 })],
      ['json', toJsonFeed(feed, { self: 'https://n.example/feed.json' })],
    ] as const) {
      const back = parseFeed(text, 'https://n.example/');
      expect([back.kind, back.title, back.link, back.image], name).toEqual([name, 'Notes & News', 'https://n.example/', 'https://n.example/logo.png']);
      expect(back.items[0], name).toMatchObject({
        id: 'https://n.example/1',
        title: 'Mix <1>',
        link: 'https://n.example/1',
        date: 1_798_174_800_000,
        author: 'Ravi',
        content: '<p>a ]]> b &amp; c</p>',
        categories: ['Night & day'],
        enclosures: [{ url: 'https://n.example/1.mp3', kind: 'audio/mpeg', length: 1234 }],
      });
      expect(back.items[1].content, name).toBe('<p>Only text</p>');
      expect(
        checkFeed(text, { now: 1_798_200_000_000 }).findings.filter((f) => f.level !== 'note'),
        name,
      ).toEqual([]);
    }
  });
});

describe('checking feeds', () => {
  const said = (text: string, options = {}) => checkFeed(text, { now: 1_798_200_000_000, ...options }).findings.map((f) => `${f.level} ${f.line}: ${f.message}`);
  test('RSS', () => {
    const list = said(`<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
<channel><title>T</title><link>example.org</link><language>English</language>
<pubDate>2026-12-25</pubDate><itunes:image href="cover.gif"/>
<item><title>A &amp;amp; B</title><guid>7</guid><pubDate>Mon, 25 Dec 2026 10:00:00 GMT</pubDate><author>Asha</author><enclosure url="a.mp3" type="audio/mpeg"/></item>
<item><title>C</title><guid>7</guid><description><p>Hi</p></description><mood>ok</mood></item>
<item><link>https://e.example/</link></item></channel></rss>`);
    const has = (start: string) =>
      expect(
        list.some((l) => l.startsWith(start)),
        `${start}\n${list.join('\n')}`,
      ).toBe(true);
    has('error 2: The channel has no <description>');
    has("error 2: The channel's <link> is not a whole address: “example.org”");
    has('error 2: “English” is no language code');
    has('error 3: The channel’s <pubDate> is not a date as RSS writes it');
    has('error 4: The <pubDate> of “A & B” names the wrong day of the week: 25 Dec 2026 is a Fri');
    has('warning 4: The title of “A & B” is escaped twice');
    has('error 4: The <guid> of “A & B” is not an address');
    has('error 4: The <enclosure> of “A & B” has no length');
    has('error 4: The <enclosure> of “A & B” needs a whole address');
    has('warning 4: The <author> of “A & B” is no e-mail address');
    has('error 5: Two items have the same <guid> “7”');
    has('error 5: The text of “C” has tags in its <description>');
    has('error 5: <mood> is no element of an RSS item');
    has('error 6: An item has neither <title> nor <description>');
    has('error 2: Podcast: there is no category');
    has('warning 3: Podcast: the cover should be a JPEG or PNG');
  });
  test('Atom, JSON Feed, and what is no feed', () => {
    const atom = said(
      '<feed xmlns="http://www.w3.org/2005/Atom"><title>T</title><id>x</id><updated>today</updated><entry><title>E</title><id>urn:1</id><updated>2026-12-25T00:00:00Z</updated><content><p>x</p></content></entry></feed>',
    );
    expect(atom.join('\n')).toMatch(/The feed's <id> has to be an address[\s\S]*The feed's <updated> is not a date[\s\S]*“E” has no <author>[\s\S]*is of type text, but has tags/);
    const json = said('{"version":"1","items":[{"content_text":"x"}]}').join('\n');
    for (const part of ['“version” has to be', 'The feed has no “title”', 'Item 1 has no “id”']) expect(json).toContain(part);
    expect(said('<html><body>x</body></html>').join('\n')).toContain('This is a web page');
    expect(said('<rss version="2.0"><channel><title>A & B</title></channel></rss>').join('\n')).toContain('An “&” stands alone');
    expect(said('<?xml version="1.0"?><rss version="2.0"/>', { type: 'text/html; charset=utf-8' }).join('\n')).toContain('The server says this is “text/html”');
  });
});

describe('finding feeds', () => {
  test('on a page, for known sites, and in what is typed', () => {
    const html = `<html><head><link rel="alternate" type="application/rss+xml" title="News" href="/feed/"><link rel="alternate" type="application/json" href="/wp-json/x">
      <link rel="alternate" hreflang="hi" href="/hi"></head><body><a href="/rss.xml">RSS</a><a href="/about">About</a><a href="https://o.example/blog/atom.xml">Blog</a></body></html>`;
    expect(feedsOnPage(html, 'https://m.example/x').map((f) => [f.url, f.how])).toEqual([
      ['https://m.example/feed/', 'named by the page'],
      ['https://m.example/rss.xml', 'linked on the page'],
      ['https://o.example/blog/atom.xml', 'linked on the page'],
    ]);
    expect(knownFeeds('https://github.com/denoland/deno/issues').map((f) => f.url)).toContain('https://github.com/denoland/deno/releases.atom');
    expect(knownFeeds('https://www.youtube.com/channel/UCabc')[0].url).toBe('https://www.youtube.com/feeds/videos.xml?channel_id=UCabc');
    expect(knownFeeds('https://en.wikipedia.org/wiki/Difference_engine')[0].url).toBe('https://en.wikipedia.org/w/index.php?title=Difference_engine&action=history&feed=atom');
    expect([addressOf('example.org/feed'), addressOf('feed:https://a.example/x'), addressOf('feed://a.example/x'), addressOf('two words')]).toEqual([
      'https://example.org/feed',
      'https://a.example/x',
      'https://a.example/x',
      '',
    ]);
  });
  test('OPML goes out and comes back', () => {
    const list = [
      { title: 'A & B', url: 'https://a.example/f?x=1&y=2', home: 'https://a.example/', folder: 'Science' },
      { title: 'C', url: 'https://c.example/f', home: '', folder: '' },
    ];
    expect(readOpml(writeOpml('Mine', list))).toEqual([list[1], list[0]]);
    expect(readOpml('<opml><body><outline text="X"><outline text="Y"><outline text="F" xmlURL="https://f.example/"/></outline></outline></body></opml>')).toEqual([
      { title: 'F', url: 'https://f.example/', home: '', folder: 'X / Y' },
    ]);
    expect(() => readOpml('<html/>')).toThrow('not an OPML file');
  });
});

const card = (n: number) =>
  `<div class="card col-md-4"><img src="/i${n}.jpg"><h3 class="card-title"><a href="/news/${n}">Number ${n}: a new gallery opens</a></h3><span class="post-date">${n} December 2026</span><p>Visitors can see gallery ${n} from today.</p></div>`;
const PAGE = `<html><head><title>News of the museum</title></head><body><nav><ul><li><a href="/a">About the museum</a></li><li><a href="/b">Before you visit us</a></li><li><a href="/c">Contact the museum</a></li></ul></nav>
<main><div class="row">${card(9)}${card(8)}${card(7)}</div><div class="row">${card(6)}${card(5)}</div></main><footer><a href="/x">Privacy</a></footer></body></html>`;

describe('pages without a feed', () => {
  test('its lists are found by themselves', () => {
    const [best] = suggestRules(PAGE, 'https://m.example/news');
    expect(best.rules).toMatchObject({ item: 'div.card', title: 'h3', date: '[class*="date"]', summary: 'p', image: 'img' });
    expect(best.items).toHaveLength(5);
    expect(best.items[0]).toMatchObject({
      title: 'Number 9: a new gallery opens',
      link: 'https://m.example/news/9',
      content: 'Visitors can see gallery 9 from today.',
      image: 'https://m.example/i9.jpg',
    });
    expect(iso(best.items[0].date)).toBe('2026-12-09T00:00:00Z');
  });
  test('items by selector, and mistakes in plain words', () => {
    expect(pageItems(PAGE, 'https://m.example/', noRules({ item: '.row > .card' })).items.map((i) => i.title.slice(0, 8))).toEqual(['Number 9', 'Number 8', 'Number 7', 'Number 6', 'Number 5']);
    expect(() => pageItems(PAGE, '', noRules())).toThrow('Say which part');
    expect(() => pageItems(PAGE, '', noRules({ item: 'div[' }))).toThrow('cannot be used');
    expect(pageText('<body><nav>Menu</nav><main><h1>Hours</h1><p>10 to <b>6</b></p><script>x</script></main></body>', 'main')).toBe('Hours\n10 to 6');
  });
  test('the article is taken out of its page', () => {
    const text = 'The engine was built in 1903, and it ran, with short pauses, for sixty years in a mill near the river. ';
    const got = readable(
      `<html><head><meta property="og:title" content="The old engine"><script type="application/ld+json">{"@type":"NewsArticle","author":{"name":"Asha Rao"}}</script></head><body><div class="menu"><a href="/1">One</a></div>
      <div id="wrap"><article class="post-body"><h1>The old engine</h1><p class="x" onclick="a()">${text.repeat(3)}</p><div class="share-buttons"><a href="#">Share</a></div><p>${text.repeat(2)}<a href="/mill">The mill</a></p><img data-src="/e.jpg" src="data:x"></article>
      <div class="related-posts"><a href="/2">Another story about something else</a></div></div></body></html>`,
      'https://m.example/a/b',
    );
    expect(got).toMatchObject({ title: 'The old engine', author: 'Asha Rao' });
    expect(got?.content).toContain('<a href="https://m.example/mill">The mill</a>');
    expect(got?.content).toContain('<img src="https://m.example/e.jpg">');
    expect(got?.content).not.toMatch(/Share|Another|onclick|class=/);
    expect(readable('<html><body><p>Too short.</p></body></html>', '')).toBeNull();
  });
});

describe('the reader', () => {
  const now = Date.UTC(2026, 11, 26, 6);
  const feed = newSubscription({ id: 'm', url: 'https://m.example/feed.xml', folder: 'Museums' });
  const library = {
    ...newLibrary(),
    feeds: [feed],
    keep: 2,
    filters: [{ id: '1', feed: '', folder: '', field: 'title' as const, how: 'word' as const, value: 'tesla', act: 'tag' as const, tag: 'electric' }],
  };
  const page = (ids: number[]) =>
    `<rss version="2.0"><channel><title>M</title><link>https://m.example/</link>${ids.map((i) => `<item><guid isPermaLink="false">${i}</guid><title>Item ${i}${i === 3 ? ' Tesla' : ''}</title><pubDate>${rfc822(Date.UTC(2026, 11, i))}</pubDate><description>Words ${i}</description></item>`).join('')}</channel></rss>`;
  test('new things arrive, old ones go, and nothing comes back', () => {
    const one = arrive(library, feed, [], {}, page([1, 2, 3]), feed.url, now);
    expect([one.added, one.heads.map((h) => h.id), one.heads[0].tags, one.feed.title]).toEqual([3, ['3', '2', '1'], ['electric'], 'M']);
    // Two are kept beside what is tagged or starred.
    const heads = one.heads.map((h) => ({ ...h, read: h.id === '2', star: h.id === '1' }));
    const two = arrive({ ...library, gone: { m: one.gone } }, one.feed, heads, one.texts, page([2, 3, 4, 5]), feed.url, now);
    expect(two.heads.map((h) => `${h.id}${h.read ? ' read' : ''}${h.star ? ' star' : ''}`)).toEqual(['5', '4', '3', '1 star']);
    expect([two.added, two.gone, Object.keys(two.texts).sort()]).toEqual([2, ['2'], ['1', '3', '4', '5']]);
    const three = arrive({ ...library, gone: { m: two.gone } }, two.feed, two.heads, two.texts, page([2, 3, 4, 5]), feed.url, now);
    expect([three.added, three.heads.length]).toEqual([0, 4]);
    expect([due(library, { ...feed, at: now - 29 * 60_000 }, now), due(library, { ...feed, at: now - 31 * 60_000 }, now), due(library, { ...feed, paused: true }, now)]).toEqual([false, true, false]);
  });
  test('lists, counts and searches', () => {
    const { heads } = arrive({ ...library, keep: 9 }, feed, [], {}, page([1, 2, 3, 4]), feed.url, now);
    const mine = heads.map((h) => ({ ...h, read: h.id === '4' }));
    const lib = { ...library, saved: [{ id: 's', name: 'S', query: 'tag:electric' }] };
    const ids = (list: { id: string }[]) => list.map((h) => h.id).join('');
    expect(ids(choose(lib, mine, { kind: 'all', id: '' }))).toBe('4321');
    expect(ids(choose(lib, mine, { kind: 'folder', id: 'Museums' }, { unread: true, oldest: true }))).toBe('123');
    expect(ids(choose(lib, mine, { kind: 'saved', id: 's' }))).toBe('3');
    expect(ids(choose(lib, mine, { kind: 'all', id: '' }, { query: '"item" -tesla after:2026-12-02' }))).toBe('42');
    expect(unreadCounts(lib, mine)).toMatchObject({ all: 3, feed: new Map([['m', 3]]), folder: new Map([['Museums', 3]]) });
    const test = searchFor('feed:m is:unread', new Map([['m', { ...feed, title: 'M' }]]));
    expect(ids(mine.filter(test))).toBe('321');
  });
  test('names for addresses', () => {
    expect([slugOf('Café & Science News!'), slugOf('ವಿಜ್ಞಾನ'), slugOf('A', ['a', 'a-2'])]).toEqual(['cafe-science-news', 'feed', 'a-3']);
  });
});

describe('codes and pages', () => {
  test('the small QR coder makes codes that are read back', async () => {
    const { qrModules, qrSource, qrSvg } = await import('../../src/lib/qr-mini');
    const { default: jsQR } = await import('jsqr');
    const read = (m: boolean[][]) => {
      const [scale, size] = [4, (m.length + 8) * 4];
      const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (m[Math.floor(y / scale) - 4]?.[Math.floor(x / scale) - 4]) pixels.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
      return jsQR(pixels, size, size)?.data;
    };
    for (const text of ['a', 'https://m.example/', 'ವಿಜ್ಞಾನ ಕೇಂದ್ರ', `https://m.example/${'news/'.repeat(12)}?a=1`, 'x'.repeat(150), 'y'.repeat(320), 'z'.repeat(660)])
      expect(read(qrModules(text)), text).toBe(text);
    expect(() => qrModules('x'.repeat(700))).toThrow('too long');
    // The text of the coder works on its own, as in a published page.
    const own = new Function(`${qrSource()} return qrSvg;`)() as (t: string) => string;
    expect(own('https://m.example/')).toBe(qrSvg('https://m.example/'));
  });
  test('a digest as an e-book, a page, an e-mail, Markdown and a table', async () => {
    const { toCsv, toEpub, toMail, toMarkdown, toPage } = await import('../../src/lib/rss/digest');
    const { strFromU8, unzipSync } = await import('fflate');
    const entry = (n: number, feed: string) => ({
      title: `Story ${n} & more`,
      feed,
      author: 'Asha',
      date: Date.UTC(2026, 11, n),
      link: `https://m.example/${n}`,
      html: `<p>Text ${n} <a data-link="https://m.example/x?a=1&amp;b=2" role="link" tabindex="0" title="t">link</a></p><img alt="Mill" data-picture="https://m.example/p.png"><img alt="" data-picture="https://m.example/gone.png">`,
      note: n === 1 ? 'Ask "them"' : '',
    });
    const d = {
      title: 'Our week',
      intro: 'Hello',
      language: 'en',
      group: 'feed' as const,
      entries: [entry(1, 'B'), entry(2, 'A'), entry(3, 'B')],
      pictures: new Map([['https://m.example/p.png', { type: 'image/png', data: new Uint8Array([1, 2, 3]) }]]),
      now: Date.UTC(2026, 11, 26),
    };
    const book = unzipSync(toEpub(d));
    expect(Object.keys(book)[0]).toBe('mimetype');
    expect(strFromU8(book['OEBPS/content.opf'])).toMatch(/<dc:title id="title">Our week<\/dc:title>[\s\S]*media-type="image\/png"/);
    const page = Object.entries(book).find(([k, v]) => k.endsWith('.xhtml') && strFromU8(v).includes('Text 3'))?.[1] as Uint8Array;
    expect(strFromU8(page)).toContain('<a href="https://m.example/x?a=1&amp;b=2">link</a></p><img src="images/1.png" alt="Mill"/>');
    expect(strFromU8(book['OEBPS/nav.xhtml'])).toMatch(/>A<\/a><ol><li>[\s\S]*Story 2 &amp; more[\s\S]*>B<\/a><ol><li>[\s\S]*Story 3[\s\S]*Story 1/);
    expect(toPage(d)).toContain('<img src="data:image/png;base64,AQID" alt="Mill">');
    const mail = toMail(d);
    expect(mail).toContain('X-Unsent: 1');
    expect(mail.split('\r\n').every((l) => l.length <= 78)).toBe(true);
    expect(toMarkdown(d, (h) => h.replace(/<[^>]+>/g, ''))).toContain('### [Story 3 & more](https://m.example/3)');
    expect(toCsv(d).split('\r\n')[3]).toBe('Story 1 & more,B,Asha,2026-12-01T00:00:00Z,https://m.example/1,Text 1 link,"Ask ""them"""');
  });
  test('choosing by clicking', async () => {
    const { itemFrom, partFrom, pickPage } = await import('../../src/lib/rss/page');
    const got = pickPage(PAGE.replace('<main>', '<main onclick="x()"><script>bad()</script>'), ['h3{color:red}']);
    expect(got.html).not.toMatch(/<script|onclick/);
    const at = (text: string) => got.element(Number(new RegExp(`data-n="(\\d+)"[^>]*>${text}`).exec(got.html)?.[1]));
    const link = at('Number 8');
    if (!link) throw new Error('no link');
    expect(itemFrom(got.doc, link)).toBe('div.card');
    expect(partFrom(got.doc, 'div.card', link)).toBe('a');
    const date = at('8 December 2026');
    expect(date && partFrom(got.doc, 'div.card', date)).toBe('span');
  });
});
