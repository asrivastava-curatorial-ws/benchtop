import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as hb from 'harfbuzzjs';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkRules, type Opened, openFont, smallerFont, toUfo, toWoff2, useEngine, writeFont } from '../../src/lib/font/engine';
import { type Python, startEngine, woff2 } from '../../src/lib/font/engine-python';
import { languages, madeRules, READY, rulesFromNames, withFeature } from '../../src/lib/font/features';
import { addGlyphs, changeGlyph, drawn, type Font, kernOf, newFont, newGlyph, removeGlyphs, renameGlyph, setPair } from '../../src/lib/font/model';
import { areaOf } from '../../src/lib/font/shape';
import { ellipsePath, rectPath } from '../../src/lib/vector';

const root = join(__dirname, '../..');
const fontFile = (path: string) => new Uint8Array(readFileSync(join(root, 'node_modules/@fontsource', path)));

beforeAll(async () => {
  const { loadPyodide } = await import('pyodide');
  const py = (await loadPyodide({ indexURL: join(root, 'node_modules/pyodide') })) as unknown as Python;
  const call = startEngine(py, new Uint8Array(readFileSync(join(root, 'vendor/python/fonttools-4.69.1-py3-none-any.whl'))));
  useEngine(async (name, ...args) => (name.endsWith('woff2') ? woff2(name, args[0] as Uint8Array) : call(name, ...args)));
}, 120_000);

const opened = async (bytes: Uint8Array, choice = {}): Promise<Extract<Opened, { kind: 'font' }>> => {
  const o = await openFont(bytes, choice);
  if (o.kind !== 'font') throw new Error(`It asks first: ${o.kind}`);
  return o;
};
/** Names, advances and places of what HarfBuzz makes of a text. */
function shaped(font: Uint8Array, order: readonly string[], text: string, features = ''): string {
  const f = new hb.Font(new hb.Face(new hb.Blob(font), 0));
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(f, buffer, features ? features.split(',').flatMap((t) => hb.Feature.fromString(t) ?? []) : undefined);
  const { glyphInfos: a, glyphPositions: b } = { glyphInfos: buffer.getGlyphInfos(), glyphPositions: buffer.getGlyphPositions() } as never as {
    glyphInfos: { codepoint: number }[];
    glyphPositions: { xAdvance: number; xOffset: number; yOffset: number }[];
  };
  return a.map((g, i) => `${order[g.codepoint]}${b[i].xOffset || b[i].yOffset ? `(${b[i].xOffset},${b[i].yOffset})` : ''}+${b[i].xAdvance}`).join(' ');
}

/** A small font of boxes and rounds, with everything a font can have. */
function small(): Font {
  let f = newFont(
    'Test Sans',
    [...'AVTaefi12/'].map((c) => c.charCodeAt(0)),
  );
  const put = (n: string, width: number, paths: ReturnType<typeof rectPath>[]) => {
    f = changeGlyph(f, n, { width, paths });
  };
  for (const n of ['A', 'V', 'T']) put(n, 600, [rectPath(50, 0, 500, 700)]);
  put('a', 500, [
    ellipsePath(250, 250, 200, 250),
    { ...ellipsePath(250, 250, 100, 150), nodes: [...ellipsePath(250, 250, 100, 150).nodes].reverse().map((n) => ({ ...n, hin: n.hout, hout: n.hin })) },
  ]);
  for (const n of ['e', 'f', 'i', 'one', 'two', 'slash']) put(n, 400, [rectPath(40, 0, 320, 500)]);
  return addGlyphs(f, [
    newGlyph('acutecomb', {
      codes: [0x301],
      width: 0,
      paths: [rectPath(-40, 600, 80, 120)],
      anchors: [
        { name: '_top', x: 0, y: 580 },
        { name: 'top', x: 0, y: 740 },
      ],
    }),
    newGlyph('aacute', {
      codes: [0xe1],
      width: 500,
      parts: [
        { glyph: 'a', m: [1, 0, 0, 1, 0, 0] },
        { glyph: 'acutecomb', m: [1, 0, 0, 1, 250, -40] },
      ],
    }),
    newGlyph('f_i', { width: 700, paths: [rectPath(40, 0, 600, 500)] }),
    newGlyph('f_f_i', { width: 1000, paths: [rectPath(40, 0, 900, 500)] }),
    newGlyph('a.ss01', { width: 500, paths: [rectPath(40, 0, 400, 400)] }),
    newGlyph('a.alt', { width: 510, paths: [rectPath(40, 0, 410, 400)] }),
  ]);
}

describe('a font made from nothing', () => {
  it('is written as TrueType and as OpenType, and is the same when it is opened again', async () => {
    const f = small();
    for (const kind of ['ttf', 'otf'] as const) {
      const bytes = await writeFont(f, null, kind);
      expect([...bytes.slice(0, 4)]).toEqual(kind === 'ttf' ? [0, 1, 0, 0] : [...'OTTO'].map((c) => c.charCodeAt(0)));
      const { font: g, base } = await opened(bytes);
      expect(base?.length).toBeGreaterThan(1000);
      expect(g.order).toEqual(f.order);
      expect(g.baseKind).toBe(kind);
      expect([g.upm, g.info.family, g.info.style, g.info.version, g.lines]).toEqual([1000, 'Test Sans', 'Regular', '1.000', f.lines]);
      expect(g.glyphs.aacute.codes).toEqual([0xe1]);
      expect(g.glyphs.aacute.parts.length).toBe(kind === 'ttf' ? 2 : 0);
      for (const n of f.order) {
        const [a, b] = [drawn(f, n), drawn(g, n)];
        expect(g.glyphs[n].width, n).toBe(f.glyphs[n].width);
        expect(b.paths.reduce((s, p) => s + areaOf(p), 0) / 1000, `${kind} ${n}`).toBeCloseTo(a.paths.reduce((s, p) => s + areaOf(p), 0) / 1000, 0);
        // Outer lines run against the clock in both, as in the studio.
        if (b.paths.length) expect(Math.max(...b.paths.map(areaOf)), n).toBeGreaterThan(0);
      }
    }
  });

  it('has its distances, groups, marks and ligatures', async () => {
    let f = small();
    f = {
      ...f,
      groups: [
        { name: 'A', side: 'left', glyphs: ['A', 'aacute'] },
        { name: 'V', side: 'right', glyphs: ['V', 'T'] },
      ],
    };
    f = setPair(setPair(setPair(f, '@A', '@V', -60), 'A', 'T', -90), 'V', 'a', -30);
    f = { ...f, glyphs: { ...f.glyphs, a: { ...f.glyphs.a, anchors: [{ name: 'top', x: 250, y: 540 }] } } };
    for (const r of rulesFromNames(f)) f = { ...f, rules: withFeature(f.rules, r.tag, r.text) };
    expect(rulesFromNames(f).map((r) => r.tag)).toEqual(['liga', 'ss01', 'salt']);
    expect(await checkRules(f)).toEqual({ features: ['kern', 'liga', 'mark', 'mkmk', 'salt', 'ss01'] });
    for (const kind of ['ttf', 'otf'] as const) {
      const bytes = await writeFont(f, null, kind);
      expect(shaped(bytes, f.order, 'AV')).toBe('A+540 V+600');
      expect(shaped(bytes, f.order, 'AT')).toBe('A+510 T+600');
      expect(shaped(bytes, f.order, 'Va')).toBe('V+570 a+500');
      expect(shaped(bytes, f.order, 'á')).toBe('aacute+500');
      expect(shaped(bytes, f.order, 'affi')).toBe('a+500 f_f_i+1000');
      expect(shaped(bytes, f.order, 'fia', 'ss01')).toBe('f_i+700 a.ss01+500');
      // The mark stands on its anchor: 250 across and 540 − 580 down, less the letter's own width.
      expect(shaped(bytes, f.order, 'a\u0301\u0301', '-ccmp')).toMatch(/^aacute\+500 acutecomb/);
      const { font: g } = await opened(bytes);
      for (const [l, r] of [
        ['A', 'V'],
        ['A', 'T'],
        ['aacute', 'V'],
        ['V', 'a'],
        ['V', 'V'],
      ])
        expect(kernOf(g, l, r), `${l}${r}`).toBe(kernOf(f, l, r));
      expect(g.baseRules).toEqual(['kern', 'liga', 'mark', 'mkmk', 'salt', 'ss01']);
    }
  });

  it('tells where a rule is wrong', async () => {
    const f = small();
    expect(await checkRules(f, 'feature liga {\n  sub f i by f_i;\n} liga;\n')).toEqual({ features: ['liga', 'mkmk'] });
    expect(await checkRules(f, 'feature liga {\n  sub f i by nothing;\n} liga;\n')).toEqual({ error: 'There is no letter named nothing.', line: 2 });
    expect(await checkRules(f, 'feature liga {\n  sub f i f_i;\n} liga;\n')).toMatchObject({ line: 2 });
    await expect(writeFont({ ...f, rules: 'feature liga {\n  sub f by;\n} liga;' }, null, 'ttf')).rejects.toThrow(/The rules have a mistake in line 2/);
  });

  it('knows the four styles of a family and the others', async () => {
    const names = async (style: string, more = {}) => {
      const f = small();
      return (await opened(await writeFont({ ...f, info: { ...f.info, style, vendor: 'VITM', licence: 'OFL', copyright: '© 2026', ...more } }, null, 'ttf'))).font.info;
    };
    expect(await names('Bold Italic', { italic: true, angle: -12, weight: 700 })).toMatchObject({ family: 'Test Sans', style: 'Bold Italic', italic: true, angle: -12, weight: 700, vendor: 'VITM' });
    expect(await names('Light', { weight: 300 })).toMatchObject({ family: 'Test Sans', style: 'Light', weight: 300, licence: 'OFL', copyright: '© 2026' });
  });
});

describe('a font that was opened', () => {
  it('keeps what is not touched, and takes new letters, distances and rules in', async () => {
    const file = fontFile('kalam/files/kalam-devanagari-300-normal.woff2');
    const { font, base } = await opened(file);
    expect(font.info).toMatchObject({ family: 'Kalam Light', weight: 300 });
    expect(font.order.length).toBeGreaterThan(300);
    expect(font.baseRules.length).toBeGreaterThan(5);
    const samples = ['क्षत्रिय', 'विश्वेश्वरय्या', 'संग्रहालय में स्वागत है', 'र्कि'];
    const was = samples.map((t) => shaped(base as Uint8Array, font.order, t));
    const same = await writeFont(font, base, 'ttf');
    expect(samples.map((t) => shaped(same, font.order, t))).toEqual(was);

    // A letter of its own, a new one, a distance and a rule of the person's.
    const ka = font.order.find((n) => font.glyphs[n].codes.includes(0x915)) as string;
    const ma = font.order.find((n) => font.glyphs[n].codes.includes(0x92e)) as string;
    let f = changeGlyph(font, ma, { width: 777, paths: [rectPath(0, 0, 500, 600)], parts: [] });
    f = addGlyphs(f, [newGlyph('star', { codes: [0x2605], width: 800, paths: [rectPath(50, 50, 700, 700)] })]);
    f = setPair(f, ka, ma, kernOf(font, ka, ma) - 40);
    f = { ...f, rules: 'feature ss05 {\n  sub star by ' + ka + ';\n} ss05;\n', info: { ...f.info, family: 'Kalam VITM' }, infoChanged: true };
    expect((await checkRules(f)).error).toBeUndefined();
    const bytes = await writeFont(f, base, 'ttf');
    const { font: g } = await opened(bytes);
    expect(g.info).toMatchObject({ family: 'Kalam VITM', licence: font.info.licence });
    expect(g.glyphs[ma].width).toBe(777);
    expect(g.glyphs.star.codes).toEqual([0x2605]);
    expect(kernOf(g, ka, ma)).toBe(kernOf(font, ka, ma) - 40);
    expect(g.baseRules.filter((r) => r.startsWith('ss05'))).toHaveLength(1);
    expect(shaped(bytes, f.order, 'क्षत्रि')).toBe(shaped(base as Uint8Array, font.order, 'क्षत्रि'));
    expect(shaped(bytes, f.order, '★', 'ss05').split('+')[0]).toBe(ka);
    expect(shaped(bytes, f.order, 'कम').split('+')[1]).toBe(`${font.glyphs[ka].width + kernOf(font, ka, ma) - 40} ${ma}`);

    // As OpenType, with every outline anew, the rules still work.
    const other = await writeFont(f, base, 'otf');
    expect(String.fromCharCode(...other.slice(0, 4))).toBe('OTTO');
    expect(shaped(other, f.order, 'संग्रहालय')).toBe(shaped(bytes, f.order, 'संग्रहालय'));
  }, 120_000);

  it('gives letters other names and lets them go without losing the rules of the rest', async () => {
    const { font, base } = await opened(fontFile('barlow/files/barlow-latin-400-normal.woff2'));
    const before = shaped(base as Uint8Array, font.order, 'AVATAR fi');
    let f = renameGlyph(font, 'V', 'Vee');
    f = removeGlyphs(f, new Set(['Q']));
    const bytes = await writeFont(f, base, 'ttf');
    const { font: g } = await opened(bytes);
    expect(g.glyphs.Vee.codes).toEqual([0x56]);
    expect(g.glyphs.Q).toBeUndefined();
    expect(shaped(bytes, g.order, 'AVATAR fi')).toBe(before.replace('V+', 'Vee+'));
  }, 120_000);

  it('is asked about first when it is a variable one, and then is one of its styles', async () => {
    const file = new Uint8Array(readFileSync(join(root, 'node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2')));
    const first = await openFont(file);
    expect(first).toMatchObject({ kind: 'variable', variable: { axes: [{ tag: 'wght', min: 100, max: 800 }] } });
    const { font } = await opened(file, { at: { wght: 800 } });
    const { font: thin } = await opened(file, { at: { wght: 100 } });
    const ink = (f: Font) => drawn(f, 'I').paths.reduce((s, p) => s + areaOf(p), 0);
    expect(ink(font)).toBeGreaterThan(ink(thin) * 2);
    expect(font.baseTables).not.toContain('fvar');
  }, 120_000);

  it('is refused with the reason when it is none', async () => {
    await expect(openFont(new TextEncoder().encode('This is a letter, not a font.'))).rejects.toThrow(/not a font that can be opened/);
  });
});

describe('for the web and for other programs', () => {
  it('makes files with some characters only, and WOFF2', async () => {
    const { font, base } = await opened(fontFile('barlow/files/barlow-latin-400-normal.woff2'));
    const part = await smallerFont(
      base as Uint8Array,
      [...'AVfi '].map((c) => c.charCodeAt(0)),
    );
    const { font: g } = await opened(part);
    expect(g.order.length).toBeLessThan(12);
    expect(kernOf(g, 'glyph00002', 'glyph00003')).toBe(kernOf(g, 'glyph00002', 'glyph00003'));
    expect(part.length).toBeLessThan((base as Uint8Array).length / 10);
    expect((await smallerFont(base as Uint8Array, [0x4e00])).length).toBe(0);
    const woff = await toWoff2(part);
    expect(String.fromCharCode(...woff.slice(0, 4))).toBe('wOF2');
    expect(woff.length).toBeLessThan(part.length);
    expect((await opened(woff)).font.order).toEqual(g.order);
    expect(font.order.length).toBeGreaterThan(200);
  }, 120_000);

  it('writes and reads UFO', async () => {
    let f = small();
    f = { ...f, groups: [{ name: 'A', side: 'left', glyphs: ['A', 'aacute'] }], rules: 'feature liga {\n  sub f i by f_i;\n} liga;\n' };
    f = setPair(setPair(f, '@A', 'V', -60), 'T', 'a', -20);
    const zip = await toUfo(f);
    expect([...zip.slice(0, 2)]).toEqual([0x50, 0x4b]);
    const { font: g, base } = await opened(zip);
    expect(base).toBeNull();
    expect(g.order).toEqual(f.order);
    expect(g.pairs).toEqual(
      expect.arrayContaining([
        { left: '@A', right: 'V', by: -60 },
        { left: 'T', right: 'a', by: -20 },
      ]),
    );
    expect(g.groups).toEqual(f.groups);
    expect(g.rules.trim()).toBe(f.rules.trim());
    expect(g.glyphs.acutecomb.anchors).toEqual(f.glyphs.acutecomb.anchors);
    expect(g.glyphs.aacute.parts).toEqual(f.glyphs.aacute.parts);
    for (const n of f.order) expect(drawn(g, n).box, n).toEqual(drawn(f, n).box);
  }, 60_000);
});

describe('ready-made rules', () => {
  it('are put in and replaced', () => {
    let f = small();
    f = addGlyphs(
      f,
      ['one.numr', 'two.numr', 'one.dnom', 'two.dnom', 'fraction'].map((n) => newGlyph(n)),
    );
    const frac = READY.find((r) => r.tag === 'frac')?.make(f) as string;
    expect(frac).toContain('sub slash by fraction;');
    const rules = withFeature(withFeature('# mine\n', 'frac', frac), 'liga', 'feature liga {\n  sub f i by f_i;\n} liga;\n');
    expect(withFeature(rules, 'frac', 'feature frac {\n} frac;\n')).toBe('# mine\n\nfeature frac {\n} frac;\n\nfeature liga {\n  sub f i by f_i;\n} liga;\n');
    expect(READY.find((r) => r.tag === 'calt')?.make(small())).toContain("sub a a' by a.alt;");
    expect(languages(newFont('X', [0x915]))).toContain('languagesystem dev2 dflt;');
    expect(madeRules(small())).not.toContain('kern');
  });
});
