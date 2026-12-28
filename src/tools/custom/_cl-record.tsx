/** One record of the Collection Studio: its fields, pictures, copies and history. */
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { type Field, LANGUAGES, languageCode, languageName } from '../../lib/collection/kinds';
import { fromMarc, marcText, readMarcText, toMarc } from '../../lib/collection/marc';
import {
  CONDITIONS,
  type Copy,
  callNumber,
  changeCopy,
  changeItem,
  copyNumbers,
  EVENTS,
  type EventKind,
  eventsOf,
  fieldOf,
  findNumber,
  type Item,
  isList,
  kindOf,
  listOf,
  loansOut,
  moveCopies,
  newCopy,
  newId,
  nextNumber,
  now,
  personById,
  placeFromPath,
  placePath,
  placeTree,
  readValue,
  STATES,
  type State,
  textOf,
  titleOf,
  today,
  valuesOf,
  withValue,
} from '../../lib/collection/model';
import { pickFiles } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { type Desk, keepPhoto, photoUrl, readPhoto } from './_cl-state';
import { Sure } from './_shared';
import { Check, Dialog, Pick } from './_studio';

/** Text that is written into the record when the field is left. */
function Written({
  label,
  value,
  onChange,
  type = 'text',
  rows,
  list,
  help,
  id,
}: {
  label: string;
  value: string;
  onChange: (t: string) => void;
  type?: 'text' | 'date' | 'number';
  rows?: number;
  list?: string;
  help?: string;
  id?: string;
}) {
  const [text, setText] = useState(value);
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current) setText(value);
  }, [value]);
  const leave = () => {
    if (!typed.current) return;
    typed.current = false;
    if (text !== value) onChange(text);
  };
  const latest = useRef(leave);
  latest.current = leave;
  // What was typed is not lost when another record is opened.
  useEffect(() => () => latest.current(), []);
  const common = {
    id,
    class: 'input',
    value: text,
    'aria-label': label,
    onInput: (e: { currentTarget: { value: string } }) => {
      typed.current = true;
      setText(e.currentTarget.value);
    },
    onBlur: leave,
  };
  return (
    <>
      {rows ? <textarea {...common} rows={rows} /> : <input {...common} {...({ type } as { type: 'text' })} list={list} onKeyDown={(e) => e.key === 'Enter' && leave()} />}
      {help && <small>{help}</small>}
    </>
  );
}

function FieldRow({ desk, item, field }: { desk: Desk; item: Item; field: Field }) {
  const v = item.values[field.id];
  const list = useId();
  const suggest = field.type === 'text' || field.type === 'list' || field.type === 'people';
  const known = suggest && field.id !== 'title' && field.id !== 'subtitle' ? valuesOf(desk.c, field.id) : [];
  const set = (t: string) => {
    const next =
      field.type === 'language'
        ? t
            .split(/[\n,;]/)
            .map(languageCode)
            .filter(Boolean)
        : readValue(field, t);
    desk.edit(field.label, (c) => changeItem(c, item.id, (i) => withValue(i, field.id, next)));
  };
  const text = field.type === 'language' ? listOf(v).map(languageName).join(', ') : textOf(v, '\n');
  const many = isList(field) && field.type !== 'language';
  return (
    <div class={`cl-field${many || field.type === 'long' ? ' is-tall' : ''}`}>
      <span class="cl-label">
        {field.label}
        {field.own && (
          <abbr title="Only for the staff: not in the catalogue for visitors" class="cl-own">
            {' '}
            staff
          </abbr>
        )}
      </span>
      <div>
        {field.type === 'choice' ? (
          <>
            <Written label={field.label} value={text} onChange={set} list={list} />
            <datalist id={list}>
              {field.options?.map((o) => (
                <option key={o} value={o} />
              ))}
            </datalist>
          </>
        ) : many ? (
          <Many
            label={field.label}
            values={listOf(v)}
            known={known.map((k) => k.value)}
            help={field.help}
            onChange={(next) => desk.edit(field.label, (c) => changeItem(c, item.id, (i) => withValue(i, field.id, next)))}
          />
        ) : (
          <>
            <Written
              label={field.label}
              value={text}
              onChange={set}
              rows={field.type === 'long' ? Math.min(12, Math.max(3, Math.ceil(text.length / 60))) : undefined}
              type={field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text'}
              list={known.length || field.type === 'language' ? list : undefined}
              help={field.help}
            />
            {field.type === 'language' ? (
              <datalist id={list}>
                {Object.values(LANGUAGES).map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            ) : (
              known.length > 0 && (
                <datalist id={list}>
                  {known.slice(0, 2000).map((k) => (
                    <option key={k.value} value={k.value} />
                  ))}
                </datalist>
              )
            )}
          </>
        )}
      </div>
    </div>
  );
}
/** Several names or words, each in a line of its own. */
function Many({ label, values, known, help, onChange }: { label: string; values: readonly string[]; known: readonly string[]; help?: string; onChange: (v: readonly string[]) => void }) {
  const list = useId();
  const add = useRef<HTMLInputElement>(null);
  const put = () => {
    const t = add.current?.value.trim() ?? '';
    if (add.current) add.current.value = '';
    if (t && !values.includes(t)) onChange([...values, t]);
  };
  return (
    <div class="cl-many">
      {values.map((v, i) => (
        <span key={`${i}-${v}`} class="cl-one">
          <Written label={`${label} ${i + 1}`} value={v} list={list} onChange={(t) => onChange(t.trim() ? values.map((x, n) => (n === i ? t.trim() : x)) : values.filter((_, n) => n !== i))} />
          <button type="button" class="icon-button" aria-label={`Take out ${v}`} onClick={() => onChange(values.filter((_, n) => n !== i))}>
            ×
          </button>
        </span>
      ))}
      <input
        ref={add}
        class="input"
        aria-label={values.length ? `Another: ${label.toLowerCase()}` : label}
        placeholder={values.length ? 'Another one' : ''}
        list={list}
        onBlur={put}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          put();
          setTimeout(() => add.current?.focus());
        }}
      />
      <datalist id={list}>
        {known.slice(0, 2000).map((k) => (
          <option key={k} value={k} />
        ))}
      </datalist>
      {help && <small>{help}</small>}
    </div>
  );
}

export function Picture({ id, alt, class: cls }: { id: string; alt: string; class?: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let live = true;
    void photoUrl(id).then((u) => live && setSrc(u));
    return () => {
      live = false;
    };
  }, [id]);
  return src ? <img src={src} alt={alt} class={cls} /> : <span class={cls} />;
}
export async function addPhotos(desk: Desk, item: string, files: readonly File[]): Promise<void> {
  const made: { id: string; name: string }[] = [];
  for (const f of files) {
    const id = newId();
    await keepPhoto(id, await readPhoto(f));
    made.push({ id, name: f.name });
  }
  if (made.length) desk.edit('Pictures', (c) => changeItem(c, item, (i) => ({ ...i, photos: [...i.photos, ...made] })));
}
function Photos({ desk, item }: { desk: Desk; item: Item }) {
  const [large, setLarge] = useState<string | null>(null);
  const change = (f: (p: Item['photos']) => Item['photos'], key = '') => desk.edit('Pictures', (c) => changeItem(c, item.id, (i) => ({ ...i, photos: f(i.photos) })), key);
  const open = item.photos.find((p) => p.id === large);
  return (
    <section class="cl-sec">
      <h3>Pictures</h3>
      <div class="cl-photos">
        {item.photos.map((p) => (
          <button key={p.id} type="button" class="cl-photo" aria-label={`Picture: ${p.note || p.name}`} onClick={() => setLarge(p.id)}>
            <Picture id={p.id} alt="" />
          </button>
        ))}
        <button type="button" class="button" onClick={() => attempt(async () => addPhotos(desk, item.id, await pickFiles('image/*')))}>
          Add pictures…
        </button>
      </div>
      {open && (
        <Dialog
          title={open.note || open.name}
          onClose={() => setLarge(null)}
          wide
          actions={
            <>
              <button type="button" class="button" disabled={item.photos[0].id === open.id} onClick={() => change((all) => [open, ...all.filter((x) => x.id !== open.id)])}>
                Show first
              </button>
              <button
                type="button"
                class="button"
                onClick={() => {
                  setLarge(null);
                  change((all) => all.filter((x) => x.id !== open.id));
                }}
              >
                Take out
              </button>
            </>
          }
        >
          <Picture id={open.id} alt={open.note || open.name} class="cl-large" />
          <div class="cl-under">
            <span>What it shows</span>
            <Written label="What it shows" value={open.note ?? ''} onChange={(t) => change((all) => all.map((x) => (x.id === open.id ? { ...x, note: t.trim() } : x)))} />
          </div>
          <Check label="Only for the staff" on={!!open.own} onChange={(on) => change((all) => all.map((x) => (x.id === open.id ? { ...x, own: on } : x)))} />
        </Dialog>
      )}
    </section>
  );
}

/** Choosing a place, or writing a new one as "Gallery 2 › Case 3". */
export function PlacePick({ desk, value, onChange, label = 'Place' }: { desk: Desk; value: string; onChange: (id: string) => void; label?: string }) {
  const [asking, setAsking] = useState(false);
  const [text, setText] = useState('');
  const tree = placeTree(desk.c);
  const make = () => {
    let id = '';
    if (text.trim())
      desk.edit('New place', (c) => {
        const r = placeFromPath(c, text);
        id = r.id;
        return r.collection;
      });
    setAsking(false);
    setText('');
    if (id) onChange(id);
  };
  return asking ? (
    <span class="cl-place">
      <input
        class="input"
        aria-label={`${label}, new`}
        placeholder="Gallery 2 › Case 3"
        value={text}
        ref={(e) => e?.focus()}
        onInput={(e) => setText(e.currentTarget.value)}
        onBlur={make}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            make();
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            setAsking(false);
          }
        }}
      />
    </span>
  ) : (
    <select class="select" aria-label={label} value={value} onChange={(e) => (e.currentTarget.value === '+' ? setAsking(true) : onChange(e.currentTarget.value))}>
      <option value="">No place</option>
      {tree.map(({ place, depth }) => (
        <option key={place.id} value={place.id}>
          {'\u00a0\u00a0'.repeat(depth) + place.name}
        </option>
      ))}
      <option value="+">New place…</option>
    </select>
  );
}

const EVENT_CHOICES = Object.entries(EVENTS).filter(([k]) => k !== 'moved' && k !== 'state') as [EventKind, string][];
function CopyCard({ desk, item, copy, library, alone }: { desk: Desk; item: Item; copy: Copy; library: boolean; alone: boolean }) {
  const [writing, setWriting] = useState(false);
  const [what, setWhat] = useState<EventKind>(library ? 'note' : 'checked');
  const [text, setText] = useState('');
  const [condition, setCondition] = useState('Good');
  const [next, setNext] = useState('');
  const loan = loansOut(desk.c).get(copy.id);
  const history = eventsOf(desk.c, copy.id);
  const [all, setAll] = useState(false);
  const set = (name: string, patch: Partial<Copy>) => desk.edit(name, (c) => changeCopy(c, copy.id, (x) => ({ ...x, ...patch })));
  const setNumber = (t: string) => {
    const taken = findNumber(desk.c, t);
    if (t.trim() && taken && taken.copy.id !== copy.id) notify(`${t} is already the number of ${titleOf(taken.item)}.`);
    else set('Number', { number: t.trim() });
    desk.tell();
  };
  const setState = (state: State) =>
    desk.edit('State', (c) => ({
      ...changeCopy(c, copy.id, (x) => ({ ...x, state })),
      events: [...c.events, { id: newId(), copy: copy.id, at: now(), what: 'state' as const, text: STATES[state], ...(c.settings.by ? { by: c.settings.by } : {}) }],
    }));
  const row = (label: string, key: 'call' | 'part' | 'from' | 'bill' | 'price' | 'note') => (
    <div class="cl-under">
      <span>{label}</span>
      <Written label={label} value={copy[key] ?? ''} onChange={(t) => set(label, { [key]: t.trim() || undefined })} />
    </div>
  );
  return (
    <div class="cl-copy">
      <div class="cl-copy-top">
        <div class="cl-under">
          <span>Number</span>
          <Written label="Number" value={copy.number} onChange={setNumber} />
        </div>
        <div class="cl-under">
          <span>Place</span>
          <PlacePick desk={desk} value={copy.place} onChange={(id) => desk.edit('Place', (c) => moveCopies(c, new Set([copy.id]), id, { by: c.settings.by }))} />
        </div>
        <Pick label="State" value={copy.state} options={Object.entries(STATES) as [State, string][]} onChange={setState} />
      </div>
      {loan && (
        <p class="cl-lent">
          Lent to {personById(desk.c).get(loan.person)?.name ?? 'someone'} since {loan.out}, due on {loan.due}.{loan.purpose ? ` ${loan.purpose}` : ''}
        </p>
      )}
      <details>
        <summary>More about this {library ? 'copy' : 'object'}</summary>
        <div class="cl-grid">
          {library && row('Call number', 'call')}
          {library && row('Volume or issue', 'part')}
          <div class="cl-under">
            <span>Acquired on</span>
            <Written label="Acquired on" type="date" value={copy.got ?? ''} onChange={(t) => set('Acquired on', { got: t || undefined })} />
          </div>
          {library && row('Supplier or giver', 'from')}
          {library && row('Bill', 'bill')}
          {library && row('Price', 'price')}
          {row('Note', 'note')}
        </div>
        {library && (
          <div class="cl-buttons">
            <button type="button" class="button button-small" onClick={() => set('Call number', { call: callNumber(desk.c.settings.call, item) })}>
              Make the call number
            </button>
            <Check label="Not to be lent" on={!!copy.stays} onChange={(on) => set('Not to be lent', { stays: on || undefined })} />
          </div>
        )}
        {!alone && (
          <Sure
            sure={`Take out ${copy.number || 'this copy'}?`}
            onConfirm={() => desk.edit('Take out a copy', (c) => changeItem(c, item.id, (i) => ({ ...i, copies: i.copies.filter((x) => x.id !== copy.id) })))}
          >
            Take this copy out
          </Sure>
        )}
      </details>
      <div class="cl-history">
        <div class="cl-history-top">
          <h4>History</h4>
          <button type="button" class="button button-small" onClick={() => setWriting(!writing)} aria-expanded={writing}>
            Write down…
          </button>
        </div>
        {writing && (
          <form
            class="cl-event"
            onSubmit={(e) => {
              e.preventDefault();
              desk.edit(EVENTS[what], (c) => ({
                ...c,
                events: [
                  ...c.events,
                  {
                    id: newId(),
                    copy: copy.id,
                    at: now(),
                    what,
                    ...(text.trim() ? { text: text.trim() } : {}),
                    ...(what === 'checked' ? { condition } : {}),
                    ...(next ? { next } : {}),
                    ...(c.settings.by ? { by: c.settings.by } : {}),
                  },
                ],
              }));
              setText('');
              setNext('');
              setWriting(false);
            }}
          >
            <Pick label="What" value={what} options={EVENT_CHOICES} onChange={setWhat} />
            {what === 'checked' && <Pick label="Condition" value={condition} options={CONDITIONS.map((x) => [x, x] as const)} onChange={setCondition} />}
            <label class="cl-under is-wide">
              <span>What was seen or done</span>
              <textarea class="input" rows={3} value={text} onInput={(e) => setText(e.currentTarget.value)} />
            </label>
            {what !== 'note' && (
              <label class="cl-under">
                <span>Look again on</span>
                <input class="input" type="date" value={next} min={today()} onInput={(e) => setNext(e.currentTarget.value)} />
              </label>
            )}
            <button type="submit" class="button button-primary">
              Add to the history
            </button>
          </form>
        )}
        <ul>
          {history.slice(0, all ? 500 : 4).map((h) => (
            <li key={h.id}>
              <time dateTime={h.at}>{h.at.slice(0, 10)}</time>
              <span>
                <strong>{EVENTS[h.what]}</strong>
                {h.what === 'moved' && ` from ${placePath(desk.c, h.from ?? '') || 'nowhere'} to ${placePath(desk.c, h.to ?? '') || 'nowhere'}`}
                {h.condition && `: ${h.condition.toLowerCase()}`}
                {h.text && `. ${h.text}`}
                {h.next && ` Look again on ${h.next}.`}
                {h.by && <small> {h.by}</small>}
              </span>
            </li>
          ))}
          {!history.length && <li class="is-muted">Nothing is written down yet.</li>}
        </ul>
        {history.length > 4 && (
          <button type="button" class="button button-small" onClick={() => setAll(!all)}>
            {all ? 'Show less' : `Show all ${history.length}`}
          </button>
        )}
      </div>
    </div>
  );
}

/** The record as librarians exchange it, to be read and changed as text. */
function MarcDialog({ desk, item, onClose }: { desk: Desk; item: Item; onClose: () => void }) {
  const [text, setText] = useState(() => marcText(toMarc(desk.c, item)));
  const { records, problems } = useMemo(() => readMarcText(text), [text]);
  const save = () => {
    const made = fromMarc(records[0], desk.c.kinds);
    desk.edit('MARC record', (c) => changeItem(c, item.id, (i) => ({ ...i, kind: kindOf(c, made.kind).side === 'library' ? made.kind : i.kind, values: { ...made.values }, marc: made.marc })));
    onClose();
  };
  return (
    <Dialog
      title="MARC 21"
      onClose={onClose}
      wide
      actions={
        <button type="button" class="button button-primary" disabled={!records.length || problems.length > 0} onClick={save}>
          Take these fields
        </button>
      }
    >
      <p class="is-muted">
        Each line is a field: its number, two indicators (a backslash is an empty one), and subfields that begin with $ and a letter. Copies (952) are changed in the record, not here.
      </p>
      <textarea class="input input-mono cl-marc" aria-label="MARC fields" spellcheck={false} rows={18} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      {problems.slice(0, 4).map((p) => (
        <p key={p} class="tool-error" role="alert">
          {p}
        </p>
      ))}
    </Dialog>
  );
}

export function RecordView({ desk, item }: { desk: Desk; item: Item }) {
  const kind = kindOf(desk.c, item.kind);
  const library = kind.side === 'library';
  const [marc, setMarc] = useState(false);
  const groups = [...new Set(kind.fields.map((f) => f.group))];
  const addCopy = () =>
    desk.edit(library ? 'New copy' : 'New part', (c) => {
      const number = nextNumber(library ? c.settings.numbers.library : c.settings.numbers.museum, copyNumbers(c.items));
      const like = item.copies.at(-1);
      return changeItem(c, item.id, (i) => ({
        ...i,
        copies: [
          ...i.copies,
          newCopy(number, { place: like?.place ?? '', got: today(), ...(like?.call ? { call: like.call } : library && textOf(i.values.class) ? { call: callNumber(c.settings.call, i) } : {}) }),
        ],
      }));
    });
  const lost = Object.keys(item.values).filter((k) => !fieldOf(kind, k));
  return (
    <div
      class="cl-open"
      onDragOver={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void attempt(() => addPhotos(desk, item.id, files));
      }}
    >
      <header>
        <h2>{titleOf(item)}</h2>
        <div class="cl-buttons">
          <Pick
            label="Kind"
            value={item.kind}
            options={desk.c.kinds.filter((k) => k.side === kind.side || !item.copies.length).map((k) => [k.id, k.name] as const)}
            onChange={(k) => desk.edit('Kind', (c) => changeItem(c, item.id, (i) => ({ ...i, kind: k })))}
          />
          <Check
            label="In the catalogue for visitors"
            on={!item.hidden}
            onChange={(on) => desk.edit('Catalogue for visitors', (c) => changeItem(c, item.id, (i) => ({ ...i, hidden: on ? undefined : true })))}
          />
          {library && (
            <button type="button" class="button button-small" onClick={() => setMarc(true)}>
              MARC…
            </button>
          )}
        </div>
      </header>
      {groups.map((g, n) => (
        <section class="cl-sec" key={g}>
          <h3>{g}</h3>
          {kind.fields
            .filter((f) => f.group === g)
            .map((f) => (
              <FieldRow key={f.id} desk={desk} item={item} field={f} />
            ))}
          {n === groups.length - 1 &&
            lost.map((k) => (
              <div class="cl-field" key={k}>
                <span class="cl-label is-muted">{desk.c.kinds.flatMap((x) => x.fields).find((f) => f.id === k)?.label ?? k}</span>
                <div>
                  {textOf(item.values[k])}{' '}
                  <button type="button" class="button button-small" onClick={() => desk.edit('Take out a field', (c) => changeItem(c, item.id, (i) => withValue(i, k, '')))}>
                    Take out
                  </button>
                </div>
              </div>
            ))}
        </section>
      ))}
      <Photos desk={desk} item={item} />
      <section class="cl-sec">
        <h3>{library ? (item.copies.length === 1 ? 'Copy' : `Copies: ${item.copies.length}`) : 'Number and place'}</h3>
        {item.copies.map((x) => (
          <CopyCard key={x.id} desk={desk} item={item} copy={x} library={library} alone={!library && item.copies.length === 1} />
        ))}
        {(library || !item.copies.length) && (
          <button type="button" class="button" onClick={addCopy}>
            {library ? 'Add a copy' : 'Give it a number'}
          </button>
        )}
      </section>
      {marc && <MarcDialog desk={desk} item={item} onClose={() => setMarc(false)} />}
    </div>
  );
}
