import { countInstructions, filterAssembly, stripTempPaths } from '../../lib/asm-filter';
import { ToolError } from '../../lib/errors';
import { compileToAssembly } from '../../platform/coderun';
import { isDesktop } from '../../platform/index';
import { defineTextTool, type Field } from '../types';

const SAMPLES: Record<string, string> = {
  c: `// Change the optimisation level and watch the loop disappear.
int sum_to(int n) {
    int total = 0;
    for (int i = 1; i <= n; i++) total += i;
    return total;
}

int square(int x) { return x * x; }
`,
  cpp: `#include <vector>
#include <numeric>

int total(const std::vector<int>& v) {
    return std::accumulate(v.begin(), v.end(), 0);
}
`,
  rust: `#[no_mangle]
pub fn sum_to(n: u32) -> u32 {
    (1..=n).sum()
}
`,
  go: `package main

func SumTo(n int) int {
	total := 0
	for i := 1; i <= n; i++ {
		total += i
	}
	return total
}

func main() {}
`,
};

export default defineTextTool({
  input: { label: 'Source', language: 'cpp', placeholder: 'Paste a C, C++, Rust or Go function. Press Sample for an example.', sample: SAMPLES.c },
  output: { label: 'Assembly' },
  options: [
    {
      key: 'language',
      label: 'Language',
      type: 'select',
      choices: [
        { value: 'c', label: 'C (gcc or clang)' },
        { value: 'cpp', label: 'C++ (g++ or clang++)' },
        { value: 'rust', label: 'Rust (rustc)' },
        { value: 'go', label: 'Go (go tool compile)' },
      ],
      default: 'c',
    },
    {
      key: 'opt',
      label: 'Optimisation',
      type: 'segmented',
      choices: [
        { value: '0', label: '-O0' },
        { value: '1', label: '-O1' },
        { value: '2', label: '-O2' },
        { value: '3', label: '-O3' },
        { value: 's', label: '-Os' },
      ],
      default: '2',
    },
    { key: 'intel', label: 'Intel syntax (x86)', type: 'toggle', default: true },
    { key: 'directives', label: 'Hide directives', type: 'toggle', default: true },
    { key: 'comments', label: 'Hide comment lines', type: 'toggle', default: true },
    { key: 'labels', label: 'Hide unused labels', type: 'toggle', default: true },
    { key: 'flags', label: 'Extra flags', type: 'text', default: '', placeholder: '-march=native -fno-inline', mono: true, wide: true },
  ],
  mainThread: true,
  async run(input, o) {
    if (!input.trim()) return '';
    if (!isDesktop) {
      return {
        output: '',
        warnings: ['Compiling needs the Benchtop desktop app and a compiler installed on this computer (gcc or clang, rustc or go). Nothing is sent online.'],
      };
    }
    const flags = o.flags.split(/\s+/).filter(Boolean);
    const result = await compileToAssembly(o.language, input, o.opt, o.intel, flags);
    const messages = stripTempPaths(result.messages).trim();
    if (!result.ok) throw new ToolError(messages || 'The compiler stopped without a message.');
    const assembly = filterAssembly(result.assembly, { directives: o.directives, comments: o.comments, unusedLabels: o.labels });
    const fields: Field[] = [
      { label: 'Compiler', value: result.program },
      { label: 'Compile time', value: `${result.ms} ms` },
      { label: 'Instructions', value: String(countInstructions(assembly)) },
      { label: 'Lines shown', value: `${assembly.split('\n').length} of ${result.assembly.split('\n').length}` },
    ];
    return { output: assembly, fields, warnings: messages ? [messages] : [] };
  },
});

export { SAMPLES };
