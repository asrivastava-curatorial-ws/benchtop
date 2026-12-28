# The compilers of the DOS Workshop

`public/dos/tools` holds six files that build DOS programs on the user's own
computer. They are compiled from the sources named here by `build.sh`; nothing
in them is changed except the size of the compiler's tables, which is given
when it is compiled.

| File | What it is | Source | Licence |
|---|---|---|---|
| `smlrc.wasm` | Smaller C, the compiler | github.com/alexfru/SmallerC, commit `1865d79ce7a5ad3f8a9515a571437cee084b8b1d` | BSD 2-Clause, Alexey Frunze |
| `smlrl.wasm` | its linker | the same | the same |
| `smlrpp.wasm` | ucpp, its preprocessor | the same, `v0100/ucpp` | BSD 3-Clause, Thomas Pornin |
| `c.zip` | headers and DOS libraries of Smaller C (`lcds.a`, `lcdh.a`) | the same, `v0100/include`, `v0100/srclib` | BSD 2-Clause |
| `nasm.wasm` | NASM 2.16.01, the assembler | Ubuntu's `nasm_2.16.01.orig.tar.xz` | BSD 2-Clause, the NASM authors |
| `ndisasm.wasm` | its disassembler | the same | the same |

`shim/` stands in for two things WASI lacks: `setjmp` in ucpp, which only leaves
a wrong `#if`, and NASM's `config.h`, which its `configure` would write.

The libraries `dosplus`, `pasrt` and `basrt` in `src/lib/dos/c`, and the
translators from Pascal and BASIC to C, are Benchtop's own (MIT). A program made
with the workshop holds parts of Smaller C's library and of these: both licences
allow any use, also closed and commercial, when their notices go along.

The notices are in `licenses/dos-tools-NOTICE.txt`.
