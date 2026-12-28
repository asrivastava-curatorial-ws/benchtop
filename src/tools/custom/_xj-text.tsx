/** The text of a file: colours, folding, marks at mistakes, and what may come next as you type. */
import { autocompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { foldGutter, foldKeymap, StreamLanguage } from '@codemirror/language';
import { xQuery } from '@codemirror/legacy-modes/mode/xquery';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { Compartment, type Extension, RangeSet, StateEffect, StateField } from '@codemirror/state';
import { EditorView, GutterMarker, gutter, keymap } from '@codemirror/view';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { lineColumn } from '../../lib/errors';
import { contextAt, type Suggestion, suggestJson, suggestXml, suggestXPath } from '../../lib/xj/complete';
import type { FileKind } from '../../lib/xj/kinds';
import { isJsonKind, isXmlKind } from '../../lib/xj/kinds';
import { CodeEditor } from '../../ui/CodeEditor';
import type { Lang } from '../types';
import { modelsFor, type Project, type StudioApi, type StudioFile } from './_xj-state';

export const languageOf = (k: FileKind): Lang => (isXmlKind(k) || k === 'dtd' ? 'xml' : isJsonKind(k) ? 'json' : 'text');

/** A suggestion as the editor takes it; "|" in its text is where the cursor goes. */
function toCompletion(s: Suggestion): Completion {
  const type = { element: 'type', attribute: 'property', value: 'constant', function: 'function', close: 'keyword', property: 'property' }[s.kind];
  return {
    label: s.label,
    type,
    detail: s.detail,
    info: s.info || undefined,
    boost: s.boost,
    apply: (view, _, from, to) => {
      const text = s.insert ?? s.label;
      const mark = text.indexOf('|');
      const said = mark < 0 ? text : text.slice(0, mark) + text.slice(mark + 1);
      // A closing bracket or quote that is there already is not written twice.
      const after = view.state.sliceDoc(to, to + 1);
      const spare = (s.kind === 'close' && after === '>') || (said.endsWith('"') && after === '"' && s.kind === 'property' && !said.includes(':')) ? 1 : 0;
      view.dispatch({ changes: { from, to: to + spare, insert: said }, selection: { anchor: from + (mark < 0 ? said.length : mark) } });
    },
  };
}

const breakpointsChanged = StateEffect.define<readonly number[]>();
class Dot extends GutterMarker {
  override toDOM() {
    const el = document.createElement('span');
    el.className = 'xj-dot';
    return el;
  }
}
const dot = new Dot();
const dots = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, tr) {
    let next = set.map(tr.changes);
    for (const e of tr.effects) if (e.is(breakpointsChanged)) next = RangeSet.of(e.value.filter((l) => l <= tr.state.doc.lines).map((l) => dot.range(tr.state.doc.line(l).from)));
    return next;
  },
});

/** A gutter where a click sets a stop for the debugger. */
export function breakpointGutter(toggle: (line: number) => void): Extension {
  return [
    dots,
    gutter({
      class: 'xj-dots',
      markers: (v) => v.state.field(dots),
      initialSpacer: () => dot,
      domEventHandlers: {
        mousedown: (view, line) => {
          toggle(view.state.doc.lineAt(line.from).number);
          return true;
        },
      },
    }),
  ];
}
export const showBreakpoints = (view: EditorView, lines: readonly number[]) => view.dispatch({ effects: breakpointsChanged.of([...lines].sort((a, b) => a - b)) });

export const editorLook = EditorView.theme({
  '.cm-tooltip': { backgroundColor: 'var(--panel)', color: 'var(--text)', border: '1px solid var(--line-strong)', borderRadius: '6px', fontFamily: 'var(--font-ui)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', fontSize: '12.5px', maxHeight: '17em' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '3px 8px' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--accent-soft)', color: 'var(--text)' },
  '.cm-completionDetail': { color: 'var(--muted)', fontStyle: 'normal', marginLeft: '12px' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--accent)' },
  '.cm-completionInfo': { padding: '8px 10px', maxWidth: '320px', whiteSpace: 'pre-line', fontSize: '12.5px' },
  '.cm-gutters': { backgroundColor: 'var(--panel)' },
  '.cm-foldGutter .cm-gutterElement': { color: 'var(--muted)', cursor: 'pointer', padding: '0 2px' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--panel-2)', border: '1px solid var(--line-strong)', color: 'var(--muted)', padding: '0 6px' },
  '.cm-lintRange-error': { backgroundImage: 'none', borderBottom: '2px dotted var(--bad)' },
  '.cm-lintRange-warning': { backgroundImage: 'none', borderBottom: '2px dotted var(--warn)' },
  '.cm-lintRange-info': { backgroundImage: 'none', borderBottom: '2px dotted var(--accent)' },
  '.cm-diagnostic': { padding: '4px 10px', borderLeftWidth: '3px' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--bad)' },
  '.cm-diagnostic-warning': { borderLeftColor: 'var(--warn)' },
  '.cm-diagnostic-info': { borderLeftColor: 'var(--accent)' },
});

function completions(where: { current: { project: Project; file: StudioFile; kind: FileKind } }): Extension {
  const source = (c: CompletionContext): CompletionResult | null => {
    const { project, file, kind } = where.current;
    const text = c.state.doc.toString();
    if (kind === 'xquery') {
      const word = c.matchBefore(/[\w.:$-]+/);
      if (!word && !c.explicit) return null;
      return { from: word?.from ?? c.pos, options: suggestXPath().map(toCompletion), validFor: /^[\w.:$-]*$/ };
    }
    if (!isXmlKind(kind) && !isJsonKind(kind)) return null;
    const own = { ...file, text };
    const models = modelsFor(project, own);
    if (isXmlKind(kind)) {
      const found = suggestXml(text, c.pos, models.xsd);
      if (!found || (!found.items.length && !c.explicit)) return null;
      // In an expression only the word at the cursor is replaced.
      const word = c.matchBefore(/[\w.:$-]+/);
      const inValue = contextAt(text, c.pos).kind === 'value';
      const from = inValue && found.items.some((i) => i.kind === 'function') ? (word?.from ?? c.pos) : found.from;
      if (inValue && found.items.some((i) => i.kind === 'function') && !word && !c.explicit) return null;
      return { from, options: found.items.map(toCompletion), validFor: /^[\w.:$/-]*$/ };
    }
    const found = suggestJson(text, c.pos, models.json, kind === 'json-schema');
    return found ? { from: found.from, options: found.items.map(toCompletion), validFor: /^"?[\w$./#-]*$/ } : null;
  };
  return autocompletion({ override: [source], icons: false, activateOnTyping: true, maxRenderedOptions: 120 });
}

export function TextView({ api, extra, viewRef }: { api: StudioApi; extra?: Extension; viewRef?: { current: EditorView | null } }) {
  const own = useRef<EditorView | null>(null);
  const view = viewRef ?? own;
  const where = useRef({ project: api.project, file: api.file, kind: api.kind });
  where.current = { project: api.project, file: api.file, kind: api.kind };
  const [cursor, setCursor] = useState({ line: 1, column: 1, chars: 0, path: '' });
  const language = useRef(new Compartment());
  const extensions = useMemo<Extension>(
    () => [
      editorLook,
      foldGutter(),
      keymap.of(foldKeymap),
      lintGutter(),
      completions(where),
      language.current.of(api.kind === 'xquery' ? StreamLanguage.define(xQuery) : []),
      EditorView.updateListener.of((u) => {
        if (!u.selectionSet && !u.docChanged) return;
        const { main } = u.state.selection;
        const line = u.state.doc.lineAt(main.head);
        const { kind } = where.current;
        let path = '';
        if (isXmlKind(kind) && u.state.doc.length < 2_000_000) {
          const c = contextAt(u.state.doc.toString(), main.head);
          path = `/${[...c.chain.map((s) => (s.prefix ? `${s.prefix}:${s.name}` : s.name)), ...(c.element ? [c.element] : [])].join('/')}${c.attribute ? `/@${c.attribute}` : ''}`;
        }
        setCursor({ line: line.number, column: main.head - line.from + 1, chars: Math.abs(main.to - main.from), path });
      }),
      extra ?? [],
    ],
    [api.file.id],
  );

  /* Marks for what is wrong here. */
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const { doc } = v.state;
    const marks = api.checked.problems
      .filter((p) => p.file === api.file.name && p.line <= doc.lines)
      .map((p) => {
        const line = doc.line(Math.max(1, p.line));
        const from = Math.min(line.to, line.from + Math.max(0, p.column - 1));
        const word = /^[^\s>]+/.exec(doc.sliceString(from, line.to))?.[0].length ?? 0;
        return { from, to: Math.max(from, Math.min(line.to, from + Math.max(1, word))), severity: p.level, message: p.message };
      });
    v.dispatch(setDiagnostics(v.state, marks));
  }, [api.checked.problems, api.file.id]);

  /* Going to a place. */
  useEffect(() => {
    const v = view.current;
    const j = api.jump;
    if (!v || !j || j.id !== api.file.id) return;
    const offset = Math.min(j.offset, v.state.doc.length);
    const line = v.state.doc.lineAt(offset);
    const word = /^[^\s>]+/.exec(v.state.sliceDoc(offset, line.to))?.[0].length ?? 0;
    v.dispatch({ selection: { anchor: offset, head: offset + word }, effects: EditorView.scrollIntoView(offset, { y: 'center' }) });
    v.focus();
  }, [api.jump?.n, api.file.id]);

  const size = new Blob([api.file.text]).size;
  return (
    <div class="xj-text">
      <CodeEditor
        key={api.file.id}
        value={api.file.text}
        onChange={(text) => api.edit(api.file.id, text)}
        language={languageOf(api.kind)}
        label={`Text of ${api.file.name}`}
        extensions={extensions}
        viewRef={view}
        testId="xj-editor"
      />
      <div class="xj-status">
        <span>
          Line {cursor.line}, column {cursor.column}
          {cursor.chars > 0 ? `, ${cursor.chars} selected` : ''}
        </span>
        <span class="xj-path" title={cursor.path}>
          {cursor.path}
        </span>
        <span>{size < 1000 ? `${size} bytes` : size < 1e6 ? `${(size / 1000).toFixed(1)} kB` : `${(size / 1e6).toFixed(1)} MB`}</span>
      </div>
    </div>
  );
}
export { lineColumn };
