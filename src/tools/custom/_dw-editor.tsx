/** The editor of the DOS Workshop. */
import { indentUnit } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import type { Source } from '../../lib/dos/project';
import type { Message } from '../../lib/dos/tools';
import { CodePad, type EditorHandle } from './_codepad';
import { languageOf } from './_dw-modes';

const habits = (name: string) => [languageOf(name), EditorState.tabSize.of(8), indentUnit.of(/\.asm$/i.test(name) ? '        ' : '  ')];
export function DosEditor(props: {
  project: string;
  file: Source;
  messages: readonly Message[];
  onChange: (name: string, text: string) => void;
  onPlace: (line: number, col: number) => void;
  handle: { current: EditorHandle | null };
}) {
  return <CodePad {...props} extensions={habits} testId="dw-editor" />;
}
