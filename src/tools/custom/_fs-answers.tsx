/** What people answered: in charts, as a table, one by one and compared; and files made of it. */
import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { answers as answered, type Form, type Question } from '../../lib/form/model';
import { onColour } from '../../lib/form/page';
import { type Answer, type Bar, byDay, canCross, crossed, type Filter, filtered, nameOf, numbersOf, type Stats, said, stamp, statsOf, tableOf, toCsv } from '../../lib/form/results';
import { LANGUAGE_NAMES, STYLE, score, startForm } from '../../lib/form/runtime';
import { writeXlsx, type XlsxCell } from '../../lib/xlsx-write';
import { saveFile } from '../../platform';
import { printDocument } from '../../ui/print';
import { attempt, notify } from '../../ui/toast';
import { type Desk, formFile } from './_fs-state';
import { Segmented, Sure } from './_shared';
import { Check, Dialog, Pick } from './_studio';

const percent = (p: number): string => `${Math.round(p * 100)} %`;
const nice = (v: number): string => (Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) < 10 ? 2 : 1).replace(/\.?0+$/, ''));
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/* -------------------------------------------------------------------------- charts -- */

function Bars({ label, bars, onPick, chosen }: { label: string; bars: readonly Bar[]; onPick?: (id: string) => void; chosen?: string }) {
  const most = Math.max(...bars.map((b) => b.n), 1);
  return (
    <table class="fsr-bars" aria-label={label}>
      <tbody>
        {bars.map((b) => (
          <tr key={b.id} class={chosen === b.id ? 'is-chosen' : ''}>
            <th scope="row">
              {onPick ? (
                <button type="button" title={chosen === b.id ? 'All answers again' : 'Only these answers'} aria-pressed={chosen === b.id} onClick={() => onPick(b.id)}>
                  {b.text}
                </button>
              ) : (
                b.text
              )}
            </th>
            <td class="fsr-track" aria-hidden="true" onClick={onPick && (() => onPick(b.id))}>
              <span style={{ width: `${(b.n / most) * 100}%` }} />
            </td>
            <td>{b.n}</td>
            <td>{percent(b.part)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
/** Rows of parts that make a whole: grids, and places that things were put on. */
function Stacked({ label, rows, end }: { label: string; rows: Stats['rows']; end: string }) {
  const steps = rows[0]?.bars ?? [];
  const tone = (i: number) => ({ '--step': String(steps.length > 1 ? i / (steps.length - 1) : 1) });
  return (
    <div class="fsr-stacked">
      <ul class="fsr-key" aria-hidden="true">
        {steps.map((s, i) => (
          <li key={s.id}>
            <span style={tone(i)} />
            {s.text}
          </li>
        ))}
      </ul>
      <table aria-label={label}>
        <thead class="fsr-only-read">
          <tr>
            <td />
            <td />
            {steps.map((s) => (
              <th key={s.id} scope="col">
                {s.text}
              </th>
            ))}
            <th scope="col">{end}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.text}</th>
              <td class="fsr-parts" aria-hidden="true">
                <div>
                  {r.bars.map((b, i) =>
                    b.n ? (
                      <span key={b.id} class={i / Math.max(1, steps.length - 1) > 0.45 ? 'is-strong' : ''} style={{ ...tone(i), flexGrow: b.n }} title={`${b.text}: ${b.n} (${percent(b.part)})`}>
                        {b.part >= 0.09 ? percent(b.part) : ''}
                      </span>
                    ) : null,
                  )}
                </div>
              </td>
              {r.bars.map((b) => (
                <td key={b.id} class="fsr-only-read">
                  {b.n}
                </td>
              ))}
              <td class="fsr-mean">{r.mean ? nice(r.mean) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Days({ list }: { list: readonly Answer[] }) {
  const days = byDay(list);
  if (days.length < 2) return null;
  const most = Math.max(...days.map((d) => d.n));
  return (
    <figure class="fsr-days">
      <figcaption>
        Answers a day, at most {most}
        <span>
          {days[0].day} to {days[days.length - 1].day}
        </span>
      </figcaption>
      <div
        role="img"
        aria-label={`Answers a day: ${days
          .filter((d) => d.n)
          .map((d) => `${d.day} ${d.n}`)
          .slice(0, 60)
          .join(', ')}`}
      >
        {days.map((d) => (
          <span key={d.day} title={`${d.day}: ${d.n}`}>
            <i style={{ height: `${(d.n / most) * 100}%` }} />
          </span>
        ))}
      </div>
    </figure>
  );
}
function One({ s, all, plain, filters, onPick }: { s: Stats; all: number; plain?: boolean; filters: readonly Filter[]; onPick?: (q: string, value: string) => void }) {
  const [every, setEvery] = useState(false);
  const { q, numbers: n } = s;
  const pick = onPick && canCross(q) ? (id: string) => onPick(q.id, id) : undefined;
  const chosen = filters.find((f) => f.q === q.id)?.value;
  const shown = every || plain ? s.texts : s.texts.slice(0, 6);
  return (
    <section class="fsr-one" aria-label={nameOf(q)}>
      <h3>{q.title || nameOf(q)}</h3>
      <p class="fsr-n">
        {s.n === all ? 'All answered' : `${s.n} of ${all} answered`}
        {n && ['number', 'scale', 'stars'].includes(q.kind)
          ? `. Mean ${nice(n.mean)}, median ${nice(n.median)}, spread ${nice(n.sd)}${q.kind === 'number' ? `, from ${nice(n.min)} to ${nice(n.max)}` : ''}${q.unit ? ` ${q.unit}` : ''}`
          : ''}
      </p>
      {s.nps && (
        <div class="fsr-nps">
          <p>
            <strong>{s.nps.score > 0 ? `+${s.nps.score}` : s.nps.score}</strong> Net Promoter Score
          </p>
          <div role="img" aria-label={`${s.nps.against} against (0 to 6), ${s.nps.between} between (7 and 8), ${s.nps.for} for (9 and 10)`}>
            {(
              [
                ['against', '0 to 6', s.nps.against],
                ['between', '7 and 8', s.nps.between],
                ['for', '9 and 10', s.nps.for],
              ] as const
            ).map(([id, text, k]) =>
              k ? (
                <span key={id} class={`is-${id}`} style={{ flexGrow: k }} title={`${text}: ${k}`}>
                  <b>{percent(k / s.n)}</b> {text}
                </span>
              ) : null,
            )}
          </div>
        </div>
      )}
      {s.n > 0 && s.bars.length > 0 && <Bars label={nameOf(q)} bars={s.bars} onPick={pick} chosen={chosen} />}
      {s.n > 0 && s.rows.length > 0 && <Stacked label={nameOf(q)} rows={s.rows} end={q.kind === 'order' ? 'Mean place' : 'Mean column'} />}
      {s.words.length > 0 && (
        <p class="fsr-words">
          {s.words.slice(0, 24).map((w) => (
            <span key={w.word}>
              {w.word} <b>{w.n}</b>
            </span>
          ))}
        </p>
      )}
      {shown.length > 0 && !['file', 'sign'].includes(q.kind) && (
        <ul class="fsr-texts">
          {shown.map((t) => (
            <li key={t.id}>{t.text}</li>
          ))}
        </ul>
      )}
      {!plain && s.texts.length > 6 && !['file', 'sign'].includes(q.kind) && (
        <button type="button" class="button button-small button-quiet" onClick={() => setEvery(!every)}>
          {every ? 'Fewer' : `All ${s.texts.length}`}
        </button>
      )}
    </section>
  );
}
export function Summary({ form, list, plain, filters, onPick }: { form: Form; list: readonly Answer[]; plain?: boolean; filters: readonly Filter[]; onPick?: (q: string, value: string) => void }) {
  const stats = useMemo(() => form.items.filter((q) => answered(q) && q.kind !== 'hidden').map((q) => statsOf(q, list)), [form, list]);
  const times = numbersOf(list.map((a) => a.seconds).filter((s) => s > 0 && s < 7200));
  const points = form.quiz ? numbersOf(list.map((a) => a.score ?? score(form, a.data).got)) : null;
  const of = form.quiz ? score(form, {}).of : 0;
  const langs = [...new Set(list.map((a) => a.lang).filter(Boolean))].map((l) => [l, list.filter((a) => a.lang === l).length] as const).sort((a, b) => b[1] - a[1]);
  return (
    <div class="fsr">
      <dl class="fsr-tiles">
        <div>
          <dt>Answers</dt>
          <dd>{list.length}</dd>
        </div>
        {times && (
          <div>
            <dt>Time for it, median</dt>
            <dd>{times.median < 90 ? `${Math.round(times.median)} s` : `${nice(Math.round(times.median / 6) / 10)} min`}</dd>
          </div>
        )}
        {points && (
          <div>
            <dt>Points, mean</dt>
            <dd>
              {nice(points.mean)} <small>of {of}</small>
            </dd>
          </div>
        )}
        {langs.length > 1 && (
          <div>
            <dt>Languages</dt>
            <dd class="is-words">{langs.map(([l, n]) => `${LANGUAGE_NAMES[l] ?? l} ${n}`).join(', ')}</dd>
          </div>
        )}
      </dl>
      <Days list={list} />
      <div class="fsr-all">
        {stats.map((s) => (
          <One key={s.q.id} s={s} all={list.length} plain={plain} filters={filters} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}

/** The summary as a page of its own, with the rules for it that the studio has. */
export function reportOf(form: Form, list: readonly Answer[], note: string): string {
  const box = document.createElement('div');
  render(<Summary form={form} list={list} plain filters={[]} />, box);
  const body = box.innerHTML;
  render(null, box);
  const rules: string[] = [];
  for (const s of document.styleSheets) {
    let own: CSSRuleList;
    try {
      own = s.cssRules;
    } catch {
      continue;
    }
    for (const r of own) if (r instanceof CSSStyleRule && r.selectorText.includes('.fsr')) rules.push(r.cssText);
  }
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(form.title)}: answers</title>
<style>
:root { --panel: #fff; --panel-2: #f3f5f6; --line: #d8dee3; --line-strong: #b4bec6; --text: #19222a; --muted: #55626d; --accent: #17694e; --accent-soft: #e1f0ea; --on-accent: #fff; --bad: #b3261e; }
* { box-sizing: border-box; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
body { max-width: 900px; margin: 0 auto; padding: 32px 24px; color: var(--text); font: 15px/1.5 system-ui, "Noto Sans", sans-serif; }
h1 { margin: 0 0 4px; font-size: 26px; line-height: 1.2; }
body > p { margin: 0 0 24px; color: var(--muted); }
@page { margin: 15mm; }
${rules.join('\n')}
.fsr-one { break-inside: avoid; }
</style>
</head>
<body>
<h1>${esc(form.title)}</h1>
<p>${esc(note)}</p>
${body}
</body>
</html>
`;
}

/* --------------------------------------------------------------------------- files -- */

type Format = 'xlsx' | 'csv' | 'html' | 'json' | 'zip';
function sheets(form: Form, list: readonly Answer[], apart: boolean): Uint8Array {
  const t = tableOf(form, list, apart);
  const bold = (value: string): XlsxCell => ({ value, bold: true });
  const rows: (XlsxCell | null)[][] = [t.head.map(bold), ...t.rows.map((r, i) => r.map((v, k): XlsxCell => (k === 0 ? { value: new Date(list[i].at), format: 'datetime' } : { value: v })))];
  const summary: (XlsxCell | null)[][] = [];
  for (const q of form.items.filter((x) => answered(x) && x.kind !== 'hidden')) {
    const s = statsOf(q, list);
    summary.push([bold(q.title || nameOf(q))], [{ value: 'Answered' }, { value: s.n }]);
    if (s.numbers) summary.push([{ value: 'Mean' }, { value: s.numbers.mean }], [{ value: 'Median' }, { value: s.numbers.median }], [{ value: 'Standard deviation' }, { value: s.numbers.sd }]);
    if (s.nps) summary.push([{ value: 'Net Promoter Score' }, { value: s.nps.score }]);
    for (const b of s.bars) summary.push([{ value: b.text }, { value: b.n }, { value: b.part, format: 'percent' }]);
    if (s.rows.length)
      summary.push([null, ...s.rows[0].bars.map((b) => bold(b.text)), bold('Mean')], ...s.rows.map((r) => [{ value: r.text }, ...r.bars.map((b) => ({ value: b.n })), { value: r.mean }]));
    summary.push([]);
  }
  return writeXlsx([
    { name: 'Answers', rows, freezeHeader: true, widths: t.head.map((h, i) => (i === 0 ? 17 : Math.min(40, Math.max(10, h.length + 2)))) },
    { name: 'Summary', rows: summary, widths: [44, 12, 12, 12, 12, 12, 12] },
  ]);
}
const fileBase = (f: Form): string =>
  f.title
    .replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'Form';

function SaveDialog({ desk, list, onClose, note }: { desk: Desk; list: readonly Answer[]; onClose: () => void; note: string }) {
  const [format, setFormat] = useState<Format>('xlsx');
  const [apart, setApart] = useState(false);
  const some = list.length < desk.answers.length;
  const [only, setOnly] = useState(some);
  const files = desk.answers.reduce((n, a) => n + a.files.length, 0);
  const what = only ? list : desk.answers;
  const f = desk.form;
  const save = () =>
    attempt(async () => {
      const name = fileBase(f);
      let done: Awaited<ReturnType<typeof saveFile>>;
      if (format === 'xlsx') done = await saveFile(`${name}, answers.xlsx`, sheets(f, what, apart), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      else if (format === 'csv') done = await saveFile(`${name}, answers.csv`, toCsv(tableOf(f, what, apart)), 'text/csv');
      else if (format === 'html') done = await saveFile(`${name}, report.html`, reportOf(f, what, note), 'text/html');
      else if (format === 'json') done = await saveFile(`${name}.benchtop-form`, await formFile(desk, true), 'application/json');
      else {
        const { zipSync } = await import('fflate');
        const parts: Record<string, Uint8Array> = {};
        for (const [i, a] of what.entries())
          for (const [n, x] of a.files.entries()) {
            const b = await desk.file(x);
            const q = f.items.find((y) => y.id === x.field.replace(/:other$/, ''));
            const own = `${String(i + 1).padStart(4, '0')} ${(q ? nameOf(q) : 'File')
              .replace(/[^\p{L}\p{M}\p{N} -]+/gu, ' ')
              .trim()
              .slice(0, 50)}${n ? ` ${n + 1}` : ''}.${/\.([a-z0-9]{1,5})$/i.exec(x.name)?.[1] ?? 'bin'}`;
            if (b) parts[own] = new Uint8Array(await b.arrayBuffer());
          }
        done = await saveFile(`${name}, files.zip`, zipSync(parts, { level: 0 }), 'application/zip');
      }
      if (done.saved) onClose();
    });
  return (
    <Dialog
      title="Save the answers"
      onClose={onClose}
      testId="fs-save"
      actions={
        <>
          {format === 'html' && (
            <button type="button" class="button" onClick={() => attempt(async () => printDocument(reportOf(f, what, note)))}>
              Print…
            </button>
          )}
          <button type="button" class="button button-primary" onClick={save}>
            Save
          </button>
        </>
      }
    >
      <Pick
        label="As"
        value={format}
        options={[
          ['xlsx', 'Excel workbook (.xlsx): the answers and a summary'],
          ['csv', 'Table (.csv)'],
          ['html', 'Report with charts (.html), also to print'],
          ['json', 'Form with its answers, for this studio on another computer'],
          ...(files ? [['zip', `The ${plural(files, 'file', 'files')} people sent (.zip)`] as const] : []),
        ]}
        onChange={setFormat}
      />
      {(format === 'xlsx' || format === 'csv') && <Check label="Where several could be chosen: a column of 1 and 0 for each choice" on={apart} onChange={setApart} />}
      {some && format !== 'json' && <Check label={`Only the ${list.length} that are shown now, not all ${desk.answers.length}`} on={only} onChange={setOnly} />}
    </Dialog>
  );
}

/* ---------------------------------------------------------------------------- table -- */

const PAGE = 100;
function Table({ desk, list, onOpen }: { desk: Desk; list: readonly Answer[]; onOpen: (id: string) => void }) {
  const [page, setPage] = useState(0);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const newest = useMemo(() => [...list].reverse(), [list]);
  const last = Math.max(0, Math.ceil(newest.length / PAGE) - 1);
  const at = Math.min(page, last);
  const here = newest.slice(at * PAGE, (at + 1) * PAGE);
  const t = useMemo(() => tableOf(desk.form, here, false), [desk.form, list, at]);
  const own = here.filter((a) => chosen.has(a.id));
  return (
    <div class="fs-table">
      <div class="is-row">
        {own.length > 0 && (
          <Sure
            sure="Really delete?"
            class="button button-small"
            onConfirm={() =>
              void attempt(async () => {
                await desk.drop(new Set(own.map((a) => a.id)));
                setChosen(new Set());
              })
            }
          >
            Delete {own.length}
          </Sure>
        )}
        <span class="is-gap" />
        {last > 0 && (
          <>
            <button type="button" class="button button-small button-quiet" disabled={!at} onClick={() => setPage(at - 1)}>
              Newer
            </button>
            <span class="tone-muted">
              {at * PAGE + 1} to {Math.min(newest.length, (at + 1) * PAGE)} of {newest.length}
            </span>
            <button type="button" class="button button-small button-quiet" disabled={at === last} onClick={() => setPage(at + 1)}>
              Older
            </button>
          </>
        )}
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
      <section class="fs-scroll" aria-label="Answers as a table" tabIndex={0}>
        <table class="data-table">
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label="Choose all on this page"
                  checked={own.length === here.length}
                  onChange={(e) => setChosen(new Set(e.currentTarget.checked ? here.map((a) => a.id) : []))}
                />
              </th>
              {t.head.map((h, i) => (
                <th key={`${h}-${i}`} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {here.map((a, i) => (
              <tr key={a.id} class={chosen.has(a.id) ? 'is-chosen' : ''}>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`Choose the answer of ${stamp(a.at)}`}
                    checked={chosen.has(a.id)}
                    onChange={(e) => {
                      const next = new Set(chosen);
                      if (e.currentTarget.checked) next.add(a.id);
                      else next.delete(a.id);
                      setChosen(next);
                    }}
                  />
                </td>
                {t.rows[i].map((v, k) => (
                  <td key={k} class={typeof v === 'number' ? 'is-number' : ''}>
                    {k === 0 ? (
                      <button type="button" class="link-button" onClick={() => onOpen(a.id)}>
                        {v}
                      </button>
                    ) : (
                      v
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

/* ----------------------------------------------------------------------- one by one -- */

function FileView({ desk, file }: { desk: Desk; file: Answer['files'][number] }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let made = '';
    void desk.file(file).then((b) => {
      if (!b) return;
      made = URL.createObjectURL(b);
      setUrl(made);
    });
    return () => URL.revokeObjectURL(made);
  }, [file]);
  const picture = file.type.startsWith('image/') && file.type !== 'image/svg+xml';
  return (
    <span class="fs-file">
      {picture && url && <img src={url} alt={file.name} />}
      <button
        type="button"
        class="button button-small button-quiet"
        onClick={() =>
          attempt(async () => {
            const b = await desk.file(file);
            if (!b) throw new Error('This file is no longer there.');
            await saveFile(file.name, b, file.type);
          })
        }
      >
        Save {file.name}
      </button>
    </span>
  );
}
function Single({ desk, list, at, onAt, onChange }: { desk: Desk; list: readonly Answer[]; at: string; onAt: (id: string) => void; onChange: (a: Answer) => void }) {
  const i = Math.max(
    0,
    list.findIndex((a) => a.id === at),
  );
  const a = list[i];
  if (!a) return null;
  const marks = desk.form.quiz ? score(desk.form, a.data) : null;
  return (
    <div class="fs-single">
      <div class="is-row">
        <button type="button" class="button button-small" disabled={!i} onClick={() => onAt(list[i - 1].id)}>
          Before
        </button>
        <span role="status">
          {i + 1} of {list.length}
        </span>
        <button type="button" class="button button-small" disabled={i === list.length - 1} onClick={() => onAt(list[i + 1].id)}>
          Next
        </button>
        <span class="is-gap" />
        <button type="button" class="button button-small button-quiet" onClick={() => onChange(a)}>
          Correct…
        </button>
        <Sure sure="Really delete?" class="button button-small button-quiet" onConfirm={() => void attempt(() => desk.drop(new Set([a.id])))}>
          Delete
        </Sure>
      </div>
      <p class="tone-muted">
        {stamp(a.at)}
        {a.lang ? `, in ${LANGUAGE_NAMES[a.lang] ?? a.lang}` : ''}
        {a.seconds ? `, in ${a.seconds < 90 ? `${a.seconds} seconds` : `${Math.round(a.seconds / 60)} minutes`}` : ''},{' '}
        {{ server: 'by the server', file: 'from a file', paper: 'on paper', typed: 'typed in' }[a.source]}
        {marks ? `. ${marks.got} of ${marks.of} points` : ''}
      </p>
      <dl>
        {desk.form.items.filter(answered).map((q: Question) => {
          const files = a.files.filter((f) => f.field === q.id || f.field === `${q.id}:other`);
          const text = said(q, a.data[q.id]);
          return (
            <div key={q.id}>
              <dt>{q.title || nameOf(q)}</dt>
              <dd class={text || files.length ? '' : 'tone-muted'}>
                {['file', 'sign'].includes(q.kind) && files.length ? '' : text || (files.length ? '' : 'Not answered')}
                {marks && marks.each[q.id] !== undefined && <span class={marks.each[q.id] ? 'tone-ok' : 'tone-bad'}> {marks.each[q.id] ? '✓ right' : '✗ not right'}</span>}
                {files.map((f) => (
                  <FileView key={f.data} desk={desk} file={f} />
                ))}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

/* ------------------------------------------------------------------------- compare -- */

function Compare({ form, list }: { form: Form; list: readonly Answer[] }) {
  const able = form.items.filter(canCross);
  const [ids, setIds] = useState<[string, string]>([able[0]?.id ?? '', able[1]?.id ?? '']);
  const [a, b] = ids.map((id) => able.find((q) => q.id === id));
  const t = useMemo(() => (a && b && a !== b ? crossed(a, b, list) : null), [a, b, list]);
  if (able.length < 2) return <p class="tone-muted">Two questions with choices, or scales, are needed to compare them.</p>;
  const options = able.map((q) => [q.id, nameOf(q)] as const);
  const words = (): string => {
    if (!t?.df) return 'There are too few different answers to say anything.';
    const often = t.p < 0.0001 ? 'in less than one of 10,000 cases' : `in ${t.p > 0.1 ? `${Math.round(t.p * 100)} of 100` : `${nice(Number((t.p * 1000).toPrecision(2)))} of 1,000`} cases`;
    const strong = t.v < 0.1 ? 'hardly' : t.v < 0.3 ? 'a little' : t.v < 0.5 ? 'clearly' : 'strongly';
    const verdict = t.p < 0.05 ? `The answers go together ${strong}` : 'Nothing shows that the answers go together';
    return `${verdict}: if they had nothing to do with each other, chance alone would give a difference like this ${often}.${t.few ? ' Some cells expect fewer than five people, so take this with care.' : ''}`;
  };
  return (
    <div class="fs-compare">
      <div class="is-row">
        <Pick label="Rows" value={ids[0]} options={options} onChange={(v) => setIds([v, ids[1]])} />
        <Pick label="Columns" value={ids[1]} options={options} onChange={(v) => setIds([ids[0], v])} />
      </div>
      {t && a && b ? (
        <>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable from the keyboard */}
          <section class="fs-scroll" aria-label="Compared" tabIndex={0}>
            <table class="data-table fs-cross">
              <thead>
                <tr>
                  <td />
                  {t.columns.map((c) => (
                    <th key={c} scope="col">
                      {c}
                    </th>
                  ))}
                  <th scope="col">All</th>
                </tr>
              </thead>
              <tbody>
                {t.rows.map((r, i) => {
                  const sum = t.counts[i].reduce((x, y) => x + y, 0);
                  return (
                    <tr key={r}>
                      <th scope="row">{r}</th>
                      {t.counts[i].map((n, j) => (
                        <td key={t.columns[j]} style={{ '--part': String(sum ? n / sum : 0) }}>
                          <strong>{percent(sum ? n / sum : 0)}</strong> <small>{n}</small>
                        </td>
                      ))}
                      <td>{sum}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <p>{words()}</p>
          {t.df > 0 && (
            <p class="tone-muted">
              Chi-square {nice(t.chi)} with {t.df} degrees of freedom, p = {t.p < 0.0001 ? '< 0.0001' : t.p.toPrecision(2)}, Cramér’s V {t.v.toFixed(2)}, {plural(t.n, 'answer', 'answers')} to both.
              {a.kind === 'many' || b.kind === 'many' ? ' Where several could be chosen, a person counts more than once, and the test only gives a hint.' : ''}
            </p>
          )}
        </>
      ) : (
        <p class="tone-muted">Choose two different questions.</p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- typing answers in -- */

/** The form in a dialog: to type in what came on paper or by telephone, or to correct an answer. */
export function TypeDialog({ desk, answer, onClose }: { desk: Desk; answer: Answer | null; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    const h = host.current;
    if (!h) return;
    const root = h.shadowRoot ?? h.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    const box = document.createElement('div');
    root.replaceChildren(style, box);
    const run = startForm(
      box,
      { ...desk.form, kiosk: 0, reveal: false },
      {
        on: onColour(desk.form.look.colour),
        again: !answer,
        start: answer?.data,
        language: answer?.lang || desk.form.languages[0],
        send: async (data, files, more) => {
          if (answer) {
            await desk.replace(answer.id, data);
            notify('Corrected.');
            setTimeout(onClose, 0);
            return null;
          }
          await desk.takeIn([
            {
              id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
              at: Date.now(),
              source: 'typed',
              data,
              files,
              lang: more.lang,
              seconds: more.seconds,
              score: more.score ?? null,
            },
          ]);
          setN((v) => v + 1);
          return null;
        },
      },
    );
    return () => run.stop();
  }, []);
  return (
    <Dialog title={answer ? 'Correct the answer' : 'Type in an answer'} onClose={onClose} wide testId="fs-type">
      {n > 0 && <p role="status">{plural(n, 'answer', 'answers')} typed in.</p>}
      <div ref={host} class="fs-typing" />
    </Dialog>
  );
}

/* ------------------------------------------------------------------------- the view -- */

type Look = 'summary' | 'table' | 'single' | 'compare';
export function AnswersView({ desk, waiting, onOpenFile, onPaper }: { desk: Desk; waiting: string; onOpenFile: () => void; onPaper: () => void }) {
  const [look, setLook] = useState<Look>('summary');
  const [filters, setFilters] = useState<Filter[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [at, setAt] = useState('');
  const [win, setWin] = useState<'save' | 'type' | null>(null);
  const [fix, setFix] = useState<Answer | null>(null);
  const f = desk.form;
  const day = (d: string, more = 0) => (d ? new Date(`${d}T00:00:00`).getTime() + more * 86_400_000 : 0);
  const list = useMemo(() => filtered(desk.answers, filters, day(from), day(to, 1)), [desk.answers, filters, from, to]);
  const pick = (q: string, value: string) => setFilters((v) => (v.some((x) => x.q === q && x.value === value) ? v.filter((x) => x.q !== q) : [...v.filter((x) => x.q !== q), { q, value }]));
  const nameFilter = (x: Filter): string => {
    const q = f.items.find((y) => y.id === x.q);
    return q ? `${nameOf(q)}: ${x.value === 'other:' ? 'Other' : said(q, x.value)}` : '';
  };
  const spoken = [...filters.map(nameFilter), from && `from ${from}`, to && `to ${to}`].filter(Boolean).join('; ');
  const note = `${plural(list.length, 'answer', 'answers')}${list.length ? `, ${stamp(list[0].at).slice(0, 10)} to ${stamp(list[list.length - 1].at).slice(0, 10)}` : ''}${spoken ? `. Only: ${spoken}` : ''}.`;
  const ways = (
    <span class="is-row">
      <button type="button" class="button button-small" onClick={() => setWin('type')} disabled={!f.items.some(answered)}>
        Type in…
      </button>
      <button type="button" class="button button-small" onClick={onPaper} disabled={!f.items.some(answered)}>
        Read filled sheets…
      </button>
      <button type="button" class="button button-small" onClick={onOpenFile}>
        Open a file with answers…
      </button>
    </span>
  );
  return (
    <div class="fs-answers">
      {waiting && (
        <p class="tone-muted" role="status">
          {waiting}
        </p>
      )}
      {!desk.answers.length ? (
        <div class="fs-none">
          <h2>No answers yet</h2>
          <p>What people send through the Benchtop server comes here by itself. Answers from a tablet, on paper or by telephone can be brought in:</p>
          {ways}
        </div>
      ) : (
        <>
          <div class="fs-bar">
            <Segmented
              label="Answers as"
              value={look}
              onChange={setLook}
              choices={[
                { value: 'summary', label: 'Summary' },
                { value: 'table', label: 'Table' },
                { value: 'single', label: 'One by one' },
                { value: 'compare', label: 'Compare' },
              ]}
            />
            <label class="fs-date">
              From
              <input class="input" type="date" value={from} onInput={(e) => setFrom(e.currentTarget.value)} />
            </label>
            <label class="fs-date">
              to
              <input class="input" type="date" value={to} onInput={(e) => setTo(e.currentTarget.value)} />
            </label>
            <span class="is-gap" />
            <button type="button" class="button button-small button-primary" onClick={() => setWin('save')}>
              Save…
            </button>
          </div>
          {(filters.length > 0 || from || to) && (
            <div class="is-row fs-filters">
              <span>
                {list.length} of {desk.answers.length}
              </span>
              {filters.map((x) => (
                <button key={x.q} type="button" class="button button-small" aria-label={`Remove the filter ${nameFilter(x)}`} onClick={() => setFilters(filters.filter((y) => y !== x))}>
                  {nameFilter(x)} ×
                </button>
              ))}
              <button
                type="button"
                class="button button-small button-quiet"
                onClick={() => {
                  setFilters([]);
                  setFrom('');
                  setTo('');
                }}
              >
                All answers
              </button>
            </div>
          )}
          <div class="fs-results">
            {!list.length ? (
              <p class="tone-muted">No answer fits all of this.</p>
            ) : look === 'summary' ? (
              <Summary form={f} list={list} filters={filters} onPick={pick} />
            ) : look === 'table' ? (
              <Table
                desk={desk}
                list={list}
                onOpen={(id) => {
                  setAt(id);
                  setLook('single');
                }}
              />
            ) : look === 'single' ? (
              <Single
                desk={desk}
                list={list}
                at={at || list[list.length - 1].id}
                onAt={setAt}
                onChange={(a) => {
                  setFix(a);
                  setWin('type');
                }}
              />
            ) : (
              <Compare form={f} list={list} />
            )}
          </div>
          <div class="fs-bar">{ways}</div>
        </>
      )}
      {win === 'save' && <SaveDialog desk={desk} list={list} note={note} onClose={() => setWin(null)} />}
      {win === 'type' && (
        <TypeDialog
          desk={desk}
          answer={fix}
          onClose={() => {
            setWin(null);
            setFix(null);
          }}
        />
      )}
    </div>
  );
}
