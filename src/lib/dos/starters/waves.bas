' Two stones fall into water: where their waves meet, they add up or cancel out.
' SCREEN 13 has 320 x 200 points and 256 colours.
' Left and right move the stones, any other key ends the program.
DEFINT A-Z
DIM height(511) AS INTEGER, far(400, 200) AS INTEGER

SCREEN 13
' colours 1 to 254, from deep to light blue
FOR i = 0 TO 253
  v = i \ 4
  PALETTE i + 1, 65536 * (20 + v * 2 \ 3) + 256& * (v * 2 \ 3) + v \ 4
NEXT i
COLOR 254
LOCATE 12, 9: PRINT "Measuring the water ..."

' how far each point is from the middle of a wave
FOR y = 0 TO 200
  FOR x = 0 TO 400
    far(x, y) = SQR(CSNG(x) * x + CSNG(y) * y) * 6
  NEXT x
NEXT y
FOR i = 0 TO 511
  height(i) = 63 * SIN(i * 3.14159 / 64)
NEXT i

apart = 60
DO
  t = t + 9
  FOR y = 0 TO 199 STEP 2
    DEF SEG = &HA000 + y * 20
    dy = ABS(y - 100)
    FOR x = 0 TO 319 STEP 2
      a = height((far(ABS(x - 160 + apart), dy) - t) AND 511)
      b = height((far(ABS(x - 160 - apart), dy) - t) AND 511)
      c = 128 + a + b
      POKE x, c: POKE x + 1, c: POKE x + 320, c: POKE x + 321, c
    NEXT x
  NEXT y
  k$ = INKEY$
  IF k$ = CHR$(0) + "K" AND apart > 10 THEN apart = apart - 10: k$ = ""
  IF k$ = CHR$(0) + "M" AND apart < 150 THEN apart = apart + 10: k$ = ""
LOOP WHILE k$ = ""
END
