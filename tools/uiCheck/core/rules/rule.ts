/**
 * @module
 * What a rule is: a pure function from a snapshot and the configuration to findings, with the
 * defect class it serves and its default severity. `reportFor` builds a finding from a rule and an
 * element, so every rule words its findings the same way, and `checkedElements` leaves out what no
 * rule reports (inert subtrees and what the configuration leaves out).
 */
import type { CheckConfiguration } from "../config.ts";
import type { DefectCategory, Finding, FindingPlace, Severity } from "../findings.ts";
import type { ElementRecord, PageSnapshot } from "../snapshot.ts";

/**
 * A rule over one snapshot.
 */
export interface SnapshotRule {
  readonly id: string;
  readonly category: DefectCategory;
  readonly severity: Severity;
  /**
   * What the rule refuses, in a sentence, for the report and the documentation.
   */
  readonly description: string;
  check(
    snapshot: PageSnapshot,
    place: FindingPlace,
    configuration: CheckConfiguration,
  ): Finding[];
}

/**
 * A finding of `rule` on `element`.
 */
export function reportFor(
  rule: Pick<SnapshotRule, "id" | "category" | "severity">,
  element: Pick<ElementRecord, "path">,
  place: FindingPlace,
  words: { readonly message: string; readonly hint: string },
): Finding {
  return {
    rule: rule.id,
    category: rule.category,
    severity: rule.severity,
    path: element.path,
    message: words.message,
    hint: words.hint,
    variant: place.variant,
    target: place.target,
  };
}

/**
 * The elements the rules look at: not inert and not inside content the configuration leaves out.
 */
export function checkedElements(snapshot: PageSnapshot): ElementRecord[] {
  return snapshot.elements.filter((element) => !element.inert && !element.ignored);
}

/**
 * Whether an element is drawn for a person to see: visible and not fully transparent.
 */
export function isVisible(element: ElementRecord): boolean {
  return element.style["visibility"] !== "hidden" && element.style["opacity"] !== "0";
}

/**
 * Rounds a measurement to a tenth of a pixel for a message.
 */
export function rounded(value: number): number {
  return Math.round(value * 10) / 10;
}
