import { describe, expect, it } from 'vitest';
import { clsidBytes, clsidText, readCfb, storage, stream, streamAt, writeCfb } from '../../src/lib/cfb';
import { messageToHtml } from '../../src/lib/eml';
import {
  authResults,
  buildEml,
  buildMsg,
  emptyMail,
  encodeWords,
  joinMbox,
  looksLikeMsg,
  type Mail,
  mailPage,
  parseEml,
  parseEmlx,
  parseMsg,
  parseTnef,
  quotedPrintable,
  receivedHops,
  splitAddresses,
  splitMbox,
} from '../../src/lib/mail';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3]);

function sample(): Mail {
  return {
    ...emptyMail(),
    from: 'Abhisht Srivastava <curator@example.org>',
    to: 'Visitor Desk <desk@example.org>, "Lab, Physics" <lab@example.org>',
    cc: 'नमस्ते टीम <team@example.org>',
    bcc: 'archive@example.org',
    subject: 'Exhibit plan — ಕನ್ನಡ',
    date: 'Mon, 21 Dec 2026 22:30:00 +0530',
    priority: 'high',
    receipt: true,
    draft: false,
    html: '<p>Hello <b>team</b>, see <img src="cid:logo@x"> and the plan.</p>',
    text: '',
    files: [
      { id: '1', name: 'logo.png', type: 'image/png', bytes: PNG, cid: 'logo@x' },
      { id: '2', name: 'प्लान.txt', type: 'text/plain', bytes: new TextEncoder().encode('step 1\nstep 2') },
    ],
    headers: [
      ['Received', 'from mx.example.org by relay.example.net with ESMTPS; Mon, 21 Dec 2026 22:30:05 +0530'],
      ['Received', 'from laptop by mx.example.org with ESMTP; Mon, 21 Dec 2026 22:30:01 +0530'],
      ['Authentication-Results', 'relay.example.net; spf=pass smtp.mailfrom=example.org; dkim=fail header.d=example.org; dmarc=pass'],
      ['Message-ID', '<plan-1@example.org>'],
      ['X-Mailer', 'Benchtop'],
    ],
  };
}

describe('compound files', () => {
  it('writes trees that read back the same, small and large streams alike', () => {
    const big = new Uint8Array(70_000).map((_, i) => i % 251);
    const tree = storage(
      'Root Entry',
      [
        stream('Small', new Uint8Array([1, 2, 3])),
        stream('Empty', new Uint8Array(0)),
        storage('Folder', [stream('Big', big), stream('Tiny', new Uint8Array([9]))], clsidBytes('{00020906-0000-0000-C000-000000000046}')),
      ],
      clsidBytes('59850400-6664-101B-B21C-00AA004BA90B'),
    );
    const back = readCfb(writeCfb(tree));
    expect(clsidText(back.clsid)).toBe('59850400-6664-101B-B21C-00AA004BA90B');
    expect([...(streamAt(back, 'Small') ?? [])]).toEqual([1, 2, 3]);
    expect(streamAt(back, 'Empty')?.length).toBe(0);
    expect(streamAt(back, 'folder/BIG')).toEqual(big);
    const folder = back.children.find((c) => c.name === 'Folder');
    expect(folder?.kind === 'storage' && clsidText(folder.clsid)).toBe('00020906-0000-0000-C000-000000000046');
  });

  it('handles files whose FAT needs more than the header lists (DIFAT)', () => {
    const huge = new Uint8Array(7_500_000);
    huge[7_499_999] = 7;
    const back = readCfb(writeCfb(storage('Root Entry', [stream('Huge', huge)])));
    expect(streamAt(back, 'Huge')?.[7_499_999]).toBe(7);
  });

  it('refuses what is not a compound file', () => {
    expect(() => readCfb(new Uint8Array(600))).toThrow(/not a compound file/);
  });
});

describe('e-mail files', () => {
  it('writes MIME that this reader and the page renderer read back', () => {
    const eml = buildEml(sample());
    const text = new TextDecoder('latin1').decode(eml);
    expect(text).toMatch(/^Received: from mx/);
    expect(text).toContain('Subject: =?UTF-8?B?');
    expect(text).toContain('"Lab, Physics" <lab@example.org>');
    expect(text).not.toContain('Bcc:');
    expect(text).toContain('X-Priority: 1');
    expect(text).toContain('multipart/related');
    expect(text).toContain("filename*=UTF-8''");
    const back = parseEml(eml);
    expect(back.subject).toBe('Exhibit plan — ಕನ್ನಡ');
    expect(back.cc).toBe('नमस्ते टीम <team@example.org>');
    expect(back.priority).toBe('high');
    expect(back.receipt).toBe(true);
    expect(back.html).toContain('<b>team</b>');
    expect(back.text).toContain('Hello team');
    expect(back.files.map((f) => [f.name, f.cid ?? ''])).toEqual([
      ['logo.png', 'logo@x'],
      ['प्लान.txt', ''],
    ]);
    expect(back.files[0]?.bytes).toEqual(PNG);
    expect(back.headers.find(([k]) => k === 'Message-ID')?.[1]).toBe('<plan-1@example.org>');
    expect(messageToHtml(eml).html).toContain('data:image/png;base64');
  });

  it('keeps Bcc and marks drafts so mail programs open them for editing', () => {
    const text = new TextDecoder('latin1').decode(buildEml({ ...sample(), draft: true }));
    expect(text).toContain('Bcc: archive@example.org');
    expect(text).toContain('X-Unsent: 1');
    expect(parseEml(buildEml({ ...sample(), draft: true })).draft).toBe(true);
  });

  it('encodes header words and quoted-printable lines within the limits', () => {
    expect(encodeWords('plain')).toBe('plain');
    for (const word of encodeWords('ಕನ್ನಡ '.repeat(20)).split(' ')) expect(word.length).toBeLessThanOrEqual(75);
    const qp = quotedPrintable(`${'é'.repeat(60)} end \nline two `);
    for (const line of qp.split('\r\n')) expect(line.length).toBeLessThanOrEqual(76);
    expect(qp.endsWith('=20')).toBe(true);
    expect(splitAddresses('"Doe, J" <j@x>, k@y; <z@w>')).toEqual(['"Doe, J" <j@x>', 'k@y', '<z@w>']);
  });

  it('writes Outlook messages that an Outlook reader opens', async () => {
    const msg = buildMsg(sample());
    expect(looksLikeMsg(msg)).toBe(true);
    const back = await parseMsg(msg);
    expect(back.subject).toBe('Exhibit plan — ಕನ್ನಡ');
    expect(back.from).toBe('Abhisht Srivastava <curator@example.org>');
    expect(back.to).toBe('Visitor Desk <desk@example.org>, "Lab, Physics" <lab@example.org>');
    expect(back.bcc).toBe('archive@example.org');
    expect(back.html).toContain('<b>team</b>');
    expect(back.files.map((f) => f.name)).toEqual(['logo.png', 'प्लान.txt']);
    expect(back.files[1]?.bytes).toEqual(new TextEncoder().encode('step 1\nstep 2'));
  });

  it('splits and joins mailboxes, escaping From lines in bodies', () => {
    const a = new TextEncoder().encode('From: a@x\r\nSubject: one\r\n\r\nFrom here on\r\n');
    const b = new TextEncoder().encode('From: b@x\r\nSubject: two\r\n\r\n>From quoted\r\n');
    const box = joinMbox([a, b], new Date(Date.UTC(2026, 11, 21, 17)));
    const text = new TextDecoder().decode(box);
    expect(text.startsWith('From a@x Mon Dec 21 17:00:00 2026\n')).toBe(true);
    expect(text).toContain('\n>From here on\n');
    expect(text).toContain('\n>>From quoted\n');
    const back = splitMbox(box);
    expect(back).toHaveLength(2);
    expect(parseEml(back[1] as Uint8Array).text.trim()).toBe('>From quoted');
    expect(parseEml(back[0] as Uint8Array).text.trim()).toBe('From here on');
  });

  it('reads Apple Mail messages', () => {
    const inner = new TextEncoder().encode('Subject: hi\n\nbody');
    const emlx = new Uint8Array([...new TextEncoder().encode(`${inner.length}\n`), ...inner, ...new TextEncoder().encode('<?xml version="1.0"?><plist/>')]);
    expect(parseEmlx(emlx).subject).toBe('hi');
    expect(parseEmlx(emlx).text).toBe('body');
  });

  it('reads attachments and the body from TNEF (winmail.dat)', () => {
    const parts: number[] = [0x78, 0x9f, 0x3e, 0x22, 0x01, 0x00];
    const attr = (level: number, id: number, data: Uint8Array) => {
      const head = new DataView(new ArrayBuffer(9));
      head.setUint8(0, level);
      head.setUint32(1, id, true);
      head.setUint32(5, data.length, true);
      const sum = data.reduce((s, b) => (s + b) & 0xffff, 0);
      parts.push(...new Uint8Array(head.buffer), ...data, sum & 255, sum >> 8);
    };
    const latin = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
    attr(1, 0x00018004, latin('Report\0'));
    attr(1, 0x0002800c, latin('See attached.\0'));
    attr(2, 0x00069002, new Uint8Array(14));
    attr(2, 0x00018010, latin('REPORT~1.TXT\0'));
    attr(2, 0x0006800f, latin('numbers'));
    // MAPI properties: one Unicode string, the long file name.
    const name = 'Annual report.txt\0';
    const utf16 = new Uint8Array(name.length * 2);
    [...name].forEach((c, i) => {
      utf16[i * 2] = c.charCodeAt(0);
    });
    const props = new DataView(new ArrayBuffer(4 + 4 + 4 + 4 + utf16.length + 2));
    props.setUint32(0, 1, true);
    props.setUint16(4, 0x001f, true);
    props.setUint16(6, 0x3707, true);
    props.setUint32(8, 1, true);
    props.setUint32(12, utf16.length, true);
    const bytes = new Uint8Array(props.buffer);
    bytes.set(utf16, 16);
    attr(2, 0x00069005, bytes);
    const t = parseTnef(Uint8Array.from(parts));
    expect(t.subject).toBe('Report');
    expect(t.text).toBe('See attached.');
    expect(t.files.map((f) => [f.name, new TextDecoder().decode(f.bytes)])).toEqual([['Annual report.txt', 'numbers']]);
  });

  it('lists the servers a message passed and its authentication results', () => {
    const hops = receivedHops(sample().headers);
    expect(hops.map((h) => h.by)).toEqual(['mx.example.org', 'relay.example.net']);
    expect(hops[1]?.delay).toBe(4);
    expect(authResults(sample().headers).map((r) => `${r.method}=${r.result}`)).toEqual(['spf=pass', 'dkim=fail', 'dmarc=pass']);
  });

  it('shows messages without scripts, and remote pictures only when asked', () => {
    const page = mailPage({ ...sample(), html: '<p onclick="x()">Hi</p><script>alert(1)</script><img src="cid:logo@x"><img src="https://tracker.example/p.gif">' });
    expect(page).not.toContain('<script');
    expect(page).not.toContain('onclick');
    expect(page).toContain('data:image/png;base64');
    expect(page).toContain('img-src data:;');
    expect(mailPage(sample(), { remote: true })).toContain('img-src data: https: http:');
  });
});
