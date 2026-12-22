/**
 * Briefcase: keep copies of files and folders in a briefcase folder (on a pen
 * drive, say), work on them anywhere, and update them and their originals
 * both ways, as Windows Briefcase did.  Desktop app only.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  ACTION_TEXT,
  type Action,
  afterUpdate,
  type Briefcase,
  type Done,
  folderOf,
  hashesNeeded,
  hashKey,
  type Item,
  newBriefcase,
  newId,
  plan,
  type Row,
  readBriefcase,
  type Scan,
  STATUS_TEXT,
  shownPath,
  stepsFor,
  touchesFiles,
  writeBriefcase,
} from '../../lib/briefcase';
import { formatBytes } from '../../lib/bytes';
import { isDesktop } from '../../platform';
import { addToBriefcase, allowOriginal, applySteps, computerName, hashFiles, loadList, type Op, onBriefcaseProgress, revealInBriefcase, saveList, scanBriefcase } from '../../platform/briefcase';
import { pickFolder } from '../../platform/convert';
import { Icon } from '../../ui/icons';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';

interface Open {
  readonly token: string;
  readonly path: string;
  readonly b: Briefcase;
}

const keyOf = (r: { item: string; rel: string }) => `${r.item}\u0000${r.rel}`;
const folderName = (p: string) => shownPath(p).split(/[\\/]/).filter(Boolean).pop() ?? 'Briefcase';
const when = (ms: number) => (ms ? new Date(ms).toLocaleString() : '–');

/** Rows that still want something done, and rows that wait for a choice. */
function tally(rows: readonly Row[], action: (r: Row) => Action) {
  let todo = 0;
  let choose = 0;
  for (const r of rows) {
    const a = action(r);
    if (touchesFiles(a)) todo++;
    else if (a === 'skip' && r.choices.length) choose++;
  }
  return { todo, choose };
}

function BriefcaseTool() {
  const [open, setOpen] = useState<Open | null>(null);
  const [scans, setScans] = useState<Map<string, Scan>>(new Map());
  const [rows, setRows] = useState<Row[]>([]);
  const [choice, setChoice] = useState<Map<string, Action>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [host, setHost] = useState('');

  useEffect(() => {
    void computerName().then(setHost);
    let stop: (() => void) | undefined;
    void onBriefcaseProgress((p) => setBusy(`${p.name}: ${p.done} of ${p.total} files…`)).then((u) => {
      stop = u;
    });
    return () => stop?.();
  }, []);

  const byItem = useMemo(() => {
    const m = new Map<string, Row[]>();
    for (const r of rows) m.set(r.item, [...(m.get(r.item) ?? []), r]);
    return m;
  }, [rows]);

  if (!isDesktop)
    return (
      <div class="bc-empty" data-testid="briefcase">
        <Icon name="file" size={28} />
        <p>
          Briefcase works with folders on this computer, so it needs the Benchtop desktop app. Keep copies of files in a briefcase folder (on a pen drive, say), work on them anywhere, then update them
          and their originals both ways, as Windows Briefcase did.
        </p>
      </div>
    );

  const actionOf = (r: Row): Action => choice.get(keyOf(r)) ?? r.action;

  const check = async (current: Open = open as Open) => {
    if (!current) return;
    setBusy('Checking the copies and their originals…');
    try {
      const list = current.b.items;
      const found = await scanBriefcase(
        current.token,
        current.b.id,
        list.map((i) => ({ name: i.name, original: i.original, kind: i.kind })),
      );
      const map = new Map(list.map((item, k) => [item.id, found[k] as Scan]));
      const need = hashesNeeded(current.b, map);
      const hashes = new Map<string, string | null>();
      if (need.length) {
        setBusy(`Comparing the contents of ${need.length} files…`);
        const got = await hashFiles(
          current.token,
          current.b.id,
          need.map((n) => ({ side: n.side, name: n.item.name, original: n.item.original, rel: n.rel })),
        );
        need.forEach((n, k) => {
          hashes.set(hashKey(n.side, n.item.id, n.rel), got[k] ?? null);
        });
      }
      setScans(map);
      setRows(plan(current.b, map, hashes));
      setChoice(new Map());
    } finally {
      setBusy('');
    }
  };

  const save = async (current: Open, b: Briefcase) => {
    await saveList(current.token, writeBriefcase(b));
    const next = { ...current, b };
    setOpen(next);
    return next;
  };

  const openFolder = (make: boolean) =>
    attempt(async () => {
      const chosen = await pickFolder();
      if (!chosen) return;
      const text = await loadList(chosen.token);
      let b: Briefcase;
      if (text) b = readBriefcase(text);
      else {
        if (!make && !window.confirm(`${shownPath(chosen.path)} is not a briefcase yet. Make it one?`)) return;
        b = newBriefcase(folderName(chosen.path));
        await saveList(chosen.token, writeBriefcase(b));
      }
      const next = { token: chosen.token, path: chosen.path, b };
      setOpen(next);
      setSelected(new Set());
      setExpanded(new Set());
      await check(next);
    });

  const add = (folder: boolean) =>
    attempt(async () => {
      if (!open) return;
      setBusy('Copying into the briefcase…');
      try {
        const report = await addToBriefcase(open.token, open.b.id, folder);
        if (!report.added.length && !report.failed.length) return;
        const now = Date.now();
        const items: Item[] = report.added.map((a) => ({ id: newId(), kind: a.kind, name: a.name, original: a.original, host, added: now, synced: now, files: a.files }));
        const next = await save(open, { ...open.b, items: [...open.b.items, ...items] });
        if (report.failed.length) notify(`Not copied: ${report.failed.map(([what, why]) => `${shownPath(what)} (${why})`).join('; ')}`, 'error');
        else notify(`Added ${items.map((i) => i.name).join(', ')}.`);
        await check(next);
      } finally {
        setBusy('');
      }
    });

  const update = (only?: ReadonlySet<string>) =>
    attempt(async () => {
      if (!open) return;
      const acting = rows.filter((r) => !only || only.has(r.item)).map((r) => ({ ...r, action: actionOf(r) }));
      const ops: (Op & { item: string })[] = [];
      for (const r of acting) {
        const item = open.b.items.find((i) => i.id === r.item);
        if (!item) continue;
        for (const [kind, rel] of stepsFor(r, scans.get(item.id))) ops.push({ kind, name: item.name, original: item.original, rel, item: item.id });
      }
      const listOnly = acting.some((r) => r.action === 'record' || r.action === 'forget' || r.action === 'unlink');
      if (!ops.length && !listOnly) {
        notify('Everything chosen is up to date.');
        return;
      }
      const trash = ops.filter((o) => o.kind.startsWith('trash')).length;
      if (trash && !window.confirm(`${trash} ${trash === 1 ? 'file goes' : 'files go'} to the trash (you can restore ${trash === 1 ? 'it' : 'them'} from there). Update?`)) return;
      setBusy(`Updating ${ops.length} files…`);
      try {
        const results: Done[] = ops.length ? await applySteps(open.token, open.b.id, ops) : [];
        const done = new Map<string, { kind: string; rel: string; result: Done }[]>();
        ops.forEach((o, k) => {
          const result = results[k];
          if (result) done.set(o.item, [...(done.get(o.item) ?? []), { kind: o.kind, rel: o.rel, result }]);
        });
        const next = await save(open, afterUpdate(open.b, acting, done, host));
        const failed = results.map((r, k) => (r.ok ? null : `${ops[k]?.name}${ops[k]?.rel ? `/${ops[k]?.rel}` : ''}: ${r.error}`)).filter(Boolean);
        const copied = ops.filter((o, k) => results[k]?.ok && o.kind.startsWith('to')).length;
        const trashed = ops.filter((o, k) => results[k]?.ok && o.kind.startsWith('trash')).length;
        if (failed.length) notify(`${failed.length} could not be updated: ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}`, 'error');
        else notify(`Updated: ${copied} copied${trashed ? `, ${trashed} moved to the trash` : ''}.`);
        await check(next);
      } finally {
        setBusy('');
      }
    });

  const findOriginal = (item: Item) =>
    attempt(async () => {
      if (!open) return;
      const chosen = await allowOriginal(open.b.id, item.kind === 'folder');
      if (!chosen) return;
      const sep = chosen.includes('\\') ? '\\' : '/';
      const covers = item.original === chosen || item.original.startsWith(chosen.endsWith(sep) ? chosen : chosen + sep);
      if (covers) {
        notify(`Benchtop may now update the original in ${shownPath(chosen)}.`);
        await check();
        return;
      }
      const next = await save(open, { ...open.b, items: open.b.items.map((i) => (i.id === item.id ? { ...i, original: chosen, host } : i)) });
      notify(`${item.name} now goes with ${shownPath(chosen)}.`);
      await check(next);
    });

  const split = (item: Item) =>
    attempt(async () => {
      if (!open || !window.confirm(`Split ${item.name} from its original? The copy stays in the briefcase as an ordinary ${item.kind}, and the two are no longer kept in step.`)) return;
      const next = await save(open, { ...open.b, items: open.b.items.filter((i) => i.id !== item.id) });
      await check(next);
    });

  const removeItem = (item: Item) =>
    attempt(async () => {
      if (!open || !window.confirm(`Move the copy of ${item.name} to the trash and take it out of the briefcase? The original is not touched.`)) return;
      const [result] = await applySteps(open.token, open.b.id, [{ kind: 'trashCopyItem', name: item.name, original: item.original, rel: '' }]);
      if (result && !result.ok && !/no longer there/.test(result.error ?? '')) throw new Error(result.error ?? 'The copy could not be moved to the trash.');
      const next = await save(open, { ...open.b, items: open.b.items.filter((i) => i.id !== item.id) });
      await check(next);
    });

  const reveal = (item: Item, side: 'copy' | 'original', rel = '') =>
    attempt(async () => {
      if (open) await revealInBriefcase(open.token, open.b.id, { side, name: item.name, original: item.original, rel });
    });

  const totals = tally(rows, actionOf);
  const elsewhere = open ? [...new Set(open.b.items.filter((i) => byItem.get(i.id)?.some((r) => r.status === 'unavailable') && i.host && i.host !== host).map((i) => i.host))] : [];

  const actionSelect = (r: Row) => {
    if (!r.choices.length) return <span class="tone-muted">{ACTION_TEXT[actionOf(r)]}</span>;
    return (
      <select
        class="input bc-action"
        aria-label={`What to do with ${r.rel || 'this item'}`}
        value={actionOf(r)}
        onChange={(e) => setChoice(new Map(choice).set(keyOf(r), e.currentTarget.value as Action))}
        data-testid="bc-action"
      >
        {r.choices.map((a) => (
          <option key={a} value={a}>
            {ACTION_TEXT[a]}
          </option>
        ))}
      </select>
    );
  };

  const statusOf = (item: Item): { text: string; tone: string } => {
    const list = byItem.get(item.id) ?? [];
    const whole = list.find((r) => r.rel === '' && (item.kind === 'file' || r.status !== 'same'));
    if (whole && (item.kind === 'file' || ['unavailable', 'not-allowed', 'copy-missing', 'original-missing', 'both-deleted'].includes(whole.status)))
      return { text: STATUS_TEXT[whole.status], tone: whole.status === 'same' ? 'ok' : actionOf(whole) === 'skip' && whole.choices.length ? 'warn' : 'info' };
    const t = tally(list, actionOf);
    if (!t.todo && !t.choose) return { text: 'Up to date', tone: 'ok' };
    return { text: [t.todo ? `${t.todo} to update` : '', t.choose ? `${t.choose} for you to choose` : ''].filter(Boolean).join(', '), tone: t.choose ? 'warn' : 'info' };
  };

  return (
    <div class="bc-tool" data-testid="briefcase">
      <div class="bc-bar">
        <div class="bc-title">
          <strong>{open ? open.b.name : 'No briefcase open'}</strong>
          {open && <span class="tone-muted">{shownPath(open.path)}</span>}
        </div>
        <button type="button" class="button" onClick={() => openFolder(true)} disabled={!!busy} data-testid="bc-new">
          <Icon name="plus" size={14} /> New briefcase…
        </button>
        <button type="button" class="button" onClick={() => openFolder(false)} disabled={!!busy} data-testid="bc-open">
          <Icon name="open" size={14} /> Open briefcase…
        </button>
      </div>

      {!open ? (
        <div class="bc-empty">
          <Icon name="file" size={28} />
          <p>
            A briefcase is a folder, on a pen drive or anywhere, that holds copies of files and folders linked to their originals. Work on the copies on another computer, then come back and update:
            whichever side changed is copied across, and a file changed on both sides waits for you to choose.
          </p>
          <p class="tone-muted">Choose an empty folder for a new briefcase, or a folder that is one already.</p>
        </div>
      ) : (
        <>
          <div class="bc-bar">
            <button type="button" class="button" onClick={() => add(false)} disabled={!!busy} data-testid="bc-add-files">
              Add files…
            </button>
            <button type="button" class="button" onClick={() => add(true)} disabled={!!busy} data-testid="bc-add-folder">
              Add a folder…
            </button>
            <button type="button" class="button" onClick={() => attempt(() => check())} disabled={!!busy} data-testid="bc-check">
              <Icon name="refresh" size={14} /> Check again
            </button>
            <span class="bc-gap" />
            <button type="button" class="button" onClick={() => update(selected)} disabled={!!busy || !selected.size} data-testid="bc-update-selected">
              Update selected
            </button>
            <button type="button" class="button button-primary" onClick={() => update()} disabled={!!busy || !open.b.items.length} data-testid="bc-update-all">
              Update all
            </button>
          </div>
          <p class="bc-summary" role="status" data-testid="bc-summary">
            {busy ||
              (open.b.items.length
                ? `${open.b.items.length} ${open.b.items.length === 1 ? 'item' : 'items'} · ${totals.todo ? `${totals.todo} ${totals.todo === 1 ? 'file' : 'files'} to update` : 'nothing to update'}${totals.choose ? ` · ${totals.choose} for you to choose` : ''}`
                : 'Empty. Add the files and folders you want to take with you.')}
          </p>
          {elsewhere.length > 0 && (
            <p class="bc-note">
              Some originals are on {elsewhere.join(', ')}. Work on the copies here; update them when the briefcase is back on {elsewhere.length === 1 ? 'that computer' : 'those computers'}.
            </p>
          )}
          {open.b.items.length > 0 && (
            <table class="bc-table" data-testid="bc-items">
              <thead>
                <tr>
                  <th scope="col">
                    <input
                      type="checkbox"
                      aria-label="Select every item"
                      checked={selected.size === open.b.items.length}
                      onChange={(e) => setSelected(e.currentTarget.checked ? new Set(open.b.items.map((i) => i.id)) : new Set())}
                    />
                  </th>
                  <th scope="col">Name</th>
                  <th scope="col">Original in</th>
                  <th scope="col">Status</th>
                  <th scope="col">Update</th>
                  <th scope="col">
                    <span class="visually-hidden">More</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {open.b.items.map((item) => {
                  const list = byItem.get(item.id) ?? [];
                  const s = statusOf(item);
                  const fileRows = item.kind === 'folder' ? list.filter((r) => r.rel !== '' && (r.status !== 'same' || actionOf(r) !== 'none')) : [];
                  const whole = list.find((r) => r.rel === '');
                  const isOpen = expanded.has(item.id);
                  return [
                    <tr key={item.id} class="bc-item">
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Select ${item.name}`}
                          checked={selected.has(item.id)}
                          onChange={(e) => {
                            const next = new Set(selected);
                            if (e.currentTarget.checked) next.add(item.id);
                            else next.delete(item.id);
                            setSelected(next);
                          }}
                        />
                      </td>
                      <td>
                        {item.kind === 'folder' && fileRows.length > 0 ? (
                          <button
                            type="button"
                            class="bc-expand"
                            aria-expanded={isOpen}
                            onClick={() => {
                              const next = new Set(expanded);
                              if (isOpen) next.delete(item.id);
                              else next.add(item.id);
                              setExpanded(next);
                            }}
                          >
                            <Icon name={isOpen ? 'down' : 'right'} size={12} /> {item.name}
                          </button>
                        ) : (
                          <span class="bc-name">
                            {item.name}
                            {item.kind === 'folder' && <span class="tone-muted"> (folder)</span>}
                          </span>
                        )}
                        <span class="bc-sub tone-muted">
                          {Object.keys(item.files).length} {Object.keys(item.files).length === 1 ? 'file' : 'files'} · {formatBytes(Object.values(item.files).reduce((a, f) => a + f.size, 0))} ·
                          updated {when(item.synced)}
                        </span>
                      </td>
                      <td class="bc-path" title={shownPath(item.original)}>
                        {folderOf(item.original)}
                        {item.host && item.host !== host && <span class="tone-muted"> on {item.host}</span>}
                      </td>
                      <td>
                        <span class={`bc-status is-${s.tone}`}>{s.text}</span>
                      </td>
                      <td>
                        {whole && (item.kind === 'file' || whole.status !== 'same') ? (
                          actionSelect(whole)
                        ) : item.kind === 'folder' && fileRows.length ? (
                          <span class="tone-muted">See the files</span>
                        ) : null}
                      </td>
                      <td class="bc-more">
                        <button type="button" class="icon-button" title="Show the copy" aria-label={`Show the copy of ${item.name}`} onClick={() => reveal(item, 'copy')}>
                          <Icon name="eye" size={13} />
                        </button>
                        <button
                          type="button"
                          class="icon-button"
                          title="Show the original"
                          aria-label={`Show the original of ${item.name}`}
                          disabled={whole?.status === 'unavailable' || whole?.status === 'not-allowed'}
                          onClick={() => reveal(item, 'original')}
                        >
                          <Icon name="open" size={13} />
                        </button>
                        <button type="button" class="icon-button" title="Find the original…" aria-label={`Find the original of ${item.name}`} onClick={() => findOriginal(item)} data-testid="bc-find">
                          <Icon name="search" size={13} />
                        </button>
                        <button type="button" class="icon-button" title="Split from the original" aria-label={`Split ${item.name} from its original`} onClick={() => split(item)}>
                          <Icon name="swap" size={13} />
                        </button>
                        <button type="button" class="icon-button" title="Remove from the briefcase" aria-label={`Remove ${item.name} from the briefcase`} onClick={() => removeItem(item)}>
                          <Icon name="trash" size={13} />
                        </button>
                      </td>
                    </tr>,
                    ...(isOpen
                      ? fileRows.map((r) => (
                          <tr key={keyOf(r)} class="bc-file">
                            <td />
                            <td colSpan={2}>
                              <button type="button" class="link-button" onClick={() => reveal(item, r.copy ? 'copy' : 'original', r.rel)}>
                                {r.rel}
                              </button>
                              <span class="bc-sub tone-muted">
                                {r.copy ? `copy ${formatBytes(r.copy.size)}, ${when(r.copy.modified)}` : 'no copy'} ·{' '}
                                {r.original ? `original ${formatBytes(r.original.size)}, ${when(r.original.modified)}` : 'no original'}
                              </span>
                            </td>
                            <td>
                              <span class={`bc-status is-${actionOf(r) === 'skip' && r.choices.length ? 'warn' : 'info'}`}>{STATUS_TEXT[r.status]}</span>
                            </td>
                            <td colSpan={2}>{actionSelect(r)}</td>
                          </tr>
                        ))
                      : []),
                  ];
                })}
              </tbody>
            </table>
          )}
          {open.b.items.some((i) => byItem.get(i.id)?.some((r) => r.status === 'not-allowed')) && (
            <p class="bc-note">
              “Needs your permission”: this computer has not been told it may update those originals. Use <Icon name="search" size={12} /> Find the original… and choose the original (or the folder it
              is in).
            </p>
          )}
        </>
      )}
    </div>
  );
}

export default defineWorkspaceTool(BriefcaseTool);
