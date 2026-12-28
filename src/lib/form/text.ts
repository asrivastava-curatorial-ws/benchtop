/** Questions from plain text, as they stand in a letter or a word processor, and back again. */
import { choices, type Form, newQuestion, type Question } from './model';

const NUMBER = /^\s*(?:(?:Q|Question|प्रश्न)\s*)?\d{1,3}\s*[.):]\s*/i;
const CHOICE = /^\s*(?:[-*•‣▪○◯☐□]\s*|\[[ xX✓]?\]\s*|\([ xX]?\)\s*|\(?[A-Ha-h][.)]\s+|\(?(?:i{1,3}|iv|v|vi{0,3})[.)]\s+)(.+)$/;
const RIGHT = /^\s*(?:ANSWERS?|RIGHT|KEY)\s*:\s*(.+)$/i;

/**
 * One question after the other, its choices below it.  "ANSWER: B" below the choices (Aiken format) or an x
 * in the brackets makes it a quiz.
 */
export function questionsFrom(text: string): { items: Question[]; quiz: boolean } {
  interface Open {
    title: string[];
    choices: { text: string; right: boolean; many: boolean }[];
    right: string;
    numbered: boolean;
  }
  const blocks: Open[] = [];
  let now: Open | null = null;
  let gap = true;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      gap = true;
      continue;
    }
    const right = RIGHT.exec(line);
    const numbered = NUMBER.test(line);
    const choice = numbered ? null : CHOICE.exec(line);
    if (right && now?.choices.length) now.right = right[1].trim();
    else if (choice && now) now.choices.push({ text: choice[1].trim(), right: /^\s*[[(][xX✓][\])]/.test(line), many: /^\s*(?:\[|☐|□)/.test(line) });
    else if (!now || numbered || now.choices.length || (gap && !now.numbered) || (gap && now.numbered && !numbered && /\?\s*\*?$/.test(now.title.join(' ')))) {
      now = { title: [line.replace(NUMBER, '')], choices: [], right: '', numbered };
      blocks.push(now);
    } else now.title.push(line);
    gap = false;
  }
  let quiz = false;
  const items = blocks.map((b): Question => {
    let title = b.title.join(' ').trim();
    const long = /_{12,}\s*$/.test(title) || /\b(?:describe|explain|in your own words|tell us more|comments?|remarks?)\b/i.test(title);
    title = title.replace(/[_.…]{4,}\s*$/, '').trim();
    const required = /\*\s*$/.test(title) || /\((?:required|mandatory)\)\s*$/i.test(title);
    title = title.replace(/\s*(?:\*|\((?:required|mandatory)\))\s*$/i, '');
    if (b.choices.length) {
      const texts = b.choices.map((c) => c.text.replace(/\s*\*$/, ''));
      const other = texts.findIndex((t) => /^other\b/i.test(t));
      const own = choices(...texts.filter((_, i) => i !== other || texts.length < 3));
      const letters = b.right
        .split(/[\s,;&]+/)
        .filter((x) => /^[A-Ha-h]$/.test(x))
        .map((x) => own[x.toLowerCase().charCodeAt(0) - 97]?.id);
      const right = [
        ...letters,
        ...own.filter((c) => c.text.toLowerCase() === b.right.toLowerCase() || b.choices.some((x) => x.right && x.text.replace(/\s*\*$/, '') === c.text)).map((c) => c.id),
      ].filter((x): x is string => !!x);
      if (right.length) quiz = true;
      const two = own.length === 2 && /^(?:yes|हाँ|ಹೌದು)$/i.test(own[0].text) && /^(?:no|नहीं|ಇಲ್ಲ)$/i.test(own[1].text);
      if (two) return newQuestion('yesno', { title, required, right: right.map((r) => (r === own[0].id ? 'yes' : 'no')) });
      const many = right.length > 1 || (!right.length && b.choices.every((c) => c.many)) || /\b(?:all that apply|several|as many|more than one|जितने)\b/i.test(title);
      return newQuestion(many ? 'many' : 'one', { title, required, choices: own, other: other >= 0 && texts.length >= 3, right: [...new Set(right)] });
    }
    const scale = /\(?\b(\d{1,2})\s*(?:-|–|to|से)\s*(\d{1,2})\b\)?/.exec(title);
    if (scale && Number(scale[2]) > Number(scale[1]) && Number(scale[2]) <= 20 && /\b(?:rate|scale|likely|how|satisf)/i.test(title))
      return newQuestion('scale', { title, required, min: scale[1], max: scale[2], low: '', high: '' });
    if (/\be-?mail\b/i.test(title)) return newQuestion('email', { title, required });
    if (/\b(?:phone|mobile|telephone)\b/i.test(title)) return newQuestion('phone', { title, required });
    if (/\bdate\b/i.test(title)) return newQuestion('date', { title, required });
    if (/^(?:age|how many|how much|number of)\b/i.test(title)) return newQuestion('number', { title, required });
    if (/^i (?:agree|consent|accept)\b/i.test(title)) return newQuestion('agree', { title, required });
    return newQuestion(long ? 'long' : 'text', { title, required });
  });
  return { items, quiz };
}

/** The questions as plain text, for a letter or for checking by somebody else. */
export function toText(f: Form): string {
  let n = 0;
  const out = [f.title, ...(f.intro ? ['', f.intro] : [])];
  for (const q of f.items) {
    out.push('');
    if (q.kind === 'page') {
      out.push(`— ${q.title} —`);
      continue;
    }
    if (q.kind === 'note') {
      out.push(q.title, ...(q.help ? [q.help] : []));
      continue;
    }
    if (q.kind === 'hidden') continue;
    out.push(`${++n}. ${q.title}${q.required ? ' *' : ''}`);
    if (q.help) out.push(`   ${q.help}`);
    const box = q.kind === 'many' ? '[ ]' : q.kind === 'order' ? '__' : '( )';
    if (q.kind === 'yesno') out.push('   ( ) Yes', '   ( ) No');
    else if (q.kind === 'scale') out.push(`   ${q.min || 0} to ${q.max || 10}${q.low || q.high ? ` (${q.low} … ${q.high})` : ''}`);
    else if (q.kind === 'stars') out.push('   1 to 5');
    else if (q.kind === 'grid') out.push(...q.rows.map((r) => `   ${r.text}: ${q.choices.map((c) => c.text).join(' / ')}`));
    else if (q.choices.length) out.push(...q.choices.map((c) => `   ${box} ${c.text}`), ...(q.other ? [`   ${box} Other: ____`] : []));
    else out.push('   ____________');
  }
  return `${out.join('\n')}\n`;
}
