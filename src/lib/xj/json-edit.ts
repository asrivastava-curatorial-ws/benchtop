/** Changes to JSON made in its text, so the rest keeps its layout. */
import { applyEdits, findNodeAtLocation, format, type JSONPath, type Node as JsonNode, modify, parseTree } from 'jsonc-parser';
import { splice } from './edit';

/** The indentation a file uses. */
export function jsonStyle(text: string): { tabSize: number; insertSpaces: boolean; eol: string } {
  const m = /\n([ \t]+)"/.exec(text);
  return { tabSize: m && !m[1].includes('\t') ? Math.min(8, m[1].length) : 2, insertSpaces: !m?.[1].includes('\t'), eol: '\n' };
}
const options = (text: string) => ({ formattingOptions: jsonStyle(text) });

export const setJson = (text: string, path: JSONPath, value: unknown): string => applyEdits(text, modify(text, path, value, options(text)));
export const insertJson = (text: string, path: JSONPath, value: unknown, at?: (names: string[]) => number): string =>
  applyEdits(text, modify(text, path, value, { ...options(text), isArrayInsertion: typeof path[path.length - 1] === 'number', getInsertionIndex: at }));
export const removeJson = (text: string, path: JSONPath): string => applyEdits(text, modify(text, path, undefined, options(text)));
export const formatJson = (text: string, indent = 2): string => applyEdits(text, format(text, undefined, { tabSize: indent || 1, insertSpaces: indent > 0, eol: '\n' }));

const nodeAt = (text: string, path: JSONPath): JsonNode | undefined => {
  const tree = parseTree(text);
  return tree && findNodeAtLocation(tree, path);
};

/** Changes a property's name where it stands. */
export function renameJson(text: string, path: JSONPath, name: string): string {
  const key = nodeAt(text, path)?.parent?.children?.[0];
  return key ? splice(text, [{ start: key.offset, end: key.offset + key.length, text: JSON.stringify(name) }]) : text;
}

/** Trades places with the one before (-1) or after (1): properties or items. */
export function moveJson(text: string, path: JSONPath, by: -1 | 1): string {
  const own = nodeAt(text, path);
  const mine = own?.parent?.type === 'property' ? own.parent : own;
  const list = mine?.parent?.children;
  const other = list?.[list.indexOf(mine as JsonNode) + by];
  if (!mine || !other) return text;
  const range = (n: JsonNode) => ({ start: n.offset, end: n.offset + n.length });
  return splice(text, [
    { ...range(mine), text: text.slice(other.offset, other.offset + other.length) },
    { ...range(other), text: text.slice(mine.offset, mine.offset + mine.length) },
  ]);
}

/** A second one like it, just after. */
export function duplicateJson(text: string, path: JSONPath): string {
  const own = nodeAt(text, path);
  if (!own) return text;
  const last = path[path.length - 1];
  const value = JSON.parse(text.slice(own.offset, own.offset + own.length)) as unknown;
  if (typeof last === 'number') return insertJson(text, [...path.slice(0, -1), last + 1], value);
  const names = (own.parent?.parent?.children ?? []).map((p) => String(p.children?.[0].value));
  let name = `${last} copy`;
  for (let i = 2; names.includes(name); i++) name = `${last} copy ${i}`;
  return insertJson(text, [...path.slice(0, -1), name], value, (all) => all.indexOf(String(last)) + 1);
}

/** Text typed into a cell, as the JSON value it stands for: the kind that was there is kept where it fits. */
export function valueFrom(typed: string, before: unknown): unknown {
  if (typeof before === 'number') {
    const n = Number(typed);
    return typed.trim() !== '' && Number.isFinite(n) ? n : typed;
  }
  if (typeof before === 'boolean' && /^(true|false)$/.test(typed.trim())) return typed.trim() === 'true';
  if (before === null && /^(null|true|false|-?\d+(\.\d+)?)$/.test(typed.trim())) return JSON.parse(typed) as unknown;
  if (before === null && typed === '') return null;
  return typed;
}

/* -------------------------------------------------------------- schemas, by keyword -- */

/** Whether a property has to be there: kept in the "required" list of the schema around it. */
export function setRequired(text: string, owner: JSONPath, name: string, on: boolean): string {
  const node = nodeAt(text, [...owner, 'required']);
  const list = (node?.children ?? []).map((c) => String(c.value));
  if (on === list.includes(name)) return text;
  const next = on ? [...list, name] : list.filter((n) => n !== name);
  return next.length ? setJson(text, [...owner, 'required'], next) : removeJson(text, [...owner, 'required']);
}
export function renameProperty(text: string, owner: JSONPath, from: string, to: string): string {
  const node = nodeAt(text, [...owner, 'required']);
  const at = (node?.children ?? []).findIndex((c) => c.value === from);
  const next = at >= 0 ? setJson(text, [...owner, 'required', at], to) : text;
  return renameJson(next, [...owner, 'properties', from], to);
}
export function removeProperty(text: string, owner: JSONPath, name: string): string {
  return removeJson(setRequired(text, owner, name, false), [...owner, 'properties', name]);
}
export function addProperty(text: string, owner: JSONPath, wanted: string, schema: unknown): { text: string; name: string } {
  const names = (nodeAt(text, [...owner, 'properties'])?.children ?? []).map((p) => String(p.children?.[0].value));
  let name = wanted;
  for (let i = 2; names.includes(name); i++) name = `${wanted}${i}`;
  return { text: setJson(text, [...owner, 'properties', name], schema), name };
}
