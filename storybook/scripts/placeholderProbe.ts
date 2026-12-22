/**
 * @module
 * Pans and zooms the board of 10,000 blocks with 5,000 placeholders (#1570) alone, against
 * `canvas.pan-zoom.fps` in benchmarks/budgets.json, with the same gestures as the whole probe
 * (performanceProbe.ts), which measures it among the boards beside the largest one. Run after
 * `deno task storybook:build`, from `storybook/`: `deno run -A scripts/placeholderProbe.ts`, with
 * `--enforce` to fail when the budget is missed and `--report=<path>` to keep the reading.
 */
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import { printLine } from "../../tools/printing.ts";
import { measureStyledStory, styledReport } from "./performanceProbe/storyReports.ts";
import { PROBE_BLOCKS, PROBE_BUDGET, probePage } from "./performanceProbe/probeSetup.ts";
import { reportPathOf } from "./performanceProbe/performanceProbe.ts";
import { serveFolder } from "./staticServer.ts";
import { storyIds } from "./storyPages.ts";
import { launchBrowser } from "./storybookPackages.ts";

/**
 * The story measured: the largest board with every second block a later version's placeholder.
 */
export const PLACEHOLDERS_STORY = "canvas-board--largest-placeholder-board";

/**
 * Measures the placeholders board in the production build and answers its report entry.
 */
export async function runPlaceholderProbe(headless: boolean): Promise<Record<string, unknown>> {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(JSON.parse(await Deno.readTextFile(new URL("index.json", build))));
  const server = serveFolder(build);
  const browser = await launchBrowser(headless);
  try {
    const page = await probePage(browser, 1);
    const run = await measureStyledStory(page, server.url, ids, PLACEHOLDERS_STORY);
    if (run === null) {
      throw new NotFoundError({ message: `the build has no ${PLACEHOLDERS_STORY}` });
    }
    const budgets: unknown = JSON.parse(
      await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
    );
    const reading = styledReport(budgets, run, PLACEHOLDERS_STORY, PROBE_BUDGET, PROBE_BLOCKS);
    return { browser: `Edge ${browser.version()}`, headless, placeholders: reading };
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * Whether the reading met its budget.
 */
function passes(result: Record<string, unknown>): boolean {
  const reading = result["placeholders"];
  if (typeof reading !== "object" || reading === null || !("budget" in reading)) return false;
  const budget = reading.budget;
  return typeof budget === "object" && budget !== null && "passes" in budget &&
    budget.passes === true;
}

if (import.meta.main) {
  const path = reportPathOf(Deno.args);
  const result = await runPlaceholderProbe(!Deno.args.includes("--headed"));
  printLine(JSON.stringify(result, null, 2));
  if (path !== null) await Deno.writeTextFile(path, `${JSON.stringify(result, null, 2)}\n`);
  if (Deno.args.includes("--enforce") && !passes(result)) {
    throw new InvalidOperationError({ message: "the placeholders board missed its budget" });
  }
}
