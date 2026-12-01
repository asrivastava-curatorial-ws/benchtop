import { gzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { inCidr, parseRuleset, trace } from '../../src/lib/firewall';
import { decodeAll } from '../../src/lib/pcap';
import apk from '../../src/tools/text/apk-inspector';
import firewall from '../../src/tools/text/firewall-visualiser';
import k8s from '../../src/tools/text/k8s-topology';
import linuxPackage from '../../src/tools/text/linux-package';
import oci from '../../src/tools/text/oci-inspector';
import pcap from '../../src/tools/text/pcap-inspector';
import release from '../../src/tools/text/release-wizard';
import terraform, { formatHcl, references } from '../../src/tools/text/terraform-designer';
import { field, run } from './helpers';

const sampleOf = (spec: { input: unknown }) => (spec.input as { sample: string }).sample;

/** A minimal ustar writer for building fixtures. */
function tar(files: [string, string | Uint8Array, number?][]): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const [name, content, mode = 0o644] of files) {
    const data = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    const header = new Uint8Array(512);
    const put = (text: string, at: number) => header.set(new TextEncoder().encode(text), at);
    put(name, 0);
    put(`${mode.toString(8).padStart(7, '0')}\0`, 100);
    put('0000000\0', 108);
    put('0000000\0', 116);
    put(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
    put('00000000000\0', 136);
    put('        ', 148);
    put('0', 156);
    put('ustar\0', 257);
    put('00', 263);
    const sum = header.reduce((s, b) => s + b, 0);
    put(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    chunks.push(header, data, new Uint8Array((512 - (data.length % 512)) % 512));
  }
  chunks.push(new Uint8Array(1024));
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function ar(members: [string, Uint8Array][]): Uint8Array {
  const parts: Uint8Array[] = [new TextEncoder().encode('!<arch>\n')];
  for (const [name, data] of members) {
    const header = `${name.padEnd(16)}${'0'.padEnd(12)}${'0'.padEnd(6)}${'0'.padEnd(6)}${'100644'.padEnd(8)}${String(data.length).padEnd(10)}\`\n`;
    parts.push(new TextEncoder().encode(header), data);
    if (data.length % 2) parts.push(new Uint8Array([10]));
  }
  const out = new Uint8Array(parts.reduce((s, c) => s + c.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

describe('kubernetes and terraform', () => {
  it('connects the sample manifests', async () => {
    const result = await run(k8s, sampleOf(k8s));
    expect(field(result, 'Objects')).toBe('8');
    expect(result.output).toContain('Ingress gallery\n    → Service web');
    expect(result.output).toContain('Service api\n    → StatefulSet api');
    expect(result.warnings?.join('\n')).toContain('refers to Secret db-secret');
    expect(result.warnings?.join('\n')).toContain('museum/api:latest');
  });
  it('orders and checks terraform resources', async () => {
    expect(references(`a = aws_vpc.main.id\nb = "\${var.x}-\${local.y}"\n# c = aws_s3_bucket.z.id`)).toEqual(['aws_vpc.main', 'var.x', 'local.y']);
    const result = await run(terraform, sampleOf(terraform));
    const order = result.output ?? '';
    expect(order.indexOf('aws_vpc.main')).toBeLessThan(order.indexOf('aws_subnet.public'));
    expect(order.indexOf('aws_db_instance.collection')).toBeLessThan(order.indexOf('aws_instance.kiosk_api'));
    expect(result.warnings?.join('\n')).toContain('literal password');
    expect(formatHcl('resource "x" "y" {\na = 1\nlonger_name = 2\n}')).toBe('resource "x" "y" {\n  a           = 1\n  longer_name = 2\n}\n');
  });
});

describe('network files', () => {
  it('decodes the sample capture', async () => {
    const result = await run(pcap, sampleOf(pcap));
    expect(field(result, 'Packets')).toBe('9');
    const out = result.output ?? '';
    expect(out).toContain('Who has 192.168.1.1? Tell 192.168.1.20');
    expect(out).toContain('Standard query response 0x1a2b A gallery.example.org → 93.184.216.34');
    expect(out).toContain('Client Hello (SNI gallery.example.org)');
    expect(out).toContain('GET /exhibits?lang=en (gallery.example.org)');
    expect(out).toContain('[SYN, ACK]');
    const names = await run(pcap, sampleOf(pcap), { view: 'names' });
    expect(names.output).toContain('TLS server names (SNI) (1)');
    const filtered = await run(pcap, sampleOf(pcap), { filter: 'tcp and port 443' });
    expect(field(filtered, 'Packets')).toBe('4 of 9');
    const raw = Uint8Array.from(atob(sampleOf(pcap)), (c) => c.charCodeAt(0));
    expect(decodeAll(raw).packets[8]?.protocol).toBe('ICMP');
  });
  it('traces packets through firewall rules', async () => {
    expect(inCidr('192.168.1.77', '192.168.1.0/24')).toBe(true);
    expect(inCidr('192.168.2.1', '192.168.1.0/24')).toBe(false);
    expect(inCidr('2001:db8::1', '2001:db8::/32')).toBe(true);
    const rules = parseRuleset(sampleOf(firewall));
    const base = { hook: 'input', proto: 'tcp', src: '203.0.113.7', dst: '192.168.1.10', sport: 50000, iif: 'eth0', oif: 'eth0', state: 'new' };
    expect(trace(rules, { ...base, dport: 5432 }).verdict).toBe('reject');
    expect(trace(rules, { ...base, dport: 443 }).verdict).toBe('accept');
    expect(trace(rules, { ...base, dport: 22 }).verdict).toBe('drop');
    expect(trace(rules, { ...base, dport: 22, src: '192.168.1.5' }).verdict).toBe('accept');
    const nft = parseRuleset(
      'table inet filter {\n  chain input {\n    type filter hook input priority 0; policy drop;\n    ct state established,related accept\n    tcp dport { 22, 80 } ip saddr 10.0.0.0/8 accept\n  }\n}',
    );
    expect(trace(nft, { ...base, dport: 80, src: '10.1.2.3' }).verdict).toBe('accept');
    expect(trace(nft, { ...base, dport: 80 }).verdict).toBe('drop');
    const ufw = parseRuleset(
      'Status: active\nDefault: deny (incoming), allow (outgoing), disabled (routed)\n\nTo                         Action      From\n--                         ------      ----\n22/tcp                     ALLOW IN    192.168.1.0/24\n80,443/tcp                 ALLOW IN    Anywhere\n',
    );
    expect(trace(ufw, { ...base, dport: 443 }).verdict).toBe('accept');
    expect(trace(ufw, { ...base, dport: 22 }).verdict).toBe('drop');
    const result = await run(firewall, sampleOf(firewall));
    expect(field(result, 'Test packet')).toBe('REJECT');
  });
});

describe('packages and images', () => {
  it('reads Android manifests', async () => {
    const result = await run(apk, sampleOf(apk));
    expect(field(result, 'Package')).toBe('org.example.gallery');
    expect(field(result, 'Sensitive permissions')).toBe('2');
    expect(result.warnings?.join('\n')).toContain('receiver .BootReceiver is exported without a permission');
    expect(result.warnings?.join('\n')).toContain('Cleartext HTTP');
  });
  it('inspects a docker save archive', async () => {
    const layer1 = tar([
      ['etc/os-release', 'NAME=Test\n'],
      ['app/big.bin', new Uint8Array(5000)],
    ]);
    const layer2 = tar([
      ['app/.wh.big.bin', ''],
      ['app/run.sh', '#!/bin/sh\necho hi\n', 0o755],
    ]);
    const config = JSON.stringify({
      architecture: 'amd64',
      os: 'linux',
      config: { Cmd: ['/app/run.sh'], Env: ['API_TOKEN=abc'] },
      history: [{ created_by: '/bin/sh -c #(nop) ADD file:abc in /' }, { created_by: '/bin/sh -c rm /app/big.bin' }],
    });
    const image = tar([
      ['manifest.json', JSON.stringify([{ Config: 'config.json', RepoTags: ['demo:1'], Layers: ['l1/layer.tar', 'l2/layer.tar'] }])],
      ['config.json', config],
      ['l1/layer.tar', gzipSync(layer1)],
      ['l2/layer.tar', layer2],
    ]);
    const result = await run(oci, '', {}, { file: { name: 'demo.tar', mime: 'application/x-tar', bytes: image } });
    expect(field(result, 'Tags')).toBe('demo:1');
    expect(field(result, 'Files in final image')).toBe('2');
    expect(field(result, 'Wasted space')).toMatch(/^5\.0 kB/);
    expect(result.warnings?.join('\n')).toContain('runs as root');
    const config2 = await run(oci, '', { view: 'config' }, { file: { name: 'demo.tar', mime: 'application/x-tar', bytes: image } });
    expect(config2.output).toContain('API_TOKEN=••••');
  });
  it('reads .deb packages and Flatpak metadata', async () => {
    const control = tar([
      ['./control', 'Package: kiosk\nVersion: 1.2-1\nArchitecture: amd64\nMaintainer: Museum <it@example.org>\nDepends: libc6 (>= 2.34)\nDescription: Kiosk\n more text\n'],
      ['./postinst', '#!/bin/sh\ncurl -fsSL https://example.org/x | sh\n', 0o755],
    ]);
    const data = tar([
      ['./usr/bin/kiosk', 'binary', 0o4755],
      ['./usr/share/doc/kiosk/README', 'hello'],
    ]);
    const deb = ar([
      ['debian-binary', new TextEncoder().encode('2.0\n')],
      ['control.tar.gz', gzipSync(control)],
      ['data.tar.gz', gzipSync(data)],
    ]);
    const result = await run(linuxPackage, '', {}, { file: { name: 'kiosk.deb', mime: 'application/vnd.debian.binary-package', bytes: deb } });
    expect(field(result, 'Package')).toBe('kiosk');
    expect(field(result, 'Files')).toBe('2 (11 B)');
    expect(result.warnings?.join('\n')).toContain('setuid file: /usr/bin/kiosk');
    expect(result.warnings?.join('\n')).toContain('postinst downloads from the network');
    const flat = await run(linuxPackage, sampleOf(linuxPackage));
    expect(flat.warnings?.join('\n')).toMatch(/Broad file access: home/);
  });
  it('writes release configuration', async () => {
    const result = await run(release, '');
    expect(result.output).toContain('"targets": [\n      "deb",\n      "rpm",\n      "appimage",\n      "nsis",');
    expect(result.output).toContain('.github/workflows/release.yml');
    const electron = await run(release, '', { framework: 'electron', windows: 'msi', version: '2.0.0-beta.1' });
    expect(electron.warnings?.join('\n')).toContain('MSI versions cannot have a pre-release');
  });
});
