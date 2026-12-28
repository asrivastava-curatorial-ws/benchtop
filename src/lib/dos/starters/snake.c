/* Snake, on the text screen. Arrow keys steer, Esc ends the game. */
#include <stdio.h>
#include <dosplus.h>

#define WIDE 40        /* every place is two letters wide, so that it looks square */
#define HIGH 23

char field[HIGH][WIDE];          /* 0 empty, 1 snake, 2 apple */
int sx[WIDE * HIGH], sy[WIDE * HIGH];
int head, tail, points;

void show_at(int x, int y, int colour, char *two)
{
  gotoxy(x * 2 + 1, y + 1);
  textcolor(colour);
  cputs(two);
}
void apple(void)
{
  int x, y;
  do { x = random(WIDE); y = random(HIGH); } while (field[y][x]);
  field[y][x] = 2;
  show_at(x, y, LIGHTRED, "\x04 ");
}
void grow(int x, int y)
{
  field[y][x] = 1;
  sx[head] = x; sy[head] = y;
  head = (head + 1) % (WIDE * HIGH);
  show_at(x, y, LIGHTGREEN, "\xdb\xdb");
}

int main(void)
{
  int x = 10, y = 10, dx = 1, dy = 0, key, wait;

  randomize();
  textbackground(BLACK);
  clrscr();
  cursor(0);
  gotoxy(1, 24); textcolor(DARKGRAY);
  for (key = 0; key < 80; key++) cputch(196);
  for (key = 0; key < 4; key++) grow(x + key, y);
  x = x + 3;
  apple();

  for (;;) {
    gotoxy(1, 25); textcolor(WHITE);
    cprintf("Points: %d", points);
    wait = 120 - points * 2;
    delay(wait < 40 ? 40 : wait);
    while (kbhit()) {
      key = getch();
      if (key == 27) goto end;
      if (key == 0) {
        key = getch();
        if (key == 72 && !dy) { dx = 0; dy = -1; break; }
        if (key == 80 && !dy) { dx = 0; dy = 1; break; }
        if (key == 75 && !dx) { dx = -1; dy = 0; break; }
        if (key == 77 && !dx) { dx = 1; dy = 0; break; }
      }
    }
    x = x + dx; y = y + dy;
    if (x < 0 || y < 0 || x >= WIDE || y >= HIGH || field[y][x] == 1) break;
    if (field[y][x] == 2) {
      points++;
      grow(x, y);
      apple();
      sound(660); delay(40); nosound();
    } else {
      field[sy[tail]][sx[tail]] = 0;
      show_at(sx[tail], sy[tail], BLACK, "  ");
      tail = (tail + 1) % (WIDE * HIGH);
      grow(x, y);
    }
  }
  for (key = 400; key > 100; key = key - 50) { sound(key); delay(60); }
  nosound();
  gotoxy(32, 12); textcolor(YELLOW);
  cprintf(" You have %d points ", points);
  while (getch() != 13) ;
end:
  textattr(7);
  clrscr();
  cursor(1);
  return 0;
}
