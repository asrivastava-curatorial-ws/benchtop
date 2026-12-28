' A piano on the keys of the computer: A S D F G H J K are C D E F G A B C,
' the keys above them are the black ones. 1 to 5 choose the octave, Esc ends.
DEFINT A-Z
DECLARE SUB Keyboard (lit)
CONST Names$ = "AWSEDFTGYHUJK"
DIM SHARED black(12)
FOR i = 0 TO 12: READ black(i): NEXT
DATA 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0

SCREEN 12
COLOR 15: LOCATE 3, 24: PRINT "Play with the keys A to K"
COLOR 7: LOCATE 27, 13: PRINT "Black keys: W E T Y U     Octave: 1 to 5     Esc: end"
octave = 3
Keyboard -1
DO
  k$ = UCASE$(INKEY$)
  IF k$ >= "1" AND k$ <= "5" THEN octave = VAL(k$)
  n = 0
  IF LEN(k$) = 1 THEN n = INSTR(Names$, k$)
  IF n > 0 THEN
    Keyboard n - 1
    ' every half tone is the twelfth root of two higher
    SOUND 65.4 * 2 ^ (octave - 1 + (n - 1) / 12), 4
    Keyboard -1
  END IF
LOOP UNTIL k$ = CHR$(27)
END

SUB Keyboard (lit)
  x = 120
  FOR i = 0 TO 12
    IF black(i) = 0 THEN
      c = 15: IF i = lit THEN c = 14
      LINE (x, 120)-(x + 47, 360), c, BF
      LINE (x, 120)-(x + 47, 360), 0, B
      x = x + 50
    END IF
  NEXT i
  x = 120
  FOR i = 0 TO 12
    IF black(i) THEN
      c = 8: IF i = lit THEN c = 14
      LINE (x - 17, 120)-(x + 15, 260), c, BF
    ELSE
      x = x + 50
    END IF
  NEXT i
END SUB
