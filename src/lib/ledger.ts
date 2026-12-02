/**
 * The Money Tracker's book: income and spending by category with monthly budgets, month totals, a
 * trend over months, and CSV in and out (bank statements with Debit and Credit columns included).
 */
import { decimalsOf, parseCsv, parseDate, parseMoney, toCsv } from './money';

export type Kind = 'expense' | 'income';

export interface Category {
  readonly id: string;
  readonly name: string;
  readonly kind: Kind;
  /** Monthly budget in minor units; 0 for none. */
  readonly budget: number;
}

export interface Txn {
  readonly id: string;
  readonly date: string;
  readonly kind: Kind;
  readonly amount: number;
  readonly category: string;
  readonly note: string;
}

export interface Ledger {
  readonly currency: string;
  readonly categories: readonly Category[];
  readonly txns: readonly Txn[];
}

const EXPENSES = [
  'Groceries',
  'Eating out',
  'Transport',
  'Fuel',
  'Rent',
  'Bills and utilities',
  'Phone and internet',
  'Shopping',
  'Health',
  'Education',
  'Entertainment',
  'Travel',
  'Gifts and donations',
  'Household',
  'Other',
];
const INCOMES = ['Salary', 'Business', 'Interest', 'Refunds', 'Other income'];

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export const DEFAULT_CATEGORIES: readonly Category[] = [
  ...EXPENSES.map((name) => ({ id: slug(name), name, kind: 'expense' as const, budget: 0 })),
  ...INCOMES.map((name) => ({ id: slug(name), name, kind: 'income' as const, budget: 0 })),
];

export const newLedger = (): Ledger => ({ currency: 'INR', categories: DEFAULT_CATEGORIES, txns: [] });

export const newId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** "2026-12" for a date. */
export const monthOf = (date: string): string => date.slice(0, 7);

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export const monthName = (month: string, style: 'long' | 'short' = 'long'): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: style, year: 'numeric' });
};

export interface MonthTotals {
  readonly income: number;
  readonly spent: number;
  readonly byCategory: ReadonlyMap<string, number>;
  readonly count: number;
}

export function monthTotals(ledger: Ledger, month: string): MonthTotals {
  let income = 0;
  let spent = 0;
  let count = 0;
  const byCategory = new Map<string, number>();
  for (const t of ledger.txns) {
    if (monthOf(t.date) !== month) continue;
    count++;
    if (t.kind === 'income') income += t.amount;
    else spent += t.amount;
    byCategory.set(t.category, (byCategory.get(t.category) ?? 0) + t.amount);
  }
  return { income, spent, byCategory, count };
}

/** Income and spending for the `count` months ending with `month`, oldest first. */
export const trend = (ledger: Ledger, month: string, count = 6): { month: string; income: number; spent: number }[] =>
  Array.from({ length: count }, (_, i) => {
    const m = shiftMonth(month, i - count + 1);
    const totals = monthTotals(ledger, m);
    return { month: m, income: totals.income, spent: totals.spent };
  });

export const categoryName = (ledger: Ledger, id: string): string => ledger.categories.find((c) => c.id === id)?.name ?? id;

export function exportCsv(ledger: Ledger, txns: readonly Txn[] = ledger.txns): string {
  const rows: (string | number)[][] = [['Date', 'Type', 'Category', 'Note', 'Amount', 'Currency']];
  const digits = decimalsOf(ledger.currency);
  for (const t of [...txns].sort((a, b) => a.date.localeCompare(b.date))) {
    rows.push([t.date, t.kind === 'income' ? 'Income' : 'Expense', categoryName(ledger, t.category), t.note, (t.amount / 10 ** digits).toFixed(digits), ledger.currency]);
  }
  return toCsv(rows);
}

export interface ImportResult {
  readonly txns: readonly Txn[];
  readonly categories: readonly Category[];
  readonly skipped: number;
  readonly duplicates: number;
  /** How the amounts were read, for the report. */
  readonly how: string;
}

const find = (headers: readonly string[], pattern: RegExp) => headers.findIndex((h) => pattern.test(h));

/**
 * Transactions from a CSV file: a Benchtop export, a bank statement (Debit and Credit columns) or a
 * plain list of date, note and amount.  Rows already in the book are skipped.
 */
export function importCsv(text: string, ledger: Ledger): ImportResult {
  const rows = parseCsv(text);
  if (rows.length === 0) throw new Error('The file has no rows.');
  // Bank statements put a few lines of account details above the table: find the header row.
  let headerAt = rows.findIndex((row) => row.some((cell) => /date/i.test(cell)) && row.some((cell) => /amount|debit|credit|withdrawal|deposit/i.test(cell)));
  let headers: string[];
  let col: { date: number; amount: number; debit: number; credit: number; note: number; category: number; type: number };
  if (headerAt >= 0) {
    headers = (rows[headerAt] as string[]).map((h) => h.trim().toLowerCase());
    col = {
      date: find(headers, /date/),
      amount: find(headers, /^(amount|amt|value)|amount$/),
      debit: find(headers, /debit|withdrawal|paid out|^dr\.?$/),
      credit: find(headers, /credit|deposit|paid in|^cr\.?$/),
      note: find(headers, /note|description|narration|particulars|details|remarks|memo|payee/),
      category: find(headers, /category/),
      type: find(headers, /^type$|^kind$|income.*expense/),
    };
  } else {
    headerAt = -1;
    col = { date: 0, note: 1, amount: 2, category: 3, debit: -1, credit: -1, type: -1 };
  }
  const body = rows.slice(headerAt + 1);
  const code = ledger.currency;
  const categories = [...ledger.categories];
  const categoryFor = (name: string, kind: Kind): string => {
    const clean = name.trim();
    if (!clean) return kind === 'income' ? 'other-income' : 'other';
    const known = categories.find((c) => c.name.toLowerCase() === clean.toLowerCase() || c.id === clean.toLowerCase());
    if (known) return known.id;
    const id = slug(clean) || newId();
    const unique = categories.some((c) => c.id === id) ? `${id}-${kind}` : id;
    categories.push({ id: unique, name: clean, kind, budget: 0 });
    return unique;
  };
  const amounts = col.amount >= 0 ? body.map((row) => parseMoney(row[col.amount] ?? '', code)) : [];
  const anyNegative = amounts.some((a) => a !== null && a < 0);
  const how =
    col.debit >= 0 || col.credit >= 0
      ? 'Debits as spending and credits as income.'
      : col.type >= 0
        ? 'The Type column says which rows are income.'
        : anyNegative
          ? 'Negative amounts as spending and positive ones as income.'
          : 'Every amount as spending (no column says otherwise).';
  const seen = new Set(ledger.txns.map((t) => `${t.date}|${t.kind}|${t.amount}|${t.note}`));
  const txns: Txn[] = [];
  let skipped = 0;
  let duplicates = 0;
  body.forEach((row, i) => {
    const date = parseDate(row[col.date] ?? '');
    let amount: number | null = null;
    let kind: Kind = 'expense';
    if (col.debit >= 0 || col.credit >= 0) {
      const debit = col.debit >= 0 ? parseMoney(row[col.debit] ?? '', code) : null;
      const credit = col.credit >= 0 ? parseMoney(row[col.credit] ?? '', code) : null;
      if (debit) {
        amount = Math.abs(debit);
        kind = 'expense';
      } else if (credit) {
        amount = Math.abs(credit);
        kind = 'income';
      }
    } else {
      const value = amounts[i] ?? null;
      if (value !== null) {
        amount = Math.abs(value);
        const type = col.type >= 0 ? (row[col.type] ?? '').toLowerCase() : '';
        kind = type ? (/income|credit|received|in\b/.test(type) ? 'income' : 'expense') : anyNegative && value > 0 ? 'income' : 'expense';
      }
    }
    if (!date || !amount) {
      skipped++;
      return;
    }
    const note = (col.note >= 0 ? (row[col.note] ?? '') : '').trim().slice(0, 200);
    const key = `${date}|${kind}|${amount}|${note}`;
    if (seen.has(key)) {
      duplicates++;
      return;
    }
    seen.add(key);
    txns.push({ id: newId(), date, kind, amount, note, category: categoryFor(col.category >= 0 ? (row[col.category] ?? '') : '', kind) });
  });
  return { txns, categories, skipped, duplicates, how };
}

/** One line per category with a budget: spent, budget and what is left (negative when over). */
export function budgetLines(ledger: Ledger, month: string): { id: string; name: string; spent: number; budget: number; left: number }[] {
  const totals = monthTotals(ledger, month);
  return ledger.categories
    .filter((c) => c.kind === 'expense' && (c.budget > 0 || (totals.byCategory.get(c.id) ?? 0) > 0))
    .map((c) => {
      const spent = totals.byCategory.get(c.id) ?? 0;
      return { id: c.id, name: c.name, spent, budget: c.budget, left: c.budget - spent };
    })
    .sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));
}
