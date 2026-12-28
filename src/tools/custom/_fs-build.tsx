/** Building a form: the list of questions, the form as people will see it, and everything about the chosen question. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { answers, type Choice, type Form, KINDS, type Kind, kindInfo, newId, type Question, type Rule } from '../../lib/form/model';
import { onColour } from '../../lib/form/page';
import { LANGUAGE_NAMES, type RunningForm, STYLE, startForm } from '../../lib/form/runtime';
import { pickFiles } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { type Desk, dataUrl } from './_fs-state';
import { Check, Dialog, Num, Pick } from './_studio';

/* ------------------------------------------------------------------------ the form -- */

const HOW: Record<Rule['how'], string> = { is: 'is', not: 'is not', more: 'is more than', less: 'is less than', filled: 'is answered', empty: 'is not answered' };
const valueText = (q: Question | undefined, v: string): string =>
  v === 'other:' ? 'Other' : v === 'yes' || v === 'no' ? (v === 'yes' ? 'Yes' : 'No') : (q?.choices.find((c) => c.id === v)?.text ?? v);
/** "Shown only if …", in words. */
export function onlyWhen(f: Form, q: Question): string {
  if (!q.show?.rules.length) return '';
  const parts = q.show.rules.map((r) => {
    const of = f.items.find((x) => x.id === r.q);
    return `“${of?.title || '?'}” ${HOW[r.how]}${r.how === 'filled' || r.how === 'empty' ? '' : ` ${valueText(of, r.value)}`}`;
  });
  return `Shown only if ${parts.join(q.show.how === 'any' ? ' or ' : ' and ')}`;
}

/** The form, running in a place of its own where the studio's styles do not reach. */
export function Stage({ desk, trying, lang, width }: { desk: Desk; trying: boolean; lang: string; width: number }) {
  const host = useRef<HTMLDivElement>(null);
  const run = useRef<RunningForm | null>(null);
  const marked = useRef('');
  marked.current = trying ? '' : desk.at;
  const mark = (inside: ParentNode) => {
    for (const e of inside.querySelectorAll<HTMLElement>('[data-q]')) e.classList.toggle('is-chosen', !!marked.current && e.dataset.q === marked.current);
  };
  useEffect(() => {
    const h = host.current;
    if (!h) return;
    const root = h.shadowRoot ?? h.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    const box = document.createElement('div');
    // What is only looked at takes neither clicks nor the keyboard: choosing goes by place.
    box.inert = !trying;
    root.replaceChildren(style, box);
    const form = startForm(box, desk.form, {
      language: lang,
      on: onColour(desk.form.look.colour),
      again: true,
      onDraw: mark,
      ...(trying ? { send: async () => null } : { edit: (q: Question) => onlyWhen(desk.form, q) }),
    });
    run.current = form;
    return () => {
      form.stop();
      run.current = null;
    };
  }, [trying, desk]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else run.current?.update(desk.form, onColour(desk.form.look.colour));
  }, [desk.form]);
  useEffect(() => run.current?.language(lang), [lang]);
  useEffect(() => {
    const root = host.current?.shadowRoot;
    if (!root || trying) return;
    mark(root);
    root.querySelector('.is-chosen')?.scrollIntoView({ block: 'nearest' });
  }, [desk.at, trying]);
  const under = (e: MouseEvent): string => {
    for (const x of host.current?.shadowRoot?.querySelectorAll<HTMLElement>('[data-q]') ?? []) {
      const r = x.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return x.dataset.q ?? '';
    }
    return '';
  };
  return (
    <section
      class="fs-stage"
      aria-label="The form as people see it"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard
      tabIndex={0}
      onClick={trying ? undefined : (e) => desk.choose(under(e))}
      onDblClick={trying ? undefined : () => document.querySelector<HTMLElement>('.fs-side textarea, .fs-side input')?.focus()}
    >
      <div ref={host} class="fs-paper" data-testid="fs-paper" style={{ maxWidth: width ? `${width}px` : undefined }} />
    </section>
  );
}

/* ------------------------------------------------------------------- the questions -- */

export function Outline({ desk, onAdd }: { desk: Desk; onAdd: () => void }) {
  const [before, setBefore] = useState<string | null | undefined>(undefined);
  const list = desk.form.items;
  let n = 0;
  return (
    <div class="fs-outline">
      <ol
        aria-label="Questions"
        onDragOver={(e) => {
          if (!e.dataTransfer?.types.includes('text/benchtop-question')) return;
          e.preventDefault();
          const over = (e.target as Element).closest<HTMLElement>('[data-item]');
          if (!over) {
            setBefore(null);
            return;
          }
          const r = over.getBoundingClientRect();
          const i = list.findIndex((x) => x.id === over.dataset.item);
          setBefore((e.clientY < r.top + r.height / 2 ? list[i] : list[i + 1])?.id ?? null);
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setBefore(undefined)}
        onDrop={(e) => {
          const id = e.dataTransfer?.getData('text/benchtop-question');
          if (!id) return;
          e.preventDefault();
          e.stopPropagation();
          if (before !== undefined) desk.move(id, before);
          setBefore(undefined);
        }}
      >
        <li>
          <button type="button" class={`fs-item${desk.at ? '' : ' is-on'}`} aria-current={!desk.at} onClick={() => desk.choose('')}>
            <span class="fs-n" aria-hidden="true">
              ¶
            </span>
            <span>
              <strong>{desk.form.title}</strong>
              <small>Title, look and languages</small>
            </span>
          </button>
        </li>
        {list.map((q, i) => {
          const number = answers(q) ? ++n : 0;
          return (
            <li key={q.id} class={before === q.id ? 'is-before' : before === null && i === list.length - 1 ? 'is-after' : ''}>
              <button
                type="button"
                data-item={q.id}
                class={`fs-item${q.id === desk.at ? ' is-on' : ''}${q.kind === 'page' ? ' is-page' : ''}`}
                aria-current={q.id === desk.at}
                draggable
                onDragStart={(e) => e.dataTransfer?.setData('text/benchtop-question', q.id)}
                onClick={() => desk.choose(q.id)}
              >
                <span class="fs-n">{number || (q.kind === 'page' ? '—' : '¶')}</span>
                <span>
                  <strong>
                    {q.title || kindInfo(q.kind).name}
                    {q.required ? ' *' : ''}
                  </strong>
                  <small>
                    {kindInfo(q.kind).name}
                    {q.show ? ', with a condition' : ''}
                  </small>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <button type="button" class="button button-primary" onClick={onAdd}>
        Add a question
      </button>
    </div>
  );
}

export function AddDialog({ desk, onClose, onText }: { desk: Desk; onClose: () => void; onText: () => void }) {
  return (
    <Dialog
      title="Add a question"
      onClose={onClose}
      wide
      testId="fs-add"
      actions={
        <button type="button" class="button" onClick={onText}>
          From a text…
        </button>
      }
    >
      {(['Choosing', 'Writing', 'Rating', 'More'] as const).map((g) => (
        <div key={g} role="group" aria-label={g} class="fs-kinds">
          <h3>{g}</h3>
          <div>
            {KINDS.filter((k) => k.group === g).map((k) => (
              <button
                key={k.id}
                type="button"
                class="fs-kind"
                onClick={() => {
                  onClose();
                  desk.addKind(k.id);
                }}
              >
                <strong>{k.name}</strong>
                <span>{k.what}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </Dialog>
  );
}

/* ------------------------------------------------------------------------- pictures -- */

/** Small enough to travel with the form; letters and drawings stay sharp. */
async function pictureFrom(file: File, most: number): Promise<string> {
  if (file.size < 200_000 && /^image\/(png|jpeg|webp|svg\+xml|gif)$/.test(file.type)) return dataUrl(file);
  const b = await createImageBitmap(file);
  const s = Math.min(1, most / Math.max(b.width, b.height));
  const c = document.createElement('canvas');
  c.width = Math.round(b.width * s);
  c.height = Math.round(b.height * s);
  c.getContext('2d')?.drawImage(b, 0, 0, c.width, c.height);
  b.close();
  return file.type === 'image/png' && file.size < 2_000_000 ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.86);
}
function PictureField({ label, value, most, onChange }: { label: string; value: string; most: number; onChange: (v: string) => void }) {
  const choose = () =>
    attempt(async () => {
      const [f] = await pickFiles('image/*');
      if (f) onChange(await pictureFrom(f, most));
    });
  return (
    <div class="fs-picture">
      <span>{label}</span>
      {value && <img src={value} alt="" />}
      <span class="is-row">
        <button type="button" class="button button-small" aria-label={`${label}: ${value ? 'another' : 'choose'}`} onClick={choose}>
          {value ? 'Another…' : 'Choose…'}
        </button>
        {value && (
          <button type="button" class="button button-small button-quiet" aria-label={`${label}: remove`} onClick={() => onChange('')}>
            Remove
          </button>
        )}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ one question -- */

function Words({ label, value, onChange, lines, placeholder }: { label: string; value: string; onChange: (v: string) => void; lines?: number; placeholder?: string }) {
  if (lines)
    return (
      <label class="fs-words">
        {label}
        <textarea class="input" rows={lines} value={value} placeholder={placeholder} onInput={(e) => onChange(e.currentTarget.value)} />
      </label>
    );
  return (
    <label class="fs-words">
      {label}
      <input class="input" value={value} placeholder={placeholder} onInput={(e) => onChange(e.currentTarget.value)} />
    </label>
  );
}

function ChoiceList({
  label,
  one,
  list,
  onChange,
  right,
  many,
  onRight,
}: {
  label: string;
  one: string;
  list: readonly Choice[];
  onChange: (l: Choice[]) => void;
  right?: readonly string[];
  many?: boolean;
  onRight?: (r: string[]) => void;
}) {
  const box = useRef<HTMLUListElement>(null);
  const next = useRef('');
  useEffect(() => {
    if (!next.current) return;
    box.current?.querySelector<HTMLInputElement>(`[data-choice="${next.current}"]`)?.focus();
    next.current = '';
  });
  const put = (i: number, text: string) => onChange(list.map((c, k) => (k === i ? { ...c, text } : c)));
  const add = (i: number, texts: readonly string[] = ['']) => {
    const more = texts.map((text) => ({ id: newId(), text }));
    next.current = more[more.length - 1].id;
    onChange([...list.slice(0, i), ...more, ...list.slice(i)]);
  };
  const drop = (i: number) => {
    next.current = list[i - 1]?.id ?? list[i + 1]?.id ?? '';
    onChange(list.filter((_, k) => k !== i));
  };
  const swap = (i: number, by: number) => {
    const l = [...list];
    [l[i], l[i + by]] = [l[i + by], l[i]];
    onChange(l);
  };
  return (
    <div class="fs-choices" role="group" aria-label={label}>
      <span>
        {label}
        {onRight && <small> Tick what is right.</small>}
      </span>
      <ul ref={box}>
        {list.map((c, i) => (
          <li key={c.id}>
            {onRight && (
              <input
                type={many ? 'checkbox' : 'radio'}
                name="fs-right"
                aria-label={`${c.text || `${one} ${i + 1}`} is right`}
                checked={right?.includes(c.id)}
                onChange={(e) => onRight(many ? (e.currentTarget.checked ? [...(right ?? []), c.id] : (right ?? []).filter((r) => r !== c.id)) : [c.id])}
              />
            )}
            <input
              class="input"
              aria-label={`${one} ${i + 1}`}
              data-choice={c.id}
              value={c.text}
              onInput={(e) => put(i, e.currentTarget.value)}
              onPaste={(e) => {
                const lines = (e.clipboardData?.getData('text/plain') ?? '')
                  .split(/\r?\n/)
                  .map((l) => l.replace(/^\s*(?:[-*•○☐□]|\(?[a-zA-Z0-9]{1,2}[.)])\s+/, '').trim())
                  .filter(Boolean);
                if (lines.length < 2) return;
                e.preventDefault();
                const own = lines.map((text, k) => (k === 0 && !c.text ? { ...c, text } : { id: newId(), text }));
                onChange([...list.slice(0, c.text ? i + 1 : i), ...own, ...list.slice(i + 1)]);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') add(i + 1);
                else if (e.key === 'Backspace' && !c.text && list.length > 1) drop(i);
                else if (e.altKey && e.key === 'ArrowUp' && i > 0) swap(i, -1);
                else if (e.altKey && e.key === 'ArrowDown' && i < list.length - 1) swap(i, 1);
                else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') box.current?.querySelectorAll<HTMLInputElement>('[data-choice]')[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
                else return;
                e.preventDefault();
              }}
            />
            <button type="button" class="icon-button" aria-label={`Move ${c.text || one} up`} disabled={!i} onClick={() => swap(i, -1)}>
              ↑
            </button>
            <button type="button" class="icon-button" aria-label={`Remove ${c.text || one}`} disabled={list.length < 2} onClick={() => drop(i)}>
              ×
            </button>
          </li>
        ))}
      </ul>
      <button type="button" class="button button-small button-quiet" onClick={() => add(list.length)}>
        Add {/^[aeiou]/i.test(one) ? 'an' : 'a'} {one.toLowerCase()}
      </button>
    </div>
  );
}

function Conditions({ desk, q }: { desk: Desk; q: Question }) {
  const earlier = desk.form.items.slice(0, desk.form.items.indexOf(q)).filter((x) => answers(x) && x.kind !== 'sign' && x.kind !== 'file');
  const show = q.show ?? { how: 'all' as const, rules: [] };
  const put = (rules: readonly Rule[], how = show.how) => desk.change('When it is shown', { show: rules.length ? { how, rules } : null }, 'show');
  const first = (id: string): Rule => {
    const of = desk.form.items.find((x) => x.id === id);
    const value = of?.kind === 'yesno' || of?.kind === 'agree' ? 'yes' : (of?.choices[0]?.id ?? '');
    return { q: id, how: of && ['grid', 'order'].includes(of.kind) ? 'filled' : 'is', value };
  };
  if (!earlier.length && !show.rules.length) return <p class="tone-muted">Always shown. A condition needs a question before this one.</p>;
  return (
    <div class="fs-rules">
      {show.rules.length > 1 && (
        <Pick
          label="Shown if"
          value={show.how}
          options={[
            ['all', 'all of this is so'],
            ['any', 'any of this is so'],
          ]}
          onChange={(how) => put(show.rules, how)}
        />
      )}
      {show.rules.map((r, i) => {
        const of = desk.form.items.find((x) => x.id === r.q);
        const change = (patch: Partial<Rule>) => put(show.rules.map((x, k) => (k === i ? { ...x, ...patch } : x)));
        const list =
          of?.kind === 'yesno'
            ? (['yes', 'no'] as const).map((v) => [v, v === 'yes' ? 'Yes' : 'No'] as const)
            : of?.kind === 'agree'
              ? [['yes', 'Ticked'] as const]
              : of && ['one', 'many'].includes(of.kind)
                ? [...of.choices.map((c) => [c.id, c.text] as const), ...(of.other ? [['other:', 'Other'] as const] : [])]
                : null;
        const bare = of && ['grid', 'order'].includes(of.kind);
        return (
          <div key={i} class="fs-rule" role="group" aria-label={`Condition ${i + 1}`}>
            <Pick
              label={`Question of condition ${i + 1}`}
              hideLabel
              value={r.q}
              options={earlier.map((x) => [x.id, x.title || kindInfo(x.kind).name] as const)}
              onChange={(id) => put(show.rules.map((x, k) => (k === i ? first(id) : x)))}
            />
            <Pick
              label={`Comparison of condition ${i + 1}`}
              hideLabel
              value={r.how}
              options={(Object.keys(HOW) as Rule['how'][]).filter((h) => (bare ? h === 'filled' || h === 'empty' : list ? h !== 'more' && h !== 'less' : true)).map((h) => [h, HOW[h]] as const)}
              onChange={(how) => change({ how })}
            />
            {r.how !== 'filled' &&
              r.how !== 'empty' &&
              (list ? (
                <Pick label={`Value of condition ${i + 1}`} hideLabel value={r.value} options={list} onChange={(value) => change({ value })} />
              ) : (
                <input class="input" aria-label={`Value of condition ${i + 1}`} value={r.value} onInput={(e) => change({ value: e.currentTarget.value })} />
              ))}
            <button type="button" class="icon-button" aria-label={`Remove condition ${i + 1}`} onClick={() => put(show.rules.filter((_, k) => k !== i))}>
              ×
            </button>
          </div>
        );
      })}
      <button type="button" class="button button-small button-quiet" onClick={() => put([...show.rules, first(earlier[earlier.length - 1].id)])}>
        {show.rules.length ? 'Another condition' : 'Only under a condition…'}
      </button>
    </div>
  );
}

export function QuestionPanel({ desk, q }: { desk: Desk; q: Question }) {
  const f = desk.form;
  const set = (name: string, patch: Partial<Question>, key = '') => desk.change(name, patch, key);
  const listed = ['one', 'many', 'order', 'grid'].includes(q.kind);
  const number = (label: string, k: 'min' | 'max') => <Words label={label} value={q[k]} onChange={(v) => set(label, { [k]: v.trim() }, k)} />;
  const typed = q.kind === 'date' ? 'date' : q.kind === 'time' ? 'time' : '';
  const changeKind = (kind: Kind) => {
    const fresh = kindInfo(kind);
    const needs = ['one', 'many', 'order', 'grid'].includes(kind);
    const own = needs && !q.choices.length ? [1, 2, 3].map((n) => ({ id: newId(), text: `Choice ${n}` })) : q.choices;
    set(`Make it ${fresh.name.toLowerCase()}`, {
      kind,
      choices: own,
      rows: kind === 'grid' && !q.rows.length ? [1, 2].map((n) => ({ id: newId(), text: `Row ${n}` })) : q.rows,
      ...(kind === 'scale' && !(Number(q.max) > Number(q.min || 0)) ? { min: '0', max: '10' } : {}),
      right: kind === 'one' ? q.right.slice(0, 1) : q.right,
    });
  };
  return (
    <>
      <section class="fs-part" aria-label="Question">
        <Pick label="Kind" value={q.kind} options={KINDS.map((k) => [k.id, k.name] as const)} onChange={changeKind} />
        <Words
          label={q.kind === 'page' ? 'Heading' : q.kind === 'note' ? 'Heading' : q.kind === 'agree' ? 'What is agreed to' : 'Question'}
          lines={2}
          value={q.title}
          onChange={(title) => set('Question', { title }, 'title')}
        />
        {q.kind !== 'hidden' && (
          <Words label={q.kind === 'note' ? 'Text' : 'More about it'} lines={q.kind === 'note' ? 5 : 1} value={q.help} onChange={(help) => set('More about it', { help }, 'help')} />
        )}
        {answers(q) && q.kind !== 'hidden' && <Check label="Must be answered" on={q.required} onChange={(required) => set('Must be answered', { required })} />}
      </section>
      {listed && (
        <section class="fs-part" aria-label="Choices">
          {q.kind === 'grid' && <ChoiceList label="Rows" one="Row" list={q.rows} onChange={(rows) => set('Rows', { rows }, 'rows')} />}
          <ChoiceList
            label={q.kind === 'grid' ? 'Columns' : 'Choices'}
            one={q.kind === 'grid' ? 'Column' : 'Choice'}
            list={q.choices}
            onChange={(choices) => set('Choices', { choices, right: q.right.filter((r) => choices.some((c) => c.id === r)) }, 'choices')}
            {...(f.quiz && (q.kind === 'one' || q.kind === 'many') ? { right: q.right, many: q.kind === 'many', onRight: (right: string[]) => set('What is right', { right }) } : {})}
          />
          {(q.kind === 'one' || q.kind === 'many') && <Check label="“Other”, with room to write" on={q.other} onChange={(other) => set('Other', { other })} />}
          {q.kind === 'one' && <Check label="As a list that opens" on={q.list} onChange={(list) => set('As a list', { list })} />}
          {q.kind === 'grid' && <Check label="Several in one row" on={q.several} onChange={(several) => set('Several in one row', { several })} />}
          {q.kind !== 'grid' && <Check label="In another order for everybody" on={q.shuffle} onChange={(shuffle) => set('Another order', { shuffle })} />}
          {q.kind === 'many' && (
            <div class="fs-two">
              {number('At least', 'min')}
              {number('At most', 'max')}
            </div>
          )}
        </section>
      )}
      {(['number', 'date', 'time', 'scale'].includes(q.kind) || q.kind === 'text' || q.kind === 'long' || q.kind === 'file' || q.kind === 'stars' || q.kind === 'hidden') && (
        <section class="fs-part" aria-label="Limits">
          {typed ? (
            <div class="fs-two">
              {(['min', 'max'] as const).map((k) => (
                <label key={k} class="fs-words">
                  {k === 'min' ? 'Earliest' : 'Latest'}
                  <input class="input" type={typed} value={q[k]} onInput={(e) => set(k === 'min' ? 'Earliest' : 'Latest', { [k]: e.currentTarget.value }, k)} />
                </label>
              ))}
            </div>
          ) : q.kind === 'number' || q.kind === 'scale' ? (
            <>
              <div class="fs-two">
                {number('From', 'min')}
                {number('To', 'max')}
              </div>
              {q.kind === 'number' ? (
                <Words label="Unit" value={q.unit} placeholder="years, km, ₹" onChange={(unit) => set('Unit', { unit }, 'unit')} />
              ) : (
                <div class="fs-two">
                  <Words label="Words at the low end" value={q.low} onChange={(low) => set('Low end', { low }, 'low')} />
                  <Words label="Words at the high end" value={q.high} onChange={(high) => set('High end', { high }, 'high')} />
                </div>
              )}
            </>
          ) : q.kind === 'stars' ? (
            <Pick
              label="Shown as"
              value={q.icon}
              options={[
                ['star', 'Stars'],
                ['heart', 'Hearts'],
                ['face', 'Faces'],
              ]}
              onChange={(icon) => set('Shown as', { icon })}
            />
          ) : q.kind === 'hidden' ? (
            <>
              <p class="tone-muted">
                Nobody sees it. With <code>?{q.name || q.title || 'name'}=hall-2</code> at the end of the address, the answer is “hall-2”: one form, and you know which poster people scanned.
              </p>
              <Words label="Value without that" value={q.min} onChange={(min) => set('Value', { min }, 'min')} />
            </>
          ) : q.kind === 'file' ? (
            <>
              <Pick
                label="What is taken"
                value={q.unit || 'image/*'}
                options={[
                  ['image/*', 'Pictures'],
                  ['image/*,.pdf', 'Pictures and PDF'],
                  ['video/*', 'Films'],
                  ['audio/*', 'Sound'],
                  ['*/*', 'Any file'],
                ]}
                onChange={(unit) => set('What is taken', { unit })}
              />
              <Num label="Largest size" value={Number(q.max) || 10} min={1} max={190} unit="MB" onChange={(max) => set('Largest size', { max: String(max) }, 'max')} />
            </>
          ) : (
            number('Most characters', 'max')
          )}
        </section>
      )}
      {f.quiz && ['one', 'many', 'yesno', 'text', 'number'].includes(q.kind) && (
        <section class="fs-part" aria-label="Quiz">
          <h2 class="is-title">Quiz</h2>
          {q.kind === 'yesno' && (
            <Pick
              label="What is right"
              value={q.right[0] ?? ''}
              options={[
                ['', 'Not marked'],
                ['yes', 'Yes'],
                ['no', 'No'],
              ]}
              onChange={(r) => set('What is right', { right: r ? [r] : [] })}
            />
          )}
          {(q.kind === 'text' || q.kind === 'number') && (
            <Words
              label="Right answers, separated by ;"
              value={q.right.join('; ')}
              onChange={(v) =>
                set(
                  'Right answers',
                  {
                    right: v
                      .split(';')
                      .map((x) => x.trim())
                      .filter(Boolean),
                  },
                  'right',
                )
              }
            />
          )}
          <Num label="Points" value={q.points} min={0} max={100} onChange={(points) => set('Points', { points }, 'points')} />
        </section>
      )}
      <section class="fs-part" aria-label="When it is shown">
        <h2 class="is-title">When it is shown</h2>
        <Conditions desk={desk} q={q} />
      </section>
      {q.kind !== 'page' && q.kind !== 'hidden' && (
        <section class="fs-part" aria-label="More">
          <h2 class="is-title">More</h2>
          <PictureField label="Picture above it" value={q.picture} most={1400} onChange={(picture) => set('Picture', { picture })} />
          {q.picture && <Words label="What it shows, for people who cannot see it" value={q.alt} onChange={(alt) => set('Words for the picture', { alt }, 'alt')} />}
          {answers(q) && <Words label="Short name for the table" value={q.name} placeholder={q.title.slice(0, 40)} onChange={(name) => set('Short name', { name }, 'name')} />}
        </section>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ the whole form -- */

const COLOURS = [
  ['#17694a', 'Green'],
  ['#0b5aa6', 'Blue'],
  ['#5b3fa3', 'Violet'],
  ['#a12468', 'Magenta'],
  ['#b3261e', 'Red'],
  ['#a34a00', 'Orange'],
  ['#ffd400', 'Yellow'],
  ['#22303a', 'Slate'],
] as const;
export function FormPanel({ desk, onLanguages }: { desk: Desk; onLanguages: () => void }) {
  const f = desk.form;
  const look = (name: string, patch: Partial<Form['look']>, key = '') => desk.set(name, { look: { ...f.look, ...patch } }, key);
  return (
    <>
      <section class="fs-part" aria-label="Words">
        <Words label="Title" value={f.title} onChange={(title) => desk.set('Title', { title }, 'title')} />
        <Words label="Introduction" lines={3} value={f.intro} onChange={(intro) => desk.set('Introduction', { intro }, 'intro')} />
        <Words label="At the end" lines={2} value={f.thanks} onChange={(thanks) => desk.set('At the end', { thanks }, 'thanks')} />
      </section>
      <section class="fs-part" aria-label="Look">
        <h2 class="is-title">Look</h2>
        <div class="fs-colours" role="radiogroup" aria-label="Colour">
          {COLOURS.map(([c, name]) => (
            <button key={c} type="button" role="radio" aria-checked={f.look.colour === c} aria-label={name} title={name} style={{ background: c }} onClick={() => look('Colour', { colour: c })} />
          ))}
          <input type="color" aria-label="Another colour" title="Another colour" value={f.look.colour} onInput={(e) => look('Colour', { colour: e.currentTarget.value }, 'colour')} />
        </div>
        <Check label="Dark" on={f.look.dark} onChange={(dark) => look('Dark', { dark })} />
        <Check label="Letters with serifs" on={f.look.serif} onChange={(serif) => look('Serifs', { serif })} />
        <Check label="Large letters" on={f.look.large} onChange={(large) => look('Large letters', { large })} />
        <PictureField label="Logo" value={f.look.logo} most={500} onChange={(logo) => look('Logo', { logo })} />
        <PictureField label="Banner across the top" value={f.look.banner} most={1600} onChange={(banner) => look('Banner', { banner })} />
      </section>
      <section class="fs-part" aria-label="Course">
        <h2 class="is-title">How it goes</h2>
        <Check label="One question at a time" on={f.single} onChange={(single) => desk.set('One at a time', { single })} />
        <Check label="Quiz with points" on={f.quiz} onChange={(quiz) => desk.set('Quiz', { quiz })} />
        {f.quiz && <Check label="Show what was right at the end" on={f.reveal} onChange={(reveal) => desk.set('Show what was right', { reveal })} />}
        <Check label="Stands on a tablet in a gallery: starts anew for the next person" on={f.kiosk > 0} onChange={(on) => desk.set('Kiosk', { kiosk: on ? 15 : 0 })} />
        {f.kiosk > 0 && <Num label="Seconds until it starts anew" value={f.kiosk} min={5} max={120} onChange={(kiosk) => desk.set('Kiosk', { kiosk }, 'kiosk')} />}
      </section>
      <section class="fs-part" aria-label="Languages">
        <h2 class="is-title">Languages</h2>
        <p class="tone-muted">{f.languages.map((l) => LANGUAGE_NAMES[l] ?? l).join(', ')}. People choose theirs at the top of the form; buttons and messages are translated already.</p>
        <button type="button" class="button button-small" onClick={onLanguages}>
          Languages and translations…
        </button>
      </section>
    </>
  );
}
export const pasted = (n: number): void => notify(n === 1 ? 'One question is in the form.' : `${n} questions are in the form.`);
