program Curves;
{ Figures as a spirograph draws them, with the unit Graph: 640 x 480 points. }

uses Crt, Graph;

var
  driver, mode, figure: integer;
  key: char;

procedure Draw(big, small, pen: real; colour: integer);
{ A wheel rolls inside a ring; a pen sits in the wheel. }
var
  t, x, y: real;
  i, steps: integer;
begin
  setcolor(colour);
  steps := 3000;
  for i := 0 to steps do
  begin
    t := i / 20;
    x := (big - small) * cos(t) + pen * cos((big - small) / small * t);
    y := (big - small) * sin(t) - pen * sin((big - small) / small * t);
    if i = 0 then
      moveto(320 + round(x), 230 + round(y))
    else
      lineto(320 + round(x), 230 + round(y));
    if keypressed then exit;
  end;
end;

begin
  driver := detect;
  initgraph(driver, mode, '');
  if graphresult <> grOk then
  begin
    writeln('This computer has no VGA.');
    halt(1);
  end;
  figure := 0;
  repeat
    cleardevice;
    setcolor(lightgray);
    outtextxy(150, 465, 'Any key: the next figure     Esc: the end');
    case figure mod 5 of
      0: Draw(210, 65, 60, lightcyan);
      1: Draw(200, 117, 80, yellow);
      2: begin
           Draw(210, 42, 60, lightgreen);
           Draw(130, 42, 30, green);
         end;
      3: Draw(215, 28, 90, lightmagenta);
      4: Draw(180, 135, 150, lightred);
    end;
    inc(figure);
    key := readkey;
  until key = #27;
  closegraph;
end.
