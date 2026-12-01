import { esc, figure, INK, MUTED } from '../../lib/eng/plot';
import { ToolError } from '../../lib/errors';
import { decodeAll, type Packet } from '../../lib/pcap';
import { defineTextTool, type Field } from '../types';

/** A nine-packet capture: ARP, DNS, a TLS handshake start, HTTP and ping. */
const SAMPLE =
  '1MOyoQIABAAAAAAAAAAAAP//AAABAAAAALlVaQAAAAAqAAAAKgAAAP///////6q7zAAAAQgGAAEIAAYEAAGqu8wAAAHAqAEUAAAAAAAAwKgBAQC5VWkoFwIATwAAAE8AAACqu8wAAAKqu8wAAAEIAEUAAEEAAUAAQBEAAMCoARTAqAEBzwkANQAtAAAaKwEAAAEAAAAAAAAHZ2FsbGVyeQdleGFtcGxlA29yZwAAAQABALlVaVAuBABfAAAAXwAAAKq7zAAAAaq7zAAAAggARQAAUQABQABAEQAAwKgBAcCoARQANc8JAD0AABorgYAAAQABAAAAAAdnYWxsZXJ5B2V4YW1wbGUDb3JnAAABAAHADAABAAEAAAEsAARduNgiAblVaXhFBgA2AAAANgAAAKq7zAAAAqq7zAAAAQgARQAAKAABQABABgAAwKgBFF242CLDUAG7AAAD6AAAAABQAvrwAAAAAAG5VWmgXAgANgAAADYAAACqu8wAAAGqu8wAAAIIAEUAACgAAUAAQAYAAF242CLAqAEUAbvDUAAAE4gAAAPpUBL68AAAAAABuVVpyHMKADYAAAA2AAAAqrvMAAACqrvMAAABCABFAAAoAAFAAEAGAADAqAEUXbjYIsNQAbsAAAPpAAATiVAQ+vAAAAAAArlVafCKDACGAAAAhgAAAKq7zAAAAqq7zAAAAQgARQAAeAABQABABgAAwKgBFF242CLDUAG7AAAD6QAAE4lQGPrwAAAAABYDAQBLAQAARwMDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAITAQEAABwAAAAYABYAABNnYWxsZXJ5LmV4YW1wbGUub3JnArlVaRiiDgCGAAAAhgAAAKq7zAAAAqq7zAAAAQgARQAAeAABQABABgAAwKgBFF242CLDUQBQAAAbWAAAIyhQGPrwAAAAAEdFVCAvZXhoaWJpdHM/bGFuZz1lbiBIVFRQLzEuMQ0KSG9zdDogZ2FsbGVyeS5leGFtcGxlLm9yZw0KVXNlci1BZ2VudDoga2lvc2sNCg0KArlVaQB3AQAuAAAALgAAAKq7zAAAAqq7zAAAAQgARQAAIAABQABAAQAAwKgBFMCoAQEIAAAAABAAAXBpbmc=';

function bytesOf(text: string): Uint8Array {
  const clean = text.trim();
  if (/^[0-9a-fA-F\s:]+$/.test(clean)) return Uint8Array.from(clean.replace(/[\s:]/g, '').match(/../g) ?? [], (h) => Number.parseInt(h, 16));
  try {
    return Uint8Array.from(atob(clean.replace(/\s/g, '')), (c) => c.charCodeAt(0));
  } catch {
    throw new ToolError('Open a .pcap or .pcapng file (typed input is read as Base64 or hex).');
  }
}

function matches(p: Packet, filter: string): boolean {
  if (!filter) return true;
  return filter
    .toLowerCase()
    .split(/\s+and\s+|\s*&&\s*/)
    .every((term) => {
      const port = /^port\s+(\d+)$/.exec(term);
      if (port) return p.srcPort === Number(port[1]) || p.dstPort === Number(port[1]);
      const host = /^(?:host|ip)\s+(\S+)$/.exec(term);
      if (host) return p.src === host[1] || p.dst === host[1];
      return p.stack.some((s) => s.toLowerCase() === term) || p.protocol.toLowerCase() === term || `${p.src} ${p.dst} ${p.info}`.toLowerCase().includes(term);
    });
}

function timeline(packets: readonly Packet[]): string {
  const span = Math.max(1e-6, packets[packets.length - 1]?.time ?? 1);
  const bins = 60;
  const counts = new Array<number>(bins).fill(0);
  for (const p of packets) counts[Math.min(bins - 1, Math.floor((p.time / span) * bins))]++;
  const max = Math.max(1, ...counts);
  const w = 600;
  const h = 150;
  const bw = w / bins;
  const bars = counts.map((c, i) => `<rect x='${50 + i * bw}' y='${30 + h - (c / max) * h}' width='${Math.max(1, bw - 1)}' height='${(c / max) * h}' fill='#4c7dbf'/>`).join('');
  const axis = `<path d='M50 ${30 + h}H${50 + w}' stroke='${INK}'/><text x='50' y='${h + 46}' font-size='11' fill='${MUTED}' font-family='Barlow, system-ui, sans-serif'>0 s</text><text x='${50 + w}' y='${h + 46}' text-anchor='end' font-size='11' fill='${MUTED}' font-family='Barlow, system-ui, sans-serif'>${esc(span.toFixed(3))} s</text><text x='44' y='34' text-anchor='end' font-size='11' fill='${MUTED}' font-family='Barlow, system-ui, sans-serif'>${max}</text>`;
  return figure(w + 70, h + 56, bars + axis, 'Packets over time');
}

export default defineTextTool({
  input: { label: 'Capture file (.pcap or .pcapng)', binary: true, accept: '.pcap,.pcapng,.cap', sample: SAMPLE, placeholder: 'Open a capture saved by Wireshark or tcpdump' },
  output: { label: 'Packets' },
  options: [
    {
      key: 'view',
      label: 'Show',
      type: 'select',
      choices: [
        { value: 'packets', label: 'Packet list' },
        { value: 'conversations', label: 'Conversations' },
        { value: 'protocols', label: 'Protocol hierarchy' },
        { value: 'names', label: 'Names seen (DNS, TLS SNI, HTTP hosts)' },
      ],
      default: 'packets',
    },
    { key: 'filter', label: 'Filter', type: 'text', default: '', placeholder: 'dns · tcp and port 443 · host 10.0.0.5', mono: true, wide: true },
    { key: 'limit', label: 'Rows to list', type: 'number', default: 2000, min: 10, max: 100000, step: 100 },
  ],
  run(input, o, ctx) {
    const bytes = ctx.file ? ctx.file.bytes : bytesOf(input);
    const { packets: all, format } = decodeAll(bytes);
    const packets = all.filter((p) => matches(p, o.filter.trim()));
    const totalBytes = packets.reduce((s, p) => s + p.length, 0);
    const duration = packets.length ? (packets[packets.length - 1]?.time ?? 0) - (packets[0]?.time ?? 0) : 0;
    const fields: Field[] = [
      { label: 'Format', value: format },
      { label: 'Packets', value: o.filter.trim() ? `${packets.length.toLocaleString('en')} of ${all.length.toLocaleString('en')}` : all.length.toLocaleString('en') },
      { label: 'Bytes', value: totalBytes.toLocaleString('en') },
      { label: 'Duration', value: `${duration.toFixed(3)} s` },
    ];
    let output = '';
    if (o.view === 'conversations') {
      const map = new Map<string, { packets: number; bytes: number; first: number; last: number }>();
      for (const p of packets) {
        if (!p.src || !p.dst) continue;
        const [a, b] = [`${p.src}${p.srcPort !== undefined ? `:${p.srcPort}` : ''}`, `${p.dst}${p.dstPort !== undefined ? `:${p.dstPort}` : ''}`].sort();
        const key = `${p.protocol === 'ARP' ? 'ARP' : p.stack.includes('TCP') ? 'TCP' : p.stack.includes('UDP') ? 'UDP' : (p.stack[1] ?? p.protocol)}  ${a} ⇄ ${b}`;
        const c = map.get(key) ?? { packets: 0, bytes: 0, first: p.time, last: p.time };
        c.packets++;
        c.bytes += p.length;
        c.last = p.time;
        map.set(key, c);
      }
      output = [
        'packets     bytes  duration  conversation',
        ...[...map].sort((x, y) => y[1].bytes - x[1].bytes).map(([k, c]) => `${String(c.packets).padStart(7)}${String(c.bytes).padStart(10)}${(c.last - c.first).toFixed(3).padStart(10)}  ${k}`),
      ].join('\n');
    } else if (o.view === 'protocols') {
      const map = new Map<string, { packets: number; bytes: number }>();
      for (const p of packets) {
        for (let depth = 1; depth <= p.stack.length; depth++) {
          const key = p.stack.slice(0, depth).join(' / ');
          const c = map.get(key) ?? { packets: 0, bytes: 0 };
          c.packets++;
          c.bytes += p.length;
          map.set(key, c);
        }
      }
      output = [
        '  share  packets     bytes  protocol',
        ...[...map]
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(
            ([k, c]) =>
              `${((c.packets / Math.max(1, packets.length)) * 100).toFixed(1).padStart(6)}%${String(c.packets).padStart(9)}${String(c.bytes).padStart(10)}  ${'  '.repeat(k.split(' / ').length - 1)}${k.split(' / ').pop()}`,
          ),
      ].join('\n');
    } else if (o.view === 'names') {
      const dns = new Map<string, number>();
      const sni = new Map<string, number>();
      const hosts = new Map<string, number>();
      for (const p of packets) {
        if (p.dns) dns.set(p.dns, (dns.get(p.dns) ?? 0) + 1);
        if (p.sni) sni.set(p.sni, (sni.get(p.sni) ?? 0) + 1);
        if (p.httpHost) hosts.set(p.httpHost, (hosts.get(p.httpHost) ?? 0) + 1);
      }
      const list = (title: string, m: Map<string, number>): string[] => [`${title} (${m.size}):`, ...[...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `  ${String(n).padStart(5)}  ${k}`), ''];
      output = [...list('DNS names', dns), ...list('TLS server names (SNI)', sni), ...list('HTTP hosts', hosts)].join('\n');
    } else {
      const rows = packets.slice(0, o.limit);
      const w = Math.min(39, Math.max(6, ...rows.map((p) => Math.max(p.src.length, p.dst.length))));
      output = [
        `${'No.'.padStart(6)}  ${'Time'.padStart(10)}  ${'Source'.padEnd(w)}  ${'Destination'.padEnd(w)}  ${'Protocol'.padEnd(8)} ${'Len'.padStart(5)}  Info`,
        ...rows.map(
          (p) => `${String(p.no).padStart(6)}  ${p.time.toFixed(6).padStart(10)}  ${p.src.padEnd(w)}  ${p.dst.padEnd(w)}  ${p.protocol.padEnd(8)} ${String(p.length).padStart(5)}  ${p.info}`,
        ),
      ].join('\n');
      if (packets.length > rows.length) output += `\n… ${packets.length - rows.length} more`;
    }
    return { output, fields, ...(packets.length > 1 ? { preview: { kind: 'svg' as const, svg: timeline(packets) } } : {}) };
  },
});
