"""What the Font Studio asks of fontTools: opens a font, writes one, tells the mistakes in its
rules, and makes smaller files for the web.  Everything goes in and out as JSON and bytes."""

import io
import json
import logging
import math
import re

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.basePen import BasePen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.reverseContourPen import ReverseContourPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTCollection, TTFont, newTable

logging.disable(logging.CRITICAL)

NAMES = {
    'copyright': 0,
    'trademark': 7,
    'maker': 8,
    'designer': 9,
    'about': 10,
    'makerUrl': 11,
    'designerUrl': 12,
    'licence': 13,
    'licenceUrl': 14,
}


class Told(Exception):
    """Something to tell the person as it is."""


# ----------------------------------------------------------------------------------- opening --


class PathPen(BasePen):
    """Takes outlines down as the studio keeps them: points with handles, and parts."""

    def __init__(self):
        super().__init__(None)
        self.paths, self.parts, self.nodes, self.quadratic = [], [], None, False

    def _moveTo(self, p):
        self.nodes = [[p[0], p[1], None, None]]

    def _lineTo(self, p):
        self.nodes.append([p[0], p[1], None, None])

    def _curveToOne(self, a, b, c):
        self.nodes[-1][3] = a
        self.nodes.append([c[0], c[1], b, None])

    def _qCurveToOne(self, a, b):
        self.quadratic = True
        super()._qCurveToOne(a, b)

    def _closePath(self):
        self._end(True)

    def _endPath(self):
        self._end(False)

    def _end(self, closed):
        n, self.nodes = self.nodes, None
        if not n:
            return
        if closed and len(n) > 1 and abs(n[0][0] - n[-1][0]) < 1e-6 and abs(n[0][1] - n[-1][1]) < 1e-6:
            n[0][2] = n[-1][2]
            n.pop()
        # Single points are marks for hinting in old fonts, not ink.
        if len(n) < 2:
            return
        self.paths.append({'closed': closed, 'nodes': [self._node(n, i, closed) for i in range(len(n))]})

    @staticmethod
    def _node(n, i, closed):
        x, y, a, b = n[i]
        out = {'x': tidy(x), 'y': tidy(y), 'smooth': False}
        if a:
            out['hin'] = [tidy(a[0]), tidy(a[1])]
        if b:
            out['hout'] = [tidy(b[0]), tidy(b[1])]
        inner = closed or 0 < i < len(n) - 1
        if (a or b) and inner:
            p, q = a or n[i - 1][:2], b or n[(i + 1) % len(n)][:2]
            v, w = (x - p[0], y - p[1]), (q[0] - x, q[1] - y)
            lv, lw = math.hypot(*v), math.hypot(*w)
            if lv > 1e-6 and lw > 1e-6 and v[0] * w[0] + v[1] * w[1] > 0:
                # Whole numbers bend a short handle a little: less than a unit at its end does not count.
                out['smooth'] = abs(v[0] * w[1] - v[1] * w[0]) / (lv * lw) * min(lv, lw) < 0.8
        return out

    def addComponent(self, name, m):
        self.parts.append({'glyph': name, 'm': [tidy(v, 5) for v in m]})


def tidy(v, digits=2):
    v = round(v, digits)
    return int(v) if v == int(v) else v


def loaded(data, number=0):
    try:
        if bytes(data[:4]) == b'ttcf':
            return TTCollection(io.BytesIO(data)).fonts[number]
        return TTFont(io.BytesIO(data), recalcTimestamp=False)
    except Exception as e:
        raise Told('This is not a font that can be opened (TTF, OTF, TTC, WOFF or WOFF2).') from e


def bytes_of(font):
    out = io.BytesIO()
    font.flavor = None
    font.save(out)
    return out.getvalue()


def said(font, number):
    return (font['name'].getDebugName(number) or '').strip() if 'name' in font else ''


def faces(data):
    if bytes(data[:4]) != b'ttcf':
        return []
    return [said(f, 4) or said(f, 6) or f'Font {i + 1}' for i, f in enumerate(TTCollection(io.BytesIO(data)).fonts)]


def value(v):
    return int(getattr(v, 'XAdvance', 0) or 0) if v is not None else 0


def distances(font):
    """The distances between letters that the font has: pairs and classes, table by table."""
    out = []
    if 'GPOS' in font:
        table = font['GPOS'].table
        if table.FeatureList and table.LookupList:
            which = sorted({i for r in table.FeatureList.FeatureRecord if r.FeatureTag == 'kern' for i in r.Feature.LookupListIndex})
            for i in which:
                pairs, classes = {}, []
                for sub in table.LookupList.Lookup[i].SubTable:
                    sub = getattr(sub, 'ExtSubTable', sub)
                    if type(sub).__name__ != 'PairPos':
                        continue
                    if sub.Format == 1:
                        for left, row in zip(sub.Coverage.glyphs, sub.PairSet):
                            for r in row.PairValueRecord:
                                pairs.setdefault(left, {}).setdefault(r.SecondGlyph, value(r.Value1))
                    else:
                        classes.append(
                            {
                                'left': dict(sub.ClassDef1.classDefs),
                                'right': dict(sub.ClassDef2.classDefs),
                                'covers': list(sub.Coverage.glyphs),
                                'by': [[value(b.Value1) for b in a.Class2Record] for a in sub.Class1Record],
                            }
                        )
                if pairs or classes:
                    out.append({'pairs': pairs, 'classes': classes})
    if not out and 'kern' in font:
        pairs = {}
        for table in font['kern'].kernTables:
            for (left, right), by in getattr(table, 'kernTable', {}).items():
                pairs.setdefault(left, {})[right] = by
        if pairs:
            out.append({'pairs': pairs, 'classes': []})
    return {'lookups': out} if out else None


def features(font):
    """What the font can do by itself, with the names it gives to its sets."""
    out = {}
    for tag in ('GSUB', 'GPOS'):
        if tag not in font or not font[tag].table.FeatureList:
            continue
        for r in font[tag].table.FeatureList.FeatureRecord:
            more = getattr(r.Feature, 'FeatureParams', None)
            number = getattr(more, 'UINameID', None) or getattr(more, 'FeatUILabelNameID', None)
            out[r.FeatureTag] = out.get(r.FeatureTag) or (said(font, number) if number else '')
    return [f'{t} {n}'.strip() for t, n in sorted(out.items())]


def axes_of(font):
    if 'fvar' not in font:
        return None
    fvar = font['fvar']
    return {
        'axes': [{'tag': a.axisTag, 'name': said(font, a.axisNameID) or a.axisTag, 'min': a.minValue, 'normal': a.defaultValue, 'max': a.maxValue} for a in fvar.axes],
        'named': [{'name': said(font, i.subfamilyNameID), 'at': dict(i.coordinates)} for i in fvar.instances],
    }


def only(font, codes):
    from fontTools.subset import Options, Subsetter

    o = Options()
    o.layout_features = ['*']
    o.name_IDs, o.name_languages = ['*'], ['*']
    o.notdef_outline = o.glyph_names = o.hinting = o.recalc_bounds = True
    s = Subsetter(options=o)
    s.populate(unicodes=codes)
    s.subset(font)


def open_font(data, choice):
    """The font as JSON, and the font file that the studio keeps (one font, not a collection or a variable one)."""
    choice = json.loads(choice)
    font = loaded(data, choice.get('number', 0))
    try:
        order = font.getGlyphOrder()
        if not ({'glyf', 'CFF ', 'CFF2'} & set(font.keys())):
            raise Told('This font holds pictures of its letters, not outlines, and cannot be changed here.')
        variable = axes_of(font)
        if variable and choice.get('at') is None:
            return json.dumps({'variable': variable}), b''
        if len(order) > choice.get('most', 9000) and not choice.get('codes'):
            return json.dumps({'many': len(order), 'codes': sorted(font.getBestCmap() or {})}), b''
        if choice.get('codes'):
            only(font, choice['codes'])
        place = ''
        if variable:
            from fontTools.varLib import instancer

            limits = {a['tag']: float(choice['at'].get(a['tag'], a['normal'])) for a in variable['axes']}
            font = instancer.instantiateVariableFont(font, limits, inplace=True)
            place = next((n['name'] for n in variable['named'] if all(abs(n['at'].get(t, v) - v) < 1e-6 for t, v in limits.items())), '')
        # Written and read once, so that every table is as a new reader finds it.
        kept = bytes_of(font)
        font = TTFont(io.BytesIO(kept), recalcTimestamp=False)
        return json.dumps(told(font, place)), kept
    except Told:
        raise
    except Exception as e:
        raise Told(f'This font could not be read: {type(e).__name__}: {e}') from e


def told(font, place=''):
    order, shapes = font.getGlyphOrder(), font.getGlyphSet()
    upm = font['head'].unitsPerEm
    codes = {}
    for code, name in sorted((font.getBestCmap() or {}).items()):
        codes.setdefault(name, []).append(code)
    glyphs = {}
    # Outer lines run against the clock in the studio; in TrueType they run with it.
    turned = 'glyf' in font
    for name in order:
        pen = PathPen()
        shapes[name].draw(ReverseContourPen(pen, outputImpliedClosingLine=False) if turned else pen)
        g = {'name': name, 'codes': codes.get(name, []), 'width': tidy(font['hmtx'][name][0]), 'paths': pen.paths, 'parts': pen.parts, 'anchors': [], 'own': False}
        if pen.quadratic:
            g['rough'] = True
        glyphs[name] = g

    def top(letter):
        name = (font.getBestCmap() or {}).get(ord(letter))
        ys = [n['y'] for p in glyphs[name]['paths'] for n in p['nodes']] if name else []
        return max(ys) if ys else 0

    os2, hhea, post = font.get('OS/2'), font['hhea'], font.get('post')
    caps = getattr(os2, 'sCapHeight', 0) or top('H') or upm * 0.7
    small = getattr(os2, 'sxHeight', 0) or top('x') or upm * 0.5
    family, style = said(font, 16) or said(font, 1), place or said(font, 17) or said(font, 2) or 'Regular'
    typo = os2 is not None and (os2.sTypoAscender or os2.sTypoDescender)
    info = {k: said(font, n) for k, n in NAMES.items()}
    info.update(
        family=family or 'Unnamed',
        style=style,
        version=re.sub(r'^version\s*', '', said(font, 5).split(';')[0], flags=re.I).strip() or f"{font['head'].fontRevision:.3f}",
        vendor=(os2.achVendID if os2 is not None else '') or 'NONE',
        weight=os2.usWeightClass if os2 is not None else 400,
        wide=os2.usWidthClass if os2 is not None else 5,
        italic=bool(os2.fsSelection & 1) if os2 is not None else bool(font['head'].macStyle & 2),
        angle=tidy(post.italicAngle) if post is not None else 0,
        mono=bool(post.isFixedPitch) if post is not None else False,
        embedding=os2.fsType if os2 is not None else 0,
    )
    return {
        'upm': upm,
        'info': info,
        'lines': {
            'ascender': os2.sTypoAscender if typo else hhea.ascent,
            'descender': os2.sTypoDescender if typo else hhea.descent,
            'gap': os2.sTypoLineGap if typo else hhea.lineGap,
            'caps': caps,
            'small': small,
        },
        'order': order,
        'glyphs': glyphs,
        'baseKind': 'ttf' if 'glyf' in font else 'otf',
        'baseKerning': distances(font),
        'baseRules': features(font),
        'baseTables': [t for t in font.keys() if t != 'GlyphOrder'],
    }


# ----------------------------------------------------------------------------------- writing --


def placed(path, m):
    """A path moved by a matrix; a mirrored one runs the other way round, so that ink stays ink."""
    a, b, c, d, e, f = m

    def go(p):
        return [a * p[0] + c * p[1] + e, b * p[0] + d * p[1] + f]

    nodes = []
    for n in path['nodes']:
        x, y = go((n['x'], n['y']))
        o = {'x': x, 'y': y}
        if n.get('hin'):
            o['hin'] = go(n['hin'])
        if n.get('hout'):
            o['hout'] = go(n['hout'])
        nodes.append(o)
    if a * d - b * c < 0:
        nodes = [{'x': n['x'], 'y': n['y'], **({'hin': n['hout']} if 'hout' in n else {}), **({'hout': n['hin']} if 'hin' in n else {})} for n in reversed(nodes)]
    return {'closed': path['closed'], 'nodes': nodes}


def flat(glyphs, g, deep=0):
    out = list(g['paths'])
    for p in g['parts']:
        one = glyphs.get(p['glyph'])
        if one and deep < 9:
            out += [placed(q, p['m']) for q in flat(glyphs, one, deep + 1)]
    return out


def trace(pen, paths):
    for path in paths:
        n = path['nodes']
        if not path['closed'] or len(n) < 2 or (len(n) == 2 and not any(k.get('hin') or k.get('hout') for k in n)):
            continue
        pen.moveTo((n[0]['x'], n[0]['y']))
        for i, a in enumerate(n):
            b = n[(i + 1) % len(n)]
            if a.get('hout') or b.get('hin'):
                pen.curveTo(tuple(a.get('hout') or (a['x'], a['y'])), tuple(b.get('hin') or (b['x'], b['y'])), (b['x'], b['y']))
            elif i < len(n) - 1:
                pen.lineTo((b['x'], b['y']))
        pen.closePath()


def true_type(glyphs, g, upm):
    """A letter of a TrueType font: parts stay parts where the format can hold them."""
    simple = TTGlyphPen(glyphs)
    if g['parts'] and not g['paths']:
        fine = all(p['m'][0] * p['m'][3] - p['m'][1] * p['m'][2] > 0 and all(-2 <= v <= 1.99993 for v in p['m'][:4]) and p['glyph'] in glyphs for p in g['parts'])
        if fine:
            for p in g['parts']:
                simple.addComponent(p['glyph'], tuple(p['m'][:4]) + (round(p['m'][4]), round(p['m'][5])))
            return simple.glyph(dropImpliedOnCurves=False)
    # TrueType fills lines that run with the clock; here they run against it.
    pen = Cu2QuPen(simple, max_err=upm / 1200, reverse_direction=True)
    trace(pen, flat(glyphs, g))
    return simple.glyph(dropImpliedOnCurves=True)


def post_script(glyphs, g, private=None, subrs=None):
    pen = T2CharStringPen(g['width'] - (getattr(private, 'nominalWidthX', 0) if private is not None else 0), None)
    trace(pen, flat(glyphs, g))
    return pen.getCharString(private, subrs)


def names_for(info):
    """How a font calls itself: programs know four styles of a family; others go into the longer names."""
    family, style = info['family'].strip() or 'Unnamed', info['style'].strip() or 'Regular'
    four = {'regular': 'Regular', 'bold': 'Bold', 'italic': 'Italic', 'bold italic': 'Bold Italic'}
    out = {}
    if style.lower() in four:
        out[1], out[2] = family, four[style.lower()]
    else:
        italic = bool(re.search(r'italic|oblique', style, re.I))
        rest = re.sub(r'\s*(italic|oblique)\s*', ' ', style, flags=re.I).strip()
        out[1], out[2] = f'{family} {rest}'.strip(), 'Italic' if italic else 'Regular'
        out[16], out[17] = family, style
    out[4] = f'{family} {style}'
    plain = lambda t: re.sub(r'[^A-Za-z0-9.+_]', '', t)
    out[6] = f"{plain(family) or 'Font'}-{plain(style) or 'Regular'}"[:63]
    out[5] = f"Version {info['version']}"
    out[3] = f"{info['version']};{info['vendor'].strip()};{out[6]}"
    for k, n in NAMES.items():
        out[n] = info[k]
    return {k: v for k, v in out.items() if v}


def describe(font, f, all_new):
    """Names, weight, lines and the rest of what a font says about itself."""
    info, lines, upm = f['info'], f['lines'], f['upm']
    name = font['name']
    wanted = names_for(info)
    for n in [1, 2, 3, 4, 5, 6, 16, 17, 21, 22, 25, *NAMES.values()]:
        name.removeNames(nameID=n)
    for n, text in wanted.items():
        name.setName(text, n, 3, 1, 0x409)
        if all(ord(c) < 128 for c in text) and n in (1, 2, 4, 6):
            name.setName(text, n, 1, 0, 0)
    bold, italic = info['style'].lower() in ('bold', 'bold italic'), bool(info['italic'])
    try:
        font['head'].fontRevision = round(float(re.match(r'\d+(\.\d+)?', info['version'])[0]), 3)
    except (TypeError, ValueError):
        font['head'].fontRevision = 1.0
    font['head'].macStyle = (1 if bold else 0) | (2 if italic else 0)
    os2 = font['OS/2']
    os2.usWeightClass, os2.usWidthClass, os2.fsType = int(info['weight']), int(info['wide']), int(info['embedding'])
    os2.achVendID = (info['vendor'] + '    ')[:4]
    kept = os2.fsSelection & ~(1 | 32 | 64)
    os2.fsSelection = kept | (1 if italic else 0) | (32 if bold else 0) | (0 if bold or italic else 64)
    os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = round(lines['ascender']), round(lines['descender']), round(lines['gap'])
    if os2.version >= 2:
        os2.sCapHeight, os2.sxHeight = round(lines['caps']), round(lines['small'])
    hhea = font['hhea']
    hhea.ascent, hhea.descent, hhea.lineGap = os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap
    if all_new:
        os2.version = max(os2.version, 4)
        os2.fsSelection |= 128
    post = font['post']
    post.italicAngle, post.isFixedPitch = float(info['angle']), 1 if info['mono'] else 0
    post.underlinePosition = post.underlinePosition or round(-upm * 0.1)
    post.underlineThickness = post.underlineThickness or round(upm * 0.05)
    lean = math.tan(math.radians(-info['angle']))
    hhea.caretSlopeRise, hhea.caretSlopeRun = (1000, round(1000 * lean)) if lean else (1, 0)
    if 'CFF ' in font:
        cff = font['CFF '].cff
        cff.fontNames = [wanted[6]]
        top = cff.topDictIndex[0]
        # This table knows the letters of Western Europe only.
        quotes = {0x2018: "'", 0x2019: "'", 0x201C: '"', 0x201D: '"', 0x2013: '-', 0x2014: '-'}
        west = lambda t, other='': t.translate(quotes).encode('latin-1', 'ignore').decode('latin-1').strip() or other
        top.FullName, top.FamilyName, top.Weight = west(wanted[4], wanted[6]), west(info['family'], wanted[6]), west(info['style'], 'Regular')
        top.ItalicAngle, top.isFixedPitch = info['angle'], post.isFixedPitch
        for key, text in (('Notice', wanted.get(7)), ('Copyright', wanted.get(0))):
            if text:
                setattr(top, key, west(text))


def reach(font):
    """How far the letters reach, for the lines that clip: nothing may be cut off on Windows."""
    if 'glyf' in font:
        boxes = [(g.yMin, g.yMax) for g in (font['glyf'][n] for n in font.getGlyphOrder()) if hasattr(g, 'yMin')]
    else:
        top = font['CFF '].cff.topDictIndex[0]
        boxes = []
        for n in font.getGlyphOrder():
            b = top.CharStrings[n].calcBounds(top.CharStrings)
            if b:
                boxes.append((math.floor(b[1]), math.ceil(b[3])))
    return (min(b[0] for b in boxes), max(b[1] for b in boxes)) if boxes else (0, 0)


def finish(font, all_new):
    os2 = font['OS/2']
    low, high = reach(font)
    if all_new:
        os2.usWinAscent, os2.usWinDescent = max(0, os2.sTypoAscender, high), max(0, -os2.sTypoDescender, -low)
    else:
        os2.usWinAscent, os2.usWinDescent = max(os2.usWinAscent, high), max(os2.usWinDescent, -low)
    os2.recalcAvgCharWidth(font)
    os2.recalcUnicodeRanges(font)
    if os2.version >= 1:
        os2.recalcCodePageRanges(font)
    os2.updateFirstAndLastCharIndex(font)
    for table in ('DSIG', 'hdmx', 'LTSH', 'VDMX'):
        if table in font:
            del font[table]


def characters(font, codes):
    """The table from characters to letters; what it says about variants of a character stays."""
    from fontTools.ttLib.tables._c_m_a_p import CmapSubtable

    old = [t for t in font['cmap'].tables if t.format == 14] if 'cmap' in font else []
    symbol = any(t.platformID == 3 and t.platEncID == 0 for t in font['cmap'].tables) if 'cmap' in font else False
    tables = []
    near = {c: n for c, n in codes.items() if c <= 0xFFFF}
    for plat, enc in ((0, 3), (3, 0 if symbol else 1)):
        t = CmapSubtable.newSubtable(4)
        t.platformID, t.platEncID, t.language, t.cmap = plat, enc, 0, dict(near)
        tables.append(t)
    if len(near) < len(codes):
        for plat, enc in ((0, 4), (3, 10)):
            t = CmapSubtable.newSubtable(12)
            t.platformID, t.platEncID, t.language, t.cmap = plat, enc, 0, dict(codes)
            tables.append(t)
    known = set(font.getGlyphOrder())
    for t in old:
        t.uvsDict = {k: [(c, n) for c, n in v if n is None or n in known] for k, v in t.uvsDict.items()}
        tables.append(t)
    if 'cmap' not in font:
        font['cmap'] = newTable('cmap')
        font['cmap'].tableVersion = 0
    font['cmap'].tables = sorted(tables, key=lambda t: (t.platformID, t.platEncID))


def fresh(f, kind):
    """A font made from nothing but what the studio has."""
    order, glyphs, upm = f['order'], f['glyphs'], f['upm']
    fb = FontBuilder(upm, isTTF=kind == 'ttf')
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap({})
    font = fb.font
    if kind == 'ttf':
        fb.setupGlyf({n: true_type(glyphs, glyphs[n], upm) for n in order})
        lefts = {n: getattr(font['glyf'][n], 'xMin', 0) for n in order}
        # No hinting: smooth at every size.
        gasp = newTable('gasp')
        gasp.version, gasp.gaspRange = 1, {0xFFFF: 15}
        font['gasp'] = gasp
        from fontTools.ttLib.tables.ttProgram import Program

        prep = newTable('prep')
        prep.program = Program()
        prep.program.fromBytecode(b'\xb8\x01\xff\x85\xb0\x04\x8d')
        font['prep'] = prep
    else:
        over = round(upm * 0.012)
        zones = [-over, 0]
        for y in sorted({round(f['lines']['small']), round(f['lines']['caps'])}):
            if y > zones[-1] + 2:
                zones += [y, y + over]
        fb.setupCFF('Font', {}, {n: post_script(glyphs, glyphs[n]) for n in order}, {'BlueValues': zones})
        top = font['CFF '].cff.topDictIndex[0]
        lefts = {n: math.floor((top.CharStrings[n].calcBounds(top.CharStrings) or (0,))[0]) for n in order}
    fb.setupHorizontalMetrics({n: (round(glyphs[n]['width']), lefts[n]) for n in order})
    fb.setupHorizontalHeader(ascent=round(f['lines']['ascender']), descent=round(f['lines']['descender']))
    fb.setupNameTable({})
    fb.setupOS2()
    fb.setupPost(keepGlyphNames=True)
    return font


def renewed(f, base, kind):
    """The opened font with the letters that were drawn or spaced anew; the rest of it stays."""
    font = TTFont(io.BytesIO(base), recalcTimestamp=False)
    order, glyphs, upm = f['order'], f['glyphs'], f['upm']
    before = font.getGlyphOrder()
    was = {g['was']: n for n, g in glyphs.items() if g.get('was') and g['was'] in before and g['was'] not in glyphs}
    if was:
        called = [was.get(n, n) for n in before]
        if 'CFF ' in font:
            top = font['CFF '].cff.topDictIndex[0]
            strings = top.CharStrings
            strings.charStrings = {was.get(n, n): v for n, v in strings.charStrings.items()}
            top.charset = called
        font.setGlyphOrder(called)
        before = called
    gone = [n for n in before if n not in glyphs]
    if gone:
        from fontTools.subset import Options, Subsetter

        o = Options()
        o.layout_features, o.name_IDs, o.name_languages = ['*'], ['*'], ['*']
        o.notdef_outline = o.glyph_names = o.hinting = True
        o.layout_closure = o.prune_unicode_ranges = False
        s = Subsetter(options=o)
        s.populate(glyphs=[n for n in before if n in glyphs])
        s.subset(font)
        font = TTFont(io.BytesIO(bytes_of(font)), recalcTimestamp=False)
        before = font.getGlyphOrder()
    old = 'ttf' if 'glyf' in font else 'otf'
    new = [n for n in order if n not in before]
    own = [n for n in order if glyphs[n]['own'] or n in new]
    # The order of the file stays; what is new comes behind.
    after = before + new
    # Read as the file has it, before anything that counts the letters changes.
    hmtx = font['hmtx']
    if kind != old:
        for table in ('glyf', 'loca', 'fpgm', 'prep', 'cvt ', 'gasp', 'CFF ', 'VORG', 'hdmx', 'LTSH', 'VDMX', 'DSIG'):
            if table in font:
                del font[table]
        made = fresh({**f, 'order': after}, kind)
        for table in ('glyf', 'loca', 'gasp', 'prep', 'CFF ', 'maxp'):
            if table in made:
                font[table] = made[table]
        font.setGlyphOrder(after)
        hmtx.metrics = {n: made['hmtx'][n] for n in after}
        font['head'].glyphDataFormat = 0
        font.sfntVersion = '\x00\x01\x00\x00' if kind == 'ttf' else 'OTTO'
    elif kind == 'ttf':
        glyf = font['glyf']
        for n in own:
            g = true_type(glyphs, glyphs[n], upm)
            glyf[n] = g
        font.setGlyphOrder(after)
        glyf.setGlyphOrder(after)
        for n in own:
            glyf[n].recalcBounds(glyf)
            hmtx[n] = (round(glyphs[n]['width']), getattr(glyf[n], 'xMin', 0))
    else:
        cff = font['CFF '].cff
        top = cff.topDictIndex[0]
        strings = top.CharStrings
        picks = getattr(top, 'FDSelect', None)
        for n in own:
            private = top.FDArray[picks[strings.charStrings[n]] if n in strings.charStrings else 0].Private if picks is not None else top.Private
            s = post_script(glyphs, glyphs[n], private, cff.GlobalSubrs)
            if n in strings.charStrings:
                strings[n] = s
            else:
                strings.charStringsIndex.append(s)
                strings.charStrings[n] = len(strings.charStringsIndex) - 1
                if picks is not None:
                    picks.append(0)
                if n not in top.charset:
                    top.charset.append(n)
        font.setGlyphOrder(after)
        for n in own:
            b = strings[n].calcBounds(strings)
            hmtx[n] = (round(glyphs[n]['width']), math.floor(b[0]) if b else 0)
    if 'vmtx' in font:
        for n in new:
            font['vmtx'].metrics.setdefault(n, (upm, 0))
    return font


# ------------------------------------------------------------------------------------- rules --


def walk(thing, seen, found):
    if id(thing) in seen or thing is None or isinstance(thing, (str, int, float, bytes)):
        return
    seen.add(id(thing))
    if isinstance(thing, (list, tuple)):
        for x in thing:
            walk(x, seen, found)
        return
    if isinstance(thing, dict):
        for x in thing.values():
            walk(x, seen, found)
        return
    if type(thing).__name__ in ('SubstLookupRecord', 'PosLookupRecord'):
        found.append(thing)
        return
    for x in list(getattr(thing, '__dict__', {}).values()):
        walk(x, seen, found)


def joined(font, more):
    """Rules made anew go behind those the font has, for every script and language."""
    import copy

    sets = 0
    if 'GDEF' in more:
        new = more['GDEF'].table
        if 'GDEF' not in font:
            font['GDEF'] = more['GDEF']
        else:
            old = font['GDEF'].table
            classes = getattr(new, 'GlyphClassDef', None)
            if classes:
                if getattr(old, 'GlyphClassDef', None):
                    for g, c in classes.classDefs.items():
                        old.GlyphClassDef.classDefs.setdefault(g, c)
                else:
                    old.GlyphClassDef = classes
            marks = getattr(new, 'MarkGlyphSetsDef', None)
            if marks:
                have = getattr(old, 'MarkGlyphSetsDef', None)
                if have:
                    sets = len(have.Coverage)
                    have.Coverage += marks.Coverage
                    have.MarkSetCount = len(have.Coverage)
                else:
                    old.MarkGlyphSetsDef = marks
                    old.Version = max(old.Version, 0x00010002)
    for tag in ('GSUB', 'GPOS'):
        if tag not in more:
            continue
        if tag not in font or not font[tag].table.ScriptList or not font[tag].table.LookupList or not font[tag].table.FeatureList:
            font[tag] = more[tag]
            continue
        old, new = font[tag].table, more[tag].table
        shift = len(old.LookupList.Lookup)
        found = []
        walk(new.LookupList, set(), found)
        for r in found:
            r.LookupListIndex += shift
        for l in new.LookupList.Lookup:
            if l.LookupFlag & 0x10:
                l.MarkFilteringSet += sets
        old.LookupList.Lookup += new.LookupList.Lookup
        old.LookupList.LookupCount = len(old.LookupList.Lookup)
        records = list(old.FeatureList.FeatureRecord)

        def of(language):
            return [new.FeatureList.FeatureRecord[i] for i in language.FeatureIndex] if language else []

        theirs = {s.ScriptTag: s.Script for s in new.ScriptList.ScriptRecord}
        plain = theirs.get('DFLT') or next(iter(theirs.values()))
        made = {}

        def grown(language, extra):
            """The list of a language with the new features in it: one of the same name grows, others are added."""
            at = {records[i].FeatureTag: k for k, i in enumerate(language.FeatureIndex)}
            for r in extra:
                lookups = [i + shift for i in r.Feature.LookupListIndex]
                k = at.get(r.FeatureTag)
                key = (language.FeatureIndex[k] if k is not None else -1, r.FeatureTag, tuple(lookups))
                if key not in made:
                    one = copy.copy(r)
                    one.Feature = copy.copy(records[key[0]].Feature if k is not None else r.Feature)
                    one.Feature.LookupListIndex = sorted({*(records[key[0]].Feature.LookupListIndex if k is not None else []), *lookups})
                    one.Feature.LookupCount = len(one.Feature.LookupListIndex)
                    records.append(one)
                    made[key] = len(records) - 1
                if k is not None:
                    language.FeatureIndex[k] = made[key]
                else:
                    language.FeatureIndex.append(made[key])
                    at[r.FeatureTag] = len(language.FeatureIndex) - 1
            language.FeatureCount = len(language.FeatureIndex)

        have = {s.ScriptTag: s.Script for s in old.ScriptList.ScriptRecord}
        for script, s in have.items():
            other = theirs.get(script, plain)
            languages = {l.LangSysTag: l.LangSys for l in s.LangSysRecord}
            if s.DefaultLangSys:
                grown(s.DefaultLangSys, of(other.DefaultLangSys))
            for name, l in languages.items():
                same = next((x.LangSys for x in other.LangSysRecord if x.LangSysTag == name), None)
                grown(l, of(same or other.DefaultLangSys))
        for r in new.ScriptList.ScriptRecord:
            if r.ScriptTag in have:
                continue
            # A script the font did not know: with what it does for all others, and the new rules.
            one = copy.copy(r)
            one.Script = copy.deepcopy(have['DFLT']) if 'DFLT' in have else None
            if one.Script is None:
                from fontTools.ttLib.tables import otTables

                one.Script = otTables.Script()
                one.Script.LangSysRecord, one.Script.LangSysCount = [], 0
                one.Script.DefaultLangSys = otTables.LangSys()
                one.Script.DefaultLangSys.ReqFeatureIndex, one.Script.DefaultLangSys.FeatureIndex, one.Script.DefaultLangSys.FeatureCount = 0xFFFF, [], 0
                one.Script.DefaultLangSys.LookupOrder = None
                grown(one.Script.DefaultLangSys, of(r.Script.DefaultLangSys))
            old.ScriptList.ScriptRecord.append(one)
        old.ScriptList.ScriptRecord.sort(key=lambda r: r.ScriptTag)
        old.ScriptList.ScriptCount = len(old.ScriptList.ScriptRecord)
        # Features stand in the order of their names; those nobody asks for any more go.
        used = sorted({i for s in old.ScriptList.ScriptRecord for l in [s.Script.DefaultLangSys, *(x.LangSys for x in s.Script.LangSysRecord)] if l for i in [*l.FeatureIndex, *([l.ReqFeatureIndex] if l.ReqFeatureIndex != 0xFFFF else [])]})
        used.sort(key=lambda i: (records[i].FeatureTag, i))
        place = {i: k for k, i in enumerate(used)}
        done = set()
        for s in old.ScriptList.ScriptRecord:
            for l in [s.Script.DefaultLangSys, *(x.LangSys for x in s.Script.LangSysRecord)]:
                if not l or id(l) in done:
                    continue
                done.add(id(l))
                l.FeatureIndex = sorted(place[i] for i in l.FeatureIndex)
                if l.ReqFeatureIndex != 0xFFFF:
                    l.ReqFeatureIndex = place[l.ReqFeatureIndex]
        old.FeatureList.FeatureRecord = [records[i] for i in used]
        old.FeatureList.FeatureCount = len(used)


def compiled(order, text, codes=None, name=None):
    """Rules made into tables, in a font of names only."""
    from fontTools.feaLib.builder import addOpenTypeFeaturesFromString

    font = TTFont()
    font.setGlyphOrder(order)
    if name is not None:
        font['name'] = name
    addOpenTypeFeaturesFromString(font, text)
    return font


def mistake(e, lines):
    """Where a rule is wrong, by its line; and what is wrong with it."""
    at = getattr(e, 'location', None)
    line = getattr(at, 'line', 0) or 0
    text = re.sub(r'^<features>:\d+:\d+:\s*', '', str(e))
    lost = re.findall(r'(\S+) \(first found at \S+?:(\d+):', text)
    if lost:
        line = int(lost[0][1])
        names = ', '.join(n for n, _ in lost[:6])
        text = f"There is no letter named {names}." if len(lost) == 1 else f'There are no letters named {names}.'
    return {'error': text, 'line': line if line <= lines else 0}


def check_rules(order, rules, made):
    """'' or what is wrong, as JSON."""
    lines = rules.count('\n') + 1
    try:
        font = compiled(json.loads(order), rules + '\n' + made)
    except Exception as e:
        return json.dumps(mistake(e, lines))
    out = {'features': []}
    for tag in ('GSUB', 'GPOS'):
        if tag in font and font[tag].table.FeatureList:
            out['features'] += [r.FeatureTag for r in font[tag].table.FeatureList.FeatureRecord]
    out['features'] = sorted(set(out['features']))
    return json.dumps(out)


def write(text, base, choice):
    """The font as a file: 'ttf' or 'otf'."""
    f, choice = json.loads(text), json.loads(choice)
    kind = choice['kind']
    all_new = not base
    try:
        font = fresh(f, kind) if all_new else renewed(f, bytes(base), kind)
        codes = {}
        for n in f['order']:
            for c in f['glyphs'][n]['codes']:
                codes.setdefault(c, n)
        characters(font, codes)
        if all_new or f['infoChanged']:
            describe(font, f, all_new)
        rules, made = f['rules'].strip('\n'), choice.get('made', '')
        if rules.strip() or made.strip():
            try:
                more = compiled(font.getGlyphOrder(), rules + '\n' + made, name=font['name'])
            except Exception as e:
                bad = mistake(e, rules.count('\n') + 1)
                raise Told(f"The rules have a mistake{' in line ' + str(bad['line']) if bad['line'] else ''}: {bad['error']}") from e
            joined(font, more)
        finish(font, all_new)
        if kind == 'ttf' or 'glyf' in font:
            font['post'].formatType = 2.0
            font['post'].extraNames, font['post'].mapping = [], {}
        return bytes_of(font)
    except Told:
        raise
    except Exception as e:
        raise Told(f'The font could not be written: {type(e).__name__}: {e}') from e


def smaller(data, choice):
    """A font with only some of its characters, for a page on the web."""
    from fontTools.subset import Options, Subsetter

    choice = json.loads(choice)
    font = TTFont(io.BytesIO(bytes(data)), recalcTimestamp=False)
    o = Options()
    o.layout_features = ['*'] if choice.get('features', True) else o.layout_features
    o.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14, 16, 17]
    o.name_languages = [0x409]
    o.notdef_outline, o.glyph_names, o.hinting = True, False, bool(choice.get('hints', False))
    o.ignore_missing_unicodes = True
    s = Subsetter(options=o)
    have = set(font.getBestCmap() or {})
    codes = [c for c in choice['codes'] if c in have] if choice.get('codes') is not None else sorted(have)
    if not codes:
        return b''
    s.populate(unicodes=codes)
    s.subset(font)
    return bytes_of(font)


# --------------------------------------------------------------------------------------- UFO --


class _Shape:
    """What ufoLib reads and writes as a letter."""


def _folder():
    from fontTools.misc import filesystem

    return filesystem


def to_ufo(text, made):
    """The font as a UFO in a zip, which FontForge, Glyphs, RoboFont and FontLab open."""
    import tempfile
    import zipfile
    from pathlib import Path

    from fontTools.pens.pointPen import SegmentToPointPen
    from fontTools.ufoLib import UFOWriter

    f = json.loads(text)
    info, lines, glyphs = f['info'], f['lines'], f['glyphs']
    name = names_for(info)[6]
    with tempfile.TemporaryDirectory() as folder:
        place = Path(folder) / f'{name}.ufo'
        writer = UFOWriter(place, formatVersion=3)
        i = _Shape()
        whole = lambda v: int(round(v))
        major, _, minor = info['version'].partition('.')
        for key, v in {
            'unitsPerEm': f['upm'],
            'familyName': info['family'],
            'styleName': info['style'],
            'ascender': whole(lines['ascender']),
            'descender': whole(lines['descender']),
            'capHeight': whole(lines['caps']),
            'xHeight': whole(lines['small']),
            'italicAngle': float(info['angle']),
            'versionMajor': int(re.sub(r'\D', '', major) or 1),
            'versionMinor': int((re.sub(r'\D', '', minor) or '0')[:3]),
            'copyright': info['copyright'],
            'trademark': info['trademark'],
            'openTypeNameManufacturer': info['maker'],
            'openTypeNameDesigner': info['designer'],
            'openTypeNameDescription': info['about'],
            'openTypeNameManufacturerURL': info['makerUrl'],
            'openTypeNameDesignerURL': info['designerUrl'],
            'openTypeNameLicense': info['licence'],
            'openTypeNameLicenseURL': info['licenceUrl'],
            'openTypeOS2VendorID': (info['vendor'] + '    ')[:4],
            'openTypeOS2WeightClass': int(info['weight']),
            'openTypeOS2WidthClass': int(info['wide']),
            'openTypeOS2TypoAscender': whole(lines['ascender']),
            'openTypeOS2TypoDescender': whole(lines['descender']),
            'openTypeOS2TypoLineGap': whole(lines['gap']),
            'openTypeOS2Type': [b for b in range(16) if int(info['embedding']) & (1 << b)],
            'postscriptIsFixedPitch': bool(info['mono']),
        }.items():
            if v != '':
                setattr(i, key, v)
        writer.writeInfo(i)
        groups, sides = {}, {'left': 'public.kern1.', 'right': 'public.kern2.'}
        for g in f['groups']:
            groups[sides[g['side']] + g['name']] = list(g['glyphs'])
        if groups:
            writer.writeGroups(groups)

        def at(n, side):
            return sides[side] + n[1:] if n.startswith('@') else n

        if f['pairs']:
            writer.writeKerning({(at(p['left'], 'left'), at(p['right'], 'right')): whole(p['by']) for p in f['pairs']})
        if f['rules'].strip():
            writer.writeFeatures(f['rules'])
        writer.writeLib({'public.glyphOrder': f['order']})
        letters = writer.getGlyphSet()
        for n in f['order']:
            g = glyphs[n]
            shape = _Shape()
            shape.width, shape.unicodes = whole(g['width']), list(g['codes'])
            shape.anchors = [{'x': whole(a['x']), 'y': whole(a['y']), 'name': a['name']} for a in g['anchors']]

            def draw(points, g=g):
                pen = SegmentToPointPen(points)
                trace(pen, g['paths'])
                for p in g['parts']:
                    points.addComponent(p['glyph'], tuple(p['m']))

            letters.writeGlyph(n, shape, draw)
        letters.writeContents()
        writer.writeLayerContents(['public.default'])
        writer.close()
        out = io.BytesIO()
        with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
            for p in sorted(place.rglob('*')):
                if p.is_file():
                    z.write(p, str(p.relative_to(folder)))
        return out.getvalue()


def from_ufo(data):
    """A UFO in a zip as the studio keeps a font."""
    import tempfile
    import zipfile
    from pathlib import Path

    from fontTools.pens.pointPen import PointToSegmentPen
    from fontTools.ufoLib import UFOReader

    with tempfile.TemporaryDirectory() as folder:
        with zipfile.ZipFile(io.BytesIO(bytes(data))) as z:
            for n in z.namelist():
                parts = Path(n).parts
                if n.endswith('/') or '..' in parts or n.startswith('/') or '__MACOSX' in parts:
                    continue
                to = Path(folder, *parts)
                to.parent.mkdir(parents=True, exist_ok=True)
                to.write_bytes(z.read(n))
        found = next(iter(sorted(Path(folder).rglob('metainfo.plist'))), None)
        if not found:
            raise Told('There is no UFO in this archive.')
        try:
            reader = UFOReader(found.parent, validate=False)
            i = _Shape()
            reader.readInfo(i)
            get = lambda k, other='': getattr(i, k, None) if getattr(i, k, None) not in (None, '') else other
            upm = int(get('unitsPerEm', 1000))
            letters = reader.getGlyphSet(validateRead=False)
            lib = reader.readLib() or {}
            order = [n for n in lib.get('public.glyphOrder', []) if n in letters]
            order += [n for n in sorted(letters.keys()) if n not in set(order)]
            glyphs = {}
            for n in order:
                shape, pen = _Shape(), PathPen()
                letters.readGlyph(n, shape, PointToSegmentPen(pen, outputImpliedClosingLine=False))
                glyphs[n] = {
                    'name': n,
                    'codes': list(getattr(shape, 'unicodes', [])),
                    'width': tidy(getattr(shape, 'width', 0) or 0),
                    'paths': pen.paths,
                    'parts': pen.parts,
                    'anchors': [{'name': a.get('name') or '', 'x': tidy(a['x']), 'y': tidy(a['y'])} for a in getattr(shape, 'anchors', []) or []],
                    'own': True,
                }
                if pen.quadratic:
                    glyphs[n]['rough'] = True
            groups, pairs = [], []
            for n, members in (reader.readGroups() or {}).items():
                for side, mark in (('left', 'public.kern1.'), ('right', 'public.kern2.')):
                    if n.startswith(mark):
                        groups.append({'name': re.sub(r'[^A-Za-z0-9._]', '_', n[len(mark):]), 'side': side, 'glyphs': [m for m in members if m in glyphs]})

            def at(n):
                m = re.match(r'public\.kern[12]\.(.*)', n)
                return '@' + re.sub(r'[^A-Za-z0-9._]', '_', m[1]) if m else n

            for (left, right), by in (reader.readKerning() or {}).items():
                pairs.append({'left': at(left), 'right': at(right), 'by': tidy(by)})
            rules = reader.readFeatures() or ''
        except Told:
            raise
        except Exception as e:
            raise Told(f'This UFO could not be read: {type(e).__name__}: {e}') from e
        minor = int(get('versionMinor', 0) or 0)
        return json.dumps(
            {
                'upm': upm,
                'info': {
                    'family': get('familyName', 'Unnamed'),
                    'style': get('styleName', 'Regular'),
                    'version': f"{int(get('versionMajor', 1) or 1)}.{minor:03d}",
                    'copyright': get('copyright'),
                    'trademark': get('trademark'),
                    'maker': get('openTypeNameManufacturer'),
                    'designer': get('openTypeNameDesigner'),
                    'about': get('openTypeNameDescription'),
                    'makerUrl': get('openTypeNameManufacturerURL'),
                    'designerUrl': get('openTypeNameDesignerURL'),
                    'licence': get('openTypeNameLicense'),
                    'licenceUrl': get('openTypeNameLicenseURL'),
                    'vendor': get('openTypeOS2VendorID', 'NONE'),
                    'weight': int(get('openTypeOS2WeightClass', 400)),
                    'wide': int(get('openTypeOS2WidthClass', 5)),
                    'italic': 'italic' in str(get('styleName')).lower(),
                    'angle': tidy(get('italicAngle', 0) or 0),
                    'mono': bool(get('postscriptIsFixedPitch', False)),
                    'embedding': sum(1 << b for b in get('openTypeOS2Type', []) or []),
                },
                'lines': {
                    'ascender': get('openTypeOS2TypoAscender', get('ascender', round(upm * 0.8))),
                    'descender': get('openTypeOS2TypoDescender', get('descender', round(-upm * 0.2))),
                    'gap': get('openTypeOS2TypoLineGap', 0) or 0,
                    'caps': get('capHeight', round(upm * 0.7)),
                    'small': get('xHeight', round(upm * 0.5)),
                },
                'order': order,
                'glyphs': glyphs,
                'groups': [g for g in groups if g['glyphs']],
                'pairs': pairs,
                'rules': rules,
            }
        )
