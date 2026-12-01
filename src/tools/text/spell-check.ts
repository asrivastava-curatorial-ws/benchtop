import { defineTextTool } from '../types';

type Speller = { correct: (w: string) => boolean; suggest: (w: string) => string[]; add: (w: string) => void };
let speller: Promise<Speller> | null = null;

async function load(): Promise<Speller> {
  speller ??= (async () => {
    const [{ default: nspell }, aff, dic] = await Promise.all([
      import('nspell'),
      import('../../../node_modules/dictionary-en/index.aff?raw'),
      import('../../../node_modules/dictionary-en/index.dic?raw'),
    ]);
    return nspell({ aff: aff.default, dic: dic.default }) as Speller;
  })();
  return speller;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export default defineTextTool({
  input: { label: 'English text', sample: 'The musuem recieved a new exhibitt on renewable energy, wich opens next week.', placeholder: 'Paste or type text to check' },
  output: { label: 'Misspellings and suggestions' },
  options: [
    { key: 'ignore', label: 'Words to accept (comma-separated)', type: 'text', default: 'VITM, Benchtop, NCSM' },
    { key: 'caps', label: 'Skip words in CAPITALS', type: 'toggle', default: true },
  ],
  async run(input, o) {
    const sp = await load();
    for (const w of String(o.ignore)
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean))
      sp.add(w);
    const words = [...input.matchAll(/[A-Za-z][A-Za-z']*[A-Za-z]|[A-Za-z]/g)];
    const wrong = new Map<string, { count: number; suggestions: string[] }>();
    for (const m of words) {
      const w = m[0];
      if (o.caps && w.length > 1 && w === w.toUpperCase()) continue;
      if (sp.correct(w)) continue;
      const known = wrong.get(w);
      if (known) known.count += 1;
      else wrong.set(w, { count: 1, suggestions: sp.suggest(w).slice(0, 5) });
    }
    const html = `<p style="font:15px/1.7 system-ui,sans-serif;white-space:pre-wrap">${esc(input).replace(/[A-Za-z][A-Za-z']*[A-Za-z]|[A-Za-z]/g, (w) => (wrong.has(w) ? `<span style="text-decoration:underline wavy #cf222e;text-underline-offset:3px" title="${esc((wrong.get(w)?.suggestions ?? []).join(', '))}">${w}</span>` : w))}</p>`;
    return {
      output: [...wrong].map(([w, r]) => `${w}${r.count > 1 ? ` (×${r.count})` : ''}  →  ${r.suggestions.join(', ') || 'no suggestion'}`).join('\n') || 'No misspellings found.',
      fields: [
        { label: 'Words', value: String(words.length) },
        { label: 'Misspelt', value: String(wrong.size) },
      ],
      preview: { kind: 'html', html },
      info: 'US English dictionary (Hunspell, from the dictionary-en package). Names and technical terms may need adding to the accepted words.',
    };
  },
});
