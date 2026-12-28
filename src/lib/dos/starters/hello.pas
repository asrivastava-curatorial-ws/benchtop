program Hello;
{ The first program in Pascal. F9 builds it and runs it. }

var
  name: string;
  number, i: integer;

begin
  write('What is your name? ');
  readln(name);
  write('And your favourite number? ');
  readln(number);
  writeln;
  writeln('Hello, ', name, '! Here is the table of ', number, ':');
  for i := 1 to 10 do
    writeln(i:4, ' x ', number, ' = ', i * number:6);
end.
