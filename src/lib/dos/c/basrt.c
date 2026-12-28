/* What BASIC programs need while they run. Part of Benchtop's DOS Workshop (MIT). */
#include "basrt.h"
#include <time.h>
#include <stdarg.h>

int bl = 0, b_top = 0, b_stmt = 0, b_failed = 0;
int b_handler = 0, b_errno = 0, b_erl = 0;
int b_argc = 0; char **b_argv = 0;
jmp_buf b_jump;
int __gmode(void);
void __mix(int how);
static int inerr = 0;       /* an error is being handled */
static int playing = 0;     /* notes wait to be played in the background */
static void music(void);
static void closeall(void);

/* ---------------------------------------------------------------------- errors -- */

static char *why(int n)
{
  switch (n) {
    case 3: return "RETURN without GOSUB"; case 4: return "Out of DATA"; case 5: return "Illegal function call"; case 6: return "Overflow";
    case 7: return "Out of memory"; case 9: return "Subscript out of range"; case 10: return "Array declared twice"; case 11: return "Division by zero"; case 13: return "Type mismatch";
    case 14: return "Out of string space"; case 20: return "RESUME without error"; case 52: return "Bad file name or number"; case 53: return "File not found"; case 54: return "Bad file mode";
    case 55: return "File already open"; case 61: return "Disk full"; case 62: return "Input past end of file"; case 75: return "Path or file cannot be used"; case 76: return "Path not found";
  }
  return "Error";
}
void b_end(int code)
{
  closeall();
  while (playing) music();
  nosound();
  fflush(stdout);
  /* A picture stays until a key is pressed. */
  if (__gmode() != 3) { if (!code) while (kbhit()) getch(); getch(); setmode(3); }
  else if (__crt) cursor(1);
  exit(code);
}
void b_err(int n)
{
  char b[90];
  b_errno = n; b_erl = bl;
  if (b_handler && !inerr) { inerr = 1; b_failed = b_stmt; longjmp(b_jump, 1); }
  sprintf(b, "\n%s in line %d.\n", why(n), bl);
  if (__crt) cputs(b); else { fflush(stdout); fputs(b, stdout); }
  b_end(1);
}
int __resume(void) { int was = inerr; if (!was) b_err(20); inerr = 0; return was; }

/* --------------------------------------------------------------------- strings -- */

static BS temps[400];
BS bs_new(int n)
{
  BS s;
  if (b_top >= 400) b_err(14);
  if (n > 65000) b_err(14);
  s = malloc(n + 6);
  if (!s) b_err(14);
  s->n = n;
  temps[b_top++] = s;
  return s;
}
void b_free(int mark) { while (b_top > mark) free(temps[--b_top]); }
int b_ok(int mark, int v) { b_free(mark); return v; }
int bs_len(BS s) { return s ? s->n : 0; }
void bs_let(BS *v, BS s)
{
  int n = bs_len(s);
  BS d;
  if (*v == s) return;
  /* What was made last belongs to nobody else: it need not be copied. */
  if (b_top && temps[b_top - 1] == s) { b_top--; if (*v) free(*v); *v = s; return; }
  if (*v && (*v)->n == n) { memmove((*v)->s, s->s, n); return; }
  d = malloc(n + 6);
  if (!d) b_err(14);
  d->n = n;
  if (n) memcpy(d->s, s->s, n);
  if (*v) free(*v);
  *v = d;
}
void bs_give(BS s) { if (b_top >= 400) b_err(14); temps[b_top++] = s; }
/* The result of a function leaves it as a string of the statement that called it. */
BS bs_out(BS *v) { BS s = *v; if (!s) return bs_new(0); *v = 0; bs_give(s); return s; }
void bs_drop(BS *v) { if (*v) free(*v); *v = 0; }
void bs_swap(BS *a, BS *b) { BS t = *a; *a = *b; *b = t; }
BS bs_of(char *p, int n) { BS s = bs_new(n); memcpy(s->s, p, n); return s; }
/* Into a place of fixed length: from 0 left, 1 right */
void bs_fix(char *d, int n, BS s, int from)
{
  int m = bs_len(s);
  if (m > n) m = n;
  if (m) memmove(from ? d + n - m : d, s->s, m);
  if (from) memset(d, ' ', n - m); else memset(d + m, ' ', n - m);
}
void bs_set(BS *v, BS s, int from) { BS t = bs_new(bs_len(*v)); bs_fix(t->s, t->n, s, from); bs_let(v, t); }
BS bs_cat(BS a, BS b)
{
  int n = bs_len(a), m = bs_len(b);
  BS s = bs_new(n + m);
  if (n) memcpy(s->s, a->s, n);
  if (m) memcpy(s->s + n, b->s, m);
  return s;
}
int bs_cmp(BS a, BS b)
{
  int n = bs_len(a), m = bs_len(b), i, l = n < m ? n : m;
  for (i = 0; i < l; i++) if (a->s[i] != b->s[i]) return (a->s[i] & 255) < (b->s[i] & 255) ? -1 : 1;
  return n == m ? 0 : n < m ? -1 : 1;
}
BS bs_mid(BS s, int from, int n)
{
  int len = bs_len(s);
  BS d;
  if (from < 1 || n < 0) b_err(5);
  if (from > len) return bs_new(0);
  if (n > len - from + 1) n = len - from + 1;
  d = bs_new(n);
  memcpy(d->s, s->s + from - 1, n);
  return d;
}
BS bs_left(BS s, int n) { return bs_mid(s, 1, n); }
BS bs_right(BS s, int n) { int len = bs_len(s); if (n < 0) b_err(5); return n >= len ? bs_mid(s, 1, len) : bs_mid(s, len - n + 1, n); }
void bs_midf(char *d, int len, int from, int n, BS s)
{
  if (from < 1 || from > len || n < 0) b_err(5);
  if (n > bs_len(s)) n = bs_len(s);
  if (n > len - from + 1) n = len - from + 1;
  if (n) memmove(d + from - 1, s->s, n);
}
void bs_mids(BS *v, int from, int n, BS s) { bs_midf(*v ? (*v)->s : 0, bs_len(*v), from, n, s); }
int bs_asc(BS s) { if (!bs_len(s)) b_err(5); return s->s[0] & 255; }
BS bs_chr(int c) { BS s; if (c < 0 || c > 255) b_err(5); s = bs_new(1); s->s[0] = c; return s; }
int bs_instr(int from, BS s, BS t)
{
  int n = bs_len(s), m = bs_len(t), i;
  if (from < 1) b_err(5);
  if (!m) return from <= n ? from : 0;
  for (i = from - 1; i + m <= n; i++) if (s->s[i] == t->s[0] && !memcmp(s->s + i, t->s, m)) return i + 1;
  return 0;
}
BS bs_case(BS s, int up) { BS d = bs_mid(s, 1, bs_len(s)); int i; for (i = 0; i < d->n; i++) d->s[i] = up ? toupper(d->s[i] & 255) : tolower(d->s[i] & 255); return d; }
BS bs_trim(BS s, int left)
{
  int a = 0, n = bs_len(s);
  if (left) while (a < n && s->s[a] == ' ') a++;
  else while (n > 0 && s->s[n - 1] == ' ') n--;
  return n > a ? bs_mid(s, a + 1, n - a) : bs_new(0);
}
BS bs_fill(int n, int c) { BS s; if (n < 0) b_err(5); s = bs_new(n); memset(s->s, c, n); return s; }
char *bs_z(BS s) { static char z[4][260]; static int k = 0; int n = bs_len(s); if (n > 255) n = 255; k = (k + 1) & 3; if (n) memcpy(z[k], s->s, n); z[k][n] = 0; return z[k]; }
static BS ofz(char *z) { return bs_of(z, strlen(z)); }
BS bs_mk(void *p, int n) { return bs_of(p, n); }
int bs_cv(BS s, int n) { int v = 0; if (bs_len(s) < n) b_err(5); memcpy(&v, s->s, n); return n == 2 ? (v << 16) >> 16 : v; }
float bs_cvs(BS s) { float v; if (bs_len(s) < 4) b_err(5); memcpy(&v, s->s, 4); return v; }

/* Up to seven digits; a power of ten only where the plain number would be longer. */
static char *numeral(float v)
{
  static char b[40];
  char d[24], *p = b;
  int e, n, i;
  if (v == 0.0f) return "0";
  sprintf(d, "%.6E", v < 0.0f ? -v : v);
  if (d[1] != '.') return "?";
  e = atoi(d + 9);
  d[1] = d[0];
  d[8] = 0;
  for (n = 7; n > 1 && d[n] == '0'; n--);
  if (v < 0.0f) *p++ = '-';
  if (e >= 0 && e < 7) {
    for (i = 1; i <= n || i <= e + 1; i++) { if (i == e + 2) *p++ = '.'; *p++ = i <= n ? d[i] : '0'; }
  } else if (e < 0 && n - e - 1 <= 7) {
    *p++ = '.';
    for (i = -1; i > e; i--) *p++ = '0';
    for (i = 1; i <= n; i++) *p++ = d[i];
  } else {
    *p++ = d[1];
    if (n > 1) *p++ = '.';
    for (i = 2; i <= n; i++) *p++ = d[i];
    sprintf(p, "E%c%02d", e < 0 ? '-' : '+', abs(e));
    return b;
  }
  *p = 0;
  return b;
}
static char *spaced(char *z) { static char b[48]; if (*z == '-') return z; b[0] = ' '; strcpy(b + 1, z); return b; }
BS bs_i(int v) { char b[16]; sprintf(b, "%d", v); return ofz(spaced(b)); }
BS bs_f(float v) { return ofz(spaced(numeral(v))); }
BS bs_radix(int v, int bits)
{
  char b[40];
  int i = 39;
  unsigned u = v;
  /* Small negative numbers show 16 bits, as INTEGER has them. */
  if (v < 0 && v >= -32768) u = u & 0xffff;
  b[i] = 0;
  do { b[--i] = "0123456789ABCDEF"[u & ((1 << bits) - 1)]; u = u >> bits; } while (u);
  return ofz(b + i);
}
float bs_val(BS s)
{
  char b[80], *p = b;
  int i, n = bs_len(s), k = 0;
  for (i = 0; i < n && k < 78; i++) if (s->s[i] != ' ') b[k++] = s->s[i] == 'D' || s->s[i] == 'd' ? 'E' : s->s[i];
  b[k] = 0;
  if (*p == '&') return (float)(int)strtoul(p + 2, 0, toupper(p[1]) == 'H' ? 16 : 8);
  if (!isdigit(*p & 255) && *p != '.' && *p != '-' && *p != '+') return 0.0f;
  return strtod(p, 0);
}

/* --------------------------------------------------------------------- numbers -- */

int b_cint(float v)
{
  float f;
  int n;
  if (v >= 2147483647.0f || v < -2147483648.0f) b_err(6);
  f = floor(v); n = (int)f; f = v - f;
  return f > 0.5f ? n + 1 : f < 0.5f ? n : (n & 1) ? n + 1 : n;
}
float b_fix(float v) { return v < 0.0f ? ceil(v) : floor(v); }
int b_sgn(float v) { return v > 0.0f ? 1 : v < 0.0f ? -1 : 0; }
float b_div(float a, float b) { if (b == 0.0f) b_err(11); return a / b; }
int b_idiv(int a, int b) { if (!b) b_err(11); return a / b; }
int b_mod(int a, int b) { if (!b) b_err(11); return a % b; }
float b_pow(float a, float b)
{
  int n = (int)b, i;
  float r = 1.0f;
  if ((float)n == b && n >= 0 && n <= 32) { for (i = 0; i < n; i++) r = r * a; return r; }
  if (a == 0.0f && b < 0.0f) b_err(11);
  if (a < 0.0f && (float)n != b) b_err(5);
  return pow(a, b);
}
float b_sqr(float v) { if (v < 0.0f) b_err(5); return sqrt(v); }
float b_log(float v) { if (v <= 0.0f) b_err(5); return log(v); }
/* The same row of numbers as QBasic gives. */
static unsigned seed = 327680;
float b_rnd(float v)
{
  if (v < 0.0f) { memcpy(&seed, &v, 4); seed = (seed + (seed >> 24)) & 0xffffff; }
  if (v != 0.0f) seed = (seed * 16598013u + 12820163u) & 0xffffff;
  return (float)(int)seed / 16777216.0f;
}
void b_randomize(float v) { unsigned u; memcpy(&u, &v, 4); seed = ((u ^ (u >> 16)) & 0xffff) << 8 | (seed & 255); }
void b_swap(void *a, void *b, int n) { char *p = a, *q = b; int t; while (n-- > 0) { t = *p; *p++ = *q; *q++ = t; } }

/* ---------------------------------------------------------------------- arrays -- */

void b_erase(struct BArr *a)
{
  int i, n = 1;
  if (!a->d) return;
  if (a->str) { for (i = 0; i < a->dims; i++) n = n * a->n[i]; for (i = 0; i < n; i++) bs_drop((BS *)a->d + i); }
  free(a->d);
  a->d = 0;
}
void b_dim(struct BArr *a, int size, int str, int keep, int dims, ...)
{
  struct BArr old;
  va_list v;
  int i, n = size, hi;
  char *d;
  old = *a;
  va_start(v, dims);
  for (i = 0; i < dims; i++) {
    a->lo[i] = va_arg(v, int);
    hi = va_arg(v, int);
    if (hi < a->lo[i]) { *a = old; b_err(9); }
    a->n[i] = hi - a->lo[i] + 1;
    n = n * a->n[i];
    if (n > 640000 || n < 0) { *a = old; b_err(7); }
  }
  va_end(v);
  a->size = size; a->str = str; a->dims = dims;
  if (!keep) { b_erase(&old); }
  d = calloc(n, 1);
  if (!d) { a->d = 0; b_err(7); }
  if (keep && old.d) {
    /* What fits stays: with one dimension by its numbers, with more only the last may change. */
    int was = size, now = n;
    for (i = 0; i < old.dims; i++) was = was * old.n[i];
    if (dims == 1 && old.dims == 1) {
      for (i = old.lo[0]; i < old.lo[0] + old.n[0]; i++)
        if (i >= a->lo[0] && i < a->lo[0] + a->n[0]) memcpy(d + (i - a->lo[0]) * size, old.d + (i - old.lo[0]) * size, size);
        else if (str) bs_drop((BS *)old.d + (i - old.lo[0]));
    } else {
      memcpy(d, old.d, was < now ? was : now);
      if (str) for (i = now; i < was; i = i + size) bs_drop((BS *)(old.d + i));
    }
    free(old.d);
  }
  a->d = d;
}
char *b_a1(struct BArr *a, int i)
{
  i = i - a->lo[0];
  if ((unsigned)i >= (unsigned)a->n[0] || !a->d || a->dims != 1) b_err(9);
  return a->d + i * a->size;
}
char *b_a2(struct BArr *a, int i, int j)
{
  i = i - a->lo[0]; j = j - a->lo[1];
  if ((unsigned)i >= (unsigned)a->n[0] || (unsigned)j >= (unsigned)a->n[1] || !a->d || a->dims != 2) b_err(9);
  return a->d + (j * a->n[0] + i) * a->size;
}
char *b_an(struct BArr *a, int dims, ...)
{
  va_list v;
  int i, k, at = 0, by = 1;
  if (!a->d || a->dims != dims) b_err(9);
  va_start(v, dims);
  for (i = 0; i < dims; i++) {
    k = va_arg(v, int) - a->lo[i];
    if ((unsigned)k >= (unsigned)a->n[i]) b_err(9);
    at = at + k * by;
    by = by * a->n[i];
  }
  va_end(v);
  return a->d + at * a->size;
}
int b_bound(struct BArr *a, int dim, int upper) { if (dim < 1 || dim > a->dims || !a->d) b_err(9); return a->lo[dim - 1] + (upper ? a->n[dim - 1] - 1 : 0); }

/* ----------------------------------------------------------------------- files -- */

struct BFile { FILE *f; int mode; int rec; int col; };
static struct BFile files[16];
enum { IN = 1, OUT, APPEND, BINARY, RANDOM };
static struct BFile *file(int n, int mode)
{
  if (n < 1 || n > 15 || !files[n].f) b_err(52);
  if (mode == IN && files[n].mode != IN && files[n].mode != BINARY) b_err(54);
  if (mode == OUT && files[n].mode == IN) b_err(54);
  return &files[n];
}
void bf_open(BS name, int mode, int n, int record)
{
  char *z = bs_z(name);
  FILE *f;
  if (n < 1 || n > 15) b_err(52);
  if (files[n].f) b_err(55);
  f = fopen(z, mode == IN ? "rb" : mode == OUT ? "wb" : mode == APPEND ? "ab" : "r+b");
  if (!f && mode >= BINARY) f = fopen(z, "w+b");
  if (!f) b_err(mode == IN ? 53 : 75);
  files[n].f = f; files[n].mode = mode; files[n].rec = record; files[n].col = 0;
}
void bf_close(int n) { if (!n) { closeall(); return; } if (n > 0 && n < 16 && files[n].f) { fclose(files[n].f); files[n].f = 0; } }
static void closeall(void) { int i; for (i = 1; i < 16; i++) if (files[i].f) bf_close(i); }
int bf_free(void) { int i; for (i = 1; i < 16; i++) if (!files[i].f) return i; b_err(67); return 0; }
static int peekc(FILE *f) { int c = fgetc(f); if (c != EOF) ungetc(c, f); return c; }
int bf_lof(int n)
{
  struct BFile *t = file(n, 0);
  int at = ftell(t->f), len;
  fseek(t->f, 0, SEEK_END); len = ftell(t->f); fseek(t->f, at, SEEK_SET);
  return len;
}
int bf_eof(int n)
{
  struct BFile *t = file(n, 0);
  int c;
  if (t->mode >= BINARY) return -(ftell(t->f) >= bf_lof(n));
  if (t->mode != IN) b_err(54);
  c = peekc(t->f);
  return -(c == EOF || c == 26);
}
int bf_loc(int n, int seek)
{
  struct BFile *t = file(n, 0);
  int at = ftell(t->f);
  if (t->mode == RANDOM) at = at / t->rec;
  else if (t->mode != BINARY && !seek) return at / 128 + 1;
  return seek ? at + 1 : at;
}
void bf_seek(int n, int at) { struct BFile *t = file(n, 0); if (at < 1) b_err(63); fseek(t->f, t->mode == RANDOM ? (at - 1) * t->rec : at - 1, SEEK_SET); }
static struct BFile *place(int n, int at)
{
  struct BFile *t = file(n, 0);
  if (t->mode < BINARY) b_err(54);
  if (at) bf_seek(n, at); else fseek(t->f, 0, SEEK_CUR);
  return t;
}
/* A record is as long as LEN says, however much of it is used. */
static void rest(struct BFile *t, int from) { if (t->mode == RANDOM) fseek(t->f, from + t->rec, SEEK_SET); }
void bf_get(int n, int at, void *p, int len) { struct BFile *t = place(n, at); int from = ftell(t->f), k = fread(p, 1, len, t->f); if (k < len) memset((char *)p + k, 0, len - k); rest(t, from); }
void bf_gets(int n, int at, BS *v)
{
  struct BFile *t = place(n, at);
  int from = ftell(t->f), len = bs_len(*v), a, b;
  BS s;
  if (t->mode == RANDOM) { a = fgetc(t->f); b = fgetc(t->f); len = a < 0 || b < 0 ? 0 : a | (b << 8); if (len > t->rec) len = t->rec; }
  s = bs_new(len);
  a = fread(s->s, 1, len, t->f);
  if (a < len) memset(s->s + a, 0, len - a);
  bs_let(v, s);
  rest(t, from);
}
void bf_put(int n, int at, void *p, int len)
{
  struct BFile *t = place(n, at);
  int from = ftell(t->f);
  if (t->mode == RANDOM && len > t->rec) b_err(59);
  if (fwrite(p, 1, len, t->f) != len) b_err(61);
  if (t->mode == RANDOM) for (; len < t->rec; len++) fputc(0, t->f);
  rest(t, from);
}
void bf_puts(int n, int at, BS s)
{
  struct BFile *t = place(n, at);
  int len = bs_len(s), from = ftell(t->f), k = len;
  if (t->mode == RANDOM) { if (len + 2 > t->rec) b_err(59); fputc(len & 255, t->f); fputc(len >> 8, t->f); k = len + 2; }
  if (len && fwrite(s->s, 1, len, t->f) != len) b_err(61);
  if (t->mode == RANDOM) for (; k < t->rec; k++) fputc(0, t->f);
  rest(t, from);
}
void bf_kill(BS name) { if (remove(bs_z(name))) b_err(53); }
void bf_name(BS from, BS to) { if (rename(bs_z(from), bs_z(to))) b_err(53); }
static struct regs R;
static int dos(int ax, void *p) { unsigned a = (unsigned)p; memset(&R, 0, sizeof R); R.ax = ax; R.ds = a >> 4; R.dx = a & 15; intr(0x21, &R); return R.flags & 1; }
void bf_dir(int what, BS name) { if (dos(what == 0 ? 0x3900 : what == 1 ? 0x3A00 : 0x3B00, bs_z(name))) b_err(76); }
void bf_files(BS mask)
{
  static char found[64];
  int n = 0, more;
  char line[24];
  dos(0x1A00, found);
  { char *z = bs_len(mask) ? bs_z(mask) : "*.*"; unsigned a = (unsigned)z; memset(&R, 0, sizeof R); R.ax = 0x4E00; R.cx = 0x10; R.ds = a >> 4; R.dx = a & 15; intr(0x21, &R); }
  if (R.flags & 1) b_err(53);
  do {
    sprintf(line, "%-12s%s", found + 30, found[21] & 16 ? "<DIR> " : "      ");
    bp_s(ofz(line)); b_free(b_top - 1);
    if (++n % 4 == 0) bp_nl();
    memset(&R, 0, sizeof R); R.ax = 0x4F00; intr(0x21, &R);
    more = !(R.flags & 1);
  } while (more);
  if (n % 4) bp_nl();
}

/* --------------------------------------------------------------------- writing -- */

void __put(int c);
static int channel = 0, col = 0;
void bp_to(int n) { if (n) file(n, OUT); channel = n; if (playing) music(); }
static int *column(void) { if (channel) return &files[channel].col; if (__crt) col = wherex() - 1; return &col; }
static void put(int c)
{
  int *k = column();
  if (channel) { if (fputc(c, files[channel].f) == EOF) b_err(61); }
  else __put(c);
  *k = c == 10 || c == 13 ? 0 : *k + 1;
}
static void puts2(char *p, int n)
{
  /* A piece that does not fit goes onto the next line. */
  if (!channel && __crt && n <= screenwidth() && *column() && *column() + n > screenwidth()) bp_nl();
  while (n-- > 0) put(*p++);
}
void bp_s(BS s) { int n = bs_len(s); if (n) puts2(s->s, n); }
void bp_i(int v) { char b[20]; sprintf(b, "%s%d ", v < 0 ? "" : " ", v); puts2(b, strlen(b)); }
void bp_f(float v) { char *z = spaced(numeral(v)); puts2(z, strlen(z)); put(' '); }
void bp_nl(void)
{
  if (channel) { put(13); put(10); return; }
  if (__crt) put(13);
  put(10);
}
void bp_zone(void) { int c = *column(); if (!channel && __crt && c / 14 * 14 + 28 > screenwidth()) { bp_nl(); return; } do put(' '); while (++c % 14); }
void bp_tab(int n) { int c = *column(); if (n < 1) n = 1; if (c >= n) { bp_nl(); c = 0; } while (c++ < n - 1) put(' '); }
void bp_spc(int n) { while (n-- > 0) put(' '); }
void bw_raw(int c) { put(c); }
void bw_s(BS s) { put('"'); if (bs_len(s)) puts2(s->s, s->n); put('"'); }
void bw_i(int v) { char b[16]; sprintf(b, "%d", v); puts2(b, strlen(b)); }
void bw_f(float v) { char *z = numeral(v); puts2(z, strlen(z)); }

/* PRINT USING */
static BS form = 0;
static int fat = 0, fused = 0;
static int isnum(int i)
{
  char *p = form->s + i;
  int left = form->n - i;
  if (*p == '#') return 1;
  if (left > 1 && (*p == '.' || *p == '+') && (p[1] == '#' || (*p == '+' && (p[1] == '$' || p[1] == '*' || p[1] == '.')))) return 1;
  return left > 1 && ((*p == '*' && p[1] == '*') || (*p == '$' && p[1] == '$'));
}
/* What stands between the fields is written as it is. */
static int upto(void)
{
  int c;
  while (fat < form->n) {
    c = form->s[fat];
    if (isnum(fat) || c == '!' || c == '&') return 1;
    if (c == '\\') { int i = fat + 1; while (i < form->n && form->s[i] == ' ') i++; if (i < form->n && form->s[i] == '\\') return 1; }
    if (c == '_' && fat + 1 < form->n) fat++;
    put(form->s[fat++]);
  }
  return 0;
}
static int field(void)
{
  if (upto()) { fused = 1; return 1; }
  if (!fused) b_err(5);
  fat = 0;
  return upto();
}
void bu_start(BS f) { bs_let(&form, f); if (!bs_len(form)) b_err(5); fat = 0; fused = 0; }
void bu_end(void) { if (fused) upto(); }
/* As many digits after the point as are wanted; a half goes up. */
static void rounded(char *b, float v, int after)
{
  char *p, *q;
  sprintf(b, "%.26f", v);
  for (p = b; *p != '.'; p++);
  q = p + after + 1;
  if (*q >= '5') {
    char *k = q - 1;
    for (;;) {
      if (k < b) { memmove(b + 1, b, q - b); b[0] = '1'; q++; break; }
      if (*k == '.') { k--; continue; }
      if (*k == '9') { *k = '0'; k--; continue; }
      *k = *k + 1;
      break;
    }
  }
  *q = 0;
  if (!after) q[-1] = 0;
}
static void number(int isint, int iv, float v)
{
  char b[70], o[90];
  int before = 0, after = -1, commas = 0, plus = 0, tail = 0, star = 0, dollar = 0, power = 0, neg, n, k, i, e = 0;
  char *p;
  if (!field()) return;
  if (!isnum(fat)) b_err(13);
  if (form->s[fat] == '+') { plus = 1; fat++; before++; }
  if (fat + 1 < form->n && form->s[fat] == '*' && form->s[fat + 1] == '*') { star = 1; before = before + 2; fat = fat + 2; if (fat < form->n && form->s[fat] == '$') { dollar = 1; before++; fat++; } }
  else if (fat + 1 < form->n && form->s[fat] == '$' && form->s[fat + 1] == '$') { dollar = 1; before = before + 2; fat = fat + 2; }
  for (; fat < form->n && (form->s[fat] == '#' || form->s[fat] == ','); fat++) { before++; if (form->s[fat] == ',') commas = 1; }
  if (fat < form->n && form->s[fat] == '.') { fat++; for (after = 0; fat < form->n && form->s[fat] == '#'; fat++) after++; }
  if (fat + 3 < form->n && !memcmp(form->s + fat, "^^^^", 4)) { power = 1; fat = fat + 4; }
  if (fat < form->n && !plus && (form->s[fat] == '+' || form->s[fat] == '-')) { tail = form->s[fat]; fat++; }
  neg = isint ? iv < 0 : v < 0.0f;
  if (neg) { iv = -iv; v = -v; }
  if (power) {
    int whole = before - (plus || tail ? 0 : 1);
    if (whole < 1) whole = 1;
    if (isint) v = iv;
    if (v != 0.0f) { while (v >= b_pow(10.0f, whole)) { v = v / 10.0f; e++; } while (v < b_pow(10.0f, whole - 1)) { v = v * 10.0f; e--; } }
    rounded(b, v, after < 0 ? 0 : after);
    sprintf(b + strlen(b), "E%c%02d", e < 0 ? '-' : '+', abs(e));
  } else if (isint) { sprintf(b, "%d", iv); if (after > 0) { k = strlen(b); b[k++] = '.'; for (i = 0; i < after && k < 60; i++) b[k++] = '0'; b[k] = 0; } }
  else rounded(b, v, after < 0 ? 0 : after > 24 ? 24 : after);
  if (after == 0) strcat(b, ".");
  if (commas) {
    for (n = 0; b[n] && b[n] != '.'; n++);
    for (i = n - 3; i > 0; i = i - 3) { memmove(b + i + 1, b + i, strlen(b + i) + 1); b[i] = ','; }
  }
  p = b;
  n = before + (after >= 0 ? after + 1 : 0) + (power ? 4 : 0);
  if (*p == '0' && p[1] == '.' && strlen(b) + (neg && !tail) + dollar > n) p++;
  sprintf(o, "%s%s%s", tail ? "" : neg ? "-" : plus ? "+" : "", dollar ? "$" : "", p);
  k = strlen(o);
  if (k > n) put('%');
  for (i = k; i < n; i++) put(star ? '*' : ' ');
  for (i = 0; i < k; i++) put(o[i]);
  if (tail) put(neg ? '-' : tail == '+' ? '+' : ' ');
}
void bu_i(int v) { number(1, v, 0.0f); }
void bu_f(float v) { number(0, 0, v); }
void bu_s(BS s)
{
  int c, n, i;
  if (!field()) return;
  c = form->s[fat++];
  if (c == '&') { bp_s(s); return; }
  n = 1;
  if (c == '\\') { while (form->s[fat] == ' ') { fat++; n++; } fat++; n++; }
  else if (c != '!') b_err(13);
  for (i = 0; i < n; i++) put(i < bs_len(s) ? s->s[i] : ' ');
}

/* --------------------------------------------------------------------- reading -- */

/* The pen of the screen is hidden while the program writes, as QBasic does it. */
static int hidden = 0;
static void hide(void) { if (!hidden) { hidden = 1; cursor(0); } }

static char typed[260];
static int tat = 0, from = 0, bad = 0, asked = 0;
static char prompt[82];
static int ask2 = 0;
/* A line from the keyboard: through DOS as long as the program does not use the screen itself. */
static void readline(void)
{
  int c, n = 0;
  if (!__crt) {
    fflush(stdout);
    while ((c = getchar()) != EOF && c != 10) if (n < 255 && c != 13) typed[n++] = c;
    if (c == EOF && !n) b_err(62);
    typed[n] = 0; col = 0;
    return;
  }
  cursor(1);
  hidden = 0;
  for (;;) {
    while (!kbhit()) if (playing) music();
    c = getch();
    if (!c) { getch(); continue; }
    if (c == 3) b_end(0);
    if (c == 13) break;
    if (c == 8) { if (n) { n--; cputs("\b \b"); } }
    else if (c >= 32 && n < 254) { typed[n++] = c; cputch(c); }
  }
  typed[n] = 0;
  cputch(13); cputch(10);
  if (__gmode() == 3) hide();
}
void bi_ask(BS p, int question)
{
  int n = bs_len(p);
  if (n > 80) n = 80;
  if (n) memcpy(prompt, p->s, n);
  prompt[n] = 0;
  ask2 = question; from = 0; bad = 0; asked = 0; tat = 0;
  channel = 0;
  puts2(prompt, n);
  if (question) puts2("? ", 2);
  readline();
}
void bi_from(int n) { file(n, IN); from = n; bad = 0; }
/* One value: from the line that was typed, or from the file. */
static char *value(int text)
{
  static char w[260];
  int n = 0, c;
  if (!from) {
    if (asked && typed[tat] != ',') { bad = 1; return ""; }
    if (asked) tat++;
    asked++;
    while (typed[tat] == ' ') tat++;
    if (typed[tat] == '"') { tat++; while (typed[tat] && typed[tat] != '"') w[n++] = typed[tat++]; if (typed[tat]) tat++; while (typed[tat] == ' ') tat++; }
    else { while (typed[tat] && typed[tat] != ',') w[n++] = typed[tat++]; while (n && w[n - 1] == ' ') n--; }
    w[n] = 0;
    return w;
  }
  {
    FILE *f = files[from].f;
    while ((c = fgetc(f)) == ' ' || c == 13 || c == 10 || c == 9);
    if (c == EOF || c == 26) b_err(62);
    if (text && c == '"') { while ((c = fgetc(f)) != EOF && c != '"') if (n < 255) w[n++] = c; c = fgetc(f); }
    else for (; c != EOF && c != ',' && c != 13 && c != 10 && (text || c != ' '); c = fgetc(f)) if (n < 255) w[n++] = c;
    if (c == ' ') { while ((c = peekc(f)) == ' ') fgetc(f); if (c == ',' || c == 13) { c = fgetc(f); } }
    if (c == 13 && peekc(f) == 10) fgetc(f);
    w[n] = 0;
    return w;
  }
}
static float read(char *w)
{
  char *e;
  float v;
  if (!*w) return 0.0f;
  if (*w == '&') { BS s = ofz(w); v = bs_val(s); b_free(b_top - 1); return v; }
  v = strtod(w, &e);
  if (*e == '!' || *e == '#' || *e == '%' || *e == '&') e++;
  if (*e && !from) bad = 1;
  return v;
}
int bi_i(void) { char *w = value(0), *e; int v; if (!*w) return 0; v = strtol(w, &e, 10); return *e ? b_cint(read(w)) : v; }
float bi_f(void) { return read(value(0)); }
BS bi_s(void) { return ofz(value(1)); }
int bi_redo(void)
{
  if (from) return 0;
  if (typed[tat]) bad = 1;
  if (!bad) return 0;
  puts2("Redo from start", 15); bp_nl();
  bi_ask(ofz(prompt), ask2);
  b_free(b_top - 1);
  return 1;
}
BS bi_line(int n, BS p)
{
  static char w[1024];
  int c, k = 0;
  if (!n) { bi_ask(p, 0); return ofz(typed); }
  file(n, IN);
  c = fgetc(files[n].f);
  if (c == EOF || c == 26) b_err(62);
  for (; c != EOF && c != 13 && c != 10; c = fgetc(files[n].f)) if (k < 1023) w[k++] = c;
  if (c == 13 && peekc(files[n].f) == 10) fgetc(files[n].f);
  return bs_of(w, k);
}
BS b_inkey(void)
{
  BS s;
  int c;
  if (playing) music();
  if (!kbhit()) return bs_new(0);
  c = getch();
  if (c) return bs_chr(c);
  s = bs_new(2); s->s[0] = 0; s->s[1] = getch();
  return s;
}
BS b_input(int n, int ch)
{
  BS s;
  int i, c;
  if (n < 0) b_err(5);
  s = bs_new(n);
  if (ch) { file(ch, IN); if (fread(s->s, 1, n, files[ch].f) != n) b_err(62); return s; }
  for (i = 0; i < n; i++) { while (!kbhit()) if (playing) music(); c = getch(); if (!c) getch(); s->s[i] = c; }
  return s;
}
static int dat = 0;
void bd_restore(int at) { dat = at; }
static char *next(void) { if (dat >= b_datas) b_err(4); return b_data[dat++]; }
float bd_f(void);
int bd_i(void) { char *w = next(), *e; int v = strtol(w, &e, 10); if (!*e) return v; dat--; return b_cint(bd_f()); }
float bd_f(void) { char *w = next(); BS s = ofz(w); float v = bs_val(s); b_free(b_top - 1); if (*w && v == 0.0f && !strchr("0123456789.+-& ", *w)) b_err(2); return v; }
BS bd_s(void) { return ofz(next()); }

/* ----------------------------------------------------------------- the machine -- */

static int segment = -1;
void b_seg(int s) { segment = s < 0 ? s : s & 0xffff; }
int b_peek(int at) { return peek(segment, at); }
void b_poke(int at, int v) { poke(segment, at, v); }
void b_wait(int port, int and, int xor) { while (!((inp(port) ^ xor) & and)); }
float b_timer(void) { if (playing) music(); return ticks() / 18.2065f; }
void b_sleep(float s)
{
  int until = ticks() + (int)(s * 18.2065f);
  fflush(stdout);
  while ((s <= 0.0f || ticks() < until) && !kbhit()) if (playing) music();
}
static BS now(char *form) { char b[24]; time_t t = time(0); strftime(b, sizeof b, form, localtime(&t)); return ofz(b); }
BS b_date(void) { return now("%m-%d-%Y"); }
BS b_time(void) { return now("%H:%M:%S"); }
BS b_command(void) { char b[130]; int i; b[0] = 0; for (i = 1; i < b_argc; i++) { if (strlen(b) + strlen(b_argv[i]) > 126) break; if (i > 1) strcat(b, " "); strcat(b, b_argv[i]); } { BS s = ofz(b); return bs_case(s, 1); } }
BS b_environ(BS name) { char *z = getenv(bs_z(name)); return ofz(z ? z : ""); }
/* CALL INTERRUPT: ax bx cx dx bp si di flags, and with INTERRUPTX ds es */
void b_interrupt(int n, short *in, short *out, int more)
{
  memset(&R, 0, sizeof R);
  R.ax = in[0]; R.bx = in[1]; R.cx = in[2]; R.dx = in[3]; R.si = in[5]; R.di = in[6];
  if (more) { R.ds = in[8]; R.es = in[9]; }
  intr(n, &R);
  out[0] = R.ax; out[1] = R.bx; out[2] = R.cx; out[3] = R.dx; out[4] = in[4]; out[5] = R.si; out[6] = R.di; out[7] = R.flags;
  if (more) { out[8] = R.ds; out[9] = R.es; }
}
int b_fre(void)
{
  int lo = 0, hi = 640 * 1024, mid;
  void *p;
  while (hi - lo > 256) { mid = (lo + hi) / 2; p = malloc(mid); if (p) { free(p); lo = mid; } else hi = mid; }
  return lo;
}

/* -------------------------------------------------------------------- pictures -- */

static int mode = 0, fore = 7, back = 0;
static float lx = 0.0f, ly = 0.0f;           /* the last point */
static int win = 0;                          /* WINDOW: 1 upwards, 2 downwards as on the screen */
static float wx, wy, wsx, wsy;
static int colour(int c) { if (c < 0) c = fore; return mode == 1 ? c & 3 : mode == 2 || mode == 11 ? c & 1 : c; }
int bg_fore(void) { return fore; }
void bg_screen(int m, int draw, int see)
{
  if (m >= 0 && m != mode) {
    static int modes[14] = { 3, 0x0D, 0x0E, -1, -1, -1, -1, 0x0D, 0x0E, 0x10, 0x10, 0x12, 0x12, 0x13 };
    if (m > 13 || modes[m] < 0) b_err(5);
    setmode(modes[m]);
    mode = m; win = 0;
    fore = m == 0 ? 7 : m == 1 ? 3 : m == 2 || m == 11 ? 1 : 15; back = 0;
    if (m == 1) { palette(1, 85, 255, 255); palette(2, 255, 85, 255); palette(3, 255, 255, 255); }
    if (m == 2 || m == 11) palette(1, 255, 255, 255);
    textcolor(fore); textbackground(0);
    lx = (maxx() + 1) / 2; ly = (maxy() + 1) / 2;
  }
  if (draw >= 0 || see >= 0) setpage(draw >= 0 ? draw : see, see);
}
void bg_width(int c, int l) { textsize(c > 0 ? c : 80, l); }
void bg_view(int top, int bottom) { if (!top) window(1, 1, 80, 25); else window(1, top, screenwidth(), bottom); }
void bg_cls(void) { if (playing) music(); if (!mode) { hide(); clrscr(); } else { clrscr(); lx = (maxx() + 1) / 2; ly = (maxy() + 1) / 2; } col = 0; }
void bg_locate(int row, int column, int cur)
{
  int x = wherex(), y = wherey();
  if (row == 0 || column == 0 || row > 50 || column > 80) b_err(5);
  if (!mode) hide();
  gotoxy(column > 0 ? column : x, row > 0 ? row : y);
  if (cur >= 0) cursor(cur);
}
void bg_color(int f, int b)
{
  if (mode == 1) {
    /* Here the first number is the background, the second one of two sets of three colours. */
    if (f >= 0) bg_palette(0, f);
    if (b >= 0) { palette(1, 85, 255, b & 1 ? 255 : 85); palette(2, 255, 85, b & 1 ? 255 : 85); palette(3, 255, 255, b & 1 ? 255 : 85); }
    return;
  }
  if (!mode) hide();
  if (f >= 0) { fore = f; textcolor(f); }
  if (b >= 0 && !mode) { back = b; textbackground(b); }
  if (b >= 0 && mode && mode < 11) bg_palette(0, b);
}
int bg_csrlin(void) { return wherey(); }
int bg_pos(void) { return __crt ? wherex() : col + 1; }
int bg_char(int row, int column, int what)
{
  int x = wherex(), y = wherey(), v;
  gotoxy(column, row);
  memset(&R, 0, sizeof R); R.ax = 0x800; intr(0x10, &R); v = what ? (R.ax >> 8) & 255 : R.ax & 255;
  gotoxy(x, y);
  return v;
}
void bg_window(int on, float x1, float y1, float x2, float y2)
{
  float t;
  win = on;
  if (!on) return;
  if (x1 == x2 || y1 == y2) b_err(5);
  if (x1 > x2) { t = x1; x1 = x2; x2 = t; }
  if (y1 > y2) { t = y1; y1 = y2; y2 = t; }
  wx = x1; wsx = maxx() / (x2 - x1);
  if (on == 1) { wy = y2; wsy = maxy() / (y1 - y2); } else { wy = y1; wsy = maxy() / (y2 - y1); }
}
static int sx(float x) { return b_cint(win ? (x - wx) * wsx : x); }
static int sy(float y) { return b_cint(win ? (y - wy) * wsy : y); }
static void go(int step, float x, float y) { if (!mode) b_err(5); if (playing) music(); if (step) { x = x + lx; y = y + ly; } lx = x; ly = y; }
void bg_pset(int step, float x, float y, int c) { go(step, x, y); putpixel(sx(lx), sy(ly), colour(c)); }
int bg_point(float x, float y) { return getpixel(sx(x), sy(y)); }
static void dashed(int x1, int y1, int x2, int y2, int c, int style)
{
  int dx = abs(x2 - x1), dy = -abs(y2 - y1), ax = x1 < x2 ? 1 : -1, ay = y1 < y2 ? 1 : -1, e = dx + dy, f, bit = 0x8000;
  for (;;) {
    if (style & bit) putpixel(x1, y1, c);
    bit = bit > 1 ? bit >> 1 : 0x8000;
    if (x1 == x2 && y1 == y2) return;
    f = e * 2;
    if (f >= dy) { e = e + dy; x1 = x1 + ax; }
    if (f <= dx) { e = e + dx; y1 = y1 + ay; }
  }
}
/* from: 0 the last point, 1 a point, 2 a step from the last one */
void bg_line(int from, float x1, float y1, int step, float x2, float y2, int c, int box, int style)
{
  int a, b, d, e;
  if (!from) { x1 = lx; y1 = ly; } else { go(from == 2, x1, y1); x1 = lx; y1 = ly; }
  go(step, x2, y2);
  a = sx(x1); b = sy(y1); d = sx(lx); e = sy(ly); c = colour(c);
  if (box == 2) bar(a, b, d, e, c);
  else if ((style & 0xffff) != 0xffff) {
    if (box) { dashed(a, b, d, b, c, style); dashed(d, b, d, e, c, style); dashed(a, e, d, e, c, style); dashed(a, b, a, e, c, style); }
    else dashed(a, b, d, e, c, style);
  } else if (box) rect(a, b, d, e, c);
  else line(a, b, d, e, c);
}
void bg_circle(int step, float x, float y, float r, int c, float from, float to, float aspect)
{
  int cx, cy, i, n, ax, ay, bx, by;
  float rx, ry, t, a, b;
  go(step, x, y);
  cx = sx(lx); cy = sy(ly); c = colour(c);
  rx = r * (win ? fabs(wsx) : 1.0f);
  /* A circle looks round on a screen of 4 to 3. */
  if (aspect <= 0.0f) aspect = 4.0f * (maxy() + 1) / (3.0f * (maxx() + 1));
  if (aspect <= 1.0f) ry = rx * aspect; else { ry = rx; rx = rx / aspect; }
  if (aspect == 1.0f && from == 0.0f && to >= 6.2831f) { circle(cx, cy, b_cint(rx), c); return; }
  if (from == 0.0f && to >= 6.2831f) { ellipse(cx, cy, b_cint(rx), b_cint(ry), c); return; }
  a = fabs(from); b = fabs(to);
  if (b < a) b = b + 6.2831853f;
  n = (int)((rx + ry) * (b - a) / 5.0f) + 8;
  if (n > 240) n = 240;
  for (i = 0; i <= n; i++) {
    t = a + (b - a) * i / n;
    bx = cx + b_cint(rx * cos(t)); by = cy - b_cint(ry * sin(t));
    if (i) line(ax, ay, bx, by, c);
    if (!i && from < 0.0f) line(cx, cy, bx, by, c);
    if (i == n && to < 0.0f) line(cx, cy, bx, by, c);
    ax = bx; ay = by;
  }
}
void bg_paint(int step, float x, float y, int c, int border) { go(step, x, y); c = colour(c); flood(sx(lx), sy(ly), c, border < 0 ? c : colour(border)); }
/* PALETTE: in the modes with 16 colours one of 64, else red + 256 green + 65536 blue, 0 to 63 each */
void bg_palette(int i, int c)
{
  int k;
  if (i < 0) { for (k = 0; k < 16; k++) bg_palette(k, -2 - k); return; }
  if (c < -1) { k = -2 - c; c = (k & 1 ? 0x2a0000 : 0) | (k & 2 ? (k == 6 ? 0x1500 : 0x2a00) : 0) | (k & 4 ? 0x2a : 0); if (k & 8) c = c + 0x151515; }
  else if (mode && mode < 9) { bg_palette(i, -2 - (c & 15)); return; }
  else if (mode == 9 || mode == 10 || !mode) {
    /* The 64 colours of an EGA: two bits for each of blue, green and red */
    k = c; c = 0;
    if (k & 1) c = c | 0x2a0000; if (k & 8) c = c + 0x150000;
    if (k & 2) c = c | 0x2a00; if (k & 16) c = c + 0x1500;
    if (k & 4) c = c | 0x2a; if (k & 32) c = c + 0x15;
  }
  palette(colour(i), (c & 63) << 2, ((c >> 8) & 63) << 2, ((c >> 16) & 63) << 2);
}
/* A piece of the picture in an array: its width and height, then one byte, or half a byte, for each point */
int b_room(struct BArr *a, char *at) { int i, n = a->size; for (i = 0; i < a->dims; i++) n = n * a->n[i]; return n - (at - a->d); }
static int rowof(int w) { return mode == 13 ? w : ((w + 7) >> 3) * (mode == 1 ? 2 : mode == 2 || mode == 11 ? 1 : 4); }
void bg_get(int step1, float x1, float y1, int step2, float x2, float y2, char *to, int room)
{
  int a, b, c, d, w, h, x, y, n, v, bits = mode == 13 ? 8 : mode == 1 ? 2 : mode == 2 || mode == 11 ? 1 : 4;
  short *head = (short *)to;
  go(step1, x1, y1); a = sx(lx); b = sy(ly);
  go(step2, x2, y2); c = sx(lx); d = sy(ly);
  if (a > c) { x = a; a = c; c = x; }
  if (b > d) { x = b; b = d; d = x; }
  if (a < 0 || b < 0 || c > maxx() || d > maxy()) b_err(5);
  w = c - a + 1; h = d - b + 1; n = rowof(w);
  if (4 + n * h > room) b_err(5);
  head[0] = mode == 13 ? w * 8 : w; head[1] = h;
  to = to + 4;
  for (y = 0; y < h; y++, to = to + n) {
    memset(to, 0, n);
    for (x = 0; x < w; x++) {
      v = getpixel(a + x, b + y);
      if (bits == 8) to[x] = v; else to[x * bits >> 3] = to[x * bits >> 3] | (v << (8 - bits - (x * bits & 7)));
    }
  }
}
void bg_put(int step, float x1, float y1, char *p, int how)
{
  int a, b, w, h, x, y, n, v, bits = mode == 13 ? 8 : mode == 1 ? 2 : mode == 2 || mode == 11 ? 1 : 4, mask = (1 << bits) - 1;
  short *head = (short *)p;
  go(step, x1, y1); a = sx(lx); b = sy(ly);
  w = mode == 13 ? head[0] >> 3 : head[0]; h = head[1]; n = rowof(w);
  if (w < 1 || h < 1 || w > 640 || h > 480 || a < 0 || b < 0 || a + w > maxx() + 1 || b + h > maxy() + 1) b_err(5);
  p = p + 4;
  /* The card itself mixes the dots with what is there; with 256 colours it is done here. */
  if (mode != 13 && how > 1) __mix(how == 2 ? 8 : how == 3 ? 16 : 24);
  for (y = 0; y < h; y++, p = p + n) {
    unsigned char *to = (unsigned char *)0xA0000 + (b + y) * 320 + a;
    if (mode == 13) switch (how) {
      case 0: memcpy(to, p, w); break;
      case 1: for (x = 0; x < w; x++) *to++ = ~p[x]; break;
      case 2: for (x = 0; x < w; x++, to++) *to = *to & p[x]; break;
      case 3: for (x = 0; x < w; x++, to++) *to = *to | p[x]; break;
      default: for (x = 0; x < w; x++, to++) if (p[x]) *to = *to ^ p[x];
    } else for (x = 0; x < w; x++) {
      v = ((p[x * bits >> 3] & 255) >> (8 - bits - (x * bits & 7))) & mask;
      if (how == 1) v = ~v & mask;
      if (v || how < 3) putpixel(a + x, b + y, v);
    }
  }
  if (mode != 13 && how > 1) __mix(0);
}
/* DRAW: a pen that is told where to go */
static float drawscale = 1.0f, turned = 0.0f;
void bg_draw(BS s)
{
  char *p = bs_z(s), *e;
  int c, n, b = 0, back2 = 0, rel, x, y;
  float dx, dy, ox, oy, k;
  go(1, 0.0f, 0.0f);
  while ((c = toupper(*p)) != 0) {
    p++;
    if (c == ' ' || c == ';' || c == '=') continue;
    if (c == 'B') { b = 1; continue; }
    if (c == 'N') { back2 = 1; continue; }
    if (c == 'M') {
      while (*p == ' ') p++;
      rel = *p == '+' || *p == '-';
      x = strtol(p, &e, 10); p = e; while (*p == ' ' || *p == ',') p++;
      y = strtol(p, &e, 10); p = e;
      ox = lx; oy = ly;
      if (rel) { lx = lx + x * drawscale; ly = ly + y * drawscale; } else { lx = x; ly = y; }
      if (!b) line(sx(ox), sy(oy), sx(lx), sy(ly), colour(-1));
      if (back2) { lx = ox; ly = oy; }
      b = 0; back2 = 0;
      continue;
    }
    if (c == 'T' && toupper(*p) == 'A') { p++; turned = strtol(p, &e, 10) * 0.01745329f; p = e; continue; }
    n = isdigit(*p & 255) || *p == '-' || *p == '+' ? strtol(p, &e, 10) : (e = p, 1);
    p = e;
    if (c == 'C') { fore = n; continue; }
    if (c == 'S') { drawscale = n / 4.0f; continue; }
    if (c == 'A') { turned = n * 1.5707963f; continue; }
    if (c == 'P') { while (*p == ' ' || *p == ',') p++; x = strtol(p, &e, 10); p = e; flood(sx(lx), sy(ly), colour(n), colour(x)); continue; }
    dx = 0.0f; dy = 0.0f; k = n * drawscale;
    if (c == 'U') dy = -k; else if (c == 'D') dy = k; else if (c == 'L') dx = -k; else if (c == 'R') dx = k;
    else if (c == 'E') { dx = k; dy = -k; } else if (c == 'F') { dx = k; dy = k; } else if (c == 'G') { dx = -k; dy = k; } else if (c == 'H') { dx = -k; dy = -k; }
    else b_err(5);
    if (turned != 0.0f) { k = dx * cos(turned) + dy * sin(turned); dy = dy * cos(turned) - dx * sin(turned); dx = k; }
    ox = lx; oy = ly; lx = lx + dx; ly = ly + dy;
    if (!b) line(sx(ox), sy(oy), sx(lx), sy(ly), colour(-1));
    if (back2) { lx = ox; ly = oy; }
    b = 0; back2 = 0;
  }
}

/* ----------------------------------------------------------------------- music -- */

/* Notes in the background wait here; the next one starts when the program next asks for a key, draws or writes. */
static short notes[256][2];
static int nin = 0, nout = 0, until = 0, behind = 0;
static void music(void)
{
  if (ticks() < until && until - ticks() < 2000) return;
  if (nin == nout) { nosound(); playing = 0; return; }
  if (notes[nout][0]) sound(notes[nout][0]); else nosound();
  until = ticks() + notes[nout][1];
  nout = (nout + 1) & 255;
}
static void note(int hz, float ms)
{
  if (behind) {
    int t = (int)(ms * 0.0182065f + 0.5f);
    while (((nin + 1) & 255) == nout) music();
    notes[nin][0] = hz; notes[nin][1] = t;
    nin = (nin + 1) & 255;
    if (!playing) { playing = 1; until = 0; }
    music();
    return;
  }
  while (playing) music();
  if (hz) sound(hz);
  delay((int)ms);
}
void bm_sound(float hz, float t) { if (hz != 0.0f && (hz < 37.0f || hz > 32767.0f)) b_err(5); if (t <= 0.0f) { nosound(); return; } note((int)hz, t * 54.925f); if (!behind) nosound(); }
void bm_beep(void) { bm_sound(800.0f, 4.0f); }
static int oct = 4, len0 = 4, tempo = 120, part = 7;
void bm_play(BS s)
{
  static int steps[7] = { 9, 11, 0, 2, 4, 5, 7 };
  static char all[1024];
  char *p = all, *e;
  int c, n, dots, i = bs_len(s);
  float ms, on;
  if (i > 1022) i = 1022;
  if (i) memcpy(all, s->s, i);
  all[i] = 0;
  while ((c = toupper(*p)) != 0) {
    p++;
    if (c == ' ' || c == ';') continue;
    if (c == '<') { if (oct > 0) oct--; continue; }
    if (c == '>') { if (oct < 6) oct++; continue; }
    if (c == 'M') { c = toupper(*p); if (c) p++; if (c == 'B') behind = 1; else if (c == 'F') behind = 0; else if (c == 'N') part = 7; else if (c == 'L') part = 8; else if (c == 'S') part = 6; else b_err(5); continue; }
    if (c >= 'A' && c <= 'G') {
      n = oct * 12 + steps[c - 'A'];
      if (*p == '#' || *p == '+') { n++; p++; } else if (*p == '-') { n--; p++; }
    } else if (c == 'P' || c == 'R') n = -1;
    else {
      while (*p == ' ' || *p == '=') p++;
      if (!isdigit(*p & 255)) b_err(5);
      n = strtol(p, &e, 10); p = e;
      if (c == 'O') { if (n > 6) b_err(5); oct = n; continue; }
      if (c == 'L') { if (n < 1 || n > 64) b_err(5); len0 = n; continue; }
      if (c == 'T') { if (n < 32 || n > 255) b_err(5); tempo = n; continue; }
      if (c != 'N') b_err(5);
      n = n - 1;
    }
    i = len0;
    if (c != 'N' && isdigit(*p & 255)) { i = strtol(p, &e, 10); p = e; if (i < 1 || i > 64) b_err(5); }
    ms = 240000.0f / tempo / i;
    for (on = ms, dots = 0; *p == '.'; p++, dots++) { on = on / 2.0f; ms = ms + on; }
    on = c == 'P' || n < 0 ? 0.0f : ms * part / 8.0f;
    if (on > 0.0f) note((int)(65.406f * pow(2.0f, n / 12.0f) + 0.5f), on);
    if (ms > on) { if (!behind) nosound(); note(0, ms - on); }
  }
  if (!behind) nosound();
}
