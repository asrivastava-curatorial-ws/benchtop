/** The finished website of a show, a book or an audio guide: plain pages for any web host, in the colours of the cover. */
import { RATE } from '../audio/timeline';
import type { ChapterMark } from './feed';
import type { Item, Project } from './model';
import { notesHtml, escapeXml as x } from './notes';
import type { PackageFile } from './packages';
import style from './site.css?raw';
import player from './site-player.js?raw';
import { clock, type Paragraph } from './transcript';

export interface SiteItem {
  item: Item;
  /** Path of the sound, or a whole address when it lives elsewhere. */
  audio: string;
  seconds: number;
  /** Path of its own page; books and guides have none. */
  page?: string;
  chapters: readonly ChapterMark[];
  transcript: readonly Paragraph[];
}

/* ------------------------------------------------------------------- colours -- */

const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
const luminance = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((n, w, i) => n + w * (channel(hex, i) <= 0.04045 ? channel(hex, i) / 12.92 : ((channel(hex, i) + 0.055) / 1.055) ** 2.4), 0);
export const contrast = (a: string, b: string): number => {
  const [p, q] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (p + 0.05) / (q + 0.05);
};
const better = (on: string) => (contrast(on, '#111111') >= contrast(on, '#ffffff') ? '#111111' : '#ffffff');

/** The cover's colours, changed where text would be hard to read on them. */
export function siteColours(p: Project): { paper: string; ink: string; accent: string; onAccent: string } {
  const hex = (v: string | undefined, or: string) => (v && /^#[0-9a-f]{6}$/i.test(v) ? v : or);
  const paper = hex(p.design?.paper, '#f7f7f4');
  let ink = hex(p.design?.ink, '#15171a');
  if (contrast(paper, ink) < 7) ink = better(paper);
  let accent = hex(p.design?.accent, '#0b6e4f');
  if (contrast(paper, accent) < 1.6 && contrast(ink, accent) < 1.6) accent = ink;
  return { paper, ink, accent, onAccent: better(accent) };
}

/* --------------------------------------------------------------------- pages -- */

const day = (iso: string, language: string) => {
  try {
    return new Intl.DateTimeFormat(language || 'en', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
};
const long = (s: number) => clock(s * RATE);

const playerBar = `<div class="player" hidden role="region" aria-label="Player">
<div class="playing"></div>
<button class="play" type="button" aria-label="Play"></button>
<button class="back" type="button" aria-label="Back 15 seconds">−15</button>
<button class="forward" type="button" aria-label="Forward 30 seconds">+30</button>
<div class="track"><span class="now">0:00</span><input class="seek" type="range" min="0" max="1" value="0" aria-label="Position"><span class="left"></span></div>
<select class="speed" aria-label="Speed"><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>
</div>`;

function page(p: Project, o: { title: string; up: string; cover: string | null; body: string; feed: boolean }): string {
  const language = p.language || 'en';
  return `<!DOCTYPE html>
<html lang="${x(language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${x(o.title)}</title>
${p.description ? `<meta name="description" content="${x(p.description.replace(/\s+/g, ' ').slice(0, 300))}">\n` : ''}<link rel="stylesheet" href="${o.up}style.css">
${o.cover ? `<link rel="icon" href="${o.up}${x(o.cover)}">\n` : ''}${o.feed ? `<link rel="alternate" type="application/rss+xml" title="${x(p.title)}" href="${o.up}feed.xml">\n` : ''}<script src="${o.up}player.js" defer></script>
</head>
<body data-kind="${p.kind}" data-show="${x(p.title)}" data-by="${x(p.author)}">
${o.body}
</body>
</html>
`;
}

const chapterList = (list: readonly ChapterMark[], id: string) =>
  list.length > 1
    ? `<section><h2>Chapters</h2><ol class="chapters">\n${list.map((c) => `<li><button type="button" data-for="${id}" data-at="${c.start.toFixed(2)}"><span>${long(c.start)}</span><span>${x(c.title)}</span></button></li>`).join('\n')}\n</ol></section>`
    : '';

const saidOf = (list: readonly Paragraph[], id: string) => {
  const several = new Set(list.map((q) => q.speaker)).size > 1;
  return list
    .map(
      (q, i) =>
        `<p>${several && q.speaker !== list[i - 1]?.speaker ? `<b>${x(q.speaker)}</b>` : ''}<button type="button" data-for="${id}" data-at="${(q.from / RATE).toFixed(2)}">${x(q.words.map((w) => w.text).join(' '))}</button></p>`,
    )
    .join('\n');
};
const transcriptOf = (list: readonly Paragraph[], id: string) => (list.length ? `<section class="transcript"><h2>Transcript</h2>\n${saidOf(list, id)}\n</section>` : '');

export function website(p: Project, items: readonly SiteItem[], cover: string | null, options: { keypad: boolean; feed: boolean }): PackageFile[] {
  const c = siteColours(p);
  const files: PackageFile[] = [
    { path: 'style.css', data: `:root {\n  --paper: ${c.paper};\n  --ink: ${c.ink};\n  --accent: ${c.accent};\n  --on-accent: ${c.onAccent};\n}\n${style}` },
    { path: 'player.js', data: player },
  ];
  const by = p.kind === 'audiobook' ? [p.author ? `By ${p.author}` : '', p.narrator ? `read by ${p.narrator}` : ''].filter(Boolean).join(', ') : p.author;
  const top = (heading: string, line: string, about: string, links: string[], up = '') => `<header class="top">
${cover ? `<img src="${up}${x(cover)}" alt="Cover of ${x(p.title)}">` : '<div></div>'}
<div>
<h1>${x(heading)}</h1>
${line ? `<p class="by">${line}</p>\n` : ''}${about ? `<div class="about">${about}</div>\n` : ''}${links.length ? `<ul class="links">${links.map((l) => `<li>${l}</li>`).join('')}</ul>\n` : ''}</div>
</header>`;
  const row = ({ item, audio, seconds, page: own, transcript }: SiteItem, i: number) => {
    const id = `i${i + 1}`;
    const title = own ? `<a href="${x(own)}">${x(item.title)}</a>` : x(item.title);
    const small = p.kind === 'podcast' ? day(item.date, p.language) : '';
    return `<li class="row" id="${id}" data-audio="${x(/^https?:/.test(audio) ? audio : encodeURI(audio))}" data-title="${x(item.title)}" data-seconds="${Math.round(seconds)}"${item.number ? ` data-number="${item.number}"` : ''}>
<button type="button" aria-label="Play ${x(item.title)}" aria-pressed="false"></button>
<h2>${p.kind === 'guide' && item.number ? `<span class="number">${item.number}</span> ` : ''}${title}</h2>
<span class="long">${long(seconds)}</span>
${item.subtitle || small ? `<p>${[small ? `<span class="when">${x(small)}</span>` : '', x(item.subtitle)].filter(Boolean).join('. ')}</p>\n` : ''}${p.kind === 'guide' && transcript.length ? `<details class="transcript"><summary>Read it</summary>\n${saidOf(transcript, id)}\n</details>\n` : ''}</li>`;
  };
  const links = [
    options.feed ? '<a href="feed.xml">Podcast feed</a>' : '',
    /^https?:\/\//.test(p.link) && p.link !== p.address ? `<a href="${x(p.link)}">Website</a>` : '',
    p.email && p.kind === 'podcast' ? `<a href="mailto:${x(p.email)}">Write to us</a>` : '',
    /^https?:\/\//.test(p.funding) ? `<a href="${x(p.funding)}">Support the show</a>` : '',
    p.kind === 'guide' ? '<button class="offline" type="button" hidden>Save for use without a network</button>' : '',
  ].filter(Boolean);
  const keypad = options.keypad
    ? `<section class="keypad" aria-label="Type the number of a stop">
<div class="typed" aria-live="polite">–</div>
${['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) => `<button type="button" data-key="${k}">${k}</button>`).join('')}
<button type="button" data-key="clear" aria-label="Clear">C</button><button type="button" data-key="0">0</button><button type="button" data-key="go">Go</button>
</section>\n`
    : '';
  const one = p.kind !== 'podcast' ? items.map((s, i) => ({ s, id: `i${i + 1}` })) : [];
  files.push({
    path: 'index.html',
    data: page(p, {
      title: p.title,
      up: '',
      cover,
      feed: options.feed,
      body: `${top(p.title, x(by), p.description ? notesHtml(p.description) : '', links)}
<main>
${keypad}<ol class="list">
${items.map(row).join('\n')}
</ol>
${one.length === 1 ? chapterList(one[0].s.chapters, one[0].id) + (p.kind === 'guide' ? '' : transcriptOf(one[0].s.transcript, one[0].id)) : ''}</main>
<audio data-main preload="metadata"></audio>
${playerBar}`,
    }),
  });
  for (const s of items) {
    if (!s.page) continue;
    const up = '../'.repeat(s.page.split('/').length - 1);
    const src = /^https?:/.test(s.audio) ? s.audio : `${up}${encodeURI(s.audio)}`;
    const people = s.item.people.filter((q) => q.name).map((q) => (q.link && /^https?:/.test(q.link) ? `<a href="${x(q.link)}">${x(q.name)}</a>` : x(q.name)));
    files.push({
      path: s.page,
      data: page(p, {
        title: `${s.item.title} (${p.title})`,
        up,
        cover,
        feed: options.feed,
        body: `${top(s.item.title, `<a href="${up}index.html">${x(p.title)}</a>, ${x(day(s.item.date, p.language))}, ${long(s.seconds)}${people.length ? `<br>With ${people.join(', ')}` : ''}`, '', [], up)}
<main>
<ol class="list"><li class="row" id="i1" data-audio="${x(src)}" data-title="${x(s.item.title)}" data-seconds="${Math.round(s.seconds)}"><button type="button" aria-label="Play ${x(s.item.title)}" aria-pressed="false"></button><h2>Listen</h2><a href="${x(src)}" download>Download</a></li></ol>
${s.item.notes ? `<section class="notes"><h2>Notes</h2>${notesHtml(s.item.notes)}</section>\n` : ''}${chapterList(s.chapters, 'i1')}${transcriptOf(s.transcript, 'i1')}</main>
<audio data-main controls preload="metadata" src="${x(src)}"></audio>
${playerBar}`,
      }),
    });
  }
  if (p.kind === 'guide') {
    const list = ['./', 'index.html', 'style.css', 'player.js', ...(cover ? [cover] : []), ...items.filter((s) => !/^https?:/.test(s.audio)).map((s) => encodeURI(s.audio))];
    files.push({
      path: 'sw.js',
      data: `/* Keeps the guide on the phone. */
const NAME = 'guide-${p.id}-${p.updated}';
const FILES = ${JSON.stringify(list)};
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith('guide-${p.id}-') && k !== NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', (e) => {
  if (e.data !== 'save') return;
  e.waitUntil((async () => {
    const cache = await caches.open(NAME);
    let done = 0;
    for (const f of FILES) {
      try { await cache.add(new Request(f, { cache: 'reload' })); done++; } catch { /* tried again next time */ }
      for (const c of await self.clients.matchAll()) c.postMessage({ done, of: FILES.length });
    }
  })());
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith((async () => {
    const hit = await caches.match(e.request, { ignoreSearch: true });
    if (!hit) return fetch(e.request);
    const range = /^bytes=(\\d+)-(\\d*)$/.exec(e.request.headers.get('range') || '');
    if (!range) return hit;
    const blob = await hit.blob();
    const from = Number(range[1]);
    const to = range[2] ? Math.min(Number(range[2]), blob.size - 1) : blob.size - 1;
    return new Response(blob.slice(from, to + 1), { status: 206, headers: { 'Content-Type': hit.headers.get('Content-Type') || 'audio/mpeg', 'Content-Range': \`bytes \${from}-\${to}/\${blob.size}\`, 'Content-Length': String(to - from + 1), 'Accept-Ranges': 'bytes' } });
  })());
});
`,
    });
    files.push({
      path: 'manifest.webmanifest',
      data: JSON.stringify(
        {
          name: p.title,
          short_name: p.title.slice(0, 24),
          start_url: './',
          display: 'standalone',
          background_color: c.paper,
          theme_color: c.accent,
          icons: cover ? [{ src: cover, sizes: 'any' }] : [],
        },
        null,
        1,
      ),
    });
  }
  return files;
}

/** A page of labels to print and put beside the exhibits: the number to type, the title, and a code that opens the stop. */
export function labels(p: Project, items: readonly Item[], address: string, qr: (text: string) => string): string {
  const base = address.replace(/\/*$/, '/');
  return `<!DOCTYPE html>
<html lang="${x(p.language || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Labels for ${x(p.title)}</title>
<style>
@page { size: A4; margin: 12mm; }
* { box-sizing: border-box; }
body { margin: 0; color: #111; background: #fff; font-family: "Noto Sans", "Noto Sans Devanagari", "Noto Sans Kannada", system-ui, sans-serif; }
ol { display: grid; grid-template-columns: repeat(2, 90mm); gap: 6mm; margin: 0; padding: 0; list-style: none; }
li { display: grid; grid-template-columns: 1fr 34mm; gap: 4mm; align-items: end; height: 62mm; padding: 6mm; border: 0.3mm solid #999; break-inside: avoid; }
b { display: block; align-self: start; font-size: 26mm; line-height: 0.9; font-variant-numeric: tabular-nums; }
h2 { align-self: end; margin: 0; font-size: 5mm; line-height: 1.2; overflow-wrap: anywhere; }
li > div { display: grid; height: 100%; min-width: 0; }
svg { display: block; width: 34mm; height: 34mm; }
</style>
</head>
<body>
<ol>
${items
  .filter((i) => i.number)
  .map((i) => `<li><div><b>${i.number}</b><h2>${x(i.title)}</h2></div>${qr(`${base}?n=${i.number}`)}</li>`)
  .join('\n')}
</ol>
</body>
</html>
`;
}
