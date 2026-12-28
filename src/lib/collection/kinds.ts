/** What is written down about each kind of thing: books and other library material, museum objects, exhibits and papers. */

export type FieldType = 'text' | 'long' | 'list' | 'people' | 'choice' | 'date' | 'number' | 'money' | 'language' | 'link';
export interface Field {
  id: string;
  label: string;
  type: FieldType;
  group: string;
  options?: readonly string[];
  help?: string;
  /** Never shown in the public catalogue. */
  own?: boolean;
  /** Where it stands in a MARC 21 record, as tag and subfield. */
  marc?: string;
  /** Its element in Dublin Core. */
  dc?: string;
}
export interface Kind {
  id: string;
  name: string;
  many: string;
  /** Books have several copies and are lent; an object is there once and is looked after. */
  side: 'library' | 'museum';
  fields: readonly Field[];
}

const f = (id: string, label: string, type: FieldType, group: string, more: Partial<Field> = {}): Field => ({ id, label, type, group, ...more });

const TITLE = 'Title';
const MADE = 'Published';
const ABOUT = 'About';
const NOTES = 'Notes';
const title = [
  f('title', 'Title', 'text', TITLE, { marc: '245a', dc: 'title' }),
  f('subtitle', 'Subtitle', 'text', TITLE, { marc: '245b' }),
  f('volume', 'Volume or part', 'text', TITLE, { marc: '245n' }),
];
const authors = f('authors', 'Authors', 'people', TITLE, { marc: '100a', dc: 'creator', help: 'One on each line, the family name first: Raman, C. V.' });
const helpers = f('contributors', 'Others who took part', 'people', TITLE, { marc: '700a', dc: 'contributor', help: 'With what they did in brackets: Rao, S. (editor)' });
const published = [
  f('place', 'Place', 'text', MADE, { marc: '264a' }),
  f('publisher', 'Publisher', 'text', MADE, { marc: '264b', dc: 'publisher' }),
  f('year', 'Year', 'text', MADE, { marc: '264c', dc: 'date' }),
  f('edition', 'Edition', 'text', MADE, { marc: '250a' }),
  f('series', 'Series', 'text', MADE, { marc: '490a' }),
  f('seriesNumber', 'Number in the series', 'text', MADE, { marc: '490v' }),
];
const extent = f('extent', 'Pages or extent', 'text', MADE, { marc: '300a', dc: 'format', help: 'xii, 340 p.' });
const about = [
  f('language', 'Languages', 'language', ABOUT, { marc: '041a', dc: 'language' }),
  f('class', 'Class number', 'text', ABOUT, { marc: '082a', help: 'Of the scheme you use: Dewey, UDC, Colon or your own.' }),
  f('subjects', 'Subjects', 'list', ABOUT, { marc: '650a', dc: 'subject' }),
  f('summary', 'Summary', 'long', ABOUT, { marc: '520a', dc: 'description' }),
  f('contents', 'Contents', 'long', ABOUT, { marc: '505a' }),
  f('link', 'Link', 'link', ABOUT, { marc: '856u', dc: 'identifier' }),
];
const notes = [f('notes', 'Notes', 'list', NOTES, { marc: '500a' }), f('own', 'Notes for the staff only', 'long', NOTES, { own: true, marc: '590a' })];
const isbn = f('isbn', 'ISBN', 'list', MADE, { marc: '020a', dc: 'identifier' });
const issn = f('issn', 'ISSN', 'text', MADE, { marc: '022a', dc: 'identifier' });

const library = (id: string, name: string, many: string, fields: readonly Field[]): Kind => ({ id, name, many, side: 'library', fields });

const WHAT = 'What it is';
const MAKING = 'Where it comes from';
const BODY = 'How it is made';
const CAME = 'How it came here';
const object = [
  f('title', 'Name or title', 'text', WHAT, { dc: 'title' }),
  f('type', 'Kind of object', 'text', WHAT, { dc: 'type', help: 'Microscope, water pot, medal …' }),
  f('category', 'Group', 'text', WHAT, { dc: 'subject' }),
  f('otherNumbers', 'Other numbers', 'list', WHAT, { dc: 'identifier' }),
  f('parts', 'Number of parts', 'number', WHAT),
  f('summary', 'Description', 'long', WHAT, { dc: 'description' }),
];
const making = [
  f('authors', 'Made by', 'people', MAKING, { dc: 'creator' }),
  f('place', 'Place', 'text', MAKING, { dc: 'coverage' }),
  f('year', 'Date', 'text', MAKING, { dc: 'date', help: 'As it is known: 1912, about 1890, 1850–1870' }),
  f('period', 'Period or culture', 'text', MAKING, { dc: 'coverage' }),
];
const body = [
  f('materials', 'Materials', 'list', BODY, { dc: 'format' }),
  f('techniques', 'Techniques', 'list', BODY),
  f('size', 'Measurements', 'list', BODY, { dc: 'format', help: 'One on each line: height 32 cm' }),
  f('weight', 'Weight', 'text', BODY),
  f('marks', 'Inscriptions and marks', 'long', BODY),
];
const story = [f('subjects', 'Subjects, people and events', 'list', 'Its story', { dc: 'subject' }), f('history', 'History and earlier owners', 'long', 'Its story')];
const came = [
  f('got', 'How it was acquired', 'choice', CAME, { options: ['Purchase', 'Gift', 'Bequest', 'Transfer', 'Found or collected', 'Made here', 'Loan to us', 'Not known'], own: true }),
  f('gotFrom', 'From whom', 'text', CAME, { own: true }),
  f('gotOn', 'On', 'date', CAME, { own: true }),
  f('gotPaper', 'File or bill', 'text', CAME, { own: true }),
  f('credit', 'Credit line', 'text', CAME, { dc: 'source' }),
  f('rights', 'Rights', 'text', CAME, { dc: 'rights' }),
  f('value', 'Value for insurance', 'money', CAME, { own: true }),
  f('valued', 'Valued on', 'date', CAME, { own: true }),
];
const objectNotes = [f('notes', 'Notes', 'list', NOTES), f('own', 'Notes for the staff only', 'long', NOTES, { own: true })];
const museum = (id: string, name: string, many: string, fields: readonly Field[]): Kind => ({ id, name, many, side: 'museum', fields });

export const KINDS: readonly Kind[] = [
  library('book', 'Book', 'Books', [...title, authors, helpers, ...published, extent, f('format', 'Size', 'text', MADE, { marc: '300c' }), isbn, ...about, ...notes]),
  library('serial', 'Periodical', 'Periodicals', [
    ...title,
    helpers,
    ...published,
    issn,
    f('frequency', 'How often', 'choice', MADE, { marc: '310a', options: ['Daily', 'Weekly', 'Fortnightly', 'Monthly', 'Every two months', 'Quarterly', 'Twice a year', 'Yearly', 'Irregular'] }),
    f('holdings', 'What is here', 'text', MADE, { marc: '866a', help: 'Vol. 1 (1932) – vol. 40 (1971)' }),
    ...about,
    ...notes,
  ]),
  library('thesis', 'Thesis or report', 'Theses and reports', [
    ...title,
    authors,
    helpers,
    ...published,
    extent,
    f('degree', 'Degree and institution', 'text', MADE, { marc: '502a' }),
    f('reportNumber', 'Report number', 'text', MADE, { marc: '088a' }),
    ...about,
    ...notes,
  ]),
  library('map', 'Map', 'Maps', [
    ...title,
    authors,
    helpers,
    ...published,
    extent,
    f('format', 'Size', 'text', MADE, { marc: '300c' }),
    f('scale', 'Scale', 'text', ABOUT, { marc: '255a' }),
    f('projection', 'Projection', 'text', ABOUT, { marc: '255b' }),
    f('bounds', 'Coordinates', 'text', ABOUT, { marc: '255c' }),
    ...about,
    ...notes,
  ]),
  library('film', 'Film or video', 'Films and videos', [
    ...title,
    authors,
    helpers,
    ...published,
    f('extent', 'Length', 'text', MADE, { marc: '300a', dc: 'format', help: '92 min' }),
    f('carrier', 'Carrier', 'text', MADE, { marc: '538a', help: 'DVD, 16 mm film, file' }),
    f('cast', 'Who appears', 'list', ABOUT, { marc: '511a' }),
    ...about,
    ...notes,
  ]),
  library('sound', 'Sound recording', 'Sound recordings', [
    ...title,
    authors,
    helpers,
    ...published,
    f('extent', 'Length', 'text', MADE, { marc: '300a', dc: 'format' }),
    f('carrier', 'Carrier', 'text', MADE, { marc: '538a', help: 'LP, cassette, CD, file' }),
    f('labelNumber', 'Number on the label', 'text', MADE, { marc: '028a' }),
    f('cast', 'Who is heard', 'list', ABOUT, { marc: '511a' }),
    ...about,
    ...notes,
  ]),
  museum('object', 'Object', 'Objects', [...object, ...making, ...body, ...story, ...came, ...objectNotes]),
  museum('instrument', 'Instrument or machine', 'Instruments and machines', [
    ...object,
    f('use', 'What it does and how', 'long', WHAT),
    ...making,
    f('model', 'Model', 'text', MAKING),
    f('serial', 'Serial number', 'text', MAKING),
    ...body,
    f('works', 'Does it work?', 'choice', BODY, { options: ['Works', 'Works in part', 'Does not work', 'Not tried'] }),
    ...story,
    ...came,
    ...objectNotes,
  ]),
  museum('exhibit', 'Exhibit', 'Exhibits', [
    f('title', 'Name', 'text', WHAT, { dc: 'title' }),
    f('type', 'Kind of exhibit', 'choice', WHAT, { dc: 'type', options: ['Hands-on', 'Computer or screen', 'Working model', 'Static model', 'Panel', 'Show or demonstration', 'Outdoor'] }),
    f('category', 'Gallery theme', 'text', WHAT, { dc: 'subject' }),
    f('summary', 'What the visitor sees and does', 'long', WHAT, { dc: 'description' }),
    f('principle', 'What it explains', 'long', WHAT),
    f('subjects', 'Topics', 'list', WHAT, { dc: 'subject' }),
    f('authors', 'Made by', 'people', MAKING, { dc: 'creator' }),
    f('year', 'Opened', 'text', MAKING, { dc: 'date' }),
    f('size', 'Measurements', 'list', BODY),
    f('power', 'Power', 'text', BODY, { help: '230 V, 150 W' }),
    f('computer', 'Computer and program', 'text', BODY),
    f('spares', 'Spare parts', 'list', BODY),
    f('upkeep', 'Days between checks', 'number', BODY, { own: true }),
    f('cost', 'Cost', 'money', CAME, { own: true }),
    f('gotPaper', 'File or bill', 'text', CAME, { own: true }),
    ...objectNotes,
  ]),
  museum('artwork', 'Work of art', 'Works of art', [
    ...object,
    ...making,
    f('medium', 'Technique and ground', 'text', BODY, { help: 'Oil on canvas' }),
    ...body.filter((x) => x.id !== 'techniques'),
    ...story,
    ...came,
    ...objectNotes,
  ]),
  museum('coin', 'Coin or medal', 'Coins and medals', [
    f('title', 'Name', 'text', WHAT, { dc: 'title' }),
    f('type', 'Denomination', 'text', WHAT, { dc: 'type' }),
    f('category', 'Series', 'text', WHAT, { dc: 'subject' }),
    f('ruler', 'Ruler or authority', 'text', MAKING),
    f('place', 'Mint', 'text', MAKING, { dc: 'coverage' }),
    f('year', 'Date', 'text', MAKING, { dc: 'date' }),
    f('front', 'Obverse', 'long', BODY),
    f('back', 'Reverse', 'long', BODY),
    f('materials', 'Metal', 'list', BODY, { dc: 'format' }),
    f('weight', 'Weight', 'text', BODY),
    f('size', 'Diameter and thickness', 'list', BODY, { dc: 'format' }),
    f('axis', 'Die axis', 'text', BODY),
    f('reference', 'In the catalogues', 'list', BODY),
    ...came,
    ...objectNotes,
  ]),
  museum('specimen', 'Natural history specimen', 'Specimens', [
    f('title', 'Common name', 'text', WHAT, { dc: 'title' }),
    f('type', 'Scientific name', 'text', WHAT, { dc: 'type' }),
    f('category', 'Family or group', 'text', WHAT, { dc: 'subject' }),
    f('determined', 'Named by', 'people', WHAT),
    f('stage', 'Sex and stage', 'text', WHAT),
    f('summary', 'Description', 'long', WHAT, { dc: 'description' }),
    f('authors', 'Collected by', 'people', MAKING, { dc: 'creator' }),
    f('place', 'Found at', 'text', MAKING, { dc: 'coverage' }),
    f('position', 'Coordinates', 'text', MAKING),
    f('year', 'Collected on', 'text', MAKING, { dc: 'date' }),
    f('habitat', 'Surroundings', 'text', MAKING),
    f('period', 'Age', 'text', MAKING, { help: 'For fossils and rocks' }),
    f('preparation', 'Preparation', 'text', BODY, { help: 'Pinned, in spirit, mounted, thin section' }),
    f('size', 'Measurements', 'list', BODY, { dc: 'format' }),
    ...came,
    ...objectNotes,
  ]),
  museum('photo', 'Photograph', 'Photographs', [
    f('title', 'Title or what it shows', 'text', WHAT, { dc: 'title' }),
    f('type', 'Print, negative or file', 'choice', WHAT, { dc: 'type', options: ['Print', 'Negative', 'Slide', 'Glass plate', 'File', 'Album'] }),
    f('category', 'Set', 'text', WHAT, { dc: 'subject' }),
    f('summary', 'Description', 'long', WHAT, { dc: 'description' }),
    f('subjects', 'People and things shown', 'list', WHAT, { dc: 'subject' }),
    f('authors', 'Photographer', 'people', MAKING, { dc: 'creator' }),
    f('place', 'Place', 'text', MAKING, { dc: 'coverage' }),
    f('year', 'Date', 'text', MAKING, { dc: 'date' }),
    f('techniques', 'Process', 'list', BODY),
    f('size', 'Size', 'list', BODY, { dc: 'format' }),
    f('marks', 'Written on it', 'long', BODY),
    ...came,
    ...objectNotes,
  ]),
  museum('papers', 'Archive papers', 'Archive papers', [
    f('title', 'Title', 'text', WHAT, { dc: 'title' }),
    f('type', 'Level', 'choice', WHAT, { dc: 'type', options: ['Collection', 'Series', 'File', 'Single paper'] }),
    f('category', 'Belongs to', 'text', WHAT, { dc: 'relation' }),
    f('authors', 'Who made them', 'people', MAKING, { dc: 'creator' }),
    f('year', 'Dates', 'text', MAKING, { dc: 'date' }),
    f('extent', 'Extent', 'text', BODY, { dc: 'format', help: '3 boxes, 240 sheets' }),
    f('summary', 'What they hold', 'long', WHAT, { dc: 'description' }),
    f('subjects', 'Subjects, people and places', 'list', WHAT, { dc: 'subject' }),
    f('language', 'Languages', 'language', WHAT, { dc: 'language' }),
    f('history', 'History', 'long', 'Its story'),
    f('access', 'Who may see them', 'text', CAME, { dc: 'rights' }),
    ...came.filter((x) => x.id !== 'rights'),
    ...objectNotes,
  ]),
];

/** ISO 639-2 codes, as MARC writes them, for the languages offered first; any other code may be typed. */
export const LANGUAGES: Readonly<Record<string, string>> = {
  eng: 'English',
  hin: 'Hindi',
  kan: 'Kannada',
  tam: 'Tamil',
  tel: 'Telugu',
  mal: 'Malayalam',
  mar: 'Marathi',
  guj: 'Gujarati',
  ben: 'Bengali',
  asm: 'Assamese',
  ori: 'Odia',
  pan: 'Punjabi',
  urd: 'Urdu',
  san: 'Sanskrit',
  kok: 'Konkani',
  nep: 'Nepali',
  mni: 'Manipuri',
  mai: 'Maithili',
  sat: 'Santali',
  snd: 'Sindhi',
  kas: 'Kashmiri',
  doi: 'Dogri',
  brx: 'Bodo',
  tcy: 'Tulu',
  pli: 'Pali',
  per: 'Persian',
  ara: 'Arabic',
  fre: 'French',
  ger: 'German',
  spa: 'Spanish',
  por: 'Portuguese',
  ita: 'Italian',
  dut: 'Dutch',
  rus: 'Russian',
  chi: 'Chinese',
  jpn: 'Japanese',
  kor: 'Korean',
  lat: 'Latin',
  grc: 'Greek, ancient',
  gre: 'Greek',
  tib: 'Tibetan',
  sin: 'Sinhala',
  mul: 'Several languages',
  zxx: 'Without words',
};
export const languageName = (code: string): string => LANGUAGES[code] ?? code;
/** The code of a language written by name or by its two-letter code. */
export function languageCode(text: string): string {
  const t = text.trim();
  if (LANGUAGES[t.toLowerCase()]) return t.toLowerCase();
  const byName = Object.entries(LANGUAGES).find(([, n]) => n.toLowerCase() === t.toLowerCase());
  if (byName) return byName[0];
  const short: Record<string, string> = {
    en: 'eng',
    hi: 'hin',
    kn: 'kan',
    ta: 'tam',
    te: 'tel',
    ml: 'mal',
    mr: 'mar',
    gu: 'guj',
    bn: 'ben',
    as: 'asm',
    or: 'ori',
    pa: 'pan',
    ur: 'urd',
    sa: 'san',
    ne: 'nep',
    fr: 'fre',
    de: 'ger',
    es: 'spa',
    pt: 'por',
    it: 'ita',
    nl: 'dut',
    ru: 'rus',
    zh: 'chi',
    ja: 'jpn',
    ko: 'kor',
    la: 'lat',
    el: 'gre',
    fa: 'per',
    ar: 'ara',
    fra: 'fre',
    deu: 'ger',
    nld: 'dut',
    zho: 'chi',
    ell: 'gre',
    fas: 'per',
    bod: 'tib',
  };
  return short[t.toLowerCase()] ?? t;
}
