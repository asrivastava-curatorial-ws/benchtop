/* NASM for WebAssembly (WASI): what the C library of this build has.  Written for Benchtop. */
#ifndef NASM_CONFIG_CONFIG_H
#define NASM_CONFIG_CONFIG_H
#define _GNU_SOURCE 1
#define STDC_HEADERS 1
#define WORDS_LITTLEENDIAN 1
#define HAVE_STDBOOL_H 1
#define HAVE_STDINT_H 1
#define HAVE_INTTYPES_H 1
#define HAVE_STDNORETURN_H 1
#define HAVE_STRINGS_H 1
#define HAVE_UNISTD_H 1
#define HAVE_SYS_TYPES_H 1
#define HAVE_SYS_STAT_H 1
#define HAVE_FCNTL_H 1
#define HAVE_SNPRINTF 1
#define HAVE_VSNPRINTF 1
#define HAVE_STRCASECMP 1
#define HAVE_STRNCASECMP 1
#define HAVE_STRSEP 1
#define HAVE_STRNLEN 1
#define HAVE_STRLCPY 1
#define HAVE_STRCHRNUL 1
#define HAVE_MEMPCPY 1
#define HAVE_STPCPY 1
#define HAVE_ACCESS 1
#define HAVE_FILENO 1
#define HAVE_FSEEKO 1
#define HAVE_FTRUNCATE 1
#define HAVE_FSTAT 1
#define HAVE_STRUCT_STAT 1
#define HAVE_STAT 1
#define HAVE_S_ISREG 1
#define HAVE_DECL_STRCASECMP 1
#define HAVE_DECL_STRNCASECMP 1
#define HAVE_DECL_STRSEP 1
#define HAVE_DECL_STRLCPY 1
#define HAVE_DECL_STRNLEN 1
#define HAVE_DECL_STPCPY 1
#define HAVE_DECL_MEMPCPY 1
#define HAVE_DECL_STRRCHRNUL 0
#define HAVE_VARIADIC_MACROS 1
#define HAVE_TYPEOF 1
#define restrict __restrict__
#include "config/unconfig.h"
#endif
