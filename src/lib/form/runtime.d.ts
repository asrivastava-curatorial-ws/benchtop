import type { Form, Question, Rule } from './model';

export type Answers = Record<string, unknown>;
export interface SentFile {
  readonly field: string;
  readonly name: string;
  readonly type: string;
  /** A data address. */
  readonly data: string;
}
export interface FormOptions {
  readonly language?: string;
  /** The words on the form's colour: black or white. */
  readonly on?: string;
  /** The form is the whole page. */
  readonly wide?: boolean;
  /** What was typed is kept on the device until it is sent. */
  readonly draft?: boolean;
  /** One can begin again at the end. */
  readonly again?: boolean;
  readonly params?: Record<string, string>;
  readonly send?: (data: Answers, files: SentFile[], more: { lang: string; seconds: number; score?: number; of?: number }) => Promise<{ kept?: boolean } | null>;
  readonly onChange?: (answers: Answers) => void;
  /** Answers it begins with. */
  readonly start?: Answers;
  /** For the studio: every question on one page, with a word on when it is shown. */
  readonly edit?: (q: Question) => string;
  readonly onDraw?: (inside: HTMLElement) => void;
}
export interface RunningForm {
  stop(): void;
  restart(): void;
  update(form: Form, on: string): void;
  readonly answers: Answers;
  language(l: string): void;
  /** Goes to a question; false when it is not shown now. */
  to(q: string): boolean;
}
export const WORDS: Record<string, Record<string, string>>;
export const LANGUAGE_NAMES: Record<string, string>;
export const STYLE: string;
export function holds(rule: Rule, answers: Answers): boolean;
export function shown(form: Form, answers: Answers): Question[];
export function wrong(q: Question, v: unknown): [string, string?] | null;
export function score(form: Form, answers: Answers): { got: number; of: number; each: Record<string, boolean> };
export function startForm(root: HTMLElement, form: Form, options?: FormOptions): RunningForm;
export function standalone(form: Form, how: { server: boolean; on: string }): void;
