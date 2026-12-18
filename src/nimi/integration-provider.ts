import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiShellElement,
} from '@nimiplatform/app-shell';
import type {
  NimiAppIntegrationProvider,
  NimiIntegrationProviderOperation,
} from '@nimiplatform/sdk/app';
import { evaluateWorkbook } from '@/core/formulas';
import { addRowToTable, loadWorkbook, saveWorkbook } from '@/core/storage';
import type { CellScalar, ColumnSummaryStats, Workbook } from '@/core/types';

export const GRIST_INTEGRATION_ID = 'grist.tables.v1';
export const GRIST_INTEGRATION_DISPLAY_NAME = 'Grist · Relational Tables';
export const TABLES_LIST_OP = 'tables.list';
export const TABLES_QUERY_OP = 'tables.query';
export const TABLES_APPEND_ROW_OP = 'tables.append_row';

const TABLES_LIST_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {},
});

const TABLES_LIST_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    workbookId: { type: 'string' },
    workbookName: { type: 'string' },
    updatedAt: { type: 'string' },
    tableCount: { type: 'integer' },
    tables: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          rowCount: { type: 'integer' },
          columnCount: { type: 'integer' },
          columns: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
                type: { type: 'string' },
                formula: { type: ['string', 'null'] },
                refTableId: { type: ['string', 'null'] },
              },
              required: ['id', 'name', 'type', 'formula', 'refTableId'],
            },
          },
          summary: { type: 'object' },
        },
        required: [
          'id',
          'name',
          'description',
          'rowCount',
          'columnCount',
          'columns',
          'summary',
        ],
      },
    },
  },
  required: ['workbookId', 'workbookName', 'updatedAt', 'tableCount', 'tables'],
});

const TABLES_QUERY_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    tableId: { type: 'string', maxLength: 128 },
    tableName: { type: 'string', maxLength: 128 },
    search: { type: 'string', maxLength: 128 },
    filterColumn: { type: 'string', maxLength: 128 },
    filterValue: { type: ['string', 'number', 'boolean'] },
    limit: { type: 'integer', minimum: 1, maximum: 500 },
  },
});

const TABLES_QUERY_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    tableId: { type: 'string' },
    tableName: { type: 'string' },
    totalRowCount: { type: 'integer' },
    returnedRowCount: { type: 'integer' },
    columns: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          type: { type: 'string' },
          formula: { type: ['string', 'null'] },
        },
        required: ['id', 'name', 'type', 'formula'],
      },
    },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          values: { type: 'object' },
        },
        required: ['id', 'values'],
      },
    },
    summary: { type: 'object' },
  },
  required: [
    'tableId',
    'tableName',
    'totalRowCount',
    'returnedRowCount',
    'columns',
    'rows',
    'summary',
  ],
});

const TABLES_APPEND_ROW_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    tableId: { type: 'string', maxLength: 128 },
    tableName: { type: 'string', maxLength: 128 },
    cells: {
      type: 'object',
      additionalProperties: {
        type: ['string', 'number', 'boolean', 'null'],
      },
    },
  },
  required: ['cells'],
});

const TABLES_APPEND_ROW_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    tableId: { type: 'string' },
    tableName: { type: 'string' },
    rowId: { type: 'string' },
    rowCount: { type: 'integer' },
    values: { type: 'object' },
  },
  required: ['tableId', 'tableName', 'rowId', 'rowCount', 'values'],
});

export const GRIST_INTEGRATION_OPERATIONS: readonly NimiIntegrationProviderOperation[] =
  Object.freeze([
    {
      name: TABLES_LIST_OP,
      displayName: 'List local Grist workbook tables and schemas',
      description:
        'Return all tables in the active local Grist workbook along with typed column schemas, row counts, and numeric summary aggregations.',
      inputSchemaJson: TABLES_LIST_INPUT_SCHEMA,
      outputSchemaJson: TABLES_LIST_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
    {
      name: TABLES_QUERY_OP,
      displayName: 'Query evaluated rows from a Grist table',
      description:
        'Return live-evaluated rows (including computed formula columns), schema, and column summary totals for a specified table with optional search/filter.',
      inputSchemaJson: TABLES_QUERY_INPUT_SCHEMA,
      outputSchemaJson: TABLES_QUERY_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
    {
      name: TABLES_APPEND_ROW_OP,
      displayName: 'Append a row to a Grist table',
      description:
        'Append a new validated record into a local Grist table, persist the workbook, and return the newly created row with evaluated formula values.',
      inputSchemaJson: TABLES_APPEND_ROW_INPUT_SCHEMA,
      outputSchemaJson: TABLES_APPEND_ROW_OUTPUT_SCHEMA,
      effect: 'write',
      supportsCancel: false,
      retryPolicy: 'none',
    },
  ]);

export interface GristWorkbookBridge {
  readonly readWorkbook: () => Workbook;
  readonly writeWorkbook: (workbook: Workbook) => void;
}

function summarizeNumericStats(
  columnStats: Readonly<Record<string, ColumnSummaryStats>>,
): Record<string, { sum: number; avg: number; min: number; max: number }> {
  const out: Record<string, { sum: number; avg: number; min: number; max: number }> = {};
  for (const [colId, stat] of Object.entries(columnStats)) {
    if (
      stat.sum !== null &&
      stat.avg !== null &&
      stat.min !== null &&
      stat.max !== null
    ) {
      out[colId] = {
        sum: Math.round(stat.sum * 100) / 100,
        avg: Math.round(stat.avg * 100) / 100,
        min: Math.round(stat.min * 100) / 100,
        max: Math.round(stat.max * 100) / 100,
      };
    }
  }
  return out;
}

function resolveTargetTable(
  workbook: Workbook,
  tableId?: unknown,
  tableName?: unknown,
) {
  const idStr = typeof tableId === 'string' ? tableId.trim() : '';
  const nameStr = typeof tableName === 'string' ? tableName.trim() : '';
  if (!idStr && !nameStr) {
    return workbook.tables[0] ?? null;
  }
  const needle = (idStr || nameStr).toLowerCase();
  return (
    workbook.tables.find(
      (t) => t.id.toLowerCase() === needle || t.name.toLowerCase() === needle,
    ) ?? null
  );
}

export function dispatchGristIntegrationOperation(
  bridge: GristWorkbookBridge,
  operation: string,
  inputJson: string,
): unknown {
  let parsed: unknown = {};
  if (inputJson && inputJson.trim()) {
    try {
      parsed = JSON.parse(inputJson);
    } catch {
      throw new Error('GRIST_INVALID_INPUT');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('GRIST_INVALID_INPUT');
  }
  const obj = parsed as Record<string, unknown>;

  if (operation === TABLES_LIST_OP) {
    const workbook = bridge.readWorkbook();
    const evaluated = evaluateWorkbook(workbook);
    return {
      workbookId: workbook.id,
      workbookName: workbook.name,
      updatedAt: workbook.updatedAt,
      tableCount: workbook.tables.length,
      tables: workbook.tables.map((table) => {
        const evalTable = evaluated.tablesById.get(table.id);
        return {
          id: table.id,
          name: table.name,
          description: table.description,
          rowCount: table.rows.length,
          columnCount: table.columns.length,
          columns: table.columns.map((c) => ({
            id: c.id,
            name: c.name,
            type: c.type,
            formula: c.formula ?? null,
            refTableId: c.refTableId ?? null,
          })),
          summary: evalTable ? summarizeNumericStats(evalTable.columnStats) : {},
        };
      }),
    };
  }

  if (operation === TABLES_QUERY_OP) {
    const workbook = bridge.readWorkbook();
    const table = resolveTargetTable(workbook, obj.tableId, obj.tableName);
    if (!table) {
      throw new Error('GRIST_TABLE_NOT_FOUND');
    }
    const evaluated = evaluateWorkbook(workbook).tablesById.get(table.id);
    const search =
      typeof obj.search === 'string' ? obj.search.trim().toLowerCase() : '';
    const filterCol =
      typeof obj.filterColumn === 'string' ? obj.filterColumn.trim() : '';
    const filterVal =
      obj.filterValue !== undefined ? String(obj.filterValue).toLowerCase() : null;
    const limit =
      typeof obj.limit === 'number' && Number.isFinite(obj.limit) && obj.limit > 0
        ? Math.min(500, Math.floor(obj.limit))
        : 200;

    const mappedRows = table.rows.map((row) => {
      const evalRow = evaluated?.rowsById.get(row.id);
      const values: Record<string, CellScalar> = {};
      for (const col of table.columns) {
        values[col.id] = evalRow?.[col.id]?.value ?? row.cells[col.id] ?? null;
      }
      return { id: row.id, values };
    });

    const filtered = mappedRows.filter((row) => {
      if (filterCol && filterVal !== null) {
        const colDef = table.columns.find(
          (c) =>
            c.id.toLowerCase() === filterCol.toLowerCase() ||
            c.name.toLowerCase() === filterCol.toLowerCase(),
        );
        const cellVal = colDef ? row.values[colDef.id] : undefined;
        if (String(cellVal ?? '').toLowerCase() !== filterVal) return false;
      }
      if (search) {
        const hay = Object.values(row.values)
          .map((v) => String(v ?? ''))
          .join(' ')
          .toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    const sliced = filtered.slice(0, limit);
    return {
      tableId: table.id,
      tableName: table.name,
      totalRowCount: filtered.length,
      returnedRowCount: sliced.length,
      columns: table.columns.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        formula: c.formula ?? null,
      })),
      rows: sliced,
      summary: evaluated ? summarizeNumericStats(evaluated.columnStats) : {},
    };
  }

  if (operation === TABLES_APPEND_ROW_OP) {
    const workbook = bridge.readWorkbook();
    const table = resolveTargetTable(workbook, obj.tableId, obj.tableName);
    if (!table) {
      throw new Error('GRIST_TABLE_NOT_FOUND');
    }
    if (!obj.cells || typeof obj.cells !== 'object' || Array.isArray(obj.cells)) {
      throw new Error('GRIST_INVALID_INPUT');
    }
    const rawCells = obj.cells as Record<string, unknown>;
    const sanitized: Record<string, CellScalar> = {};
    for (const [key, val] of Object.entries(rawCells)) {
      if (
        val === null ||
        typeof val === 'string' ||
        typeof val === 'number' ||
        typeof val === 'boolean'
      ) {
        sanitized[key] = val;
      }
    }

    const { workbook: nextWorkbook, row } = addRowToTable(
      workbook,
      table.id,
      sanitized,
    );
    bridge.writeWorkbook(nextWorkbook);

    const updatedTable = nextWorkbook.tables.find((t) => t.id === table.id)!;
    const evalRow = evaluateWorkbook(nextWorkbook)
      .tablesById.get(table.id)
      ?.rowsById.get(row.id);

    const values: Record<string, CellScalar> = {};
    for (const col of updatedTable.columns) {
      values[col.id] = evalRow?.[col.id]?.value ?? row.cells[col.id] ?? null;
    }

    return {
      tableId: updatedTable.id,
      tableName: updatedTable.name,
      rowId: row.id,
      rowCount: updatedTable.rows.length,
      values,
    };
  }

  throw new Error('GRIST_UNSUPPORTED_OPERATION');
}

export async function serveGristIntegrationScope(
  provider: NimiAppIntegrationProvider,
  bridge: GristWorkbookBridge,
  signal: AbortSignal,
): Promise<void> {
  const target = await provider.registerProvider({
    integrationId: GRIST_INTEGRATION_ID,
    displayName: GRIST_INTEGRATION_DISPLAY_NAME,
    skill:
      'List local Grist relational spreadsheet tables, query live-evaluated rows and summary metrics, and append validated records.',
    operations: [...GRIST_INTEGRATION_OPERATIONS],
  });

  try {
    while (!signal.aborted) {
      let batch;
      try {
        batch = await provider.pollProvider({ waitMs: 25000 });
      } catch {
        if (signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      for (const call of batch.calls) {
        if (signal.aborted) return;
        let resultJson = '';
        let errorCode = '';
        try {
          if (call.targetRef !== target.targetRef) {
            throw new Error('GRIST_TARGET_MISMATCH');
          }
          const payload = dispatchGristIntegrationOperation(
            bridge,
            call.operation,
            call.inputJson,
          );
          resultJson = JSON.stringify(payload);
        } catch (cause) {
          resultJson = '';
          errorCode =
            cause instanceof Error && /^GRIST_[A-Z_]+$/.test(cause.message)
              ? cause.message
              : 'GRIST_OPERATION_FAILED';
        }
        if (!signal.aborted) {
          await provider
            .completeProvider({
              callId: call.callId,
              resultJson,
              errorCode,
            })
            .catch(() => undefined);
        }
      }
    }
  } finally {
    await provider
      .unregisterProvider({ targetRef: target.targetRef })
      .catch(() => undefined);
  }
}

/**
 * Resolves the integration provider directly from `scope.client.integration`
 * without importing runtime code from `@nimiplatform/sdk`.
 */
export function resolveIntegrationProviderFromScope(
  scope: NimiAppScope,
): NimiAppIntegrationProvider | null {
  const candidate = (
    scope.client as { integration?: Partial<NimiAppIntegrationProvider> }
  ).integration;
  if (
    candidate &&
    typeof candidate.registerProvider === 'function' &&
    typeof candidate.unregisterProvider === 'function' &&
    typeof candidate.pollProvider === 'function' &&
    typeof candidate.completeProvider === 'function'
  ) {
    return candidate as NimiAppIntegrationProvider;
  }
  return null;
}

/**
 * Passively attaches to `<nimi-shell>` and serves `grist.tables.v1` whenever
 * a connected Runtime scope exposes `scope.client.integration`. Never calls
 * `requireNimiRuntime` on startup or prompts the user.
 */
export function attachGristIntegrationProvider(
  options: {
    readonly shell?: NimiShellElement | null;
    readonly bridge?: GristWorkbookBridge;
  } = {},
): () => void {
  const bridge: GristWorkbookBridge = options.bridge ?? {
    readWorkbook: () => loadWorkbook(),
    writeWorkbook: (wb) => saveWorkbook(wb),
  };

  let disposed = false;
  let activeController: AbortController | null = null;
  let activeScopeRef: NimiAppScope | null = null;
  let boundShell: NimiShellElement | null = null;

  const stopCurrent = (): void => {
    activeController?.abort();
    activeController = null;
    activeScopeRef = null;
  };

  const startForScope = (scope: NimiAppScope | null | undefined): void => {
    if (disposed) return;
    if (!scope || scope.signal.aborted) {
      stopCurrent();
      return;
    }
    if (activeScopeRef === scope) return;
    stopCurrent();

    const provider = resolveIntegrationProviderFromScope(scope);
    if (!provider) return;

    const controller = new AbortController();
    activeController = controller;
    activeScopeRef = scope;

    const onScopeAbort = () => controller.abort();
    scope.signal.addEventListener('abort', onScopeAbort, { once: true });

    void serveGristIntegrationScope(provider, bridge, controller.signal)
      .catch(() => {
        // Provider unavailable or integration.provide not granted on this session.
      })
      .finally(() => {
        scope.signal.removeEventListener('abort', onScopeAbort);
        if (activeController === controller) {
          activeController = null;
          activeScopeRef = null;
        }
      });
  };

  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ scope?: NimiAppScope | null }>).detail;
    startForScope(detail?.scope ?? null);
  };

  const onDisconnected = (): void => {
    stopCurrent();
  };

  const onRevoked = (): void => {
    stopCurrent();
  };

  const bind = (shell: NimiShellElement): void => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
    startForScope(shell.scope);
  };

  const immediate = options.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 15_000 })
      .then((shell) => bind(shell))
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
    stopCurrent();
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
