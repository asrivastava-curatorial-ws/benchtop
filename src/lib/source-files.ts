/** Source files from a ZIP archive or from pasted text with "==> path <==" headers. */
import { ToolError } from './errors';

export interface SourceFile {
  readonly path: string;
  readonly text: string;
}

const SOURCE = /\.(m?[jt]sx?|cjs|cts|mts|vue|svelte|py|go|rs|c|cc|cpp|cxx|h|hh|hpp|hxx|java|kt|kts|cs|php|rb|swift|scala|lua|css|scss|less|sh)$/i;
const SKIP = /(^|\/)(node_modules|\.git|dist|build|target|vendor|\.venv|venv|__pycache__|\.next|\.cache|coverage)\//;

export async function readSources(text: string, bytes: Uint8Array | null, limit = 4000): Promise<SourceFile[]> {
  if (bytes && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const { unzipSync } = await import('fflate');
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(bytes, { filter: (file) => SOURCE.test(file.name) && !SKIP.test(`/${file.name}`) && file.originalSize < 2_000_000 });
    } catch (error) {
      throw new ToolError(`The ZIP file could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    const decoder = new TextDecoder();
    const files = Object.entries(entries)
      .filter(([name]) => !name.endsWith('/'))
      .slice(0, limit)
      .map(([path, data]) => ({ path, text: decoder.decode(data) }));
    return stripCommonRoot(files);
  }
  const source = bytes ? new TextDecoder().decode(bytes) : text;
  const parts = source.split(/^==>\s*(.+?)\s*<==\s*$/m);
  if (parts.length < 3) return source.trim() ? [{ path: guessPath(source, bytes ? undefined : 'input'), text: source }] : [];
  const files: SourceFile[] = [];
  for (let i = 1; i < parts.length; i += 2) files.push({ path: (parts[i] ?? '').replace(/^\.\//, ''), text: parts[i + 1] ?? '' });
  return files;
}

/** A file name with the extension the pasted code most likely has. */
export function guessPath(text: string, stem = 'input'): string {
  if (/^\s*(async\s+)?def\s+\w+\s*\(.*\)\s*(->.*)?:\s*$/m.test(text) || (/^\s*import \w+$/m.test(text) && /:\s*$/m.test(text))) return `${stem}.py`;
  if (/^\s*(pub\s+)?fn\s+\w+/m.test(text)) return `${stem}.rs`;
  if (/^\s*func\s+(\(\w+ \*?\w+\)\s*)?\w+\s*\(/m.test(text) && /^package \w+/m.test(text)) return `${stem}.go`;
  if (/^\s*#\s*include\b/m.test(text)) return `${stem}.cpp`;
  if (/^\s*(public|private|protected)\s+(static\s+)?[\w<>[\]]+\s+\w+\s*\(/m.test(text) && /\bclass\b/.test(text)) return `${stem}.java`;
  if (/<\?php/.test(text)) return `${stem}.php`;
  return `${stem}.ts`;
}

function stripCommonRoot(files: SourceFile[]): SourceFile[] {
  if (files.length === 0) return files;
  const first = files[0]?.path.split('/') ?? [];
  let common = 0;
  while (common < first.length - 1 && files.every((f) => f.path.split('/')[common] === first[common] && f.path.split('/').length > common + 1)) common++;
  return files.map((f) => ({ ...f, path: f.path.split('/').slice(common).join('/') }));
}

export function language(path: string): string {
  const ext = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
  if (['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts', 'vue', 'svelte'].includes(ext)) return 'js';
  if (ext === 'py') return 'python';
  if (ext === 'go') return 'go';
  if (ext === 'rs') return 'rust';
  if (['c', 'cc', 'cpp', 'cxx', 'h', 'hh', 'hpp', 'hxx'].includes(ext)) return 'c';
  if (['java', 'kt', 'kts', 'scala'].includes(ext)) return 'java';
  if (['css', 'scss', 'less'].includes(ext)) return 'css';
  if (ext === 'cs') return 'csharp';
  if (ext === 'php') return 'php';
  if (ext === 'rb') return 'ruby';
  if (ext === 'swift') return 'swift';
  if (ext === 'lua') return 'lua';
  if (ext === 'sh') return 'shell';
  return 'other';
}

export const dirname = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export function joinPath(base: string, relative: string): string {
  const parts = base ? base.split('/') : [];
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

/** Removes comments and string contents (keeping their length) so keyword scans are not fooled. */
export function blankCommentsAndStrings(text: string, lang: string): string {
  const hash = lang === 'python' || lang === 'ruby' || lang === 'shell';
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i);
    const two = text.slice(i, i + 2);
    if (!hash && two === '//') {
      while (i < text.length && text.charAt(i) !== '\n') {
        out += ' ';
        i++;
      }
    } else if (!hash && two === '/*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (hash && c === '#') {
      while (i < text.length && text.charAt(i) !== '\n') {
        out += ' ';
        i++;
      }
    } else if (lang === 'python' && (text.startsWith('"""', i) || text.startsWith("'''", i))) {
      const quote = text.slice(i, i + 3);
      const end = text.indexOf(quote, i + 3);
      const stop = end === -1 ? text.length : end + 3;
      out += `${quote}${text.slice(i + 3, stop - 3).replace(/[^\n]/g, ' ')}${quote}`;
      i = stop;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < text.length && text.charAt(j) !== c && !(c !== '`' && text.charAt(j) === '\n')) j += text.charAt(j) === '\\' ? 2 : 1;
      out += c + text.slice(i + 1, j).replace(/[^\n]/g, ' ') + (j < text.length ? c : '');
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}
