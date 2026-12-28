/** What a file is, from its name and the start of its text. */
import { looksLikeSchema } from './jschema';

export type FileKind = 'xml' | 'xsd' | 'xslt' | 'schematron' | 'wsdl' | 'rng' | 'dtd' | 'xquery' | 'json' | 'json-schema' | 'map' | 'csv' | 'text';

export const KIND_NAMES: Record<FileKind, string> = {
  xml: 'XML',
  xsd: 'XML Schema',
  xslt: 'XSLT',
  schematron: 'Schematron',
  wsdl: 'Web service',
  rng: 'RELAX NG',
  dtd: 'DTD',
  xquery: 'XQuery',
  json: 'JSON',
  'json-schema': 'JSON Schema',
  map: 'Data map',
  csv: 'CSV',
  text: 'Text',
};

const ROOT = /^(?:\s|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE(?:[^[>]|\[[\s\S]*?\])*>)*<([^\s/>]+)([^>]*)/;

export function kindOf(name: string, text: string): FileKind {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  if (ext === 'dtd') return 'dtd';
  if (['xq', 'xquery', 'xqy', 'xql'].includes(ext)) return 'xquery';
  if (ext === 'csv' || ext === 'tsv') return 'csv';
  const head = text.slice(0, 20000).replace(/^\ufeff/, '');
  if (/^\s*</.test(head)) {
    const m = ROOT.exec(head);
    const root = m?.[1]?.replace(/^.*:/, '') ?? '';
    const prefix = m?.[1]?.includes(':') ? m[1].split(':')[0] : '';
    const uri = new RegExp(`\\sxmlns${prefix ? `:${prefix}` : ''}\\s*=\\s*["']([^"']*)`).exec(m?.[2] ?? '')?.[1] ?? '';
    if (root === 'schema' && uri === 'http://www.w3.org/2001/XMLSchema') return 'xsd';
    if (root === 'schema' && /schematron/.test(uri)) return 'schematron';
    if ((root === 'stylesheet' || root === 'transform') && uri === 'http://www.w3.org/1999/XSL/Transform') return 'xslt';
    if (root === 'definitions' && uri === 'http://schemas.xmlsoap.org/wsdl/') return 'wsdl';
    if (uri.startsWith('http://relaxng.org/ns/structure')) return 'rng';
    return 'xml';
  }
  const known: Record<string, FileKind> = { xsd: 'xsd', xsl: 'xslt', xslt: 'xslt', sch: 'schematron', wsdl: 'wsdl', rng: 'rng', xml: 'xml', svg: 'xml', xhtml: 'xml' };
  if (known[ext] && !/^\s*[{[]/.test(head)) return known[ext];
  if (/^\s*[{["\d-]|^\s*(true|false|null)\b/.test(head) || ext === 'json') {
    if (/^\s*\{\s*"format"\s*:\s*"benchtop-map"/.test(head) || /\.map\.json$/i.test(name)) return 'map';
    if (/\.schema\.json$/i.test(name)) return 'json-schema';
    if (ext === 'json' || ext === '' || /^\s*[{[]/.test(head)) {
      if (/"\$schema"|"\$defs"|"definitions"|"properties"/.test(head)) {
        try {
          if (looksLikeSchema(JSON.parse(text))) return 'json-schema';
        } catch {
          if (/"\$schema"\s*:\s*"[^"]*json-schema/.test(head)) return 'json-schema';
        }
      }
      return 'json';
    }
  }
  return ext === 'json' ? 'json' : 'text';
}

/** The root element of a text that may not be finished: its name, namespace and attributes. */
export function rootOfText(text: string): { name: string; ns: string; attributes: Map<string, string> } | null {
  const m = ROOT.exec(text.slice(0, 50_000).replace(/^\ufeff/, ''));
  if (!m) return null;
  const attributes = new Map([...m[2].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [a[1], a[2] ?? a[3] ?? '']));
  const [prefix, name] = m[1].includes(':') ? m[1].split(':') : ['', m[1]];
  return { name, ns: attributes.get(prefix ? `xmlns:${prefix}` : 'xmlns') ?? '', attributes };
}

export const isXmlKind = (k: FileKind): boolean => ['xml', 'xsd', 'xslt', 'schematron', 'wsdl', 'rng'].includes(k);
export const isJsonKind = (k: FileKind): boolean => k === 'json' || k === 'json-schema' || k === 'map';
