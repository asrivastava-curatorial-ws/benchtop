import { ToolError } from '../../lib/errors';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `asyncapi: 3.0.0
info:
  title: Museum gallery sensors
  version: 1.2.0
  description: Readings and alerts from the gallery climate sensors.
servers:
  lab:
    host: broker.local:1883
    protocol: mqtt
    description: Broker inside the museum network
channels:
  readings:
    address: gallery/{room}/climate
    parameters:
      room:
        description: Gallery room code, such as G2
    messages:
      reading:
        $ref: '#/components/messages/Reading'
  alerts:
    address: gallery/alerts
    messages:
      alert:
        $ref: '#/components/messages/Alert'
operations:
  sendReading:
    action: send
    channel:
      $ref: '#/channels/readings'
    summary: A sensor publishes a reading every minute.
  receiveAlert:
    action: receive
    channel:
      $ref: '#/channels/alerts'
components:
  messages:
    Reading:
      name: Reading
      contentType: application/json
      payload:
        type: object
        required: [sensor, temperature, humidity]
        properties:
          sensor: { type: string, example: G2-north }
          temperature: { type: number, description: Degrees Celsius, example: 21.5 }
          humidity: { type: number, minimum: 0, maximum: 100, example: 48 }
          at: { type: string, format: date-time }
    Alert:
      name: Alert
      payload:
        type: object
        properties:
          level: { type: string, enum: [info, warning, critical] }
          message: { type: string }
`;

type Doc = Record<string, unknown>;
const isObject = (value: unknown): value is Doc => typeof value === 'object' && value !== null && !Array.isArray(value);
const h = (text: unknown): string =>
  String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

function resolver(root: Doc) {
  const seen = new Set<string>();
  const resolve = (value: unknown, depth = 0): unknown => {
    if (depth > 40) return value;
    if (Array.isArray(value)) return value.map((item) => resolve(item, depth + 1));
    if (!isObject(value)) return value;
    if (typeof value.$ref === 'string') {
      const ref = value.$ref;
      if (!ref.startsWith('#/')) return { $unresolved: ref };
      if (seen.has(ref)) return { $circular: ref };
      let target: unknown = root;
      for (const part of ref.slice(2).split('/')) {
        const keyName = part.replace(/~1/g, '/').replace(/~0/g, '~');
        target = isObject(target) ? target[keyName] : undefined;
      }
      if (target === undefined) throw new ToolError(`The reference ${ref} points to nothing.`);
      seen.add(ref);
      const out = resolve(target, depth + 1);
      seen.delete(ref);
      return out;
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v, depth + 1)]));
  };
  return resolve;
}

/** A plausible example value for a JSON Schema. */
export function exampleFor(schema: unknown, depth = 0): unknown {
  if (!isObject(schema) || depth > 8) return null;
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0];
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (Array.isArray(schema.oneOf) || Array.isArray(schema.anyOf)) return exampleFor(((schema.oneOf ?? schema.anyOf) as unknown[])[0], depth + 1);
  if (Array.isArray(schema.allOf)) return Object.assign({}, ...(schema.allOf as unknown[]).map((part) => exampleFor(part, depth + 1) as object));
  switch (type) {
    case 'object': {
      const props = isObject(schema.properties) ? schema.properties : {};
      return Object.fromEntries(Object.entries(props).map(([k, v]) => [k, exampleFor(v, depth + 1)]));
    }
    case 'array':
      return [exampleFor(schema.items, depth + 1)];
    case 'integer':
      return typeof schema.minimum === 'number' ? schema.minimum : 0;
    case 'number':
      return typeof schema.minimum === 'number' ? schema.minimum : 0;
    case 'boolean':
      return true;
    case 'string':
      return schema.format === 'date-time'
        ? '2026-01-01T09:00:00Z'
        : schema.format === 'date'
          ? '2026-01-01'
          : schema.format === 'email'
            ? 'user@example.org'
            : schema.format === 'uuid'
              ? '00000000-0000-4000-8000-000000000000'
              : 'string';
    default:
      return isObject(schema.properties) ? exampleFor({ ...schema, type: 'object' }, depth) : null;
  }
}

function schemaRows(schema: unknown, prefix = '', required: string[] = [], depth = 0): string {
  if (!isObject(schema) || depth > 6) return '';
  const props = isObject(schema.properties) ? schema.properties : {};
  const need = Array.isArray(schema.required) ? (schema.required as string[]) : required;
  return Object.entries(props)
    .map(([name, value]) => {
      const prop = isObject(value) ? value : {};
      const type = `${Array.isArray(prop.type) ? prop.type.join(' | ') : String(prop.type ?? (prop.properties ? 'object' : 'any'))}${prop.format ? ` (${String(prop.format)})` : ''}`;
      const notes = [
        prop.description,
        Array.isArray(prop.enum) ? `one of: ${prop.enum.join(', ')}` : '',
        prop.minimum !== undefined ? `min ${String(prop.minimum)}` : '',
        prop.maximum !== undefined ? `max ${String(prop.maximum)}` : '',
      ]
        .filter(Boolean)
        .join('; ');
      const row = `<tr><td><code>${h(prefix + name)}</code>${need.includes(name) ? ' <strong>required</strong>' : ''}</td><td>${h(type)}</td><td>${h(notes)}</td></tr>`;
      const nested = prop.type === 'array' ? schemaRows(prop.items, `${prefix}${name}[].`, [], depth + 1) : schemaRows(prop, `${prefix}${name}.`, [], depth + 1);
      return row + nested;
    })
    .join('');
}

export interface Operation {
  readonly id: string;
  readonly action: 'send' | 'receive';
  readonly channel: string;
  readonly address: string;
  readonly summary: string;
  readonly messages: Doc[];
}

export function readAsyncApi(doc: Doc): { version: string; operations: Operation[]; problems: string[]; channels: [string, Doc][] } {
  const problems: string[] = [];
  const version = String(doc.asyncapi ?? '');
  if (!/^[23]\.\d+\.\d+$/.test(version)) problems.push('The "asyncapi" field should be a version such as 3.0.0 or 2.6.0.');
  const info = isObject(doc.info) ? doc.info : {};
  if (!info.title) problems.push('info.title is required.');
  if (!info.version) problems.push('info.version is required.');
  const resolve = resolver(doc);
  const channels = isObject(doc.channels) ? (Object.entries(doc.channels) as [string, unknown][]).map(([name, value]) => [name, resolve(value) as Doc] as [string, Doc]) : [];
  const operations: Operation[] = [];
  const messagesOf = (holder: unknown): Doc[] => {
    if (!isObject(holder)) return [];
    if (isObject(holder.messages)) return Object.values(holder.messages).filter(isObject);
    if (isObject(holder.message)) {
      const message = holder.message;
      if (Array.isArray(message.oneOf)) return (message.oneOf as unknown[]).filter(isObject);
      return [message];
    }
    return [];
  };
  if (version.startsWith('3')) {
    const ops = isObject(doc.operations) ? doc.operations : {};
    for (const [id, raw] of Object.entries(ops)) {
      const op = resolve(raw) as Doc;
      const action = op.action === 'receive' ? 'receive' : 'send';
      if (op.action !== 'send' && op.action !== 'receive') problems.push(`operations.${id}.action must be "send" or "receive".`);
      const ref = isObject(raw) && isObject(raw.channel) ? String(raw.channel.$ref ?? '') : '';
      const channelName = ref.split('/').pop() ?? '';
      const channel = isObject(op.channel) ? op.channel : {};
      if (!ref) problems.push(`operations.${id}.channel should be a $ref to a channel.`);
      const messages = Array.isArray(op.messages) ? (op.messages as unknown[]).filter(isObject) : messagesOf(channel);
      operations.push({ id, action, channel: channelName, address: String(channel.address ?? channelName), summary: String(op.summary ?? op.description ?? ''), messages });
    }
  } else {
    for (const [name, channel] of channels) {
      for (const verb of ['publish', 'subscribe'] as const) {
        const op = channel[verb];
        if (!isObject(op)) continue;
        operations.push({
          id: String(op.operationId ?? `${verb} ${name}`),
          action: verb === 'publish' ? 'send' : 'receive',
          channel: name,
          address: name,
          summary: String(op.summary ?? op.description ?? ''),
          messages: messagesOf(op),
        });
      }
    }
  }
  if (channels.length === 0) problems.push('There are no channels.');
  if (operations.length === 0) problems.push('There are no operations.');
  return { version, operations, problems, channels };
}

export default defineTextTool({
  input: { label: 'AsyncAPI document (YAML or JSON)', language: 'yaml', sample: SAMPLE, accept: '.yaml,.yml,.json' },
  output: { label: 'HTML documentation', language: 'html' },
  options: [
    {
      key: 'output',
      label: 'Output',
      type: 'segmented',
      choices: [
        { value: 'html', label: 'HTML documentation' },
        { value: 'examples', label: 'Example messages (JSON)' },
        { value: 'json', label: 'Bundled JSON' },
      ],
      default: 'html',
    },
  ],
  async run(input, o) {
    const { parse } = await import('yaml');
    let doc: unknown;
    try {
      doc = parse(input);
    } catch (error) {
      throw new ToolError(`The document is not valid YAML or JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!isObject(doc)) throw new ToolError('An AsyncAPI document is a YAML or JSON object.');
    const spec = readAsyncApi(doc);
    const info = isObject(doc.info) ? doc.info : {};
    const fields: Field[] = [
      { label: 'AsyncAPI version', value: spec.version || '—' },
      { label: 'Channels', value: String(spec.channels.length) },
      { label: 'Operations', value: String(spec.operations.length) },
      { label: 'Messages', value: String(spec.operations.reduce((sum, op) => sum + op.messages.length, 0)) },
    ];
    if (o.output === 'json') return { output: JSON.stringify(resolver(doc)(doc), null, 2), language: 'json', fields, warnings: spec.problems };
    if (o.output === 'examples') {
      const examples = Object.fromEntries(
        spec.operations.flatMap((op) => op.messages.map((message, index) => [`${op.id}${op.messages.length > 1 ? `#${index + 1}` : ''} → ${op.address}`, exampleFor(message.payload)])),
      );
      return { output: JSON.stringify(examples, null, 2), language: 'json', fields, warnings: spec.problems };
    }
    const servers = isObject(doc.servers) ? Object.entries(doc.servers).filter(([, s]) => isObject(s)) : [];
    const body = `<h1>${h(info.title)} <small>${h(info.version)}</small></h1>${info.description ? `<p>${h(info.description)}</p>` : ''}${servers.length ? `<h2>Servers</h2><table><tr><th>Name</th><th>Host</th><th>Protocol</th><th>Description</th></tr>${servers.map(([name, s]) => `<tr><td>${h(name)}</td><td><code>${h((s as Doc).host ?? (s as Doc).url)}</code></td><td>${h((s as Doc).protocol)}</td><td>${h((s as Doc).description)}</td></tr>`).join('')}</table>` : ''}<h2>Operations</h2>${spec.operations
      .map(
        (op) =>
          `<section><h3>${op.action === 'send' ? 'SEND' : 'RECEIVE'} <code>${h(op.address)}</code></h3><p><em>${h(op.id)}</em>${op.summary ? ` — ${h(op.summary)}` : ''}</p>${op.messages
            .map(
              (message) =>
                `<h4>Message ${h(message.name ?? message.title ?? '')} ${message.contentType ? `<small>${h(message.contentType)}</small>` : ''}</h4>${message.summary || message.description ? `<p>${h(message.summary ?? message.description)}</p>` : ''}<table><tr><th>Field</th><th>Type</th><th>Notes</th></tr>${schemaRows(message.payload)}</table><pre>${h(JSON.stringify(exampleFor(message.payload), null, 2))}</pre>`,
            )
            .join('')}</section>`,
      )
      .join('')}`;
    const html = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${h(info.title)}</title><style>body{font-family:system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1b2430}table{border-collapse:collapse;width:100%;margin:.5rem 0}td,th{border:1px solid #d6dde4;padding:.3rem .5rem;text-align:left;vertical-align:top}pre{background:#f3f6f9;padding:.6rem;overflow:auto}section{border-top:1px solid #d6dde4;margin-top:1rem}small{color:#5f6b75;font-weight:normal}</style></head><body>${body}</body></html>\n`;
    return { output: html, language: 'html', fields, warnings: spec.problems, preview: { kind: 'html', html: body } };
  },
});
