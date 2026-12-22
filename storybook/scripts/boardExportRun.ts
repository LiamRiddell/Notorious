/**
 * @module
 * Runs the 4x PNG export of the 10,000 block board alone against the Storybook build (`deno task
 * storybook:board-export`, #3447) and prints its report; `--enforce` stops with code 1 when the
 * longest page frame exceeds `export.board.frame`. `--headed` shows the window and
 * `--cpu-slowdown=4` slows the processor; `--profile` adds the functions with the most self time.
 */
import { printLine } from "../../tools/printing.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import { linkExportReading } from "./linkCardsProbe.ts";
import { BOARD_EXPORT_STORY, boardExportReport, profileLinesOf } from "./boardExportProbe.ts";
import { cpuSlowdownOf, probeSession } from "./performanceProbe/probeSetup.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";

/**
 * Opens the board export story and reads what its play published. With `profile`, the browser's
 * CPU profiler runs over the whole story and the report names the functions that spent the most
 * time themselves under `profile`, to trace a long frame to what ran in it (#3484).
 */
export async function runBoardExport(
  headless: boolean,
  cpuSlowdown = 1,
  profile = false,
): Promise<{
  readonly report: Record<string, unknown>;
  readonly passes: boolean;
}> {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  if (!ids.includes(BOARD_EXPORT_STORY)) {
    throw new NotFoundError({
      message: `the build has no story ${BOARD_EXPORT_STORY}`,
    });
  }
  const server = serveFolder(build);
  const browser = await launchBrowser(headless);
  try {
    const { page, session } = await probeSession(browser, cpuSlowdown);
    if (profile) {
      await session.send("Profiler.enable");
      await session.send("Profiler.setSamplingInterval", { interval: 250 });
      await session.send("Profiler.start");
    }
    const phase = await openStory(
      page,
      storyUrl(server.url, BOARD_EXPORT_STORY, "light"),
    );
    if (!storyPassed(phase)) {
      throw new InvalidOperationError({
        message: `the board export story ended ${phase}`,
      });
    }
    const stopped = profile ? await session.send("Profiler.stop") : undefined;
    const published = await page.evaluate<unknown>(
      "globalThis.notoriousLinkExportProbe ?? null",
    );
    const reading = linkExportReading(published);
    if (reading === null) {
      throw new NotFoundError({
        message: "the board export story published nothing",
      });
    }
    const budgets: unknown = JSON.parse(
      await Deno.readTextFile(
        new URL("../../benchmarks/budgets.json", import.meta.url),
      ),
    );
    const report = boardExportReport(budgets, reading, published);
    if (typeof stopped === "object" && stopped !== null) {
      report["profile"] = profileLinesOf(Reflect.get(stopped, "profile"));
    }
    const checked = report["budgets"];
    const passes = Array.isArray(checked) &&
      checked.every((each) => each?.passes === true);
    return { report, passes };
  } finally {
    await browser.close();
    await server.close();
  }
}

if (import.meta.main) {
  const { report, passes } = await runBoardExport(
    !Deno.args.includes("--headed"),
    cpuSlowdownOf(Deno.args),
    Deno.args.includes("--profile"),
  );
  printLine(JSON.stringify(report, null, 2));
  if (Deno.args.includes("--enforce") && !passes) Deno.exit(1);
  Deno.exit(0);
}
