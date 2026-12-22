import { describe, expect, it } from 'vitest';
import { chartSvg, formatValue, mapSvg } from '../../src/lib/dash-chart';
import { type Dashboard, emptyDashboard, fromDash, newVisual, parseDash, readDashboard, timeCondition, toDash, type Visual, visualSql, withFilters } from '../../src/lib/dashboard';

const cols = new Set(['date', 'city', 'region', 'revenue', 'visitors', 'lat', 'lon']);
const visual = (kind: Visual['kind'], patch: Partial<Visual>): Visual => ({ ...newVisual(kind, 'sales'), ...patch });

describe('visual SQL', () => {
  it('groups by the category, sums the values and orders by the first value', () => {
    const sql = visualSql(visual('column', { x: 'city', values: [{ column: 'revenue', agg: 'sum' }] }), new Map(), cols);
    expect(sql).toBe('SELECT "city" AS x, SUM("revenue") AS v0 FROM "sales" GROUP BY ALL ORDER BY v0 DESC NULLS LAST LIMIT 500');
  });

  it('bins dates and keeps time in order for lines', () => {
    const sql = visualSql(visual('line', { x: 'date', bin: 'month', series: 'region', values: [{ column: 'revenue', agg: 'avg' }] }), new Map(), cols);
    expect(sql).toContain(`CAST(date_trunc('month', "date") AS DATE) AS x`);
    expect(sql).toContain('CAST("region" AS VARCHAR) AS s');
    expect(sql).toContain('AVG("revenue") AS v0');
    expect(sql).toContain('ORDER BY x');
  });

  it('applies the page selection, but not to the visual it came from', () => {
    const selection = new Map([
      ['city', ['Pune']],
      ['region', ['South', 'East']],
      ['not_here', ['x']],
    ]);
    const v = visual('pie', { x: 'city', values: [{ column: 'visitors', agg: 'sum' }] });
    const sql = visualSql(v, selection, cols);
    expect(sql).toContain(`CAST("city" AS VARCHAR) = 'Pune'`);
    expect(sql).toContain(`CAST("region" AS VARCHAR) IN ('South', 'East')`);
    expect(sql).not.toContain('not_here');
    expect(visualSql(v, selection, cols, 'city')).not.toContain('Pune');
  });

  it('applies the visual’s own filters and quotes values', () => {
    const sql = visualSql(
      visual('card', {
        values: [{ column: 'revenue', agg: 'sum' }],
        filters: [
          { column: 'city', op: '=', value: "O'Brien" },
          { column: 'revenue', op: '>', value: '100' },
        ],
      }),
      new Map(),
      cols,
    );
    expect(sql).toContain(`'O''Brien'`);
    expect(sql).toContain('"revenue" > 100');
    expect(sql.startsWith('SELECT SUM("revenue") AS v0 FROM "sales" WHERE ')).toBe(true);
  });

  it('runs formulas as they are, so ratios follow the filters', () => {
    const sql = visualSql(visual('card', { values: [{ column: 'SUM(revenue) / SUM(visitors)', agg: 'expr' }] }), new Map([['city', ['Pune']]]), cols);
    expect(sql).toBe(`SELECT (SUM(revenue) / SUM(visitors)) AS v0 FROM "sales" WHERE CAST("city" AS VARCHAR) = 'Pune'`);
  });

  it('gives map points one row per place when values are added up', () => {
    const sql = visualSql(visual('map', { lat: 'lat', lon: 'lon', x: 'city', values: [{ column: 'revenue', agg: 'sum' }] }), new Map(), cols);
    expect(sql).toContain('"lat" AS lat, "lon" AS lon, CAST("city" AS VARCHAR) AS label, SUM("revenue") AS v0');
    expect(sql).toContain('GROUP BY ALL');
  });

  it('lists slicer values and counts rows when there are no values', () => {
    expect(visualSql(visual('slicer', { x: 'region' }), new Map(), cols)).toContain('SELECT DISTINCT CAST("region" AS VARCHAR) AS x');
    expect(visualSql(visual('card', { values: [] }), new Map(), cols)).toContain('COUNT(*) AS v0');
  });
});

describe('filters in SQL', () => {
  const filters = [
    { name: 'city', column: 'city', type: 'click' as const },
    { name: 'when', column: 'date', type: 'time' as const, default: 'last 30 days' },
    { name: 'q', column: 'name', type: 'string' as const },
  ];

  it('turns unset filters into TRUE and set ones into conditions', () => {
    const sql = 'SELECT * FROM t WHERE $city AND $when AND $q';
    expect(withFilters(sql, filters, new Map())).toBe('SELECT * FROM t WHERE TRUE AND "date" >= CURRENT_DATE - INTERVAL 30 DAY AND TRUE');
    expect(withFilters(sql, filters, new Map([['city', ['Pune', 'Delhi']]]))).toContain(`CAST("city" AS VARCHAR) IN ('Pune', 'Delhi')`);
    expect(withFilters(sql, filters, new Map([['q', ['50%']]]))).toContain(`ILIKE '%50%%'`);
  });

  it('leaves $ inside strings and comments alone', () => {
    expect(withFilters("SELECT '$city' AS a -- $city\nFROM t", filters, new Map([['city', ['x']]]))).toBe("SELECT '$city' AS a -- $city\nFROM t");
  });

  it('understands time phrases', () => {
    expect(timeCondition('d', 'this year')).toBe(`date_trunc('year', d) = date_trunc('year', CURRENT_DATE)`);
    expect(timeCondition('d', '2026-01-01..2026-03-31')).toBe(`d BETWEEN DATE '2026-01-01' AND DATE '2026-03-31'`);
    expect(timeCondition('d', 'last 2 weeks')).toBe('d >= CURRENT_DATE - INTERVAL 2 WEEK');
    expect(timeCondition('d', 'whenever')).toBe('TRUE');
  });
});

const DASH = `# A DuckLocal dashboard
source "sales" {
  path = "data/sales.parquet"
}

view "big" {
  sql = <<SQL
    SELECT * FROM sales WHERE revenue > 100
  SQL
}

query "by_city" {
  sql = <<SQL
    SELECT city, SUM(revenue) AS total
    FROM sales
    WHERE $when
    GROUP BY city
  SQL
}

plot "cities" {
  type = "bar"
  query = query.by_city
  title = "Revenue # by city"
  x = city
  y = total
  width = 6
  height = 12
}

plot "note" {
  type = "text"
  text = "Hello"
}

filter "pick_city" {
  plot = plot.cities
}

filter "when" {
  type = "time"
  column = "date"
  default = "last 30 days"
}
`;

describe('DuckLocal .dash files', () => {
  it('reads blocks, heredocs and comments', () => {
    const blocks = parseDash(DASH);
    expect(blocks.map((b) => `${b.type}:${b.name}`)).toEqual(['source:sales', 'view:big', 'query:by_city', 'plot:cities', 'plot:note', 'filter:pick_city', 'filter:when']);
    expect(blocks[2]?.attrs.sql).toBe('  SELECT city, SUM(revenue) AS total\n  FROM sales\n  WHERE $when\n  GROUP BY city');
    expect(blocks[3]?.attrs.title).toBe('Revenue # by city');
  });

  it('becomes a dashboard with SQL visuals and filters', () => {
    const d = fromDash(DASH, 'Sales');
    expect(d.sources).toEqual([{ name: 'sales', file: 'data/sales.parquet' }]);
    expect(d.views[0]?.name).toBe('big');
    const [cities, note] = d.pages[0]?.visuals ?? [];
    expect(cities?.kind).toBe('column');
    expect(cities?.mode).toBe('sql');
    expect(cities?.width).toBe(6);
    expect(cities?.height).toBe(6);
    expect(cities?.sql).toContain('SELECT "city" AS x, "total" AS v0 FROM (');
    expect(note?.kind).toBe('text');
    expect(note?.text).toBe('Hello');
    const click = d.filters.find((f) => f.name === 'pick_city');
    expect(click?.type).toBe('click');
    expect(click?.column).toBe('city');
    expect(click?.visual).toBe(cities?.id);
    expect(d.filters.find((f) => f.name === 'when')?.default).toBe('last 30 days');
  });

  it('reports a broken file by line', () => {
    expect(() => parseDash('plot "a" {\n  oops\n}')).toThrow(/Line 2/);
    expect(() => parseDash('plot "a" {\n  type = "bar"\n')).toThrow(/not closed/);
  });

  it('writes .dash that reads back', () => {
    const d: Dashboard = {
      ...emptyDashboard(),
      title: 'Round trip',
      sources: [{ name: 'sales', file: 'sales.csv' }],
      pages: [{ id: 'p1', name: 'One', visuals: [visual('column', { title: 'By "city"', x: 'city', values: [{ column: 'revenue', agg: 'sum' }] }), visual('text', { text: 'Notes' })] }],
    };
    const text = toDash(d, (v) => visualSql(v, new Map(), cols));
    const back = fromDash(text);
    expect(back.sources).toEqual([{ name: 'sales', file: 'sales.csv' }]);
    expect(back.pages[0]?.visuals.map((v) => v.kind)).toEqual(['column', 'text']);
    expect(back.pages[0]?.visuals[0]?.title).toBe("By 'city'");
    expect(back.pages[0]?.visuals[0]?.sql).toContain('SUM("revenue") AS v0');
    expect(back.pages[0]?.visuals[1]?.text).toBe('Notes');
  });
});

describe('saved dashboards', () => {
  it('reads back what it wrote and drops what it cannot use', () => {
    const d = { ...emptyDashboard(), title: 'T', pages: [{ id: 'p', name: 'P', visuals: [visual('bar', { x: 'city', values: [{ column: 'revenue', agg: 'median' }] })] }] };
    const back = readDashboard(JSON.parse(JSON.stringify(d)));
    expect(back.title).toBe('T');
    expect(back.pages[0]?.visuals[0]?.values[0]?.agg).toBe('median');
    const odd = readDashboard({ title: 5, pages: [{ visuals: [{ kind: 'nope' }, { kind: 'card', values: [{ column: 'a', agg: 'weird' }] }] }] });
    expect(odd.pages[0]?.visuals.map((v) => v.kind)).toEqual(['card']);
    expect(odd.pages[0]?.visuals[0]?.values[0]?.agg).toBe('sum');
    expect(() => readDashboard(null)).toThrow(/not a Benchtop dashboard/);
  });
});

describe('charts', () => {
  const rows = [
    { x: 'Pune', v: [30] },
    { x: 'Delhi & NCR', v: [-10] },
    { x: 'Jaipur', v: [null] },
  ];

  it('draws one mark per value, with the category to click and a tooltip', () => {
    const svg = chartSvg(rows, { kind: 'column', width: 400, height: 240, valueNames: ['Revenue'], format: 'currency' });
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.match(/<rect[^>]*data-x=/g)?.length).toBe(2);
    expect(svg).toContain('data-x="Delhi &amp; NCR"');
    expect(svg).toContain('<title>');
  });

  it('fades what is not selected', () => {
    const svg = chartSvg(rows, { kind: 'bar', width: 400, height: 240, valueNames: ['v'], selected: new Set(['Pune']) });
    expect(svg).toMatch(/data-x="Delhi &amp; NCR"[^>]*opacity="0.3"/);
    expect(svg).not.toMatch(/data-x="Pune"[^>]*opacity="0.3"/);
  });

  it('draws series, pies, scatter, histograms and heat maps', () => {
    const series = [
      { x: '2026-01', s: 'A', v: [1] },
      { x: '2026-01', s: 'B', v: [2] },
      { x: '2026-02', s: 'A', v: [3] },
    ];
    for (const kind of ['line', 'area', 'stacked', 'heatmap'] as const) expect(chartSvg(series, { kind, width: 500, height: 300, valueNames: ['v'] })).toContain('<svg');
    expect(chartSvg(rows, { kind: 'pie', width: 300, height: 300, valueNames: ['v'] })).toContain('<path');
    expect(
      chartSvg(
        [
          { x: 1, v: [2] },
          { x: 3, v: [4] },
        ],
        { kind: 'scatter', width: 300, height: 300, valueNames: ['y'] },
      ),
    ).toContain('<circle');
    const hist = chartSvg(
      Array.from({ length: 100 }, (_, i) => ({ x: i, v: [] })),
      { kind: 'histogram', width: 400, height: 240, valueNames: [] },
    );
    expect(hist.match(/<rect/g)?.length ?? 0).toBeGreaterThan(3);
  });

  it('says so when there is nothing to draw', () => {
    expect(chartSvg([], { kind: 'column', width: 300, height: 200, valueNames: ['v'] })).toMatch(/No data|Nothing/);
  });

  it('formats Indian rupees and short numbers', () => {
    expect(formatValue(1234567, 'currency')).toBe('₹12,34,567');
    expect(formatValue(0.256, 'percent')).toBe('25.6%');
    expect(formatValue(null)).toBe('–');
  });

  it('shades countries by value and zooms to points', async () => {
    const world = await mapSvg(
      {
        regions: [
          { x: 'India', v: [10] },
          { x: 'USA', v: [5] },
        ],
      },
      { width: 600, height: 320 },
    );
    expect(world).toMatch(/data-x="India"[^>]*>|fill="#0072B2"/);
    expect(world).toContain('United States');
    const points = await mapSvg(
      {
        points: [
          { lat: 12.97, lon: 77.59, label: 'Bengaluru', value: 5 },
          { lat: 28.61, lon: 77.21, label: 'Delhi', value: 1 },
        ],
      },
      { width: 600, height: 320 },
    );
    const circles = [...points.matchAll(/<circle cx="([\d.-]+)" cy="([\d.-]+)" r="([\d.]+)"/g)].map((m) => m.slice(1).map(Number));
    expect(circles).toHaveLength(2);
    // Zoomed in: the two cities are far apart on a 600-wide map.
    expect(Math.abs((circles[0]?.[1] ?? 0) - (circles[1]?.[1] ?? 0))).toBeGreaterThan(60);
    expect(circles[0]?.[2]).toBeGreaterThan(circles[1]?.[2] ?? 0);
  });
});
