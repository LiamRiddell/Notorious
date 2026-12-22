/**
 * @module
 * The report a person or an agent reads: a summary by rule, then each finding with its place, its
 * measurement and its fix, errors first. `compareReports` sets a run beside the one before it, so
 * a repair loop can keep a change only when it fixed more than it broke (the accept only if
 * better rule of the research, ReLook 2025 and Huang et al. 2024).
 */
import { type Finding, findingKey } from "./findings.ts";
import type { CheckReport } from "./engine.ts";

/**
 * The counts of a report by rule, errors and warnings apart.
 */
export function countsByRule(
  findings: readonly Finding[],
): Map<string, { errors: number; warnings: number }> {
  const counts = new Map<string, { errors: number; warnings: number }>();
  for (const finding of findings) {
    const count = counts.get(finding.rule) ?? { errors: 0, warnings: 0 };
    if (finding.severity === "error") count.errors++;
    else count.warnings++;
    counts.set(finding.rule, count);
  }
  return counts;
}

/**
 * The report as text: a summary line, the counts by rule and the findings, at most `limit` of
 * them, errors first.
 */
export function formatReport(report: CheckReport, limit = 60): string {
  const errors = report.findings.filter((finding) => finding.severity === "error");
  const warnings = report.findings.filter((finding) => finding.severity === "warning");
  const lines = [
    `ui:check: ${errors.length} errors, ${warnings.length} warnings, ${report.failures.length} ` +
    `failures over ${report.targets} targets in ${report.variants.join(", ")}`,
  ];
  for (const [rule, count] of [...countsByRule(report.findings)].sort()) {
    lines.push(`  ${rule}: ${count.errors} errors, ${count.warnings} warnings`);
  }
  for (const failure of report.failures) {
    lines.push(`FAILED ${failure.target} [${failure.variant}]: ${failure.reason}`);
  }
  // Errors first, then warnings, each with its place and its fix, up to the limit.
  for (const finding of [...errors, ...warnings].slice(0, limit)) {
    lines.push(
      `${finding.severity.toUpperCase()} ${finding.target} [${finding.variant}] ${finding.rule}: ` +
        finding.message,
      `    at ${finding.path}`,
      `    fix: ${finding.hint}`,
    );
  }
  const hidden = errors.length + warnings.length - limit;
  if (hidden > 0) lines.push(`... and ${hidden} more (see the JSON report)`);
  for (const picture of report.pictures) lines.push(`picture: ${picture}`);
  return lines.join("\n");
}

/**
 * A run set beside the one before it: the errors it fixed, the errors it added and the errors that
 * remain, by finding key.
 */
export interface ReportComparison {
  readonly fixed: number;
  readonly added: number;
  readonly remaining: number;
  /**
   * True when the run has fewer errors than before and added none the change should answer for.
   */
  readonly better: boolean;
}

/**
 * Compares the errors of two runs over the same targets and variants.
 */
export function compareReports(
  before: readonly Finding[],
  after: readonly Finding[],
): ReportComparison {
  const errorKeys = (findings: readonly Finding[]) =>
    new Set(findings.filter((finding) => finding.severity === "error").map(findingKey));
  const old = errorKeys(before), now = errorKeys(after);
  const fixed = [...old].filter((key) => !now.has(key)).length;
  const added = [...now].filter((key) => !old.has(key)).length;
  return { fixed, added, remaining: now.size - added, better: now.size < old.size };
}
