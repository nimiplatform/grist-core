import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
} from '@nimiplatform/app-shell';
import type {
  NimiLocalAppTextMessage,
  NimiLocalAppTextTurnEvent,
} from '@nimiplatform/sdk/app';
import { evaluateWorkbook, validateFormulaSyntax } from '@/core/formulas';
import type {
  ColumnType,
  FormulaDisplayFormat,
  Workbook,
} from '@/core/types';

export const SLOT_FORMULA_COPILOT = 'formula_copilot';
export const ANALYST_MAX_TOKENS = 2048;

export const SAMPLE_ANALYST_PROMPT =
  'Add a formula column `MarginPct` on Projects calculating `(Budget - Spent) / Budget * 100` and summarize top budget risks';

export const EXTRA_ANALYST_PROMPTS = [
  'Add a formula column `OverBudgetAlert` on Projects flagging rows where Spent exceeds 80% of Budget, and highlight projects needing action',
  'Add a formula column `EffectiveCost` on Tasks calculating `ROUND($Hours * $Rate * 1.15, 2)` for overhead-loaded labor and summarize highest-cost tasks',
] as const;

export interface RecommendedFormulaColumn {
  readonly tableName: string;
  readonly columnName: string;
  readonly columnType: ColumnType;
  readonly formula: string;
  readonly format: FormulaDisplayFormat;
  readonly description?: string;
}

export interface AnalystInsight {
  readonly title: string;
  readonly severity: 'high' | 'medium' | 'info';
  readonly detail: string;
}

export interface ParsedAnalystResponse {
  readonly summary: string;
  readonly recommendedFormula: RecommendedFormulaColumn | null;
  readonly insights: readonly AnalystInsight[];
}

export type RunFormulaAnalystOutcome =
  | {
      readonly status: 'completed';
      readonly rawText: string;
      readonly parsed: ParsedAnalystResponse;
    }
  | { readonly status: 'canceled'; readonly rawText: string }
  | { readonly status: 'connection-required' }
  | { readonly status: 'failed'; readonly message: string; readonly rawText: string };

export interface RunFormulaAnalystOptions {
  readonly workbook: Workbook;
  readonly activeTableId: string;
  readonly prompt: string;
  readonly signal?: AbortSignal;
  readonly onDelta?: (chunk: string, fullText: string) => void;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}

/**
 * Safely extracts the first JSON object from a raw LLM response, handling
 * markdown ```json fences or leading/trailing prose.
 */
export function extractJsonBlock(rawText: string): string | null {
  const fencedRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fencedRegex.exec(rawText)) !== null) {
    const candidate = match[1]?.trim();
    if (candidate && candidate.startsWith('{') && candidate.endsWith('}')) {
      return candidate;
    }
  }
  const firstBrace = rawText.indexOf('{');
  const lastBrace = rawText.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return rawText.slice(firstBrace, lastBrace + 1).trim();
  }
  return null;
}

function inferFormulaFormat(columnName: string, formula: string): FormulaDisplayFormat {
  const nameLower = columnName.toLowerCase();
  if (
    nameLower.includes('pct') ||
    nameLower.includes('percent') ||
    nameLower.includes('ratio') ||
    formula.includes('* 100')
  ) {
    return 'percent';
  }
  if (
    nameLower.includes('budget') ||
    nameLower.includes('spent') ||
    nameLower.includes('cost') ||
    nameLower.includes('amount') ||
    nameLower.includes('price') ||
    nameLower.includes('revenue') ||
    nameLower.includes('margin') ||
    nameLower.includes('profit')
  ) {
    return 'currency';
  }
  if (/["']/.test(formula)) {
    return 'text';
  }
  return 'number';
}

function normalizeFormulaString(raw: string): string {
  const trimmed = raw.trim().replace(/^`|`$/g, '').trim();
  if (!trimmed) return '';
  return trimmed.startsWith('=') ? trimmed : `=${trimmed}`;
}

/**
 * Parses and validates structured JSON from the AI Formula & Data Analyst.
 */
export function parseAnalystResponse(
  rawText: string,
  fallbackTableName = 'Projects',
): { readonly ok: true; readonly data: ParsedAnalystResponse } | { readonly ok: false; readonly error: string } {
  const jsonText = extractJsonBlock(rawText);
  if (!jsonText) {
    return {
      ok: false,
      error: 'Could not find a structured JSON response from the AI model. Please retry.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      ok: false,
      error: 'AI response contained malformed JSON. Please try generating again.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: 'AI response JSON must be an object with summary and recommendedFormula.',
    };
  }

  const obj = parsed as Record<string, unknown>;
  const summary =
    typeof obj.summary === 'string' && obj.summary.trim()
      ? obj.summary.trim()
      : 'Formula recommendation generated from the active workbook.';

  // Parse recommendedFormula (accepts camelCase or snake_case)
  const rawRec = (obj.recommendedFormula ?? obj.recommended_formula) as
    | Record<string, unknown>
    | null
    | undefined;

  let recommendedFormula: RecommendedFormulaColumn | null = null;
  if (rawRec && typeof rawRec === 'object' && !Array.isArray(rawRec)) {
    const rawTable = String(
      rawRec.tableName ?? rawRec.table_name ?? fallbackTableName,
    ).trim();
    const rawCol = String(
      rawRec.columnName ?? rawRec.column_name ?? '',
    ).trim();
    const rawFormula = normalizeFormulaString(String(rawRec.formula ?? ''));

    if (rawCol && rawFormula) {
      const syntax = validateFormulaSyntax(rawFormula);
      if (!syntax.ok) {
        return {
          ok: false,
          error: `Suggested formula "${rawFormula}" has invalid syntax: ${syntax.error}`,
        };
      }
      const rawFormat = String(rawRec.format ?? '').toLowerCase();
      const format: FormulaDisplayFormat =
        rawFormat === 'currency' ||
        rawFormat === 'percent' ||
        rawFormat === 'number' ||
        rawFormat === 'text'
          ? rawFormat
          : inferFormulaFormat(rawCol, rawFormula);

      recommendedFormula = {
        tableName: rawTable || fallbackTableName,
        columnName: rawCol,
        columnType: 'Formula',
        formula: rawFormula,
        format,
        description:
          typeof rawRec.description === 'string' && rawRec.description.trim()
            ? rawRec.description.trim()
            : undefined,
      };
    }
  }

  // Parse optional insights[]
  const rawInsights = Array.isArray(obj.insights) ? obj.insights : [];
  const validSeverities = new Set(['high', 'medium', 'info']);
  const insights: AnalystInsight[] = [];

  for (const item of rawInsights) {
    if (typeof item === 'string' && item.trim()) {
      insights.push({
        title: 'Observation',
        severity: 'info',
        detail: item.trim(),
      });
      continue;
    }
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = item as Record<string, unknown>;
    const title = typeof entry.title === 'string' && entry.title.trim()
      ? entry.title.trim()
      : 'Insight';
    const detail =
      typeof entry.detail === 'string' && entry.detail.trim()
        ? entry.detail.trim()
        : typeof entry.description === 'string' && entry.description.trim()
          ? entry.description.trim()
          : '';
    if (!detail) continue;
    const rawSev =
      typeof entry.severity === 'string' ? entry.severity.trim().toLowerCase() : 'info';
    insights.push({
      title,
      severity: (validSeverities.has(rawSev) ? rawSev : 'info') as AnalystInsight['severity'],
      detail,
    });
  }

  return {
    ok: true,
    data: {
      summary,
      recommendedFormula,
      insights,
    },
  };
}

/**
 * Builds grounded system + user prompt messages with live-evaluated workbook
 * schema, sample rows, and summary stats.
 */
export function buildAnalystMessages(
  workbook: Workbook,
  activeTableId: string,
  userPrompt: string,
): readonly NimiLocalAppTextMessage[] {
  const evaluated = evaluateWorkbook(workbook);
  const compactTables = workbook.tables.map((table) => {
    const evalTable = evaluated.tablesById.get(table.id);
    return {
      name: table.name,
      rowCount: table.rows.length,
      columns: table.columns.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        ...(c.formula ? { formula: c.formula } : {}),
        ...(c.refTableId ? { refTable: c.refTableId } : {}),
      })),
      sampleRows: table.rows.slice(0, 6).map((row) => {
        const evalRow = evalTable?.rowsById.get(row.id);
        const obj: Record<string, unknown> = { id: row.id };
        for (const col of table.columns) {
          obj[col.id] = evalRow?.[col.id]?.value ?? row.cells[col.id] ?? null;
        }
        return obj;
      }),
    };
  });

  const activeTable =
    workbook.tables.find((t) => t.id === activeTableId)?.name ??
    workbook.tables[0]?.name ??
    'Projects';

  return [
    {
      role: 'system',
      text: [
        'You are the Grist AI Formula & Data Analyst.',
        'Analyze the user request against the provided local relational workbook and respond with a single valid JSON object (wrapped in ```json ... ```).',
        'Supported deterministic formula syntax:',
        '- Row column references: $ColumnId (e.g. $Budget, $Spent, $Hours, $Rate, $id)',
        '- Arithmetic & comparisons: + - * / % ^, = == != <> < <= > >=, &',
        '- Functions: SUM(Col), AVG(Col), MIN(Col), MAX(Col), COUNT(Col), SUMIF(Table, keyCol, keyVal, sumCol), COUNTIF(Table, keyCol, keyVal), IF(cond, thenVal, elseVal), ROUND(expr, digits), ABS(x), FLOOR(x), CEIL(x), LOOKUP(Table, keyCol, keyVal, returnCol), AND(...), OR(...), NOT(x), COALESCE(...), CONCAT(...).',
        '- Always guard division with IF($Denom > 0, ..., 0) to avoid #DIV/0!.',
        '- Always start formula strings with "=" and reference real column IDs from the target table.',
        'Return EXACTLY this JSON schema:',
        '{"summary":"2-3 concise sentences grounded in actual numbers from the workbook.","recommendedFormula":{"tableName":"Projects","columnName":"MarginPct","columnType":"Formula","formula":"=IF($Budget > 0, ROUND(($Budget - $Spent) / $Budget * 100, 1), 0)","format":"percent","description":"Remaining budget margin as a percentage of total budget"},"insights":[{"title":"Short headline","severity":"high|medium|info","detail":"Specific finding citing actual project/row names and numbers"}]}',
      ].join('\n'),
    },
    {
      role: 'user',
      text: [
        `Active table: ${activeTable}`,
        `Workbook snapshot:\n${JSON.stringify({ name: workbook.name, tables: compactTables })}`,
        `\nUser request:\n${userPrompt.trim()}`,
      ].join('\n'),
    },
  ];
}

/**
 * Calls Nimi Runtime on demand via `requireNimiRuntime` and streams the
 * `formula_copilot` text generation turn with `maxTokens: 2048`.
 */
export async function runFormulaAnalyst(
  options: RunFormulaAnalystOptions,
): Promise<RunFormulaAnalystOutcome> {
  const trimmed = options.prompt.trim();
  if (!trimmed) {
    return {
      status: 'failed',
      message: 'Please enter a formula or data analysis request first.',
      rawText: '',
    };
  }

  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const runtime = await requireFn({
    feature: 'AI Formula & Data Analyst',
    slotId: SLOT_FORMULA_COPILOT,
    signal: options.signal,
  });

  if (isNimiConnectionRequiredResult(runtime) || !runtime.ok) {
    return { status: 'connection-required' };
  }

  const { scope } = runtime;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'canceled', rawText: '' };
  }

  const messages = buildAnalystMessages(
    options.workbook,
    options.activeTableId,
    trimmed,
  );
  const fallbackTableName =
    options.workbook.tables.find((t) => t.id === options.activeTableId)?.name ??
    options.workbook.tables[0]?.name ??
    'Projects';

  let fullText = '';
  let aborted = false;

  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: SLOT_FORMULA_COPILOT },
    messages,
    maxTokens: ANALYST_MAX_TOKENS,
    temperature: 0.2,
  });

  const cancelStream = () => {
    aborted = true;
    void Promise.resolve(stream.cancel()).catch(() => undefined);
  };

  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream as AsyncIterable<NimiLocalAppTextTurnEvent>) {
      if (aborted || options.signal?.aborted || scope.signal.aborted) {
        return { status: 'canceled', rawText: fullText };
      }
      if (event.type === 'delta' && event.text) {
        fullText += event.text;
        options.onDelta?.(event.text, fullText);
      } else if (event.type === 'failed') {
        const hint = event.actionHint ? ` (${event.actionHint})` : '';
        return {
          status: 'failed',
          message: `${event.reasonCode || 'AI analysis failed'}${hint}`,
          rawText: fullText,
        };
      } else if (event.type === 'completed') {
        break;
      }
    }

    if (aborted || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', rawText: fullText };
    }

    const parsed = parseAnalystResponse(fullText, fallbackTableName);
    if (!parsed.ok) {
      return {
        status: 'failed',
        message: parsed.error,
        rawText: fullText,
      };
    }

    return {
      status: 'completed',
      rawText: fullText,
      parsed: parsed.data,
    };
  } catch (error) {
    if (aborted || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', rawText: fullText };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
      rawText: fullText,
    };
  } finally {
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }
}
