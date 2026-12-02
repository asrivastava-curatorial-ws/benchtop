import { describe, expect, it } from 'vitest';
import { addDays, apportion, daysBetween, decimalsOf, formatMoney, parseCsv, parseDate, parseMoney, toCsv } from '../../src/lib/money';
import { balances, billSummary, type Expense, groupSummary, settleUp, sharesOf, splitBill } from '../../src/lib/split';

const people = [
  { id: 'a', name: 'Asha' },
  { id: 'b', name: 'Bala' },
  { id: 'c', name: 'Chitra' },
];
const expense = (amount: number, paidBy: string, mode: Expense['mode'], parts: Record<string, number>): Expense => ({
  id: `${amount}${paidBy}`,
  title: 'x',
  amount,
  paidBy,
  date: '2026-12-02',
  mode,
  parts,
});

describe('money', () => {
  it('formats rupees with lakh grouping and other currencies their way', () => {
    expect(formatMoney(12_345_650, 'INR')).toBe('₹1,23,456.50');
    expect(formatMoney(150_000, 'INR')).toBe('₹1,500');
    expect(formatMoney(150_000, 'INR', true)).toBe('₹1,500.00');
    expect(decimalsOf('JPY')).toBe(0);
    expect(formatMoney(1500, 'JPY')).toMatch(/1,500/);
  });

  it('reads typed amounts', () => {
    expect(parseMoney('₹ 1,23,456.5', 'INR')).toBe(12_345_650);
    expect(parseMoney('-200', 'INR')).toBe(-20_000);
    expect(parseMoney('(200)', 'INR')).toBe(-20_000);
    expect(parseMoney('12.345', 'INR')).toBe(1235);
    expect(parseMoney('abc', 'INR')).toBeNull();
  });

  it('apportions exactly', () => {
    expect(apportion(1000, [1, 1, 1])).toEqual([334, 333, 333]);
    expect(apportion(-1000, [1, 1, 1])).toEqual([-334, -333, -333]);
    expect(apportion(101, [2, 1])).toEqual([67, 34]);
    expect(apportion(5, [0, 0])).toEqual([0, 0]);
  });

  it('reads dates the way banks write them', () => {
    expect(parseDate('2026-12-02')).toBe('2026-12-02');
    expect(parseDate('02/12/2026')).toBe('2026-12-02');
    expect(parseDate('2-12-26')).toBe('2026-12-02');
    expect(parseDate('02 Dec 2026')).toBe('2026-12-02');
    expect(parseDate('Dec 2, 2026')).toBe('2026-12-02');
    expect(parseDate('31/02/2026')).toBeNull();
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
  });

  it('reads and writes CSV', () => {
    expect(parseCsv('Date;Note;Amount\r\n02/12/2026;"Tea; snacks";"1,200.50"\n')).toEqual([
      ['Date', 'Note', 'Amount'],
      ['02/12/2026', 'Tea; snacks', '1,200.50'],
    ]);
    expect(
      toCsv([
        ['a', 'b,c'],
        [1, 'say "hi"'],
      ]),
    ).toBe('a,"b,c"\n1,"say ""hi"""\n');
  });
});

describe('shared expenses', () => {
  it('splits equally, by shares, exactly and by percentage', () => {
    expect(sharesOf(expense(1000, 'a', 'equal', { a: 1, b: 1, c: 1 }), people).owed).toEqual({ a: 334, b: 333, c: 333 });
    expect(sharesOf(expense(1000, 'a', 'equal', { a: 1, b: 0, c: 1 }), people).owed).toEqual({ a: 500, b: 0, c: 500 });
    expect(sharesOf(expense(900, 'a', 'shares', { a: 2, b: 1, c: 0 }), people).owed).toEqual({ a: 600, b: 300, c: 0 });
    expect(sharesOf(expense(900, 'a', 'exact', { a: 100, b: 300, c: 500 }), people)).toEqual({ owed: { a: 100, b: 300, c: 500 } });
    expect(sharesOf(expense(900, 'a', 'exact', { a: 100, b: 300, c: 400 }), people).problem).toContain('800 of 900');
    expect(sharesOf(expense(1000, 'a', 'percent', { a: 50, b: 25, c: 25 }), people).owed).toEqual({ a: 500, b: 250, c: 250 });
  });

  it('works out balances and the payments that settle them', () => {
    const list = balances(people, [expense(3000, 'a', 'equal', { a: 1, b: 1, c: 1 }), expense(600, 'b', 'equal', { a: 1, b: 1, c: 1 })]);
    expect(list.map((b) => b.net)).toEqual([1800, -600, -1200]);
    expect(settleUp(list)).toEqual([
      { from: 'c', to: 'a', amount: 1200 },
      { from: 'b', to: 'a', amount: 600 },
    ]);
    const after = balances(people, [expense(3000, 'a', 'equal', { a: 1, b: 1, c: 1 })], [{ id: 'p', from: 'b', to: 'a', amount: 1000, date: '2026-12-02' }]);
    expect(after.map((b) => b.net)).toEqual([1000, 0, -1000]);
    const text = groupSummary('Goa', people, [expense(300_000, 'a', 'equal', { a: 1, b: 1, c: 1 })], [], 'INR');
    expect(text).toContain('• Bala pays Asha ₹1,000');
  });
});

describe('one bill', () => {
  it('shares items among those who had them, and tax, service and tip in proportion', () => {
    const totals = splitBill(
      {
        items: [
          { id: '1', name: 'Paneer', price: 30_000, people: ['a', 'b'] },
          { id: '2', name: 'Dosa', price: 12_000, people: ['c'] },
          { id: '3', name: 'Coffee', price: 9_000, people: [] },
        ],
        taxPercent: 5,
        servicePercent: 10,
        tipPercent: 0,
        discountPercent: 0,
        roundTo: 1,
      },
      people,
    );
    expect(totals.subtotal).toBe(51_000);
    expect(totals.tax).toBe(2550);
    expect(totals.service).toBe(5100);
    expect(totals.total).toBe(58_650);
    expect(totals.shares.map((s) => s.items)).toEqual([18_000, 18_000, 15_000]);
    expect(totals.shares.reduce((a, s) => a + s.total, 0)).toBe(totals.total);
    const rounded = splitBill({ items: [{ id: '1', name: 'Thali', price: 10_001, people: [] }], taxPercent: 0, servicePercent: 0, tipPercent: 0, discountPercent: 0, roundTo: 100 }, people);
    expect(rounded.shares.map((s) => s.total)).toEqual([3400, 3400, 3400]);
    expect(billSummary('Lunch', people, totals, 'INR')).toContain('• Chitra: ₹172.50');
  });
});
