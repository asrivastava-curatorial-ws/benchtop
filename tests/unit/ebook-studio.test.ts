/** Ebook Studio: opening, changing, checking and writing books, and what comes from other formats. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { type Book, bookOf, itemAt, newItem, newMeta, openEpub, packEpub, pagesOf, plainText, putItem, relative, resolved, withCover } from '../../src/lib/ebook/book';
import { checked, FIXES, mended, modern, plainEntities } from '../../src/lib/ebook/check';
import { fromText, guessLanguage, sizeOf, toBook } from '../../src/lib/ebook/convert';
import { changeLinks, entryAt, findAll, headingPlaces, headingsOf, joined, moveEntry, renamed, replaceAll, splitAt, tocFromHeadings, unused, without } from '../../src/lib/ebook/edit';
import { opdsFeed, shelfPage, toOnePage, toText, wordsIn } from '../../src/lib/ebook/out';

const EPUBCHECK = '/usr/share/java/epubcheck.jar';
const dir = mkdtempSync(join(tmpdir(), 'bt-ebook-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
/** What the official checker says, where it is installed. */
function official(bytes: Uint8Array): string[] {
  if (!existsSync(EPUBCHECK)) return [];
  const f = join(dir, `${Math.random().toString(36).slice(2)}.epub`);
  writeFileSync(f, bytes);
  try {
    execFileSync('java', ['-jar', EPUBCHECK, f], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
    return [];
  } catch (e) {
    const { stdout, stderr } = e as { stdout: string; stderr: string };
    return `${stdout}\n${stderr}`.split('\n').filter((l) => /^(ERROR|FATAL|WARNING)/.test(l));
  }
}
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const meta = newMeta({
  title: 'Steam & Iron',
  subtitle: 'A short history',
  people: [
    { name: 'Asha Rao', role: 'aut', fileAs: 'Rao, Asha' },
    { name: 'K. Iyer', role: 'ill', fileAs: '' },
  ],
  language: 'en-IN',
  isbn: '9783161484100',
  publisher: 'VITM',
  description: 'How engines came to be <i>useful</i>.',
  subjects: ['History', 'Engines'],
  rights: 'CC BY 4.0',
  series: 'Museum guides',
  number: '2',
  date: '2026-12-27',
});
const sample = (): Book =>
  bookOf(
    meta,
    [
      { title: 'Before Watt', body: '<h1>Before Watt</h1><p>Newcomen built one in <a href="page-002.xhtml#year">1712</a>.</p><p>It was <em>thirsty</em>.</p>' },
      {
        title: 'Watt',
        body: '<h1>Watt</h1><p id="year">In 1712 came the first.</p><h2 id="cond">The condenser</h2><p>See <a href="#year">above</a> and <a href="page-001.xhtml">before</a>.</p><img src="../images/engine.png" alt="An engine"/>',
      },
      { title: 'The condenser again', body: '<h2>After</h2><p>And <a href="page-002.xhtml#cond">the condenser</a>.</p>', level: 2 },
    ],
    [{ id: '', path: 'images/engine.png', type: 'image/png', text: null, data: PNG, props: [], overlay: '' }],
  );

describe('addresses', () => {
  it('finds where they lead, and writes the way back', () => {
    expect(resolved('text/a.xhtml', '../images/a%20b.png')).toBe('images/a b.png');
    expect(resolved('text/a.xhtml', '#x')).toBe('text/a.xhtml#x');
    expect(resolved('a.xhtml', 'https://x.org/y')).toBe('https://x.org/y');
    expect(relative('text/a.xhtml', 'images/a b.png')).toBe('../images/a%20b.png');
    expect(relative('text/a.xhtml', 'text/a.xhtml#x')).toBe('#x');
    expect(relative('a.xhtml', 'text/b.xhtml#x')).toBe('text/b.xhtml#x');
    expect(relative('text/deep/a.xhtml', 'text/b.xhtml')).toBe('../b.xhtml');
  });
  it('changes them wherever they stand', () => {
    const i = newItem({ items: [] }, 'text/a.xhtml', {
      text: '<img src="../i/a.png" srcset="../i/a.png 1x, ../i/b.png 2x"/><video src="../v/a.mp4" poster="../i/a.png"/><p style="background: url(../i/a.png)">a &amp; b</p><style>x{background:url("../i/a.png")}</style><a href="https://a.b/?c=1&amp;d=2">far</a>',
    });
    const seen: string[] = [];
    changeLinks(i, (t) => {
      seen.push(t);
      return null;
    });
    expect(new Set(seen)).toEqual(new Set(['i/a.png', 'i/b.png', 'v/a.mp4']));
    const next = renamed({ ...sample(), items: [i, newItem({ items: [] }, 'i/a.png')], toc: [], spine: [] }, new Map([['i/a.png', 'pics/x y.png']]));
    expect(next.items[0].text).toBe(
      '<img src="../pics/x%20y.png" srcset="../pics/x%20y.png 1x, ../i/b.png 2x"/><video src="../v/a.mp4" poster="../pics/x%20y.png"/><p style="background: url(../pics/x%20y.png)">a &amp; b</p><style>x{background:url("../pics/x%20y.png")}</style><a href="https://a.b/?c=1&amp;d=2">far</a>',
    );
  });
});

describe('books', () => {
  it('are written and opened again with everything that is known of them', async () => {
    const book = withCover(sample(), PNG, 'image/png');
    const bytes = packEpub(book);
    expect(official(bytes)).toEqual([]);
    const again = await openEpub(bytes);
    expect({ ...again.meta, access: {}, more: [] }).toEqual({ ...meta, access: {}, more: [] });
    expect(again.spine.length).toBe(4);
    expect(again.cover).toBe('images/cover.png');
    expect(again.toc).toEqual([
      { title: 'Before Watt', href: 'text/page-001.xhtml', inside: [] },
      { title: 'Watt', href: 'text/page-002.xhtml', inside: [{ title: 'The condenser again', href: 'text/page-003.xhtml', inside: [] }] },
    ]);
    expect(again.landmarks[0]).toEqual({ type: 'cover', title: 'Cover', href: 'text/cover.xhtml' });
    expect(pagesOf(again).map((p) => p.text)).toEqual(pagesOf(book).map((p) => p.text));
    // A second time gives the same files.
    const files = (b: Uint8Array) => Object.fromEntries(Object.entries(unzipSync(b)).map(([k, v]) => [k, strFromU8(v, true).replace(/modified">[^<]+/, '')]));
    expect(files(packEpub(again))).toEqual(files(bytes));
  });
  it('of the older kind keep their contents, cover and series', async () => {
    const old = zipSync({
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>'),
      'content.opf': strToU8(
        `<?xml version="1.0"?><package version="2.0" unique-identifier="uid" xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf"><dc:title>Old &amp; good</dc:title><dc:creator opf:role="aut" opf:file-as="Rao, A">A. Rao</dc:creator><dc:contributor opf:role="bkp">calibre</dc:contributor><dc:identifier id="uid" opf:scheme="uuid">1234</dc:identifier><dc:identifier opf:scheme="ISBN">9783161484100</dc:identifier><dc:language>hi</dc:language><dc:date opf:event="publication">1999-05-01T00:00:00</dc:date><meta name="cover" content="pic"/><meta name="calibre:series" content="Set"/><meta name="calibre:series_index" content="3.0"/></metadata><manifest><item id="a" href="a.html" media-type="application/xhtml+xml"/><item id="pic" href="c.png" media-type="image/png"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/></manifest><spine toc="ncx"><itemref idref="a"/></spine></package>`,
      ),
      'a.html': strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><title>A</title></head><body><h1 id="x">एक</h1></body></html>'),
      'c.png': PNG,
      'toc.ncx': strToU8(
        '<ncx><navMap><navPoint><navLabel><text>एक</text></navLabel><content src="a.html#x"/><navPoint><navLabel><text>Under</text></navLabel><content src="a.html"/></navPoint></navPoint></navMap></ncx>',
      ),
    });
    const b = await openEpub(old);
    expect(b.meta).toMatchObject({
      title: 'Old & good',
      people: [{ name: 'A. Rao', role: 'aut', fileAs: 'Rao, A' }],
      id: '1234',
      isbn: '9783161484100',
      language: 'hi',
      date: '1999-05-01',
      series: 'Set',
      number: '3',
    });
    expect(b.cover).toBe('c.png');
    expect(b.toc).toEqual([{ title: 'एक', href: 'a.html#x', inside: [{ title: 'Under', href: 'a.html', inside: [] }] }]);
    expect(official(packEpub(mended(b, Object.keys(FIXES))))).toEqual([]);
  });
  it('that are copy-protected are refused', async () => {
    const files = unzipSync(packEpub(sample()));
    files['META-INF/encryption.xml'] = strToU8(
      '<encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OEBPS/text/page-001.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>',
    );
    await expect(openEpub(zipSync(files))).rejects.toThrow(/copy-protected/);
  });
  it('gives back the fonts that were mixed with the identifier', async () => {
    const font = Uint8Array.from({ length: 2000 }, (_, i) => (i * 7) & 255);
    font.set([0, 1, 0, 0]);
    const b = sample();
    const files = unzipSync(packEpub({ ...b, items: [...b.items, newItem(b, 'fonts/a.ttf', { data: font, text: null })] }));
    const key = new Uint8Array(await crypto.subtle.digest('SHA-1', strToU8(b.meta.id) as BufferSource));
    files['OEBPS/fonts/a.ttf'] = files['OEBPS/fonts/a.ttf'].map((v, i) => (i < 1040 ? v ^ key[i % 20] : v));
    files['META-INF/encryption.xml'] = strToU8(
      '<encryption xmlns:enc="x"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/><enc:CipherData><enc:CipherReference URI="OEBPS/fonts/a.ttf"/></enc:CipherData></enc:EncryptedData></encryption>',
    );
    const again = await openEpub(zipSync(files));
    expect(itemAt(again, 'fonts/a.ttf')?.data).toEqual(font);
  });
});

describe('changing a book', () => {
  it('splits a page, and every address follows', () => {
    const b = sample();
    const page = itemAt(b, 'text/page-002.xhtml');
    if (!page?.text) throw new Error('no page');
    const next = splitAt(b, page.id, headingPlaces(page.text, new Set([2])));
    expect(next.spine.length).toBe(4);
    const second = itemAt(next, 'text/page-002-2.xhtml');
    expect(second?.text).toContain('<title>The condenser</title>');
    expect(second?.text).toContain('See <a href="page-002.xhtml#year">above</a> and <a href="page-001.xhtml">before</a>');
    expect(itemAt(next, 'text/page-003.xhtml')?.text).toContain('href="page-002-2.xhtml#cond"');
    expect(itemAt(next, 'text/page-001.xhtml')?.text).toContain('href="page-002.xhtml#year"');
    expect(official(packEpub(next))).toEqual([]);
    // Elements that are open at the cut are closed before it and opened after it.
    const deep = putItem(b, { ...page, text: page.text.replace(/<body>[\s\S]*<\/body>/, '<body><section class="a" id="s"><div><p>One</p><p>Two</p></div></section></body>') });
    const text = itemAt(deep, page.path)?.text ?? '';
    const cut = splitAt(deep, page.id, [text.indexOf('<p>Two')]);
    expect(itemAt(cut, page.path)?.text).toContain('<section class="a" id="s"><div><p>One</p></div></section>');
    expect(itemAt(cut, 'text/page-002-2.xhtml')?.text).toContain('<section class="a"><div><p>Two</p></div></section>');
  });
  it('joins pages again, with equal ids kept apart', () => {
    const b = sample();
    const [one, two] = pagesOf(b);
    const same = putItem(b, { ...one, text: (one.text ?? '').replace('<h1>', '<h1 id="year">') });
    const next = joined(same, [one.id, two.id]);
    const text = itemAt(next, one.path)?.text ?? '';
    expect(next.spine.length).toBe(2);
    expect(text).toContain('<h1 id="year">');
    expect(text).toContain('<p id="year-2">');
    expect(text).toContain('<a href="#year-2">1712</a>');
    expect(text).toContain('<a href="#year-2">above</a>');
    expect(itemAt(next, 'text/page-003.xhtml')?.text).toContain('href="page-001.xhtml#cond"');
    expect(next.toc[1].href).toBe('text/page-001.xhtml#part-page-002-xhtml');
    expect(official(packEpub(next))).toEqual([]);
  });
  it('makes the contents from the headings', () => {
    const b = tocFromHeadings(sample(), new Set([1, 2]));
    expect(b.toc).toEqual([
      { title: 'Before Watt', href: 'text/page-001.xhtml', inside: [] },
      {
        title: 'Watt',
        href: 'text/page-002.xhtml',
        inside: [
          { title: 'The condenser', href: 'text/page-002.xhtml#cond', inside: [] },
          { title: 'After', href: 'text/page-003.xhtml', inside: [] },
        ],
      },
    ]);
    const page = pagesOf(b)[0];
    const more = tocFromHeadings(
      putItem(b, { ...page, text: (page.text ?? '').replace('</body>', '<h2>Mines <sup><a epub:type="noteref" href="#n">1</a></sup></h2><p id="n">x</p></body>') }),
      new Set([1, 2]),
    );
    expect(more.toc[0].inside).toEqual([{ title: 'Mines', href: 'text/page-001.xhtml#h-1', inside: [] }]);
    expect(pagesOf(more)[0].text).toContain('<h2 id="h-1">Mines');
    expect(headingsOf(more).length).toBe(5);
  });
  it('moves entries of the contents', () => {
    interface Entry {
      title: string;
      href: string;
      inside: Entry[];
    }
    const e = (title: string, ...inside: Entry[]): Entry => ({ title, href: title, inside });
    const list = [e('A', e('A1'), e('A2'), e('A3')), e('B')];
    const shape = (l: readonly { title: string; inside: readonly unknown[] }[]): string => l.map((x) => `${x.title}${x.inside.length ? `(${shape(x.inside as typeof l)})` : ''}`).join(' ');
    expect(shape(moveEntry(list, [1], 'up').list)).toBe('B A(A1 A2 A3)');
    expect(shape(moveEntry(list, [1], 'in').list)).toBe('A(A1 A2 A3 B)');
    expect(shape(moveEntry(list, [0, 1], 'out').list)).toBe('A(A1) A2(A3) B');
    expect(shape(moveEntry(list, [0, 1], 'down').list)).toBe('A(A1 A3 A2) B');
    const m = moveEntry(list, [0, 1], 'out');
    expect(entryAt(m.list, m.at)?.title).toBe('A2');
    expect(shape(moveEntry(list, [0], 'up').list)).toBe(shape(list));
  });
  it('finds and replaces in what people read, or everywhere', () => {
    const b = sample();
    const s = { find: 'condenser', to: 'cold $1 vessel', pattern: false, exact: false, whole: true, words: true };
    const found = findAll(pagesOf(b), s);
    expect(found.length).toBe(2);
    expect(found[0].around).toEqual(['above and before. '.length ? expect.any(String) : '', 'condenser', expect.any(String)]);
    const all = new Set(b.items.map((i) => i.id));
    const r = replaceAll(b, all, s);
    expect(r.count).toBe(2);
    expect(itemAt(r.book, 'text/page-002.xhtml')?.text).toContain('The cold $1 vessel');
    // The title in the head is not on the page.
    expect(itemAt(r.book, 'text/page-003.xhtml')?.text).toContain('<title>The condenser again</title>');
    const p = replaceAll(b, all, { ...s, find: '(\\d{4})', to: '[$1]', pattern: true, whole: false });
    expect(itemAt(p.book, 'text/page-001.xhtml')?.text).toContain('>[1712]</a>');
    expect(findAll(b.items, { ...s, find: 'text-indent', words: false }).length).toBeGreaterThan(1);
  });
  it('takes files out with everything that leads to them, and finds what nobody needs', () => {
    const b = sample();
    const more: Book = { ...b, items: [...b.items, newItem(b, 'images/lost.png', { data: PNG, text: null })] };
    expect(unused(more).map((i) => i.path)).toEqual(['images/lost.png']);
    const next = without(more, new Set([pagesOf(b)[1].id]));
    expect(next.toc).toEqual([
      { title: 'Before Watt', href: 'text/page-001.xhtml', inside: [] },
      { title: 'The condenser again', href: 'text/page-003.xhtml', inside: [] },
    ]);
  });
});

describe('looking a book over', () => {
  it('has nothing to say about a good one', () => {
    const b = withCover(sample(), PNG, 'image/png');
    expect(checked(FIXES.access.fix(b)).filter((r) => r.grade !== 'hint')).toEqual([]);
  });
  it('writes old pages as new ones', () => {
    expect(plainEntities('a&nbsp;b &amp; &hellip; &made;')).toBe('a\u00a0b &amp; … &made;');
    const t = modern(
      '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd"><html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"/></head><body><center>x</center><p align="center" style="color: red;">y</p><font color="#f00" size="5">z</font><a name="top"></a><img src="a.png" width="50%" height="40" alt=""/><table cellpadding="2" border="1"><tr><td valign="top">1</td></tr></table></body></html>',
    );
    expect(t).toBe(
      '<!DOCTYPE html><html><head>\n<meta charset="utf-8"/></head><body><div style="text-align: center">x</div><p style="color: red; text-align: center">y</p><span style="color: #f00; font-size: x-large">z</span><a id="top"></a><img src="a.png" height="40" alt="" style="width: 50%"/><table style="border: 1px solid"><tr><td style="vertical-align: top">1</td></tr></table></body></html>',
    );
  });
  it('finds what is wrong and mends it, to the liking of the official checker', () => {
    const b = sample();
    const [one, two, three] = pagesOf(b);
    let bad: Book = {
      ...b,
      items: b.items.map((i) => {
        if (i.id === one.id)
          return {
            ...i,
            path: 'text/Früh Buch.xhtml',
            text: (i.text ?? '')
              .replace('<!DOCTYPE html>', '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">')
              .replace('<p>It', '<p align="center" id="1x">It&nbsp;')
              .replace(/<title>[^<]*<\/title>/, '<title></title>'),
          };
        if (i.id === two.id)
          return {
            ...i,
            text: (i.text ?? '')
              .replace('../images/engine.png', '../Images/Engine.png')
              .replace('<h2 id="cond">', '<h2 id="year">')
              .replace(' alt="An engine"', '')
              .replace(/ lang="en-IN" xml:lang="en-IN"/, ''),
          };
        if (i.id === three.id) return { ...i, text: (i.text ?? '').replace('#cond', '#nowhere').replace('</body>', '<a href="gone.xhtml">gone</a></body>') };
        return i.path.endsWith('.png') ? { ...i, type: 'image/jpeg' } : i;
      }),
      toc: [...b.toc.map((e) => ({ ...e, href: e.href.replace('page-001', 'Früh Buch') })), { title: 'Lost', href: 'text/none.xhtml', inside: [] }],
    };
    bad = { ...bad, items: [...bad.items, newItem(bad, 'images/lost.png', { data: PNG, text: null })], spine: [...bad.spine, bad.spine[0]] };
    const kinds = new Set(checked(bad).map((r) => r.kind));
    for (const k of [
      'doctype',
      'outdated',
      'entities',
      'headtitle',
      'badid',
      'names',
      'case',
      'twiceid',
      'alt',
      'language',
      'missing',
      'missingpart',
      'type',
      'tocgone',
      'unused',
      'twicespine',
      'cover',
    ])
      expect([k, kinds.has(k)]).toEqual([k, true]);
    const good = mended(bad, [...kinds]);
    const left = checked(good);
    // What only a person can decide is still there.
    expect([...new Set(left.map((r) => r.kind))].sort()).toEqual(['alt', 'case', 'cover', 'missing', 'missingpart'].filter((k) => left.some((r) => r.kind === k)).sort());
    expect(left.map((r) => r.kind)).not.toContain('case');
    const text = pagesOf(good)
      .map((p) => p.text)
      .join('\n');
    expect(text).toContain('id="id-1x"');
    const done = pagesOf(good).reduce(
      (x, p) =>
        putItem(x, {
          ...p,
          text: (p.text ?? '').replace('<img ', '<img alt="An engine" ').replace('#nowhere', '').replace('<a href="gone.xhtml">gone</a>', '').replace('page-001.xhtml', 'Fruh-Buch.xhtml'),
        }),
      good,
    );
    expect(official(packEpub(done))).toEqual([]);
  });
  it('knows a wrong ISBN and a page that is not well-formed', () => {
    const b = sample();
    const p = pagesOf(b)[0];
    const r = checked({ ...putItem(b, { ...p, text: (p.text ?? '').replace('</em>', '') }), meta: { ...b.meta, isbn: '978-3-16-148410-1' } });
    expect(r.map((x) => x.kind)).toContain('isbn');
    const form = r.find((x) => x.kind === 'form');
    expect(form?.item).toBe(p.id);
    expect(form?.at).toBeGreaterThan(100);
  });
});

describe('other formats', () => {
  it('text: chapters are found, words broken at line ends are whole again', async () => {
    const b = await toBook('My_story.txt', strToU8('CHAPTER ONE\n\nIt was a cold morn-\ning in the mill. The wheel\nstood still.\n\nNobody spoke.\n\nCHAPTER TWO\n\nThe steam came.\n'));
    expect(b.meta.title).toBe('My story');
    expect(b.toc.map((e) => e.title)).toEqual(['CHAPTER ONE', 'CHAPTER TWO']);
    expect(plainText(pagesOf(b)[0].text ?? '')).toBe('CHAPTER ONE\nIt was a cold morning in the mill. The wheel stood still.\nNobody spoke.');
    expect(official(packEpub(b))).toEqual([]);
    expect(guessLanguage('ವಿಜ್ಞಾನ ವಸ್ತುಸಂಗ್ರಹಾಲಯ')).toBe('kn');
    expect(fromText('x.txt', '').spine.length).toBe(1);
  });
  it('Markdown and web pages, cut at their headings', async () => {
    const md = await toBook(
      'a.md',
      strToU8('---\ntitle: Guide\nauthor: "Asha Rao"\n---\n# One\n\nText with **bold** and a [link](https://a.b).\n\n## Inside\n\n- a\n- b\n\n# Two\n\n| x | y |\n|---|---|\n| 1 | 2 |\n'),
    );
    expect(md.meta).toMatchObject({ title: 'Guide', people: [{ name: 'Asha Rao', role: 'aut', fileAs: '' }] });
    expect(md.toc).toEqual([
      { title: 'One', href: 'text/page-001.xhtml', inside: [{ title: 'Inside', href: 'text/page-001.xhtml#h-1', inside: [] }] },
      { title: 'Two', href: 'text/page-002.xhtml', inside: [] },
    ]);
    expect(official(packEpub(md))).toEqual([]);
    const html = await toBook(
      'page.html',
      strToU8(
        `<html lang="hi"><head><title>पृष्ठ</title><meta name="author" content="A"></head><body><nav>menu</nav><article><h1>पृष्ठ</h1><p>One<br>two & three<p>Next<img src="data:image/png;base64,${btoa(String.fromCharCode(...PNG))}"></article><script>bad()</script></body></html>`,
      ),
    );
    expect(html.meta).toMatchObject({ title: 'पृष्ठ', language: 'hi' });
    const text = pagesOf(html)[0].text ?? '';
    expect(text).not.toMatch(/menu|bad\(\)/);
    expect(text).toContain('src="../images/picture-1.png"');
    expect(official(packEpub(putItem(html, { ...pagesOf(html)[0], text: text.replace('<img ', '<img alt="x" ') })))).toEqual([]);
  });
  it('Word: headings, lists, merged cells, pictures, links and footnotes', async () => {
    const { Document, ExternalHyperlink, FootnoteReferenceRun, HeadingLevel, ImageRun, LevelFormat, Packer, Paragraph, Table, TableCell, TableRow, TextRun } = await import('docx');
    const cell = (t: string, more = {}) => new TableCell({ children: [new Paragraph(t)], ...more });
    const doc = new Document({
      title: 'Report',
      creator: 'Asha Rao',
      numbering: { config: [{ reference: 'n', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.' }] }] },
      footnotes: { 1: { children: [new Paragraph('A note & more.')] } },
      sections: [
        {
          children: [
            new Paragraph({ text: 'First', heading: HeadingLevel.HEADING_1 }),
            new Paragraph({
              children: [
                new TextRun('Plain '),
                new TextRun({ text: 'bold', bold: true }),
                new TextRun({ text: ' and ', bold: true }),
                new TextRun({ text: 'slanted', italics: true }),
                new TextRun(' H'),
                new TextRun({ text: '2', subScript: true }),
                new TextRun('O <x>'),
                new FootnoteReferenceRun(1),
              ],
            }),
            new Paragraph({ text: 'one', bullet: { level: 0 } }),
            new Paragraph({ text: 'under', bullet: { level: 1 } }),
            new Paragraph({ text: 'two', bullet: { level: 0 } }),
            new Paragraph({ text: 'step', numbering: { reference: 'n', level: 0 } }),
            new Paragraph({ text: 'Second', heading: HeadingLevel.HEADING_1 }),
            new Paragraph({ children: [new ExternalHyperlink({ link: 'https://vitm.gov.in/', children: [new TextRun('The museum')] })] }),
            new Table({
              rows: [
                new TableRow({ tableHeader: true, children: [cell('Name', { columnSpan: 2 }), cell('Year')] }),
                new TableRow({ children: [cell('Watt', { rowSpan: 2 }), cell('James'), cell('1736')] }),
                new TableRow({ children: [cell('Jr.'), cell('1769')] }),
              ],
            }),
            new Paragraph({ children: [new ImageRun({ type: 'png', data: PNG, transformation: { width: 20, height: 20 }, altText: { title: 't', description: 'A dot', name: 'dot' } })] }),
          ],
        },
      ],
    });
    const b = await toBook('report.docx', new Uint8Array(await Packer.toBuffer(doc)));
    expect(b.meta).toMatchObject({ title: 'Report', people: [{ name: 'Asha Rao', role: 'aut', fileAs: '' }] });
    expect(b.toc.map((e) => e.title)).toEqual(['First', 'Second']);
    const [one, two] = pagesOf(b).map((p) => p.text ?? '');
    expect(one).toContain(
      '<p>Plain <strong>bold and </strong><em>slanted</em> H<sub>2</sub>O &lt;x&gt;<sup><a epub:type="noteref" role="doc-noteref" id="ref-1" href="page-002.xhtml#note-1">1</a></sup></p>',
    );
    expect(one.replace(/\n/g, '')).toContain('<ul><li>one<ul><li>under</li></ul></li><li>two</li></ul><ol><li>step</li></ol>');
    expect(two).toContain('<a href="https://vitm.gov.in/">The museum</a>');
    expect(two).toContain(
      '<thead><tr><th colspan="2">Name</th><th>Year</th></tr></thead><tbody><tr><td rowspan="2">Watt</td><td>James</td><td>1736</td></tr><tr><td>Jr.</td><td>1769</td></tr></tbody>',
    );
    expect(two).toMatch(/<figure><img src="\.\.\/images\/[^"]+\.png" alt="A dot"\/><\/figure>/);
    expect(two).toContain('<aside epub:type="footnote" role="doc-footnote" id="note-1"><p>1. A note &amp; more. <a href="page-001.xhtml#ref-1" role="doc-backlink">↩</a></p></aside>');
    expect(official(packEpub(b))).toEqual([]);
  });
  it('OpenDocument text', async () => {
    const content = `<office:document-content xmlns:office="o" xmlns:text="t" xmlns:style="s" xmlns:fo="f" xmlns:draw="d" xmlns:xlink="x" xmlns:svg="v" xmlns:table="tb"><office:automatic-styles><style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style><text:list-style style:name="L1"><text:list-level-style-number text:level="1"/></text:list-style></office:automatic-styles><office:body><office:text><text:h text:outline-level="1">First</text:h><text:p>Plain <text:span text:style-name="T1">bold</text:span><text:s text:c="2"/>end<text:note><text:note-citation>1</text:note-citation><text:note-body><text:p>Note.</text:p></text:note-body></text:note></text:p><text:list text:style-name="L1"><text:list-item><text:p>one</text:p></text:list-item></text:list><text:h text:outline-level="1">Second</text:h><text:p><draw:frame><draw:image xlink:href="Pictures/a.png"/><svg:desc>A dot</svg:desc></draw:frame></text:p><table:table><table:table-row><table:table-cell table:number-columns-spanned="2"><text:p>c</text:p></table:table-cell></table:table-row></table:table></office:text></office:body></office:document-content>`;
    const b = await toBook(
      'a.odt',
      zipSync({
        mimetype: strToU8('application/vnd.oasis.opendocument.text'),
        'content.xml': strToU8(content),
        'meta.xml': strToU8('<m><dc:title>Letter</dc:title><dc:language>en-GB</dc:language></m>'),
        'Pictures/a.png': PNG,
      }),
    );
    expect(b.meta).toMatchObject({ title: 'Letter', language: 'en-GB' });
    const [one, two] = pagesOf(b).map((p) => p.text ?? '');
    expect(one).toContain('<p>Plain <strong>bold</strong>  end<sup>');
    expect(one).toContain('<ol><li>one</li></ol>');
    expect(two).toContain('<figure><img src="../images/a.png" alt="A dot"/></figure>');
    expect(two).toContain('<td colspan="2"><p>c</p></td>');
    expect(official(packEpub(b))).toEqual([]);
  });
  it('FictionBook with notes, verses and a cover', async () => {
    const fb2 = `<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><genre>sci_history</genre><author><first-name>Asha</first-name><last-name>Rao</last-name></author><book-title>Паровые машины</book-title><annotation><p>About.</p></annotation><coverpage><image l:href="#cover.png"/></coverpage><lang>ru</lang><sequence name="Музей" number="2"/></title-info></description><body><title><p>Паровые</p><p>машины</p></title><section id="s1"><title><p>Глава 1</p></title><p>Текст<a l:href="#n1" type="note">1</a>.</p><empty-line/><poem><stanza><v>Раз</v><v>Два</v></stanza></poem></section><section><title><p>Глава 2</p></title><p>См. <a l:href="#s1">выше</a>.</p><image l:href="#cover.png"/></section></body><body name="notes"><title><p>Примечания</p></title><section id="n1"><title><p>1</p></title><p>Сноска.</p></section></body><binary id="cover.png" content-type="image/png">${btoa(String.fromCharCode(...PNG))}</binary></FictionBook>`;
    const b = await toBook('a.fb2', strToU8(fb2));
    expect(b.meta).toMatchObject({ title: 'Паровые машины', language: 'ru', series: 'Музей', number: '2', people: [{ name: 'Asha Rao', role: 'aut', fileAs: 'Rao, Asha' }] });
    expect(b.toc.map((e) => e.title)).toEqual(['Паровые машины', 'Глава 1', 'Глава 2']);
    const text = pagesOf(b)
      .map((p) => p.text)
      .join('\n');
    expect(text).toContain('href="notes.xhtml#n1" epub:type="noteref"');
    expect(text).toContain('<p>1. Сноска.</p>');
    expect(text).toContain('<a href="page-002.xhtml#s1">выше</a>');
    expect(b.cover).toBe('images/cover.png');
    expect(official(packEpub(b)).filter((l) => !/ACC|img/.test(l))).toEqual([]);
  });
  it('comics: pages in their order, in their own size, from right to left', async () => {
    expect(sizeOf(PNG)).toEqual([1, 1]);
    const b = await toBook(
      'Tales.cbz',
      zipSync({
        'ch 10/p1.png': PNG,
        'ch 2/p10.png': PNG,
        'ch 2/p9.png': PNG,
        'ComicInfo.xml': strToU8(
          '<?xml version="1.0"?><ComicInfo><Series>Tales</Series><Number>4</Number><Writer>A. Rao, B. Sen</Writer><Year>2020</Year><Month>3</Month><Manga>YesAndRightToLeft</Manga></ComicInfo>',
        ),
      }),
    );
    expect(b.meta).toMatchObject({ title: 'Tales 4', series: 'Tales', number: '4', date: '2020-03' });
    expect(b.meta.people.map((p) => p.name)).toEqual(['A. Rao', 'B. Sen']);
    expect([b.rtl, b.fixed, b.spine.length]).toEqual([true, true, 3]);
    expect(b.toc.map((e) => [e.title, e.href])).toEqual([
      ['ch 2', 'text/001.xhtml'],
      ['ch 10', 'text/003.xhtml'],
    ]);
    const bytes = packEpub(b);
    expect(official(bytes)).toEqual([]);
    expect(await openEpub(bytes)).toMatchObject({ rtl: true, fixed: true });
  });
  it('says what it cannot open', async () => {
    await expect(toBook('x.bin', new Uint8Array([1, 0, 2, 0, 3, 0]))).rejects.toThrow(/no book or document/);
    await expect(toBook('x.epub', new Uint8Array([0x50, 0x4b, 3, 4, 1]))).rejects.toThrow(/damaged/);
  });
});

describe('out of the studio', () => {
  it('as one page, with addresses that still lead to their places', () => {
    const html = toOnePage(withCover(sample(), PNG, 'image/png'));
    expect(html).toContain('<a href="#p-page-002-year">1712</a>');
    expect(html).toContain('<p id="p-page-002-year">');
    expect(html).toContain('src="data:image/png;base64,');
    expect(html).toContain('.book-part { margin: 0 5%');
    expect(html.match(/<section class="book-part"/g)?.length).toBe(4);
    expect(html).not.toMatch(/<\/?body>[\s\S]*<body/);
  });
  it('as text, and counted', () => {
    const b = sample();
    expect(toText(b)).toContain('Steam & Iron\nAsha Rao\n\nBefore Watt\n\nNewcomen built one in 1712.');
    expect(wordsIn(b)).toBe(26);
  });
  it('as a shelf for the network', () => {
    const shelf = [
      {
        id: 'urn:uuid:1',
        title: 'A & B',
        authors: ['Asha'],
        language: 'en',
        description: '<p>x</p>',
        subjects: ['S'],
        series: '',
        number: '',
        changed: 0,
        bytes: 10,
        file: 'a b.epub',
        cover: 'a b.jpg',
        coverType: 'image/jpeg',
      },
    ];
    const feed = opdsFeed('Shelf', shelf, new Date(0));
    expect(feed).toContain('<link rel="http://opds-spec.org/acquisition/open-access" href="a%20b.epub" type="application/epub+zip" length="10"/>');
    expect(feed).toContain('<title>A &amp; B</title>');
    expect(shelfPage('Shelf', shelf)).toContain('<a href="a%20b.epub" download><img src="a%20b.jpg" alt="" loading="lazy">');
  });
});

const samples = join(import.meta.dirname, 'fixtures', 'ebook');
describe.skipIf(!existsSync(join(samples, 'steam.azw3')))('Kindle books', () => {
  for (const [file, kind] of [
    ['steam.azw3', 'new'],
    ['steam.mobi', 'old'],
    ['both.mobi', 'old and new'],
  ] as const)
    it(`of the ${kind} kind: text, pictures, addresses and contents`, async () => {
      const b = await toBook(file, new Uint8Array(readFileSync(join(samples, file))));
      expect(b.meta).toMatchObject({ title: 'Steam & Iron', language: expect.stringMatching(/^en/), publisher: 'VITM' });
      expect(b.meta.people.map((p) => p.name)).toEqual(['Asha Rao']);
      const text = pagesOf(b)
        .map((p) => p.text)
        .join('\n');
      expect(text).toContain('Newcomen built one in');
      expect(text).toContain('ವಿಜ್ಞಾನ');
      expect(b.toc.flatMap((e) => [e.title, ...e.inside.map((x) => x.title)])).toEqual(expect.arrayContaining(['Before Watt', 'Watt']));
      expect(b.cover).toMatch(/^images\//);
      const bad = checked(b).filter((r) => r.grade === 'error' && ['missing', 'missingpart', 'form', 'tocgone', 'twiceid'].includes(r.kind));
      expect(bad.map((r) => r.text)).toEqual([]);
      // The year leads to the place that names it.
      const page = pagesOf(b).find((p) => p.text?.includes('Newcomen built one in'));
      const to = resolved(page?.path ?? '', /<a\b[^>]*href="([^"]+)"[^>]*>(?:<[^>]+>)*1712/.exec(page?.text ?? '')?.[1] ?? '');
      const [path, id] = to.split('#');
      const target = itemAt(b, path)?.text ?? '';
      expect(plainText(target.slice(Math.max(0, target.indexOf(`id="${id}"`) - 200), target.indexOf(`id="${id}"`) + 300))).toContain('In 1712 came the first');
      expect(official(packEpub(mended(b, Object.keys(FIXES)))).filter((l) => !/alt|title attribute/.test(l))).toEqual([]);
    });
});
