import '../helpers/dos-tools';
import { describe, expect, it } from 'vitest';
import { buildBasic } from '../../src/lib/dos/tools';
import { runDos } from '../helpers/dos';

async function bas(text: string, run: Parameters<typeof runDos>[2] & { files?: Record<string, string>; more?: Record<string, string> } = {}) {
  const { files, more, ...rest } = run;
  const b = await buildBasic(new Map(Object.entries({ 'main.bas': text, ...more })), 'main.bas');
  if (!b.program) throw new Error(`${JSON.stringify(b.messages)}\n${b.c.split('\n').slice(-90).join('\n')}`);
  const r = await runDos(
    [{ path: 'P.EXE', contents: b.program }, ...Object.entries(files ?? {}).map(([path, t]) => ({ path, contents: new TextEncoder().encode(t) }))],
    `P ${files?.['KEYS.TXT'] ? '< KEYS.TXT ' : ''}> OUT.TXT`,
    rest,
  );
  expect(r.done).toBe(true);
  return { ...r, lines: r.out.split('\n'), messages: b.messages };
}
const wrong = async (text: string) => (await buildBasic(new Map([['main.bas', text]]), 'main.bas')).messages.map((m) => `${m.line}: ${m.text}`);

describe('BASIC', () => {
  it('counts and prints as QBasic does', async () => {
    const { lines } = await bas(String.raw`' Numbers
DEFINT I-N
CONST Max = 10, Half = Max \ 2, Greeting$ = "Benchtop"
FOR i = 1 TO Max: IF i MOD 2 = 1 THEN s = s + i ELSE t = t + i
NEXT i
PRINT s; t; "|"; -5; 1 / 3; .001; 1E+10; 123456.7; 0.1 + 0.2; 2 ^ 10; 1.5E-9
PRINT "a", "b", 3; TAB(40); "x"; SPC(3); "y"
PRINT 7 \ 2; -7 \ 2; 7 MOD 3; 7.6 MOD 4; CINT(2.5); CINT(3.5); INT(-2.5); FIX(-2.5); 5 > 3; 5 < 3; NOT 0; 6 AND 3; 6 OR 1; 6 XOR 2
PRINT USING "##.## ###,### +### \  \ & ! **##.# $$##.## _#"; 3.14159; 12345; 42; "abcdefg"; "all"; "xyz"; 5.25; 9.5
PRINT USING "Total: ###.#^^^^ ok"; 12345.6
x = 5: x% = 7.5: y& = 100000: z$ = "text": PRINT x; x%; y& * 3; z$; Greeting$; Half
WHILE x > 0: x = x - 2: WEND: PRINT x
DO: n = n + 1: IF n = 3 THEN EXIT DO
LOOP UNTIL n > 100
PRINT n; &HFF; &HFFFF; HEX$(255); OCT$(8); HEX$(-1); SGN(-2.5); SQR(16); ABS(-3)
FOR a = 1 TO 0 STEP -.25: PRINT a; : NEXT: PRINT
FOR i = 1 TO 3: FOR j = 1 TO 3: IF j = 2 THEN EXIT FOR
PRINT i * 10 + j; : NEXT j, i
RANDOMIZE 1: PRINT : PRINT RND(-1) = RND(-1); INT(RND(1) * 1) = 0
`);
    expect(lines).toEqual([
      ' 25  30 |-5  .3333333  .001  1E+10  123456.7  .3  1024  1.5E-09 ',
      'a             b              3         x   y',
      ' 3 -3  1  0  2  4 -3 -2 -1  0 -1  2  7  4 ',
      ' 3.14  12,345  +42 abcd all x ***5.3   $9.50 #',
      'Total:  12.3E+03 ok',
      ' 5  8  300000 textBenchtop 5 ',
      '-1 ',
      ' 3  255 -1 FF10FFFF-1  4  3 ',
      ' 1  .75  .5  .25  0 ',
      ' 11  21  31 ',
      '-1 -1 ',
      '',
    ]);
  }, 30_000);

  it('works with strings, arrays, records and DATA', async () => {
    const { lines } = await bas(`DECLARE SUB Nothing ()
TYPE Person
  nam AS STRING * 8
  age AS INTEGER
  height AS SINGLE
END TYPE
DIM p(1 TO 3) AS Person, one AS Person, grid(2, 3) AS INTEGER, words$(5)
a$ = "Hello, world": PRINT LEFT$(a$, 5); RIGHT$(a$, 5); MID$(a$, 4, 3); LEN(a$); INSTR(a$, "wor"); INSTR(6, a$, "l"); UCASE$(a$); LCASE$("ABC")
MID$(a$, 1, 1) = "J": a$ = a$ + "!" + STRING$(3, "*") + SPACE$(2) + CHR$(65): PRINT a$; ASC("A"); VAL("3.5kg"); VAL("&H10"); "["; LTRIM$(RTRIM$("  x ")); "]"
PRINT STR$(5); STR$(-2.5); "<"; STR$(1 / 4); ">"; "abc" < "abd"; "b" > "abc"; "x" = "x"
FOR i = 1 TO 3: READ n$, p(i).age, p(i).height: p(i).nam = n$: NEXT
one = p(2): one.age = one.age + 1: p(3) = one
FOR i = 1 TO 3: PRINT p(i).nam; "|"; p(i).age; p(i).height; : NEXT: PRINT LEN(one)
FOR i = 0 TO 2: FOR j = 0 TO 3: grid(i, j) = i * 10 + j: NEXT j: NEXT i
PRINT grid(2, 3); grid(1, 0); LBOUND(p); UBOUND(p); UBOUND(grid, 2)
words$(1) = "one": words$(2) = "two": SWAP words$(1), words$(2): PRINT words$(1); words$(2); words$(3); "."
REDIM d(3): FOR i = 0 TO 3: d(i) = i * i: NEXT: REDIM PRESERVE d(5): PRINT d(3); d(5); UBOUND(d)
RESTORE more: READ x$, y$, z: PRINT x$; "/"; y$; "/"; z
SELECT CASE p(1).age
CASE 1 TO 20: PRINT "young"
CASE IS > 60, 55: PRINT "old"
CASE ELSE: PRINT "middle"
END SELECT
SELECT CASE LEFT$(words$(1), 1)
  CASE "a" TO "m"
    PRINT "first half"
  CASE "t", "z"
    PRINT "found t"
END SELECT
undeclared(3) = 7: PRINT undeclared(3); undeclared(10)
DATA Asha, 34, 1.65, "Ravi", 41, 1.8, Mina Rao , 9, 1.2
more:
DATA "with, comma", plain text, &H1F
END
SUB Nothing
END SUB
`);
    expect(lines).toEqual([
      'Helloworldlo, 12  8  11 HELLO, WORLDabc',
      'Jello, world!***  A 65  3.5  16 [x]',
      ' 5-2.5< .25>-1 -1 -1 ',
      'Asha    | 34  1.65 Ravi    | 41  1.8 Ravi    | 42  1.8  14 ',
      ' 23  10  1  3  3 ',
      'twoone.',
      ' 9  0  5 ',
      'with, comma/plain text/ 31 ',
      'middle',
      'found t',
      ' 7  0 ',
      '',
    ]);
  }, 30_000);

  it('calls SUBs and FUNCTIONs, jumps, and shares what it should', async () => {
    const { lines, messages } = await bas(
      `DECLARE FUNCTION Fact& (n&)
DECLARE SUB Bump (x AS INTEGER, t$)
DIM SHARED total AS LONG, list(10) AS INTEGER
DEF FNarea (r) = 3 * r ^ 2
DIM k AS INTEGER, hidden
k = 5: t$ = "a": hidden = 1
Bump k, t$: CALL Bump(k, t$): PRINT k; t$; total
Bump (k), "z": PRINT k
PRINT Fact&(10); FNarea(2); Twice$("ab"); Twice$(Twice$("-"))
FOR i = 1 TO 10: list(i) = 11 - i: NEXT: Sort list(), 10: FOR i = 1 TO 10: PRINT list(i); : NEXT: PRINT
GOSUB hello: GOSUB hello: ON 2 GOSUB hello, bye: ON 3 GOTO 10, 20: PRINT "through"
GOTO done
10 PRINT "ten"
20 PRINT "twenty"
hello: PRINT "hello "; : count = count + 1: IF count > 5 THEN PRINT "?"
RETURN
bye: PRINT "bye": RETURN
done:
Counter: Counter: Counter
PRINT hidden; Hanoi%(5); Area(2, 3)

SUB Bump (x AS INTEGER, t$)
  x = x + 1: t$ = t$ + "b": total = total + x: hidden = 99
END SUB
FUNCTION Fact& (n&)
  IF n& <= 1 THEN Fact& = 1: EXIT FUNCTION
  Fact& = n& * Fact&(n& - 1)
END FUNCTION
FUNCTION Twice$ (s$)
  Twice$ = s$ + s$
END FUNCTION
SUB Sort (a() AS INTEGER, n)
  DO
    swapped = 0
    FOR i = 1 TO n - 1
      IF a(i) > a(i + 1) THEN SWAP a(i), a(i + 1): swapped = -1
    NEXT
  LOOP WHILE swapped
END SUB
SUB Counter STATIC
  n = n + 1: PRINT n;
END SUB
FUNCTION Hanoi% (n)
  IF n = 0 THEN Hanoi% = 0 ELSE Hanoi% = 2 * Hanoi%(n - 1) + 1
END FUNCTION
'$INCLUDE: 'more.bi'
`,
      { more: { 'more.bi': 'FUNCTION Area (w, h)\nArea = w * h\nEND FUNCTION\n' } },
    );
    expect(messages).toEqual([]);
    expect(lines).toEqual([' 7 abb 13 ', ' 7 ', ' 3628800  12 abab----', ' 1  2  3  4  5  6  7  8  9  10 ', 'hello hello bye', 'through', ' 1  2  3  1  31  6 ', '']);
  }, 30_000);

  it('reads and writes files, asks, and goes on after an error', async () => {
    const { lines, read } = await bas(
      `ON ERROR GOTO trouble
OPEN "OUT2.TXT" FOR OUTPUT AS #1: PRINT #1, "first"; 1.5: PRINT #1, USING "##.#"; 2.25: WRITE #1, "a b", 3, 4.5: CLOSE #1
OPEN "OUT2.TXT" FOR APPEND AS #1: PRINT #1, "last": CLOSE
OPEN "OUT2.TXT" FOR INPUT AS #2: LINE INPUT #2, l$: PRINT l$: INPUT #2, b, a$, i, c: PRINT b; a$; i; c
DO UNTIL EOF(2): LINE INPUT #2, l$: PRINT "["; l$; "]": LOOP: CLOSE #2
TYPE Rec
 id AS INTEGER
 text AS STRING * 6
END TYPE
DIM r AS Rec
OPEN "R.DAT" FOR RANDOM AS #1 LEN = LEN(r)
FOR i = 1 TO 4: r.id = i * i: r.text = "no" + STR$(i): PUT #1, i, r: NEXT
GET #1, 3, r: PRINT r.id; r.text; LOF(1): CLOSE #1
OPEN "R.DAT" FOR BINARY AS #1: x$ = SPACE$(4): GET #1, 11, x$: PRINT x$; SEEK(1): CLOSE
INPUT "Name, age"; n$, age: PRINT n$; age
INPUT "", q: LINE INPUT "Line: "; l$: PRINT q; l$
OPEN "NONE.TXT" FOR INPUT AS #1
PRINT "after"; ERR; ERL
PRINT 1 / zero
PRINT "more"; ERR
DIM z(3): i = 9: z(i) = 1: PRINT "still here"
ON ERROR GOTO 0: KILL "R.DAT": z(i) = 1: PRINT "never"
END
trouble: PRINT "<"; ERR; ">"; : RESUME NEXT
`,
      { files: { 'KEYS.TXT': 'Asha, 34\r\nx\r\n5\r\nthe whole, line\r\n' } },
    );
    expect(new TextDecoder().decode(await read('OUT2.TXT'))).toBe('first 1.5 \r\n 2.3\r\n"a b",3,4.5\r\nlast\r\n');
    expect(lines).toEqual([
      'first 1.5 ',
      ' 2.3 a b 3  4.5 ',
      '[last]',
      ' 9 no 3   32 ',
      'no 2 15 ',
      'Name, age? Asha 34 ',
      'Redo from start',
      'Line:  5 the whole, line',
      '< 53 >after 53  17 ',
      '< 11 >more 11 ',
      '< 9 >still here',
      '',
      'Subscript out of range in line 22.',
      '',
    ]);
  }, 30_000);

  it('says what is wrong, and where', async () => {
    expect(await wrong('FOR i = 1 TO 3\nPRINT i\n')).toEqual(['1: FOR without NEXT.']);
    expect(await wrong('x = 5\nIF x > 3 PRINT "a"\n')).toEqual(['2: THEN is missing; there is “PRINT”.']);
    expect(await wrong('a$ = 5\n')).toEqual(['1: Here a string is needed, not a number.']);
    expect(await wrong('GOTO nowhere\n')).toEqual(['1: The label “nowhere” is nowhere.']);
    expect(await wrong('Hello 5\n')).toEqual(['1: There is no SUB “Hello”.']);
    expect(await wrong('SUB a (x)\nEND SUB\na 1, 2\n')).toEqual(['3: a wants 1 value.']);
    expect(await wrong('PRINT 1 +\n')).toEqual(['1: Here a value is missing.']);
    expect(await wrong('DO\nWEND\n')).toEqual(['2: WEND stands inside DO of line 1, which is not closed.']);
    expect(await wrong('PRINT "a" + 1\n')).toEqual(['1: A number and a string do not go together: STR$ makes a string of a number, VAL a number of a string.']);
  });
});
