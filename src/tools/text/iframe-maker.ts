import { ToolError } from '../../lib/errors';
import { defineTextTool } from '../types';

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** Turns YouTube, Vimeo, Google Maps and other share links into their embed addresses. */
export function embedUrl(raw: string): string {
  const u = new URL(raw.trim());
  const yt = /(?:youtube\.com\/watch\?.*v=|youtu\.be\/|youtube\.com\/shorts\/)([\w-]{11})/.exec(raw);
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt[1]}`;
  const vimeo = /vimeo\.com\/(\d+)/.exec(raw);
  if (vimeo) return `https://player.vimeo.com/video/${vimeo[1]}`;
  return u.toString();
}

export default defineTextTool({
  input: { label: 'Page or video address', sample: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', placeholder: 'https://…' },
  output: { label: 'Embed code' },
  options: [
    { key: 'width', label: 'Width', type: 'text', default: '100%' },
    { key: 'height', label: 'Height (px)', type: 'number', default: 400, min: 50, max: 4000, step: 10 },
    { key: 'title', label: 'Title (for screen readers)', type: 'text', default: 'Embedded content' },
    { key: 'responsive', label: 'Keep a 16:9 shape on narrow screens', type: 'toggle', default: true },
    { key: 'sandbox', label: 'Sandbox (scripts and same-origin only)', type: 'toggle', default: true },
    { key: 'lazy', label: 'Load only when scrolled to', type: 'toggle', default: true },
    { key: 'fullscreen', label: 'Allow full screen', type: 'toggle', default: true },
    { key: 'border', label: 'Border', type: 'toggle', default: false },
  ],
  run(input, o) {
    let src: string;
    try {
      src = embedUrl(input);
    } catch {
      throw new ToolError('Type a full web address starting with https://');
    }
    if (!/^https?:/.test(src)) throw new ToolError('Only http and https addresses can be embedded.');
    const attrs = [
      `src="${attr(src)}"`,
      `title="${attr(String(o.title))}"`,
      o.responsive ? 'style="position:absolute;inset:0;width:100%;height:100%;border:0"' : `width="${attr(String(o.width))}" height="${Number(o.height)}"${o.border ? '' : ' style="border:0"'}`,
      o.lazy ? 'loading="lazy"' : '',
      o.sandbox ? 'sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"' : '',
      o.fullscreen ? 'allow="fullscreen; picture-in-picture; encrypted-media" allowfullscreen' : '',
      'referrerpolicy="strict-origin-when-cross-origin"',
    ].filter(Boolean);
    const frame = `<iframe ${attrs.join(' ')}></iframe>`;
    const code = o.responsive ? `<div style="position:relative;width:${attr(String(o.width))};aspect-ratio:16/9">\n  ${frame}\n</div>` : frame;
    return {
      output: code,
      language: 'html',
      info: 'The preview is not shown here: Benchtop keeps embedded pages off the network. Paste the code into your page to see it.',
      fields: [{ label: 'Embed address', value: src }],
    };
  },
});
