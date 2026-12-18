import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NimiRequireRuntimeResult } from '@nimiplatform/app-shell';

const mockRequireNimiRuntime = vi.fn();
let mockShellElement: EventTarget | null = null;

vi.mock('@nimiplatform/app-shell', () => ({
  NIMI_CONNECTION_REQUIRED_REASON_CODE: 'NIMI_CONNECTION_REQUIRED',
  isNimiConnectionRequiredResult: (v: unknown) =>
    Boolean(
      v &&
        typeof v === 'object' &&
        (v as { reasonCode?: string }).reasonCode === 'NIMI_CONNECTION_REQUIRED',
    ),
  getNimiShell: () => mockShellElement,
  waitForNimiShell: () =>
    mockShellElement
      ? Promise.resolve(mockShellElement)
      : new Promise(() => {
          // Stay pending if no shell mounted
        }),
  requireNimiRuntime: (...args: unknown[]) => mockRequireNimiRuntime(...args),
}));

import { App } from '@/App';

describe('Grist App non-intrusive Nimi v2 integration & workflows', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockRequireNimiRuntime.mockReset();
    mockShellElement = document.createElement('div');
  });

  it('loads full local-first workbook without login and keeps nimi-model-pill strictly inside AI drawer', () => {
    const { container } = render(<App />);

    expect(screen.getByTestId('grist-row-count')).toHaveTextContent('5');
    expect(screen.getByTestId('grist-col-count')).toHaveTextContent('12');
    // Zero startup requireNimiRuntime calls
    expect(mockRequireNimiRuntime).not.toHaveBeenCalled();
    // Zero <nimi-model-pill> in main workspace while drawer is closed
    expect(container.querySelector('nimi-model-pill')).toBeNull();

    // Open AI drawer -> <nimi-model-pill slot-id="formula_copilot"> mounts inside drawer only
    fireEvent.click(screen.getByTestId('grist-open-ai-btn'));
    const pill = container.querySelector('nimi-model-pill');
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute('slot-id')).toBe('formula_copilot');
  });

  it('fills sample prompt, runs AI Formula Analyst, and applies MarginPct formula column live', async () => {
    const aiPayload = JSON.stringify({
      summary: 'PRJ-102 (93.0% spent) and PRJ-103 (92.1% spent) have the tightest margins.',
      recommendedFormula: {
        tableName: 'Projects',
        columnName: 'MarginPct',
        columnType: 'Formula',
        formula: '=IF($Budget > 0, ROUND(($Budget - $Spent) / $Budget * 100, 1), 0)',
        format: 'percent',
        description: 'Remaining budget margin percentage',
      },
      insights: [
        {
          title: 'Customer Portal Redesign near budget cap',
          severity: 'high',
          detail: 'Only $3,800 (7.0%) remains out of $54,000.',
        },
      ],
    });

    mockRequireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        signal: new AbortController().signal,
        viewKey: 'vk-live',
        features: { modelSettings: true, localAgents: false, agentManagement: false },
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                async *[Symbol.asyncIterator]() {
                  yield { type: 'delta', text: '```json\n' + aiPayload + '\n```' };
                  yield { type: 'completed', finishReason: 'stop' };
                },
                cancel: vi.fn().mockResolvedValue(undefined),
              }),
            },
          },
        },
      },
    } as unknown as NimiRequireRuntimeResult);

    render(<App />);
    expect(screen.getByTestId('grist-col-count')).toHaveTextContent('12');

    fireEvent.click(screen.getByTestId('grist-open-ai-btn'));
    fireEvent.click(screen.getByTestId('grist-ai-sample-btn'));
    fireEvent.click(screen.getByTestId('grist-ai-generate-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('grist-ai-output')).toHaveTextContent('MarginPct');
    });

    fireEvent.click(screen.getByTestId('grist-ai-apply-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('grist-col-count')).toHaveTextContent('13');
    });
    // Live evaluated MarginPct for PRJ-101: (85000 - 56000) / 85000 * 100 = 34.1%
    expect(screen.getAllByText('34.1%').length).toBeGreaterThan(0);
  });

  it('retains local tables and edits across transient nimi:scope-change disconnect', () => {
    render(<App />);
    expect(screen.getByTestId('grist-row-count')).toHaveTextContent('5');

    // Add a new local row before transient disconnect
    fireEvent.click(screen.getByRole('button', { name: /add row$/i }));
    expect(screen.getByTestId('grist-row-count')).toHaveTextContent('6');

    // Simulate transient Nimi PC disconnect ({ scope: null, retained: true })
    mockShellElement?.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: null,
          retained: true,
          reason: 'transient-disconnect',
        },
      }),
    );

    // Local draft row MUST remain intact!
    expect(screen.getByTestId('grist-row-count')).toHaveTextContent('6');
  });

  it('switches cleanly between Grid, Linked Cards, Kanban, and Charts views', () => {
    render(<App />);

    fireEvent.click(screen.getByTestId('grist-view-master-detail'));
    expect(screen.getByText(/Linked Tasks/i)).toBeInTheDocument();
    expect(screen.getByText(/Linked Budget Items/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('grist-view-kanban'));
    expect(screen.getByText(/Group by:/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('grist-view-charts'));
    expect(screen.getByText(/Budget vs\. Live Spent by Project/i)).toBeInTheDocument();
    expect(screen.getByText(/Spend Breakdown by Category/i)).toBeInTheDocument();
  });
});
