import { ToolError } from '../../lib/errors';
import { mapLimit, net } from '../../platform/net';
import { defineTextTool } from '../types';

/** Host-name endings each crawler's reverse DNS must have, as the operators document. */
export const CRAWLERS: readonly [RegExp, string, readonly string[]][] = [
  [/googlebot|google-inspectiontool|googleother|adsbot-google|mediapartners-google|google-extended|storebot-google/i, 'Google', ['googlebot.com', 'google.com', 'googleusercontent.com']],
  [/bingbot|msnbot|bingpreview|adidxbot/i, 'Bing', ['search.msn.com']],
  [/applebot/i, 'Apple', ['applebot.apple.com']],
  [/yandex/i, 'Yandex', ['yandex.ru', 'yandex.net', 'yandex.com']],
  [/baiduspider/i, 'Baidu', ['baidu.com', 'baidu.jp']],
  [/duckduckbot|duckassistbot/i, 'DuckDuckGo', ['duckduckgo.com']],
  [/petalbot/i, 'Huawei Petal', ['petalsearch.com', 'aspiegel.com']],
  [/seznambot/i, 'Seznam', ['seznam.cz']],
  [/facebookexternalhit|meta-externalagent|facebookbot/i, 'Meta', ['facebook.com', 'fbsv.net', 'tfbnw.net']],
  [/ccbot/i, 'Common Crawl', ['crawl.commoncrawl.org']],
];

const reverseName = (ip: string): string => {
  if (ip.includes(':')) {
    const parts = ip.split('::');
    const head = parts[0] ? parts[0].split(':') : [];
    const tail = parts[1] ? parts[1].split(':') : [];
    const groups = [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail].map((g) => g.padStart(4, '0'));
    return `${groups.join('').split('').reverse().join('.')}.ip6.arpa`;
  }
  return `${ip.split('.').reverse().join('.')}.in-addr.arpa`;
};

export default defineTextTool({
  input: {
    label: 'One per line: IP address and the user agent it claimed',
    sample: '66.249.66.1 Googlebot/2.1\n157.55.39.1 bingbot/2.0\n203.0.113.9 Googlebot/2.1',
    placeholder: '66.249.66.1 Googlebot/2.1',
  },
  output: { label: 'Verdicts' },
  options: [{ key: 'server', label: 'DNS resolver', type: 'text', default: '1.1.1.1' }],
  live: false,
  action: 'Verify',
  mainThread: true,
  async run(input, o) {
    const lines = input
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 200);
    if (!lines.length) throw new ToolError('Type an IP address and the bot name it claimed.');
    // Fails at once, with the reason, where online checks are off or unavailable.
    const transport = net();
    const server = String(o.server).trim() || '1.1.1.1';
    const results = await mapLimit(lines, 6, async (line) => {
      const [ip = '', ...rest] = line.split(/\s+/);
      const ua = rest.join(' ');
      const bot = CRAWLERS.find(([re]) => re.test(ua));
      try {
        const ptr = await transport.dns({ name: reverseName(ip), recordType: 'PTR', server });
        const host = ptr.answers.find((a) => a.recordType === 'PTR')?.data.replace(/\.$/, '') ?? '';
        if (!host) return `${ip}  ✗ no reverse DNS name — not a verified crawler${bot ? ` (claims ${bot[1]})` : ''}`;
        const forward = await transport.dns({ name: host, recordType: ip.includes(':') ? 'AAAA' : 'A', server });
        const confirmed = forward.answers.some((a) => a.data.replace(/\.$/, '').toLowerCase() === ip.toLowerCase());
        const suffixOk = bot ? bot[2].some((d) => host.toLowerCase() === d || host.toLowerCase().endsWith(`.${d}`)) : null;
        if (!confirmed) return `${ip}  ✗ ${host} does not point back to ${ip} — spoofed reverse DNS`;
        if (bot && !suffixOk) return `${ip}  ✗ ${host} is not a ${bot[1]} host (${bot[2].join(', ')}) — fake ${bot[1]} crawler`;
        return `${ip}  ✓ ${host}${bot ? ` — genuine ${bot[1]} crawler` : ' — forward-confirmed (no known crawler named)'}`;
      } catch (e) {
        return `${ip}  ? ${e instanceof Error ? e.message : String(e)}`;
      }
    });
    return {
      output: results.join('\n'),
      info: 'Checked the way the search engines document it: reverse DNS of the IP, the host name’s domain, then a forward lookup that must lead back to the same IP.',
    };
  },
});
