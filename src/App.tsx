import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Sigma } from 'lucide-react';
import { AiAnalystDrawer } from '@/components/AiAnalystDrawer';
import { ChartsView } from '@/components/ChartsView';
import { ColumnModal } from '@/components/ColumnModal';
import { GridView } from '@/components/GridView';
import { KanbanView } from '@/components/KanbanView';
import { MasterDetailView } from '@/components/MasterDetailView';
import { TableSidebar } from '@/components/TableSidebar';
import { TopToolbar } from '@/components/TopToolbar';
import {
  exportTableToCsv,
  exportWorkbookToJson,
  importWorkbookFromJson,
  parseCsvToTable,
} from '@/core/csv';
import { evaluateWorkbook } from '@/core/formulas';
import {
  addRowToTable,
  addTableToWorkbook,
  deleteColumnFromTable,
  deleteRowFromTable,
  deleteTableFromWorkbook,
  loadWorkbook,
  resetWorkbookToSeed,
  sanitizeIdentifier,
  saveWorkbook,
  updateCellValue,
  upsertColumnInTable,
} from '@/core/storage';
import type {
  CellScalar,
  ColumnDef,
  SortConfig,
  ViewMode,
  Workbook,
} from '@/core/types';
import type { RecommendedFormulaColumn } from '@/nimi/analyst';
import { attachGristIntegrationProvider } from '@/nimi/integration-provider';
import { attachPassiveNimiLifecycle } from '@/nimi/lifecycle';

const MAX_UNDO_HISTORY = 25;

function triggerTextDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function App() {
  const [workbook, setWorkbook] = useState<Workbook>(() => loadWorkbook());
  const [undoStack, setUndoStack] = useState<readonly Workbook[]>([]);
  const [activeTableId, setActiveTableId] = useState<string>(
    () => workbook.tables[0]?.id ?? 'Projects',
  );
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortConfig, setSortConfig] = useState<SortConfig | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [columnModalState, setColumnModalState] = useState<{
    open: boolean;
    editing: ColumnDef | null;
  }>({ open: false, editing: null });
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(
    null,
  );
  const [abortCounter, setAbortCounter] = useState(0);
  const [sessionResetCounter, setSessionResetCounter] = useState(0);

  const workbookRef = useRef<Workbook>(workbook);
  workbookRef.current = workbook;

  // Persist every local workbook edit automatically
  useEffect(() => {
    saveWorkbook(workbook);
  }, [workbook]);

  // Auto-dismiss transient local notifications
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Passive Nimi lifecycle: retains all local workbook data on transient disconnect
  useEffect(() => {
    return attachPassiveNimiLifecycle({
      onAbortInFlightWork: () => {
        setAbortCounter((c) => c + 1);
      },
      onAccountSessionCleared: () => {
        setSessionResetCounter((c) => c + 1);
      },
    });
  }, []);

  // Passive cross-app integration provider (`grist.tables.v1`)
  useEffect(() => {
    return attachGristIntegrationProvider({
      bridge: {
        readWorkbook: () => workbookRef.current,
        writeWorkbook: (next) => {
          saveWorkbook(next);
          setWorkbook(next);
        },
      },
    });
  }, []);

  const commitWorkbook = useCallback((updater: (prev: Workbook) => Workbook) => {
    setWorkbook((prev) => {
      const next = updater(prev);
      if (next === prev) return prev;
      setUndoStack((hist) => [...hist.slice(-(MAX_UNDO_HISTORY - 1)), prev]);
      return next;
    });
  }, []);

  const evaluated = useMemo(() => evaluateWorkbook(workbook), [workbook]);

  const activeTable =
    workbook.tables.find((t) => t.id === activeTableId) ?? workbook.tables[0];

  const handleSelectTable = (tableId: string) => {
    setActiveTableId(tableId);
    setSortConfig(null);
  };

  const handleUndo = () => {
    setUndoStack((hist) => {
      if (hist.length === 0) return hist;
      const previous = hist[hist.length - 1];
      setWorkbook(previous);
      if (!previous.tables.some((t) => t.id === activeTableId) && previous.tables[0]) {
        setActiveTableId(previous.tables[0].id);
      }
      return hist.slice(0, -1);
    });
  };

  const handleToggleSort = (columnId: string) => {
    setSortConfig((prev) => {
      if (prev?.columnId !== columnId) {
        return { columnId, direction: 'asc' };
      }
      if (prev.direction === 'asc') {
        return { columnId, direction: 'desc' };
      }
      return null;
    });
  };

  const handleUpdateCell = (
    tableId: string,
    rowId: string,
    columnId: string,
    value: CellScalar,
  ) => {
    commitWorkbook((prev) => updateCellValue(prev, tableId, rowId, columnId, value));
  };

  const handleAddRow = (
    tableId: string,
    initialCells: Readonly<Record<string, CellScalar>> = {},
  ) => {
    commitWorkbook((prev) => addRowToTable(prev, tableId, initialCells).workbook);
  };

  const handleDeleteRow = (tableId: string, rowId: string) => {
    commitWorkbook((prev) => deleteRowFromTable(prev, tableId, rowId));
  };

  const handleSaveColumn = (col: ColumnDef, editingColumnId?: string) => {
    if (!activeTable) return;
    commitWorkbook((prev) =>
      upsertColumnInTable(prev, activeTable.id, col, editingColumnId),
    );
    setColumnModalState({ open: false, editing: null });
  };

  const handleDeleteColumn = (columnId: string) => {
    if (!activeTable) return;
    commitWorkbook((prev) => deleteColumnFromTable(prev, activeTable.id, columnId));
  };

  const handleQuickUpdateFormula = (columnId: string, formula: string) => {
    if (!activeTable) return;
    const existing = activeTable.columns.find((c) => c.id === columnId);
    if (!existing) return;
    commitWorkbook((prev) =>
      upsertColumnInTable(prev, activeTable.id, { ...existing, formula }, columnId),
    );
  };

  const handleAddTable = (name: string) => {
    let createdId = activeTableId;
    commitWorkbook((prev) => {
      const res = addTableToWorkbook(prev, name);
      createdId = res.table.id;
      return res.workbook;
    });
    setActiveTableId(createdId);
    setViewMode('grid');
  };

  const handleDeleteTable = (tableId: string) => {
    commitWorkbook((prev) => deleteTableFromWorkbook(prev, tableId));
    if (activeTableId === tableId) {
      const remaining = workbook.tables.find((t) => t.id !== tableId);
      if (remaining) setActiveTableId(remaining.id);
    }
  };

  const handleExportCsv = () => {
    if (!activeTable) return;
    const csv = exportTableToCsv(workbook, activeTable.id);
    triggerTextDownload(`${activeTable.name}.csv`, csv, 'text/csv;charset=utf-8');
    setNotice({ kind: 'info', text: `Exported ${activeTable.name}.csv` });
  };

  const handleExportJson = () => {
    const json = exportWorkbookToJson(workbook);
    const slug = sanitizeIdentifier(workbook.name, 'grist-workbook').toLowerCase();
    triggerTextDownload(`${slug}.json`, json, 'application/json;charset=utf-8');
    setNotice({ kind: 'info', text: `Exported workbook JSON (${workbook.tables.length} tables)` });
  };

  const handleImportCsvFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const baseName = file.name.replace(/\.csv$/i, '') || 'Imported_CSV';
      const result = parseCsvToTable(text, baseName);
      if (!result.ok) {
        setNotice({ kind: 'error', text: result.error });
        return;
      }
      let newTableId = result.table.id;
      commitWorkbook((prev) => {
        const added = addTableToWorkbook(
          prev,
          result.table.name,
          result.table.description,
          result.table.columns,
          result.table.rows,
        );
        newTableId = added.table.id;
        return added.workbook;
      });
      setActiveTableId(newTableId);
      setViewMode('grid');
      setNotice({
        kind: 'info',
        text: `Imported "${result.table.name}" (${result.table.rows.length} rows)`,
      });
    };
    reader.readAsText(file);
  };

  const handleImportJsonFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const result = importWorkbookFromJson(text);
      if (!result.ok) {
        setNotice({ kind: 'error', text: result.error });
        return;
      }
      commitWorkbook(() => result.workbook);
      setActiveTableId(result.workbook.tables[0].id);
      setViewMode('grid');
      setNotice({
        kind: 'info',
        text: `Imported workbook "${result.workbook.name}" (${result.workbook.tables.length} tables)`,
      });
    };
    reader.readAsText(file);
  };

  const handleResetDemo = () => {
    const fresh = resetWorkbookToSeed();
    setUndoStack((hist) => [...hist.slice(-(MAX_UNDO_HISTORY - 1)), workbook]);
    setWorkbook(fresh);
    setActiveTableId(fresh.tables[0].id);
    setSortConfig(null);
    setSearchQuery('');
    setNotice({ kind: 'info', text: 'Demo workbook restored to default relational seed.' });
  };

  const handleApplyFormulaColumn = (rec: RecommendedFormulaColumn) => {
    const targetTable =
      workbook.tables.find(
        (t) =>
          t.name.toLowerCase() === rec.tableName.toLowerCase() ||
          t.id.toLowerCase() === rec.tableName.toLowerCase(),
      ) ?? activeTable;

    if (!targetTable) return;

    const newCol: ColumnDef = {
      id: sanitizeIdentifier(rec.columnName, 'FormulaCol'),
      name: rec.columnName,
      type: 'Formula',
      formula: rec.formula,
      format: rec.format,
      width: 132,
    };

    commitWorkbook((prev) => upsertColumnInTable(prev, targetTable.id, newCol));
    setActiveTableId(targetTable.id);
    setViewMode('grid');
    setNotice({
      kind: 'info',
      text: `Applied formula column "${rec.columnName}" on ${targetTable.name}`,
    });
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--grist-bg)] text-[var(--grist-ink)]">
      <TopToolbar
        workbookName={workbook.name}
        viewMode={viewMode}
        searchQuery={searchQuery}
        canUndo={undoStack.length > 0}
        undoDepth={undoStack.length}
        aiOpen={aiOpen}
        onRenameWorkbook={(name) =>
          commitWorkbook((prev) => ({
            ...prev,
            name,
            updatedAt: new Date().toISOString(),
          }))
        }
        onChangeView={setViewMode}
        onSearchChange={setSearchQuery}
        onUndo={handleUndo}
        onExportCsv={handleExportCsv}
        onExportJson={handleExportJson}
        onImportCsvFile={handleImportCsvFile}
        onImportJsonFile={handleImportJsonFile}
        onResetDemo={handleResetDemo}
        onToggleAi={() => setAiOpen((open) => !open)}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <TableSidebar
          workbook={workbook}
          activeTableId={activeTable?.id ?? ''}
          onSelectTable={(id) => {
            handleSelectTable(id);
            if (viewMode === 'charts') setViewMode('grid');
          }}
          onAddTable={handleAddTable}
          onDeleteTable={handleDeleteTable}
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Active Table Metadata & Live Row/Col Count Strip */}
          {activeTable && (
            <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-[var(--grist-border)] bg-white px-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <h1 className="truncate text-sm font-bold text-slate-900">
                  {activeTable.name}
                </h1>
                <span className="hidden truncate text-xs text-slate-400 lg:inline">
                  {activeTable.description}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                    <span data-testid="grist-row-count" className="tabular-nums font-semibold">
                      {activeTable.rows.length}
                    </span>{' '}
                    rows
                  </span>
                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800">
                    <span data-testid="grist-col-count" className="tabular-nums font-semibold">
                      {activeTable.columns.length}
                    </span>{' '}
                    cols
                  </span>
                </div>

                {viewMode === 'grid' && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setColumnModalState({ open: true, editing: null })}
                      className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Sigma className="h-3.5 w-3.5 text-emerald-600" />
                      <span className="hidden sm:inline">Add Column</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddRow(activeTable.id)}
                      className="inline-flex h-7 items-center gap-1 rounded bg-emerald-600 px-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Row</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Transient Local Action Notification */}
          {notice && (
            <div
              role="status"
              className={`shrink-0 border-b px-4 py-1.5 text-xs font-medium ${
                notice.kind === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {notice.text}
            </div>
          )}

          {/* Active View Workspace */}
          {viewMode === 'grid' && activeTable && (
            <GridView
              workbook={workbook}
              table={activeTable}
              evaluatedTable={evaluated.tablesById.get(activeTable.id)}
              searchQuery={searchQuery}
              sortConfig={sortConfig}
              onToggleSort={handleToggleSort}
              onUpdateCell={(rowId, colId, val) =>
                handleUpdateCell(activeTable.id, rowId, colId, val)
              }
              onAddRow={() => handleAddRow(activeTable.id)}
              onDeleteRow={(rowId) => handleDeleteRow(activeTable.id, rowId)}
              onOpenAddColumn={() =>
                setColumnModalState({ open: true, editing: null })
              }
              onOpenEditColumn={(col) =>
                setColumnModalState({ open: true, editing: col })
              }
              onQuickUpdateFormula={handleQuickUpdateFormula}
            />
          )}

          {viewMode === 'master-detail' && (
            <MasterDetailView
              workbook={workbook}
              evaluated={evaluated}
              onUpdateCell={handleUpdateCell}
              onAddLinkedRow={handleAddRow}
            />
          )}

          {viewMode === 'kanban' && (
            <KanbanView
              workbook={workbook}
              evaluated={evaluated}
              activeTableId={activeTable?.id ?? ''}
              searchQuery={searchQuery}
              onUpdateCell={handleUpdateCell}
              onAddRowWithCells={handleAddRow}
            />
          )}

          {viewMode === 'charts' && (
            <ChartsView workbook={workbook} evaluated={evaluated} />
          )}
        </main>

        {/* On-Demand AI Formula & Data Analyst Drawer */}
        <AiAnalystDrawer
          open={aiOpen}
          workbook={workbook}
          activeTableId={activeTable?.id ?? 'Projects'}
          abortSignalCounter={abortCounter}
          sessionResetCounter={sessionResetCounter}
          onClose={() => setAiOpen(false)}
          onApplyFormulaColumn={handleApplyFormulaColumn}
        />
      </div>

      {/* Column Designer Modal */}
      {columnModalState.open && activeTable && (
        <ColumnModal
          workbook={workbook}
          table={activeTable}
          initialColumn={columnModalState.editing}
          onClose={() => setColumnModalState({ open: false, editing: null })}
          onSave={handleSaveColumn}
          onDelete={handleDeleteColumn}
        />
      )}
    </div>
  );
}
export default App;
