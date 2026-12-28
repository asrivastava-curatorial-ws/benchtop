/* The first program in C. F9 builds it and runs it. */
#include <stdio.h>

int main(void)
{
  char name[40];
  int year;

  printf("What is your name? ");
  gets(name);
  printf("In which year were you born? ");
  scanf("%d", &year);
  printf("\nHello, %s! MS-DOS 1.0 came out in 1981,\n", name);
  if (year > 1981)
    printf("%d years before you were born.\n", year - 1981);
  else
    printf("when you were %d years old.\n", 1981 - year);
  return 0;
}
