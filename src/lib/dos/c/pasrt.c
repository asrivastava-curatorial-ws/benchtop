/* What Pascal programs need while they run. Part of Benchtop's DOS Workshop (MIT). */
#include "pasrt.h"
#include <time.h>

void __put(int c);
struct PText p_input = { 0, 1, 1, 0, "" }, p_output = { 0, 2, 1, 0, "" };
int p_exitcode = 0;
int p_argc = 0; char **p_argv = 0;
static int ioerr = 0;

void p_halt(int code) { fflush(stdout); exit(code); }
void p_fail(int code, int line)
{
  char *why = code == 2 ? "file not found" : code == 100 ? "end of the file" : code == 103 ? "file not open" : code == 106 ? "not a number" : code == 201 ? "out of range" : code == 203 ? "no memory left" : code == 5 ? "file cannot be written" : "";
  char b[90];
  sprintf(b, "\nRuntime error %d (%s) in line %d.\n", code, why, line);
  if (__crt) cputs(b); else { fflush(stdout); fputs(b, stdout); }
  p_halt(code);
}
void p_io(int line) { if (ioerr) p_fail(ioerr, line); }
int p_ioresult(void) { int e = ioerr; ioerr = 0; return e; }
int p_rng(int v, int lo, int hi, int line) { if (v < lo || v > hi) p_fail(201, line); return v; }

/* ------------------------------------------------------------------- strings -- */

static unsigned char ring[24][256];
static int next = 0;
static PS fresh(void) { next = (next + 1) % 24; return ring[next]; }
PS ps_chr(int c) { PS s = fresh(); s[0] = 1; s[1] = c; return s; }
PS ps_c(char *z) { PS s = fresh(); int n = strlen(z); if (n > 255) n = 255; s[0] = n; memcpy(s + 1, z, n); return s; }
char *ps_z(PS s) { static char z[4][256]; static int k = 0; int n = s[0]; k = (k + 1) & 3; memcpy(z[k], s + 1, n); z[k][n] = 0; return z[k]; }
void ps_set(PS d, int most, PS s) { int n = s[0]; if (n > most) n = most; memmove(d + 1, s + 1, n); d[0] = n; }
PS ps_cat(PS a, PS b)
{
  PS s = fresh();
  int n = a[0], m = b[0];
  if (n + m > 255) m = 255 - n;
  memcpy(s + 1, a + 1, n); memcpy(s + 1 + n, b + 1, m);
  s[0] = n + m;
  return s;
}
int ps_cmp(PS a, PS b)
{
  int n = a[0] < b[0] ? a[0] : b[0], i;
  for (i = 1; i <= n; i++) if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1;
  return a[0] == b[0] ? 0 : a[0] < b[0] ? -1 : 1;
}
PS ps_copy(PS s, int from, int n)
{
  PS d = fresh();
  int len = s[0];
  if (from < 1) from = 1;
  if (from > len || n < 1) { d[0] = 0; return d; }
  if (n > len - from + 1) n = len - from + 1;
  memcpy(d + 1, s + from, n);
  d[0] = n;
  return d;
}
int ps_pos(PS a, PS b)
{
  int i, n = a[0], m = b[0];
  if (!n) return 0;
  for (i = 1; i + n - 1 <= m; i++) if (!memcmp(a + 1, b + i, n)) return i;
  return 0;
}
void ps_del(PS s, int from, int n)
{
  int len = s[0];
  if (from < 1 || from > len || n < 1) return;
  if (n > len - from + 1) n = len - from + 1;
  memmove(s + from, s + from + n, len - from - n + 1);
  s[0] = len - n;
}
void ps_ins(PS a, PS d, int most, int at)
{
  PS t;
  if (at < 1) at = 1;
  if (at > d[0] + 1) at = d[0] + 1;
  t = ps_cat(ps_cat(ps_copy(d, 1, at - 1), a), ps_copy(d, at, 255));
  ps_set(d, most, t);
}
PS ps_arr(void *p, int n) { PS s = fresh(); if (n > 255) n = 255; memcpy(s + 1, p, n); s[0] = n; return s; }
void ps_toarr(void *p, int n, PS s) { int m = s[0]; char *d = p; if (m > n) m = n; memcpy(d, s + 1, m); if (m < n) memset(d + m, ' ', n - m); }
PS ps_int(int v, int w) { char b[270]; if (w > 255) w = 255; sprintf(b, "%*d", w, v); return ps_c(b); }
PS ps_real(float v, int w, int d)
{
  char b[300];
  if (w > 255) w = 255;
  if (d < 0) { sprintf(b, "%.*E", w > 10 ? w - 8 : 9, v); if (b[0] != '-') { memmove(b + 1, b, strlen(b) + 1); b[0] = ' '; } }
  else sprintf(b, "%*.*f", w, d > 30 ? 30 : d, v);
  return ps_c(b);
}
int ps_val(PS s, int *code)
{
  char *z = ps_z(s), *p, *e;
  int v;
  for (p = z; *p == ' '; p++);
  if (*p == '$') { v = (int)strtoul(p + 1, &e, 16); if (e == p + 1) e = p; }
  else v = (int)strtol(p, &e, 10);
  *code = *p && !*e ? 0 : (int)(e - z) + 1;
  return *code ? 0 : v;
}
float ps_valr(PS s, int *code)
{
  char *z = ps_z(s), *p, *e;
  float v;
  for (p = z; *p == ' '; p++);
  v = strtod(p, &e);
  *code = *p && !*e ? 0 : (int)(e - z) + 1;
  return *code ? 0.0f : v;
}
PS ps_case(PS s, int up) { PS d = ps_copy(s, 1, 255); int i; for (i = 1; i <= d[0]; i++) d[i] = up ? toupper(d[i]) : tolower(d[i]); return d; }
PS ps_env(PS name) { char *v = getenv(ps_z(name)); return ps_c(v ? v : ""); }
PS ps_param(int n) { return n >= 0 && n < p_argc ? ps_c(p_argv[n]) : ps_c(""); }

/* ---------------------------------------------------------------------- sets -- */

static struct PSet sets[16];
static int nexts = 0;
struct PSet *pe_new(void) { nexts = (nexts + 1) & 15; memset(&sets[nexts], 0, 32); return &sets[nexts]; }
struct PSet *pe_add(struct PSet *s, int from, int to) { for (; from <= to; from++) if (from >= 0 && from < 256) s->b[from >> 3] = s->b[from >> 3] | (1 << (from & 7)); return s; }
struct PSet *pe_or(struct PSet *a, struct PSet *b) { struct PSet *s = pe_new(); int i; for (i = 0; i < 32; i++) s->b[i] = a->b[i] | b->b[i]; return s; }
struct PSet *pe_and(struct PSet *a, struct PSet *b) { struct PSet *s = pe_new(); int i; for (i = 0; i < 32; i++) s->b[i] = a->b[i] & b->b[i]; return s; }
struct PSet *pe_sub(struct PSet *a, struct PSet *b) { struct PSet *s = pe_new(); int i; for (i = 0; i < 32; i++) s->b[i] = a->b[i] & ~b->b[i]; return s; }
int pe_in(int v, struct PSet *s) { return v >= 0 && v < 256 && (s->b[v >> 3] >> (v & 7)) & 1; }
int pe_eq(struct PSet *a, struct PSet *b) { return !memcmp(a, b, 32); }
int pe_le(struct PSet *a, struct PSet *b) { int i; for (i = 0; i < 32; i++) if (a->b[i] & ~b->b[i]) return 0; return 1; }

/* ------------------------------------------------------------------- writing -- */

static void put(struct PText *t, int c)
{
  if (t == &p_output) { __put(c); return; }
  if (!t->f || t->mode != 2) { ioerr = 103; return; }
  if (fputc(c, t->f) == EOF) ioerr = 5;
}
static void pad(struct PText *t, int n) { while (n-- > 0) put(t, ' '); }
void pw_s(struct PText *t, PS s, int w) { int i, n = s[0]; pad(t, w - n); for (i = 1; i <= n; i++) put(t, s[i]); }
void pw_c(struct PText *t, int c, int w) { pad(t, w - 1); put(t, c); }
void pw_i(struct PText *t, int v, int w) { pw_s(t, ps_int(v, 0), w); }
void pw_b(struct PText *t, int v, int w) { pw_s(t, ps_c(v ? "TRUE" : "FALSE"), w); }
void pw_r(struct PText *t, float v, int w, int d) { pw_s(t, ps_real(v, d < 0 ? (w ? w : 17) : w, d), w); }
void pw_ln(struct PText *t) { if (t == &p_output && __crt) put(t, 13); put(t, 10); }

/* ------------------------------------------------------------------- reading -- */

static unsigned char typed[260];
static int tat = 0, tend = 0;
/* A line from the keyboard, when the program has the screen to itself. */
static void readline(void)
{
  int c;
  tat = 0; tend = 0;
  for (;;) {
    c = getch();
    if (!c) { getch(); continue; }
    if (c == 13) { cputch(13); cputch(10); typed[tend++] = 10; return; }
    if (c == 26) { typed[tend++] = 26; return; }
    if (c == 8) { if (tend) { tend--; cputs("\b \b"); } }
    else if (tend < 250) { typed[tend++] = c; cputch(c); }
  }
}
static int look(struct PText *t)
{
  int c;
  if (t == &p_input) {
    if (__crt) { if (tat >= tend) readline(); return typed[tat] == 26 ? -1 : typed[tat]; }
    fflush(stdout);
    c = getchar(); if (c != EOF) ungetc(c, stdin);
    return c;
  }
  if (!t->f || t->mode != 1) { ioerr = 103; return -1; }
  c = fgetc(t->f);
  if (c != EOF) ungetc(c, t->f);
  return c == 26 ? -1 : c;
}
static int take(struct PText *t)
{
  int c = look(t);
  if (c < 0) return c;
  if (t == &p_input) { if (__crt) tat++; else getchar(); }
  else fgetc(t->f);
  return c;
}
static char word[64];
static char *number(struct PText *t)
{
  int n = 0, c;
  while ((c = look(t)) == ' ' || c == 9 || c == 10 || c == 13) take(t);
  while ((c = look(t)) > ' ' && n < 63) word[n++] = take(t);
  word[n] = 0;
  return word;
}
int pr_i(struct PText *t) { char *w = number(t); int code, v; if (!*w) return 0; v = ps_val(ps_c(w), &code); if (code) ioerr = 106; return v; }
float pr_r(struct PText *t) { char *w = number(t); int code; float v; if (!*w) return 0.0f; v = ps_valr(ps_c(w), &code); if (code) ioerr = 106; return v; }
int pr_c(struct PText *t) { int c = take(t); return c < 0 ? 26 : c; }
void pr_s(struct PText *t, PS d, int most)
{
  int n = 0, c;
  while ((c = look(t)) >= 0 && c != 10 && c != 13) { take(t); if (n < most) d[++n] = c; }
  d[0] = n;
}
void pr_ln(struct PText *t) { int c; while ((c = take(t)) >= 0 && c != 10); }
int pf_eof(struct PText *t)
{
  if (t->bin && t->f) return pf_pos(t) >= pf_size(t);
  return look(t) < 0;
}
int pf_eoln(struct PText *t) { int c = look(t); return c < 0 || c == 10 || c == 13; }

/* --------------------------------------------------------------------- files -- */

void pf_assign(struct PText *t, PS name, int size) { t->f = 0; t->mode = 0; t->size = size; strncpy(t->name, ps_z(name), 79); t->name[79] = 0; }
static void open(struct PText *t, char *how, int mode, int size)
{
  if (t->f) fclose(t->f);
  t->f = fopen(t->name, how);
  t->mode = t->f ? mode : 0;
  t->bin = size > 0;
  if (size) t->size = size;
  if (!t->f) ioerr = mode == 1 ? 2 : 5;
}
void pf_reset(struct PText *t, int size) { if (size) { open(t, "r+b", 1, size); if (!t->f) { ioerr = 0; open(t, "rb", 1, size); } } else open(t, "r", 1, 0); }
void pf_rewrite(struct PText *t, int size) { if (size) open(t, "w+b", 2, size); else open(t, "w", 2, 0); }
void pf_append(struct PText *t) { open(t, "a", 2, 0); }
void pf_close(struct PText *t) { if (t->f) fclose(t->f); else ioerr = 103; t->f = 0; t->mode = 0; }
/* Between reading and writing the library wants to know where it is. */
void pf_read(struct PText *t, void *p, int n) { if (!t->f) { ioerr = 103; return; } if (t->mode == 2) fseek(t->f, 0, SEEK_CUR); t->mode = 1; if (fread(p, 1, n, t->f) != n) ioerr = 100; }
void pf_write(struct PText *t, void *p, int n) { if (!t->f) { ioerr = 103; return; } if (t->mode == 1) fseek(t->f, 0, SEEK_CUR); t->mode = 2; if (fwrite(p, 1, n, t->f) != n) ioerr = 5; }
int pf_block(struct PText *t, void *p, int n, int write)
{
  if (!t->f) { ioerr = 103; return 0; }
  fseek(t->f, 0, SEEK_CUR);
  return (write ? fwrite(p, 1, n * t->size, t->f) : fread(p, 1, n * t->size, t->f)) / t->size;
}
void pf_seek(struct PText *t, int n) { if (!t->f) ioerr = 103; else fseek(t->f, n * t->size, SEEK_SET); }
int pf_pos(struct PText *t) { return t->f ? (int)ftell(t->f) / t->size : 0; }
int pf_size(struct PText *t)
{
  int at, n;
  if (!t->f) { ioerr = 103; return 0; }
  at = ftell(t->f); fseek(t->f, 0, SEEK_END); n = ftell(t->f); fseek(t->f, at, SEEK_SET);
  return n / t->size;
}
void pf_erase(struct PText *t) { if (remove(t->name)) ioerr = 2; }
void pf_rename(struct PText *t, PS name) { if (rename(t->name, ps_z(name))) ioerr = 2; else pf_assign(t, name, t->size); }

/* -------------------------------------------------------------------- others -- */

void *p_new(int size) { void *p = malloc(size); if (!p) p_fail(203, 0); return p; }
float p_int(float x) { return x < 0.0f ? ceil(x) : floor(x); }
float p_frac(float x) { return x - p_int(x); }
int p_round(float x) { float f = floor(x), r = x - f; int n = (int)f; return r > 0.5f ? n + 1 : r < 0.5f ? n : (n & 1) ? n + 1 : n; }
int p_free(void)
{
  /* The largest piece that can still be had. */
  int lo = 0, hi = 640 * 1024, mid;
  void *p;
  while (hi - lo > 256) { mid = (lo + hi) / 2; p = malloc(mid); if (p) { free(p); lo = mid; } else hi = mid; }
  return lo;
}
float p_random(void) { return (float)rand() / ((float)RAND_MAX + 1.0f); }
int p_date(int what)
{
  time_t t = time(0);
  struct tm *n = localtime(&t);
  switch (what) { case 0: return n->tm_year + 1900; case 1: return n->tm_mon + 1; case 2: return n->tm_mday; case 3: return n->tm_wday; case 4: return n->tm_hour; case 5: return n->tm_min; case 6: return n->tm_sec; }
  return 0;
}

/* --------------------------------------------------------------------- Graph -- */

static int col = 15, fillc = 15, hollow = 0, px = 0, py = 0, tsize = 1;
void g_init(void) { setmode(0x12); col = 15; fillc = 15; px = 0; py = 0; tsize = 1; }
void g_close(void) { setmode(3); }
void g_color(int c) { col = c; }
int g_getcolor(void) { return col; }
void g_fill(int pattern, int c) { hollow = pattern == 0; fillc = c; }
void g_move(int x, int y) { px = x; py = y; }
void g_to(int x, int y) { line(px, py, x, y, col); px = x; py = y; }
int g_x(void) { return px; }
int g_y(void) { return py; }
void g_line(int a, int b, int c, int d) { line(a, b, c, d, col); }
void g_rect(int a, int b, int c, int d) { rect(a, b, c, d, col); }
void g_bar(int a, int b, int c, int d) { bar(a, b, c, d, hollow ? 0 : fillc); }
void g_circle(int x, int y, int r) { circle(x, y, r, col); }
void g_ellipse(int x, int y, int from, int to, int rx, int ry, int full)
{
  int i, ax, ay, bx, by, w;
  float r;
  if (full) for (i = -ry; i <= ry; i++) { r = ry ? (float)i / ry : 0.0f; w = p_round(rx * sqrt(1.0f - r * r)); line(x - w, y + i, x + w, y + i, hollow ? 0 : fillc); }
  if (from == 0 && to == 360) { ellipse(x, y, rx, ry, col); return; }
  if (to <= from) to = to + 360;
  for (i = from; ; i = i + 4) {
    if (i > to) i = to;
    r = i * 0.01745329f;
    bx = x + p_round(rx * cos(r)); by = y - p_round(ry * sin(r));
    if (i > from) line(ax, ay, bx, by, col);
    ax = bx; ay = by;
    if (i >= to) break;
  }
}
void g_flood(int x, int y, int border) { flood(x, y, hollow ? 0 : fillc, border); }
void g_style(int size) { tsize = size < 1 ? 1 : size; }
void g_text(int x, int y, PS s) { outtext(x, y, ps_z(s), col, tsize); }
int g_width(PS s) { return s[0] * 8 * tsize; }
void g_out(PS s) { g_text(px, py, s); px = px + g_width(s); }
