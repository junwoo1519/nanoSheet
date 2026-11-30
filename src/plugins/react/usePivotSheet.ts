import { useCallback, useEffect, useRef, type RefObject } from 'react';
import {
  DomGridRenderer,
  SheetEngine,
  type CellEditPayload,
  type ColumnDef,
  type ColumnOrderChangePayload,
  type DataRow,
  type FilterRule,
  type PivotConfig,
  type SheetMode,
  type SortConfig,
} from 'nanosheet';
import { PivotConfigurator } from 'nanosheet/configurator';
import { downloadCsv, type CsvExportOptions } from 'nanosheet/exporter';

export interface UsePivotSheetOptions {
  columns: ColumnDef[];
  data: DataRow[];
  mode?: SheetMode;
  pivotConfig?: PivotConfig;
  sort?: SortConfig | null;
  filters?: FilterRule[];
  showConfigurator?: boolean;
  autoSwitchMode?: boolean;
  height?: number;
  rowHeight?: number;
  headerRowHeight?: number;
  overscan?: number;
  enableColumnReorder?: boolean;
  onCellChange?: (payload: CellEditPayload) => void;
  onModeChange?: (mode: SheetMode) => void;
  onConfigChange?: (config: PivotConfig) => void;
  onColumnOrderChange?: (payload: ColumnOrderChangePayload) => void;
}

export interface UsePivotSheetReturn {
  gridContainerRef: RefObject<HTMLDivElement>;
  configuratorContainerRef: RefObject<HTMLDivElement>;
  engineRef: RefObject<SheetEngine>;
  setMode: (mode: SheetMode) => void;
  exportCsv: (filename?: string, options?: CsvExportOptions) => void;
}

export function usePivotSheet(options: UsePivotSheetOptions): UsePivotSheetReturn {
  const {
    columns,
    data,
    mode = 'normal',
    pivotConfig,
    sort,
    filters,
    showConfigurator = false,
    autoSwitchMode = true,
    height,
    rowHeight,
    headerRowHeight,
    overscan,
    enableColumnReorder = true,
    onCellChange,
    onModeChange,
    onConfigChange,
    onColumnOrderChange,
  } = options;

  const gridContainerRef = useRef<HTMLDivElement>(null);
  const configuratorContainerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<SheetEngine | null>(null);
  const rendererRef = useRef<DomGridRenderer | null>(null);
  const configuratorRef = useRef<PivotConfigurator | null>(null);

  // Stabilize callbacks via refs to avoid remounts or loops on inline handlers
  const onCellChangeRef = useRef(onCellChange);
  onCellChangeRef.current = onCellChange;

  const onModeChangeRef = useRef(onModeChange);
  onModeChangeRef.current = onModeChange;

  const onConfigChangeRef = useRef(onConfigChange);
  onConfigChangeRef.current = onConfigChange;

  const onColumnOrderChangeRef = useRef(onColumnOrderChange);
  onColumnOrderChangeRef.current = onColumnOrderChange;

  // Keep latest initial props readable from mount effect without re-running it
  const latestInitRef = useRef({
    columns,
    data,
    mode,
    pivotConfig,
    sort,
    filters,
  });
  latestInitRef.current = { columns, data, mode, pivotConfig, sort, filters };

  // Track last synced prop references to avoid redundant engine calls on mount
  const syncedDataRef = useRef<DataRow[] | undefined>(undefined);
  const syncedColumnsRef = useRef<ColumnDef[] | undefined>(undefined);
  const syncedModeRef = useRef<SheetMode | undefined>(undefined);
  const syncedPivotConfigRef = useRef<PivotConfig | undefined>(undefined);
  const syncedSortRef = useRef<SortConfig | null | undefined>(undefined);
  const syncedFiltersRef = useRef<FilterRule[] | undefined>(undefined);

  // Mount SheetEngine + DomGridRenderer strictly inside useEffect (SSR-safe & StrictMode-safe)
  useEffect(() => {
    const gridContainer = gridContainerRef.current;
    if (!gridContainer) return;

    const init = latestInitRef.current;
    const engine = new SheetEngine({
      columns: init.columns,
      data: init.data,
      mode: init.mode,
      pivotConfig: init.pivotConfig,
      sort: init.sort,
      filters: init.filters,
    });
    engineRef.current = engine;

    syncedDataRef.current = init.data;
    syncedColumnsRef.current = init.columns;
    syncedModeRef.current = init.mode;
    syncedPivotConfigRef.current = init.pivotConfig;
    syncedSortRef.current = init.sort;
    syncedFiltersRef.current = init.filters;

    const renderer = new DomGridRenderer({
      container: gridContainer,
      height,
      rowHeight,
      headerRowHeight,
      overscan,
      enableColumnReorder,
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
    rendererRef.current = renderer;

    let lastConfigSerialized = JSON.stringify(engine.getPivotConfig());

    const unsubState = engine.subscribe((snapshot) => {
      renderer.render(snapshot.renderModel);

      if (snapshot.pivotConfig) {
        const nextSerialized = JSON.stringify(snapshot.pivotConfig);
        if (nextSerialized !== lastConfigSerialized) {
          lastConfigSerialized = nextSerialized;
          onConfigChangeRef.current?.(snapshot.pivotConfig);
        }
      }
    });

    const unsubEdit = engine.on<CellEditPayload>('cellEdit', (payload) => {
      onCellChangeRef.current?.(payload);
    });

    const unsubMode = engine.on<SheetMode>('modeChange', (nextMode) => {
      onModeChangeRef.current?.(nextMode);
    });

    const unsubColumnOrder = engine.on<ColumnOrderChangePayload>(
      'columnOrderChange',
      (payload) => {
        onColumnOrderChangeRef.current?.(payload);
      }
    );

    renderer.render(engine.getRenderModel());

    return () => {
      unsubState();
      unsubEdit();
      unsubMode();
      unsubColumnOrder();
      configuratorRef.current?.destroy();
      configuratorRef.current = null;
      renderer.destroy();
      rendererRef.current = null;
      engineRef.current = null;
    };
  }, [height, rowHeight, headerRowHeight, overscan, enableColumnReorder]);

  // Mount/unmount optional PivotConfigurator independently without remounting the grid
  useEffect(() => {
    const engine = engineRef.current;
    const cfgContainer = configuratorContainerRef.current;

    if (!showConfigurator || !engine || !cfgContainer) {
      configuratorRef.current?.destroy();
      configuratorRef.current = null;
      return;
    }

    const configurator = new PivotConfigurator({
      container: cfgContainer,
      engine,
      autoSwitchMode,
    });
    configuratorRef.current = configurator;

    return () => {
      configurator.destroy();
      if (configuratorRef.current === configurator) {
        configuratorRef.current = null;
      }
    };
  }, [showConfigurator, autoSwitchMode, height, rowHeight, headerRowHeight, overscan, enableColumnReorder]);

  // Reactive prop synchronization without remounting DOM containers
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || syncedDataRef.current === data) return;
    syncedDataRef.current = data;
    engine.setData(data);
  }, [data]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || syncedColumnsRef.current === columns) return;
    syncedColumnsRef.current = columns;
    engine.setColumns(columns);
  }, [columns]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || syncedModeRef.current === mode) return;
    syncedModeRef.current = mode;
    if (engine.getMode() !== mode) {
      engine.setMode(mode);
    }
  }, [mode]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !pivotConfig || syncedPivotConfigRef.current === pivotConfig) return;
    syncedPivotConfigRef.current = pivotConfig;
    engine.setPivotConfig(pivotConfig);
  }, [pivotConfig]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || sort === undefined || syncedSortRef.current === sort) return;
    syncedSortRef.current = sort;
    engine.setSort(sort);
  }, [sort]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || filters === undefined || syncedFiltersRef.current === filters) return;
    syncedFiltersRef.current = filters;
    engine.setFilters(filters);
  }, [filters]);

  const setMode = useCallback((nextMode: SheetMode) => {
    engineRef.current?.setMode(nextMode);
  }, []);

  const exportCsv = useCallback((filename?: string, csvOptions?: CsvExportOptions) => {
    const engine = engineRef.current;
    if (!engine) return;
    downloadCsv(engine, filename, csvOptions);
  }, []);

  return {
    gridContainerRef,
    configuratorContainerRef,
    engineRef,
    setMode,
    exportCsv,
  };
}
