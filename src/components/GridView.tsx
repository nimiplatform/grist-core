import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  CheckSquare,
  DollarSign,
  Hash,
  Link2,
  ListFilter,
  Plus,
  Settings2,
  Sigma,
  Trash2,
  Type,
} from 'lucide-react';
import {
  formatCurrency,
  formatEvaluatedCell,
  formatNumber,
  resolveReferenceLabel,
  validateFormulaSyntax,
} from '@/core/formulas';
import type {
  CellScalar,
  ColumnDef,
  ColumnType,
  EvaluatedTable,
  GristTable,
  SortConfig,
  Workbook,
} from '@/core/types';

interface GridViewProps {
  readonly workbook: Workbook;
  readonly table: GristTable;
  readonly evaluatedTable: EvaluatedTable | undefined;
  readonly searchQuery: string;
  readonly sortConfig: SortConfig | null;
  readonly onToggleSort: (columnId: string) => void;
  readonly onUpdateCell: (rowId: string, columnId: string, value: CellScalar) => void;
  readonly onAddRow: () => void;
  readonly onDeleteRow: (rowId: string) => void;
  readonly onOpenAddColumn: () => void;
  readonly onOpenEditColumn: (col: ColumnDef) => void;
  readonly onQuickUpdateFormula: (columnId: string, formula: string) => void;
}

export function getChoiceBadgeClass(value: string): string {
  const v = value.trim().toLowerCase();
  if (v === 'done' || v === 'healthy' || v === 'active') {
    return 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200';
  }
  if (v === 'at risk' || v === 'high risk' || v === 'high') {
    return 'bg-rose-50 text-rose-700 ring-1 ring-rose-200';
  }
  if (v === 'watch' || v === 'review' || v === 'medium' || v === 'planning') {
    return 'bg-amber-50 text-amber-800 ring-1 ring-amber-200';
  }
  if (v === 'in progress' || v === 'engineering' || v === 'cloud infra') {
    return 'bg-sky-50 text-sky-700 ring-1 ring-sky-200';
  }
  if (v === 'security' || v === 'design') {
    return 'bg-violet-50 text-violet-700 ring-1 ring-violet-200';
  }
  return 'bg-slate-100 text-slate-700 ring-1 ring-slate-200';
}

function ColumnTypeIcon({ type }: { readonly type: ColumnType }) {
  const cls = 'h-3 w-3 shrink-0';
  switch (type) {
    case 'Text':
      return <Type className={`${cls} text-slate-400`} />;
    case 'Numeric':
      return <Hash className={`${cls} text-sky-500`} />;
    case 'Currency':
      return <DollarSign className={`${cls} text-emerald-600`} />;
    case 'Date':
      return <Calendar className={`${cls} text-indigo-500`} />;
    case 'Choice':
      return <ListFilter className={`${cls} text-amber-500`} />;
    case 'Toggle':
      return <CheckSquare className={`${cls} text-teal-600`} />;
    case 'Reference':
      return <Link2 className={`${cls} text-teal-600`} />;
    case 'Formula':
      return <Sigma className={`${cls} text-emerald-600`} />;
  }
}

export function GridView({
  workbook,
  table,
  evaluatedTable,
  searchQuery,
  sortConfig,
  onToggleSort,
  onUpdateCell,
  onAddRow,
  onDeleteRow,
  onOpenAddColumn,
  onOpenEditColumn,
  onQuickUpdateFormula,
}: GridViewProps) {
  const [selectedColId, setSelectedColId] = useState<string>(
    () =>
      table.columns.find((c) => c.type === 'Formula')?.id ??
      table.columns[0]?.id ??
      '',
  );
  const [editingFormulaDraft, setEditingFormulaDraft] = useState<string | null>(
    null,
  );
  const [editingCell, setEditingCell] = useState<{
    rowId: string;
    colId: string;
    draft: string;
  } | null>(null);

  const selectedCol =
    table.columns.find((c) => c.id === selectedColId) ?? table.columns[0] ?? null;

  const formulaValue =
    editingFormulaDraft !== null
      ? editingFormulaDraft
      : selectedCol?.type === 'Formula'
        ? selectedCol.formula ?? '='
        : '';

  const formulaCheck =
    selectedCol?.type === 'Formula' && editingFormulaDraft !== null
      ? validateFormulaSyntax(editingFormulaDraft)
      : { ok: true as const };

  const visibleRows = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    let list = [...table.rows];

    if (needle) {
      list = list.filter((row) => {
        const evalRow = evaluatedTable?.rowsById.get(row.id);
        return table.columns.some((col) => {
          const formatted = formatEvaluatedCell(evalRow?.[col.id], col, workbook);
          return formatted.toLowerCase().includes(needle);
        });
      });
    }

    if (sortConfig) {
      const sortCol = table.columns.find((c) => c.id === sortConfig.columnId);
      if (sortCol) {
        const factor = sortConfig.direction === 'asc' ? 1 : -1;
        list.sort((a, b) => {
          const evalA = evaluatedTable?.rowsById.get(a.id)?.[sortCol.id]?.value ?? null;
          const evalB = evaluatedTable?.rowsById.get(b.id)?.[sortCol.id]?.value ?? null;
          if (evalA === evalB) return 0;
          if (evalA === null) return 1;
          if (evalB === null) return -1;
          if (typeof evalA === 'number' && typeof evalB === 'number') {
            return (evalA - evalB) * factor;
          }
          const strA =
            sortCol.type === 'Reference'
              ? resolveReferenceLabel(workbook, sortCol, evalA)
              : String(evalA);
          const strB =
            sortCol.type === 'Reference'
              ? resolveReferenceLabel(workbook, sortCol, evalB)
              : String(evalB);
          return strA.localeCompare(strB) * factor;
        });
      }
    }

    return list;
  }, [table, evaluatedTable, searchQuery, sortConfig, workbook]);

  const commitCellEdit = () => {
    if (!editingCell) return;
    const col = table.columns.find((c) => c.id === editingCell.colId);
    if (col) {
      let nextVal: CellScalar = editingCell.draft;
      if (col.type === 'Numeric' || col.type === 'Currency') {
        const cleaned = editingCell.draft.replace(/[$,\s]/g, '');
        const parsed = cleaned === '' ? 0 : Number(cleaned);
        nextVal = Number.isFinite(parsed) ? parsed : 0;
      }
      onUpdateCell(editingCell.rowId, editingCell.colId, nextVal);
    }
    setEditingCell(null);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white">
      {/* Live Formula Bar */}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-[var(--grist-border)] bg-[#fafcfb] px-3">
        <div className="flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700">
          {selectedCol ? <ColumnTypeIcon type={selectedCol.type} /> : null}
          <span className="max-w-32 truncate">{selectedCol?.name ?? 'Column'}</span>
          {selectedCol && (
            <span className="text-[10px] text-slate-400">({selectedCol.type})</span>
          )}
        </div>

        <span className="font-formula text-xs font-bold text-emerald-700">fx</span>

        {selectedCol?.type === 'Formula' ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <input
              type="text"
              value={formulaValue}
              aria-label="Column formula editor"
              onChange={(e) => setEditingFormulaDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && editingFormulaDraft !== null && formulaCheck.ok) {
                  onQuickUpdateFormula(selectedCol.id, editingFormulaDraft);
                  setEditingFormulaDraft(null);
                }
                if (e.key === 'Escape') {
                  setEditingFormulaDraft(null);
                }
              }}
              className="font-formula h-7 min-w-0 flex-1 rounded border border-slate-200 bg-white px-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
            />
            {editingFormulaDraft !== null && (
              <>
                {!formulaCheck.ok && (
                  <span className="hidden text-[11px] text-rose-600 sm:inline">
                    {formulaCheck.error}
                  </span>
                )}
                <button
                  type="button"
                  disabled={!formulaCheck.ok}
                  onClick={() => {
                    if (formulaCheck.ok) {
                      onQuickUpdateFormula(selectedCol.id, editingFormulaDraft);
                      setEditingFormulaDraft(null);
                    }
                  }}
                  className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-40"
                >
                  Apply
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-between text-xs text-slate-400">
            <span className="truncate">
              {selectedCol
                ? `Typed data column (${selectedCol.type}). Click a Formula (fx) column or add a new Formula column to edit expressions.`
                : 'Select a column to inspect.'}
            </span>
            <button
              type="button"
              onClick={onOpenAddColumn}
              className="ml-2 inline-flex shrink-0 items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
            >
              <Plus className="h-3 w-3" />
              New Formula / Column
            </button>
          </div>
        )}
      </div>

      {/* Spreadsheet Grid */}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-max min-w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 bg-[#f4f7f8] shadow-[inset_0_-1px_0_0_#d8e1e6]">
            <tr>
              <th className="w-11 border-r border-[var(--grist-border)] px-2 py-2 text-center font-medium text-slate-400">
                #
              </th>
              {table.columns.map((col) => {
                const isSorted = sortConfig?.columnId === col.id;
                const isSelected = selectedCol?.id === col.id;
                return (
                  <th
                    key={col.id}
                    style={{ minWidth: col.width ?? 130 }}
                    onClick={() => {
                      setSelectedColId(col.id);
                      setEditingFormulaDraft(null);
                    }}
                    className={`group cursor-pointer border-r border-[var(--grist-border)] px-2.5 py-2 select-none ${
                      isSelected
                        ? 'bg-emerald-50/90 text-emerald-950'
                        : col.type === 'Formula'
                          ? 'bg-[#edf7f2]/70 text-slate-800'
                          : 'text-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedColId(col.id);
                          setEditingFormulaDraft(null);
                          onToggleSort(col.id);
                        }}
                        className="flex min-w-0 items-center gap-1.5 font-semibold"
                        title={`Sort by ${col.name}${col.formula ? ` (${col.formula})` : ''}`}
                      >
                        <ColumnTypeIcon type={col.type} />
                        <span className="truncate">{col.name}</span>
                        {isSorted &&
                          (sortConfig.direction === 'asc' ? (
                            <ArrowUp className="h-3 w-3 shrink-0 text-emerald-600" />
                          ) : (
                            <ArrowDown className="h-3 w-3 shrink-0 text-emerald-600" />
                          ))}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenEditColumn(col);
                        }}
                        aria-label={`Configure column ${col.name}`}
                        title="Configure column"
                        className="rounded p-0.5 text-slate-400 opacity-60 hover:bg-slate-200/70 hover:text-slate-800 hover:opacity-100"
                      >
                        <Settings2 className="h-3 w-3" />
                      </button>
                    </div>
                  </th>
                );
              })}
              <th className="w-24 border-r border-[var(--grist-border)] px-2 py-1.5">
                <button
                  type="button"
                  onClick={onOpenAddColumn}
                  className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100/70"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Column
                </button>
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-[var(--grist-border)]">
            {visibleRows.map((row, idx) => {
              const evalRow = evaluatedTable?.rowsById.get(row.id);
              return (
                <tr key={row.id} className="group hover:bg-slate-50/80">
                  <td className="tabular-nums border-r border-[var(--grist-border)] bg-[#fafbfc] px-2 py-1.5 text-center text-[11px] text-slate-400">
                    <div className="flex items-center justify-center gap-1">
                      <span className="group-hover:hidden">{idx + 1}</span>
                      <button
                        type="button"
                        onClick={() => onDeleteRow(row.id)}
                        aria-label={`Delete row ${idx + 1}`}
                        title="Delete row"
                        className="hidden rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 group-hover:inline-flex"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </td>

                  {table.columns.map((col) => {
                    const evalCell = evalRow?.[col.id];
                    const rawVal = row.cells[col.id] ?? null;
                    const isEditing =
                      editingCell?.rowId === row.id && editingCell?.colId === col.id;

                    // Formula cell (read-only reactive output)
                    if (col.type === 'Formula') {
                      const hasError = Boolean(evalCell?.error);
                      const formatted = formatEvaluatedCell(evalCell, col, workbook);
                      const isRiskText =
                        typeof evalCell?.value === 'string' &&
                        ['high risk', 'watch', 'healthy'].includes(
                          evalCell.value.toLowerCase(),
                        );

                      return (
                        <td
                          key={col.id}
                          onClick={() => {
                            setSelectedColId(col.id);
                            setEditingFormulaDraft(null);
                          }}
                          title={
                            hasError
                              ? evalCell?.errorDetail
                              : `Formula: ${col.formula ?? ''}`
                          }
                          className={`tabular-nums border-r border-[var(--grist-border)] px-2.5 py-1.5 ${
                            hasError
                              ? 'bg-rose-50/70 font-semibold text-rose-700'
                              : 'bg-[var(--grist-formula-bg)] text-slate-800'
                          } ${
                            typeof evalCell?.value === 'number' ? 'text-right font-medium' : ''
                          }`}
                        >
                          {hasError ? (
                            <span className="font-formula inline-flex items-center gap-1 text-[11px]">
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              {evalCell?.error}
                            </span>
                          ) : isRiskText ? (
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${getChoiceBadgeClass(
                                String(evalCell?.value ?? ''),
                              )}`}
                            >
                              {formatted}
                            </span>
                          ) : (
                            <span>{formatted}</span>
                          )}
                        </td>
                      );
                    }

                    // Toggle cell
                    if (col.type === 'Toggle') {
                      return (
                        <td
                          key={col.id}
                          className="border-r border-[var(--grist-border)] px-2.5 py-1.5 text-center"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(rawVal)}
                            aria-label={`${col.name} row ${idx + 1}`}
                            onChange={(e) =>
                              onUpdateCell(row.id, col.id, e.target.checked)
                            }
                            className="h-3.5 w-3.5 cursor-pointer rounded border-slate-300 accent-emerald-600"
                          />
                        </td>
                      );
                    }

                    // Choice cell
                    if (col.type === 'Choice') {
                      const strVal = String(rawVal ?? '');
                      return (
                        <td
                          key={col.id}
                          className="border-r border-[var(--grist-border)] px-2 py-1"
                        >
                          <select
                            value={strVal}
                            aria-label={`${col.name} row ${idx + 1}`}
                            onChange={(e) => onUpdateCell(row.id, col.id, e.target.value)}
                            className={`w-full cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-medium outline-none ${getChoiceBadgeClass(
                              strVal,
                            )}`}
                          >
                            {!strVal && <option value="">—</option>}
                            {(col.choices ?? []).map((opt) => (
                              <option key={opt} value={opt} className="bg-white text-slate-900">
                                {opt}
                              </option>
                            ))}
                          </select>
                        </td>
                      );
                    }

                    // Reference cell
                    if (col.type === 'Reference') {
                      const targetTable = workbook.tables.find(
                        (t) => t.id === col.refTableId,
                      );
                      return (
                        <td
                          key={col.id}
                          className="border-r border-[var(--grist-border)] px-2 py-1"
                        >
                          <select
                            value={String(rawVal ?? '')}
                            aria-label={`${col.name} row ${idx + 1}`}
                            onChange={(e) =>
                              onUpdateCell(row.id, col.id, e.target.value || null)
                            }
                            className="w-full cursor-pointer rounded border border-transparent bg-teal-50/50 px-1.5 py-0.5 text-xs font-medium text-teal-900 hover:border-teal-200 focus:border-teal-500 focus:bg-white focus:outline-none"
                          >
                            <option value="">— Unlinked —</option>
                            {(targetTable?.rows ?? []).map((targetRow) => (
                              <option key={targetRow.id} value={targetRow.id}>
                                {resolveReferenceLabel(workbook, col, targetRow.id)}
                              </option>
                            ))}
                          </select>
                        </td>
                      );
                    }

                    // Date cell
                    if (col.type === 'Date') {
                      return (
                        <td
                          key={col.id}
                          className="tabular-nums border-r border-[var(--grist-border)] px-2 py-1"
                        >
                          <input
                            type="date"
                            value={String(rawVal ?? '')}
                            aria-label={`${col.name} row ${idx + 1}`}
                            onChange={(e) => onUpdateCell(row.id, col.id, e.target.value)}
                            className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-xs text-slate-700 hover:border-slate-200 focus:border-emerald-500 focus:bg-white focus:outline-none"
                          />
                        </td>
                      );
                    }

                    // Text / Numeric / Currency inline editable cell
                    const isNumeric = col.type === 'Numeric' || col.type === 'Currency';
                    return (
                      <td
                        key={col.id}
                        onClick={() => {
                          setSelectedColId(col.id);
                          setEditingFormulaDraft(null);
                          if (!isEditing) {
                            setEditingCell({
                              rowId: row.id,
                              colId: col.id,
                              draft: rawVal === null ? '' : String(rawVal),
                            });
                          }
                        }}
                        className={`cursor-text border-r border-[var(--grist-border)] px-2.5 py-1.5 ${
                          isNumeric ? 'tabular-nums text-right' : ''
                        }`}
                      >
                        {isEditing ? (
                          <input
                            type={isNumeric ? 'number' : 'text'}
                            step="any"
                            autoFocus
                            value={editingCell.draft}
                            onChange={(e) =>
                              setEditingCell({ ...editingCell, draft: e.target.value })
                            }
                            onBlur={commitCellEdit}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitCellEdit();
                              if (e.key === 'Escape') setEditingCell(null);
                            }}
                            className={`w-full rounded border border-emerald-500 bg-white px-1.5 py-0.5 text-xs text-slate-900 outline-none ${
                              isNumeric ? 'text-right' : ''
                            }`}
                          />
                        ) : (
                          <span className="block min-h-[1rem] truncate text-slate-800">
                            {formatEvaluatedCell(evalCell, col, workbook) || (
                              <span className="text-slate-300">—</span>
                            )}
                          </span>
                        )}
                      </td>
                    );
                  })}

                  <td className="border-r border-[var(--grist-border)] px-2 py-1" />
                </tr>
              );
            })}

            {/* Add Row Footer Trigger */}
            <tr className="bg-slate-50/40 hover:bg-emerald-50/40">
              <td
                colSpan={table.columns.length + 2}
                className="border-b border-[var(--grist-border)] px-3 py-1.5"
              >
                <button
                  type="button"
                  onClick={onAddRow}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 hover:text-emerald-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add row to {table.name}
                </button>
              </td>
            </tr>
          </tbody>

          {/* Live Summary Aggregations Footer */}
          <tfoot className="sticky bottom-0 z-10 border-t-2 border-slate-200 bg-[#f4f7f8] font-medium text-slate-700">
            <tr>
              <td className="border-r border-[var(--grist-border)] px-2 py-2 text-center text-[11px] font-bold text-emerald-700">
                Σ
              </td>
              {table.columns.map((col, cIdx) => {
                const stat = evaluatedTable?.columnStats[col.id];
                if (!stat) {
                  return (
                    <td
                      key={col.id}
                      className="border-r border-[var(--grist-border)] px-2.5 py-2"
                    />
                  );
                }

                if (cIdx === 0 && stat.sum === null) {
                  return (
                    <td
                      key={col.id}
                      className="tabular-nums border-r border-[var(--grist-border)] px-2.5 py-2 text-[11px] text-slate-500"
                    >
                      COUNT {stat.nonEmptyCount}/{stat.count}
                    </td>
                  );
                }

                if (stat.sum !== null && stat.avg !== null) {
                  const isPercent = col.format === 'percent';
                  const isCurrency =
                    col.type === 'Currency' || col.format === 'currency';
                  const display = isPercent
                    ? `AVG ${formatNumber(stat.avg)}%`
                    : isCurrency
                      ? `SUM ${formatCurrency(stat.sum)}`
                      : `SUM ${formatNumber(stat.sum)}`;

                  return (
                    <td
                      key={col.id}
                      title={`Sum: ${formatNumber(stat.sum)} · Avg: ${formatNumber(stat.avg)} · Min: ${formatNumber(stat.min ?? 0)} · Max: ${formatNumber(stat.max ?? 0)}`}
                      className="tabular-nums border-r border-[var(--grist-border)] px-2.5 py-2 text-right text-[11px] font-semibold text-slate-800"
                    >
                      {display}
                    </td>
                  );
                }

                return (
                  <td
                    key={col.id}
                    className="border-r border-[var(--grist-border)] px-2.5 py-2 text-[11px] text-slate-400"
                  >
                    {stat.nonEmptyCount > 0 ? `${stat.nonEmptyCount} filled` : ''}
                  </td>
                );
              })}
              <td className="border-r border-[var(--grist-border)] px-2 py-2" />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
