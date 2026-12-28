/** Ebook Studio: a shelf, a reader with marks and notes, an editor that knows EPUB inside out, and ways in and out for other formats. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { mended } from '../../lib/ebook/check';
import { ACCEPT } from '../../lib/ebook/convert';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { pickFiles } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { CoverDialog, ExportDialog, NewDialog, toAudiobook } from './_es-dialogs';
import { Editor, type EditorHands } from './_es-edit';
import { Library } from './_es-library';
import { Reader, type ReaderKeys } from './_es-read';
import { Desk } from './_es-state';
import { Dialog, isTyping, keyOf, type Menu, MenuBar, OwnWindow, Tabs } from './_studio';

type Tab = 'shelf' | 'read' | 'edit';
type Window = 'new' | 'cover' | 'export' | 'keys' | null;

function EbookStudio() {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [, again] = useState(0);
  const [tab, setTab] = useState<Tab>('shelf');
  const [win, setWin] = useState<Window>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState('');
  const [goal, setGoal] = useState<{ path: string; text: string } | null>(null);
  const [out, setOut] = useState<string[]>([]);
  const reader = useRef<ReaderKeys | null>(null);
  const editor = useRef<EditorHands | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const tabbed = useRef(false);

  const use = (d: Desk, to: Tab) => {
    void saveDocument('ebook-studio:last', { id: d.id, tab: to });
    const hook = globalThis as { __benchtopBook?: Desk };
    if ('__benchtopBook' in globalThis) hook.__benchtopBook = d;
    setGoal(null);
    setDesk(d);
    setTab(to);
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      const last = await loadDocument<{ id: string; tab: Tab }>('ebook-studio:last');
      const d = last?.id ? await Desk.open(last.id) : null;
      if (!live) void d?.close();
      else if (d && last) use(d, last.tab);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!desk) return;
    const off = desk.listen(() => again((n) => n + 1));
    return () => {
      off();
      void desk.close();
    };
  }, [desk]);
  const go = (t: Tab) => {
    if (desk) void saveDocument('ebook-studio:last', { id: desk.id, tab: t });
    if (t === 'shelf') void (desk?.keep() ?? Promise.resolve()).then(() => setVersion((v) => v + 1));
    setTab(t);
  };
  const open = (id: string, to: Tab) =>
    void attempt(async () => {
      if (desk?.id === id) {
        go(to);
        return;
      }
      const d = await Desk.open(id);
      if (!d) throw new Error('This book could not be read from the shelf.');
      use(d, to);
    });
  const bring = async (files: readonly File[]) => {
    let last: Desk | null = null;
    let n = 0;
    try {
      for (const [i, f] of files.entries()) {
        setBusy(files.length > 1 ? `Opening ${i + 1} of ${files.length}` : `Opening ${f.name}`);
        // Let the words be seen before the work begins.
        await new Promise((ok) => setTimeout(ok, 20));
        try {
          await last?.close();
          last = await Desk.bring(f.name, new Uint8Array(await f.arrayBuffer()));
          n++;
        } catch (e) {
          notify(`${f.name}: ${(e as Error).message}`, 'error');
        }
      }
    } finally {
      setBusy('');
    }
    if (last && n === 1 && files.length === 1) use(last, 'read');
    else {
      await last?.close();
      if (n) notify(`${n} books are on the shelf.`);
      go('shelf');
    }
    setVersion((v) => v + 1);
  };
  useIncomingFiles((files) => void attempt(() => bring(files)));
  const add = () => attempt(async () => bring(await pickFiles(ACCEPT)));

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (win || e.defaultPrevented) return;
    if (root.current && !root.current.isConnected) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = keyOf(e);
    if (isTyping(e) && !(ctrl && ['Ctrl+S', 'Ctrl+O'].includes(k)) && !(k === 'Ctrl+F' && !(e.target as Element).closest('.cm-editor'))) return;
    const el = e.target instanceof Element ? e.target.closest('button, a, summary, input, select, [role="button"], [role="separator"]') : null;
    if (el && tabbed.current && (e.key === ' ' || e.key === 'Enter')) return;
    if (el?.matches('input, select, [role="separator"], [role="tab"]') && /^(Arrow|Home|End|Page)/.test(e.key)) return;
    const r = tab === 'read' ? reader.current : null;
    const run: Record<string, (() => unknown) | undefined> = {
      'Ctrl+O': add,
      'Ctrl+Z': tab === 'edit' ? desk?.undo : undefined,
      'Ctrl+Shift+Z': tab === 'edit' ? desk?.redo : undefined,
      'Ctrl+Y': tab === 'edit' ? desk?.redo : undefined,
      'Ctrl+F': tab === 'edit' ? () => editor.current?.find() : r?.search,
      'Ctrl+Shift+E': desk ? () => exportThese([desk.id]) : undefined,
      F1: () => setWin('keys'),
      ArrowRight: r && (() => (desk?.book.rtl ? r.back() : r.next())),
      ArrowLeft: r && (() => (desk?.book.rtl ? r.next() : r.back())),
      ArrowDown: r?.next,
      ArrowUp: r?.back,
      PageDown: r?.next,
      PageUp: r?.back,
      ' ': r?.next,
      'Shift+ ': r?.back,
      Home: r?.home,
      End: r?.end,
      B: r?.bookmark,
      '+': r && (() => r.size(10)),
      '=': r && (() => r.size(10)),
      '-': r && (() => r.size(-10)),
      Escape: r?.escape,
    } as Record<string, (() => unknown) | undefined>;
    const f = run[e.key === ' ' && e.shiftKey ? 'Shift+ ' : k];
    if (!f) return;
    e.preventDefault();
    f();
  };
  useEffect(() => {
    const d = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbed.current = true;
      keys.current(e);
    };
    const mouse = () => {
      tabbed.current = false;
    };
    addEventListener('keydown', d);
    addEventListener('pointerdown', mouse, true);
    return () => {
      removeEventListener('keydown', d);
      removeEventListener('pointerdown', mouse, true);
    };
  }, []);
  const exportThese = (ids: string[]) => {
    setOut(ids);
    setWin('export');
  };
  const b = desk?.book;
  const editing = tab === 'edit' && !!desk;
  const MENUS: Menu[] = [
    {
      label: 'File',
      items: [
        { label: 'New book…', run: () => setWin('new') },
        { label: 'Add books…', keys: 'Ctrl+O', run: add },
        null,
        { label: 'Export…', keys: 'Ctrl+Shift+E', off: !desk, run: () => desk && exportThese([desk.id]) },
        { label: 'Make an audiobook of it', off: !b, run: () => b && toAudiobook(b) },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: `Undo${editing && desk.undoName ? ` ${desk.undoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Z', off: !editing || !desk.undoName, run: desk?.undo },
        { label: `Redo${editing && desk.redoName ? ` ${desk.redoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Shift+Z', off: !editing || !desk.redoName, run: desk?.redo },
        null,
        { label: 'Find and replace', keys: 'Ctrl+F', off: !editing, run: () => editor.current?.find() },
        { label: 'Design a cover…', off: !desk, run: () => setWin('cover') },
        {
          label: 'Write old pages as EPUB 3',
          off: !desk,
          run: () => {
            desk?.edit('Write as EPUB 3', (x) => mended(x, ['entities', 'doctype', 'outdated', 'headtitle', 'language', 'type']));
            notify('Every page is EPUB 3 now.');
          },
        },
      ],
    },
    {
      label: 'View',
      items: [
        { label: 'Shelf', run: () => go('shelf') },
        { label: 'Read', off: !desk, run: () => go('read') },
        { label: 'Edit', off: !desk, run: () => go('edit') },
        null,
        { label: 'Larger letters', keys: '+', off: tab !== 'read' || !desk, run: () => reader.current?.size(10) },
        { label: 'Smaller letters', keys: '-', off: tab !== 'read' || !desk, run: () => reader.current?.size(-10) },
        null,
        { label: 'Keys…', keys: 'F1', run: () => setWin('keys') },
      ],
    },
  ];
  return (
    <div
      class="tool tool-frame es-studio"
      ref={root}
      onDragOver={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void attempt(() => bring(files));
      }}
    >
      <header class="is-top">
        <MenuBar label="Ebook Studio" menus={MENUS} />
        <span class="as-title es-title">{b?.meta.title ?? ''}</span>
        <Tabs
          label="Ebook Studio"
          value={tab}
          onChange={(t) => (t === 'shelf' || desk ? go(t) : notify('Choose a book on the shelf first.'))}
          items={[
            ['shelf', 'Shelf'],
            ['read', 'Read'],
            ['edit', 'Edit'],
          ]}
        />
        <OwnWindow id="ebook-studio" title="Ebook Studio" />
      </header>
      {busy && (
        <p class="es-busy" role="status">
          {busy}…
        </p>
      )}
      {tab === 'shelf' || !desk ? (
        <Library
          version={version}
          current={desk?.id ?? ''}
          onRead={(id) => open(id, 'read')}
          onEdit={(id) => open(id, 'edit')}
          onAdd={add}
          onNew={() => setWin('new')}
          onExport={exportThese}
          onGone={async (ids) => {
            if (desk && ids.has(desk.id)) {
              await desk.close();
              await saveDocument('ebook-studio:last', null);
              setDesk(null);
            }
            await Desk.remove(ids);
          }}
        />
      ) : tab === 'read' ? (
        <Reader
          key={desk.id}
          desk={desk}
          keys={reader}
          onEdit={(path, text) => {
            setGoal({ path, text });
            go('edit');
          }}
        />
      ) : (
        <Editor key={desk.id} desk={desk} hands={editor} goal={goal} onCover={() => setWin('cover')} />
      )}
      {win === 'new' && (
        <NewDialog
          onClose={() => setWin(null)}
          onMade={(d) => {
            setWin(null);
            use(d, 'edit');
          }}
        />
      )}
      {win === 'cover' && desk && <CoverDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'export' && <ExportDialog books={out.map((id) => ({ id }))} before={desk && out.length === 1 && out[0] === desk.id ? desk.book : undefined} onClose={() => setWin(null)} />}
      {win === 'keys' && (
        <Dialog title="Keys" onClose={() => setWin(null)}>
          <table class="data-table">
            <tbody>
              {(
                [
                  ['→ ← Space', 'Turn the page while reading'],
                  ['Home, End', 'Beginning and end of the part'],
                  ['B', 'Bookmark'],
                  ['+ −', 'Larger and smaller letters'],
                  ['Ctrl+F', 'Search the book; find and replace in the editor'],
                  ['Ctrl+B, I, U', 'Bold, italic, underlined, while writing'],
                  ['Ctrl+Z, Ctrl+Shift+Z', 'Undo, redo in the editor'],
                  ['Ctrl+O', 'Add books'],
                  ['Ctrl+Shift+E', 'Export'],
                ] as const
              ).map(([k, what]) => (
                <tr key={k}>
                  <th scope="row">
                    <kbd>{k}</kbd>
                  </th>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Dialog>
      )}
    </div>
  );
}
export default defineWorkspaceTool(EbookStudio);
