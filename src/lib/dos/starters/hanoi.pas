program Hanoi;
{ The towers of Hanoi: all discs go from the first peg to the third,
  one at a time, and never a larger one onto a smaller one. }

uses Crt;

const
  Most = 9;

var
  height: array[1..3] of integer;
  disc: array[1..3, 1..Most] of integer;
  count, moves, i: integer;
  pause: integer;

procedure Bar(peg, level, size, colour: integer);
var i: integer;
begin
  textcolor(colour);
  gotoxy(peg * 26 - 12 - size, 21 - level);
  for i := 1 to 2 * size + 1 do write(#219);
end;

procedure Peg(peg, level: integer);
var i: integer;
begin
  gotoxy(peg * 26 - 12 - Most, 21 - level);
  textcolor(darkgray);
  for i := 1 to 2 * Most + 1 do
    if i = Most + 1 then write(#179) else write(' ');
end;

procedure Move(from, target: integer);
var size: integer;
begin
  if keypressed then
    case readkey of
      '+': if pause > 20 then pause := pause div 2;
      '-': if pause < 1000 then pause := pause * 2;
      #27: begin textcolor(lightgray); clrscr; halt end;
    end;
  size := disc[from, height[from]];
  Peg(from, height[from]);
  dec(height[from]);
  inc(height[target]);
  disc[target, height[target]] := size;
  Bar(target, height[target], size, 1 + size mod 7 + 8);
  inc(moves);
  textcolor(white);
  gotoxy(3, 24);
  write('Moves: ', moves, '   + faster   - slower   Esc ends ');
  delay(pause);
end;

procedure Tower(n, from, target, between: integer);
begin
  if n > 0 then
  begin
    Tower(n - 1, from, between, target);
    Move(from, target);
    Tower(n - 1, between, target, from);
  end;
end;

begin
  textbackground(black);
  textcolor(white);
  clrscr;
  repeat
    write('How many discs, 1 to ', Most, '? ');
    readln(count);
  until (count >= 1) and (count <= Most);
  clrscr;
  gotoxy(28, 2);
  write('The towers of Hanoi');
  textcolor(brown);
  gotoxy(1, 21);
  for i := 1 to 80 do write(#223);
  for i := 1 to Most + 1 do
  begin
    Peg(1, i);
    Peg(2, i);
    Peg(3, i);
  end;
  for i := 1 to count do
  begin
    inc(height[1]);
    disc[1, i] := count + 1 - i;
    Bar(1, i, count + 1 - i, 1 + (count + 1 - i) mod 7 + 8);
  end;
  pause := 300;
  moves := 0;
  delay(800);
  Tower(count, 1, 3, 2);
  gotoxy(3, 24);
  clreol;
  write('Done in ', moves, ' moves: two to the power of ', count, ', less one. Press a key.');
  readkey;
  textcolor(lightgray);
  clrscr;
end.
