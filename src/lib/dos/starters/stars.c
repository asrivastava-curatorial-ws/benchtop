/* A flight through the stars: 320 x 200 points, 256 colours.
   Left and right turn the ship, Esc ends the flight. */
#include <stdlib.h>
#include <dosplus.h>

#define STARS 300

struct star { int x, y, z; };
struct star stars[STARS];

void place(struct star *s, int z)
{
  s->x = random(4000) - 2000;
  s->y = random(2400) - 1200;
  s->z = z;
}

int main(void)
{
  int i, x, y, light, turn = 0, key = 0;

  randomize();
  setmode(0x13);
  usebuffer(1);                      /* draw in memory, show it at once */
  for (i = 0; i < 64; i++) palette(i, i * 4, i * 4, 60 + i * 3);
  for (i = 0; i < STARS; i++) place(&stars[i], random(1000) + 1);

  while (key != 27) {
    cls(0);
    for (i = 0; i < STARS; i++) {
      struct star *s = &stars[i];
      s->z = s->z - 8;
      s->x = s->x + turn * s->z / 200;
      if (s->z <= 0) place(s, 1000);
      x = 160 + s->x * 100 / s->z;
      y = 100 + s->y * 100 / s->z;
      if (x < 0 || x > 319 || y < 0 || y > 199) { place(s, 1000); continue; }
      light = 63 - s->z * 60 / 1000;
      putpixel(x, y, light);
      if (s->z < 300) putpixel(x + 1, y, light);
      if (s->z < 150) { putpixel(x, y + 1, light); putpixel(x + 1, y + 1, light); }
    }
    outtext(8, 188, "Arrow keys: turn   Esc: end", 40, 1);
    vsync();
    show();
    if (kbhit()) {
      key = getch();
      if (key == 0) {                /* a special key: its number follows */
        key = getch();
        if (key == 75 && turn < 12) turn = turn + 2;
        if (key == 77 && turn > -12) turn = turn - 2;
      }
    }
  }
  setmode(3);
  return 0;
}
