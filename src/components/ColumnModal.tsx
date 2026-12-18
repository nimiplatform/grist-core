import { useState } from 'react';
import { AlertCircle, CheckCircle2, Trash2, X } from 'lucide-react';
import { validateFormulaSyntax } from '@/core/formulas';
import { sanitizeIdentifier } from '@/core/storage';
import type {
  ColumnDef,
  ColumnType,
  FormulaDisplayFormat,
  GristTable,
  Workbook,
} from '@/core/types';

interface ColumnModalProps {
  readonly workbook: Workbook;
  readonly table: GristTable;
  readonly initialColumn: ColumnDef | null;
  readonly onClose: () => void;
  readonly onSave: (column: ColumnDef, editingColumnId?: string) => void;
  readonly onDelete?: (columnId: string) => void;
}

const COLUMN_TYPES: readonly ColumnType[] = [
  'Text',
  'Numeric',
  'Currency',
  'Date',
  'Choice',
  'Toggle',
  'Reference',
  'Formula',
];

const FORMULA_SNIPPETS = [
  '=IF($Budget > 0, ROUND($Spent / $Budget * 100, 1), 0)',
  '=SUM(Amount)',
  '=AVG(Hours)',
  '=LOOKUP(Team, "id", $OwnerId, "Name")',
  '=SUMIF(Budget_Items, "projectId", $id, "Amount")',
] as const;

export function ColumnModal({
  workbook,
  table,
  initialColumn,
  onClose,
  onSave,
  onDelete,
}: ColumnModalProps) {
  const isEditing = initialColumn !== null;
  const [name, setName] = useState(initialColumn?.name ?? '');
  const [type, setType] = useState<ColumnType>(initialColumn?.type ?? 'Formula');
  const [formula, setFormula] = useState(initialColumn?.formula ?? '=');
  const [format, setFormat] = useState<FormulaDisplayFormat>(
    initialColumn?.format ?? 'auto',
  );
  const [choicesText, setChoicesText] = useState(
    initialColumn?.choices?.join(', ') ?? 'Option A, Option B, Option C',
  );
  const [refTableId, setRefTableId] = useState(
    initialColumn?.refTableId ??
      workbook.tables.find((t) => t.id !== table.id)?.id ??
      table.id,
  );
  const targetRefTable = workbook.tables.find((t) => t.id === refTableId);
  const [refDisplayCol, setRefDisplayCol] = useState(
    initialColumn?.refDisplayCol ??
      targetRefTable?.columns[0]?.id ??
      'Name',
  );

  const formulaCheck =
    type === 'Formula' ? validateFormulaSyntax(formula) : { ok: true as const };

  const canSave =
    name.trim().length > 0 && (type !== 'Formula' || formulaCheck.ok);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;

    const colId = initialColumn?.id ?? sanitizeIdentifier(name, 'Column');
    const parsedChoices = choicesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const col: ColumnDef = {
      id: colId,
      name: name.trim(),
      type,
      width: initialColumn?.width ?? (type === 'Text' ? 180 : 124),
      ...(type === 'Formula' ? { formula: formula.trim(), format } : {}),
      ...(type === 'Choice'
        ? { choices: parsedChoices.length > 0 ? parsedChoices : ['Default'] }
        : {}),
      ...(type === 'Reference'
        ? { refTableId, refDisplayCol }
        : {}),
    };

    onSave(col, initialColumn?.id);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="column-modal-title"
        className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <h2 id="column-modal-title" className="text-sm font-semibold text-slate-900">
            {isEditing ? `Edit Column · ${initialColumn.name}` : `Add Column to ${table.name}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close column editor"
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Column Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. MarginPct"
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Column Type
              </label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as ColumnType)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
              >
                {COLUMN_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {type === 'Formula' && (
            <div className="space-y-2.5 rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-emerald-900">
                  Reactive Formula Expression
                </label>
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as FormulaDisplayFormat)}
                  aria-label="Formula display format"
                  className="rounded border border-emerald-200 bg-white px-2 py-0.5 text-xs text-slate-700"
                >
                  <option value="auto">Auto Format</option>
                  <option value="number">Number</option>
                  <option value="currency">Currency ($)</option>
                  <option value="percent">Percent (%)</option>
                  <option value="text">Text</option>
                </select>
              </div>

              <textarea
                rows={3}
                value={formula}
                onChange={(e) => setFormula(e.target.value)}
                placeholder="=IF($Budget > 0, ROUND(($Budget - $Spent) / $Budget * 100, 1), 0)"
                className="font-formula w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
              />

              <div className="flex items-center gap-1.5 text-xs">
                {formulaCheck.ok ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Valid formula syntax
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-rose-600">
                    <AlertCircle className="h-3.5 w-3.5" />
                    {formulaCheck.error}
                  </span>
                )}
              </div>

              <div>
                <div className="mb-1 text-[11px] font-medium text-slate-500">
                  Insert field reference:
                </div>
                <div className="flex flex-wrap gap-1">
                  {table.columns.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setFormula((prev) => `${prev}${prev.endsWith('=') || prev.endsWith(' ') ? '' : ' '}$${c.id}`)
                      }
                      className="font-formula rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] text-slate-700 hover:border-emerald-400 hover:text-emerald-700"
                    >
                      ${c.id}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1 text-[11px] font-medium text-slate-500">
                  Examples:
                </div>
                <div className="flex flex-wrap gap-1">
                  {FORMULA_SNIPPETS.slice(0, 3).map((snip) => (
                    <button
                      key={snip}
                      type="button"
                      onClick={() => setFormula(snip)}
                      className="font-formula max-w-full truncate rounded border border-emerald-200 bg-white px-1.5 py-0.5 text-[10px] text-emerald-800 hover:bg-emerald-50"
                    >
                      {snip}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {type === 'Choice' && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Choice Options (comma-separated)
              </label>
              <input
                type="text"
                value={choicesText}
                onChange={(e) => setChoicesText(e.target.value)}
                placeholder="Backlog, In Progress, Review, Done"
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}

          {type === 'Reference' && (
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Target Table
                </label>
                <select
                  value={refTableId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setRefTableId(nextId);
                    const nextTbl = workbook.tables.find((t) => t.id === nextId);
                    if (nextTbl?.columns[0]) {
                      setRefDisplayCol(nextTbl.columns[0].id);
                    }
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  {workbook.tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Display Column
                </label>
                <select
                  value={refDisplayCol}
                  onChange={(e) => setRefDisplayCol(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  {(targetRefTable?.columns ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-slate-100 pt-3">
            {isEditing && onDelete && table.columns.length > 1 ? (
              <button
                type="button"
                onClick={() => {
                  onDelete(initialColumn.id);
                  onClose();
                }}
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Column
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSave}
                className="rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
              >
                {isEditing ? 'Save Column' : 'Add Column'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
