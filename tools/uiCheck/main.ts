/**
 * @module
 * `deno task ui:check`: draws a surface's states or Storybook's stories in the variants the
 * pitfalls ask for and runs the rendered checks over each, then prints the report and, when asked,
 * writes it as JSON and sets it beside an earlier one.
 *
 * - `--workbench <folder>` checks one surface in seconds: the folder's `surface.tsx` exports `STATES`,
 *   and the workbench draws each state alone (`workbench/workbenchRun.ts`). This is the inner loop while
 *   building.
 * - Without it, the command reads the static Storybook build in `dist/storybook/static`
 *   (`deno task storybook:build` makes it, and the command refuses a build that is not of this
 *   tree, ADR-0633) and checks the stories whose ids start with the `--stories` prefixes.
 *
 * Usage: `deno task ui:check [--workbench <folder>] [--stories <prefix,...>]
 * [--variants light,long-text,mirrored,dark,narrow] [--pictures <folder>] [--json <file>]
 * [--baseline <file>] [--most <count>] [--deadline <seconds>] [--output-root <folder>]
 * [--no-probes] [--pictures-only]`
 *
 * Every value is read through a schema. `--json` and `--pictures` must lie inside the output root
 * (the folder the task started in, unless `--output-root` names another). The whole run has a
 * deadline (`--deadline`, 900 seconds unless named); targets it does not reach are reported as
 * failures, never left out.
 */
import { isAbsolute, relative, resolve } from "node:path";
import {
  ArgumentError,
  list,
  NotFoundError,
  number,
  oneOf,
  read,
  text,
} from "./core/validation.ts";
import { type CheckReport, runCheck } from "./core/engine.ts";
import { compareReports, formatReport } from "./core/report.ts";
import { FINDINGS_SCHEMA } from "./core/reportFile.ts";
import { openNotoriousBrowser } from "./adapters/notorious/browser.ts";
import { NOTORIOUS_CONFIGURATION } from "./adapters/notorious/configuration.ts";
import { STORY_READINESS, STORY_VARIANTS, storyTarget } from "./adapters/notorious/storybook.ts";
import { runWorkbench } from "./workbench/workbenchRun.ts";
import { keepHistory } from "./workbench/workbenchHistory.ts";
import { printError, printLine } from "../printing.ts";
import { storyIds } from "../../storybook/scripts/storyPages.ts";
import { serveFolder } from "../../storybook/scripts/staticServer.ts";
import { freshBuildRefusal } from "../../storybook/scripts/buildStamp.ts";

/**
 * The command line's options.
 */
export interface CommandOptions {
  readonly workbench: string | null;
  readonly stories: readonly string[];
  readonly variants: readonly string[];
  readonly pictures: string | null;
  readonly json: string | null;
  readonly baseline: string | null;
  readonly most: number;
  readonly probes: boolean;
  /**
   * Print the pictures only, not the findings (a self-review by eye, with no rule's help).
   */
  readonly picturesOnly: boolean;
  /**
   * How long the whole run may take, in milliseconds.
   */
  readonly deadline: number;
}

const VALUE_SWITCHES = [
  "--workbench",
  "--stories",
  "--variants",
  "--pictures",
  "--json",
  "--baseline",
  "--most",
  "--deadline",
  "--output-root",
];

/**
 * The variants a run may name, in the order a report lists them.
 */
export const VARIANT_NAMES = ["light", "long-text", "mirrored", "dark", "narrow"] as const;

/**
 * The variants a run draws when none is named. The mirrored one is left out: right-to-left is not
 * supported until the Right-to-left languages milestone (not scheduled) (ADR-0577), so no run checks it unless `--variants` names it.
 */
export const DEFAULT_VARIANT_NAMES = ["light", "long-text", "dark", "narrow"] as const;

/**
 * The schemas the command line's values are read through: story id prefixes (Storybook's ids are
 * lowercase letters, digits and hyphens), variant names, a count, a deadline in seconds and a path.
 */
const STORY_PREFIXES = list(text({ max: 200, min: 1, pattern: /^[a-z0-9-]+$/ }), { max: 2_000 });
const VARIANTS = list(oneOf(VARIANT_NAMES), { max: VARIANT_NAMES.length });
const MOST = number({ min: 1, max: 100_000, whole: true });
const DEADLINE_SECONDS = number({ min: 10, max: 86_400, whole: true });
const PATH = text({ max: 1_000, min: 1 });

/**
 * A path from the command line, read against the folder the task was started from: `deno task`
 * runs the command in `storybook/` and names the starting folder in `INIT_CWD`.
 */
export function pathFromCommandLine(path: string, startedIn: string | undefined): string {
  if (startedIn === undefined || isAbsolute(path)) return path;
  return resolve(startedIn, path);
}

/**
 * An output path, which must lie inside `root` once resolved: `..` that climbs out of it, or an
 * absolute path elsewhere, is refused, so a run writes only where it was asked to.
 */
export function outputPathWithin(path: string, root: string): string {
  const full = resolve(root, path);
  const inside = relative(resolve(root), full);
  if (inside.startsWith("..") || isAbsolute(inside)) {
    throw new ArgumentError({ message: "an output path must lie inside the output root" });
  }
  return full;
}

/**
 * The switches of the command line: the values by name, and the two flags. An unknown switch or a
 * missing value is refused by name.
 */
function collectSwitches(args: readonly string[]) {
  const values = new Map<string, string>();
  let probes = true, picturesOnly = false;
  for (let i = 0; i < args.length; i++) {
    const name = args[i] ?? "";
    if (name === "--no-probes" || name === "--pictures-only") {
      probes = probes && name !== "--no-probes";
      picturesOnly = picturesOnly || name === "--pictures-only";
      continue;
    }
    const value = args[i + 1];
    if (!VALUE_SWITCHES.includes(name) || value === undefined) {
      throw new ArgumentError({ message: `unknown switch or missing value: ${name}` });
    }
    values.set(name, value);
    i++;
  }
  return { values, probes, picturesOnly };
}

/**
 * Reads the command line, every value through its schema.
 */
export function parseCommandLine(
  args: readonly string[],
  startedIn: string | undefined,
): CommandOptions {
  const { values, probes, picturesOnly } = collectSwitches(args);
  const parts = (name: string) => (values.get(name) ?? "").split(",").filter((part) => part !== "");
  const pathOf = (name: string) => {
    const value = values.get(name);
    return value === undefined ? null : pathFromCommandLine(read(PATH, value, name), startedIn);
  };
  // Outputs stay inside the output root: the folder the task started in unless one is named.
  const root = pathOf("--output-root") ?? startedIn ?? Deno.cwd();
  const outputOf = (name: string) => {
    const path = pathOf(name);
    return path === null ? null : outputPathWithin(path, root);
  };
  const variants = read(VARIANTS, parts("--variants"), "--variants");
  return {
    workbench: pathOf("--workbench"),
    stories: read(STORY_PREFIXES, parts("--stories"), "--stories"),
    variants: variants.length > 0 ? variants : [...DEFAULT_VARIANT_NAMES],
    pictures: outputOf("--pictures"),
    json: outputOf("--json"),
    baseline: pathOf("--baseline"),
    most: read(MOST, Number(values.get("--most") ?? "100000"), "--most"),
    probes,
    picturesOnly,
    deadline: read(DEADLINE_SECONDS, Number(values.get("--deadline") ?? "900"), "--deadline") *
      1000,
  };
}

/**
 * The story ids of the build that start with any of the prefixes (all, when none is given).
 */
async function chosenStories(build: URL, prefixes: readonly string[], most: number) {
  const index: unknown = JSON.parse(await Deno.readTextFile(new URL("index.json", build)));
  const ids = storyIds(index).filter((id) =>
    prefixes.length === 0 || prefixes.some((prefix) => id.startsWith(prefix))
  );
  if (ids.length === 0) throw new NotFoundError({ message: "no story matches the prefixes given" });
  return ids.slice(0, most);
}

/**
 * Checks the chosen stories of the static Storybook build.
 */
async function checkStories(options: CommandOptions): Promise<CheckReport> {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = await chosenStories(build, options.stories, options.most);
  // The variants asked for, with the walks only where both the variant and the run allow them.
  const variants = STORY_VARIANTS
    .filter((variant) => options.variants.includes(variant.name))
    .map((variant) => ({ ...variant, probes: variant.probes && options.probes }));
  if (options.pictures !== null) await Deno.mkdir(options.pictures, { recursive: true });
  // The build is served locally and closed with the browser, whatever the run's end.
  const server = serveFolder(build);
  const browser = await openNotoriousBrowser(STORY_READINESS);
  try {
    return await runCheck({
      browser,
      targets: ids.map((id) => storyTarget(server.url, id)),
      variants,
      configuration: NOTORIOUS_CONFIGURATION,
      pictures: options.pictures,
      focusStops: 30,
      pointerControls: 12,
      deadline: options.deadline,
      progress: (line) => printError(line),
    });
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * Prints the comparison of this run with the baseline file's.
 */
async function printComparison(baseline: string, report: CheckReport): Promise<void> {
  const before = read(FINDINGS_SCHEMA, JSON.parse(await Deno.readTextFile(baseline)), "baseline");
  const comparison = compareReports(before.findings, report.findings);
  printLine(
    `against the baseline: ${comparison.fixed} fixed, ${comparison.added} added, ` +
      `${comparison.remaining} remaining${
        comparison.better ? "" : " (not better: undo the change)"
      }`,
  );
}

/**
 * Runs the command and answers its exit code: 1 when any error was found or a target failed.
 */
export async function main(args: readonly string[]): Promise<number> {
  const options = parseCommandLine(args, Deno.env.get("INIT_CWD"));
  if (options.workbench === null) {
    // A build of other code would report errors of a screen that no longer exists and miss the ones
    // of the screen that does (a stale build read as the tree's), so it is refused by name, in
    // plain words and before a browser opens.
    const refusal = await freshBuildRefusal(
      new URL("../../", import.meta.url),
      new URL("../../dist/storybook/static/", import.meta.url),
    );
    if (refusal !== undefined) {
      printError(refusal);
      return 1;
    }
  }
  const report = options.workbench === null
    ? await checkStories(options)
    : await runWorkbench(options.workbench, options.variants, options.probes, options.deadline);
  if (options.workbench !== null) {
    printLine(`workbench run ${await keepHistory(options.workbench, report)}`);
  }
  if (options.picturesOnly) {
    // Pictures alone: the findings are kept in the history but not shown.
    for (const picture of report.pictures) printLine(`picture: ${picture}`);
    for (const failure of report.failures) printLine(`FAILED ${failure.target}: ${failure.reason}`);
    return report.failures.length > 0 ? 1 : 0;
  }
  printLine(formatReport(report));
  if (options.json !== null) {
    await Deno.writeTextFile(options.json, JSON.stringify(report, null, 1));
  }
  if (options.baseline !== null) await printComparison(options.baseline, report);
  const errors = report.findings.filter((finding) => finding.severity === "error").length;
  return errors > 0 || report.failures.length > 0 ? 1 : 0;
}
