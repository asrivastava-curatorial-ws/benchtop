/* dosplus.h: the screen, keys, sound, mouse and pictures of a PC, for programs in the large model.
   Part of Benchtop's DOS Workshop (MIT): use it in your programs as you like. */
#ifndef DOSPLUS_H
#define DOSPLUS_H
#ifndef __HUGE__
#error "dosplus.h needs the large model: choose it beside the file name"
#endif

/* Colours, for text and for pictures */
enum { BLACK, BLUE, GREEN, CYAN, RED, MAGENTA, BROWN, LIGHTGRAY, DARKGRAY, LIGHTBLUE, LIGHTGREEN, LIGHTCYAN, LIGHTRED, LIGHTMAGENTA, YELLOW, WHITE };

/* Text on the screen: the first column is 1, the first line is 1 */
void clrscr(void);
void clreol(void);
void gotoxy(int x, int y);
int wherex(void);
int wherey(void);
void textcolor(int colour);
void textbackground(int colour);
void textattr(int attribute);
void cursor(int on);
void window(int x1, int y1, int x2, int y2);  /* text stays inside; places count from its corner */
int screenwidth(void);
int screenheight(void);
void textsize(int across, int lines);  /* 40 or 80 letters, 25, 43 or 50 lines */
void cputs(char *text);
void cputch(int c);
int cprintf(char *format, ...);

/* Keys. getch gives 0 for a special key and its number at the next call: up 72, down 80, left 75, right 77, F1 59 */
int kbhit(void);
int getch(void);

/* Time and sound */
void delay(int milliseconds);
int ticks(void);
float seconds(void);
void sound(int hertz);
void nosound(void);
void randomize(void);
int random(int below);

/* Pictures. setmode(0x13): 320 x 200, 256 colours; 0x12: 640 x 480, 16 colours; 3: back to text */
void setmode(int mode);
int maxx(void);
int maxy(void);
void cls(int colour);
void putpixel(int x, int y, int colour);
int getpixel(int x, int y);
void line(int x1, int y1, int x2, int y2, int colour);
void rect(int x1, int y1, int x2, int y2, int colour);
void bar(int x1, int y1, int x2, int y2, int colour);
void circle(int x, int y, int r, int colour);
void disc(int x, int y, int r, int colour);
void ellipse(int x, int y, int rx, int ry, int colour);
void flood(int x, int y, int colour, int border);
void outtext(int x, int y, char *text, int colour, int size);
void sprite(int x, int y, int w, int h, unsigned char *colours, int clear);
void palette(int index, int red, int green, int blue);  /* 0 to 255 each */
void vsync(void);
/* Text and modes 0x0D (8 pages), 0x0E (4), 0x10 (2): draw on one page while another is seen */
int pages(void);
void setpage(int drawn, int seen);
void copypage(int from, int to);
/* Mode 0x13 only: draw in memory, then show everything at once */
int usebuffer(int on);
void show(void);

/* The mouse: 0 when there is none */
int mouse_init(void);
void mouse_show(int on);
int mouse(int *x, int *y);  /* gives the buttons: 1 left, 2 right */

/* Closer to the machine */
struct regs { int ax, bx, cx, dx, si, di, ds, es, flags; };
void intr(int number, struct regs *r);
int inp(int port);
void outp(int port, int value);
int peek(int segment, int offset);
void poke(int segment, int offset, int value);
#endif
