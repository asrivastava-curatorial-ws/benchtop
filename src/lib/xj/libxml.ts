/** Checking with libxml2 (WebAssembly): well-formed or not, XSD 1.0, DTD and RELAX NG, over several files. */
import type { TextFile } from './xsd';

export interface Problem {
  message: string;
  level: 'error' | 'warning';
  file: string;
  line: number;
  column: number;
  path?: string;
}

export type SchemaKind = 'none' | 'dtd' | 'xsd' | 'rng';
export interface CheckRequest {
  file: TextFile;
  kind: SchemaKind;
  /** The schema's own file, and the others it may include. */
  schema?: string;
  files: TextFile[];
}
export interface CheckResult {
  problems: Problem[];
  /** The schema itself is wrong: the document was not checked against it. */
  schemaBroken: boolean;
  milliseconds: number;
}

type Lib = typeof import('libxml2-wasm');
let lib: Promise<Lib> | null = null;
const load = () => {
  lib ??= import('libxml2-wasm');
  return lib;
};

interface Detail {
  message: string;
  file?: string;
  level: number;
  line: number;
  col: number;
  xpath?: string;
}

/** libxml2's words without its own prefixes: "Element 'a': This element is not expected." */
function tidy(message: string): string {
  return message
    .trim()
    .replace(/\{([^}]*)\}/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^Element '([^']+)': /, '<$1>: ')
    .replace(/^<([^>]+)>, attribute '([^']+)': /, '<$1> $2: ')
    .replace(/Element '([^']+)', attribute '([^']+)': /, '<$1> $2: ')
    .replace(/\[facet '([^']+)'\] /, '');
}

function problems(error: unknown, file: string): Problem[] {
  const details = (error as { details?: Detail[] }).details;
  if (!Array.isArray(details) || details.length === 0) return [{ message: error instanceof Error ? error.message : String(error), level: 'error', file, line: 0, column: 0 }];
  const out: Problem[] = [];
  for (const d of details) {
    const p: Problem = { message: tidy(d.message), level: d.level === 1 ? 'warning' : 'error', file: d.file || file, line: d.line, column: d.col, path: d.xpath };
    if (!out.some((o) => o.message === p.message && o.line === p.line && o.file === p.file)) out.push(p);
  }
  return out;
}

let registered: string[] = [];

export async function check(request: CheckRequest): Promise<CheckResult> {
  const started = performance.now();
  const { XmlDocument, XmlDtd, DtdValidator, XsdValidator, RelaxNGValidator, ParseOption, XmlBufferInputProvider, xmlRegisterInputProvider, xmlCleanupInputProvider } = await load();
  const done = (list: Problem[], schemaBroken = false): CheckResult => ({ problems: list, schemaBroken, milliseconds: performance.now() - started });
  const encoder = new TextEncoder();
  const all: Record<string, Uint8Array> = {};
  const base = (name: string) => name.split('/').pop() ?? name;
  for (const f of [...request.files, request.file]) {
    // The text is UTF-8 here whatever its declaration says.
    const bytes = encoder.encode(f.text.replace(/^(\ufeff?<\?xml[^>]*?)\s+encoding\s*=\s*("[^"]*"|'[^']*')/, '$1'));
    all[f.name] = bytes;
    if (!all[base(f.name)]) all[base(f.name)] = bytes;
  }
  if (registered.length) xmlCleanupInputProvider();
  xmlRegisterInputProvider(new XmlBufferInputProvider(all));
  registered = Object.keys(all);
  const options = ParseOption.XML_PARSE_NONET | ParseOption.XML_PARSE_HUGE;
  const { file } = request;
  let doc: InstanceType<Lib['XmlDocument']>;
  try {
    doc = XmlDocument.fromBuffer(all[file.name], { url: file.name, option: options | (request.kind === 'dtd' ? ParseOption.XML_PARSE_DTDLOAD | ParseOption.XML_PARSE_NOENT : 0) });
  } catch (error) {
    return done(problems(error, file.name));
  }
  try {
    if (request.kind === 'none') return done([]);
    if (request.kind === 'dtd') {
      const own = request.schema ? null : doc.dtd;
      if (!own && !request.schema) return done([{ message: 'The document has no DTD of its own; choose a .dtd file.', level: 'error', file: file.name, line: 1, column: 1 }]);
      let dtd: InstanceType<Lib['XmlDtd']>;
      try {
        dtd = own ?? XmlDtd.fromBuffer(all[request.schema as string]);
      } catch (error) {
        return done(problems(error, request.schema ?? file.name), true);
      }
      const v = new DtdValidator(dtd);
      try {
        v.validate(doc);
        return done([]);
      } catch (error) {
        return done(problems(error, file.name));
      } finally {
        if (!own) v.dispose();
      }
    }
    const name = request.schema as string;
    let schemaDoc: InstanceType<Lib['XmlDocument']>;
    try {
      schemaDoc = XmlDocument.fromBuffer(all[name], { url: name, option: options });
    } catch (error) {
      return done(problems(error, name), true);
    }
    let validator: InstanceType<Lib['XsdValidator']> | InstanceType<Lib['RelaxNGValidator']>;
    try {
      validator = request.kind === 'xsd' ? XsdValidator.fromDoc(schemaDoc) : RelaxNGValidator.fromDoc(schemaDoc);
    } catch (error) {
      schemaDoc.dispose();
      return done(problems(error, name), true);
    }
    try {
      validator.validate(doc);
      return done([]);
    } catch (error) {
      return done(problems(error, file.name));
    } finally {
      validator.dispose();
      schemaDoc.dispose();
    }
  } finally {
    doc.dispose();
  }
}

/** Whether a schema can be used at all, checked against nothing. */
export async function checkSchema(name: string, files: TextFile[], kind: 'xsd' | 'rng'): Promise<Problem[]> {
  const result = await check({ file: { name: 'nothing.xml', text: '<nothing-here/>' }, kind, schema: name, files });
  return result.schemaBroken ? result.problems : [];
}

/** The document in canonical form (C14N), as signatures and comparisons use. */
export async function canonical(text: string, comments: boolean): Promise<string> {
  const { XmlDocument, XmlStringOutputBufferHandler, XmlC14NMode } = await load();
  const doc = XmlDocument.fromString(text.replace(/^(\ufeff?<\?xml[^>]*?)\s+encoding\s*=\s*("[^"]*"|'[^']*')/, '$1'));
  try {
    const out = new XmlStringOutputBufferHandler();
    doc.canonicalize(out, { mode: XmlC14NMode.XML_C14N_1_0, withComments: comments });
    return out.result;
  } finally {
    doc.dispose();
  }
}
