/** Checks a book or a show against what the shops and directories ask for, before it is sent. */
import type { Loudness } from '../audio/loudness';
import type { Peaks } from '../audio/peaks';
import { soundingParts } from '../audio/peaks';
import { duration, RATE } from '../audio/timeline';
import { CATEGORIES } from './categories';
import { type Item, type Project, sayDuration } from './model';

export interface Check {
  /** bad stops a shop from taking it; warn is worth a look. */
  level: 'ok' | 'warn' | 'bad';
  title: string;
  /** What was found, and what to do about it. */
  text: string;
}

const one = (n: number) => (Math.abs(n) >= 100 ? '-∞' : n.toFixed(1));

/** A finished chapter against the audio rules of ACX (help.acx.com, "ACX audio submission requirements"). */
export function acxChecks(l: Loudness, head: number, tail: number): Check[] {
  return [
    { title: 'Level', level: l.rms >= -23 && l.rms <= -18 ? 'ok' : 'bad', text: `${one(l.rms)} dB RMS; ACX takes -23 to -18.` },
    { title: 'Peaks', level: l.truePeak <= -3 ? 'ok' : 'bad', text: `${one(l.truePeak)} dB; ACX takes -3 or lower.` },
    {
      title: 'Room noise',
      level: l.noiseFloor <= -60 ? 'ok' : 'bad',
      text:
        l.noiseFloor <= -60
          ? `${one(l.noiseFloor)} dB; ACX takes -60 or lower.`
          : `${one(l.noiseFloor)} dB; ACX takes -60 or lower. Turn up noise reduction on the narrator’s track, or lower the quiet between words.`,
    },
    {
      title: 'Length',
      level: l.seconds <= 120 * 60 ? 'ok' : 'bad',
      text: l.seconds <= 7200 ? `${sayDuration(l.seconds)}; ACX takes up to two hours.` : `${sayDuration(l.seconds)}; ACX takes at most two hours. Split the chapter.`,
    },
    {
      title: 'Quiet at the start and end',
      level: head >= 0.5 && head <= 5 && tail >= 1 && tail <= 5 ? 'ok' : 'bad',
      text: `${head.toFixed(1)} s and ${tail.toFixed(1)} s; ACX asks for 1 to 5 seconds of room tone.`,
    },
  ];
}

/** A finished episode or any other file against its target loudness. */
export function levelChecks(l: Loudness, target: { measure: 'lufs' | 'rms'; level: number; ceiling: number } | null): Check[] {
  if (!target) return [{ title: 'Level', level: 'ok', text: `${one(l.integrated)} LUFS, peaks at ${one(l.truePeak)} dB.` }];
  const now = target.measure === 'rms' ? l.rms : l.integrated;
  const unit = target.measure === 'rms' ? 'dB RMS' : 'LUFS';
  return [
    { title: 'Level', level: Math.abs(now - target.level) <= 1 ? 'ok' : 'warn', text: `${one(now)} ${unit}; the target is ${target.level}.` },
    { title: 'Peaks', level: l.truePeak <= target.ceiling + 0.2 ? 'ok' : 'warn', text: `${one(l.truePeak)} dB; the ceiling is ${target.ceiling}.` },
  ];
}

/** Things to hear before anybody else does: long silences, and stretches much louder or quieter than the rest. */
export function listenChecks(peaks: Peaks, longest = 4): { at: number; to: number; text: string }[] {
  const out: { at: number; to: number; text: string }[] = [];
  const parts = soundingParts(peaks, 0, peaks.frames, -48, Math.round(RATE * 0.3), Math.round(RATE * 0.05));
  for (let i = 1; i < parts.length; i++) {
    const gap = (parts[i].from - parts[i - 1].to) / RATE;
    if (gap > longest) out.push({ at: parts[i - 1].to, to: parts[i].from, text: `${gap.toFixed(1)} s of silence` });
  }
  const { rms, step } = peaks.levels[0];
  const size = Math.round((RATE * 10) / step);
  const levels: { at: number; db: number }[] = [];
  for (let i = 0; i + size <= rms.length; i += size) {
    let sum = 0;
    let n = 0;
    for (let k = i; k < i + size; k++)
      if (rms[k] > 165) {
        sum += 10 ** ((rms[k] - 255) / 20);
        n++;
      }
    if (n > size * 0.2) levels.push({ at: i * step, db: 10 * Math.log10(sum / n) });
  }
  const sorted = levels.map((l) => l.db).sort((a, b) => a - b);
  const middle = sorted[Math.floor(sorted.length / 2)] ?? 0;
  for (const l of levels)
    if (Math.abs(l.db - middle) > 6) out.push({ at: l.at, to: l.at + size * step, text: `${Math.abs(l.db - middle).toFixed(0)} dB ${l.db > middle ? 'louder' : 'quieter'} than the rest` });
  return out.sort((a, b) => a.at - b.at);
}

const has = (item: Item) => !!item.remote || duration(item.timeline) > 0;
const spoken = (p: Project, item: Item) =>
  item.timeline.tracks.some((t) => t.kind === 'voice' && t.clips.some((c) => p.sounds[c.sound]?.how === 'spoken' || p.sounds[p.sounds[c.sound]?.of ?? '']?.how === 'spoken'));

/** What a book needs besides good sound. */
export function bookChecks(p: Project, cover: { width: number; height: number } | null): Check[] {
  const out: Check[] = [];
  const add = (level: Check['level'], title: string, text: string) => out.push({ level, title, text });
  const items = p.items.filter((i) => !i.draft);
  const missing = [!p.title.trim() || p.title === 'Untitled book' ? 'a title' : '', p.author.trim() ? '' : 'an author', p.narrator.trim() ? '' : 'a narrator'].filter(Boolean);
  add(missing.length ? 'bad' : 'ok', 'Title page', missing.length ? `The book needs ${missing.join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : `${p.title}, by ${p.author}, read by ${p.narrator}.`);
  const empty = items.filter((i) => !has(i));
  add(
    empty.length ? 'bad' : 'ok',
    'Chapters',
    empty.length
      ? `Nothing is recorded for ${empty
          .map((i) => `“${i.title}”`)
          .slice(0, 4)
          .join(', ')}${empty.length > 4 ? ` and ${empty.length - 4} more` : ''}.`
      : `${items.length} files, all recorded.`,
  );
  for (const role of ['opening', 'closing'] as const) {
    const there = items.some((i) => i.role === role);
    add(there ? 'ok' : 'warn', role === 'opening' ? 'Opening credits' : 'Closing credits', there ? 'They are a file of their own.' : `ACX wants ${role} credits as a file of their own.`);
  }
  const machine = items.filter((i) => spoken(p, i));
  if (machine.length)
    add(
      p.target === 'acx' ? 'bad' : 'warn',
      'Narration',
      `${machine.length === 1 ? `“${machine[0].title}” is` : `${machine.length} chapters are`} read by a computer voice. ACX takes only human narration unless it has agreed otherwise; many other shops ask you to say so.`,
    );
  if (!cover) add('bad', 'Cover', 'There is no cover yet.');
  else {
    const fine = cover.width === cover.height && cover.width >= 2400;
    add(fine ? 'ok' : 'warn', 'Cover', `${cover.width} × ${cover.height}${fine ? '' : '; Audible asks for a square of at least 2400 × 2400'}.`);
  }
  return out;
}

/** What a show and its feed need. The rules are Apple's ("A Podcaster’s Guide to RSS"), which the other directories follow. */
export function showChecks(p: Project, cover: { width: number; height: number; bytes: number; type: string } | null): Check[] {
  const out: Check[] = [];
  const add = (level: Check['level'], title: string, text: string) => out.push({ level, title, text });
  add(p.title.trim() && p.title !== 'Untitled show' ? 'ok' : 'bad', 'Name', p.title.trim() && p.title !== 'Untitled show' ? p.title : 'Give the show its name.');
  const size = new TextEncoder().encode(p.description).length;
  add(
    !p.description.trim() ? 'bad' : size > 4000 ? 'bad' : 'ok',
    'Description',
    !p.description.trim() ? 'Say what the show is about.' : size > 4000 ? `${size} bytes; the most is 4000.` : `${size} of 4000 bytes.`,
  );
  add(CATEGORIES[p.category] ? 'ok' : 'bad', 'Category', CATEGORIES[p.category] ? `${p.category}${p.subcategory ? `, ${p.subcategory}` : ''}` : 'Choose a category.');
  add(/^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(p.language) ? 'ok' : 'bad', 'Language', /^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(p.language) ? p.language : 'Use a language code such as en, hi or kn.');
  add(
    /^https:\/\/[^\s/]+\.[^\s]+/.test(p.address) ? 'ok' : p.address ? 'warn' : 'bad',
    'Address',
    /^https:\/\/[^\s/]+\.[^\s]+/.test(p.address) ? p.address : 'Say where the finished folder will be on the web, starting with https://. The feed needs whole addresses.',
  );
  add(p.author.trim() ? 'ok' : 'warn', 'Author', p.author.trim() || 'Apps show who makes the show.');
  if (!cover) add('bad', 'Cover', 'There is no cover yet.');
  else {
    const square = cover.width === cover.height;
    const fits = square && cover.width >= 1400 && cover.width <= 3000;
    const kind = cover.type === 'image/jpeg' || cover.type === 'image/png';
    add(
      fits && kind ? 'ok' : 'bad',
      'Cover',
      fits && kind ? `${cover.width} × ${cover.height}, ${Math.round(cover.bytes / 1024)} kB.` : `${cover.width} × ${cover.height}; it has to be a square JPEG or PNG of 1400 to 3000 pixels.`,
    );
  }
  const items = p.items.filter((i) => !i.draft);
  if (!items.length) add('bad', 'Episodes', 'The show has no episodes yet.');
  const empty = items.filter((i) => !has(i));
  if (empty.length)
    add(
      'bad',
      'Episodes',
      `Nothing is recorded for ${empty
        .map((i) => `“${i.title}”`)
        .slice(0, 4)
        .join(', ')}.`,
    );
  const guids = new Set(items.map((i) => i.guid));
  if (guids.size < items.length) add('bad', 'Episode ids', 'Two episodes have the same id; apps would show only one of them.');
  if (p.order === 'serial' && items.some((i) => i.type === 'full' && !i.number)) add('bad', 'Numbers', 'A serial show needs a number for every episode.');
  const prefixed = items.filter((i) => /^(?:episode|ep\.?|e|#)\s*\d+\b/i.test(i.title));
  if (prefixed.length) add('warn', 'Titles', `“${prefixed[0].title}” starts with its number. Apps add the number themselves.`);
  const quiet = items.filter((i) => !i.notes.trim());
  if (quiet.length) add('warn', 'Show notes', `${quiet.length === 1 ? `“${quiet[0].title}” has` : `${quiet.length} episodes have`} no notes.`);
  const machine = items.filter((i) => spoken(p, i));
  if (machine.length) add('warn', 'Computer voices', 'Say in the notes that a computer voice speaks; Apple Podcasts asks for that.');
  return out;
}

export const worst = (list: readonly Check[]): Check['level'] => (list.some((c) => c.level === 'bad') ? 'bad' : list.some((c) => c.level === 'warn') ? 'warn' : 'ok');
