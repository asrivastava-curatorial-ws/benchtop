/** Colours for the languages of the DOS Workshop that CodeMirror does not know: NASM's assembler and BASIC. */
import { cpp } from '@codemirror/lang-cpp';
import { StreamLanguage, type StringStream } from '@codemirror/language';
import { pascal } from '@codemirror/legacy-modes/mode/pascal';
import type { Extension } from '@codemirror/state';
import { langOf } from '../../lib/dos/project';

const set = (s: string) => new Set(s.split(' '));
const REGISTERS = set('al ah ax eax bl bh bx ebx cl ch cx ecx dl dh dx edx si esi di edi bp ebp sp esp cs ds es fs gs ss ip st0 st1 st2 st3 st4 st5 st6 st7 cr0');
const DIRECTIVES = set(
  'org bits use16 use32 cpu section segment global extern common align alignb db dw dd dq dt resb resw resd resq rest times equ incbin struc endstruc istruc iend at absolute byte word dword qword near far short ptr',
);
const MNEMONIC =
  /^(?:aa[adms]|ad[cd]|and|arpl|bound|bs[fr]|bswap|bt[crs]?|call|cbw|cdq|cl[cdi]|clts|cmc|cmov\w+|cmps?[bwd]?|cmpxchg|cpuid|cwde?|da[as]|dec|div|enter|f\w+|hlt|idiv|imul|in|inc|ins[bwd]|int|int3|into|iretd?|j[a-z]{1,4}|lahf|l[defgs]s|lea|leave|l[gil]dt|lmsw|lock|lods[bwd]|loop\w*|lsl|ltr|mov|movs[bwdx]|movzx|mul|neg|nop|not|or|out|outs[bwd]|pop[af]?d?|push[af]?d?|rc[lr]|rdtsc|rep\w*|ret[fn]?|ro[lr]|sahf|sa[lr]|sbb|scas[bwd]|set\w+|s[gil]dt|sh[lr]d?|smsw|st[cdi]|stos[bwd]|str|sub|test|ver[rw]|wait|wbinvd|xadd|xchg|xlatb?|xor)$/;
const assembler = StreamLanguage.define<{ first: boolean }>({
  name: 'nasm',
  startState: () => ({ first: true }),
  token(s: StringStream, state) {
    if (s.sol()) state.first = true;
    if (s.eatSpace()) return null;
    if (s.peek() === ';') {
      s.skipToEnd();
      return 'comment';
    }
    if (s.match(/^(["'`])(?:(?!\1).)*\1?/)) return 'string';
    if (s.match(/^%\w+/)) return 'meta';
    if (s.match(/^(?:0[xh][\da-f]+|\d[\da-f]*h|[01]+b|\d[\d.]*(?:e[+-]?\d+)?)\b/i) || s.match(/^\$\d[\da-f]*/i)) return 'number';
    const m = s.match(/^[a-z_.?$@][\w.$?@#~]*/i) as RegExpMatchArray | null;
    if (m) {
      const w = m[0].toLowerCase();
      if (state.first && s.peek() === ':') return 'labelName';
      if (REGISTERS.has(w)) return 'atom';
      if (DIRECTIVES.has(w)) return 'typeName';
      if (state.first && MNEMONIC.test(w)) {
        // After rep and lock another one follows.
        if (!/^(?:rep\w*|lock)$/.test(w)) state.first = false;
        return 'keyword';
      }
      return 'variableName';
    }
    s.next();
    return null;
  },
  languageData: { commentTokens: { line: ';' } },
});

const WORDS = set(
  'access and any append as base beep binary bload bsave byval call case chain chdir circle clear close cls color common const data date$ declare def defdbl defint deflng defsng defstr dim do double draw else elseif end environ eqv erase error exit field files for function get gosub goto if imp input integer is key kill let line locate lock long loop lprint lset mid$ mkdir mod name next not off on open option or out output paint palette pcopy play poke preset preserve print pset put random randomize read redim reset restore resume return rmdir rset run screen seek seg select shared shell single sleep sound spc static step stop string sub swap system tab then time$ to type until using view wait wend while width window write xor',
);
const BUILT = set(
  'abs asc atn cdbl chr$ cint clng command$ cos csng csrlin cvd cvi cvl cvs environ$ eof erl err exp fix fre freefile hex$ inkey$ inp input$ instr int lbound lcase$ left$ len loc lof log ltrim$ mid$ mkd$ mki$ mkl$ mks$ oct$ peek point pos right$ rnd rtrim$ sgn sin space$ sqr str$ string$ tan timer ubound ucase$ val varptr varseg',
);
const basic = StreamLanguage.define({
  name: 'basic',
  token(s: StringStream) {
    const start = s.sol();
    if (s.eatSpace()) return null;
    if (s.peek() === "'" || s.match(/^rem\b/i, false)) {
      s.skipToEnd();
      return 'comment';
    }
    if (s.match(/^"[^"]*"?/)) return 'string';
    if (start && s.match(/^\d+/)) return 'labelName';
    if (s.match(/^&h[\da-f]+[&%]?/i) || s.match(/^(?:\d+\.?\d*|\.\d+)(?:[ed][+-]?\d+)?[%&!#]?/i)) return 'number';
    const m = s.match(/^[a-z]\w*[%&!#$]?/i) as RegExpMatchArray | null;
    if (m) {
      const w = m[0].toLowerCase();
      if (WORDS.has(w)) return 'keyword';
      if (BUILT.has(w)) return 'variableName.function';
      return s.peek() === ':' && start ? 'labelName' : 'variableName';
    }
    s.next();
    return null;
  },
  languageData: { commentTokens: { line: "'" } },
});
const turbo = StreamLanguage.define(pascal);

export function languageOf(name: string): Extension {
  switch (langOf(name)) {
    case 'c':
      return cpp();
    case 'pas':
      return turbo;
    case 'bas':
      return basic;
    case 'asm':
      return assembler;
    default:
      return [];
  }
}
