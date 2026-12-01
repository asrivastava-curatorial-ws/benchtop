import { type Automaton, EPSILON, fromRegex, isDeterministic, minimise, parseAutomaton, runAutomaton, toDfa, toRegex, toText, transitionTable } from '../../lib/automata';
import { type GraphEdge, type GraphNode, graphSvg } from '../../lib/graph-svg';
import { defineTextTool, type Field } from '../types';

const SAMPLE = `# Binary numbers divisible by 3 (as an NFA with a spare path)
start: q0
accept: q0
q0 0 -> q0
q0 1 -> q1
q1 0 -> q2
q1 1 -> q0
q2 0 -> q1
q2 1 -> q2
`;

function diagram(a: Automaton, title: string): string {
  const nodes: GraphNode[] = a.states.map((s) => ({ id: s, label: s, shape: 'ellipse', double: a.accept.has(s), entry: s === a.start, group: a.accept.has(s) ? 2 : 0 }));
  const edges: GraphEdge[] = [];
  for (const [from, row] of a.delta) {
    const byTarget = new Map<string, string[]>();
    for (const [symbol, targets] of row) for (const to of targets) byTarget.set(to, [...(byTarget.get(to) ?? []), symbol]);
    for (const [to, symbols] of byTarget) edges.push({ from, to, label: symbols.join(','), dashed: symbols.every((s) => s === EPSILON) });
  }
  return graphSvg(nodes, edges, { title, direction: 'right' });
}

export default defineTextTool({
  input: { label: 'Automaton (transitions) or regular expression', sample: SAMPLE, placeholder: 'start: q0\naccept: q2\nq0 a -> q1\nq1 b -> q2' },
  output: { label: 'Result' },
  options: [
    {
      key: 'source',
      label: 'Input is',
      type: 'segmented',
      choices: [
        { value: 'automaton', label: 'Transitions' },
        { value: 'regex', label: 'Regular expression' },
      ],
      default: 'automaton',
    },
    {
      key: 'union',
      label: 'In expressions, + means',
      type: 'segmented',
      choices: [
        { value: 'more', label: 'one or more' },
        { value: 'union', label: 'union (textbook)' },
      ],
      default: 'more',
      showIf: (v) => v.source === 'regex',
    },
    {
      key: 'show',
      label: 'Show',
      type: 'select',
      choices: [
        { value: 'input', label: 'The automaton as given' },
        { value: 'dfa', label: 'DFA (subset construction)' },
        { value: 'min', label: 'Minimal DFA' },
        { value: 'regex', label: 'Equivalent regular expression' },
      ],
      default: 'min',
    },
    { key: 'words', label: 'Words to test, one per line (ε for the empty word)', type: 'text', multiline: true, mono: true, default: '110\n1001\n111\nε' },
    {
      key: 'separator',
      label: 'Symbols in test words',
      type: 'segmented',
      choices: [
        { value: 'chars', label: 'One per character' },
        { value: 'spaces', label: 'Separated by spaces' },
      ],
      default: 'chars',
    },
  ],
  run(input, o) {
    const given = o.source === 'regex' ? fromRegex(input.trim(), o.union === 'union') : parseAutomaton(input);
    const shown = o.show === 'dfa' ? toDfa(given) : o.show === 'min' ? minimise(given) : given;
    const lines: string[] = [];
    const words = o.words
      .split('\n')
      .map((w) => w.trim())
      .filter(Boolean)
      .map((w) => (w === 'ε' ? [] : o.separator === 'spaces' ? w.split(/\s+/).filter(Boolean) : [...w]));
    if (words.length) {
      lines.push('Tests:');
      for (const word of words) {
        const trace = runAutomaton(given, word);
        const path = trace.path.map((p, i) => `${i ? ` —${p.symbol}→ ` : ''}{${p.states.join(',')}}`).join('');
        lines.push(`  ${trace.accepted ? '✓ accepted' : '✗ rejected'}  "${word.join(o.separator === 'spaces' ? ' ' : '')}"   ${path}`);
      }
      lines.push('');
    }
    if (o.show === 'regex') lines.push(`Regular expression: ${toRegex(given)}`, '');
    lines.push(transitionTable(shown), '', '(→ start, * accepting)', '', toText(shown));
    const fields: Field[] = [
      { label: 'States', value: String(shown.states.length) },
      { label: 'Alphabet', value: shown.alphabet.join(' ') || '—' },
      { label: 'Deterministic', value: isDeterministic(shown) ? 'Yes' : 'No' },
      { label: 'Accepting states', value: [...shown.accept].join(', ') || 'none' },
    ];
    const title = o.show === 'min' ? 'Minimal DFA' : o.show === 'dfa' ? 'DFA' : o.source === 'regex' ? 'Thompson NFA' : 'Automaton';
    return { output: lines.join('\n'), fields, ...(shown.states.length <= 80 ? { preview: { kind: 'svg' as const, svg: diagram(shown, title) } } : {}) };
  },
});
