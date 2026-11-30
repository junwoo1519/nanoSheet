import type { SheetEngine } from '../../core/SheetEngine.js';
import type { CellValue, HeaderNode, RenderModel } from '../../types';

export type CsvSource = SheetEngine | RenderModel;

export interface CsvExportOptions {
  includeBom?: boolean;
  delimiter?: string;
  lineEnding?: '\r\n' | '\n';
  includeHeaders?: boolean;
  useFormattedValues?: boolean;
}

const UTF8_BOM = '\uFEFF';

function isSheetEngine(source: CsvSource): source is SheetEngine {
  return (
    typeof source === 'object' &&
    source !== null &&
    'getRenderModel' in source &&
    typeof source.getRenderModel === 'function'
  );
}

/**
 * Escapes a single cell value according to RFC 4180.
 */
export function escapeCsvField(value: CellValue, delimiter = ','): string {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  const needsQuotes =
    str.includes('"') ||
    str.includes('\r') ||
    str.includes('\n') ||
    str.includes(delimiter);

  if (!needsQuotes) {
    return str;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Expands a multi-level HeaderNode matrix (with colSpan/rowSpan) into
 * rectangular CSV rows aligned to leafColumns.
 */
function buildHeaderMatrix(
  headerRows: ReadonlyArray<ReadonlyArray<HeaderNode>>,
  colCount: number
): string[][] {
  const rowCount = headerRows.length;
  if (rowCount === 0 || colCount === 0) {
    return [];
  }

  const grid: string[][] = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, () => '')
  );
  const occupied: boolean[][] = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, () => false)
  );

  for (let r = 0; r < rowCount; r++) {
    const nodes = headerRows[r];
    if (!nodes) continue;

    let colCursor = 0;
    for (const node of nodes) {
      while (colCursor < colCount && occupied[r]?.[colCursor]) {
        colCursor += 1;
      }
      if (colCursor >= colCount) break;

      const rowArr = grid[r];
      if (rowArr) {
        rowArr[colCursor] = node.label;
      }

      const rowSpan = Math.max(1, node.rowSpan);
      const colSpan = Math.max(1, node.colSpan);

      for (let dr = 0; dr < rowSpan && r + dr < rowCount; dr++) {
        const occRow = occupied[r + dr];
        if (!occRow) continue;
        for (let dc = 0; dc < colSpan && colCursor + dc < colCount; dc++) {
          occRow[colCursor + dc] = true;
        }
      }

      colCursor += colSpan;
    }
  }

  return grid;
}

/**
 * Serializes a SheetEngine or RenderModel (normal or multi-header pivot)
 * into an RFC 4180 compliant CSV string with optional UTF-8 BOM.
 */
export function toCsvString(
  source: CsvSource,
  options: CsvExportOptions = {}
): string {
  const {
    includeBom = true,
    delimiter = ',',
    lineEnding = '\r\n',
    includeHeaders = true,
    useFormattedValues = false,
  } = options;

  const model: RenderModel = isSheetEngine(source)
    ? source.getRenderModel()
    : source;

  const lines: string[] = [];
  const colCount = model.leafColumns.length;

  if (includeHeaders && model.headerRows.length > 0 && colCount > 0) {
    const headerMatrix = buildHeaderMatrix(model.headerRows, colCount);
    for (const headerRow of headerMatrix) {
      lines.push(
        headerRow.map((label) => escapeCsvField(label, delimiter)).join(delimiter)
      );
    }
  }

  for (const row of model.rows) {
    const serializedRow = model.leafColumns.map((col) => {
      const rawValue = row.cells[col.key];
      const cellValue: CellValue =
        useFormattedValues && col.formatter
          ? col.formatter(rawValue, row)
          : rawValue;
      return escapeCsvField(cellValue, delimiter);
    });
    lines.push(serializedRow.join(delimiter));
  }

  const body = lines.join(lineEnding);
  return includeBom ? `${UTF8_BOM}${body}` : body;
}

/**
 * Generates a UTF-8 BOM CSV file from the given SheetEngine or RenderModel
 * and triggers a browser file download.
 */
export function downloadCsv(
  source: CsvSource,
  filename = 'export.csv',
  options: CsvExportOptions = {}
): void {
  const csvContent = toCsvString(source, { includeBom: true, ...options });
  const finalName = filename.toLowerCase().endsWith('.csv')
    ? filename
    : `${filename}.csv`;

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = finalName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const CsvExporter = {
  escapeCsvField,
  toCsvString,
  downloadCsv,
};
