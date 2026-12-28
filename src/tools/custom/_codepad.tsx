/** An editor for a program of several files: each has its own history, and mistakes are shown where they are. */
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput } from '@codemirror/language';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { highlightSelectionMatches, openSearchPanel, searchKeymap } from '@codemirror/search';
import { EditorState, type Extension } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { highlighting, theme } from '../../ui/CodeEditor';

export interface EditorHandle {
  go: (line: number, col?: number) => void;
  find: () => void;
  focus: () => void;
  /** Puts a text where the pen is, or in place of what is marked. */
  put: (text: string) => void;
  /** The word at the pen. */
  word: () => string;
}
interface Told {
  readonly file: string;
  readonly line: number;
  readonly col?: number;
  readonly kind: 'error' | 'warning';
  readonly text: string;
}
export function CodePad({
  project,
  file,
  messages,
  onChange,
  onPlace,
  handle,
  extensions,
  testId,
}: {
  /** Another project begins with fresh histories. */
  project: string;
  file: { readonly name: string; readonly text: string };
  messages: readonly Told[];
  onChange: (name: string, text: string) => void;
  onPlace: (line: number, col: number) => void;
  handle: { current: EditorHandle | null };
  /** The language and its habits, by the name of the file. */
  extensions: (name: string) => Extension;
  testId?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const states = useRef(new Map<string, { state: EditorState; top: number }>());
  const calls = useRef({ onChange, onPlace });
  calls.current = { onChange, onPlace };
  /** The file that is open: it may have got another name meanwhile. */
  const now = useRef(file.name);
  now.current = file.name;
  const shown = useRef('');
  /** What was given from outside is no news for the outside. */
  const shownText = useRef<string | null>(null);
  const fresh = (f: { readonly name: string; readonly text: string }) =>
    EditorState.create({
      doc: f.text,
      extensions: [
        lineNumbers(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        highlightSelectionMatches(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        highlighting,
        theme,
        lintGutter(),
        extensions(f.name),
        EditorView.contentAttributes.of({ 'aria-label': f.name, tabindex: '0', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && u.state.doc.toString() !== shownText.current) calls.current.onChange(now.current, u.state.doc.toString());
          if (u.docChanged || u.selectionSet) {
            const at = u.state.selection.main.head;
            const l = u.state.doc.lineAt(at);
            calls.current.onPlace(l.number, at - l.from + 1);
          }
        }),
      ],
    });
  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({ parent: host.current, state: fresh(file) });
    view.current = v;
    shown.current = `${project}/${file.name}`;
    handle.current = {
      go: (line, col = 1) => {
        const l = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
        v.dispatch({ selection: { anchor: Math.min(l.to, l.from + Math.max(0, col - 1)) }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) });
        v.focus();
      },
      find: () => {
        openSearchPanel(v);
      },
      focus: () => v.focus(),
      put: (text) => {
        v.dispatch(v.state.replaceSelection(text), { scrollIntoView: true });
        v.focus();
      },
      word: () => {
        const { main } = v.state.selection;
        if (!main.empty) return v.state.sliceDoc(main.from, main.to).slice(0, 80);
        const w = v.state.wordAt(main.head);
        return w ? v.state.sliceDoc(w.from, w.to) : '';
      },
    };
    return () => {
      v.destroy();
      view.current = null;
      handle.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    const v = view.current;
    const key = `${project}/${file.name}`;
    if (!v) return;
    if (shown.current !== key) {
      const same = shown.current.startsWith(`${project}/`);
      if (same) states.current.set(shown.current, { state: v.state, top: v.scrollDOM.scrollTop });
      else states.current.clear();
      const kept = states.current.get(key);
      v.setState(kept && kept.state.doc.toString() === file.text ? kept.state : fresh(file));
      shown.current = key;
      requestAnimationFrame(() => {
        v.scrollDOM.scrollTop = kept?.top ?? 0;
      });
      const l = v.state.doc.lineAt(v.state.selection.main.head);
      calls.current.onPlace(l.number, v.state.selection.main.head - l.from + 1);
    } else if (v.state.doc.toString() !== file.text) {
      shownText.current = file.text;
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: file.text } });
      shownText.current = null;
    }
  }, [project, file.name, file.text]);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const own = messages.filter((m) => m.file === file.name && m.line > 0 && m.line <= v.state.doc.lines);
    v.dispatch(
      setDiagnostics(
        v.state,
        own.map((m) => {
          const l = v.state.doc.line(m.line);
          const indent = l.length - l.text.trimStart().length;
          return { from: m.col ? Math.min(l.to, l.from + m.col - 1) : l.from + indent, to: l.to, severity: m.kind, message: m.text };
        }),
      ),
    );
  }, [messages, project, file.name]);
  return <div class="dw-editor" ref={host} data-testid={testId} />;
}
