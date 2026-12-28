unit Screens;
{ What the quiz looks like. A unit has two halves: what others may use, and how it is done. }

interface

procedure Title(line, below: string);
procedure Question(number, all: integer; text, a, b, c: string);
procedure Verdict(good: boolean; text: string);
procedure Result(points, all: integer);
procedure Finish;

implementation

uses Crt;

procedure Middle(y: integer; text: string);
begin
  gotoxy(41 - length(text) div 2, y);
  write(text);
end;

procedure Frame(colour: integer);
var i: integer;
begin
  textbackground(colour);
  textcolor(white);
  clrscr;
  write(#201);
  for i := 2 to 79 do write(#205);
  write(#187);
  for i := 2 to 23 do
  begin
    gotoxy(1, i);
    write(#186);
    gotoxy(80, i);
    write(#186);
  end;
  gotoxy(1, 24);
  write(#200);
  for i := 2 to 79 do write(#205);
  write(#188);
end;

procedure Title(line, below: string);
begin
  Frame(blue);
  textcolor(yellow);
  Middle(10, line);
  textcolor(lightcyan);
  Middle(14, below);
end;

procedure Question(number, all: integer; text, a, b, c: string);
begin
  Frame(blue);
  textcolor(lightcyan);
  gotoxy(6, 4);
  write('Question ', number, ' of ', all);
  textcolor(white);
  gotoxy(6, 7);
  write(text);
  textcolor(yellow);
  gotoxy(10, 11);
  write('1   ', a);
  gotoxy(10, 13);
  write('2   ', b);
  gotoxy(10, 15);
  write('3   ', c);
end;

procedure Verdict(good: boolean; text: string);
begin
  gotoxy(6, 19);
  if good then
  begin
    textcolor(lightgreen);
    write(text);
    sound(660); delay(90); sound(880); delay(160); nosound;
  end
  else
  begin
    textcolor(lightred);
    write(text);
    sound(220); delay(300); nosound;
  end;
  delay(1500);
end;

procedure Result(points, all: integer);
var i: integer;
begin
  Frame(magenta);
  textcolor(yellow);
  Middle(9, 'You have answered');
  gotoxy(38, 11);
  write(points, ' of ', all);
  gotoxy(41 - all, 14);
  for i := 1 to all do
    if i <= points then write(#3, ' ') else write(#249, ' ');
  textcolor(white);
  Middle(18, 'Press a key');
  readkey;
end;

procedure Finish;
begin
  textbackground(black);
  textcolor(lightgray);
  clrscr;
end;

end.
