/** Form & Survey Studio's form at work: history, the answers, and the server that collects them. */
import { type Form, type Kind, newForm, newId, newQuestion, type Question, slugOf } from '../../lib/form/model';
import { formPage } from '../../lib/form/page';
import { type Answer, type AnswerFile, answerFrom } from '../../lib/form/results';
import { loadDocument, saveDocument } from '../../lib/kv-store';
import { type HubSite, type HubStatus, hubInbox, hubInboxFile, hubInboxRemove, hubPublish, hubSetSite, hubUnpublish, newSite } from '../../platform/hub';

export interface Listed {
  id: string;
  name: string;
  questions: number;
  answers: number;
  changed: number;
}
interface Step {
  form: Form;
  name: string;
  at: string;
}
const LIST = 'form-studio:forms';
const keyOf = (id: string) => `form-studio:form:${id}`;
const answersKey = (id: string) => `form-studio:answers:${id}`;
const fileKey = (answer: string, n: number) => `form-studio:file:${answer}:${n}`;
/** Files are kept beside the answers under a key of their own. */
const KEPT = 'kept:';
export const listForms = async (): Promise<Listed[]> => ((await loadDocument<Listed[]>(LIST)) ?? []).filter((x) => typeof x?.id === 'string').sort((a, b) => b.changed - a.changed);

const isForm = (f: unknown): f is Form => !!f && (f as Form).v === 1 && Array.isArray((f as Form).items) && Array.isArray((f as Form).languages);
/** Fills in whatever a form from elsewhere, or from an older version, does not have. */
export const whole = (f: Form): Form => ({ ...newForm(), ...f, look: { ...newForm().look, ...f.look }, items: f.items.map((q) => ({ ...newQuestion(q.kind), ...q })) });

export class Desk {
  form: Form;
  /** The chosen question; empty for the form as a whole. */
  at = '';
  answers: Answer[] = [];
  /** Answers have been read from the store. */
  ready = false;
  private past: Step[] = [];
  private future: Step[] = [];
  private lastKey = '';
  private readonly listeners = new Set<() => void>();
  private timer = 0;
  private closed = false;
  private asked = false;
  private fetching = false;

  constructor(
    form: Form,
    /** It is in the list of forms already, or belongs there. */
    private listed = false,
  ) {
    this.form = form;
    void loadDocument<Answer[]>(answersKey(form.id)).then((list) => {
      this.answers = [...(Array.isArray(list) ? list : []), ...this.answers];
      this.ready = true;
      this.tell();
    });
  }
  static async open(id: string): Promise<Desk | null> {
    const f = await loadDocument<Form>(keyOf(id));
    return isForm(f) ? new Desk(whole(f), true) : null;
  }
  static async remove(id: string): Promise<void> {
    const answers = (await loadDocument<Answer[]>(answersKey(id))) ?? [];
    for (const a of answers) for (const f of a.files) if (f.data.startsWith(KEPT)) await saveDocument(f.data.slice(KEPT.length), null);
    await saveDocument(answersKey(id), null);
    await saveDocument(keyOf(id), null);
    await saveDocument(
      LIST,
      (await listForms()).filter((x) => x.id !== id),
    );
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    await this.keep();
    this.listeners.clear();
  }
  listen(f: () => void): () => void {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }
  tell(): void {
    if (this.asked) return;
    this.asked = true;
    queueMicrotask(() => {
      this.asked = false;
      for (const f of this.listeners) f();
    });
  }
  async keep(): Promise<void> {
    // A template nobody has touched is not worth a line in the list.
    if (!this.listed && !this.past.length && !this.answers.length) return;
    this.listed = true;
    await saveDocument(keyOf(this.form.id), this.form);
    const own: Listed = { id: this.form.id, name: this.form.title, questions: this.form.items.length, answers: this.answers.length, changed: this.form.changed || Date.now() };
    await saveDocument(LIST, [own, ...(await listForms()).filter((x) => x.id !== own.id)]);
  }
  private keepSoon(): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.keep(), 600);
  }

  /* -------------------------------------------------------------------- history -- */

  edit(name: string, change: (f: Form) => Form, key = ''): void {
    const next = change(this.form);
    if (next === this.form) return;
    if (!key || key !== this.lastKey) {
      this.past.push({ form: this.form, name, at: this.at });
      if (this.past.length > 200) this.past.shift();
    }
    this.lastKey = key;
    this.future = [];
    this.take({ ...next, changed: Date.now() });
  }
  private take(f: Form): void {
    this.form = f;
    if (!f.items.some((q) => q.id === this.at)) this.at = '';
    this.keepSoon();
    this.tell();
  }
  get undoName(): string {
    return this.past[this.past.length - 1]?.name ?? '';
  }
  get redoName(): string {
    return this.future[this.future.length - 1]?.name ?? '';
  }
  private step(from: Step[], to: Step[]): void {
    const s = from.pop();
    if (!s) return;
    to.push({ form: this.form, name: s.name, at: this.at });
    this.lastKey = '';
    this.at = s.at;
    this.take(s.form);
  }
  undo = (): void => this.step(this.past, this.future);
  redo = (): void => this.step(this.future, this.past);

  /* ------------------------------------------------------------------ questions -- */

  get question(): Question | null {
    return this.form.items.find((q) => q.id === this.at) ?? null;
  }
  choose(id: string): void {
    this.at = id;
    this.lastKey = '';
    this.tell();
  }
  go(by: number): void {
    const ids = ['', ...this.form.items.map((q) => q.id)];
    const next = ids[ids.indexOf(this.at) + by];
    if (next !== undefined) this.choose(next);
  }
  set(name: string, patch: Partial<Form>, key = ''): void {
    this.edit(name, (f) => ({ ...f, ...patch }), key);
  }
  change(name: string, patch: Partial<Question>, key = '', id = this.at): void {
    this.edit(name, (f) => ({ ...f, items: f.items.map((q) => (q.id === id ? { ...q, ...patch } : q)) }), key && `${key} ${id}`);
  }
  add(items: readonly Question[], name = 'Add a question'): void {
    if (!items.length) return;
    this.edit(name, (f) => {
      const i = this.at ? f.items.findIndex((q) => q.id === this.at) + 1 : f.items.length;
      return { ...f, items: [...f.items.slice(0, i), ...items, ...f.items.slice(i)] };
    });
    this.choose(items[items.length - 1].id);
  }
  addKind(kind: Kind): void {
    this.add([newQuestion(kind)]);
  }
  remove(): void {
    const i = this.form.items.findIndex((q) => q.id === this.at);
    if (i < 0) return;
    const next = this.form.items[i + 1] ?? this.form.items[i - 1];
    this.edit('Delete the question', (f) => ({ ...f, items: f.items.filter((q) => q.id !== this.at) }));
    this.choose(next?.id ?? '');
  }
  twice(): void {
    const q = this.question;
    if (!q) return;
    // Choices get names of their own, so that translations and right answers go with them.
    const fresh = new Map<string, string>([...q.choices, ...q.rows].map((c) => [c.id, newId()]));
    const id = newId();
    const own: Question = {
      ...q,
      id,
      name: '',
      choices: q.choices.map((c) => ({ ...c, id: fresh.get(c.id) ?? c.id })),
      rows: q.rows.map((c) => ({ ...c, id: fresh.get(c.id) ?? c.id })),
      right: q.right.map((r) => fresh.get(r) ?? r),
    };
    this.edit('Duplicate the question', (f) => {
      const tr = Object.fromEntries(
        Object.entries(f.tr).map(([lang, words]) => {
          const more = Object.entries(words)
            .filter(([k]) => k.startsWith(`${q.id}.`))
            .map(([k, v]) => {
              const [, part, choice] = k.split('.');
              return [choice ? `${id}.${part}.${fresh.get(choice) ?? choice}` : `${id}.${part}`, v];
            });
          return [lang, { ...words, ...Object.fromEntries(more) }];
        }),
      );
      const i = f.items.findIndex((x) => x.id === q.id) + 1;
      return { ...f, tr, items: [...f.items.slice(0, i), own, ...f.items.slice(i)] };
    });
    this.choose(id);
  }
  /** Puts the question before another, or at the end. */
  move(id: string, before: string | null): void {
    if (id === before) return;
    this.edit('Move the question', (f) => {
      const own = f.items.find((q) => q.id === id);
      if (!own) return f;
      const rest = f.items.filter((q) => q.id !== id);
      const i = before ? rest.findIndex((q) => q.id === before) : rest.length;
      const items = [...rest.slice(0, i), own, ...rest.slice(i)];
      return items.every((q, k) => q === f.items[k]) ? f : { ...f, items };
    });
  }
  step1(by: 1 | -1): void {
    const list = this.form.items;
    const i = list.findIndex((q) => q.id === this.at);
    if (i < 0 || i + by < 0 || i + by >= list.length) return;
    this.move(this.at, by === -1 ? list[i - 1].id : (list[i + 2]?.id ?? null));
  }

  /* -------------------------------------------------------------------- answers -- */

  private async saveAnswers(): Promise<void> {
    await saveDocument(answersKey(this.form.id), this.answers);
    this.keepSoon();
    this.tell();
  }
  /** Adds answers that are not there yet; files that come as data addresses are put beside them. */
  async takeIn(list: readonly Answer[]): Promise<number> {
    const own = new Set(this.answers.map((a) => a.id));
    const fresh: Answer[] = [];
    for (const a of list) {
      if (own.has(a.id)) continue;
      own.add(a.id);
      const files: AnswerFile[] = [];
      for (const [n, f] of a.files.entries()) files.push(f.data.startsWith('data:') ? await this.putFile(a.id, n, f, await (await fetch(f.data)).blob()) : f);
      fresh.push({ ...a, files });
    }
    if (!fresh.length) return 0;
    this.answers = [...this.answers, ...fresh].sort((a, b) => a.at - b.at);
    await this.saveAnswers();
    return fresh.length;
  }
  private async putFile(answer: string, n: number, f: Omit<AnswerFile, 'data'>, blob: Blob): Promise<AnswerFile> {
    const key = fileKey(answer, n);
    await saveDocument(key, blob);
    return { field: f.field, name: f.name, type: f.type || blob.type, data: KEPT + key };
  }
  async file(f: AnswerFile): Promise<Blob | null> {
    if (!f.data.startsWith(KEPT)) return f.data ? (await fetch(f.data)).blob() : null;
    return (await loadDocument<Blob>(f.data.slice(KEPT.length))) ?? null;
  }
  async replace(id: string, data: Answer['data']): Promise<void> {
    this.answers = this.answers.map((a) => (a.id === id ? { ...a, data } : a));
    await this.saveAnswers();
  }
  async drop(ids: ReadonlySet<string>): Promise<void> {
    for (const a of this.answers) if (ids.has(a.id)) for (const f of a.files) if (f.data.startsWith(KEPT)) await saveDocument(f.data.slice(KEPT.length), null);
    this.answers = this.answers.filter((a) => !ids.has(a.id));
    await this.saveAnswers();
  }

  /* --------------------------------------------------------------------- server -- */

  get slug(): string {
    return this.form.slug || slugOf(this.form.title);
  }
  site(status: HubStatus | null): (HubSite & { entries: number }) | null {
    return status?.sites.find((s) => s.slug === this.slug && s.kind === 'form') ?? null;
  }
  private get plan(): HubSite {
    const f = this.form;
    const largest = Math.max(1, ...f.items.filter((q) => q.kind === 'file').map((q) => Number(q.max) || 10));
    return newSite({
      slug: this.slug,
      kind: 'form',
      title: f.title,
      description: f.intro.split('\n')[0].slice(0, 200),
      inbox: true,
      opens: f.opens,
      closes: f.closes,
      limit: f.limit,
      code: f.code,
      maxMb: Math.min(200, largest + 5),
    });
  }
  async publish(): Promise<HubStatus> {
    // The name stays with the form from now on, also when the title changes.
    if (!this.form.slug) this.set('Address', { slug: this.slug });
    await this.keep();
    return hubPublish(this.plan, [{ path: 'index.html', data: formPage(this.form, { server: true }) }]);
  }
  /** Opening times, limit and code can change without anything being published anew. */
  update = (): Promise<HubStatus> => hubSetSite(this.plan);
  unpublish = (): Promise<HubStatus> => hubUnpublish(this.slug, true);

  /** Brings what came in to this studio; gives how many answers are new. */
  async fetchInbox(): Promise<number> {
    if (this.fetching || !this.ready) return 0;
    this.fetching = true;
    try {
      const own = new Set(this.answers.map((a) => a.id));
      const fresh = (await hubInbox(this.slug)).filter((e) => !own.has(e.token || e.id));
      const list: Answer[] = [];
      for (const e of fresh) {
        const id = e.token || e.id;
        const files: AnswerFile[] = [];
        for (const [n, f] of e.files.entries())
          files.push(await this.putFile(id, n, { field: f.field, name: f.name, type: f.kind }, new Blob([await hubInboxFile(this.slug, e.id, n)] as BlobPart[], { type: f.kind })));
        list.push(answerFrom({ token: id, received: e.received, data: e.data, files }, 'server'));
      }
      return await this.takeIn(list);
    } finally {
      this.fetching = false;
    }
  }
  /** Deletes what is already here from the server's folder. */
  async clearInbox(): Promise<number> {
    const own = new Set(this.answers.map((a) => a.id));
    const ids = (await hubInbox(this.slug)).filter((e) => own.has(e.token || e.id)).map((e) => e.id);
    return ids.length ? hubInboxRemove(this.slug, ids) : 0;
  }
}

/** A form with its answers, as one file. */
export async function formFile(desk: Desk, withAnswers: boolean): Promise<string> {
  const answers: Answer[] = [];
  if (withAnswers)
    for (const a of desk.answers) {
      const files: AnswerFile[] = [];
      for (const f of a.files) {
        const b = await desk.file(f);
        if (b) files.push({ ...f, data: await dataUrl(b) });
      }
      answers.push({ ...a, files });
    }
  return JSON.stringify({ benchtop: 'form', form: desk.form, ...(withAnswers ? { answers } : {}) }, null, 1);
}
export const dataUrl = (b: Blob): Promise<string> =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(r.error);
    r.readAsDataURL(b);
  });
/** What a JSON file is: a form, or answers from a device. */
export function readFile(text: string): { form: Form; answers: Answer[] } | { of: string; title: string; answers: Answer[] } {
  let d: { benchtop?: string; form?: unknown; title?: string; answers?: unknown };
  try {
    d = JSON.parse(text);
  } catch {
    throw new Error('This file is no form and holds no answers.');
  }
  const list = Array.isArray(d?.answers) ? d.answers : [];
  if (d?.benchtop === 'form' && isForm(d.form)) return { form: whole(d.form), answers: list as Answer[] };
  if (d?.benchtop === 'answers' && typeof d.form === 'string') return { of: d.form, title: String(d.title ?? ''), answers: list.map((e) => answerFrom(e as Parameters<typeof answerFrom>[0], 'file')) };
  throw new Error('This file is no form and holds no answers.');
}
