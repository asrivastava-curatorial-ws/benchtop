import { ToolError } from '../../lib/errors';
import { defineTextTool } from '../types';

export interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Tidies text copied out of chat apps: speaker labels, "Copy code" lines, citation marks, invisible characters. */
export function cleanChat(text: string, o: { labels: boolean; citations: boolean; markdown: boolean; quotes: boolean }): string {
  let t = text.replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '').replace(/\u00A0/g, ' ');
  t = t
    .split(/\r?\n/)
    .filter((l) => !/^\s*(copy code|copy|edit|share|regenerate|thumbs up|thumbs down|\d+\s*\/\s*\d+)\s*$/i.test(l))
    .join('\n');
  if (o.labels) t = t.replace(/^\s*(chatgpt said|you said|claude|assistant|user|gemini|copilot|model)\s*:\s*$/gim, '').replace(/^\s*(chatgpt said|you said)\s*:\s*/gim, '');
  if (o.citations) t = t.replace(/\s*\[\d+(?:,\s*\d+)*\]|\s*【[^】]*】|\s*\(\[[^\]]+\]\([^)]+\)\)/g, '');
  if (o.markdown)
    t = t
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/(^|\W)\*(\S.*?)\*(?=\W|$)/g, '$1$2')
      .replace(/^\s*[-*]\s+/gm, '• ')
      .replace(/`([^`]+)`/g, '$1');
  if (o.quotes) t = t.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...');
  return t
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Reads a conversation in any of the supported formats. */
export function readChat(text: string): Message[] {
  const t = text.trim();
  if (t.startsWith('[') || t.startsWith('{')) {
    const data = JSON.parse(t) as unknown;
    const list = Array.isArray(data) ? data : ((data as { messages?: unknown[]; conversations?: unknown[] }).messages ?? (data as { conversations?: unknown[] }).conversations ?? []);
    return (list as Record<string, unknown>[]).map((m) => {
      const role = String(m.role ?? m.from ?? 'user')
        .replace(/^human$/, 'user')
        .replace(/^gpt$/, 'assistant') as Message['role'];
      const content =
        typeof m.content === 'string' ? m.content : typeof m.value === 'string' ? m.value : Array.isArray(m.content) ? (m.content as { text?: string }[]).map((c) => c.text ?? '').join('') : '';
      return { role: ['system', 'user', 'assistant'].includes(role) ? role : 'user', content };
    });
  }
  if (t.includes('<|im_start|>')) return [...t.matchAll(/<\|im_start\|>(\w+)\n([\s\S]*?)<\|im_end\|>/g)].map((m) => ({ role: (m[1] as Message['role']) ?? 'user', content: (m[2] ?? '').trim() }));
  if (t.includes('<|start_header_id|>'))
    return [...t.matchAll(/<\|start_header_id\|>(\w+)<\|end_header_id\|>\s*([\s\S]*?)<\|eot_id\|>/g)].map((m) => ({ role: (m[1] as Message['role']) ?? 'user', content: (m[2] ?? '').trim() }));
  const out: Message[] = [];
  for (const line of t.split(/\r?\n/)) {
    const m = /^\s*(system|user|human|you|assistant|ai|bot|model)\s*:\s?(.*)$/i.exec(line);
    if (m) {
      const r = (m[1] as string).toLowerCase();
      out.push({ role: r === 'system' ? 'system' : /user|human|you/.test(r) ? 'user' : 'assistant', content: m[2] ?? '' });
    } else if (out.length) (out[out.length - 1] as Message).content += `\n${line}`;
    else if (line.trim()) out.push({ role: 'user', content: line });
  }
  return out.map((m) => ({ ...m, content: m.content.trim() }));
}

export function writeChat(messages: Message[], format: string): string {
  switch (format) {
    case 'openai':
      return JSON.stringify({ messages }, null, 2);
    case 'sharegpt':
      return JSON.stringify({ conversations: messages.map((m) => ({ from: m.role === 'user' ? 'human' : m.role === 'assistant' ? 'gpt' : 'system', value: m.content })) }, null, 2);
    case 'chatml':
      return `${messages.map((m) => `<|im_start|>${m.role}\n${m.content}<|im_end|>`).join('\n')}\n<|im_start|>assistant\n`;
    case 'llama3':
      return `<|begin_of_text|>${messages.map((m) => `<|start_header_id|>${m.role}<|end_header_id|>\n\n${m.content}<|eot_id|>`).join('')}<|start_header_id|>assistant<|end_header_id|>\n\n`;
    case 'jsonl':
      return JSON.stringify({ messages });
    default:
      return messages.map((m) => `${m.role[0]?.toUpperCase()}${m.role.slice(1)}: ${m.content}`).join('\n\n');
  }
}

const SAMPLE = `You said:
What is the tallest exhibit at VITM?
ChatGPT said:
The **steam locomotive** in the engine hall is the tallest [1].

Copy code
Would you like the opening hours?`;

export default defineTextTool({
  input: { label: 'Conversation', sample: SAMPLE, placeholder: 'Paste a chat transcript, OpenAI messages JSON, ShareGPT, ChatML or Llama 3 text' },
  output: { label: 'Result' },
  options: [
    {
      key: 'task',
      label: 'Do',
      type: 'segmented',
      choices: [
        { value: 'clean', label: 'Clean up copied text' },
        { value: 'convert', label: 'Convert format' },
      ],
      default: 'clean',
    },
    { key: 'labels', label: 'Remove "You said / ChatGPT said" labels', type: 'toggle', default: true, showIf: (v) => v.task === 'clean' },
    { key: 'citations', label: 'Remove citation marks like [1]', type: 'toggle', default: true, showIf: (v) => v.task === 'clean' },
    { key: 'markdown', label: 'Remove Markdown (**bold**, # headings)', type: 'toggle', default: false, showIf: (v) => v.task === 'clean' },
    { key: 'quotes', label: 'Plain quotes and dashes', type: 'toggle', default: false, showIf: (v) => v.task === 'clean' },
    {
      key: 'format',
      label: 'Write as',
      type: 'select',
      choices: [
        { value: 'text', label: 'Plain "User: / Assistant:" text' },
        { value: 'openai', label: 'OpenAI messages JSON' },
        { value: 'jsonl', label: 'JSONL line (fine-tuning)' },
        { value: 'sharegpt', label: 'ShareGPT JSON' },
        { value: 'chatml', label: 'ChatML' },
        { value: 'llama3', label: 'Llama 3 template' },
      ],
      default: 'openai',
      showIf: (v) => v.task === 'convert',
    },
    { key: 'system', label: 'System message to add (optional)', type: 'text', default: '', showIf: (v) => v.task === 'convert' },
  ],
  run(input, o) {
    if (o.task === 'clean') {
      const out = cleanChat(input, { labels: !!o.labels, citations: !!o.citations, markdown: !!o.markdown, quotes: !!o.quotes });
      return { output: out, fields: [{ label: 'Characters removed', value: String(input.length - out.length) }] };
    }
    let messages: Message[];
    try {
      messages = readChat(input);
    } catch (e) {
      throw new ToolError(`The conversation could not be read: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (String(o.system).trim() && messages[0]?.role !== 'system') messages = [{ role: 'system', content: String(o.system).trim() }, ...messages];
    if (!messages.length) throw new ToolError('No messages were found.');
    return {
      output: writeChat(messages, String(o.format)),
      language: o.format === 'openai' || o.format === 'sharegpt' ? 'json' : 'text',
      fields: [{ label: 'Messages', value: String(messages.length) }],
    };
  },
});
