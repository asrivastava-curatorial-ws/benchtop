/** A program in the DOS Workshop: its sources, how they are built, and the ones to begin with. */
import type { DosFile } from './machine';
import { bootDisk, newSetup, type Setup, startsAlone } from './setup';
import bootAsm from './starters/boot.asm?raw';
import catchBas from './starters/catch.bas?raw';
import curvesPas from './starters/curves.pas?raw';
import hanoiPas from './starters/hanoi.pas?raw';
import helloAsm from './starters/hello.asm?raw';
import helloBas from './starters/hello.bas?raw';
import helloC from './starters/hello.c?raw';
import helloPas from './starters/hello.pas?raw';
import paintC from './starters/paint.c?raw';
import pianoBas from './starters/piano.bas?raw';
import plasmaAsm from './starters/plasma.asm?raw';
import quizPas from './starters/quiz.pas?raw';
import screensPas from './starters/screens.pas?raw';
import snakeC from './starters/snake.c?raw';
import starsC from './starters/stars.c?raw';
import wavesBas from './starters/waves.bas?raw';
import { type Built, buildAsm, buildBasic, buildC, buildPascal, type Message, type Model } from './tools';

export type Lang = 'c' | 'pas' | 'bas' | 'asm';
export const LANGS: readonly (readonly [Lang, string])[] = [
  ['c', 'C'],
  ['pas', 'Pascal'],
  ['bas', 'BASIC'],
  ['asm', 'Assembler'],
];
export interface Source {
  readonly name: string;
  readonly text: string;
}
export interface Project {
  readonly id: string;
  readonly name: string;
  readonly files: readonly Source[];
  /** The file that is built. */
  readonly main: string;
  readonly model: Model;
  /** Files the program itself reads. */
  readonly data: readonly DosFile[];
  readonly speed: string;
  readonly changed: number;
}
export const extOf = (name: string): string => /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '';
export const langOf = (name: string): Lang | null => {
  const e = extOf(name);
  return e === 'c' || e === 'h' ? 'c' : e === 'pas' || e === 'pp' || e === 'inc' ? 'pas' : e === 'bas' || e === 'bi' ? 'bas' : e === 'asm' || e === 's' ? 'asm' : null;
};
export const canBuild = (name: string): boolean => /\.(c|pas|bas|asm)$/i.test(name);
/** Which of several files is the program: the one that says so. */
export function mainOf(files: readonly Source[]): string {
  const can = files.filter((f) => canBuild(f.name));
  const says = (f: Source): boolean =>
    extOf(f.name) === 'c' ? /\bmain\s*\(/.test(f.text) : extOf(f.name) === 'pas' ? !/^\s*(?:\{[^}]*\}\s*|\(\*[\s\S]*?\*\)\s*|\/\/.*\s*)*unit\b/i.test(f.text) : true;
  return (can.find(says) ?? can[0] ?? files[0])?.name ?? '';
}

export async function buildProject(p: Pick<Project, 'files' | 'main' | 'model'>): Promise<Built> {
  const all = new Map(p.files.map((f) => [f.name, f.text]));
  const lang = langOf(p.main);
  if (!canBuild(p.main) || !lang)
    return { program: null, ext: 'exe', messages: [{ file: '', line: 0, kind: 'error', text: 'Choose the file with the program: one that ends in .c, .pas, .bas or .asm.' }] };
  if (lang === 'pas') return buildPascal(all, p.main);
  if (lang === 'bas') return buildBasic(all, p.main);
  if (lang === 'asm') return buildAsm(all, p.main);
  // Pascal and BASIC files beside a C program are none of its business.
  return buildC(new Map([...all].filter(([n]) => /\.(c|h|asm|inc)$/i.test(n))), p.model);
}
export const errorsOf = (m: readonly Message[]): number => m.filter((x) => x.kind === 'error').length;

/** A name as DOS takes it: eight letters. */
export const dosName = (name: string): string =>
  name
    .replace(/\.[^.]+$/, '')
    .normalize('NFD')
    .replace(/[^\w]/g, '')
    .slice(0, 8)
    .toUpperCase() || 'PROGRAM';
/** The computer this program runs on, with it on the disk. */
export function toRun(name: string, built: { program: Uint8Array; ext: string }, data: readonly DosFile[] = [], speed = 'auto'): { files: DosFile[]; setup: Setup } {
  if (startsAlone(built.program))
    return { files: [{ path: 'DISK.IMG', contents: bootDisk(built.program) }], setup: newSetup({ cycles: speed, boot: 'a', disks: [{ path: 'DISK.IMG', drive: 'a', kind: 'floppy' }] }) };
  const exe = `${dosName(name)}.${built.ext.toUpperCase()}`;
  return { files: [{ path: exe, contents: built.program }, ...data.filter((d) => d.path.toUpperCase() !== exe)], setup: newSetup({ cycles: speed, run: dosName(name) }) };
}

/* ------------------------------------------------------------------- to begin with -- */

export interface Starter {
  readonly id: string;
  readonly lang: Lang;
  readonly name: string;
  readonly what: string;
  readonly files: readonly Source[];
  readonly model?: Model;
  readonly speed?: string;
}
const starter = (lang: Lang, id: string, name: string, what: string, files: readonly (readonly [string, string])[], more: Partial<Starter> = {}): Starter => ({
  id,
  lang,
  name,
  what,
  files: files.map(([n, text]) => ({ name: n, text })),
  ...more,
});
export const STARTERS: readonly Starter[] = [
  starter('c', 'hello-c', 'Hello', 'Asks for a name and answers.', [['hello.c', helloC]]),
  starter('c', 'stars', 'Flight through the stars', '256 colours, drawn in memory first.', [['stars.c', starsC]]),
  starter('c', 'snake', 'Snake', 'A game on the text screen.', [['snake.c', snakeC]]),
  starter('c', 'paint', 'Paint', 'A drawing program for the mouse.', [['paint.c', paintC]]),
  starter('pas', 'hello-pas', 'Table', 'Asks for a number and writes its table.', [['hello.pas', helloPas]]),
  starter('pas', 'hanoi', 'Towers of Hanoi', 'Procedures that call themselves, with the unit Crt.', [['hanoi.pas', hanoiPas]]),
  starter('pas', 'curves', 'Curves', 'Spirograph figures with the unit Graph.', [['curves.pas', curvesPas]]),
  starter('pas', 'quiz', 'Quiz', 'Questions about computers: two files, one of them a unit.', [
    ['quiz.pas', quizPas],
    ['screens.pas', screensPas],
  ]),
  starter('bas', 'hello-bas', 'Stars', 'Asks how many stars you want.', [['hello.bas', helloBas]]),
  starter('bas', 'waves', 'Waves', 'Two waves meet: physics in 256 colours.', [['waves.bas', wavesBas]], { speed: 'max' }),
  starter('bas', 'catch', 'Newton’s garden', 'A game: catch the apples.', [['catch.bas', catchBas]]),
  starter('bas', 'piano', 'Piano', 'Plays notes on the speaker.', [['piano.bas', pianoBas]]),
  starter('asm', 'hello-asm', 'Hello', 'A program of 80 bytes.', [['hello.asm', helloAsm]]),
  starter('asm', 'plasma', 'Plasma', 'Moving colours in 163 bytes.', [['plasma.asm', plasmaAsm]], { speed: 'max' }),
  starter('asm', 'boot', 'Without DOS', '512 bytes that the computer starts from a disk.', [['boot.asm', bootAsm]]),
];
export const EMPTY: Readonly<Record<Lang, Source>> = {
  c: { name: 'main.c', text: '#include <stdio.h>\n\nint main(void)\n{\n  printf("Hello\\n");\n  return 0;\n}\n' },
  pas: { name: 'main.pas', text: "program Main;\n\nbegin\n  writeln('Hello');\nend.\n" },
  bas: { name: 'main.bas', text: 'PRINT "Hello"\n' },
  asm: { name: 'main.asm', text: '        org 100h\n\n        mov dx, text\n        mov ah, 09h\n        int 21h\n        ret\n\ntext:   db "Hello", 13, 10, "$"\n' },
};
