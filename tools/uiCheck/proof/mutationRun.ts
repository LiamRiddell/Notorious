/**
 * @module
 * The proof of the check: mutation testing on stories drawn well. For each story, the check runs
 * once as it is (the baseline) and once for each operator with the operator's defect injected; the
 * operator is caught when the run with the defect holds a finding of the operator's rule that the
 * baseline did not. The share caught is each rule's catch rate, and the baseline's findings on
 * stories taken as good are the material for its false positive rate.
 *
 * Usage (from Storybook's install): `deno run -A scripts/uiCheck.ts proof --stories <prefix,...>
 * [--most <count>] [--operators <name,...>] --json <file>`
 */
import type { CheckBrowser, CheckPage } from "../core/browser.ts";
import type { CheckConfiguration } from "../core/config.ts";
import { type CheckVariant, runCheck } from "../core/engine.ts";
import { type Finding, findingKey } from "../core/findings.ts";
import { mutationScript } from "./mutationPage.ts";

/**
 * Each operator and the rule that must catch it.
 */
export const OPERATOR_RULES: Readonly<Record<string, string>> = Object.freeze({
  "off-scale-padding": "token-spacing",
  "off-token-color": "token-color",
  "off-scale-radius": "token-radius",
  "framework-shadow": "token-shadow",
  "raw-layer": "token-layer",
  "low-contrast": "low-contrast",
  "clip-text": "text-clipped",
  "ellipsis-without-tooltip": "text-truncated",
  "spill-text": "text-spills",
  "cover-control": "covered",
  "small-target": "target-size",
  "push-outside-window": "outside-window",
  "remove-name": "no-name",
  "native-disabled": "native-disabled",
  "remove-focus-ring": "focus-ring-missing",
  "freeze-hover": "hover-state-missing",
  "nudge-aligned": "misaligned",
  "uneven-gap": "uneven-gaps",
  "clip-control": "content-clipped",
  "unmirror-row": "not-mirrored",
});

/**
 * The operators that need the interaction walks, and the one that needs the mirrored variant.
 */
const PROBED = new Set(["remove-focus-ring", "freeze-hover"]);
const MIRRORED = "unmirror-row";

/**
 * One operator applied to one story, and what the check made of it.
 */
export interface MutantResult {
  readonly story: string;
  readonly operator: string;
  /**
   * The changed element's path, or null when the story had nothing the operator could change.
   */
  readonly changed: string | null;
  readonly caught: boolean;
  /**
   * Whether a new finding of the rule named the changed element itself.
   */
  readonly onTarget: boolean;
}

/**
 * What the proof run needs.
 */
export interface ProofOptions {
  readonly browser: CheckBrowser;
  readonly configuration: CheckConfiguration;
  readonly light: CheckVariant;
  readonly mirrored: CheckVariant;
  readonly story: { readonly id: string; url(variant: CheckVariant): string };
  readonly operators: readonly string[];
  readonly seed: number;
}

/**
 * Whether two element paths name the same element or one inside the other.
 */
export function pathsMeet(left: string, right: string): boolean {
  return left === right || left.startsWith(`${right} > `) || right.startsWith(`${left} > `);
}

/**
 * Runs one story with no defect and with each operator's, and answers the baseline's findings and
 * a result for each operator.
 */
export async function proveStory(
  options: ProofOptions,
): Promise<{ baseline: readonly Finding[]; mutants: MutantResult[] }> {
  const run = (variants: readonly CheckVariant[], operator: string | null, changed: string[]) =>
    runCheck({
      browser: options.browser,
      targets: [options.story],
      variants,
      configuration: options.configuration,
      pictures: null,
      focusStops: 80,
      pointerControls: 60,
      ...(operator === null ? {} : {
        prepare: async (page: CheckPage) => {
          const path = await page.evaluate(mutationScript(operator, options.seed));
          if (typeof path === "string") changed.push(path);
        },
      }),
    });
  // The story unchanged first: its findings are the baseline each mutant is set against.
  const both = [{ ...options.light, probes: true }, options.mirrored];
  const baseline = (await run(both, null, [])).findings;
  const before = new Set(baseline.map(findingKey));
  const mutants: MutantResult[] = [];
  for (const operator of options.operators) {
    const changed: string[] = [];
    const variants = operator === MIRRORED
      ? both
      : [{ ...options.light, probes: PROBED.has(operator) }];
    const report = await run(variants, operator, changed);
    const rule = OPERATOR_RULES[operator] ?? "";
    // Caught: the operator's rule reports something the baseline did not have.
    const fresh = report.findings.filter((finding) =>
      finding.rule === rule && !before.has(findingKey(finding))
    );
    const target = changed[0] ?? null;
    mutants.push({
      story: options.story.id,
      operator,
      changed: target,
      caught: target !== null && fresh.length > 0,
      onTarget: target !== null && fresh.some((finding) => pathsMeet(finding.path, target)),
    });
  }
  return { baseline, mutants };
}
