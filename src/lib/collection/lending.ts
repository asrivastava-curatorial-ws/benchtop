/** Lending: who may take what, for how long, what is late, and what is kept for whom. */
import {
  addDays,
  type Collection,
  type Copy,
  changeCopy,
  copyById,
  daysBetween,
  type Fee,
  type Found,
  type Group,
  type Item,
  itemById,
  type Loan,
  loansOut,
  newId,
  type Person,
  personById,
  titleOf,
  today,
  type Wish,
} from './model';

export const groupOf = (c: Collection, p: Person): Group => c.groups.find((g) => g.id === p.group) ?? c.groups[0] ?? { id: '', name: '', days: 14, most: 1, renewals: 0, fine: 0, grace: 0 };
/** The first open day from this one on. */
export function openDay(c: Collection, day: string): string {
  const { days, dates } = c.settings.closed;
  let d = day;
  for (let i = 0; i < 370; i++, d = addDays(d, 1)) {
    const [y, m, n] = d.split('-').map(Number);
    if (!days.includes(new Date(y, m - 1, n).getDay()) && !dates.includes(d)) return d;
  }
  return day;
}
export const dueDay = (c: Collection, p: Person, from: string): string => openDay(c, addDays(from, groupOf(c, p).days));
export const loansOf = (c: Collection, person: string): Loan[] => c.loans.filter((l) => l.person === person && !l.back);
export const daysLate = (l: Loan, day = today()): number => Math.max(0, daysBetween(l.due, l.back ?? day));
/** What a loan that is this late costs. */
export function fineFor(c: Collection, l: Loan, day = today()): number {
  const p = personById(c).get(l.person);
  if (!p) return 0;
  const g = groupOf(c, p);
  const late = daysLate(l, day);
  return late > g.grace ? Math.round(late * g.fine * 100) / 100 : 0;
}
export const owed = (c: Collection, person: string): number => Math.round(c.fees.reduce((n, f) => (f.person === person && !f.paid ? n + f.amount : n), 0) * 100) / 100;

/** Those who wait for a title, first come first. */
export const waiting = (c: Collection, item: string): Wish[] => c.wishes.filter((w) => w.item === item && (w.state === 'waiting' || w.state === 'ready')).sort((a, b) => (a.at < b.at ? -1 : 1));
export const keptFor = (c: Collection, copy: string): Wish | undefined => c.wishes.find((w) => w.copy === copy && w.state === 'ready');

/** Why this person should not take this copy now; none if all is well. Each can be overruled by who lends. */
export function against(c: Collection, f: Found, p: Person, day = today()): string[] {
  const why: string[] = [];
  const g = groupOf(c, p);
  const out = loansOut(c).get(f.copy.id);
  const kept = keptFor(c, f.copy.id);
  if (p.blocked) why.push(`${p.name} is blocked: ${p.blocked}`);
  if (p.until && p.until < day) why.push(`The membership of ${p.name} ended on ${p.until}.`);
  if (loansOf(c, p.id).length >= g.most) why.push(`${p.name} already has ${loansOf(c, p.id).length} of at most ${g.most}.`);
  if (out && out.person !== p.id) why.push(`It is written down as lent to ${personById(c).get(out.person)?.name ?? 'someone else'}.`);
  if (f.copy.stays) why.push('It is not to be lent.');
  if (f.copy.state === 'withdrawn' || f.copy.state === 'missing') why.push(f.copy.state === 'missing' ? 'It is written down as missing.' : 'It was withdrawn.');
  if (f.copy.state === 'repair') why.push('It is being repaired.');
  if (kept && kept.person !== p.id) why.push(`It is kept for ${kept.name ?? personById(c).get(kept.person)?.name ?? 'someone else'}.`);
  return why;
}
export function lend(c: Collection, copy: string, person: string, how: { day?: string; due?: string; purpose?: string; terms?: string; insured?: string } = {}): Collection {
  const f = copyById(c).get(copy);
  const p = personById(c).get(person);
  if (!f || !p) return c;
  const day = how.day ?? today();
  let next = giveBack(c, copy, day).collection;
  if (f.copy.state === 'missing') next = changeCopy(next, copy, (x) => ({ ...x, state: 'here' }));
  const loan: Loan = {
    id: newId(),
    copy,
    person,
    out: day,
    due: how.due || dueDay(c, p, day),
    renewed: 0,
    ...(how.purpose ? { purpose: how.purpose } : {}),
    ...(how.terms ? { terms: how.terms } : {}),
    ...(how.insured ? { insured: how.insured } : {}),
  };
  // Whoever waited for it has it now.
  const wish = next.wishes.find((w) => w.item === f.item.id && w.person === person && (w.state === 'waiting' || w.state === 'ready'));
  return { ...next, loans: [...next.loans, loan], wishes: wish ? next.wishes.map((w) => (w === wish ? { ...w, state: 'done' } : w)) : next.wishes };
}
export interface Returned {
  collection: Collection;
  loan?: Loan;
  fee?: Fee;
  /** It is now kept for this one. */
  next?: Wish;
}
export function giveBack(c: Collection, copy: string, day = today()): Returned {
  const loan = loansOut(c).get(copy);
  if (!loan) return { collection: c };
  const back: Loan = { ...loan, back: day };
  const due = fineFor(c, loan, day);
  const f = copyById(c).get(copy);
  const fee: Fee | undefined = due > 0 ? { id: newId(), person: loan.person, loan: loan.id, amount: due, why: `${daysLate(loan, day)} days late: ${f ? titleOf(f.item) : ''}`, at: day } : undefined;
  let next: Collection = { ...c, loans: c.loans.map((l) => (l === loan ? back : l)), fees: fee ? [...c.fees, fee] : c.fees };
  const wish = f && waiting(c, f.item.id).find((w) => w.state === 'waiting');
  let ready: Wish | undefined;
  if (wish) {
    ready = { ...wish, state: 'ready', copy, until: openDay(c, addDays(day, c.settings.keepDays)) };
    next = { ...next, wishes: next.wishes.map((w) => (w === wish ? (ready as Wish) : w)) };
  }
  return { collection: next, loan: back, ...(fee ? { fee } : {}), ...(ready ? { next: ready } : {}) };
}
export function whyNotRenew(c: Collection, l: Loan): string {
  const p = personById(c).get(l.person);
  const f = copyById(c).get(l.copy);
  if (!p || !f) return 'It is no longer in the collection.';
  if (l.renewed >= groupOf(c, p).renewals) return l.renewed ? `It was already renewed ${l.renewed} times.` : 'Loans to this group cannot be renewed.';
  return waiting(c, f.item.id).some((w) => w.state === 'waiting') ? 'Someone is waiting for it.' : '';
}
export function renew(c: Collection, id: string, day = today()): Collection {
  const l = c.loans.find((x) => x.id === id);
  const p = l && personById(c).get(l.person);
  if (!l || !p) return c;
  // A late loan runs from today, any other from the day it was due.
  const due = dueDay(c, p, [l.due, day].sort()[1]);
  return { ...c, loans: c.loans.map((x) => (x === l ? { ...l, due, renewed: l.renewed + 1 } : x)) };
}
export const wishFor = (c: Collection, item: string, who: { person?: string; name?: string; contact?: string; text?: string }): Collection => {
  const i = itemById(c).get(item);
  if (!i) return c;
  const taken = new Set(c.wishes.filter((w) => w.state === 'ready').map((w) => w.copy));
  const free = i.copies.find((x) => !loansOut(c).has(x.id) && !taken.has(x.id) && (x.state === 'here' || x.state === 'shown') && !x.stays);
  const w: Wish = {
    id: newId(),
    item,
    person: who.person ?? '',
    at: new Date().toISOString(),
    state: free ? 'ready' : 'waiting',
    ...(free ? { copy: free.id, until: openDay(c, addDays(today(), c.settings.keepDays)) } : {}),
    ...(who.name ? { name: who.name } : {}),
    ...(who.contact ? { contact: who.contact } : {}),
    ...(who.text ? { text: who.text } : {}),
  };
  return { ...c, wishes: [...c.wishes, w] };
};
/** Ends a wish; the copy goes on to the next one who waits. */
export function endWish(c: Collection, id: string, state: 'done' | 'gone' = 'gone'): Collection {
  const w = c.wishes.find((x) => x.id === id);
  if (!w) return c;
  let wishes: readonly Wish[] = c.wishes.map((x) => (x === w ? { ...w, state } : x));
  if (w.state === 'ready' && w.copy && state === 'gone') {
    const next = wishes.filter((x) => x.item === w.item && x.state === 'waiting').sort((a, b) => (a.at < b.at ? -1 : 1))[0];
    if (next) wishes = wishes.map((x) => (x === next ? { ...next, state: 'ready', copy: w.copy, until: openDay(c, addDays(today(), c.settings.keepDays)) } : x));
  }
  return { ...c, wishes };
}
export const payFees = (c: Collection, person: string, ids: ReadonlySet<string> | null = null, day = today()): Collection => ({
  ...c,
  fees: c.fees.map((f) => (f.person === person && !f.paid && (!ids || ids.has(f.id)) ? { ...f, paid: day } : f)),
});

export interface Late {
  loan: Loan;
  item: Item;
  copy: Copy;
  person: Person;
  days: number;
  fine: number;
}
export function lateLoans(c: Collection, day = today()): Late[] {
  const out: Late[] = [];
  for (const loan of loansOut(c).values()) {
    if (loan.due >= day) continue;
    const f = copyById(c).get(loan.copy);
    const person = personById(c).get(loan.person);
    if (f && person) out.push({ loan, item: f.item, copy: f.copy, person, days: daysLate(loan, day), fine: fineFor(c, loan, day) });
  }
  return out.sort((a, b) => b.days - a.days);
}
/** The reminder to one person about everything that is late. */
export function reminder(c: Collection, person: Person, late: readonly Late[], money: (n: number) => string): { subject: string; text: string } {
  const fine = late.reduce((n, l) => n + l.fine, 0);
  const lines = late.map((l) => `- ${titleOf(l.item)} (${l.copy.number}), due on ${l.loan.due}, ${l.days} ${l.days === 1 ? 'day' : 'days'} late`);
  return {
    subject: late.length === 1 ? `Please bring back: ${titleOf(late[0].item)}` : `Please bring back ${late.length} things`,
    text: [
      `Dear ${person.name},`,
      '',
      late.length === 1 ? 'This loan is overdue:' : 'These loans are overdue:',
      '',
      ...lines,
      '',
      `Please bring ${late.length === 1 ? 'it' : 'them'} back, or ask us to renew ${late.length === 1 ? 'it' : 'them'}.${fine > 0 ? ` The charge so far is ${money(fine)}.` : ''}`,
      '',
      'With kind regards',
      c.settings.owner || c.settings.name,
      ...(c.settings.address ? [c.settings.address] : []),
    ].join('\n'),
  };
}
