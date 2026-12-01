/** Reads pcap and pcapng captures and decodes the common protocols (no capture, no injection). */
import { ToolError } from './errors';

export interface Packet {
  readonly no: number;
  readonly time: number;
  readonly length: number;
  readonly src: string;
  readonly dst: string;
  readonly protocol: string;
  readonly info: string;
  /** Protocol stack, outermost first. */
  readonly stack: string[];
  readonly srcPort?: number;
  readonly dstPort?: number;
  readonly dns?: string;
  readonly sni?: string;
  readonly httpHost?: string;
}

interface RawPacket {
  readonly time: number;
  readonly link: number;
  readonly data: Uint8Array;
  readonly length: number;
}

export function readCapture(bytes: Uint8Array): { packets: RawPacket[]; format: string } {
  if (bytes.length < 24) throw new ToolError('The file is too short to be a capture.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, false);
  const packets: RawPacket[] = [];
  if (magic === 0xa1b2c3d4 || magic === 0xd4c3b2a1 || magic === 0xa1b23c4d || magic === 0x4d3cb2a1) {
    const le = magic === 0xd4c3b2a1 || magic === 0x4d3cb2a1;
    const nano = magic === 0xa1b23c4d || magic === 0x4d3cb2a1;
    const link = view.getUint32(20, le) & 0xffff;
    let at = 24;
    while (at + 16 <= bytes.length) {
      const sec = view.getUint32(at, le);
      const frac = view.getUint32(at + 4, le);
      const caplen = view.getUint32(at + 8, le);
      const len = view.getUint32(at + 12, le);
      if (at + 16 + caplen > bytes.length) break;
      packets.push({ time: sec + frac / (nano ? 1e9 : 1e6), link, data: bytes.subarray(at + 16, at + 16 + caplen), length: len });
      at += 16 + caplen;
    }
    return { packets, format: `pcap${nano ? ' (nanoseconds)' : ''}` };
  }
  if (magic === 0x0a0d0d0a) {
    let le = true;
    let at = 0;
    const interfaces: { link: number; resolution: number }[] = [];
    while (at + 12 <= bytes.length) {
      const type = view.getUint32(at, le);
      if (type === 0x0a0d0d0a) {
        le = view.getUint32(at + 8, true) === 0x1a2b3c4d;
        interfaces.length = 0;
      }
      const length = view.getUint32(at + 4, le);
      if (length < 12 || at + length > bytes.length) break;
      if (type === 1) {
        let resolution = 1e-6;
        let opt = at + 16;
        while (opt + 4 <= at + length - 4) {
          const code = view.getUint16(opt, le);
          const olen = view.getUint16(opt + 2, le);
          if (code === 0) break;
          if (code === 9 && olen >= 1) {
            const v = bytes[opt + 4] ?? 6;
            resolution = v & 0x80 ? 2 ** -(v & 0x7f) : 10 ** -v;
          }
          opt += 4 + Math.ceil(olen / 4) * 4;
        }
        interfaces.push({ link: view.getUint16(at + 8, le), resolution });
      } else if (type === 6) {
        const iface = interfaces[view.getUint32(at + 8, le)] ?? { link: 1, resolution: 1e-6 };
        const ts = view.getUint32(at + 12, le) * 2 ** 32 + view.getUint32(at + 16, le);
        const caplen = view.getUint32(at + 20, le);
        const len = view.getUint32(at + 24, le);
        packets.push({ time: ts * iface.resolution, link: iface.link, data: bytes.subarray(at + 28, at + 28 + caplen), length: len });
      } else if (type === 3) {
        const iface = interfaces[0] ?? { link: 1, resolution: 1e-6 };
        const len = view.getUint32(at + 8, le);
        packets.push({ time: 0, link: iface.link, data: bytes.subarray(at + 12, at + 12 + Math.min(len, length - 16)), length: len });
      }
      at += length;
    }
    return { packets, format: 'pcapng' };
  }
  throw new ToolError('This is not a pcap or pcapng capture (unknown file signature).');
}

const mac = (b: Uint8Array, at: number): string => Array.from(b.subarray(at, at + 6), (x) => x.toString(16).padStart(2, '0')).join(':');
const ipv4 = (b: Uint8Array, at: number): string => Array.from(b.subarray(at, at + 4)).join('.');
function ipv6(b: Uint8Array, at: number): string {
  const words: string[] = [];
  for (let i = 0; i < 16; i += 2) words.push((((b[at + i] ?? 0) << 8) | (b[at + i + 1] ?? 0)).toString(16));
  return words
    .join(':')
    .replace(/(^|:)0(:0)+(:|$)/, '::')
    .replace(/:{3,}/, '::');
}

const PORTS: Record<number, string> = {
  20: 'FTP-DATA',
  21: 'FTP',
  22: 'SSH',
  23: 'Telnet',
  25: 'SMTP',
  53: 'DNS',
  67: 'DHCP',
  68: 'DHCP',
  69: 'TFTP',
  80: 'HTTP',
  110: 'POP3',
  123: 'NTP',
  137: 'NetBIOS',
  143: 'IMAP',
  161: 'SNMP',
  389: 'LDAP',
  443: 'TLS',
  445: 'SMB',
  465: 'SMTPS',
  514: 'Syslog',
  587: 'SMTP',
  853: 'DoT',
  993: 'IMAPS',
  995: 'POP3S',
  1883: 'MQTT',
  1900: 'SSDP',
  3306: 'MySQL',
  3389: 'RDP',
  5353: 'mDNS',
  5432: 'PostgreSQL',
  6379: 'Redis',
  8080: 'HTTP',
  8443: 'TLS',
  8883: 'MQTT-TLS',
  27017: 'MongoDB',
};

function dnsName(b: Uint8Array, start: number, base: number): [string, number] {
  const labels: string[] = [];
  let at = start;
  let jumped = false;
  let end = start;
  for (let guard = 0; guard < 128; guard++) {
    const len = b[at] ?? 0;
    if (len === 0) {
      if (!jumped) end = at + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (!jumped) end = at + 2;
      at = base + (((len & 0x3f) << 8) | (b[at + 1] ?? 0));
      jumped = true;
      continue;
    }
    labels.push(new TextDecoder().decode(b.subarray(at + 1, at + 1 + len)));
    at += 1 + len;
  }
  return [labels.join('.') || '.', end];
}

const DNS_TYPES: Record<number, string> = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 65: 'HTTPS', 255: 'ANY' };

function dns(b: Uint8Array, at: number): { info: string; name: string } | null {
  if (b.length < at + 12) return null;
  const flags = ((b[at + 2] ?? 0) << 8) | (b[at + 3] ?? 0);
  const qd = ((b[at + 4] ?? 0) << 8) | (b[at + 5] ?? 0);
  const an = ((b[at + 6] ?? 0) << 8) | (b[at + 7] ?? 0);
  if (qd === 0) return null;
  const [name, after] = dnsName(b, at + 12, at);
  const qtype = ((b[after] ?? 0) << 8) | (b[after + 1] ?? 0);
  const response = (flags & 0x8000) !== 0;
  const rcode = flags & 0xf;
  let answers = '';
  if (response && an > 0) {
    let p = after + 4;
    const found: string[] = [];
    for (let i = 0; i < an && p < b.length; i++) {
      const [, afterName] = dnsName(b, p, at);
      const type = ((b[afterName] ?? 0) << 8) | (b[afterName + 1] ?? 0);
      const rdlen = ((b[afterName + 8] ?? 0) << 8) | (b[afterName + 9] ?? 0);
      const rd = afterName + 10;
      if (type === 1 && rdlen === 4) found.push(ipv4(b, rd));
      else if (type === 28 && rdlen === 16) found.push(ipv6(b, rd));
      else if (type === 5) found.push(`CNAME ${dnsName(b, rd, at)[0]}`);
      p = rd + rdlen;
    }
    answers = found.length ? ` → ${found.join(', ')}` : '';
  }
  const txid = (((b[at] ?? 0) << 8) | (b[at + 1] ?? 0)).toString(16).padStart(4, '0');
  return {
    info: `${response ? 'Standard query response' : 'Standard query'} 0x${txid} ${DNS_TYPES[qtype] ?? qtype} ${name}${answers}${response && rcode ? ` (error ${rcode === 3 ? 'NXDOMAIN' : rcode})` : ''}`,
    name,
  };
}

function tlsSni(b: Uint8Array, at: number): string | null {
  if (b[at] !== 22 || b[at + 5] !== 1) return null;
  let p = at + 9 + 2 + 32;
  p += 1 + (b[p] ?? 0);
  p += 2 + (((b[p] ?? 0) << 8) | (b[p + 1] ?? 0));
  p += 1 + (b[p] ?? 0);
  const extEnd = p + 2 + (((b[p] ?? 0) << 8) | (b[p + 1] ?? 0));
  p += 2;
  while (p + 4 <= Math.min(extEnd, b.length)) {
    const type = ((b[p] ?? 0) << 8) | (b[p + 1] ?? 0);
    const len = ((b[p + 2] ?? 0) << 8) | (b[p + 3] ?? 0);
    if (type === 0) {
      const nameLen = ((b[p + 7] ?? 0) << 8) | (b[p + 8] ?? 0);
      return new TextDecoder().decode(b.subarray(p + 9, p + 9 + nameLen));
    }
    p += 4 + len;
  }
  return null;
}

export function decode(raw: RawPacket, no: number, start: number): Packet {
  const b = raw.data;
  const stack: string[] = [];
  let src = '';
  let dst = '';
  let protocol = 'Unknown';
  let info = '';
  let at = 0;
  let ethertype = -1;
  const extra: { -readonly [K in keyof Packet]?: Packet[K] } = {};
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (p: number): number => (p + 2 <= b.length ? view.getUint16(p, false) : 0);
  switch (raw.link) {
    case 1:
      if (b.length < 14) break;
      stack.push('Ethernet');
      src = mac(b, 6);
      dst = mac(b, 0);
      ethertype = u16(12);
      at = 14;
      while (ethertype === 0x8100 || ethertype === 0x88a8) {
        stack.push(`VLAN ${u16(at) & 0xfff}`);
        ethertype = u16(at + 2);
        at += 4;
      }
      break;
    case 113:
      stack.push('Linux cooked');
      ethertype = u16(14);
      at = 16;
      break;
    case 276:
      stack.push('Linux cooked v2');
      ethertype = u16(0);
      at = 20;
      break;
    case 0:
    case 108: {
      const family = view.getUint32(0, true);
      ethertype = family === 2 ? 0x0800 : family === 24 || family === 28 || family === 30 ? 0x86dd : -1;
      at = 4;
      stack.push('Loopback');
      break;
    }
    case 101:
    case 228:
    case 229:
    case 12:
      ethertype = (b[0] ?? 0) >> 4 === 6 ? 0x86dd : 0x0800;
      break;
    default:
      info = `Link type ${raw.link} is not decoded`;
  }
  let l4 = -1;
  let payload = at;
  if (ethertype === 0x0806 && b.length >= at + 28) {
    protocol = 'ARP';
    stack.push('ARP');
    const op = u16(at + 6);
    const spa = ipv4(b, at + 14);
    const tpa = ipv4(b, at + 24);
    info = op === 1 ? `Who has ${tpa}? Tell ${spa}` : op === 2 ? `${spa} is at ${mac(b, at + 8)}` : `ARP opcode ${op}`;
  } else if (ethertype === 0x0800 && b.length >= at + 20) {
    stack.push('IPv4');
    const ihl = ((b[at] ?? 0x45) & 0xf) * 4;
    l4 = b[at + 9] ?? -1;
    src = ipv4(b, at + 12);
    dst = ipv4(b, at + 16);
    const fragment = u16(at + 6) & 0x1fff;
    payload = at + ihl;
    protocol = 'IPv4';
    if (fragment) {
      info = `Fragment at offset ${fragment * 8}`;
      l4 = -1;
    }
  } else if (ethertype === 0x86dd && b.length >= at + 40) {
    stack.push('IPv6');
    l4 = b[at + 6] ?? -1;
    src = ipv6(b, at + 8);
    dst = ipv6(b, at + 24);
    payload = at + 40;
    protocol = 'IPv6';
    for (let guard = 0; guard < 8 && [0, 43, 60].includes(l4); guard++) {
      l4 = b[payload] ?? -1;
      payload += 8 + (b[payload + 1] ?? 0) * 8;
    }
  } else if (ethertype >= 0) {
    protocol = `0x${ethertype.toString(16).padStart(4, '0')}`;
    info ||= 'Not decoded';
  }
  if (l4 === 6 && b.length >= payload + 20) {
    const sp = u16(payload);
    const dp = u16(payload + 2);
    const seq = view.getUint32(payload + 4, false);
    const ack = view.getUint32(payload + 8, false);
    const offset = ((b[payload + 12] ?? 0x50) >> 4) * 4;
    const flags = b[payload + 13] ?? 0;
    const names = ['FIN', 'SYN', 'RST', 'PSH', 'ACK', 'URG', 'ECE', 'CWR'].filter((_, i) => flags & (1 << i));
    const data = payload + offset;
    const size = b.length - data;
    stack.push('TCP');
    protocol = 'TCP';
    extra.srcPort = sp;
    extra.dstPort = dp;
    info = `${sp} → ${dp} [${names.join(', ')}] Seq=${seq} Ack=${ack} Win=${u16(payload + 14)} Len=${Math.max(0, size)}`;
    if (size > 0) {
      const text = new TextDecoder('latin1').decode(b.subarray(data, Math.min(b.length, data + 400)));
      const request = /^(GET|POST|PUT|DELETE|HEAD|OPTIONS|PATCH|CONNECT) (\S+) HTTP\/[\d.]+\r?\n/.exec(text);
      const response = /^HTTP\/[\d.]+ (\d{3}) ([^\r\n]*)/.exec(text);
      if (request) {
        protocol = 'HTTP';
        stack.push('HTTP');
        const host = /\r?\nHost: ([^\r\n]+)/i.exec(text)?.[1];
        if (host) extra.httpHost = host;
        info = `${request[1]} ${request[2]}${host ? ` (${host})` : ''}`;
      } else if (response) {
        protocol = 'HTTP';
        stack.push('HTTP');
        info = `HTTP ${response[1]} ${response[2]}`;
      } else if (b[data] === 22 && b[data + 1] === 3) {
        protocol = 'TLS';
        stack.push('TLS');
        const sni = tlsSni(b, data);
        if (sni) extra.sni = sni;
        info = b[data + 5] === 1 ? `Client Hello${sni ? ` (SNI ${sni})` : ''}` : b[data + 5] === 2 ? 'Server Hello' : 'Handshake';
      } else if (b[data] === 23 && b[data + 1] === 3) {
        protocol = 'TLS';
        stack.push('TLS');
        info = `Application Data, ${size} bytes`;
      } else if (/^SSH-\d/.test(text)) {
        protocol = 'SSH';
        info = text.split(/\r?\n/)[0] ?? 'SSH';
      } else if (PORTS[dp] ?? PORTS[sp]) protocol = PORTS[dp] ?? PORTS[sp] ?? 'TCP';
    }
  } else if (l4 === 17 && b.length >= payload + 8) {
    const sp = u16(payload);
    const dp = u16(payload + 2);
    stack.push('UDP');
    extra.srcPort = sp;
    extra.dstPort = dp;
    protocol = PORTS[dp] ?? PORTS[sp] ?? 'UDP';
    info = `${sp} → ${dp} Len=${u16(payload + 4) - 8}`;
    if ([53, 5353, 5355].includes(sp) || [53, 5353, 5355].includes(dp)) {
      const d = dns(b, payload + 8);
      if (d) {
        protocol = sp === 5353 || dp === 5353 ? 'mDNS' : 'DNS';
        stack.push(protocol);
        info = d.info;
        extra.dns = d.name;
      }
    } else if ((sp === 67 || sp === 68) && b.length > payload + 8 + 240) {
      protocol = 'DHCP';
      stack.push('DHCP');
      let p = payload + 8 + 240;
      let type = 0;
      while (p < b.length && b[p] !== 255) {
        if (b[p] === 53) type = b[p + 2] ?? 0;
        p += b[p] === 0 ? 1 : 2 + (b[p + 1] ?? 0);
      }
      info = ['', 'Discover', 'Offer', 'Request', 'Decline', 'ACK', 'NAK', 'Release', 'Inform'][type]
        ? `DHCP ${['', 'Discover', 'Offer', 'Request', 'Decline', 'ACK', 'NAK', 'Release', 'Inform'][type]}`
        : 'DHCP';
    } else if (sp === 123 || dp === 123) {
      stack.push('NTP');
      info = `NTP ${['', 'symmetric active', 'symmetric passive', 'client', 'server', 'broadcast'][(b[payload + 8] ?? 0) & 7] ?? ''}`;
    }
  } else if (l4 === 1 && b.length >= payload + 4) {
    protocol = 'ICMP';
    stack.push('ICMP');
    const type = b[payload] ?? 0;
    info = ({ 0: 'Echo reply', 3: 'Destination unreachable', 8: 'Echo request', 11: 'Time exceeded', 5: 'Redirect' } as Record<number, string>)[type] ?? `Type ${type}`;
    if (type === 0 || type === 8) info += ` id=0x${u16(payload + 4).toString(16)} seq=${u16(payload + 6)}`;
  } else if (l4 === 58 && b.length >= payload + 4) {
    protocol = 'ICMPv6';
    stack.push('ICMPv6');
    const type = b[payload] ?? 0;
    info =
      (
        {
          128: 'Echo request',
          129: 'Echo reply',
          133: 'Router solicitation',
          134: 'Router advertisement',
          135: 'Neighbour solicitation',
          136: 'Neighbour advertisement',
          143: 'Multicast listener report v2',
        } as Record<number, string>
      )[type] ?? `Type ${type}`;
  } else if (l4 === 2) {
    protocol = 'IGMP';
    stack.push('IGMP');
  } else if (l4 >= 0 && !info) info = `IP protocol ${l4}`;
  return { no, time: raw.time - start, length: raw.length, src, dst, protocol, info, stack, ...extra };
}

export function decodeAll(bytes: Uint8Array, limit = 200_000): { packets: Packet[]; format: string; first: number } {
  const { packets, format } = readCapture(bytes);
  const first = packets[0]?.time ?? 0;
  return { packets: packets.slice(0, limit).map((p, i) => decode(p, i + 1, first)), format, first };
}
