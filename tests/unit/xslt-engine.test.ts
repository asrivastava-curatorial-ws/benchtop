/**
 * The XSLT engine against 92 stylesheets whose results come from two other processors: xsltproc
 * (libxslt) for 1.0 and Saxon-HE for 2.0 and 3.0. The rest are places where this one goes its own way.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readXml } from '../../src/lib/xj/dom';
import { Run, Steps, Stylesheet, transform, XsltError } from '../../src/lib/xj/xslt/engine';

const { input, cases } = JSON.parse(readFileSync(new URL('../fixtures/xslt/cases.json', import.meta.url), 'utf8')) as {
  input: string;
  cases: { name: string; by: string; xsl: string; out: string }[];
};
const sheet = (body: string, version = '1.0', top = '') =>
  `<xsl:stylesheet version="${version}" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:f="urn:f" exclude-result-prefixes="xs f"><xsl:output omit-xml-declaration="yes"/>${top}<xsl:template match="/">${body}</xsl:template></xsl:stylesheet>`;

describe('agrees with other processors', () => {
  it.each(cases.map((c) => [c.name, c.by, c] as const))('%s (%s)', (_, __, c) => {
    expect(transform(input, c.xsl).text.trim()).toBe(c.out);
  });
});

describe('on its own', () => {
  it('goes thousands of templates and functions deep', () => {
    const add =
      '<xsl:template name="c"><xsl:param name="n"/><xsl:param name="a" select="0"/><xsl:choose><xsl:when test="$n = 0"><xsl:value-of select="$a"/></xsl:when><xsl:otherwise><xsl:call-template name="c"><xsl:with-param name="n" select="$n - 1"/><xsl:with-param name="a" select="$a + $n"/></xsl:call-template></xsl:otherwise></xsl:choose></xsl:template>';
    expect(transform('<x/>', sheet('<r><xsl:call-template name="c"><xsl:with-param name="n" select="5000"/></xsl:call-template></r>', '1.0', add)).text).toBe('<r>12502500</r>');
    const loop =
      '<xsl:function name="f:down" as="xs:integer"><xsl:param name="n" as="xs:integer"/><xsl:choose><xsl:when test="$n = 0"><xsl:sequence select="0"/></xsl:when><xsl:otherwise><xsl:sequence select="f:down($n - 1)"/></xsl:otherwise></xsl:choose></xsl:function>';
    expect(transform('<x/>', sheet('<r><xsl:value-of select="f:down(50000)"/></r>', '3.0', loop)).text).toBe('<r>0</r>');
  });
  it('stops what would never end', () => {
    const endless = '<xsl:template name="c"><xsl:call-template name="c"/></xsl:template>';
    expect(() => transform('<x/>', sheet('<xsl:call-template name="c"/>', '1.0', endless))).toThrow(/without end/);
    const loop = '<xsl:function name="f:a"><xsl:param name="n"/><xsl:sequence select="f:a($n)"/></xsl:function>';
    expect(() => transform('<x/>', sheet('<xsl:value-of select="f:a(1)"/>', '3.0', loop), { limit: 200 })).toThrow(/without end/);
  });
  it('has functions as values, and sorts by them', () => {
    expect(
      transform('<x/>', sheet('<r><xsl:value-of select="fold-left(1 to 4, 0, function($a, $b) { $a + $b }), sort((3, 1, 2), (), function($n) { -$n }), (1 to 3) ! (. * 10)"/></r>', '3.0')).text,
    ).toBe('<r>10 3 2 1 10 20 30</r>');
  });
  it('reads other files, writes several, and passes values in', () => {
    const files: Record<string, string> = {
      'part.xsl': sheet('').replace('match="/"', 'match="b"').replace('></xsl:template>', '><xsl:value-of select="$who"/>:<xsl:apply-templates/>;</xsl:template>'),
      'more.xml': '<m>from more</m>',
    };
    const main = sheet(
      '<r><xsl:apply-templates select="//b"/><xsl:value-of select="document(\'more.xml\')/m"/><xsl:result-document href="side.txt" method="text">side <xsl:value-of select="count(//b)"/></xsl:result-document><xsl:message>hello</xsl:message></r>',
      '2.0',
      '<xsl:include href="part.xsl"/><xsl:param name="who" select="\'nobody\'"/>',
    );
    const out = transform('<a><b>1</b><b>2</b></a>', main, {
      params: { who: 'Asha' },
      loadSheet: (href) => ({ text: files[href], file: href }),
      load: (href) => ({ doc: readXml(files[href]).doc }),
    });
    expect(out.text).toBe('<r>Asha:1;Asha:2;from more</r>');
    expect(out.others).toEqual([{ href: 'side.txt', text: 'side 2', method: 'text' }]);
    expect(out.messages.map((m) => m.text)).toContain('hello');
  });
  it('says where a mistake is', () => {
    const wrong = (xsl: string): XsltError => {
      try {
        transform('<x/>', xsl);
      } catch (error) {
        return error as XsltError;
      }
      throw new Error('It should have failed.');
    };
    const at = (xsl: string) => {
      const e = wrong(xsl);
      expect(e).toBeInstanceOf(XsltError);
      return [e.message, xsl.slice(e.offset ?? 0, (e.offset ?? 0) + 14)];
    };
    expect(at(sheet('<xsl:value-of select="$none"/>'))).toEqual(['There is no variable $none. (in select="$none")', 'select="$none"']);
    expect(at(sheet('<xsl:valueof select="a"/>'))[1]).toBe('<xsl:valueof s');
    expect(at(sheet('<xsl:value-of select="nope(1)"/>'))[0]).toContain('There is no function nope()');
    expect(at(sheet('<xsl:call-template name="gone"/>'))[0]).toContain('gone');
  });
  it('stops at every instruction, for the debugger', () => {
    const xsl = sheet('<r><xsl:for-each select="//a"><xsl:variable name="v" select="."/><xsl:value-of select="$v"/></xsl:for-each></r>');
    const run = new Run(new Stylesheet(xsl), readXml('<x><a>1</a><a>2</a></x>').doc);
    const steps = new Steps(run.go());
    const seen: string[] = [];
    for (let s = steps.next(); s; s = steps.next()) seen.push(`${s.el.nodeName} ${s.pos} ${s.vars?.name ?? '-'}`);
    expect(seen).toEqual(['r 1 -', 'xsl:for-each 1 -', 'xsl:variable 1 -', 'xsl:value-of 1 v', 'xsl:variable 2 -', 'xsl:value-of 2 v']);
    expect(run.results().text).toBe('<r>12</r>');
  });
});
