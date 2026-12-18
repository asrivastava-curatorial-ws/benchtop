import { describe, expect, it } from 'vitest';
import { circle, curvePoint, line, loft } from '../../src/lib/nurbs/core';
import { readIges, writeIges } from '../../src/lib/nurbs/export';
import { evaluateExpression, type GraphNode, type NodeData, type SolveContext, solveGraph, type Tree, type Value, type Wire } from '../../src/lib/nurbs/graph';
import { parsePoint } from '../../src/lib/nurbs/model';

const ctx: SolveContext = {
  lookup: () => null,
  occt: () => Promise.reject(new Error('OpenCascade is not loaded in these tests.')),
  script: () => Promise.reject(new Error('Scripts are not run in these tests.')),
};

const node = (id: string, type: string, extra: Partial<NodeData> = {}): GraphNode => ({ id, data: { type, ...extra } });
const wire = (from: string, fromPort: string, to: string, toPort: string): Wire => ({ from: { node: from, port: fromPort }, to: { node: to, port: toPort } });
const solve = (nodes: GraphNode[], wires: Wire[]) =>
  solveGraph(
    nodes,
    wires,
    ctx,
    nodes.map((n) => n.id),
  );
const items = (t: readonly Tree[] | undefined, output = 0): Value[] => (t?.[output] ?? []).flatMap((b) => [...b.items]);

describe('graph expressions', () => {
  it('works out arithmetic, powers, functions and variables', () => {
    expect(evaluateExpression('2*x+y^2', { x: 3, y: 2 })).toBe(10);
    expect(evaluateExpression('sin(pi/2)', {})).toBeCloseTo(1, 12);
    expect(evaluateExpression('max(1, 4, 2) - -x', { x: 3 })).toBe(7);
    expect(evaluateExpression('2^3^2', {})).toBe(512);
    expect(evaluateExpression('7 % 4', {})).toBe(3);
  });
  it('says what is wrong instead of running code', () => {
    expect(() => evaluateExpression('alert(1)', {})).toThrow(/no function/);
    expect(() => evaluateExpression('1 +', {})).toThrow();
    expect(() => evaluateExpression('x', {})).toThrow(/no value/);
  });
});

describe('graph solving', () => {
  it('runs sliders through a polygon to its length', async () => {
    const s = await solve(
      [node('sides', 'slider', { value: 6 }), node('radius', 'slider', { value: 4 }), node('poly', 'polygon'), node('len', 'crvlen')],
      [wire('sides', 'N', 'poly', 'S'), wire('radius', 'N', 'poly', 'R'), wire('poly', 'P', 'len', 'C')],
    );
    expect(s.errors.size).toBe(0);
    // A regular hexagon's side equals its corner radius.
    expect(items(s.outputs.get('len'))[0]).toBeCloseTo(24, 6);
  });

  it('matches lists the longest-list way', async () => {
    const s = await solve([node('a', 'series'), node('b', 'slider', { value: 10 }), node('sum', 'add')], [wire('a', 'S', 'sum', 'A'), wire('b', 'N', 'sum', 'B')]);
    expect(items(s.outputs.get('sum'))).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  });

  it('works on data trees', async () => {
    const s = await solve(
      [node('six', 'panel', { text: '1\n2\n3\n4\n5\n6' }), node('part', 'partition'), node('graft', 'graft'), node('flat', 'flatten')],
      [wire('six', 'out', 'part', 'L'), wire('six', 'out', 'graft', 'T'), wire('part', 'C', 'flat', 'T')],
    );
    expect(s.outputs.get('part')?.[0]?.length).toBe(3);
    expect(s.outputs.get('part')?.[0]?.map((b) => b.items)).toEqual([
      ['1', '2'],
      ['3', '4'],
      ['5', '6'],
    ]);
    expect(s.outputs.get('graft')?.[0]?.length).toBe(6);
    expect(s.outputs.get('flat')?.[0]).toEqual([{ path: [0], items: ['1', '2', '3', '4', '5', '6'] }]);
  });

  it('divides curves, evaluates expressions and reports problems per component', async () => {
    const s = await solve(
      [
        node('p0', 'pt'),
        node('x', 'slider', { value: 10 }),
        node('p1', 'pt'),
        node('ln', 'line'),
        node('n', 'slider', { value: 5 }),
        node('div', 'divide'),
        node('e', 'expr', { text: 'x*y+z' }),
        node('word', 'panel', { text: 'abc' }),
        node('bad', 'div'),
      ],
      [
        wire('x', 'N', 'p1', 'X'),
        wire('p0', 'Pt', 'ln', 'A'),
        wire('p1', 'Pt', 'ln', 'B'),
        wire('ln', 'L', 'div', 'C'),
        wire('n', 'N', 'div', 'N'),
        wire('x', 'N', 'e', 'x'),
        wire('n', 'N', 'e', 'y'),
        wire('word', 'out', 'bad', 'A'),
      ],
    );
    const pts = items(s.outputs.get('div'));
    expect(pts).toHaveLength(6);
    expect(pts[5]).toEqual({ t: 'pt', p: [10, 0, 0] });
    expect(items(s.outputs.get('e'))).toEqual([50]);
    expect(s.errors.get('bad')).toMatch(/number/);
  });
});

describe('typed points', () => {
  it('reads absolute, relative and polar points', () => {
    expect(parsePoint('1,2,3', null)).toEqual([1, 2, 3]);
    expect(parsePoint('4 5', null)).toEqual([4, 5, 0]);
    expect(parsePoint('@1,1', [1, 1, 1])).toEqual([2, 2, 1]);
    const polar = parsePoint('@2<90', [0, 0, 0]) ?? [];
    expect(polar[0]).toBeCloseTo(0, 12);
    expect(polar[1]).toBeCloseTo(2, 12);
    expect(parsePoint('one,two', null)).toBeNull();
  });
});

describe('IGES', () => {
  it('reads back the curves, surfaces and points it writes', () => {
    const ring = circle([0, 0, 0], [0, 0, 1], 3);
    const sheet = loft([line([0, 0, 0], [4, 0, 0]), line([0, 2, 1], [4, 2, 1]), line([0, 4, 0], [4, 4, 0])], 2);
    const text = writeIges({ curves: [{ curve: ring, name: 'ring' }], surfaces: [{ surface: sheet, name: 'sheet' }], points: [{ point: [1, 2, 3] }] }, 'test.igs');
    const back = readIges(text);
    expect(back.curves).toHaveLength(1);
    expect(back.surfaces).toHaveLength(1);
    expect(back.points).toEqual([[1, 2, 3]]);
    const c = back.curves[0];
    expect(c?.degree).toBe(ring.degree);
    for (const t of [0, 0.3, 0.71]) {
      const a = curvePoint(ring, t);
      const b = curvePoint(c as typeof ring, t);
      a.forEach((v, i) => {
        expect(b[i]).toBeCloseTo(v, 6);
      });
    }
    expect(back.surfaces[0]?.points.length).toBe(sheet.points.length);
  });
});
