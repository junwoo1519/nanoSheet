import {
  DomGridRenderer,
  SheetEngine,
  type ColumnDef,
  type DataRow,
  type PivotConfig,
} from '../src/index.js';
import { PivotConfigurator } from '../src/plugins/configurator/index.js';
import { downloadCsv } from '../src/plugins/exporter/index.js';

function generateDummyData(count: number): DataRow[] {
  const regions = ['Seoul', 'Busan', 'Incheon', 'Daegu', 'Daejeon'];
  const categories = ['Electronics', 'Furniture', 'Office', 'Software'];
  const years = [2024, 2025];
  const quarters = ['Q1', 'Q2', 'Q3', 'Q4'];

  const rows: DataRow[] = [];
  for (let i = 0; i < count; i++) {
    const region = regions[i % regions.length]!;
    const category = categories[(i * 3) % categories.length]!;
    const year = years[i % years.length]!;
    const quarter = quarters[(i * 5) % quarters.length]!;
    const quantity = (i % 15) + 1;
    const unitPrice = (((i * 37) % 90) + 10) * 100;
    const revenue = quantity * unitPrice;

    rows.push({
      id: i + 1,
      region,
      category,
      year,
      quarter,
      quantity,
      revenue,
    });
  }
  return rows;
}

const columns: ColumnDef[] = [
  { key: 'id', label: 'ID', width: 80, align: 'right', editable: false },
  { key: 'region', label: 'Region', width: 130 },
  { key: 'category', label: 'Category', width: 140 },
  { key: 'year', label: 'Year', width: 90, align: 'center' },
  { key: 'quarter', label: 'Quarter', width: 90, align: 'center' },
  { key: 'quantity', label: 'Qty', width: 90, align: 'right' },
  { key: 'revenue', label: 'Revenue', width: 140, align: 'right' },
];

const initialPivotConfig: PivotConfig = {
  rows: ['region', 'category'],
  columns: ['year', 'quarter'],
  values: [
    { field: 'revenue', aggregation: 'sum', label: 'Revenue (sum)', width: 120 },
    { field: 'quantity', aggregation: 'avg', label: 'Qty (avg)', width: 100 },
  ],
};

const engine = new SheetEngine({
  columns,
  data: generateDummyData(1000),
  mode: 'normal',
  pivotConfig: initialPivotConfig,
});

const configuratorContainer = document.getElementById('configurator-container');
const gridContainer = document.getElementById('grid-container');
const btnNormal = document.getElementById('btn-normal') as HTMLButtonElement | null;
const btnPivot = document.getElementById('btn-pivot') as HTMLButtonElement | null;
const btnExportCsv = document.getElementById('btn-export-csv') as HTMLButtonElement | null;
const filterInput = document.getElementById('filter-region') as HTMLInputElement | null;
const statusMode = document.getElementById('status-mode');
const statusCount = document.getElementById('status-count');

if (configuratorContainer) {
  new PivotConfigurator({
    container: configuratorContainer,
    engine,
    autoSwitchMode: true,
  });
}

if (gridContainer) {
  const renderer = new DomGridRenderer({
    container: gridContainer,
    height: 480,
    rowHeight: 36,
    overscan: 6,
    onCellEdit: (sourceIndex, columnKey, value) => {
      engine.updateCell(sourceIndex, columnKey, value);
    },
    onHeaderClick: (columnKey) => {
      engine.toggleSort(columnKey);
    },
    onColumnReorder: (fromIndex, toIndex) => {
      engine.moveColumn(fromIndex, toIndex);
    },
  });

  const syncUI = (): void => {
    const snapshot = engine.getState();
    renderer.render(snapshot.renderModel);

    btnNormal?.classList.toggle('is-active', snapshot.mode === 'normal');
    btnPivot?.classList.toggle('is-active', snapshot.mode === 'pivot');

    if (statusMode) {
      statusMode.textContent =
        snapshot.mode === 'normal'
          ? 'Mode: normal (Editable — double-click to edit, drag headers to reorder columns, click to sort)'
          : 'Mode: pivot (Read-only — aggregated dynamically from raw data)';
    }
    if (statusCount) {
      statusCount.textContent = `Visible model rows: ${snapshot.renderModel.rows.length.toLocaleString()} (Raw rows: ${snapshot.totalRawRows.toLocaleString()})`;
    }
  };

  engine.subscribe(syncUI);
  syncUI();

  btnNormal?.addEventListener('click', () => {
    engine.setMode('normal');
  });

  btnPivot?.addEventListener('click', () => {
    engine.setMode('pivot');
  });

  btnExportCsv?.addEventListener('click', () => {
    const mode = engine.getMode();
    downloadCsv(engine, `nanosheet-${mode}.csv`);
  });

  filterInput?.addEventListener('input', () => {
    const query = filterInput.value.trim();
    if (query === '') {
      engine.clearFilters();
    } else {
      engine.setFilters([{ columnKey: 'region', value: query }]);
    }
  });
}
