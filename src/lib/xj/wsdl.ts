/** Web services described in WSDL 1.1: their operations, the SOAP requests to send, and what comes back. */
import { ToolError } from '../errors';
import { escapeAttr, escapeText, isElement, kidElements, type ReadXml, readXml, scopeOf, stringValue, type XElement } from './dom';
import { SAMPLE_OPTIONS, type SampleOptions, sampleXml } from './samples';
import { serializeXml } from './serialize';
import { findFile, Schema, type TextFile, XSD_NS } from './xsd';

const WSDL = 'http://schemas.xmlsoap.org/wsdl/';
const SOAP11 = 'http://schemas.xmlsoap.org/wsdl/soap/';
const SOAP12 = 'http://schemas.xmlsoap.org/wsdl/soap12/';
export const ENVELOPE = { '1.1': 'http://schemas.xmlsoap.org/soap/envelope/', '1.2': 'http://www.w3.org/2003/05/soap-envelope' } as const;

export interface Part {
  name: string;
  /** The element of a schema, or the type for rpc services. */
  element?: { ns: string; name: string };
  type?: { ns: string; name: string };
}
export interface Operation {
  service: string;
  port: string;
  address: string;
  name: string;
  doc: string;
  version: '1.1' | '1.2';
  style: 'document' | 'rpc';
  action: string;
  /** For rpc: the namespace of the element around the parts. */
  ns: string;
  input: Part[];
  output: Part[];
  headers: Part[];
  faults: { name: string; parts: Part[] }[];
}
export interface Service {
  name: string;
  doc: string;
  target: string;
  operations: Operation[];
  /** The schemas inside, as files of their own, with one that brings them together. */
  files: TextFile[];
  schema: Schema | null;
  problems: string[];
}

const w = (el: XElement, name: string) => kidElements(el).filter((c) => c.namespaceURI === WSDL && c.localName === name);
const attr = (el: XElement | undefined, name: string) => el?.getAttribute(name) ?? '';

export const isWsdl = (root: XElement | null): boolean => !!root && root.localName === 'definitions' && root.namespaceURI === WSDL;

export function readWsdl(files: readonly TextFile[], main: string): Service {
  const first = files.find((f) => f.name === main);
  if (!first) throw new ToolError(`"${main}" is not among the files here.`);
  const problems: string[] = [];
  const reads: { read: ReadXml; root: XElement; target: string; file: string }[] = [];
  const load = (f: TextFile) => {
    if (reads.some((r) => r.file === f.name)) return;
    const read = readXml(f.text);
    const root = read.doc.documentElement as XElement;
    if (root.localName === 'description' && /ns\/wsdl$/.test(root.namespaceURI ?? ''))
      throw new ToolError('This is WSDL 2.0; services are nearly always described in WSDL 1.1, which is what is read here.');
    if (!isWsdl(root)) throw new ToolError(`${f.name} is not a WSDL file: its root is <${root.nodeName}>.`);
    reads.push({ read, root, target: attr(root, 'targetNamespace'), file: f.name });
    for (const i of w(root, 'import')) {
      const found = findFile(files, attr(i, 'location'));
      if (found && /definitions/.test(found.text.slice(0, 5000))) load(found);
      else if (!found) problems.push(`"${attr(i, 'location')}" is not among the files here.`);
    }
  };
  load(first);

  const resolve = (name: string, at: XElement): { ns: string; name: string } => {
    const [p, local] = name.includes(':') ? name.split(':') : ['', name];
    return { ns: scopeOf(at).get(p) ?? '', name: local };
  };
  const find = (kind: string, q: { ns: string; name: string }): XElement | undefined => {
    for (const r of reads) if (r.target === q.ns || reads.length === 1) for (const el of w(r.root, kind)) if (attr(el, 'name') === q.name) return el;
    for (const r of reads) for (const el of w(r.root, kind)) if (attr(el, 'name') === q.name) return el;
    return undefined;
  };

  /* The schemas inside take the prefixes declared around them along. */
  const inner: TextFile[] = [];
  for (const r of reads)
    for (const t of w(r.root, 'types'))
      for (const s of kidElements(t).filter((e) => e.namespaceURI === XSD_NS && e.localName === 'schema')) {
        const place = r.read.at.get(s);
        if (!place) continue;
        const text = r.read.source.slice(place.start, place.end);
        const own = new Set([...s.attributes].filter((a) => a.prefix === 'xmlns' || a.name === 'xmlns').map((a) => a.name));
        const more = [...scopeOf(s)]
          .filter(([p]) => p !== 'xml' && !own.has(p ? `xmlns:${p}` : 'xmlns'))
          .map(([p, uri]) => ` xmlns${p ? `:${p}` : ''}="${escapeAttr(uri)}"`)
          .join('');
        inner.push({ name: `${r.file}.types${inner.length + 1}.xsd`, text: `<?xml version="1.0" encoding="UTF-8"?>\n${text.replace(/^<([\w.-]+:)?schema/, (m) => m + more)}\n` });
      }
  let schema: Schema | null = null;
  const all = [...inner, ...files];
  if (inner.length) {
    const wrapper = `<xs:schema xmlns:xs="${XSD_NS}">${inner.map((f) => `<xs:import namespace="${escapeAttr(/targetNamespace\s*=\s*["']([^"']*)/.exec(f.text)?.[1] ?? '')}" schemaLocation="${escapeAttr(f.name)}"/>`).join('')}</xs:schema>`;
    try {
      schema = new Schema([{ name: 'all-types.xsd', text: wrapper }, ...all], 'all-types.xsd');
      problems.push(...schema.problems.map((p) => p.message));
    } catch (error) {
      problems.push((error as Error).message);
    }
  }

  const parts = (message: string, at: XElement, only?: string): Part[] => {
    const el = find('message', resolve(message, at));
    if (!el) {
      if (message) problems.push(`There is no message "${message}".`);
      return [];
    }
    const wanted = only ? new Set(only.split(/\s+/)) : null;
    return w(el, 'part')
      .filter((p) => !wanted || wanted.has(attr(p, 'name')))
      .map((p) => ({ name: attr(p, 'name'), element: attr(p, 'element') ? resolve(attr(p, 'element'), p) : undefined, type: attr(p, 'type') ? resolve(attr(p, 'type'), p) : undefined }));
  };
  const docOf = (el: XElement | undefined) => (el ? w(el, 'documentation').map(stringValue).join('\n').trim() : '');

  const operations: Operation[] = [];
  let name = '';
  let doc = docOf(reads[0].root);
  for (const r of reads)
    for (const service of w(r.root, 'service')) {
      name ||= attr(service, 'name');
      doc ||= docOf(service);
      for (const port of w(service, 'port')) {
        const address = kidElements(port).find((c) => c.localName === 'address');
        const binding = find('binding', resolve(attr(port, 'binding'), port));
        if (!binding) {
          problems.push(`There is no binding "${attr(port, 'binding')}".`);
          continue;
        }
        const soap = kidElements(binding).find((c) => c.localName === 'binding' && (c.namespaceURI === SOAP11 || c.namespaceURI === SOAP12));
        if (!soap) continue;
        const version = soap.namespaceURI === SOAP12 ? '1.2' : '1.1';
        const type = find('portType', resolve(attr(binding, 'type'), binding));
        for (const op of w(binding, 'operation')) {
          const how = kidElements(op).find((c) => c.localName === 'operation' && c.namespaceURI === soap.namespaceURI);
          const abstract = type && w(type, 'operation').find((o) => attr(o, 'name') === attr(op, 'name'));
          const io = (dir: 'input' | 'output') => {
            const b = w(op, dir)[0];
            const body = b && kidElements(b).find((c) => c.localName === 'body' && c.namespaceURI === soap.namespaceURI);
            const message = abstract && w(abstract, dir)[0];
            return {
              parts: message ? parts(attr(message, 'message'), message, attr(body, 'parts') || undefined) : [],
              ns: attr(body, 'namespace'),
              headers: b
                ? kidElements(b)
                    .filter((c) => c.localName === 'header' && c.namespaceURI === soap.namespaceURI)
                    .flatMap((h) => parts(attr(h, 'message'), h, attr(h, 'part') || undefined))
                : [],
            };
          };
          const input = io('input');
          operations.push({
            service: attr(service, 'name'),
            port: attr(port, 'name'),
            address: attr(address, 'location'),
            name: attr(op, 'name'),
            doc: docOf(abstract) || docOf(op),
            version,
            style: (attr(how, 'style') || attr(soap, 'style') || 'document') === 'rpc' ? 'rpc' : 'document',
            action: attr(how, 'soapAction'),
            ns: input.ns || r.target,
            input: input.parts,
            output: io('output').parts,
            headers: input.headers,
            faults: abstract ? w(abstract, 'fault').map((f) => ({ name: attr(f, 'name'), parts: parts(attr(f, 'message'), f) })) : [],
          });
        }
      }
    }
  if (!operations.length) problems.push('No SOAP operations were found.');
  return { name: name || attr(reads[0].root, 'name') || main, doc, target: reads[0].target, operations, files: all, schema, problems: [...new Set(problems)] };
}

const strip = (xml: string) => xml.replace(/^<\?xml[^>]*\?>\s*/, '').trimEnd();
const shift = (xml: string, pad: string) =>
  xml
    .split('\n')
    .map((l) => (l ? pad + l : l))
    .join('\n');

/** The XML of one part, filled with sample values. */
function sampleOf(service: Service, part: Part, options: SampleOptions): string {
  const { schema } = service;
  if (part.element) {
    const decl = schema?.globalElement(part.element.ns, part.element.name);
    return decl && schema ? strip(sampleXml(schema, decl, options)) : `<${part.element.name} xmlns="${escapeAttr(part.element.ns)}"/>`;
  }
  const type = part.type && schema?.globalType(part.type.ns, part.type.name);
  if (type && schema) {
    const decl = { kind: 'element' as const, name: part.name, ns: '', typeName: '', type: () => type, nillable: false, abstract: false, doc: '', el: schema.main.root, global: false };
    return strip(sampleXml(schema, decl, options));
  }
  const kind = part.type?.name ?? 'string';
  const value = /int|long|short|byte|decimal|double|float/i.test(kind) ? '1' : kind === 'boolean' ? 'true' : /date/i.test(kind) ? (kind === 'date' ? '2026-01-01' : '2026-01-01T00:00:00') : 'text';
  return `<${part.name}>${value}</${part.name}>`;
}

export interface Security {
  user: string;
  password: string;
}

/** The whole request for an operation, ready to change and send. */
export function requestFor(service: Service, op: Operation, options: SampleOptions = { ...SAMPLE_OPTIONS, repeat: 1 }): string {
  const headers = op.headers.map((h) => shift(sampleOf(service, h, options), '    '));
  const inner = op.input.map((p) => sampleOf(service, p, options));
  const body =
    op.style === 'rpc'
      ? [`    <m:${op.name} xmlns:m="${escapeAttr(op.ns)}">`, ...inner.map((x) => shift(x, '      ')), `    </m:${op.name}>`].join('\n')
      : inner.map((x) => shift(x, '    ')).join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<soap:Envelope xmlns:soap="${ENVELOPE[op.version]}">`,
    ...(headers.length ? ['  <soap:Header>', ...headers, '  </soap:Header>'] : []),
    '  <soap:Body>',
    ...(body ? [body] : []),
    '  </soap:Body>',
    '</soap:Envelope>',
    '',
  ].join('\n');
}

/** The headers that go with it. */
export function httpHeaders(op: Pick<Operation, 'version' | 'action'>): [string, string][] {
  if (op.version === '1.2') return [['Content-Type', `application/soap+xml; charset=utf-8${op.action ? `; action="${op.action}"` : ''}`]];
  return [
    ['Content-Type', 'text/xml; charset=utf-8'],
    ['SOAPAction', `"${op.action}"`],
  ];
}

/** Adds a WS-Security user name and password to a request. */
export function withSecurity(envelope: string, s: Security): string {
  const read = readXml(envelope);
  const root = read.doc.documentElement as XElement;
  const wsse = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd';
  const block = `<wsse:Security xmlns:wsse="${wsse}"><wsse:UsernameToken><wsse:Username>${escapeText(s.user)}</wsse:Username><wsse:Password Type="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0#PasswordText">${escapeText(s.password)}</wsse:Password></wsse:UsernameToken></wsse:Security>`;
  const header = kidElements(root).find((c) => c.localName === 'Header');
  const p = header ? read.at.get(header) : read.at.get(kidElements(root)[0]);
  if (!p) throw new ToolError('The request has no soap:Body.');
  if (header && p.openEnd !== p.end) return envelope.slice(0, p.openEnd) + block + envelope.slice(p.openEnd);
  const name = root.prefix ? `${root.prefix}:Header` : 'Header';
  return header ? envelope.slice(0, p.start) + `<${name}>${block}</${name}>` + envelope.slice(p.end) : `${envelope.slice(0, p.start)}<${name}>${block}</${name}>\n  ${envelope.slice(p.start)}`;
}

export interface Reply {
  /** Set out for reading. */
  text: string;
  fault: { code: string; text: string; detail: string } | null;
  /** The first element of the body, on its own. */
  body: string;
}

export function readReply(text: string): Reply {
  const read = readXml(text);
  const root = read.doc.documentElement as XElement;
  const pretty = serializeXml(read.doc, { indent: true, omitDeclaration: false });
  const isSoap = root.localName === 'Envelope' && Object.values(ENVELOPE).includes(root.namespaceURI as never);
  const body = isSoap ? kidElements(root).find((c) => c.localName === 'Body') : undefined;
  const first = body && kidElements(body)[0];
  if (!first) return { text: pretty, fault: null, body: '' };
  const inner = serializeXml(first, { indent: true });
  if (first.localName !== 'Fault' || first.namespaceURI !== root.namespaceURI) return { text: pretty, fault: null, body: inner };
  const get = (el: XElement | undefined, name: string) => (el ? kidElements(el).find((c) => c.localName === name) : undefined);
  const v12 = root.namespaceURI === ENVELOPE['1.2'];
  const said = (el: XElement | undefined) => (el ? stringValue(el).trim() : '');
  const detail = get(first, v12 ? 'Detail' : 'detail');
  return {
    text: pretty,
    fault: {
      code: said(v12 ? get(get(first, 'Code'), 'Value') : get(first, 'faultcode')),
      text: said(v12 ? get(get(first, 'Reason'), 'Text') : get(first, 'faultstring')),
      detail: detail
        ? detail.childNodes
            .filter(isElement)
            .map((e) => serializeXml(e, { indent: true }))
            .join('\n') || said(detail)
        : '',
    },
    body: inner,
  };
}

/** The same request as a curl command. */
export function curlFor(url: string, headers: readonly [string, string][], file = 'request.xml'): string {
  const q = (t: string) => `'${t.replace(/'/g, "'\\''")}'`;
  return [`curl ${q(url)}`, ...headers.map(([k, v]) => `  -H ${q(`${k}: ${v}`)}`), `  --data-binary @${file}`].join(' \\\n');
}
