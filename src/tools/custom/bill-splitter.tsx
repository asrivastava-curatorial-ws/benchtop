/**
 * Bill Splitter: groups (a trip, a shared flat) where anyone can pay, with running balances and the
 * fewest payments that settle them; and one bill shared item by item with tax, service and tip.
 * Summaries are ready to paste into a chat; everything stays on this computer.
 */
import { useMemo, useState } from 'preact/hooks';
import { useDocument } from '../../lib/kv-store';
import { newId } from '../../lib/ledger';
import { CURRENCIES, decimalsOf, formatMoney, parseMoney, plainMoney, today } from '../../lib/money';
import { type Bill, type BillItem, balances, billSummary, type Expense, groupSummary, type Payment, type Person, type SplitMode, settleUp, sharesOf, splitBill } from '../../lib/split';
import { copyText, pickFile, readTextFile, saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineCustomTool } from '../types';
import { People } from './_people';
import { Segmented, Sure } from './_shared';

interface Group {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
  readonly people: readonly Person[];
  readonly expenses: readonly Expense[];
  readonly payments: readonly Payment[];
}

interface BillDoc {
  readonly title: string;
  readonly currency: string;
  readonly people: readonly Person[];
  readonly bill: Bill;
}

interface Doc {
  readonly view: 'group' | 'bill';
  readonly current: string;
  readonly groups: readonly Group[];
  readonly bill: BillDoc;
}

const newGroup = (name = 'Weekend trip'): Group => ({ id: newId(), name, currency: 'INR', people: [], expenses: [], payments: [] });
const EMPTY_BILL: Bill = { items: [], taxPercent: 5, servicePercent: 0, tipPercent: 0, discountPercent: 0, roundTo: 1 };
const starter = (): Doc => {
  const group = newGroup();
  return { view: 'group', current: group.id, groups: [group], bill: { title: 'Dinner', currency: 'INR', people: [], bill: EMPTY_BILL } };
};

function validDoc(stored: unknown): Doc | null {
  if (!stored || typeof stored !== 'object') return null;
  const d = stored as Partial<Doc>;
  if (!Array.isArray(d.groups) || d.groups.length === 0 || !d.bill) return null;
  return { view: d.view === 'bill' ? 'bill' : 'group', current: typeof d.current === 'string' ? d.current : (d.groups[0] as Group).id, groups: d.groups, bill: d.bill };
}

interface ExpenseDraft {
  readonly id: string | null;
  readonly title: string;
  readonly amount: string;
  readonly paidBy: string;
  readonly date: string;
  readonly mode: SplitMode;
  readonly parts: Readonly<Record<string, string>>;
}

const blankExpense = (people: readonly Person[]): ExpenseDraft => ({
  id: null,
  title: '',
  amount: '',
  paidBy: people[0]?.id ?? '',
  date: today(),
  mode: 'equal',
  parts: Object.fromEntries(people.map((p) => [p.id, '1'])),
});

function GroupView({ group, onChange }: { group: Group; onChange: (group: Group) => void }) {
  const code = group.currency;
  const money = (n: number) => formatMoney(n, code);
  const [draft, setDraft] = useState<ExpenseDraft>(() => blankExpense(group.people));
  const [problem, setProblem] = useState('');
  const people = group.people;
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name ?? 'Someone';
  const list = useMemo(() => balances(people, group.expenses, group.payments), [group]);
  const transfers = useMemo(() => settleUp(list), [list]);
  const total = group.expenses.reduce((a, e) => a + e.amount, 0);

  const partsFor = (d: ExpenseDraft): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const p of people) {
      const raw = d.parts[p.id] ?? '';
      out[p.id] = d.mode === 'exact' ? Math.max(0, parseMoney(raw, code) ?? 0) : d.mode === 'equal' ? (raw === '0' ? 0 : 1) : Math.max(0, Number(raw) || 0);
    }
    return out;
  };

  const amountNow = parseMoney(draft.amount, code) ?? 0;
  const preview = amountNow > 0 && people.length ? sharesOf({ id: 'x', title: '', amount: amountNow, paidBy: draft.paidBy, date: draft.date, mode: draft.mode, parts: partsFor(draft) }, people) : null;

  const saveExpense = () => {
    const amount = parseMoney(draft.amount, code);
    if (!people.length) return setProblem('Add the people first.');
    if (!draft.title.trim()) return setProblem('Say what it was for.');
    if (amount === null || amount <= 0) return setProblem('Enter an amount above zero.');
    if (!people.some((p) => p.id === draft.paidBy)) return setProblem('Choose who paid.');
    const expense: Expense = { id: draft.id ?? newId(), title: draft.title.trim(), amount, paidBy: draft.paidBy, date: draft.date, mode: draft.mode, parts: partsFor(draft) };
    const check = sharesOf(expense, people);
    if (check.problem) return setProblem(`${check.problem}.`);
    onChange({ ...group, expenses: draft.id ? group.expenses.map((e) => (e.id === draft.id ? expense : e)) : [...group.expenses, expense] });
    setDraft(blankExpense(people));
    setProblem('');
  };

  const setMode = (mode: SplitMode) => {
    const amount = parseMoney(draft.amount, code) ?? 0;
    const each = people.length ? Math.floor(amount / people.length) : 0;
    const parts = Object.fromEntries(
      people.map((p, i) => [
        p.id,
        mode === 'equal' || mode === 'shares'
          ? '1'
          : mode === 'percent'
            ? i === 0
              ? String(100 - Math.floor(100 / people.length) * (people.length - 1))
              : String(Math.floor(100 / people.length))
            : plainMoney(i === 0 ? amount - each * (people.length - 1) : each, code),
      ]),
    );
    setDraft({ ...draft, mode, parts });
  };

  const assigned = (() => {
    if (!preview) return null;
    if (draft.mode === 'exact') {
      const sum = people.reduce((a, p) => a + Math.max(0, parseMoney(draft.parts[p.id] ?? '', code) ?? 0), 0);
      return sum === amountNow ? 'The amounts add up.' : sum < amountNow ? `${money(amountNow - sum)} still to assign.` : `${money(sum - amountNow)} too much.`;
    }
    if (draft.mode === 'percent') {
      const sum = people.reduce((a, p) => a + (Number(draft.parts[p.id]) || 0), 0);
      return Math.abs(sum - 100) < 0.001 ? 'The percentages add up to 100.' : `The percentages add up to ${Number(sum.toFixed(2))}.`;
    }
    return null;
  })();

  return (
    <div class="spl-group">
      <section class="spl-card">
        <h2 class="spl-h">People</h2>
        <People
          people={people}
          onChange={(next) => {
            const removed = people.filter((p) => !next.some((n) => n.id === p.id));
            const used = removed.find((p) => group.expenses.some((e) => e.paidBy === p.id || (e.parts[p.id] ?? 0) > 0) || group.payments.some((x) => x.from === p.id || x.to === p.id));
            if (used) {
              notify(`${used.name} is in some expenses or payments: remove those first.`, 'error');
              return;
            }
            onChange({ ...group, people: next });
            setDraft((d) => ({
              ...d,
              paidBy: d.paidBy || next[0]?.id || '',
              parts: { ...Object.fromEntries(next.map((p) => [p.id, d.mode === 'equal' || d.mode === 'shares' ? '1' : ''])), ...d.parts },
            }));
          }}
          testId="spl-person"
        />
      </section>

      <form
        class="spl-card spl-expense-form"
        aria-label={draft.id ? 'Edit the expense' : 'Add an expense'}
        onSubmit={(e) => {
          e.preventDefault();
          saveExpense();
        }}
      >
        <h2 class="spl-h">{draft.id ? 'Edit the expense' : 'Add an expense'}</h2>
        <div class="spl-row">
          <label class="spl-grow">
            <span class="control-label">For</span>
            <input class="input" value={draft.title} placeholder="Dinner, taxi, tickets…" onInput={(e) => setDraft({ ...draft, title: e.currentTarget.value })} data-testid="spl-title" />
          </label>
          <label>
            <span class="control-label">Amount</span>
            <input class="input spl-money" inputMode="decimal" value={draft.amount} onInput={(e) => setDraft({ ...draft, amount: e.currentTarget.value })} data-testid="spl-amount" />
          </label>
          <label>
            <span class="control-label">Paid by</span>
            <select class="select" value={draft.paidBy} onChange={(e) => setDraft({ ...draft, paidBy: e.currentTarget.value })} data-testid="spl-paid-by">
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span class="control-label">Date</span>
            <input class="input" type="date" value={draft.date} onInput={(e) => setDraft({ ...draft, date: e.currentTarget.value })} />
          </label>
        </div>
        <Segmented
          label="Split"
          value={draft.mode}
          onChange={setMode}
          choices={[
            { value: 'equal', label: 'Equally' },
            { value: 'shares', label: 'By shares' },
            { value: 'exact', label: 'Exact amounts' },
            { value: 'percent', label: 'Percentages' },
          ]}
        />
        {people.length > 0 && (
          <ul class="spl-parts">
            {people.map((p) => (
              <li key={p.id}>
                {draft.mode === 'equal' ? (
                  <label class="spl-check">
                    <input
                      type="checkbox"
                      checked={(draft.parts[p.id] ?? '1') === '1'}
                      onChange={(e) => setDraft({ ...draft, parts: { ...draft.parts, [p.id]: e.currentTarget.checked ? '1' : '0' } })}
                    />
                    {p.name}
                  </label>
                ) : (
                  <label class="spl-part">
                    <span>{p.name}</span>
                    <input
                      class="input input-small spl-money"
                      inputMode="decimal"
                      aria-label={`${p.name}: ${draft.mode === 'shares' ? 'shares' : draft.mode === 'percent' ? 'percent' : 'amount'}`}
                      value={draft.parts[p.id] ?? ''}
                      onInput={(e) => setDraft({ ...draft, parts: { ...draft.parts, [p.id]: e.currentTarget.value } })}
                    />
                    {draft.mode === 'percent' && <span>%</span>}
                  </label>
                )}
                {preview && <span class="spl-share">{money(preview.owed[p.id] ?? 0)}</span>}
              </li>
            ))}
          </ul>
        )}
        {assigned && <p class="tone-muted spl-note">{assigned}</p>}
        <div class="button-row">
          <button type="submit" class="button button-primary" data-testid="spl-add" disabled={people.length === 0}>
            {draft.id ? 'Save changes' : 'Add expense'}
          </button>
          {draft.id && (
            <button type="button" class="button" onClick={() => setDraft(blankExpense(people))}>
              Cancel
            </button>
          )}
          {problem && (
            <span class="tone-bad" role="alert">
              {problem}
            </span>
          )}
        </div>
      </form>

      <div class="spl-columns">
        <section class="spl-card">
          <h2 class="spl-h">Expenses {group.expenses.length > 0 && <span class="tone-muted">· {money(total)}</span>}</h2>
          {group.expenses.length === 0 ? (
            <p class="tone-muted">No expenses yet.</p>
          ) : (
            <table class="data-table spl-table" data-testid="spl-expenses">
              <thead>
                <tr>
                  <th scope="col">For</th>
                  <th scope="col">Paid by</th>
                  <th scope="col" class="num">
                    Amount
                  </th>
                  <th scope="col">
                    <span class="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...group.expenses]
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((e) => (
                    <tr key={e.id}>
                      <td>
                        {e.title}
                        <span class="spl-sub">
                          {new Date(`${e.date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} ·{' '}
                          {e.mode === 'equal'
                            ? `split ${Object.values(e.parts).filter((v) => v > 0).length} ways`
                            : e.mode === 'shares'
                              ? 'by shares'
                              : e.mode === 'exact'
                                ? 'exact amounts'
                                : 'percentages'}
                        </span>
                      </td>
                      <td>{nameOf(e.paidBy)}</td>
                      <td class="num">{money(e.amount)}</td>
                      <td class="spl-actions">
                        <button
                          type="button"
                          class="button button-small button-quiet"
                          onClick={() =>
                            setDraft({
                              id: e.id,
                              title: e.title,
                              amount: plainMoney(e.amount, code),
                              paidBy: e.paidBy,
                              date: e.date,
                              mode: e.mode,
                              parts: Object.fromEntries(people.map((p) => [p.id, e.mode === 'exact' ? plainMoney(e.parts[p.id] ?? 0, code) : String(e.parts[p.id] ?? 0)])),
                            })
                          }
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          class="button button-small button-quiet"
                          aria-label={`Delete ${e.title}`}
                          onClick={() => onChange({ ...group, expenses: group.expenses.filter((x) => x.id !== e.id) })}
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

        <section class="spl-card" data-testid="spl-balances">
          <h2 class="spl-h">Balances</h2>
          {people.length === 0 ? (
            <p class="tone-muted">Add the people who share the costs.</p>
          ) : (
            <ul class="spl-balances">
              {list.map((b) => (
                <li key={b.id}>
                  <span>{nameOf(b.id)}</span>
                  <span class={b.net > 0 ? 'spl-gets' : b.net < 0 ? 'spl-owes' : 'tone-muted'}>{b.net > 0 ? `gets back ${money(b.net)}` : b.net < 0 ? `owes ${money(-b.net)}` : 'square'}</span>
                  <span class="spl-sub">
                    paid {money(b.paid)}, share {money(b.owed)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <h2 class="spl-h">To settle up</h2>
          {transfers.length === 0 ? (
            <p class="tone-muted">{group.expenses.length ? 'Everyone is square.' : 'Nothing to settle yet.'}</p>
          ) : (
            <ul class="spl-transfers" data-testid="spl-transfers">
              {transfers.map((t) => (
                <li key={`${t.from}-${t.to}`}>
                  <span>
                    <strong>{nameOf(t.from)}</strong> pays <strong>{nameOf(t.to)}</strong> {money(t.amount)}
                  </span>
                  <button
                    type="button"
                    class="button button-small"
                    onClick={() => {
                      onChange({ ...group, payments: [...group.payments, { id: newId(), from: t.from, to: t.to, amount: t.amount, date: today() }] });
                      notify(`Recorded: ${nameOf(t.from)} paid ${nameOf(t.to)} ${money(t.amount)}.`);
                    }}
                  >
                    Mark as paid
                  </button>
                </li>
              ))}
            </ul>
          )}
          {group.payments.length > 0 && (
            <details class="spl-payments">
              <summary>Payments made ({group.payments.length})</summary>
              <ul>
                {group.payments.map((p) => (
                  <li key={p.id}>
                    {nameOf(p.from)} paid {nameOf(p.to)} {money(p.amount)}
                    <button type="button" class="button button-small button-quiet" onClick={() => onChange({ ...group, payments: group.payments.filter((x) => x.id !== p.id) })}>
                      Undo
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div class="button-row">
            <button
              type="button"
              class="button button-small"
              disabled={group.expenses.length === 0}
              onClick={() =>
                attempt(async () => {
                  await copyText(groupSummary(group.name, people, group.expenses, group.payments, code));
                  notify('Summary copied: paste it into a chat.');
                })
              }
              data-testid="spl-copy"
            >
              Copy summary
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

function BillView({ doc, groups, onChange, onToGroup }: { doc: BillDoc; groups: readonly Group[]; onChange: (doc: BillDoc) => void; onToGroup: (groupId: string, expense: Expense) => void }) {
  const code = doc.currency;
  const money = (n: number) => formatMoney(n, code, true);
  const { bill, people } = doc;
  const totals = useMemo(() => splitBill(bill, people), [bill, people]);
  const [item, setItem] = useState({ name: '', price: '' });
  const [target, setTarget] = useState({ group: '', payer: '' });
  const unit = 10 ** decimalsOf(code);
  const setBill = (patch: Partial<Bill>) => onChange({ ...doc, bill: { ...bill, ...patch } });
  const toggle = (it: BillItem, id: string) => {
    const base = it.people.length ? it.people : people.map((p) => p.id);
    const next = base.includes(id) ? base.filter((x) => x !== id) : [...base, id];
    setBill({ items: bill.items.map((x) => (x.id === it.id ? { ...x, people: next.length === people.length ? [] : next } : x)) });
  };
  const percent = (label: string, key: 'taxPercent' | 'servicePercent' | 'tipPercent' | 'discountPercent') => (
    <label class="spl-pct">
      <span class="control-label">{label}</span>
      <span class="spl-pct-box">
        <input class="input input-small" type="number" min={0} max={100} step={0.5} value={bill[key]} onInput={(e) => setBill({ [key]: Math.max(0, Number(e.currentTarget.value) || 0) })} />%
      </span>
    </label>
  );
  const group = groups.find((g) => g.id === target.group);
  return (
    <div class="spl-bill">
      <section class="spl-card">
        <div class="spl-row">
          <label class="spl-grow">
            <span class="control-label">Bill</span>
            <input class="input" value={doc.title} onInput={(e) => onChange({ ...doc, title: e.currentTarget.value })} />
          </label>
          <label>
            <span class="control-label">Take people from</span>
            <select
              class="select"
              value=""
              onChange={(e) => {
                const g = groups.find((x) => x.id === e.currentTarget.value);
                if (g) onChange({ ...doc, people: g.people, currency: g.currency });
              }}
            >
              <option value="">A group…</option>
              {groups
                .filter((g) => g.people.length)
                .map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <People people={people} onChange={(next) => onChange({ ...doc, people: next })} testId="spl-bill-person" />
      </section>

      <section class="spl-card">
        <h2 class="spl-h">Items</h2>
        {bill.items.length > 0 && (
          <table class="data-table spl-items" data-testid="spl-items">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col" class="num">
                  Price
                </th>
                <th scope="col">Who had it</th>
                <th scope="col">
                  <span class="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {bill.items.map((it) => (
                <tr key={it.id}>
                  <td>{it.name}</td>
                  <td class="num">{money(it.price)}</td>
                  <td>
                    <div class="spl-eaters">
                      {people.map((p) => (
                        <label key={p.id} class="spl-check">
                          <input type="checkbox" checked={it.people.length === 0 || it.people.includes(p.id)} onChange={() => toggle(it, p.id)} />
                          {p.name}
                        </label>
                      ))}
                    </div>
                  </td>
                  <td>
                    <button type="button" class="button button-small button-quiet" aria-label={`Remove ${it.name}`} onClick={() => setBill({ items: bill.items.filter((x) => x.id !== it.id) })}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <form
          class="spl-row"
          onSubmit={(e) => {
            e.preventDefault();
            const price = parseMoney(item.price, code);
            if (!item.name.trim() || price === null || price <= 0) return;
            setBill({ items: [...bill.items, { id: newId(), name: item.name.trim(), price, people: [] }] });
            setItem({ name: '', price: '' });
          }}
        >
          <label class="spl-grow">
            <span class="control-label">Item</span>
            <input class="input" value={item.name} placeholder="Paneer tikka" onInput={(e) => setItem({ ...item, name: e.currentTarget.value })} data-testid="spl-item-name" />
          </label>
          <label>
            <span class="control-label">Price</span>
            <input class="input spl-money" inputMode="decimal" value={item.price} onInput={(e) => setItem({ ...item, price: e.currentTarget.value })} data-testid="spl-item-price" />
          </label>
          <button type="submit" class="button" data-testid="spl-item-add">
            Add item
          </button>
        </form>
        <div class="spl-row">
          {percent('Tax (GST)', 'taxPercent')}
          {percent('Service charge', 'servicePercent')}
          {percent('Tip', 'tipPercent')}
          {percent('Discount', 'discountPercent')}
          <label>
            <span class="control-label">Round each share up to</span>
            <select class="select" value={String(bill.roundTo)} onChange={(e) => setBill({ roundTo: Number(e.currentTarget.value) })}>
              <option value="1">No rounding</option>
              <option value={String(unit)}>{formatMoney(unit, code)}</option>
              <option value={String(unit * 10)}>{formatMoney(unit * 10, code)}</option>
            </select>
          </label>
        </div>
      </section>

      <section class="spl-card" data-testid="spl-bill-result">
        <h2 class="spl-h">Who pays what</h2>
        {people.length === 0 || bill.items.length === 0 ? (
          <p class="tone-muted">Add the people and the items.</p>
        ) : (
          <>
            <table class="data-table spl-table">
              <thead>
                <tr>
                  <th scope="col">Person</th>
                  <th scope="col" class="num">
                    Items
                  </th>
                  <th scope="col" class="num">
                    Tax, service, tip
                  </th>
                  <th scope="col" class="num">
                    Pays
                  </th>
                </tr>
              </thead>
              <tbody>
                {totals.shares.map((s) => (
                  <tr key={s.id}>
                    <td>{people.find((p) => p.id === s.id)?.name}</td>
                    <td class="num">{money(s.items)}</td>
                    <td class="num">{money(s.extras)}</td>
                    <td class="num">
                      <strong>{money(s.total)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Bill</th>
                  <td class="num">{money(totals.subtotal)}</td>
                  <td class="num">{money(totals.total - totals.subtotal)}</td>
                  <td class="num">
                    <strong data-testid="spl-bill-total">{money(totals.total)}</strong>
                  </td>
                </tr>
              </tfoot>
            </table>
            <div class="button-row">
              <button
                type="button"
                class="button button-small"
                onClick={() =>
                  attempt(async () => {
                    await copyText(billSummary(doc.title || 'Bill', people, totals, code));
                    notify('Summary copied: paste it into a chat.');
                  })
                }
              >
                Copy summary
              </button>
              <select class="select select-small" aria-label="Add to a group" value={target.group} onChange={(e) => setTarget({ group: e.currentTarget.value, payer: '' })}>
                <option value="">Add to a group…</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              {group && (
                <select class="select select-small" aria-label="Who paid the bill" value={target.payer} onChange={(e) => setTarget({ ...target, payer: e.currentTarget.value })}>
                  <option value="">Paid by…</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
              {group && target.payer && (
                <button
                  type="button"
                  class="button button-small button-primary"
                  onClick={() => {
                    const missing = people.filter((p) => !group.people.some((g) => g.id === p.id));
                    if (missing.length) {
                      notify(`${missing.map((p) => p.name).join(', ')} ${missing.length === 1 ? 'is' : 'are'} not in ${group.name}: take the people from that group first.`, 'error');
                      return;
                    }
                    onToGroup(group.id, {
                      id: newId(),
                      title: doc.title || 'Bill',
                      amount: totals.total,
                      paidBy: target.payer,
                      date: today(),
                      mode: 'exact',
                      parts: Object.fromEntries(totals.shares.map((s) => [s.id, s.total])),
                    });
                    setTarget({ group: '', payer: '' });
                  }}
                >
                  Add to {group.name}
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function BillSplitter() {
  const [doc, setDoc, ready] = useDocument<Doc>('bill-splitter', starter, validDoc);
  const group = doc.groups.find((g) => g.id === doc.current) ?? (doc.groups[0] as Group);
  const updateGroup = (next: Group) => setDoc((d) => ({ ...d, groups: d.groups.map((g) => (g.id === next.id ? next : g)) }));
  return (
    <div class="tool spl-tool" data-testid="tool" data-state={ready ? 'done' : 'idle'}>
      <div class="spl-bar">
        <Segmented
          label="Mode"
          value={doc.view}
          onChange={(view) => setDoc((d) => ({ ...d, view }))}
          choices={[
            { value: 'group', label: 'Groups' },
            { value: 'bill', label: 'One bill' },
          ]}
        />
        {doc.view === 'group' ? (
          <div class="button-row">
            <select class="select select-small" aria-label="Group" value={group.id} onChange={(e) => setDoc((d) => ({ ...d, current: e.currentTarget.value }))} data-testid="spl-group">
              {doc.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            <input class="input input-small" aria-label="Group name" value={group.name} onChange={(e) => updateGroup({ ...group, name: e.currentTarget.value.trim() || group.name })} />
            <select class="select select-small" aria-label="Currency" value={group.currency} onChange={(e) => updateGroup({ ...group, currency: e.currentTarget.value })}>
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </select>
            <button
              type="button"
              class="button button-small"
              onClick={() => {
                const g = newGroup(`Group ${doc.groups.length + 1}`);
                setDoc((d) => ({ ...d, groups: [...d.groups, g], current: g.id }));
              }}
            >
              New group
            </button>
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                attempt(
                  async () =>
                    void (await saveFile(
                      `${group.name.replace(/[^\w-]+/g, '-') || 'group'}.split.json`,
                      `${JSON.stringify({ app: 'benchtop', type: 'bill-split-group', group }, null, 2)}\n`,
                      'application/json',
                    )),
                )
              }
            >
              Save group file
            </button>
            <button
              type="button"
              class="button button-small"
              onClick={() =>
                attempt(async () => {
                  const file = await pickFile('.json,application/json');
                  if (!file) return;
                  const data = JSON.parse(await readTextFile(file)) as { type?: string; group?: Group };
                  if (data.type !== 'bill-split-group' || !data.group || !Array.isArray(data.group.people)) throw new Error('That is not a Bill Splitter group file.');
                  const g = { ...data.group, id: doc.groups.some((x) => x.id === data.group?.id) ? newId() : data.group.id } as Group;
                  setDoc((d) => ({ ...d, groups: [...d.groups, g], current: g.id }));
                  notify(`Opened ${g.name}.`);
                })
              }
            >
              Open group file…
            </button>
            <Sure
              sure={`Delete ${group.name} and its expenses?`}
              onConfirm={() =>
                setDoc((d) => {
                  const rest = d.groups.filter((g) => g.id !== group.id);
                  const groups = rest.length ? rest : [newGroup()];
                  return { ...d, groups, current: (groups[0] as Group).id };
                })
              }
            >
              Delete group
            </Sure>
          </div>
        ) : (
          <select class="select select-small" aria-label="Currency" value={doc.bill.currency} onChange={(e) => setDoc((d) => ({ ...d, bill: { ...d.bill, currency: e.currentTarget.value } }))}>
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </select>
        )}
      </div>
      {doc.view === 'group' ? (
        <GroupView key={group.id} group={group} onChange={updateGroup} />
      ) : (
        <BillView
          doc={doc.bill}
          groups={doc.groups}
          onChange={(bill) => setDoc((d) => ({ ...d, bill }))}
          onToGroup={(groupId, expense) => {
            setDoc((d) => ({ ...d, groups: d.groups.map((g) => (g.id === groupId ? { ...g, expenses: [...g.expenses, expense] } : g)) }));
            notify('Added to the group as one expense with each share.');
          }}
        />
      )}
    </div>
  );
}

export default defineCustomTool(BillSplitter);
