import { evaluateWorkbook, formatEvaluatedCell } from './formulas';
import { isValidWorkbook, sanitizeIdentifier } from './storage';
import type {
  CellScalar,
  ColumnDef,
  ColumnType,
  GristTable,
  RowRecord,
  Workbook,
} from './types';

function escapeCsvField(raw: string): string {
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

/**
 * Exports a single Grist table to RFC-4180 CSV with live-evaluated formula values.
 */
export function exportTableToCsv(workbook: Workbook, tableId: string): string {
  const table = workbook.tables.find((t) => t.id === tableId);
  if (!table) return '';
  const evaluated = evaluateWorkbook(workbook).tablesById.get(table.id);

  const headerLine = table.columns.map((c) => escapeCsvField(c.name)).join(',');
  const dataLines = table.rows.map((row) => {
    const evalRow = evaluated?.rowsById.get(row.id);
    return table.columns
      .map((col) => {
        const evalCell = evalRow?.[col.id];
        if (!evalCell || evalCell.value === null) return '';
        if (evalCell.error) return escapeCsvField(evalCell.error);
        if (col.type === 'Reference') {
          return escapeCsvField(formatEvaluatedCell(evalCell, col, workbook));
        }
        return escapeCsvField(String(evalCell.value));
      })
      .join(',');
  });

  return [headerLine, ...dataLines].join('\r\n');
}

/**
 * Parses RFC-4180 CSV text into rows of strings (supporting quoted fields,
 * doubled quotes, and embedded commas/newlines).
 */
export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const text = csvText.replace(/^\uFEFF/, '');

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        field += ch;
        i += 1;
      }
    } else if (ch === '"') {
      inQuotes = true;
      i += 1;
    } else if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
    } else if (ch === '\r' || ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 2;
      } else {
        i += 1;
      }
    } else {
      field += ch;
      i += 1;
    }
  }

  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) {
    rows.push(row);
  }
  return rows;
}

function inferColumnType(samples: readonly string[]): ColumnType {
  const nonEmpty = samples.map((s) => s.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return 'Text';

  if (nonEmpty.every((v) => /^(true|false|yes|no)$/i.test(v))) {
    return 'Toggle';
  }
  if (nonEmpty.every((v) => /^\$[\d,]+(?:\.\d+)?$/.test(v))) {
    return 'Currency';
  }
  if (nonEmpty.every((v) => /^-?\d[\d,]*(?:\.\d+)?$/.test(v))) {
    return 'Numeric';
  }
  if (nonEmpty.every((v) => /^\d{4}-\d{2}-\d{2}$/.test(v))) {
    return 'Date';
  }
  return 'Text';
}

function coerceCsvCell(raw: string, type: ColumnType): CellScalar {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (type === 'Toggle') {
    return /^(true|yes|1)$/i.test(trimmed);
  }
  if (type === 'Currency' || type === 'Numeric') {
    const parsed = Number(trimmed.replace(/[$,\s]/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return trimmed;
}

/**
 * Converts CSV text into a typed GristTable with auto-inferred columns.
 */
export function parseCsvToTable(
  csvText: string,
  tableName: string,
): { readonly ok: true; readonly table: GristTable } | { readonly ok: false; readonly error: string } {
  const parsedRows = parseCsvRows(csvText);
  if (parsedRows.length === 0) {
    return { ok: false, error: 'CSV file is empty.' };
  }
  const headers = parsedRows[0].map((h, idx) => h.trim() || `Column_${idx + 1}`);
  const bodyRows = parsedRows.slice(1);

  const usedIds = new Set<string>();
  const columns: ColumnDef[] = headers.map((header, idx) => {
    let id = sanitizeIdentifier(header, `Col_${idx + 1}`);
    let suffix = 2;
    while (usedIds.has(id.toLowerCase())) {
      id = `${sanitizeIdentifier(header, `Col_${idx + 1}`)}_${suffix}`;
      suffix += 1;
    }
    usedIds.add(id.toLowerCase());
    const colSamples = bodyRows.map((r) => r[idx] ?? '');
    const type = inferColumnType(colSamples);
    return {
      id,
      name: header,
      type,
      width: type === 'Text' ? 170 : 120,
    };
  });

  const tableId = sanitizeIdentifier(tableName, 'Imported_Table');
  const rows: RowRecord[] = bodyRows.map((rawRow, rIdx) => {
    const cells: Record<string, CellScalar> = {};
    columns.forEach((col, cIdx) => {
      cells[col.id] = coerceCsvCell(rawRow[cIdx] ?? '', col.type);
    });
    return {
      id: `${tableId.toLowerCase()}-${rIdx + 1}`,
      cells,
    };
  });

  return {
    ok: true,
    table: {
      id: tableId,
      name: tableName.trim() || 'Imported Table',
      description: `Imported from CSV (${rows.length} rows)`,
      columns,
      rows,
    },
  };
}

export function exportWorkbookToJson(workbook: Workbook): string {
  return JSON.stringify(workbook, null, 2);
}

export function importWorkbookFromJson(
  jsonText: string,
): { readonly ok: true; readonly workbook: Workbook } | { readonly ok: false; readonly error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax.' };
  }
  if (!isValidWorkbook(parsed)) {
    return {
      ok: false,
      error: 'JSON does not match the Grist workbook schema (expected id, name, and non-empty tables[]).',
    };
  }
  return { ok: true, workbook: parsed };
}
