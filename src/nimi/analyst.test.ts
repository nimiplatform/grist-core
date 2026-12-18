import { describe, expect, it, vi } from 'vitest';
import type { NimiRequireRuntimeResult } from '@nimiplatform/app-shell';
import { createSeedWorkbook } from '@/core/seed';
import {
  ANALYST_MAX_TOKENS,
  SAMPLE_ANALYST_PROMPT,
  SLOT_FORMULA_COPILOT,
  extractJsonBlock,
  parseAnalystResponse,
  runFormulaAnalyst,
} from './analyst';

describe('AI Formula & Data Analyst', () => {
  it('safely extracts JSON from markdown fences and validates formula syntax', () => {
    const raw = [
      'Here is my analysis:',
      '```json',
      JSON.stringify({
        summary: 'Two projects exceed 85% utilization.',
        recommendedFormula: {
          tableName: 'Projects',
          columnName: 'MarginPct',
          columnType: 'Formula',
          formula: 'IF($Budget > 0, ROUND(($Budget - $Spent) / $Budget * 100, 1), 0)',
          description: 'Budget headroom percentage',
        },
        insights: [
          {
            title: 'Customer Portal Redesign near limit',
            severity: 'high',
            detail: '93% of the $54,000 budget is spent.',
          },
        ],
      }),
      '```',
    ].join('\n');

    expect(extractJsonBlock(raw)).toContain('"MarginPct"');
    const parsed = parseAnalystResponse(raw);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.summary).toContain('85%');
      expect(parsed.data.recommendedFormula?.columnName).toBe('MarginPct');
      // Leading '=' is normalized automatically
      expect(parsed.data.recommendedFormula?.formula.startsWith('=')).toBe(true);
      expect(parsed.data.recommendedFormula?.format).toBe('percent');
      expect(parsed.data.insights).toHaveLength(1);
      expect(parsed.data.insights[0].severity).toBe('high');
    }
  });

  it('rejects malformed formula syntax inside AI JSON payload', () => {
    const raw = JSON.stringify({
      summary: 'Broken formula',
      recommendedFormula: {
        tableName: 'Projects',
        columnName: 'Broken',
        columnType: 'Formula',
        formula: '=IF($Budget > 0,',
      },
    });
    const parsed = parseAnalystResponse(raw);
    expect(parsed.ok).toBe(false);
  });

  it('calls requireNimiRuntime with formula_copilot slot and streams with maxTokens 2048', async () => {
    const payload = JSON.stringify({
      summary: 'Customer Portal Redesign and SOC2 Audit Automation are top budget risks.',
      recommendedFormula: {
        tableName: 'Projects',
        columnName: 'MarginPct',
        columnType: 'Formula',
        formula: '=IF($Budget > 0, ROUND(($Budget - $Spent) / $Budget * 100, 1), 0)',
      },
      insights: [
        {
          title: 'PRJ-102 high utilization',
          severity: 'high',
          detail: 'Spent $50,200 of $54,000 (93.0%).',
        },
      ],
    });

    const streamTurn = vi.fn().mockResolvedValue({
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: '```json\n' + payload.slice(0, 60) };
        yield { type: 'delta', text: payload.slice(60) + '\n```' };
        yield { type: 'completed', finishReason: 'stop' };
      },
      cancel: vi.fn().mockResolvedValue(undefined),
    });

    const requireRuntimeFn = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: new AbortController().signal,
        viewKey: 'vk-1',
        features: { modelSettings: true, localAgents: false, agentManagement: false },
        client: {
          ai: { text: { streamTurn } },
        },
      },
    } as unknown as NimiRequireRuntimeResult);

    const deltas: string[] = [];
    const outcome = await runFormulaAnalyst({
      workbook: createSeedWorkbook(),
      activeTableId: 'Projects',
      prompt: SAMPLE_ANALYST_PROMPT,
      onDelta: (chunk) => deltas.push(chunk),
      requireRuntimeFn,
    });

    expect(requireRuntimeFn).toHaveBeenCalledWith(
      expect.objectContaining({
        feature: 'AI Formula & Data Analyst',
        slotId: SLOT_FORMULA_COPILOT,
      }),
    );
    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: SLOT_FORMULA_COPILOT },
        maxTokens: ANALYST_MAX_TOKENS,
      }),
    );
    expect(deltas.length).toBe(2);
    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.parsed.recommendedFormula?.columnName).toBe('MarginPct');
    }
  });

  it('returns connection-required cleanly when runtime is unavailable', async () => {
    const requireRuntimeFn = vi.fn().mockResolvedValue({
      ok: false,
      reason: 'disconnected',
      reasonCode: 'NIMI_CONNECTION_REQUIRED',
      prompted: true,
      slotId: SLOT_FORMULA_COPILOT,
    } as NimiRequireRuntimeResult);

    const outcome = await runFormulaAnalyst({
      workbook: createSeedWorkbook(),
      activeTableId: 'Projects',
      prompt: SAMPLE_ANALYST_PROMPT,
      requireRuntimeFn,
    });

    expect(outcome.status).toBe('connection-required');
  });
});
