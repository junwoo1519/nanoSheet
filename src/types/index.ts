export type CellValue = string | number | boolean | null | undefined;

export type DataRow = Record<string, CellValue>;

export type SheetMode = 'normal' | 'pivot';

export type SortDirection = 'asc' | 'desc';

export type AggregationType = 'sum' | 'avg' | 'count' | 'min' | 'max';

export type CellAlign = 'left' | 'center' | 'right';

export interface ColumnDef {
  key: string;
  label: string;
  width?: number;
  align?: CellAlign;
  editable?: boolean;
  formatter?: (value: CellValue, row: GridRow) => string;
}

export interface SortConfig {
  columnKey: string;
  direction: SortDirection;
}

export interface FilterRule {
  columnKey: string;
  value?: string;
  predicate?: (value: CellValue, row: DataRow) => boolean;
}

export interface PivotValueConfig {
  field: string;
  aggregation: AggregationType;
  label?: string;
  width?: number;
  align?: CellAlign;
  formatter?: (value: CellValue, row: GridRow) => string;
}

export interface PivotConfig {
  rows: string[];
  columns: string[];
  values: PivotValueConfig[];
  missingLabel?: string;
}

export interface HeaderNode {
  id: string;
  label: string;
  key?: string;
  colSpan: number;
  rowSpan: number;
  depth: number;
  width?: number;
  align?: CellAlign;
  sortable?: boolean;
  children?: HeaderNode[];
}

export interface LeafColumn {
  key: string;
  label: string;
  width: number;
  align: CellAlign;
  editable: boolean;
  isRowHeader?: boolean;
  formatter?: (value: CellValue, row: GridRow) => string;
}

export interface GridRow {
  id: string;
  rowIndex: number;
  sourceIndex?: number;
  cells: Record<string, CellValue>;
  isSummary?: boolean;
}

export interface RenderModel {
  mode: SheetMode;
  readonly: boolean;
  headers: HeaderNode[];
  headerRows: HeaderNode[][];
  leafColumns: LeafColumn[];
  rows: GridRow[];
  sort: SortConfig | null;
}

export interface VirtualScrollInput {
  totalRows: number;
  rowHeight: number;
  viewportHeight: number;
  scrollTop: number;
  overscan?: number;
}

export interface VirtualScrollResult {
  startIndex: number;
  endIndex: number;
  offsetY: number;
  totalHeight: number;
}

export interface CellEditPayload {
  sourceIndex: number;
  columnKey: string;
  oldValue: CellValue;
  newValue: CellValue;
}

export interface ColumnOrderChangePayload {
  fromIndex: number;
  toIndex: number;
  columnKey: string;
  columns: ReadonlyArray<ColumnDef>;
}

export interface SheetStateSnapshot {
  mode: SheetMode;
  renderModel: RenderModel;
  sort: SortConfig | null;
  filters: ReadonlyArray<FilterRule>;
  pivotConfig: PivotConfig | null;
  totalRawRows: number;
}

export type SheetEventType =
  | 'change'
  | 'modeChange'
  | 'cellEdit'
  | 'sortChange'
  | 'filterChange'
  | 'dataChange'
  | 'columnOrderChange';

export type StateListener = (snapshot: SheetStateSnapshot) => void;

export type EventListener<T = unknown> = (payload: T) => void;

export type Unsubscribe = () => void;

export interface SheetEngineOptions {
  columns: ColumnDef[];
  data?: DataRow[];
  mode?: SheetMode;
  pivotConfig?: PivotConfig;
  sort?: SortConfig | null;
  filters?: FilterRule[];
}
