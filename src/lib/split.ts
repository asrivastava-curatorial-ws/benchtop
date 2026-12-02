/**
 * Splitting costs between people: shared expenses with running balances and the payments that
 * settle them, and one restaurant-style bill shared item by item with tax, service and tip.
 * Amounts are whole minor units (see money.ts), and every split adds up to the paise.
 */
import { apportion, formatMoney } from './money';

export interface Person {
  readonly id: string;
  readonly name: string;
}

/**
 * How an expense is shared: equally among the people chosen, by shares (2 for a couple, 1 each
 * otherwise), by exact amounts, or by percentages.
 */
export type SplitMode = 'equal' | 'shares' | 'exact' | 'percent';

export interface Expense {
  readonly id: string;
  readonly title: string;
  readonly amount: number;
  readonly paidBy: string;
  readonly date: string;
  readonly mode: SplitMode;
  /** Per person: 1 or 0 (equal), a weight (shares), minor units (exact), or a percentage. */
  readonly parts: Readonly<Record<string, number>>;
  readonly category?: string;
}

/** Money handed over to settle up. */
export interface Payment {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly amount: number;
  readonly date: string;
}

/** What each person's part of an expense comes to, adding up to the amount (or an error saying why not). */
export function sharesOf(expense: Expense, people: readonly Person[]): { readonly owed: Readonly<Record<string, number>>; readonly problem?: string } {
  const ids = people.map((p) => p.id);
  const part = (id: string) => Math.max(0, expense.parts[id] ?? 0);
  const result = (values: readonly number[]) => Object.fromEntries(ids.map((id, i) => [id, values[i] ?? 0]));
  if (expense.mode === 'exact') {
    const values = ids.map(part);
    const sum = values.reduce((a, b) => a + b, 0);
    return { owed: result(values), ...(sum !== expense.amount ? { problem: `The amounts add up to ${sum} of ${expense.amount}` } : {}) };
  }
  if (expense.mode === 'percent') {
    const values = ids.map(part);
    const sum = values.reduce((a, b) => a + b, 0);
    return { owed: result(apportion(expense.amount, values)), ...(Math.abs(sum - 100) > 0.001 ? { problem: `The percentages add up to ${Number(sum.toFixed(2))}%` } : {}) };
  }
  const weights = expense.mode === 'equal' ? ids.map((id) => (part(id) > 0 ? 1 : 0)) : ids.map(part);
  if (weights.every((w) => w === 0)) return { owed: result(ids.map(() => 0)), problem: 'Nobody shares this expense' };
  return { owed: result(apportion(expense.amount, weights)) };
}

/** Everyone sharing equally. */
export const everyone = (people: readonly Person[]): Record<string, number> => Object.fromEntries(people.map((p) => [p.id, 1]));

export interface Balance {
  readonly id: string;
  readonly paid: number;
  readonly owed: number;
  /** Positive: others owe this person; negative: this person owes. */
  readonly net: number;
}

export function balances(people: readonly Person[], expenses: readonly Expense[], payments: readonly Payment[] = []): Balance[] {
  const paid = new Map(people.map((p) => [p.id, 0]));
  const owed = new Map(people.map((p) => [p.id, 0]));
  const net = new Map(people.map((p) => [p.id, 0]));
  for (const expense of expenses) {
    if (paid.has(expense.paidBy)) paid.set(expense.paidBy, (paid.get(expense.paidBy) ?? 0) + expense.amount);
    const { owed: parts } = sharesOf(expense, people);
    for (const [id, amount] of Object.entries(parts)) owed.set(id, (owed.get(id) ?? 0) + amount);
  }
  for (const p of people) net.set(p.id, (paid.get(p.id) ?? 0) - (owed.get(p.id) ?? 0));
  for (const payment of payments) {
    if (net.has(payment.from)) net.set(payment.from, (net.get(payment.from) ?? 0) + payment.amount);
    if (net.has(payment.to)) net.set(payment.to, (net.get(payment.to) ?? 0) - payment.amount);
  }
  return people.map((p) => ({ id: p.id, paid: paid.get(p.id) ?? 0, owed: owed.get(p.id) ?? 0, net: net.get(p.id) ?? 0 }));
}

export interface Transfer {
  readonly from: string;
  readonly to: string;
  readonly amount: number;
}

/**
 * Payments that settle every balance: whoever owes most pays whoever is owed most, until all are
 * square.  At most one payment fewer than the number of people, usually far fewer.
 */
export function settleUp(list: readonly Balance[]): Transfer[] {
  const debtors = list.filter((b) => b.net < 0).map((b) => ({ id: b.id, left: -b.net }));
  const creditors = list.filter((b) => b.net > 0).map((b) => ({ id: b.id, left: b.net }));
  const transfers: Transfer[] = [];
  while (debtors.length && creditors.length) {
    debtors.sort((a, b) => b.left - a.left || a.id.localeCompare(b.id));
    creditors.sort((a, b) => b.left - a.left || a.id.localeCompare(b.id));
    const debtor = debtors[0] as { id: string; left: number };
    const creditor = creditors[0] as { id: string; left: number };
    const amount = Math.min(debtor.left, creditor.left);
    if (amount > 0) transfers.push({ from: debtor.id, to: creditor.id, amount });
    debtor.left -= amount;
    creditor.left -= amount;
    if (debtor.left === 0) debtors.shift();
    if (creditor.left === 0) creditors.shift();
  }
  return transfers;
}

/* ---------------------------------------------------------- one bill, itemised -- */

export interface BillItem {
  readonly id: string;
  readonly name: string;
  /** The line's price (quantity included). */
  readonly price: number;
  /** Who had it (shared equally among them); empty means everyone. */
  readonly people: readonly string[];
}

export interface Bill {
  readonly items: readonly BillItem[];
  /** Percentages on the food: tax (GST), service charge and tip; and a discount, also a percentage. */
  readonly taxPercent: number;
  readonly servicePercent: number;
  readonly tipPercent: number;
  readonly discountPercent: number;
  /** Rounds each person's share up to a whole rupee (or 10), the extra going towards the tip. */
  readonly roundTo: number;
}

export interface BillShare {
  readonly id: string;
  readonly items: number;
  readonly extras: number;
  readonly total: number;
}

export interface BillTotals {
  readonly subtotal: number;
  readonly discount: number;
  readonly tax: number;
  readonly service: number;
  readonly tip: number;
  readonly total: number;
  readonly shares: readonly BillShare[];
}

/**
 * Each person's share of a bill: their items (a shared dish split equally among those who had it)
 * plus tax, service charge and tip in proportion to what they had, less the discount likewise.
 */
export function splitBill(bill: Bill, people: readonly Person[]): BillTotals {
  const ids = people.map((p) => p.id);
  const items = new Map(ids.map((id) => [id, 0]));
  for (const item of bill.items) {
    const eaters = (item.people.length ? item.people : ids).filter((id) => items.has(id));
    if (eaters.length === 0) continue;
    apportion(
      item.price,
      eaters.map(() => 1),
    ).forEach((part, i) => {
      const id = eaters[i] as string;
      items.set(id, (items.get(id) ?? 0) + part);
    });
  }
  const subtotal = [...items.values()].reduce((a, b) => a + b, 0);
  const discount = Math.round((subtotal * bill.discountPercent) / 100);
  const base = subtotal - discount;
  const tax = Math.round((base * bill.taxPercent) / 100);
  const service = Math.round((base * bill.servicePercent) / 100);
  const tip = Math.round((base * bill.tipPercent) / 100);
  const extras = tax + service + tip - discount;
  const weights = ids.map((id) => items.get(id) ?? 0);
  const extraParts = subtotal > 0 ? apportion(Math.abs(extras), weights).map((v) => (extras < 0 ? -v : v)) : ids.map(() => 0);
  let shares = ids.map((id, i) => ({ id, items: items.get(id) ?? 0, extras: extraParts[i] ?? 0, total: (items.get(id) ?? 0) + (extraParts[i] ?? 0) }));
  let tipTotal = tip;
  if (bill.roundTo > 1) {
    shares = shares.map((s) => {
      const rounded = s.total > 0 ? Math.ceil(s.total / bill.roundTo) * bill.roundTo : s.total;
      tipTotal += rounded - s.total;
      return { ...s, extras: s.extras + rounded - s.total, total: rounded };
    });
  }
  return { subtotal, discount, tax, service, tip: tipTotal, total: shares.reduce((a, s) => a + s.total, 0), shares };
}

/* ---------------------------------------------------------------- summaries -- */

const nameOf = (people: readonly Person[], id: string) => people.find((p) => p.id === id)?.name ?? 'Someone';

/** A message to paste into a chat: totals, what each person paid and owes, and who pays whom. */
export function groupSummary(title: string, people: readonly Person[], expenses: readonly Expense[], payments: readonly Payment[], currency: string): string {
  const money = (n: number) => formatMoney(n, currency);
  const total = expenses.reduce((a, e) => a + e.amount, 0);
  const list = balances(people, expenses, payments);
  const lines = [`*${title}*`, `${expenses.length} expense${expenses.length === 1 ? '' : 's'}, ${money(total)} in all.`, ''];
  for (const b of list) lines.push(`${nameOf(people, b.id)}: paid ${money(b.paid)}, share ${money(b.owed)}`);
  const transfers = settleUp(list);
  lines.push('');
  if (transfers.length === 0) lines.push('Everyone is square.');
  else {
    lines.push('To settle up:');
    for (const t of transfers) lines.push(`• ${nameOf(people, t.from)} pays ${nameOf(people, t.to)} ${money(t.amount)}`);
  }
  return lines.join('\n');
}

export function billSummary(title: string, people: readonly Person[], totals: BillTotals, currency: string): string {
  const money = (n: number) => formatMoney(n, currency, true);
  const lines = [`*${title}*`, `Food ${money(totals.subtotal)}`];
  if (totals.discount) lines.push(`Discount −${money(totals.discount)}`);
  if (totals.tax) lines.push(`Tax ${money(totals.tax)}`);
  if (totals.service) lines.push(`Service charge ${money(totals.service)}`);
  if (totals.tip) lines.push(`Tip ${money(totals.tip)}`);
  lines.push(`Total ${money(totals.total)}`, '');
  for (const share of totals.shares) if (share.total) lines.push(`• ${nameOf(people, share.id)}: ${money(share.total)}`);
  return lines.join('\n');
}
