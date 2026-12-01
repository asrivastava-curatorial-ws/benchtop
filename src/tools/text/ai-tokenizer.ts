import { defineTextTool } from '../types';

const ENCODINGS = {
  o200k_base: { label: 'o200k_base (GPT-4o, GPT-4.1, o-series)', load: () => import('gpt-tokenizer/esm/encoding/o200k_base') },
  cl100k_base: { label: 'cl100k_base (GPT-4, GPT-3.5, text-embedding-3)', load: () => import('gpt-tokenizer/esm/encoding/cl100k_base') },
  p50k_base: { label: 'p50k_base (Codex, text-davinci)', load: () => import('gpt-tokenizer/esm/encoding/p50k_base') },
  r50k_base: { label: 'r50k_base / GPT-2', load: () => import('gpt-tokenizer/esm/encoding/r50k_base') },
} as const;

const COLOURS = ['#ddf4ff', '#fff8c5', '#dafbe1', '#ffebe9', '#fbefff', '#ffe2cc'];
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\n/g, '↵<br>');

export default defineTextTool({
  input: { label: 'Text', sample: 'Benchtop counts tokens on this computer — no text is sent anywhere. नमस्ते, ಬೆಂಗಳೂರು!', placeholder: 'Paste a prompt or document' },
  output: { label: 'Token IDs' },
  options: [
    { key: 'encoding', label: 'Tokenizer', type: 'select', choices: Object.entries(ENCODINGS).map(([value, e]) => ({ value, label: e.label })), default: 'o200k_base' },
    { key: 'show', label: 'Show tokens coloured', type: 'toggle', default: true },
  ],
  async run(input, o) {
    const mod = await ENCODINGS[o.encoding as keyof typeof ENCODINGS].load();
    const ids = mod.encode(input);
    const pieces = ids.slice(0, 3000).map((id) => mod.decode([id]));
    const html = `<div style="font:14px/1.9 ui-monospace,monospace;white-space:pre-wrap;word-break:break-word">${pieces.map((p, i) => `<span title="${ids[i]}" style="background:${COLOURS[i % COLOURS.length]};border-radius:3px;padding:1px 0">${esc(p)}</span>`).join('')}${ids.length > 3000 ? '<p>… only the first 3000 tokens are coloured.</p>' : ''}</div>`;
    const words = input.trim() ? input.trim().split(/\s+/).length : 0;
    return {
      output: ids.join(' '),
      fields: [
        { label: 'Tokens', value: ids.length.toLocaleString() },
        { label: 'Characters', value: input.length.toLocaleString() },
        { label: 'Characters per token', value: ids.length ? (input.length / ids.length).toFixed(2) : '—' },
        { label: 'Tokens per word', value: words ? (ids.length / words).toFixed(2) : '—' },
      ],
      ...(o.show ? { preview: { kind: 'html' as const, html } } : {}),
      info: 'Other model families (Claude, Gemini, Llama) use their own tokenizers; their counts differ, typically by 10–30 %.',
    };
  },
});
