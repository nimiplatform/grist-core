import { useRef, useState } from 'react';
import {
  BarChart3,
  Columns3,
  Download,
  FileSpreadsheet,
  LayoutPanelLeft,
  RotateCcw,
  Search,
  Sparkles,
  Table2,
  Undo2,
  Upload,
} from 'lucide-react';
import type { ViewMode } from '@/core/types';
import { GristLogo } from './GristLogo';

interface TopToolbarProps {
  readonly workbookName: string;
  readonly viewMode: ViewMode;
  readonly searchQuery: string;
  readonly canUndo: boolean;
  readonly undoDepth: number;
  readonly aiOpen: boolean;
  readonly onRenameWorkbook: (name: string) => void;
  readonly onChangeView: (view: ViewMode) => void;
  readonly onSearchChange: (query: string) => void;
  readonly onUndo: () => void;
  readonly onExportCsv: () => void;
  readonly onExportJson: () => void;
  readonly onImportCsvFile: (file: File) => void;
  readonly onImportJsonFile: (file: File) => void;
  readonly onResetDemo: () => void;
  readonly onToggleAi: () => void;
}

const VIEW_TABS: readonly {
  readonly id: ViewMode;
  readonly label: string;
  readonly icon: typeof Table2;
}[] = [
  { id: 'grid', label: 'Grid', icon: Table2 },
  { id: 'master-detail', label: 'Linked Cards', icon: LayoutPanelLeft },
  { id: 'kanban', label: 'Kanban', icon: Columns3 },
  { id: 'charts', label: 'Charts', icon: BarChart3 },
];

export function TopToolbar({
  workbookName,
  viewMode,
  searchQuery,
  canUndo,
  undoDepth,
  aiOpen,
  onRenameWorkbook,
  onChangeView,
  onSearchChange,
  onUndo,
  onExportCsv,
  onExportJson,
  onImportCsvFile,
  onImportJsonFile,
  onResetDemo,
  onToggleAi,
}: TopToolbarProps) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(workbookName);
  const [ioMenuOpen, setIoMenuOpen] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const commitTitle = () => {
    setEditingTitle(false);
    const cleaned = draftTitle.trim();
    if (cleaned && cleaned !== workbookName) {
      onRenameWorkbook(cleaned);
    } else {
      setDraftTitle(workbookName);
    }
  };

  return (
    <header className="flex h-13 shrink-0 items-center justify-between gap-3 border-b border-[var(--grist-border)] bg-white px-3.5">
      {/* Brand + Workbook Title */}
      <div className="flex min-w-0 items-center gap-2.5">
        <GristLogo className="h-7 w-7 shrink-0" />
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="text-sm font-bold tracking-tight text-slate-900">Grist</span>
          <span className="text-slate-300">/</span>
          {editingTitle ? (
            <input
              type="text"
              value={draftTitle}
              autoFocus
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTitle();
                if (e.key === 'Escape') {
                  setDraftTitle(workbookName);
                  setEditingTitle(false);
                }
              }}
              aria-label="Workbook title"
              className="w-48 rounded border border-emerald-500 bg-white px-1.5 py-0.5 text-sm font-semibold text-slate-900 outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraftTitle(workbookName);
                setEditingTitle(true);
              }}
              title="Click to rename workbook"
              className="truncate rounded px-1.5 py-0.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900"
            >
              {workbookName}
            </button>
          )}
        </div>
      </div>

      {/* Multi-View Switcher */}
      <nav
        aria-label="Workbook views"
        className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5"
      >
        {VIEW_TABS.map(({ id, label, icon: Icon }) => {
          const active = viewMode === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChangeView(id)}
              data-testid={`grist-view-${id}`}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                active
                  ? 'bg-white text-emerald-700 shadow-xs ring-1 ring-slate-200/80'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Search + Local Actions + On-Demand AI Formula Analyst Trigger */}
      <div className="flex items-center gap-1.5">
        <div className="relative hidden md:block">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter rows..."
            aria-label="Filter active table rows"
            className="h-8 w-44 rounded-md border border-slate-200 bg-slate-50 pr-2.5 pl-8 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none lg:w-52"
          />
        </div>

        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          title={canUndo ? `Undo last change (${undoDepth} available)` : 'Nothing to undo'}
          className="flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Undo2 className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Undo</span>
        </button>

        {/* Import / Export Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setIoMenuOpen((v) => !v)}
            aria-expanded={ioMenuOpen}
            aria-haspopup="menu"
            className="flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
            <span className="hidden lg:inline">Data</span>
          </button>
          {ioMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-20"
                onClick={() => setIoMenuOpen(false)}
              />
              <div
                role="menu"
                className="absolute right-0 z-30 mt-1.5 w-52 rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
              >
                <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  Export
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIoMenuOpen(false);
                    onExportCsv();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5 text-slate-500" />
                  Export Active Table (CSV)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIoMenuOpen(false);
                    onExportJson();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5 text-slate-500" />
                  Export Workbook (JSON)
                </button>
                <div className="my-1 border-t border-slate-100" />
                <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  Import
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIoMenuOpen(false);
                    csvInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5 text-slate-500" />
                  Import CSV as New Table
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIoMenuOpen(false);
                    jsonInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5 text-slate-500" />
                  Import Workbook (JSON)
                </button>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setIoMenuOpen(false);
                    onResetDemo();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-amber-700 hover:bg-amber-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Demo Workbook
                </button>
              </div>
            </>
          )}
        </div>

        <input
          ref={csvInputRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onImportCsvFile(file);
            e.target.value = '';
          }}
        />
        <input
          ref={jsonInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onImportJsonFile(file);
            e.target.value = '';
          }}
        />

        {/* Subtle on-demand AI Formula & Data Analyst button */}
        <button
          type="button"
          data-testid="grist-open-ai-btn"
          onClick={onToggleAi}
          className={`flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition ${
            aiOpen
              ? 'border-emerald-600 bg-emerald-600 text-white'
              : 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:border-emerald-300 hover:bg-emerald-100/80'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>AI Formula</span>
        </button>
      </div>
    </header>
  );
}
