import { readFileSync } from 'node:fs';
import { Validator } from '@cfworker/json-schema';
import { DOMImplementation, DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { transform as sucrase } from 'sucrase';
import { describe, expect, it } from 'vitest';
import { findRecords, indexBig, kindOfBig, readRecord, splitRecords, standalone } from '../../src/lib/xj/bigfile';
import { LANGUAGES, modelOfJson, modelOfXsd } from '../../src/lib/xj/codegen';
import { suggestJson, suggestXml } from '../../src/lib/xj/complete';
import { jsonMlToXml, jsonSchemaToXsd, jsonToXml, tablesIn, XML_JSON, xmlTable, xmlToJson, xsdToJsonSchema } from '../../src/lib/xj/convert';
import { diagramSvg, flat, layout, shapeOfElement } from '../../src/lib/xj/diagram';
import { diffXml, XML_DIFF } from '../../src/lib/xj/diff';
import { documentJsonSchema, documentXsd } from '../../src/lib/xj/docs';
import { readXml, type XElement } from '../../src/lib/xj/dom';
import { duplicate, insert, move, packed, pretty, relocate, remove, rename, type Splice, setAttribute, setText, splice } from '../../src/lib/xj/edit';
import { cellAround, cellAt, groupsOf, isRows, jsonCells, xmlCells } from '../../src/lib/xj/grid';
import { inferJsonSchema, inferXsd } from '../../src/lib/xj/infer';
import { JsonSchemas, readJson } from '../../src/lib/xj/jschema';
import { addProperty, formatJson, moveJson, removeProperty, renameProperty, setRequired } from '../../src/lib/xj/json-edit';
import { kindOf } from '../../src/lib/xj/kinds';
import { canonical, check, checkSchema } from '../../src/lib/xj/libxml';
import { allFields, connect, type Field, type Mapping, matchNames, newMapping, relative, runMapping, structureOfCsv, structureOfJson, structureOfXsd, toXslt } from '../../src/lib/xj/mapper';
import { itemSource, runXPath } from '../../src/lib/xj/query';
import { transformFiles } from '../../src/lib/xj/run';
import { SAMPLE_OPTIONS, sampleJson, sampleXml } from '../../src/lib/xj/samples';
import { runSchematron } from '../../src/lib/xj/schematron';
import { serializeXml } from '../../src/lib/xj/serialize';
import { curlFor, ENVELOPE, httpHeaders, readReply, readWsdl, requestFor, withSecurity } from '../../src/lib/xj/wsdl';
import { runXQuery } from '../../src/lib/xj/xquery';
import { elementsIn, facetText, occurs, Schema, typeLabel } from '../../src/lib/xj/xsd';
import { addAttribute, addChild, addGlobal, setDoc, setJoint, setLimits, setOccurs, setType } from '../../src/lib/xj/xsd-edit';

const fixture = (name: string) => readFileSync(new URL(`../fixtures/xj/${name}`, import.meta.url), 'utf8');
const shop = ['order.xsd', 'common.xsd'].map((name) => ({ name, text: fixture(name) }));
const schema = () => new Schema(shop, 'order.xsd');

const ORDER = `<?xml version="1.0"?>
<order xmlns="urn:shop" xmlns:c="urn:common" id="o1" status="paid">
  <buyer since="2019"><c:name>Asha</c:name></buyer>
  <pickup>2026-12-28</pickup>
  <line sku="MAG-0012"><title>Magnet</title><quantity>2</quantity><price>45.50</price></line>
  <total currency="INR">91.00</total>
</order>`;

describe('the XSD model', () => {
  it('reads types, groups, attributes and facets over two files', () => {
    const s = schema();
    expect(s.problems).toEqual([]);
    expect(s.roots().map((r) => r.name)).toEqual(['order']);
    const order = s.roots()[0].type();
    if (order.kind !== 'complex') throw new Error('Order should be complex');
    expect(elementsIn(order.content).map((e) => `${e.decl.name} ${occurs(e.particle)} ${typeLabel(e.decl.type())}`)).toEqual([
      'buyer  Person',
      'pickup  xs:date',
      'delivery  Address',
      'line 1..∞ ',
      'note 0..1 xs:string',
      'total  Money',
    ]);
    expect(order.attributes.map((a) => [a.name, a.required, a.default])).toEqual([
      ['id', true, undefined],
      ['status', false, 'new'],
    ]);
    const sku = s.globalType('urn:shop', 'Sku');
    expect(sku?.kind === 'simple' && facetText(sku.facets)).toEqual(['matches [A-Z]{3}-\\d{4}']);
    const person = s.globalType('urn:common', 'Person');
    expect(person?.kind === 'complex' && [elementsIn(person.content).map((e) => e.decl.name), person.attributes.map((a) => a.name)]).toEqual([['name', 'email', 'phone', 'knows'], ['since']]);
  });
  it('finds the declaration of an element deep in a document', () => {
    const at = schema().declarationOf([
      { ns: 'urn:shop', name: 'order' },
      { ns: 'urn:shop', name: 'line' },
      { ns: 'urn:shop', name: 'quantity' },
    ]);
    expect(at && facetText((at.type() as { facets: object }).facets)).toEqual(['at most 20']);
  });
  it('says what is missing', () => {
    const s = new Schema([shop[0]], 'order.xsd');
    s.roots()[0].type();
    expect(s.problems[0].message).toContain('common.xsd');
  });
});

describe('checking', () => {
  it('accepts a good document and points at what is wrong in a bad one', async () => {
    const good = await check({ file: { name: 'a.xml', text: ORDER }, kind: 'xsd', schema: 'order.xsd', files: shop });
    expect(good.problems).toEqual([]);
    const bad = await check({ file: { name: 'a.xml', text: ORDER.replace('<quantity>2', '<quantity>200').replace('MAG-0012', 'mag') }, kind: 'xsd', schema: 'order.xsd', files: shop });
    expect(bad.problems.map((p) => p.line)).toEqual([5, 5]);
    expect(bad.problems.map((p) => p.message).join(' ')).toMatch(/sku.*quantity/s);
    const broken = await check({ file: { name: 'a.xml', text: '<a>\n<b></a>' }, kind: 'none', files: [] });
    expect(broken.problems[0]).toMatchObject({ line: 2, level: 'error' });
    expect(await checkSchema('x.xsd', [{ name: 'x.xsd', text: '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="a" type="nope"/></xs:schema>' }], 'xsd')).not.toEqual([]);
  });
  it('knows DTD and RELAX NG', async () => {
    const dtd = '<!DOCTYPE a [<!ELEMENT a (b)><!ELEMENT b (#PCDATA)>]>';
    expect((await check({ file: { name: 'a.xml', text: `${dtd}<a><b/></a>` }, kind: 'dtd', files: [] })).problems).toEqual([]);
    expect((await check({ file: { name: 'a.xml', text: `${dtd}<a><c/></a>` }, kind: 'dtd', files: [] })).problems.length).toBeGreaterThan(0);
    const rng = { name: 'a.rng', text: '<element name="a" xmlns="http://relaxng.org/ns/structure/1.0"><oneOrMore><element name="b"><text/></element></oneOrMore></element>' };
    expect((await check({ file: { name: 'a.xml', text: '<a><b>1</b></a>' }, kind: 'rng', schema: 'a.rng', files: [rng] })).problems).toEqual([]);
    expect((await check({ file: { name: 'a.xml', text: '<a/>' }, kind: 'rng', schema: 'a.rng', files: [rng] })).problems.length).toBeGreaterThan(0);
  });
  it('writes canonical XML', async () => {
    expect(await canonical('<?xml version="1.0" encoding="ISO-8859-1"?>\n<a  b="2" a="1"><c/><!-- x --></a>', false)).toBe('<a a="1" b="2"><c></c></a>');
  });
});

describe('samples', () => {
  it('fit their XSD whatever the options', async () => {
    const s = schema();
    for (let seed = 1; seed <= 12; seed++) {
      const text = sampleXml(s, s.roots()[0], { requiredOnly: seed % 3 === 0, repeat: 1 + (seed % 3), choice: seed % 2 ? 'varied' : 'first', seed });
      const { problems } = await check({ file: { name: 's.xml', text }, kind: 'xsd', schema: 'order.xsd', files: shop });
      expect(problems, text).toEqual([]);
    }
  });
  it('fit their JSON Schema', () => {
    const text = {
      $ref: '#/$defs/item',
      $defs: {
        item: {
          type: 'object',
          required: ['id', 'tags'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', pattern: '^[A-Z]{3}-\\d{4}$' },
            price: { type: 'number', minimum: 0, exclusiveMaximum: 10, multipleOf: 0.25 },
            tags: { type: 'array', minItems: 3, uniqueItems: true, items: { enum: ['a', 'b', 'c', 'd'] } },
            parts: { type: 'array', items: { $ref: '#/$defs/item' } },
            seen: { type: 'string', format: 'date-time' },
            count: { oneOf: [{ type: 'null' }, { type: 'integer', minimum: 5 }] },
            name: { type: 'string', minLength: 12, maxLength: 14 },
          },
        },
      },
    };
    const set = new JsonSchemas([{ name: 'a.json', text: JSON.stringify(text) }], 'a.json');
    for (let seed = 1; seed <= 12; seed++) {
      const value = sampleJson(set.root, { ...SAMPLE_OPTIONS, seed, requiredOnly: seed % 4 === 0, choice: 'varied' });
      const result = new Validator(text as object, '2020-12', false).validate(value);
      expect(result.errors, JSON.stringify(value)).toEqual([]);
    }
  });
});

describe('schemas from samples', () => {
  it('writes an XSD that the samples fit', async () => {
    const samples = [
      ORDER,
      ORDER.replace(/<pickup>.*<\/pickup>/, '<delivery><c:street>1</c:street><c:city>B</c:city><c:pin>560001</c:pin></delivery>').replace(
        '</line>',
        '</line><line sku="A"><title>T</title><quantity>1</quantity><price>1</price></line><note>x</note>',
      ),
    ];
    for (const style of ['named', 'nested'] as const) {
      const files = inferXsd(samples, { enumerations: true, style });
      expect(files.map((f) => f.name)).toEqual(['schema.xsd', 'c.xsd']);
      for (const text of samples) expect((await check({ file: { name: 's.xml', text }, kind: 'xsd', schema: 'schema.xsd', files })).problems, files.map((f) => f.text).join('\n')).toEqual([]);
      expect(files[0].text).toContain('type="xs:date"');
      expect(files[0].text).toContain('maxOccurs="unbounded"');
    }
  });
  it('copes with mixed text, any order and repeats', async () => {
    const samples = ['<d><p>one <b>two</b> three <i>four</i><b>five</b></p><x/><y/></d>', '<d><p/><y/><x/></d>'];
    const files = inferXsd(samples);
    for (const text of samples) expect((await check({ file: { name: 's.xml', text }, kind: 'xsd', schema: 'schema.xsd', files })).problems, files[0].text).toEqual([]);
    expect(files[0].text).toContain('mixed="true"');
    expect(files[0].text).toContain('xs:all');
  });
  it('writes a JSON Schema that the samples fit', () => {
    const samples = [
      { id: 1, at: '2026-12-26T21:08:00Z', tags: ['a', 'b'], who: { mail: 'a@example.org' } },
      { id: 2.5, tags: [], who: null, extra: true },
    ];
    const made = inferJsonSchema(samples, { draft: '2020-12', formats: true, enumerations: true, closed: true, title: 'Thing' });
    expect(made).toMatchObject({
      title: 'Thing',
      type: 'object',
      required: ['id', 'tags', 'who'],
      properties: { id: { type: 'number' }, at: { format: 'date-time' }, who: { type: ['object', 'null'] } },
    });
    for (const s of samples) expect(new Validator(made as object, '2020-12').validate(s).valid).toBe(true);
    expect(new Validator(made as object, '2020-12').validate({ id: 1, tags: [], who: null, more: 1 }).valid).toBe(false);
  });
});

describe('XML and JSON', () => {
  it('goes both ways', () => {
    const read = readXml('<shop n="1"><item id="a">x</item><item id="b">y</item><open>true</open><code>007</code></shop>');
    const json = xmlToJson(read);
    expect(json).toEqual({
      shop: {
        '@n': 1,
        item: [
          { '@id': 'a', '#text': 'x' },
          { '@id': 'b', '#text': 'y' },
        ],
        open: true,
        code: '007',
      },
    });
    expect(xmlToJson(readXml(jsonToXml(json)))).toEqual(json);
    expect(xmlToJson(read, { ...XML_JSON, style: 'parker' })).toEqual({ item: ['x', 'y'], open: true, code: '007' });
    expect(xmlToJson(read, { ...XML_JSON, style: 'badgerfish' })).toMatchObject({ shop: { '@n': 1, open: { $: true } } });
    const ml = xmlToJson(readXml('<p a="1">one <b>two</b> three</p>'), { ...XML_JSON, style: 'jsonml' });
    expect(ml).toEqual(['p', { a: '1' }, 'one ', ['b', 'two'], ' three']);
    expect(jsonMlToXml(ml)).toContain('<p a="1">one <b>two</b> three</p>');
  });
  it('makes names XML allows and keeps lists of lists', () => {
    const xml = jsonToXml({ 'two words': [1, [2, 3]], '1st': null, 'a&b': '<x>' });
    expect(xml).toContain('<two_words>1</two_words>');
    expect(xml).toContain('<_1st xsi:nil="true"');
    expect(xml).toContain('<a_b>&lt;x&gt;</a_b>');
    readXml(xml);
  });
  it('uses the schema for lists and types', () => {
    const json = xmlToJson(readXml(ORDER), { ...XML_JSON, schema: schema() }) as { order: Record<string, unknown> };
    expect(Array.isArray(json.order.line)).toBe(true);
    expect(json.order.total).toEqual({ '@currency': 'INR', '#text': 91 });
    expect((json.order.buyer as Record<string, unknown>)['@since']).toBe('2019');
  });
  it('turns repeated elements into a table', () => {
    const read = readXml('<l><b id="1"><t>A</t><by><n>x</n></by></b><b id="2"><t>B</t><t>C</t></b></l>');
    expect(tablesIn(read)[0]).toEqual({ path: '/l/b', rows: 2 });
    expect(xmlTable(read, '/l/b')).toEqual({
      columns: ['@id', 't', 'by/n'],
      rows: [
        ['1', 'A', 'x'],
        ['2', 'B; C', ''],
      ],
    });
  });
  it('writes a JSON Schema for the JSON of an XSD', async () => {
    const s = schema();
    const js = xsdToJsonSchema(s, s.roots()[0]);
    for (let seed = 1; seed <= 6; seed++) {
      const xml = sampleXml(s, s.roots()[0], { ...SAMPLE_OPTIONS, seed, choice: 'varied', requiredOnly: seed === 3 });
      const json = xmlToJson(readXml(xml), { ...XML_JSON, schema: s, stripPrefixes: true });
      const result = new Validator(js as object, '2020-12', false).validate(json);
      expect(result.errors, JSON.stringify(json)).toEqual([]);
    }
    expect(new Validator(js as object, '2020-12').validate({ order: { '@id': 'x' } }).valid).toBe(false);
  });
  it('writes an XSD for the XML of a JSON Schema', async () => {
    const text = JSON.stringify({
      title: 'member',
      type: 'object',
      required: ['name', 'visits'],
      properties: {
        '@id': { type: 'integer' },
        name: { type: 'string', maxLength: 40, description: 'As on the card' },
        since: { type: 'string', format: 'date' },
        level: { enum: ['junior', 'senior'] },
        visits: { type: 'array', minItems: 1, items: { $ref: '#/$defs/visit' } },
        fee: { type: ['number', 'null'], minimum: 0 },
      },
      additionalProperties: false,
      $defs: { visit: { type: 'object', required: ['on'], properties: { on: { type: 'string', format: 'date' }, with: { type: 'array', items: { type: 'string' } } }, additionalProperties: false } },
    });
    const set = new JsonSchemas([{ name: 'm.json', text }], 'm.json');
    const xsd = jsonSchemaToXsd(set.root, { root: 'member', item: 'item', attributePrefix: '@', textKey: '#text' });
    for (let seed = 1; seed <= 6; seed++) {
      const xml = jsonToXml(sampleJson(set.root, { ...SAMPLE_OPTIONS, seed }), { root: 'member', item: 'item', attributePrefix: '@', textKey: '#text', indent: '  ', wrap: false });
      expect((await check({ file: { name: 's.xml', text: xml }, kind: 'xsd', schema: 'm.xsd', files: [{ name: 'm.xsd', text: xsd }] })).problems, `${xml}\n${xsd}`).toEqual([]);
    }
  });
});

describe('XPath and Schematron', () => {
  it('asks a document', () => {
    const read = readXml(ORDER);
    expect(runXPath(read, '//c:name', { version: '1.0' }).map((i) => itemSource(i, read))).toEqual(['<c:name>Asha</c:name>']);
    expect(runXPath(read, 'sum(//line/(price * quantity))', { version: '3.1', defaultNs: true }).map((i) => itemSource(i))).toEqual(['91']);
    expect(() => runXPath(read, '//[', { version: '3.1' })).toThrow();
  });
  it('runs rules, phases, abstract patterns and messages', () => {
    const rules = `<sch:schema xmlns:sch="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2" defaultPhase="money">
      <sch:title>Shop rules</sch:title>
      <sch:ns prefix="s" uri="urn:shop"/>
      <sch:let name="limit" value="80"/>
      <sch:phase id="money"><sch:active pattern="sums"/></sch:phase>
      <sch:phase id="all"><sch:active pattern="sums"/><sch:active pattern="named"/></sch:phase>
      <sch:pattern id="sums">
        <sch:rule context="s:order">
          <sch:let name="sum" value="sum(for $l in s:line return $l/s:price * $l/s:quantity)"/>
          <sch:assert test="number(s:total) = $sum">The total <sch:value-of select="s:total"/> is not <sch:value-of select="$sum"/>.</sch:assert>
          <sch:report test="$sum gt $limit" role="info" diagnostics="d1">A large order (<sch:name/>).</sch:report>
        </sch:rule>
      </sch:pattern>
      <sch:pattern id="filled" abstract="true"><sch:rule context="$what"><sch:assert test="string-length(normalize-space(.)) >= $least">Too short.</sch:assert></sch:rule></sch:pattern>
      <sch:pattern id="named" is-a="filled"><sch:param name="what" value="s:title"/><sch:param name="least" value="10"/></sch:pattern>
      <sch:diagnostics><sch:diagnostic id="d1">Sum <sch:value-of select="s:total"/></sch:diagnostic></sch:diagnostics>
    </sch:schema>`;
    const read = readXml(ORDER.replace('91.00', '95'));
    const first = runSchematron(rules, read);
    expect(first).toMatchObject({ title: 'Shop rules', phase: 'money', fired: 1, checks: 2 });
    expect(first.findings.map((f) => f.text)).toEqual(['The total 95 is not 91.', 'A large order (order).']);
    expect(first.findings[1]).toMatchObject({ role: 'info', diagnostics: ['Sum 95'], path: '/order' });
    const all = runSchematron(rules, read, { phase: 'all' });
    expect(all.findings.map((f) => f.path)).toContain('/order/line/title');
    expect(() => runSchematron(rules.replace('$sum gt $limit', '$sum gt'), read)).toThrow(/line 11/);
  });
});

const applied = (text: string, change: (read: ReturnType<typeof readXml>) => Splice[]) => splice(text, change(readXml(text)));
const pick = (read: ReturnType<typeof readXml>, path: string) => runXPath(read, path, { version: '1.0' })[0] as XElement;

describe('changes in the text itself', () => {
  const TEXT = `<!-- top -->
<shop  a = 'x'>
  <item id="1"><![CDATA[a<b]]></item> <!-- kept -->
  <item id="2"/>
  <list>
    <one/>
  </list>
</shop>
`;
  it('sets, adds and removes attributes', () => {
    expect(applied(TEXT, (r) => setAttribute(r, pick(r, '/shop'), 'a', "it's"))).toContain("a = 'it&apos;s'");
    expect(applied(TEXT, (r) => setAttribute(r, pick(r, '//item[2]'), 'new', '"<'))).toContain('<item id="2" new="&quot;&lt;"/>');
    expect(applied(TEXT, (r) => setAttribute(r, pick(r, '//item[2]'), 'id', null))).toContain('<item/>');
  });
  it('changes text, names and places', () => {
    expect(applied(TEXT, (r) => setText(r, pick(r, '//item[1]'), 'c<d'))).toContain('<![CDATA[c<d]]>');
    expect(applied(TEXT, (r) => setText(r, pick(r, '//item[2]'), 'c<d'))).toContain('<item id="2">c&lt;d</item>');
    expect(applied(TEXT, (r) => rename(r, pick(r, '/shop'), 'store'))).toMatch(/<store {2}a[\s\S]*<\/store>/);
    expect(applied(TEXT, (r) => remove(r, pick(r, '//item[2]')))).toBe(TEXT.replace('  <item id="2"/>\n', ''));
    expect(applied(TEXT, (r) => insert(r, pick(r, '//list'), '<two>\n  <x/>\n</two>', null))).toContain('    <one/>\n    <two>\n      <x/>\n    </two>\n  </list>');
    expect(applied(TEXT, (r) => insert(r, pick(r, '//one'), '<in/>', null))).toContain('    <one>\n      <in/>\n    </one>');
    expect(applied(TEXT, (r) => insert(r, pick(r, '//list'), '<zero/>', pick(r, '//one')))).toContain('    <zero/>\n    <one/>');
    expect(applied(TEXT, (r) => move(r, pick(r, '//item[2]'), -1))).toContain('  <item id="2"/> <!-- kept -->\n  <item id="1">');
    expect(applied(TEXT, (r) => relocate(r, pick(r, '//list'), pick(r, '/shop'), pick(r, '//item[1]')))).toContain('<shop  a = \'x\'>\n  <list>\n    <one/>\n  </list>\n  <item id="1">');
    for (const path of ['//item[1]', '//item[2]', '//list', '//one']) readXml(applied(TEXT, (r) => duplicate(r, pick(r, path))));
  });
});

describe('comparing documents', () => {
  const said = (a: string, b: string, more = {}) => diffXml(readXml(a), readXml(b), { ...XML_DIFF, ...more }).map((c) => `${c.kind} ${c.what} ${c.path} ${c.left ?? ''}|${c.right ?? ''}`);
  it('sees what changed and not how it is written', () => {
    expect(said('<a x="1" y="2"><b>t</b></a>', "<a y='2'\n x='1'>\n  <b> t </b>\n</a>")).toEqual([]);
    expect(said('<p:a xmlns:p="u"/>', '<a xmlns="u"/>')).toEqual([]);
    expect(said('<a x="1"><b>t</b><c/></a>', '<a x="2" z="3"><b>u</b><d/></a>').sort()).toEqual([
      'added attribute /a/@z |3',
      'added element /a/d |<d/>',
      'changed attribute /a/@x 1|2',
      'changed text /a/b/text() t|u',
      'removed element /a/c <c/>|',
    ]);
  });
  it('knows elements by their keys, and when they move', () => {
    const a = '<l><i id="1"><n>A</n></i><i id="2"><n>B</n></i><i id="3"><n>C</n></i></l>';
    const b = '<l><i id="2"><n>B</n></i><i id="3"><n>CC</n></i><i id="1"><n>A</n></i><i id="4"/></l>';
    expect(said(a, b)).toEqual(['moved element /l/i[1] /l/i[1]|/l/i[3]', 'changed text /l/i[3]/n/text() C|CC', 'added element /l/i[4] |<i id="4"/>']);
    expect(said(a, b, { ignoreOrder: true })).toEqual(['changed text /l/i[3]/n/text() C|CC', 'added element /l/i[4] |<i id="4"/>']);
  });
});

describe('what may come next', () => {
  const labels = (text: string, s: Schema | null = schema()) => {
    const pos = text.indexOf('|');
    return suggestXml(text.replace('|', ''), pos, s)?.items.map((i) => i.label) ?? [];
  };
  it('offers elements, attributes and values of the schema', () => {
    expect(labels('<|')).toEqual(['order', 'line']);
    const head = '<order xmlns="urn:shop" xmlns:c="urn:common" id="a">';
    expect(labels(`${head}<buyer/><|`)).toEqual(['buyer', 'pickup', 'delivery', 'line', 'note', 'total', '/order']);
    expect(labels(`${head}<buyer><|`)).toContain('c:name');
    expect(labels('<order xmlns="urn:shop" |>')).toEqual(['id', 'status']);
    expect(labels('<order xmlns="urn:shop" id="x" status="|"/>')).toEqual(['new', 'paid', 'sent']);
    expect(labels(`${head}<buyer></|`)).toEqual(['buyer']);
    expect(labels(`${head}<!-- <|`)).toEqual([]);
  });
  it('knows XSLT, XSD and XPath words', () => {
    const xsl = '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">';
    expect(labels(`${xsl}<|`, null)).toContain('xsl:template');
    expect(labels(`${xsl}<xsl:template match="/"><out><|`, null)).toContain('xsl:value-of');
    expect(labels(`${xsl}<xsl:variable name="v"/><xsl:template match="/"><xsl:value-of select="|"/>`, null)).toEqual(expect.arrayContaining(['$v', 'concat()']));
    expect(labels('<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:complexType name="T"/><xs:element name="a" type="|"/>', null)).toEqual(expect.arrayContaining(['T', 'xs:string']));
  });
  it('offers properties and values in JSON', () => {
    const set = new JsonSchemas([{ name: 'm.json', text: fixture('member.schema.json') }], 'm.json');
    const json = (text: string) => suggestJson(text.replace('|', ''), text.indexOf('|'), set.root, false)?.items.map((i) => i.label) ?? [];
    expect(json('{ "|" }')).toContain('visits');
    expect(json('{ "level": | }')).toEqual(['"junior"', '"senior"', '"life member"']);
    expect(json('{ "visits": [ { "|" } ] }')).toEqual(['on', 'with', 'scores']);
  });
});

describe('diagrams and documentation', () => {
  it('lays a schema out without overlaps', () => {
    const s = schema();
    const { root, width, height } = layout(shapeOfElement(s, s.roots()[0]), (_, d) => d < 6);
    const all = flat(root);
    expect(all.length).toBeGreaterThan(20);
    for (const [i, a] of all.entries()) {
      expect(a.x + a.w).toBeLessThanOrEqual(width);
      expect(a.y + a.h).toBeLessThanOrEqual(height);
      for (const b of all.slice(i + 1)) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.shape.id} over ${b.shape.id}`).toBe(false);
    }
    const svg = diagramSvg(shapeOfElement(s, s.roots()[0]));
    readXml(svg);
    expect(svg).toContain('@status');
  });
  it('writes pages whose links all lead somewhere', () => {
    const s = schema();
    const js = new JsonSchemas([{ name: 'm.json', text: fixture('member.schema.json') }], 'm.json');
    for (const html of [documentXsd(s), documentJsonSchema(js)]) {
      const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
      for (const m of html.matchAll(/href="#([^"]+)"/g)) expect(ids.has(m[1]), m[1]).toBe(true);
      expect(html).toContain('<svg');
      expect(html).toContain('Example');
    }
    expect(documentXsd(s)).toContain('Three letters, a dash and four digits.');
    expect(documentJsonSchema(js)).toContain('As on the card');
  });
});

describe('web services', () => {
  const files = [{ name: 'shop.wsdl', text: fixture('shop.wsdl') }];
  const service = readWsdl(files, 'shop.wsdl');
  it('reads operations and writes requests', async () => {
    expect(service.problems).toEqual([]);
    expect(service).toMatchObject({ name: 'Shop', doc: 'The museum shop.' });
    expect(service.operations.map((o) => `${o.port} ${o.name} ${o.version} ${o.style}`)).toEqual(['Shop11 GetPrice 1.1 document', 'Shop11 Add 1.1 rpc', 'Shop12 GetPrice 1.2 document']);
    const [price, add, price12] = service.operations;
    expect(price).toMatchObject({ doc: 'The price of one thing.', action: 'urn:shop:service/GetPrice', address: 'http://localhost:8080/shop' });
    const request = requestFor(service, price);
    const read = readXml(request);
    expect(runXPath(read, 'count(/*/*[local-name()="Header"]/*[local-name()="Session"]) + count(//*[local-name()="GetPrice"]/*)', { version: '1.0' })).toEqual([3]);
    expect(requestFor(service, add)).toMatch(/<m:Add xmlns:m="urn:shop:sum">\s*<a>\d+<\/a>\s*<b>\d+<\/b>\s*<\/m:Add>/);
    expect(requestFor(service, price12)).toContain('http://www.w3.org/2003/05/soap-envelope');
    expect(httpHeaders(price)).toContainEqual(['SOAPAction', '"urn:shop:service/GetPrice"']);
    expect(httpHeaders(price12)[0][1]).toContain('action="urn:shop:service/GetPrice"');
    const secured = withSecurity(request, { user: 'a&b', password: 'p<' });
    expect(runXPath(readXml(secured), 'string(//*[local-name()="Username"])', { version: '1.0' })).toEqual(['a&b']);
    readXml(withSecurity(requestFor(service, add), { user: 'a', password: 'b' }));
    // The body fits the schema inside the WSDL.
    const body = runXPath(read, '//*[local-name()="GetPrice"]', { version: '1.0' })[0] as XElement;
    expect(
      (
        await check({
          file: { name: 'b.xml', text: serializeXml(body) },
          kind: 'xsd',
          schema: service.files[0].name,
          files: service.files
            .slice(0, 2)
            .map((f) => ({ ...f, text: f.text.replace('<xsd:import namespace="urn:shop:money"/>', '<xsd:import namespace="urn:shop:money" schemaLocation="shop.wsdl.types2.xsd"/>') })),
        })
      ).problems,
    ).toEqual([]);
  });
  it('reads replies and faults', () => {
    const ok = readReply(`<s:Envelope xmlns:s="${ENVELOPE['1.1']}"><s:Body><r xmlns="u"><v>1</v></r></s:Body></s:Envelope>`);
    expect(ok.fault).toBeNull();
    expect(ok.body).toContain('<v>1</v>');
    const bad = readReply(
      `<s:Envelope xmlns:s="${ENVELOPE['1.1']}"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>No such thing</faultstring><detail><why>x</why></detail></s:Fault></s:Body></s:Envelope>`,
    );
    expect(bad.fault).toEqual({ code: 's:Client', text: 'No such thing', detail: '<why>x</why>' });
    const bad12 = readReply(
      `<s:Envelope xmlns:s="${ENVELOPE['1.2']}"><s:Body><s:Fault><s:Code><s:Value>s:Sender</s:Value></s:Code><s:Reason><s:Text xml:lang="en">No</s:Text></s:Reason></s:Fault></s:Body></s:Envelope>`,
    );
    expect(bad12.fault).toMatchObject({ code: 's:Sender', text: 'No' });
    expect(curlFor('http://x/', [['A', "it's"]])).toContain("-H 'A: it'\\''s'");
  });
});

const placeOf = (s: { root: Field }, test: (f: Field) => boolean): string => allFields(s.root).find(test)?.path ?? '';

describe('the data mapper', () => {
  const orderShape = () => structureOfXsd(schema(), schema().roots()[0]);
  it('fills JSON from XML, with a list, a condition, an order and a sum', () => {
    const source = orderShape();
    const target = structureOfJson({ invoice: { number: 'x', customer: 'x', items: [{ code: 'x', title: 'x', cost: 1.5 }], total: 2.5, paid: true } });
    let m: Mapping = { ...newMapping(), target: { kind: 'json', file: '' } };
    const at = (key: string) => placeOf(target, (f) => f.key === key);
    m = connect(m, source, target, `${source.root.path}/@id`, at('number'));
    const s = (tail: string) => allFields(source.root).find((f) => f.path.endsWith(tail))?.path ?? '';
    m = connect(m, source, target, s(':buyer/c:name'), at('customer'));
    m = connect(m, source, target, s(':line/@sku'), at('code'));
    expect(m.rules[at('items')]?.each).toBe(s(':line'));
    m = connect(m, source, target, allFields(source.root).find((f) => f.name === 'title')?.path ?? '', at('title'));
    const field = (name: string) => placeOf(source, (f) => f.name === name && f.path.includes('line'));
    m.rules[at('cost')] = { value: `{${field('price')}} * {${field('quantity')}}` };
    m.rules[at('items')] = { ...m.rules[at('items')], where: `{${field('quantity')}} > 1`, sort: `{${field('price')}}`, descending: true };
    m.rules[at('total')] = { value: `sum(for $l in {${s(':line')}} return $l/*[3] * $l/*[2])` };
    m.rules[at('paid')] = { value: `{${placeOf(source, (f) => f.name === 'status')}} = 'paid'` };
    const input = ORDER.replace(
      '</line>',
      '</line><line sku="MAG-0013"><title>Gyro</title><quantity>3</quantity><price>100</price></line><line sku="MAG-0014"><title>One</title><quantity>1</quantity><price>5</price></line>',
    );
    const done = runMapping(m, source, target, input);
    expect(done.problems).toEqual([]);
    expect(JSON.parse(done.text)).toEqual({
      invoice: {
        number: 'o1',
        customer: 'Asha',
        items: [
          { code: 'MAG-0013', title: 'Gyro', cost: 300 },
          { code: 'MAG-0012', title: 'Magnet', cost: 91 },
        ],
        total: 396,
        paid: true,
      },
    });
    expect(done.xslt).toContain('version="3.0"');
  });
  it('matches names, and makes XML that fits its schema from CSV', async () => {
    const csv = 'sku,title,quantity,price,buyer name\nMAG-0001,"Magnet, big",2,45.5,Asha\nMAG-0002,Gyro,1,100,Asha\n';
    const source = structureOfCsv(csv);
    const target = orderShape();
    const start: Mapping = { ...newMapping(), source: { kind: 'csv', file: '' } };
    const { mapping, made } = matchNames(start, source, target);
    expect(made).toBeGreaterThanOrEqual(4);
    const path = (name: string, part = '') => placeOf(target, (f) => f.name === name && f.path.includes(part));
    expect(mapping.rules[path('line')]?.each).toBe('/rows/row');
    mapping.rules[path('id')] = { value: "'o7'" };
    mapping.rules[path('pickup')] = { value: "'2026-12-30'" };
    mapping.rules[path('name', 'buyer')] = { value: '{/rows/row/buyer_name}' };
    mapping.rules[path('total')] = { value: 'sum({/rows/row/price})' };
    const done = runMapping({ ...mapping }, source, target, csv);
    expect(done.problems.map((p) => p.message)).toEqual([]);
    expect((await check({ file: { name: 'o.xml', text: done.text }, kind: 'xsd', schema: 'order.xsd', files: shop })).problems, done.text).toEqual([]);
    expect(done.text).toContain('<');
    expect(done.text).toContain('Magnet, big');
  });
  it('writes CSV, and says what is missing', () => {
    const source = structureOfJson([
      { a: 1, b: { c: 'x' } },
      { a: 2, b: { c: 'y, z' } },
    ]);
    const target = structureOfCsv('one,two\n');
    const row = target.root.children[0].path;
    const m: Mapping = {
      ...newMapping(),
      source: { kind: 'json', file: '' },
      target: { kind: 'csv', file: '' },
      rules: { [row]: { each: '/root/item' }, [`${row}/one`]: { value: '{/root/item/a}' }, [`${row}/two`]: { value: '{/root/item/b/c}' } },
    };
    expect(runMapping(m, source, target, '[{"a":1,"b":{"c":"x"}},{"a":2,"b":{"c":"y, z"}}]').text).toBe('one,two\n1,x\n2,"y, z"\n');
    const lost = toXslt({ ...m, rules: { ...m.rules, [`${row}/one`]: { value: '{/root/nothing}' } } }, source, target);
    expect(lost.problems[0].message).toContain('/root/nothing');
    expect(relative('/a/b', '/a/c/@d')).toBe('../c/@d');
  });
});

describe('code from schemas', () => {
  const xml = modelOfXsd(schema(), schema().roots()[0]);
  const json = modelOfJson(new JsonSchemas([{ name: 'm.json', text: fixture('member.schema.json') }], 'm.json').root);
  it('is written in every language', () => {
    for (const l of LANGUAGES)
      for (const m of [xml, json]) {
        const code = l.write(m, 'shop');
        expect(code, l.id).toContain(m.root);
        expect(l.id === 'typescript' ? code.replace(/[!=]== undefined|\? undefined/g, '') : code, l.id).not.toMatch(/undefined|\[object/);
        expect(l.needs(m.format).length).toBeGreaterThan(5);
      }
  });
  it('reads and writes the same document (TypeScript, run here)', () => {
    const code = LANGUAGES[0].write(xml, '');
    const js = sucrase(code, { transforms: ['typescript', 'imports'] }).code;
    const exports: Record<string, (x: unknown) => unknown> = {};
    const document = { implementation: new DOMImplementation() };
    new Function('exports', 'DOMParser', 'XMLSerializer', 'document', js)(exports, DOMParser, XMLSerializer, document);
    const s = schema();
    for (let seed = 1; seed <= 4; seed++) {
      const text = sampleXml(s, s.roots()[0], { ...SAMPLE_OPTIONS, seed, choice: 'varied', requiredOnly: seed === 3 });
      const again = exports.serializeOrder(exports.parseOrder(text)) as string;
      expect(diffXml(readXml(text), readXml(again))).toEqual([]);
    }
  });
});

describe('running things', () => {
  it('knows what a file is', () => {
    const kinds = {
      'a.xml': '<a/>',
      'b.xml': fixture('order.xsd'),
      'c.wsdl': fixture('shop.wsdl'),
      'd.json': fixture('member.schema.json'),
      'e.json': '{"a":1}',
      'f.xq': '1',
      'g.csv': 'a,b',
      'h.txt': 'hello',
      'i.json': '{"format":"benchtop-map"}',
      'j.xsl': '<!-- c --><t:transform xmlns:t="http://www.w3.org/1999/XSL/Transform"/>',
      'k.sch': '<schema xmlns="http://purl.oclc.org/dsdl/schematron"/>',
    };
    expect(Object.entries(kinds).map(([n, t]) => kindOf(n, t))).toEqual(['xml', 'xsd', 'wsdl', 'json-schema', 'json', 'xquery', 'csv', 'text', 'map', 'xslt', 'schematron']);
  });
  it('runs a stylesheet over the project and counts what it did', () => {
    const files = [
      {
        name: 'main.xsl',
        text: '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:import href="lib/part.xsl"/><xsl:template match="/"><r><xsl:apply-templates select="//i"/></r></xsl:template></xsl:stylesheet>',
      },
      {
        name: 'part.xsl',
        text: '<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="i"><xsl:value-of select="."/><xsl:value-of select="document(\'other.xml\')"/></xsl:template></xsl:stylesheet>',
      },
      { name: 'other.xml', text: '<o>!</o>' },
    ];
    const out = transformFiles({ xml: { name: 'a.xml', text: '<a><i>1</i><i>2</i></a>' }, xslt: 'main.xsl', files });
    expect(out.text).toContain('<r>1!2!</r>');
    expect(out.profile.map((p) => [p.what, p.calls, p.steps, p.file]).sort()).toEqual([
      ['match="/"', 1, 2, 'main.xsl'],
      ['match="i"', 2, 4, 'part.xsl'],
    ]);
    expect(() => transformFiles({ xml: { name: 'a.xml', text: '<a>' }, xslt: 'main.xsl', files })).toThrow(/a\.xml/);
  });
  it('runs XQuery, and XQuery that changes the document', () => {
    const file = { name: 'a.xml', text: ORDER };
    const q = 'declare default element namespace "urn:shop"; for $l in //line order by $l/title return <item sku="{$l/@sku}">{string($l/title)}</item>';
    expect(runXQuery(q, file, []).items).toEqual(['<item xmlns="urn:shop" sku="MAG-0012">Magnet</item>']);
    const lib = { name: 'm.xqm', text: 'module namespace m = "urn:m"; declare %public function m:twice($n as xs:integer) as xs:integer { $n * 2 };' };
    expect(runXQuery('import module namespace m = "urn:m"; m:twice(21)', null, [lib]).items).toEqual(['42']);
    const done = runXQuery('delete node //*[local-name() = "line"], replace value of node /*/*[local-name() = "total"] with "7"', file, []);
    expect(done.changed).toMatch(/<total[^>]*>7</);
    expect(done.changed).not.toContain('MAG-0012');
    expect(() => runXQuery('for $x in', file, [])).toThrow();
  });
});

describe('editing schemas and grids', () => {
  const XSD = `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <xs:element name="a">
    <xs:complexType>
      <xs:sequence>
        <xs:element name="b" type="xs:string"/>
        <xs:element name="c">
          <xs:simpleType>
            <xs:restriction base="xs:string">
              <xs:enumeration value="x"><xs:annotation><xs:documentation>first</xs:documentation></xs:annotation></xs:enumeration>
              <xs:enumeration value="y"/>
            </xs:restriction>
          </xs:simpleType>
        </xs:element>
      </xs:sequence>
      <xs:attribute name="id" type="xs:ID"/>
    </xs:complexType>
  </xs:element>
</xs:schema>
`;
  const change = (text: string, path: string, f: (read: ReturnType<typeof readXml>, el: XElement) => Splice[]) => {
    const read = readXml(text);
    const out = splice(text, f(read, runXPath(read, path, { version: '1.0' })[0] as XElement));
    new Schema([{ name: 's.xsd', text: out }], 's.xsd').roots()[0]?.type();
    return out;
  };
  it('changes an XSD in place', async () => {
    const b = "//*[@name='b']";
    const c = "//*[@name='c']";
    expect(change(XSD, b, (r, e) => setOccurs(r, e, 0, Number.POSITIVE_INFINITY))).toContain('<xs:element name="b" type="xs:string" minOccurs="0" maxOccurs="unbounded"/>');
    const noted = change(XSD, b, (r, e) => setDoc(r, e, 'A <note>'));
    expect(noted).toContain('<xs:documentation>A &lt;note&gt;</xs:documentation>');
    expect(change(noted, b, (r, e) => setDoc(r, e, 'Two'))).toContain('<xs:documentation>Two</xs:documentation>');
    expect(change(noted, b, (r, e) => setDoc(r, e, ''))).not.toContain('annotation>\n        </xs:element');
    expect(change(XSD, "//*[@name='a']", (r, e) => addChild(r, e, 'element', 'd'))).toMatch(/<\/xs:element>\n {8}<xs:element name="d" type="xs:string"\/>\n {6}<\/xs:sequence>/);
    expect(change(XSD, "//*[@name='a']", (r, e) => addAttribute(r, e, 'lang'))).toContain('<xs:attribute name="id" type="xs:ID"/>\n      <xs:attribute name="lang" type="xs:string"/>');
    expect(change(XSD, c, (r, e) => setType(r, e, 'xs:int'))).toMatch(/<xs:element name="c" type="xs:int">\s*<\/xs:element>/);
    const fewer = change(XSD, c, (r, e) => setLimits(r, e, ['x', 'z'], { maxLength: '3' }));
    expect(fewer).toContain('first');
    expect(fewer).toContain('<xs:enumeration value="z"/>\n              <xs:maxLength value="3"/>');
    expect(fewer).not.toContain('value="y"');
    const limited = change(XSD, b, (r, e) => setLimits(r, e, [], { pattern: '[A-Z]+' }));
    expect(limited).toContain('<xs:restriction base="xs:string">');
    expect(change(limited, b, (r, e) => setLimits(r, e, [], {}))).toMatch(/<xs:element name="b" type="xs:string">?\s*(\/>|<\/xs:element>)/);
    expect(change(XSD, '//*[local-name()="sequence"]', (r, e) => setJoint(r, e, 'choice'))).toMatch(/<xs:choice>[\s\S]*<\/xs:choice>/);
    const empty = '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"/>';
    const read = readXml(empty);
    const made = splice(empty, addGlobal(read, 'element', 'first'));
    expect(await checkSchema('m.xsd', [{ name: 'm.xsd', text: made }], 'xsd')).toEqual([]);
    const plain = change(made.replace(/<xs:complexType>[\s\S]*<\/xs:complexType>/, ''), "//*[@name='first']", (r, e) => addChild(r, e, 'element', 'k'));
    expect(await checkSchema('m.xsd', [{ name: 'm.xsd', text: plain }], 'xsd'), plain).toEqual([]);
  });
  it('changes a JSON Schema in place', () => {
    const text = fixture('member.schema.json');
    const renamed = renameProperty(text, [], 'visits', 'calls');
    expect(JSON.parse(renamed)).toMatchObject({ required: ['name', 'calls'], properties: { calls: { type: 'array' } } });
    expect(renamed.split('\n').length).toBe(text.split('\n').length);
    expect(JSON.parse(removeProperty(text, [], 'name')).required).toEqual(['visits']);
    expect(JSON.parse(setRequired(text, ['$defs', 'visit'], 'with', true)).$defs.visit.required).toEqual(['on', 'with']);
    const added = addProperty(text, [], 'level', { type: 'string' });
    expect(added.name).toBe('level2');
    expect(JSON.parse(added.text).properties.level2).toEqual({ type: 'string' });
    expect(Object.keys(JSON.parse(moveJson(text, ['properties', 'since'], -1)).properties).slice(0, 2)).toEqual(['since', 'name']);
    expect(formatJson('{"a":[1,{"b":2}]}')).toBe('{\n  "a": [\n    1,\n    {\n      "b": 2\n    }\n  ]\n}');
  });
  it('shows XML as cells and rows, and changes them', () => {
    const { root, change: edit } = xmlCells(readXml(ORDER), schema());
    const groups = groupsOf(root);
    expect(groups.filter((g) => !isRows(g)).map((g) => (g as { name: string }).name)).toEqual(['id', 'status', 'buyer', 'pickup', 'line', 'total']);
    expect(cellAt(root, '/order/@status')?.options).toEqual(['new', 'paid', 'sent']);
    const next = edit('/order/line[1]', { do: 'duplicate' });
    const again = xmlCells(readXml(next), null);
    const rows = groupsOf(again.root).find(isRows);
    expect([rows?.name, rows?.rows.length, rows?.columns]).toEqual(['line', 2, ['@sku', 'title', 'quantity', 'price']]);
    expect(edit('/order/line[1]/quantity[1]', { do: 'value', text: '7' })).toContain('<quantity>7</quantity>');
    expect(edit('/order/@id', { do: 'rename', name: 'nr' })).toContain('<order xmlns="urn:shop" xmlns:c="urn:common" nr="o1"');
    expect(edit('/order/buyer[1]', { do: 'add', what: 'attribute', name: 'vip' })).toContain('<buyer since="2019" vip="">');
    expect(cellAround(root, ORDER.indexOf('Magnet')).id).toBe('/order/line[1]/title[1]');
  });
  it('shows JSON as cells and rows, and changes them', () => {
    const text = '{\n  "a": [\n    { "n": 1, "on": true },\n    { "n": 2, "x": null }\n  ],\n  "b/c": "t"\n}';
    const { tree } = readJson(text);
    const { root, change: edit } = jsonCells(text, tree, null);
    const rows = groupsOf(cellAt(root, '/a') ?? root)[0];
    expect(isRows(rows) && rows.columns).toEqual(['n', 'on', 'x']);
    expect(JSON.parse(edit('/a/0/n', { do: 'value', text: '5' })).a[0].n).toBe(5);
    expect(JSON.parse(edit('/a/0/n', { do: 'value', text: 'five' })).a[0].n).toBe('five');
    expect(JSON.parse(edit('/b~1c', { do: 'value', text: '7' }))['b/c']).toBe('7');
    expect(JSON.parse(edit('/a/1', { do: 'move', by: -1 })).a[0].n).toBe(2);
    expect(JSON.parse(edit('/a', { do: 'add', what: 'object', name: '' })).a[2]).toEqual({ n: '', x: '' });
    expect(Object.keys(JSON.parse(edit('/b~1c', { do: 'duplicate' })))).toEqual(['a', 'b/c', 'b/c copy']);
    expect(Object.keys(JSON.parse(edit('/b~1c', { do: 'rename', name: 'z' })))).toEqual(['a', 'z']);
  });
});

describe('setting out XML', () => {
  it('puts elements on lines and leaves mixed text alone', () => {
    const text = '<?xml version="1.0"?><!DOCTYPE a [<!ENTITY e "x">]><!-- c --><a  k = "1"\n z=\'2\'><b/><c>t &amp; &e;</c><d>one <i>two</i>  three</d><e><f></f></e><![CDATA[]]></a>';
    const nice = pretty(readXml(text.replace('<![CDATA[]]>', '')));
    expect(nice).toBe(
      '<?xml version="1.0"?>\n<!DOCTYPE a [<!ENTITY e "x">]>\n<!-- c -->\n<a k="1" z=\'2\'>\n  <b/>\n  <c>t &amp; &e;</c>\n  <d>one <i>two</i>  three</d>\n  <e>\n    <f></f>\n  </e>\n</a>\n',
    );
    expect(pretty(readXml(nice))).toBe(nice);
    expect(packed(readXml(nice))).toContain('<a k="1" z=\'2\'><b/><c>t &amp; &e;</c><d>one <i>two</i>  three</d><e><f></f></e></a>');
  });
});

describe('files too large to open', () => {
  const blob = (t: string) => new Blob([t]);
  it('finds what is in XML, and takes records out', async () => {
    const items = Array.from({ length: 50_000 }, (_, i) => `<b id="${i}" t="a>b"><n>ನಾಮ ${i}</n>${i % 10 === 0 ? '<e/>' : ''}<!-- <x> --><![CDATA[<y>]]></b>`).join('\n');
    const text = `\ufeff<?xml version="1.0"?>\n<!DOCTYPE l [<!ENTITY e "<z>">]>\n<l xmlns="urn:l" xmlns:p="urn:p">\n${items}\n</l>\n`;
    expect(text.length).toBeGreaterThan(4_000_00);
    const index = await indexBig(blob(text), 'xml');
    expect(index).toMatchObject({ mistake: null, deepest: 3 });
    expect(index.paths).toEqual([
      { path: '/l', count: 1 },
      { path: '/l/b', count: 50_000 },
      { path: '/l/b/n', count: 50_000 },
      { path: '/l/b/e', count: 5_000 },
    ]);
    const records = await findRecords(index, '/l/b');
    expect(records.count).toBe(50_000);
    const one = await readRecord(index, records, 49_990);
    expect(one).toMatch(/^<b id="49990"[\s\S]*ನಾಮ 49990[\s\S]*<\/b>$/);
    expect(readXml(standalone(index, one)).doc.documentElement?.namespaceURI).toBe('urn:l');
    const parts = [];
    for await (const p of splitRecords(index, records, 20_000)) parts.push(p);
    expect(parts.map((p) => [p.first, p.last])).toEqual([
      [1, 20_000],
      [20_001, 40_000],
      [40_001, 50_000],
    ]);
    expect(readXml(parts[2].text).doc.documentElement?.children.length).toBe(10_000);
  });
  it('says where XML breaks', async () => {
    const wrong = async (t: string) => (await indexBig(blob(t), 'xml')).mistake;
    expect(await wrong('<a><b></a></b>')).toEqual({ message: '<b> is closed by </a>', at: 6 });
    expect((await wrong('<a><b/>'))?.message).toBe('<a> is never closed');
    expect((await wrong('<a/>x'))?.message).toBe('There is text outside the root element');
    expect((await wrong('<a><b'))?.message).toContain('middle of a tag');
  });
  it('finds what is in JSON and JSON Lines', async () => {
    const value = { made: '2026', list: Array.from({ length: 3000 }, (_, i) => ({ id: i, 'a"b': [1, -2.5e3, null], s: 'x\\"{[,' })) };
    const text = JSON.stringify(value);
    expect(await kindOfBig(blob(text), 'a.json')).toBe('json');
    const index = await indexBig(blob(text), 'json');
    expect(index.mistake).toBeNull();
    expect(index.paths.map((p) => `${p.path} ${p.count}`)).toEqual(['/ 1', '/made 1', '/list 1', '/list/* 3000', '/list/*/id 3000', '/list/*/a"b 3000', '/list/*/a"b/* 9000', '/list/*/s 3000']);
    const records = await findRecords(index, '/list/*');
    expect(JSON.parse(await readRecord(index, records, 2999))).toEqual(value.list[2999]);
    const wrong = async (t: string) => (await indexBig(blob(t), 'json')).mistake;
    expect(await wrong('{"a":1,}')).toMatchObject({ at: 7 });
    expect((await wrong('[1 2]'))?.message).toContain('","');
    expect((await wrong('{"a" 1}'))?.message).toContain('":"');
    expect((await wrong('[tru]'))?.message).toContain('tru');
    const lines = '{"a":1}\n\n{"a":2}\n{"a":3}';
    expect(await kindOfBig(blob(lines), 'x.json')).toBe('jsonl');
    const li = await indexBig(blob(lines), 'jsonl');
    const lr = await findRecords(li, '/*');
    expect([lr.count, await readRecord(li, lr, 2)]).toEqual([3, '{"a":3}']);
  });
});
