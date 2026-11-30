import React, { createRef } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ColumnDef, DataRow, PivotConfig } from 'nanosheet';
import {
  PivotSheet,
  usePivotSheet,
  type PivotSheetHandle,
} from 'nanosheet/react';

const columns: ColumnDef[] = [
  { key: 'id', label: 'ID', width: 80, editable: false },
  { key: 'region', label: 'Region', width: 120 },
  { key: 'quarter', label: 'Quarter', width: 100 },
  { key: 'sales', label: 'Sales', width: 120, align: 'right' },
];

const initialData: DataRow[] = [
  { id: 1, region: 'Seoul', quarter: 'Q1', sales: 100 },
  { id: 2, region: 'Seoul', quarter: 'Q2', sales: 200 },
  { id: 3, region: 'Busan', quarter: 'Q1', sales: 300 },
];

const pivotConfig: PivotConfig = {
  rows: ['region'],
  columns: ['quarter'],
  values: [{ field: 'sales', aggregation: 'sum', label: 'Sales' }],
};

describe('React Wrapper Plugin (PivotSheet & usePivotSheet)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('defends against React.StrictMode double mount with zero duplicate grids or panels', () => {
    const { container } = render(
      <React.StrictMode>
        <PivotSheet
          columns={columns}
          data={initialData}
          pivotConfig={pivotConfig}
          showConfigurator={true}
          height={360}
        />
      </React.StrictMode>
    );

    expect(container.querySelectorAll('.ns-root')).toHaveLength(1);
    expect(container.querySelectorAll('.ns-cfg-panel')).toHaveLength(1);
    expect(container.querySelectorAll('.ns-row')).toHaveLength(3);
  });

  it('calls destroy() on unmount and empties mounted DOM containers completely', () => {
    const { container, unmount } = render(
      <React.StrictMode>
        <PivotSheet
          columns={columns}
          data={initialData}
          pivotConfig={pivotConfig}
          showConfigurator={true}
          height={360}
        />
      </React.StrictMode>
    );

    const gridRoot = container.querySelector('.ns-root');
    const cfgPanel = container.querySelector('.ns-cfg-panel');
    expect(gridRoot).not.toBeNull();
    expect(cfgPanel).not.toBeNull();

    const gridWrapper = gridRoot!.parentElement!;
    const cfgWrapper = cfgPanel!.parentElement!;

    unmount();

    expect(gridWrapper.innerHTML).toBe('');
    expect(cfgWrapper.innerHTML).toBe('');
  });

  it('updates data and mode reactively without remounting the grid DOM container', () => {
    const onModeChange = vi.fn();
    const { container, rerender } = render(
      <PivotSheet
        columns={columns}
        data={initialData}
        mode="normal"
        pivotConfig={pivotConfig}
        height={360}
        onModeChange={(m) => onModeChange(m)}
      />
    );

    const initialRootEl = container.querySelector('.ns-root');
    expect(initialRootEl).not.toBeNull();
    expect(container.querySelectorAll('.ns-row')).toHaveLength(3);

    // Update data prop + pass a brand-new inline callback arrow function
    const nextData: DataRow[] = [
      ...initialData,
      { id: 4, region: 'Incheon', quarter: 'Q2', sales: 400 },
    ];
    rerender(
      <PivotSheet
        columns={columns}
        data={nextData}
        mode="normal"
        pivotConfig={pivotConfig}
        height={360}
        onModeChange={(m) => onModeChange(m)}
      />
    );

    // Same .ns-root DOM element instance (no remount) with updated row count
    expect(container.querySelector('.ns-root')).toBe(initialRootEl);
    expect(container.querySelectorAll('.ns-row')).toHaveLength(4);

    // Switch mode prop to 'pivot'
    rerender(
      <PivotSheet
        columns={columns}
        data={nextData}
        mode="pivot"
        pivotConfig={pivotConfig}
        height={360}
        onModeChange={(m) => onModeChange(m)}
      />
    );

    expect(container.querySelector('.ns-root')).toBe(initialRootEl);
    expect((initialRootEl as HTMLElement).dataset.mode).toBe('pivot');
    expect((initialRootEl as HTMLElement).dataset.readonly).toBe('true');
    // 3 unique regions in nextData: Busan, Incheon, Seoul
    expect(container.querySelectorAll('.ns-row')).toHaveLength(3);
    expect(onModeChange).toHaveBeenCalledWith('pivot');
  });

  it('exposes imperative ref handle (getEngine, setMode, exportCsv)', () => {
    const sheetRef = createRef<PivotSheetHandle>();

    const createObjectURL = vi.fn(() => 'blob:react-csv-url');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const { container } = render(
      <PivotSheet
        ref={sheetRef}
        columns={columns}
        data={initialData}
        pivotConfig={pivotConfig}
        height={360}
      />
    );

    const engine = sheetRef.current?.getEngine();
    expect(engine).not.toBeNull();
    expect(engine?.getMode()).toBe('normal');

    act(() => {
      sheetRef.current?.setMode('pivot');
    });

    expect(engine?.getMode()).toBe('pivot');
    expect((container.querySelector('.ns-root') as HTMLElement).dataset.mode).toBe(
      'pivot'
    );

    sheetRef.current?.exportCsv('react-pivot-report');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:react-csv-url');

    vi.unstubAllGlobals();
  });

  it('supports custom layouts via usePivotSheet hook', () => {
    function CustomLayout() {
      const { gridContainerRef, configuratorContainerRef, engineRef } =
        usePivotSheet({
          columns,
          data: initialData,
          pivotConfig,
          showConfigurator: true,
          height: 300,
        });

      return (
        <section data-testid="custom-shell">
          <aside>
            <div ref={configuratorContainerRef} />
          </aside>
          <main>
            <div ref={gridContainerRef} />
          </main>
          <span data-has-engine={String(engineRef.current !== null)} />
        </section>
      );
    }

    const { container } = render(
      <React.StrictMode>
        <CustomLayout />
      </React.StrictMode>
    );

    expect(container.querySelectorAll('.ns-cfg-panel')).toHaveLength(1);
    expect(container.querySelectorAll('.ns-root')).toHaveLength(1);
    expect(container.querySelectorAll('.ns-row')).toHaveLength(3);
  });

  it('reorders columns via header drag-and-drop and notifies onColumnOrderChange without remounting', () => {
    const onColumnOrderChange = vi.fn();
    const { container } = render(
      <PivotSheet
        columns={columns}
        data={initialData}
        height={300}
        onColumnOrderChange={(payload) => onColumnOrderChange(payload)}
      />
    );

    const rootBefore = container.querySelector('.ns-root');
    const getHeaders = () =>
      Array.from(
        container.querySelectorAll('th.ns-header-cell')
      ) as HTMLTableCellElement[];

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

    act(() => {
      fireDrag(getHeaders()[3]!, 'dragstart');
      fireDrag(getHeaders()[0]!, 'drop');
    });

    expect(container.querySelector('.ns-root')).toBe(rootBefore);
    expect(getHeaders().map((h) => h.dataset.columnKey)).toEqual([
      'sales',
      'id',
      'region',
      'quarter',
    ]);
    expect(onColumnOrderChange).toHaveBeenCalledWith(
      expect.objectContaining({
        fromIndex: 3,
        toIndex: 0,
        columnKey: 'sales',
      })
    );
  });
});
