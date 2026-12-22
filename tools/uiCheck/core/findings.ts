/**
 * @module
 * A finding: one defect a rule found on one element of one rendered page, with what was measured
 * and a hint that names the fix. The categories are the defect classes of the taxonomy the rules
 * were chosen from (docs/research/ui-quality/report.md), so a report counts defects the way the
 * research counted them.
 */
import type { ElementRecord } from "./snapshot.ts";

/**
 * The defect classes of the taxonomy.
 */
export type DefectCategory =
  | "token"
  | "fit"
  | "overlap"
  | "alignment"
  | "target"
  | "state"
  | "focus"
  | "accessibility"
  | "contrast"
  | "mirroring"
  | "window"
  | "family"
  | "motion";

/**
 * How much a finding matters: an error fails the check, a warning is reported only.
 */
export type Severity = "error" | "warning";

/**
 * One defect on one element.
 */
export interface Finding {
  /**
   * The rule that found it, such as `text-clipped`.
   */
  readonly rule: string;
  readonly category: DefectCategory;
  readonly severity: Severity;
  /**
   * The element's path in the page.
   */
  readonly path: string;
  /**
   * What is wrong, with the measurement, in a sentence.
   */
  readonly message: string;
  /**
   * What to change, in a sentence.
   */
  readonly hint: string;
  /**
   * The variant the page was drawn in (`light`, `long-text`, `mirrored`, `narrow`).
   */
  readonly variant: string;
  /**
   * The target that was drawn: a story id or a page name.
   */
  readonly target: string;
}

/**
 * Where a finding was made: the variant and target the rule does not know by itself.
 */
export interface FindingPlace {
  readonly variant: string;
  readonly target: string;
}

/**
 * A short label for an element in a message: its role or tag, then its text or name.
 */
export function labelOf(element: ElementRecord): string {
  const kind = element.role !== "" ? element.role : element.tag;
  const words = (element.ownText !== "" ? element.ownText : element.name).slice(0, 40);
  return words === "" ? kind : `${kind} "${words}"`;
}

/**
 * The key two findings share when they are the same defect: the rule, the element and the
 * variant. A repair loop compares runs by these keys.
 */
export function findingKey(finding: Finding): string {
  return `${finding.target}|${finding.variant}|${finding.rule}|${finding.path}`;
}

/**
 * The findings with one entry per key, the first kept.
 */
export function uniqueFindings(findings: readonly Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = findingKey(finding);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The start of a finding's message on one of the design system's own parts. Such a finding stays
 * a warning whatever its rule's configured severity: the kit, not the surface, fixes it.
 */
export const KIT_PART_PREFIX = "in the kit's own part: ";
