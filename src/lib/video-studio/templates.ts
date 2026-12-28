/** Titles that are ready to be filled in. */
import { type Clip, LOOK, type Look, type Move, newClip, TITLE, type TitleLook } from './model';

export interface Template {
  name: string;
  text: string;
  title: Partial<TitleLook>;
  look?: Partial<Look>;
  enter?: Move;
  leave?: Move;
  seconds?: number;
}
const move = (kind: string, seconds: number) => ({ kind, length: seconds });
/** Lengths of movements are given in seconds here. */
export const TEMPLATES: readonly Template[] = [
  { name: 'Large title', text: 'Your title', title: { size: 0.14, weight: 700 }, enter: move('rise', 0.6), leave: move('fade', 0.5) },
  { name: 'Title and line', text: 'The steam engine\nBangalore, 1905', title: { size: 0.085, bar: '#ffb347', barSide: 'below' }, enter: move('fade', 0.5), leave: move('fade', 0.5) },
  {
    name: 'Name and role',
    text: 'Dr. Asha Rao\nCurator',
    title: { size: 0.052, align: 'left', box: '#12161ccc', boxPad: 0.5, boxRound: 0.12, bar: '#3fb68b', shadow: 0, width: 0.45 },
    look: { x: -0.28, y: 0.32 },
    enter: move('from-left', 0.6),
    leave: move('from-left', 0.5),
    seconds: 5,
  },
  {
    name: 'Place and date',
    text: 'Visvesvaraya Museum\n12 March',
    title: { size: 0.046, align: 'right', weight: 600, shadow: 0.8 },
    look: { x: 0.3, y: 0.34 },
    enter: move('type', 1.2),
    leave: move('fade', 0.4),
  },
  {
    name: 'Quotation',
    text: '“What one man can do,\nanother can do too.”',
    title: { size: 0.08, weight: 500, italic: true, leading: 1.3 },
    enter: move('blur', 0.8),
    leave: move('blur', 0.6),
    seconds: 6,
  },
  {
    name: 'Label',
    text: 'Before',
    title: { size: 0.05, box: '#ffffff', colour: '#111111', shadow: 0, boxPad: 0.45, boxRound: 1, weight: 600 },
    look: { x: -0.36, y: -0.38 },
    enter: move('pop', 0.35),
    leave: move('fade', 0.3),
  },
  { name: 'Chapter', text: '1\nHow it began', title: { size: 0.12, spacing: 0.04, caps: true, weight: 600 }, enter: move('grow', 0.7), leave: move('shrink', 0.5) },
  {
    name: 'Outlined',
    text: 'Loud and clear',
    title: { size: 0.15, weight: 800, outline: 0.9, outlineColour: '#101010', colour: '#ffe14d', shadow: 0 },
    enter: move('pop', 0.4),
    leave: move('fade', 0.3),
  },
  { name: 'Typed line', text: 'It was a dark and stormy night…', title: { size: 0.06, font: 'JetBrains Mono', weight: 500, align: 'left' }, enter: move('type', 2.5), seconds: 6 },
  { name: 'Countdown', text: '{count}', title: { size: 0.42, weight: 700 }, seconds: 5 },
  { name: 'Clock', text: '{clock}', title: { size: 0.06, font: 'JetBrains Mono', weight: 600, box: '#000000a0', boxPad: 0.4, shadow: 0 }, look: { x: 0.38, y: -0.4 }, seconds: 10 },
  {
    name: 'Rolling credits',
    text: 'Idea\nAsha Rao\n\nCamera\nRavi Kumar\n\nSound\nMeera Iyer\n\nThank you\nto everyone who helped',
    title: { size: 0.055, weight: 500, leading: 1.45 },
    look: {
      y: [
        { at: 0, v: 1.05, ease: 'line' },
        { at: 1, v: -1.05, ease: 'line' },
      ],
    },
    seconds: 12,
  },
];
export function fromTemplate(t: Template, at: number, fps: number): Clip {
  const length = Math.round((t.seconds ?? 4) * fps);
  const frames = (m?: Move): Move | null => (m ? { kind: m.kind, length: Math.max(1, Math.round(m.length * fps)) } : null);
  const look = { ...LOOK, ...t.look };
  // Keys of a template count from its beginning (0) to its end (1).
  for (const [k, v] of Object.entries(look)) if (typeof v !== 'number') (look as Record<string, unknown>)[k] = v.map((q: { at: number }) => ({ ...q, at: Math.round(q.at * length) }));
  return newClip('title', { name: t.name, text: t.text, title: { ...TITLE, ...t.title }, look, at, length, enter: frames(t.enter), leave: frames(t.leave) });
}
