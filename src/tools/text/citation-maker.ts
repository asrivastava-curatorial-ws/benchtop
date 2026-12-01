import { ToolError } from '../../lib/errors';
import { defineTextTool } from '../types';

export interface Ref {
  type: string;
  authors: { family: string; given: string }[];
  title: string;
  container: string;
  publisher: string;
  place: string;
  year: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  url: string;
  accessed: string;
  edition: string;
}

/** Reads "key: value" blocks separated by blank lines. Authors: "Family, Given; Family, Given". */
export function readRefs(text: string): Ref[] {
  return text
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const f: Record<string, string> = {};
      for (const line of block.split(/\r?\n/)) {
        const m = /^\s*([A-Za-z ]+?)\s*:\s*(.*)$/.exec(line);
        if (m) f[(m[1] as string).toLowerCase().replace(/\s+/g, '')] = (m[2] as string).trim();
      }
      const authors = (f.authors ?? f.author ?? '')
        .split(/;|\band\b/)
        .map((a) => a.trim())
        .filter(Boolean)
        .map((a) => {
          const [family, given = ''] = a.includes(',') ? a.split(',').map((x) => x.trim()) : [a.split(' ').pop() ?? a, a.split(' ').slice(0, -1).join(' ')];
          return { family: family ?? a, given };
        });
      if (!f.title) throw new ToolError(`A reference has no "title:" line:\n${block}`);
      return {
        type: (f.type ?? (f.journal ? 'article' : f.publisher ? 'book' : 'web')).toLowerCase(),
        authors,
        title: f.title,
        container: f.journal ?? f.website ?? f.container ?? f.booktitle ?? '',
        publisher: f.publisher ?? '',
        place: f.place ?? f.city ?? '',
        year: f.year ?? f.date ?? 'n.d.',
        volume: f.volume ?? '',
        issue: f.issue ?? f.number ?? '',
        pages: f.pages ?? '',
        doi: (f.doi ?? '').replace(/^https?:\/\/(dx\.)?doi\.org\//, ''),
        url: f.url ?? '',
        accessed: f.accessed ?? '',
        edition: f.edition ?? '',
      };
    });
}

const initials = (given: string, dots = true) =>
  given
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((g) => `${g[0]}${dots ? '.' : ''}`)
    .join(dots ? ' ' : '');
const list = (names: string[], and: string) =>
  names.length <= 1 ? (names[0] ?? '') : names.length === 2 ? `${names[0]} ${and} ${names[1]}` : `${names.slice(0, -1).join(', ')}, ${and} ${names[names.length - 1]}`;
const link = (r: Ref) => (r.doi ? `https://doi.org/${r.doi}` : r.url);

export function format(r: Ref, style: string, n = 1): string {
  const a = r.authors;
  switch (style) {
    case 'mla': {
      const who =
        a.length === 0
          ? ''
          : a.length === 1
            ? `${a[0]?.family}, ${a[0]?.given}. `
            : a.length === 2
              ? `${a[0]?.family}, ${a[0]?.given}, and ${a[1]?.given} ${a[1]?.family}. `
              : `${a[0]?.family}, ${a[0]?.given}, et al. `;
      if (r.type === 'article')
        return `${who}"${r.title}." *${r.container}*, ${r.volume ? `vol. ${r.volume}, ` : ''}${r.issue ? `no. ${r.issue}, ` : ''}${r.year}${r.pages ? `, pp. ${r.pages}` : ''}${link(r) ? `, ${link(r).replace(/^https?:\/\//, '')}` : ''}.`;
      if (r.type === 'book') return `${who}*${r.title}*.${r.edition ? ` ${r.edition} ed.,` : ''} ${r.publisher}, ${r.year}.`;
      return `${who}"${r.title}." *${r.container || r.publisher}*, ${r.year}${r.url ? `, ${r.url.replace(/^https?:\/\//, '')}` : ''}.${r.accessed ? ` Accessed ${r.accessed}.` : ''}`;
    }
    case 'chicago': {
      const who = list(
        a.map((x, i) => (i === 0 ? `${x.family}, ${x.given}` : `${x.given} ${x.family}`)),
        'and',
      );
      if (r.type === 'article')
        return `${who}. ${r.year}. "${r.title}." *${r.container}* ${r.volume}${r.issue ? ` (${r.issue})` : ''}${r.pages ? `: ${r.pages}` : ''}.${link(r) ? ` ${link(r)}.` : ''}`;
      if (r.type === 'book') return `${who}. ${r.year}. *${r.title}*. ${r.place ? `${r.place}: ` : ''}${r.publisher}.`;
      return `${who}. ${r.year}. "${r.title}." ${r.container || r.publisher}.${r.accessed ? ` Accessed ${r.accessed}.` : ''} ${r.url}.`;
    }
    case 'ieee': {
      const who = list(
        a.map((x) => `${initials(x.given)} ${x.family}`),
        'and',
      );
      if (r.type === 'article')
        return `[${n}] ${who}, "${r.title}," *${r.container}*, ${r.volume ? `vol. ${r.volume}, ` : ''}${r.issue ? `no. ${r.issue}, ` : ''}${r.pages ? `pp. ${r.pages}, ` : ''}${r.year}${r.doi ? `, doi: ${r.doi}` : ''}.`;
      if (r.type === 'book') return `[${n}] ${who}, *${r.title}*${r.edition ? `, ${r.edition} ed` : ''}. ${r.place ? `${r.place}: ` : ''}${r.publisher}, ${r.year}.`;
      return `[${n}] ${who}, "${r.title}," ${r.container || r.publisher}. [Online]. Available: ${r.url}${r.accessed ? ` (accessed ${r.accessed})` : ''}.`;
    }
    case 'harvard': {
      const who = list(
        a.map((x) => `${x.family}, ${initials(x.given)}`),
        'and',
      );
      if (r.type === 'article')
        return `${who} (${r.year}) '${r.title}', *${r.container}*, ${r.volume}${r.issue ? `(${r.issue})` : ''}${r.pages ? `, pp. ${r.pages}` : ''}.${link(r) ? ` Available at: ${link(r)}.` : ''}`;
      if (r.type === 'book') return `${who} (${r.year}) *${r.title}*.${r.edition ? ` ${r.edition} edn.` : ''} ${r.place ? `${r.place}: ` : ''}${r.publisher}.`;
      return `${who} (${r.year}) *${r.title}*. Available at: ${r.url}${r.accessed ? ` (Accessed: ${r.accessed})` : ''}.`;
    }
    case 'vancouver': {
      const who =
        a
          .slice(0, 6)
          .map((x) => `${x.family} ${initials(x.given, false)}`)
          .join(', ') + (a.length > 6 ? ', et al' : '');
      if (r.type === 'article') return `${n}. ${who}. ${r.title}. ${r.container}. ${r.year};${r.volume}${r.issue ? `(${r.issue})` : ''}${r.pages ? `:${r.pages}` : ''}.${r.doi ? ` doi:${r.doi}` : ''}`;
      if (r.type === 'book') return `${n}. ${who}. ${r.title}.${r.edition ? ` ${r.edition} ed.` : ''} ${r.place ? `${r.place}: ` : ''}${r.publisher}; ${r.year}.`;
      return `${n}. ${who}. ${r.title} [Internet]. ${r.container || r.publisher}; ${r.year}${r.accessed ? ` [cited ${r.accessed}]` : ''}. Available from: ${r.url}`;
    }
    case 'bibtex': {
      const key = `${(a[0]?.family ?? 'anon').toLowerCase().replace(/[^a-z]/g, '')}${r.year.replace(/\D/g, '')}`;
      const fields: [string, string][] = [
        ['author', a.map((x) => `${x.family}, ${x.given}`).join(' and ')],
        ['title', r.title],
        [
          r.type === 'article' ? 'journal' : r.type === 'book' ? 'publisher' : 'howpublished',
          r.type === 'article' ? r.container : r.type === 'book' ? r.publisher : r.url ? `\\url{${r.url}}` : r.container,
        ],
        ['year', r.year],
        ['volume', r.volume],
        ['number', r.issue],
        ['pages', r.pages.replace(/-/g, '--')],
        ['doi', r.doi],
        ['address', r.place],
        ['edition', r.edition],
      ];
      return `@${r.type === 'article' ? 'article' : r.type === 'book' ? 'book' : 'misc'}{${key},\n${fields
        .filter(([, v]) => v)
        .map(([k, v]) => `  ${k} = {${v}}`)
        .join(',\n')}\n}`;
    }
    case 'ris':
      return [
        `TY  - ${r.type === 'article' ? 'JOUR' : r.type === 'book' ? 'BOOK' : 'ELEC'}`,
        ...a.map((x) => `AU  - ${x.family}, ${x.given}`),
        `TI  - ${r.title}`,
        r.container && `JO  - ${r.container}`,
        r.publisher && `PB  - ${r.publisher}`,
        r.place && `CY  - ${r.place}`,
        `PY  - ${r.year}`,
        r.volume && `VL  - ${r.volume}`,
        r.issue && `IS  - ${r.issue}`,
        r.pages && `SP  - ${r.pages.split('-')[0]}`,
        r.pages.includes('-') && `EP  - ${r.pages.split('-')[1]}`,
        r.doi && `DO  - ${r.doi}`,
        r.url && `UR  - ${r.url}`,
        'ER  - ',
      ]
        .filter(Boolean)
        .join('\n');
    default: {
      const who =
        a.length === 0
          ? ''
          : a.length > 20
            ? `${a
                .slice(0, 19)
                .map((x) => `${x.family}, ${initials(x.given)}`)
                .join(', ')}, … ${a[a.length - 1]?.family}, ${initials(a[a.length - 1]?.given ?? '')}`
            : list(
                a.map((x) => `${x.family}, ${initials(x.given)}`),
                '&',
              );
      if (r.type === 'article')
        return `${who} (${r.year}). ${r.title}. *${r.container}*${r.volume ? `, *${r.volume}*` : ''}${r.issue ? `(${r.issue})` : ''}${r.pages ? `, ${r.pages}` : ''}.${link(r) ? ` ${link(r)}` : ''}`;
      if (r.type === 'book') return `${who} (${r.year}). *${r.title}*${r.edition ? ` (${r.edition} ed.)` : ''}. ${r.publisher}.${link(r) ? ` ${link(r)}` : ''}`;
      return `${who} (${r.year}). *${r.title}*. ${r.container || r.publisher}. ${r.url}`;
    }
  }
}

const SAMPLE = `type: article
authors: Visvesvaraya, M.; Rao, Ananya
title: Science centres and informal learning in India
journal: Journal of Science Communication
year: 2024
volume: 23
issue: 4
pages: 112-130
doi: 10.1234/jsc.2024.0042

type: book
authors: Srivastava, Abhisht
title: Designing interactive exhibits
publisher: National Council of Science Museums
place: Kolkata
year: 2023
edition: 2nd

type: web
authors: Smith, Jane
title: How museums use digital twins
website: Museum Tech Review
year: 2025
url: https://example.org/digital-twins
accessed: 12 March 2026`;

export default defineTextTool({
  input: { label: 'References ("key: value" lines, a blank line between references)', sample: SAMPLE },
  output: { label: 'Bibliography' },
  options: [
    {
      key: 'style',
      label: 'Style',
      type: 'select',
      choices: [
        { value: 'apa', label: 'APA 7' },
        { value: 'mla', label: 'MLA 9' },
        { value: 'chicago', label: 'Chicago (author–date)' },
        { value: 'harvard', label: 'Harvard' },
        { value: 'ieee', label: 'IEEE' },
        { value: 'vancouver', label: 'Vancouver' },
        { value: 'bibtex', label: 'BibTeX' },
        { value: 'ris', label: 'RIS (Zotero, Mendeley, EndNote)' },
      ],
      default: 'apa',
    },
    { key: 'sort', label: 'Sort by author', type: 'toggle', default: true },
  ],
  run(input, o) {
    let refs = readRefs(input);
    const numbered = o.style === 'ieee' || o.style === 'vancouver';
    if (o.sort && !numbered) refs = [...refs].sort((a, b) => (a.authors[0]?.family ?? a.title).localeCompare(b.authors[0]?.family ?? b.title));
    const out = refs.map((r, i) => format(r, String(o.style), i + 1)).join(o.style === 'bibtex' || o.style === 'ris' ? '\n\n' : '\n\n');
    return {
      output: out,
      language: o.style === 'bibtex' || o.style === 'ris' ? 'text' : 'markdown',
      fields: [{ label: 'References', value: String(refs.length) }],
      info: '*Italics* are marked with asterisks (Markdown); paste into a Markdown-aware editor, or replace them. Check capitalisation rules of your style guide for titles.',
    };
  },
});
