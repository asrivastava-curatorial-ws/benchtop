/** Forms and surveys: what is asked, when, in which languages, and how it looks. */

export type Kind =
  | 'text'
  | 'long'
  | 'number'
  | 'email'
  | 'phone'
  | 'date'
  | 'time'
  | 'one'
  | 'many'
  | 'yesno'
  | 'stars'
  | 'scale'
  | 'grid'
  | 'order'
  | 'file'
  | 'sign'
  | 'agree'
  | 'note'
  | 'hidden'
  | 'page';
export interface Choice {
  readonly id: string;
  readonly text: string;
}
export interface Rule {
  readonly q: string;
  readonly how: 'is' | 'not' | 'more' | 'less' | 'filled' | 'empty';
  readonly value: string;
}
export interface Question {
  readonly id: string;
  readonly kind: Kind;
  readonly title: string;
  readonly help: string;
  /** A short name for the column of the answers; the title when empty. */
  readonly name: string;
  readonly required: boolean;
  readonly choices: readonly Choice[];
  /** Rows of a grid. */
  readonly rows: readonly Choice[];
  /** One can write an answer of one's own. */
  readonly other: boolean;
  readonly shuffle: boolean;
  /** One choice as a list that opens. */
  readonly list: boolean;
  /** Several per row in a grid. */
  readonly several: boolean;
  /** Smallest and largest number, date, count of choices or characters; '' for none. */
  readonly min: string;
  readonly max: string;
  readonly unit: string;
  /** Words at the two ends of a scale. */
  readonly low: string;
  readonly high: string;
  readonly icon: 'star' | 'heart' | 'face';
  readonly show: { readonly how: 'all' | 'any'; readonly rules: readonly Rule[] } | null;
  /** In a quiz: what is right, and what it counts. */
  readonly right: readonly string[];
  readonly points: number;
  /** A picture above it, as a data address. */
  readonly picture: string;
  readonly alt: string;
}
export interface FormLook {
  readonly colour: string;
  readonly dark: boolean;
  readonly serif: boolean;
  readonly large: boolean;
  readonly logo: string;
  readonly banner: string;
}
export interface Form {
  readonly v: 1;
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly intro: string;
  readonly items: readonly Question[];
  /** The first is the language the form is written in. */
  readonly languages: readonly string[];
  /** Words in other languages: language, then what they belong to. */
  readonly tr: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly look: FormLook;
  /** One question at a time. */
  readonly single: boolean;
  readonly thanks: string;
  readonly quiz: boolean;
  /** After an answer everybody sees what was right. */
  readonly reveal: boolean;
  /** On a tablet that stands in a gallery: starts anew after so many seconds; 0 is off. */
  readonly kiosk: number;
  readonly opens: number;
  readonly closes: number;
  readonly limit: number;
  readonly code: string;
  readonly changed: number;
}
export interface KindInfo {
  readonly id: Kind;
  readonly name: string;
  readonly what: string;
  readonly group: 'Choosing' | 'Writing' | 'Rating' | 'More';
  /** There is something to answer. */
  readonly answer: boolean;
}
export const KINDS: readonly KindInfo[] = [
  { id: 'one', name: 'One choice', what: 'One of several', group: 'Choosing', answer: true },
  { id: 'many', name: 'Several choices', what: 'As many as fit', group: 'Choosing', answer: true },
  { id: 'yesno', name: 'Yes or no', what: 'Two large buttons', group: 'Choosing', answer: true },
  { id: 'order', name: 'Put in order', what: 'From first to last', group: 'Choosing', answer: true },
  { id: 'text', name: 'Short text', what: 'A line', group: 'Writing', answer: true },
  { id: 'long', name: 'Long text', what: 'Several lines', group: 'Writing', answer: true },
  { id: 'number', name: 'Number', what: 'With limits and a unit', group: 'Writing', answer: true },
  { id: 'email', name: 'E-mail', what: 'Checked for its form', group: 'Writing', answer: true },
  { id: 'phone', name: 'Phone number', what: 'Digits, spaces and +', group: 'Writing', answer: true },
  { id: 'date', name: 'Date', what: 'From a calendar', group: 'Writing', answer: true },
  { id: 'time', name: 'Time', what: 'Hours and minutes', group: 'Writing', answer: true },
  { id: 'stars', name: 'Stars or faces', what: 'One to five', group: 'Rating', answer: true },
  { id: 'scale', name: 'Scale', what: '0 to 10, or any other', group: 'Rating', answer: true },
  { id: 'grid', name: 'Grid', what: 'The same scale for several things', group: 'Rating', answer: true },
  { id: 'file', name: 'Picture or file', what: 'Also straight from the camera', group: 'More', answer: true },
  { id: 'sign', name: 'Signature', what: 'Drawn with a finger', group: 'More', answer: true },
  { id: 'agree', name: 'Consent', what: 'A box to tick', group: 'More', answer: true },
  { id: 'note', name: 'Text to read', what: 'Words or a picture between questions', group: 'More', answer: false },
  { id: 'hidden', name: 'Hidden value', what: 'Taken from the address: ?name=value', group: 'More', answer: true },
  { id: 'page', name: 'New page', what: 'What follows comes on the next page', group: 'More', answer: false },
];
export const kindInfo = (k: Kind): KindInfo => KINDS.find((x) => x.id === k) ?? KINDS[0];
export const answers = (q: Question): boolean => kindInfo(q.kind).answer;

let count = 0;
export const newId = (): string => `${Math.random().toString(36).slice(2, 6)}${(count++ % 1296).toString(36).padStart(2, '0')}`;
export const choices = (...texts: string[]): Choice[] => texts.map((text) => ({ id: newId(), text }));
export function newQuestion(kind: Kind, more: Partial<Question> = {}): Question {
  const base: Question = {
    id: newId(),
    kind,
    title: '',
    help: '',
    name: '',
    required: false,
    choices: [],
    rows: [],
    other: false,
    shuffle: false,
    list: false,
    several: false,
    min: '',
    max: '',
    unit: '',
    low: '',
    high: '',
    icon: 'star',
    show: null,
    right: [],
    points: 1,
    picture: '',
    alt: '',
  };
  const own: Partial<Question> =
    kind === 'one' || kind === 'many' || kind === 'order'
      ? { choices: choices('First', 'Second', 'Third') }
      : kind === 'grid'
        ? { choices: choices('Poor', 'Fair', 'Good', 'Very good'), rows: choices('First thing', 'Second thing') }
        : kind === 'scale'
          ? { min: '0', max: '10', low: 'Not at all', high: 'Very much' }
          : kind === 'agree'
            ? { title: 'I agree', required: true }
            : kind === 'page'
              ? { title: 'Next page' }
              : {};
  return { ...base, ...own, ...more };
}
export const newForm = (more: Partial<Form> = {}): Form => ({
  v: 1,
  id: newId() + newId(),
  slug: '',
  title: 'New form',
  intro: '',
  items: [],
  languages: ['en'],
  tr: {},
  look: { colour: '#17694a', dark: false, serif: false, large: false, logo: '', banner: '' },
  single: false,
  thanks: 'Thank you.',
  quiz: false,
  reveal: true,
  kiosk: 0,
  opens: 0,
  closes: 0,
  limit: 0,
  code: '',
  changed: 0,
  ...more,
});

/** Every text of a form that can be said in another language, with the key it is kept under. */
export function texts(f: Form): { key: string; text: string; where: string }[] {
  const out: { key: string; text: string; where: string }[] = [
    { key: 'title', text: f.title, where: 'Title' },
    { key: 'intro', text: f.intro, where: 'Introduction' },
  ];
  f.items.forEach((q, i) => {
    const where = q.title || `${kindInfo(q.kind).name} ${i + 1}`;
    for (const k of ['title', 'help', 'low', 'high', 'unit', 'alt'] as const) out.push({ key: `${q.id}.${k}`, text: q[k], where });
    for (const c of q.choices) out.push({ key: `${q.id}.c.${c.id}`, text: c.text, where });
    for (const r of q.rows) out.push({ key: `${q.id}.r.${r.id}`, text: r.text, where });
  });
  out.push({ key: 'thanks', text: f.thanks, where: 'At the end' });
  return out.filter((t) => t.text.trim());
}
/** A name for the address: small letters, digits and dashes. */
export const slugOf = (title: string): string =>
  title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '') || 'form';

/** What is wrong with a form, in words, with the question it belongs to. */
export function troubles(f: Form): { q: string; text: string }[] {
  const out: { q: string; text: string }[] = [];
  const seen = new Set<string>();
  const names = new Map<string, string>();
  if (!f.items.some(answers)) out.push({ q: '', text: 'There is no question yet.' });
  for (const q of f.items) {
    const say = (text: string) => out.push({ q: q.id, text });
    if (!q.title.trim() && q.kind !== 'page' && !(q.kind === 'note' && (q.help || q.picture))) say('This question has no words.');
    if (['one', 'many', 'order'].includes(q.kind) && q.choices.filter((c) => c.text.trim()).length < 2) say('There are fewer than two choices.');
    if (q.kind === 'grid' && (!q.rows.length || q.choices.length < 2)) say('The grid needs rows and at least two columns.');
    if (q.kind === 'scale' && !(Number(q.max) > Number(q.min || 0) && Number(q.max) - Number(q.min || 0) <= 20)) say('The scale has to go from a small number to a larger one, with 20 steps at most.');
    if (new Set(q.choices.map((c) => c.text.trim().toLowerCase())).size < q.choices.length) say('Two choices have the same words.');
    for (const r of q.show?.rules ?? []) {
      if (!seen.has(r.q)) say('It is shown depending on a question that comes later, or is gone.');
      else if (['is', 'not', 'more', 'less'].includes(r.how) && r.value === '') say('The condition for showing it is not complete.');
    }
    if (f.quiz && ['one', 'many', 'yesno'].includes(q.kind) && q.points > 0 && !q.right.length) say('In this quiz nothing is marked as right here.');
    if (q.picture && !q.alt.trim()) say('The picture has no words for people who cannot see it.');
    if (answers(q) && q.name.trim()) {
      if (names.has(q.name.trim())) say(`Another question has the short name “${q.name.trim()}” too.`);
      names.set(q.name.trim(), q.id);
    }
    seen.add(q.id);
  }
  return out;
}

/* ------------------------------------------------------------------- templates -- */

const Q = newQuestion;
export const TEMPLATES: readonly { name: string; what: string; make: () => Form }[] = [
  { name: 'Empty form', what: 'Begin with nothing', make: () => newForm() },
  {
    name: 'Visitor feedback',
    what: 'A minute at the exit of a museum or an event',
    make: () => {
      const again = Q('yesno', { title: 'Would you come again?', required: true });
      return newForm({
        title: 'How was your visit?',
        intro: 'Eight short questions. Your answers help us to make it better.',
        items: [
          Q('stars', { title: 'How did you like it?', icon: 'face', required: true, name: 'Rating' }),
          Q('many', { title: 'What did you see?', choices: choices('Engine hall', 'Electronics', 'Space', 'Biotechnology', 'Science for children', 'Films and shows'), other: true, name: 'Seen' }),
          Q('grid', {
            title: 'How did you find…',
            rows: choices('The exhibits', 'The explanations', 'The staff', 'Cleanliness', 'Tickets and queue'),
            choices: choices('Poor', 'Fair', 'Good', 'Very good'),
            name: 'Parts',
          }),
          Q('one', { title: 'Who are you here with?', choices: choices('Alone', 'Family', 'Friends', 'School or college', 'A travel group'), name: 'With' }),
          again,
          Q('long', { title: 'What was in your way?', name: 'In the way', show: { how: 'all', rules: [{ q: again.id, how: 'is', value: 'no' }] } }),
          Q('scale', { title: 'Would you recommend us to a friend?', min: '0', max: '10', low: 'Not at all', high: 'Certainly', name: 'Recommend' }),
          Q('long', { title: 'Anything else you would like to tell us?', name: 'Remarks' }),
        ],
        kiosk: 0,
      });
    },
  },
  {
    name: 'Registration for an event',
    what: 'Names, contacts and choices of a session',
    make: () =>
      newForm({
        title: 'Workshop registration',
        intro: 'Please fill in one form for each participant.',
        items: [
          Q('text', { title: 'Name', required: true }),
          Q('number', { title: 'Age', min: '5', max: '99', required: true }),
          Q('text', { title: 'School or institution' }),
          Q('email', { title: 'E-mail', required: true }),
          Q('phone', { title: 'Phone', help: 'We call only when something changes.' }),
          Q('one', { title: 'Which session?', choices: choices('Morning, 10:00 to 13:00', 'Afternoon, 14:00 to 17:00'), required: true }),
          Q('many', { title: 'Do you need…', choices: choices('Step-free access', 'A sign language interpreter', 'Large print') }),
          Q('agree', { title: 'My data may be used to organise this workshop, and is deleted afterwards.' }),
        ],
        thanks: 'You are registered. We look forward to seeing you.',
      }),
  },
  {
    name: 'School visit',
    what: 'A booking with date, class and numbers',
    make: () =>
      newForm({
        title: 'Book a school visit',
        items: [
          Q('text', { title: 'Name of the school', required: true }),
          Q('text', { title: 'Teacher in charge', required: true }),
          Q('phone', { title: 'Phone', required: true }),
          Q('email', { title: 'E-mail', required: true }),
          Q('page', { title: 'The visit' }),
          Q('date', { title: 'Date', required: true }),
          Q('time', { title: 'Arrival', min: '09:30', max: '15:00', required: true }),
          Q('one', { title: 'Class', choices: choices('1 to 4', '5 to 7', '8 to 10', '11 and 12', 'College'), required: true }),
          Q('number', { title: 'Pupils', min: '1', max: '400', required: true }),
          Q('number', { title: 'Teachers', min: '1', max: '40' }),
          Q('many', { title: 'What would you like to add?', choices: choices('Guided tour', 'Science show', '3D film', 'Workshop') }),
          Q('long', { title: 'Special needs or wishes' }),
        ],
        thanks: 'We have received your booking and will confirm it by phone.',
      }),
  },
  {
    name: 'Quiz',
    what: 'With points, and the right answers at the end',
    make: () => {
      const [a, b, c] = [choices('James Watt', 'Thomas Newcomen', 'George Stephenson'), choices('Copper', 'Glass', 'Aluminium', 'Rubber'), choices('Mars', 'Venus', 'Jupiter')];
      return newForm({
        title: 'What do you know?',
        quiz: true,
        single: true,
        items: [
          Q('one', { title: 'Who built the first steam engine that worked in a mine?', choices: a, right: [a[1].id], shuffle: true }),
          Q('many', { title: 'Which of these lead electricity well?', choices: b, right: [b[0].id, b[2].id], points: 2 }),
          Q('yesno', { title: 'Is sound faster in water than in air?', right: ['yes'] }),
          Q('one', { title: 'Which planet is the hottest?', choices: c, right: [c[1].id] }),
        ],
        thanks: 'Well done.',
      });
    },
  },
  {
    name: 'Would you recommend us?',
    what: 'One number and why (Net Promoter Score)',
    make: () => {
      const s = Q('scale', {
        title: 'How likely are you to recommend us to a friend or colleague?',
        min: '0',
        max: '10',
        low: 'Not at all likely',
        high: 'Very likely',
        required: true,
        name: 'Score',
      });
      return newForm({ title: 'Two questions', items: [s, Q('long', { title: 'What is the main reason?', name: 'Reason' })] });
    },
  },
];
