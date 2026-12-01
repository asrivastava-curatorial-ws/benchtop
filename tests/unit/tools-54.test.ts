/** Logic behind the Benchtop 5.4 custom tools and their libraries. */
import { describe, expect, it } from 'vitest';
import { krutiToUnicode, unicodeToKruti } from '../../src/lib/krutidev';
import { toBits } from '../../src/lib/mmdb';
import { crc16Ccitt, crc16Modbus, crc32, parseIntelHex, parseSrec, sum8, toIntelHex, toSrec } from '../../src/lib/romfile';
import { area, infillLines, parseStl, sampleStl, slice, sliceAt } from '../../src/lib/slicer';
import { extractAssets, readSwf, swfStrings } from '../../src/lib/swf';
import { combinations, fishboneSvg, loops, matrixSvg, parseLinks, parseOutline, parseZwicky, weighted } from '../../src/lib/thinking';
import { analyse, type Board, pinHoles } from '../../src/tools/custom/breadboard';
import { checkServices, fromCompose, type Service, toCompose } from '../../src/tools/custom/compose-editor';
import { csvSeries, sensorValue } from '../../src/tools/custom/digital-twin';
import { checkModel, toMermaid as erdMermaid, fromDdl, toSql } from '../../src/tools/custom/erd-studio';
import { newCard, parseCards, review } from '../../src/tools/custom/flashcards';
import { fromCsv, priority, rpn, toCsv } from '../../src/tools/custom/fmea';
import { compute, gstinValid, inWords } from '../../src/tools/custom/gst-invoice';
import { buildGraph, layoutGraph } from '../../src/tools/custom/json-graph';
import { checkNetwork, parseIp } from '../../src/tools/custom/network-topology';
import { buildSql } from '../../src/tools/custom/query-builder';
import { example, field, infer, toSchema, toTypeScript } from '../../src/tools/custom/schema-designer';
import { angleAt, arduinoSketch, type Channel } from '../../src/tools/custom/servo-choreo';
import { schedule } from '../../src/tools/custom/study-planner';
import { wordsToTable } from '../../src/tools/custom/table-ocr';
import { totals } from '../../src/tools/custom/time-tracker';
import { vram } from '../../src/tools/text/ai-calculator';
import { pngText } from '../../src/tools/text/ai-image-check';
import { isoWeek, monthGrid } from '../../src/tools/text/calendar-maker';
import { cleanChat, readChat, writeChat } from '../../src/tools/text/chat-tools';
import { format, readRefs } from '../../src/tools/text/citation-maker';
import { specificity } from '../../src/tools/text/css-inliner';
import { cosine, shingles } from '../../src/tools/text/doc-similarity';
import { embedUrl } from '../../src/tools/text/iframe-maker';
import { isLeap, timeAgo, toMilitary } from '../../src/tools/text/time-tools';

describe('memory images', () => {
  const bytes = Uint8Array.from({ length: 40 }, (_, i) => (i * 37) & 255);
  it('round-trips Intel HEX and S-records', () => {
    const hex = toIntelHex(bytes, 0x10000);
    expect(hex).toContain(':020000040001F9');
    const back = parseIntelHex(hex);
    expect(back.base).toBe(0x10000);
    expect([...back.bytes]).toEqual([...bytes]);
    const s = parseSrec(toSrec(bytes, 0x100));
    expect(s.base).toBe(0x100);
    expect([...s.bytes]).toEqual([...bytes]);
  });
  it('computes the standard check values', () => {
    const check = new TextEncoder().encode('123456789');
    expect(crc32(check)).toBe(0xcbf43926);
    expect(crc16Ccitt(check)).toBe(0x29b1);
    expect(crc16Modbus(check)).toBe(0x4b37);
    expect(sum8(new Uint8Array([0xff, 0x02]))).toBe(1);
  });
  it('rejects a bad checksum', () => {
    expect(() => parseIntelHex(':0100000041BF')).toThrow(/checksum/);
  });
});

describe('slicer', () => {
  const tris = parseStl(new TextEncoder().encode(sampleStl()));
  it('reads the sample and cuts closed loops with a hole', () => {
    expect(tris.length).toBe(32);
    const loops = sliceAt(tris, 6);
    expect(loops.length).toBe(2);
    expect(Math.abs(area(loops[0] ?? [])) + Math.abs(area(loops[1] ?? []))).toBeGreaterThan(100);
  });
  it('writes G-code with layers, extrusion and an estimate', () => {
    const r = slice(tris, { layer: 0.3, nozzle: 0.4, perimeters: 2, infill: 20, speed: 50, travel: 150, filament: 1.75, hotend: 210, bed: 60, retract: 1 });
    expect(r.layers.length).toBe(40);
    expect(r.gcode).toContain('; LAYER 40 of 40');
    expect(r.filamentMm).toBeGreaterThan(100);
    expect(r.seconds).toBeGreaterThan(60);
    expect(
      infillLines(
        [
          [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
          ],
        ],
        2,
        0,
      ).length,
    ).toBe(5);
  });
});

describe('SWF', () => {
  it('reads the inspector sample: header, tags, bitmap and metadata', async () => {
    const { default: tool } = await import('../../src/tools/text/swf-inspector');
    const hex = (tool as unknown as { input: { sample: string } }).input.sample;
    const swf = readSwf(Uint8Array.from(hex.split(' ').map((h) => Number.parseInt(h, 16))));
    expect(swf.version).toBe(10);
    expect(swf.width).toBe(550);
    expect(swf.frameRate).toBe(24);
    expect(swf.as3).toBe(true);
    expect(swf.background).toBe('#238636');
    const assets = extractAssets(swf);
    expect(assets.map((a) => a.name)).toEqual(['metadata.xml', 'images/1.png']);
    expect(swfStrings(swf)).toContain('intro');
  });
});

describe('thinking tools', () => {
  it('parses outlines, links and Zwicky boxes', () => {
    const tree = parseOutline('Root\n  A\n    A1\n  B');
    expect(tree.children[0]?.children.map((c) => c.text)).toEqual(['A', 'B']);
    const g = parseLinks('Visitors -> Income (+)\nIncome -> Exhibits (+)\nExhibits -> Visitors (+)\nVisitors -> Crowding (+)\nCrowding -> Visitors (-)');
    const found = loops(g.nodes, g.links);
    expect(found.map((l) => l.kind).sort()).toEqual(['balancing', 'reinforcing']);
    expect(combinations(parseZwicky('A: x, y\nB: 1, 2, 3'))).toBe(6);
    expect(
      weighted(
        [
          { name: 'a', weight: 2 },
          { name: 'b', weight: 1 },
        ],
        [[3, 4]],
      ),
    ).toEqual([10]);
  });
  it('draws fishbones and matrices', () => {
    expect(fishboneSvg('Failures', parseOutline('People\n  Training').children)).toContain('Training');
    expect(matrixSvg('M', ['x', 'y'], ['a', 'b', 'c', 'd'], [{ text: 'task', q: 2 }])).toContain('task');
  });
});

describe('Kruti Dev', () => {
  it('converts both ways', () => {
    expect(krutiToUnicode('fuekZ.k laxzgky;')).toBe('निर्माण संग्रहालय');
    expect(unicodeToKruti('प्रयोग विद्यालय')).toBe('iz;ksx fo|ky;');
  });
});

describe('IP addresses for MMDB lookups', () => {
  it('reads IPv4 and IPv6 into bits', () => {
    expect(toBits('128.0.0.1')?.slice(0, 2)).toEqual([1, 0]);
    expect(toBits('::1')?.length).toBe(128);
    expect(
      toBits('::ffff:1.2.3.4')
        ?.slice(80, 96)
        .every((b) => b === 1),
    ).toBe(true);
    expect(toBits('1.2.3')).toBeNull();
  });
});

describe('designers', () => {
  it('compose: file, round trip and checks', () => {
    const s: Service[] = [
      { name: 'web', image: 'nginx', build: '', ports: '80:80', volumes: 'data:/d', environment: 'DB_PASSWORD=x', dependsOn: 'api', networks: '', restart: '', command: '', healthcheck: '' },
      { name: 'api', image: 'node:22', build: '', ports: '80:3000', volumes: '', environment: '', dependsOn: 'web', networks: '', restart: '', command: '', healthcheck: '' },
    ];
    const doc = toCompose(s) as { volumes: Record<string, unknown> };
    expect(Object.keys(doc.volumes)).toEqual(['data']);
    expect(fromCompose(doc as Record<string, unknown>)[0]?.ports).toBe('80:80');
    const problems = checkServices(s).join(' ');
    expect(problems).toContain('Host port 80');
    expect(problems).toContain('circle');
    expect(problems).toContain('without a fixed version');
    expect(problems).toContain('DB_PASSWORD');
  });
  it('ERD: DDL in, checks and SQL out', () => {
    const t = fromDdl('CREATE TABLE a (id INTEGER PRIMARY KEY); CREATE TABLE b (id INTEGER PRIMARY KEY, a_id TEXT REFERENCES a(id), x INT);');
    expect(t[1]?.columns[1]?.fk).toBe('a.id');
    expect(checkModel(t).join(' ')).toContain('is TEXT but a.id is INTEGER');
    expect(toSql(t, 'mysql')).toContain('FOREIGN KEY (`a_id`) REFERENCES `a` (`id`)');
    expect(erdMermaid(t)).toContain('a ||--o{ b');
  });
  it('network: duplicates and wrong subnets', () => {
    expect(parseIp('10.0.0.1/8')).toEqual({ ip: 167772161, prefix: 8 });
    const doc = {
      nodes: [
        { id: 'r', type: 'router', x: 0, y: 0, data: { name: 'R', ip: '192.168.1.1/24', vlan: '', notes: '' } },
        { id: 's', type: 'switch', x: 0, y: 0, data: { name: 'S', ip: '', vlan: '', notes: '' } },
        { id: 'a', type: 'pc', x: 0, y: 0, data: { name: 'A', ip: '192.168.1.10/24', vlan: '', notes: '' } },
        { id: 'b', type: 'pc', x: 0, y: 0, data: { name: 'B', ip: '192.168.1.10/24', vlan: '', notes: '' } },
        { id: 'c', type: 'pc', x: 0, y: 0, data: { name: 'C', ip: '10.0.0.5/24', vlan: '', notes: '' } },
      ],
      edges: ['a', 'b', 'c']
        .map((n) => ({ id: n, from: { node: 's', port: 'net' }, to: { node: n, port: 'net' } }))
        .concat([{ id: 'x', from: { node: 'r', port: 'net' }, to: { node: 's', port: 'net' } }]),
    };
    const p = checkNetwork(doc).join(' ');
    expect(p).toContain('192.168.1.10 is used by A and B');
    expect(p).toContain('C (10.0.0.5) is on 10.0.0.0/24 but shares a segment with 192.168.1.0/24');
  });
  it('FMEA: RPN, priority and CSV round trip', () => {
    expect(rpn({ s: 8, o: 4, d: 6 })).toBe(192);
    expect(priority({ s: 10, o: 3, d: 1 })).toBe('High');
    expect(priority({ s: 2, o: 2, d: 2 })).toBe('Low');
    const rows = fromCsv(
      toCsv([{ id: 'x', item: 'Motor, drive', mode: 'Heat', effect: 'Stop', s: 8, cause: 'Dust', o: 4, controls: 'Check', d: 6, action: '', owner: '', due: '', s2: 0, o2: 0, d2: 0 }]),
    );
    expect(rows[0]?.item).toBe('Motor, drive');
    expect(rows[0]?.o).toBe(4);
  });
  it('schema designer: schema, example, types and inference', () => {
    const root = field('Item', 'object', { children: [field('id', 'integer', { required: true, minimum: '1' }), field('tags', 'array', { items: field('tag', 'string', { enumValues: 'a, b' }) })] });
    const s = toSchema(root) as { required: string[]; properties: Record<string, { minimum?: number }> };
    expect(s.required).toEqual(['id']);
    expect(s.properties.id?.minimum).toBe(1);
    expect(example(root)).toEqual({ id: 6, tags: ['a'] });
    expect(toTypeScript(root)).toContain('tags?: ("a" | "b")[];');
    expect(infer({ when: '2026-01-02', n: 2.5 }).children.map((c) => `${c.name}:${c.type}:${c.format}`)).toEqual(['when:string:date', 'n:number:']);
  });
  it('query builder SQL', () => {
    const sql = buildSql({
      from: 't',
      joins: [{ table: 'u', kind: 'LEFT', on: 't.u = u.id' }],
      columns: [
        { column: 'u.name', agg: '', alias: '' },
        { column: '*', agg: 'COUNT', alias: 'n' },
      ],
      filters: [{ column: 't.x', op: 'IN', value: "a, 3, O'Neil" }],
      groupBy: ['u.name', ''],
      orderBy: [{ column: 'n', desc: true }],
      limit: '5',
      distinct: false,
    });
    expect(sql).toContain("t.x IN ('a', 3, 'O''Neil')");
    expect(sql).toContain('GROUP BY u.name\nORDER BY n DESC\nLIMIT 5;');
    expect(sql).toContain('COUNT(*) AS n');
  });
  it('servo choreography easing and sketch', () => {
    const ch: Channel = {
      name: 'a',
      pin: 9,
      min: 0,
      max: 180,
      keys: [
        { t: 0, angle: 0, ease: 'linear' },
        { t: 2, angle: 100, ease: 'step' },
        { t: 3, angle: 50, ease: 'linear' },
      ],
    };
    expect(angleAt(ch, 1)).toBe(50);
    expect(angleAt(ch, 2.5)).toBe(100);
    expect(angleAt(ch, 9)).toBe(50);
    const ino = arduinoSketch({ length: 3, loop: true, channels: [ch] }, 'pca9685');
    expect(ino).toContain('Adafruit_PWMServoDriver');
    expect(ino).toContain('{2000, 100, 2}');
  });
  it('breadboard nets, shorts and a missing resistor', () => {
    const board: Board = {
      splitRails: false,
      parts: [{ id: 'l', kind: 'led', at: { r: 'c', c: 3 }, vertical: false, label: 'D1' }],
      wires: [
        { id: 'w1', a: { r: 'T+', c: 0 }, b: { r: 'a', c: 3 }, colour: 'red' },
        { id: 'w2', a: { r: 'a', c: 4 }, b: { r: 'T-', c: 6 }, colour: 'black' },
      ],
    };
    expect(pinHoles(board.parts[0] as Board['parts'][number]).map((p) => `${p.hole.r}${p.hole.c}`)).toEqual(['c3', 'c4']);
    const a = analyse(board);
    expect(a.pinNet.get('l.A')).toBe('VCC');
    expect(a.problems.join(' ')).toContain('no resistor');
    expect(analyse({ ...board, wires: [...board.wires, { id: 'w3', a: { r: 'T+', c: 10 }, b: { r: 'T-', c: 10 }, colour: 'x' }] }).problems.join(' ')).toContain('Short circuit');
  });
  it('digital twin signals', () => {
    expect(sensorValue({ wave: 'ramp', min: 0, max: 10, period: 10, noise: 0 }, 5)).toBeCloseTo(5);
    expect(sensorValue({ wave: 'step', min: 1, max: 2, period: 3, noise: 0 }, 4)).toBe(2);
    expect(csvSeries('t,v\n0,1\n1,2.5', 1)).toEqual([1, 2.5]);
  });
  it('JSON graph cards and layout', () => {
    const g = buildGraph({ a: 1, b: { c: [1, { d: true }] } });
    expect(g.count).toBe(4);
    const laid = layoutGraph(g.root, new Set());
    expect(laid.find((n) => n.label.startsWith('c'))?.path).toBe('$.b.c');
    expect(layoutGraph(g.root, new Set([g.root.id])).length).toBe(1);
  });
  it('table from OCR words', () => {
    const w = (text: string, x: number, y: number) => ({ text, x, y, w: text.length * 8, h: 12 });
    expect(wordsToTable([w('Name', 0, 0), w('Qty', 100, 1), w('Pen', 0, 20), w('12', 100, 21), w('Big', 0, 40), w('box', 32, 40), w('3', 100, 40)])).toEqual([
      ['Name', 'Qty'],
      ['Pen', '12'],
      ['Big box', '3'],
    ]);
  });
});

describe('office and study', () => {
  it('flashcards follow SM-2', () => {
    const c0 = newCard('q', 'a', 0);
    const c1 = review(c0, 4, 0);
    expect(c1.interval).toBe(1);
    const c2 = review(c1, 4, 0);
    expect(c2.interval).toBe(3);
    expect(review(c2, 1, 0).reps).toBe(0);
    expect(parseCards('front\tback\n# comment\nq2\ta2')).toEqual([
      ['front', 'back'],
      ['q2', 'a2'],
    ]);
  });
  it('study plan fits hours before each exam', () => {
    const plan = schedule([{ id: 'p', subject: 'Physics', date: '2026-01-11', difficulty: 3, hours: 12 }], '2026-01-01', 3, -1);
    expect(plan.length).toBe(10);
    expect(plan.reduce((s, d) => s + d.blocks.reduce((x, b) => x + b.hours, 0), 0)).toBe(12);
  });
  it('time tracking totals', () => {
    const t = totals(
      [
        { id: '1', project: 'A', task: '', start: 0, end: 3600000 },
        { id: '2', project: 'A', task: '', start: 7200000, end: null },
      ],
      9000000,
    );
    expect(t.byProject.get('A')).toBe(3600000 + 1800000);
  });
  it('GST: GSTIN check digit, words and IGST', () => {
    expect(gstinValid('27AAPFU0939F1ZV')).toBe(true);
    expect(gstinValid('27AAPFU0939F1ZA')).toBe(false);
    expect(inWords(1234567.5)).toBe('Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Fifty Paise Only');
    const c = compute({
      lines: [{ id: 'x', description: '', hsn: '', qty: 2, unit: '', rate: 100, gst: 18, discount: 10 }],
      seller: { name: '', address: '', gstin: '29AAAAA0000A1Z5', state: 'Karnataka' },
      buyer: { name: '', address: '', gstin: '33AAAAA0000A1Z5', state: 'Tamil Nadu' },
    });
    expect(c.inter).toBe(true);
    expect(c.taxable).toBe(180);
    expect(c.tax).toBeCloseTo(32.4);
    expect(c.total).toBe(212);
  });
  it('citations in several styles', () => {
    const [r] = readRefs(
      'type: article\nauthors: Rao, Ananya Kumari; Das, Vikram\ntitle: Learning in museums\njournal: J. Sci. Comm.\nyear: 2024\nvolume: 23\nissue: 4\npages: 1-9\ndoi: https://doi.org/10.1/x',
    );
    if (!r) throw new Error('no reference');
    expect(format(r, 'apa')).toBe('Rao, A. K. & Das, V. (2024). Learning in museums. *J. Sci. Comm.*, *23*(4), 1-9. https://doi.org/10.1/x');
    expect(format(r, 'ieee', 3)).toContain('[3] A. K. Rao and V. Das, "Learning in museums,"');
    expect(format(r, 'bibtex')).toContain('@article{rao2024,');
  });
  it('document similarity measures', () => {
    expect(cosine(['a', 'b'], ['a', 'b'])).toBeCloseTo(1);
    expect(shingles(['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'x'], 3).jaccard).toBeCloseTo(1 / 3);
  });
  it('dates and times', () => {
    expect(isoWeek(new Date(2021, 0, 3))).toEqual({ week: 53, year: 2020 });
    expect(monthGrid(2026, 1, true)[0]?.[6]).toBe(1);
    expect(isLeap(2000) && !isLeap(1900) && isLeap(2024)).toBe(true);
    expect(toMilitary('2:30 pm')).toBe('1430 hours');
    expect(toMilitary('0905')).toBe('9:05 AM');
    expect(timeAgo(new Date(2026, 0, 1), new Date(2026, 0, 4))).toBe('3 days ago');
  });
  it('chat text clean-up and formats', () => {
    expect(cleanChat('You said:\nHi\nChatGPT said:\nHello [1]\nCopy code', { labels: true, citations: true, markdown: false, quotes: false })).toBe('Hi\n\nHello');
    const m = readChat('User: hi\nAssistant: hello\nmore');
    expect(m).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello\nmore' },
    ]);
    expect(readChat(writeChat(m, 'chatml'))).toEqual(m);
  });
  it('AI memory estimate, CSS specificity, embeds and PNG text', () => {
    const r = vram({ params: 7, precision: 'bf16', layers: 32, hidden: 4096, heads: 32, kvHeads: 8, context: 8192, batch: 1, kvPrecision: 'fp16', training: false });
    expect(r.weights / 1024 ** 3).toBeCloseTo(13.04, 1);
    expect(r.kv / 1024 ** 3).toBeCloseTo(1, 1);
    expect(specificity('#a .b > p:hover')).toEqual([1, 2, 1]);
    expect(embedUrl('https://youtu.be/dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    const chunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(12 + data.length);
      new DataView(out.buffer).setUint32(0, data.length);
      out.set(new TextEncoder().encode(type), 4);
      out.set(data, 8);
      return out;
    };
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, ...chunk('tEXt', new TextEncoder().encode('parameters\0a cat\nSteps: 20, Sampler: Euler')), ...chunk('IEND', new Uint8Array())]);
    expect(pngText(png).text.parameters).toContain('Steps: 20');
  });
});
