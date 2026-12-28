/** Collection Studio's lending desk: out, back and longer; who waits; what is late; loans to other houses. */
import { useMemo, useState } from 'preact/hooks';
import { against, endWish, fineFor, giveBack, groupOf, keptFor, lateLoans, lend, loansOf, owed, payFees, reminder, renew, whyNotRenew } from '../../lib/collection/lending';
import { isbn13 } from '../../lib/collection/lookup';
import {
  type Collection,
  copyById,
  type Found,
  findNumber,
  findPerson,
  itemById,
  type Loan,
  loansOut,
  type Person,
  personById,
  placePath,
  plain,
  textOf,
  titleOf,
  today,
} from '../../lib/collection/model';
import { copyText, openLink } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { beep, ScanField } from './_cl-scan';
import type { Desk } from './_cl-state';
import { Dialog } from './_studio';

interface Said {
  at: string;
  good: boolean;
  text: string;
}
/** The amount as it is written here: ₹12.50 */
export const money = (c: Collection, n: number): string => `${c.settings.currency}${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
/** A copy by its number, or the only copy of a book by its ISBN. */
export function findCopy(c: Collection, text: string): Found | undefined {
  const direct = findNumber(c, text);
  if (direct) return direct;
  const isbn = isbn13(text);
  if (!isbn) return undefined;
  const those = c.items.filter((i) => (Array.isArray(i.values.isbn) ? i.values.isbn : []).some((x) => isbn13(String(x)) === isbn)).flatMap((item) => item.copies.map((copy) => ({ item, copy })));
  return those.length === 1 ? those[0] : undefined;
}
const name = (f: Found) => `${titleOf(f.item)} (${f.copy.number})`;

function PersonFinder({ c, onPerson }: { c: Collection; onPerson: (p: Person) => void }) {
  const [q, setQ] = useState('');
  const found = q.trim() ? c.people.filter((p) => plain(`${p.name} ${p.number} ${p.mail ?? ''} ${p.phone ?? ''}`).includes(plain(q.trim()))).slice(0, 8) : [];
  return (
    <div class="cl-finder">
      <label class="cl-under">
        <span>Or find a member by name</span>
        <input class="input" type="search" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      </label>
      <ul>
        {found.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              class="button"
              onClick={() => {
                setQ('');
                onPerson(p);
              }}
            >
              {p.name} <small>{p.number}</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Things that go to another house together, with the paper both sides sign. */
export function HouseLoanDialog({ desk, person, onClose, onPrint }: { desk: Desk; person: Person; onClose: () => void; onPrint: (loans: readonly Loan[]) => void }) {
  const [copies, setCopies] = useState<readonly Found[]>(() => desk.chosen.flatMap((item) => item.copies.map((copy) => ({ item, copy }))));
  const [due, setDue] = useState('');
  const [purpose, setPurpose] = useState('');
  const [terms, setTerms] = useState('');
  const [insured, setInsured] = useState<Record<string, string>>({});
  const save = () => {
    desk.edit('Loan to another house', (c) =>
      copies.reduce((n, f) => lend(n, f.copy.id, person.id, { due, purpose: purpose.trim(), terms: terms.trim(), insured: insured[f.copy.id] ?? textOf(f.item.values.value) }), c),
    );
    const ids = new Set(copies.map((f) => f.copy.id));
    onPrint([...loansOut(desk.c).values()].filter((l) => ids.has(l.copy)));
    onClose();
  };
  return (
    <Dialog
      title={`Loan to ${person.name}`}
      wide
      onClose={onClose}
      actions={
        <button type="button" class="button button-primary" disabled={!copies.length || !due} onClick={save}>
          Lend {copies.length} and print the agreement
        </button>
      }
    >
      <ScanField
        label="Number of an object"
        button="Add"
        onCode={(t) => {
          const f = findCopy(desk.c, t);
          beep(!!f);
          if (!f) notify(`Nothing has the number ${t}.`);
          else if (!copies.some((x) => x.copy.id === f.copy.id)) setCopies([...copies, f]);
        }}
      />
      <table class="cl-table">
        <thead>
          <tr>
            <th>Object</th>
            <th>Insured for</th>
            <th>
              <span class="visually-hidden">Take out</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {copies.map((f) => {
            const out = loansOut(desk.c).get(f.copy.id);
            return (
              <tr key={f.copy.id}>
                <td>
                  {name(f)}
                  {out && <small> It is out to {personById(desk.c).get(out.person)?.name} now.</small>}
                </td>
                <td>
                  <input
                    class="input"
                    aria-label={`${titleOf(f.item)} is insured for`}
                    value={insured[f.copy.id] ?? textOf(f.item.values.value)}
                    onInput={(e) => setInsured({ ...insured, [f.copy.id]: e.currentTarget.value })}
                  />
                </td>
                <td>
                  <button type="button" class="icon-button" aria-label={`Not ${titleOf(f.item)}`} onClick={() => setCopies(copies.filter((x) => x !== f))}>
                    ×
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div class="cl-grid">
        <label class="cl-under">
          <span>Back on</span>
          <input class="input" type="date" min={today()} value={due} onInput={(e) => setDue(e.currentTarget.value)} />
        </label>
        <label class="cl-under is-wide">
          <span>For what: the exhibition, the course</span>
          <input class="input" value={purpose} onInput={(e) => setPurpose(e.currentTarget.value)} />
        </label>
        <label class="cl-under is-wide">
          <span>Terms. When this is empty, the usual ones are printed.</span>
          <textarea class="input" rows={4} value={terms} onInput={(e) => setTerms(e.currentTarget.value)} />
        </label>
      </div>
    </Dialog>
  );
}

export function PersonCard({ desk, person, onPrint, onLeave }: { desk: Desk; person: Person; onPrint: (loans: readonly Loan[]) => void; onLeave?: () => void }) {
  const c = desk.c;
  const [house, setHouse] = useState(false);
  const loans = loansOf(c, person.id);
  const open = c.fees.filter((f) => f.person === person.id && !f.paid);
  const wishes = c.wishes.filter((w) => w.person === person.id && (w.state === 'waiting' || w.state === 'ready'));
  const byCopy = copyById(c);
  return (
    <div class="cl-person" data-testid="cl-person">
      <header>
        <div>
          <h2>{person.name}</h2>
          <p class="is-muted">
            {person.number}, {groupOf(c, person).name}
            {person.until && `, member until ${person.until}`}
          </p>
        </div>
        <div class="cl-buttons">
          <button type="button" class="button button-small" onClick={() => setHouse(true)}>
            Loan with an agreement…
          </button>
          {onLeave && (
            <button type="button" class="button button-small" onClick={onLeave}>
              Next person
            </button>
          )}
        </div>
      </header>
      {person.blocked && <p class="tool-error">Blocked: {person.blocked}</p>}
      {person.note && <p>{person.note}</p>}
      {open.length > 0 && (
        <p class="cl-owed">
          Owes {money(c, owed(c, person.id))}: {open.map((f) => f.why).join('; ')}{' '}
          <button type="button" class="button button-small" onClick={() => desk.edit('Paid', (x) => payFees(x, person.id))}>
            Paid
          </button>
        </p>
      )}
      <h3>{loans.length ? `Has ${loans.length} of ${groupOf(c, person).most}` : 'Has nothing now'}</h3>
      {loans.length > 0 && (
        <table class="cl-table">
          <thead>
            <tr>
              <th>What</th>
              <th>Due</th>
              <th>
                <span class="visually-hidden">Do</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {loans.map((l) => {
              const f = byCopy.get(l.copy);
              const no = whyNotRenew(c, l);
              const late = l.due < today();
              return (
                <tr key={l.id}>
                  <td>{f ? name(f) : 'No longer in the collection'}</td>
                  <td class={late ? 'is-late' : ''}>
                    {l.due}
                    {late && ` (${money(c, fineFor(c, l))})`}
                  </td>
                  <td class="cl-buttons">
                    <button type="button" class="button button-small" disabled={!!no} title={no} onClick={() => desk.edit('Renew', (x) => renew(x, l.id))}>
                      Renew
                    </button>
                    <button type="button" class="button button-small" onClick={() => desk.edit('Back', (x) => giveBack(x, l.copy).collection)}>
                      Back
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {wishes.length > 0 && (
        <>
          <h3>Asked for</h3>
          <ul class="cl-plain">
            {wishes.map((w) => {
              const i = itemById(c).get(w.item);
              return (
                <li key={w.id}>
                  {i ? titleOf(i) : ''}: {w.state === 'ready' ? `kept until ${w.until}` : 'waiting'}{' '}
                  <button type="button" class="button button-small" onClick={() => desk.edit('Request ended', (x) => endWish(x, w.id))}>
                    End
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {house && <HouseLoanDialog desk={desk} person={person} onClose={() => setHouse(false)} onPrint={onPrint} />}
    </div>
  );
}

export function LendView({ desk, onPrint, onLetters, onOpen }: { desk: Desk; onPrint: (loans: readonly Loan[]) => void; onLetters: () => void; onOpen: (id: string) => void }) {
  const c = desk.c;
  const [who, setWho] = useState('');
  const [log, setLog] = useState<readonly Said[]>([]);
  const [question, setQuestion] = useState<{ found: Found; person: Person; why: string[] } | null>(null);
  const person = personById(c).get(who);
  const late = useMemo(() => lateLoans(c), [c]);
  const wishes = c.wishes.filter((w) => w.state === 'waiting' || w.state === 'ready');
  const say = (good: boolean, text: string) => {
    beep(good);
    setLog((l) => [{ at: new Date().toTimeString().slice(0, 5), good, text }, ...l].slice(0, 60));
  };
  const give = (f: Found, p: Person) => {
    desk.edit('Lend', (x) => lend(x, f.copy.id, p.id));
    say(true, `${name(f)} to ${p.name}, due on ${loansOut(desk.c).get(f.copy.id)?.due}`);
  };
  const back = (f: Found) => {
    let r = { collection: desk.c } as ReturnType<typeof giveBack>;
    desk.edit('Back', (x) => {
      r = giveBack(x, f.copy.id);
      return r.collection;
    });
    const from = personById(desk.c).get(r.loan?.person ?? '')?.name;
    const next = r.next && (r.next.name ?? personById(desk.c).get(r.next.person)?.name);
    say(
      true,
      `${name(f)} is back from ${from}.${r.fee ? ` ${money(c, r.fee.amount)} for being late.` : ''}${next ? ` Keep it for ${next} until ${r.next?.until}.` : f.copy.place ? ` It belongs to ${placePath(c, f.copy.place)}.` : ''}`,
    );
  };
  const code = (text: string) => {
    const p = findPerson(c, text);
    if (p) {
      setWho(p.id);
      say(true, p.name);
      return;
    }
    const f = findCopy(c, text);
    if (!f) return say(false, `${text} is no member and no copy here.`);
    const out = loansOut(desk.c).get(f.copy.id);
    if (out && out.person !== who) return back(f);
    if (!person) return out ? back(f) : say(false, `${name(f)} is not lent. To lend it, read the card of the member first.`);
    if (out) return say(false, `${person.name} already has ${name(f)}.`);
    const why = against(desk.c, f, person);
    if (why.length) {
      beep(false);
      setQuestion({ found: f, person, why });
    } else give(f, person);
  };
  return (
    <div class="cl-lend">
      <section class="cl-desk" aria-label="Lending desk">
        <ScanField keep label="Read a member’s card, then the things. Without a card: what is read comes back." button="Take" onCode={code} />
        {person ? <PersonCard key={person.id} desk={desk} person={person} onPrint={onPrint} onLeave={() => setWho('')} /> : <PersonFinder c={c} onPerson={(p) => setWho(p.id)} />}
        <h2>What was done</h2>
        <ul class="cl-log" aria-live="polite">
          {log.map((l, i) => (
            <li key={`${log.length - i}`} class={l.good ? '' : 'is-bad'}>
              <time>{l.at}</time> {l.text}
            </li>
          ))}
          {!log.length && <li class="is-muted">Nothing yet.</li>}
        </ul>
      </section>
      <section class="cl-lists" aria-label="Late and asked for">
        <div class="cl-head">
          <h2>Late: {late.length}</h2>
          <button type="button" class="button button-small" disabled={!late.length} onClick={onLetters}>
            Print reminders…
          </button>
        </div>
        {late.length > 0 && (
          <table class="cl-table">
            <thead>
              <tr>
                <th>What</th>
                <th>Who</th>
                <th>Days</th>
                <th>
                  <span class="visually-hidden">Do</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {late.slice(0, 200).map((l) => (
                <tr key={l.loan.id}>
                  <td>{titleOf(l.item)}</td>
                  <td>
                    <button type="button" class="cl-link" onClick={() => setWho(l.person.id)}>
                      {l.person.name}
                    </button>
                  </td>
                  <td class="is-late">{l.days}</td>
                  <td>
                    <button
                      type="button"
                      class="button button-small"
                      onClick={() =>
                        attempt(async () => {
                          const r = reminder(
                            c,
                            l.person,
                            late.filter((x) => x.person.id === l.person.id),
                            (n) => money(c, n),
                          );
                          if (l.person.mail) await openLink(`mailto:${encodeURIComponent(l.person.mail)}?subject=${encodeURIComponent(r.subject)}&body=${encodeURIComponent(r.text)}`);
                          else {
                            await copyText(`${r.subject}\n\n${r.text}`);
                            notify('The reminder is copied: no e-mail address is written down.');
                          }
                        })
                      }
                    >
                      {l.person.mail ? 'Write' : 'Copy'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <h2>Asked for: {wishes.length}</h2>
        {wishes.length > 0 && (
          <ul class="cl-wishes">
            {wishes.map((w) => {
              const i = itemById(c).get(w.item);
              const p = personById(c).get(w.person);
              return (
                <li key={w.id}>
                  <button type="button" class="cl-link" onClick={() => i && onOpen(i.id)}>
                    {i ? titleOf(i) : 'No longer here'}
                  </button>
                  <span>
                    {p?.name ?? w.name}
                    {w.contact && `, ${w.contact}`}. {w.state === 'ready' ? `Kept until ${w.until}: ${copyById(c).get(w.copy ?? '')?.copy.number ?? ''}` : `Waiting since ${w.at.slice(0, 10)}`}
                    {w.text && <em> “{w.text}”</em>}
                  </span>
                  <span class="cl-buttons">
                    {!p && (
                      <button type="button" class="button button-small" onClick={() => desk.edit('Request done', (x) => endWish(x, w.id, 'done'))}>
                        Done
                      </button>
                    )}
                    <button type="button" class="button button-small" onClick={() => desk.edit('Request ended', (x) => endWish(x, w.id))}>
                      Take off
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {question && (
        <Dialog
          title={name(question.found)}
          onClose={() => setQuestion(null)}
          actions={
            <>
              <button type="button" class="button" onClick={() => setQuestion(null)}>
                Do not lend it
              </button>
              <button
                type="button"
                class="button button-primary"
                onClick={() => {
                  setQuestion(null);
                  give(question.found, question.person);
                }}
              >
                Lend it all the same
              </button>
            </>
          }
        >
          <ul>
            {question.why.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Dialog>
      )}
    </div>
  );
}
export { keptFor };
