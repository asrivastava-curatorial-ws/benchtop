/**
 * Phaser's reference for the Game Studio, taken from the type file that comes with Phaser: every
 * class with its members, how they are called and what is said about them.  Texts and signatures that
 * many classes share are kept once.
 *
 * { version, texts: [string], types: [[name, kind, extends, text, [[member, signature, text], …]], …] }
 * where text and signature are places in `texts`.
 */
import { readFileSync } from 'node:fs';

/** What JSDoc says, without its stars: links and HTML entities become plain text. */
function said(lines) {
  return (
    lines
      .join('\n')
      .replace(/^\s*\/\*\*\s?/, '')
      .replace(/\s*\*\/\s*$/, '')
      .split('\n')
      .map((l) => l.replace(/^\s*\* ?/, '').trimEnd())
      .join('\n')
      .replace(/\{@link(?:code|plain)?\s+([^}|]+?)(?:[| ]([^}]+))?\}/g, (_, to, name) => (name ?? to).replaceAll('#', '.'))
      // The type file has this word at the end of some of them.
      .replace(/(^|[.!?):])undefined$/gm, '$1')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

export function phaserDocs(file, version) {
  const texts = [''];
  const at = new Map([['', 0]]);
  const put = (t) => {
    if (!at.has(t)) {
      at.set(t, texts.length);
      texts.push(t);
    }
    return at.get(t);
  };
  /** Classes and namespaces come in several pieces. */
  const types = new Map();
  const type = (name, kind, above = '', text = '') => {
    const was = types.get(name);
    if (!was) types.set(name, { name, kind, above, text, members: [] });
    else {
      if (text.length > was.text.length) was.text = text;
      if (above) was.above = above;
      if (kind !== 'namespace') was.kind = kind;
    }
    return types.get(name);
  };
  const scopes = [];
  let doc = [];
  let inDoc = false;
  let pending = '';
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (inDoc || line.startsWith('/**')) {
      // Remarks inside a type that goes over several lines are not about the type.
      if (!pending) {
        if (!inDoc) doc = [];
        doc.push(raw);
      }
      inDoc = !line.endsWith('*/');
      continue;
    }
    if (!line || line.startsWith('//')) continue;
    pending = pending ? `${pending} ${line}` : line;
    const inside = scopes.at(-1);
    let m = /^(?:declare |export )*(namespace|module|class|interface|enum) ([\w.$]+)(?:<[^{]*?>)?(?: extends ([\w.$]+)[^{]*)?(?: implements [^{]*)?\s*\{(\s*\})?$/.exec(
      pending.replace(/^(?:declare |export |abstract )+/, ''),
    );
    if (m) {
      const name = inside?.name ? `${inside.name}.${m[2]}` : m[2];
      const t = type(name, m[1] === 'module' ? 'namespace' : m[1], m[3], said(doc));
      if (!m[4]) scopes.push(t);
      pending = '';
      doc = [];
      continue;
    }
    // What a method is told in one object: its parts have remarks of their own.
    m = /^(?:export )?type ([\w$]+)(?:<[^=]*>)? = \{$/.exec(pending);
    if (m && inside) {
      scopes.push(type(`${inside.name}.${m[1]}`, 'type', '', said(doc)));
      pending = '';
      doc = [];
      continue;
    }
    if (/^\};?$/.test(pending) && scopes.length) {
      scopes.pop();
      pending = '';
      doc = [];
      continue;
    }
    // A type written over several lines goes on until its brackets are closed.
    const depth = [...pending.replace(/=>/g, '')].reduce((n, c) => n + ('({[<'.includes(c) ? 1 : ')}]>'.includes(c) ? -1 : 0), 0);
    if (depth > 0 || (!/[;,}]$/.test(pending) && inside?.kind !== 'enum')) continue;
    m = /^(?:(?:declare|export|static|readonly|private|protected|public|const|let|var|function|type|get|set|abstract) )*(\[[^\]]+\]|[\w$]+|'[^']+'|"[^"]+")/.exec(pending);
    if (m && inside && !/^(?:private|protected|import)\b/.test(pending)) {
      const name = m[1].replace(/^['"]|['"]$/g, '');
      const how = pending.replace(/;$/, '').replace(/^(?:declare|export|function|const|let|var) /, '');
      if (!inside.members.some((x) => x[0] === name && x[1] === how)) inside.members.push([name, how, said(doc)]);
    }
    pending = '';
    doc = [];
  }
  const rows = [...types.values()]
    .filter((t) => (t.name === 'Phaser' || t.name.startsWith('Phaser.')) && (t.members.length || t.text))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((t) => [t.name, t.kind, t.above, put(t.text), t.members.map(([n, s, d]) => [n, put(s), put(d)])]);
  return { version, texts, types: rows };
}
