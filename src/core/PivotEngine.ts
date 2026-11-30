import type {
  AggregationType,
  CellValue,
  ColumnDef,
  DataRow,
  GridRow,
  HeaderNode,
  LeafColumn,
  PivotConfig,
  PivotValueConfig,
  RenderModel,
} from '../types/index.js';

const KEY_SEPARATOR = '\u001F';
const DEFAULT_MISSING_LABEL = '(Empty)';
const DEFAULT_COL_WIDTH = 120;

interface AggAccumulator {
  sum: number;
  numericCount: number;
  nonNullCount: number;
  min: number;
  max: number;
}

interface ColTreeNode {
  label: string;
  path: string[];
  children: Map<string, ColTreeNode>;
}

interface PivotRowBucket {
  rowValues: string[];
  colCells: Map<string, AggAccumulator[]>;
}

function normalizeDimensionValue(value: CellValue, missingLabel: string): string {
  if (value === null || value === undefined || value === '') {
    return missingLabel;
  }
  return String(value);
}

function toFiniteNumber(value: CellValue): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function createAccumulator(): AggAccumulator {
  return {
    sum: 0,
    numericCount: 0,
    nonNullCount: 0,
    min: Infinity,
    max: -Infinity,
  };
}

function updateAccumulator(acc: AggAccumulator, raw: CellValue): void {
  if (raw === null || raw === undefined) {
    return;
  }
  acc.nonNullCount += 1;
  const num = toFiniteNumber(raw);
  if (num !== null) {
    acc.sum += num;
    acc.numericCount += 1;
    if (num < acc.min) acc.min = num;
    if (num > acc.max) acc.max = num;
  }
}

function finalizeAggregation(
  acc: AggAccumulator | undefined,
  aggregation: AggregationType
): number | null {
  if (aggregation === 'count') {
    return acc ? acc.nonNullCount : 0;
  }
  if (!acc || acc.numericCount === 0) {
    return null;
  }
  switch (aggregation) {
    case 'sum':
      return acc.sum;
    case 'avg':
      return acc.sum / acc.numericCount;
    case 'min':
      return acc.min;
    case 'max':
      return acc.max;
  }
}

function compareDimensionLabels(a: string, b: string, missingLabel: string): number {
  if (a === b) return 0;
  if (a === missingLabel) return 1;
  if (b === missingLabel) return -1;

  const numA = Number(a);
  const numB = Number(b);
  if (
    a.trim() !== '' &&
    b.trim() !== '' &&
    Number.isFinite(numA) &&
    Number.isFinite(numB)
  ) {
    return numA - numB;
  }
  return a.localeCompare(b);
}

function getValueLabel(valCfg: PivotValueConfig, colDefMap: Map<string, ColumnDef>): string {
  if (valCfg.label) return valCfg.label;
  const def = colDefMap.get(valCfg.field);
  const base = def ? def.label : valCfg.field;
  return `${base} (${valCfg.aggregation})`;
}

function makePivotCellKey(colKey: string, valueIndex: number): string {
  return colKey ? `__pivot__${colKey}__v${valueIndex}` : `__pivot__v${valueIndex}`;
}

export class PivotEngine {
  public static compute(
    data: ReadonlyArray<DataRow>,
    config: PivotConfig,
    columns: ReadonlyArray<ColumnDef> = []
  ): RenderModel {
    const missingLabel = config.missingLabel ?? DEFAULT_MISSING_LABEL;
    const rowFields = config.rows;
    const colFields = config.columns;
    const valueConfigs = config.values;

    const colDefMap = new Map<string, ColumnDef>();
    for (const col of columns) {
      colDefMap.set(col.key, col);
    }

    // 1. Group rows and column paths in a single O(N) pass using pure Map/Set
    const rowBuckets = new Map<string, PivotRowBucket>();
    const colTreeRoot: ColTreeNode = {
      label: '',
      path: [],
      children: new Map<string, ColTreeNode>(),
    };
    const seenColKeys = new Set<string>();

    for (const record of data) {
      const rowValues: string[] = [];
      for (const rf of rowFields) {
        rowValues.push(normalizeDimensionValue(record[rf], missingLabel));
      }
      const rowKey = rowValues.join(KEY_SEPARATOR);

      const colValues: string[] = [];
      let currentTreeNode = colTreeRoot;
      for (let i = 0; i < colFields.length; i++) {
        const cf = colFields[i];
        if (cf === undefined) continue;
        const label = normalizeDimensionValue(record[cf], missingLabel);
        colValues.push(label);

        let child = currentTreeNode.children.get(label);
        if (!child) {
          child = {
            label,
            path: colValues.slice(),
            children: new Map<string, ColTreeNode>(),
          };
          currentTreeNode.children.set(label, child);
        }
        currentTreeNode = child;
      }
      const colKey = colValues.join(KEY_SEPARATOR);
      seenColKeys.add(colKey);

      let bucket = rowBuckets.get(rowKey);
      if (!bucket) {
        bucket = {
          rowValues,
          colCells: new Map<string, AggAccumulator[]>(),
        };
        rowBuckets.set(rowKey, bucket);
      }

      let accumulators = bucket.colCells.get(colKey);
      if (!accumulators) {
        accumulators = valueConfigs.map(() => createAccumulator());
        bucket.colCells.set(colKey, accumulators);
      }

      for (let vIdx = 0; vIdx < valueConfigs.length; vIdx++) {
        const valCfg = valueConfigs[vIdx];
        const acc = accumulators[vIdx];
        if (valCfg && acc) {
          updateAccumulator(acc, record[valCfg.field]);
        }
      }
    }

    // 2. Build dynamic multi-level header tree & leaf column descriptors
    const showValueHeaderLevel = colFields.length === 0 || valueConfigs.length > 1;
    const totalHeaderDepth = Math.max(
      1,
      colFields.length + (showValueHeaderLevel ? 1 : 0)
    );

    const headers: HeaderNode[] = [];
    const leafColumns: LeafColumn[] = [];
    const leafMeta: Array<{ colKey: string; valueIndex: number; cellKey: string }> = [];

    // 2a. Row dimension headers (span full header height)
    for (let rIdx = 0; rIdx < rowFields.length; rIdx++) {
      const rf = rowFields[rIdx];
      if (rf === undefined) continue;
      const def = colDefMap.get(rf);
      const label = def ? def.label : rf;
      const width = def?.width ?? DEFAULT_COL_WIDTH;
      const align = def?.align ?? 'left';
      const cellKey = `__row__${rf}`;

      headers.push({
        id: `hdr_row_${rIdx}_${rf}`,
        label,
        key: cellKey,
        colSpan: 1,
        rowSpan: totalHeaderDepth,
        depth: 0,
        width,
        align,
        sortable: true,
      });

      leafColumns.push({
        key: cellKey,
        label,
        width,
        align,
        editable: false,
        isRowHeader: true,
      });
    }

    // 2b. Column dimension + measure headers
    if (colFields.length === 0) {
      // No column dimensions: measures sit directly at depth 0
      for (let vIdx = 0; vIdx < valueConfigs.length; vIdx++) {
        const valCfg = valueConfigs[vIdx];
        if (!valCfg) continue;
        const label = getValueLabel(valCfg, colDefMap);
        const width = valCfg.width ?? DEFAULT_COL_WIDTH;
        const align = valCfg.align ?? 'right';
        const cellKey = makePivotCellKey('', vIdx);

        headers.push({
          id: `hdr_val_${vIdx}`,
          label,
          key: cellKey,
          colSpan: 1,
          rowSpan: totalHeaderDepth,
          depth: 0,
          width,
          align,
          sortable: true,
        });

        leafColumns.push({
          key: cellKey,
          label,
          width,
          align,
          editable: false,
          formatter: valCfg.formatter,
        });

        leafMeta.push({ colKey: '', valueIndex: vIdx, cellKey });
      }
    } else if (seenColKeys.size > 0 && valueConfigs.length > 0) {
      let nodeCounter = 0;

      const buildColHeaderNodes = (treeNode: ColTreeNode, depth: number): HeaderNode[] => {
        const sortedChildren = Array.from(treeNode.children.values()).sort((a, b) =>
          compareDimensionLabels(a.label, b.label, missingLabel)
        );

        const result: HeaderNode[] = [];
        const isLastColDim = depth === colFields.length - 1;

        for (const child of sortedChildren) {
          const colKey = child.path.join(KEY_SEPARATOR);
          nodeCounter += 1;

          if (isLastColDim) {
            if (!showValueHeaderLevel && valueConfigs.length === 1) {
              // Single value measure: leaf is this column dimension node
              const valCfg = valueConfigs[0]!;
              const cellKey = makePivotCellKey(colKey, 0);
              const width = valCfg.width ?? DEFAULT_COL_WIDTH;
              const align = valCfg.align ?? 'right';

              result.push({
                id: `hdr_col_${nodeCounter}`,
                label: child.label,
                key: cellKey,
                colSpan: 1,
                rowSpan: totalHeaderDepth - depth,
                depth,
                width,
                align,
                sortable: true,
              });

              leafColumns.push({
                key: cellKey,
                label: child.label,
                width,
                align,
                editable: false,
                formatter: valCfg.formatter,
              });

              leafMeta.push({ colKey, valueIndex: 0, cellKey });
            } else {
              // Multiple measures: attach measure leaves under this column node
              const measureNodes: HeaderNode[] = [];
              for (let vIdx = 0; vIdx < valueConfigs.length; vIdx++) {
                const valCfg = valueConfigs[vIdx];
                if (!valCfg) continue;
                const label = getValueLabel(valCfg, colDefMap);
                const width = valCfg.width ?? DEFAULT_COL_WIDTH;
                const align = valCfg.align ?? 'right';
                const cellKey = makePivotCellKey(colKey, vIdx);

                measureNodes.push({
                  id: `hdr_col_${nodeCounter}_v${vIdx}`,
                  label,
                  key: cellKey,
                  colSpan: 1,
                  rowSpan: 1,
                  depth: depth + 1,
                  width,
                  align,
                  sortable: true,
                });

                leafColumns.push({
                  key: cellKey,
                  label,
                  width,
                  align,
                  editable: false,
                  formatter: valCfg.formatter,
                });

                leafMeta.push({ colKey, valueIndex: vIdx, cellKey });
              }

              result.push({
                id: `hdr_col_${nodeCounter}`,
                label: child.label,
                colSpan: measureNodes.length,
                rowSpan: 1,
                depth,
                align: 'center',
                children: measureNodes,
              });
            }
          } else {
            const subHeaders = buildColHeaderNodes(child, depth + 1);
            const colSpan = subHeaders.reduce((acc, h) => acc + h.colSpan, 0);
            result.push({
              id: `hdr_col_${nodeCounter}`,
              label: child.label,
              colSpan: Math.max(1, colSpan),
              rowSpan: 1,
              depth,
              align: 'center',
              children: subHeaders,
            });
          }
        }

        return result;
      };

      headers.push(...buildColHeaderNodes(colTreeRoot, 0));
    }

    // 3. Flatten header tree into level-indexed rows for table <thead> rendering
    const headerRows: HeaderNode[][] = Array.from({ length: totalHeaderDepth }, () => []);
    const collectHeaderRows = (nodes: HeaderNode[]): void => {
      for (const node of nodes) {
        const levelArr = headerRows[node.depth];
        if (levelArr) {
          levelArr.push(node);
        }
        if (node.children && node.children.length > 0) {
          collectHeaderRows(node.children);
        }
      }
    };
    collectHeaderRows(headers);

    // 4. Sort row buckets deterministically by row dimension labels and materialize GridRows
    const sortedBuckets = Array.from(rowBuckets.values()).sort((a, b) => {
      const len = Math.max(a.rowValues.length, b.rowValues.length);
      for (let i = 0; i < len; i++) {
        const cmp = compareDimensionLabels(
          a.rowValues[i] ?? missingLabel,
          b.rowValues[i] ?? missingLabel,
          missingLabel
        );
        if (cmp !== 0) return cmp;
      }
      return 0;
    });

    const rows: GridRow[] = sortedBuckets.map((bucket, idx) => {
      const cells: Record<string, CellValue> = {};

      for (let rIdx = 0; rIdx < rowFields.length; rIdx++) {
        const rf = rowFields[rIdx];
        if (rf !== undefined) {
          cells[`__row__${rf}`] = bucket.rowValues[rIdx] ?? missingLabel;
        }
      }

      for (const meta of leafMeta) {
        const accList = bucket.colCells.get(meta.colKey);
        const acc = accList ? accList[meta.valueIndex] : undefined;
        const valCfg = valueConfigs[meta.valueIndex];
        cells[meta.cellKey] = valCfg
          ? finalizeAggregation(acc, valCfg.aggregation)
          : null;
      }

      return {
        id: `pivot_row_${idx}`,
        rowIndex: idx,
        cells,
      };
    });

    return {
      mode: 'pivot',
      readonly: true,
      headers,
      headerRows,
      leafColumns,
      rows,
      sort: null,
    };
  }
}
