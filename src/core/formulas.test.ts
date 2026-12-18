import { describe, expect, it } from 'vitest';
import { evaluateWorkbook, validateFormulaSyntax } from './formulas';
import { createSeedWorkbook } from './seed';
import { updateCellValue, upsertColumnInTable } from './storage';
import type { Workbook } from './types';

describe('Grist reactive formula engine', () => {
  it('evaluates seeded relational LOOKUP, SUMIF, IF, ROUND, and arithmetic formulas', () => {
    const wb = createSeedWorkbook();
    const evaluated = evaluateWorkbook(wb);
    const projects = evaluated.tablesById.get('Projects')!;
    const prj101 = projects.rowsById.get('prj-101')!;
    const prj102 = projects.rowsById.get('prj-102')!;

    // LOOKUP(Team, "id", $OwnerId, "Role")
    expect(prj101.OwnerRole.value).toBe('Staff Systems Engineer');
    expect(prj102.OwnerRole.value).toBe('Principal Product Designer');

    // SUMIF(Budget_Items, "projectId", $id, "Amount") -> 19500 + 36500 = 56000
    expect(prj101.Spent.value).toBe(56000);
    // Remaining = $Budget - $Spent -> 85000 - 56000 = 29000
    expect(prj101.Remaining.value).toBe(29000);
    // UtilizationPct = ROUND(56000 / 85000 * 100, 1) -> 65.9
    expect(prj101.UtilizationPct.value).toBe(65.9);
    expect(prj101.RiskFlag.value).toBe('Watch');

    // prj-102: Budget 54000, Spent 24800 + 25400 = 50200 (> 85% -> High Risk)
    expect(prj102.Spent.value).toBe(50200);
    expect(prj102.RiskFlag.value).toBe('High Risk');

    // Tasks LaborCost = ROUND($Hours * $Rate, 2) -> 34 * 145 = 4930
    const tasks = evaluated.tablesById.get('Tasks')!;
    expect(tasks.rowsById.get('tsk-1')!.LaborCost.value).toBe(4930);
  });

  it('reactively recalculates Projects totals when a linked Budget_Items row changes', () => {
    let wb = createSeedWorkbook();
    // Increase bdg-1 (prj-101) from 19500 to 40000 -> total spent becomes 76500 / 85000 = 90%
    wb = updateCellValue(wb, 'Budget_Items', 'bdg-1', 'Amount', 40000);
    const prj101 = evaluateWorkbook(wb).tablesById.get('Projects')!.rowsById.get('prj-101')!;
    expect(prj101.Spent.value).toBe(76500);
    expect(prj101.Remaining.value).toBe(8500);
    expect(prj101.UtilizationPct.value).toBe(90);
    expect(prj101.RiskFlag.value).toBe('High Risk');
  });

  it('supports SUM, AVG, MIN, MAX, COUNT, and bare/$-prefixed column references', () => {
    const wb: Workbook = {
      id: 'wb-agg',
      name: 'Agg Test',
      updatedAt: '2026-06-01T00:00:00.000Z',
      tables: [
        {
          id: 'Sales',
          name: 'Sales',
          description: '',
          columns: [
            { id: 'Price', name: 'Price', type: 'Numeric' },
            { id: 'Qty', name: 'Qty', type: 'Numeric' },
            { id: 'Total', name: 'Total', type: 'Formula', formula: '=$Price * $Qty' },
            { id: 'BareMargin', name: 'BareMargin', type: 'Formula', formula: '=(Price - 5) / Price * 100' },
            { id: 'SumAll', name: 'SumAll', type: 'Formula', formula: '=SUM(Total)' },
            { id: 'AvgAll', name: 'AvgAll', type: 'Formula', formula: '=AVG(Total)' },
            { id: 'MinAll', name: 'MinAll', type: 'Formula', formula: '=MIN(Total)' },
            { id: 'MaxAll', name: 'MaxAll', type: 'Formula', formula: '=MAX(Total)' },
            { id: 'CountAll', name: 'CountAll', type: 'Formula', formula: '=COUNT(Total)' },
          ],
          rows: [
            { id: 'r1', cells: { Price: 10, Qty: 2 } }, // Total 20
            { id: 'r2', cells: { Price: 20, Qty: 3 } }, // Total 60
            { id: 'r3', cells: { Price: 25, Qty: 4 } }, // Total 100
          ],
        },
      ],
    };

    const evalSales = evaluateWorkbook(wb).tablesById.get('Sales')!;
    const r1 = evalSales.rowsById.get('r1')!;
    expect(r1.Total.value).toBe(20);
    expect(r1.BareMargin.value).toBe(50);
    expect(r1.SumAll.value).toBe(180);
    expect(r1.AvgAll.value).toBe(60);
    expect(r1.MinAll.value).toBe(20);
    expect(r1.MaxAll.value).toBe(100);
    expect(r1.CountAll.value).toBe(3);
  });

  it('detects direct and mutual circular references cleanly with #CYCLE!', () => {
    let wb = createSeedWorkbook();
    wb = upsertColumnInTable(wb, 'Projects', {
      id: 'LoopA',
      name: 'LoopA',
      type: 'Formula',
      formula: '=$LoopB + 1',
    });
    wb = upsertColumnInTable(wb, 'Projects', {
      id: 'LoopB',
      name: 'LoopB',
      type: 'Formula',
      formula: '=$LoopA + 1',
    });
    wb = upsertColumnInTable(wb, 'Projects', {
      id: 'SelfLoop',
      name: 'SelfLoop',
      type: 'Formula',
      formula: '=$SelfLoop * 2',
    });

    const prj101 = evaluateWorkbook(wb).tablesById.get('Projects')!.rowsById.get('prj-101')!;
    expect(prj101.LoopA.error).toBe('#CYCLE!');
    expect(prj101.LoopA.value).toBe('#CYCLE!');
    expect(prj101.LoopB.error).toBe('#CYCLE!');
    expect(prj101.SelfLoop.error).toBe('#CYCLE!');
  });

  it('reports #DIV/0! on division by zero and avoids it with lazy IF()', () => {
    let wb = createSeedWorkbook();
    wb = updateCellValue(wb, 'Projects', 'prj-105', 'Budget', 0);
    wb = upsertColumnInTable(wb, 'Projects', {
      id: 'UnsafeRatio',
      name: 'UnsafeRatio',
      type: 'Formula',
      formula: '=$Spent / $Budget',
    });
    wb = upsertColumnInTable(wb, 'Projects', {
      id: 'SafeRatio',
      name: 'SafeRatio',
      type: 'Formula',
      formula: '=IF($Budget > 0, $Spent / $Budget, 0)',
    });

    const prj105 = evaluateWorkbook(wb).tablesById.get('Projects')!.rowsById.get('prj-105')!;
    expect(prj105.UnsafeRatio.error).toBe('#DIV/0!');
    expect(prj105.SafeRatio.error).toBeUndefined();
    expect(prj105.SafeRatio.value).toBe(0);
  });

  it('reports #ERR for invalid formulas and unknown functions', () => {
    let wb = createSeedWorkbook();
    wb = upsertColumnInTable(wb, 'Projects', {
      id: 'BadFn',
      name: 'BadFn',
      type: 'Formula',
      formula: '=NO_SUCH_FN($Budget)',
    });
    const prj101 = evaluateWorkbook(wb).tablesById.get('Projects')!.rowsById.get('prj-101')!;
    expect(prj101.BadFn.error).toBe('#ERR');
    expect(validateFormulaSyntax('=IF($Budget > 0, 1, 0)').ok).toBe(true);
    expect(validateFormulaSyntax('=IF($Budget > 0,').ok).toBe(false);
  });
});
