import { createSeedWorkbook } from './seed';
import type {
  CellScalar,
  ColumnDef,
  ColumnType,
  GristTable,
  RowRecord,
  Workbook,
} from './types';

export const WORKBOOK_STORAGE_KEY = 'grist.nimi.workbook.v1';

const VALID_COLUMN_TYPES = new Set<ColumnType>([
  'Text',
  'Numeric',
  'Currency',
  'Date',
  'Choice',
  'Toggle',
  'Reference',
  'Formula',
]);

export function sanitizeIdentifier(raw: string, fallback = 'Col'): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
}

export function isValidWorkbook(value: unknown): value is Workbook {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (typeof obj.id !== 'string' || typeof obj.name !== 'string') return false;
  if (!Array.isArray(obj.tables) || obj.tables.length === 0) return false;
  for (const tbl of obj.tables) {
    if (!tbl || typeof tbl !== 'object' || Array.isArray(tbl)) return false;
    const t = tbl as Record<string, unknown>;
    if (typeof t.id !== 'string' || typeof t.name !== 'string') return false;
    if (!Array.isArray(t.columns) || !Array.isArray(t.rows)) return false;
    for (const col of t.columns) {
      if (!col || typeof col !== 'object' || Array.isArray(col)) return false;
      const c = col as Record<string, unknown>;
      if (
        typeof c.id !== 'string' ||
        typeof c.name !== 'string' ||
        !VALID_COLUMN_TYPES.has(c.type as ColumnType)
      ) {
        return false;
      }
    }
  }
  return true;
}

export function loadWorkbook(): Workbook {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createSeedWorkbook();
  }
  try {
    const raw = window.localStorage.getItem(WORKBOOK_STORAGE_KEY);
    if (!raw) return createSeedWorkbook();
    const parsed: unknown = JSON.parse(raw);
    if (isValidWorkbook(parsed)) {
      return parsed;
    }
  } catch {
    // Fall back to fresh seeded workbook if storage is corrupted
  }
  return createSeedWorkbook();
}

export function saveWorkbook(workbook: Workbook): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(WORKBOOK_STORAGE_KEY, JSON.stringify(workbook));
  } catch {
    // Ignore storage quota errors
  }
}

export function resetWorkbookToSeed(): Workbook {
  const fresh = createSeedWorkbook();
  saveWorkbook(fresh);
  return fresh;
}

function touch(workbook: Workbook, tables: readonly GristTable[]): Workbook {
  return {
    ...workbook,
    updatedAt: new Date().toISOString(),
    tables,
  };
}

export function updateCellValue(
  workbook: Workbook,
  tableId: string,
  rowId: string,
  columnId: string,
  value: CellScalar,
): Workbook {
  return touch(
    workbook,
    workbook.tables.map((table) => {
      if (table.id !== tableId) return table;
      return {
        ...table,
        rows: table.rows.map((row) =>
          row.id === rowId
            ? { ...row, cells: { ...row.cells, [columnId]: value } }
            : row,
        ),
      };
    }),
  );
}

export function createDefaultRowCells(
  table: GristTable,
  overrides: Readonly<Record<string, CellScalar>> = {},
): Record<string, CellScalar> {
  const cells: Record<string, CellScalar> = {};
  for (const col of table.columns) {
    if (col.type === 'Formula') continue;
    if (Object.hasOwn(overrides, col.id)) {
      cells[col.id] = overrides[col.id];
    } else if (Object.hasOwn(overrides, col.name)) {
      cells[col.id] = overrides[col.name];
    } else if (col.type === 'Numeric' || col.type === 'Currency') {
      cells[col.id] = 0;
    } else if (col.type === 'Toggle') {
      cells[col.id] = false;
    } else if (col.type === 'Choice') {
      cells[col.id] = col.choices?.[0] ?? '';
    } else if (col.type === 'Date') {
      cells[col.id] = new Date().toISOString().slice(0, 10);
    } else {
      cells[col.id] = '';
    }
  }
  return cells;
}

export function addRowToTable(
  workbook: Workbook,
  tableId: string,
  initialCells: Readonly<Record<string, CellScalar>> = {},
): { readonly workbook: Workbook; readonly row: RowRecord } {
  const table = workbook.tables.find((t) => t.id === tableId);
  if (!table) {
    throw new Error(`Unknown table '${tableId}'`);
  }
  const prefix = sanitizeIdentifier(table.id, 'row').toLowerCase().slice(0, 4);
  const uniqueSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const newRow: RowRecord = {
    id: `${prefix}-${uniqueSuffix}`,
    cells: createDefaultRowCells(table, initialCells),
  };
  const nextWorkbook = touch(
    workbook,
    workbook.tables.map((t) =>
      t.id === tableId ? { ...t, rows: [...t.rows, newRow] } : t,
    ),
  );
  return { workbook: nextWorkbook, row: newRow };
}

export function deleteRowFromTable(
  workbook: Workbook,
  tableId: string,
  rowId: string,
): Workbook {
  return touch(
    workbook,
    workbook.tables.map((table) =>
      table.id === tableId
        ? { ...table, rows: table.rows.filter((r) => r.id !== rowId) }
        : table,
    ),
  );
}

export function upsertColumnInTable(
  workbook: Workbook,
  tableId: string,
  column: ColumnDef,
  editingColumnId?: string,
): Workbook {
  return touch(
    workbook,
    workbook.tables.map((table) => {
      if (table.id !== tableId) return table;
      const normalizedFormula =
        column.type === 'Formula'
          ? column.formula?.trim().startsWith('=')
            ? column.formula.trim()
            : `=${(column.formula ?? '').trim()}`
          : undefined;

      const cleanCol: ColumnDef = {
        ...column,
        formula: normalizedFormula,
      };

      const targetId = editingColumnId ?? cleanCol.id;
      const existsIdx = table.columns.findIndex(
        (c) =>
          c.id === targetId ||
          (!editingColumnId && c.name.toLowerCase() === cleanCol.name.toLowerCase()),
      );

      if (existsIdx >= 0) {
        const previous = table.columns[existsIdx];
        const updatedCol: ColumnDef = { ...cleanCol, id: previous.id };
        const nextCols = [...table.columns];
        nextCols[existsIdx] = updatedCol;
        return { ...table, columns: nextCols };
      }

      // Ensure unique ID
      let id = sanitizeIdentifier(cleanCol.id || cleanCol.name, 'Column');
      const used = new Set(table.columns.map((c) => c.id.toLowerCase()));
      let counter = 2;
      while (used.has(id.toLowerCase())) {
        id = `${sanitizeIdentifier(cleanCol.name, 'Column')}_${counter}`;
        counter += 1;
      }

      const finalCol: ColumnDef = { ...cleanCol, id };
      return {
        ...table,
        columns: [...table.columns, finalCol],
      };
    }),
  );
}

export function deleteColumnFromTable(
  workbook: Workbook,
  tableId: string,
  columnId: string,
): Workbook {
  return touch(
    workbook,
    workbook.tables.map((table) => {
      if (table.id !== tableId) return table;
      if (table.columns.length <= 1) return table;
      return {
        ...table,
        columns: table.columns.filter((c) => c.id !== columnId),
        rows: table.rows.map((row) => {
          const rest = { ...row.cells };
          delete rest[columnId];
          return { ...row, cells: rest };
        }),
      };
    }),
  );
}

export function addTableToWorkbook(
  workbook: Workbook,
  tableName: string,
  description = 'Custom local table',
  columns?: readonly ColumnDef[],
  rows?: readonly RowRecord[],
): { readonly workbook: Workbook; readonly table: GristTable } {
  const cleanName = tableName.trim() || 'New_Table';
  let id = sanitizeIdentifier(cleanName, 'Table');
  const used = new Set(workbook.tables.map((t) => t.id.toLowerCase()));
  let counter = 2;
  while (used.has(id.toLowerCase())) {
    id = `${sanitizeIdentifier(cleanName, 'Table')}_${counter}`;
    counter += 1;
  }

  const defaultCols: readonly ColumnDef[] = columns ?? [
    { id: 'Name', name: 'Name', type: 'Text', width: 200 },
    { id: 'Category', name: 'Category', type: 'Choice', choices: ['General', 'Priority', 'Archived'], width: 125 },
    { id: 'Amount', name: 'Amount', type: 'Currency', width: 115 },
    { id: 'Notes', name: 'Notes', type: 'Text', width: 220 },
  ];

  const defaultRows: readonly RowRecord[] = rows ?? [
    {
      id: `${id.toLowerCase()}-1`,
      cells: {
        Name: 'Sample Entry',
        Category: 'General',
        Amount: 1000,
        Notes: 'Edit inline or add a formula column',
      },
    },
  ];

  const newTable: GristTable = {
    id,
    name: cleanName,
    description,
    columns: defaultCols,
    rows: defaultRows,
  };

  return {
    workbook: touch(workbook, [...workbook.tables, newTable]),
    table: newTable,
  };
}

export function deleteTableFromWorkbook(workbook: Workbook, tableId: string): Workbook {
  if (workbook.tables.length <= 1) return workbook;
  return touch(
    workbook,
    workbook.tables.filter((t) => t.id !== tableId),
  );
}
