/** iptables-save, nft list ruleset and ufw status rules in one model, with a packet tester. */
import { ToolError } from './errors';

export interface Match {
  proto?: string;
  saddr?: string[];
  daddr?: string[];
  sport?: string[];
  dport?: string[];
  iif?: string;
  oif?: string;
  state?: string[];
  negate: Set<string>;
  unknown: string[];
}

export interface Rule {
  readonly chain: string;
  readonly match: Match;
  readonly verdict: string;
  readonly target?: string;
  readonly text: string;
  readonly line: number;
}

export interface Chain {
  readonly name: string;
  readonly table: string;
  policy?: string;
  hook?: string;
  readonly rules: Rule[];
}

export interface Ruleset {
  readonly format: string;
  readonly chains: Chain[];
}

const BUILTIN: Record<string, string> = { INPUT: 'input', OUTPUT: 'output', FORWARD: 'forward', PREROUTING: 'prerouting', POSTROUTING: 'postrouting' };

function iptables(text: string): Ruleset {
  const chains = new Map<string, Chain>();
  let table = 'filter';
  const chainOf = (name: string): Chain => {
    const id = `${table}/${name}`;
    let c = chains.get(id);
    if (!c) {
      c = { name, table, rules: [], ...(BUILTIN[name] ? { hook: BUILTIN[name] } : {}) };
      chains.set(id, c);
    }
    return c;
  };
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    if (line.startsWith('*')) {
      table = line.slice(1);
      return;
    }
    if (line === 'COMMIT') return;
    const decl = /^:(\S+)\s+(\S+)/.exec(line);
    if (decl?.[1]) {
      const c = chainOf(decl[1]);
      if (decl[2] && decl[2] !== '-') c.policy = decl[2].toLowerCase();
      return;
    }
    const words = line.match(/"[^"]*"|\S+/g) ?? [];
    let cmdChain = '';
    const match: Match = { negate: new Set(), unknown: [] };
    let verdict = '';
    let target: string | undefined;
    let negateNext = false;
    for (let i = 0; i < words.length; i++) {
      const w = words[i] ?? '';
      const next = (): string => (words[++i] ?? '').replace(/^"|"$/g, '');
      const flag = (key: string): void => {
        if (negateNext) match.negate.add(key);
        negateNext = false;
      };
      switch (w) {
        case '-A':
        case '--append':
        case '-I':
          cmdChain = next();
          if (w === '-I' && /^\d+$/.test(words[i + 1] ?? '')) i++;
          break;
        case '!':
          negateNext = true;
          break;
        case '-p':
        case '--protocol':
          match.proto = next().toLowerCase();
          flag('proto');
          break;
        case '-s':
        case '--source':
          match.saddr = next().split(',');
          flag('saddr');
          break;
        case '-d':
        case '--destination':
          match.daddr = next().split(',');
          flag('daddr');
          break;
        case '-i':
        case '--in-interface':
          match.iif = next();
          flag('iif');
          break;
        case '-o':
        case '--out-interface':
          match.oif = next();
          flag('oif');
          break;
        case '--dport':
        case '--destination-port':
        case '--dports':
          match.dport = next().replace(/:/g, '-').split(',');
          flag('dport');
          break;
        case '--sport':
        case '--source-port':
        case '--sports':
          match.sport = next().replace(/:/g, '-').split(',');
          flag('sport');
          break;
        case '--ctstate':
        case '--state':
          match.state = next().toLowerCase().split(',');
          flag('state');
          break;
        case '-m':
        case '--match':
          next();
          break;
        case '-j':
        case '--jump':
        case '-g':
        case '--goto': {
          const t = next();
          verdict = ['ACCEPT', 'DROP', 'REJECT', 'RETURN', 'LOG', 'MASQUERADE', 'DNAT', 'SNAT', 'MARK', 'REDIRECT'].includes(t) ? t.toLowerCase() : 'jump';
          if (verdict === 'jump') target = t;
          break;
        }
        default:
          if (
            w.startsWith('--') &&
            !['--to-destination', '--to-source', '--to-ports', '--log-prefix', '--reject-with', '--comment', '--limit', '--limit-burst', '--icmp-type', '--set-mark', '--tcp-flags', '--syn'].includes(
              w,
            )
          )
            match.unknown.push(w);
          if (['--to-destination', '--to-source', '--to-ports', '--log-prefix', '--reject-with', '--comment', '--limit', '--limit-burst', '--icmp-type', '--set-mark'].includes(w)) next();
          if (w === '--tcp-flags') i += 2;
      }
    }
    if (!cmdChain) return;
    chainOf(cmdChain).rules.push({ chain: cmdChain, match, verdict: verdict || 'continue', ...(target ? { target } : {}), text: line, line: index + 1 });
  });
  return { format: 'iptables', chains: [...chains.values()] };
}

function nft(text: string): Ruleset {
  const chains: Chain[] = [];
  let table = '';
  let current: Chain | null = null;
  const clean = text.replace(/#[^\n]*/g, '');
  clean.split('\n').forEach((raw, index) => {
    const line = raw.trim().replace(/;\s*$/, '');
    if (!line) return;
    const t = /^table\s+(\S+)\s+(\S+)\s*\{/.exec(line);
    if (t) {
      table = `${t[1]} ${t[2]}`;
      return;
    }
    const c = /^chain\s+(\S+)\s*\{/.exec(line);
    if (c?.[1]) {
      current = { name: c[1], table, rules: [] };
      chains.push(current);
      return;
    }
    if (line === '}' || !current) {
      if (line === '}' && current) current = null;
      return;
    }
    const chain: Chain = current;
    const hook = /type\s+\w+\s+hook\s+(\w+)/.exec(line);
    if (hook?.[1]) {
      chain.hook = hook[1];
      const policy = /policy\s+(\w+)/.exec(line);
      if (policy?.[1]) chain.policy = policy[1];
      return;
    }
    if (/^policy\s+\w+/.test(line)) {
      chain.policy = /^policy\s+(\w+)/.exec(line)?.[1] ?? 'accept';
      return;
    }
    const match: Match = { negate: new Set(), unknown: [] };
    const set = (value: string): string[] =>
      value
        .replace(/^\{\s*|\s*\}$/g, '')
        .split(/\s*,\s*/)
        .map((v) => v.replace(/^"|"$/g, ''));
    const VALUE = String.raw`(!=\s*)?(\{[^}]*\}|\S+)`;
    const grab = (re: RegExp, key: keyof Match, transform = set): void => {
      const m = re.exec(line);
      if (!m) return;
      if (m[1]) match.negate.add(key);
      (match as unknown as Record<string, unknown>)[key] = transform(m[2] ?? '');
    };
    grab(new RegExp(`\\bip6?\\s+saddr\\s+${VALUE}`), 'saddr');
    grab(new RegExp(`\\bip6?\\s+daddr\\s+${VALUE}`), 'daddr');
    grab(new RegExp(`\\b(?:tcp|udp|th)\\s+dport\\s+${VALUE}`), 'dport');
    grab(new RegExp(`\\b(?:tcp|udp|th)\\s+sport\\s+${VALUE}`), 'sport');
    grab(new RegExp(`\\bct\\s+state\\s+${VALUE}`), 'state');
    const proto = /\b(tcp|udp|icmp|icmpv6)\b(?=\s+(?:dport|sport|type|flags))|\b(?:ip\s+protocol|meta\s+l4proto)\s+(\w+)/.exec(line);
    if (proto) match.proto = proto[1] ?? proto[2];
    const iif = /\biif(?:name)?\s+"?([\w.*-]+)"?/.exec(line);
    if (iif?.[1]) match.iif = iif[1];
    const oif = /\boif(?:name)?\s+"?([\w.*-]+)"?/.exec(line);
    if (oif?.[1]) match.oif = oif[1];
    const verdictMatch = /\b(accept|drop|reject|return|masquerade|log)\b|\b(jump|goto)\s+(\S+)/.exec(line);
    const verdict = verdictMatch?.[1] ?? (verdictMatch?.[2] ? 'jump' : 'continue');
    chain.rules.push({ chain: chain.name, match, verdict, ...(verdictMatch?.[3] ? { target: verdictMatch[3] } : {}), text: line, line: index + 1 });
  });
  return { format: 'nftables', chains };
}

function ufw(text: string): Ruleset {
  const input: Chain = { name: 'ufw incoming', table: 'ufw', hook: 'input', rules: [] };
  const output: Chain = { name: 'ufw outgoing', table: 'ufw', hook: 'output', rules: [] };
  const forward: Chain = { name: 'ufw routed', table: 'ufw', hook: 'forward', rules: [] };
  const defaults = /Default:\s*(\w+)\s*\(incoming\),\s*(\w+)\s*\(outgoing\),\s*(\w+)\s*\(routed\)/i.exec(text);
  const policy = (word: string | undefined): string => (word === 'allow' ? 'accept' : word === 'reject' ? 'reject' : word === 'disabled' ? 'accept' : 'drop');
  input.policy = policy(defaults?.[1] ?? 'deny');
  output.policy = policy(defaults?.[2] ?? 'allow');
  forward.policy = policy(defaults?.[3] ?? 'deny');
  text.split('\n').forEach((raw, index) => {
    const m = /^(?:\[\s*\d+\]\s*)?(.+?)\s{2,}(ALLOW|DENY|REJECT|LIMIT)(?:\s+(IN|OUT|FWD))?\s{2,}(.+?)\s*(?:#.*)?$/.exec(raw.trim());
    if (!m?.[1] || !m[2] || !m[4]) return;
    if (/^To$/i.test(m[1])) return;
    const dir = m[3] ?? 'IN';
    const chain = dir === 'OUT' ? output : dir === 'FWD' ? forward : input;
    const match: Match = { negate: new Set(), unknown: [] };
    const to = m[1].replace(/\s*\(v6\)/, '');
    const from = m[4].replace(/\s*\(v6\)/, '');
    const port = /^(?:(\S+)\s+)?([\d,:]+)(?:\/(tcp|udp))?$/.exec(to) ?? /^(?:(\S+)\s+)?(\d[\d,:]*)\/(tcp|udp)$/.exec(to);
    if (port) {
      match.dport = (port[2] ?? '').replace(/:/g, '-').split(',');
      if (port[3]) match.proto = port[3];
      if (port[1] && port[1] !== 'Anywhere') match.daddr = [port[1]];
    } else if (to !== 'Anywhere') {
      const app = /^(\S+)(?:\s+on\s+(\S+))?$/.exec(to);
      if (/^[\d.:/a-f]+$/i.test(app?.[1] ?? '')) match.daddr = [app?.[1] ?? ''];
      else match.unknown.push(`application profile ${to}`);
    }
    if (from !== 'Anywhere') match.saddr = [from.split(/\s+/)[0] ?? from];
    const verdict = m[2] === 'ALLOW' || m[2] === 'LIMIT' ? 'accept' : m[2] === 'REJECT' ? 'reject' : 'drop';
    chain.rules.push({ chain: chain.name, match, verdict, text: raw.trim(), line: index + 1 });
  });
  return { format: 'ufw', chains: [input, output, forward] };
}

export function parseRuleset(text: string): Ruleset {
  if (/^\s*table\s+\S+\s+\S+\s*\{/m.test(text)) return nft(text);
  if (/^\s*(\*\w+|-A\s|:\w+\s)/m.test(text)) return iptables(text);
  if (/^Status:|Default:.*\(incoming\)|ALLOW|DENY/m.test(text)) return ufw(text);
  throw new ToolError('Paste the output of "iptables-save", "nft list ruleset" or "ufw status verbose".');
}

/* ---------- packet test ---------- */

export interface TestPacket {
  readonly hook: string;
  readonly proto: string;
  readonly src: string;
  readonly dst: string;
  readonly sport: number;
  readonly dport: number;
  readonly iif: string;
  readonly oif: string;
  readonly state: string;
}

function ipToBig(ip: string): { v: bigint; bits: number } | null {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return { v: ip.split('.').reduce((acc, part) => (acc << 8n) | BigInt(Number(part) & 255), 0n), bits: 32 };
  if (ip.includes(':')) {
    const [head, tail] = ip.split('::');
    const h = head ? head.split(':') : [];
    const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
    const parts = tail !== undefined ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
    if (parts.length !== 8) return null;
    return { v: parts.reduce((acc, part) => (acc << 16n) | BigInt(Number.parseInt(part || '0', 16)), 0n), bits: 128 };
  }
  return null;
}

export function inCidr(ip: string, cidr: string): boolean {
  if (cidr === '0.0.0.0/0' || cidr === '::/0' || cidr === 'any' || cidr === 'Anywhere') return true;
  const [net, lenText] = cidr.split('/');
  const a = ipToBig(ip);
  const b = ipToBig(net ?? '');
  if (!a || !b || a.bits !== b.bits) return false;
  const len = lenText === undefined ? b.bits : Number(lenText);
  const shift = BigInt(b.bits - len);
  return a.v >> shift === b.v >> shift;
}

const portIn = (port: number, list: string[]): boolean =>
  list.some((p) => {
    const [a, b] = p.split('-').map((x) => Number(x));
    if (a === undefined || Number.isNaN(a)) return false;
    return b === undefined || Number.isNaN(b) ? port === a : port >= a && port <= b;
  });

export function ruleMatches(rule: Rule, p: TestPacket): boolean {
  const m = rule.match;
  const check = (key: string, ok: boolean): boolean => (m.negate.has(key) ? !ok : ok);
  if (m.proto && m.proto !== 'all' && !check('proto', m.proto === p.proto || (m.proto === '6' && p.proto === 'tcp') || (m.proto === '17' && p.proto === 'udp'))) return false;
  if (
    m.saddr &&
    !check(
      'saddr',
      m.saddr.some((c) => inCidr(p.src, c)),
    )
  )
    return false;
  if (
    m.daddr &&
    !check(
      'daddr',
      m.daddr.some((c) => inCidr(p.dst, c)),
    )
  )
    return false;
  if (m.dport && !check('dport', portIn(p.dport, m.dport))) return false;
  if (m.sport && !check('sport', portIn(p.sport, m.sport))) return false;
  const iface = (want: string, have: string): boolean => want === have || (want.endsWith('+') && have.startsWith(want.slice(0, -1))) || (want.endsWith('*') && have.startsWith(want.slice(0, -1)));
  if (m.iif && !check('iif', iface(m.iif, p.iif))) return false;
  if (m.oif && !check('oif', iface(m.oif, p.oif))) return false;
  if (m.state && !check('state', m.state.includes(p.state))) return false;
  return true;
}

export function trace(rules: Ruleset, p: TestPacket): { verdict: string; steps: string[] } {
  const steps: string[] = [];
  const entry = rules.chains.filter((c) => c.hook === p.hook && (c.table === 'filter' || c.table.endsWith('filter') || c.table === 'ufw' || rules.format === 'nftables'));
  if (entry.length === 0) return { verdict: 'accept', steps: [`No ${p.hook} chain: the packet is accepted.`] };
  const byName = new Map(rules.chains.map((c) => [`${c.table}/${c.name}`, c]));
  const walk = (chain: Chain, depth: number): string | null => {
    if (depth > 20) return null;
    for (const [i, rule] of chain.rules.entries()) {
      if (!ruleMatches(rule, p)) continue;
      steps.push(`${'  '.repeat(depth)}${chain.name} rule ${i + 1}: ${rule.text}`);
      if (rule.match.unknown.length) steps.push(`${'  '.repeat(depth)}  (not checked: ${rule.match.unknown.join(', ')})`);
      if (rule.verdict === 'jump' && rule.target) {
        const target = byName.get(`${chain.table}/${rule.target}`);
        if (target) {
          const result = walk(target, depth + 1);
          if (result) return result;
        }
        continue;
      }
      if (rule.verdict === 'return') return null;
      if (['accept', 'drop', 'reject'].includes(rule.verdict)) return rule.verdict;
    }
    return null;
  };
  let verdict = 'accept';
  for (const chain of entry) {
    const result = walk(chain, 0);
    if (result) {
      verdict = result;
      if (result !== 'accept') break;
      continue;
    }
    steps.push(`${chain.name}: no rule decided, so the chain policy (${chain.policy ?? 'accept'}) applies.`);
    verdict = chain.policy ?? 'accept';
    if (verdict !== 'accept') break;
  }
  return { verdict, steps };
}

export function lint(rules: Ruleset): string[] {
  const out: string[] = [];
  for (const chain of rules.chains) {
    const final = chain.rules.findIndex(
      (r) =>
        ['accept', 'drop', 'reject'].includes(r.verdict) &&
        !r.match.proto &&
        !r.match.saddr &&
        !r.match.daddr &&
        !r.match.dport &&
        !r.match.sport &&
        !r.match.iif &&
        !r.match.oif &&
        !r.match.state &&
        r.match.unknown.length === 0,
    );
    if (final !== -1 && final < chain.rules.length - 1)
      out.push(`${chain.name}: rule ${final + 1} (${chain.rules[final]?.text}) matches everything, so the ${chain.rules.length - final - 1} rule(s) after it never run.`);
    const seen = new Map<string, number>();
    chain.rules.forEach((r, i) => {
      const key = JSON.stringify([r.match.proto, r.match.saddr, r.match.daddr, r.match.dport, r.match.sport, r.match.iif, r.match.state, r.verdict, r.target]);
      const first = seen.get(key);
      if (first !== undefined) out.push(`${chain.name}: rule ${i + 1} repeats rule ${first + 1}.`);
      else seen.set(key, i);
      if (r.verdict === 'accept' && r.match.dport && portIn(22, r.match.dport) && (!r.match.saddr || r.match.saddr.some((s) => s === '0.0.0.0/0' || s === 'Anywhere')) && chain.hook === 'input')
        out.push(`${chain.name}: rule ${i + 1} opens SSH (port 22) to every address.`);
    });
    if (chain.hook === 'input' && (chain.policy ?? 'accept') === 'accept' && !chain.rules.some((r) => r.verdict === 'drop' || r.verdict === 'reject'))
      out.push(`${chain.name}: the default is to accept and no rule drops anything, so this filters nothing.`);
    if (chain.hook === 'input' && (chain.policy === 'drop' || chain.policy === 'reject') && rules.format !== 'ufw' && !chain.rules.some((r) => r.match.state?.includes('established')))
      out.push(`${chain.name}: drops by default but has no rule for established connections, so replies to outgoing traffic are dropped too.`);
  }
  return out;
}
