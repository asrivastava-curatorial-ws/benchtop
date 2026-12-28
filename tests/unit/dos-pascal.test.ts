import '../helpers/dos-tools';
import { describe, expect, it } from 'vitest';
import { buildPascal } from '../../src/lib/dos/tools';
import { runDos } from '../helpers/dos';

async function pas(text: string, more: Record<string, string> = {}, run: Parameters<typeof runDos>[2] & { files?: Record<string, string> } = {}) {
  const b = await buildPascal(new Map(Object.entries({ 'main.pas': text, ...more })), 'main.pas');
  if (!b.program) throw new Error(`${JSON.stringify(b.messages)}\n${b.c.split('\n').slice(-60).join('\n')}`);
  const r = await runDos(
    [{ path: 'P.EXE', contents: b.program }, ...Object.entries(run.files ?? {}).map(([path, t]) => ({ path, contents: new TextEncoder().encode(t) }))],
    `P ${run.files?.['KEYS.TXT'] ? '< KEYS.TXT ' : ''}> OUT.TXT`,
    run,
  );
  expect(r.done).toBe(true);
  return { ...r, messages: b.messages };
}
const wrong = async (text: string) => (await buildPascal(new Map([['main.pas', text]]), 'main.pas')).messages.map((m) => `${m.line}: ${m.text}`);

describe('Pascal', () => {
  it('counts, compares, repeats and writes numbers as it always did', async () => {
    const { out } = await pas(`program Numbers;
const Max = 10; Half = Max div 2; Name = 'Benchtop';
type Day = (Mon, Tue, Wed); Small = 1..5;
var i, sum: integer; l: longint; b: byte; r: real; d: Day; c: char; ok: boolean; s: Small;
begin
  sum := 0;
  for i := 1 to Max do begin if odd(i) then continue; if i > 8 then break; sum := sum + i end;
  writeln('sum=', sum:5, '|');
  l := 1; i := 0;
  repeat l := l * 2; inc(i) until l > 100000;
  writeln(l, ' ', i, ' ', l mod 1000, ' ', -7 div 2, ' ', -7 mod 3);
  b := 250; b := b + 10; writeln(b, ' ', $FF and 15, ' ', 1 shl 4 or 3, ' ', not 0);
  r := 10 / 4; writeln(r:0:2, ' ', r:8:1, ' ', trunc(r), ' ', round(2.5), ' ', round(3.5), ' ', round(-1.2));
  writeln(sqrt(2):0:4, ' ', sqr(7), ' ', abs(-3), ' ', abs(-2.5):0:1, ' ', pi:0:5);
  for d := Wed downto Mon do write(ord(d), ' '); writeln(succ(Mon) = Tue);
  c := 'a'; while c <= 'e' do begin write(c, upcase(c)); c := succ(c) end; writeln;
  case sum of 1..5: writeln('low'); 20, 21: writeln('twenty') else writeln('other') end;
  ok := (sum = 20) and not (Half > 5) or false; writeln(ok, ' ', Name, ' ', length(Name));
  s := 3; i := 5; while i > 0 do dec(i, 2); writeln(s + i); writeln(maxint, ' ', 1.5 > 1)
end.
`);
    expect(out.split('\n')).toEqual([
      'sum=   20|',
      '131072 17 72 -3 -1',
      '4 15 19 -1',
      '2.50      2.5 2 2 4 -1',
      '1.4142 49 3 2.5 3.14159',
      '2 1 0 TRUE',
      'aAbBcCdDeE',
      'twenty',
      'TRUE Benchtop 8',
      '2',
      '32767 TRUE',
      '',
    ]);
  }, 30_000);

  it('works with strings, arrays, records, sets and pointers', async () => {
    const { out } = await pas(`program Things;
type
  PNode = ^TNode;
  TNode = record value: integer; next: PNode end;
  TName = string[8];
  TPerson = record
    name: TName; age: byte;
    case kind: integer of 1: (x, y: integer); 2: (whole: longint)
  end;
  TGrid = array[1..3, 'a'..'c'] of integer;
const
  Primes: array[0..4] of integer = (2, 3, 5, 7, 11);
  Origin: TPerson = (name: 'Nobody'; age: 7; kind: 1; x: 1; y: 2);
  Vowels: set of char = ['a', 'e', 'i', 'o', 'u'];
var s, t: string; list, p: PNode; i, code: integer; g: TGrid; a, b: TPerson; w: set of 1..40; people: array[1..3] of TPerson; ch: char; r: real;
begin
  s := 'Hello'; s := s + ', ' + 'world'; s[1] := 'J'; writeln(s, ' ', length(s), ' ', copy(s, 8, 3), ' ', pos('wor', s));
  delete(s, 6, 7); insert('y!', s, 6); writeln(s);
  str(3.14159:0:2, t); val('42', i, code); writeln(t, ' ', i, ' ', code); val('4x', i, code); writeln(code);
  if ('abc' < 'abd') and (s <> t) then writeln('ordered');
  list := nil;
  for i := 1 to 4 do begin new(p); p^.value := i * i; p^.next := list; list := p end;
  while list <> nil do begin write(list^.value, ' '); p := list; list := list^.next; dispose(p) end; writeln;
  for i := 1 to 3 do for ch := 'a' to 'c' do g[i, ch] := i * 10 + ord(ch) - ord('a');
  writeln(g[2]['b'], ' ', g[3, 'c'], ' ', Primes[4]);
  a := Origin; b := a; b.name := 'Somebody long'; b.whole := 65536 + 5; writeln(a.name, a.age, ' ', b.name, ' ', b.x, ' ', b.y);
  with people[2] do begin name := 'Asha'; age := 30; x := age + 1 end; writeln(people[2].name, people[2].x);
  w := [1, 5..8]; w := w + [40] - [6]; include(w, 9); for i := 1 to 40 do if i in w then write(i, ' '); writeln;
  i := 0; for ch := 'a' to 'z' do if ch in Vowels then inc(i); writeln(i, ' ', [1, 2] <= [1, 2, 3], ' ', sizeof(TNode), ' ', high(g));
  r := 1; for i := 1 to 5 do r := r * 1.5; writeln(r:8:3, r); t := 'x'; while length(t) < 5 do t := concat(t, chr(ord(t[length(t)]) + 1)); writeln(t, #33, ^A = #1)
end.
`);
    expect(out.split('\n')).toEqual([
      'Jello, world 12 wor 8',
      'Jelloy!',
      '3.14 42 0',
      '2',
      'ordered',
      '16 9 4 1 ',
      '21 32 11',
      'Nobody7 Somebody 5 1',
      'Asha31',
      '1 5 7 8 9 40 ',
      '5 TRUE 6 3',
      '   7.594 7.593750000E+00',
      'xyz{|!TRUE',
      '',
    ]);
  }, 30_000);

  it('knows procedures in procedures, var parameters, functions as values, and units', async () => {
    const { out, messages } = await pas(
      `program Procs;
uses Shapes, Crt2;
type TFunc = function(x: real): real;
var n: integer; name: string;
function Fact(n: longint): longint; begin if n < 2 then Fact := 1 else Fact := n * Fact(n - 1) end;
procedure Swap2(var a, b: integer); var t: integer; begin t := a; a := b; b := t end;
procedure Outer(n: integer; s: string);
var total: integer;
  procedure Inner(k: integer);
    procedure Deep; begin total := total + k * n end;
  begin if k > 0 then begin Deep; Inner(k - 1) end end;
begin total := 0; Inner(3); writeln(s, total); s := 'changed' end;
procedure Hanoi(n: integer; a, b, c: char); begin if n > 0 then begin Hanoi(n - 1, a, c, b); inc(moves); Hanoi(n - 1, c, b, a) end end;
function Twice(x: real): real; begin Twice := 2 * x end;
function Apply(f: TFunc; x: real): real; begin Apply := f(f(x)) end;
function Rev(const s: string): string; var i: integer; r: string; begin r := ''; for i := length(s) downto 1 do r := r + s[i]; Rev := r end;
procedure Up(var s: string); var i: integer; begin for i := 1 to length(s) do s[i] := upcase(s[i]); s := s + '!' end;
procedure Later(x: integer); forward;
procedure First(x: integer); begin if x > 0 then Later(x - 1) end;
procedure Later(x: integer); begin write(x, ','); First(x) end;
function Find(x: integer): integer; var i: integer; begin Find := -1; for i := 1 to 5 do if i * i = x then begin Find := i; exit end end;
var a, b: integer;
begin
  writeln(Fact(10)); a := 1; b := 2; Swap2(a, b); writeln(a, b);
  name := 'total '; Outer(5, name); writeln(name);
  Hanoi(5, 'A', 'B', 'C'); writeln(moves);
  writeln(Apply(Twice, 1.5):0:1, ' ', Rev('stressed' + '?'), ' ', Rev(Rev('ab')) = 'ab');
  Up(name); writeln(name); First(3); writeln; writeln(Find(16), Find(17));
  writeln(Area(2, 3):0:1, ' ', Half(9)); for n := 1 to 3 do Dot; writeln(count)
end.
`,
      {
        'shapes.pas': `unit Shapes;
interface
var moves: integer;
function Area(w, h: real): real;
function Half(x: integer): integer;
implementation
const by = 2;
function Area(w, h: real): real; begin Area := w * h end;
function Half; begin Half := x div by end;
begin moves := 0 end.
`,
        'crt2.pas': "unit Crt2; interface var count: integer; procedure Dot; implementation procedure Dot; begin count := count + 1; write('.') end; begin count := 0 end.\n",
      },
    );
    expect(messages).toEqual([]);
    expect(out.split('\n')).toEqual(['3628800', '21', 'total 30', 'total ', '31', '6.0 ?desserts TRUE', 'TOTAL !', '2,1,0,', '4-1', '6.0 4', '...3', '']);
  }, 30_000);

  it('reads and writes files, and stops when one is missing', async () => {
    const { out, read } = await pas(
      `program Files;
type TRec = record id: integer; name: string[10] end;
var t: text; f: file of TRec; r: TRec; s: string; n, sum: integer; x: real;
begin
  assign(t, 'IN.TXT'); reset(t); sum := 0;
  while not eof(t) do begin read(t, n); sum := sum + n; if eoln(t) then readln(t) end; close(t); writeln('sum ', sum);
  assign(t, 'OUT2.TXT'); rewrite(t); writeln(t, 'first'); writeln(t, 2.5:6:2); close(t);
  append(t); writeln(t, 'last'); close(t); reset(t); readln(t, s); readln(t, x); write(s, x:0:1, ' '); readln(t, s); writeln(s, eof(t)); close(t);
  assign(f, 'DATA.BIN'); rewrite(f); for n := 1 to 5 do begin r.id := n; str(n * n, r.name); write(f, r) end; close(f);
  reset(f); writeln(filesize(f)); seek(f, 3); read(f, r); writeln(r.id, r.name, ' ', filepos(f)); r.name := 'new'; seek(f, 0); write(f, r); seek(f, 0); read(f, r); writeln(r.name); close(f);
  {$I-} assign(t, 'NONE.TXT'); reset(t); {$I+} writeln('result ', ioresult);
  readln(s); readln(n, sum); writeln('<', s, '>', n + sum);
  reset(t); writeln('never')
end.
`,
      {},
      { files: { 'IN.TXT': '1 2 3\r\n40 50\r\n', 'KEYS.TXT': 'a line\r\n7 8\r\n' } },
    );
    expect(out.split('\n')).toEqual(['sum 96', 'first2.5 lastTRUE', '5', '416 4', 'new', 'result 2', '<a line>15', '', 'Runtime error 2 (file not found) in line 13.', '']);
    const again = new TextDecoder().decode(await read('OUT2.TXT'));
    expect(again).toBe('first\r\n  2.50\r\nlast\r\n');
  }, 30_000);

  it('draws and writes on the screen with Crt, Graph and DosPlus', async () => {
    const seen: number[][] = [];
    const { read } = await pas(
      `program Picture;
uses Crt, Graph;
var d, m, i: integer; k: char;
begin
  textbackground(blue); textcolor(yellow); clrscr; gotoxy(10, 5); write('Benchtop ', 42:4); gotoxy(1, 7); writeln(wherex, ' ', wherey);
  for i := 1 to 30 do writeln('line ', i);
  k := readkey; d := detect; initgraph(d, m, ''); if graphresult <> grok then halt(1);
  setbkcolor(black); setcolor(lightred); rectangle(10, 10, getmaxx - 10, getmaxy - 10); setcolor(white); circle(320, 240, 100);
  setfillstyle(solidfill, green); floodfill(320, 240, white); bar(40, 40, 120, 90); outtextxy(200, 30, 'Pascal draws');
  moveto(100, 400); for i := 1 to 5 do linerel(50, -20); putpixel(5, 5, yellow);
  assign(t, 'OUT2.TXT'); rewrite(t); writeln(t, getpixel(320, 240), ' ', getpixel(5, 5), ' ', getmaxx, ' ', getx, ' ', gety); close(t);
  k := readkey; closegraph; writeln('back')
end.
`.replace('k: char;', 'k: char; t: text;'),
      {},
      {
        keys: [],
        look: async (m) => {
          const snap = async () => {
            const s = await m.screenshot();
            const colours = new Map<string, number>();
            for (let i = 0; i < s.data.length; i += 4) {
              const c = `${s.data[i]},${s.data[i + 1]},${s.data[i + 2]}`;
              colours.set(c, (colours.get(c) ?? 0) + 1);
            }
            seen.push([s.width, s.height, colours.size]);
          };
          await new Promise((r) => setTimeout(r, 900));
          await snap();
          m.sendKeyEvent(32, true);
          m.sendKeyEvent(32, false);
          await new Promise((r) => setTimeout(r, 900));
          await snap();
          m.sendKeyEvent(32, true);
          m.sendKeyEvent(32, false);
        },
      },
    );
    expect(new TextDecoder().decode(await read('OUT2.TXT'))).toBe('2 14 639 350 300\r\n');
    expect(seen[0].slice(0, 2)).toEqual([640, 400]);
    expect(seen[1].slice(0, 2)).toEqual([640, 480]);
    expect(seen[1][2]).toBeGreaterThan(4);
  }, 30_000);

  it('says what is wrong, and where', async () => {
    expect(await wrong('program x;\nvar a: integer;\nbegin\n  a = 5;\nend.')).toEqual(['4: To put a value into a variable write := instead of =.']);
    expect(await wrong('begin\n  b := 1\nend.')).toEqual(['2: “b” is nowhere declared.']);
    expect(await wrong('var s: string; i: integer;\nbegin\n  i := s\nend.')).toEqual(['3: a string does not fit into a whole number.']);
    expect(await wrong("begin\n  writeln('x')\n  writeln\nend.")).toEqual(['2: “;” is missing between two statements; there is “writeln”.']);
    expect(await wrong('var a: array[1..3] of byte;\nbegin a[4] := 1 end.')).toEqual(['2: This array goes from 1 to 3.']);
    expect(await wrong('var i: integer; begin i := 1.5 end.')).toEqual(['1: A number with a point does not fit into a whole one: write trunc or round.']);
    expect(await wrong('uses Nothing;\nbegin end.')).toEqual(['1: There is no unit “nothing”: Crt, Graph, Dos and DosPlus are here, and the .pas files of this project.']);
    expect(await wrong("begin writeln('open) end.")).toEqual(['1: A text has no closing quote.']);
    expect(await wrong('procedure p(var x: integer); begin end;\nbegin p(3) end.')).toEqual(['2: Here a variable is needed, as it gets a new value.']);
  });
});
