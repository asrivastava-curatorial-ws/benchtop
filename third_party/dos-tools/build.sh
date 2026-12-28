#!/bin/sh
# Builds the compilers of the DOS Workshop from their sources:
#
#   sh third_party/dos-tools/build.sh [public/dos/tools]
#
# It fetches Smaller C (C compiler, linker, preprocessor, library) and NASM
# (assembler, disassembler) at the versions below, compiles them to WebAssembly
# with clang and WASI's C library, and builds Smaller C's DOS libraries with a
# copy of the same compiler for this computer.  Needs on Debian and Ubuntu:
#
#   apt install clang-18 lld-18 wasi-libc libclang-rt-18-dev-wasm32 gcc make nasm git curl xz-utils zip
#
# Set DOS_TOOLS_WORK to keep the sources between runs.
# (This script and shim/ are Benchtop's, MIT.  See README.md for the licences of the rest.)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=${1:-$here/../../public/dos/tools}
mkdir -p "$out"
out=$(cd "$out" && pwd)
work=${DOS_TOOLS_WORK:-$(mktemp -d)}
CLANG=${CLANG:-clang-18}

SMALLERC=https://github.com/alexfru/SmallerC
SMALLERC_COMMIT=1865d79ce7a5ad3f8a9515a571437cee084b8b1d
NASM=http://archive.ubuntu.com/ubuntu/pool/universe/n/nasm/nasm_2.16.01.orig.tar.xz
NASM_SHA256=c77745f4802375efeee2ec5c0ad6b7f037ea9c87c92b149a9637ff099f162558

s="$work/smallerc"
if [ ! -d "$s/.git" ]; then
  git init -q "$s"
  git -C "$s" fetch -q --depth 1 "$SMALLERC" "$SMALLERC_COMMIT"
  git -C "$s" checkout -q FETCH_HEAD
fi
[ "$(git -C "$s" rev-parse HEAD)" = "$SMALLERC_COMMIT" ] || { echo "Smaller C is another version." >&2; exit 1; }
if [ ! -d "$work/nasm-2.16.01" ]; then
  curl -fsSL -o "$work/nasm.tar.xz" "$NASM"
  echo "$NASM_SHA256  $work/nasm.tar.xz" | sha256sum -c - >/dev/null
  tar -xJf "$work/nasm.tar.xz" -C "$work"
fi

# ---------------------------------------------------------------- Smaller C --
v="$s/v0100"
wasm() { "$CLANG" --target=wasm32-wasi -O2 -w "$@" -Wl,--strip-all; }
# Its tables are made for DOS itself; here there is room for large programs.
TABLES="-DMAX_IDENT_TABLE_LEN=1048576 -DSYNTAX_STACK_MAX=262144 -DMAX_GOTO_LABELS=8192 -DMAX_CASES=8192"
wasm -DPATH_PREFIX='"/"' -DHOST_LINUX $TABLES -Wl,-z,stack-size=1048576 -o "$out/smlrc.wasm" "$v/smlrc.c"
wasm -DPATH_PREFIX='"/"' -DHOST_LINUX -o "$out/smlrl.wasm" "$v/smlrl.c"
u="$v/ucpp"
wasm -I"$here/shim" -DSTAND_ALONE -DUCPP_CONFIG -o "$out/smlrpp.wasm" "$u/arith.c" "$u/assert.c" "$u/cpp.c" "$u/eval.c" "$u/lexer.c" "$u/macro.c" "$u/mem.c" "$u/nhash.c"

# The libraries for DOS, by the same compiler running on this computer, as its own makefile does it.
n="$work/native"
mkdir -p "$n" "$work/pack/include" "$work/pack/lib"
make -s -C "$n" -f "$s/GNUmakefile" smlrc smlrl smlrcc smlrpp n2f lcds.a lcdh.a
cp -r "$v/include/." "$work/pack/include/"
cp "$n/lcds.a" "$n/lcdh.a" "$work/pack/lib/"
(
  cd "$work/pack"
  find . -type f -exec touch -d '2000-01-01T00:00:00Z' {} +
  rm -f "$out/c.zip"
  find include lib -type f | LC_ALL=C sort | TZ=UTC zip -q -9 -X -@ "$out/c.zip"
)

# --------------------------------------------------------------------- NASM --
N="$work/nasm-2.16.01"
COMMON="stdlib/strrchrnul.c nasmlib/ver.c nasmlib/alloc.c nasmlib/asprintf.c nasmlib/crc32.c nasmlib/crc64.c nasmlib/md5c.c nasmlib/string.c nasmlib/nctype.c nasmlib/file.c nasmlib/mmap.c nasmlib/ilog2.c nasmlib/realpath.c nasmlib/path.c nasmlib/filename.c nasmlib/rlimit.c nasmlib/zerobuf.c nasmlib/readnum.c nasmlib/bsi.c nasmlib/rbtree.c nasmlib/hashtbl.c nasmlib/raa.c nasmlib/saa.c nasmlib/strlist.c nasmlib/perfhash.c nasmlib/badenum.c common/common.c x86/insnsa.c x86/insnsb.c x86/insnsd.c x86/insnsn.c x86/regs.c x86/regvals.c x86/regflags.c x86/regdis.c x86/disp8.c x86/iflag.c asm/error.c asm/floats.c asm/directiv.c asm/directbl.c asm/pragma.c asm/assemble.c asm/labels.c asm/parser.c asm/preproc.c asm/quote.c asm/pptok.c asm/listing.c asm/eval.c asm/exprlib.c asm/exprdump.c asm/stdscan.c asm/strfunc.c asm/tokhash.c asm/segalloc.c asm/rdstrnum.c asm/srcfile.c macros/macros.c output/outform.c output/outlib.c output/legacy.c output/nulldbg.c output/nullout.c output/outbin.c output/outaout.c output/outcoff.c output/outelf.c output/outobj.c output/outas86.c output/outdbg.c output/outieee.c output/outmacho.c output/codeview.c asm/warnings.c"
FLAGS="-DHAVE_CONFIG_H -I$here/shim -I$N -I$N/include -I$N/x86 -I$N/asm -I$N/disasm -I$N/output"
(
  cd "$N"
  wasm $FLAGS -Wl,-z,stack-size=1048576 -o "$out/nasm.wasm" $COMMON asm/nasm.c
  wasm $FLAGS -ffunction-sections -Wl,--gc-sections -o "$out/ndisasm.wasm" $COMMON nasmlib/errfile.c disasm/disasm.c disasm/sync.c disasm/ndisasm.c
)
cd "$out" && sha256sum c.zip nasm.wasm ndisasm.wasm smlrc.wasm smlrl.wasm smlrpp.wasm
