import { defineTextTool } from '../types';

const STOP = new Set('a an and are as at be by for from has have in is it its of on or that the this to was were will with not but they he she we you i'.split(' '));
const words = (t: string) =>
  (
    t
      .toLowerCase()
      .normalize('NFKC')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).filter((w) => !STOP.has(w));

/** Cosine similarity of term-frequency vectors. */
export function cosine(a: string[], b: string[]): number {
  const fa = new Map<string, number>();
  const fb = new Map<string, number>();
  for (const w of a) fa.set(w, (fa.get(w) ?? 0) + 1);
  for (const w of b) fb.set(w, (fb.get(w) ?? 0) + 1);
  let dot = 0;
  for (const [w, n] of fa) dot += n * (fb.get(w) ?? 0);
  const norm = (f: Map<string, number>) => Math.sqrt([...f.values()].reduce((s, n) => s + n * n, 0));
  return dot / (norm(fa) * norm(fb) || 1);
}

/** Jaccard overlap of word n-gram "shingles". */
export function shingles(a: string[], b: string[], n = 5): { jaccard: number; shared: Set<string> } {
  const make = (w: string[]) => new Set(w.slice(0, Math.max(0, w.length - n + 1)).map((_, i) => w.slice(i, i + n).join(' ')));
  const sa = make(a);
  const sb = make(b);
  const shared = new Set([...sa].filter((s) => sb.has(s)));
  return { jaccard: shared.size / (sa.size + sb.size - shared.size || 1), shared };
}

const sentences = (t: string) =>
  t
    .split(/(?<=[.!?।])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);

export default defineTextTool({
  input: {
    label: 'First document',
    sample: 'The Visvesvaraya Industrial and Technological Museum in Bengaluru was opened in 1962. It honours Sir M. Visvesvaraya and shows engines, electricity and space exhibits to students.',
  },
  input2: {
    label: 'Second document',
    sample: 'Opened in 1962, the Visvesvaraya Industrial and Technological Museum in Bengaluru honours Sir M. Visvesvaraya. Students come to see engines, electricity and space exhibits.',
  },
  output: { label: 'Shared passages' },
  options: [{ key: 'n', label: 'Shingle length (words)', type: 'number', default: 4, min: 2, max: 12, step: 1 }],
  run(input, o, ctx) {
    const second = ctx.input2 ?? '';
    // Until both are there, say what is missing instead of failing.
    if (!input.trim() || !second.trim()) return { output: '', info: `Paste the ${input.trim() ? 'second' : 'first'} document to compare the two.` };
    const a = words(input);
    const b = words(second);
    const cos = cosine(a, b);
    const sh = shingles(a, b, Number(o.n));
    const sb = sentences(second);
    const pairs = sentences(input)
      .map((s) => {
        const best = sb.map((t) => ({ t, c: cosine(words(s), words(t)) })).sort((x, y) => y.c - x.c)[0];
        return { s, t: best?.t ?? '', c: best?.c ?? 0 };
      })
      .filter((p) => p.c >= 0.6)
      .sort((x, y) => y.c - x.c);
    const verdict =
      cos > 0.85 || sh.jaccard > 0.5
        ? 'Very similar — likely the same text, lightly edited.'
        : cos > 0.6 || sh.jaccard > 0.2
          ? 'Substantially similar — shared wording or close paraphrase.'
          : cos > 0.35
            ? 'Related — same topic, mostly different wording.'
            : 'Different.';
    return {
      output: pairs.length ? pairs.map((p) => `${Math.round(p.c * 100)}%  ${p.s}\n      ↔ ${p.t}`).join('\n\n') : 'No closely matching sentences.',
      fields: [
        { label: 'Word overlap (cosine)', value: `${(cos * 100).toFixed(1)} %` },
        { label: `Shared ${o.n}-word phrases (Jaccard)`, value: `${(sh.jaccard * 100).toFixed(1)} % (${sh.shared.size} phrases)` },
        { label: 'Verdict', value: verdict },
      ],
      info: 'A comparison of two texts on this computer — not a search of published sources, so it cannot find copying from elsewhere.',
    };
  },
});
