/**
 * Writes Excel workbooks (.xlsx): sheets of values, with formulas (and the
 * values they last gave), bold and italic text, alignment and number formats.
 */
import { strToU8, zipSync } from 'fflate';
import { escapeXml } from './text';

export type XlsxFormat = 'general' | 'number' | 'integer' | 'percent' | 'currency' | 'date' | 'datetime' | 'text';

export interface XlsxCell {
  readonly value: string | number | boolean | Date | null;
  /** A formula without its "=". */
  readonly formula?: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly align?: 'left' | 'center' | 'right';
  readonly format?: XlsxFormat;
}

export interface XlsxSheet {
  readonly name: string;
  readonly rows: readonly (readonly (XlsxCell | null)[])[];
  /** Column widths in characters. */
  readonly widths?: readonly number[];
  /** Freeze the first row (for tables with a header). */
  readonly freezeHeader?: boolean;
}

const FORMATS: Record<XlsxFormat, number> = { general: 0, number: 4, integer: 3, percent: 10, currency: 164, date: 165, datetime: 166, text: 49 };
const CUSTOM: Record<number, string> = { 164: '"₹"#,##0.00', 165: 'yyyy-mm-dd', 166: 'yyyy-mm-dd hh:mm' };

const EPOCH = Date.UTC(1899, 11, 30);
const serial = (d: Date) => (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - EPOCH) / 86_400_000;

function column(col: number): string {
  let name = '';
  let n = col + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/** A sheet name Excel accepts: no []:*?/\, at most 31 characters, unique. */
function sheetName(name: string, used: Set<string>): string {
  let base =
    name
      .replace(/[[\]:*?/\\]/g, ' ')
      .trim()
      .slice(0, 31) || 'Sheet';
  let candidate = base;
  for (let i = 2; used.has(candidate.toLowerCase()); i++) {
    const suffix = ` (${i})`;
    base = base.slice(0, 31 - suffix.length);
    candidate = base + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

/** Text for XML: escaped, without the control characters XML 1.0 cannot hold. */
const xmlText = (s: string) =>
  escapeXml(
    [...s]
      .filter((ch) => {
        const code = ch.charCodeAt(0);
        return code === 9 || code === 10 || code === 13 || code >= 32;
      })
      .join(''),
  );

export function writeXlsx(sheets: readonly XlsxSheet[]): Uint8Array {
  const styles: string[] = ['0|0|0|'];
  const styleIndex = (c: XlsxCell): number => {
    const fmt = c.value instanceof Date && (!c.format || c.format === 'general') ? 'date' : (c.format ?? 'general');
    const key = `${c.bold ? 1 : 0}|${c.italic ? 1 : 0}|${FORMATS[fmt]}|${c.align ?? ''}`;
    let i = styles.indexOf(key);
    if (i < 0) {
      styles.push(key);
      i = styles.length - 1;
    }
    return i;
  };

  const used = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, used));
  const files: Record<string, Uint8Array> = {};

  sheets.forEach((sheet, index) => {
    const rows = sheet.rows
      .map((row, r) => {
        const cells = row
          .map((c, col) => {
            if (!c || (c.value === null && !c.formula && !c.bold && !c.italic)) return '';
            const ref = `${column(col)}${r + 1}`;
            const s = styleIndex(c);
            const sAttr = s ? ` s="${s}"` : '';
            const f = c.formula ? `<f>${xmlText(c.formula)}</f>` : '';
            const v = c.value;
            if (v === null) return f ? `<c r="${ref}"${sAttr}>${f}</c>` : `<c r="${ref}"${sAttr}/>`;
            if (typeof v === 'number') return Number.isFinite(v) ? `<c r="${ref}"${sAttr}>${f}<v>${v}</v></c>` : `<c r="${ref}"${sAttr} t="e">${f}<v>#NUM!</v></c>`;
            if (typeof v === 'boolean') return `<c r="${ref}"${sAttr} t="b">${f}<v>${v ? 1 : 0}</v></c>`;
            if (v instanceof Date) return `<c r="${ref}"${sAttr}>${f}<v>${serial(v)}</v></c>`;
            if (/^#(DIV\/0!|VALUE!|REF!|NAME\?|N\/A|NUM!|NULL!)$/.test(v) && f) return `<c r="${ref}"${sAttr} t="e">${f}<v>${xmlText(v)}</v></c>`;
            if (f) return `<c r="${ref}"${sAttr} t="str">${f}<v>${xmlText(v)}</v></c>`;
            return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlText(v)}</t></is></c>`;
          })
          .join('');
        return cells ? `<row r="${r + 1}">${cells}</row>` : '';
      })
      .join('');
    const cols = sheet.widths?.length ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(2, Math.min(120, w))}" customWidth="1"/>`).join('')}</cols>` : '';
    const views = sheet.freezeHeader
      ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
    files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${views}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData></worksheet>`,
    );
  });

  const numFmts = Object.entries(CUSTOM)
    .map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${xmlText(code)}"/>`)
    .join('');
  const fonts = [
    '<font><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><sz val="11"/><name val="Calibri"/></font>',
    '<font><i/><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><i/><sz val="11"/><name val="Calibri"/></font>',
  ];
  const xfs = styles
    .map((key) => {
      const [b, i, fmt, align] = key.split('|');
      const font = (b === '1' ? 1 : 0) + (i === '1' ? 2 : 0);
      const alignment = align ? `<alignment horizontal="${align}"/>` : '';
      return `<xf numFmtId="${fmt}" fontId="${font}" fillId="0" borderId="0" xfId="0"${fmt !== '0' ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${align ? ' applyAlignment="1">' : '>'}${alignment}</xf>`;
    })
    .join('');
  files['xl/styles.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="${Object.keys(CUSTOM).length}">${numFmts}</numFmts><fonts count="4">${fonts.join('')}</fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${styles.length}">${xfs}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  );
  files['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
      .map((n, i) => `<sheet name="${xmlText(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
  );
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  );
  files['_rels/.rels'] = strToU8(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  );
  files['[Content_Types].xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${names
      .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
      .join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
  );
  return zipSync(files);
}
