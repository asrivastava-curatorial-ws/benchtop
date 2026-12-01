/** SPDX licence expressions and a simplified, advisory compatibility model. */
import { ToolError } from './errors';

export type Family = 'public-domain' | 'permissive' | 'weak-copyleft' | 'strong-copyleft' | 'network-copyleft' | 'non-commercial' | 'proprietary' | 'unknown';

export interface LicenceInfo {
  readonly name: string;
  readonly family: Family;
  /** Obligations when redistributing. */
  readonly duties: string;
}

const L = (name: string, family: Family, duties: string): LicenceInfo => ({ name, family, duties });
const NOTICE = 'keep the copyright and licence notice';

export const LICENCES: Record<string, LicenceInfo> = {
  '0BSD': L('BSD Zero Clause', 'public-domain', 'none'),
  'CC0-1.0': L('Creative Commons Zero 1.0', 'public-domain', 'none'),
  Unlicense: L('The Unlicense', 'public-domain', 'none'),
  WTFPL: L('WTFPL', 'public-domain', 'none'),
  MIT: L('MIT', 'permissive', NOTICE),
  'MIT-0': L('MIT No Attribution', 'public-domain', 'none'),
  ISC: L('ISC', 'permissive', NOTICE),
  'BSD-2-Clause': L('BSD 2-Clause', 'permissive', NOTICE),
  'BSD-3-Clause': L('BSD 3-Clause', 'permissive', `${NOTICE}; no endorsement using the authors' names`),
  'Apache-2.0': L('Apache 2.0', 'permissive', `${NOTICE}, the NOTICE file and a statement of changes; includes a patent licence`),
  Zlib: L('zlib', 'permissive', 'do not misrepresent the origin; mark altered versions'),
  'BSL-1.0': L('Boost 1.0', 'permissive', `${NOTICE} in source copies`),
  'PSF-2.0': L('Python Software Foundation 2.0', 'permissive', NOTICE),
  'Python-2.0': L('Python 2.0', 'permissive', NOTICE),
  X11: L('X11', 'permissive', NOTICE),
  'Artistic-2.0': L('Artistic 2.0', 'permissive', 'name modified versions differently or share the changes'),
  'BlueOak-1.0.0': L('Blue Oak Model 1.0.0', 'permissive', NOTICE),
  'CC-BY-4.0': L('Creative Commons Attribution 4.0', 'permissive', 'credit the author and link the licence'),
  'CC-BY-3.0': L('Creative Commons Attribution 3.0', 'permissive', 'credit the author and link the licence'),
  'OFL-1.1': L('SIL Open Font Licence 1.1', 'weak-copyleft', 'fonts stay under OFL; reserved names may not be reused'),
  'MPL-2.0': L('Mozilla Public Licence 2.0', 'weak-copyleft', 'share changes to MPL files as source; other files may use any licence'),
  'LGPL-2.1-only': L('GNU LGPL 2.1 only', 'weak-copyleft', 'share changes to the library; let users replace it (dynamic linking or object files)'),
  'LGPL-2.1-or-later': L('GNU LGPL 2.1 or later', 'weak-copyleft', 'share changes to the library; let users replace it (dynamic linking or object files)'),
  'LGPL-3.0-only': L('GNU LGPL 3.0 only', 'weak-copyleft', 'share changes to the library; let users replace it; installation information for consumer devices'),
  'LGPL-3.0-or-later': L('GNU LGPL 3.0 or later', 'weak-copyleft', 'share changes to the library; let users replace it; installation information for consumer devices'),
  'EPL-1.0': L('Eclipse Public Licence 1.0', 'weak-copyleft', 'share changes to EPL code as source'),
  'EPL-2.0': L('Eclipse Public Licence 2.0', 'weak-copyleft', 'share changes to EPL code as source'),
  'CDDL-1.0': L('CDDL 1.0', 'weak-copyleft', 'share changes to CDDL files as source'),
  'CDDL-1.1': L('CDDL 1.1', 'weak-copyleft', 'share changes to CDDL files as source'),
  'CC-BY-SA-4.0': L('Creative Commons Attribution-ShareAlike 4.0', 'strong-copyleft', 'credit the author; adaptations under the same licence (one-way compatible with GPL-3.0)'),
  'GPL-2.0-only': L('GNU GPL 2.0 only', 'strong-copyleft', 'the whole combined program under GPL-2.0, with complete source'),
  'GPL-2.0-or-later': L('GNU GPL 2.0 or later', 'strong-copyleft', 'the whole combined program under GPL, with complete source'),
  'GPL-3.0-only': L('GNU GPL 3.0 only', 'strong-copyleft', 'the whole combined program under GPL-3.0, with complete source and installation information'),
  'GPL-3.0-or-later': L('GNU GPL 3.0 or later', 'strong-copyleft', 'the whole combined program under GPL-3.0 or later, with complete source and installation information'),
  'AGPL-3.0-only': L('GNU AGPL 3.0 only', 'network-copyleft', 'as GPL-3.0, and offer the source to users over a network'),
  'AGPL-3.0-or-later': L('GNU AGPL 3.0 or later', 'network-copyleft', 'as GPL-3.0, and offer the source to users over a network'),
  'EUPL-1.2': L('European Union Public Licence 1.2', 'strong-copyleft', 'share the source of the work and its derivatives (compatible licences listed in its appendix)'),
  'SSPL-1.0': L('Server Side Public Licence 1.0', 'proprietary', 'offering the program as a service requires releasing the whole service stack; not OSI-approved'),
  'BUSL-1.1': L('Business Source Licence 1.1', 'proprietary', 'production use limited until the change date; not open source'),
  'CC-BY-NC-4.0': L('Creative Commons Attribution-NonCommercial 4.0', 'non-commercial', 'credit the author; no commercial use'),
  'CC-BY-NC-SA-4.0': L('Creative Commons Attribution-NonCommercial-ShareAlike 4.0', 'non-commercial', 'credit the author; no commercial use; adaptations under the same licence'),
  'CC-BY-ND-4.0': L('Creative Commons Attribution-NoDerivatives 4.0', 'proprietary', 'no modified versions may be shared'),
  Proprietary: L('Proprietary or closed', 'proprietary', 'only what the vendor grants'),
};

const ALIASES: Record<string, string> = {
  'GPL-2.0': 'GPL-2.0-only',
  'GPL-2.0+': 'GPL-2.0-or-later',
  'GPL-3.0': 'GPL-3.0-only',
  'GPL-3.0+': 'GPL-3.0-or-later',
  'LGPL-2.1': 'LGPL-2.1-only',
  'LGPL-2.1+': 'LGPL-2.1-or-later',
  'LGPL-3.0': 'LGPL-3.0-only',
  'LGPL-3.0+': 'LGPL-3.0-or-later',
  'AGPL-3.0': 'AGPL-3.0-only',
  'AGPL-3.0+': 'AGPL-3.0-or-later',
  GPLV2: 'GPL-2.0-only',
  GPLV3: 'GPL-3.0-only',
  'APACHE 2.0': 'Apache-2.0',
  'APACHE-2': 'Apache-2.0',
  'APACHE LICENSE 2.0': 'Apache-2.0',
  BSD: 'BSD-3-Clause',
  'NEW BSD': 'BSD-3-Clause',
  'SIMPLIFIED BSD': 'BSD-2-Clause',
  'PUBLIC DOMAIN': 'Unlicense',
  UNLICENSED: 'Proprietary',
  'SEE LICENSE IN LICENSE': 'Proprietary',
  'MIT LICENSE': 'MIT',
};

export function canonical(id: string): string {
  const trimmed = id.trim();
  const exact = Object.keys(LICENCES).find((k) => k.toLowerCase() === trimmed.toLowerCase());
  if (exact) return exact;
  return ALIASES[trimmed.toUpperCase()] ?? trimmed;
}

export type Expr = { kind: 'id'; id: string; exception?: string } | { kind: 'and' | 'or'; items: Expr[] };

export function parseExpression(text: string): Expr {
  const tokens = text.replace(/[()]/g, ' $& ').trim().split(/\s+/).filter(Boolean);
  let p = 0;
  const primary = (): Expr => {
    const t = tokens[p++];
    if (t === undefined) throw new ToolError(`The licence expression "${text}" ends too early.`);
    if (t === '(') {
      const inner = or();
      if (tokens[p++] !== ')') throw new ToolError(`The licence expression "${text}" is missing ")".`);
      return inner;
    }
    let id = t;
    while (tokens[p] && !['AND', 'OR', 'WITH', ')', 'and', 'or', 'with'].includes(tokens[p] ?? '')) id += ` ${tokens[p++]}`;
    if (tokens[p]?.toUpperCase() === 'WITH') {
      p++;
      const exception = tokens[p++] ?? '';
      return { kind: 'id', id: canonical(id), exception };
    }
    return { kind: 'id', id: canonical(id) };
  };
  const and = (): Expr => {
    const items = [primary()];
    while (tokens[p]?.toUpperCase() === 'AND') {
      p++;
      items.push(primary());
    }
    return items.length === 1 && items[0] ? items[0] : { kind: 'and', items };
  };
  function or(): Expr {
    const items = [and()];
    while (tokens[p]?.toUpperCase() === 'OR') {
      p++;
      items.push(and());
    }
    return items.length === 1 && items[0] ? items[0] : { kind: 'or', items };
  }
  const result = or();
  if (p < tokens.length) throw new ToolError(`The licence expression "${text}" has extra words after it.`);
  return result;
}

export type Verdict = 'ok' | 'conditions' | 'conflict' | 'unknown';

export interface Assessment {
  readonly verdict: Verdict;
  readonly note: string;
  readonly chosen?: string;
}

/** How a component under `id` can be used in a product released under `outbound` (or "Proprietary"). */
export function assessId(id: string, outbound: string, linking: 'static' | 'dynamic', exception?: string): Assessment {
  const info = LICENCES[id];
  const out = LICENCES[outbound];
  if (!info) return { verdict: 'unknown', note: `${id} is not in Benchtop's licence list; review it by hand.` };
  const outFamily = out?.family ?? 'proprietary';
  const gplFamily = (x: string): boolean => /^(A?GPL|LGPL)/.test(x);
  const gpl2only = outbound === 'GPL-2.0-only';
  const gplOut = /^GPL-|^AGPL-/.test(outbound);
  if (exception && /Classpath|LLVM|GCC-exception|Autoconf|Bison|Font/i.test(exception))
    return { verdict: 'conditions', note: `${id} WITH ${exception}: the exception lets you link without your code taking on ${id}; ${info.duties}.` };
  switch (info.family) {
    case 'public-domain':
      return { verdict: 'ok', note: 'no conditions' };
    case 'permissive':
      if (id === 'Apache-2.0' && (gpl2only || outbound === 'LGPL-2.1-only'))
        return { verdict: 'conflict', note: 'Apache-2.0 is not compatible with GPL-2.0-only (its patent and indemnity terms are extra restrictions); it is compatible with GPL-3.0.' };
      return { verdict: 'conditions', note: info.duties };
    case 'weak-copyleft':
      if ((id.startsWith('EPL-1.0') || id.startsWith('CDDL')) && gplOut)
        return { verdict: 'conflict', note: `${id} and the GPL each require the combined work to use their own terms; they cannot be combined in one program.` };
      if (id === 'EPL-2.0' && gplOut) return { verdict: 'conditions', note: 'EPL-2.0 is GPL-compatible only if the EPL code names GPL as a "Secondary Licence"; check its notice.' };
      if (id.startsWith('LGPL') && linking === 'static' && outFamily === 'proprietary')
        return { verdict: 'conditions', note: `Static linking with ${id} in closed software requires shipping object files so users can relink with a changed library. ${info.duties}.` };
      if (id === 'LGPL-3.0-only' && gpl2only) return { verdict: 'conflict', note: 'LGPL-3.0 code cannot go into a GPL-2.0-only program.' };
      return { verdict: 'conditions', note: info.duties };
    case 'strong-copyleft':
    case 'network-copyleft': {
      if (outFamily === 'proprietary' || outFamily === 'permissive' || outFamily === 'public-domain' || outFamily === 'weak-copyleft') {
        const aggregate = info.family === 'strong-copyleft' ? ' Using it as a separate program that you only call (not linked) can avoid this.' : '';
        return { verdict: 'conflict', note: `${id} would require the whole product to be released under ${id.replace(/-only|-or-later/, '')}.${aggregate}` };
      }
      if (id === 'CC-BY-SA-4.0')
        return outbound.startsWith('GPL-3.0') || outbound.startsWith('AGPL-3.0')
          ? { verdict: 'conditions', note: 'CC BY-SA 4.0 is one-way compatible with GPL-3.0.' }
          : { verdict: 'conflict', note: 'CC BY-SA 4.0 adaptations must use CC BY-SA or GPL-3.0.' };
      if (id === 'GPL-2.0-only' && /3\.0/.test(outbound)) return { verdict: 'conflict', note: 'GPL-2.0-only code cannot be relicensed under version 3.' };
      if (id.startsWith('GPL-3.0') && gpl2only) return { verdict: 'conflict', note: 'GPL-3.0 code cannot go into a GPL-2.0-only program.' };
      if (id.startsWith('AGPL') && !outbound.startsWith('AGPL'))
        return {
          verdict: outbound.startsWith('GPL-3.0') ? 'conditions' : 'conflict',
          note: outbound.startsWith('GPL-3.0') ? 'GPL-3.0 allows combining with AGPL-3.0 code, but the AGPL part keeps its network source-offer duty.' : 'AGPL code needs an AGPL or GPL-3.0 product.',
        };
      if (id === 'EUPL-1.2' && !gplFamily(outbound) && outbound !== 'EUPL-1.2' && outbound !== 'MPL-2.0')
        return { verdict: 'conflict', note: 'EUPL-1.2 derivatives must use EUPL or a licence from its compatibility appendix.' };
      return { verdict: 'conditions', note: info.duties };
    }
    case 'non-commercial':
      return { verdict: outFamily === 'proprietary' ? 'conflict' : 'conditions', note: `${info.name}: ${info.duties}. Not an open-source licence; commercial products cannot use it.` };
    case 'proprietary':
      return { verdict: id === outbound ? 'ok' : 'conditions', note: `${info.name}: ${info.duties}.` };
    default:
      return { verdict: 'unknown', note: 'review by hand' };
  }
}

const ORDER: Record<Verdict, number> = { ok: 0, conditions: 1, unknown: 2, conflict: 3 };

export function assess(expr: Expr, outbound: string, linking: 'static' | 'dynamic'): Assessment {
  if (expr.kind === 'id') return { ...assessId(expr.id, outbound, linking, expr.exception), chosen: expr.id };
  const parts = expr.items.map((item) => assess(item, outbound, linking));
  if (expr.kind === 'or') return parts.reduce((best, part) => (ORDER[part.verdict] < ORDER[best.verdict] ? part : best));
  const worst = parts.reduce((w, part) => (ORDER[part.verdict] > ORDER[w.verdict] ? part : w));
  return { verdict: worst.verdict, note: parts.map((p) => `${p.chosen}: ${p.note}`).join(' | '), chosen: parts.map((p) => p.chosen).join(' AND ') };
}
