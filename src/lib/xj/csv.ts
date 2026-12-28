/** Small CSV reading and writing: quotes, line breaks inside them, and the separator found by itself. */
import Papa from 'papaparse';

export function parseCsv(text: string): string[][] {
  const result = Papa.parse<string[]>(text.replace(/^\ufeff/, '').trimEnd(), { skipEmptyLines: false });
  return result.data;
}
export const writeCsv = (rows: readonly (readonly string[])[]): string => `${Papa.unparse(rows as string[][], { newline: '\n' })}\n`;
