/**
 * @module
 * Pans and zooms the board of 10,000 blocks with 200 pointed tables (#1670, #1723) alone, against
 * `canvas.pan-zoom.fps` in benchmarks/budgets.json, with the same gestures as the whole probe
 * (performanceProbe.ts), which measures it among the boards beside the largest one. Their content is
 * not loaded, so each draws its skeleton's bars in its stored box (ADR-0434 §17). Run after
 * `deno task storybook:build`, from `storybook/`: `deno run -A scripts/pointedProbe.ts`, with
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
 * The story measured: the largest board with every fiftieth block a table pointing at its dataset.
 */
export const POINTED_STORY = "canvas-board--largest-pointed-board";

/**
 * Measures the pointed tables board in the production build and answers its report entry.
 */
export async function runPointedProbe(
  headless: boolean,
  story: string = POINTED_STORY,
): Promise<Record<string, unknown>> {
  // The production build's stories, served from a folder, measured in a browser.
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  const server = serveFolder(build);
  const browser = await launchBrowser(headless);
  try {
    const page = await probePage(browser, 1);
    const run = await measureStyledStory(page, server.url, ids, story);
    if (run === null) {
      throw new NotFoundError({ message: `the build has no ${story}` });
    }
    const budgets: unknown = JSON.parse(
      await Deno.readTextFile(
        new URL("../../benchmarks/budgets.json", import.meta.url),
      ),
    );
    const reading = styledReport(
      budgets,
      run,
      story,
      PROBE_BUDGET,
      PROBE_BLOCKS,
    );
    return { browser: `Edge ${browser.version()}`, headless, pointed: reading };
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * Whether the reading met its budget.
 */
function passes(result: Record<string, unknown>): boolean {
  const reading = result["pointed"];
  if (
    typeof reading !== "object" || reading === null || !("budget" in reading)
  ) return false;
  const budget = reading.budget;
  return typeof budget === "object" && budget !== null && "passes" in budget &&
    budget.passes === true;
}

if (import.meta.main) {
  const path = reportPathOf(Deno.args);
  // `--story=<id>` measures another board the same way, to read it beside this one.
  const story = Deno.args.find((arg) => arg.startsWith("--story="))?.slice(8);
  const result = await runPointedProbe(
    !Deno.args.includes("--headed"),
    story ?? POINTED_STORY,
  );
  printLine(JSON.stringify(result, null, 2));
  if (path !== null) {
    await Deno.writeTextFile(path, `${JSON.stringify(result, null, 2)}\n`);
  }
  if (Deno.args.includes("--enforce") && !passes(result)) {
    throw new InvalidOperationError({
      message: "the pointed tables board missed its budget",
    });
  }
}
