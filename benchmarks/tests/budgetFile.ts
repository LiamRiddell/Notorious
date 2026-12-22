/**
 * @module
 * Budgets files for the benchmark tests, whole as `tools/budgets.ts` reads them.
 */

/**
 * One budget a test sets: its id and limit, and its kind and unit when not "max" and "ms".
 */
export interface TestBudget {
  readonly id: string;
  readonly limit: number;
  readonly kind?: "max" | "min";
  readonly unit?: "ms" | "fps" | "MB" | "agents" | "percent";
}

/**
 * A budgets file holding `budgets`, each with the fields every budget has.
 */
export function budgetsFile(budgets: readonly TestBudget[]): unknown {
  return {
    version: 1,
    budgets: budgets.map(({ id, limit, kind = "max", unit = "ms" }) => ({
      id,
      description: "A budget a test sets",
      unit,
      kind,
      limit,
      source: "docs/architecture/canvas.md",
    })),
  };
}
