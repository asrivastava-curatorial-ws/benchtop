import { ToolError } from '../../lib/errors';
import { allEnums, allMessages, checkProto, decodeMessage, encodeMessage, formatProto, parseProto, toJsonSchema, toTypeScript } from '../../lib/proto';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `syntax = "proto3";

package museum.v1;

// A visitor's ticket for one show.
message Ticket {
  string id = 1;
  Visitor visitor = 2;
  repeated string shows = 3;
  Kind kind = 4;
  map<string, int32> seats = 5;
  oneof payment {
    string upi_ref = 6;
    string card_last4 = 7;
  }

  enum Kind {
    KIND_UNSPECIFIED = 0;
    ADULT = 1;
    STUDENT = 2;
  }
}

message Visitor {
  string name = 1;
  uint32 age = 2;
}

service Booking {
  rpc Book(Ticket) returns (Ticket);
  rpc Watch(Visitor) returns (stream Ticket);
}
`;

function bytesFrom(text: string, encoding: string): Uint8Array {
  const clean = text.trim();
  if (encoding === 'hex') {
    const hex = clean.replace(/0x/gi, '').replace(/[\s,:]/g, '');
    if (!/^([0-9a-fA-F]{2})*$/.test(hex)) throw new ToolError('The hex data has an odd number of digits or non-hex characters.');
    return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
  }
  try {
    return Uint8Array.from(atob(clean.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '')), (c) => c.charCodeAt(0));
  } catch {
    throw new ToolError('The data is not valid Base64.');
  }
}

export default defineTextTool({
  input: { label: '.proto file', sample: SAMPLE, accept: '.proto' },
  input2: { label: 'Message data (for decode or encode)', placeholder: 'Hex or Base64 bytes to decode, or JSON to encode' },
  output: { label: 'Result' },
  options: [
    {
      key: 'action',
      label: 'Do',
      type: 'select',
      choices: [
        { value: 'check', label: 'Check and format' },
        { value: 'ts', label: 'TypeScript types' },
        { value: 'schema', label: 'JSON Schema' },
        { value: 'decode', label: 'Decode bytes with this schema' },
        { value: 'encode', label: 'Encode JSON with this schema' },
      ],
      default: 'check',
    },
    { key: 'message', label: 'Message type', type: 'text', default: '', placeholder: 'First message in the file', mono: true, showIf: (v) => v.action === 'decode' || v.action === 'encode' },
    {
      key: 'encoding',
      label: 'Bytes as',
      type: 'segmented',
      choices: [
        { value: 'hex', label: 'Hex' },
        { value: 'base64', label: 'Base64' },
      ],
      default: 'hex',
      showIf: (v) => v.action === 'decode' || v.action === 'encode',
    },
  ],
  run(input, o, ctx) {
    const file = parseProto(input);
    const messages = allMessages(file);
    const problems = checkProto(file);
    const fields: Field[] = [
      { label: 'Syntax', value: file.syntax },
      { label: 'Package', value: file.package || '—' },
      { label: 'Messages', value: String(messages.length) },
      { label: 'Enums', value: String(allEnums(file).length) },
      { label: 'Services', value: String(file.services.length) },
      { label: 'Problems', value: String(problems.length) },
    ];
    if (o.action === 'ts') return { output: toTypeScript(file), language: 'typescript', fields, warnings: problems };
    if (o.action === 'schema') return { output: JSON.stringify(toJsonSchema(file), null, 2), language: 'json', fields, warnings: problems };
    if (o.action === 'decode' || o.action === 'encode') {
      const wanted = o.message.trim();
      const message = wanted ? messages.find((m) => m.full === wanted || m.name === wanted || m.full.endsWith(`.${wanted}`)) : messages[0];
      if (!message) throw new ToolError(wanted ? `There is no message called ${wanted}.` : 'The file defines no messages.');
      if (!ctx.input2.trim()) return { output: '', fields, info: o.action === 'decode' ? 'Paste the message bytes (hex or Base64) in the second pane.' : 'Paste a JSON object in the second pane.' };
      if (o.action === 'decode') {
        const bytes = bytesFrom(ctx.input2, o.encoding);
        return {
          output: JSON.stringify(decodeMessage(file, message, bytes), null, 2),
          language: 'json',
          fields: [...fields, { label: 'Decoded as', value: message.full }, { label: 'Bytes', value: String(bytes.length) }],
        };
      }
      let value: unknown;
      try {
        value = JSON.parse(ctx.input2);
      } catch (error) {
        throw new ToolError(`The JSON is not valid: ${error instanceof Error ? error.message : String(error)}`);
      }
      const bytes = encodeMessage(file, message, value as Record<string, unknown>);
      const text = o.encoding === 'hex' ? Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ') : btoa(String.fromCharCode(...bytes));
      return { output: text, fields: [...fields, { label: 'Encoded as', value: message.full }, { label: 'Bytes', value: String(bytes.length) }] };
    }
    return { output: formatProto(file), fields, warnings: problems };
  },
});
