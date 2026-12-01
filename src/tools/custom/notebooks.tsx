/** KJots-style notebooks: books and pages in a tree, Markdown pages, search, and KJots .book import and export. */
import type { JSX } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { uid, useDocument } from '../../lib/kv-store';
import { renderMarkdown } from '../../lib/markdown-doc';
import { pickFile, saveFile } from '../../platform';
import { sanitizeHtml } from '../../ui/sanitize';
import { defineWorkspaceTool } from '../types';
import { Sure } from './_shared';

export interface NoteNode {
  readonly id: string;
  kind: 'book' | 'page';
  title: string;
  text: string;
  children: NoteNode[];
  open?: boolean;
  modified: number;
}

const now = (): number => Date.now();
export const newNode = (kind: NoteNode['kind'], title: string, text = ''): NoteNode => ({ id: uid(), kind, title, text, children: [], open: true, modified: now() });

function starter(): NoteNode[] {
  const book = newNode('book', 'My notebook');
  book.children.push(
    newNode(
      'page',
      'Welcome',
      '# Welcome\n\nBooks hold pages and other books. Pages use **Markdown**.\n\n- Use the buttons above the tree to add books and pages.\n- Search finds text in every page.\n- Export a book as a KJots `.book` file, Markdown or HTML.\n',
    ),
  );
  return [book];
}

const valid = (stored: unknown): NoteNode[] | null => (Array.isArray(stored) ? (stored as NoteNode[]) : null);

export function findNode(nodes: NoteNode[], id: string): { node: NoteNode; parent: NoteNode[] } | null {
  for (const node of nodes) {
    if (node.id === id) return { node, parent: nodes };
    const inner = findNode(node.children, id);
    if (inner) return inner;
  }
  return null;
}

function pages(nodes: NoteNode[], path: string[] = []): { node: NoteNode; path: string[] }[] {
  return nodes.flatMap((n) => (n.kind === 'page' ? [{ node: n, path }] : pages(n.children, [...path, n.title])));
}

const escapeXml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** KJots 3 XML: <KJots><KJotsBook><Title/><ID/><KJotsPage><Title/><Text/></KJotsPage>…</KJotsBook></KJots>. */
export function toKJots(book: NoteNode): string {
  const write = (n: NoteNode, depth: number): string => {
    const pad = '  '.repeat(depth);
    if (n.kind === 'page') return `${pad}<KJotsPage>\n${pad}  <Title><![CDATA[${n.title}]]></Title>\n${pad}  <Text><![CDATA[${n.text.replace(/]]>/g, ']]]]><![CDATA[>')}]]></Text>\n${pad}</KJotsPage>`;
    return `${pad}<KJotsBook>\n${pad}  <Title><![CDATA[${n.title}]]></Title>\n${pad}  <Open>${n.open ? 1 : 0}</Open>\n${n.children.map((c) => write(c, depth + 1)).join('\n')}\n${pad}</KJotsBook>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE KJots>\n<KJots>\n${write(book, 1)}\n</KJots>\n`;
}

export function fromKJots(xml: string): NoteNode {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('This is not a KJots .book file.');
  const read = (el: Element): NoteNode | null => {
    const title = el.querySelector(':scope > Title')?.textContent ?? 'Untitled';
    if (el.tagName === 'KJotsPage') {
      const text = el.querySelector(':scope > Text')?.textContent ?? '';
      return newNode('page', title, /<\/?(p|br|div|span|b|i)\b/i.test(text) ? (new DOMParser().parseFromString(text, 'text/html').body.textContent ?? '') : text);
    }
    if (el.tagName === 'KJotsBook') {
      const book = newNode('book', title);
      for (const child of Array.from(el.children)) {
        const node = read(child);
        if (node) book.children.push(node);
      }
      return book;
    }
    return null;
  };
  const top = doc.querySelector('KJots > KJotsBook') ?? doc.querySelector('KJotsBook');
  const book = top ? read(top) : null;
  if (!book) throw new Error('The file has no KJots book in it.');
  return book;
}

export function toMarkdown(book: NoteNode, depth = 1): string {
  return book.children
    .map((n) =>
      n.kind === 'page'
        ? `${'#'.repeat(Math.min(6, depth))} ${n.title}\n\n${n.text.replace(/^#/gm, `${'#'.repeat(Math.min(5, depth))}#`)}\n`
        : `${'#'.repeat(Math.min(6, depth))} ${n.title}\n\n${toMarkdown(n, depth + 1)}`,
    )
    .join('\n');
}

function Notebooks() {
  const [tree, setTree, ready] = useDocument<NoteNode[]>('kjots-notebooks', starter, valid);
  const [selected, setSelected] = useState<string>('');
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState('');
  const current = selected ? findNode(tree, selected)?.node : undefined;
  const mutate = (fn: (copy: NoteNode[]) => void): void =>
    setTree((previous) => {
      const copy = structuredClone(previous);
      fn(copy);
      return copy;
    });
  const add = (kind: NoteNode['kind']): void => {
    const node = newNode(kind, kind === 'book' ? 'New book' : 'New page');
    mutate((copy) => {
      const target = selected ? findNode(copy, selected) : null;
      if (!target) copy.push(kind === 'page' ? { ...newNode('book', 'Notebook'), children: [node] } : node);
      else if (target.node.kind === 'book') {
        target.node.children.push(node);
        target.node.open = true;
      } else target.parent.splice(target.parent.indexOf(target.node) + 1, 0, node);
    });
    setSelected(node.id);
  };
  const remove = (): void => {
    if (!current) return;
    mutate((copy) => {
      const target = findNode(copy, current.id);
      if (target) target.parent.splice(target.parent.indexOf(target.node), 1);
    });
    setSelected('');
  };
  const move = (delta: number): void =>
    mutate((copy) => {
      const target = selected ? findNode(copy, selected) : null;
      if (!target) return;
      const i = target.parent.indexOf(target.node);
      const j = i + delta;
      if (j < 0 || j >= target.parent.length) return;
      target.parent.splice(i, 1);
      target.parent.splice(j, 0, target.node);
    });
  const edit = (patch: Partial<Pick<NoteNode, 'title' | 'text'>>): void =>
    mutate((copy) => {
      const target = selected ? findNode(copy, selected) : null;
      if (target) Object.assign(target.node, patch, { modified: now() });
    });
  const toggle = (id: string): void =>
    mutate((copy) => {
      const target = findNode(copy, id);
      if (target) target.node.open = !target.node.open;
    });
  const bookOf = (): NoteNode | undefined => {
    if (!current) return tree[0];
    if (current.kind === 'book') return current;
    const owner = (nodes: NoteNode[], parent?: NoteNode): NoteNode | undefined => {
      for (const n of nodes) {
        if (n.id === current.id) return parent;
        const found = owner(n.children, n);
        if (found) return found;
      }
      return undefined;
    };
    return owner(tree) ?? tree[0];
  };
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return pages(tree).filter(({ node }) => node.title.toLowerCase().includes(q) || node.text.toLowerCase().includes(q));
  }, [tree, query]);
  const exportBook = async (format: 'kjots' | 'md' | 'html'): Promise<void> => {
    const book = bookOf();
    if (!book) return;
    const name = book.title.replace(/[^\w.-]+/g, '_') || 'notebook';
    if (format === 'kjots') await saveFile(`${name}.book`, toKJots(book), 'application/xml');
    else if (format === 'md') await saveFile(`${name}.md`, `# ${book.title}\n\n${toMarkdown(book, 2)}`, 'text/markdown');
    else
      await saveFile(
        `${name}.html`,
        `<!doctype html><meta charset="utf-8"><title>${escapeXml(book.title)}</title><style>body{font-family:system-ui,sans-serif;max-width:48rem;margin:2rem auto;padding:0 1rem;line-height:1.55}</style><h1>${escapeXml(book.title)}</h1>${renderMarkdown(toMarkdown(book, 2))}`,
        'text/html',
      );
  };
  const importFile = async (): Promise<void> => {
    const file = await pickFile('.book,.xml,.md,.txt');
    if (!file) return;
    try {
      const text = await file.text();
      const book = /<KJots/.test(text)
        ? fromKJots(text)
        : (() => {
            const b = newNode('book', file.name.replace(/\.[^.]+$/, ''));
            const parts = text.split(/^(?=# )/m).filter((p) => p.trim());
            for (const part of parts.length ? parts : [text]) {
              const title = /^# (.+)$/m.exec(part)?.[1] ?? 'Page';
              b.children.push(newNode('page', title, part.replace(/^# .+\n?/, '').trim()));
            }
            return b;
          })();
      mutate((copy) => {
        copy.push(book);
      });
      setSelected(book.id);
      setMessage(`Imported “${book.title}” (${pages([book]).length} pages).`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  };
  const renderTree = (nodes: NoteNode[]): JSX.Element => (
    <ul>
      {nodes.map((n) => (
        <li key={n.id}>
          <button type="button" class={n.id === selected ? 'is-active' : ''} onClick={() => setSelected(n.id)} onDblClick={() => n.kind === 'book' && toggle(n.id)} title={n.title}>
            {n.kind === 'book' ? (n.open ? '▾ 📓 ' : '▸ 📓 ') : '📄 '}
            {n.title || 'Untitled'}
          </button>
          {n.kind === 'book' && n.open && n.children.length > 0 && renderTree(n.children)}
        </li>
      ))}
    </ul>
  );
  if (!ready) return <p class="ws-muted">Opening your notebooks…</p>;
  return (
    <section class="ws" data-testid="notebooks">
      <aside class="ws-side">
        <div class="ws-toolbar">
          <button type="button" class="button button-small" onClick={() => add('book')} data-testid="nb-new-book">
            New book
          </button>
          <button type="button" class="button button-small" onClick={() => add('page')} data-testid="nb-new-page">
            New page
          </button>
        </div>
        <input type="search" placeholder="Search every page" value={query} onInput={(e) => setQuery(e.currentTarget.value)} aria-label="Search pages" />
        {query.trim() ? (
          <ul class="ws-tree" data-testid="nb-results">
            {results.map(({ node, path }) => (
              <li key={node.id}>
                <button type="button" onClick={() => setSelected(node.id)}>
                  📄 {node.title} <span class="ws-muted">{path.join(' › ')}</span>
                </button>
              </li>
            ))}
            {results.length === 0 && <li class="ws-muted">No page contains “{query}”.</li>}
          </ul>
        ) : (
          <div class="ws-tree" data-testid="nb-tree">
            {renderTree(tree)}
          </div>
        )}
        <div class="ws-toolbar">
          <button type="button" class="button button-small button-quiet" onClick={() => move(-1)} disabled={!current} title="Move up">
            ↑
          </button>
          <button type="button" class="button button-small button-quiet" onClick={() => move(1)} disabled={!current} title="Move down">
            ↓
          </button>
          <Sure class="button button-small button-quiet" sure={current?.kind === 'book' ? 'Delete the book and its pages?' : 'Delete this page?'} onConfirm={remove} disabled={!current}>
            Delete
          </Sure>
        </div>
      </aside>
      <div class="ws-main">
        <div class="ws-toolbar">
          <button type="button" class="button button-small" onClick={() => void importFile()}>
            Import .book or Markdown
          </button>
          <button type="button" class="button button-small" onClick={() => void exportBook('kjots')}>
            Export book (.book)
          </button>
          <button type="button" class="button button-small" onClick={() => void exportBook('md')}>
            Markdown
          </button>
          <button type="button" class="button button-small" onClick={() => void exportBook('html')}>
            HTML
          </button>
          <span class="grow" />
          {current?.kind === 'page' && (
            <button type="button" class="button button-small button-quiet" onClick={() => setPreview(!preview)} data-testid="nb-preview">
              {preview ? 'Edit' : 'Preview'}
            </button>
          )}
        </div>
        {message && <p class="tool-note">{message}</p>}
        {!current && <p class="ws-muted">Choose a page or book on the left, or make a new one.</p>}
        {current && <input class="ws-title" value={current.title} onInput={(e) => edit({ title: e.currentTarget.value })} aria-label="Title" data-testid="nb-title" />}
        {current?.kind === 'page' &&
          (preview ? (
            <div class="markdown-body" dangerouslySetInnerHTML={{ __html: sanitizeHtml(renderMarkdown(current.text)) }} />
          ) : (
            <textarea class="ws-text" value={current.text} onInput={(e) => edit({ text: e.currentTarget.value })} aria-label="Page text (Markdown)" data-testid="nb-text" spellcheck />
          ))}
        {current?.kind === 'book' && (
          <div>
            <p class="ws-muted">
              {pages(current.children).length} page(s) in this book. Last change {new Date(Math.max(current.modified, ...pages(current.children).map((p) => p.node.modified))).toLocaleString()}.
            </p>
            <ol>
              {pages(current.children).map(({ node, path }) => (
                <li key={node.id}>
                  <button type="button" class="button button-quiet button-small" onClick={() => setSelected(node.id)}>
                    {[...path, node.title].join(' › ')}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}

export default defineWorkspaceTool(Notebooks);
