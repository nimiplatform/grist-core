import { useState } from 'react';
import {
  CheckCircle2,
  DollarSign,
  FolderKanban,
  Link2,
  Plus,
  Receipt,
} from 'lucide-react';
import {
  formatCurrency,
  formatNumber,
  resolveReferenceLabel,
} from '@/core/formulas';
import type { CellScalar, EvaluatedWorkbook, Workbook } from '@/core/types';
import { getChoiceBadgeClass } from './GridView';

interface MasterDetailViewProps {
  readonly workbook: Workbook;
  readonly evaluated: EvaluatedWorkbook;
  readonly onUpdateCell: (
    tableId: string,
    rowId: string,
    columnId: string,
    value: CellScalar,
  ) => void;
  readonly onAddLinkedRow: (
    tableId: string,
    initialCells: Readonly<Record<string, CellScalar>>,
  ) => void;
}

export function MasterDetailView({
  workbook,
  evaluated,
  onUpdateCell,
  onAddLinkedRow,
}: MasterDetailViewProps) {
  const projectsTable =
    workbook.tables.find((t) => t.id === 'Projects') ?? workbook.tables[0];
  const tasksTable = workbook.tables.find((t) => t.id === 'Tasks');
  const budgetTable = workbook.tables.find((t) => t.id === 'Budget_Items');

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    () => projectsTable?.rows[0]?.id ?? '',
  );

  if (!projectsTable) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-slate-500">
        Add a Projects table to use the Linked Master-Detail view.
      </div>
    );
  }

  const activeProject =
    projectsTable.rows.find((r) => r.id === selectedProjectId) ??
    projectsTable.rows[0] ??
    null;

  const evalProjects = evaluated.tablesById.get(projectsTable.id);
  const evalTasks = tasksTable ? evaluated.tablesById.get(tasksTable.id) : undefined;
  const evalBudget = budgetTable ? evaluated.tablesById.get(budgetTable.id) : undefined;

  const linkedTasks =
    tasksTable && activeProject
      ? tasksTable.rows.filter((r) => r.cells.projectId === activeProject.id)
      : [];

  const linkedBudgetItems =
    budgetTable && activeProject
      ? budgetTable.rows.filter((r) => r.cells.projectId === activeProject.id)
      : [];

  const ownerCol = projectsTable.columns.find((c) => c.id === 'OwnerId');
  const activeEval = activeProject
    ? evalProjects?.rowsById.get(activeProject.id)
    : undefined;

  const budgetNum = Number(activeEval?.Budget?.value ?? 0);
  const spentNum = Number(activeEval?.Spent?.value ?? 0);
  const remainingNum = Number(activeEval?.Remaining?.value ?? budgetNum - spentNum);
  const utilPct = Number(activeEval?.UtilizationPct?.value ?? 0);
  const riskFlag = String(activeEval?.RiskFlag?.value ?? 'Healthy');

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-[var(--grist-bg)]">
      {/* Left Master Pane: Projects */}
      <section className="flex w-80 shrink-0 flex-col border-r border-[var(--grist-border)] bg-white">
        <div className="flex items-center justify-between border-b border-[var(--grist-border)] px-3.5 py-2.5">
          <div>
            <h2 className="text-xs font-semibold tracking-wide text-slate-800 uppercase">
              Master · {projectsTable.name}
            </h2>
            <p className="text-[11px] text-slate-400">
              Select a record to filter linked child tables
            </p>
          </div>
          <span className="tabular-nums rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
            {projectsTable.rows.length}
          </span>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          {projectsTable.rows.map((row) => {
            const evalRow = evalProjects?.rowsById.get(row.id);
            const selected = row.id === activeProject?.id;
            const util = Number(evalRow?.UtilizationPct?.value ?? 0);
            const risk = String(evalRow?.RiskFlag?.value ?? 'Healthy');
            const barColor =
              util > 85
                ? 'bg-rose-500'
                : util > 65
                  ? 'bg-amber-500'
                  : 'bg-emerald-500';

            return (
              <button
                key={row.id}
                type="button"
                onClick={() => setSelectedProjectId(row.id)}
                className={`w-full rounded-lg border p-3 text-left transition ${
                  selected
                    ? 'border-emerald-500 bg-emerald-50/40 shadow-xs ring-1 ring-emerald-500/30'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-formula text-[10px] font-semibold text-slate-400">
                      {String(row.cells.Code ?? row.id)}
                    </div>
                    <div className="truncate text-xs font-semibold text-slate-900">
                      {String(row.cells.Name ?? 'Untitled Project')}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${getChoiceBadgeClass(
                      risk,
                    )}`}
                  >
                    {risk}
                  </span>
                </div>

                <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                  <span>
                    {ownerCol
                      ? resolveReferenceLabel(workbook, ownerCol, row.cells.OwnerId ?? null)
                      : '—'}
                  </span>
                  <span className="tabular-nums font-medium text-slate-700">
                    {formatNumber(util)}% used
                  </span>
                </div>

                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all ${barColor}`}
                    style={{ width: `${Math.min(100, Math.max(0, util))}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Right Linked Detail Pane */}
      <section className="flex min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        {activeProject ? (
          <>
            {/* Selected Project Detail Card */}
            <div className="rounded-xl border border-[var(--grist-border)] bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-formula rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">
                      {String(activeProject.cells.Code ?? activeProject.id)}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${getChoiceBadgeClass(
                        String(activeProject.cells.Status ?? ''),
                      )}`}
                    >
                      {String(activeProject.cells.Status ?? 'Active')}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${getChoiceBadgeClass(
                        riskFlag,
                      )}`}
                    >
                      {riskFlag}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-base font-bold text-slate-900">
                    {String(activeProject.cells.Name ?? '')}
                  </h3>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                    <Link2 className="h-3.5 w-3.5 text-teal-600" />
                    Owner:{' '}
                    <span className="font-medium text-slate-700">
                      {ownerCol
                        ? resolveReferenceLabel(
                            workbook,
                            ownerCol,
                            activeProject.cells.OwnerId ?? null,
                          )
                        : '—'}
                    </span>
                    <span>·</span>
                    <span>{String(activeEval?.OwnerRole?.value ?? '')}</span>
                    <span>·</span>
                    <span>Target {String(activeProject.cells.TargetDate ?? '—')}</span>
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                    <div className="text-[10px] font-medium text-slate-500 uppercase">
                      Budget
                    </div>
                    <div className="tabular-nums mt-0.5 text-sm font-bold text-slate-900">
                      {formatCurrency(budgetNum)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-emerald-100 bg-emerald-50/50 px-3 py-2">
                    <div className="text-[10px] font-medium text-emerald-700 uppercase">
                      Spent (Live)
                    </div>
                    <div className="tabular-nums mt-0.5 text-sm font-bold text-emerald-900">
                      {formatCurrency(spentNum)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                    <div className="text-[10px] font-medium text-slate-500 uppercase">
                      Remaining
                    </div>
                    <div
                      className={`tabular-nums mt-0.5 text-sm font-bold ${
                        remainingNum < 5000 ? 'text-rose-600' : 'text-slate-900'
                      }`}
                    >
                      {formatCurrency(remainingNum)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                    <div className="text-[10px] font-medium text-slate-500 uppercase">
                      Utilization
                    </div>
                    <div className="tabular-nums mt-0.5 text-sm font-bold text-slate-900">
                      {formatNumber(utilPct)}%
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Linked Child Views: Tasks & Budget_Items */}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {/* Linked Tasks */}
              {tasksTable && (
                <div className="flex flex-col rounded-xl border border-[var(--grist-border)] bg-white shadow-xs">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <FolderKanban className="h-4 w-4 text-emerald-600" />
                      <h4 className="text-xs font-semibold text-slate-800">
                        Linked Tasks ({linkedTasks.length})
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onAddLinkedRow('Tasks', {
                          Title: 'New project deliverable',
                          projectId: activeProject.id,
                          AssigneeId: activeProject.cells.OwnerId ?? 'tm-1',
                          Status: 'Backlog',
                          Priority: 'Medium',
                          Hours: 8,
                          Rate: 135,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                    >
                      <Plus className="h-3 w-3" />
                      Add Task
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {linkedTasks.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-400">
                        No tasks linked to this project yet.
                      </div>
                    ) : (
                      linkedTasks.map((task) => {
                        const evalTask = evalTasks?.rowsById.get(task.id);
                        const cost = Number(evalTask?.LaborCost?.value ?? 0);
                        const statusCol = tasksTable.columns.find((c) => c.id === 'Status');
                        return (
                          <div
                            key={task.id}
                            className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs hover:bg-slate-50/70"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-slate-800">
                                {String(task.cells.Title ?? '')}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-400">
                                {String(task.cells.Hours ?? 0)}h × $
                                {String(task.cells.Rate ?? 0)} ={' '}
                                <span className="tabular-nums font-medium text-emerald-700">
                                  {formatCurrency(cost)}
                                </span>
                              </div>
                            </div>
                            <select
                              value={String(task.cells.Status ?? '')}
                              aria-label={`Status for ${String(task.cells.Title ?? '')}`}
                              onChange={(e) =>
                                onUpdateCell('Tasks', task.id, 'Status', e.target.value)
                              }
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium outline-none ${getChoiceBadgeClass(
                                String(task.cells.Status ?? ''),
                              )}`}
                            >
                              {(statusCol?.choices ?? ['Backlog', 'In Progress', 'Review', 'Done']).map(
                                (c) => (
                                  <option key={c} value={c} className="bg-white text-slate-900">
                                    {c}
                                  </option>
                                ),
                              )}
                            </select>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Linked Budget Items (live-feeding Projects.Spent!) */}
              {budgetTable && (
                <div className="flex flex-col rounded-xl border border-[var(--grist-border)] bg-white shadow-xs">
                  <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <Receipt className="h-4 w-4 text-teal-600" />
                      <h4 className="text-xs font-semibold text-slate-800">
                        Linked Budget Items ({linkedBudgetItems.length})
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onAddLinkedRow('Budget_Items', {
                          Item: 'New expense line item',
                          projectId: activeProject.id,
                          Category: 'Engineering',
                          Vendor: 'Internal',
                          Amount: 2500,
                          Approved: true,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800 hover:bg-teal-100"
                    >
                      <Plus className="h-3 w-3" />
                      Add Expense
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {linkedBudgetItems.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-400">
                        No expenses logged for this project yet.
                      </div>
                    ) : (
                      linkedBudgetItems.map((item) => {
                        const evalItem = evalBudget?.rowsById.get(item.id);
                        const share = Number(evalItem?.ShareOfTotal?.value ?? 0);
                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs hover:bg-slate-50/70"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-medium text-slate-800">
                                  {String(item.cells.Item ?? '')}
                                </span>
                                {item.cells.Approved && (
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                )}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400">
                                <span>{String(item.cells.Category ?? '')}</span>
                                <span>·</span>
                                <span>{String(item.cells.Vendor ?? '')}</span>
                                <span>·</span>
                                <span className="tabular-nums">
                                  {formatNumber(share)}% of total spend
                                </span>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <DollarSign className="h-3 w-3 text-slate-400" />
                              <input
                                type="number"
                                value={Number(item.cells.Amount ?? 0)}
                                aria-label={`Amount for ${String(item.cells.Item ?? '')}`}
                                onChange={(e) => {
                                  const next = Number(e.target.value);
                                  onUpdateCell(
                                    'Budget_Items',
                                    item.id,
                                    'Amount',
                                    Number.isFinite(next) ? next : 0,
                                  );
                                }}
                                className="tabular-nums w-24 rounded border border-slate-200 bg-white px-2 py-1 text-right text-xs font-semibold text-slate-800 focus:border-emerald-500 focus:outline-none"
                              />
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
            Select a project from the left pane.
          </div>
        )}
      </section>
    </div>
  );
}
