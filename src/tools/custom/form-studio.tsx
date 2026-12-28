/** Form & Survey Studio: questions, conditions and quizzes; answers through the network, from a tablet or on paper; and what they say. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { useIncomingFiles } from '../../app/handoff';
import { newId, TEMPLATES, troubles } from '../../lib/form/model';
import { LANGUAGE_NAMES } from '../../lib/form/runtime';
import { questionsFrom, toText } from '../../lib/form/text';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { copyText, pickFiles, readTextFile, saveFile } from '../../platform';
import { attempt, notify } from '../../ui/toast';
import { defineWorkspaceTool } from '../types';
import { AnswersView } from './_fs-answers';
import { AddDialog, FormPanel, Outline, pasted, QuestionPanel, Stage } from './_fs-build';
import { FormsDialog, LanguagesDialog, TextDialog } from './_fs-dialogs';
import { PaperDialog, ShareView } from './_fs-share';
import { Desk, formFile, readFile } from './_fs-state';
import { useHub } from './_hub';
import { Segmented } from './_shared';
import { Dialog, isTyping, keyOf, type Menu, MenuBar, OwnWindow, Pick, Splitter, Tabs } from './_studio';

type Tab = 'build' | 'share' | 'answers';
type Window = 'forms' | 'add' | 'text' | 'languages' | 'paper' | 'keys' | null;
const ACCEPT = '.benchtop-form,.json,.txt,.md,application/json,text/plain';

function FormStudio() {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [, again] = useState(0);
  const [tab, setTab] = useState<Tab>('build');
  const [win, setWin] = useState<Window>(null);
  const [trying, setTrying] = useState(false);
  const [width, setWidth] = useState('0');
  const [lang, setLang] = useState('');
  const [side, setSide] = useState(330);
  const [status, setStatus] = useHub();
  const [waiting, setWaiting] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const tabbed = useRef(false);

  const use = (d: Desk) => {
    void saveDocument('form-studio:last', d.form.id);
    const hook = globalThis as { __benchtopForm?: Desk };
    if ('__benchtopForm' in globalThis) hook.__benchtopForm = d;
    setDesk(d);
    setWaiting('');
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      const last = await loadDocument<string>('form-studio:last');
      const d = (last && (await Desk.open(last))) || new Desk(TEMPLATES[1].make());
      if (live) use(d);
      else void d.close();
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!desk) return;
    const off = desk.listen(() => again((n) => n + 1));
    return () => {
      off();
      void desk.close();
    };
  }, [desk]);

  // Whatever came in on the server is brought here as soon as the server tells of it.
  const entries = desk?.site(status)?.entries ?? 0;
  const seen = useRef('');
  useEffect(() => {
    if (!desk || !entries) return;
    const mark = `${desk.form.id} ${entries}`;
    if (seen.current === mark || !desk.ready) return;
    void desk.fetchInbox().then(
      (n) => {
        seen.current = mark;
        if (n) notify(n === 1 ? 'One new answer.' : `${n} new answers.`);
        setWaiting('');
      },
      (e) => setWaiting(`The answers on the server could not be fetched: ${(e as Error).message ?? e}`),
    );
  }, [desk, entries, desk?.ready]);

  const bring = async (files: readonly File[]) => {
    for (const file of files) {
      const text = await readTextFile(file);
      if (!/^\s*\{/.test(text)) {
        const got = questionsFrom(text);
        if (!got.items.length || !desk) throw new Error(`${file.name}: no question was found in it.`);
        desk.add(got.items, 'Questions from a text');
        if (got.quiz) desk.set('Quiz', { quiz: true });
        pasted(got.items.length);
        continue;
      }
      const d = readFile(text);
      if ('form' in d) {
        // A form that is here already comes as another one, so that nothing is lost.
        const known = await Desk.open(d.form.id);
        const next = new Desk(known && JSON.stringify(known.form.items) !== JSON.stringify(d.form.items) ? { ...d.form, id: newId() + newId(), slug: '' } : d.form, true);
        await new Promise<void>((ok) => {
          const off = next.listen(() => {
            if (!next.ready) return;
            off();
            ok();
          });
        });
        const n = await next.takeIn(d.answers);
        await next.keep();
        use(next);
        notify(n ? `The form and ${n === 1 ? 'one answer' : `${n} answers`} are open.` : 'The form is open.');
      } else {
        const to = desk?.form.id === d.of ? desk : await Desk.open(d.of);
        if (!to) throw new Error(`These are answers to “${d.title}”, and that form is not here. Open the form first.`);
        const n = await to.takeIn(d.answers);
        if (to !== desk) use(to);
        setTab('answers');
        notify(n ? `${n === 1 ? 'One answer is' : `${n} answers are`} new.` : 'All of these answers were here already.');
      }
    }
  };
  useIncomingFiles((files) => void attempt(() => bring(files)));
  const openFiles = () => attempt(async () => bring(await pickFiles(ACCEPT)));
  const saveForm = () =>
    attempt(async () => {
      if (desk) await saveFile(`${desk.slug}.benchtop-form`, await formFile(desk, false), 'application/json');
    });

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (!desk || win || e.defaultPrevented) return;
    if (root.current && !root.current.isConnected) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (isTyping(e) && !(ctrl && ['z', 'y', 's', 'o'].includes(e.key.toLowerCase()) && !(e.key.toLowerCase() === 'z' && (e.target as HTMLElement).matches('textarea, input[type="date"]')))) return;
    const el = e.target instanceof Element ? e.target.closest('button, a, summary, input, select, [role="button"], [role="separator"]') : null;
    if (el && tabbed.current && (e.key === ' ' || e.key === 'Enter')) return;
    if (el?.matches('input, select, [role="separator"], [role="tab"]') && e.key.startsWith('Arrow')) return;
    const build = tab === 'build' && !trying;
    const run: Record<string, () => unknown> = {
      ArrowDown: () => build && desk.go(1),
      ArrowUp: () => build && desk.go(-1),
      'Alt+ArrowDown': () => build && desk.step1(1),
      'Alt+ArrowUp': () => build && desk.step1(-1),
      Delete: () => build && desk.remove(),
      Insert: () => build && setWin('add'),
      'Ctrl+D': () => build && desk.twice(),
      'Ctrl+Z': desk.undo,
      'Ctrl+Shift+Z': desk.redo,
      'Ctrl+Y': desk.redo,
      'Ctrl+O': openFiles,
      'Ctrl+S': saveForm,
      F1: () => setWin('keys'),
      F5: () => {
        setTab('build');
        setTrying(!trying);
      },
    };
    const f = run[keyOf(e)];
    if (!f) return;
    e.preventDefault();
    f();
  };
  useEffect(() => {
    const d = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbed.current = true;
      keys.current(e);
    };
    const mouse = () => {
      tabbed.current = false;
    };
    addEventListener('keydown', d);
    addEventListener('pointerdown', mouse, true);
    return () => {
      removeEventListener('keydown', d);
      removeEventListener('pointerdown', mouse, true);
    };
  }, []);

  if (!desk) return <div class="tool tool-frame fs-studio" />;
  const f = desk.form;
  const q = desk.question;
  const language = f.languages.includes(lang) ? lang : f.languages[0];
  const wrong = troubles(f).length;
  const MENUS: Menu[] = [
    {
      label: 'File',
      items: [
        { label: 'New or open…', run: () => setWin('forms') },
        { label: 'Open a file…', keys: 'Ctrl+O', run: openFiles },
        null,
        { label: 'Save the form as a file…', keys: 'Ctrl+S', run: saveForm },
        {
          label: 'Copy as text',
          off: !f.items.length,
          run: () =>
            attempt(async () => {
              await copyText(toText(f));
              notify('Copied.');
            }),
        },
        {
          label: 'Duplicate the form without its answers',
          run: () => use(new Desk({ ...f, id: newId() + newId(), slug: '', title: `${f.title} (copy)`, changed: Date.now() }, true)),
        },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: `Undo${desk.undoName ? ` ${desk.undoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Z', off: !desk.undoName, run: desk.undo },
        { label: `Redo${desk.redoName ? ` ${desk.redoName.toLowerCase()}` : ''}`, keys: 'Ctrl+Shift+Z', off: !desk.redoName, run: desk.redo },
        null,
        { label: 'Add a question…', keys: 'Insert', run: () => setWin('add') },
        { label: 'Questions from a text…', run: () => setWin('text') },
        null,
        { label: 'Move up', keys: 'Alt+ArrowUp', off: !q, run: () => desk.step1(-1) },
        { label: 'Move down', keys: 'Alt+ArrowDown', off: !q, run: () => desk.step1(1) },
        { label: 'Duplicate', keys: 'Ctrl+D', off: !q, run: () => desk.twice() },
        { label: 'Delete', keys: 'Delete', off: !q, run: () => desk.remove() },
      ],
    },
    {
      label: 'Form',
      items: [
        { label: 'Try it', keys: 'F5', on: trying, run: () => setTrying(!trying) },
        { label: 'Title, look and course', run: () => desk.choose('') },
        { label: 'Languages and translations…', run: () => setWin('languages') },
        null,
        { label: 'Read filled sheets…', off: !f.items.length, run: () => setWin('paper') },
        { label: 'Keys…', keys: 'F1', run: () => setWin('keys') },
      ],
    },
  ];
  return (
    <div
      class="tool tool-frame fs-studio"
      ref={root}
      onDragOver={(e) => e.dataTransfer?.types.includes('Files') && e.preventDefault()}
      onDrop={(e) => {
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void attempt(() => bring(files));
      }}
    >
      <header class="is-top">
        <MenuBar label="Form & Survey Studio" menus={MENUS} />
        <input
          class="as-title"
          aria-label="Name of the form"
          value={f.title}
          onChange={(e) => desk.set('Title', { title: e.currentTarget.value.trim() || f.title }, 'title')}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <Tabs
          label="The form"
          value={tab}
          onChange={setTab}
          items={[
            ['build', 'Questions'],
            ['share', wrong ? `Share (${wrong} to look at)` : 'Share'],
            ['answers', desk.answers.length ? `Answers (${desk.answers.length})` : 'Answers'],
          ]}
        />
        <OwnWindow id="form-studio" title="Form & Survey Studio" />
      </header>
      {tab === 'build' ? (
        <div class="fs-body" style={{ '--side': `${side}px` }}>
          <Outline desk={desk} onAdd={() => setWin('add')} />
          <div class="fs-middle">
            <div class="fs-tools" role="toolbar" aria-label="The form">
              <Segmented
                label="The form"
                value={trying ? 'try' : 'edit'}
                onChange={(v) => setTrying(v === 'try')}
                choices={[
                  { value: 'edit', label: 'All questions' },
                  { value: 'try', label: 'Try it' },
                ]}
              />
              <Segmented
                label="Width"
                value={width}
                onChange={setWidth}
                choices={[
                  { value: '0', label: 'Wide' },
                  { value: '390', label: 'Phone' },
                ]}
              />
              {f.languages.length > 1 && <Pick label="Language" hideLabel value={language} options={f.languages.map((l) => [l, LANGUAGE_NAMES[l] ?? l] as const)} onChange={setLang} />}
              <span class="is-gap" />
              {q && !trying && (
                <>
                  <button type="button" class="button button-small button-quiet" title="Move up (Alt+↑)" aria-label="Move the question up" onClick={() => desk.step1(-1)}>
                    ↑
                  </button>
                  <button type="button" class="button button-small button-quiet" title="Move down (Alt+↓)" aria-label="Move the question down" onClick={() => desk.step1(1)}>
                    ↓
                  </button>
                  <button type="button" class="button button-small button-quiet" onClick={() => desk.twice()}>
                    Duplicate
                  </button>
                  <button type="button" class="button button-small button-quiet" onClick={() => desk.remove()}>
                    Delete
                  </button>
                </>
              )}
            </div>
            <Stage key={trying ? 'try' : 'edit'} desk={desk} trying={trying} lang={language} width={Number(width)} />
          </div>
          <Splitter label="Width of the settings" value={side} min={260} max={520} onChange={setSide} side="after" />
          <div class="fs-side">{q ? <QuestionPanel key={q.id} desk={desk} q={q} /> : <FormPanel desk={desk} onLanguages={() => setWin('languages')} />}</div>
        </div>
      ) : tab === 'share' ? (
        <ShareView desk={desk} status={status} onStatus={setStatus} onBuild={() => setTab('build')} onPaper={() => setWin('paper')} />
      ) : (
        <AnswersView desk={desk} waiting={waiting} onOpenFile={openFiles} onPaper={() => setWin('paper')} />
      )}
      {win === 'forms' && (
        <FormsDialog
          desk={desk}
          onClose={() => setWin(null)}
          onNew={(i) => {
            setWin(null);
            setTab('build');
            use(new Desk(TEMPLATES[i].make()));
          }}
          onOpen={(id) =>
            void attempt(async () => {
              const d = await Desk.open(id);
              if (!d) throw new Error('This form could not be read.');
              setWin(null);
              use(d);
            })
          }
        />
      )}
      {win === 'add' && <AddDialog desk={desk} onClose={() => setWin(null)} onText={() => setWin('text')} />}
      {win === 'text' && <TextDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'languages' && <LanguagesDialog desk={desk} onClose={() => setWin(null)} />}
      {win === 'paper' && (
        <PaperDialog
          desk={desk}
          onClose={() => {
            setWin(null);
            if (desk.answers.length) setTab('answers');
          }}
        />
      )}
      {win === 'keys' && (
        <Dialog title="Keys" onClose={() => setWin(null)}>
          <table class="data-table">
            <tbody>
              {(
                [
                  ['↑ ↓', 'The question before or after'],
                  ['Alt+↑, Alt+↓', 'Move the question, or a choice while you type in it'],
                  ['Insert', 'Add a question'],
                  ['Enter', 'In a choice: the next one. Several lines can be pasted at once'],
                  ['Ctrl+D, Delete', 'Duplicate, delete'],
                  ['F5', 'Try it'],
                  ['Ctrl+Z, Ctrl+Shift+Z', 'Undo, redo'],
                  ['Ctrl+O, Ctrl+S', 'Open a file, save the form as a file'],
                ] as const
              ).map(([k, what]) => (
                <tr key={k}>
                  <th scope="row">
                    <kbd>{k}</kbd>
                  </th>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Dialog>
      )}
    </div>
  );
}
export default defineWorkspaceTool(FormStudio);
