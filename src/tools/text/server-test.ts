import { ToolError } from '../../lib/errors';
import { isDesktop } from '../../platform';
import { serverBanner } from '../../platform/devices';
import { defineTextTool } from '../types';

const PORTS: Record<string, number> = { smtp: 25, submission: 587, smtps: 465, imap: 143, imaps: 993, pop3: 110, pop3s: 995, ftp: 21, ftps: 990, ssh: 22 };

export default defineTextTool({
  input: { label: 'Server (host or host:port)', sample: 'smtp.gmail.com', placeholder: 'mail.example.org' },
  output: { label: 'Conversation' },
  options: [
    {
      key: 'service',
      label: 'Service',
      type: 'select',
      choices: [
        { value: 'smtp', label: 'Mail sending — SMTP (25)' },
        { value: 'submission', label: 'Mail sending — submission (587, STARTTLS)' },
        { value: 'smtps', label: 'Mail sending — SMTPS (465, TLS)' },
        { value: 'imap', label: 'Mailbox — IMAP (143)' },
        { value: 'imaps', label: 'Mailbox — IMAPS (993, TLS)' },
        { value: 'pop3', label: 'Mailbox — POP3 (110)' },
        { value: 'pop3s', label: 'Mailbox — POP3S (995, TLS)' },
        { value: 'ftp', label: 'File transfer — FTP (21)' },
        { value: 'ftps', label: 'File transfer — FTPS (990, TLS)' },
        { value: 'ssh', label: 'Secure shell — SSH (22)' },
      ],
      default: 'smtp',
    },
    { key: 'starttls', label: 'Upgrade to TLS when offered (STARTTLS / AUTH TLS)', type: 'toggle', default: true },
    { key: 'timeout', label: 'Timeout (seconds)', type: 'number', default: 10, min: 2, max: 60, step: 1 },
  ],
  live: false,
  action: 'Test',
  mainThread: true,
  async run(input, o) {
    if (!isDesktop) throw new ToolError('Talking to mail, FTP and SSH servers needs the Benchtop desktop app.');
    const m = /^\s*\[?([^\]\s]+?)\]?(?::(\d+))?\s*$/.exec(input);
    if (!m) throw new ToolError('Type a host name, optionally with :port.');
    const service = String(o.service);
    const tls = /s$/.test(service) && service !== 'ssh';
    const protocol = service.replace(/s$/, '').replace('submission', 'smtp').replace('ftp', 'ftp');
    const r = await serverBanner({
      host: m[1] as string,
      port: m[2] ? Number(m[2]) : (PORTS[service] ?? 25),
      protocol: service === 'ssh' ? 'ssh' : protocol,
      starttls: !!o.starttls && !tls,
      implicitTls: tls,
      timeoutMs: Number(o.timeout) * 1000,
    });
    const fields = [
      { label: 'Address', value: r.address },
      { label: 'Banner', value: r.banner.split('\n')[0] ?? '' },
      { label: 'Time', value: `${r.elapsedMs.toFixed(0)} ms` },
    ];
    const warnings: string[] = [];
    if (r.tls) {
      fields.push({ label: 'TLS', value: `${r.tls.protocol}, ${r.tls.cipher}${r.tls.upgraded ? ' (after STARTTLS)' : ''}` });
      fields.push({ label: 'Certificate', value: r.tls.trusted ? `trusted · ${r.tls.chain[0] ?? ''}` : `NOT trusted: ${r.tls.trustError ?? ''}` });
      if (!r.tls.trusted) warnings.push('The certificate is not trusted by this computer.');
    } else if (service !== 'ssh') warnings.push('The conversation was not encrypted.');
    if (r.ssh) {
      fields.push({ label: 'Host key types', value: r.ssh.hostKey.join(', ') });
      if (r.ssh.ciphers.some((c) => /cbc|3des|arcfour/i.test(c))) warnings.push('The server still offers old SSH ciphers (CBC, 3DES or RC4).');
      if (r.ssh.kex.some((k) => /group1-sha1|group14-sha1/.test(k))) warnings.push('The server still offers SHA-1 key exchange.');
    }
    const transcript = r.transcript.map((l) => `${l.from === 'server' ? 'S:' : 'C:'} ${l.text}`).join('\n');
    const ssh = r.ssh ? `\n\nKey exchange: ${r.ssh.kex.join(', ')}\nHost keys: ${r.ssh.hostKey.join(', ')}\nCiphers: ${r.ssh.ciphers.join(', ')}\nMACs: ${r.ssh.macs.join(', ')}` : '';
    return { output: `${transcript}${ssh}`, fields, warnings, info: 'Nothing is logged in to: the check stops after the greeting, capabilities and TLS.' };
  },
});
