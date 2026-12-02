import { describe, expect, it } from 'vitest';
import { budgetLines, exportCsv, importCsv, type Ledger, monthTotals, newLedger, shiftMonth, trend } from '../../src/lib/ledger';

const book = (txns: Ledger['txns'] = []): Ledger => ({ ...newLedger(), txns });

describe('money tracker book', () => {
  it('imports a bank statement with Debit and Credit columns below the account details', () => {
    const csv = [
      'Account Statement,,,,',
      'Account No: XXXX1234,,,,',
      'Txn Date,Description,Ref No,Debit,Credit,Balance',
      '01/12/2026,UPI-Fresh Mart,1111,"1,250.00",,50000',
      '01/12/2026,Salary December,2222,,"85,000.00",135000',
      'not a date,Opening balance,,,,',
    ].join('\n');
    const result = importCsv(csv, book());
    expect(result.txns.map((t) => [t.date, t.kind, t.amount, t.note])).toEqual([
      ['2026-12-01', 'expense', 125_000, 'UPI-Fresh Mart'],
      ['2026-12-01', 'income', 8_500_000, 'Salary December'],
    ]);
    expect(result.skipped).toBe(1);
    expect(result.how).toContain('Debits');
    // The same file again adds nothing.
    const again = importCsv(csv, book(result.txns));
    expect(again.txns).toHaveLength(0);
    expect(again.duplicates).toBe(2);
  });

  it('reads plain lists, signs, categories and its own export', () => {
    const plain = importCsv('Date,Note,Amount,Category\n2026-11-03,Bus pass,-500,Transport\n2026-11-04,Refund,200,Refunds\n2026-11-05,Snacks,-80,Street food', book());
    expect(plain.txns.map((t) => [t.kind, t.amount, t.category])).toEqual([
      ['expense', 50_000, 'transport'],
      ['income', 20_000, 'refunds'],
      ['expense', 8000, 'street-food'],
    ]);
    expect(plain.categories.some((c) => c.name === 'Street food')).toBe(true);
    const ledger: Ledger = { ...book(plain.txns), categories: plain.categories };
    const csv = exportCsv(ledger);
    expect(csv.split('\n')[1]).toBe('2026-11-03,Expense,Transport,Bus pass,500.00,INR');
    expect(importCsv(csv, book()).txns.map((t) => [t.kind, t.amount])).toEqual([
      ['expense', 50_000],
      ['income', 20_000],
      ['expense', 8000],
    ]);
  });

  it('totals a month, budgets and the trend', () => {
    const ledger: Ledger = {
      ...book([
        { id: '1', date: '2026-12-01', kind: 'expense', amount: 30_000, category: 'groceries', note: '' },
        { id: '2', date: '2026-12-02', kind: 'expense', amount: 90_000, category: 'eating-out', note: '' },
        { id: '3', date: '2026-12-02', kind: 'income', amount: 500_000, category: 'salary', note: '' },
        { id: '4', date: '2026-11-20', kind: 'expense', amount: 10_000, category: 'groceries', note: '' },
      ]),
      categories: newLedger().categories.map((c) => (c.id === 'eating-out' ? { ...c, budget: 50_000 } : c)),
    };
    const totals = monthTotals(ledger, '2026-12');
    expect([totals.income, totals.spent, totals.count]).toEqual([500_000, 120_000, 3]);
    const lines = budgetLines(ledger, '2026-12');
    expect(lines[0]).toEqual({ id: 'eating-out', name: 'Eating out', spent: 90_000, budget: 50_000, left: -40_000 });
    expect(trend(ledger, '2026-12', 2)).toEqual([
      { month: '2026-11', income: 0, spent: 10_000 },
      { month: '2026-12', income: 500_000, spent: 120_000 },
    ]);
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});
