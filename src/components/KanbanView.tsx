import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { formatEvaluatedCell } from '@/core/formulas';
import type { CellScalar, EvaluatedWorkbook, Workbook } from '@/core/types';
import { getChoiceBadgeClass } from './GridView';

interface KanbanViewProps {
  readonly workbook: Workbook;
  readonly evaluated: EvaluatedWorkbook;
  readonly activeTableId: string;
  readonly searchQuery: string;
  readonly onUpdateCell: (
    tableId: string,
    rowId: string,
    columnId: string,
    value: CellScalar,
  ) => void;
  readonly onAddRowWithCells: (
    tableId: string,
    initialCells: Readonly<Record<string, CellScalar>>,
  ) => void;
}

export function KanbanView({
  workbook,
  evaluated,
  activeTableId,
  searchQuery,
  onUpdateCell,
  onAddRowWithCells,
}: KanbanViewProps) {
  const tablesWithChoices = useMemo(
    () => workbook.tables.filter((t) => t.columns.some((c) => c.type === 'Choice')),
    [workbook.tables],
  );

  const defaultTable =
    tablesWithChoices.find((t) => t.id === activeTableId) ??
    tablesWithChoices.find((t) => t.id === 'Tasks') ??
    tablesWithChoices[0];

  const [selectedTableId, setSelectedTableId] = useState<string>(
    defaultTable?.id ?? '',
  );

  const boardTable =
    tablesWithChoices.find((t) => t.id === selectedTableId) ?? defaultTable;

  const choiceCols = boardTable
    ? boardTable.columns.filter((c) => c.type === 'Choice')
    : [];

  const [selectedGroupColId, setSelectedGroupColId] = useState<string>(
    choiceCols[0]?.id ?? '',
  );

  const groupCol =
    choiceCols.find((c) => c.id === selectedGroupColId) ?? choiceCols[0];

  if (!boardTable || !groupCol) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-sm text-slate-500">
        Add a Choice column to any table to organize records on a Kanban board.
      </div>
    );
  }

  const evalTable = evaluated.tablesById.get(boardTable.id);
  const lanes = groupCol.choices ?? [];
  const titleCol =
    boardTable.columns.find((c) => c.type === 'Text') ?? boardTable.columns[0];
  const refCol = boardTable.columns.find((c) => c.type === 'Reference');
  const metricCol =
    boardTable.columns.find((c) => c.type === 'Formula' && c.format === 'currency') ??
    boardTable.columns.find((c) => c.type === 'Currency') ??
    boardTable.columns.find((c) => c.type === 'Numeric');

  const needle = searchQuery.trim().toLowerCase();
  const filteredRows = boardTable.rows.filter((row) => {
    if (!needle) return true;
    const evalRow = evalTable?.rowsById.get(row.id);
    return boardTable.columns.some((c) =>
      formatEvaluatedCell(evalRow?.[c.id], c, workbook)
        .toLowerCase()
        .includes(needle),
    );
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--grist-bg)]">
      {/* Board Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--grist-border)] bg-white px-4 py-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-slate-700">Table:</span>
          <select
            value={boardTable.id}
            aria-label="Kanban source table"
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedTableId(nextId);
              const nextTbl = tablesWithChoices.find((t) => t.id === nextId);
              const nextChoice = nextTbl?.columns.find((c) => c.type === 'Choice');
              if (nextChoice) setSelectedGroupColId(nextChoice.id);
            }}
            className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-800"
          >
            {tablesWithChoices.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>

          <span className="ml-2 font-semibold text-slate-700">Group by:</span>
          <select
            value={groupCol.id}
            aria-label="Kanban group column"
            onChange={(e) => setSelectedGroupColId(e.target.value)}
            className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-800"
          >
            {choiceCols.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <span className="text-[11px] text-slate-400">
          Use arrows or status pills on cards to transition records live
        </span>
      </div>

      {/* Kanban Lanes */}
      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4">
        {lanes.map((lane, laneIdx) => {
          const laneRows = filteredRows.filter(
            (r) => String(r.cells[groupCol.id] ?? '') === lane,
          );
          return (
            <div
              key={lane}
              className="flex w-72 shrink-0 flex-col rounded-xl border border-[var(--grist-border)] bg-[#f1f5f7]/70"
            >
              <div className="flex items-center justify-between border-b border-slate-200/80 px-3 py-2.5">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${getChoiceBadgeClass(
                    lane,
                  )}`}
                >
                  {lane}
                </span>
                <span className="tabular-nums rounded bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-500">
                  {laneRows.length}
                </span>
              </div>

              <div className="flex-1 space-y-2.5 overflow-y-auto p-2.5">
                {laneRows.map((row) => {
                  const evalRow = evalTable?.rowsById.get(row.id);
                  const titleText = titleCol
                    ? formatEvaluatedCell(evalRow?.[titleCol.id], titleCol, workbook)
                    : row.id;
                  const refText = refCol
                    ? formatEvaluatedCell(evalRow?.[refCol.id], refCol, workbook)
                    : '';
                  const metricText = metricCol
                    ? formatEvaluatedCell(evalRow?.[metricCol.id], metricCol, workbook)
                    : '';

                  return (
                    <div
                      key={row.id}
                      className="rounded-lg border border-slate-200 bg-white p-3 shadow-2xs transition hover:border-emerald-300"
                    >
                      <div className="text-xs font-semibold text-slate-900">
                        {titleText || 'Untitled record'}
                      </div>

                      {refText && (
                        <div className="mt-1 inline-block rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-800">
                          {refText}
                        </div>
                      )}

                      <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2">
                        <span className="tabular-nums text-[11px] font-semibold text-emerald-700">
                          {metricText}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={laneIdx === 0}
                            aria-label={`Move card to ${lanes[laneIdx - 1] ?? ''}`}
                            title={
                              laneIdx > 0 ? `Move to ${lanes[laneIdx - 1]}` : undefined
                            }
                            onClick={() =>
                              onUpdateCell(
                                boardTable.id,
                                row.id,
                                groupCol.id,
                                lanes[laneIdx - 1],
                              )
                            }
                            className="rounded border border-slate-200 p-1 text-slate-500 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-30"
                          >
                            <ChevronLeft className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={laneIdx === lanes.length - 1}
                            aria-label={`Move card to ${lanes[laneIdx + 1] ?? ''}`}
                            title={
                              laneIdx < lanes.length - 1
                                ? `Move to ${lanes[laneIdx + 1]}`
                                : undefined
                            }
                            onClick={() =>
                              onUpdateCell(
                                boardTable.id,
                                row.id,
                                groupCol.id,
                                lanes[laneIdx + 1],
                              )
                            }
                            className="rounded border border-slate-200 p-1 text-slate-500 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-30"
                          >
                            <ChevronRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-slate-200/70 p-2">
                <button
                  type="button"
                  onClick={() =>
                    onAddRowWithCells(boardTable.id, {
                      ...(titleCol ? { [titleCol.id]: `New ${lane} item` } : {}),
                      [groupCol.id]: lane,
                    })
                  }
                  className="flex w-full items-center justify-center gap-1 rounded-md py-1.5 text-xs font-medium text-slate-600 hover:bg-white hover:text-emerald-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add card
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
