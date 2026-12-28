/* What BASIC programs need while they run. Part of Benchtop's DOS Workshop (MIT). */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <ctype.h>
#include <setjmp.h>
#include "dosplus.h"

struct BStr { int n; char s[4]; };
typedef struct BStr *BS;
struct BArr { int size; int str; int dims; int lo[5]; int n[5]; char *d; };

extern int bl;              /* the line of the program */
extern int b_top;           /* strings that live until the end of a statement */
extern int b_stmt, b_failed;  /* the statement at hand, and the one that failed */
extern int b_handler, b_errno, b_erl;
extern jmp_buf b_jump;
extern int b_argc; extern char **b_argv;
extern int __crt;

void b_err(int n);
void b_end(int code);
void b_free(int mark);
int b_ok(int mark, int v);

/* Strings */
BS bs_new(int n);
void bs_let(BS *v, BS s);
void bs_give(BS s);
BS bs_out(BS *v);
void bs_drop(BS *v);
void bs_swap(BS *a, BS *b);
BS bs_of(char *p, int n);
void bs_fix(char *d, int n, BS s, int from);
BS bs_cat(BS a, BS b);
int bs_cmp(BS a, BS b);
BS bs_mid(BS s, int from, int n);
BS bs_left(BS s, int n);
BS bs_right(BS s, int n);
void bs_mids(BS *v, int from, int n, BS s);
void bs_midf(char *d, int len, int from, int n, BS s);
void bs_set(BS *v, BS s, int from);
int bs_len(BS s);
int bs_asc(BS s);
BS bs_chr(int c);
int bs_instr(int from, BS s, BS t);
BS bs_case(BS s, int up);
BS bs_trim(BS s, int left);
BS bs_fill(int n, int c);
BS bs_i(int v);
BS bs_f(float v);
BS bs_radix(int v, int bits);
float bs_val(BS s);
char *bs_z(BS s);
BS bs_mk(void *p, int n);
int bs_cv(BS s, int n);
float bs_cvs(BS s);

/* Numbers */
int b_cint(float v);
float b_fix(float v);
int b_sgn(float v);
float b_div(float a, float b);
int b_idiv(int a, int b);
int b_mod(int a, int b);
float b_pow(float a, float b);
float b_sqr(float v);
float b_log(float v);
float b_rnd(float v);
void b_randomize(float v);
void b_swap(void *a, void *b, int n);

/* Arrays */
void b_dim(struct BArr *a, int size, int str, int keep, int dims, ...);
void b_erase(struct BArr *a);
char *b_a1(struct BArr *a, int i);
char *b_a2(struct BArr *a, int i, int j);
char *b_an(struct BArr *a, int dims, ...);
int b_bound(struct BArr *a, int dim, int upper);

/* Writing and reading */
void bp_to(int channel);
void bp_s(BS s);
void bp_i(int v);
void bp_f(float v);
void bp_zone(void);
void bp_tab(int column);
void bp_spc(int n);
void bp_nl(void);
void bw_raw(int c);
void bw_s(BS s);
void bw_i(int v);
void bw_f(float v);
void bu_start(BS format);
void bu_i(int v);
void bu_f(float v);
void bu_s(BS s);
void bu_end(void);
void bi_ask(BS prompt, int question);
void bi_from(int channel);
int bi_i(void);
float bi_f(void);
BS bi_s(void);
int bi_redo(void);
BS bi_line(int channel, BS prompt);
BS b_inkey(void);
BS b_input(int n, int channel);

/* Data */
extern char *b_data[];
extern int b_datas;
void bd_restore(int at);
int bd_i(void);
float bd_f(void);
BS bd_s(void);

/* Files */
void bf_open(BS name, int mode, int channel, int record);
void bf_close(int channel);
int bf_free(void);
int bf_eof(int channel);
int bf_lof(int channel);
int bf_loc(int channel, int seek);
void bf_seek(int channel, int at);
void bf_get(int channel, int at, void *p, int n);
void bf_gets(int channel, int at, BS *v);
void bf_put(int channel, int at, void *p, int n);
void bf_puts(int channel, int at, BS s);
void bf_kill(BS name);
void bf_name(BS from, BS to);
void bf_dir(int what, BS name);
void bf_files(BS mask);

/* The machine */
void b_seg(int segment);
int b_peek(int at);
void b_poke(int at, int v);
void b_wait(int port, int and, int xor);
float b_timer(void);
void b_sleep(float s);
BS b_date(void);
BS b_time(void);
BS b_command(void);
BS b_environ(BS name);
int b_fre(void);
void b_interrupt(int n, short *in, short *out, int more);
int __resume(void);

/* The screen, pictures and music */
void bg_screen(int mode, int draw, int see);
void bg_width(int columns, int lines);
void bg_view(int top, int bottom);
void bg_cls(void);
void bg_locate(int row, int column, int cur);
void bg_color(int fore, int back);
int bg_csrlin(void);
int bg_pos(void);
int bg_char(int row, int column, int colour);
void bg_window(int on, float x1, float y1, float x2, float y2);
void bg_pset(int step, float x, float y, int c);
int bg_point(float x, float y);
void bg_line(int from, float x1, float y1, int step, float x2, float y2, int c, int box, int style);
void bg_circle(int step, float x, float y, float r, int c, float from, float to, float aspect);
void bg_paint(int step, float x, float y, int c, int border);
void bg_palette(int i, int c);
void bg_get(int step1, float x1, float y1, int step2, float x2, float y2, char *to, int room);
void bg_put(int step, float x, float y, char *from, int how);
int b_room(struct BArr *a, char *at);
void bg_draw(BS s);
int bg_fore(void);
void bm_sound(float hz, float ticks);
void bm_play(BS s);
void bm_beep(void);
