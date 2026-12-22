/**
 * @module
 * Reads the selection of the boards of one kind each against the Storybook build and prints each
 * report (#1819): `--board=<entry>` names a board of SELECTION_BOARDS, or several joined by commas
 * (`--board=text,note,frame`), so a run can be as long as the machine can spare. Each board is
 * opened, fitted, everything on it selected (Ctrl+A) and the zoom swept from 1% to 400% and back
 * with the pointer moving, for SCENARIO_MS; the 95th percentile frame is read against the board's
 * `canvas.selection.<kind>.p95-frame`, with the display's measured refresh rate beside it.
 * `--enforce` stops with code 1 when a budget is missed; without it a miss exits 0, so a run that
 * is evidence passes `--enforce`. `--headed` shows the window and `--cpu-slowdown=4` slows the
 * processor. `--allocations` adds each board's report-only `canvas.allocations.per-frame` row, read
 * from a second run of the scenario under the heap profiler (allocationReading.ts); it is never
 * enforced. A reading that does not count (nothing selected, a camera
 * that did not move, a rate that drifted) fails its row and says why in its report.
 */
import { printLine } from "../../tools/printing.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import {
  CAMERA_STEADY,
  cpuSlowdownOf,
  FIT_BOARD,
  probeSession,
} from "./performanceProbe/probeSetup.ts";
import {
  COUNT_DRAW_CALLS,
  SCENARIO_MS,
  type ScenarioReading,
  scenarioReading,
  scenarioScript,
} from "./scenarioProbe.ts";
import {
  boardsNamed,
  SELECTION_BOARDS,
  type SelectionBoard,
  selectionReport,
} from "./kindSelection.ts";
import { allocationRow, isolatedAllocations, sampleAllocations } from "./allocationReading.ts";
import { DISPLAY_HZ, launchSwitches, RENDERER } from "./probeFacts.ts";
import { pinsExpectedOn, waitForPins } from "./pinsDrawn.ts";
import type { ProtocolSession } from "./memoryProbe.ts";
import { type RateReading, withSetup } from "./refreshRate.ts";
import { serveFolder } from "./staticServer.ts";
import { isPlaywrightTimeout, launchBrowser, type PlaywrightPage } from "./storybookPackages.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";

/**
 * Opens a board's story, fits it and lets the camera settle, then runs the selection scenario and
 * answers its reading with the setup it was read under; null when the build has no such story.
 */
export async function measureSelectionStory(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
  story: string,
  around: (scenario: () => Promise<unknown>) => Promise<unknown> = (scenario) => scenario(),
): Promise<{ readonly reading: ScenarioReading; readonly rate: RateReading } | null> {
  if (!ids.includes(story)) return null;
  const phase = await openStory(page, storyUrl(url, story, "light"));
  if (!storyPassed(phase)) {
    throw new InvalidOperationError({ message: `the story ${story} ended ${phase}` });
  }
  const blocks = await page.evaluate<number>(FIT_BOARD);
  await page.waitForFunction(CAMERA_STEADY, undefined, { timeout: 10_000, polling: "raf" });
  // A board of comments mounts its pins a few at a time: the sweep waits for the last one.
  await waitForPins(page, await pinsExpectedOn(page, story, blocks));
  await page.evaluate<boolean>(COUNT_DRAW_CALLS);
  const { result, rate } = await withSetup(
    page,
    () => around(() => page.evaluate<unknown>(scenarioScript("E", SCENARIO_MS))),
  );
  return { reading: scenarioReading("E", result), rate };
}

/**
 * The report-only allocation row of a board (#1819): its scenario run again under the heap
 * profiler, apart from the frame reading, which sampling would slow. Null when nothing was read.
 */
async function readAllocations(
  page: PlaywrightPage,
  session: ProtocolSession,
  url: string,
  ids: readonly string[],
  board: SelectionBoard,
  budgets: unknown,
): Promise<Record<string, unknown> | null> {
  let bytes: number | null = null;
  const run = await measureSelectionStory(page, url, ids, board.story, async (scenario) => {
    const sampled = await sampleAllocations(session, scenario);
    bytes = sampled.bytes;
    return sampled.result;
  });
  if (run === null) return null;
  // The same checks as the frame reading, made on the profiled run, so a row that would not count
  // says so.
  const counts = selectionReport(budgets, board, run.reading, run.rate)["counts"] === true;
  return allocationRow(bytes, run.reading.frames?.frames ?? 0, counts);
}

/**
 * The boards the `--board=` flag names, or a refusal that lists the boards there are.
 */
function chosenBoards(args: readonly string[]): readonly SelectionBoard[] {
  const flag = args.find((argument) => argument.startsWith("--board="));
  const chosen = flag === undefined ? null : boardsNamed(flag.slice("--board=".length));
  if (chosen === null) {
    throw new InvalidOperationError({
      message: `name boards with --board=<entry>[,<entry>], from ${
        SELECTION_BOARDS.map((board) => board.entry).join(", ")
      }`,
    });
  }
  return chosen;
}

if (import.meta.main) {
  const boards = chosenBoards(Deno.args);
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(JSON.parse(await Deno.readTextFile(new URL("index.json", build))));
  const budgets: unknown = JSON.parse(
    await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
  );
  const server = serveFolder(build);
  const browser = await launchBrowser(!Deno.args.includes("--headed"), launchSwitches(Deno.args));
  const reports: Record<string, unknown> = {};
  try {
    const { page, session } = await probeSession(browser, cpuSlowdownOf(Deno.args));
    for (const board of boards) {
      const run = await measureSelectionStory(page, server.url, ids, board.story);
      if (run === null) {
        throw new NotFoundError({ message: `the build has no story ${board.story}` });
      }
      const renderer = await page.evaluate<string>(RENDERER);
      const displayHz = await page.evaluate<number>(DISPLAY_HZ);
      printLine(
        `probe: ${board.entry} drawn by ${renderer}; frames paced at about ${displayHz} Hz`,
      );
      const report = selectionReport(budgets, board, run.reading, run.rate);
      if (Deno.args.includes("--allocations")) {
        report["allocations"] = await isolatedAllocations(
          () => readAllocations(page, session, server.url, ids, board, budgets),
          isPlaywrightTimeout,
        );
      }
      reports[board.entry] = report;
    }
  } finally {
    await browser.close();
    await server.close();
  }
  printLine(JSON.stringify(reports, null, 2));
  if (!Deno.args.includes("--enforce")) printLine("probe: no --enforce, so a miss exits 0");
  const passes = Object.values(reports).every((report) => {
    const budget = typeof report === "object" && report !== null
      ? Reflect.get(report, "budget")
      : undefined;
    return typeof budget === "object" && budget !== null && Reflect.get(budget, "passes") === true;
  });
  if (Deno.args.includes("--enforce") && !passes) Deno.exit(1);
  Deno.exit(0);
}
