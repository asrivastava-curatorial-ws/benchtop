import { ToolError } from '../../lib/errors';
import { type Grammar, lineCol, type ParseNode, parseEbnfOrAntlr, parsePeggy, parseWith, toRail } from '../../lib/peg';
import { railroadRules } from '../../lib/railroad';
import { defineTextTool, type Field } from '../types';

const PEG = `// Arithmetic with precedence (Peggy syntax; actions are ignored)
Expression = head:Term tail:(_ ("+" / "-") _ Term)*
Term       = head:Factor tail:(_ ("*" / "/") _ Factor)*
Factor     = "(" _ Expression _ ")" / Number
Number "number" = [0-9]+ ("." [0-9]+)?
_ "whitespace"  = [ \\t]*
`;

function show(node: ParseNode, input: string, depth: number, lines: string[], max: number): void {
  if (lines.length >= max) return;
  const text = input.slice(node.start, node.end);
  lines.push(`${'  '.repeat(depth)}${node.rule}  [${node.start}–${node.end}]  ${JSON.stringify(text.length > 50 ? `${text.slice(0, 47)}…` : text)}`);
  for (const child of node.children) show(child, input, depth + 1, lines, max);
}

export default defineTextTool({
  input: { label: 'Text to parse', sample: '2 * (3 + 4.5) - 1' },
  output: { label: 'Parse tree' },
  options: [
    { key: 'grammar', label: 'Grammar', type: 'text', multiline: true, mono: true, wide: true, default: PEG },
    {
      key: 'notation',
      label: 'Notation',
      type: 'segmented',
      choices: [
        { value: 'peg', label: 'PEG (Peggy)' },
        { value: 'ebnf', label: 'W3C EBNF (::=)' },
        { value: 'antlr', label: 'ANTLR 4' },
      ],
      default: 'peg',
    },
    { key: 'start', label: 'Start rule', type: 'text', default: '', placeholder: 'The first rule', mono: true },
    { key: 'hide', label: 'Hide rules (comma-separated)', type: 'text', default: '_', mono: true },
    {
      key: 'diagram',
      label: 'Draw',
      type: 'segmented',
      choices: [
        { value: 'rules', label: 'Railroad diagrams' },
        { value: 'none', label: 'Nothing' },
      ],
      default: 'rules',
    },
  ],
  runOnEmpty: true,
  async run(input, o) {
    let grammar: Grammar;
    if (o.notation === 'peg') grammar = await parsePeggy(o.grammar);
    else grammar = parseEbnfOrAntlr(o.grammar, o.notation as 'ebnf' | 'antlr');
    if (grammar.order.length === 0) throw new ToolError('The grammar has no rules.');
    const start = o.start.trim() || grammar.order[0] || '';
    const outcome = parseWith(grammar, start, input);
    const hidden = new Set(
      o.hide
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean),
    );
    const prune = (node: ParseNode): ParseNode[] => {
      const children = node.children.flatMap(prune);
      return hidden.has(node.rule) ? children : [{ ...node, children }];
    };
    const lines: string[] = [];
    if (outcome.ok && outcome.tree) for (const node of prune(outcome.tree)) show(node, input, 0, lines, 3000);
    else {
      const found = outcome.failAt < input.length ? JSON.stringify(input.charAt(outcome.failAt)) : 'the end of the input';
      const expected = outcome.expected.sort();
      lines.push(
        `✗ Syntax error at ${lineCol(input, outcome.failAt)}: expected ${expected.length > 1 ? `${expected.slice(0, -1).join(', ')} or ${expected[expected.length - 1]}` : (expected[0] ?? 'something else')} but found ${found}.`,
      );
      const lineStart = input.lastIndexOf('\n', outcome.failAt - 1) + 1;
      const lineEnd = input.indexOf('\n', outcome.failAt);
      lines.push('', input.slice(lineStart, lineEnd === -1 ? undefined : lineEnd), `${' '.repeat(outcome.failAt - lineStart)}^`);
    }
    const fields: Field[] = [
      { label: 'Result', value: outcome.ok ? 'Parsed' : 'Syntax error' },
      { label: 'Rules', value: String(grammar.order.length) },
      { label: 'Start rule', value: start },
      { label: 'Parser steps', value: outcome.steps.toLocaleString('en') },
    ];
    const preview =
      o.diagram === 'rules'
        ? { kind: 'svg' as const, svg: railroadRules(grammar.order.slice(0, 40).map((name) => ({ name, rail: toRail(grammar.rules.get(name) ?? { k: 'seq', items: [] }) }))) }
        : undefined;
    return { output: lines.join('\n'), fields, warnings: grammar.notes, ...(preview ? { preview } : {}) };
  },
});
