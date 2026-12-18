import { readFileSync } from 'node:fs';
import { gzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { FORMATS, formatById, render } from '../../src/lib/openweb/export';
import { parse, parseNetscape } from '../../src/lib/openweb/import';
import { emptyReport, Library, MemoryStore } from '../../src/lib/openweb/library';
import { type Link, newLink, urlKey } from '../../src/lib/openweb/model';
import { checkCollection, decodeDownload, STARTER, STARTER_COMMANDS } from '../../src/lib/openweb/starter';

describe('urlKey', () => {
  it('ignores the scheme, www, case, trailing slash, fragment, tracking and parameter order', () => {
    const a = urlKey('https://www.Example.com/Path/?b=2&a=1&utm_source=x#frag');
    const b = urlKey('http://example.com/path?a=1&b=2');
    expect(a?.key).toBe(b?.key);
    expect(a?.clean).not.toContain('utm_source');
    expect(a?.clean).not.toContain('#frag');
  });
  it('refuses scripts and places, and adds https to bare names', () => {
    expect(urlKey('javascript:alert(1)')).toBeNull();
    expect(urlKey('place:sort=8')).toBeNull();
    expect(urlKey('mailto:a@b.org')).toBeNull();
    expect(urlKey('not a link')).toBeNull();
    expect(urlKey('example.org')?.key).toBe('example.org');
    expect(urlKey('example.org')?.clean).toBe('https://example.org/');
    expect(urlKey('gemini://example.org/x')?.key).toBe('example.org/x');
  });
  it('drops credentials and key-shaped values', () => {
    const u = `https://api.example.com/map?style=x&access_token=${['pk', 'eyJabc'].join('.')}&key=${['AI', 'zaSyB21'].join('')}`;
    expect(urlKey(u)?.clean).toBe('https://api.example.com/map?style=x');
  });
  it('keeps ports in the key', () => {
    expect(urlKey('http://localhost:8080/app/')?.key).toBe('localhost:8080/app');
    expect(urlKey('https://example.org:443/')?.key).toBe('example.org');
  });
});

describe('importers', () => {
  it('reads Netscape bookmark files with nesting, tags and descriptions', () => {
    const h = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Bookmarks Menu</H3><DL><p>
      <DT><H3>Science</H3><DL><p><DT><H3>Space</H3><DL><p>
      <DT><A HREF="https://nasa.gov" TAGS="a,b">NASA &amp; co</A><DD>Agency
      </DL><p><DT><A HREF="https://phet.colorado.edu">PhET</A></DL><p></DL><p></DL>`;
    const v = parseNetscape(h);
    expect(v).toHaveLength(2);
    expect([v[0]?.category, v[0]?.section, v[0]?.title]).toEqual(['Science', 'Space', 'NASA & co']);
    expect(v[0]?.description).toBe('Agency');
    expect(v[0]?.tags).toEqual(['a', 'b']);
    expect([v[1]?.category, v[1]?.section]).toEqual(['Science', '']);
  });
  it('reads OpenWeb JSON with category descriptions', () => {
    const j = '{"format":"openweb-directory","version":1,"categories":[{"name":"A","description":"d","sections":[{"name":"S","links":[{"url":"https://x.org","title":"X"}]}]}]}';
    const p = parse('x.json', j);
    expect(p.format).toBe('OpenWeb Directory JSON');
    expect(p.links[0]?.section).toBe('S');
    expect(p.categoryDescriptions[0]).toEqual(['A', 'd']);
  });
  it('reads OPML, CSV, TSV and lists of URLs', () => {
    const o = '<opml><body><outline text="Tech"><outline text="Blog" type="rss" xmlUrl="https://b.org/feed" htmlUrl="https://b.org"/></outline></body></opml>';
    const p = parse('f.opml', o);
    expect([p.links[0]?.url, p.links[0]?.category]).toEqual(['https://b.org', 'Tech']);
    const c = parse('x.csv', 'url,title,folder\nhttps://a.org,A,Cat/Sub\n"https://b.org","B, with comma",Cat\n');
    expect([c.links[0]?.category, c.links[0]?.section]).toEqual(['Cat', 'Sub']);
    expect(c.links[1]?.title).toBe('B, with comma');
    const t = parse('x.tsv', 'url\ttitle\nhttps://a.org\tA\n');
    expect(t.links[0]?.title).toBe('A');
    const l = parse('x.txt', 'https://a.org | A\n# c\nhttps://b.org\n- https://c.org Cee\n');
    expect(l.links.map((x) => x.url)).toEqual(['https://a.org', 'https://b.org', 'https://c.org']);
    expect(l.links[2]?.title).toBe('Cee');
  });
  it('reads Chromium, Firefox, Fraidycat, compact and flat JSON', () => {
    const chrome = { roots: { bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [{ type: 'folder', name: 'Tools', children: [{ type: 'url', name: 'T', url: 'https://t.org' }] }] } } };
    expect(parse('Bookmarks', JSON.stringify(chrome)).links[0]?.category).toBe('Tools');
    const firefox = {
      type: 'text/x-moz-place-container',
      root: 'placesRoot',
      children: [
        {
          type: 'text/x-moz-place-container',
          title: 'menu',
          root: 'bookmarksMenuFolder',
          children: [{ type: 'text/x-moz-place-container', title: 'Art', children: [{ type: 'text/x-moz-place', title: 'M', uri: 'https://m.org', tags: 'x,y' }] }],
        },
      ],
    };
    const f = parse('b.json', JSON.stringify(firefox));
    expect([f.format, f.links[0]?.category, f.links[0]?.tags.join('|')]).toEqual(['Firefox JSON backup', 'Art', 'x|y']);
    const fraidy = { follows: { a: { url: 'https://a.org', title: 'A', tags: ['News', 'Local'] } } };
    const fr = parse('f.json', JSON.stringify(fraidy));
    expect([fr.links[0]?.category, fr.links[0]?.section, fr.links[0]?.tags.length]).toEqual(['News', 'Local', 0]);
    const compact = { v: 2, cats: ['C'], secs: ['S'], items: [['https://c.org', 'C', 'd', 0, 0, 0, 1]] };
    const cp = parse('c.json', JSON.stringify(compact));
    expect([cp.links[0]?.category, cp.links[0]?.broken]).toEqual(['C', true]);
    const flat = parse('l.json', JSON.stringify(['https://a.org', { url: 'https://b.org', folder: 'Reading/Later' }]));
    expect([flat.links[1]?.category, flat.links[1]?.section]).toEqual(['Reading', 'Later']);
    expect(() => parse('x.json', '{"what":1}')).toThrow(/not recognised/);
  });
});

const link = (id: number, url: string, category: string, section: string): Link => {
  const k = urlKey(url) as { clean: string; key: string };
  return { id, url: k.clean, key: k.key, title: `T${id}`, description: '', category, section, tags: [], broken: false, addedAt: 1_700_000_000 };
};

describe('exporters', () => {
  it('round-trip through every format that keeps folders', () => {
    const v = [link(1, 'https://a.org/', 'Cat', 'Sec › Sub'), link(2, 'https://b.org/', 'Cat', 'Two'), link(3, 'https://c.org/', 'Other', 'S')];
    for (const f of ['html', 'firefox-json', 'opml', 'csv', 'json']) {
      const out = render(f, v, new Map(), 'OpenWeb Directory');
      const p = parse(`x.${formatById(f)?.ext}`, out);
      expect(p.links, f).toHaveLength(3);
      expect([p.links[0]?.category, p.links[0]?.section], f).toEqual(['Cat', 'Sec › Sub']);
    }
    expect(parse('f.json', render('fraidycat', v, new Map(), 'x')).links).toHaveLength(3);
    expect(render('txt', v, new Map(), 'x')).toBe('https://a.org/\nhttps://b.org/\nhttps://c.org/\n');
    const md = render('md', v, new Map([['Cat', 'About cats']]), 'Links');
    expect(md).toContain('## Cat\n\nAbout cats');
    expect(md).toContain('- [T1](https://a.org/)');
    expect(formatById('json')?.id).toBe('json');
    expect(formatById('markdown')).toBeUndefined();
    expect(FORMATS).toHaveLength(8);
  });
});

describe('library', () => {
  it('adds, skips duplicates, updates on request and reports', () => {
    const lib = new Library();
    const report = emptyReport();
    lib.insertMany([newLink({ url: 'https://a.org' }), newLink({ url: 'http://www.a.org/' }), newLink({ url: 'nope' }), newLink({ url: 'https://b.org', title: 'B' })], false, report, 'Inbox', 'New');
    expect(report).toEqual({ read: 4, added: 2, updated: 0, skippedDuplicates: 1, invalid: 1 });
    expect(lib.get(1)?.category).toBe('Inbox');
    const again = emptyReport();
    const changes = lib.insertMany([newLink({ url: 'https://b.org/', category: 'Read', description: 'Bee' })], true, again);
    expect(again.updated).toBe(1);
    expect(changes.put[0]).toMatchObject({ title: 'B', description: 'Bee', category: 'Read', section: 'General' });
  });
  it('searches every word, pages, groups and orders like the original', () => {
    const lib = new Library([link(1, 'https://a.org', 'beta', 'one'), link(2, 'https://b.org', 'Alpha', 'two'), link(3, 'https://c.org', 'beta', 'zero'), link(4, 'https://d.org', 'beta', 'one')]);
    expect(lib.query({ q: 'T3 beta' }).links.map((l) => l.id)).toEqual([3]);
    expect(lib.query({}).links.map((l) => l.id)).toEqual([2, 1, 3, 4]);
    expect(lib.query({ category: 'beta', limit: 2, offset: 1 }).links.map((l) => l.id)).toEqual([3, 4]);
    expect(lib.sections('beta')).toEqual([
      { name: 'one', count: 2 },
      { name: 'zero', count: 1 },
    ]);
    expect(lib.categories().map((c) => c.name)).toEqual(['Alpha', 'beta']);
    expect(lib.select({ categories: ['beta'] }).map((l) => l.id)).toEqual([1, 4, 3]);
    expect(lib.stats()).toEqual({ links: 4, categories: 2, sections: 3, broken: 0 });
  });
  it('moves, renames and removes, keeping the store in step', async () => {
    const store = new MemoryStore();
    const lib = new Library([], [['beta', 'about beta']]);
    await store.save(
      lib.insertMany([newLink({ url: 'https://a.org', category: 'beta', section: 'one' }), newLink({ url: 'https://b.org', category: 'beta', section: 'two' })], false, emptyReport()),
      lib,
    );
    await store.save(lib.renameCategory('beta', 'Gamma'), lib);
    expect(lib.descriptions.get('Gamma')).toBe('about beta');
    await store.save(lib.moveTo({ ids: [1] }, 'Gamma', 'two'), lib);
    expect(lib.sections('Gamma')).toEqual([{ name: 'two', count: 2 }]);
    await store.save(lib.renameSection('Gamma', 'two', 'Gamma', 'Both'), lib);
    const removed = lib.delete({ sections: [['Gamma', 'Both']] });
    await store.save(removed, lib);
    expect(removed.count).toBe(2);
    expect(store.links.size).toBe(0);
    expect(lib.descriptions.size).toBe(0);
    expect(lib.update(1, newLink({ url: 'https://x.org' })).error).toBeDefined();
  });
  it('refuses an edit to an address another link has', () => {
    const lib = new Library([link(1, 'https://a.org', 'C', 'S'), link(2, 'https://b.org', 'C', 'S')]);
    expect(lib.update(2, newLink({ url: 'https://www.a.org/' })).error).toMatch(/Another link/);
    expect(lib.update(2, newLink({ url: 'https://c.org', title: 'C' })).link?.title).toBe('C');
    expect(lib.add(newLink({ url: 'https://c.org/' })).duplicate?.id).toBe(2);
  });
});

describe('starter collection', () => {
  it('reads gzip and plain downloads and checks the format', () => {
    const doc = JSON.stringify({
      format: 'openweb-directory',
      version: 1,
      title: 'T',
      categories: [{ name: 'A', sections: [{ name: 'S', links: [{ url: 'https://a.org' }, { url: 'https://b.org' }] }] }],
    });
    const bytes = new TextEncoder().encode(doc);
    expect(decodeDownload(gzipSync(bytes))).toBe(doc);
    expect(checkCollection(decodeDownload(bytes))).toEqual({ links: 2, categories: 1, title: 'T' });
    expect(() => checkCollection('{"categories":[]}')).toThrow(/not an OpenWeb/);
    expect(STARTER_COMMANDS[0]).toContain(STARTER.url);
  });
  it('is attached to releases by the workflow, from the same address', () => {
    const workflow = readFileSync('.github/workflows/release.yml', 'utf8');
    expect(workflow).toContain(STARTER.url);
    expect(workflow).toContain(STARTER.releaseAsset);
  });
});
