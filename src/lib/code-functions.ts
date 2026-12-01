/** Finds functions in source code (many languages) for complexity and call-graph tools. */
import { blankCommentsAndStrings, language } from './source-files';

export interface CodeFunction {
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly endLine: number;
  readonly params: number;
  /** Body text with comments and strings blanked, nested functions included. */
  readonly body: string;
  /** Body text with nested function bodies removed. */
  readonly ownBody: string;
  readonly depth: number;
  readonly lang: string;
}

const KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'sizeof',
  'function',
  'typeof',
  'new',
  'else',
  'do',
  'try',
  'with',
  'await',
  'yield',
  'match',
  'loop',
  'unless',
  'until',
  'foreach',
  'using',
  'lock',
  'fixed',
  'when',
  'synchronized',
  'super',
  'this',
  'import',
  'export',
  'delete',
  'void',
  'in',
  'of',
  'case',
  'default',
  'throw',
  'assert',
  'defined',
  'elif',
  'except',
  'guard',
  'repeat',
  'select',
  'go',
  'defer',
]);

const lineAt = (text: string, offset: number): number => {
  let n = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
};

function countParams(list: string): number {
  const trimmed = list.trim();
  if (!trimmed || trimmed === 'void' || trimmed === 'self' || trimmed === '&self' || trimmed === '&mut self') return 0;
  let depth = 0;
  let count = 1;
  for (const c of trimmed) {
    if ('([{<'.includes(c)) depth++;
    else if (')]}>'.includes(c)) depth--;
    else if (c === ',' && depth === 0) count++;
  }
  if (/^(self|&self|&mut self|this)\b/.test(trimmed)) count--;
  return Math.max(0, count);
}

function matchBrace(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}

function maxDepth(body: string): number {
  let depth = 0;
  let max = 0;
  for (const c of body) {
    if (c === '{') max = Math.max(max, ++depth);
    else if (c === '}') depth--;
  }
  return Math.max(0, max - 1);
}

const HEADER =
  /([A-Za-z_$][\w$]*(?:::[A-Za-z_~][\w]*)*)\s*(?:<[^<>(){};]*>)?\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*(?:->\s*[^{;=]+?|:\s*[^{;=()]+?|\s+(?:const|override|final|noexcept|throws\s+[\w.,\s]+|where\s+[^{]+|async|mutating|rethrows))*\s*\{/g;
const ARROW = /([A-Za-z_$][\w$]*)\s*(?::\s*[^=;]+)?=\s*(?:async\s+)?(?:\(([^()]*)\)|([A-Za-z_$][\w$]*))\s*(?::\s*[^=>{;]+)?=>\s*\{/g;

function braceFunctions(path: string, source: string, lang: string): CodeFunction[] {
  const text = blankCommentsAndStrings(source, lang);
  const found: { name: string; start: number; open: number; close: number; params: number }[] = [];
  for (const re of [HEADER, ARROW]) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const name = m[1] ?? '';
      const bare = name.split('::').pop() ?? name;
      if (KEYWORDS.has(bare)) continue;
      const open = (m.index ?? 0) + m[0].length - 1;
      const before = text.slice(Math.max(0, (m.index ?? 0) - 12), m.index ?? 0);
      if (/\bnew\s*$/.test(before) || /[.]\s*$/.test(before)) continue;
      found.push({ name, start: m.index ?? 0, open, close: matchBrace(text, open), params: countParams(m[2] ?? m[3] ?? '') });
    }
  }
  found.sort((a, b) => a.open - b.open);
  const unique = found.filter((f, i) => found.findIndex((g) => g.open === f.open) === i);
  return unique.map((f) => {
    const body = text.slice(f.open, f.close + 1);
    let own = body;
    for (const inner of unique) {
      if (inner.open > f.open && inner.close < f.close) {
        const a = inner.open - f.open;
        const b = inner.close - f.open;
        own = own.slice(0, a) + own.slice(a, b + 1).replace(/[^\n]/g, ' ') + own.slice(b + 1);
      }
    }
    return { name: f.name, file: path, line: lineAt(text, f.start), endLine: lineAt(text, f.close), params: f.params, body, ownBody: own, depth: maxDepth(own), lang };
  });
}

function pythonFunctions(path: string, source: string): CodeFunction[] {
  const text = blankCommentsAndStrings(source, 'python');
  const lines = text.split('\n');
  const out: CodeFunction[] = [];
  const indentOf = (line: string): number => /^\s*/.exec(line)?.[0].replace(/\t/g, '    ').length ?? 0;
  lines.forEach((line, index) => {
    const m = /^(\s*)(?:async\s+)?def\s+(\w+)\s*\(/.exec(line);
    if (!m) return;
    const indent = indentOf(line);
    let header = line;
    let j = index;
    while (!/\)\s*(->[^:]+)?:\s*$/.test(header) && j < lines.length - 1) header += lines[++j];
    const params = /\(([\s\S]*)\)/.exec(header)?.[1] ?? '';
    let end = j;
    for (let k = j + 1; k < lines.length; k++) {
      const l = lines[k] ?? '';
      if (!l.trim()) continue;
      if (indentOf(l) <= indent) break;
      end = k;
    }
    const bodyLines = lines.slice(index, end + 1);
    const ownLines = [...bodyLines];
    // blank nested defs
    for (let k = 1; k < bodyLines.length; k++) {
      const inner = /^(\s*)(?:async\s+)?def\s+\w+/.exec(bodyLines[k] ?? '');
      if (!inner) continue;
      const innerIndent = indentOf(bodyLines[k] ?? '');
      ownLines[k] = '';
      for (let q = k + 1; q < bodyLines.length; q++) {
        const l = bodyLines[q] ?? '';
        if (l.trim() && indentOf(l) <= innerIndent) break;
        ownLines[q] = '';
      }
    }
    const depth = Math.max(0, ...ownLines.filter((l) => l.trim()).map((l) => Math.round((indentOf(l) - indent) / 4) - 1));
    out.push({ name: m[2] ?? '', file: path, line: index + 1, endLine: end + 1, params: countParams(params), body: bodyLines.join('\n'), ownBody: ownLines.join('\n'), depth, lang: 'python' });
  });
  return out;
}

export function findFunctions(path: string, source: string): CodeFunction[] {
  const lang = language(path);
  if (lang === 'python') return pythonFunctions(path, source);
  if (['js', 'c', 'java', 'go', 'rust', 'csharp', 'php', 'swift', 'other'].includes(lang)) return braceFunctions(path, source, lang);
  return [];
}

const DECISIONS: Record<string, RegExp> = {
  python: /\b(if|elif|for|while|except|and|or|case)\b/g,
  default: /\b(if|for|foreach|while|case|catch|when)\b|&&|\|\||\?(?![.?:])|\band\b|\bor\b/g,
};

/** Cyclomatic complexity: 1 + the number of decision points in the function's own body. */
export function cyclomatic(fn: CodeFunction): number {
  const re = DECISIONS[fn.lang === 'python' ? 'python' : 'default'] ?? /\bif\b/g;
  const body = fn.lang === 'python' ? fn.ownBody.split('\n').slice(1).join('\n') : fn.ownBody;
  let count = 0;
  for (const m of body.matchAll(re)) {
    if (fn.lang !== 'python' && (m[0] === 'and' || m[0] === 'or') && fn.lang !== 'php') continue;
    count++;
  }
  return 1 + count;
}

export function nloc(text: string): number {
  return text.split('\n').filter((line) => line.trim() && !/^[\s{}()[\];,]*$/.test(line)).length;
}

export function tokens(text: string): number {
  return (text.match(/[A-Za-z_$][\w$]*|\d[\w.]*|==|!=|<=|>=|&&|\|\||[^\s\w]/g) ?? []).length;
}
