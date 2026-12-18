import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import { evaluateWorkbook, formatEvaluatedCell } from '@/core/formulas';
import { upsertColumnInTable } from '@/core/storage';
import type { Workbook } from '@/core/types';
import {
  EXTRA_ANALYST_PROMPTS,
  SAMPLE_ANALYST_PROMPT,
  SLOT_FORMULA_COPILOT,
  runFormulaAnalyst,
  type ParsedAnalystResponse,
  type RecommendedFormulaColumn,
} from '@/nimi/analyst';

interface AiAnalystDrawerProps {
  readonly open: boolean;
  readonly workbook: Workbook;
  readonly activeTableId: string;
  readonly abortSignalCounter: number;
  readonly sessionResetCounter: number;
  readonly onClose: () => void;
  readonly onApplyFormulaColumn: (rec: RecommendedFormulaColumn) => void;
}

export function AiAnalystDrawer({
  open,
  workbook,
  activeTableId,
  abortSignalCounter,
  sessionResetCounter,
  onClose,
  onApplyFormulaColumn,
}: AiAnalystDrawerProps) {
  const [prompt, setPrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamPreview, setStreamPreview] = useState('');
  const [parsedResult, setParsedResult] = useState<ParsedAnalystResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [appliedFormulaKey, setAppliedFormulaKey] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  // Abort in-flight AI stream on transient disconnect or sign-out (without touching local workbook)
  useEffect(() => {
    if (abortSignalCounter > 0) {
      abortRef.current?.abort();
      abortRef.current = null;
      setStreaming(false);
    }
  }, [abortSignalCounter]);

  // Clear transient AI output buffer only on explicit account sign-out / revocation
  useEffect(() => {
    if (sessionResetCounter > 0) {
      setStreamPreview('');
      setParsedResult(null);
      setErrorMsg(null);
      setAppliedFormulaKey(null);
    }
  }, [sessionResetCounter]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Deterministically preview recommended formula on the first 3 rows BEFORE applying
  const formulaPreviewRows = useMemo(() => {
    const rec = parsedResult?.recommendedFormula;
    if (!rec) return [];
    const targetTable =
      workbook.tables.find(
        (t) =>
          t.name.toLowerCase() === rec.tableName.toLowerCase() ||
          t.id.toLowerCase() === rec.tableName.toLowerCase(),
      ) ?? workbook.tables.find((t) => t.id === activeTableId);
    if (!targetTable) return [];

    const tempColId = `__preview_${rec.columnName}`;
    const previewWb = upsertColumnInTable(workbook, targetTable.id, {
      id: tempColId,
      name: rec.columnName,
      type: 'Formula',
      formula: rec.formula,
      format: rec.format,
    });
    const updatedTable = previewWb.tables.find((t) => t.id === targetTable.id)!;
    const previewCol = updatedTable.columns[updatedTable.columns.length - 1];
    const evalTable = evaluateWorkbook(previewWb).tablesById.get(targetTable.id);
    const labelCol =
      updatedTable.columns.find((c) => c.type === 'Text' && c.id !== 'Code') ??
      updatedTable.columns[0];

    return updatedTable.rows.slice(0, 3).map((row) => {
      const evalRow = evalTable?.rowsById.get(row.id);
      const cell = evalRow?.[previewCol.id];
      return {
        rowId: row.id,
        label: String(row.cells[labelCol.id] ?? row.id),
        value: formatEvaluatedCell(cell, previewCol, previewWb),
        hasError: Boolean(cell?.error),
      };
    });
  }, [parsedResult, workbook, activeTableId]);

  if (!open) return null;

  const stopStream = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const handleAnalyze = async () => {
    const trimmed = prompt.trim();
    if (!trimmed || streaming) return;

    stopStream();
    const controller = new AbortController();
    abortRef.current = controller;

    setStreaming(true);
    setErrorMsg(null);
    setParsedResult(null);
    setStreamPreview('');
    setAppliedFormulaKey(null);

    const outcome = await runFormulaAnalyst({
      workbook,
      activeTableId,
      prompt: trimmed,
      signal: controller.signal,
      onDelta: (_chunk, fullText) => {
        setStreamPreview(fullText);
      },
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
    }
    setStreaming(false);

    if (outcome.status === 'connection-required' || outcome.status === 'canceled') {
      // Nimi Center handles connection / slot setup cleanly without redundant app error banners.
      return;
    }

    if (outcome.status === 'failed') {
      setErrorMsg(outcome.message);
      return;
    }

    setParsedResult(outcome.parsed);
  };

  const rec = parsedResult?.recommendedFormula ?? null;
  const recKey = rec ? `${rec.tableName}:${rec.columnName}:${rec.formula}` : null;
  const isApplied = recKey !== null && appliedFormulaKey === recKey;

  return (
    <aside
      aria-label="AI Formula and Data Analyst"
      className="flex w-96 shrink-0 flex-col border-l border-[var(--grist-border)] bg-white shadow-lg"
    >
      {/* Drawer Header + Scoped Model Pill */}
      <div className="flex items-start justify-between gap-2 border-b border-[var(--grist-border)] bg-[#fafcfb] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-emerald-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              AI Formula &amp; Data Analyst
            </h2>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500">
            On-demand formula synthesis and workbook risk summaries
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close AI Formula Analyst"
          className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Model Picker Pill (strictly inside on-demand drawer) */}
      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-2">
        <span className="text-[11px] font-medium text-slate-500">Model Slot</span>
        <nimi-model-pill slot-id={SLOT_FORMULA_COPILOT}></nimi-model-pill>
      </div>

      {/* Prompt + Quick Samples */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="grist-ai-prompt"
              className="text-xs font-semibold text-slate-700"
            >
              Ask about tables or request a formula column
            </label>
            <button
              type="button"
              data-testid="grist-ai-sample-btn"
              onClick={() => setPrompt(SAMPLE_ANALYST_PROMPT)}
              className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
            >
              Fill Sample
            </button>
          </div>

          <textarea
            id="grist-ai-prompt"
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="e.g. Add a formula column MarginPct on Projects calculating (Budget - Spent) / Budget * 100 and summarize top budget risks"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
          />

          <div className="flex flex-wrap gap-1.5">
            {EXTRA_ANALYST_PROMPTS.map((preset, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setPrompt(preset)}
                className="max-w-full truncate rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[10.5px] text-slate-600 hover:border-emerald-300 hover:bg-emerald-50/50 hover:text-emerald-800"
              >
                {idx === 0 ? 'OverBudgetAlert on Projects' : 'EffectiveCost on Tasks'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              data-testid="grist-ai-generate-btn"
              disabled={!prompt.trim() || streaming}
              onClick={handleAnalyze}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {streaming ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Analyzing Workbook...
                </>
              ) : (
                <>
                  <Wand2 className="h-3.5 w-3.5" />
                  Analyze &amp; Suggest Formula
                </>
              )}
            </button>

            {streaming && (
              <button
                type="button"
                onClick={stopStream}
                className="flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop
              </button>
            )}
          </div>
        </div>

        {/* Error Output */}
        {errorMsg && (
          <div
            role="alert"
            data-testid="grist-ai-error"
            className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Structured AI Output / Live Streaming Container */}
        {(streaming || parsedResult || streamPreview) && (
          <div data-testid="grist-ai-output" className="space-y-3">
            {streaming && !parsedResult && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Streaming analysis...
                </div>
                <pre className="font-formula max-h-40 overflow-auto text-[11px] whitespace-pre-wrap text-slate-700">
                  {streamPreview || 'Waiting for model response...'}
                </pre>
              </div>
            )}

            {parsedResult && (
              <>
                {/* Summary */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Analyst Summary
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-800">
                    {parsedResult.summary}
                  </p>
                </div>

                {/* Recommended Formula Column Card */}
                {rec && (
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50/50 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold tracking-wide text-emerald-900 uppercase">
                        Recommended Formula Column
                      </span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                        {rec.tableName}
                      </span>
                    </div>

                    <div className="mt-2 flex items-baseline justify-between">
                      <span className="text-sm font-bold text-slate-900">
                        {rec.columnName}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {rec.columnType} · {rec.format}
                      </span>
                    </div>

                    {rec.description && (
                      <p className="mt-1 text-[11px] text-slate-600">
                        {rec.description}
                      </p>
                    )}

                    <div className="font-formula mt-2 overflow-x-auto rounded-md border border-emerald-200 bg-white px-2.5 py-2 text-[11px] text-emerald-950">
                      {rec.formula}
                    </div>

                    {/* Live Deterministic Preview */}
                    {formulaPreviewRows.length > 0 && (
                      <div className="mt-2.5 rounded-md border border-emerald-200/70 bg-white/80 p-2">
                        <div className="mb-1 text-[10px] font-semibold text-slate-400 uppercase">
                          Live Preview ({rec.tableName})
                        </div>
                        <div className="space-y-1">
                          {formulaPreviewRows.map((pr) => (
                            <div
                              key={pr.rowId}
                              className="flex items-center justify-between text-[11px]"
                            >
                              <span className="truncate text-slate-600">{pr.label}</span>
                              <span
                                className={`tabular-nums font-semibold ${
                                  pr.hasError ? 'text-rose-600' : 'text-emerald-700'
                                }`}
                              >
                                {pr.value}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      data-testid="grist-ai-apply-btn"
                      onClick={() => {
                        onApplyFormulaColumn(rec);
                        setAppliedFormulaKey(recKey);
                      }}
                      className={`mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                        isApplied
                          ? 'bg-emerald-700 text-white'
                          : 'bg-emerald-600 text-white hover:bg-emerald-700'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {isApplied
                        ? `Applied "${rec.columnName}" to ${rec.tableName}`
                        : `Apply Formula Column to ${rec.tableName}`}
                    </button>
                  </div>
                )}

                {/* Insights List */}
                {parsedResult.insights.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                      Workbook Insights ({parsedResult.insights.length})
                    </div>
                    {parsedResult.insights.map((ins, idx) => {
                      const badge =
                        ins.severity === 'high'
                          ? 'bg-rose-100 text-rose-700'
                          : ins.severity === 'medium'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-sky-100 text-sky-700';
                      return (
                        <div
                          key={`${ins.title}-${idx}`}
                          className="rounded-lg border border-slate-200 bg-white p-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800">
                              {ins.title}
                            </span>
                            <span
                              className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase ${badge}`}
                            >
                              {ins.severity}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                            {ins.detail}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
