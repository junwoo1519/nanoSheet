import { afterEach, describe, expect, it, vi } from 'vitest';
import { SheetEngine } from '../src/core/SheetEngine.js';
import { PivotConfigurator } from '../src/plugins/configurator/index.js';
import {
  downloadCsv,
  escapeCsvField,
  toCsvString,
} from '../src/plugins/exporter/index.js';
import type { ColumnDef, DataRow } from '../src/types/index.js';

const columns: ColumnDef[] = [
  { key: 'region', label: 'Region' },
  { key: 'category', label: 'Category' },
  { key: 'year', label: 'Year' },
  { key: 'quarter', label: 'Quarter' },
  { key: 'sales', label: 'Sales', align: 'right' },
  { key: 'qty', label: 'Qty', align: 'right' },
];

const sampleData: DataRow[] = [
  { region: '서울', category: 'Tech', year: 2024, quarter: 'Q1', sales: 100, qty: 2 },
  { region: '서울', category: 'Tech', year: 2024, quarter: 'Q1', sales: 200, qty: 4 },
  { region: '서울', category: 'Tech', year: 2024, quarter: 'Q2', sales: 150, qty: 3 },
  { region: '부산', category: 'Office', year: 2025, quarter: 'Q1', sales: 300, qty: 5 },
];

function createMockDataTransfer() {
  const store = new Map<string, string>();
  return {
    effectAllowed: 'all',
    dropEffect: 'move',
    setData: (type: string, val: string) => store.set(type, val),
    getData: (type: string) => store.get(type) ?? '',
  };
}

function dispatchDrag(
  target: Element,
  type: 'dragstart' | 'dragover' | 'dragleave' | 'drop' | 'dragend',
  dataTransfer: ReturnType<typeof createMockDataTransfer>
): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  target.dispatchEvent(event);
}

describe('PivotConfigurator Plugin (jsdom)', () => {
  let container: HTMLDivElement;
  let configurator: PivotConfigurator | null = null;

  afterEach(() => {
    configurator?.destroy();
    configurator = null;
    container?.remove();
    vi.restoreAllMocks();
  });

  it('renders 4 drop zones and updates SheetEngine via HTML5 drag & drop, aggregation select, and remove button', () => {
    container = document.createElement('div');
    document.body.appendChild(container);

    const engine = new SheetEngine({
      columns,
      data: sampleData,
      mode: 'normal',
    });

    configurator = new PivotConfigurator({
      container,
      engine,
      autoSwitchMode: true,
    });

    // 4 drop zones exist
    const zones = container.querySelectorAll('.ns-cfg-zone');
    expect(zones).toHaveLength(4);
    expect(Array.from(zones).map((z) => (z as HTMLElement).dataset.zone)).toEqual([
      'available',
      'rows',
      'columns',
      'values',
    ]);

    // All 6 columns listed in Available Fields
    const availableChips = container.querySelectorAll(
      '.ns-cfg-zone[data-zone="available"] .ns-cfg-chip'
    );
    expect(availableChips).toHaveLength(6);

    // 1. Drag 'region' from available -> rows zone (also verify dragover highlight)
    const dt1 = createMockDataTransfer();
    const regionChip = container.querySelector(
      '.ns-cfg-zone[data-zone="available"] .ns-cfg-chip[data-field="region"]'
    )!;
    const rowsZone = container.querySelector('.ns-cfg-zone[data-zone="rows"]')!;

    dispatchDrag(regionChip, 'dragstart', dt1);
    dispatchDrag(rowsZone, 'dragover', dt1);
    expect(rowsZone.classList.contains('ns-cfg-zone--dragover')).toBe(true);
    dispatchDrag(rowsZone, 'drop', dt1);

    expect(engine.getMode()).toBe('pivot');
    expect(engine.getPivotConfig()?.rows).toEqual(['region']);

    // 2. Drag 'quarter' from available -> columns zone
    const dt2 = createMockDataTransfer();
    const quarterChip = container.querySelector(
      '.ns-cfg-zone[data-zone="available"] .ns-cfg-chip[data-field="quarter"]'
    )!;
    const colsZone = container.querySelector('.ns-cfg-zone[data-zone="columns"]')!;
    dispatchDrag(quarterChip, 'dragstart', dt2);
    dispatchDrag(colsZone, 'drop', dt2);

    expect(engine.getPivotConfig()?.columns).toEqual(['quarter']);

    // 3. Drag 'sales' from available -> values zone
    const dt3 = createMockDataTransfer();
    const salesChip = container.querySelector(
      '.ns-cfg-zone[data-zone="available"] .ns-cfg-chip[data-field="sales"]'
    )!;
    const valuesZone = container.querySelector('.ns-cfg-zone[data-zone="values"]')!;
    dispatchDrag(salesChip, 'dragstart', dt3);
    dispatchDrag(valuesZone, 'drop', dt3);

    expect(engine.getPivotConfig()?.values).toHaveLength(1);
    expect(engine.getPivotConfig()?.values[0]?.field).toBe('sales');
    expect(engine.getPivotConfig()?.values[0]?.aggregation).toBe('sum');

    // Verify aggregated sum for 서울/Q1 = 100 + 200 = 300
    let pivotModel = engine.getRenderModel();
    const q1Key = pivotModel.leafColumns[1]!.key;
    let seoulRow = pivotModel.rows.find((r) => r.cells['__row__region'] === '서울');
    expect(seoulRow?.cells[q1Key]).toBe(300);

    // 4. Change aggregation select from 'sum' -> 'avg'
    const aggSelect = container.querySelector(
      '.ns-cfg-zone[data-zone="values"] .ns-cfg-agg-select'
    ) as HTMLSelectElement;
    expect(aggSelect).not.toBeNull();
    aggSelect.value = 'avg';
    aggSelect.dispatchEvent(new Event('change', { bubbles: true }));

    expect(engine.getPivotConfig()?.values[0]?.aggregation).toBe('avg');
    pivotModel = engine.getRenderModel();
    seoulRow = pivotModel.rows.find((r) => r.cells['__row__region'] === '서울');
    expect(seoulRow?.cells[q1Key]).toBe(150);

    // 5. Remove all fields via × buttons -> autoSwitchMode returns to 'normal'
    const removeButtons = () =>
      container.querySelectorAll('.ns-cfg-remove') as NodeListOf<HTMLButtonElement>;

    while (removeButtons().length > 0) {
      removeButtons()[0]!.click();
    }

    expect(engine.getPivotConfig()?.rows).toEqual([]);
    expect(engine.getPivotConfig()?.columns).toEqual([]);
    expect(engine.getPivotConfig()?.values).toEqual([]);
    expect(engine.getMode()).toBe('normal');
  });

  it('supports moving fields between zones and reordering within a zone', () => {
    container = document.createElement('div');
    document.body.appendChild(container);

    const engine = new SheetEngine({
      columns,
      data: sampleData,
      pivotConfig: {
        rows: ['region', 'category'],
        columns: ['year'],
        values: [{ field: 'sales', aggregation: 'sum' }],
      },
    });

    configurator = new PivotConfigurator({
      container,
      engine,
      autoSwitchMode: false,
    });

    // Reorder within rows: drag 'category' (index 1) onto 'region' (index 0)
    const dtReorder = createMockDataTransfer();
    const categoryChip = container.querySelector(
      '.ns-cfg-zone[data-zone="rows"] .ns-cfg-chip[data-field="category"]'
    )!;
    const regionChip = container.querySelector(
      '.ns-cfg-zone[data-zone="rows"] .ns-cfg-chip[data-field="region"]'
    )!;
    dispatchDrag(categoryChip, 'dragstart', dtReorder);
    dispatchDrag(regionChip, 'drop', dtReorder);

    expect(engine.getPivotConfig()?.rows).toEqual(['category', 'region']);
    // autoSwitchMode is false -> stays in 'normal' mode
    expect(engine.getMode()).toBe('normal');

    // Move 'region' from rows -> columns
    const dtMove = createMockDataTransfer();
    const movedRegionChip = container.querySelector(
      '.ns-cfg-zone[data-zone="rows"] .ns-cfg-chip[data-field="region"]'
    )!;
    const colsZone = container.querySelector('.ns-cfg-zone[data-zone="columns"]')!;
    dispatchDrag(movedRegionChip, 'dragstart', dtMove);
    dispatchDrag(colsZone, 'drop', dtMove);

    expect(engine.getPivotConfig()?.rows).toEqual(['category']);
    expect(engine.getPivotConfig()?.columns).toEqual(['year', 'region']);
  });
});

describe('CsvExporter Plugin', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('escapes commas, quotes, and newlines per RFC 4180 and prepends UTF-8 BOM', () => {
    expect(escapeCsvField('plain')).toBe('plain');
    expect(escapeCsvField('a,b')).toBe('"a,b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField('line1\nline2')).toBe('"line1\nline2"');
    expect(escapeCsvField(null)).toBe('');

    const engine = new SheetEngine({
      columns: [
        { key: 'name', label: '이름, "부서"' },
        { key: 'note', label: '비고' },
        { key: 'amount', label: '금액' },
      ],
      data: [
        { name: '김철수, 영업팀', note: '첫줄\n둘째줄 "강조"', amount: 1500 },
        { name: '이영희', note: null, amount: 2500 },
      ],
    });

    const csvWithBom = toCsvString(engine);
    expect(csvWithBom.startsWith('\uFEFF')).toBe(true);

    const csvNoBom = toCsvString(engine, { includeBom: false, lineEnding: '\n' });
    expect(csvNoBom.startsWith('\uFEFF')).toBe(false);
    expect(csvNoBom).toBe(
      [
        '"이름, ""부서""",비고,금액',
        '"김철수, 영업팀","첫줄\n둘째줄 ""강조""",1500',
        '이영희,,2500',
      ].join('\n')
    );
  });

  it('serializes multi-level pivot headers and aggregated rows accurately', () => {
    const engine = new SheetEngine({
      columns,
      data: sampleData,
      mode: 'pivot',
      pivotConfig: {
        rows: ['region', 'category'],
        columns: ['year', 'quarter'],
        values: [
          { field: 'sales', aggregation: 'sum', label: 'Sales' },
          { field: 'qty', aggregation: 'avg', label: 'Avg Qty' },
        ],
      },
    });

    const csv = toCsvString(engine, { includeBom: false, lineEnding: '\n' });
    const lines = csv.split('\n');

    // 3 header levels + 2 pivot rows (부산/Office, 서울/Tech)
    expect(lines).toHaveLength(5);

    // Level 0: Region, Category, 2024 (colSpan 4), 2025 (colSpan 2)
    expect(lines[0]).toBe('Region,Category,2024,,,,2025,');
    // Level 1: empty under rowSpan=3 headers, then Q1 (colSpan 2), Q2 (colSpan 2), Q1 (colSpan 2)
    expect(lines[1]).toBe(',,Q1,,Q2,,Q1,');
    // Level 2: measure labels aligned above data columns
    expect(lines[2]).toBe(',,Sales,Avg Qty,Sales,Avg Qty,Sales,Avg Qty');

    // Data rows: 부산 comes before 서울 (localeCompare)
    expect(lines[3]).toBe('부산,Office,,,,,300,5');
    expect(lines[4]).toBe('서울,Tech,300,3,150,3,,');
  });

  it('triggers browser file download with UTF-8 BOM CSV blob', () => {
    const engine = new SheetEngine({
      columns: [{ key: 'a', label: 'A' }],
      data: [{ a: '테스트' }],
    });

    const createObjectURL = vi.fn(() => 'blob:mock-url');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    downloadCsv(engine, 'report');

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blobArg = (createObjectURL.mock.calls[0] as unknown[] | undefined)?.[0];
    expect(blobArg).toBeInstanceOf(Blob);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');

    vi.unstubAllGlobals();
  });
});
