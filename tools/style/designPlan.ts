/**
 * @module
 *
 * The dated plan of the design token rules (ADR-0506). A rule whose sweep is not finished ships
 * as a warning with the date it becomes an error: its findings are printed and counted and do not
 * fail the check until that date, and from that date they do, with no edit and no allowance. A
 * rule is never weakened to pass: the plan only says when the sweep must be done, and it never
 * widens what the rule refuses. A rule with no findings has no plan and is an error from the day
 * it lands.
 *
 * ```mermaid
 * flowchart LR
 *   FOUND["a finding of a planned rule"] --> DATE{"today before its error date?"}
 *   DATE -->|"yes"| WARN["printed as a warning, check passes"]
 *   DATE -->|"no"| ERROR["an error, check fails"]
 * ```
 */
import type { RuleName, Violation } from "./rules.ts";
import { checkDesignColors } from "./designColors.ts";
import { checkDesignMotion } from "./designMotion.ts";
import { withoutDeclared } from "./designLiterals.ts";
import { checkDesignScale } from "./designScale.ts";

/**
 * The date, as ISO `YYYY-MM-DD`, from which the findings of each planned rule are errors.
 */
export const DESIGN_RULE_ERROR_FROM: Readonly<Partial<Record<RuleName, string>>> = Object.freeze(
  { "timer-cleanup": "2027-02-01" },
);

/**
 * Today as ISO `YYYY-MM-DD`, in UTC.
 */
export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * `violations` with each finding of a rule still before its error date marked as a warning. A
 * date is compared as text, which is right for ISO dates; a rule with no plan, or whose date is
 * today or past, keeps its findings as errors.
 */
export function planned(
  violations: readonly Violation[],
  today: string = todayIso(),
  plan: Readonly<Partial<Record<RuleName, string>>> = DESIGN_RULE_ERROR_FROM,
): Violation[] {
  return violations.map((violation) => {
    const from = Object.hasOwn(plan, violation.rule) ? plan[violation.rule] : undefined;
    return from !== undefined && today < from
      ? { ...violation, severity: "warning" as const }
      : violation;
  });
}

/**
 * Every design rule over one shipped source file, each finding marked as a warning while its
 * rule is before its error date.
 */
export function checkDesign(path: string, text: string, today: string = todayIso()): Violation[] {
  const found = [
    ...checkDesignMotion(path, text),
    ...checkDesignColors(path, text),
    ...checkDesignScale(path, text),
  ];
  return planned(withoutDeclared(path, found), today);
}
