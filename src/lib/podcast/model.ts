/** What the Audiobook & Podcast Studio keeps about a book, a show or an audio guide. */

import { PLAIN, VOICE_PRESETS } from '../audio/dsp';
import type { Target } from '../audio/jobs';
import type { Loudness } from '../audio/loudness';
import { duration, newId, newTrack, RATE, type Timeline, type Track } from '../audio/timeline';

export type ProjectKind = 'audiobook' | 'podcast' | 'guide';

/** A paragraph of the script. */
export interface Block {
  id: string;
  /** Headings are read aloud too; notes are for the reader and are not. */
  kind: 'heading' | 'text' | 'note';
  text: string;
  /** Who reads it, when a computer voice does: a voice of the project. */
  voice?: string;
}

/** A recognised word, with its place in the sound, in frames, and how sure the model was. */
export type Word = readonly [text: string, from: number, to: number, sure: number];

export interface Transcript {
  language: string;
  words: Word[];
}

export interface SoundInfo {
  name: string;
  channels: number;
  frames: number;
  how: 'recorded' | 'imported' | 'spoken' | 'made';
  /** Made from this one by cleaning or stretching. */
  of?: string;
  /** What was done to it. */
  did?: string;
}

export interface Person {
  name: string;
  role: string;
  link?: string;
}

/** What a chapter is: books open and close with credits, and have a sample for the shop. */
export type Role = 'opening' | 'chapter' | 'closing' | 'episode' | 'stop';

export interface Item {
  id: string;
  title: string;
  role: Role;
  timeline: Timeline;
  script: Block[];
  /** Podcast episodes: show notes in Markdown, and what the feed says. */
  notes: string;
  subtitle: string;
  number: number | null;
  season: number | null;
  type: 'full' | 'trailer' | 'bonus';
  /** ISO date and time. */
  date: string;
  guid: string;
  explicit: boolean;
  people: Person[];
  /** A picture kept with the project. */
  picture: string | null;
  /** An episode already published elsewhere: its address, and size and length from the old feed. */
  remote: { url: string; bytes: number; type: string; seconds: number } | null;
  /** Leaves it out of finished files. */
  draft: boolean;
  /** What was last published of it: its file's name stays for life, and the sound is only made again when `key` changes. */
  out: { key: string; name: string; bytes: number; seconds: number; shift: number } | null;
}

export interface VoiceRole {
  id: string;
  name: string;
  /** A Piper voice. */
  model: string;
  rate: number;
  speaker: number;
}

export interface CoverDesign {
  layout: string;
  paper: string;
  ink: string;
  accent: string;
  /** A picture kept with the project. */
  picture: string | null;
  title: string;
  subtitle: string;
  line: string;
}

export interface Pad {
  id: string;
  name: string;
  sound: string;
}

export interface Project {
  v: 1;
  id: string;
  kind: ProjectKind;
  updated: number;
  title: string;
  subtitle: string;
  author: string;
  narrator: string;
  publisher: string;
  language: string;
  year: string;
  copyright: string;
  description: string;
  genre: string;
  series: string;
  seriesNumber: string;
  isbn: string;
  /** Podcasts. */
  email: string;
  category: string;
  subcategory: string;
  order: 'episodic' | 'serial';
  explicit: boolean;
  link: string;
  /** Where the finished folder will be on the web. */
  address: string;
  /** Kept for life once made. */
  guid: string;
  locked: boolean;
  funding: string;
  /** The finished cover, kept with the project, and the design it was made from. */
  cover: string | null;
  design: CoverDesign | null;
  target: TargetId;
  channels: 1 | 2;
  bitrate: number;
  /** Seconds of room before the first word and after the last. */
  head: number;
  tail: number;
  items: Item[];
  voices: VoiceRole[];
  /** Words said differently from how they are written. */
  sayAs: { from: string; to: string }[];
  fillers: string;
  transcripts: Record<string, Transcript>;
  sounds: Record<string, SoundInfo>;
  pads: Pad[];
  /** A take that is being recorded; still here after a crash. */
  recording: { sound: string; item: string; track: string; at: number; channels: number }[];
}

/* -------------------------------------------------------------------- targets -- */

export type TargetId = 'acx' | 'book' | 'podcast' | 'mono' | 'broadcast' | 'asis';

export const TARGETS: readonly { id: TargetId; name: string; hint: string; target: Target | null }[] = [
  { id: 'acx', name: 'ACX and Audible', hint: '-20 dB RMS, peaks below -3 dB', target: { measure: 'rms', level: -20, ceiling: -3.3 } },
  { id: 'book', name: 'Audiobook elsewhere', hint: '-19 LUFS, peaks below -1.5 dB', target: { measure: 'lufs', level: -19, ceiling: -1.5 } },
  { id: 'podcast', name: 'Podcast, stereo', hint: '-16 LUFS, peaks below -1 dB: what Apple Podcasts recommends', target: { measure: 'lufs', level: -16, ceiling: -1 } },
  { id: 'mono', name: 'Podcast, mono', hint: '-19 LUFS, as loud as -16 in stereo', target: { measure: 'lufs', level: -19, ceiling: -1 } },
  { id: 'broadcast', name: 'Broadcast (EBU R 128)', hint: '-23 LUFS, peaks below -1 dB', target: { measure: 'lufs', level: -23, ceiling: -1 } },
  { id: 'asis', name: 'As mixed', hint: 'No change of level', target: null },
];
export const targetOf = (id: TargetId): Target | null => TARGETS.find((t) => t.id === id)?.target ?? null;

/* ------------------------------------------------------------------- new things -- */

export const voiceTrack = (name = 'Voice', preset = 'narrator'): Track => newTrack('voice', name, { preset, chain: VOICE_PRESETS.find((p) => p.id === preset)?.chain ?? PLAIN });

export function newItem(role: Role, title: string, kind: ProjectKind, more: Partial<Item> = {}): Item {
  const tracks =
    kind === 'podcast'
      ? [voiceTrack('Host', 'podcast'), { ...voiceTrack('Guest', 'podcast'), armed: false }, newTrack('music', 'Music')]
      : [voiceTrack(kind === 'guide' ? 'Voice' : 'Narrator', kind === 'guide' ? 'gallery' : 'narrator')];
  return {
    id: newId(),
    title,
    role,
    timeline: { tracks, markers: [] },
    script: [],
    notes: '',
    subtitle: '',
    number: null,
    season: null,
    type: 'full',
    date: new Date().toISOString(),
    guid: uuid(),
    explicit: false,
    people: [],
    picture: null,
    remote: null,
    draft: false,
    out: null,
    ...more,
  };
}

export const uuid = (): string => {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

export function newProject(kind: ProjectKind, more: Partial<Project> = {}): Project {
  const book = kind === 'audiobook';
  return {
    v: 1,
    id: newId(),
    kind,
    updated: Date.now(),
    title: book ? 'Untitled book' : kind === 'guide' ? 'Untitled guide' : 'Untitled show',
    subtitle: '',
    author: '',
    narrator: '',
    publisher: '',
    language: 'en',
    year: String(new Date().getFullYear()),
    copyright: '',
    description: '',
    genre: book ? 'Audiobook' : '',
    series: '',
    seriesNumber: '',
    isbn: '',
    email: '',
    category: '',
    subcategory: '',
    order: 'episodic',
    explicit: false,
    link: '',
    address: '',
    guid: '',
    locked: false,
    funding: '',
    cover: null,
    design: null,
    target: book ? 'acx' : kind === 'guide' ? 'mono' : 'podcast',
    channels: kind === 'podcast' ? 2 : 1,
    bitrate: book ? 192 : kind === 'guide' ? 96 : 128,
    head: book ? 1 : 0.3,
    tail: book ? 3 : 0.8,
    items: book
      ? [newItem('opening', 'Opening credits', kind), newItem('chapter', 'Chapter 1', kind), newItem('closing', 'Closing credits', kind)]
      : kind === 'guide'
        ? [newItem('stop', 'Welcome', kind, { number: 1 })]
        : [newItem('episode', 'Episode 1', kind, { number: 1 })],
    voices: [{ id: newId(), name: 'Narrator', model: '', rate: 1, speaker: 0 }],
    sayAs: [],
    fillers: 'um, umm, uh, uhm, er, erm, hmm, mm',
    transcripts: {},
    sounds: {},
    pads: [],
    recording: [],
    ...more,
  };
}

export const words: Record<ProjectKind, { one: string; many: string; add: string; project: string }> = {
  audiobook: { one: 'chapter', many: 'Chapters', add: 'Add a chapter', project: 'book' },
  podcast: { one: 'episode', many: 'Episodes', add: 'Add an episode', project: 'show' },
  guide: { one: 'stop', many: 'Stops', add: 'Add a stop', project: 'guide' },
};

/** The credits read at the start and end of a book, as ACX asks: title, author, narrator, and "The End". */
export function creditsFor(p: Project, role: 'opening' | 'closing'): Block[] {
  const by = [p.author ? `Written by ${p.author}.` : '', p.narrator ? `Narrated by ${p.narrator}.` : ''].filter(Boolean).join(' ');
  const name = `${p.title}${p.subtitle ? `. ${p.subtitle}` : ''}.`;
  const lines =
    role === 'opening'
      ? [`${name}${p.series ? ` ${p.series}${p.seriesNumber ? `, book ${p.seriesNumber}` : ''}.` : ''}`, by]
      : [
          `You have been listening to ${name}`,
          by,
          p.copyright ? `${p.copyright.replace(/^©/, 'Copyright').replace(/\.?$/, '.')}` : '',
          p.publisher ? `Production copyright ${p.year} by ${p.publisher}.` : '',
          'The End.',
        ];
  return lines.filter((t) => t.trim() !== '').map((text) => ({ id: newId(), kind: 'text', text }));
}

/** Makes sure a stored project has everything this version expects. */
export function readProject(stored: unknown): Project | null {
  if (!stored || typeof stored !== 'object') return null;
  const p = stored as Partial<Project>;
  if (p.v !== 1 || typeof p.id !== 'string' || !Array.isArray(p.items)) return null;
  const kind: ProjectKind = p.kind === 'podcast' || p.kind === 'guide' ? p.kind : 'audiobook';
  const base = newProject(kind, { items: [], voices: [] });
  const items = p.items
    .filter((i): i is Item => !!i && typeof i === 'object' && typeof (i as Item).id === 'string')
    .map((i) => {
      const fresh = newItem(i.role ?? 'chapter', i.title ?? '', kind);
      const tracks = Array.isArray(i.timeline?.tracks)
        ? i.timeline.tracks.map((t) => ({ ...newTrack(t.kind ?? 'voice', t.name ?? 'Voice'), ...t, chain: { ...PLAIN, ...t.chain } }))
        : fresh.timeline.tracks;
      return {
        ...fresh,
        ...i,
        timeline: { tracks, markers: Array.isArray(i.timeline?.markers) ? i.timeline.markers : [] },
        script: Array.isArray(i.script) ? i.script : [],
        people: Array.isArray(i.people) ? i.people : [],
      };
    });
  return {
    ...base,
    ...p,
    kind,
    items: items.length ? items : newProject(kind).items,
    voices: p.voices?.length ? p.voices : newProject(kind).voices,
    transcripts: p.transcripts ?? {},
    sounds: p.sounds ?? {},
    pads: p.pads ?? [],
    recording: p.recording ?? [],
    sayAs: p.sayAs ?? [],
  } as Project;
}

/** An episode that is out already, somewhere else, and has no new sound here to replace it. */
export const isOut = (i: Item): boolean => !!i.remote && duration(i.timeline) === 0;
/** How long an item is, in seconds. */
export const lengthOf = (i: Item): number => (isOut(i) ? (i.remote?.seconds ?? 0) : duration(i.timeline) / RATE);

export const sayDuration = (s: number): string => {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` : `${m}:${String(t % 60).padStart(2, '0')}`;
};

export type { Loudness };
