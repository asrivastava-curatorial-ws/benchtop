/** The script as plain text to type in: # for headings, > for notes to the reader, "Name:" for another voice. */
import { newId } from '../audio/timeline';
import type { Block, VoiceRole } from './model';

export function scriptText(blocks: readonly Block[], voices: readonly VoiceRole[]): string {
  return blocks
    .map((b) => {
      if (b.kind === 'heading') return `# ${b.text}`;
      if (b.kind === 'note') return `> ${b.text}`;
      const who = b.voice && voices.findIndex((v) => v.id === b.voice) > 0 ? voices.find((v) => v.id === b.voice)?.name : undefined;
      return who ? `${who}: ${b.text}` : b.text;
    })
    .join('\n\n');
}

/** Reads the text back. Paragraphs that did not change keep their ids, and with them their recordings. */
export function readScript(text: string, old: readonly Block[], voices: readonly VoiceRole[]): Block[] {
  const fresh: Omit<Block, 'id'>[] = text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n+|\n(?=#{1,3} |> )|(?<=^#{1,3} [^\n]*)\n/m)
    .map((p) => p.trim())
    .filter(Boolean)
    .flatMap((p): Omit<Block, 'id'>[] => {
      const h = /^#{1,3}\s+([\s\S]+)$/.exec(p);
      if (h) return [{ kind: 'heading', text: line(h[1]) }];
      if (p.startsWith('>')) return [{ kind: 'note', text: line(p.replace(/^>\s?/gm, '')) }];
      const who = /^([^:\n]{1,40}):\s+([\s\S]+)$/.exec(p);
      const role = who ? voices.find((v) => v.name.trim().toLowerCase() === who[1].trim().toLowerCase()) : undefined;
      return [role && who ? { kind: 'text', text: line(who[2]), voice: role.id } : { kind: 'text', text: line(p) }];
    })
    .filter((b) => b.text);
  const key = (b: Omit<Block, 'id'>) => `${b.kind}\n${b.voice ?? ''}\n${b.text}`;
  // Same paragraphs first, going forward in both.
  const at = new Map<string, number[]>();
  old.forEach((b, i) => {
    const k = key(b);
    at.set(k, [...(at.get(k) ?? []), i]);
  });
  const match = new Array<number>(fresh.length).fill(-1);
  let last = -1;
  fresh.forEach((b, i) => {
    const list = at.get(key(b));
    const hit = list?.find((v) => v > last);
    // Do not run far ahead for a short line that comes again later.
    if (hit === undefined || (hit - last > 40 && b.text.length < 30)) return;
    match[i] = hit;
    last = hit;
  });
  // Then those that were moved past others.
  const used = new Set(match.filter((v) => v >= 0));
  fresh.forEach((b, i) => {
    if (match[i] >= 0) return;
    const hit = at.get(key(b))?.find((v) => !used.has(v));
    if (hit === undefined) return;
    match[i] = hit;
    used.add(hit);
  });
  // Changed paragraphs between two that stayed keep the ids they had, in order.
  for (let i = 0; i < fresh.length; i++) {
    if (match[i] >= 0) continue;
    const before = i > 0 ? match[i - 1] : -1;
    const next = match.slice(i).find((v) => v >= 0) ?? old.length;
    const want = before + 1;
    if (want < next && want < old.length && !used.has(want) && old[want].kind === fresh[i].kind) {
      match[i] = want;
      used.add(want);
    }
  }
  return fresh.map((b, i) => (match[i] >= 0 ? { ...b, id: old[match[i]].id } : { ...b, id: newId() }));
}
const line = (t: string) => t.replace(/\s*\n\s*/g, ' ').trim();
