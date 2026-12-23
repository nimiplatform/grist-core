import {
  getAccountEpoch,
  guardNimiRuntime,
  isNimiConnectionRequiredResult,
  registerActiveNimiOperation,
} from './runtime';

export const FORMULA_COPILOT_SLOT_ID = 'formula_copilot';

export interface GristTableSchema {
  readonly tableId: string;
  readonly columns: readonly {
    readonly id: string;
    readonly type: string;
    readonly isFormula: boolean;
    readonly formula: string;
  }[];
}

export type FormulaCopilotResult =
  | { readonly status: 'ok'; readonly answer: string }
  | { readonly status: 'connection-required'; readonly reason: string; readonly prompted: boolean }
  | { readonly status: 'stale' }
  | { readonly status: 'aborted' }
  | { readonly status: 'error'; readonly message: string };

export async function runFormulaCopilot(
  prompt: string,
  tables: readonly GristTableSchema[],
): Promise<FormulaCopilotResult> {
  const trimmed = prompt.trim();
  if (!trimmed) {
    return { status: 'error', message: 'Describe the Grist Python formula or data relation you need.' };
  }

  const capturedEpoch = getAccountEpoch();
  const runtimeResult = await guardNimiRuntime({
    feature: 'AI Formula Copilot',
    action: 'ai',
    slotId: FORMULA_COPILOT_SLOT_ID,
  });

  if (getAccountEpoch() !== capturedEpoch) return { status: 'stale' };
  if (isNimiConnectionRequiredResult(runtimeResult)) {
    return {
      status: 'connection-required',
      reason: runtimeResult.reason,
      prompted: runtimeResult.prompted,
    };
  }

  const { scope } = runtimeResult;
  if (scope.signal.aborted) return { status: 'aborted' };

  let aborted = false;
  let cancelCalled = false;
  let activeCancel: (() => Promise<void>) | null = null;
  const cancelOnce = () => {
    if (cancelCalled || !activeCancel) return Promise.resolve();
    cancelCalled = true;
    return activeCancel().catch(() => {});
  };
  const triggerAbort = () => {
    aborted = true;
    void cancelOnce();
  };

  scope.signal.addEventListener('abort', triggerAbort, { once: true });
  const unregister = registerActiveNimiOperation(triggerAbort);

  try {
    const schemaSummary =
      tables.length > 0
        ? tables
            .map(
              (t) =>
                `Table ${t.tableId}: ${t.columns.map((c) => `${c.id}(${c.type})`).join(', ')}`,
            )
            .join('\n')
        : 'No document schema selected yet.';

    const subscription = await scope.client.ai.text.streamTurn({
      selection: { slotId: FORMULA_COPILOT_SLOT_ID },
      messages: [
        {
          role: 'system',
          text: [
            'You are a Grist Core Python formula expert.',
            'Write clean, idiomatic Grist Python formulas (using $Column, $RefCol.Field, Table.lookupRecords(...), sum(...)) that execute directly in Grist Pyodide.',
            'Include the exact formula expression clearly followed by a brief 1-2 sentence explanation.',
          ].join(' '),
        },
        {
          role: 'user',
          text: `Document schema:\n${schemaSummary}\n\nRequest: ${trimmed}`,
        },
      ],
      temperature: 0.2,
      maxTokens: 800,
    });
    activeCancel = subscription.cancel;

    if (aborted || scope.signal.aborted || getAccountEpoch() !== capturedEpoch) {
      await cancelOnce();
      return getAccountEpoch() !== capturedEpoch ? { status: 'stale' } : { status: 'aborted' };
    }

    let text = '';
    for await (const event of subscription) {
      if (getAccountEpoch() !== capturedEpoch) {
        await cancelOnce();
        return { status: 'stale' };
      }
      if (aborted || scope.signal.aborted) {
        await cancelOnce();
        return { status: 'aborted' };
      }
      if (event.type === 'delta') text += event.text;
      else if (event.type === 'failed') {
        return {
          status: 'error',
          message: event.actionHint || event.reasonCode || 'AI Formula Copilot failed.',
        };
      }
    }

    if (getAccountEpoch() !== capturedEpoch) return { status: 'stale' };
    if (aborted || scope.signal.aborted) return { status: 'aborted' };
    return { status: 'ok', answer: text.trim() };
  } catch (error) {
    if (getAccountEpoch() !== capturedEpoch) return { status: 'stale' };
    if (aborted || scope.signal.aborted) return { status: 'aborted' };
    return {
      status: 'error',
      message: error instanceof Error ? error.message : 'AI Formula Copilot failed.',
    };
  } finally {
    scope.signal.removeEventListener('abort', triggerAbort);
    unregister();
  }
}
