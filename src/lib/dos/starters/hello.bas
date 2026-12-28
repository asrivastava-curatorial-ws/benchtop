' The first program in BASIC. F9 builds it and runs it.
CLS
INPUT "What is your name"; n$
INPUT "How many stars do you want"; stars
PRINT
FOR i = 1 TO stars
  PRINT "*";
NEXT i
PRINT
PRINT "There they are, "; n$; "!"
IF stars > 100 THEN PRINT "That was a whole galaxy."
