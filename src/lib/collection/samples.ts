/** A small collection to try everything with: old books, and objects that were made up for it. */
import { addDays, type Collection, type Copy, type Item, kindOf, newCollection, newCopy, newItem, placeFromPath, today, type Values } from './model';

const BOOKS: readonly [string, string, string, string, string, string[], string][] = [
  ['On the Origin of Species', 'Darwin, Charles', 'London', 'John Murray', '1859', ['Evolution', 'Natural selection'], '576.8'],
  ['Opticks', 'Newton, Isaac', 'London', 'Smith & Walford', '1704', ['Light', 'Colour'], '535'],
  ['Micrographia', 'Hooke, Robert', 'London', 'Royal Society', '1665', ['Microscopy'], '502.82'],
  ['Experimental Researches in Electricity', 'Faraday, Michael', 'London', 'Taylor and Francis', '1839', ['Electricity', 'Magnetism'], '537'],
  ['A Treatise on Electricity and Magnetism', 'Maxwell, James Clerk', 'Oxford', 'Clarendon Press', '1873', ['Electricity', 'Magnetism'], '537'],
  ['The Chemical History of a Candle', 'Faraday, Michael', 'London', 'Griffin, Bohn', '1861', ['Chemistry', 'Fire'], '540'],
  ['Response in the Living and Non-Living', 'Bose, Jagadis Chandra', 'London', 'Longmans, Green', '1902', ['Plants', 'Electricity'], '571.7'],
  ['A History of Hindu Chemistry', 'Ray, Prafulla Chandra', 'Calcutta', 'Bengal Chemical and Pharmaceutical Works', '1902', ['Chemistry', 'India'], '540.954'],
  ['The Voyage of the Beagle', 'Darwin, Charles', 'London', 'Henry Colburn', '1839', ['Travel', 'Natural history'], '508'],
  ['Kosmos', 'Humboldt, Alexander von', 'Stuttgart', 'Cotta', '1845', ['Natural history', 'Astronomy'], '500'],
  ['Flatland', 'Abbott, Edwin A.', 'London', 'Seeley', '1884', ['Geometry'], '516'],
  ['Calculus Made Easy', 'Thompson, Silvanus P.', 'London', 'Macmillan', '1910', ['Mathematics'], '515'],
];
const THINGS: readonly [string, Values, string, Partial<Copy>][] = [
  [
    'instrument',
    {
      title: 'Brass compound microscope',
      type: 'Microscope',
      category: 'Optics',
      authors: ['Workshop in London (maker)'],
      year: 'about 1880',
      materials: ['Brass', 'Glass'],
      size: ['height 32 cm', 'width 14 cm'],
      use: 'Two lenses, one after the other, make a small thing look large.',
      works: 'Works',
      got: 'Gift',
      value: '40000',
      summary: 'A microscope on a horseshoe foot, with its wooden box and three objectives.',
    },
    'Museum › Gallery 1 › Case 2',
    { state: 'shown' },
  ],
  [
    'instrument',
    {
      title: 'Wimshurst machine',
      type: 'Electrostatic generator',
      category: 'Electricity',
      year: 'about 1910',
      materials: ['Glass', 'Brass', 'Ebonite'],
      size: ['diameter 38 cm'],
      use: 'Two plates turn against each other and gather charge until a spark jumps.',
      works: 'Works in part',
      got: 'Transfer',
    },
    'Museum › Gallery 1 › Case 3',
    { state: 'shown' },
  ],
  [
    'instrument',
    { title: 'Hand-cranked telephone', type: 'Telephone', category: 'Communication', year: '1930s', materials: ['Wood', 'Bakelite', 'Steel'], works: 'Not tried', got: 'Purchase', value: '6500' },
    'Museum › Store › Shelf B',
    {},
  ],
  [
    'object',
    {
      title: 'Water clock, model',
      type: 'Clock',
      category: 'Time',
      year: '1985',
      materials: ['Copper'],
      size: ['height 24 cm'],
      got: 'Made here',
      summary: 'Water drips from the upper bowl; the marks in the lower one tell the time.',
    },
    'Museum › Gallery 2',
    { state: 'shown' },
  ],
  [
    'exhibit',
    {
      title: 'Momentum wheel',
      type: 'Hands-on',
      category: 'Mechanics',
      year: '2012',
      summary: 'The visitor holds a spinning wheel on a turning stool and tilts it.',
      principle: 'Angular momentum is kept.',
      subjects: ['Rotation', 'Angular momentum'],
      upkeep: '30',
      cost: '85000',
    },
    'Museum › Gallery 2',
    { state: 'shown' },
  ],
  [
    'exhibit',
    {
      title: 'Bernoulli ball',
      type: 'Hands-on',
      category: 'Mechanics',
      year: '2015',
      summary: 'A ball floats in a jet of air.',
      principle: 'Where air moves fast its pressure is lower.',
      subjects: ['Air', 'Pressure'],
      power: '230 V, 750 W',
      upkeep: '14',
      cost: '42000',
    },
    'Museum › Gallery 2',
    { state: 'repair' },
  ],
  ['specimen', { title: 'Basalt', type: 'Basalt', category: 'Rocks', place: 'Deccan', period: 'Late Cretaceous', size: ['11 × 8 × 6 cm'], got: 'Found or collected' }, 'Museum › Store › Shelf A', {}],
  ['photo', { title: 'The gallery on its opening day', type: 'Print', year: '1965', techniques: ['Gelatin silver print'], size: ['16 × 21 cm'], got: 'Transfer' }, 'Museum › Store › Shelf A', {}],
];

export function sampleCollection(): Collection {
  let c = newCollection('Science museum and library, an example');
  c = { ...c, settings: { ...c.settings, owner: 'An example', numbers: { ...c.settings.numbers, museum: 'EX.{000}' } } };
  const at = (path: string) => {
    const r = placeFromPath(c, path);
    c = r.collection;
    return r.id;
  };
  const items: Item[] = [];
  BOOKS.forEach(([title, author, place, publisher, year, subjects, cls], i) => {
    const values: Values = { title, authors: [author], place, publisher, year, subjects, class: cls, language: [title === 'Kosmos' ? 'ger' : 'eng'] };
    const shelf = at(`Library › Reading room › Shelf ${i % 3 === 0 ? 'A' : i % 3 === 1 ? 'B' : 'C'}`);
    const call = `${cls} ${author.slice(0, 3).toUpperCase()}`;
    const n = (k: number) => String(k).padStart(5, '0');
    const copies = [newCopy(n(i + 1), { place: shelf, call, got: '2024-06-15', price: String(350 + i * 40) })];
    if (i === 0) copies.push(newCopy(n(13), { place: shelf, call, got: '2025-02-01', price: '390' }));
    items.push({ ...newItem(kindOf(c, 'book'), values), copies });
  });
  THINGS.forEach(([kind, values, path, more], i) => {
    items.push({ ...newItem(kindOf(c, kind), values), copies: [newCopy(`EX.${String(i + 1).padStart(3, '0')}`, { place: at(path), got: '2020-04-01', ...more })] });
  });
  const day = today();
  c = {
    ...c,
    items,
    people: [
      { id: 'one', number: 'M0001', name: 'Reader One', group: 'reader', mail: 'one@example.org', joined: addDays(day, -200) },
      { id: 'two', number: 'M0002', name: 'Reader Two', group: 'reader', joined: addDays(day, -90) },
      { id: 'school', number: 'M0003', name: 'A school nearby', group: 'institution', joined: addDays(day, -60) },
    ],
  };
  const copy = (n: number) => items[n].copies[0].id;
  return {
    ...c,
    loans: [
      { id: 'l1', copy: copy(1), person: 'one', out: addDays(day, -30), due: addDays(day, -16), renewed: 0 },
      { id: 'l2', copy: copy(5), person: 'two', out: addDays(day, -5), due: addDays(day, 9), renewed: 0 },
      { id: 'l3', copy: copy(10), person: 'two', out: addDays(day, -80), due: addDays(day, -66), back: addDays(day, -67), renewed: 0 },
    ],
    wishes: [{ id: 'w1', item: items[1].id, person: 'two', at: `${addDays(day, -3)}T09:00:00.000Z`, state: 'waiting' }],
    events: [
      { id: 'e1', copy: items[12].copies[0].id, at: `${addDays(day, -100)}T10:00:00.000Z`, what: 'checked', condition: 'Good', text: 'The mirror is a little stained.', next: addDays(day, 20) },
      { id: 'e2', copy: items[16].copies[0].id, at: `${addDays(day, -40)}T10:00:00.000Z`, what: 'upkeep', text: 'Bearing oiled.' },
    ],
  };
}
