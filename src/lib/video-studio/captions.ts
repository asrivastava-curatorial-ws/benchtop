/** Lines under the picture: read from and written to subtitle files, and made from spoken words. */
import { newId } from '../audio/timeline';
import { type Caption, fpsOf, type Project } from './model';

type Rate = Pick<Project, 'rate'>;
const seconds = (h: string | undefined, m: string, s: string, ms: string) => Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(`0.${ms}`);

/** Reads SRT and WebVTT. */
export function readCaptions(p: Rate, text: string): Caption[] {
  const fps = fpsOf(p);
  const out: Caption[] = [];
  for (const block of text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const t = /(?:(\d+):)?(\d+):(\d+)[.,](\d+)\s*-->\s*(?:(\d+):)?(\d+):(\d+)[.,](\d+)/.exec(lines[i]);
    if (!t) continue;
    const said = lines
      .slice(i + 1)
      .join('\n')
      .replace(/<[^>]*>|\{\\[^}]*\}/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .trim();
    const at = Math.round(seconds(t[1], t[2], t[3], t[4]) * fps);
    const to = Math.round(seconds(t[5], t[6], t[7], t[8]) * fps);
    if (said && to > at) out.push({ id: newId(), at, to, text: said });
  }
  return out.sort((a, b) => a.at - b.at);
}
const stamp = (s: number, mark: string): string => {
  const ms = Math.round(s * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}${mark}${String(ms % 1000).padStart(3, '0')}`;
};
export const toSrt = (p: Rate, lines: readonly Caption[]): string => lines.map((l, i) => `${i + 1}\n${stamp(l.at / fpsOf(p), ',')} --> ${stamp(l.to / fpsOf(p), ',')}\n${l.text}\n`).join('\n');
export const toVtt = (p: Rate, lines: readonly Caption[]): string =>
  `WEBVTT\n\n${lines.map((l) => `${stamp(l.at / fpsOf(p), '.')} --> ${stamp(l.to / fpsOf(p), '.')}\n${l.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}\n`).join('\n')}`;

export interface Word {
  /** Seconds. */
  at: number;
  to: number;
  text: string;
}
/** Spoken words as lines that can be read in time: short, and broken where one breathes. */
export function linesFrom(p: Rate, words: readonly Word[], most = 42, longest = 5): Caption[] {
  const fps = fpsOf(p);
  const out: Word[][] = [];
  let now: Word[] = [];
  const end = () => {
    if (now.length) out.push(now);
    now = [];
  };
  for (const w of words) {
    const text = now.map((x) => x.text).join(' ');
    const last = now[now.length - 1];
    if (
      last &&
      (w.at - last.to > 0.7 ||
        text.length + w.text.length + 1 > most * 2 ||
        w.to - now[0].at > longest ||
        (/[.!?।]$/.test(last.text) && text.length > 12) ||
        (/[,;:]$/.test(last.text) && text.length > most))
    )
      end();
    now.push(w);
  }
  end();
  return out.map((list, i) => {
    const said = list.map((w) => w.text).join(' ');
    // Two lines of about the same length.
    let text = said;
    if (said.length > most) {
      const middle = said.length / 2;
      let best = -1;
      for (let k = said.indexOf(' '); k >= 0; k = said.indexOf(' ', k + 1)) if (best < 0 || Math.abs(k - middle) < Math.abs(best - middle)) best = k;
      if (best > 0) text = `${said.slice(0, best)}\n${said.slice(best + 1)}`;
    }
    const next = out[i + 1]?.[0].at ?? Infinity;
    const to = Math.min(next, Math.max(list[list.length - 1].to + 0.25, list[0].at + 0.8));
    return {
      id: newId(),
      at: Math.round(list[0].at * fps),
      to: Math.max(Math.round(list[0].at * fps) + 1, Math.round(to * fps)),
      text,
      words: list.map((w) => ({ at: Math.round(w.at * fps), to: Math.round(w.to * fps), text: w.text })),
    };
  });
}
