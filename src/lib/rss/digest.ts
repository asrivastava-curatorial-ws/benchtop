/** Articles gathered into something to keep, print or send: an e-book, a web page, an e-mail, Markdown or a table. */
import { type BookFile, writeEpub, xhtml, xml } from '../ebook/epub-write';
import { rfc822, rfc3339 } from './dates';
import { plain } from './read';
import { escapeAttribute, escapeHtml } from './tree';

export interface Entry {
  title: string;
  feed: string;
  author: string;
  date: number;
  link: string;
  /** Safe HTML; pictures stand as <img data-picture="address">. */
  html: string;
  note: string;
}
export interface Digest {
  title: string;
  intro: string;
  language: string;
  /** Under the name of their feed, or all by date. */
  group: 'feed' | 'date';
  entries: Entry[];
  /** What a picture's address became. */
  pictures: Map<string, { type: string; data: Uint8Array }>;
  now: number;
}

const day = (at: number, language: string): string => new Date(at).toLocaleDateString(language || undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif' };

export function groups(d: Digest): { name: string; entries: Entry[] }[] {
  const sorted = [...d.entries].sort((a, b) => b.date - a.date);
  const out = new Map<string, Entry[]>();
  for (const e of sorted) {
    const key = d.group === 'feed' ? e.feed : day(e.date, d.language);
    out.set(key, [...(out.get(key) ?? []), e]);
  }
  const list = [...out].map(([name, entries]) => ({ name, entries }));
  return d.group === 'feed' ? list.sort((a, b) => a.name.localeCompare(b.name)) : list;
}

/** Puts the pictures in: `place` gives each its address, or null to leave it out. */
const withPictures = (html: string, place: (url: string) => string | null): string =>
  html
    .replace(/<img\b([^>]*?)\sdata-picture="([^"]*)"([^>]*)>/g, (_, a: string, url: string, b: string) => {
      const src = place(url.replaceAll('&amp;', '&'));
      return src ? `<img src="${escapeAttribute(src)}"${a}${b}>` : '';
    })
    .replace(/<a\b([^>]*?)\sdata-link="([^"]*)"([^>]*)>/g, (_, a: string, url: string, b: string) => `<a href="${url}"${`${a}${b}`.replace(/\s(role|tabindex|title)="[^"]*"/g, '')}>`);

const base64 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 32_768) out += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return btoa(out);
};

const CSS = `body{font-family:Georgia,"Noto Serif",serif;line-height:1.55;margin:0 5%}h1,h2,h3{font-family:"Helvetica Neue",Arial,"Noto Sans",sans-serif;line-height:1.25}img{max-width:100%;height:auto}.by{color:#555;font-size:.85em;margin-top:-.4em}.note{border-left:3px solid #888;padding-left:.8em;font-style:italic}blockquote{margin-left:1em;color:#333}pre{white-space:pre-wrap;font-size:.85em}table{border-collapse:collapse}td,th{border:1px solid #999;padding:.2em .5em}`;

const byline = (e: Entry, d: Digest, feed = true): string => [feed ? e.feed : '', e.author, day(e.date, d.language)].filter(Boolean).map(escapeHtml).join(', ');

export function toEpub(d: Digest): Uint8Array {
  const files: BookFile[] = [];
  const names = new Map<string, string>();
  const place = (url: string) => {
    const known = names.get(url);
    if (known) return known;
    const p = d.pictures.get(url);
    // E-readers show these; the rest stays out.
    if (!p || !/^image\/(jpeg|png|gif|svg\+xml|webp)$/.test(p.type)) return null;
    const file = `images/${names.size + 1}.${EXT[p.type]}`;
    names.set(url, file);
    files.push({ file, type: p.type, data: p.data });
    return file;
  };
  const list = groups(d);
  let n = 0;
  return writeEpub({
    id: `urn:uuid:${crypto.randomUUID()}`,
    title: d.title,
    authors: [],
    publisher: 'Benchtop RSS Studio',
    language: d.language || 'en',
    description: d.intro,
    date: rfc3339(d.now).slice(0, 10),
    css: CSS,
    files,
    pages: [
      {
        file: 'start.xhtml',
        title: d.title,
        level: 0,
        type: 'titlepage',
        html: `<h1>${escapeHtml(d.title)}</h1><p class="by">${escapeHtml(day(d.now, d.language))}</p>${d.intro ? `<p>${escapeHtml(d.intro)}</p>` : ''}<p>${d.entries.length} articles</p>`,
      },
      ...list.flatMap((g) => [
        { file: `part-${++n}.xhtml`, title: g.name, level: 1, html: `<h1>${escapeHtml(g.name)}</h1><ul>${g.entries.map((e) => `<li>${escapeHtml(e.title)}</li>`).join('')}</ul>` },
        ...g.entries.map((e) => ({
          file: `article-${++n}.xhtml`,
          title: e.title,
          level: 2,
          html: `<h2>${escapeHtml(e.title)}</h2><p class="by">${byline(e, d)}</p>${e.note ? `<p class="note">${escapeHtml(e.note)}</p>` : ''}${withPictures(e.html, place)}${e.link ? `<p class="by"><a href="${escapeAttribute(e.link)}">${escapeHtml(e.link)}</a></p>` : ''}`,
        })),
      ]),
    ],
  });
}

export function toPage(d: Digest, options: { embed: boolean } = { embed: true }): string {
  const place = (url: string) => {
    const p = d.pictures.get(url);
    return options.embed ? (p ? `data:${p.type};base64,${base64(p.data)}` : null) : url;
  };
  const list = groups(d);
  let n = 0;
  const all = list.map((g) => ({ ...g, entries: g.entries.map((e) => ({ e, id: `a${++n}` })) }));
  return `<!doctype html>
<html lang="${escapeAttribute(d.language || 'en')}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(d.title)}</title>
<style>${CSS}body{max-width:44rem;margin:0 auto;padding:2rem 1.2rem}nav li{margin:.2rem 0}article{border-top:1px solid #ccc;margin-top:2.2rem;padding-top:.6rem}@media print{nav{break-after:page}article{break-inside:auto}h2,h3{break-after:avoid}img{max-height:14cm}a{color:inherit;text-decoration:none}}</style></head>
<body>
<h1>${escapeHtml(d.title)}</h1>
<p class="by">${escapeHtml(day(d.now, d.language))}</p>
${d.intro ? `<p>${escapeHtml(d.intro)}</p>` : ''}
<nav aria-label="Contents">${all.map((g) => `<h2>${escapeHtml(g.name)}</h2><ul>${g.entries.map(({ e, id }) => `<li><a href="#${id}">${escapeHtml(e.title)}</a></li>`).join('')}</ul>`).join('')}</nav>
${all
  .map((g) =>
    g.entries
      .map(
        ({ e, id }) =>
          `<article id="${id}"><h2>${e.link ? `<a href="${escapeAttribute(e.link)}">${escapeHtml(e.title)}</a>` : escapeHtml(e.title)}</h2><p class="by">${byline(e, d)}</p>${e.note ? `<p class="note">${escapeHtml(e.note)}</p>` : ''}${withPictures(e.html, place)}</article>`,
      )
      .join('\n'),
  )
  .join('\n')}
</body></html>
`;
}

/** A newsletter to send from any mail program: titles, first lines and links, in plain text and HTML. */
export function toMail(d: Digest, lines = 60): string {
  const lead = (e: Entry) => {
    const words = plain(e.html).split(' ');
    return words.length > lines ? `${words.slice(0, lines).join(' ')}…` : words.join(' ');
  };
  const wrap = (t: string) => (t.match(/.{1,76}/g) ?? []).join('\r\n');
  const utf8 = (t: string) => wrap(base64(new TextEncoder().encode(t)));
  const list = groups(d);
  const text = `${d.title}\n${day(d.now, d.language)}\n\n${d.intro ? `${d.intro}\n\n` : ''}${list.map((g) => `${g.name.toUpperCase()}\n\n${g.entries.map((e) => `${e.title}\n${lead(e)}\n${e.link}\n`).join('\n')}`).join('\n')}`;
  const html = `<!doctype html><html lang="${escapeAttribute(d.language || 'en')}"><body style="margin:0;background:#f4f4f4"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;font-family:Arial,Helvetica,sans-serif;color:#222222"><tr><td style="padding:28px 32px 8px"><h1 style="margin:0;font-size:26px;line-height:32px">${escapeHtml(d.title)}</h1><p style="margin:6px 0 0;color:#666666;font-size:14px">${escapeHtml(day(d.now, d.language))}</p>${d.intro ? `<p style="font-size:16px;line-height:24px">${escapeHtml(d.intro)}</p>` : ''}</td></tr>${list
    .map(
      (g) =>
        `<tr><td style="padding:16px 32px 0"><h2 style="margin:0;font-size:15px;color:#1a7f37">${escapeHtml(g.name)}</h2></td></tr>${g.entries.map((e) => `<tr><td style="padding:10px 32px"><p style="margin:0;font-size:18px;line-height:24px;font-weight:bold">${e.link ? `<a href="${escapeAttribute(e.link)}" style="color:#0b57d0;text-decoration:none">${escapeHtml(e.title)}</a>` : escapeHtml(e.title)}</p><p style="margin:4px 0 0;font-size:15px;line-height:22px">${escapeHtml(lead(e))}</p></td></tr>`).join('')}`,
    )
    .join('')}<tr><td style="padding:20px 32px 28px;color:#888888;font-size:12px">Made with Benchtop RSS Studio</td></tr></table></td></tr></table></body></html>`;
  const edge = `=_digest_${d.now.toString(36)}`;
  return [
    `Subject: =?UTF-8?B?${base64(new TextEncoder().encode(d.title))}?=`,
    `Date: ${rfc822(d.now).replace('GMT', '+0000')}`,
    'X-Unsent: 1',
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${edge}"`,
    '',
    `--${edge}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    utf8(text),
    `--${edge}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    utf8(html),
    `--${edge}--`,
    '',
  ].join('\r\n');
}

const cell = (t: string): string => (/[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t);
export const toCsv = (d: Digest): string =>
  `\ufeff${[['Title', 'Feed', 'Author', 'Date', 'Link', 'Text', 'Note'], ...[...d.entries].sort((a, b) => b.date - a.date).map((e) => [e.title, e.feed, e.author, rfc3339(e.date), e.link, plain(e.html).slice(0, 5000), e.note])].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;

export function toMarkdown(d: Digest, turn: (html: string) => string): string {
  return `# ${d.title}\n\n${day(d.now, d.language)}\n\n${d.intro ? `${d.intro}\n\n` : ''}${groups(d)
    .map(
      (g) =>
        `## ${g.name}\n\n${g.entries.map((e) => `### ${e.link ? `[${e.title}](${e.link})` : e.title}\n\n${[e.author, day(e.date, d.language)].filter(Boolean).join(', ')}\n\n${e.note ? `> ${e.note}\n\n` : ''}${turn(withPictures(e.html, (url) => url)).trim()}\n`).join('\n')}`,
    )
    .join('\n')}`;
}
export { xhtml, xml };
