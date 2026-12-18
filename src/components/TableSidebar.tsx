import { useState } from 'react';
import { Link2, Plus, Table2, Trash2 } from 'lucide-react';
import type { Workbook } from '@/core/types';

interface TableSidebarProps {
  readonly workbook: Workbook;
  readonly activeTableId: string;
  readonly onSelectTable: (tableId: string) => void;
  readonly onAddTable: (name: string) => void;
  readonly onDeleteTable: (tableId: string) => void;
}

export function TableSidebar({
  workbook,
  activeTableId,
  onSelectTable,
  onAddTable,
  onDeleteTable,
}: TableSidebarProps) {
  const [creating, setCreating] = useState(false);
  const [newTableName, setNewTableName] = useState('');

  const handleCreate = () => {
    const trimmed = newTableName.trim();
    if (!trimmed) {
      setCreating(false);
      return;
    }
    onAddTable(trimmed);
    setNewTableName('');
    setCreating(false);
  };

  // Discover relational reference links across tables for the schema panel
  const relations: { from: string; col: string; to: string }[] = [];
  for (const tbl of workbook.tables) {
    for (const col of tbl.columns) {
      if (col.type === 'Reference' && col.refTableId) {
        const target = workbook.tables.find((t) => t.id === col.refTableId);
        if (target) {
          relations.push({ from: tbl.name, col: col.id, to: target.name });
        }
      }
    }
  }

  return (
    <aside className="flex w-52 shrink-0 flex-col border-r border-[var(--grist-border)] bg-[#fafbfc]">
      <div className="flex items-center justify-between px-3 pt-3 pb-2">
        <span className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
          Tables ({workbook.tables.length})
        </span>
        <button
          type="button"
          onClick={() => setCreating(true)}
          title="Add new table"
          className="flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      <nav aria-label="Workbook tables" className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
        {workbook.tables.map((table) => {
          const active = table.id === activeTableId;
          const formulaCount = table.columns.filter((c) => c.type === 'Formula').length;
          return (
            <div
              key={table.id}
              className={`group flex items-center justify-between rounded-md px-2 py-1.5 text-xs transition ${
                active
                  ? 'bg-emerald-50 font-semibold text-emerald-900 ring-1 ring-emerald-200/80'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectTable(table.id)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <Table2
                  className={`h-3.5 w-3.5 shrink-0 ${
                    active ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">{table.name}</span>
              </button>
              <div className="flex items-center gap-1">
                {formulaCount > 0 && (
                  <span
                    title={`${formulaCount} live formula column${formulaCount > 1 ? 's' : ''}`}
                    className="font-formula rounded bg-emerald-100/80 px-1 py-0.2 text-[10px] font-medium text-emerald-700"
                  >
                    fx
                  </span>
                )}
                <span className="tabular-nums text-[11px] text-slate-400">
                  {table.rows.length}
                </span>
                {workbook.tables.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteTable(table.id)}
                    title={`Delete table ${table.name}`}
                    className="hidden rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 group-hover:inline-flex"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {creating && (
          <div className="mt-1 rounded-md border border-emerald-400 bg-white p-1.5 shadow-xs">
            <input
              type="text"
              value={newTableName}
              autoFocus
              placeholder="Table name..."
              onChange={(e) => setNewTableName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate();
                if (e.key === 'Escape') {
                  setCreating(false);
                  setNewTableName('');
                }
              }}
              className="w-full text-xs text-slate-800 outline-none"
            />
            <div className="mt-1.5 flex justify-end gap-1">
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setNewTableName('');
                }}
                className="rounded px-1.5 py-0.5 text-[11px] text-slate-500 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCreate}
                className="rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-700"
              >
                Add
              </button>
            </div>
          </div>
        )}
      </nav>

      {/* Relational Links Reference */}
      {relations.length > 0 && (
        <div className="border-t border-[var(--grist-border)] px-3 py-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            <Link2 className="h-3 w-3 text-teal-600" />
            <span>Relations</span>
          </div>
          <ul className="space-y-1">
            {relations.slice(0, 5).map((rel) => (
              <li
                key={`${rel.from}.${rel.col}`}
                className="truncate text-[11px] text-slate-600"
                title={`${rel.from}.${rel.col} → ${rel.to}`}
              >
                <span className="font-medium text-slate-800">{rel.from}</span>
                <span className="text-slate-400">.{rel.col} → </span>
                <span className="font-medium text-teal-700">{rel.to}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
