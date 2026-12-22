/**
 * @module
 * Every rule, in one list. `SNAPSHOT_RULES` are the rules the engine runs over each snapshot (a
 * rule may report under the ids of its companions, as the text rules do); `RULE_CATALOG` names
 * every id a finding can carry, with its class and default severity, for the report, the
 * configuration's validation and the documentation.
 */
import type { DefectCategory, Finding, FindingPlace, Severity } from "../findings.ts";
import { KIT_PART_PREFIX } from "../findings.ts";
import type { CheckConfiguration } from "../config.ts";
import type { PageSnapshot } from "../snapshot.ts";
import { PROBE_RULES } from "../interaction.ts";
import { TEXT_CLIPPED, TEXT_SPILLS, TEXT_TRUNCATED } from "./textFit.ts";
import {
  CONTENT_CLIPPED,
  COVERED,
  OUTSIDE_WINDOW,
  PAGE_SCROLLS_SIDEWAYS,
  TEXT_OVERLAPS,
} from "./placement.ts";
import {
  DISABLED_LOOKS_ENABLED,
  DISABLED_WITHOUT_REASON,
  NATIVE_DISABLED,
  NO_NAME,
  TARGET_SIZE,
} from "./controls.ts";
import { TOKEN_VALUES } from "./tokenValues.ts";
import { MISALIGNED, UNEVEN_GAPS } from "./alignment.ts";
import { LOW_CONTRAST } from "./contrast.ts";
import { NOT_MIRRORED } from "./mirroring.ts";
import type { SnapshotRule } from "./rule.ts";
import { logFailure } from "../validation.ts";

/**
 * The rules the engine runs over every snapshot.
 */
export const SNAPSHOT_RULES: readonly SnapshotRule[] = Object.freeze([
  TEXT_CLIPPED,
  COVERED,
  TEXT_OVERLAPS,
  CONTENT_CLIPPED,
  OUTSIDE_WINDOW,
  TARGET_SIZE,
  NO_NAME,
  DISABLED_WITHOUT_REASON,
  DISABLED_LOOKS_ENABLED,
  TOKEN_VALUES,
  MISALIGNED,
  UNEVEN_GAPS,
  LOW_CONTRAST,
]);

/**
 * One entry of the catalog.
 */
export interface CatalogEntry {
  readonly id: string;
  readonly category: DefectCategory;
  readonly severity: Severity;
}

/**
 * Every id a finding can carry, except the token checks', which the configuration names.
 */
export const RULE_CATALOG: readonly CatalogEntry[] = Object.freeze([
  ...[
    TEXT_CLIPPED,
    TEXT_TRUNCATED,
    TEXT_SPILLS,
    COVERED,
    TEXT_OVERLAPS,
    CONTENT_CLIPPED,
    OUTSIDE_WINDOW,
    PAGE_SCROLLS_SIDEWAYS,
    TARGET_SIZE,
    NO_NAME,
    DISABLED_WITHOUT_REASON,
    DISABLED_LOOKS_ENABLED,
    NATIVE_DISABLED,
    MISALIGNED,
    UNEVEN_GAPS,
    LOW_CONTRAST,
    NOT_MIRRORED,
  ].map((rule) => ({ id: rule.id, category: rule.category, severity: rule.severity })),
  ...Object.values(PROBE_RULES),
]);

/**
 * A rule that threw on a snapshot instead of answering its findings.
 */
export interface RuleFailure {
  readonly rule: string;
  readonly reason: string;
}

/**
 * Every snapshot rule's findings on one snapshot. Each rule runs on its own: a rule that throws
 * is logged and answered as a failure beside the other rules' findings, so one broken rule never
 * hides the rest.
 */
export function checkSnapshot(
  snapshot: PageSnapshot,
  configuration: CheckConfiguration,
  place: FindingPlace,
  rules: readonly SnapshotRule[] = SNAPSHOT_RULES,
): { findings: Finding[]; ruleFailures: RuleFailure[] } {
  const findings: Finding[] = [], ruleFailures: RuleFailure[] = [];
  for (const rule of rules) {
    try {
      findings.push(...rule.check(snapshot, place, configuration));
    } catch (error) {
      // A rule's own bug: logged, and reported as the rule's failure on this target.
      const typed = logFailure(error, "process");
      ruleFailures.push({ rule: rule.id, reason: typed.message.slice(0, 500) });
    }
  }
  return { findings, ruleFailures };
}

/**
 * The findings with each one's severity taken from the configuration, and those of rules turned
 * off left out.
 */
export function applySeverities(
  findings: readonly Finding[],
  configuration: CheckConfiguration,
): Finding[] {
  const result: Finding[] = [];
  for (const finding of findings) {
    const kitPart = finding.message.startsWith(KIT_PART_PREFIX);
    const severity = kitPart
      ? finding.severity
      : configuration.rules[finding.rule] ?? finding.severity;
    if (severity === "off") continue;
    result.push(severity === finding.severity ? finding : { ...finding, severity });
  }
  return result;
}
