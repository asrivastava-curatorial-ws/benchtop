program Quiz;
{ Questions and answers for visitors. The screens are drawn by the unit in screens.pas.
  Change the questions below: the correct answer comes first, the program mixes them. }

uses Crt, Screens;

const
  Questions = 6;
  Asked: array[1..Questions, 1..4] of string = (
    ('Who wrote the first program for a computer, in 1843?',
     'Ada Lovelace', 'Alan Turing', 'Grace Hopper'),
    ('What did the rotors of the Enigma do?',
     'They changed letters', 'They counted time', 'They made electricity'),
    ('Which was the first computer built in India?',
     'TIFRAC', 'PARAM 8000', 'ENIAC'),
    ('How many bits are there in a byte?',
     'Eight', 'Two', 'Ten'),
    ('What did computers use before transistors?',
     'Vacuum tubes', 'Chips', 'Lasers'),
    ('What is counted with only 0 and 1?',
     'Binary numbers', 'Decimal numbers', 'Roman numbers'));

var
  number, points, place, choice, i: integer;
  answers: array[1..3] of string;
  key: char;

begin
  randomize;
  repeat
    points := 0;
    Title('A QUIZ ABOUT COMPUTERS', 'Press a key to begin, Esc to end');
    if readkey = #27 then break;
    for number := 1 to Questions do
    begin
      { the correct answer goes to a place of its own }
      place := random(3) + 1;
      choice := 3;
      for i := 1 to 3 do
        if i = place then
          answers[i] := Asked[number, 2]
        else
        begin
          answers[i] := Asked[number, choice];
          inc(choice);
        end;
      Question(number, Questions, Asked[number, 1], answers[1], answers[2], answers[3]);
      repeat
        key := readkey;
      until key in ['1'..'3', #27];
      if key = #27 then break;
      if ord(key) - ord('0') = place then
      begin
        inc(points);
        Verdict(true, 'Correct!');
      end
      else
        Verdict(false, 'It is: ' + Asked[number, 2]);
    end;
    if key <> #27 then
      Result(points, Questions);
  until key = #27;
  Finish;
end.
