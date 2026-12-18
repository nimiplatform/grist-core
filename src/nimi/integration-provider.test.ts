import { describe, expect, it, vi } from 'vitest';
import type { NimiAppIntegrationProvider } from '@nimiplatform/sdk/app';
import { createSeedWorkbook } from '@/core/seed';
import type { Workbook } from '@/core/types';
import {
  GRIST_INTEGRATION_ID,
  GRIST_INTEGRATION_OPERATIONS,
  TABLES_APPEND_ROW_OP,
  TABLES_LIST_OP,
  TABLES_QUERY_OP,
  dispatchGristIntegrationOperation,
  serveGristIntegrationScope,
} from './integration-provider';

describe('grist.tables.v1 integration provider', () => {
  it('declares grist.tables.v1 operations with strict provider retryPolicy and supportsCancel', () => {
    expect(GRIST_INTEGRATION_ID).toBe('grist.tables.v1');
    expect(GRIST_INTEGRATION_OPERATIONS.map((o) => o.name)).toEqual([
      TABLES_LIST_OP,
      TABLES_QUERY_OP,
      TABLES_APPEND_ROW_OP,
    ]);
    for (const op of GRIST_INTEGRATION_OPERATIONS) {
      expect(op.retryPolicy).toBe('none');
      expect(op.supportsCancel).toBe(false);
    }
  });

  it('lists schemas, queries evaluated rows, and appends new rows with live formula recomputation', () => {
    let workbook: Workbook = createSeedWorkbook();
    const bridge = {
      readWorkbook: () => workbook,
      writeWorkbook: (next: Workbook) => {
        workbook = next;
      },
    };

    // 1. tables.list
    const listRes = dispatchGristIntegrationOperation(bridge, TABLES_LIST_OP, '{}') as {
      tableCount: number;
      tables: { id: string; rowCount: number }[];
    };
    expect(listRes.tableCount).toBe(4);
    expect(listRes.tables.find((t) => t.id === 'Projects')?.rowCount).toBe(5);

    // 2. tables.query with search filter and live formulas
    const queryRes = dispatchGristIntegrationOperation(
      bridge,
      TABLES_QUERY_OP,
      JSON.stringify({ tableName: 'Projects', search: 'Portal' }),
    ) as {
      returnedRowCount: number;
      rows: { id: string; values: Record<string, unknown> }[];
    };
    expect(queryRes.returnedRowCount).toBe(1);
    expect(queryRes.rows[0].values.Spent).toBe(50200);
    expect(queryRes.rows[0].values.RiskFlag).toBe('High Risk');

    // 3. tables.append_row on Tasks computes LaborCost live
    const appendRes = dispatchGristIntegrationOperation(
      bridge,
      TABLES_APPEND_ROW_OP,
      JSON.stringify({
        tableName: 'Tasks',
        cells: {
          Title: 'API schema export',
          projectId: 'prj-101',
          Status: 'Backlog',
          Hours: 10,
          Rate: 150,
        },
      }),
    ) as { rowCount: number; values: Record<string, unknown> };
    expect(appendRes.rowCount).toBe(11);
    expect(appendRes.values.LaborCost).toBe(1500);
    expect(workbook.tables.find((t) => t.id === 'Tasks')?.rows).toHaveLength(11);
  });

  it('registers, polls, completes a call, and unregisters cleanly on abort', async () => {
    let workbook: Workbook = createSeedWorkbook();
    const controller = new AbortController();

    const registerProvider = vi.fn().mockResolvedValue({
      targetRef: 'target-grist-1',
    });
    const unregisterProvider = vi.fn().mockResolvedValue({});
    const completeProvider = vi.fn().mockImplementation(async () => {
      controller.abort();
      return {};
    });
    const pollProvider = vi.fn().mockResolvedValueOnce({
      calls: [
        {
          callId: 'call-1',
          targetRef: 'target-grist-1',
          operation: TABLES_LIST_OP,
          inputJson: '{}',
        },
      ],
      canceledCallIds: [],
    });

    const provider = {
      registerProvider,
      unregisterProvider,
      pollProvider,
      completeProvider,
    } as unknown as NimiAppIntegrationProvider;

    await serveGristIntegrationScope(
      provider,
      {
        readWorkbook: () => workbook,
        writeWorkbook: (next) => {
          workbook = next;
        },
      },
      controller.signal,
    );

    expect(registerProvider).toHaveBeenCalledWith(
      expect.objectContaining({ integrationId: 'grist.tables.v1' }),
    );
    expect(completeProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        callId: 'call-1',
        errorCode: '',
      }),
    );
    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target-grist-1' });
  });
});
