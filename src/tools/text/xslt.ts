import { errorMessage, lineColumn, ToolError } from '../../lib/errors';
import { defineTextTool } from '../types';

const XML = `<?xml version="1.0"?>
<galleries>
  <gallery floor="0"><name>Engines</name><exhibits>42</exhibits></gallery>
  <gallery floor="1"><name>Space</name><exhibits>31</exhibits></gallery>
</galleries>`;

const XSL = `<?xml version="1.0"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="html" indent="yes"/>
  <xsl:template match="/">
    <table>
      <tr><th>Gallery</th><th>Floor</th><th>Exhibits</th></tr>
      <xsl:for-each select="galleries/gallery">
        <xsl:sort select="exhibits" data-type="number" order="descending"/>
        <tr><td><xsl:value-of select="name"/></td><td><xsl:value-of select="@floor"/></td><td><xsl:value-of select="exhibits"/></td></tr>
      </xsl:for-each>
    </table>
  </xsl:template>
</xsl:stylesheet>`;

export default defineTextTool({
  input: { label: 'XML', language: 'xml', sample: XML, accept: '.xml' },
  input2: { label: 'XSLT stylesheet', language: 'xml', sample: XSL, accept: '.xsl,.xslt' },
  output: { label: 'Result', language: 'xml' },
  options: [],
  async run(input, _o, ctx) {
    if (input.trim() === '' || ctx.input2.trim() === '') return '';
    const { Stylesheet, transform, XsltError } = await import('../../lib/xj/xslt/engine');
    const { readXml } = await import('../../lib/xj/dom');
    try {
      readXml(input);
    } catch (error) {
      throw new ToolError(`The XML is not well-formed: ${errorMessage(error)}`);
    }
    try {
      const result = transform(input, ctx.input2, { limit: 60_000 });
      const said = result.messages.map((m) => m.text).filter(Boolean);
      const others = result.others.map((f) => `\n<!-- ${f.href} -->\n${f.text}`).join('');
      return { output: result.text + others, info: [`XSLT ${new Stylesheet(ctx.input2).version.toFixed(1)}`, ...said].join('. ') };
    } catch (error) {
      if (error instanceof XsltError && error.offset !== undefined) {
        const { line, column } = lineColumn(ctx.input2, error.offset);
        throw new ToolError(`The stylesheet stopped at line ${line}, column ${column}: ${error.message}`);
      }
      throw new ToolError(`The stylesheet could not be used: ${errorMessage(error)}`);
    }
  },
});
