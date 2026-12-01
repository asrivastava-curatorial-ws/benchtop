/** Tidies compiler assembly output the way Compiler Explorer's filters do. */

export interface AsmFilters {
  /** Drop assembler directives (.file, .cfi_*, .section …) but keep data such as .string and .long. */
  readonly directives: boolean;
  /** Drop whole-line comments. */
  readonly comments: boolean;
  /** Drop labels nothing refers to. */
  readonly unusedLabels: boolean;
}

const DATA = /^\.(string|ascii|asciz|byte|short|hword|word|long|int|quad|octa|zero|space|float|double|single|xword|dword|2byte|4byte|8byte|uleb128|sleb128)\b/;
const LABEL = /^([A-Za-z_.$][\w.$@]*):/;
const COMMENT = /^\s*(#|\/\/|;|@\s)/;
const GO_HEX = /^\s+0x[0-9a-f]{4} (?:[0-9a-f]{2} )+/;

/** Removes the temporary folder from compiler paths so messages read `main.c:3:5`. */
export function stripTempPaths(text: string): string {
  return text.replace(/[^\s(]*benchtop-asm-[\w-]+[\\/]/g, '');
}

export function isGoListing(text: string): boolean {
  return /^\S+ STEXT /m.test(text);
}

/** Symbols declared global or as functions: these are kept even when nothing refers to them. */
function exportedSymbols(lines: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const line of lines) {
    const match = /^\s*\.(?:globl|global|type|weak)\s+([^\s,]+)/.exec(line);
    if (match?.[1]) names.add(match[1]);
  }
  return names;
}

function referencedNames(lines: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || LABEL.test(trimmed)) continue;
    if (/^\.(globl|global|type|size|weak|hidden|local)\b/.test(trimmed)) continue;
    for (const token of trimmed.match(/[A-Za-z_.$][\w.$@]*/g) ?? []) names.add(token);
  }
  return names;
}

export function filterAssembly(text: string, filters: AsmFilters): string {
  const source = stripTempPaths(text).replace(/\r\n/g, '\n');
  const lines = source.split('\n');
  if (isGoListing(source)) {
    return lines
      .filter((line) => !(filters.directives && (GO_HEX.test(line) || /\t(FUNCDATA|PCDATA)\t/.test(line))))
      .map((line) => line.replace(/^\t0x[0-9a-f]{4} \d{5} /, '\t'))
      .join('\n')
      .trim();
  }
  const exported = exportedSymbols(lines);
  const used = referencedNames(lines);
  const out: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (filters.comments && COMMENT.test(line)) continue;
    const label = LABEL.exec(trimmed);
    if (label?.[1]) {
      const name = label[1];
      if (filters.unusedLabels && !exported.has(name) && !used.has(name)) continue;
      out.push(line);
      continue;
    }
    if (filters.directives && trimmed.startsWith('.') && !DATA.test(trimmed)) continue;
    out.push(line);
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Lines that are machine instructions: indented, not a directive, label or comment. */
export function countInstructions(text: string): number {
  let count = 0;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('.') || LABEL.test(trimmed) || COMMENT.test(line)) continue;
    if (/^\S+ STEXT /.test(line)) continue;
    if (/\t(TEXT|FUNCDATA|PCDATA)\t/.test(line)) continue;
    count++;
  }
  return count;
}
