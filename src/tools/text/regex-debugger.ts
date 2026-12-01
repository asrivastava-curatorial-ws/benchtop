import { ToolError } from '../../lib/errors';
import { railroad } from '../../lib/railroad';
import { describeNode, parseRegex, type RegexMatch, RegexSyntaxError, runRegex, type Step } from '../../lib/regex-engine';
import { defineTextTool, type Field } from '../types';

const show = (text: string): string => JSON.stringify(text.length > 60 ? `${text.slice(0, 57)}…` : text);

function traceLine(step: Step, index: number, source: string, input: string): string {
  const where = `@${step.pos}`.padEnd(6);
  const what = describeNode(step.node, source);
  switch (step.ev) {
    case 'start':
      return `${String(index + 1).padStart(5)}  ${where}── try a match starting here`;
    case 'match':
      return `${String(index + 1).padStart(5)}  ${where}✓ ${what}${step.node.t === 'char' || step.node.t === 'class' || step.node.t === 'any' ? `  matched ${show(input.charAt(step.pos))}` : ''}`;
    case 'fail':
      return `${String(index + 1).padStart(5)}  ${where}✗ ${what}${step.pos < input.length ? `  (found ${show(input.charAt(step.pos))})` : '  (end of text)'}`;
    case 'backtrack':
      return `${String(index + 1).padStart(5)}  ${where}↩ backtrack out of ${what}`;
  }
}

function jsMatches(pattern: string, flags: string, input: string): { spans: string[]; error?: string } {
  try {
    const re = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
    const spans: string[] = [];
    for (const match of input.matchAll(re)) {
      spans.push(`${match.index}-${match.index + match[0].length}`);
      if (!flags.includes('g') || spans.length >= 1000) break;
    }
    return { spans };
  } catch (error) {
    return { spans: [], error: error instanceof Error ? error.message : String(error) };
  }
}

export default defineTextTool({
  input: {
    label: 'Test text',
    placeholder: 'Text to match against',
    sample: 'Order #4471 shipped 2026-03-14; order #518 is due 2026-04-02.',
  },
  output: { label: 'Matches and steps' },
  options: [
    { key: 'pattern', label: 'Pattern', type: 'text', default: '#(\\d+).*?(?<date>\\d{4}-\\d{2}-\\d{2})', mono: true, wide: true },
    { key: 'g', label: 'g — every match', type: 'toggle', default: true },
    { key: 'i', label: 'i — ignore case', type: 'toggle', default: false },
    { key: 'm', label: 'm — ^ and $ at line ends', type: 'toggle', default: false },
    { key: 's', label: 's — dot matches newlines', type: 'toggle', default: false },
    { key: 'trace', label: 'Steps to list', type: 'number', default: 200, min: 0, max: 5000, step: 50 },
    { key: 'limit', label: 'Give up after', type: 'number', default: 250000, min: 1000, max: 5000000, step: 10000, unit: 'steps' },
  ],
  run(input, o) {
    const flags = ['g', 'i', 'm', 's'].filter((flag) => o[flag as 'g' | 'i' | 'm' | 's']).join('');
    let parsed: ReturnType<typeof parseRegex>;
    try {
      parsed = parseRegex(o.pattern);
    } catch (error) {
      if (error instanceof RegexSyntaxError) throw new ToolError(`${error.message}\n${o.pattern}\n${' '.repeat(error.at)}^`);
      throw error;
    }
    if (input.length > 100_000) throw new ToolError('The test text is longer than 100,000 characters; the step-by-step engine is meant for samples.');
    const result = runRegex(parsed, input, { flags, maxSteps: o.limit, traceLimit: o.trace });
    const lines: string[] = [];
    const names = new Map([...parsed.names].map(([name, index]) => [index, name]));
    result.matches.forEach((match: RegexMatch, index) => {
      lines.push(`Match ${index + 1}  [${match.index}–${match.end}]  ${show(input.slice(match.index, match.end))}  (${match.steps.toLocaleString('en')} steps)`);
      match.groups.forEach((span, g) => {
        const name = names.get(g + 1);
        lines.push(`    group ${g + 1}${name ? ` “${name}”` : ''}: ${span ? `[${span[0]}–${span[1]}] ${show(input.slice(span[0], span[1]))}` : 'did not take part'}`);
      });
    });
    if (result.matches.length === 0) lines.push(result.gaveUp ? 'No match found before the step limit.' : 'No match.');
    if (o.trace > 0) {
      lines.push('', `Steps${result.traceCut ? ` (first ${result.trace.length.toLocaleString('en')})` : ''}:`);
      result.trace.forEach((step, index) => {
        lines.push(traceLine(step, index, parsed.source, input));
      });
    }
    const backtracks = result.trace.filter((step) => step.ev === 'backtrack').length;
    const warnings: string[] = [];
    if (result.gaveUp) {
      warnings.push(
        `The engine gave up after ${result.steps.toLocaleString('en')} steps. Nested quantifiers such as (a+)+ or (.*)* can make backtracking grow exponentially; make the inner part more specific or use a possessive-style rewrite.`,
      );
    }
    const js = jsMatches(o.pattern, flags, input);
    const ours = result.matches.map((match) => `${match.index}-${match.end}`);
    let agreement = 'Yes';
    if (js.error) agreement = `JavaScript rejects it: ${js.error}`;
    else if (!result.gaveUp && js.spans.join() !== ours.join()) {
      agreement = 'No';
      warnings.push(`JavaScript's own engine finds ${js.spans.length} match(es) at ${js.spans.join(', ') || 'nowhere'}; the debugger found ${ours.join(', ') || 'none'}.`);
    } else if (result.gaveUp) agreement = 'Not checked (step limit)';
    const fields: Field[] = [
      { label: 'Matches', value: String(result.matches.length) },
      { label: 'Steps', value: result.steps.toLocaleString('en') },
      { label: 'Backtracks in listed steps', value: backtracks.toLocaleString('en') },
      { label: 'Capture groups', value: String(parsed.groups) },
      { label: 'Same result as JavaScript', value: agreement },
    ];
    return {
      output: lines.join('\n'),
      fields,
      warnings,
      preview: { kind: 'svg', svg: railroad(parsed.root, parsed.source, `/${parsed.source}/${flags}`) },
    };
  },
});
