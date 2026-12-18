import { beforeEach, describe, expect, it } from 'vitest';
import {
  exportTableToCsv,
  exportWorkbookToJson,
  importWorkbookFromJson,
  parseCsvToTable,
} from './csv';
import { createSeedWorkbook } from './seed';
import {
  WORKBOOK_STORAGE_KEY,
  addRowToTable,
  addTableToWorkbook,
  deleteColumnFromTable,
  deleteRowFromTable,
  loadWorkbook,
  saveWorkbook,
  upsertColumnInTable,
} from './storage';

describe('Grist table CRUD, storage, CSV and JSON import/export', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('supports adding/deleting rows, columns, and tables with localStorage persistence', () => {
    let wb = createSeedWorkbook();
    const initialRowCount = wb.tables[0].rows.length;
    const initialColCount = wb.tables[0].columns.length;

    const added = addRowToTable(wb, 'Projects', {
      Code: 'PRJ-200',
      Name: 'Telemetry Upgrade',
      Budget: 25000,
    });
    wb = added.workbook;
    expect(wb.tables[0].rows.length).toBe(initialRowCount + 1);

    wb = upsertColumnInTable(wb, 'Projects', {
      id: 'MarginPct',
      name: 'MarginPct',
      type: 'Formula',
      formula: '=IF($Budget > 0, ROUND(($Budget - $Spent) / $Budget * 100, 1), 0)',
      format: 'percent',
    });
    expect(wb.tables[0].columns.length).toBe(initialColCount + 1);

    const addedTable = addTableToWorkbook(wb, 'Risks');
    wb = addedTable.workbook;
    expect(wb.tables.some((t) => t.name === 'Risks')).toBe(true);

    saveWorkbook(wb);
    const reloaded = loadWorkbook();
    expect(reloaded.tables.length).toBe(wb.tables.length);
    expect(reloaded.tables[0].columns.some((c) => c.name === 'MarginPct')).toBe(true);
    expect(window.localStorage.getItem(WORKBOOK_STORAGE_KEY)).toContain('PRJ-200');

    wb = deleteRowFromTable(wb, 'Projects', added.row.id);
    expect(wb.tables[0].rows.length).toBe(initialRowCount);

    wb = deleteColumnFromTable(wb, 'Projects', 'MarginPct');
    expect(wb.tables[0].columns.length).toBe(initialColCount);
  });

  it('exports evaluated table rows to RFC-4180 CSV and imports typed CSV tables', () => {
    const wb = createSeedWorkbook();
    const csv = exportTableToCsv(wb, 'Projects');
    const lines = csv.split('\r\n');
    expect(lines[0]).toContain('Code,Name,Owner,OwnerRole,Status,Budget,Spent');
    // Verified evaluated formula value (56000) and resolved Reference name (Elena Vance)
    expect(lines[1]).toContain('PRJ-101,Core Formula Engine v2,Elena Vance,Staff Systems Engineer');
    expect(lines[1]).toContain(',56000,29000,');

    const imported = parseCsvToTable(
      'Item,Cost,Qty,Date,Active\n"Widget, Pro",$120.50,4,2026-06-15,true\nBasic,$45,2,2026-06-16,false\n',
      'Inventory',
    );
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.table.rows).toHaveLength(2);
      expect(imported.table.columns.map((c) => c.type)).toEqual([
        'Text',
        'Currency',
        'Numeric',
        'Date',
        'Toggle',
      ]);
      expect(imported.table.rows[0].cells.Item).toBe('Widget, Pro');
      expect(imported.table.rows[0].cells.Cost).toBe(120.5);
      expect(imported.table.rows[0].cells.Active).toBe(true);
    }
  });

  it('round-trips full workbook JSON export & import and rejects invalid JSON', () => {
    const wb = createSeedWorkbook();
    const exported = exportWorkbookToJson(wb);
    const parsed = importWorkbookFromJson(exported);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.workbook.tables).toHaveLength(4);
      expect(parsed.workbook.name).toBe(wb.name);
    }

    const bad = importWorkbookFromJson('{"tables":[]}');
    expect(bad.ok).toBe(false);
  });
});
