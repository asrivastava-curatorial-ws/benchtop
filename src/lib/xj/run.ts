/** Running a stylesheet over the files of a project, with what each template cost. */
import { ToolError } from '../errors';
import { isElement, type ReadXml, readXml, type XElement, type XNode } from './dom';
import { findFile, type TextFile } from './xsd';
import { type Results, Run, type RunOptions, Steps, type Stop, Stylesheet, XSL, XsltError } from './xslt/engine';

export interface TransformRequest {
  xml: TextFile | null;
  /** The name of the stylesheet among the files. */
  xslt: string;
  files: TextFile[];
  params?: Record<string, string>;
  initialTemplate?: string;
  initialMode?: string;
  limit?: number;
}
export interface ProfileRow {
  what: string;
  file: string;
  offset: number;
  /** Instructions run in it, times it was entered, and milliseconds spent in it alone. */
  steps: number;
  calls: number;
  ms: number;
}

/** Reads what a stylesheet asks for among the project's files. */
export function loaders(files: readonly TextFile[]): { load: NonNullable<RunOptions['load']>; loadSheet: (href: string) => { text: string; file: string } } {
  const find = (href: string): TextFile => {
    const f = findFile(files, href);
    if (!f) throw new ToolError(`"${href}" is not among the files here.`);
    return f;
  };
  return {
    loadSheet: (href) => {
      const f = find(href);
      return { text: f.text, file: f.name };
    },
    load: (href, as) => {
      const f = find(href);
      return as === 'xml' ? { doc: readXml(f.text).doc } : { text: f.text };
    },
  };
}

/** What a piece of a stylesheet is called: match="book", name="total". */
export function nameOfPart(el: XElement): string {
  let n: XNode | null = el;
  while (n && !(isElement(n) && n.namespaceURI === XSL && (n.localName === 'template' || n.localName === 'function'))) n = n.parentNode;
  if (!n || !isElement(n)) return 'the whole stylesheet';
  const name = n.getAttribute('name');
  const match = n.getAttribute('match');
  const mode = n.getAttribute('mode');
  return `${n.localName === 'function' ? `${name}()` : [match && `match="${match}"`, name && `name="${name}"`].filter(Boolean).join(' ')}${mode ? ` mode="${mode}"` : ''}`;
}

const ATTACHED = new Set('param with-param sort when otherwise catch matching-substring non-matching-substring fallback on-completion'.split(' '));
/** Places in a stylesheet where the debugger can stop: the instructions inside templates and functions. */
export function stopPlaces(read: ReadXml): number[] {
  const out: number[] = [];
  const walk = (el: XElement, inside: boolean) => {
    const own = el.namespaceURI === XSL;
    const place = read.at.get(el);
    if (inside && place && !(own && ATTACHED.has(el.localName))) out.push(place.start);
    for (const c of el.childNodes) if (isElement(c)) walk(c, inside || (own && (el.localName === 'template' || el.localName === 'function')));
  };
  const root = read.doc.documentElement;
  if (root) walk(root, root.namespaceURI !== XSL);
  return out;
}

export function prepare(request: TransformRequest): Run {
  const sheet = request.files.find((f) => f.name === request.xslt);
  if (!sheet) throw new ToolError('Choose a stylesheet.');
  const { load, loadSheet } = loaders(request.files);
  const style = new Stylesheet(sheet.text, sheet.name, loadSheet);
  let doc: XNode | null = null;
  if (request.xml) {
    try {
      doc = readXml(request.xml.text).doc;
    } catch (error) {
      throw new ToolError(`${request.xml.name}: ${(error as Error).message}`);
    }
  }
  return new Run(style, doc, { params: request.params, initialTemplate: request.initialTemplate || undefined, initialMode: request.initialMode || undefined, load });
}

export function transformFiles(request: TransformRequest): Results & { milliseconds: number; profile: ProfileRow[] } {
  const started = performance.now();
  const run = prepare(request);
  const limit = request.limit ?? 120_000;
  run.until = Date.now() + limit;
  const steps = new Steps(run.go());
  const rows = new Map<XNode, ProfileRow>();
  let last: ProfileRow | null = null;
  let at = performance.now();
  // Every run of a template has a frame of its own.
  const entered = new WeakSet<object>();
  for (let n = 0; ; n++) {
    const s: Stop | null = steps.next();
    const now = performance.now();
    if (last) last.ms += now - at;
    at = now;
    if (!s) break;
    if ((n & 1023) === 0 && now - started > limit)
      throw new XsltError(`It ran longer than ${Math.round(limit / 1000)} seconds; the templates may call each other without end.`, 'XTDE0000', request.xslt, s.offset);
    const frame = s.frames[s.frames.length - 1];
    const top = frame?.el ?? s.el;
    let row = rows.get(top);
    if (!row) {
      const place = run.sheet.placeOf(top);
      row = { what: nameOfPart(top), file: place.file, offset: place.offset ?? 0, steps: 0, calls: 0, ms: 0 };
      rows.set(top, row);
    }
    row.steps++;
    if (frame && !entered.has(frame)) {
      entered.add(frame);
      row.calls++;
    }
    last = row;
  }
  return { ...run.results(), milliseconds: performance.now() - started, profile: [...rows.values()].sort((a, b) => b.ms - a.ms) };
}
