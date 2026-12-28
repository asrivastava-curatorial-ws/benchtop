/** Collection Studio's members and the rules for each group. */
import { useState } from 'preact/hooks';
import { groupOf, loansOf, owed } from '../../lib/collection/lending';
import { copyById, type Group, type Loan, newId, nextNumber, type Person, plain, titleOf, today } from '../../lib/collection/model';
import { money, PersonCard } from './_cl-lend';
import type { Desk } from './_cl-state';
import { Sure } from './_shared';
import { Num, Pick } from './_studio';

export function newPerson(desk: Desk): string {
  const id = newId();
  desk.edit('New member', (c) => ({
    ...c,
    people: [
      ...c.people,
      {
        id,
        number: nextNumber(
          c.settings.numbers.person,
          c.people.map((p) => p.number),
        ),
        name: '',
        group: c.groups[0]?.id ?? '',
        joined: today(),
      },
    ],
  }));
  return id;
}

function Rules({ desk }: { desk: Desk }) {
  const set = (id: string, patch: Partial<Group>) => desk.edit('Rules', (c) => ({ ...c, groups: c.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)) }), `rule${id}${Object.keys(patch)[0]}`);
  return (
    <div class="cl-rules">
      {desk.c.groups.map((g) => (
        <fieldset key={g.id}>
          <legend>{g.name}</legend>
          <label class="cl-under is-wide">
            <span>Name</span>
            <input class="input" value={g.name} onInput={(e) => set(g.id, { name: e.currentTarget.value })} />
          </label>
          <Num label="Days" value={g.days} min={1} max={3650} onChange={(days) => set(g.id, { days })} />
          <Num label="Things at once" value={g.most} min={0} max={9999} onChange={(most) => set(g.id, { most })} />
          <Num label="Renewals" value={g.renewals} min={0} max={99} onChange={(renewals) => set(g.id, { renewals })} />
          <Num label={`${desk.c.settings.currency} for a day late`} value={g.fine} min={0} max={99999} step={0.5} onChange={(fine) => set(g.id, { fine })} />
          <Num label="Days without charge" value={g.grace} min={0} max={365} onChange={(grace) => set(g.id, { grace })} />
          {!desk.c.people.some((p) => p.group === g.id) && desk.c.groups.length > 1 && (
            <button type="button" class="button button-small" onClick={() => desk.edit('Take out a group', (c) => ({ ...c, groups: c.groups.filter((x) => x.id !== g.id) }))}>
              Take out
            </button>
          )}
        </fieldset>
      ))}
      <button
        type="button"
        class="button"
        onClick={() => desk.edit('New group', (c) => ({ ...c, groups: [...c.groups, { id: newId(), name: 'New group', days: 14, most: 3, renewals: 1, fine: 0, grace: 0 }] }))}
      >
        Another group
      </button>
    </div>
  );
}

export function PeopleView({
  desk,
  at,
  onAt,
  onPrint,
  onCards,
}: {
  desk: Desk;
  at: string;
  onAt: (id: string) => void;
  onPrint: (loans: readonly Loan[]) => void;
  onCards: (people: readonly Person[]) => void;
}) {
  const c = desk.c;
  const [q, setQ] = useState('');
  const [rules, setRules] = useState(false);
  const list = c.people.filter((p) => plain(`${p.name} ${p.number} ${p.mail ?? ''} ${p.phone ?? ''} ${groupOf(c, p).name}`).includes(plain(q.trim()))).sort((a, b) => a.name.localeCompare(b.name));
  const person = c.people.find((p) => p.id === at);
  const set = (patch: Partial<Person>) => desk.edit('Member', (x) => ({ ...x, people: x.people.map((p) => (p.id === at ? { ...p, ...patch } : p)) }), `person${at}${Object.keys(patch)[0]}`);
  const past = person ? c.loans.filter((l) => l.person === person.id && l.back).slice(-200) : [];
  const text = (label: string, key: 'name' | 'number' | 'mail' | 'phone' | 'until' | 'blocked' | 'joined', type: 'text' | 'date' | 'email' | 'tel' = 'text') => (
    <label class="cl-under">
      <span>{label}</span>
      <input class="input" {...({ type } as { type: 'text' })} value={person?.[key] ?? ''} onInput={(e) => set({ [key]: e.currentTarget.value })} onBlur={() => desk.settle()} />
    </label>
  );
  return (
    <div class="cl-people">
      <section class="cl-middle" aria-label="Members">
        <div class="cl-find">
          <label>
            <span class="visually-hidden">Search the members</span>
            <input class="input" type="search" placeholder={`Search ${c.people.length} members`} value={q} onInput={(e) => setQ(e.currentTarget.value)} />
          </label>
          <button type="button" class="button button-primary" onClick={() => onAt(newPerson(desk))}>
            New member
          </button>
          <button type="button" class="button" disabled={!list.length} onClick={() => onCards(q.trim() ? list : c.people)}>
            Cards…
          </button>
          <button type="button" class="button" aria-pressed={rules} onClick={() => setRules(!rules)}>
            Rules
          </button>
        </div>
        {rules ? (
          <Rules desk={desk} />
        ) : (
          <div class="cl-scroll">
            <table class="cl-table is-pick">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Number</th>
                  <th>Group</th>
                  <th>Has</th>
                  <th>Owes</th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, 500).map((p) => {
                  const o = owed(c, p.id);
                  return (
                    <tr key={p.id} class={p.id === at ? 'is-open' : ''}>
                      <td>
                        <button type="button" class="cl-link" aria-pressed={p.id === at} onClick={() => onAt(p.id)}>
                          {p.name || 'Without a name'}
                        </button>
                      </td>
                      <td>{p.number}</td>
                      <td>{groupOf(c, p).name}</td>
                      <td>{loansOf(c, p.id).length || ''}</td>
                      <td>{o ? money(c, o) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!c.people.length && <p class="is-muted">Members are the people and houses to whom things are lent.</p>}
          </div>
        )}
      </section>
      <section class="cl-record" aria-label="The member">
        {person ? (
          <div class="cl-open" key={person.id}>
            <PersonCard desk={desk} person={person} onPrint={onPrint} />
            <section class="cl-sec">
              <h3>Details</h3>
              <div class="cl-grid">
                {text('Name', 'name')}
                {text('Card number', 'number')}
                <Pick label="Group" value={person.group} options={c.groups.map((g) => [g.id, g.name] as const)} onChange={(group) => set({ group })} />
                {text('E-mail', 'mail', 'email')}
                {text('Phone', 'phone', 'tel')}
                {text('Member until', 'until', 'date')}
                {text('Joined', 'joined', 'date')}
                {text('Blocked, because', 'blocked')}
                <label class="cl-under is-wide">
                  <span>Address</span>
                  <textarea class="input" rows={3} value={person.address ?? ''} onInput={(e) => set({ address: e.currentTarget.value })} />
                </label>
                <label class="cl-under is-wide">
                  <span>Note</span>
                  <textarea class="input" rows={2} value={person.note ?? ''} onInput={(e) => set({ note: e.currentTarget.value })} />
                </label>
              </div>
              <div class="cl-buttons">
                <button type="button" class="button button-small" onClick={() => onCards([person])}>
                  Print the card…
                </button>
                <Sure
                  sure={loansOf(c, person.id).length ? 'Things are still out. Take this member out?' : 'Take this member out?'}
                  onConfirm={() =>
                    desk.edit('Take out a member', (x) => ({
                      ...x,
                      people: x.people.filter((p) => p.id !== person.id),
                      loans: x.loans.filter((l) => l.person !== person.id),
                      wishes: x.wishes.filter((w) => w.person !== person.id),
                      fees: x.fees.filter((f) => f.person !== person.id),
                    }))
                  }
                >
                  Take out
                </Sure>
              </div>
            </section>
            {past.length > 0 && (
              <details class="cl-sec">
                <summary>Loans before: {past.length}</summary>
                <ul class="cl-plain">
                  {[...past].reverse().map((l) => (
                    <li key={l.id}>
                      {l.out} to {l.back}: {titleOf(copyById(c).get(l.copy)?.item ?? { id: '', kind: '', values: { title: 'no longer here' }, copies: [], photos: [], made: '', changed: '' })}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        ) : (
          <p class="is-muted">{c.people.length ? 'Choose a member.' : ''}</p>
        )}
      </section>
    </div>
  );
}
