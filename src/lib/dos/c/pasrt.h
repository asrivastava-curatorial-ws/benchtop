/* What Pascal programs need while they run. Part of Benchtop's DOS Workshop (MIT). */
#ifndef PASRT_H
#define PASRT_H
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <ctype.h>
#include "dosplus.h"
typedef unsigned char *PS;
struct PSet { unsigned char b[32]; };
struct PText { FILE *f; int mode; int size; int bin; char name[80]; };
extern struct PText p_input, p_output;
extern int __crt;
extern int p_exitcode;
extern int p_argc; extern char **p_argv;

void p_fail(int code, int line);
void p_io(int line);
int p_ioresult(void);
int p_rng(int v, int lo, int hi, int line);
void p_halt(int code);

PS ps_chr(int c);
PS ps_c(char *s);
char *ps_z(PS s);
void ps_set(PS d, int most, PS s);
PS ps_cat(PS a, PS b);
int ps_cmp(PS a, PS b);
PS ps_copy(PS s, int from, int n);
int ps_pos(PS a, PS b);
void ps_del(PS s, int from, int n);
void ps_ins(PS a, PS d, int most, int at);
PS ps_arr(void *p, int n);
void ps_toarr(void *p, int n, PS s);
PS ps_int(int v, int w);
PS ps_real(float v, int w, int d);
int ps_val(PS s, int *code);
float ps_valr(PS s, int *code);
PS ps_param(int n);
PS ps_case(PS s, int up);
PS ps_env(PS name);
int __attribute(void);

struct PSet *pe_new(void);
struct PSet *pe_add(struct PSet *s, int from, int to);
struct PSet *pe_or(struct PSet *a, struct PSet *b);
struct PSet *pe_and(struct PSet *a, struct PSet *b);
struct PSet *pe_sub(struct PSet *a, struct PSet *b);
int pe_in(int v, struct PSet *s);
int pe_eq(struct PSet *a, struct PSet *b);
int pe_le(struct PSet *a, struct PSet *b);

void pw_s(struct PText *t, PS s, int w);
void pw_c(struct PText *t, int c, int w);
void pw_i(struct PText *t, int v, int w);
void pw_b(struct PText *t, int v, int w);
void pw_r(struct PText *t, float v, int w, int d);
void pw_ln(struct PText *t);
int pr_i(struct PText *t);
float pr_r(struct PText *t);
int pr_c(struct PText *t);
void pr_s(struct PText *t, PS d, int most);
void pr_ln(struct PText *t);
int pf_eof(struct PText *t);
int pf_eoln(struct PText *t);
void pf_assign(struct PText *t, PS name, int size);
void pf_reset(struct PText *t, int size);
void pf_rewrite(struct PText *t, int size);
void pf_append(struct PText *t);
void pf_close(struct PText *t);
void pf_read(struct PText *t, void *p, int size);
void pf_write(struct PText *t, void *p, int size);
int pf_block(struct PText *t, void *p, int n, int write);
void pf_seek(struct PText *t, int n);
int pf_size(struct PText *t);
int pf_pos(struct PText *t);
void pf_erase(struct PText *t);
void pf_rename(struct PText *t, PS name);
void *p_new(int size);
float p_frac(float x);
float p_int(float x);
int p_round(float x);
int p_free(void);
float p_random(void);
int p_date(int what);

/* Graph */
void g_init(void);
void g_close(void);
void g_color(int c);
int g_getcolor(void);
void g_fill(int pattern, int c);
void g_move(int x, int y);
void g_to(int x, int y);
int g_x(void);
int g_y(void);
void g_line(int a, int b, int c, int d);
void g_rect(int a, int b, int c, int d);
void g_bar(int a, int b, int c, int d);
void g_circle(int x, int y, int r);
void g_ellipse(int x, int y, int from, int to, int rx, int ry, int full);
void g_flood(int x, int y, int border);
void g_style(int size);
void g_text(int x, int y, PS s);
void g_out(PS s);
int g_width(PS s);
#endif
