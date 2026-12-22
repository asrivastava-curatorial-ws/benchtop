import * as formulajs from '@formulajs/formulajs';
import { describe, expect, it } from 'vitest';
import { CalcError, type Cells, columnName, columnNumber, display, evaluate, insertLines, literal, parseCellName, shiftFormula } from '../../src/lib/sheet-calc';

const run = (cells: Record<string, string>) => {
  const sheet: Cells = Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, { v }]));
  return evaluate(sheet, formulajs as unknown as Record<string, unknown>).values;
};

describe('sheet-calc', () => {
  it('names columns and cells', () => {
    expect(columnName(0)).toBe('A');
    expect(columnName(25)).toBe('Z');
    expect(columnName(26)).toBe('AA');
    expect(columnName(51)).toBe('AZ');
    expect(columnNumber('AZ')).toBe(51);
    expect(parseCellName('$B$12')).toEqual({ col: 1, row: 11 });
    expect(parseCellName('12B')).toBeNull();
  });

  it('reads typed entries', () => {
    expect(literal('42')).toBe(42);
    expect(literal('1,234.5')).toBe(1234.5);
    expect(literal('12%')).toBeCloseTo(0.12);
    expect(literal('007')).toBe('007');
    expect(literal('true')).toBe(true);
    expect(literal('2026-12-21')).toBeInstanceOf(Date);
    expect(literal('hello')).toBe('hello');
  });

  it('works out arithmetic, precedence and references', () => {
    const v = run({ A1: '2', A2: '3', A3: '=A1+A2*4', A4: '=(A1+A2)*4', A5: '=-A1^2', A6: '=2^3^2', A7: '=50%*A2', A8: '="x"&A1&TRUE' });
    expect(v.get('A3')).toBe(14);
    expect(v.get('A4')).toBe(20);
    expect(v.get('A5')).toBe(4);
    expect(v.get('A6')).toBe(64);
    expect(v.get('A7')).toBe(1.5);
    expect(v.get('A8')).toBe('x2TRUE');
  });

  it('uses worksheet functions on ranges', () => {
    const v = run({
      A1: '1',
      A2: '2',
      A3: '3',
      B1: 'a',
      B2: 'b',
      B3: 'c',
      C1: '=SUM(A1:A3)',
      C2: '=AVERAGE(A1:A3)',
      C3: '=VLOOKUP(2,A1:B3,2,FALSE)',
      C4: '=STDEV.S(A1:A3)',
      C5: '=COUNTIF(A1:A3,">1")',
      C6: '=ROUND(PI(),2)',
    });
    expect(v.get('C1')).toBe(6);
    expect(v.get('C2')).toBe(2);
    expect(v.get('C3')).toBe('b');
    expect(v.get('C4')).toBeCloseTo(1);
    expect(v.get('C5')).toBe(2);
    expect(v.get('C6')).toBe(3.14);
  });

  it('only evaluates the branch IF takes, and catches errors', () => {
    const v = run({ A1: '0', A2: '=IF(A1=0,"zero",1/A1)', A3: '=1/A1', A4: '=IFERROR(1/A1,-1)', A5: '=NOSUCH(1)', A6: '=A3+1' });
    expect(v.get('A2')).toBe('zero');
    expect((v.get('A3') as CalcError).code).toBe('#DIV/0!');
    expect(v.get('A4')).toBe(-1);
    expect((v.get('A5') as CalcError).code).toBe('#NAME?');
    expect((v.get('A6') as CalcError).code).toBe('#DIV/0!');
  });

  it('reports circular references', () => {
    const v = run({ A1: '=B1+1', B1: '=A1+1', C1: '=C1' });
    expect((v.get('A1') as CalcError).code).toBe('#CIRC!');
    expect((v.get('C1') as CalcError).code).toBe('#CIRC!');
  });

  it('moves relative references and keeps fixed ones', () => {
    expect(shiftFormula('=A1+$B$2+C$3+$D4', 1, 2)).toBe('=B3+$B$2+D$3+$D6');
    expect(shiftFormula('=SUM(A1:A3)', 0, 1)).toBe('=SUM(A2:A4)');
    expect(shiftFormula('="A1"&A1', 1, 0)).toBe('="A1"&B1');
  });

  it('keeps formulas pointing at the same cells when rows are inserted or deleted', () => {
    const cells: Cells = { A1: { v: '1' }, A2: { v: '2' }, A3: { v: '=A1+A2' } };
    const inserted = insertLines(cells, 'row', 1, 1);
    expect(inserted.A4?.v).toBe('=A1+A3');
    expect(inserted.A3?.v).toBe('2');
    const deleted = insertLines(cells, 'row', 0, -1);
    expect(deleted.A2?.v).toBe('=#REF!+A1');
  });

  it('shows values in number formats', () => {
    expect(display(1234.5, 'number')).toBe('1,234.50');
    expect(display(0.125, 'percent')).toBe('12.5%');
    expect(display(-5, 'currency')).toBe('-₹5.00');
    expect(display(45000, 'date')).toBe('2023-03-15');
    expect(display(1 / 3)).toBe('0.333333333333');
    expect(display(new CalcError('#N/A'))).toBe('#N/A');
  });
});
