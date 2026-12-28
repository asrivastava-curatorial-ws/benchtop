/**
 * Finished books for readers and libraries, around the chapters' MP3 files: the W3C audiobook, EPUB 3 that
 * reads along, and DAISY 2.02 talking books for people who cannot read print.
 */
import { RATE } from '../audio/timeline';
import type { Block, Project } from './model';
import { plainText, escapeXml as x } from './notes';

export interface FinishedChapter {
  id: string;
  title: string;
  /** Path inside the package. */
  audio: string;
  seconds: number;
  /** The text, with the time each paragraph is read; empty when there is no script. */
  script: { block: Block; from: number; to: number }[];
}

export interface PackageFile {
  path: string;
  data: string | Uint8Array;
}

const iso = (s: number): string => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = Math.round((s % 60) * 1000) / 1000;
  return `PT${h ? `${h}H` : ''}${m ? `${m}M` : ''}${rest}S`;
};
/** 0:01:02.345, as SMIL and DAISY write time. */
const clock = (s: number): string => {
  const ms = Math.round(s * 1000);
  return `${Math.floor(ms / 3600000)}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
};
const day = (now: Date) => now.toISOString().slice(0, 10);
const uid = (p: Project) => (p.isbn ? `urn:isbn:${p.isbn.replace(/[^\dX]/gi, '')}` : `urn:uuid:${p.guid || deriveUuid(p.id)}`);
/** The same id for the same project every time. */
export function deriveUuid(seed: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  const out: number[] = [];
  for (let i = 0; i < 16; i++) {
    for (const c of `${seed}/${i}`) {
      a = Math.imul(a ^ c.charCodeAt(0), 0x01000193) >>> 0;
      b = Math.imul(b + c.charCodeAt(0), 0x85ebca6b) >>> 0;
    }
    out.push((a ^ (b >>> 13)) & 255);
  }
  out[6] = (out[6] & 0x0f) | 0x40;
  out[8] = (out[8] & 0x3f) | 0x80;
  const h = out.map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/* ------------------------------------------------------------- W3C audiobook -- */

const page = (title: string, language: string, body: string, head = '') =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${x(language)}" xml:lang="${x(language)}">\n<head><meta charset="utf-8"/><title>${x(title)}</title>${head}</head>\n<body>\n${body}\n</body>\n</html>\n`;

export function w3cAudiobook(p: Project, chapters: readonly FinishedChapter[], cover: { path: string; type: string } | null, now = new Date()): PackageFile[] {
  const person = (name: string) => ({ type: 'Person', name });
  const manifest = {
    '@context': ['https://schema.org', 'https://www.w3.org/ns/pub-context'],
    conformsTo: 'https://www.w3.org/TR/audiobooks/',
    type: 'Audiobook',
    id: uid(p),
    name: p.title,
    ...(p.author ? { author: person(p.author) } : {}),
    ...(p.narrator ? { readBy: person(p.narrator) } : {}),
    ...(p.publisher ? { publisher: { type: 'Organization', name: p.publisher } } : {}),
    ...(p.description ? { description: plainText(p.description) } : {}),
    inLanguage: p.language || 'en',
    ...(/^\d{4}$/.test(p.year) ? { datePublished: p.year } : {}),
    dateModified: now.toISOString(),
    abridged: false,
    accessMode: ['auditory'],
    accessModeSufficient: [{ type: 'ItemList', itemListElement: ['auditory'] }],
    accessibilityFeature: ['tableOfContents'],
    duration: iso(chapters.reduce((n, c) => n + c.seconds, 0)),
    readingOrder: chapters.map((c) => ({ type: 'LinkedResource', url: encodeURI(c.audio), encodingFormat: 'audio/mpeg', name: c.title, duration: iso(c.seconds) })),
    resources: [
      { type: 'LinkedResource', url: 'toc.html', rel: 'contents', encodingFormat: 'text/html', name: 'Contents' },
      ...(cover ? [{ type: 'LinkedResource', url: cover.path, rel: 'cover', encodingFormat: cover.type, name: `Cover of ${p.title}` }] : []),
    ],
  };
  const toc = `<!DOCTYPE html>\n<html lang="${x(p.language || 'en')}">\n<head><meta charset="utf-8"><title>${x(p.title)}</title></head>\n<body>\n<h1>${x(p.title)}</h1>\n<nav role="doc-toc">\n<h2>Contents</h2>\n<ol>\n${chapters.map((c) => `<li><a href="${x(encodeURI(c.audio))}">${x(c.title)}</a></li>`).join('\n')}\n</ol>\n</nav>\n</body>\n</html>\n`;
  return [
    { path: 'publication.json', data: `${JSON.stringify(manifest, null, 2)}\n` },
    { path: 'toc.html', data: toc },
  ];
}

/* ---------------------------------------------------------- EPUB that reads along -- */

const CSS = `body { font-family: serif; line-height: 1.5; margin: 0 5%; }
h1 { font-size: 1.5em; line-height: 1.2; margin: 1.5em 0 1em; text-align: start; }
p { margin: 0 0 0.75em; }
.cover { margin: 0; text-align: center; }
.cover img { max-width: 100%; max-height: 100vh; }
.-epub-media-overlay-active { background: #ffe9a8; color: #1a1a1a; }
`;

export function epubReadAloud(p: Project, chapters: readonly FinishedChapter[], cover: { path: string; type: string } | null, now = new Date()): PackageFile[] {
  const lang = p.language || 'en';
  const files: PackageFile[] = [
    { path: 'mimetype', data: 'application/epub+zip' },
    {
      path: 'META-INF/container.xml',
      data: '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>\n',
    },
    { path: 'OEBPS/style.css', data: CSS },
  ];
  const manifest = ['<item id="css" href="style.css" media-type="text/css"/>', '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'];
  const spine: string[] = [];
  const times: string[] = [];
  let total = 0;
  if (cover) {
    manifest.push(`<item id="cover-image" href="${x(cover.path)}" media-type="${cover.type}" properties="cover-image"/>`, '<item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>');
    spine.push('<itemref idref="cover"/>');
    files.push({
      path: 'OEBPS/cover.xhtml',
      data: page(
        p.title,
        lang,
        `<section class="cover" epub:type="cover"><img src="${x(cover.path)}" alt="Cover of ${x(p.title)}"/></section>`,
        '<link rel="stylesheet" type="text/css" href="style.css"/>',
      ),
    });
  }
  chapters.forEach((c, i) => {
    const n = String(i + 1).padStart(3, '0');
    const list = c.script.length ? c.script : [{ block: { id: 'title', kind: 'heading' as const, text: c.title }, from: 0, to: Math.round(c.seconds * RATE) }];
    const titled = list[0].block.kind === 'heading';
    let level = false;
    const body = list
      .map(({ block }, k) => {
        const tag = block.kind === 'heading' ? (level ? 'h2' : 'h1') : 'p';
        if (block.kind === 'heading') level = true;
        return `<${tag} id="b${k + 1}">${x(block.text)}</${tag}>`;
      })
      .join('\n');
    files.push({
      path: `OEBPS/ch${n}.xhtml`,
      data: page(
        c.title,
        lang,
        `<section id="sec" epub:type="chapter" role="doc-chapter"${titled ? ' aria-labelledby="b1"' : ` aria-label="${x(c.title)}"`}>\n${body}\n</section>`,
        '<link rel="stylesheet" type="text/css" href="style.css"/>',
      ),
    });
    const end = c.seconds;
    const pars = list.map(({ from, to }, k) => {
      const a = Math.min(end, from / RATE);
      const b = Math.min(end, Math.max(a + 0.001, to / RATE));
      return { k, a, b };
    });
    const long = pars.reduce((s, q) => s + q.b - q.a, 0);
    total += long;
    files.push({
      path: `OEBPS/ch${n}.smil`,
      data: `<?xml version="1.0" encoding="UTF-8"?>\n<smil xmlns="http://www.w3.org/ns/SMIL" xmlns:epub="http://www.idpf.org/2007/ops" version="3.0">\n<body>\n<seq id="s1" epub:textref="ch${n}.xhtml#sec" epub:type="chapter">\n${pars.map((q) => `<par id="p${q.k + 1}"><text src="ch${n}.xhtml#b${q.k + 1}"/><audio src="${x(c.audio)}" clipBegin="${clock(q.a)}" clipEnd="${clock(q.b)}"/></par>`).join('\n')}\n</seq>\n</body>\n</smil>\n`,
    });
    manifest.push(
      `<item id="ch${n}" href="ch${n}.xhtml" media-type="application/xhtml+xml" media-overlay="mo${n}"/>`,
      `<item id="mo${n}" href="ch${n}.smil" media-type="application/smil+xml"/>`,
      `<item id="a${n}" href="${x(c.audio)}" media-type="audio/mpeg"/>`,
    );
    spine.push(`<itemref idref="ch${n}"/>`);
    times.push(`<meta property="media:duration" refines="#mo${n}">${clock(long)}</meta>`);
  });
  files.push({
    path: 'OEBPS/nav.xhtml',
    data: page(
      'Contents',
      lang,
      `<nav epub:type="toc" role="doc-toc" id="toc"><h1>Contents</h1>\n<ol>\n${chapters.map((c, i) => `<li><a href="ch${String(i + 1).padStart(3, '0')}.xhtml">${x(c.title)}</a></li>`).join('\n')}\n</ol></nav>`,
      '<link rel="stylesheet" type="text/css" href="style.css"/>',
    ),
  });
  files.push({
    path: 'OEBPS/package.opf',
    data: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${x(lang)}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">${x(uid(p))}</dc:identifier>
<dc:title>${x(p.title)}</dc:title>
<dc:language>${x(lang)}</dc:language>
${p.author ? `<dc:creator id="author">${x(p.author)}</dc:creator>\n<meta refines="#author" property="role" scheme="marc:relators">aut</meta>\n` : ''}${p.narrator ? `<dc:contributor id="narrator">${x(p.narrator)}</dc:contributor>\n<meta refines="#narrator" property="role" scheme="marc:relators">nrt</meta>\n<meta property="media:narrator">${x(p.narrator)}</meta>\n` : ''}${p.publisher ? `<dc:publisher>${x(p.publisher)}</dc:publisher>\n` : ''}${p.description ? `<dc:description>${x(plainText(p.description))}</dc:description>\n` : ''}${p.copyright ? `<dc:rights>${x(p.copyright)}</dc:rights>\n` : ''}${/^\d{4}$/.test(p.year) ? `<dc:date>${p.year}</dc:date>\n` : ''}<meta property="dcterms:modified">${now.toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
<meta property="media:duration">${clock(total)}</meta>
${times.join('\n')}
<meta property="media:active-class">-epub-media-overlay-active</meta>
<meta property="schema:accessMode">textual</meta>
<meta property="schema:accessMode">auditory</meta>
<meta property="schema:accessModeSufficient">textual</meta>
<meta property="schema:accessModeSufficient">auditory</meta>
<meta property="schema:accessibilityFeature">synchronizedAudioText</meta>
<meta property="schema:accessibilityFeature">tableOfContents</meta>
<meta property="schema:accessibilityHazard">none</meta>
<meta property="schema:accessibilitySummary">Text with recorded narration that follows it paragraph by paragraph.</meta>
${cover ? '<meta name="cover" content="cover-image"/>\n' : ''}</metadata>
<manifest>
${manifest.join('\n')}
</manifest>
<spine>
${spine.join('\n')}
</spine>
</package>
`,
  });
  return files;
}

/* ---------------------------------------------------------------- DAISY 2.02 -- */

const XHTML1 = '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">';

export function daisy(p: Project, chapters: readonly FinishedChapter[], now = new Date()): PackageFile[] {
  const lang = p.language || 'en';
  const id = uid(p);
  const full = chapters.some((c) => c.script.length > 1);
  const total = chapters.reduce((n, c) => n + c.seconds, 0);
  const files: PackageFile[] = [];
  const nav: string[] = [];
  const text: string[] = [];
  const smils: string[] = [];
  let gone = 0;
  let k = 0;
  chapters.forEach((c, i) => {
    const n = String(i + 1).padStart(4, '0');
    const smil = `${n}.smil`;
    const list = c.script.length ? c.script : [{ block: { id: 't', kind: 'heading' as const, text: c.title }, from: 0, to: Math.round(c.seconds * RATE) }];
    const headed = list[0].block.kind === 'heading';
    const rows = headed ? list : [{ block: { id: 't', kind: 'heading' as const, text: c.title }, from: 0, to: list[0].from }, ...list];
    const pars = rows.map(({ block, from, to }, r) => {
      k++;
      const key = `x${String(k).padStart(5, '0')}`;
      const a = r === 0 ? 0 : Math.min(c.seconds, from / RATE);
      const b = r === rows.length - 1 ? c.seconds : Math.min(c.seconds, Math.max(rows[r + 1].from / RATE, to / RATE));
      const head = r === 0;
      if (head) nav.push(`<h1 class="${i === 0 ? 'title' : 'section'}" id="${key}n"><a href="${smil}#t${key}">${x(c.title)}</a></h1>`);
      const tag = block.kind === 'heading' ? (head ? 'h1' : 'h2') : 'p';
      if (full) text.push(`<${tag} id="${key}"><a href="${smil}#t${key}">${x(block.text)}</a></${tag}>`);
      return `<par endsync="last" id="p${key}"><text src="${full ? `text.html#${key}` : `ncc.html#${key}n`}" id="t${key}"/><seq><audio src="${x(c.audio)}" clip-begin="npt=${a.toFixed(3)}s" clip-end="npt=${Math.max(a + 0.001, b).toFixed(3)}s" id="a${key}"/></seq></par>`;
    });
    files.push({
      path: smil,
      data: `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE smil PUBLIC "-//W3C//DTD SMIL 1.0//EN" "http://www.w3.org/TR/REC-smil/SMIL10.dtd">\n<smil>\n<head>\n<meta name="dc:format" content="Daisy 2.02"/>\n<meta name="dc:identifier" content="${x(id)}"/>\n<meta name="dc:title" content="${x(p.title)}"/>\n<meta name="title" content="${x(c.title)}"/>\n<meta name="ncc:generator" content="Benchtop"/>\n<meta name="ncc:totalElapsedTime" content="${clock(gone)}"/>\n<meta name="ncc:timeInThisSmil" content="${clock(c.seconds)}"/>\n<layout><region id="txtView"/></layout>\n</head>\n<body>\n<seq dur="${c.seconds.toFixed(3)}s">\n${pars.join('\n')}\n</seq>\n</body>\n</smil>\n`,
    });
    smils.push(`<ref src="${smil}" title="${x(c.title)}" id="ms${n}"/>`);
    gone += c.seconds;
  });
  const metas = (extra: string) =>
    `<meta http-equiv="Content-type" content="text/html; charset=utf-8"/>\n<meta name="dc:title" content="${x(p.title)}"/>\n<meta name="dc:creator" content="${x(p.author || 'Unknown')}"/>\n<meta name="dc:date" content="${day(now)}"/>\n<meta name="dc:format" content="Daisy 2.02"/>\n<meta name="dc:identifier" content="${x(id)}"/>\n<meta name="dc:language" content="${x(lang)}"/>\n<meta name="dc:publisher" content="${x(p.publisher || p.author || 'Benchtop')}"/>\n${extra}`;
  const count = files.length + 2 + (full ? 1 : 0) + chapters.length;
  files.push({
    path: 'ncc.html',
    data: `<?xml version="1.0" encoding="utf-8"?>\n${XHTML1}\n<html xmlns="http://www.w3.org/1999/xhtml" lang="${x(lang)}" xml:lang="${x(lang)}">\n<head>\n<title>${x(p.title)}</title>\n${metas(`<meta name="ncc:charset" content="utf-8"/>\n<meta name="ncc:generator" content="Benchtop"/>\n<meta name="ncc:narrator" content="${x(p.narrator || 'Unknown')}"/>\n<meta name="ncc:producedDate" content="${day(now)}"/>\n<meta name="ncc:tocItems" content="${nav.length}"/>\n<meta name="ncc:depth" content="1"/>\n<meta name="ncc:files" content="${count}"/>\n<meta name="ncc:totalTime" content="${clock(total).replace(/\.\d+$/, '')}"/>\n<meta name="ncc:multimediaType" content="${full ? 'audioFullText' : 'audioNcc'}"/>\n<meta name="ncc:pageFront" content="0"/>\n<meta name="ncc:pageNormal" content="0"/>\n<meta name="ncc:pageSpecial" content="0"/>\n<meta name="ncc:maxPageNormal" content="0"/>\n<meta name="ncc:setInfo" content="1 of 1"/>`)}\n</head>\n<body>\n${nav.join('\n')}\n</body>\n</html>\n`,
  });
  files.push({
    path: 'master.smil',
    data: `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE smil PUBLIC "-//W3C//DTD SMIL 1.0//EN" "http://www.w3.org/TR/REC-smil/SMIL10.dtd">\n<smil>\n<head>\n<meta name="dc:format" content="Daisy 2.02"/>\n<meta name="dc:identifier" content="${x(id)}"/>\n<meta name="dc:title" content="${x(p.title)}"/>\n<meta name="ncc:generator" content="Benchtop"/>\n<meta name="ncc:timeInThisSmil" content="${clock(total)}"/>\n<layout><region id="txtView"/></layout>\n</head>\n<body>\n${smils.join('\n')}\n</body>\n</smil>\n`,
  });
  if (full)
    files.push({
      path: 'text.html',
      data: `<?xml version="1.0" encoding="utf-8"?>\n${XHTML1}\n<html xmlns="http://www.w3.org/1999/xhtml" lang="${x(lang)}" xml:lang="${x(lang)}">\n<head>\n<title>${x(p.title)}</title>\n${metas('<meta name="ncc:generator" content="Benchtop"/>')}\n</head>\n<body>\n${text.join('\n')}\n</body>\n</html>\n`,
    });
  return files;
}

/* --------------------------------------------------------------- lists of files -- */

export const m3u = (list: readonly { title: string; audio: string; seconds: number }[], title: string): string =>
  `#EXTM3U\n#PLAYLIST:${title}\n${list.map((c) => `#EXTINF:${Math.round(c.seconds)},${c.title}\n${c.audio}`).join('\n')}\n`;

/** A CUE sheet for one long file: chapters for players that know no others. */
export function cue(p: Project, file: string, type: 'MP3' | 'WAVE', marks: readonly { title: string; start: number }[]): string {
  const q = (t: string) => `"${t.replace(/"/g, "'")}"`;
  const at = (s: number) => {
    const f = Math.round(s * 75);
    return `${String(Math.floor(f / 4500)).padStart(2, '0')}:${String(Math.floor(f / 75) % 60).padStart(2, '0')}:${String(f % 75).padStart(2, '0')}`;
  };
  return `${p.author ? `PERFORMER ${q(p.author)}\n` : ''}TITLE ${q(p.title)}\nFILE ${q(file)} ${type}\n${marks
    .slice(0, 99)
    .map((m, i) => `  TRACK ${String(i + 1).padStart(2, '0')} AUDIO\n    TITLE ${q(m.title)}\n    INDEX 01 ${at(m.start)}`)
    .join('\n')}\n`;
}

/** File names every shop and every disk takes: plain letters and digits, with a number in front. */
export function fileName(index: number, title: string, count = 99): string {
  const plain = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .replace(/ /g, '-')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${String(index).padStart(Math.max(2, String(count).length), '0')}${plain ? `-${plain}` : ''}`;
}
