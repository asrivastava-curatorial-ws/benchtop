import { readLockfile } from '../../lib/lockfiles';
import { type Assessment, assess, canonical, LICENCES, parseExpression, type Verdict } from '../../lib/spdx';
import { defineTextTool, type Field } from '../types';
import { readSbom } from './sbom';

const SAMPLE = `# One component per line: name, then its SPDX licence expression
react: MIT
ffmpeg-core: LGPL-2.1-or-later
readline: GPL-3.0-or-later
pdf.js: Apache-2.0
icons: CC-BY-4.0
mongodb-driver: Apache-2.0 OR SSPL-1.0
fonts: OFL-1.1
dual-lib: (MIT OR GPL-2.0-only) AND BSD-3-Clause
`;

const OUTBOUND = ['Proprietary', 'MIT', 'Apache-2.0', 'BSD-3-Clause', 'MPL-2.0', 'LGPL-3.0-or-later', 'GPL-2.0-only', 'GPL-2.0-or-later', 'GPL-3.0-or-later', 'AGPL-3.0-or-later', 'EUPL-1.2'];
const MARK: Record<Verdict, string> = { ok: '✓', conditions: '•', unknown: '?', conflict: '✗' };

interface Row {
  readonly name: string;
  readonly expression: string;
  readonly result: Assessment;
}

function components(text: string): { name: string; expression: string }[] {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed) as Record<string, unknown>;
      const sbom = readSbom(data);
      if (sbom) return sbom.rows.map((r) => ({ name: `${r.name}@${r.version}`, expression: r.licence || 'NOASSERTION' }));
      const pkgs = readLockfile(trimmed);
      return pkgs.map((p) => ({ name: `${p.name}@${p.version}`, expression: p.licence ?? 'NOASSERTION' }));
    } catch {
      // Fall through to the line format.
    }
  }
  return text
    .split('\n')
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const m = /^(.+?)\s*[:=\t]\s*(.+)$/.exec(line) ?? /^(\S+)\s+(.+)$/.exec(line);
      return m ? { name: (m[1] ?? '').trim(), expression: (m[2] ?? '').trim() } : { name: line, expression: line };
    });
}

export default defineTextTool({
  input: { label: 'Components and licences (name: SPDX expression), or an SBOM', sample: SAMPLE, accept: '.txt,.json' },
  output: { label: 'Compatibility' },
  options: [
    {
      key: 'outbound',
      label: 'Your product is released as',
      type: 'select',
      choices: OUTBOUND.map((id) => ({ value: id, label: id === 'Proprietary' ? 'Closed source (proprietary)' : id })),
      default: 'Proprietary',
    },
    {
      key: 'linking',
      label: 'Libraries are linked',
      type: 'segmented',
      choices: [
        { value: 'dynamic', label: 'Dynamically / separate files' },
        { value: 'static', label: 'Statically / bundled' },
      ],
      default: 'dynamic',
    },
    {
      key: 'use',
      label: 'Shipped as',
      type: 'segmented',
      choices: [
        { value: 'distributed', label: 'Software people install' },
        { value: 'network', label: 'A network service' },
        { value: 'internal', label: 'Internal use only' },
      ],
      default: 'distributed',
    },
  ],
  run(input, o) {
    const items = components(input);
    if (items.length === 0) return { output: '', info: 'List one component per line as "name: SPDX expression".' };
    const rows: Row[] = items.map(({ name, expression }) => {
      if (/^(NOASSERTION|NONE|UNKNOWN)$/i.test(expression)) return { name, expression, result: { verdict: 'unknown', note: 'no licence information; check the package itself' } };
      try {
        let result = assess(parseExpression(expression), canonical(o.outbound), o.linking as 'static' | 'dynamic');
        if (o.use === 'internal' && result.verdict === 'conflict' && !/AGPL|SSPL|NonCommercial|NC-/.test(expression))
          result = { ...result, verdict: 'conditions', note: `Not triggered while the software is not given to anyone else. ${result.note}` };
        if (o.use === 'distributed' && /AGPL|SSPL/.test(result.chosen ?? '') && result.verdict !== 'conflict')
          result = { ...result, note: `${result.note} The network clause matters only if users reach it over a network.` };
        if (o.use === 'network' && /^GPL-|^LGPL-/.test(result.chosen ?? '') && result.verdict === 'conflict')
          result = { ...result, verdict: 'conditions', note: `Running GPL code as a service without distributing it does not trigger its source duty (unlike AGPL). ${result.note}` };
        return { name, expression, result };
      } catch (error) {
        return { name, expression, result: { verdict: 'unknown' as const, note: error instanceof Error ? error.message : String(error) } };
      }
    });
    const count = (v: Verdict): number => rows.filter((r) => r.result.verdict === v).length;
    const width = Math.min(40, Math.max(...rows.map((r) => r.name.length)));
    const lines = rows
      .sort((a, b) => ['conflict', 'unknown', 'conditions', 'ok'].indexOf(a.result.verdict) - ['conflict', 'unknown', 'conditions', 'ok'].indexOf(b.result.verdict))
      .map((r) => `${MARK[r.result.verdict]} ${r.name.padEnd(width)}  ${r.expression}${r.result.chosen && /\bOR\b/i.test(r.expression) ? `  → use ${r.result.chosen}` : ''}\n    ${r.result.note}`);
    const unknownIds = [
      ...new Set(
        rows.flatMap((r) => r.expression.split(/[\s()]+/)).filter((w) => w && !/^(AND|OR|WITH|NOASSERTION)$/i.test(w) && !LICENCES[canonical(w)] && /[A-Za-z]/.test(w) && !/exception/i.test(w)),
      ),
    ];
    const fields: Field[] = [
      { label: 'Components', value: String(rows.length) },
      { label: 'Fine', value: String(count('ok')) },
      { label: 'With duties', value: String(count('conditions')) },
      { label: 'Conflicts', value: String(count('conflict')) },
      { label: 'Need review', value: String(count('unknown')) },
    ];
    const warnings = rows
      .filter((r) => r.result.verdict === 'conflict')
      .map((r) => `${r.name} (${r.expression}) conflicts with a ${o.outbound === 'Proprietary' ? 'closed-source' : o.outbound} product.`);
    if (unknownIds.length) warnings.push(`Not recognised: ${unknownIds.slice(0, 12).join(', ')}.`);
    return { output: `${lines.join('\n')}\n\nThis is an engineering aid, not legal advice. ✓ fine · • fine with the duties shown · ? review · ✗ conflict`, fields, warnings };
  },
});
