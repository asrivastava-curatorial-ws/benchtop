/** The studio's smaller windows: the list of forms, questions from a text, and translations. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { TEMPLATES, texts } from '../../lib/form/model';
import { toCsv } from '../../lib/form/results';
import { LANGUAGE_NAMES } from '../../lib/form/runtime';
import { questionsFrom } from '../../lib/form/text';
import { pickFile, readTextFile, saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { pasted } from './_fs-build';
import { Desk, type Listed, listForms } from './_fs-state';
import { Sure } from './_shared';
import { Check, Dialog, Pick } from './_studio';

export function FormsDialog({ desk, onClose, onOpen, onNew }: { desk: Desk; onClose: () => void; onOpen: (id: string) => void; onNew: (template: number) => void }) {
  const [list, setList] = useState<Listed[] | null>(null);
  useEffect(() => {
    void desk.keep().then(listForms).then(setList);
  }, []);
  return (
    <Dialog title="Forms" testId="fs-forms" wide onClose={onClose}>
      <div role="group" aria-label="New" class="fs-kinds">
        <h3>New</h3>
        <div>
          {TEMPLATES.map((t, i) => (
            <button key={t.name} type="button" class="fs-kind" onClick={() => onNew(i)}>
              <strong>{t.name}</strong>
              <span>{t.what}</span>
            </button>
          ))}
        </div>
      </div>
      {!!list?.length && (
        <>
          <h3 class="fs-h3">Your forms</h3>
          <ul class="is-list as-projects">
            {list.map((s) => (
              <li key={s.id}>
                <button type="button" class="as-project" aria-current={s.id === desk.form.id ? 'true' : undefined} onClick={() => (s.id === desk.form.id ? onClose() : onOpen(s.id))}>
                  <strong>{s.name}</strong>
                  <span>
                    {s.answers} {s.answers === 1 ? 'answer' : 'answers'}, changed {new Date(s.changed).toLocaleString()}
                  </span>
                </button>
                {s.id !== desk.form.id && (
                  <Sure
                    sure={s.answers ? `With its ${s.answers} answers?` : 'Really delete?'}
                    onConfirm={() =>
                      void attempt(async () => {
                        await Desk.remove(s.id);
                        setList(await listForms());
                      })
                    }
                  >
                    Delete
                  </Sure>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}

const SAMPLE = `1. How did you hear of us? *
a) Newspaper
b) Friends
c) Other

2. What would you like to see? (as many as fit)
☐ Robots
☐ Space

3. Anything else? ________________`;
export function TextDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const [text, setText] = useState('');
  const got = useMemo(() => questionsFrom(text), [text]);
  return (
    <Dialog
      title="Questions from a text"
      onClose={onClose}
      wide
      testId="fs-text"
      actions={
        <button
          type="button"
          class="button button-primary"
          disabled={!got.items.length}
          onClick={() => {
            onClose();
            desk.add(got.items, 'Questions from a text');
            if (got.quiz && !desk.form.quiz) desk.set('Quiz', { quiz: true });
            pasted(got.items.length);
          }}
        >
          Add {got.items.length === 1 ? 'one question' : `${got.items.length} questions`}
        </button>
      }
    >
      <p>
        Paste questions as they stand in a letter or a document: one after the other, the choices below each. A line “ANSWER: B” below the choices, or [x] before one, says what is right and makes it a
        quiz.
      </p>
      <label class="fs-words">
        Text
        <textarea class="input fs-text" rows={12} placeholder={SAMPLE} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      </label>
      {got.items.length > 0 && (
        <ol class="fs-found">
          {got.items.map((q) => (
            <li key={q.id}>
              {q.title}{' '}
              <span class="tone-muted">
                {q.choices.length
                  ? q.choices.map((c) => `${q.right.includes(c.id) ? '✓ ' : ''}${c.text}`).join(', ')
                  : { long: 'long text', text: 'short text', yesno: 'yes or no', scale: `${q.min} to ${q.max}` }[q.kind as string] || q.kind}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}

export function LanguagesDialog({ desk, onClose }: { desk: Desk; onClose: () => void }) {
  const f = desk.form;
  const [lang, setLang] = useState(f.languages[1] ?? '');
  const all = useMemo(() => texts(f), [f]);
  const own = f.tr[lang] ?? {};
  const name = (l: string) => LANGUAGE_NAMES[l] ?? l;
  const left = (l: string) => all.filter((t) => !f.tr[l]?.[t.key]?.trim()).length;
  const put = (words: Record<string, string>, key = '') => desk.set('Translate', { tr: { ...f.tr, [lang]: { ...own, ...words } } }, key);
  return (
    <Dialog
      title="Languages and translations"
      onClose={onClose}
      wide
      testId="fs-languages"
      actions={
        lang ? (
          <>
            <button
              type="button"
              class="button"
              onClick={() =>
                attempt(async () => {
                  const csv = toCsv({ head: ['key', 'where', name(f.languages[0]), name(lang)], rows: all.map((t) => [t.key, t.where, t.text, own[t.key] ?? '']) });
                  await saveFile(`${f.title.replace(/[^\p{L}\p{M}\p{N} -]+/gu, ' ').trim() || 'Form'}, ${lang}.csv`, csv, 'text/csv');
                })
              }
            >
              Save for a translator (.csv)
            </button>
            <button
              type="button"
              class="button"
              onClick={() =>
                attempt(async () => {
                  const file = await pickFile('.csv,.tsv,text/csv');
                  if (!file) return;
                  const { parse } = await import('papaparse');
                  const rows = parse<string[]>((await readTextFile(file)).replace(/^\uFEFF/, ''), { skipEmptyLines: true }).data;
                  const keys = new Set(all.map((t) => t.key));
                  const words = Object.fromEntries(rows.filter((r) => keys.has(r[0]) && r[3]?.trim()).map((r) => [r[0], r[3].replace(/^'(?=[=+\-@])/, '').trim()]));
                  const n = Object.keys(words).length;
                  if (!n) throw new Error('No translation was found: the first column has to hold the keys, the fourth the translations.');
                  put(words);
                  notify(`${n} translations read.`);
                })
              }
            >
              Read it back
            </button>
          </>
        ) : undefined
      }
    >
      <div class="is-row">
        <Pick
          label="The form is written in"
          value={f.languages[0]}
          options={Object.keys(LANGUAGE_NAMES).map((l) => [l, name(l)] as const)}
          onChange={(l) => desk.set('Language', { languages: [l, ...f.languages.slice(1).filter((x) => x !== l)] })}
        />
      </div>
      <fieldset class="fs-langs">
        <legend>Also in</legend>
        {Object.keys(LANGUAGE_NAMES)
          .filter((l) => l !== f.languages[0])
          .map((l) => (
            <Check
              key={l}
              label={`${name(l)}${f.languages.includes(l) ? (left(l) ? `, ${left(l)} to translate` : ', complete') : ''}`}
              on={f.languages.includes(l)}
              onChange={(on) => {
                desk.set('Languages', { languages: on ? [...f.languages, l] : f.languages.filter((x) => x !== l) });
                if (on) setLang(l);
                else if (lang === l) setLang('');
              }}
            />
          ))}
      </fieldset>
      {f.languages.length > 1 && <Pick label="Translate into" value={lang} options={[['', '–'], ...f.languages.slice(1).map((l) => [l, name(l)] as const)]} onChange={setLang} />}
      {lang && f.languages.includes(lang) && (
        <table class="data-table fs-translate">
          <tbody>
            {all.map((t) => (
              <tr key={t.key}>
                <th scope="row">{t.text}</th>
                <td>
                  <input
                    class="input"
                    lang={lang}
                    dir={lang === 'ur' ? 'rtl' : undefined}
                    aria-label={`${t.text}, in ${name(lang)}`}
                    value={own[t.key] ?? ''}
                    onInput={(e) => put({ [t.key]: e.currentTarget.value }, `tr ${lang} ${t.key}`)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p class="tone-muted">Buttons and messages such as “Next” and “Please answer this question” are translated already. What has no translation is shown in the form’s own language.</p>
    </Dialog>
  );
}
