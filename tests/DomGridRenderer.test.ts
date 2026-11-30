import { afterEach, describe, expect, it, vi } from 'vitest';
import { SheetEngine } from '../src/core/SheetEngine.js';
import { DomGridRenderer } from '../src/renderer/DomGridRenderer.js';
import type { ColumnDef, DataRow, PivotConfig } from '../src/types/index.js';

function createDataset(count: number): DataRow[] {
  const regions = ['North', 'South', 'East', 'West'];
  const quarters = ['Q1', 'Q2', 'Q3', 'Q4'];
  const rows: DataRow[] = [];
  for (let i = 0; i < count; i++) {
    rows.push({
      id: i + 1,
      region: regions[i % regions.length],
      quarter: quarters[i % quarters.length],
      sales: (i + 1) * 10,
    });
  }
  return rows;
}

const columns: ColumnDef[] = [
  { key: 'id', label: 'ID', width: 80, editable: false },
  { key: 'region', label: 'Region', width: 120 },
  { key: 'quarter', label: 'Quarter', width: 100 },
  { key: 'sales', label: 'Sales', width: 120, align: 'right' },
];

const pivotConfig: PivotConfig = {
  rows: ['region'],
  columns: ['quarter'],
  values: [{ field: 'sales', aggregation: 'sum', label: 'Sales' }],
};

describe('DomGridRenderer (jsdom)', () => {
  let container: HTMLDivElement;
  let renderer: DomGridRenderer | null = null;

  afterEach(() => {
    renderer?.destroy();
    renderer = null;
    container?.remove();
    vi.restoreAllMocks();
  });

  it('creates spacer with exact totalHeight and limits rendered DOM rows via virtual scrolling', () => {
    container = document.createElement('div');
    document.body.appendChild(container);

    const rowHeight = 40;
    const viewportHeight = 400; // ~9 visible rows after 36px header
    const overscan = 3;
    const totalRows = 1000;

    const engine = new SheetEngine({
      columns,
      data: createDataset(totalRows),
      pivotConfig,
    });

    renderer = new DomGridRenderer({
      container,
      height: viewportHeight,
      rowHeight,
      overscan,
    });

    renderer.render(engine.getRenderModel());

    const scrollContainer = renderer.getScrollContainer();
    const spacer = renderer.getSpacerElement();
    const rowsWrapper = renderer.getRowsWrapperElement();

    expect(scrollContainer.style.overflow).toBe('auto');
    expect(scrollContainer.style.height).toBe(`${viewportHeight}px`);
    expect(spacer.style.height).toBe(`${totalRows * rowHeight}px`);
    expect(rowsWrapper.style.transform).toBe('translateY(0px)');

    // Rendered DOM rows must be far fewer than 1,000
    const renderedRows = rowsWrapper.querySelectorAll('.ns-row');
    expect(renderedRows.length).toBeGreaterThan(0);
    expect(renderedRows.length).toBeLessThan(30);
  });

  it('throttles scroll events with requestAnimationFrame and updates translateY offset', () => {
    container = document.createElement('div');
    document.body.appendChild(container);

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    const engine = new SheetEngine({
      columns,
      data: createDataset(500),
      pivotConfig,
    });

    renderer = new DomGridRenderer({
      container,
      height: 400,
      rowHeight: 40,
      overscan: 2,
    });

    renderer.render(engine.getRenderModel());

    const scrollContainer = renderer.getScrollContainer();
    const rowsWrapper = renderer.getRowsWrapperElement();

    // Dispatch multiple scroll events before RAF fires -> only 1 RAF should be scheduled
    scrollContainer.scrollTop = 2000;
    scrollContainer.dispatchEvent(new Event('scroll'));
    scrollContainer.scrollTop = 4000;
    scrollContainer.dispatchEvent(new Event('scroll'));

    expect(rafCallbacks).toHaveLength(1);

    // Trigger RAF
    rafCallbacks[0]!(16);

    // At scrollTop = 4000, rowHeight = 40 -> rawStart = 100, startIndex = 98, offsetY = 3920px
    expect(rowsWrapper.style.transform).toBe('translateY(3920px)');
    const firstRow = rowsWrapper.querySelector('.ns-row') as HTMLElement | null;
    expect(firstRow?.dataset.rowIndex).toBe('98');
  });

  it('supports inline double-click editing in normal mode and enforces read-only in pivot mode', () => {
    container = document.createElement('div');
    document.body.appendChild(container);

    const onCellEdit = vi.fn();
    const engine = new SheetEngine({
      columns,
      data: createDataset(10),
      pivotConfig,
    });

    renderer = new DomGridRenderer({
      container,
      height: 360,
      rowHeight: 36,
      onCellEdit: (sourceIndex, colKey, val) => {
        onCellEdit(sourceIndex, colKey, val);
        engine.updateCell(sourceIndex, colKey, val);
      },
    });

    // 1. Normal mode: double-clicking an editable cell opens inline editor
    renderer.render(engine.getRenderModel());
    const salesCell = container.querySelector(
      '.ns-row[data-row-index="0"] .ns-cell[data-column-key="sales"]'
    ) as HTMLDivElement;
    expect(salesCell).not.toBeNull();

    salesCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const editor = salesCell.querySelector('input.ns-cell-editor') as HTMLInputElement | null;
    expect(editor).not.toBeNull();

    editor!.value = '999';
    editor!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(onCellEdit).toHaveBeenCalledWith(0, 'sales', 999);
    expect(engine.getData()[0]!['sales']).toBe(999);

    // 2. Pivot mode: automatically read-only, double-clicking does not open an editor
    onCellEdit.mockClear();
    engine.setMode('pivot');
    renderer.render(engine.getRenderModel());

    const rootEl = container.querySelector('.ns-root') as HTMLElement;
    expect(rootEl.dataset.readonly).toBe('true');

    const pivotCell = container.querySelector('.ns-row .ns-cell') as HTMLDivElement;
    expect(pivotCell).not.toBeNull();
    expect(pivotCell.getAttribute('aria-readonly')).toBe('true');

    pivotCell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(container.querySelector('input.ns-cell-editor')).toBeNull();
    expect(onCellEdit).not.toHaveBeenCalled();
  });

  it('reorders columns via header drag-and-drop in normal mode and disables it in pivot mode', () => {
    container = document.createElement('div');
    document.body.appendChild(container);

    const onColumnReorder = vi.fn();
    const engine = new SheetEngine({
      columns,
      data: createDataset(5),
      pivotConfig,
    });

    renderer = new DomGridRenderer({
      container,
      height: 300,
      rowHeight: 36,
      onColumnReorder: (from, to) => {
        onColumnReorder(from, to);
        engine.moveColumn(from, to);
        renderer?.render(engine.getRenderModel());
      },
    });

    renderer.render(engine.getRenderModel());

    const headers = () =>
      Array.from(
        container.querySelectorAll('th.ns-header-cell')
      ) as HTMLTableCellElement[];

    expect(headers().map((h) => h.dataset.columnKey)).toEqual([
      'id',
      'region',
      'quarter',
      'sales',
    ]);
    expect(headers()[3]!.draggable).toBe(true);

    // Drag 'sales' (index 3) onto 'region' (index 1)
    const store = new Map<string, string>();
    const dt = {
      effectAllowed: 'all',
      dropEffect: 'move',
      setData: (k: string, v: string) => store.set(k, v),
      getData: (k: string) => store.get(k) ?? '',
    };
    const fireDrag = (el: Element, type: string) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'dataTransfer', { value: dt });
      el.dispatchEvent(ev);
    };

    fireDrag(headers()[3]!, 'dragstart');
    fireDrag(headers()[1]!, 'dragover');
    expect(headers()[1]!.classList.contains('ns-header-cell--dragover-left')).toBe(true);
    fireDrag(headers()[1]!, 'drop');

    expect(onColumnReorder).toHaveBeenCalledWith(3, 1);
    expect(headers().map((h) => h.dataset.columnKey)).toEqual([
      'id',
      'sales',
      'region',
      'quarter',
    ]);

    // In pivot mode, headers must NOT be draggable
    engine.setMode('pivot');
    renderer.render(engine.getRenderModel());
    expect(headers().every((h) => !h.draggable)).toBe(true);
  });
});
