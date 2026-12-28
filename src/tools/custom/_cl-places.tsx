/** Collection Studio's places: where things are, moving them, counting them, and looking after them. */
import { useMemo, useState } from 'preact/hooks';
import {
  addDays,
  type Collection,
  type Count,
  changeCopy,
  countResult,
  dueChecks,
  EVENTS,
  type Found,
  findNumber,
  kindOf,
  moveCopies,
  newId,
  now,
  type Place,
  placePath,
  placesIn,
  placeTree,
  STATES,
  titleOf,
  today,
} from '../../lib/collection/model';
import { countReport, type Printed } from '../../lib/collection/print';
import { notify } from '../../ui/toast';
import { PlacePick } from './_cl-record';
import { beep, ScanField } from './_cl-scan';
import type { Desk } from './_cl-state';
import { Sure } from './_shared';
import { Pick, Tabs } from './_studio';

type Part = 'places' | 'move' | 'count' | 'care';
const holding = (c: Collection, id: string) => {
  const all = placesIn(c, id);
  return c.items.reduce((n, i) => n + i.copies.filter((x) => all.has(x.place)).length, 0);
};
const label = (f: Found) => `${titleOf(f.item)} (${f.copy.number})`;

function Places({ desk, onShow, onLabels }: { desk: Desk; onShow: (id: string) => void; onLabels: (places: readonly Place[]) => void }) {
  const c = desk.c;
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  const tree = placeTree(c);
  const set = (id: string, patch: Partial<Place>) => desk.edit('Place', (x) => ({ ...x, places: x.places.map((p) => (p.id === id ? { ...p, ...patch } : p)) }), `place${id}`);
  return (
    <div class="cl-narrow-page">
      <form
        class="cl-scan"
        onSubmit={(e) => {
          e.preventDefault();
          const names = name
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          if (names.length) desk.edit('New place', (x) => ({ ...x, places: [...x.places, ...names.map((n) => ({ id: newId(), name: n, in: parent }))] }));
          setName('');
        }}
      >
        <label>
          <span>New place; several with commas</span>
          <input class="input" placeholder="Case 1, Case 2, Case 3" value={name} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <Pick
          label="In"
          value={parent}
          options={[['', 'nothing: a building or a house'], ...tree.map(({ place, depth }) => [place.id, '\u00a0\u00a0'.repeat(depth) + place.name] as const)]}
          onChange={setParent}
        />
        <button type="submit" class="button button-primary">
          Add
        </button>
      </form>
      {tree.length > 0 ? (
        <table class="cl-table">
          <thead>
            <tr>
              <th>Place</th>
              <th>Holds</th>
              <th>
                <span class="visually-hidden">Do</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {tree.map(({ place, depth }) => {
              const n = holding(c, place.id);
              return (
                <tr key={place.id}>
                  <td style={{ paddingLeft: `${0.5 + depth * 1.4}rem` }}>
                    <input class="input" aria-label={`Name of ${place.name}`} value={place.name} onInput={(e) => set(place.id, { name: e.currentTarget.value })} onBlur={() => desk.settle()} />
                  </td>
                  <td>
                    <button type="button" class="cl-link" disabled={!n} onClick={() => onShow(place.id)}>
                      {n}
                    </button>
                  </td>
                  <td>
                    {!n && !c.places.some((p) => p.in === place.id) && (
                      <button
                        type="button"
                        class="icon-button"
                        aria-label={`Take out ${place.name}`}
                        onClick={() => desk.edit('Take out a place', (x) => ({ ...x, places: x.places.filter((p) => p.id !== place.id) }))}
                      >
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p class="is-muted">Write down the buildings, rooms, cases and shelves; then each thing can say where it is.</p>
      )}
      {tree.length > 0 && (
        <button type="button" class="button" onClick={() => onLabels(tree.map((t) => t.place))}>
          Labels for the places…
        </button>
      )}
    </div>
  );
}

/** Places have a number for their label too: the id, short enough for a code. */
export const placeCode = (p: Place): string => `PL-${p.id.slice(-7).toUpperCase()}`;
const placeOfCode = (c: Collection, text: string): Place | undefined => c.places.find((p) => placeCode(p) === text.trim().toUpperCase() || p.name.toLowerCase() === text.trim().toLowerCase());

function Move({ desk }: { desk: Desk }) {
  const c = desk.c;
  const [to, setTo] = useState('');
  const [why, setWhy] = useState('');
  const [done, setDone] = useState<readonly { text: string; good: boolean }[]>([]);
  const say = (good: boolean, text: string) => {
    beep(good);
    setDone((l) => [{ good, text }, ...l].slice(0, 100));
  };
  return (
    <div class="cl-narrow-page">
      <div class="cl-grid">
        <div class="cl-under">
          <span>Things now go to</span>
          <PlacePick desk={desk} value={to} onChange={setTo} label="Things now go to" />
        </div>
        <label class="cl-under">
          <span>Why, if it should be written down</span>
          <input class="input" value={why} onInput={(e) => setWhy(e.currentTarget.value)} />
        </label>
      </div>
      <ScanField
        keep
        label="Read each thing. The label of a place changes where they go."
        button="Move"
        onCode={(t) => {
          const p = placeOfCode(c, t);
          if (p) {
            setTo(p.id);
            return say(true, `Now to ${placePath(c, p.id)}`);
          }
          const f = findNumber(desk.c, t);
          if (!f) return say(false, `Nothing has the number ${t}.`);
          if (!to) return say(false, 'Choose first where the things go.');
          if (f.copy.place === to) return say(true, `${label(f)} was there already.`);
          desk.edit('Move', (x) => moveCopies(x, new Set([f.copy.id]), to, { by: x.settings.by, text: why.trim() }));
          say(true, `${label(f)}: ${placePath(c, f.copy.place) || 'nowhere'} → ${placePath(desk.c, to)}`);
        }}
      />
      {desk.picked.size > 0 && (
        <button
          type="button"
          class="button"
          disabled={!to}
          onClick={() => {
            const ids = new Set(desk.chosen.flatMap((i) => i.copies.map((x) => x.id)));
            desk.edit('Move', (x) => moveCopies(x, ids, to, { by: x.settings.by, text: why.trim() }));
            say(true, `${ids.size} things → ${placePath(desk.c, to)}`);
          }}
        >
          Move everything of the {desk.picked.size} records chosen in the list
        </button>
      )}
      <ul class="cl-log" aria-live="polite">
        {done.map((d, i) => (
          <li key={done.length - i} class={d.good ? '' : 'is-bad'}>
            {d.text}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Counts({ desk, onPrint, onOpen }: { desk: Desk; onPrint: (p: Printed) => void; onOpen: (id: string) => void }) {
  const c = desk.c;
  const [at, setAt] = useState(() => c.counts.find((x) => !x.to)?.id ?? '');
  const [name, setName] = useState(`Stock-taking ${today()}`);
  const [place, setPlace] = useState('');
  const [here, setHere] = useState('');
  const [last, setLast] = useState<{ good: boolean; text: string } | null>(null);
  const count = c.counts.find((x) => x.id === at);
  const result = useMemo(() => (count ? countResult(c, count) : null), [c, count]);
  const change = (f: (x: Count) => Count, key = '') => desk.edit('Stock-taking', (x) => ({ ...x, counts: x.counts.map((n) => (n.id === at ? f(n) : n)) }), key);
  const take = (t: string) => {
    const p = placeOfCode(c, t);
    if (p) {
      setHere(p.id);
      beep(true);
      return setLast({ good: true, text: `Now counting in ${placePath(c, p.id)}` });
    }
    if (!count) return;
    const f = findNumber(c, t);
    const twice = count.seen.some((s) => s.number.toLowerCase() === t.toLowerCase());
    beep(!!f && !twice);
    setLast({ good: !!f, text: f ? `${label(f)}${twice ? ' was counted already' : ''}` : `${t}: nobody knows this number` });
    if (!twice) change((x) => ({ ...x, seen: [...x.seen, { number: t, at: now(), ...(here ? { place: here } : {}) }] }), `count${count.id}`);
  };
  const lists: [string, readonly Found[]][] = result
    ? [
        ['Missing', result.missing],
        ['In another place than written down', result.elsewhere.map((x) => x.found)],
        ['Found although lent, missing or withdrawn', result.odd],
      ]
    : [];
  return (
    <div class="cl-narrow-page">
      {!count ? (
        <>
          <p>Read the code of everything on the shelves. In the end you see what is missing, what stands in the wrong place, and what nobody knows.</p>
          <div class="cl-grid">
            <label class="cl-under">
              <span>Name</span>
              <input class="input" value={name} onInput={(e) => setName(e.currentTarget.value)} />
            </label>
            <div class="cl-under">
              <span>Only in one place</span>
              <PlacePick desk={desk} value={place} onChange={setPlace} label="Only in one place" />
            </div>
          </div>
          <button
            type="button"
            class="button button-primary"
            onClick={() => {
              const id = newId();
              desk.edit('Stock-taking', (x) => ({ ...x, counts: [...x.counts, { id, name: name.trim() || 'Stock-taking', place, kinds: [...desk.kinds], from: now(), seen: [] }] }));
              setAt(id);
            }}
          >
            Start counting
          </button>
          {desk.kinds.size > 0 && <p class="is-muted">Only {[...desk.kinds].map((k) => kindOf(c, k).many.toLowerCase()).join(', ')}: the kinds chosen in the list.</p>}
          {c.counts.length > 0 && (
            <>
              <h3>Before</h3>
              <ul class="cl-plain">
                {[...c.counts].reverse().map((x) => (
                  <li key={x.id}>
                    <button type="button" class="cl-link" onClick={() => setAt(x.id)}>
                      {x.name}
                    </button>{' '}
                    {x.seen.length} read, {x.to ? `ended on ${x.to.slice(0, 10)}` : 'still open'}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        result && (
          <>
            <div class="cl-head">
              <h2>
                {count.name}
                {count.place && <small> in {placePath(c, count.place)}</small>}
              </h2>
              <button type="button" class="button button-small" onClick={() => setAt('')}>
                All stock-takings
              </button>
            </div>
            {!count.to && <ScanField keep label="Read each thing; the label of a place says where you are" button="Count" onCode={take} />}
            {last && (
              <p class={`cl-last${last.good ? '' : ' is-bad'}`} role="status">
                {last.text}
              </p>
            )}
            <dl class="cl-facts">
              {(
                [
                  ['Found', result.found.length],
                  ['Missing', result.missing.length],
                  ['Other place', result.elsewhere.length],
                  ['Lent', result.lent.length],
                  ['Unknown', result.unknown.length],
                ] as const
              ).map(([k, n]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{n}</dd>
                </div>
              ))}
            </dl>
            <div class="cl-buttons">
              <button type="button" class="button" onClick={() => onPrint(countReport(c, count.name, result))}>
                Print the result…
              </button>
              <button
                type="button"
                class="button"
                disabled={!result.elsewhere.length}
                onClick={() => {
                  const by = new Map<string, Set<string>>();
                  for (const x of result.elsewhere) by.set(x.place, (by.get(x.place) ?? new Set()).add(x.found.copy.id));
                  desk.edit('Correct the places', (x) => [...by].reduce((n, [p, ids]) => moveCopies(n, ids, p, { by: n.settings.by, text: count.name }), x));
                }}
              >
                Write the places down as found
              </button>
              <Sure
                sure={`Write ${result.missing.length} things down as missing?`}
                onConfirm={() => {
                  const n = result.missing.length;
                  desk.edit('Missing', (x) =>
                    result.missing.reduce(
                      (y, f) => ({
                        ...changeCopy(y, f.copy.id, (z) => ({ ...z, state: 'missing' as const })),
                        events: [...y.events, { id: newId(), copy: f.copy.id, at: now(), what: 'state' as const, text: `${STATES.missing}: ${count.name}` }],
                      }),
                      x,
                    ),
                  );
                  notify(`${n} things are written down as missing.`);
                }}
              >
                Write the missing down
              </Sure>
              {!count.to && (
                <button type="button" class="button" onClick={() => change((x) => ({ ...x, to: now() }))}>
                  End
                </button>
              )}
            </div>
            {lists.map(
              ([title, list]) =>
                list.length > 0 && (
                  <details key={title} class="cl-sec" open={list.length < 30}>
                    <summary>
                      {title}: {list.length}
                    </summary>
                    <ul class="cl-plain">
                      {list.slice(0, 500).map((f) => (
                        <li key={f.copy.id}>
                          <button type="button" class="cl-link" onClick={() => onOpen(f.item.id)}>
                            {label(f)}
                          </button>{' '}
                          {placePath(c, f.copy.place)}
                        </li>
                      ))}
                    </ul>
                  </details>
                ),
            )}
            {result.unknown.length > 0 && (
              <p>
                <strong>Nobody knows:</strong> {result.unknown.join(', ')}
              </p>
            )}
          </>
        )
      )}
    </div>
  );
}

function Care({ desk, onOpen }: { desk: Desk; onOpen: (id: string) => void }) {
  const c = desk.c;
  const [ahead, setAhead] = useState('7');
  const due = useMemo(() => dueChecks(c, addDays(today(), Number(ahead))), [c, ahead]);
  const ill = useMemo(() => c.items.flatMap((item) => item.copies.filter((copy) => copy.state === 'repair' || copy.state === 'missing').map((copy) => ({ item, copy }))), [c.items]);
  return (
    <div class="cl-narrow-page">
      <div class="cl-head">
        <h2>To look at: {due.length}</h2>
        <Pick
          label="Up to"
          value={ahead}
          options={[
            ['0', 'today'],
            ['7', 'a week from now'],
            ['30', 'a month from now'],
            ['90', 'three months from now'],
            ['365', 'a year from now'],
          ]}
          onChange={setAhead}
        />
      </div>
      {due.length > 0 ? (
        <table class="cl-table">
          <thead>
            <tr>
              <th>Due</th>
              <th>What</th>
              <th>Place</th>
              <th>Last time</th>
              <th>
                <span class="visually-hidden">Do</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {due.slice(0, 300).map((d) => (
              <tr key={d.copy.id}>
                <td class={d.due < today() ? 'is-late' : ''}>{d.due}</td>
                <td>
                  <button type="button" class="cl-link" onClick={() => onOpen(d.item.id)}>
                    {label(d)}
                  </button>
                </td>
                <td>{placePath(c, d.copy.place)}</td>
                <td>{d.last ? `${d.last.at.slice(0, 10)}, ${EVENTS[d.last.what].toLowerCase()}${d.last.condition ? `, ${d.last.condition.toLowerCase()}` : ''}` : 'never'}</td>
                <td>
                  <button
                    type="button"
                    class="button button-small"
                    onClick={() =>
                      desk.edit('Looked at', (x) => ({
                        ...x,
                        events: [
                          ...x.events,
                          {
                            id: newId(),
                            copy: d.copy.id,
                            at: now(),
                            what: kindOf(x, d.item.kind).id === 'exhibit' ? ('upkeep' as const) : ('checked' as const),
                            text: 'In order',
                            ...(x.settings.by ? { by: x.settings.by } : {}),
                          },
                        ],
                      }))
                    }
                  >
                    In order
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p class="is-muted">Nothing. An exhibit is due by its days between checks, everything else by the day written in its last check.</p>
      )}
      <h2>Being repaired or missing: {ill.length}</h2>
      <ul class="cl-plain">
        {ill.slice(0, 300).map((f) => (
          <li key={f.copy.id}>
            <button type="button" class="cl-link" onClick={() => onOpen(f.item.id)}>
              {label(f)}
            </button>{' '}
            {STATES[f.copy.state].toLowerCase()}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PlacesView({
  desk,
  onShow,
  onOpen,
  onPrint,
  onLabels,
}: {
  desk: Desk;
  onShow: (place: string) => void;
  onOpen: (item: string) => void;
  onPrint: (p: Printed) => void;
  onLabels: (places: readonly Place[]) => void;
}) {
  const [part, setPart] = useState<Part>('places');
  return (
    <div class="cl-page">
      <Tabs
        label="Places and care"
        value={part}
        onChange={setPart}
        items={[
          ['places', 'Places'],
          ['move', 'Move things'],
          ['count', 'Stock-taking'],
          ['care', 'Care'],
        ]}
      />
      {part === 'places' ? (
        <Places desk={desk} onShow={onShow} onLabels={onLabels} />
      ) : part === 'move' ? (
        <Move desk={desk} />
      ) : part === 'count' ? (
        <Counts desk={desk} onPrint={onPrint} onOpen={onOpen} />
      ) : (
        <Care desk={desk} onOpen={onOpen} />
      )}
    </div>
  );
}
