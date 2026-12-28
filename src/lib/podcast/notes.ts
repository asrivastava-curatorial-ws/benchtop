/** Show notes: Markdown to the few HTML tags that podcast apps keep. */
import { marked } from 'marked';

const KEEP = new Set(['p', 'ol', 'ul', 'li', 'a', 'br', 'strong', 'em', 'b', 'i', 'h3', 'h4', 'blockquote', 'code']);

export const escapeXml = (t: string): string =>
  t
    // biome-ignore lint/suspicious/noControlCharactersInRegex: XML allows none of these characters
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Only the tags above, only web and mail links, nothing that runs. */
export function cleanHtml(html: string): string {
  const open: string[] = [];
  const out = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|iframe|object|svg|math|template)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|<[!?][^>]*>|</g, (all, close: string, name?: string, attrs?: string) => {
      if (!name) return all === '<' ? '&lt;' : '';
      let tag = name.toLowerCase();
      if (/^h[1-6]$/.test(tag)) tag = tag < 'h4' ? 'h3' : 'h4';
      if (!KEEP.has(tag)) return tag === 'div' || tag === 'hr' ? '' : '';
      if (tag === 'br') return '<br>';
      if (close) {
        const at = open.lastIndexOf(tag);
        if (at < 0) return '';
        return open
          .splice(at)
          .reverse()
          .map((t) => `</${t}>`)
          .join('');
      }
      open.push(tag);
      if (tag !== 'a') return `<${tag}>`;
      const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs ?? '');
      const url = (href?.[1] ?? href?.[2] ?? href?.[3] ?? '').replace(/&amp;/g, '&').trim();
      return /^(?:https?:\/\/|mailto:)/i.test(url) ? `<a href="${escapeXml(url)}">` : '<a>';
    });
  return (
    out +
    open
      .reverse()
      .map((t) => `</${t}>`)
      .join('')
  ).trim();
}

export const notesHtml = (md: string): string => cleanHtml(marked.parse(md, { async: false, gfm: true, breaks: true }) as string);

export const plainText = (html: string): string =>
  html
    .replace(/<li>/g, '• ')
    .replace(/<br>|<\/(?:p|li|h3|h4|blockquote)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** HTML from another feed back to Markdown, for editing. */
export function toMarkdown(html: string): string {
  if (!/<[a-z]/i.test(html)) return html.trim();
  return plainText(
    cleanHtml(html)
      .replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/g, (_, url: string, text: string) => (text.replace(/<[^>]+>/g, '').trim() === url ? url : `[${text}](${url})`))
      .replace(/<(?:strong|b)>([\s\S]*?)<\/(?:strong|b)>/g, '**$1**')
      .replace(/<(?:em|i)>([\s\S]*?)<\/(?:em|i)>/g, '*$1*')
      .replace(/<h3>/g, '### ')
      .replace(/<h4>/g, '#### ')
      .replace(/<li>/g, '- ')
      .replace(/<\/p>/g, '\n\n'),
  );
}
