/**
 * @module
 * The engine: draws every target in every variant, collects a snapshot of each, runs the rules,
 * walks focus and the pointer where the variant asks, compares each mirrored variant with the one
 * it mirrors, takes a picture when asked, and answers one report. A target that fails to draw is
 * reported as a failure of its own and the run goes on, so one broken story does not hide the
 * rest.
 *
 * ```mermaid
 * flowchart LR
 *   T["target x variant"] --> O["open, freeze motion"]
 *   O --> C["collect snapshot"]
 *   C --> R["snapshot rules"]
 *   C --> P["focus and pointer walks"]
 *   C --> M["mirror compare (pairs)"]
 *   R & P & M --> S["severities from the configuration"]
 *   S --> REPORT["report"]
 * ```
 */
import {
  fallbackWhenExpected,
  FormatError,
  IOError,
  NotFoundError,
  read,
  TimeoutError,
  ValidationError,
} from "./validation.ts";
import {
  DEFAULT_PAGE_LIMITS,
  guardPage,
  type PageLimits,
  pastDeadline,
  withDeadline,
} from "./deadline.ts";
import type { CheckBrowser, CheckPage } from "./browser.ts";
import { collectorScript } from "./collectorPage.ts";
import type { CheckConfiguration } from "./config.ts";
import { type Finding, type FindingPlace, KIT_PART_PREFIX, uniqueFindings } from "./findings.ts";
import { freezeMotion, walkFocus, walkPointer } from "./interaction.ts";
import { checkMirroring } from "./rules/mirroring.ts";
import { applySeverities, checkSnapshot } from "./rules/ruleSet.ts";
import { type PageSnapshot, SNAPSHOT_SCHEMA, STYLE_PROPERTIES } from "./snapshot.ts";

/**
 * A way of drawing every target: a name, a window size, whether to walk focus and the pointer,
 * and, for a mirrored variant, the name of the variant it mirrors.
 */
export interface CheckVariant {
  readonly name: string;
  readonly viewport: { readonly w: number; readonly h: number };
  readonly probes: boolean;
  readonly mirrors?: string;
}

/**
 * Something to draw: a story, a page or a component state, with its address in each variant.
 */
export interface CheckTarget {
  readonly id: string;
  url(variant: CheckVariant): string;
}

/**
 * What a run is asked to do.
 */
export interface RunOptions {
  readonly browser: CheckBrowser;
  readonly targets: readonly CheckTarget[];
  readonly variants: readonly CheckVariant[];
  readonly configuration: CheckConfiguration;
  /**
   * A folder to write a picture of each target in each variant to, or null for none.
   */
  readonly pictures: string | null;
  readonly focusStops: number;
  readonly pointerControls: number;
  readonly progress?: (line: string) => void;
  /**
   * Runs after a page is drawn and its motion frozen, before it is read: the mutation harness
   * injects a defect here.
   */
  readonly prepare?: (page: CheckPage, target: CheckTarget, variant: CheckVariant) => Promise<void>;
  /**
   * How long each page call may take; `DEFAULT_PAGE_LIMITS` when not given.
   */
  readonly limits?: PageLimits;
  /**
   * How long the whole run may take, in milliseconds. Targets not reached by then are reported as
   * failures that say so; with no deadline the run checks every target.
   */
  readonly deadline?: number;
}

/**
 * A target that could not be drawn or read.
 */
export interface TargetFailure {
  readonly target: string;
  readonly variant: string;
  readonly reason: string;
  /**
   * The rule that threw, when the failure is a rule's and not the page's.
   */
  readonly rule?: string;
}

/**
 * The result of a run.
 */
export interface CheckReport {
  readonly findings: readonly Finding[];
  readonly failures: readonly TargetFailure[];
  readonly pictures: readonly string[];
  readonly targets: number;
  readonly variants: readonly string[];
}

/**
 * A probe's finding on one of the design system's own parts, as a warning that says so: the
 * surface's author cannot change how the kit draws its own states, and the kit fixes it once.
 */
export function inKitPart(finding: Finding, snapshot: PageSnapshot): Finding {
  const element = snapshot.elements.find((candidate) => candidate.path === finding.path);
  if (element === undefined || !element.trusted || finding.severity !== "error") return finding;
  return { ...finding, severity: "warning", message: `${KIT_PART_PREFIX}${finding.message}` };
}

/**
 * Draws one target in one variant and answers its snapshot and the findings of the page alone.
 */
async function checkOne(
  page: CheckPage,
  target: CheckTarget,
  variant: CheckVariant,
  options: RunOptions,
): Promise<
  { snapshot: PageSnapshot; findings: Finding[]; failures: TargetFailure[]; picture: string | null }
> {
  const url = target.url(variant);
  const reopen = async () => {
    await page.open(url);
    await freezeMotion(page);
    await options.prepare?.(page, target, variant);
  };
  await reopen();
  const collected = await page.evaluate(collectorScript({
    styleProperties: STYLE_PROPERTIES,
    tokenGroups: options.configuration.tokenGroups,
    tooltipAttributes: options.configuration.tooltipAttributes,
    maxElements: 20_000,
    ignoreWithin: options.configuration.ignoreWithin,
    trustedSelectors: options.configuration.trustedSelectors,
    minimumTarget: options.configuration.minimumTarget,
  }));
  // The page answered plain data: read it through the schema before any rule trusts it.
  const snapshot = read(SNAPSHOT_SCHEMA, collected, "snapshot");
  const place: FindingPlace = { target: target.id, variant: variant.name };
  const { findings, ruleFailures } = checkSnapshot(snapshot, options.configuration, place);
  const failures = ruleFailures.map((failure) => ({
    target: target.id,
    variant: variant.name,
    reason: `rule ${failure.rule} failed: ${failure.reason}`,
    rule: failure.rule,
  }));
  let picture: string | null = null;
  if (options.pictures !== null) {
    picture = `${options.pictures}/${pictureName(target.id, variant.name)}`;
    await page.screenshot(picture);
  }
  // Probes move focus and the pointer, so the page is opened again between the two walks; a
  if (variant.probes) {
    // probe finding on a part of the kit itself is told apart (inKitPart).
    const probed = [
      ...await walkFocus(page, snapshot, place, options.focusStops),
    ];
    await reopen();
    probed.push(
      ...await walkPointer(page, snapshot, place, { most: options.pointerControls, reopen }),
    );
    findings.push(...probed.map((finding) => inKitPart(finding, snapshot)));
  }
  return { snapshot, findings, failures, picture };
}

/**
 * A file name for a target's picture in a variant, made of safe characters only.
 */
export function pictureName(target: string, variant: string): string {
  const safe = (value: string) => value.replace(/[^a-zA-Z0-9-]+/g, "-").slice(0, 120);
  return `${safe(target)}.${safe(variant)}.png`;
}

/**
 * Checks one target in every variant, with the mirror comparisons between them.
 */
async function checkTarget(
  pages: Map<string, CheckPage>,
  target: CheckTarget,
  options: RunOptions,
): Promise<{ findings: Finding[]; failures: TargetFailure[]; pictures: string[] }> {
  const snapshots = new Map<string, PageSnapshot>();
  const findings: Finding[] = [], failures: TargetFailure[] = [], pictures: string[] = [];
  for (const variant of options.variants) {
    try {
      const page = await pageFor(pages, variant, options);
      const result = await checkOne(page, target, variant, options);
      snapshots.set(variant.name, result.snapshot);
      findings.push(...result.findings);
      failures.push(...result.failures);
      if (result.picture !== null) pictures.push(result.picture);
    } catch (error) {
      // A target that cannot be drawn is a result of the run, never the end of it.
      failures.push({ target: target.id, variant: variant.name, reason: drawFailureReason(error) });
      // A page that stopped answering is replaced, so the next variant starts clean.
      if (error instanceof TimeoutError) await dropPage(pages, variant);
    }
  }
  for (const variant of options.variants) {
    const mirrored = snapshots.get(variant.name);
    const original = variant.mirrors === undefined ? undefined : snapshots.get(variant.mirrors);
    if (mirrored === undefined || original === undefined) continue;
    const place = { target: target.id, variant: variant.name };
    findings.push(...checkMirroring(original, mirrored, place));
  }
  return { findings, failures, pictures };
}

/**
 * Why a target could not be drawn or read, for its failure line: a deadline that passed, the
 * browser's own failure, a page that answered something the snapshot schema refuses, or a missing
 * page. Anything else is a bug in the check and is thrown on.
 */
export function drawFailureReason(error: unknown): string {
  if (
    error instanceof TimeoutError || error instanceof IOError || error instanceof FormatError ||
    error instanceof ValidationError || error instanceof NotFoundError
  ) {
    return error.message.slice(0, 500);
  }
  throw error;
}

/**
 * The key a variant's page is kept under: its window size.
 */
function pageKey(variant: CheckVariant): string {
  return `${variant.viewport.w}x${variant.viewport.h}`;
}

/**
 * The page for a variant's window size, opened once and reused, with a deadline on every call.
 */
async function pageFor(
  pages: Map<string, CheckPage>,
  variant: CheckVariant,
  options: RunOptions,
): Promise<CheckPage> {
  const existing = pages.get(pageKey(variant));
  if (existing !== undefined) return existing;
  const limits = options.limits ?? DEFAULT_PAGE_LIMITS;
  const opened = await withDeadline(
    options.browser.newPage(variant.viewport),
    limits.open,
    "a new page",
  );
  const page = guardPage(opened, limits);
  pages.set(pageKey(variant), page);
  return page;
}

/**
 * Forgets a variant's page after it stopped answering, closing it when it still can.
 */
async function dropPage(pages: Map<string, CheckPage>, variant: CheckVariant): Promise<void> {
  const page = pages.get(pageKey(variant));
  pages.delete(pageKey(variant));
  if (page === undefined) return;
  await page.close().catch((error) =>
    // A page that cannot even close is left to the browser, which closes it with the run.
    fallbackWhenExpected(error, undefined, TimeoutError, IOError)
  );
}

/**
 * Runs the check over every target and answers the report. The pages it opens are closed before
 * it answers, whatever happened.
 */
export async function runCheck(options: RunOptions): Promise<CheckReport> {
  const pages = new Map<string, CheckPage>();
  const findings: Finding[] = [], failures: TargetFailure[] = [], pictures: string[] = [];
  const deadline = options.deadline === undefined ? null : Date.now() + options.deadline;
  try {
    for (const [index, target] of options.targets.entries()) {
      if (pastDeadline(deadline)) {
        // Fail closed: every target the run did not reach is reported, never silently left out.
        failures.push(...notReached(options.targets.slice(index), options.deadline ?? 0));
        break;
      }
      options.progress?.(`${index + 1}/${options.targets.length} ${target.id}`);
      const result = await checkTarget(pages, target, options);
      findings.push(...result.findings);
      failures.push(...result.failures);
      pictures.push(...result.pictures);
    }
  } finally {
    for (const page of pages.values()) {
      await page.close().catch((error) =>
        fallbackWhenExpected(error, undefined, TimeoutError, IOError)
      );
    }
  }
  return {
    findings: applySeverities(uniqueFindings(findings), options.configuration),
    failures,
    pictures,
    targets: options.targets.length,
    variants: options.variants.map((variant) => variant.name),
  };
}

/**
 * The failures of the targets a run did not reach before its deadline.
 */
export function notReached(targets: readonly CheckTarget[], deadline: number): TargetFailure[] {
  return targets.map((target) => ({
    target: target.id,
    variant: "all",
    reason: `not checked: the run passed its deadline of ${Math.round(deadline / 1000)} s`,
  }));
}
