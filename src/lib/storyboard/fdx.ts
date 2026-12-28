/** Final Draft scripts (.fdx): read into Fountain's elements, and written from them. */
import { escapeXml } from '../text';
import { attr, parseXml, rootElement, type XmlElement, type XmlNode } from '../xml-scan';
import { type Element, goesOn, type Kind, runsOf, type Script } from './fountain';

const isElement = (n: XmlNode): n is XmlElement => n.type === 'element';
const kids = (e: XmlElement, name: string): XmlElement[] => e.children.filter(isElement).filter((c) => c.name === name);
const KINDS: Record<string, Kind> = {
  'scene heading': 'scene',
  action: 'action',
  character: 'character',
  dialogue: 'dialogue',
  parenthetical: 'parenthetical',
  transition: 'transition',
  lyrics: 'lyrics',
  singing: 'lyrics',
  general: 'action',
  shot: 'action',
  'new act': 'centred',
  'end of act': 'centred',
  'cast list': 'action',
};
/** The words of a paragraph with stars and lines for their style. */
function textOf(p: XmlElement): string {
  return kids(p, 'Text')
    .map((t) => {
      const text = t.children
        .map((c) => (c.type === 'text' ? c.value : ''))
        .join('')
        .replace(/[*_\\]/g, (c) => `\\${c}`);
      const style = attr(t, 'Style') ?? '';
      const [, before, own, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? ['', '', text, ''];
      if (!own) return text;
      const stars = `${/Italic/.test(style) ? '*' : ''}${/Bold/.test(style) ? '**' : ''}`;
      const line = /Underline/.test(style) ? '_' : '';
      return `${before}${line}${stars}${own}${stars}${line}${after}`;
    })
    .join('');
}
export function readFdx(source: string): Script {
  const root = rootElement(parseXml(source.replace(/^\uFEFF/, '')));
  if (root?.name !== 'FinalDraft') throw new Error('This is not a Final Draft script.');
  const out: Element[] = [];
  let line = 0;
  const put = (kind: Kind, text: string, more: Partial<Element> = {}) => {
    const last = out[out.length - 1];
    // Final Draft writes a line of dialogue after the other; Fountain knows them as one.
    if (kind === 'dialogue' && last?.kind === 'dialogue' && !!last.dual === !!more.dual) out[out.length - 1] = { ...last, text: `${last.text}\n${text}` };
    else out.push({ kind, text, line, to: line, ...more });
    line += kind === 'character' || kind === 'dialogue' || kind === 'parenthetical' ? 1 : 2;
  };
  const take = (p: XmlElement, dual = false) => {
    const pair = kids(p, 'DualDialogue')[0];
    if (pair) {
      let people = 0;
      for (const q of kids(pair, 'Paragraph')) {
        if ((attr(q, 'Type') ?? '').toLowerCase() === 'character') people++;
        take(q, people > 1);
      }
      return;
    }
    const type = (attr(p, 'Type') ?? 'Action').toLowerCase();
    const kind = KINDS[type] ?? 'action';
    const text = textOf(p).trim();
    const about = kids(p, 'SceneProperties')[0];
    if (!text) return;
    if (attr(p, 'StartsNewPage') === 'Yes' && out.length) put('break', '');
    const number = attr(p, 'Number');
    put(kind, kind === 'parenthetical' && !text.startsWith('(') ? `(${text})` : text, { ...(kind === 'scene' && number ? { number } : {}), ...(dual ? { dual } : {}) });
    const summary = about && kids(about, 'Summary')[0];
    if (summary) {
      const words = kids(summary, 'Paragraph').map(textOf).join(' ').trim();
      if (words) put('synopsis', words);
    }
  };
  for (const c of kids(root, 'Content')) for (const p of kids(c, 'Paragraph')) take(p);
  const title: Record<string, string> = {};
  const page = kids(root, 'TitlePage')[0];
  const words = page
    ? kids(page, 'Content').flatMap((c) =>
        kids(c, 'Paragraph')
          .map(textOf)
          .map((t) => t.trim()),
      )
    : [];
  const filled = words.filter(Boolean);
  if (filled.length) {
    title.Title = filled[0];
    const by = filled.findIndex((t) => /^(written )?by$/i.test(t));
    if (by > 0) {
      title.Credit = filled[by];
      if (filled[by + 1]) title.Author = filled[by + 1];
    }
  }
  return { title, elements: out };
}

const NAMES: Partial<Record<Kind, string>> = {
  scene: 'Scene Heading',
  action: 'Action',
  character: 'Character',
  dialogue: 'Dialogue',
  parenthetical: 'Parenthetical',
  transition: 'Transition',
  lyrics: 'Lyrics',
  centred: 'General',
};
const textXml = (text: string): string =>
  runsOf(text)
    .map((r) => {
      const style = [r.bold && 'Bold', r.italic && 'Italic', r.under && 'Underline'].filter(Boolean).join('+');
      return `<Text${style ? ` Style="${style}"` : ''}>${escapeXml(r.text)}</Text>`;
    })
    .join('');
export function writeFdx(s: Script): string {
  const own = (e: Element, more = ''): string => {
    const type = NAMES[e.kind];
    const about = e.number ? ` Number="${escapeXml(e.number)}"` : '';
    return `<Paragraph${e.kind === 'centred' ? ' Alignment="Center"' : ''}${about} Type="${type}">${more}${textXml(e.text)}</Paragraph>`;
  };
  const el = s.elements.filter((e) => NAMES[e.kind] || e.kind === 'synopsis');
  const out: string[] = [];
  const talk = (from: number): number => {
    let k = from + 1;
    while (goesOn(el, k)) k++;
    return k;
  };
  for (let i = 0; i < el.length; i++) {
    const e = el[i];
    if (e.kind === 'synopsis') continue;
    if (e.kind === 'scene') {
      const about = el[i + 1]?.kind === 'synopsis' ? el[i + 1].text : '';
      out.push(own(e, about ? `<SceneProperties><Summary><Paragraph>${textXml(about)}</Paragraph></Summary></SceneProperties>` : ''));
      continue;
    }
    if (e.kind === 'character') {
      const end = talk(i);
      if (el[end]?.kind === 'character' && el[end].dual) {
        const last = talk(end);
        out.push(
          `<Paragraph><DualDialogue>${el
            .slice(i, last)
            .map((x) => own(x))
            .join('')}</DualDialogue></Paragraph>`,
        );
        i = last - 1;
        continue;
      }
    }
    out.push(own(e));
  }
  const t = s.title;
  const head = [t.Title, '', t.Credit ?? (t.Author ? 'Written by' : ''), '', t.Author, '', t.Source, '', t['Draft date'], t.Contact].filter((x): x is string => x !== undefined);
  return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<FinalDraft DocumentType="Script" Template="No" Version="5">
<Content>
${out.join('\n')}
</Content>
<TitlePage><Content>
${head.map((x) => `<Paragraph Alignment="Center" Type="General"><Text>${escapeXml(x)}</Text></Paragraph>`).join('\n')}
</Content></TitlePage>
</FinalDraft>
`;
}
