/* Part of Benchtop's DOS Workshop (MIT). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include "dosplus.h"

/* ------------------------------------------------------------------ the machine -- */

static void call_vector(struct regs *r, unsigned vector, int ax, int bx, int cx, int dx, int si, int di, int ds, int es, int flags)
{
  asm("push ds\n"
      "push es\n"
      "mov ax, [bp+16]\n"
      "mov bx, [bp+20]\n"
      "mov cx, [bp+24]\n"
      "mov dx, [bp+28]\n"
      "mov si, [bp+32]\n"
      "mov di, [bp+36]\n"
      "mov ds, [bp+40]\n"
      "mov es, [bp+44]\n"
      "push bp\n"
      "pushf\n"
      "call far [bp+12]\n"
      "pop bp\n"
      "mov [bp+16], ax\n"
      "mov [bp+20], bx\n"
      "mov [bp+24], cx\n"
      "mov [bp+28], dx\n"
      "mov [bp+32], si\n"
      "mov [bp+36], di\n"
      "mov ax, ds\n"
      "mov [bp+40], ax\n"
      "mov ax, es\n"
      "mov [bp+44], ax\n"
      "pushf\n"
      "pop ax\n"
      "mov [bp+48], ax\n"
      "pop es\n"
      "pop ds");
  r->ax = ax & 0xffff; r->bx = bx & 0xffff; r->cx = cx & 0xffff; r->dx = dx & 0xffff;
  r->si = si & 0xffff; r->di = di & 0xffff; r->ds = ds & 0xffff; r->es = es & 0xffff; r->flags = flags & 0xffff;
}
/* The modes with 16 colours have four planes: the card writes a colour through a mask of eight dots.
   It stays set for that between two dots, and is put back before anyone else uses it. */
static int hot = 0;
static void out(int port, int value) { asm("mov dx, [bp+8]\nmov al, [bp+12]\nout dx, al"); }
static void card(int index, int value) { asm("mov dx, 0x3CE\nmov al, [bp+8]\nmov ah, [bp+12]\nout dx, ax"); }
static void heat(void) { if (!hot) { hot = 1; card(5, 2); out(0x3CE, 8); } }
static void cool(void) { if (hot) { hot = 0; card(5, 0); card(8, 255); } }
void intr(int number, struct regs *r)
{
  if (hot) cool();
  call_vector(r, *(unsigned *)((number & 255) * 4), r->ax, r->bx, r->cx, r->dx, r->si, r->di, r->ds, r->es, 0);
}
static struct regs R;
static int bios(int n, int ax, int bx, int cx, int dx)
{
  R.ax = ax; R.bx = bx; R.cx = cx; R.dx = dx; R.si = 0; R.di = 0; R.ds = 0; R.es = 0;
  intr(n, &R);
  return R.ax;
}
int inp(int port) { asm("mov dx, [bp+8]\nxor eax, eax\nin al, dx"); }
void outp(int port, int value) { if (hot) cool(); out(port, value); }
int peek(int segment, int offset) { if (hot) cool(); return *(unsigned char *)(((segment & 0xffff) << 4) + (offset & 0xffff)); }
void poke(int segment, int offset, int value) { if (hot) cool(); *(unsigned char *)(((segment & 0xffff) << 4) + (offset & 0xffff)) = value; }

/* ------------------------------------------------------------------------- text -- */

int __crt = 0;               /* the screen is written directly, not through DOS */
static int attr = 7;
static int gmode = 3;        /* the video mode that was set last */
static int gw = 320, gh = 200, gcol = 7;

static int drawn = 0, shown = 0; /* the page that is written to, the page that is seen */
static int wl = 0, wt = 0, wr = 0, wb = 0; /* the window for text: all 0 for the whole screen */

static int columns(void) { int n = *(unsigned short *)0x44A; return n ? n : 80; }
static int rows(void) { int n = *(unsigned char *)0x484; return n ? n + 1 : 25; }
static unsigned char *cells(void) { return (unsigned char *)(*(unsigned char *)0x449 == 7 ? 0xB0000 : 0xB8000) + drawn * *(unsigned short *)0x44C; }
static int istext(void) { int m = *(unsigned char *)0x449; return m <= 3 || m == 7; }
static int right(void) { return wr ? wr : columns(); }
static int bottom(void) { return wb ? wb : rows(); }
/* The place on the whole screen, both from 0 */
static int cx(void) { return ((unsigned char *)0x450)[drawn * 2]; }
static int cy(void) { return ((unsigned char *)0x451)[drawn * 2]; }
static void at(int x, int y) { bios(0x10, 0x200, drawn << 8, 0, ((y & 255) << 8) | (x & 255)); }

void gotoxy(int x, int y)
{
  __crt = 1;
  x = x + wl - 1; y = y + wt - 1;
  if (x < wl) x = wl;
  if (y < wt) y = wt;
  if (x >= right()) x = right() - 1;
  if (y >= bottom()) y = bottom() - 1;
  at(x, y);
}
int wherex(void) { return cx() - wl + 1; }
int wherey(void) { return cy() - wt + 1; }
void window(int x1, int y1, int x2, int y2)
{
  if (x1 < 1 || y1 < 1 || x2 > columns() || y2 > rows() || x1 > x2 || y1 > y2) return;
  wl = x1 - 1; wt = y1 - 1; wr = x2; wb = y2;
  gotoxy(1, 1);
}
int screenwidth(void) { return right() - wl; }
int screenheight(void) { return bottom() - wt; }
/* 40 or 80 letters in a line, 25, 43 or 50 lines (0: as they are) */
void textsize(int across, int lines)
{
  __crt = 1;
  wl = 0; wt = 0; wr = 0; wb = 0;
  if (across == 40 || across == 80) { bios(0x10, across == 40 ? 1 : 3, 0, 0, 0); gmode = 3; }
  if (lines == 43 || lines == 50) { if (lines == 43) { bios(0x10, 0x1201, 0x30, 0, 0); bios(0x10, across == 40 ? 1 : 3, 0, 0, 0); } bios(0x10, 0x1112, 0, 0, 0); }
}
void textcolor(int c) { __crt = 1; attr = (attr & 0x70) | (c & 15) | (c & 16 ? 128 : 0) | (c & 128); gcol = istext() ? c & 15 : c & 255; }
void textbackground(int c) { __crt = 1; attr = (attr & 0x8f) | ((c & 7) << 4); }
void textattr(int a) { __crt = 1; attr = a & 255; gcol = a & 15; }
int __attribute(void) { return attr; }
void cursor(int on) { bios(0x10, 0x100, 0, on ? 0x0607 : 0x2000, 0); }
static void blank(int x, int y, int n)
{
  unsigned char *p = cells() + (y * columns() + x) * 2;
  while (n-- > 0) { *p++ = ' '; *p++ = attr; }
}
void clrscr(void)
{
  int y;
  __crt = 1;
  if (istext()) for (y = wt; y < bottom(); y++) blank(wl, y, right() - wl);
  else if (wr) bios(0x10, 0x600, 0, (wt << 8) | wl, ((bottom() - 1) << 8) | (right() - 1));
  else cls(0);
  at(wl, wt);
}
void clreol(void)
{
  __crt = 1;
  if (istext()) blank(cx(), cy(), right() - cx());
  else { int x = cx(), y = cy(); while (cx() < right() - 1) cputch(' '); bios(0x10, 0x920, (drawn << 8) | gcol, 1, 0); at(x, y); }
}
static void scroll(void)
{
  int n = columns(), y;
  if (istext()) {
    unsigned char *p = cells() + wt * n * 2;
    if (right() - wl == n) memmove(p, p + n * 2, n * 2 * (bottom() - wt - 1));
    else for (y = wt + 1; y < bottom(); y++, p = p + n * 2) memcpy(p + wl * 2, p + (n + wl) * 2, (right() - wl) * 2);
    blank(wl, bottom() - 1, right() - wl);
  } else bios(0x10, 0x601, 0, (wt << 8) | wl, ((bottom() - 1) << 8) | (right() - 1));
}
void cputch(int c)
{
  int x = cx(), y = cy();
  c = c & 255;
  if (c == 7) { sound(880); delay(120); nosound(); return; }
  if (c == 13) x = wl;
  else if (c == 10) y++;
  else if (c == 8) { if (x > wl) x--; }
  else if (c == 9) { do cputch(' '); while ((wherex() - 1) & 7); return; }
  else {
    if (istext()) {
      unsigned char *p = cells() + (y * columns() + x) * 2;
      p[0] = c; p[1] = attr;
    } else bios(0x10, 0x900 | c, (gmode == 0x13 ? 0 : drawn << 8) | gcol, 1, 0);
    if (++x >= right()) { x = wl; y++; }
  }
  if (y >= bottom()) { scroll(); y = bottom() - 1; }
  at(x, y);
}
void cputs(char *s) { while (*s) { if (*s == 10) cputch(13); cputch(*s++); } }
int cprintf(char *f, ...)
{
  static char b[1024];
  va_list a;
  int n;
  va_start(a, f);
  n = vsnprintf(b, sizeof b, f, a);
  va_end(a);
  __crt = 1;
  cputs(b);
  return n;
}
/* What Pascal and BASIC write: through DOS, so that it can go into a file, until the program uses the screen itself. */
void __put(int c)
{
  if (__crt) cputch(c);
  else putchar(c);
}

/* ------------------------------------------------------------------------- keys -- */

static int waiting = -1;
int kbhit(void)
{
  if (waiting >= 0) return 1;
  fflush(stdout);
  return *(unsigned short *)0x41A != *(unsigned short *)0x41C;
}
int getch(void)
{
  int k;
  if (waiting >= 0) { k = waiting; waiting = -1; return k; }
  fflush(stdout);
  k = bios(0x16, 0x1000, 0, 0, 0);
  if ((k & 255) == 0 || (k & 255) == 0xE0) { waiting = (k >> 8) & 255; return 0; }
  return k & 255;
}

/* --------------------------------------------------------------- time and sound -- */

int ticks(void) { return *(int *)0x46C; }
float seconds(void) { return ticks() / 18.2065f; }
void delay(int ms)
{
  fflush(stdout);
  while (ms > 0) {
    int n = ms > 1000 ? 1000 : ms;
    unsigned us = n * 1000;
    bios(0x15, 0x8600, 0, us >> 16, us & 0xffff);
    ms = ms - n;
  }
}
void sound(int hz)
{
  int n;
  if (hz < 19) { nosound(); return; }
  n = 1193180 / hz;
  outp(0x43, 0xb6);
  outp(0x42, n & 255);
  outp(0x42, n >> 8);
  outp(0x61, inp(0x61) | 3);
}
void nosound(void) { outp(0x61, inp(0x61) & 0xfc); }
void randomize(void) { srand(ticks()); }
int random(int n) { return n > 0 ? (int)((((unsigned)rand() << 15) ^ (unsigned)rand()) % (unsigned)n) : 0; }

/* --------------------------------------------------------------------- pictures -- */

static unsigned char *buffer = 0;
static unsigned char *page(void) { return buffer ? buffer : (unsigned char *)0xA0000; }
/* Text and the modes with 16 colours have more than one page: draw on one while another is seen. */
static int pagesize(void) { return *(unsigned short *)0x44C; }
static unsigned char *dots(void) { return (unsigned char *)0xA0000 + drawn * pagesize(); }
int pages(void) { return istext() ? 32768 / pagesize() : gmode == 0x0D ? 8 : gmode == 0x0E ? 4 : gmode == 0x10 ? 2 : 1; }
void setpage(int draw, int see)
{
  if (draw >= 0 && draw < pages()) drawn = draw;
  if (see >= 0 && see < pages()) { shown = see; bios(0x10, 0x500 | see, 0, 0, 0); }
}
void copypage(int from, int to)
{
  int n = pagesize();
  unsigned char *a, *b;
  if (from == to || from < 0 || to < 0 || from >= pages() || to >= pages()) return;
  if (istext()) { a = (unsigned char *)0xB8000; memcpy(a + to * n, a + from * n, n); return; }
  /* Four planes at once, through the memory of the card */
  a = (unsigned char *)0xA0000 + from * n; b = (unsigned char *)0xA0000 + to * n;
  n = (gw >> 3) * gh;
  cool();
  card(5, 1);
  while (n-- > 0) *b++ = *a++;
  card(5, 0);
}
int __gmode(void) { return gmode; }

void setmode(int m)
{
  __crt = 1;
  bios(0x10, m & 255, 0, 0, 0);
  gmode = m & 255;
  wl = 0; wt = 0; wr = 0; wb = 0; drawn = 0; shown = 0;
  gw = 640; gh = 480;
  if (gmode == 0x13 || gmode == 0x0D) { gw = 320; gh = 200; }
  else if (gmode == 0x0E) gh = 200;
  else if (gmode == 0x10) gh = 350;
  if (gmode != 0x13 && buffer) usebuffer(0);
}
int maxx(void) { return gw - 1; }
int maxy(void) { return gh - 1; }
int usebuffer(int on)
{
  if (!on) { if (buffer) free(buffer); buffer = 0; return 1; }
  if (!buffer) { buffer = malloc(64000); if (buffer) memset(buffer, 0, 64000); }
  return buffer != 0;
}
void show(void) { if (buffer) memcpy((unsigned char *)0xA0000, buffer, 64000); }
void vsync(void) { while (inp(0x3DA) & 8); while (!(inp(0x3DA) & 8)); }
void palette(int i, int r, int g, int b)
{
  if (gmode != 0x13) i = bios(0x10, 0x1007, i & 15, 0, 0) ? (R.bx >> 8) & 255 : i;
  outp(0x3C8, i); outp(0x3C9, (r & 255) >> 2); outp(0x3C9, (g & 255) >> 2); outp(0x3C9, (b & 255) >> 2);
}
static void eight(unsigned char *p, int mask, int c) { int old; out(0x3CF, mask); old = *p; *p = c; }
/* How a dot is mixed with what is there: 0 not at all, 8 and, 16 or, 24 xor */
void __mix(int how) { heat(); card(3, how); out(0x3CE, 8); if (!how) cool(); }
void putpixel(int x, int y, int c)
{
  if (x < 0 || y < 0 || x >= gw || y >= gh) return;
  if (gmode == 0x13) page()[y * 320 + x] = c;
  else { if (!hot) heat(); eight(dots() + y * (gw >> 3) + (x >> 3), 128 >> (x & 7), c); }
}
int getpixel(int x, int y)
{
  if (x < 0 || y < 0 || x >= gw || y >= gh) return -1;
  if (gmode == 0x13) return page()[y * 320 + x];
  return bios(0x10, 0xD00, drawn << 8, x, y) & 255;
}
static void across(int x1, int x2, int y, int c)
{
  int t;
  if (x1 > x2) { t = x1; x1 = x2; x2 = t; }
  if (y < 0 || y >= gh || x2 < 0 || x1 >= gw) return;
  if (x1 < 0) x1 = 0;
  if (x2 >= gw) x2 = gw - 1;
  if (gmode == 0x13) memset(page() + y * 320 + x1, c, x2 - x1 + 1);
  else {
    unsigned char *p = dots() + y * (gw >> 3) + (x1 >> 3);
    int n = (x2 >> 3) - (x1 >> 3), first = 255 >> (x1 & 7), last = 255 & (255 << (7 - (x2 & 7)));
    heat();
    if (!n) eight(p, first & last, c);
    else {
      eight(p++, first, c);
      if (n > 1) { out(0x3CF, 255); memset(p, c, n - 1); p = p + n - 1; }
      eight(p, last, c);
    }
  }
}
void bar(int x1, int y1, int x2, int y2, int c)
{
  int t;
  if (y1 > y2) { t = y1; y1 = y2; y2 = t; }
  if (y1 < 0) y1 = 0;
  if (y2 >= gh) y2 = gh - 1;
  for (; y1 <= y2; y1++) across(x1, x2, y1, c);
}
void cls(int c) { bar(0, 0, gw - 1, gh - 1, c); }
void line(int x1, int y1, int x2, int y2, int c)
{
  int dx = abs(x2 - x1), dy = -abs(y2 - y1), sx = x1 < x2 ? 1 : -1, sy = y1 < y2 ? 1 : -1, e = dx + dy, f;
  if (y1 == y2) { across(x1, x2, y1, c); return; }
  for (;;) {
    putpixel(x1, y1, c);
    if (x1 == x2 && y1 == y2) return;
    f = e * 2;
    if (f >= dy) { e = e + dy; x1 = x1 + sx; }
    if (f <= dx) { e = e + dx; y1 = y1 + sy; }
  }
}
void rect(int x1, int y1, int x2, int y2, int c) { line(x1, y1, x2, y1, c); line(x1, y2, x2, y2, c); line(x1, y1, x1, y2, c); line(x2, y1, x2, y2, c); }
static void round8(int x, int y, int r, int c, int full)
{
  int a = r, b = 0, e = 1 - r;
  if (r < 0) return;
  while (a >= b) {
    if (full) { across(x - a, x + a, y + b, c); across(x - a, x + a, y - b, c); across(x - b, x + b, y + a, c); across(x - b, x + b, y - a, c); }
    else {
      putpixel(x + a, y + b, c); putpixel(x - a, y + b, c); putpixel(x + a, y - b, c); putpixel(x - a, y - b, c);
      putpixel(x + b, y + a, c); putpixel(x - b, y + a, c); putpixel(x + b, y - a, c); putpixel(x - b, y - a, c);
    }
    b++;
    if (e < 0) e = e + 2 * b + 1;
    else { a--; e = e + 2 * (b - a) + 1; }
  }
}
void circle(int x, int y, int r, int c) { round8(x, y, r, c, 0); }
void disc(int x, int y, int r, int c) { round8(x, y, r, c, 1); }
/* The largest whole number whose square is not larger */
static int root(int v) { int r = 0, b; for (b = 1 << 14; b; b = b >> 1) if ((r + b) * (r + b) <= v) r = r + b; return r; }
void ellipse(int x, int y, int rx, int ry, int c)
{
  int i, k;
  if (rx < 0 || ry < 0 || rx > 2000 || ry > 2000) return;
  /* Once along each axis: so there is no gap where it is steep, nor where it is flat. */
  for (i = 0; i <= rx; i++) {
    k = rx ? (root((rx * rx - i * i) * 64) * ry + rx * 4) / (rx * 8) : ry;
    putpixel(x + i, y + k, c); putpixel(x - i, y + k, c); putpixel(x + i, y - k, c); putpixel(x - i, y - k, c);
  }
  for (i = 0; i <= ry; i++) {
    k = ry ? (root((ry * ry - i * i) * 64) * rx + ry * 4) / (ry * 8) : rx;
    putpixel(x + k, y + i, c); putpixel(x - k, y + i, c); putpixel(x + k, y - i, c); putpixel(x - k, y - i, c);
  }
}
/* Fills up to a border, line by line. */
static unsigned char stop[648];
static void look(int y, int c, int border)
{
  int x, i, b;
  unsigned char *p, *q = stop;
  if (gmode == 0x13) {
    p = page() + y * 320;
    for (x = 0; x < 320; x++, p++) *q++ = *p == c || *p == border;
    return;
  }
  /* The card itself compares eight dots at a time with a colour. */
  p = dots() + y * (gw >> 3);
  hot = 1;
  card(5, 10); card(7, 15); card(2, c);
  for (x = 0; x < gw >> 3; x++) *q++ = p[x];
  card(2, border);
  for (x--; x >= 0; x--) {
    b = p[x] | stop[x];
    for (i = 7; i >= 0; i--) { stop[x * 8 + i] = b & 1; b = b >> 1; }
  }
  card(5, 2); out(0x3CE, 8);
}
void flood(int x, int y, int c, int border)
{
  int most = 4000, n = 0, l, r, i, side, open;
  short *todo;
  if (x < 0 || y < 0 || x >= gw || y >= gh) return;
  todo = malloc(most * 4);
  if (!todo) return;
  todo[0] = x; todo[1] = y; n = 1;
  while (n) {
    n--;
    x = todo[n * 2]; y = todo[n * 2 + 1];
    look(y, c, border);
    if (stop[x]) continue;
    for (l = x; l > 0 && !stop[l - 1]; l--);
    for (r = x; r < gw - 1 && !stop[r + 1]; r++);
    across(l, r, y, c);
    for (side = -1; side <= 1; side = side + 2) {
      if (y + side < 0 || y + side >= gh) continue;
      look(y + side, c, border);
      open = 0;
      for (i = l; i <= r; i++) {
        if (stop[i]) open = 0;
        else if (!open) { open = 1; if (n < most) { todo[n * 2] = i; todo[n * 2 + 1] = y + side; n++; } }
      }
    }
  }
  free(todo);
}
/* The letters of the BIOS, 8 by 8 dots. */
void outtext(int x, int y, char *s, int c, int size)
{
  int i, j, k, bits;
  unsigned char *font = (unsigned char *)0xFFA6E, *p;
  if (size < 1) size = 1;
  for (; *s; s++, x = x + 8 * size) {
    k = *s & 255;
    if (k > 127) k = '?';
    for (i = 0; i < 8; i++) {
      bits = font[k * 8 + i];
      if (size == 1 && gmode != 0x13 && x >= 0 && x < gw - 8 && y + i >= 0 && y + i < gh) {
        p = dots() + (y + i) * (gw >> 3) + (x >> 3);
        heat();
        eight(p, bits >> (x & 7), c);
        if (x & 7) eight(p + 1, (bits << (8 - (x & 7))) & 255, c);
        continue;
      }
      for (j = 0; j < 8; j++)
        if (bits & (128 >> j)) { if (size == 1) putpixel(x + j, y + i, c); else bar(x + j * size, y + i * size, x + j * size + size - 1, y + i * size + size - 1, c); }
    }
  }
}
void sprite(int x, int y, int w, int h, unsigned char *p, int clear)
{
  int i, j;
  for (j = 0; j < h; j++) for (i = 0; i < w; i++, p++) if (*p != clear) putpixel(x + i, y + j, *p);
}

/* ------------------------------------------------------------------------ mouse -- */

int mouse_init(void) { return *(int *)(0x33 * 4) && (bios(0x33, 0, 0, 0, 0) & 0xffff) == 0xffff; }
void mouse_show(int on) { bios(0x33, on ? 1 : 2, 0, 0, 0); }
int mouse(int *x, int *y)
{
  bios(0x33, 3, 0, 0, 0);
  *x = gmode == 0x13 || gmode == 0x0D ? R.cx >> 1 : istext() ? R.cx / 8 + 1 : R.cx;
  *y = istext() ? R.dx / 8 + 1 : R.dx;
  return R.bx & 7;
}
