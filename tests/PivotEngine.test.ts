import { describe, expect, it } from 'vitest';
import { PivotEngine } from '../src/core/PivotEngine.js';
import type { ColumnDef, DataRow, PivotConfig } from '../src/types/index.js';

const sampleColumns: ColumnDef[] = [
  { key: 'region', label: 'Region' },
  { key: 'category', label: 'Category' },
  { key: 'year', label: 'Year' },
  { key: 'quarter', label: 'Quarter' },
  { key: 'sales', label: 'Sales' },
  { key: 'qty', label: 'Qty' },
];

const sampleData: DataRow[] = [
  { region: 'East', category: 'Tech', year: 2024, quarter: 'Q1', sales: 100, qty: 2 },
  { region: 'East', category: 'Tech', year: 2024, quarter: 'Q1', sales: 200, qty: 4 },
  { region: 'East', category: 'Tech', year: 2024, quarter: 'Q2', sales: 150, qty: 3 },
  { region: 'East', category: 'Office', year: 2025, quarter: 'Q1', sales: 50, qty: 1 },
  { region: 'West', category: 'Tech', year: 2024, quarter: 'Q1', sales: 300, qty: 5 },
  { region: 'West', category: 'Tech', year: 2025, quarter: 'Q1', sales: 400, qty: 8 },
];

describe('PivotEngine', () => {
  it('computes multi-dimensional row/column groupings and all aggregations (sum, avg, count, min, max)', () => {
    const config: PivotConfig = {
      rows: ['region', 'category'],
      columns: ['year', 'quarter'],
      values: [
        { field: 'sales', aggregation: 'sum', label: 'Sum' },
        { field: 'sales', aggregation: 'avg', label: 'Avg' },
        { field: 'sales', aggregation: 'count', label: 'Count' },
        { field: 'sales', aggregation: 'min', label: 'Min' },
        { field: 'sales', aggregation: 'max', label: 'Max' },
      ],
    };

    const model = PivotEngine.compute(sampleData, config, sampleColumns);

    expect(model.mode).toBe('pivot');
    expect(model.readonly).toBe(true);
    // 3 unique (region, category) pairs: (East, Office), (East, Tech), (West, Tech)
    expect(model.rows).toHaveLength(3);

    const eastTechRow = model.rows.find(
      (r) => r.cells['__row__region'] === 'East' && r.cells['__row__category'] === 'Tech'
    );
    expect(eastTechRow).toBeDefined();

    // Find leaf columns for 2024 -> Q1 (first 5 measure columns after 2 row header columns)
    const leafKeys = model.leafColumns.map((c) => c.key);
    expect(leafKeys[0]).toBe('__row__region');
    expect(leafKeys[1]).toBe('__row__category');

    // 2024 Q1 has sales [100, 200]
    expect(eastTechRow?.cells[leafKeys[2]!]).toBe(300); // sum
    expect(eastTechRow?.cells[leafKeys[3]!]).toBe(150); // avg
    expect(eastTechRow?.cells[leafKeys[4]!]).toBe(2); // count
    expect(eastTechRow?.cells[leafKeys[5]!]).toBe(100); // min
    expect(eastTechRow?.cells[leafKeys[6]!]).toBe(200); // max

    // 2025 Q1 has no records for East/Tech -> numeric aggs are null, count is 0
    const col2025Q1Start = 2 + 2 * 5; // after 2024-Q1 (5) and 2024-Q2 (5)
    expect(eastTechRow?.cells[leafKeys[col2025Q1Start]!]).toBeNull();
    expect(eastTechRow?.cells[leafKeys[col2025Q1Start + 1]!]).toBeNull();
    expect(eastTechRow?.cells[leafKeys[col2025Q1Start + 2]!]).toBe(0);
    expect(eastTechRow?.cells[leafKeys[col2025Q1Start + 3]!]).toBeNull();
    expect(eastTechRow?.cells[leafKeys[col2025Q1Start + 4]!]).toBeNull();
  });

  it('builds a valid multi-level header tree with accurate colSpan and rowSpan', () => {
    const config: PivotConfig = {
      rows: ['region', 'category'],
      columns: ['year', 'quarter'],
      values: [
        { field: 'sales', aggregation: 'sum', label: 'Sales' },
        { field: 'qty', aggregation: 'avg', label: 'Avg Qty' },
      ],
    };

    const model = PivotEngine.compute(sampleData, config, sampleColumns);

    // 2 column dims + 1 measure level (since values.length > 1) = 3 header levels
    expect(model.headerRows).toHaveLength(3);

    // Top level headers: Region, Category, 2024, 2025
    const level0 = model.headerRows[0]!;
    expect(level0.map((h) => h.label)).toEqual(['Region', 'Category', '2024', '2025']);

    // Row headers span all 3 header levels
    expect(level0[0]!.rowSpan).toBe(3);
    expect(level0[0]!.colSpan).toBe(1);
    expect(level0[1]!.rowSpan).toBe(3);
    expect(level0[1]!.colSpan).toBe(1);

    // 2024 has Q1 (2 measures) + Q2 (2 measures) = colSpan 4
    expect(level0[2]!.colSpan).toBe(4);
    expect(level0[2]!.rowSpan).toBe(1);
    // 2025 has Q1 (2 measures) = colSpan 2
    expect(level0[3]!.colSpan).toBe(2);
    expect(level0[3]!.rowSpan).toBe(1);

    // Level 1: Q1, Q2 (under 2024), Q1 (under 2025)
    const level1 = model.headerRows[1]!;
    expect(level1.map((h) => h.label)).toEqual(['Q1', 'Q2', 'Q1']);
    expect(level1.every((h) => h.colSpan === 2 && h.rowSpan === 1)).toBe(true);

    // Level 2: 6 leaf measure cells
    const level2 = model.headerRows[2]!;
    expect(level2).toHaveLength(6);
    expect(level2.map((h) => h.label)).toEqual([
      'Sales',
      'Avg Qty',
      'Sales',
      'Avg Qty',
      'Sales',
      'Avg Qty',
    ]);

    // Total leaf columns: 2 row headers + 6 value leaves = 8
    expect(model.leafColumns).toHaveLength(8);
  });

  it('handles missing values (null and undefined) in both dimensions and measures', () => {
    const dataWithNulls: DataRow[] = [
      { region: null, category: 'Tech', year: 2024, sales: 100 },
      { region: undefined, category: 'Tech', year: 2024, sales: null },
      { region: null, category: 'Tech', year: 2024, sales: 200 },
      { region: 'North', category: undefined, year: undefined, sales: undefined },
    ];

    const config: PivotConfig = {
      rows: ['region'],
      columns: ['year'],
      values: [
        { field: 'sales', aggregation: 'sum', label: 'Sum' },
        { field: 'sales', aggregation: 'avg', label: 'Avg' },
        { field: 'sales', aggregation: 'count', label: 'Count' },
        { field: 'sales', aggregation: 'min', label: 'Min' },
        { field: 'sales', aggregation: 'max', label: 'Max' },
      ],
      missingLabel: '(Missing)',
    };

    const model = PivotEngine.compute(dataWithNulls, config, sampleColumns);

    // Rows: North, (Missing)
    expect(model.rows).toHaveLength(2);

    const missingRow = model.rows.find((r) => r.cells['__row__region'] === '(Missing)');
    expect(missingRow).toBeDefined();

    // Column 2024 comes before (Missing)
    const leafKeys = model.leafColumns.map((c) => c.key);
    // For (Missing) row under 2024: sales are [100, null, 200] -> sum 300, avg 150, count 2, min 100, max 200
    expect(missingRow?.cells[leafKeys[1]!]).toBe(300);
    expect(missingRow?.cells[leafKeys[2]!]).toBe(150);
    expect(missingRow?.cells[leafKeys[3]!]).toBe(2);
    expect(missingRow?.cells[leafKeys[4]!]).toBe(100);
    expect(missingRow?.cells[leafKeys[5]!]).toBe(200);

    // North row under (Missing) year: sales is [undefined] -> numeric aggs null, count 0
    const northRow = model.rows.find((r) => r.cells['__row__region'] === 'North');
    expect(northRow).toBeDefined();
    expect(northRow?.cells[leafKeys[6]!]).toBeNull(); // sum
    expect(northRow?.cells[leafKeys[7]!]).toBeNull(); // avg
    expect(northRow?.cells[leafKeys[8]!]).toBe(0); // count
    expect(northRow?.cells[leafKeys[9]!]).toBeNull(); // min
    expect(northRow?.cells[leafKeys[10]!]).toBeNull(); // max
  });
});
