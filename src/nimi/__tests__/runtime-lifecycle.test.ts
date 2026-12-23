import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NimiAppSessionSnapshot } from '@nimiplatform/app-shell';
import { runFormulaCopilot } from '../formula-copilot';
import {
  applySessionSnapshotTransition,
  getAccountEpoch,
  getActiveViewKey,
  registerActiveNimiOperation,
  resetLifecycleStateForTests,
  setRequireRuntimeOverride,
  type NimiRequireRuntimeResult,
} from '../runtime';

function makeSnapshot(
  overrides: {
    revoked?: boolean;
    viewKey?: string | null;
    identityStatus?: 'signed-in' | 'signed-out';
  } = {},
): Pick<NimiAppSessionSnapshot, 'revoked' | 'view' | 'identity'> {
  const viewKey = overrides.viewKey === undefined ? 'view-a' : overrides.viewKey;
  const identityStatus = overrides.identityStatus ?? 'signed-in';
  const ac = new AbortController();
  return {
    revoked: overrides.revoked ?? false,
    view: viewKey ? ({ viewKey, scope: null } as unknown as NimiAppSessionSnapshot['view']) : null,
    identity:
      identityStatus === 'signed-out'
        ? { status: 'signed-out' }
        : ({
            status: 'signed-in',
            user: { displayName: 'Analyst', accountId: 'acc-a' },
            viewKey: viewKey ?? 'view-a',
            signal: ac.signal,
          } as unknown as NimiAppSessionSnapshot['identity']),
  };
}

describe('Grist App Shell 0.28.0 lifecycle & Formula Copilot isolation', () => {
  beforeEach(() => {
    resetLifecycleStateForTests();
  });

  it('preserves accountEpoch on transient disconnect when snapshot.view is null and revoked is false', () => {
    const onReset = vi.fn();
    applySessionSnapshotTransition(makeSnapshot(), { onSessionReset: onReset });
    expect(getActiveViewKey()).toBe('view-a');

    const res = applySessionSnapshotTransition(makeSnapshot({ viewKey: null, revoked: false }), {
      onSessionReset: onReset,
    });
    expect(res).toBeNull();
    expect(getAccountEpoch()).toBe(0);
    expect(onReset).not.toHaveBeenCalled();
  });

  it('cancels active AI Formula Copilot stream and increments accountEpoch on revocation', async () => {
    const cancelSpy = vi.fn(async () => {});
    let markStarted!: () => void;
    const started = new Promise<void>((r) => { markStarted = r; });
    let release!: () => void;
    const wait = new Promise<void>((r) => { release = r; });

    const ac = new AbortController();
    setRequireRuntimeOverride(async () => ({
      ok: true,
      scope: {
        viewKey: 'view-a',
        signal: ac.signal,
        features: { modelSettings: true, localAgents: false, agentManagement: false },
        client: {
          ai: {
            text: {
              streamTurn: vi.fn(async () => ({
                cancel: cancelSpy,
                async *[Symbol.asyncIterator]() {
                  markStarted();
                  await wait;
                  yield { type: 'delta', text: 'sum(Projects.all.WeightedCost)' };
                },
              })),
            },
          },
        },
      },
    }) as unknown as NimiRequireRuntimeResult);

    const pending = runFormulaCopilot('Sum all weighted costs', [
      { tableId: 'Projects', columns: [{ id: 'WeightedCost', type: 'Numeric', isFormula: true, formula: '' }] },
    ]);
    await started;

    const opCancel = vi.fn();
    registerActiveNimiOperation(opCancel);
    applySessionSnapshotTransition(makeSnapshot({ revoked: true, viewKey: null }));
    release();

    const outcome = await pending;
    expect(outcome).toEqual({ status: 'stale' });
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(opCancel).toHaveBeenCalledTimes(1);
    expect(getAccountEpoch()).toBe(1);
  });
});
