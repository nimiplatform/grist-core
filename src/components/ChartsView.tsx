import { formatCurrency, formatNumber } from '@/core/formulas';
import type { EvaluatedWorkbook, Workbook } from '@/core/types';

interface ChartsViewProps {
  readonly workbook: Workbook;
  readonly evaluated: EvaluatedWorkbook;
}

const DONUT_PALETTE = ['#16B378', '#2CB0AF', '#F59E0B', '#6366F1', '#EC4899', '#64748B'];

export function ChartsView({ workbook, evaluated }: ChartsViewProps) {
  const projectsTable = workbook.tables.find((t) => t.id === 'Projects');
  const budgetTable = workbook.tables.find((t) => t.id === 'Budget_Items');
  const tasksTable = workbook.tables.find((t) => t.id === 'Tasks');

  const evalProjects = projectsTable
    ? evaluated.tablesById.get(projectsTable.id)
    : undefined;
  const evalTasks = tasksTable ? evaluated.tablesById.get(tasksTable.id) : undefined;

  const projectBars = (projectsTable?.rows ?? []).map((row) => {
    const ev = evalProjects?.rowsById.get(row.id);
    const budget = Number(ev?.Budget?.value ?? 0);
    const spent = Number(ev?.Spent?.value ?? 0);
    const util = budget > 0 ? (spent / budget) * 100 : 0;
    return {
      id: row.id,
      code: String(row.cells.Code ?? row.id),
      name: String(row.cells.Name ?? row.id),
      budget,
      spent,
      util,
    };
  });

  const totalBudget = projectBars.reduce((acc, p) => acc + p.budget, 0);
  const totalSpent = projectBars.reduce((acc, p) => acc + p.spent, 0);
  const totalRemaining = totalBudget - totalSpent;
  const overallUtil = totalBudget > 0 ? (totalSpent / totalBudget) * 100 : 0;
  const maxProjectDollar = Math.max(
    1,
    ...projectBars.map((p) => Math.max(p.budget, p.spent)),
  );

  // Category spend rollup from Budget_Items
  const categoryMap = new Map<string, number>();
  for (const row of budgetTable?.rows ?? []) {
    const cat = String(row.cells.Category ?? 'Other') || 'Other';
    const amt = Number(row.cells.Amount ?? 0);
    categoryMap.set(cat, (categoryMap.get(cat) ?? 0) + (Number.isFinite(amt) ? amt : 0));
  }
  const categorySlices = [...categoryMap.entries()]
    .map(([label, amount]) => ({ label, amount }))
    .sort((a, b) => b.amount - a.amount);
  const categoryTotal = categorySlices.reduce((acc, s) => acc + s.amount, 0) || 1;

  // Task status rollup
  const statusMap = new Map<string, { count: number; hours: number; cost: number }>();
  for (const row of tasksTable?.rows ?? []) {
    const status = String(row.cells.Status ?? 'Other');
    const hours = Number(row.cells.Hours ?? 0);
    const cost = Number(evalTasks?.rowsById.get(row.id)?.LaborCost?.value ?? 0);
    const prev = statusMap.get(status) ?? { count: 0, hours: 0, cost: 0 };
    statusMap.set(status, {
      count: prev.count + 1,
      hours: prev.hours + hours,
      cost: prev.cost + cost,
    });
  }
  const statusBars = [...statusMap.entries()].map(([status, stats]) => ({
    status,
    ...stats,
  }));
  const maxHours = Math.max(1, ...statusBars.map((s) => s.hours));
  const totalLabor = statusBars.reduce((acc, s) => acc + s.cost, 0);

  // Build SVG Donut geometry
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  let cumulativeFraction = 0;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--grist-bg)] p-4">
      <div className="mx-auto max-w-6xl space-y-4">
        {/* Top KPI Strip */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-[var(--grist-border)] bg-white p-3.5 shadow-2xs">
            <div className="text-[11px] font-medium text-slate-500 uppercase">
              Portfolio Budget
            </div>
            <div className="tabular-nums mt-1 text-xl font-bold text-slate-900">
              {formatCurrency(totalBudget)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              Across {projectBars.length} projects
            </div>
          </div>

          <div className="rounded-xl border border-[var(--grist-border)] bg-white p-3.5 shadow-2xs">
            <div className="text-[11px] font-medium text-slate-500 uppercase">
              Live Recorded Spend
            </div>
            <div className="tabular-nums mt-1 text-xl font-bold text-emerald-700">
              {formatCurrency(totalSpent)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {formatNumber(overallUtil)}% of total budget
            </div>
          </div>

          <div className="rounded-xl border border-[var(--grist-border)] bg-white p-3.5 shadow-2xs">
            <div className="text-[11px] font-medium text-slate-500 uppercase">
              Remaining Headroom
            </div>
            <div className="tabular-nums mt-1 text-xl font-bold text-slate-900">
              {formatCurrency(totalRemaining)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              Auto-recomputed from Budget_Items
            </div>
          </div>

          <div className="rounded-xl border border-[var(--grist-border)] bg-white p-3.5 shadow-2xs">
            <div className="text-[11px] font-medium text-slate-500 uppercase">
              Tracked Task Labor
            </div>
            <div className="tabular-nums mt-1 text-xl font-bold text-teal-700">
              {formatCurrency(totalLabor)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              {tasksTable?.rows.length ?? 0} linked deliverables
            </div>
          </div>
        </div>

        {/* Main Charts Row */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* SVG Grouped Horizontal Bar Chart: Budget vs Spent */}
          <div className="rounded-xl border border-[var(--grist-border)] bg-white p-4 shadow-2xs lg:col-span-7">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Budget vs. Live Spent by Project
                </h3>
                <p className="text-xs text-slate-500">
                  Color-coded by utilization threshold (&gt;85% High Risk, &gt;65% Watch)
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-xs bg-slate-200" />
                  Budget
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500" />
                  Spent
                </span>
              </div>
            </div>

            <svg
              viewBox="0 0 540 240"
              role="img"
              aria-label="Budget versus Spent bar chart by project"
              className="h-60 w-full"
            >
              {projectBars.map((p, idx) => {
                const y = 14 + idx * 44;
                const budgetW = (p.budget / maxProjectDollar) * 320;
                const spentW = (p.spent / maxProjectDollar) * 320;
                const spentFill =
                  p.util > 85 ? '#EF4444' : p.util > 65 ? '#F59E0B' : '#16B378';
                return (
                  <g key={p.id}>
                    <text
                      x="0"
                      y={y + 13}
                      className="fill-slate-700 text-[11px] font-medium"
                    >
                      {p.code}
                    </text>
                    <text
                      x="0"
                      y={y + 27}
                      className="fill-slate-400 text-[10px]"
                    >
                      {p.name.length > 18 ? `${p.name.slice(0, 17)}…` : p.name}
                    </text>

                    {/* Budget background bar */}
                    <rect
                      x="130"
                      y={y + 4}
                      width={Math.max(4, budgetW)}
                      height="11"
                      rx="3"
                      fill="#E2E8F0"
                    />
                    {/* Spent foreground bar */}
                    <rect
                      x="130"
                      y={y + 18}
                      width={Math.max(4, spentW)}
                      height="11"
                      rx="3"
                      fill={spentFill}
                    />
                    <text
                      x={136 + Math.max(budgetW, spentW)}
                      y={y + 24}
                      className="fill-slate-700 text-[10.5px] font-semibold"
                    >
                      {formatCurrency(p.spent)} ({Math.round(p.util)}%)
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* SVG Donut Chart: Spend by Category */}
          <div className="rounded-xl border border-[var(--grist-border)] bg-white p-4 shadow-2xs lg:col-span-5">
            <h3 className="text-sm font-semibold text-slate-900">
              Spend Breakdown by Category
            </h3>
            <p className="mb-3 text-xs text-slate-500">
              Aggregated live from Budget_Items
            </p>

            <div className="flex flex-col items-center gap-4 sm:flex-row">
              <svg
                viewBox="0 0 160 160"
                role="img"
                aria-label="Spend distribution donut chart by category"
                className="h-40 w-40 shrink-0"
              >
                <g transform="rotate(-90 80 80)">
                  {categorySlices.map((slice, idx) => {
                    const fraction = slice.amount / categoryTotal;
                    const dash = fraction * circumference;
                    const offset = -cumulativeFraction * circumference;
                    cumulativeFraction += fraction;
                    return (
                      <circle
                        key={slice.label}
                        cx="80"
                        cy="80"
                        r={radius}
                        fill="transparent"
                        stroke={DONUT_PALETTE[idx % DONUT_PALETTE.length]}
                        strokeWidth="22"
                        strokeDasharray={`${dash} ${circumference}`}
                        strokeDashoffset={offset}
                      />
                    );
                  })}
                </g>
                <text
                  x="80"
                  y="76"
                  textAnchor="middle"
                  className="fill-slate-400 text-[10px] font-medium"
                >
                  Total
                </text>
                <text
                  x="80"
                  y="92"
                  textAnchor="middle"
                  className="fill-slate-900 text-[13px] font-bold"
                >
                  {formatCurrency(totalSpent)}
                </text>
              </svg>

              <ul className="min-w-0 flex-1 space-y-2 text-xs">
                {categorySlices.map((slice, idx) => {
                  const pct = (slice.amount / categoryTotal) * 100;
                  return (
                    <li
                      key={slice.label}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{
                            backgroundColor:
                              DONUT_PALETTE[idx % DONUT_PALETTE.length],
                          }}
                        />
                        <span className="truncate font-medium text-slate-700">
                          {slice.label}
                        </span>
                      </span>
                      <span className="tabular-nums shrink-0 text-slate-600">
                        {formatCurrency(slice.amount)}{' '}
                        <span className="text-slate-400">
                          ({Math.round(pct)}%)
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>

        {/* Task Workload Bar Strip */}
        <div className="rounded-xl border border-[var(--grist-border)] bg-white p-4 shadow-2xs">
          <h3 className="text-sm font-semibold text-slate-900">
            Task Hours & Estimated Labor Cost by Status
          </h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {statusBars.map((item) => (
              <div
                key={item.status}
                className="rounded-lg border border-slate-100 bg-slate-50/70 p-3"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                  <span>{item.status}</span>
                  <span className="tabular-nums text-slate-500">
                    {item.count} tasks
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-teal-500"
                    style={{ width: `${Math.round((item.hours / maxHours) * 100)}%` }}
                  />
                </div>
                <div className="tabular-nums mt-2 flex items-center justify-between text-[11px] text-slate-600">
                  <span>{formatNumber(item.hours)} hrs</span>
                  <span className="font-semibold text-emerald-700">
                    {formatCurrency(item.cost)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
