/** XQuery 3.1, with updates, through fontoxpath. */
import { evaluateUpdatingExpressionSync, evaluateXPath, executePendingUpdateList, registerXQueryModule } from 'fontoxpath';
import { Document } from 'slimdom';
import { ToolError } from '../errors';
import { readXml, type XNode } from './dom';
import { prefixesOf } from './query';
import { serializeXml } from './serialize';
import type { TextFile } from './xsd';

const UPDATES = /\b(insert\s+(node|nodes)|delete\s+(node|nodes)|replace\s+(value\s+of\s+)?node|rename\s+node)\b/;

const write = (v: unknown): string => {
  if (typeof v === 'object' && v !== null && 'nodeType' in v) {
    const n = v as XNode;
    if (n.nodeType === 2) return `${n.nodeName}="${(n as unknown as { value: string }).value}"`;
    return serializeXml(n, { indent: true }).trimEnd();
  }
  return typeof v === 'string' ? v : v instanceof Date ? v.toISOString() : JSON.stringify(v);
};

export function runXQuery(query: string, file: TextFile | null, files: readonly TextFile[]): { items: string[]; changed: string | null; milliseconds: number } {
  const started = performance.now();
  const read = file ? readXml(file.text) : null;
  const names = read ? prefixesOf(read) : new Map<string, string>();
  const factory = new Document();
  const options = {
    language: evaluateXPath.XQUERY_3_1_LANGUAGE,
    namespaceResolver: (prefix: string) => (prefix === '' ? null : (names.get(prefix) ?? null)),
    nodesFactory: factory as never,
  };
  // Library modules of the project can be imported by their namespace.
  for (const f of files) {
    const m = /^\s*(?:xquery\s+version[^;]*;)?\s*module\s+namespace\s+([\w.-]+)\s*=\s*["']([^"']+)["']/.exec(f.text);
    if (!m || !new RegExp(`import\\s+module\\s+namespace\\s+[\\w.-]+\\s*=\\s*["']${m[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`).test(query)) continue;
    try {
      registerXQueryModule(f.text);
    } catch (error) {
      if (!/already/i.test((error as Error).message)) throw new ToolError(`${f.name}: ${(error as Error).message}`);
    }
  }
  try {
    if (UPDATES.test(query.replace(/\(:[\s\S]*?:\)|"[^"]*"|'[^']*'/g, ''))) {
      if (!read) throw new ToolError('Choose the document to change.');
      const { pendingUpdateList, xdmValue } = evaluateUpdatingExpressionSync(query, read.doc as never, undefined, {}, {
        returnType: evaluateXPath.ALL_RESULTS_TYPE,
        nodesFactory: factory as never,
        namespaceResolver: options.namespaceResolver,
      } as never);
      executePendingUpdateList(pendingUpdateList as never, undefined, factory as never);
      return { items: (Array.isArray(xdmValue) ? xdmValue : []).map(write), changed: serializeXml(read.doc, { omitDeclaration: false }), milliseconds: performance.now() - started };
    }
    const result = evaluateXPath(query, (read?.doc ?? null) as never, undefined, {}, evaluateXPath.ALL_RESULTS_TYPE, options as never) as unknown[];
    return { items: result.map(write), changed: null, milliseconds: performance.now() - started };
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError((error as Error).message.replace(/^Error: /, '').trim());
  }
}
