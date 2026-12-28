/* WASI has no setjmp here.  The preprocessor jumps only when an expression after #if is wrong: it says so and ends. */
#ifndef DOS_SETJMP_H
#define DOS_SETJMP_H
#include <stdio.h>
#include <stdlib.h>
typedef int jmp_buf[1];
#define setjmp(where) 0
#define longjmp(where, what) (fputs("error: this #if cannot be worked out\n", stderr), exit(1))
#endif
