/* Painting with the mouse: 640 x 480 points, 16 colours.
   Left button draws, right button fills, + and - change the pen, C clears, Esc ends. */
#include <stdio.h>
#include <dosplus.h>

int colour = 12, pen = 3;

void colours(void)
{
  int i;
  char text[60];
  mouse_show(0);
  for (i = 0; i < 16; i++) {
    bar(i * 40, 456, i * 40 + 39, 479, i);
    rect(i * 40, 456, i * 40 + 39, 479, i == colour ? WHITE : DARKGRAY);
    if (i == colour) rect(i * 40 + 2, 458, i * 40 + 37, 477, i == WHITE ? BLACK : WHITE);
  }
  bar(0, 440, 639, 455, BLACK);
  sprintf(text, "Pen %d   + - pen   right button fills   C clears   Esc ends", pen);
  outtext(4, 444, text, LIGHTGRAY, 1);
  mouse_show(1);
}

int main(void)
{
  int x, y, buttons, ox = 0, oy = 0, drawing = 0, key = 0, i;

  setmode(0x12);
  if (!mouse_init()) {
    setmode(3);
    puts("This program needs a mouse.");
    return 1;
  }
  colours();
  while (key != 27) {
    buttons = mouse(&x, &y);
    if (buttons && y >= 456) {
      if (colour != x / 40) { colour = x / 40; colours(); }
      drawing = 0;
    } else if ((buttons & 2) && y < 440) {
      mouse_show(0);
      flood(x, y, colour, WHITE);
      mouse_show(1);
      while (mouse(&x, &y)) ;
    } else if ((buttons & 1) && y < 440) {
      if (!drawing) { ox = x; oy = y; }
      if (!drawing || ox != x || oy != y) {
        mouse_show(0);
        for (i = 0; i <= 8; i++) {        /* discs along the way */
          int cy = oy + (y - oy) * i / 8;
          if (cy + pen < 440) disc(ox + (x - ox) * i / 8, cy, pen, colour);
        }
        mouse_show(1);
      }
      ox = x; oy = y; drawing = 1;
    } else drawing = 0;

    if (kbhit()) {
      key = getch();
      if (key == '+' && pen < 30) pen++;
      if (key == '-' && pen > 0) pen--;
      if (key == 'c' || key == 'C') { mouse_show(0); bar(0, 0, 639, 439, BLACK); mouse_show(1); }
      if (key != 27) colours();
    }
  }
  setmode(3);
  return 0;
}
