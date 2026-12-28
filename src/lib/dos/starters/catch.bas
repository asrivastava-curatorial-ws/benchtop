' Newton's garden: catch the apples with the basket. Arrow keys move it, Esc ends.
' It draws on a page that is not seen, and then copies it: so nothing flickers.
DECLARE SUB Tree (x, y)
DECLARE SUB Tune (what$)
CONST Apples = 4
DIM x(Apples), y(Apples), speed(Apples)

RANDOMIZE TIMER
SCREEN 7, , 1, 0

again:
basket = 160: points = 0: lost = 0: k$ = ""
FOR i = 1 TO Apples
  x(i) = 30 + INT(RND * 260): y(i) = -40 * i: speed(i) = 1.5
NEXT i
Tune "T200 O3 L8 C E G > C"

DO
  LINE (0, 0)-(319, 170), 9, BF
  LINE (0, 171)-(319, 199), 2, BF
  Tree 50, 171: Tree 265, 171
  FOR i = 1 TO Apples
    y(i) = y(i) + speed(i)
    IF y(i) > 0 THEN
      CIRCLE (x(i), y(i)), 6, 4: PAINT (x(i), y(i)), 4, 4
      LINE (x(i), y(i) - 6)-(x(i) + 2, y(i) - 9), 6
    END IF
    IF y(i) > 160 AND y(i) < 172 AND ABS(x(i) - basket) < 20 THEN
      points = points + 1: SOUND 900, .5
      x(i) = 30 + INT(RND * 260): y(i) = -20: speed(i) = 1.5 + points / 12
    ELSEIF y(i) > 185 THEN
      lost = lost + 1: SOUND 150, 1
      x(i) = 30 + INT(RND * 260): y(i) = -20
    END IF
  NEXT i
  LINE (basket - 18, 166)-(basket + 18, 182), 6, BF
  LINE (basket - 18, 166)-(basket + 18, 170), 14, BF
  COLOR 15
  LOCATE 1, 2: PRINT "Apples"; points;
  LOCATE 1, 30: PRINT "Lost"; lost; "of 5";
  PCOPY 1, 0

  begin! = TIMER
  DO
    p$ = INKEY$
    IF p$ <> "" THEN k$ = p$
  LOOP WHILE TIMER - begin! < .04
  IF k$ = CHR$(0) + "K" AND basket > 24 THEN basket = basket - 8
  IF k$ = CHR$(0) + "M" AND basket < 296 THEN basket = basket + 8
LOOP UNTIL lost >= 5 OR k$ = CHR$(27)

IF k$ <> CHR$(27) THEN
  LOCATE 11, 9: PRINT " The garden is closed. "
  LOCATE 13, 9: PRINT " You caught"; points; "apples. "
  LOCATE 15, 9: PRINT " Enter plays again. "
  PCOPY 1, 0
  Tune "T120 O2 L4 G E C"
  DO: k$ = INKEY$: LOOP UNTIL k$ = CHR$(13) OR k$ = CHR$(27)
  IF k$ = CHR$(13) THEN GOTO again
END IF
SCREEN 0: WIDTH 80
END

SUB Tree (x, y)
  LINE (x - 5, y - 60)-(x + 5, y), 6, BF
  CIRCLE (x, y - 85), 42, 10: PAINT (x, y - 85), 2, 10
END SUB

SUB Tune (what$)
  PLAY "MF" + what$
END SUB
