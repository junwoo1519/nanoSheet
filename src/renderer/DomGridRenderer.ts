import './styles.css';
import { VirtualScroller } from '../core/VirtualScroller.js';
import type {
  CellValue,
  GridRow,
  LeafColumn,
  RenderModel,
} from '../types';

export interface DomGridRendererOptions {
  container: HTMLElement;
  height?: number;
  rowHeight?: number;
  headerRowHeight?: number;
  overscan?: number;
  enableColumnReorder?: boolean;
  onCellEdit?: (sourceIndex: number, columnKey: string, value: CellValue) => void;
  onHeaderClick?: (columnKey: string) => void;
  onColumnReorder?: (fromIndex: number, toIndex: number) => void;
}

const DEFAULT_HEIGHT = 480;
const DEFAULT_ROW_HEIGHT = 36;
const DEFAULT_HEADER_ROW_HEIGHT = 36;
const DEFAULT_OVERSCAN = 5;

function formatCellValue(value: CellValue, col: LeafColumn, row: GridRow): string {
  if (col.formatter) {
    return col.formatter(value, row);
  }
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  return String(value);
}

function parseEditedValue(rawInput: string, originalValue: CellValue): CellValue {
  if (typeof originalValue === 'number') {
    const trimmed = rawInput.trim();
    if (trimmed === '') return null;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof originalValue === 'boolean') {
    const lower = rawInput.trim().toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
  }
  return rawInput;
}

export class DomGridRenderer {
  private readonly container: HTMLElement;
  private readonly height: number;
  private readonly rowHeight: number;
  private readonly headerRowHeight: number;
  private readonly enableColumnReorder: boolean;
  private readonly scroller: VirtualScroller;
  private readonly onCellEdit?: (
    sourceIndex: number,
    columnKey: string,
    value: CellValue
  ) => void;
  private readonly onHeaderClick?: (columnKey: string) => void;
  private readonly onColumnReorder?: (fromIndex: number, toIndex: number) => void;

  private readonly rootEl: HTMLDivElement;
  private readonly scrollContainer: HTMLDivElement;
  private readonly headerEl: HTMLDivElement;
  private readonly spacerEl: HTMLDivElement;
  private readonly rowsWrapperEl: HTMLDivElement;

  private model: RenderModel | null = null;
  private totalWidth = 0;
  private lastStartIndex = -1;
  private lastEndIndex = -1;
  private rafId: number | null = null;
  private draggedColIndex: number | null = null;
  private destroyed = false;

  constructor(options: DomGridRendererOptions) {
    this.container = options.container;
    this.height = options.height ?? DEFAULT_HEIGHT;
    this.rowHeight = options.rowHeight ?? DEFAULT_ROW_HEIGHT;
    this.headerRowHeight = options.headerRowHeight ?? DEFAULT_HEADER_ROW_HEIGHT;
    this.enableColumnReorder = options.enableColumnReorder ?? true;
    this.scroller = new VirtualScroller(
      this.rowHeight,
      options.overscan ?? DEFAULT_OVERSCAN
    );
    this.onCellEdit = options.onCellEdit;
    this.onHeaderClick = options.onHeaderClick;
    this.onColumnReorder = options.onColumnReorder;

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'ns-root';

    this.scrollContainer = document.createElement('div');
    this.scrollContainer.className = 'ns-scroll-container';
    this.scrollContainer.style.height = `${this.height}px`;
    this.scrollContainer.style.overflow = 'auto';

    this.headerEl = document.createElement('div');
    this.headerEl.className = 'ns-header';

    this.spacerEl = document.createElement('div');
    this.spacerEl.className = 'ns-body-spacer';

    this.rowsWrapperEl = document.createElement('div');
    this.rowsWrapperEl.className = 'ns-rows-wrapper';

    this.spacerEl.appendChild(this.rowsWrapperEl);
    this.scrollContainer.appendChild(this.headerEl);
    this.scrollContainer.appendChild(this.spacerEl);
    this.rootEl.appendChild(this.scrollContainer);

    this.container.innerHTML = '';
    this.container.appendChild(this.rootEl);

    this.scrollContainer.addEventListener('scroll', this.handleScroll, {
      passive: true,
    });
    this.rowsWrapperEl.addEventListener('dblclick', this.handleCellDblClick);
    this.headerEl.addEventListener('click', this.handleHeaderClick);
    this.headerEl.addEventListener('dragstart', this.handleHeaderDragStart);
    this.headerEl.addEventListener('dragover', this.handleHeaderDragOver);
    this.headerEl.addEventListener('dragleave', this.handleHeaderDragLeave);
    this.headerEl.addEventListener('drop', this.handleHeaderDrop);
    this.headerEl.addEventListener('dragend', this.handleHeaderDragEnd);
  }

  public render(model: RenderModel): void {
    if (this.destroyed) return;
    this.model = model;
    this.totalWidth = model.leafColumns.reduce((sum, col) => sum + col.width, 0);

    this.rootEl.dataset.mode = model.mode;
    this.rootEl.dataset.readonly = String(model.readonly);

    this.renderHeader(model);

    // Reset cached slice window to force full visible re-render on model updates
    this.lastStartIndex = -1;
    this.lastEndIndex = -1;

    const totalHeight = model.rows.length * this.rowHeight;
    if (this.scrollContainer.scrollTop > totalHeight) {
      this.scrollContainer.scrollTop = 0;
    }

    this.renderVisibleRows(true);
  }

  public getScrollContainer(): HTMLDivElement {
    return this.scrollContainer;
  }

  public getSpacerElement(): HTMLDivElement {
    return this.spacerEl;
  }

  public getRowsWrapperElement(): HTMLDivElement {
    return this.rowsWrapperEl;
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.scrollContainer.removeEventListener('scroll', this.handleScroll);
    this.rowsWrapperEl.removeEventListener('dblclick', this.handleCellDblClick);
    this.headerEl.removeEventListener('click', this.handleHeaderClick);
    this.headerEl.removeEventListener('dragstart', this.handleHeaderDragStart);
    this.headerEl.removeEventListener('dragover', this.handleHeaderDragOver);
    this.headerEl.removeEventListener('dragleave', this.handleHeaderDragLeave);
    this.headerEl.removeEventListener('drop', this.handleHeaderDrop);
    this.headerEl.removeEventListener('dragend', this.handleHeaderDragEnd);
    this.rootEl.remove();
    this.container.innerHTML = '';
    this.draggedColIndex = null;
    this.model = null;
  }

  private handleHeaderClick = (event: MouseEvent): void => {
    if (this.destroyed) return;
    const target = event.target as HTMLElement | null;
    const th = target?.closest('th.ns-header-cell--sortable') as HTMLTableCellElement | null;
    const columnKey = th?.dataset.columnKey;
    if (columnKey) {
      this.onHeaderClick?.(columnKey);
    }
  };

  private handleHeaderDragStart = (event: DragEvent): void => {
    if (this.destroyed || !this.model || this.model.mode !== 'normal') return;
    const target = event.target as HTMLElement | null;
    const th = target?.closest('th.ns-header-cell--draggable') as HTMLTableCellElement | null;
    const colIdxStr = th?.dataset.colIndex;
    if (!th || colIdxStr === undefined) return;

    this.draggedColIndex = Number(colIdxStr);
    th.classList.add('ns-header-cell--dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', colIdxStr);
    }
  };

  private handleHeaderDragOver = (event: DragEvent): void => {
    if (this.destroyed || !this.model || this.model.mode !== 'normal') return;
    const target = event.target as HTMLElement | null;
    const th = target?.closest('th.ns-header-cell--draggable') as HTMLTableCellElement | null;
    const colIdxStr = th?.dataset.colIndex;
    if (!th || colIdxStr === undefined) return;

    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }

    this.clearHeaderDragOverClasses();
    const targetIndex = Number(colIdxStr);
    if (this.draggedColIndex !== null && targetIndex === this.draggedColIndex) {
      return;
    }

    const sideClass =
      this.draggedColIndex !== null && targetIndex < this.draggedColIndex
        ? 'ns-header-cell--dragover-left'
        : 'ns-header-cell--dragover-right';
    th.classList.add(sideClass);
  };

  private handleHeaderDragLeave = (event: DragEvent): void => {
    const target = event.target as HTMLElement | null;
    const th = target?.closest('th.ns-header-cell--draggable') as HTMLTableCellElement | null;
    if (!th) return;
    const related = event.relatedTarget as Node | null;
    if (related && th.contains(related)) return;
    th.classList.remove(
      'ns-header-cell--dragover-left',
      'ns-header-cell--dragover-right'
    );
  };

  private handleHeaderDrop = (event: DragEvent): void => {
    if (this.destroyed || !this.model || this.model.mode !== 'normal') return;
    const target = event.target as HTMLElement | null;
    const th = target?.closest('th.ns-header-cell--draggable') as HTMLTableCellElement | null;
    const targetIdxStr = th?.dataset.colIndex;
    if (!th || targetIdxStr === undefined) return;

    event.preventDefault();
    const rawFrom = event.dataTransfer?.getData('text/plain');
    const fromIndex =
      this.draggedColIndex !== null
        ? this.draggedColIndex
        : rawFrom !== undefined && rawFrom !== ''
          ? Number(rawFrom)
          : NaN;
    const toIndex = Number(targetIdxStr);

    this.draggedColIndex = null;
    this.clearHeaderDragClasses();

    if (Number.isInteger(fromIndex) && Number.isInteger(toIndex) && fromIndex !== toIndex) {
      this.onColumnReorder?.(fromIndex, toIndex);
    }
  };

  private handleHeaderDragEnd = (): void => {
    this.draggedColIndex = null;
    this.clearHeaderDragClasses();
  };

  private clearHeaderDragOverClasses(): void {
    const cells = this.headerEl.querySelectorAll('.ns-header-cell');
    cells.forEach((el) => {
      el.classList.remove(
        'ns-header-cell--dragover-left',
        'ns-header-cell--dragover-right'
      );
    });
  }

  private clearHeaderDragClasses(): void {
    const cells = this.headerEl.querySelectorAll('.ns-header-cell');
    cells.forEach((el) => {
      el.classList.remove(
        'ns-header-cell--dragging',
        'ns-header-cell--dragover-left',
        'ns-header-cell--dragover-right'
      );
    });
  }

  private handleScroll = (): void => {
    if (this.destroyed || this.rafId !== null) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      if (!this.destroyed) {
        this.renderVisibleRows(false);
      }
    });
  };

  private renderHeader(model: RenderModel): void {
    this.headerEl.innerHTML = '';
    this.headerEl.style.width = `${this.totalWidth}px`;

    const table = document.createElement('table');
    table.className = 'ns-header-table';
    table.style.width = `${this.totalWidth}px`;

    const colgroup = document.createElement('colgroup');
    for (const col of model.leafColumns) {
      const colEl = document.createElement('col');
      colEl.style.width = `${col.width}px`;
      colgroup.appendChild(colEl);
    }
    table.appendChild(colgroup);

    const thead = document.createElement('thead');
    const canReorder =
      model.mode === 'normal' &&
      this.enableColumnReorder &&
      Boolean(this.onColumnReorder);

    for (const levelNodes of model.headerRows) {
      const tr = document.createElement('tr');
      for (let nodeIdx = 0; nodeIdx < levelNodes.length; nodeIdx++) {
        const node = levelNodes[nodeIdx];
        if (!node) continue;
        const th = document.createElement('th');
        th.className = 'ns-header-cell';
        th.colSpan = node.colSpan;
        th.rowSpan = node.rowSpan;
        th.style.height = `${this.headerRowHeight * node.rowSpan}px`;
        if (node.align) {
          th.style.textAlign = node.align;
        }
        th.title = node.label;
        th.textContent = node.label;

        if (canReorder) {
          th.draggable = true;
          th.dataset.colIndex = String(nodeIdx);
          th.classList.add('ns-header-cell--draggable');
        }

        if (node.sortable && node.key) {
          const sortKey = node.key;
          th.classList.add('ns-header-cell--sortable');
          th.dataset.columnKey = sortKey;

          if (model.sort && model.sort.columnKey === sortKey) {
            const indicator = document.createElement('span');
            indicator.className = 'ns-sort-indicator';
            indicator.textContent = model.sort.direction === 'asc' ? '▲' : '▼';
            th.appendChild(indicator);
          }
        }

        tr.appendChild(th);
      }
      thead.appendChild(tr);
    }

    table.appendChild(thead);
    this.headerEl.appendChild(table);
  }

  private renderVisibleRows(force: boolean): void {
    if (!this.model) return;

    const { rows, leafColumns, readonly } = this.model;
    const totalRows = rows.length;

    const headerHeight =
      this.headerEl.offsetHeight ||
      this.model.headerRows.length * this.headerRowHeight;
    const containerHeight = this.scrollContainer.clientHeight || this.height;
    const viewportHeight = Math.max(this.rowHeight, containerHeight - headerHeight);

    const range = this.scroller.calculate(
      totalRows,
      viewportHeight,
      this.scrollContainer.scrollTop
    );

    this.spacerEl.style.height = `${range.totalHeight}px`;
    this.spacerEl.style.width = `${this.totalWidth}px`;

    if (
      !force &&
      range.startIndex === this.lastStartIndex &&
      range.endIndex === this.lastEndIndex
    ) {
      return;
    }

    this.lastStartIndex = range.startIndex;
    this.lastEndIndex = range.endIndex;

    this.rowsWrapperEl.style.transform = `translateY(${range.offsetY}px)`;
    this.rowsWrapperEl.style.width = `${this.totalWidth}px`;

    if (totalRows === 0) {
      this.rowsWrapperEl.innerHTML = '<div class="ns-empty-state">No data</div>';
      return;
    }

    const fragment = document.createDocumentFragment();

    for (let idx = range.startIndex; idx < range.endIndex; idx++) {
      const row = rows[idx];
      if (!row) continue;

      const rowEl = document.createElement('div');
      rowEl.className = 'ns-row';
      rowEl.style.height = `${this.rowHeight}px`;
      rowEl.dataset.rowIndex = String(row.rowIndex);
      if (row.sourceIndex !== undefined) {
        rowEl.dataset.sourceIndex = String(row.sourceIndex);
      }

      for (let cIdx = 0; cIdx < leafColumns.length; cIdx++) {
        const col = leafColumns[cIdx];
        if (!col) continue;

        const cellEl = document.createElement('div');
        cellEl.className = `ns-cell ns-cell--align-${col.align}`;
        cellEl.style.width = `${col.width}px`;
        cellEl.dataset.columnKey = col.key;
        cellEl.dataset.colIndex = String(cIdx);

        if (col.isRowHeader) {
          cellEl.classList.add('ns-cell--row-header');
        }

        const isEditable = !readonly && col.editable && row.sourceIndex !== undefined;
        if (isEditable) {
          cellEl.classList.add('ns-cell--editable');
        } else {
          cellEl.setAttribute('aria-readonly', 'true');
        }

        const rawVal = row.cells[col.key];
        cellEl.textContent = formatCellValue(rawVal, col, row);
        rowEl.appendChild(cellEl);
      }

      fragment.appendChild(rowEl);
    }

    this.rowsWrapperEl.innerHTML = '';
    this.rowsWrapperEl.appendChild(fragment);
  }

  private handleCellDblClick = (event: MouseEvent): void => {
    if (!this.model || this.model.readonly) {
      return;
    }

    const target = event.target as HTMLElement | null;
    if (!target) return;

    const cellEl = target.closest('.ns-cell') as HTMLDivElement | null;
    if (!cellEl || cellEl.classList.contains('ns-cell--editing')) return;

    const rowEl = cellEl.closest('.ns-row') as HTMLDivElement | null;
    if (!rowEl) return;

    const sourceIndexStr = rowEl.dataset.sourceIndex;
    const columnKey = cellEl.dataset.columnKey;
    const rowIndexStr = rowEl.dataset.rowIndex;
    if (
      sourceIndexStr === undefined ||
      columnKey === undefined ||
      rowIndexStr === undefined
    ) {
      return;
    }

    const col = this.model.leafColumns.find((c) => c.key === columnKey);
    if (!col || !col.editable) return;

    const row = this.model.rows[Number(rowIndexStr)];
    if (!row) return;

    const sourceIndex = Number(sourceIndexStr);
    const originalValue = row.cells[columnKey];
    const displayFallback = formatCellValue(originalValue, col, row);

    cellEl.classList.add('ns-cell--editing');
    cellEl.textContent = '';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ns-cell-editor';
    input.value =
      originalValue === null || originalValue === undefined
        ? ''
        : String(originalValue);
    cellEl.appendChild(input);
    input.focus();
    input.select();

    let settled = false;

    const finish = (commit: boolean): void => {
      if (settled) return;
      settled = true;
      cellEl.classList.remove('ns-cell--editing');

      if (!commit) {
        cellEl.textContent = displayFallback;
        return;
      }

      const nextValue = parseEditedValue(input.value, originalValue);
      if (nextValue === originalValue) {
        cellEl.textContent = displayFallback;
        return;
      }

      // Restore display text immediately in case consumer doesn't re-render synchronously
      cellEl.textContent = formatCellValue(nextValue, col, row);
      this.onCellEdit?.(sourceIndex, columnKey, nextValue);
    };

    input.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    });

    input.addEventListener('blur', () => {
      finish(true);
    });
  };
}
