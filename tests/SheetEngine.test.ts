import { describe, expect, it, vi } from 'vitest';
import { SheetEngine } from '../src/core/SheetEngine.js';
import type { ColumnDef, DataRow, PivotConfig } from '../src/types/index.js';

const columns: ColumnDef[] = [
  { key: 'id', label: 'ID', editable: false },
  { key: 'region', label: 'Region' },
  { key: 'quarter', label: 'Quarter' },
  { key: 'revenue', label: 'Revenue', align: 'right' },
];

const initialData: DataRow[] = [
  { id: 1, region: 'East', quarter: 'Q1', revenue: 100 },
  { id: 2, region: 'East', quarter: 'Q1', revenue: 200 },
  { id: 3, region: 'West', quarter: 'Q1', revenue: 300 },
  { id: 4, region: 'West', quarter: 'Q2', revenue: 400 },
];

const pivotConfig: PivotConfig = {
  rows: ['region'],
  columns: ['quarter'],
  values: [{ field: 'revenue', aggregation: 'sum', label: 'Total Revenue' }],
};

describe('SheetEngine', () => {
  it('switches between normal and pivot modes cleanly', () => {
    const engine = new SheetEngine({
      columns,
      data: initialData,
      pivotConfig,
    });

    expect(engine.getMode()).toBe('normal');
    expect(engine.getRenderModel().readonly).toBe(false);
    expect(engine.getRenderModel().rows).toHaveLength(4);

    const listener = vi.fn();
    const unsub = engine.subscribe(listener);

    engine.setMode('pivot');
    expect(engine.getMode()).toBe('pivot');
    expect(engine.getRenderModel().readonly).toBe(true);
    expect(engine.getRenderModel().rows).toHaveLength(2);
    expect(listener).toHaveBeenCalledTimes(1);

    unsub();
    engine.setMode('normal');
    expect(engine.getMode()).toBe('normal');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('recomputes pivot aggregations accurately after normal-mode cell edits', () => {
    const engine = new SheetEngine({
      columns,
      data: initialData,
      pivotConfig,
    });

    // Verify initial pivot sum for East/Q1 = 100 + 200 = 300
    engine.setMode('pivot');
    let model = engine.getRenderModel();
    const q1Key = model.leafColumns[1]!.key;
    let eastRow = model.rows.find((r) => r.cells['__row__region'] === 'East');
    expect(eastRow?.cells[q1Key]).toBe(300);

    // Pivot mode must reject cell edits (read-only)
    expect(engine.updateCell(0, 'revenue', 9999)).toBe(false);

    // Switch back to normal mode, edit row 0 revenue from 100 -> 500
    engine.setMode('normal');
    expect(engine.updateCell(0, 'revenue', 500)).toBe(true);
    // Non-editable column should also be rejected
    expect(engine.updateCell(0, 'id', 99)).toBe(false);

    // Switch back to pivot mode -> East/Q1 should now be 500 + 200 = 700
    engine.setMode('pivot');
    model = engine.getRenderModel();
    eastRow = model.rows.find((r) => r.cells['__row__region'] === 'East');
    expect(eastRow?.cells[q1Key]).toBe(700);
  });

  it('supports sorting and filtering while preserving sourceIndex for cell edits', () => {
    const engine = new SheetEngine({
      columns,
      data: initialData,
      pivotConfig,
    });

    engine.setFilters([{ columnKey: 'region', value: 'west' }]);
    engine.setSort({ columnKey: 'revenue', direction: 'desc' });

    const model = engine.getRenderModel();
    expect(model.rows).toHaveLength(2);
    // First row after desc sort is id: 4 (sourceIndex: 3, revenue: 400)
    expect(model.rows[0]!.cells['id']).toBe(4);
    expect(model.rows[0]!.sourceIndex).toBe(3);

    // Update using sourceIndex
    const updated = engine.updateCell(model.rows[0]!.sourceIndex!, 'revenue', 1000);
    expect(updated).toBe(true);
    expect(engine.getData()[3]!['revenue']).toBe(1000);

    engine.clearFilters();
    expect(engine.getRenderModel().rows).toHaveLength(4);
  });

  it('reorders columns via moveColumn by index or key and emits columnOrderChange', () => {
    const engine = new SheetEngine({
      columns,
      data: initialData,
      pivotConfig,
    });

    const onOrderChange = vi.fn();
    engine.on('columnOrderChange', onOrderChange);

    // Move 'revenue' (index 3) to index 1
    expect(engine.moveColumn(3, 1)).toBe(true);
    expect(engine.getColumns().map((c) => c.key)).toEqual([
      'id',
      'revenue',
      'region',
      'quarter',
    ]);
    expect(engine.getRenderModel().leafColumns.map((c) => c.key)).toEqual([
      'id',
      'revenue',
      'region',
      'quarter',
    ]);
    expect(onOrderChange).toHaveBeenCalledTimes(1);
    expect(onOrderChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fromIndex: 3,
        toIndex: 1,
        columnKey: 'revenue',
      })
    );

    // Move by column key ('quarter' -> 'id')
    expect(engine.moveColumn('quarter', 'id')).toBe(true);
    expect(engine.getColumns().map((c) => c.key)).toEqual([
      'quarter',
      'id',
      'revenue',
      'region',
    ]);

    // Invalid or no-op moves return false
    expect(engine.moveColumn(0, 0)).toBe(false);
    expect(engine.moveColumn(-1, 2)).toBe(false);
    expect(engine.moveColumn('missing', 'id')).toBe(false);
  });
});
