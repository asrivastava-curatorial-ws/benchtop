/** Asking a file questions: XPath for XML; JSONPath, JSONata, jq and JSON Pointer for JSON. */

import { findNodeAtLocation } from 'jsonc-parser';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { lineColumn } from '../../lib/errors';
import { suggestXPath } from '../../lib/xj/complete';
import { pathTo, type XNode } from '../../lib/xj/dom';
import { itemSource, prefixesOf, runXPath } from '../../lib/xj/query';
import { isNode } from '../../lib/xj/xpath/types';
import { saveFile } from '../../platform';
import { attempt } from '../../ui/toast';
import { Segmented, usePersistentState } from './_shared';
import { Broken, copyOut, type StudioApi, useParsed } from './_xj-state';

type JsonWay = 'jsonpath' | 'jsonata' | 'jq' | 'pointer';
interface Hit {
  text: string;
  path?: string;
  start?: number;
}
interface Asked {
  hits: Hit[];
  error: string;
  /** Not a list: one value, such as a number. */
  single?: boolean;
}

const EXAMPLES: Record<'xml' | JsonWay, string[]> = {
  xml: ['//*', 'count(//*)', '//*[@id]', '//@*', 'distinct-values(//*/name())', 'string-join(//*[not(*)]/string(), " | ")'],
  jsonpath: ['$', '$..*', '$..name', '$..[?(@.id)]'],
  jsonata: ['$', '$keys($)', '**[id]', '$count(**.name)'],
  jq: ['.', 'keys', '.. | objects | select(has("id"))', '[paths(scalars)] | length'],
  pointer: ['', '/members/0/name'],
};

export function QueryView({ api }: { api: StudioApi }) {
  const p = useParsed(api.file);
  const json = !!p.json;
  const [kept, keep] = usePersistentState<{ way: JsonWay; version: '1.0' | '3.1'; defaultNs: boolean; past: Record<string, string[]>; last: Record<string, string> }>(
    'xml-studio-query',
    (s) => ({ way: 'jsonpath', version: '3.1', defaultNs: true, past: {}, last: {}, ...((s ?? {}) as object) }),
    (v) => v as unknown as Record<string, unknown>,
  );
  const key = json ? kept.way : 'xml';
  /** What was typed, for each language by itself. */
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const text = typed[key] ?? kept.last[key] ?? EXAMPLES[key][0];
  const setText = (t: string) => setTyped((all) => ({ ...all, [key]: t }));
  const [asked, setAsked] = useState<Asked>({ hits: [], error: '' });
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      ask(text)
        .then((a) => live && setAsked(a))
        .catch((error: Error) => live && setAsked({ hits: [], error: error.message }));
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [text, key, kept.version, kept.defaultNs, api.file.text]);
  const functions = useMemo(() => suggestXPath().map((f) => f.label), []);

  const ask = async (expression: string): Promise<Asked> => {
    if (expression.trim() === '' && key !== 'pointer') return { hits: [], error: '' };
    if (p.read) {
      const { read } = p;
      const items = runXPath(read, expression, { version: kept.version, defaultNs: kept.version === '3.1' && kept.defaultNs });
      return {
        hits: items.map((i) => (isNode(i) ? { text: itemSource(i, read), path: pathTo(i as XNode), start: read.at.get(i as XNode)?.start } : { text: itemSource(i, read) })),
        error: '',
        single: items.length === 1 && !isNode(items[0]),
      };
    }
    if (!p.json) return { hits: [], error: '' };
    const { value, tree } = p.json;
    const show = (v: unknown) => JSON.stringify(v, null, 2) ?? 'nothing';
    if (kept.way === 'pointer') {
      const parts = expression
        .split('/')
        .slice(1)
        .map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~'));
      if (expression !== '' && !expression.startsWith('/')) throw new Error('A JSON Pointer starts with "/".');
      let at: unknown = value;
      const path: (string | number)[] = [];
      for (const x of parts) {
        const k = Array.isArray(at) ? Number(x) : x;
        if (typeof at !== 'object' || at === null || !(k in (at as object))) throw new Error(`There is no "${x}" at /${path.join('/')}.`);
        at = (at as Record<string, unknown>)[k as string];
        path.push(k);
      }
      return { hits: [{ text: show(at), path: expression || 'the whole file', start: findNodeAtLocation(tree, path)?.offset }], error: '' };
    }
    if (kept.way === 'jsonpath') {
      const { JSONPath } = await import('jsonpath-plus');
      const found = JSONPath({ path: expression, json: value as object, resultType: 'all', eval: 'safe', wrap: true }) as { path: string; value: unknown }[];
      return {
        hits: found.map((f) => {
          let at: unknown = value;
          const path = (JSONPath.toPathArray(f.path) as string[]).slice(1).map((x) => {
            const k = Array.isArray(at) ? Number(x) : x;
            at = typeof at === 'object' && at !== null ? (at as Record<string, unknown>)[x] : undefined;
            return k;
          });
          return { text: show(f.value), path: f.path, start: findNodeAtLocation(tree, path)?.offset };
        }),
        error: '',
      };
    }
    if (kept.way === 'jsonata') {
      const { default: jsonata } = await import('jsonata');
      const result: unknown = await jsonata(expression).evaluate(value);
      if (result === undefined) return { hits: [], error: '' };
      return Array.isArray(result) ? { hits: [...result].map((r) => ({ text: show(r) })), error: '' } : { hits: [{ text: show(result) }], error: '', single: true };
    }
    const { raw } = await import('jq-wasm');
    const r = await raw(api.file.text, expression, ['--indent', '2']);
    if (r.exitCode !== 0) throw new Error(r.stderr.trim().replace(/^jq: /, '') || 'jq could not run this.');
    return { hits: r.stdout.trimEnd() ? [{ text: r.stdout.trimEnd() }] : [], error: '', single: true };
  };

  if (!p.read && !p.json) return <Broken api={api} />;
  const remember = (t: string) => keep((k) => ({ ...k, last: { ...k.last, [key]: t } }));
  const store = () => keep((k) => ({ ...k, past: { ...k.past, [key]: [text, ...(k.past[key] ?? []).filter((x) => x !== text)].slice(0, 12) } }));
  const everything = asked.hits.map((h) => h.text).join('\n');
  const prefixes = p.read ? [...prefixesOf(p.read)].filter(([x]) => x !== 'xml') : [];
  return (
    <div class="xj-query">
      <div class="xj-bar">
        {json ? (
          <Segmented
            label="Language"
            value={kept.way}
            choices={[
              { value: 'jsonpath', label: 'JSONPath' },
              { value: 'jsonata', label: 'JSONata' },
              { value: 'jq', label: 'jq' },
              { value: 'pointer', label: 'Pointer' },
            ]}
            onChange={(way) => keep((k) => ({ ...k, way }))}
          />
        ) : (
          <>
            <Segmented
              label="Version"
              value={kept.version}
              choices={[
                { value: '1.0', label: 'XPath 1.0' },
                { value: '3.1', label: 'XPath 3.1' },
              ]}
              onChange={(version) => keep((k) => ({ ...k, version }))}
            />
            {kept.version === '3.1' && prefixes.some(([x]) => x === '') && (
              <label class="xj-check">
                <input type="checkbox" checked={kept.defaultNs} onChange={(e) => keep((k) => ({ ...k, defaultNs: e.currentTarget.checked }))} /> Plain names mean this document's
              </label>
            )}
          </>
        )}
        <span class="xj-gap" />
        <select
          class="input"
          aria-label="Earlier questions and examples"
          value=""
          onChange={(e) => {
            setText(e.currentTarget.value);
            remember(e.currentTarget.value);
          }}
        >
          <option value="" disabled>
            Earlier and examples
          </option>
          {(kept.past[key] ?? []).length > 0 && (
            <optgroup label="Earlier">
              {(kept.past[key] ?? []).map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Examples">
            {EXAMPLES[key].filter(Boolean).map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </optgroup>
        </select>
      </div>
      <textarea
        class="input input-mono xj-ask"
        rows={Math.min(6, Math.max(2, text.split('\n').length))}
        aria-label="Question"
        spellcheck={false}
        value={text}
        onInput={(e) => {
          setText(e.currentTarget.value);
          remember(e.currentTarget.value);
        }}
        onBlur={store}
      />
      {!json && (
        <details class="xj-help">
          <summary>Prefixes and functions</summary>
          <p>
            {prefixes.length
              ? prefixes.map(([x, uri]) => (
                  <span key={x} class="xj-prefix">
                    <code>{x || '(none)'}</code> {uri}
                  </span>
                ))
              : 'This document has no namespaces.'}
          </p>
          <p class="xj-functions">{functions.join(' ')}</p>
        </details>
      )}
      <div class="xj-bar">
        <strong data-testid="xj-count">{asked.error ? 'That did not work' : asked.single ? 'One value' : `${asked.hits.length} ${asked.hits.length === 1 ? 'result' : 'results'}`}</strong>
        <span class="xj-gap" />
        <button
          type="button"
          class="button button-small"
          disabled={!everything}
          onClick={() => api.add(`${api.file.name.replace(/\.[^.]*$/, '')}-query.${json ? 'json' : 'txt'}`, everything, { open: true, replace: true })}
        >
          Keep
        </button>
        <button type="button" class="button button-small" disabled={!everything} onClick={() => copyOut(everything)}>
          Copy all
        </button>
        <button type="button" class="button button-small" disabled={!everything} onClick={() => attempt(async () => void (await saveFile('results.txt', everything, 'text/plain')))}>
          Save
        </button>
      </div>
      {asked.error && (
        <p class="tool-note is-error" role="alert">
          {asked.error}
        </p>
      )}
      <ol class="xj-hits">
        {asked.hits.slice(0, 500).map((h, i) => (
          <li key={i}>
            {h.path && (
              <button type="button" class="xj-link" disabled={h.start === undefined} onClick={() => api.goTo(api.file.name, h.start ?? 0)}>
                {h.path}
                {h.start !== undefined ? `, line ${lineColumn(api.file.text, h.start).line}` : ''}
              </button>
            )}
            <pre>{h.text.length > 1500 ? `${h.text.slice(0, 1500)}\n…` : h.text}</pre>
          </li>
        ))}
      </ol>
      {asked.hits.length > 500 && <p class="is-muted">These are the first 500; Copy all takes every one.</p>}
    </div>
  );
}
