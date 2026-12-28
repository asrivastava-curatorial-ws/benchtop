/** An article made safe to show: no scripts, no frames, nothing loaded from the network by itself. */
import DOMPurify from 'dompurify';
import { absolute } from './read';

let purifier: ReturnType<typeof DOMPurify> | null = null;
let base = '';

function own(): ReturnType<typeof DOMPurify> {
  if (purifier) return purifier;
  purifier = DOMPurify(window);
  purifier.addHook('afterSanitizeAttributes', (node) => {
    if (!(node instanceof Element)) return;
    const href = node.getAttribute('href');
    if (href !== null) {
      node.removeAttribute('href');
      const to = absolute(base, href);
      // Opened by the tool, in the system's browser.
      if (/^(https?|mailto):/i.test(to)) {
        node.setAttribute('data-link', to);
        node.setAttribute('role', 'link');
        node.setAttribute('tabindex', '0');
        node.setAttribute('title', to);
      }
    }
    if (node.tagName === 'IMG') {
      const from = absolute(base, node.getAttribute('src') || node.getAttribute('data-src') || (node.getAttribute('srcset') ?? '').trim().split(/[\s,]+/)[0]);
      for (const a of ['src', 'srcset', 'sizes', 'width', 'height', 'style']) node.removeAttribute(a);
      if (/^data:image\//i.test(from)) node.setAttribute('src', from);
      else if (/^https?:/i.test(from)) node.setAttribute('data-picture', from);
      else node.remove();
      if (!node.hasAttribute('alt')) node.setAttribute('alt', '');
    }
  });
  return purifier;
}

/** Films and frames become links to where they are. */
const links = (html: string): string =>
  html.replace(/<(iframe|embed|video|audio)\b([^>]*)>(?:([\s\S]*?)<\/\1\s*>)?/gi, (all, tag: string, attributes: string, inside = '') => {
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attributes)?.[1] ?? /<source\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(inside)?.[1];
    if (!src) return tag.toLowerCase() === 'iframe' ? '' : all;
    const to = absolute(base, src.replaceAll('&amp;', '&')).replace(/^https:\/\/www\.youtube(?:-nocookie)?\.com\/embed\/([\w-]+).*$/, 'https://www.youtube.com/watch?v=$1');
    const kind = /video|youtube|vimeo|\.(mp4|webm|mov)/i.test(`${tag} ${to}`) ? 'Film' : /audio|soundcloud|spotify|\.(mp3|m4a|ogg)/i.test(`${tag} ${to}`) ? 'Sound' : 'Built-in page';
    let host = '';
    try {
      host = new URL(to).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
    return `<p><a href="${to.replaceAll('"', '&quot;')}">${kind} at ${host}</a></p>`;
  });

export function cleanArticle(html: string, address: string): string {
  base = address;
  return own().sanitize(links(html), {
    USE_PROFILES: { html: true },
    FORBID_TAGS: [
      'style',
      'iframe',
      'frame',
      'object',
      'embed',
      'video',
      'audio',
      'source',
      'track',
      'form',
      'input',
      'button',
      'select',
      'textarea',
      'link',
      'meta',
      'base',
      'dialog',
      'font',
      'center',
      'marquee',
    ],
    FORBID_ATTR: [
      'action',
      'formaction',
      'ping',
      'autofocus',
      'style',
      'class',
      'id',
      'bgcolor',
      'background',
      'color',
      'face',
      'align',
      'width',
      'height',
      'border',
      'cellpadding',
      'cellspacing',
      'name',
      'target',
    ],
    ADD_ATTR: ['data-src'],
    ALLOW_DATA_ATTR: false,
  });
}
