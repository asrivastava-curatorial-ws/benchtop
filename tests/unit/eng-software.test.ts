import { describe, expect, it, vi } from 'vitest';
import { countInstructions, filterAssembly } from '../../src/lib/asm-filter';
import { diffSchemas, migrate, parseSchema } from '../../src/lib/ddl';
import { interpretKsy, toPlain } from '../../src/lib/kaitai';
import { readLockfile } from '../../src/lib/lockfiles';
import { parsePgPlan } from '../../src/lib/pg-plan';
import { decodeMessage, encodeMessage, parseProto } from '../../src/lib/proto';
import { parseRegex, runRegex } from '../../src/lib/regex-engine';
import { assess, parseExpression } from '../../src/lib/spdx';
import { splitSql } from '../../src/lib/sql-split';
import { calendarToCron, cronToCalendar, nextElapses, normalForm, parseCalendar } from '../../src/lib/systemd-calendar';
import { compareVersions, inOsvRange } from '../../src/lib/versions';
import { readWasmInfo } from '../../src/lib/wasm-info';
import apiContract from '../../src/tools/text/api-contract';
import ast from '../../src/tools/text/ast-explorer';
import asyncapi from '../../src/tools/text/asyncapi-designer';
import binaryFormat from '../../src/tools/text/binary-format';
import callGraph from '../../src/tools/text/call-graph';
import complexity, { measure } from '../../src/tools/text/complexity';
import depGraph from '../../src/tools/text/dep-graph';
import licence from '../../src/tools/text/licence-compat';
import migration from '../../src/tools/text/migration-designer';
import mock from '../../src/tools/text/mock-data';
import protobuf from '../../src/tools/text/protobuf-editor';
import regex from '../../src/tools/text/regex-debugger';
import sbom from '../../src/tools/text/sbom';
import schemaCompare from '../../src/tools/text/schema-compare';
import sqlPlan from '../../src/tools/text/sql-plan';
import systemd from '../../src/tools/text/systemd-timer';
import vuln from '../../src/tools/text/vuln-check';
import wasmInspector, { ADD_WASM, bytesFromText } from '../../src/tools/text/wasm-inspector';
import { field, run } from './helpers';

// Under Node the Vite asset URL for the SQLite WebAssembly file is not a file path.
vi.mock('sql.js/dist/sql-wasm-browser.wasm?url', () => ({ default: `${process.cwd()}/node_modules/sql.js/dist/sql-wasm.wasm` }));

const sampleOf = (spec: { input: unknown }) => (spec.input as { sample: string }).sample;
const sample2Of = (spec: { input2?: unknown }) => (spec.input2 as { sample: string }).sample;

describe('regex engine', () => {
  const spans = (pattern: string, input: string, flags = 'g') => runRegex(parseRegex(pattern), input, { flags }).matches.map((m) => input.slice(m.index, m.end));
  it('agrees with JavaScript on common patterns', () => {
    const cases: [string, string, string][] = [
      ['a+b', 'caaab ab b', 'g'],
      ['(\\d{3})-(\\d{4})', 'call 555-1234 or 555-9876', 'g'],
      ['\\bcat\\b', 'cat concat cat.', 'g'],
      ['colou?r', 'color colour colouur', 'g'],
      ['<.+?>', '<a><b></b>', 'g'],
      ['(?<y>\\d{4})-\\k<y>', '2026-2026 2026-2025', 'g'],
      ['^\\w+$', 'one\ntwo', 'gm'],
      ['(a|ab)(c|bcd)(d*)', 'abcd', ''],
      ['x(?=y)', 'xy xz', 'g'],
      ['(?<!\\$)\\b\\d+', '$40 and 50', 'g'],
      ['[^aeiou\\s]+', 'rhythm and blues', 'g'],
      ['HELLO', 'hello Hello', 'gi'],
    ];
    for (const [pattern, input, flags] of cases) {
      const ours = spans(pattern, input, flags);
      const js = [...input.matchAll(new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`))].map((m) => m[0]);
      expect(ours, pattern).toEqual(flags.includes('g') ? js : js.slice(0, 1));
    }
  });
  it('reports groups and gives up on catastrophic backtracking', () => {
    const parsed = parseRegex('(a+)+b');
    const result = runRegex(parsed, 'a'.repeat(30), { flags: '', maxSteps: 20000 });
    expect(result.gaveUp).toBe(true);
    const groups = runRegex(parseRegex('(\\w+)@(\\w+)'), 'me@host', { flags: '' }).matches[0]?.groups;
    expect(groups).toEqual([
      [0, 2],
      [3, 7],
    ]);
  });
  it('rejects bad syntax with a position', () => {
    expect(() => parseRegex('a(b')).toThrow(/not closed/);
    expect(() => parseRegex('*a')).toThrow(/Nothing to repeat/);
  });
  it('runs as a tool with a railroad diagram', async () => {
    const result = await run(regex, sampleOf(regex));
    expect(field(result, 'Matches')).toBe('2');
    expect(field(result, 'Same result as JavaScript')).toBe('Yes');
    expect(result.preview?.kind).toBe('svg');
  });
});

describe('assembly and ASTs', () => {
  it('filters gcc output the way Compiler Explorer does', () => {
    const asm =
      '\t.file\t"main.c"\n\t.text\n\t.globl\tsquare\n\t.type\tsquare, @function\nsquare:\n.LFB0:\n\t.cfi_startproc\n\tmov\teax, edi\n\timul\teax, edi\n\tret\n\t.cfi_endproc\n.LFE0:\n\t.size\tsquare, .-square\n\t.ident\t"GCC"\n';
    const filtered = filterAssembly(asm, { directives: true, comments: true, unusedLabels: true });
    expect(filtered).toBe('square:\n\tmov\teax, edi\n\timul\teax, edi\n\tret');
    expect(countInstructions(filtered)).toBe(3);
  });
  it('outlines JavaScript and JSON', async () => {
    const js = await run(ast, 'const x = 1 + 2;');
    expect(js.output).toContain('BinaryExpression operator=+');
    const json = await run(ast, '{"a": [1, true]}', { language: 'json' });
    expect(json.output).toContain('Property');
    expect(field(json, 'Nodes')).toBe('5');
  });
});

describe('SQL', () => {
  it('splits scripts without breaking strings or triggers', () => {
    expect(splitSql("INSERT INTO t VALUES ('a;b'); -- c;\nCREATE TRIGGER x AFTER INSERT ON t BEGIN UPDATE t SET a = 1; END; SELECT 1")).toHaveLength(3);
  });
  it('explains SQLite queries', async () => {
    const result = await run(sqlPlan, sampleOf(sqlPlan));
    expect(result.output).toMatch(/SCAN|SEARCH/);
    expect(Number(field(result, 'Plan steps'))).toBeGreaterThan(1);
  });
  it('reads PostgreSQL text and JSON plans', () => {
    const text = parsePgPlan(` Hash Join  (cost=1.09..2.20 rows=4 width=8) (actual time=0.03..0.04 rows=4 loops=1)
   Hash Cond: (a.id = b.a_id)
   ->  Seq Scan on a  (cost=0.00..1.04 rows=4 width=4) (actual time=0.01..0.01 rows=4 loops=1)
   ->  Hash  (cost=1.04..1.04 rows=4 width=8) (actual time=0.01..0.01 rows=4 loops=1)
         ->  Seq Scan on b  (cost=0.00..1.04 rows=4 width=8) (actual time=0.00..0.01 rows=4 loops=1)
 Execution Time: 0.081 ms`);
    expect(text.root.type).toBe('Hash Join');
    expect(text.root.children).toHaveLength(2);
    expect(text.root.children[1]?.children[0]?.relation).toBe('b');
    expect(text.execution).toBe(0.081);
    const json = parsePgPlan('[{"Plan":{"Node Type":"Seq Scan","Relation Name":"t","Total Cost":10,"Plan Rows":5}}]');
    expect(json.root.relation).toBe('t');
  });
  it('diffs schemas and writes migrations', async () => {
    const before = parseSchema('CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT, b INT);');
    const after = parseSchema("CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT NOT NULL DEFAULT 'x', c TEXT, d BOOLEAN);");
    const diff = diffSchemas(before, after, false);
    expect(diff.tables[0]?.added.map((c) => c.name)).toEqual(['c', 'd']);
    expect(diff.tables[0]?.removed.map((c) => c.name)).toEqual(['b']);
    const pg = migrate(diff, after, 'postgres').statements.join('\n');
    expect(pg).toContain('ALTER TABLE t ALTER COLUMN a SET NOT NULL;');
    expect(pg).toContain('ALTER TABLE t DROP COLUMN b;');
    const sqlite = migrate(diff, after, 'sqlite').statements.join('\n');
    expect(sqlite).toContain('INSERT INTO t__new (id, a) SELECT id, a FROM t;');
    const compare = await run(schemaCompare, sampleOf(schemaCompare), {}, { input2: sample2Of(schemaCompare) });
    expect(field(compare, 'Tables added')).toBe('1');
    expect(compare.output).toContain('display_name');
    const flyway = await run(migration, sampleOf(migration), { format: 'flyway' }, { input2: sample2Of(migration) });
    expect(flyway.output).toContain('V2__update_schema.sql');
    expect(flyway.output).toContain('U2__update_schema.sql');
  });
});

describe('API documents', () => {
  it('documents AsyncAPI 3 and builds examples', async () => {
    const html = await run(asyncapi, sampleOf(asyncapi));
    expect(field(html, 'Operations')).toBe('2');
    expect(html.output).toContain('gallery/{room}/climate');
    const examples = await run(asyncapi, sampleOf(asyncapi), { output: 'examples' });
    expect(JSON.parse(examples.output ?? '{}')['sendReading → gallery/{room}/climate']).toEqual({ sensor: 'G2-north', temperature: 21.5, humidity: 48, at: '2026-01-01T09:00:00Z' });
  });
  it('checks recorded exchanges against OpenAPI', async () => {
    const result = await run(apiContract, sampleOf(apiContract), {}, { input2: sample2Of(apiContract) });
    expect(field(result, 'Passed')).toBe('2');
    expect(field(result, 'Failed')).toBe('2');
    expect(result.output).toMatch(/path parameter "id"/);
    expect(result.output).toMatch(/no DELETE/);
  });
});

describe('protocol buffers', () => {
  const proto = parseProto(sampleOf(protobuf));
  it('round-trips messages through the wire format', () => {
    const ticket = proto.messages.find((m) => m.name === 'Ticket');
    if (!ticket) throw new Error('no Ticket');
    const value = { id: 'T-1', visitor: { name: 'Asha', age: 12 }, shows: ['planetarium', 'robots'], kind: 'STUDENT', seats: { A: 4 }, upi_ref: 'UPI9' };
    const bytes = encodeMessage(proto, ticket, value);
    expect(decodeMessage(proto, ticket, bytes)).toEqual(value);
  });
  it('decodes the classic example 08 96 01 without a schema', () => {
    expect(decodeMessage(null, null, Uint8Array.from([0x08, 0x96, 0x01]))).toEqual({ 1: 150 });
  });
  it('generates TypeScript and flags problems', async () => {
    const ts = await run(protobuf, sampleOf(protobuf), { action: 'ts' });
    expect(ts.output).toContain('export interface museum_v1_Ticket');
    const bad = await run(protobuf, 'syntax = "proto3";\nmessage A { int32 x = 1; string y = 1; }');
    expect(bad.warnings?.join(' ')).toContain('reuses field number 1');
  });
});

describe('binary formats and WebAssembly', () => {
  it('parses the sample with the Kaitai description', async () => {
    const result = await run(binaryFormat, sampleOf(binaryFormat), { view: 'json' });
    const data = JSON.parse(result.output ?? '{}');
    expect(data.unit).toBe('celsius');
    expect(data.name).toBe('G2-N');
    expect(data.readings).toHaveLength(3);
    expect(data.readings[2]).toEqual({ seconds: 120, value: 220, celsius: 22 });
  });
  it('handles switch-on, until and expressions', () => {
    const spec = {
      meta: { id: 't', endian: 'be' },
      seq: [{ id: 'items', type: 'item', repeat: 'until', 'repeat-until': '_.kind == 0' }],
      types: {
        item: {
          seq: [
            { id: 'kind', type: 'u1' },
            { id: 'body', type: { 'switch-on': 'kind', cases: { 1: 'u2', 2: 'u4', _: 'u1' } } },
          ],
        },
      },
    };
    const parsed = interpretKsy(spec, Uint8Array.from([1, 0, 5, 2, 0, 0, 1, 0, 0, 9]));
    expect(toPlain(parsed.root)).toEqual({
      items: [
        { kind: 1, body: 5 },
        { kind: 2, body: 256 },
        { kind: 0, body: 9 },
      ],
    });
  });
  it('disassembles with WABT', async () => {
    const result = await run(wasmInspector, ADD_WASM);
    expect(result.output).toContain('i32.add');
    expect(result.output).toMatch(/\(export "add"\)/);
    expect(field(result, 'Valid in this engine')).toBe('Yes');
  });
  it('reads WebAssembly sections', () => {
    const info = readWasmInfo(bytesFromText(ADD_WASM));
    expect(info.exports).toEqual([{ name: 'add', kind: 'func', index: 0 }]);
    expect(info.types[0]).toBe('(func (param i32 i32) (result i32))');
  });
});

describe('code analysis', () => {
  it('measures complexity per function', () => {
    const [fn] = measure('a.ts', 'function f(a, b) {\n  if (a && b) { return 1; }\n  for (const x of a) { if (x) { continue; } }\n  return a ? 1 : 2;\n}');
    expect(fn?.ccn).toBe(6);
    expect(fn?.params).toBe(2);
    const [py] = measure('a.py', 'def g(x, y=1):\n    if x and y:\n        return 1\n    elif x:\n        return 2\n    return [i for i in x if i]\n');
    expect(py?.ccn).toBe(6);
  });
  it('builds dependency and call graphs from the samples', async () => {
    const deps = await run(depGraph, sampleOf(depGraph));
    expect(field(deps, 'Cycles')).toBe('1');
    expect(deps.warnings?.[0]).toContain('src/server/http.ts');
    const calls = await run(callGraph, sampleOf(callGraph));
    expect(field(calls, 'Recursive groups')).toBe('1');
    expect(calls.output).toContain('main → parseArgs, load, report, summarise');
    const cx = await run(complexity, sampleOf(complexity));
    expect(field(cx, 'Functions')).toBe('3');
  });
});

describe('supply chain', () => {
  it('compares versions per ecosystem', () => {
    expect(compareVersions('npm', '1.2.10', '1.2.9')).toBe(1);
    expect(compareVersions('npm', '1.0.0-rc.1', '1.0.0')).toBe(-1);
    expect(compareVersions('PyPI', '1.0.dev1', '1.0a1')).toBe(-1);
    expect(compareVersions('PyPI', '1.0.post1', '1.0')).toBe(1);
    expect(compareVersions('PyPI', '2.0', '2.0.0')).toBe(0);
    expect(compareVersions('Maven', '1.0-alpha', '1.0')).toBe(-1);
    expect(compareVersions('RubyGems', '1.10', '1.9')).toBe(1);
    expect(inOsvRange('npm', '1.2.5', [{ introduced: '0' }, { fixed: '0.2.4' }, { introduced: '1.0.0' }, { fixed: '1.2.6' }], 'SEMVER')).toBe(true);
    expect(inOsvRange('npm', '0.3.0', [{ introduced: '0' }, { fixed: '0.2.4' }, { introduced: '1.0.0' }, { fixed: '1.2.6' }], 'SEMVER')).toBe(false);
    expect(inOsvRange('PyPI', '2.1', [{ introduced: '2.0' }, { last_affected: '2.1' }], 'ECOSYSTEM')).toBe(true);
  });
  it('reads lockfiles', () => {
    expect(
      readLockfile(
        '[[package]]\nname = "serde"\nversion = "1.0.200"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n\n[[package]]\nname = "mine"\nversion = "0.1.0"\n',
        'Cargo.lock',
      ),
    ).toEqual([{ ecosystem: 'crates.io', name: 'serde', version: '1.0.200', source: 'Cargo.lock' }]);
    expect(readLockfile('flask==3.0.2\nrequests[socks]==2.31.0 ; python_version>"3"\n# x\n', 'requirements.txt').map((p) => `${p.name}@${p.version}`)).toEqual(['flask@3.0.2', 'requests@2.31.0']);
    expect(readLockfile('"@babel/core@^7.0.0":\n  version "7.24.0"\n  resolved "x"\n\nleft-pad@1.3.0:\n  version "1.3.0"\n', 'yarn.lock').map((p) => p.name)).toEqual(['@babel/core', 'left-pad']);
    expect(readLockfile('golang.org/x/text v0.14.0 h1:abc=\ngolang.org/x/text v0.14.0/go.mod h1:def=\n', 'go.sum')).toHaveLength(1);
  });
  it('writes CycloneDX and finds the sample vulnerabilities', async () => {
    const bom = await run(sbom, sampleOf(sbom));
    const doc = JSON.parse(bom.output ?? '{}');
    expect(doc.bomFormat).toBe('CycloneDX');
    expect(doc.components.map((c: { purl: string }) => c.purl)).toContain('pkg:npm/lodash@4.17.20');
    expect(doc.components).toHaveLength(4);
    const result = await run(vuln, sampleOf(vuln), {}, { input2: sample2Of(vuln) });
    expect(field(result, 'Vulnerable packages')).toBe('2');
    expect(result.output).toContain('fixed in 4.17.21');
    expect(result.output).toContain('fixed in 1.2.6');
  });
  it('assesses licence expressions', async () => {
    expect(assess(parseExpression('MIT OR GPL-3.0-only'), 'Proprietary', 'dynamic').verdict).toBe('conditions');
    expect(assess(parseExpression('GPL-3.0-only'), 'Proprietary', 'dynamic').verdict).toBe('conflict');
    expect(assess(parseExpression('Apache-2.0'), 'GPL-2.0-only', 'dynamic').verdict).toBe('conflict');
    expect(assess(parseExpression('Apache-2.0'), 'GPL-3.0-or-later', 'dynamic').verdict).toBe('conditions');
    expect(assess(parseExpression('GPL-2.0-only WITH Classpath-exception-2.0'), 'Proprietary', 'dynamic').verdict).toBe('conditions');
    const result = await run(licence, sampleOf(licence));
    expect(field(result, 'Conflicts')).toBe('1');
  });
});

describe('schedules and test data', () => {
  it('parses systemd calendar events', () => {
    const spec = parseCalendar('Mon..Fri 09:30');
    expect(normalForm(spec)).toBe('Mon..Fri *-*-* 09:30:00');
    expect(calendarToCron(spec)).toBe('30 9 * * 1-5');
    const next = nextElapses(parseCalendar('*-*-01 03:00 UTC'), new Date(Date.UTC(2026, 0, 15)), 2, true);
    expect(next.map((d) => d.toISOString())).toEqual(['2026-02-01T03:00:00.000Z', '2026-03-01T03:00:00.000Z']);
    expect(normalForm(parseCalendar('quarterly'))).toBe('*-01,04,07,10-01 00:00:00');
    expect(nextElapses(parseCalendar('*-02~01 12:00 UTC'), new Date(Date.UTC(2028, 0, 1)), 1, true)[0]?.toISOString()).toBe('2028-02-29T12:00:00.000Z');
    expect(cronToCalendar('*/15 8-17 * * mon-fri').calendar).toBe('Mon..Fri *-*-* 8..17:0/15:00');
    expect(cronToCalendar('0 0 1 * 1').warnings[0]).toMatch(/EITHER/);
  });
  it('writes timer units', async () => {
    const result = await run(systemd, '');
    expect(result.output).toContain('OnCalendar=Mon..Fri *-*-* 09:30:00');
    expect(result.output).toContain('sudo systemctl enable --now backup.timer');
  });
  it('repeats mock data for the same seed', async () => {
    const a = await run(mock, '', { seed: 'demo', count: 5, fields: 'uuid, name, amount' });
    const b = await run(mock, '', { seed: 'demo', count: 5, fields: 'uuid, name, amount' });
    const c = await run(mock, '', { seed: 'other', count: 5, fields: 'uuid, name, amount' });
    expect(a.output).toBe(b.output);
    expect(a.output).not.toBe(c.output);
  });
});

describe('automata and grammars', () => {
  it('minimises, converts and tests automata', async () => {
    const { fromRegex, minimise, runAutomaton, toDfa, toRegex } = await import('../../src/lib/automata');
    const nfa = fromRegex('(a|b)*abb');
    const min = minimise(nfa);
    expect(min.states).toHaveLength(4);
    expect(runAutomaton(min, [...'babb']).accepted).toBe(true);
    expect(runAutomaton(nfa, [...'abab']).accepted).toBe(false);
    expect(toDfa(nfa).states.length).toBeGreaterThanOrEqual(4);
    const back = minimise(fromRegex(toRegex(min).replace(/ε/g, '()')));
    for (const word of ['abb', 'aabb', 'ab', 'babb', 'bbbabb', '']) expect(runAutomaton(back, [...word]).accepted, word).toBe(runAutomaton(min, [...word]).accepted);
    const automata = (await import('../../src/tools/text/automata')).default;
    const result = await run(automata, sampleOf(automata));
    expect(field(result, 'States')).toBe('3');
    expect(result.output).toContain('✓ accepted  "110"');
    expect(result.output).toContain('✗ rejected  "111"');
  });
  it('parses with PEG, EBNF and ANTLR grammars', async () => {
    const playground = (await import('../../src/tools/text/grammar-playground')).default;
    const peg = await run(playground, sampleOf(playground));
    expect(field(peg, 'Result')).toBe('Parsed');
    expect(peg.output).toContain('Number  [5–6]  "3"');
    const bad = await run(playground, '2 * (3 +');
    expect(bad.output).toMatch(/expected .*"\(".*but found the end of the input/);
    const ebnf = await run(playground, 'ab,cd', { notation: 'ebnf', grammar: 'list ::= item ("," item)*\nitem ::= [a-z]+' });
    expect(field(ebnf, 'Result')).toBe('Parsed');
    const antlr = await run(playground, 'x = 1 ;\ny = x ;', {
      notation: 'antlr',
      grammar: "grammar T;\nprog : stat+ EOF ;\nstat : ID '=' expr ';' ;\nexpr : ID | INT ;\nID : [a-z]+ ;\nINT : [0-9]+ ;\nWS : [ \\t\\r\\n]+ -> skip ;",
    });
    expect(field(antlr, 'Result')).toBe('Parsed');
  });
});
