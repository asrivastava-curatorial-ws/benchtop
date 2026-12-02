/**
 * Money Tracker: what came in and went out by category, month by month, against monthly budgets,
 * with CSV in (bank statements too) and out.  Everything stays on this computer.
 */
import { useMemo, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import {
  budgetLines,
  type Category,
  categoryName,
  exportCsv,
  importCsv,
  type Kind,
  type Ledger,
  monthName,
  monthOf,
  monthTotals,
  newId,
  newLedger,
  shiftMonth,
  type Txn,
  trend,
} from '../../lib/ledger';
import { CURRENCIES, formatMoney, isIsoDate, parseMoney, plainMoney, today } from '../../lib/money';
import { pickFile, readTextFile, saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool } from '../types';
import { Segmented, Sure } from './_shared';

function validLedger(stored: unknown): Ledger | null {
  if (!stored || typeof stored !== 'object') return null;
  const l = stored as Partial<Ledger>;
  if (!Array.isArray(l.txns) || !Array.isArray(l.categories)) return null;
  return {
    currency: typeof l.currency === 'string' ? l.currency : 'INR',
    categories: l.categories.filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string'),
    txns: l.txns.filter((t) => t && typeof t.id === 'string' && isIsoDate(t.date) && typeof t.amount === 'number'),
  };
}

interface Draft {
  readonly id: string | null;
  readonly kind: Kind;
  readonly amount: string;
  readonly category: string;
  readonly note: string;
  readonly date: string;
}

const blank = (kind: Kind = 'expense', date = today()): Draft => ({ id: null, kind, amount: '', category: kind === 'income' ? 'salary' : 'groceries', note: '', date });

function TrendChart({ data, currency }: { data: readonly { month: string; income: number; spent: number }[]; currency: string }) {
  if (!data.some((d) => d.income || d.spent)) return null;
  const w = 520;
  const h = 190;
  const pad = { l: 8, r: 8, t: 10, b: 24 };
  const top = Math.max(...data.flatMap((d) => [d.income, d.spent]), 1);
  const slot = (w - pad.l - pad.r) / data.length;
  const bar = Math.min(22, slot / 3);
  const y = (v: number) => pad.t + (1 - v / top) * (h - pad.t - pad.b);
  return (
    <figure class="mon-chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Income and spending for the last six months">
        <line x1={pad.l} x2={w - pad.r} y1={y(0)} y2={y(0)} class="mon-axis-line" />
        {data.map((d, i) => {
          const cx = pad.l + slot * i + slot / 2;
          return (
            <g key={d.month}>
              <rect x={cx - bar - 1} y={y(d.income)} width={bar} height={Math.max(0, y(0) - y(d.income))} rx={3} class="mon-bar-income">
                <title>{`${monthName(d.month)}: income ${formatMoney(d.income, currency)}`}</title>
              </rect>
              <rect x={cx + 1} y={y(d.spent)} width={bar} height={Math.max(0, y(0) - y(d.spent))} rx={3} class="mon-bar-spent">
                <title>{`${monthName(d.month)}: spent ${formatMoney(d.spent, currency)}`}</title>
              </rect>
              <text x={cx} y={h - 6} text-anchor="middle" class="mon-axis">
                {monthName(d.month, 'short').replace(/ \d{4}$/, '')}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption class="mon-legend">
        <span>
          <i class="mon-key mon-key-income" aria-hidden="true" /> Income
        </span>
        <span>
          <i class="mon-key mon-key-spent" aria-hidden="true" /> Spending
        </span>
      </figcaption>
    </figure>
  );
}

function MoneyTracker() {
  const [ledger, setLedger, ready] = useDocument<Ledger>('money-tracker', newLedger, validLedger);
  const [month, setMonth] = useState(() => monthOf(today()));
  const [draft, setDraft] = useState<Draft>(() => blank());
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [problem, setProblem] = useState('');
  const code = ledger.currency;
  const money = (n: number) => formatMoney(n, code);
  const totals = useMemo(() => monthTotals(ledger, month), [ledger, month]);
  const lines = useMemo(() => budgetLines(ledger, month), [ledger, month]);
  const kinds = (kind: Kind) => ledger.categories.filter((c) => c.kind === kind);
  const budgetTotal = ledger.categories.reduce((a, c) => a + (c.kind === 'expense' ? c.budget : 0), 0);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return ledger.txns
      .filter((t) => (needle ? true : monthOf(t.date) === month))
      .filter((t) => !filter || t.category === filter)
      .filter((t) => !needle || t.note.toLowerCase().includes(needle) || categoryName(ledger, t.category).toLowerCase().includes(needle) || plainMoney(t.amount, code).includes(needle))
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  }, [ledger, month, search, filter]);

  const save = () => {
    const amount = parseMoney(draft.amount, code);
    if (amount === null || amount <= 0) {
      setProblem('Enter an amount above zero.');
      return;
    }
    if (!isIsoDate(draft.date)) {
      setProblem('Choose a date.');
      return;
    }
    const txn: Txn = { id: draft.id ?? newId(), date: draft.date, kind: draft.kind, amount, category: draft.category, note: draft.note.trim() };
    setLedger((l) => ({ ...l, txns: draft.id ? l.txns.map((t) => (t.id === draft.id ? txn : t)) : [...l.txns, txn] }));
    setProblem('');
    setDraft(blank(draft.kind, draft.date));
    if (monthOf(txn.date) !== month) setMonth(monthOf(txn.date));
  };

  const setKind = (kind: Kind) => setDraft((d) => ({ ...d, kind, category: kinds(kind).some((c) => c.id === d.category) ? d.category : (kinds(kind)[0]?.id ?? 'other') }));

  const updateCategory = (id: string, patch: Partial<Category>) => setLedger((l) => ({ ...l, categories: l.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));

  const importFile = () =>
    attempt(async () => {
      const file = await pickFile('.csv,text/csv,.txt');
      if (!file) return;
      const result = importCsv(await readTextFile(file), ledger);
      setLedger((l) => ({ ...l, categories: result.categories, txns: [...l.txns, ...result.txns] }));
      const latest = result.txns
        .map((t) => t.date)
        .sort()
        .at(-1);
      if (latest) setMonth(monthOf(latest));
      notify(
        `Imported ${result.txns.length} transaction${result.txns.length === 1 ? '' : 's'}${result.duplicates ? `, ${result.duplicates} already here` : ''}${result.skipped ? `, ${result.skipped} rows without a date or amount skipped` : ''}. ${result.how}`,
      );
    });

  const used = budgetTotal > 0 ? Math.min(100, (totals.spent / budgetTotal) * 100) : 0;
  const maxLine = Math.max(1, ...lines.map((l) => Math.max(l.spent, l.budget)));

  return (
    <div class="tool mon-tool" data-testid="tool" data-state={ready ? 'done' : 'idle'}>
      <div class="mon-bar">
        <div class="mon-month" role="group" aria-label="Month">
          <button type="button" class="icon-button" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>
            ‹
          </button>
          <h2 data-testid="mon-month">{monthName(month)}</h2>
          <button type="button" class="icon-button" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}>
            ›
          </button>
          {month !== monthOf(today()) && (
            <button type="button" class="button button-small" onClick={() => setMonth(monthOf(today()))}>
              This month
            </button>
          )}
        </div>
        <div class="button-row">
          <label class="mon-inline">
            <span>Currency</span>
            <select class="select select-small" value={code} onChange={(e) => setLedger((l) => ({ ...l, currency: e.currentTarget.value }))}>
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} – {c.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" class="button button-small" onClick={importFile}>
            Import CSV…
          </button>
          <button
            type="button"
            class="button button-small"
            disabled={ledger.txns.length === 0}
            onClick={() => attempt(async () => void (await saveFile(`money-${month}.csv`, exportCsv(ledger), 'text/csv')))}
          >
            Export CSV
          </button>
        </div>
      </div>

      <dl class="mon-figures" data-testid="mon-figures">
        <div>
          <dt>Came in</dt>
          <dd class="mon-in">{money(totals.income)}</dd>
        </div>
        <div>
          <dt>Spent</dt>
          <dd>{money(totals.spent)}</dd>
        </div>
        <div>
          <dt>{totals.income - totals.spent < 0 ? 'Short by' : 'Left over'}</dt>
          <dd class={totals.income - totals.spent < 0 ? 'mon-over' : ''}>{money(Math.abs(totals.income - totals.spent))}</dd>
        </div>
        {budgetTotal > 0 && (
          <div>
            <dt>Budget used</dt>
            <dd class={totals.spent > budgetTotal ? 'mon-over' : ''}>
              {money(totals.spent)} of {money(budgetTotal)}
            </dd>
            <span class="mon-meter" aria-hidden="true">
              <span style={{ width: `${used}%` }} class={totals.spent > budgetTotal ? 'is-over' : ''} />
            </span>
          </div>
        )}
      </dl>

      <form
        class="mon-form"
        aria-label={draft.id ? 'Edit the transaction' : 'Add a transaction'}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <Segmented
          label="Kind"
          value={draft.kind}
          onChange={setKind}
          choices={[
            { value: 'expense', label: 'Spent' },
            { value: 'income', label: 'Received' },
          ]}
        />
        <label>
          <span class="control-label">Amount</span>
          <input class="input mon-amount" inputMode="decimal" value={draft.amount} placeholder="0" onInput={(e) => setDraft({ ...draft, amount: e.currentTarget.value })} data-testid="mon-amount" />
        </label>
        <label>
          <span class="control-label">Category</span>
          <select class="select" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.currentTarget.value })} data-testid="mon-category">
            {kinds(draft.kind).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label class="mon-note">
          <span class="control-label">Note</span>
          <input class="input" value={draft.note} placeholder="What was it?" onInput={(e) => setDraft({ ...draft, note: e.currentTarget.value })} data-testid="mon-note" />
        </label>
        <label>
          <span class="control-label">Date</span>
          <input class="input" type="date" value={draft.date} onInput={(e) => setDraft({ ...draft, date: e.currentTarget.value })} />
        </label>
        <div class="mon-form-actions">
          <button type="submit" class="button button-primary" data-testid="mon-add">
            {draft.id ? 'Save changes' : 'Add'}
          </button>
          {draft.id && (
            <button type="button" class="button" onClick={() => setDraft(blank(draft.kind))}>
              Cancel
            </button>
          )}
        </div>
        {problem && (
          <p class="tone-bad mon-problem" role="alert">
            {problem}
          </p>
        )}
      </form>

      <div class="mon-columns">
        <section class="mon-list" aria-labelledby="mon-list-title">
          <div class="mon-list-head">
            <h2 id="mon-list-title" class="mon-h">
              {search.trim() ? 'Found in every month' : 'This month'}
            </h2>
            <input class="input input-small" type="search" placeholder="Search notes" aria-label="Search the transactions" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
            <select class="select select-small" aria-label="Show one category" value={filter} onChange={(e) => setFilter(e.currentTarget.value)}>
              <option value="">Every category</option>
              {ledger.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          {shown.length === 0 ? (
            <p class="tone-muted">{ledger.txns.length === 0 ? 'Nothing yet. Add what you spend or receive above, or import a CSV file from your bank.' : 'Nothing here.'}</p>
          ) : (
            <table class="data-table mon-table" data-testid="mon-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Category</th>
                  <th scope="col">Note</th>
                  <th scope="col" class="num">
                    Amount
                  </th>
                  <th scope="col">
                    <span class="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, 400).map((t) => (
                  <tr key={t.id} class={draft.id === t.id ? 'is-editing' : ''}>
                    <td>{new Date(`${t.date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(search.trim() ? { year: 'numeric' } : {}) })}</td>
                    <td>{categoryName(ledger, t.category)}</td>
                    <td>{t.note}</td>
                    <td class={`num${t.kind === 'income' ? ' mon-in' : ''}`}>{`${t.kind === 'income' ? '+' : '−'}${money(t.amount)}`}</td>
                    <td class="mon-actions">
                      <button
                        type="button"
                        class="button button-small button-quiet"
                        onClick={() => setDraft({ id: t.id, kind: t.kind, amount: plainMoney(t.amount, code), category: t.category, note: t.note, date: t.date })}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        class="button button-small button-quiet"
                        aria-label={`Delete ${t.note || categoryName(ledger, t.category)}`}
                        onClick={() => setLedger((l) => ({ ...l, txns: l.txns.filter((x) => x.id !== t.id) }))}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section class="mon-side" aria-labelledby="mon-cat-title">
          <h2 id="mon-cat-title" class="mon-h">
            Spending by category
          </h2>
          {lines.length === 0 ? (
            <p class="tone-muted">No spending this month.</p>
          ) : (
            <ul class="mon-cats" data-testid="mon-cats">
              {lines.map((line) => (
                <li key={line.id}>
                  <div class="mon-cat-head">
                    <span>{line.name}</span>
                    <span class={line.budget && line.left < 0 ? 'mon-over' : ''}>
                      {money(line.spent)}
                      {line.budget > 0 && <span class="tone-muted"> of {money(line.budget)}</span>}
                    </span>
                  </div>
                  <span class="mon-track" aria-hidden="true">
                    <span class={`mon-barfill${line.budget && line.left < 0 ? ' is-over' : ''}`} style={{ width: `${(line.spent / maxLine) * 100}%` }} />
                    {line.budget > 0 && <span class="mon-budget" style={{ left: `${(line.budget / maxLine) * 100}%` }} />}
                  </span>
                  {line.budget > 0 && <span class={`mon-left${line.left < 0 ? ' mon-over' : ''}`}>{line.left < 0 ? `${money(-line.left)} over` : `${money(line.left)} left`}</span>}
                </li>
              ))}
            </ul>
          )}
          <h2 class="mon-h">Last six months</h2>
          <TrendChart data={trend(ledger, month)} currency={code} />
        </section>
      </div>

      <details class="mon-settings">
        <summary>Categories and monthly budgets</summary>
        <table class="data-table mon-budget-table">
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col">Kind</th>
              <th scope="col">Monthly budget</th>
              <th scope="col">
                <span class="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {ledger.categories.map((c) => (
              <tr key={c.id}>
                <td>
                  <input class="input input-small" aria-label="Category name" value={c.name} onChange={(e) => updateCategory(c.id, { name: e.currentTarget.value.trim() || c.name })} />
                </td>
                <td>{c.kind === 'income' ? 'Income' : 'Spending'}</td>
                <td>
                  {c.kind === 'expense' && (
                    <input
                      class="input input-small mon-amount"
                      inputMode="decimal"
                      aria-label={`Monthly budget for ${c.name}`}
                      value={c.budget ? plainMoney(c.budget, code) : ''}
                      placeholder="None"
                      onChange={(e) => updateCategory(c.id, { budget: Math.max(0, parseMoney(e.currentTarget.value, code) ?? 0) })}
                    />
                  )}
                </td>
                <td>
                  <button
                    type="button"
                    class="button button-small button-quiet"
                    disabled={ledger.txns.some((t) => t.category === c.id)}
                    title={ledger.txns.some((t) => t.category === c.id) ? 'Used by transactions' : undefined}
                    onClick={() => setLedger((l) => ({ ...l, categories: l.categories.filter((x) => x.id !== c.id) }))}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div class="button-row">
          <button
            type="button"
            class="button button-small"
            onClick={() => setLedger((l) => ({ ...l, categories: [...l.categories, { id: newId(), name: 'New category', kind: 'expense', budget: 0 }] }))}
          >
            Add a spending category
          </button>
          <button type="button" class="button button-small" onClick={() => setLedger((l) => ({ ...l, categories: [...l.categories, { id: newId(), name: 'New income', kind: 'income', budget: 0 }] }))}>
            Add an income category
          </button>
          <Sure sure="Delete every transaction and category?" onConfirm={() => setLedger(newLedger())} disabled={ledger.txns.length === 0}>
            Start afresh
          </Sure>
        </div>
      </details>
    </div>
  );
}

export default defineCustomTool(MoneyTracker);
