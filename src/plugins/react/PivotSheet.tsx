import { forwardRef, useImperativeHandle, type CSSProperties } from 'react';
import type { SheetEngine, SheetMode } from 'nanosheet';
import type { CsvExportOptions } from 'nanosheet/exporter';
import { usePivotSheet, type UsePivotSheetOptions } from './usePivotSheet.js';

export interface PivotSheetProps extends UsePivotSheetOptions {
  className?: string;
  style?: CSSProperties;
  configuratorClassName?: string;
  gridClassName?: string;
}

export interface PivotSheetHandle {
  getEngine: () => SheetEngine | null;
  setMode: (mode: SheetMode) => void;
  exportCsv: (filename?: string, options?: CsvExportOptions) => void;
}

export const PivotSheet = forwardRef<PivotSheetHandle, PivotSheetProps>(
  function PivotSheet(props, ref) {
    const {
      className,
      style,
      configuratorClassName,
      gridClassName,
      showConfigurator = false,
      ...hookOptions
    } = props;

    const {
      gridContainerRef,
      configuratorContainerRef,
      engineRef,
      setMode,
      exportCsv,
    } = usePivotSheet({
      ...hookOptions,
      showConfigurator,
    });

    useImperativeHandle(
      ref,
      () => ({
        getEngine: () => engineRef.current,
        setMode,
        exportCsv,
      }),
      [engineRef, setMode, exportCsv]
    );

    return (
      <div className={className} style={style}>
        {showConfigurator ? (
          <div
            ref={configuratorContainerRef}
            className={configuratorClassName}
            style={{ marginBottom: 12 }}
          />
        ) : null}
        <div ref={gridContainerRef} className={gridClassName} />
      </div>
    );
  }
);

PivotSheet.displayName = 'PivotSheet';
