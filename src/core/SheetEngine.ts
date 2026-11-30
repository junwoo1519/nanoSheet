import type {
  CellEditPayload,
  CellValue,
  ColumnDef,
  ColumnOrderChangePayload,
  DataRow,
  EventListener,
  FilterRule,
  GridRow,
  HeaderNode,
  LeafColumn,
  PivotConfig,
  RenderModel,
  SheetEngineOptions,
  SheetEventType,
  SheetMode,
  SheetStateSnapshot,
  SortConfig,
  StateListener,
  Unsubscribe,
} from '../types';
import { PivotEngine } from './PivotEngine.js';

const DEFAULT_COL_WIDTH = 120;

function compareCellValues(a: CellValue, b: CellValue): number {
  const aEmpty = a === null || a === undefined || a === '';
  const bEmpty = b === null || b === undefined || b === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  if (typeof a === 'number' && typeof b === 'number') {
    return a - b;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b);
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true });
}

function matchesFilters(row: DataRow, filters: ReadonlyArray<FilterRule>): boolean {
  for (const rule of filters) {
    const val = row[rule.columnKey];
    if (rule.predicate) {
      if (!rule.predicate(val, row)) return false;
    } else if (rule.value !== undefined && rule.value !== '') {
      const target = String(val ?? '').toLowerCase();
      if (!target.includes(rule.value.toLowerCase())) {
        return false;
      }
    }
  }
  return true;
}

export class SheetEngine {
  private columns: ColumnDef[];
  private rawData: DataRow[];
  private mode: SheetMode;
  private pivotConfig: PivotConfig | null;
  private sort: SortConfig | null;
  private filters: FilterRule[];
  private renderModel: RenderModel;

  private readonly stateListeners = new Set<StateListener>();
  private readonly eventListeners = new Map<SheetEventType, Set<EventListener>>();

  constructor(options: SheetEngineOptions) {
    this.columns = options.columns.map((c) => ({ ...c }));
    this.rawData = (options.data ?? []).map((row) => ({ ...row }));
    this.mode = options.mode ?? 'normal';
    this.pivotConfig = options.pivotConfig
      ? {
          rows: [...options.pivotConfig.rows],
          columns: [...options.pivotConfig.columns],
          values: options.pivotConfig.values.map((v) => ({ ...v })),
          missingLabel: options.pivotConfig.missingLabel,
        }
      : null;
    this.sort = options.sort ? { ...options.sort } : null;
    this.filters = options.filters ? options.filters.map((f) => ({ ...f })) : [];
    this.renderModel = this.computeRenderModel();
  }

  public getState(): SheetStateSnapshot {
    return {
      mode: this.mode,
      renderModel: this.renderModel,
      sort: this.sort ? { ...this.sort } : null,
      filters: this.filters,
      pivotConfig: this.pivotConfig,
      totalRawRows: this.rawData.length,
    };
  }

  public getRenderModel(): RenderModel {
    return this.renderModel;
  }

  public getMode(): SheetMode {
    return this.mode;
  }

  public getData(): ReadonlyArray<DataRow> {
    return this.rawData;
  }

  public getColumns(): ReadonlyArray<ColumnDef> {
    return this.columns;
  }

  public getPivotConfig(): PivotConfig | null {
    return this.pivotConfig;
  }

  public setMode(mode: SheetMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.recompute();
    this.emit('modeChange', mode);
    this.notifyState();
  }

  public setData(data: DataRow[]): void {
    this.rawData = data.map((row) => ({ ...row }));
    this.recompute();
    this.emit('dataChange', this.rawData);
    this.notifyState();
  }

  public setColumns(columns: ColumnDef[]): void {
    this.columns = columns.map((c) => ({ ...c }));
    this.recompute();
    this.notifyState();
  }

  public moveColumn(from: number | string, to: number | string): boolean {
    const fromIndex =
      typeof from === 'number'
        ? from
        : this.columns.findIndex((c) => c.key === from);
    const toIndex =
      typeof to === 'number'
        ? to
        : this.columns.findIndex((c) => c.key === to);

    if (
      fromIndex < 0 ||
      fromIndex >= this.columns.length ||
      toIndex < 0 ||
      toIndex >= this.columns.length ||
      fromIndex === toIndex
    ) {
      return false;
    }

    const [moved] = this.columns.splice(fromIndex, 1);
    if (!moved) return false;
    this.columns.splice(toIndex, 0, moved);

    this.recompute();

    const payload: ColumnOrderChangePayload = {
      fromIndex,
      toIndex,
      columnKey: moved.key,
      columns: this.columns.map((c) => ({ ...c })),
    };
    this.emit('columnOrderChange', payload);
    this.notifyState();
    return true;
  }

  public setPivotConfig(config: PivotConfig): void {
    this.pivotConfig = {
      rows: [...config.rows],
      columns: [...config.columns],
      values: config.values.map((v) => ({ ...v })),
      missingLabel: config.missingLabel,
    };
    if (this.mode === 'pivot') {
      this.recompute();
      this.notifyState();
    }
  }

  public setSort(sort: SortConfig | null): void {
    this.sort = sort ? { ...sort } : null;
    this.recompute();
    this.emit('sortChange', this.sort);
    this.notifyState();
  }

  public toggleSort(columnKey: string): void {
    if (!this.sort || this.sort.columnKey !== columnKey) {
      this.setSort({ columnKey, direction: 'asc' });
    } else if (this.sort.direction === 'asc') {
      this.setSort({ columnKey, direction: 'desc' });
    } else {
      this.setSort(null);
    }
  }

  public setFilters(filters: FilterRule[]): void {
    this.filters = filters.map((f) => ({ ...f }));
    this.recompute();
    this.emit('filterChange', this.filters);
    this.notifyState();
  }

  public clearFilters(): void {
    if (this.filters.length === 0) return;
    this.setFilters([]);
  }

  public updateCell(
    sourceIndex: number,
    columnKey: string,
    newValue: CellValue
  ): boolean {
    if (this.mode === 'pivot') {
      return false;
    }

    const targetRow = this.rawData[sourceIndex];
    if (!targetRow) {
      return false;
    }

    const colDef = this.columns.find((c) => c.key === columnKey);
    if (colDef && colDef.editable === false) {
      return false;
    }

    const oldValue = targetRow[columnKey];
    if (oldValue === newValue) {
      return false;
    }

    targetRow[columnKey] = newValue;
    this.recompute();

    const payload: CellEditPayload = {
      sourceIndex,
      columnKey,
      oldValue,
      newValue,
    };
    this.emit('cellEdit', payload);
    this.notifyState();
    return true;
  }

  public subscribe(listener: StateListener): Unsubscribe {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  public on<T = unknown>(
    event: SheetEventType,
    listener: EventListener<T>
  ): Unsubscribe {
    let listeners = this.eventListeners.get(event);
    if (!listeners) {
      listeners = new Set<EventListener>();
      this.eventListeners.set(event, listeners);
    }
    const wrapped = listener as EventListener;
    listeners.add(wrapped);
    return () => {
      listeners?.delete(wrapped);
    };
  }

  private recompute(): void {
    this.renderModel = this.computeRenderModel();
  }

  private computeRenderModel(): RenderModel {
    if (this.mode === 'pivot' && this.pivotConfig) {
      const filtered =
        this.filters.length > 0
          ? this.rawData.filter((row) => matchesFilters(row, this.filters))
          : this.rawData;

      const model = PivotEngine.compute(filtered, this.pivotConfig, this.columns);
      if (this.sort) {
        const sortKey = this.sort.columnKey;
        const hasCol = model.leafColumns.some((c) => c.key === sortKey);
        if (hasCol) {
          const factor = this.sort.direction === 'asc' ? 1 : -1;
          model.rows.sort(
            (a, b) => compareCellValues(a.cells[sortKey], b.cells[sortKey]) * factor
          );
          model.rows.forEach((r, idx) => {
            r.rowIndex = idx;
          });
          model.sort = { ...this.sort };
        }
      }
      return model;
    }

    return this.computeNormalModel();
  }

  private computeNormalModel(): RenderModel {
    const headers: HeaderNode[] = [];
    const leafColumns: LeafColumn[] = [];

    for (let i = 0; i < this.columns.length; i++) {
      const col = this.columns[i];
      if (!col) continue;
      const width = col.width ?? DEFAULT_COL_WIDTH;
      const align = col.align ?? 'left';

      headers.push({
        id: `hdr_${i}_${col.key}`,
        label: col.label,
        key: col.key,
        colSpan: 1,
        rowSpan: 1,
        depth: 0,
        width,
        align,
        sortable: true,
      });

      leafColumns.push({
        key: col.key,
        label: col.label,
        width,
        align,
        editable: col.editable !== false,
        formatter: col.formatter,
      });
    }

    const indexedRows: Array<{ row: DataRow; sourceIndex: number }> = [];
    for (let i = 0; i < this.rawData.length; i++) {
      const row = this.rawData[i];
      if (!row) continue;
      if (this.filters.length === 0 || matchesFilters(row, this.filters)) {
        indexedRows.push({ row, sourceIndex: i });
      }
    }

    let appliedSort: SortConfig | null = null;
    if (this.sort) {
      const sortKey = this.sort.columnKey;
      const hasCol = this.columns.some((c) => c.key === sortKey);
      if (hasCol) {
        const factor = this.sort.direction === 'asc' ? 1 : -1;
        indexedRows.sort(
          (a, b) => compareCellValues(a.row[sortKey], b.row[sortKey]) * factor
        );
        appliedSort = { ...this.sort };
      }
    }

    const rows: GridRow[] = indexedRows.map(({ row, sourceIndex }, idx) => ({
      id: `row_${sourceIndex}`,
      rowIndex: idx,
      sourceIndex,
      cells: { ...row },
    }));

    return {
      mode: 'normal',
      readonly: false,
      headers,
      headerRows: [headers],
      leafColumns,
      rows,
      sort: appliedSort,
    };
  }

  private emit(event: SheetEventType, payload: unknown): void {
    const listeners = this.eventListeners.get(event);
    if (!listeners) return;
    for (const listener of listeners) {
      listener(payload);
    }
  }

  private notifyState(): void {
    const snapshot = this.getState();
    this.emit('change', snapshot);
    for (const listener of this.stateListeners) {
      listener(snapshot);
    }
  }
}
