import './configurator.css';
import type { SheetEngine } from '../../core/SheetEngine.js';
import type {
  AggregationType,
  ColumnDef,
  PivotConfig,
  PivotValueConfig,
  Unsubscribe,
} from '../../types/index.js';

export type DropZoneType = 'available' | 'rows' | 'columns' | 'values';

export type AxisZoneType = 'rows' | 'columns' | 'values';

export interface PivotConfiguratorOptions {
  container: HTMLElement;
  engine: SheetEngine;
  autoSwitchMode?: boolean;
  defaultAggregation?: AggregationType;
}

interface DragPayload {
  sourceZone: DropZoneType;
  field: string;
  sourceIndex: number;
}

const AGGREGATIONS: ReadonlyArray<AggregationType> = [
  'sum',
  'avg',
  'count',
  'min',
  'max',
];

const ZONE_META: ReadonlyArray<{
  zone: DropZoneType;
  title: string;
  placeholder: string;
}> = [
  { zone: 'available', title: 'Available Fields', placeholder: 'No columns' },
  { zone: 'rows', title: 'Rows', placeholder: 'Drop row fields here' },
  { zone: 'columns', title: 'Cols', placeholder: 'Drop column fields here' },
  { zone: 'values', title: 'Values', placeholder: 'Drop value fields here' },
];

export class PivotConfigurator {
  private readonly container: HTMLElement;
  private readonly engine: SheetEngine;
  private readonly autoSwitchMode: boolean;
  private readonly defaultAggregation: AggregationType;

  private readonly panelEl: HTMLDivElement;
  private readonly zoneEls = new Map<DropZoneType, HTMLDivElement>();
  private readonly unsubscribe: Unsubscribe;

  private rows: string[] = [];
  private columns: string[] = [];
  private values: PivotValueConfig[] = [];
  private missingLabel?: string;

  private activeDrag: DragPayload | null = null;
  private isInternalUpdate = false;
  private destroyed = false;

  constructor(options: PivotConfiguratorOptions) {
    this.container = options.container;
    this.engine = options.engine;
    this.autoSwitchMode = options.autoSwitchMode ?? false;
    this.defaultAggregation = options.defaultAggregation ?? 'sum';

    this.panelEl = document.createElement('div');
    this.panelEl.className = 'ns-cfg-panel';
    this.container.innerHTML = '';
    this.container.appendChild(this.panelEl);

    this.panelEl.addEventListener('dragstart', this.handleDragStart);
    this.panelEl.addEventListener('dragover', this.handleDragOver);
    this.panelEl.addEventListener('dragleave', this.handleDragLeave);
    this.panelEl.addEventListener('drop', this.handleDrop);
    this.panelEl.addEventListener('dragend', this.handleDragEnd);
    this.panelEl.addEventListener('click', this.handleClick);
    this.panelEl.addEventListener('change', this.handleChange);
    this.panelEl.addEventListener('mousedown', this.handleMouseDown);

    this.syncFromEngine();
    this.render();

    this.unsubscribe = this.engine.subscribe(() => {
      if (this.isInternalUpdate || this.destroyed) return;
      this.syncFromEngine();
      this.render();
    });
  }

  public getConfig(): PivotConfig {
    return {
      rows: [...this.rows],
      columns: [...this.columns],
      values: this.values.map((v) => ({ ...v })),
      missingLabel: this.missingLabel,
    };
  }

  public addField(zone: AxisZoneType, field: string, targetIndex?: number): void {
    if (zone === 'rows' || zone === 'columns') {
      // Prevent duplicate axis entry across rows/columns
      this.rows = this.rows.filter((f) => f !== field);
      this.columns = this.columns.filter((f) => f !== field);
      const list = zone === 'rows' ? this.rows : this.columns;
      const insertAt = clampIndex(targetIndex, list.length);
      list.splice(insertAt, 0, field);
    } else {
      const colLabel = this.getFieldLabel(field);
      const item: PivotValueConfig = {
        field,
        aggregation: this.defaultAggregation,
        label: `${colLabel} (${this.defaultAggregation})`,
      };
      const insertAt = clampIndex(targetIndex, this.values.length);
      this.values.splice(insertAt, 0, item);
    }

    this.applyToEngine();
    this.render();
  }

  public removeField(zone: AxisZoneType, index: number): void {
    if (zone === 'rows') {
      if (index < 0 || index >= this.rows.length) return;
      this.rows.splice(index, 1);
    } else if (zone === 'columns') {
      if (index < 0 || index >= this.columns.length) return;
      this.columns.splice(index, 1);
    } else {
      if (index < 0 || index >= this.values.length) return;
      this.values.splice(index, 1);
    }

    this.applyToEngine();
    this.render();
  }

  public moveField(
    sourceZone: DropZoneType,
    sourceIndex: number,
    targetZone: DropZoneType,
    targetIndex?: number
  ): void {
    if (sourceZone === 'available') {
      if (targetZone === 'available') return;
      const cols = this.engine.getColumns();
      const col = cols[sourceIndex];
      if (!col) return;
      this.addField(targetZone, col.key, targetIndex);
      return;
    }

    // Dropping an axis field back into Available removes it
    if (targetZone === 'available') {
      this.removeField(sourceZone, sourceIndex);
      return;
    }

    // Reorder within the same zone
    if (sourceZone === targetZone) {
      if (sourceZone === 'rows') {
        reorderList(this.rows, sourceIndex, targetIndex);
      } else if (sourceZone === 'columns') {
        reorderList(this.columns, sourceIndex, targetIndex);
      } else {
        reorderList(this.values, sourceIndex, targetIndex);
      }
      this.applyToEngine();
      this.render();
      return;
    }

    // Move across different axis zones
    let movedField: string | undefined;
    if (sourceZone === 'rows') {
      movedField = this.rows.splice(sourceIndex, 1)[0];
    } else if (sourceZone === 'columns') {
      movedField = this.columns.splice(sourceIndex, 1)[0];
    } else {
      movedField = this.values.splice(sourceIndex, 1)[0]?.field;
    }

    if (!movedField) return;
    this.addField(targetZone, movedField, targetIndex);
  }

  public setAggregation(valueIndex: number, aggregation: AggregationType): void {
    const target = this.values[valueIndex];
    if (!target) return;
    target.aggregation = aggregation;
    target.label = `${this.getFieldLabel(target.field)} (${aggregation})`;
    this.applyToEngine();
    this.render();
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.unsubscribe();
    this.panelEl.removeEventListener('dragstart', this.handleDragStart);
    this.panelEl.removeEventListener('dragover', this.handleDragOver);
    this.panelEl.removeEventListener('dragleave', this.handleDragLeave);
    this.panelEl.removeEventListener('drop', this.handleDrop);
    this.panelEl.removeEventListener('dragend', this.handleDragEnd);
    this.panelEl.removeEventListener('click', this.handleClick);
    this.panelEl.removeEventListener('change', this.handleChange);
    this.panelEl.removeEventListener('mousedown', this.handleMouseDown);
    this.zoneEls.clear();
    this.panelEl.remove();
    this.container.innerHTML = '';
    this.activeDrag = null;
  }

  private syncFromEngine(): void {
    const cfg = this.engine.getPivotConfig();
    if (cfg) {
      this.rows = [...cfg.rows];
      this.columns = [...cfg.columns];
      this.values = cfg.values.map((v) => ({ ...v }));
      this.missingLabel = cfg.missingLabel;
    } else {
      this.rows = [];
      this.columns = [];
      this.values = [];
      this.missingLabel = undefined;
    }
  }

  private applyToEngine(): void {
    const nextConfig = this.getConfig();
    this.isInternalUpdate = true;
    try {
      this.engine.setPivotConfig(nextConfig);
      if (this.autoSwitchMode) {
        const hasAnyAxis =
          nextConfig.rows.length > 0 ||
          nextConfig.columns.length > 0 ||
          nextConfig.values.length > 0;
        this.engine.setMode(hasAnyAxis ? 'pivot' : 'normal');
      }
    } finally {
      this.isInternalUpdate = false;
    }
  }

  private getFieldLabel(key: string): string {
    const col = this.engine.getColumns().find((c) => c.key === key);
    return col ? col.label : key;
  }

  private render(): void {
    if (this.destroyed) return;
    this.panelEl.innerHTML = '';
    this.zoneEls.clear();

    const allColumns = this.engine.getColumns();
    const activeFields = new Set<string>([
      ...this.rows,
      ...this.columns,
      ...this.values.map((v) => v.field),
    ]);

    for (const meta of ZONE_META) {
      const zoneEl = document.createElement('div');
      zoneEl.className = 'ns-cfg-zone';
      zoneEl.dataset.zone = meta.zone;
      this.zoneEls.set(meta.zone, zoneEl);

      const headerEl = document.createElement('div');
      headerEl.className = 'ns-cfg-zone-title';

      const titleText = document.createElement('span');
      titleText.textContent = meta.title;
      headerEl.appendChild(titleText);

      const countEl = document.createElement('span');
      countEl.className = 'ns-cfg-zone-count';
      countEl.textContent = String(this.getZoneItemCount(meta.zone, allColumns));
      headerEl.appendChild(countEl);

      zoneEl.appendChild(headerEl);

      const listEl = document.createElement('div');
      listEl.className = 'ns-cfg-list';

      this.populateZoneItems(meta.zone, listEl, allColumns, activeFields, meta.placeholder);
      zoneEl.appendChild(listEl);

      this.panelEl.appendChild(zoneEl);
    }
  }

  private getZoneItemCount(
    zone: DropZoneType,
    allColumns: ReadonlyArray<ColumnDef>
  ): number {
    switch (zone) {
      case 'available':
        return allColumns.length;
      case 'rows':
        return this.rows.length;
      case 'columns':
        return this.columns.length;
      case 'values':
        return this.values.length;
    }
  }

  private populateZoneItems(
    zone: DropZoneType,
    listEl: HTMLDivElement,
    allColumns: ReadonlyArray<ColumnDef>,
    activeFields: Set<string>,
    placeholder: string
  ): void {
    if (zone === 'available') {
      if (allColumns.length === 0) {
        listEl.appendChild(createEmptyEl(placeholder));
        return;
      }
      allColumns.forEach((col, idx) => {
        const chip = this.createChip('available', col.key, col.label, idx);
        if (activeFields.has(col.key)) {
          chip.classList.add('ns-cfg-chip--active');
        }
        listEl.appendChild(chip);
      });
      return;
    }

    if (zone === 'rows' || zone === 'columns') {
      const fields = zone === 'rows' ? this.rows : this.columns;
      if (fields.length === 0) {
        listEl.appendChild(createEmptyEl(placeholder));
        return;
      }
      fields.forEach((field, idx) => {
        const chip = this.createChip(zone, field, this.getFieldLabel(field), idx);
        chip.appendChild(this.createRemoveButton(zone, idx));
        listEl.appendChild(chip);
      });
      return;
    }

    if (this.values.length === 0) {
      listEl.appendChild(createEmptyEl(placeholder));
      return;
    }
    this.values.forEach((valCfg, idx) => {
      const chip = this.createChip(
        'values',
        valCfg.field,
        this.getFieldLabel(valCfg.field),
        idx
      );
      chip.appendChild(this.createAggregationSelect(idx, valCfg.aggregation));
      chip.appendChild(this.createRemoveButton('values', idx));
      listEl.appendChild(chip);
    });
  }

  private createChip(
    zone: DropZoneType,
    field: string,
    label: string,
    index: number
  ): HTMLDivElement {
    const chip = document.createElement('div');
    chip.className = 'ns-cfg-chip';
    chip.draggable = true;
    chip.dataset.zone = zone;
    chip.dataset.field = field;
    chip.dataset.index = String(index);

    const text = document.createElement('span');
    text.textContent = label;
    chip.appendChild(text);

    return chip;
  }

  private createAggregationSelect(
    valueIndex: number,
    currentAgg: AggregationType
  ): HTMLSelectElement {
    const select = document.createElement('select');
    select.className = 'ns-cfg-agg-select';
    select.setAttribute('aria-label', 'Aggregation function');
    select.dataset.valueIndex = String(valueIndex);

    for (const agg of AGGREGATIONS) {
      const option = document.createElement('option');
      option.value = agg;
      option.textContent = agg;
      option.selected = agg === currentAgg;
      select.appendChild(option);
    }

    return select;
  }

  private createRemoveButton(zone: AxisZoneType, index: number): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ns-cfg-remove';
    btn.textContent = '×';
    btn.title = 'Remove field';
    btn.setAttribute('aria-label', 'Remove field');
    btn.dataset.removeZone = zone;
    btn.dataset.removeIndex = String(index);
    return btn;
  }

  private handleDragStart = (event: DragEvent): void => {
    const target = event.target as HTMLElement | null;
    const chip = target?.closest('.ns-cfg-chip') as HTMLDivElement | null;
    if (!chip) return;

    const sourceZone = chip.dataset.zone as DropZoneType | undefined;
    const field = chip.dataset.field;
    const indexStr = chip.dataset.index;
    if (!sourceZone || !field || indexStr === undefined) return;

    const payload: DragPayload = {
      sourceZone,
      field,
      sourceIndex: Number(indexStr),
    };
    this.activeDrag = payload;
    chip.classList.add('ns-cfg-chip--dragging');

    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      const serialized = JSON.stringify(payload);
      event.dataTransfer.setData('application/json', serialized);
      event.dataTransfer.setData('text/plain', serialized);
    }
  };

  private handleDragOver = (event: DragEvent): void => {
    const target = event.target as HTMLElement | null;
    const zoneEl = target?.closest('.ns-cfg-zone') as HTMLDivElement | null;
    if (!zoneEl) return;

    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    zoneEl.classList.add('ns-cfg-zone--dragover');

    const chip = target?.closest('.ns-cfg-chip') as HTMLDivElement | null;
    if (chip && chip.dataset.zone !== 'available') {
      chip.classList.add('ns-cfg-chip--dragover');
    }
  };

  private handleDragLeave = (event: DragEvent): void => {
    const target = event.target as HTMLElement | null;
    const related = event.relatedTarget as Node | null;

    const chip = target?.closest('.ns-cfg-chip') as HTMLDivElement | null;
    if (chip && (!related || !chip.contains(related))) {
      chip.classList.remove('ns-cfg-chip--dragover');
    }

    const zoneEl = target?.closest('.ns-cfg-zone') as HTMLDivElement | null;
    if (zoneEl && (!related || !zoneEl.contains(related))) {
      zoneEl.classList.remove('ns-cfg-zone--dragover');
    }
  };

  private handleDrop = (event: DragEvent): void => {
    const target = event.target as HTMLElement | null;
    const zoneEl = target?.closest('.ns-cfg-zone') as HTMLDivElement | null;
    if (!zoneEl) return;

    event.preventDefault();
    this.clearDragHighlights();

    const payload = this.extractDragPayload(event);
    if (!payload) return;

    const targetZone = zoneEl.dataset.zone as DropZoneType | undefined;
    if (!targetZone) return;

    const chip = target?.closest('.ns-cfg-chip') as HTMLDivElement | null;
    const targetIndex =
      chip && chip.dataset.zone !== 'available' && chip.dataset.index !== undefined
        ? Number(chip.dataset.index)
        : undefined;

    this.handleDropPayload(payload, targetZone, targetIndex);
  };

  private handleDragEnd = (): void => {
    this.activeDrag = null;
    this.clearDragHighlights();
  };

  private handleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    const removeBtn = target?.closest('.ns-cfg-remove') as HTMLButtonElement | null;
    if (!removeBtn) return;

    event.stopPropagation();
    const zone = removeBtn.dataset.removeZone as AxisZoneType | undefined;
    const idxStr = removeBtn.dataset.removeIndex;
    if (zone && idxStr !== undefined) {
      this.removeField(zone, Number(idxStr));
    }
  };

  private handleChange = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    if (!(target instanceof HTMLSelectElement) || !target.classList.contains('ns-cfg-agg-select')) {
      return;
    }
    const idxStr = target.dataset.valueIndex;
    if (idxStr !== undefined) {
      this.setAggregation(Number(idxStr), target.value as AggregationType);
    }
  };

  private handleMouseDown = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target instanceof HTMLSelectElement && target.classList.contains('ns-cfg-agg-select')) {
      event.stopPropagation();
    }
  };

  private extractDragPayload(event: DragEvent): DragPayload | null {
    const raw =
      event.dataTransfer?.getData('application/json') ||
      event.dataTransfer?.getData('text/plain');
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<DragPayload>;
        if (
          parsed.sourceZone &&
          typeof parsed.field === 'string' &&
          typeof parsed.sourceIndex === 'number'
        ) {
          return parsed as DragPayload;
        }
      } catch {
        // Ignore malformed transfer data and fall back to activeDrag
      }
    }
    return this.activeDrag;
  }

  private handleDropPayload(
    payload: DragPayload,
    targetZone: DropZoneType,
    targetIndex?: number
  ): void {
    this.activeDrag = null;
    if (payload.sourceZone === 'available') {
      if (targetZone === 'available') return;
      this.addField(targetZone, payload.field, targetIndex);
      return;
    }
    this.moveField(payload.sourceZone, payload.sourceIndex, targetZone, targetIndex);
  }

  private clearDragHighlights(): void {
    for (const el of this.zoneEls.values()) {
      el.classList.remove('ns-cfg-zone--dragover');
    }
    const chips = this.panelEl.querySelectorAll('.ns-cfg-chip');
    chips.forEach((el) => {
      el.classList.remove('ns-cfg-chip--dragging', 'ns-cfg-chip--dragover');
    });
  }
}

function createEmptyEl(text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'ns-cfg-empty';
  span.textContent = text;
  return span;
}

function clampIndex(index: number | undefined, length: number): number {
  if (index === undefined || Number.isNaN(index)) return length;
  return Math.max(0, Math.min(index, length));
}

function reorderList<T>(list: T[], fromIndex: number, toIndex?: number): void {
  if (fromIndex < 0 || fromIndex >= list.length) return;
  const item = list[fromIndex];
  if (item === undefined) return;

  list.splice(fromIndex, 1);
  const target = clampIndex(toIndex, list.length);
  list.splice(target, 0, item);
}
