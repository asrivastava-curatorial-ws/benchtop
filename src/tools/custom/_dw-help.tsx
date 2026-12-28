/** What each language of the DOS Workshop knows here, and what it does not. */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import dosplus from '../../lib/dos/c/dosplus.h?raw';
import { LANGS, type Lang } from '../../lib/dos/project';
import { Dialog, Tabs } from './_studio';

const Row = ({ name, children }: { name: string; children: ComponentChildren }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);
const C = () => (
  <>
    <p>The compiler is Smaller C, with the usual library of C: stdio, stdlib, string, math, time, ctype, setjmp.</p>
    <dl class="dw-help">
      <Row name="Large">Up to 640 kB, with numbers that have a point. It needs a 386 or later. An int has 32 bits.</Row>
      <Row name="Small, .COM">Runs on the first PC of 1981 as well. An int has 16 bits; there are no numbers with a point, and no dosplus.h.</Row>
      <Row name="Not here">long long, ++ and += for numbers with a point (write x = x + 1.5), values given to a struct by name, and inline functions. A double has the 7 digits of a float.</Row>
      <Row name="Assembler">asm("mov ax, 5") inside a function; the arguments stand at [bp+8], [bp+12] … in the large size. Or a file .asm of its own beside the program, with global _name.</Row>
    </dl>
    <h3>dosplus.h: screen, keys, sound, mouse and pictures</h3>
    <pre class="dw-header">
      {dosplus
        .split('\n')
        .filter((l) => !/^#|^\s+Part of|^\/\* dosplus/.test(l))
        .join('\n')
        .trim()}
    </pre>
  </>
);
const Pascal = () => (
  <>
    <p>Pascal as Turbo Pascal knew it, up to units and pointers to procedures. It becomes a program for a 386 or later.</p>
    <dl class="dw-help">
      <Row name="Crt">ClrScr, ClrEol, GotoXY, WhereX, WhereY, TextColor, TextBackground, TextAttr, TextMode, Window, KeyPressed, ReadKey, Delay, Sound, NoSound, and the names of the colours.</Row>
      <Row name="Graph">
        InitGraph (640 x 480, 16 colours; no driver files are needed), Line, LineTo, LineRel, MoveTo, MoveRel, Rectangle, Bar, Circle, Ellipse, Arc, FillEllipse, FloodFill, PutPixel, GetPixel,
        OutText, OutTextXY, SetColor, SetFillStyle, SetTextStyle, GetMaxX, GetMaxY, CloseGraph.
      </Row>
      <Row name="DosPlus">
        SetMode($13) for 256 colours, Cls, Dot, DotAt, DrawLine, Box, FillBox, Ring, Disc, Print(x, y, text, colour, size), SetRGB, VSync, UseBuffer and Show against flicker, MouseInit, MouseShow,
        MouseState(x, y).
      </Row>
      <Row name="Dos">GetTime, GetDate, GetEnv.</Row>
      <Row name="Your own units">Every .pas file of the program that begins with unit.</Row>
      <Row name="Not here">Objects, asm blocks (write a file .asm or .c), overlays, and {'{$I file}'}. A Real has about 7 digits; all kinds of real numbers are the same.</Row>
      <Row name="Switches">
        {'{$I-}'} lets you ask IOResult yourself; {'{$R+}'} checks ranges.
      </Row>
    </dl>
  </>
);
const Basic = () => (
  <>
    <p>BASIC as QBasic knew it. It becomes a real program for a 386 or later, and needs no QBasic.</p>
    <dl class="dw-help">
      <Row name="Program">
        IF, SELECT CASE, FOR, DO, WHILE, GOTO, GOSUB, ON … GOTO, SUB, FUNCTION, DEF FN, SHARED, STATIC, CONST, TYPE, DIM, REDIM PRESERVE, DATA, READ, ON ERROR GOTO, RESUME, '$INCLUDE.
      </Row>
      <Row name="Screen">SCREEN 0, 1, 2, 7, 8, 9, 11, 12, 13 with pages, WIDTH, COLOR, LOCATE, PRINT USING, VIEW PRINT, PSET, LINE, CIRCLE, PAINT, DRAW, GET, PUT, PALETTE, PCOPY, WINDOW.</Row>
      <Row name="Sound">SOUND, BEEP, PLAY with MF and MB.</Row>
      <Row name="Files">OPEN for INPUT, OUTPUT, APPEND, BINARY and RANDOM, PRINT #, WRITE #, INPUT #, LINE INPUT #, GET, PUT, SEEK, EOF, LOF, KILL, NAME, FILES.</Row>
      <Row name="Machine">INKEY$, INP, OUT, WAIT, PEEK, POKE, DEF SEG, CALL INTERRUPT, TIMER, SLEEP, SHELL.</Row>
      <Row name="Not here">
        ON TIMER, ON KEY and ON PLAY, VIEW for pictures, FIELD, CHAIN, LPRINT. DOUBLE has the 7 digits of SINGLE, and an INTEGER that grows past 32767 goes on at -32768 instead of stopping with
        Overflow.
      </Row>
    </dl>
  </>
);
const SERVICES: readonly (readonly [string, string])[] = [
  ['int 21h, AH=1', 'Read a key and show it; it comes in AL'],
  ['int 21h, AH=2', 'Write the letter in DL'],
  ['int 21h, AH=9', 'Write the text at DS:DX, up to $'],
  ['int 21h, AH=0Ah', 'Read a line into DS:DX; its first byte says how long it may be'],
  ['int 21h, AH=2Ch', 'The time: CH hours, CL minutes, DH seconds'],
  ['int 21h, AH=3Dh', 'Open the file named at DS:DX, AL 0 to read; its number comes in AX'],
  ['int 21h, AH=3Fh, 40h', 'Read, write CX bytes at DS:DX; BX is the number of the file'],
  ['int 21h, AH=4Ch', 'End the program; AL is what it leaves behind'],
  ['int 10h, AH=0', 'Kind of screen: AL 3 text, 13h 320 x 200 with 256 colours, 12h 640 x 480 with 16'],
  ['int 10h, AH=2', 'Move the cursor to line DH, column DL; BH 0'],
  ['int 10h, AH=0Eh', 'Write the letter in AL, without DOS'],
  ['int 16h, AH=0, 1', 'Wait for a key; ask whether there is one (then the zero flag is off)'],
  ['int 33h, AX=1, 3', 'Show the mouse; where it is: CX, DX, buttons in BX'],
  ['A000:0000', 'The dots of the screen in mode 13h: line x 320 + column'],
  ['B800:0000', 'Letters and their colours in text: two bytes each'],
];
const Assembler = () => (
  <>
    <p>The assembler is NASM. org 100h makes a .COM; 512 bytes that end with 55h AAh are a disk to start from; a file that begins with MZ is an .EXE of your own making.</p>
    <dl class="dw-help">
      {SERVICES.map(([k, v]) => (
        <Row key={k} name={k}>
          {v}
        </Row>
      ))}
    </dl>
  </>
);
const PAGES: Readonly<Record<Lang, () => ComponentChildren>> = { c: C, pas: Pascal, bas: Basic, asm: Assembler };

export function Help({ lang, onClose }: { lang: Lang; onClose: () => void }) {
  const [at, setAt] = useState<Lang>(lang);
  const Page = PAGES[at];
  return (
    <Dialog title="What the languages know here" wide onClose={onClose}>
      <Tabs label="Language" value={at} onChange={setAt} items={LANGS} />
      <div class="dw-help-page">
        <Page />
      </div>
    </Dialog>
  );
}
