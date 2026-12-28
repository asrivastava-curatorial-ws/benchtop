/** The public catalogue: what may be seen of each record, and the page that shows it. */
import { onColour } from '../form/page';
import source from './catalogue-runtime.js?raw';
import { languageName } from './kinds';
import { type Collection, type Item, isEmptyValue, kindOf, listOf, loansOut, placePath, type Value } from './model';

export interface Public {
  name: string;
  owner: string;
  colour: string;
  /** Visitors can ask for things. */
  ask: boolean;
  made: string;
  kinds: { id: string; name: string; many: string; side: string; fields: { id: string; label: string; type: string }[] }[];
  items: PublicItem[];
}
export interface PublicItem {
  i: string;
  k: string;
  v: Record<string, Value>;
  /** When it was added. */
  a: string;
  /** Copies: number, place, call number, part, state, due day, not to be lent. */
  c: { n: string; p: string; l?: string; a?: string; s: string; d?: string; h?: 1 }[];
  /** Pictures and what is written under them. */
  f?: { i: string; n?: string }[];
}
export interface Look {
  title: string;
  colour: string;
  ask: boolean;
  /** Which kinds are shown; all when empty. */
  kinds: readonly string[];
  /** Do not say on which shelf or in which store something is. */
  places: 'all' | 'room' | 'none';
  photos: boolean;
}
export const newLook = (c: Collection): Look => ({ title: c.settings.name, colour: '#245c4b', ask: true, kinds: [], places: 'all', photos: true });

export function publicItems(c: Collection, look: Look): Item[] {
  const kinds = new Set(look.kinds);
  return c.items.filter((i) => !i.hidden && (!kinds.size || kinds.has(i.kind)) && (!i.copies.length || i.copies.some((x) => x.state !== 'withdrawn' && x.state !== 'missing')));
}
export function publicData(c: Collection, look: Look): Public {
  const items = publicItems(c, look);
  const used = new Set(items.map((i) => i.kind));
  const out = loansOut(c);
  const open = (id: string) => kindOf(c, id).fields.filter((f) => !f.own);
  const where = (id: string) => {
    const path = placePath(c, id);
    return look.places === 'all' ? path : look.places === 'room' ? path.split(' › ').slice(0, 2).join(' › ') : '';
  };
  return {
    name: look.title || c.settings.name,
    owner: c.settings.owner,
    colour: look.colour,
    ask: look.ask,
    made: new Date().toISOString(),
    kinds: [...used].map((id) => {
      const k = kindOf(c, id);
      return { id, name: k.name, many: k.many, side: k.side, fields: open(id).map((f) => ({ id: f.id, label: f.label, type: f.type })) };
    }),
    items: items.map((i) => {
      const v: Record<string, Value> = {};
      for (const f of open(i.kind)) if (!isEmptyValue(i.values[f.id])) v[f.id] = f.type === 'language' ? listOf(i.values[f.id]).map(languageName) : (i.values[f.id] as Value);
      const f = look.photos ? i.photos.filter((p) => !p.own).map((p) => ({ i: p.id, ...(p.note ? { n: p.note } : {}) })) : [];
      return {
        i: i.id,
        k: i.kind,
        v,
        a: i.made,
        c: i.copies
          .filter((x) => x.state !== 'withdrawn' && x.state !== 'missing')
          .map((x) => {
            const loan = out.get(x.id);
            return {
              n: x.number,
              p: where(x.place),
              s: loan ? 'lent' : x.state,
              ...(x.call ? { l: x.call } : {}),
              ...(x.part ? { a: x.part } : {}),
              ...(loan ? { d: loan.due } : {}),
              ...(x.stays ? { h: 1 as const } : {}),
            };
          }),
        ...(f.length ? { f } : {}),
      };
    }),
  };
}
const escaped = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const inScript = (v: unknown) =>
  JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/\u2028|\u2029/g, '');

/** The page: with its data beside it on the server, or with everything inside as one file. */
export function cataloguePage(d: Public, how: { server: boolean; inside?: boolean; pictures?: Record<string, string> }): string {
  const script = source.replace(/^export (const|function)/gm, '$1');
  const given = how.inside ? `data: ${inScript(d)}, pictures: ${inScript(how.pictures ?? {})}` : `url: 'data.json'`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Benchtop Collection Studio">
<title>${escaped(d.name)}</title>
</head>
<body>
<div id="catalogue"></div>
<noscript><p>This catalogue needs JavaScript.</p></noscript>
<script>
(function () {
'use strict';
${script}
var style = document.createElement('style');
style.textContent = STYLE;
document.head.append(style);
openCatalogue(document.getElementById('catalogue'), { ${given}, server: ${how.server}, on: ${JSON.stringify(onColour(d.colour))} });
})();
</script>
</body>
</html>
`;
}
