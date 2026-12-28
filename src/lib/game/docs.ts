/** Phaser's reference: looking things up in it, and what can follow a dot while a game is written. */

/** As scripts/phaser-docs.mjs writes it: texts are kept once, and named by their place. */
export interface DocsFile {
  readonly version: string;
  readonly texts: readonly string[];
  readonly types: readonly (readonly [name: string, kind: string, above: string, text: number, members: readonly (readonly [string, number, number])[]])[];
}
export interface Member {
  readonly name: string;
  /** How it is written: x: number, or sprite(x: number, …): Phaser.… */
  readonly how: string;
  readonly text: string;
  /** The class it belongs to. */
  readonly of: string;
}
export interface Type {
  readonly name: string;
  readonly kind: string;
  readonly above: string;
  readonly text: string;
  readonly members: readonly Member[];
}
export interface Hit {
  readonly type: string;
  readonly member?: string;
  readonly how: string;
  readonly text: string;
}
export const isCall = (m: Pick<Member, 'name' | 'how'>): boolean => /^(?:<[^(]*>)?\(/.test(m.how.replace(/^(?:static |readonly )+/, '').slice(m.name.length));
/** The part of a text before what its arguments are. */
export const firstOf = (text: string): string =>
  text
    .split(/\n\s*\n|\n@/)[0]
    .replace(/^@.*/s, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Skips a bracket that begins at `i`, texts and all; the place behind it. */
function past(s: string, i: number): number {
  const ends: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}', '<': '>' };
  const waiting: string[] = [];
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (c === '"' || c === "'" || c === '`') {
      for (k++; k < s.length && s[k] !== c; k++) if (s[k] === '\\') k++;
    } else if (c === '=' && s[k + 1] === '>') k++;
    else if (ends[c]) waiting.push(ends[c]);
    else if (c === waiting.at(-1)) {
      waiting.pop();
      if (!waiting.length) return k + 1;
    }
  }
  return s.length;
}
/** What stands before a dot, from the last word back: this.add.image(1, 2, "a") → ['this','add','image()']. */
export function chainBefore(text: string): string[] | null {
  const out: string[] = [];
  let i = text.length;
  const space = () => {
    while (i > 0 && /\s/.test(text[i - 1])) i--;
  };
  for (;;) {
    space();
    let call = '';
    while (i > 0 && (text[i - 1] === ')' || text[i - 1] === ']')) {
      const close = text[i - 1];
      const open = close === ')' ? '(' : '[';
      let depth = 0;
      let k = i - 1;
      for (; k >= 0; k--) {
        const c = text[k];
        if (c === '"' || c === "'" || c === '`') {
          const end = c;
          for (k--; k >= 0 && !(text[k] === end && text[k - 1] !== '\\'); k--);
        } else if (c === close) depth++;
        else if (c === open && !--depth) break;
      }
      if (k < 0) return null;
      call = (close === ')' ? '()' : '[]') + call;
      i = k;
      space();
    }
    const m = /[\w$]+$/.exec(text.slice(0, i));
    if (!m) return null;
    i -= m[0].length;
    out.unshift(m[0] + call);
    space();
    if (text[i - 1] === '.') {
      i--;
      if (text[i - 1] === '?') i--;
      continue;
    }
    // new Phaser.Math.Vector2(…).
    if (/\bnew\s*$/.test(text.slice(0, i))) out[out.length - 1] = out[out.length - 1].replace(/\(\)$/, '');
    return out;
  }
}

export class Reference {
  readonly version: string;
  private readonly types = new Map<string, Type>();
  /** Everything one can look for, in small letters. */
  private readonly all: { readonly low: string; readonly hit: Hit }[] = [];
  constructor(file: DocsFile) {
    this.version = file.version;
    const t = file.texts;
    for (const [name, kind, above, text, members] of file.types) {
      this.types.set(name, { name, kind, above, text: t[text], members: members.map(([n, how, d]) => ({ name: n, how: t[how], text: t[d], of: name })) });
      this.all.push({ low: name.slice(7).toLowerCase(), hit: { type: name, how: kind, text: t[text] } });
      for (const [n, how, d] of members) if (n !== 'constructor') this.all.push({ low: n.toLowerCase(), hit: { type: name, member: n, how: t[how], text: t[d] } });
    }
  }
  type(name: string): Type | null {
    return this.types.get(name) ?? null;
  }
  /** With what it has from the classes above it. */
  members(name: string): Member[] {
    const out = new Map<string, Member>();
    const seen = new Set<string>();
    for (let t = this.types.get(name); t && !seen.has(t.name); t = this.types.get(t.above)) {
      seen.add(t.name);
      for (const m of t.members) if (!out.has(m.name)) out.set(m.name, m);
    }
    return [...out.values()];
  }
  /** Classes directly inside a namespace. */
  inside(name: string): Type[] {
    const out = new Map<string, Type>();
    for (const [n, t] of this.types)
      if (n.startsWith(`${name}.`)) {
        const next = `${name}.${n.slice(name.length + 1).split('.')[0]}`;
        if (!out.has(next)) out.set(next, this.types.get(next) ?? { name: next, kind: 'namespace', above: '', text: '', members: [] });
        else if (next === n) out.set(next, t);
      }
    return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  /** Several words: all of them have to be in the name of the class, the member or the text. */
  find(question: string, most = 80): Hit[] {
    const q = question.trim().toLowerCase();
    if (!q) return [];
    const words = q
      .replace(/^phaser\./, '')
      .replace(/\(\)?$/, '')
      .split(/[\s.#]+/)
      .filter(Boolean);
    const last = words[words.length - 1];
    const found: [number, Hit][] = [];
    for (const { low, hit } of this.all) {
      const type = hit.type.toLowerCase();
      let points = 0;
      if (low === last || (!hit.member && type.endsWith(`.${words.join('.')}`))) points = 100;
      else if (low.startsWith(last)) points = 60;
      else if (low.includes(last)) points = 35;
      else if (words.every((w) => hit.text.toLowerCase().includes(w))) points = 8;
      if (!points || !words.slice(0, -1).every((w) => type.includes(w) || low.includes(w) || hit.text.toLowerCase().includes(w))) continue;
      if (!hit.member) points += 25;
      // What games use most stands before what works behind the scenes.
      if (
        /^Phaser\.(?:GameObjects\.(?:Sprite|Image|Text|Graphics|GameObjectFactory)|Loader\.LoaderPlugin|Scene|Physics\.Arcade\.(?:Sprite|Body|Factory)|Cameras\.Scene2D\.Camera|Tweens\.TweenManager|Input\.InputPlugin|Time\.Clock)$/.test(
          hit.type,
        )
      )
        points += 14;
      if (/^Phaser\.(?:Renderer|Types|Device|DOM|Core)\b|\.Components\./.test(hit.type)) points -= 15;
      if (/^_/.test(hit.member ?? '')) points -= 30;
      found.push([points - low.length / 40, hit]);
    }
    return found
      .sort((a, b) => b[0] - a[0])
      .slice(0, most)
      .map(([, h]) => h);
  }

  /** The first class of Phaser that a written type names. */
  private named(how: string): string | null {
    for (const m of how.matchAll(/Phaser(?:\.\w+)+/g)) {
      const t = this.types.get(m[0]);
      if (t) return m[0];
      // A name for another type: type SpriteWithDynamicBody = Phaser.Physics.Arcade.Sprite & { … }
      const at = m[0].lastIndexOf('.');
      const alias = this.types.get(m[0].slice(0, at))?.members.find((x) => x.name === m[0].slice(at + 1));
      const to = alias?.how.startsWith('type ') ? this.named(alias.how.slice(alias.how.indexOf('=') + 1)) : null;
      if (to) return to;
    }
    return null;
  }
  /** What a member is, or what it gives when it is called. */
  private gives(type: string, step: string): string | null {
    const name = step.replace(/[([].*$/, '');
    const m = this.members(type).find((x) => x.name === name);
    if (!m) return this.types.has(`${type}.${name}`) || this.inside(type).some((t) => t.name === `${type}.${name}`) ? `${type}.${name}` : null;
    let rest = m.how.slice(m.how.indexOf(name) + name.length);
    if (rest.startsWith('<')) rest = rest.slice(past(rest, 0));
    if (rest.startsWith('(')) {
      if (!step.includes('(')) return null;
      rest = rest.slice(past(rest, 0));
      // "this" gives the same thing again.
      if (/^\s*:\s*this\b/.test(rest)) return type;
    }
    return this.named(rest);
  }
  /** The class of what a chain of names stands for, with the text above it for names of its own. */
  classOf(chain: readonly string[], above: string, depth = 0): string | null {
    if (depth > 4 || !chain.length) return null;
    const [first, ...rest] = chain;
    let at: string | null = null;
    let steps = rest;
    if (first === 'Phaser') at = 'Phaser';
    else {
      // The nearest place above where the name gets its value, or says what it is.
      const whole = first === 'this' && rest.length ? `this.${rest[0].replace(/[([].*$/, '')}` : first.replace(/[([].*$/, '');
      const esc = whole.replace(/[$.]/g, '\\$&');
      const lead = whole.startsWith('this.') ? '' : '(?<![\\w$.])';
      const own = [...above.matchAll(new RegExp(`${lead}${esc}\\s*(?::\\s*(Phaser[\\w.]+))?\\s*=\\s*(?![=>])`, 'g'))].at(-1);
      const typed = [
        ...above.matchAll(new RegExp(`(?:@type\\s*\\{(Phaser[\\w.]+)[^}]*\\}\\s*\\*/\\s*|)${lead}${esc.replace(/^this\\\./, '(?<![\\w$.])')}[!?]?(?:\\s*:\\s*(Phaser[\\w.]+))?\\s*[;,)=]`, 'g')),
      ]
        .map((m) => m[1] ?? m[2])
        .filter(Boolean)
        .at(-1);
      const said = own?.[1] ?? typed;
      const known = first === 'this' ? this.gives('Phaser.Scene', rest[0] ?? '') : null;
      if (first === 'this' && !rest.length) return this.outer(above);
      if (said) at = this.named(said);
      else if (own && !(first === 'this' && known)) {
        const value = above.slice(own.index + own[0].length);
        const m = /^(?:await\s+)?(?:new\s+)?([\w$][\s\S]*)/.exec(value);
        if (m) {
          // As far as the chain goes: names, dots and brackets.
          let k = 0;
          const t = m[1];
          for (;;) {
            const w = /^[\w$]+/.exec(t.slice(k));
            if (!w) break;
            k += w[0].length;
            while (t[k] === '(' || t[k] === '[') k = past(t, k);
            const dot = /^\s*\??\.\s*/.exec(t.slice(k));
            if (!dot) break;
            k += dot[0].length;
          }
          const c = chainBefore((value.startsWith('new') ? 'new ' : '') + t.slice(0, k));
          at = c ? this.classOf(c, above.slice(0, own.index), depth + 1) : null;
        }
      }
      if (first === 'this') {
        if (at) steps = rest.slice(1);
        else at = this.outer(above);
      }
    }
    for (const s of steps) {
      if (!at) return null;
      at = this.gives(at, s);
    }
    return at;
  }
  /** What "this" is: the class that is being written. */
  private outer(above: string): string {
    const c = [...above.matchAll(/\bclass\s+[\w$]*\s*(?:extends\s+(?:(Phaser(?:\.\w+)+)|(\w+)))?/g)].at(-1);
    if (c?.[1] && this.types.has(c[1])) return c[1];
    return 'Phaser.Scene';
  }
  /** What can be written after the last dot; and where the word that has been begun starts. */
  after(above: string): { readonly from: number; readonly list: readonly Member[] } | null {
    const word = /[\w$]*$/.exec(above) as RegExpExecArray;
    const before = above.slice(0, word.index);
    if (!/\.\s*$/.test(before)) return null;
    const chain = chainBefore(before.replace(/\??\.\s*$/, ''));
    const of = chain && this.classOf(chain, before);
    if (!of) return null;
    const list = [
      ...this.members(of).filter((m) => m.name !== 'constructor' && !m.name.startsWith('_')),
      ...(this.types.get(of)?.kind === 'class' ? [] : this.inside(of).map((t) => ({ name: t.name.slice(of.length + 1), how: t.kind, text: t.text, of }))),
    ];
    return { from: word.index, list };
  }
}

/** A type written so that one can read it: the parts of an object on lines of their own. */
export function spread(how: string): string {
  let depth = 0;
  let out = '';
  if (how.length < 90) return how;
  for (let i = 0; i < how.length; i++) {
    const c = how[i];
    if (c === '{') out += `{\n${'  '.repeat(++depth)}`;
    else if (c === '}') out += `\n${'  '.repeat(--depth)}}`;
    else if (c === ';' && depth) {
      out += ';';
      if (/^\s*\}/.test(how.slice(i + 1))) continue;
      out += `\n${'  '.repeat(depth)}`;
    } else if (c === ' ' && /\n\s*$/.test(out)) continue;
    else out += c;
  }
  // Arguments of a long call too.
  if (depth === 0 && !out.includes('\n') && out.includes('(')) {
    const at = out.indexOf('(');
    const end = past(out, at);
    const inner = out.slice(at + 1, end - 1);
    const parts: string[] = [];
    let from = 0;
    for (let i = 0; i < inner.length; i++) {
      if ('([{<'.includes(inner[i]) && !(inner[i] === '<' && inner[i + 1] === '=')) i = past(inner, i) - 1;
      else if (inner[i] === ',') {
        parts.push(inner.slice(from, i).trim());
        from = i + 1;
      }
    }
    parts.push(inner.slice(from).trim());
    if (parts.length > 1) return `${out.slice(0, at + 1)}\n  ${parts.join(',\n  ')}\n${out.slice(end - 1)}`;
  }
  return out;
}
