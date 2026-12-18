/**
 * OpenWeb Directory, in Benchtop: a web directory of your own.  Import bookmarks and link
 * collections from any browser, bookmark manager or feed reader, browse them by category and
 * section, search, tidy and prune them, and export them for browsers, Fraidycat, feed readers,
 * spreadsheets or Markdown.  The library stays on this computer (IndexedDB).
 *
 * Reused from the author's OpenWeb Directory (Rust, GPL-3.0), whose code he offers under MIT
 * inside Benchtop; its starter collection is a separate download (see lib/openweb/starter.ts).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { FORMATS, render } from '../../lib/openweb/export';
import { parse } from '../../lib/openweb/import';
import { type Changes, emptyReport, IdbStore, type ImportReport, Library } from '../../lib/openweb/library';
import { DEFAULT_CATEGORY, DEFAULT_SECTION, type Link, newLink, type Scope } from '../../lib/openweb/model';
import { checkCollection, decodeDownload, downloadStarter, STARTER, STARTER_COMMANDS } from '../../lib/openweb/starter';
import { copyText, openLink, pickFiles, saveFile } from '../../platform';
import { networkStatus } from '../../platform/net';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool } from '../types';
import { Sure } from './_shared';

type Panel = 'none' | 'link' | 'import' | 'export' | 'move' | 'starter' | 'rename';

interface LinkDraft {
  readonly id: number | null;
  readonly url: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly section: string;
  readonly tags: string;
  readonly broken: boolean;
}

const blankDraft = (category: string | null, section: string | null): LinkDraft => ({
  id: null,
  url: '',
  title: '',
  description: '',
  category: category ?? '',
  section: section ?? '',
  tags: '',
  broken: false,
});

const draftOf = (l: Link): LinkDraft => ({ id: l.id, url: l.url, title: l.title, description: l.description, category: l.category, section: l.section, tags: l.tags.join(', '), broken: l.broken });

const PAGE = 200;
const number = (n: number) => n.toLocaleString('en-IN');

const reportText = (format: string, r: ImportReport) =>
  `${format}: read ${number(r.read)}, added ${number(r.added)}${r.updated ? `, updated ${number(r.updated)}` : ''}${r.skippedDuplicates ? `, ${number(r.skippedDuplicates)} already here` : ''}${r.invalid ? `, ${number(r.invalid)} not web addresses` : ''}.`;

const fileSlug = (title: string) => title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'links';

function OpenWebDirectory() {
  const store = useMemo(() => new IdbStore(), []);
  const [lib, setLib] = useState<Library | null>(null);
  const [, setVersion] = useState(0);
  const [category, setCategory] = useState<string | null>(null);
  const [section, setSection] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [panel, setPanel] = useState<Panel>('none');
  const [draft, setDraft] = useState<LinkDraft>(blankDraft(null, null));
  const [paste, setPaste] = useState('');
  const [importCategory, setImportCategory] = useState('');
  const [importSection, setImportSection] = useState('');
  const [importUpdate, setImportUpdate] = useState(false);
  const [report, setReport] = useState('');
  const [busy, setBusy] = useState('');
  const [exportFormat, setExportFormat] = useState('html');
  const [exportTitle, setExportTitle] = useState('OpenWeb Directory');
  const [exportScope, setExportScope] = useState<'all' | 'category' | 'section' | 'selected'>('all');
  const [move, setMove] = useState({ category: '', section: '' });
  const [rename, setRename] = useState('');
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    void store
      .load()
      .then(({ links, descriptions }) => live && setLib(new Library(links, descriptions)))
      .catch((e: unknown) => {
        notify(`The library could not be opened: ${e instanceof Error ? e.message : String(e)}`, 'error');
        if (live) setLib(new Library());
      });
    return () => {
      live = false;
    };
  }, [store]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      e.preventDefault();
      search.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const apply = (changes: Changes) => {
    if (!lib) return;
    setVersion(lib.version);
    void store.save(changes, lib).catch((e: unknown) => notify(`Not saved: ${e instanceof Error ? e.message : String(e)}`, 'error'));
  };

  const categories = useMemo(() => lib?.categories() ?? [], [lib, lib?.version]);
  const sections = useMemo(() => (lib && category !== null ? lib.sections(category) : []), [lib, lib?.version, category]);
  const page = useMemo(() => (lib ? lib.query({ category, section, q: query, limit }) : { links: [], total: 0 }), [lib, lib?.version, category, section, query, limit]);
  const stats = useMemo(() => lib?.stats(), [lib, lib?.version]);
  const draftSections = useMemo(() => (lib && draft.category ? lib.sections(draft.category).map((s) => s.name) : []), [lib, lib?.version, draft.category]);

  if (!lib || !stats) {
    return (
      <div class="tool owd-tool" data-testid="tool" data-state="idle">
        <p class="tone-muted">Opening the library…</p>
      </div>
    );
  }

  const choose = (c: string | null, s: string | null = null) => {
    setCategory(c);
    setSection(s);
    setLimit(PAGE);
    setSelected(new Set());
    if (panel === 'rename' || panel === 'move') setPanel('none');
  };

  const open = (next: Panel) => {
    setReport('');
    setPanel((p) => (p === next ? 'none' : next));
  };

  const importText = (name: string, text: string, update = importUpdate): string => {
    const parsed = parse(name, text);
    const r = emptyReport();
    const changes = lib.insertMany(parsed.links, update, r, importCategory.trim() || DEFAULT_CATEGORY, importSection.trim() || DEFAULT_SECTION);
    const described = lib.setDescriptions(parsed.categoryDescriptions, false);
    apply({ ...changes, descriptions: described.descriptions });
    return reportText(name ? `${name} (${parsed.format})` : parsed.format, r);
  };

  const importFiles = () =>
    attempt(async () => {
      const files = await pickFiles('.json,.gz,.html,.htm,.opml,.xml,.csv,.tsv,.txt,.md');
      if (!files.length) return;
      setBusy('Importing…');
      const lines: string[] = [];
      try {
        for (const file of files) {
          try {
            lines.push(importText(file.name.replace(/\.gz$/i, ''), decodeDownload(new Uint8Array(await file.arrayBuffer()))));
          } catch (e) {
            lines.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
      } finally {
        setBusy('');
      }
      setReport(lines.join('\n'));
    });

  const importPaste = () => {
    if (!paste.trim()) return;
    try {
      setReport(importText('', paste));
      setPaste('');
    } catch (e) {
      setReport(e instanceof Error ? e.message : String(e));
    }
  };

  const loadStarterFile = () =>
    attempt(async () => {
      const [file] = await pickFiles('.json,.gz');
      if (!file) return;
      setBusy('Importing the starter collection…');
      try {
        const text = decodeDownload(new Uint8Array(await file.arrayBuffer()));
        checkCollection(text);
        setReport(importText(file.name.replace(/\.gz$/i, ''), text, false));
      } finally {
        setBusy('');
      }
    });

  const fetchStarter = () =>
    attempt(async () => {
      setBusy('Downloading the starter collection (about 3 MB)…');
      try {
        const got = await downloadStarter();
        setReport(`${importText('Starter collection', got.text, false)}\nDownloaded ${number(got.bytes)} bytes, SHA-256 ${got.sha256}.`);
      } finally {
        setBusy('');
      }
    });

  const saveLink = () => {
    const fields = newLink({
      url: draft.url,
      title: draft.title,
      description: draft.description,
      category: draft.category,
      section: draft.section,
      tags: draft.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      broken: draft.broken,
    });
    if (draft.id === null) {
      const result = lib.add(fields);
      if (result.duplicate) return notify(`Already here: ${result.duplicate.title || result.duplicate.url} (${result.duplicate.category} › ${result.duplicate.section}).`, 'info');
      if (!result.link) return notify('That is not a web address OpenWeb Directory can keep.', 'error');
      apply(result.changes);
      notify('Link added.');
    } else {
      const result = lib.update(draft.id, fields);
      if (!result.link) return notify(result.error ?? 'Not saved.', 'error');
      apply(result.changes);
      notify('Link saved.');
    }
    setPanel('none');
  };

  const scopeOf = (which: typeof exportScope): Scope => {
    if (which === 'selected') return { ids: [...selected] };
    if (which === 'section' && category !== null && section !== null) return { sections: [[category, section]] };
    if (which === 'category' && category !== null) return { categories: [category] };
    return { all: true };
  };

  const doExport = () =>
    attempt(async () => {
      const format = FORMATS.find((f) => f.id === exportFormat) ?? (FORMATS[0] as (typeof FORMATS)[number]);
      const links = lib.select(scopeOf(exportScope));
      if (!links.length) return notify('There are no links to export.', 'info');
      const text = render(format.id, links, lib.descriptions, exportTitle.trim() || 'OpenWeb Directory');
      const outcome = await saveFile(`${fileSlug(exportTitle)}.${format.ext}`, text, format.mime);
      if (outcome.saved) notify(`Exported ${number(links.length)} links.`);
    });

  const currentScope: Scope = selected.size
    ? { ids: [...selected] }
    : section !== null && category !== null
      ? { sections: [[category, section]] }
      : category !== null
        ? { categories: [category] }
        : {};

  const doMove = () => {
    const n = lib.count(currentScope);
    apply(lib.moveTo(currentScope, move.category, move.section));
    notify(`Moved ${number(n)} link${n === 1 ? '' : 's'}.`);
    setSelected(new Set());
    setPanel('none');
    choose(move.category.trim() || DEFAULT_CATEGORY, move.section.trim() || DEFAULT_SECTION);
  };

  const doRename = () => {
    const to = rename.trim();
    if (!to || category === null) return;
    if (section !== null) {
      apply(lib.renameSection(category, section, category, to));
      choose(category, to);
    } else {
      apply(lib.renameCategory(category, to));
      choose(to);
    }
    setPanel('none');
  };

  const removeScope = (scope: Scope, what: string) => {
    const removed = lib.delete(scope);
    apply(removed);
    notify(`Removed ${number(removed.count)} link${removed.count === 1 ? '' : 's'} (${what}).`);
    setSelected(new Set());
  };

  const toggle = (id: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const shownCategories = filter.trim() ? categories.filter((c) => c.name.toLowerCase().includes(filter.trim().toLowerCase())) : categories;
  const online = networkStatus();
  const where = category === null ? 'All links' : section === null ? category : `${category} › ${section}`;
  const description = category !== null && section === null ? lib.descriptions.get(category) : undefined;

  return (
    <div class="tool owd-tool" data-testid="tool" data-state="done">
      <div class="owd-bar">
        <label class="visually-hidden" for="owd-search">
          Search links
        </label>
        <input
          id="owd-search"
          ref={search}
          class="input owd-search"
          type="search"
          placeholder="Search links (press /)"
          value={query}
          data-testid="owd-search"
          onInput={(e) => {
            setQuery(e.currentTarget.value);
            setLimit(PAGE);
          }}
        />
        <button
          type="button"
          class="button button-small"
          data-testid="owd-add"
          aria-expanded={panel === 'link'}
          onClick={() => {
            setDraft(blankDraft(category, section));
            open('link');
          }}
        >
          Add link
        </button>
        <button type="button" class="button button-small" data-testid="owd-import" aria-expanded={panel === 'import'} onClick={() => open('import')}>
          Import
        </button>
        <button type="button" class="button button-small" data-testid="owd-export" aria-expanded={panel === 'export'} onClick={() => open('export')}>
          Export
        </button>
        <button type="button" class="button button-small button-quiet" data-testid="owd-starter" aria-expanded={panel === 'starter'} onClick={() => open('starter')}>
          Starter collection
        </button>
        <span class="tone-muted owd-stats" data-testid="owd-stats">
          {number(stats.links)} links · {number(stats.categories)} categories · {number(stats.sections)} sections{stats.broken ? ` · ${number(stats.broken)} marked broken` : ''}
        </span>
      </div>

      {busy && (
        <p class="owd-note" role="status">
          {busy}
        </p>
      )}

      {panel === 'link' && (
        <form
          class="owd-panel"
          aria-label={draft.id === null ? 'Add a link' : 'Edit the link'}
          onSubmit={(e) => {
            e.preventDefault();
            saveLink();
          }}
        >
          <h3 class="owd-h">{draft.id === null ? 'Add a link' : 'Edit the link'}</h3>
          <div class="owd-fields">
            <label class="owd-field owd-wide">
              <span class="control-label">Web address</span>
              <input class="input" type="url" required placeholder="https://" value={draft.url} data-testid="owd-url" onInput={(e) => setDraft({ ...draft, url: e.currentTarget.value })} />
            </label>
            <label class="owd-field owd-wide">
              <span class="control-label">Title</span>
              <input class="input" value={draft.title} data-testid="owd-title" onInput={(e) => setDraft({ ...draft, title: e.currentTarget.value })} />
            </label>
            <label class="owd-field owd-wide">
              <span class="control-label">Description</span>
              <textarea class="input" rows={2} value={draft.description} onInput={(e) => setDraft({ ...draft, description: e.currentTarget.value })} />
            </label>
            <label class="owd-field">
              <span class="control-label">Category</span>
              <input
                class="input"
                list="owd-categories"
                placeholder={DEFAULT_CATEGORY}
                value={draft.category}
                data-testid="owd-category"
                onInput={(e) => setDraft({ ...draft, category: e.currentTarget.value })}
              />
            </label>
            <label class="owd-field">
              <span class="control-label">Section</span>
              <input class="input" list="owd-draft-sections" placeholder={DEFAULT_SECTION} value={draft.section} onInput={(e) => setDraft({ ...draft, section: e.currentTarget.value })} />
            </label>
            <label class="owd-field">
              <span class="control-label">Tags (separated by commas)</span>
              <input class="input" value={draft.tags} onInput={(e) => setDraft({ ...draft, tags: e.currentTarget.value })} />
            </label>
            <label class="owd-check">
              <input type="checkbox" checked={draft.broken} onChange={(e) => setDraft({ ...draft, broken: e.currentTarget.checked })} /> The link is broken
            </label>
          </div>
          <datalist id="owd-draft-sections">
            {draftSections.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <div class="button-row">
            <button type="submit" class="button button-small" data-testid="owd-save">
              {draft.id === null ? 'Add link' : 'Save link'}
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => setPanel('none')}>
              Cancel
            </button>
            {draft.id !== null && (
              <Sure
                class="button button-small button-quiet"
                sure="Remove this link?"
                onConfirm={() => {
                  removeScope({ ids: [draft.id as number] }, 'one link');
                  setPanel('none');
                }}
              >
                Remove link
              </Sure>
            )}
          </div>
        </form>
      )}

      {panel === 'import' && (
        <section class="owd-panel" aria-label="Import links">
          <h3 class="owd-h">Import links</h3>
          <p class="tone-muted owd-note">
            Bookmarks HTML from any browser, Firefox and Chrome bookmark backups, OpenWeb Directory JSON, Fraidycat, OPML, CSV or TSV (Raindrop.io too), or a list of addresses. Links already here are
            found even when written differently (www, http or https, tracking parameters).
          </p>
          <div class="button-row">
            <button type="button" class="button button-small" onClick={() => void importFiles()}>
              Choose files…
            </button>
          </div>
          <label class="owd-field owd-wide">
            <span class="control-label">Or paste links (one address per line, or "address | title") or a file's contents</span>
            <textarea class="input mono" rows={4} value={paste} data-testid="owd-paste" onInput={(e) => setPaste(e.currentTarget.value)} />
          </label>
          <div class="owd-fields">
            <label class="owd-field">
              <span class="control-label">Category for links without one</span>
              <input class="input" list="owd-categories" placeholder={DEFAULT_CATEGORY} value={importCategory} onInput={(e) => setImportCategory(e.currentTarget.value)} />
            </label>
            <label class="owd-field">
              <span class="control-label">Section for links without one</span>
              <input class="input" placeholder={DEFAULT_SECTION} value={importSection} onInput={(e) => setImportSection(e.currentTarget.value)} />
            </label>
            <label class="owd-check">
              <input type="checkbox" checked={importUpdate} onChange={(e) => setImportUpdate(e.currentTarget.checked)} /> Update links that are already here (category, section, and titles where given)
            </label>
          </div>
          <div class="button-row">
            <button type="button" class="button button-small" data-testid="owd-import-go" disabled={!paste.trim()} onClick={importPaste}>
              Import pasted links
            </button>
          </div>
        </section>
      )}

      {panel === 'starter' && (
        <section class="owd-panel" aria-label="Starter collection">
          <h3 class="owd-h">Starter collection</h3>
          <p class="owd-note">
            About {number(STARTER.links)} links in {STARTER.categories} categories (OSINT, security, programming, AI, science, medicine, law, education, arts, travel and more), kept in the OpenWeb
            Directory repository. It is not built into Benchtop: each Benchtop release has it as a separate download, <span class="mono">{STARTER.releaseAsset}</span>. Links you already have are
            skipped.
          </p>
          <div class="button-row">
            <button type="button" class="button button-small" onClick={() => void loadStarterFile()}>
              Open a downloaded copy…
            </button>
            <button type="button" class="button button-small" data-testid="owd-starter-download" disabled={!online.ok} onClick={() => void fetchStarter()}>
              Download and import
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => void attempt(() => openLink(STARTER.releases))}>
              Release page
            </button>
          </div>
          {!online.ok && (
            <p class="tone-muted owd-note" data-testid="owd-starter-offline">
              {online.reason}
            </p>
          )}
          <p class="control-label">Or download it in a terminal:</p>
          {STARTER_COMMANDS.map((c) => (
            <div key={c} class="owd-command">
              <code class="mono">{c}</code>
              <button type="button" class="button button-small button-quiet" onClick={() => void attempt(async () => copyText(c))}>
                Copy
              </button>
            </div>
          ))}
        </section>
      )}

      {panel === 'export' && (
        <section class="owd-panel" aria-label="Export links">
          <h3 class="owd-h">Export links</h3>
          <fieldset class="owd-choices">
            <legend class="control-label">Which links</legend>
            <label>
              <input type="radio" name="owd-scope" checked={exportScope === 'all'} onChange={() => setExportScope('all')} /> Everything ({number(stats.links)})
            </label>
            {category !== null && (
              <label>
                <input type="radio" name="owd-scope" checked={exportScope === 'category'} onChange={() => setExportScope('category')} /> {category}
              </label>
            )}
            {category !== null && section !== null && (
              <label>
                <input type="radio" name="owd-scope" checked={exportScope === 'section'} onChange={() => setExportScope('section')} /> {category} › {section}
              </label>
            )}
            {selected.size > 0 && (
              <label>
                <input type="radio" name="owd-scope" checked={exportScope === 'selected'} onChange={() => setExportScope('selected')} /> The {number(selected.size)} selected
              </label>
            )}
          </fieldset>
          <fieldset class="owd-choices owd-formats">
            <legend class="control-label">Format</legend>
            {FORMATS.map((f) => (
              <label key={f.id} class="owd-format">
                <input type="radio" name="owd-format" value={f.id} checked={exportFormat === f.id} data-testid={`owd-format-${f.id}`} onChange={() => setExportFormat(f.id)} />
                <span>
                  <strong>{f.name}</strong>
                  <span class="tone-muted"> {f.help}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <label class="owd-field">
            <span class="control-label">Top folder or title</span>
            <input class="input" value={exportTitle} onInput={(e) => setExportTitle(e.currentTarget.value)} />
          </label>
          <div class="button-row">
            <button type="button" class="button button-small" data-testid="owd-export-go" onClick={() => void doExport()}>
              Save {FORMATS.find((f) => f.id === exportFormat)?.ext.toUpperCase()} file
            </button>
          </div>
        </section>
      )}

      {panel === 'move' && (
        <form
          class="owd-panel"
          aria-label="Move links"
          onSubmit={(e) => {
            e.preventDefault();
            doMove();
          }}
        >
          <h3 class="owd-h">Move {selected.size ? `${number(selected.size)} selected links` : where}</h3>
          <div class="owd-fields">
            <label class="owd-field">
              <span class="control-label">To category</span>
              <input class="input" list="owd-categories" required value={move.category} onInput={(e) => setMove({ ...move, category: e.currentTarget.value })} />
            </label>
            <label class="owd-field">
              <span class="control-label">Section</span>
              <input class="input" placeholder={DEFAULT_SECTION} value={move.section} onInput={(e) => setMove({ ...move, section: e.currentTarget.value })} />
            </label>
          </div>
          <div class="button-row">
            <button type="submit" class="button button-small">
              Move
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => setPanel('none')}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {panel === 'rename' && category !== null && (
        <form
          class="owd-panel"
          aria-label="Rename"
          onSubmit={(e) => {
            e.preventDefault();
            doRename();
          }}
        >
          <label class="owd-field">
            <span class="control-label">New name for {section !== null ? `the section ${section}` : `the category ${category}`}</span>
            <input class="input" required value={rename} data-testid="owd-rename" onInput={(e) => setRename(e.currentTarget.value)} />
          </label>
          <div class="button-row">
            <button type="submit" class="button button-small">
              Rename
            </button>
            <button type="button" class="button button-small button-quiet" onClick={() => setPanel('none')}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {report && (
        <pre class="owd-report" role="status" data-testid="owd-report">
          {report}
        </pre>
      )}

      <datalist id="owd-categories">
        {categories.map((c) => (
          <option key={c.name} value={c.name} />
        ))}
      </datalist>

      {stats.links === 0 ? (
        <div class="owd-empty">
          <p>The library is empty. Import your browser's bookmarks or any list of links, or get the starter collection of about {number(STARTER.links)} links.</p>
          <div class="button-row">
            <button type="button" class="button button-small" onClick={() => open('import')}>
              Import links
            </button>
            <button type="button" class="button button-small" onClick={() => open('starter')}>
              Get the starter collection
            </button>
          </div>
        </div>
      ) : (
        <div class="owd-body">
          <nav class="owd-side" aria-label="Categories" data-testid="owd-cats">
            <input class="input input-small" type="search" placeholder="Filter categories" aria-label="Filter categories" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} />
            <button type="button" class={`owd-cat${category === null ? ' is-active' : ''}`} aria-current={category === null ? 'true' : undefined} onClick={() => choose(null)}>
              <span>All links</span>
              <span class="num">{number(stats.links)}</span>
            </button>
            {shownCategories.map((c) => (
              <div key={c.name}>
                <button
                  type="button"
                  class={`owd-cat${category === c.name && section === null ? ' is-active' : ''}`}
                  aria-current={category === c.name && section === null ? 'true' : undefined}
                  aria-expanded={category === c.name}
                  title={c.description || undefined}
                  onClick={() => choose(c.name)}
                >
                  <span>{c.name}</span>
                  <span class="num">{number(c.count)}</span>
                </button>
                {category === c.name && (
                  <div class="owd-secs">
                    {sections.map((s) => (
                      <button
                        key={s.name}
                        type="button"
                        class={`owd-sec${section === s.name ? ' is-active' : ''}`}
                        aria-current={section === s.name ? 'true' : undefined}
                        onClick={() => choose(c.name, s.name)}
                      >
                        <span>{s.name}</span>
                        <span class="num">{number(s.count)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </nav>

          <section class="owd-main" aria-label={where}>
            <div class="owd-head">
              <h3 class="owd-h" data-testid="owd-where">
                {where}
              </h3>
              <span class="tone-muted">
                {number(page.total)} link{page.total === 1 ? '' : 's'}
                {query.trim() ? ` matching "${query.trim()}"` : ''}
              </span>
              {category !== null && (
                <span class="button-row owd-head-actions">
                  <button
                    type="button"
                    class="button button-small button-quiet"
                    onClick={() => {
                      setRename(section ?? category);
                      open('rename');
                    }}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    class="button button-small button-quiet"
                    onClick={() => {
                      setMove({ category, section: section ?? '' });
                      open('move');
                    }}
                  >
                    Move…
                  </button>
                  <Sure
                    class="button button-small button-quiet"
                    sure={`Remove every link in ${where}?`}
                    onConfirm={() => {
                      removeScope(section !== null ? { sections: [[category, section]] } : { categories: [category] }, where);
                      choose(section !== null ? category : null);
                    }}
                  >
                    Remove {section !== null ? 'section' : 'category'}
                  </Sure>
                </span>
              )}
            </div>
            {description && <p class="tone-muted owd-note">{description}</p>}
            {selected.size > 0 && (
              <div class="owd-selection" role="toolbar" aria-label="Selected links">
                <span>{number(selected.size)} selected</span>
                <button
                  type="button"
                  class="button button-small button-quiet"
                  onClick={() => {
                    setExportScope('selected');
                    open('export');
                  }}
                >
                  Export selected
                </button>
                <button
                  type="button"
                  class="button button-small button-quiet"
                  onClick={() => {
                    setMove({ category: category ?? '', section: section ?? '' });
                    open('move');
                  }}
                >
                  Move…
                </button>
                <Sure class="button button-small button-quiet" sure={`Remove ${number(selected.size)} links?`} onConfirm={() => removeScope({ ids: [...selected] }, 'the selection')}>
                  Remove selected
                </Sure>
                <button type="button" class="button button-small button-quiet" onClick={() => setSelected(new Set())}>
                  Clear
                </button>
              </div>
            )}
            {page.links.length > 0 && (
              <label class="owd-check owd-all">
                <input
                  type="checkbox"
                  checked={page.links.every((l) => selected.has(l.id))}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    setSelected((s) => {
                      const next = new Set(s);
                      for (const l of page.links) {
                        if (on) next.add(l.id);
                        else next.delete(l.id);
                      }
                      return next;
                    });
                  }}
                />{' '}
                Select the {number(page.links.length)} shown
              </label>
            )}
            <ul class="owd-links" data-testid="owd-links">
              {page.links.map((l) => (
                <li key={l.id} class={`owd-link${l.broken ? ' is-broken' : ''}`}>
                  <input type="checkbox" checked={selected.has(l.id)} aria-label={`Select ${l.title || l.url}`} onChange={() => toggle(l.id)} />
                  <div class="owd-link-text">
                    <button type="button" class="owd-title" title={`Open ${l.url}`} onClick={() => void attempt(() => openLink(l.url))}>
                      {l.title || l.url}
                    </button>
                    {l.broken && <span class="owd-badge">broken</span>}
                    <span class="owd-url mono">{l.url}</span>
                    {l.description && <span class="owd-desc">{l.description}</span>}
                    <span class="owd-meta tone-muted">
                      {category === null ? `${l.category} › ` : ''}
                      {section === null ? l.section : ''}
                      {l.tags.length ? ` · ${l.tags.join(', ')}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    class="button button-small button-quiet"
                    aria-label={`Edit ${l.title || l.url}`}
                    onClick={() => {
                      setDraft(draftOf(l));
                      setReport('');
                      setPanel('link');
                    }}
                  >
                    Edit
                  </button>
                </li>
              ))}
            </ul>
            {page.total > page.links.length && (
              <button type="button" class="button button-small button-quiet" onClick={() => setLimit((n) => n + PAGE)}>
                Show {number(Math.min(PAGE, page.total - page.links.length))} more of {number(page.total - page.links.length)}
              </button>
            )}
            {page.total === 0 && <p class="tone-muted">No links here{query.trim() ? ' match the search' : ''}.</p>}
          </section>
        </div>
      )}
    </div>
  );
}

export default defineCustomTool(OpenWebDirectory);
