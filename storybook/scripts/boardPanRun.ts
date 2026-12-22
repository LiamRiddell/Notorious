/**
 * @module
 * Pans and zooms one of the probe's boards alone against the Storybook build and prints its
 * report: `--board=<entry>` names the board by its entry in the probe's list (`comment`,
 * `links`, `stickyLift` and the rest), and the lowest frame rate over both gestures is read
 * against that board's budget, with the camera each gesture began and ended at. `--profile`
 * prints where the pan's and the zoom's frames went (the CPU profile's functions by self time),
 * `--enforce` stops with code 1 when the budget is missed, `--headed` shows the window and
 * `--cpu-slowdown=4` slows the processor. The whole probe (`deno task storybook:perf`) runs every
 * board; this runs the one that is being worked on (#2926). `--board=groupHover` is the exception: it
 * sweeps the pointer over one group of 5,000 members and reads the time each move takes against
 * `canvas.selection.hover` (groupHoverProbe.ts, #1822).
 */
import { printLine } from "../../tools/printing.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import { selfTimes } from "./cpuProfileSummary.ts";
import {
  BESIDE_BOARDS,
  cpuSlowdownOf,
  PROBE_BLOCKS,
  PROBE_BUDGET,
  probeSession,
} from "./performanceProbe/probeSetup.ts";
import { measureStyledStory, styledReport } from "./performanceProbe/storyReports.ts";
import {
  GROUP_HOVER_ENTRY,
  groupHoverReport,
  hoverLimitIn,
  measureGroupHover,
} from "./groupHoverProbe.ts";
import { DISPLAY_HZ, launchSwitches, RENDERER } from "./probeFacts.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser } from "./storybookPackages.ts";
import { storyIds } from "./storyPages.ts";

/**
 * The story the `--story=` flag names, which is read against the largest board's budget (the
 * generated board of 10,000 blocks with nothing on it, as a control), or null when it names none.
 */
function storyNamed(args: readonly string[]): string | null {
  const flag = args.find((argument) => argument.startsWith("--story="));
  return flag === undefined ? null : flag.slice("--story=".length);
}

/**
 * The entry the `--board=` flag names, or null when it names none.
 */
function boardNamed(args: readonly string[]): string | null {
  const flag = args.find((argument) => argument.startsWith("--board="));
  return flag === undefined ? null : flag.slice("--board=".length);
}

/**
 * With `--profile`, a gesture runs under the browser's CPU profiler and the functions that spent
 * the most time themselves are printed under `title`; without it the gesture runs as it is.
 */
function profiling(
  session: {
    send(
      method: string,
      parameters?: Record<string, unknown>,
    ): Promise<unknown>;
  },
  title: string,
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
    printLine(`${title} profile, self time in milliseconds over the gesture:`);
    for (const row of selfTimes(profile)) {
      printLine(
        `  ${row.milliseconds.toFixed(1).padStart(8)}  ${row.name} ${row.where}`,
      );
    }
  };
}

if (import.meta.main) {
  const name = boardNamed(Deno.args);
  const story = storyNamed(Deno.args);
  const board = story === null
    ? BESIDE_BOARDS.find((candidate) => candidate.entry === name)
    : { entry: "story", story, budget: PROBE_BUDGET, minimumBlocks: PROBE_BLOCKS };
  if (board === undefined && name !== GROUP_HOVER_ENTRY) {
    throw new InvalidOperationError({
      message: `name a board with --board=<entry> (or a story with --story=<id>), one of ${
        [...BESIDE_BOARDS.map((candidate) => candidate.entry), GROUP_HOVER_ENTRY].join(", ")
      }`,
    });
  }
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  const budgets: unknown = JSON.parse(
    await Deno.readTextFile(
      new URL("../../benchmarks/budgets.json", import.meta.url),
    ),
  );
  const server = serveFolder(build);
  const browser = await launchBrowser(
    !Deno.args.includes("--headed"),
    launchSwitches(Deno.args),
  );
  let report: Record<string, unknown> = {};
  try {
    const { page, session } = await probeSession(
      browser,
      cpuSlowdownOf(Deno.args),
    );
    if (board === undefined) {
      const sweep = await measureGroupHover(page, server.url, ids);
      report = groupHoverReport(hoverLimitIn(budgets), sweep);
      printLine(`probe: pointer swept over ${sweep.members} members`);
    } else {
      const run = await measureStyledStory(
        page,
        server.url,
        ids,
        board.story,
        profiling(session, "zoom"),
        profiling(session, "pan"),
      );
      if (run === null) {
        throw new NotFoundError({
          message: `the build has no story ${board.story}`,
        });
      }
      const renderer = await page.evaluate<string>(RENDERER);
      const displayHz = await page.evaluate<number>(DISPLAY_HZ);
      printLine(
        `probe: drawn by ${renderer}; frames paced at about ${displayHz} Hz`,
      );
      report = styledReport(
        budgets,
        run,
        board.story,
        board.budget,
        board.minimumBlocks,
        board.pins === true ? board.minimumBlocks : undefined,
      );
    }
  } finally {
    await browser.close();
    await server.close();
  }
  printLine(JSON.stringify(report, null, 2));
  const budget = report["budget"];
  const passes = typeof budget === "object" && budget !== null &&
    Reflect.get(budget, "passes") === true;
  if (Deno.args.includes("--enforce") && !passes) Deno.exit(1);
  Deno.exit(0);
}
