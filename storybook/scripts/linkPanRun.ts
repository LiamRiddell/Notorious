/**
 * @module
 * Pans and zooms the board of 1,000 link cards alone against the Storybook build (0.31.0 S4) and
 * prints its report: the lowest frame rate over both gestures against
 * `canvas.pan-zoom.link-cards.fps`, with the camera each gesture began and ended at. `--compare`
 * reads, in the same browser one after the other, the plain board of 1,000 blocks, the board of
 * 1,000 board links and the board of 1,000 link cards, each against its own budget, so a reading
 * of the link cards is never judged against another session's load. `--enforce` stops with code 1
 * when a budget is missed, `--headed` shows the window, `--cpu-slowdown=4` slows the
 * processor and `--profile` prints where each board's zoom frames went (the CPU profile's
 * functions by self time). The whole probe (`deno task storybook:perf`) runs every board; this runs the few.
 */
import { printLine } from "../../tools/printing.ts";
import { selfTimes } from "./cpuProfileSummary.ts";
import { NotFoundError } from "../../packages/validation/errors.ts";
import { LINK_CARDS_BOARD } from "./linkCardsProbe.ts";
import { BESIDE_BOARDS, cpuSlowdownOf, probeSession } from "./performanceProbe/probeSetup.ts";
import { measureStyledStory, styledReport } from "./performanceProbe/storyReports.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { storyIds } from "./storyPages.ts";

/**
 * The boards `--compare` reads, by their entry in the probe's list: the plain 1,000 blocks, the
 * 1,000 board links and the 1,000 link cards.
 */
const COMPARED = ["thousandBlocks", "links", LINK_CARDS_BOARD.entry] as const;

/**
 * With `--profile`, the zoom gesture runs under the browser's CPU profiler and the functions that
 * spent the most time themselves are printed under the board's name, so a slow zoom says where
 * its frames went; without it the gesture runs as it is.
 */
function profiling(
  session: {
    send(
      method: string,
      parameters?: Record<string, unknown>,
    ): Promise<unknown>;
  },
): (gesture: () => Promise<void>) => Promise<void> {
  if (!Deno.args.includes("--profile")) return (gesture) => gesture();
  return async (gesture) => {
    await session.send("Profiler.enable");
    await session.send("Profiler.setSamplingInterval", { interval: 250 });
    await session.send("Profiler.start");
    await gesture();
    const stopped = await session.send("Profiler.stop");
    const profile = typeof stopped === "object" && stopped !== null
      ? Reflect.get(stopped, "profile")
      : undefined;
    printLine("zoom profile, self time in milliseconds over the gesture:");
    for (const row of selfTimes(profile)) {
      printLine(
        `  ${row.milliseconds.toFixed(1).padStart(8)}  ${row.name} ${row.where}`,
      );
    }
  };
}

/**
 * Whether a board's report passes its budget.
 */
function passed(report: Record<string, unknown>): boolean {
  const budget = report["budget"];
  return typeof budget === "object" && budget !== null &&
    Reflect.get(budget, "passes") === true;
}

if (import.meta.main) {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  const budgets: unknown = JSON.parse(
    await Deno.readTextFile(
      new URL("../../benchmarks/budgets.json", import.meta.url),
    ),
  );
  const boards = BESIDE_BOARDS.filter((board) =>
    Deno.args.includes("--compare")
      ? COMPARED.some((entry) => entry === board.entry)
      : board.entry === LINK_CARDS_BOARD.entry
  );
  const server = serveFolder(build);
  const browser = await launchBrowser(!Deno.args.includes("--headed"));
  const reports: Record<string, unknown> = {};
  try {
    const { page, session } = await probeSession(
      browser,
      cpuSlowdownOf(Deno.args),
    );
    for (const board of boards) {
      const run = await measureStyledStory(
        page,
        server.url,
        ids,
        board.story,
        profiling(session),
      );
      if (run === null) {
        throw new NotFoundError({
          message: `the build has no story ${board.story}`,
        });
      }
      reports[board.entry] = styledReport(
        budgets,
        run,
        board.story,
        board.budget,
        board.minimumBlocks,
      );
    }
  } finally {
    await browser.close();
    await server.close();
  }
  printLine(JSON.stringify(reports, null, 2));
  const missed = Object.values(reports).some((report) =>
    typeof report !== "object" || report === null ||
    !passed(Object.fromEntries(Object.entries(report)))
  );
  if (Deno.args.includes("--enforce") && missed) Deno.exit(1);
  Deno.exit(0);
}
