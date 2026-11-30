import type { VirtualScrollInput, VirtualScrollResult } from '../types';

const DEFAULT_OVERSCAN = 5;

/**
 * Pure calculation for vertical virtual scrolling window.
 * `endIndex` is exclusive (suitable for `rows.slice(startIndex, endIndex)`).
 */
export function calculateVirtualRange(input: VirtualScrollInput): VirtualScrollResult {
  const {
    totalRows,
    rowHeight,
    viewportHeight,
    scrollTop,
    overscan = DEFAULT_OVERSCAN,
  } = input;

  if (totalRows <= 0 || rowHeight <= 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      offsetY: 0,
      totalHeight: 0,
    };
  }

  const totalHeight = totalRows * rowHeight;
  const safeViewport = Math.max(0, viewportHeight);
  const maxScrollTop = Math.max(0, totalHeight - safeViewport);
  const clampedScrollTop = Math.max(0, Math.min(scrollTop, maxScrollTop));
  const safeOverscan = Math.max(0, Math.floor(overscan));

  const rawStart = Math.floor(clampedScrollTop / rowHeight);
  const visibleCount = safeViewport > 0 ? Math.ceil(safeViewport / rowHeight) : 0;

  const startIndex = Math.max(0, rawStart - safeOverscan);
  const endIndex = Math.min(totalRows, rawStart + visibleCount + safeOverscan);
  const offsetY = startIndex * rowHeight;

  return {
    startIndex,
    endIndex,
    offsetY,
    totalHeight,
  };
}

export class VirtualScroller {
  private rowHeight: number;
  private overscan: number;

  constructor(rowHeight = 36, overscan = DEFAULT_OVERSCAN) {
    this.rowHeight = rowHeight;
    this.overscan = overscan;
  }

  public getRowHeight(): number {
    return this.rowHeight;
  }

  public setRowHeight(rowHeight: number): void {
    this.rowHeight = rowHeight;
  }

  public getOverscan(): number {
    return this.overscan;
  }

  public setOverscan(overscan: number): void {
    this.overscan = overscan;
  }

  public calculate(
    totalRows: number,
    viewportHeight: number,
    scrollTop: number
  ): VirtualScrollResult {
    return calculateVirtualRange({
      totalRows,
      rowHeight: this.rowHeight,
      viewportHeight,
      scrollTop,
      overscan: this.overscan,
    });
  }
}
