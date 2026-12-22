/**
 * @module
 * The glide of 2,000 aligned blocks, read for #1737 (design specification 4.21): a board of 2,000
 * blocks is lined up on its left edge as one change by another writer, which glides every block that
 * moved over `duration-base` (blockGlides.ts holds the line at 2,000, so this is the most a glide
 * ever draws), and the frames the page draws from just before the change to well after the glide has
 * landed are held to `canvas.pan-zoom.fps` in benchmarks/budgets.json. Run after
 * `deno task storybook:build`, from `storybook/`: `deno run -A scripts/alignProbe.ts`, with
 * `--enforce` to fail when the budget is missed and `--report=<path>` to keep the reading.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["Open the 2,000 block board, fit it"] --> RECORD["Record frames"]
 *   RECORD --> ALIGN["board.block.align { ids, edge: left } from another writer"]
 *   ALIGN --> GLIDE["every block that moved glides"]
 *   GLIDE --> STOP["Stop recording after the glide has landed"]
 *   STOP --> READ["Lowest frame rate in any second against the budget"]
 * ```
 */
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import { printLine } from "../../tools/printing.ts";
import { budgetOf, type FrameStatistics } from "./frameStatistics.ts";
import { PROBE_BUDGET, probePage } from "./performanceProbe/probeSetup.ts";
import { reportPathOf } from "./performanceProbe/performanceProbe.ts";
import { recordFrames } from "./probeGestures.ts";
import { serveFolder } from "./staticServer.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";
import { launchBrowser } from "./storybookPackages.ts";

/**
 * The story the glide is read on: a board of 2,000 blocks in a grid, none yet on one left edge.
 */
export const ALIGN_STORY = "canvas-board--align-board";

/**
 * How many blocks the board holds and the align moves: the most a change glides.
 */
export const ALIGN_BLOCKS = 2_000;

/**
 * How long the frames are recorded after the change, in milliseconds: the glide takes
 * `duration-base`, and the rest is the board at rest, so a second's window holds the glide.
 */
export const RECORD_AFTER_MS = 1_500;

/**
 * The fewest blocks a reading counts at: the glide's limit less a few that start on the edge.
 */
export const LEAST_MOVED = 1_900;

/**
 * What the align did, as the page tells it.
 */
export interface AlignOutcome {
  /**
   * How many blocks the board held.
   */
  readonly blocks: number;
  /**
   * How many blocks the change moved.
   */
  readonly moved: number;
  /**
   * How many different left edges the blocks had afterwards: one when they are all aligned.
   */
  readonly edges: number;
}

/**
 * The script that fits the board and answers how many blocks it holds.
 */
export const FIT_BOARD = `(() => {
  const harness = globalThis.notoriousStoryHarness;
  if (harness === undefined) return -1;
  harness.fitBoard();
  return harness.blocks().length;
})()`;

/**
 * The script that is true once the camera has kept still for six frames.
 */
export const CAMERA_STILL = `(() => {
  const camera = globalThis.notoriousStoryHarness?.camera();
  const key = camera === undefined ? "" : [camera.x, camera.y, camera.zoom].join(",");
  const state = globalThis.notoriousAlignSteady ??= { key: "", frames: 0 };
  state.frames = key !== "" && key === state.key ? state.frames + 1 : 0;
  state.key = key;
  return state.frames >= 6;
})()`;

/**
 * The script that lines every block up on the left edge as another writer, and answers what moved.
 */
export const ALIGN_LEFT = `(() => {
  const harness = globalThis.notoriousStoryHarness;
  if (harness === undefined) return null;
  const before = new Map(harness.blocks().map((block) => [block.id, block.x]));
  const ids = [...before.keys()];
  const done = harness.remote([{ command: "board.block.align", input: { ids, edge: "left" } }]);
  if (!done) return null;
  const after = harness.blocks();
  return {
    blocks: after.length,
    moved: after.filter((block) => before.get(block.id) !== block.x).length,
    edges: new Set(after.map((block) => block.x)).size,
  };
})()`;

/**
 * What the probe read: the frames over the change and the glide, and what the change did.
 */
export interface AlignReading {
  readonly frames: FrameStatistics | undefined;
  readonly outcome: AlignOutcome | null;
}

/**
 * Whether the reading measured what it names: a board of 2,000 blocks of which at least LEAST_MOVED
 * moved, all onto one left edge, with frames to count.
 */
export function aligned(reading: AlignReading): boolean {
  const { outcome, frames } = reading;
  return outcome !== null && frames !== undefined && outcome.blocks >= ALIGN_BLOCKS &&
    outcome.moved >= LEAST_MOVED && outcome.edges === 1;
}

/**
 * The report entry for a reading: the frames, what the align did and the budget it is held to,
 * which it passes only when the align really moved the board and the lowest frame rate meets it.
 */
export function alignReport(budgets: unknown, reading: AlignReading): Record<string, unknown> {
  const budget = budgetOf(budgets, PROBE_BUDGET);
  const lowestFps = reading.frames?.lowestFps ?? 0;
  const counted = aligned(reading);
  const meets = budget !== undefined && Number.isFinite(lowestFps) &&
    (budget.kind === "min" ? lowestFps >= budget.limit : lowestFps <= budget.limit);
  return {
    story: ALIGN_STORY,
    ...(reading.outcome ?? { blocks: 0, moved: 0, edges: 0 }),
    frames: reading.frames ?? null,
    lowestFps,
    budget: budget === undefined ? null : { id: PROBE_BUDGET, ...budget, passes: counted && meets },
  };
}

/**
 * Opens the board in the production build, lines it up and reads the frames; null when the build
 * has no such story.
 */
export async function measureAlign(headless: boolean): Promise<Record<string, unknown> | null> {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(JSON.parse(await Deno.readTextFile(new URL("index.json", build))));
  if (!ids.includes(ALIGN_STORY)) return null;
  const server = serveFolder(build);
  const browser = await launchBrowser(headless);
  try {
    const page = await probePage(browser, 1);
    const phase = await openStory(page, storyUrl(server.url, ALIGN_STORY, "light"));
    if (!storyPassed(phase)) {
      throw new InvalidOperationError({ message: `the story ${ALIGN_STORY} ended ${phase}` });
    }
    // The whole board on screen, the camera at rest, then frames are recorded from a quarter of a
    // second before the change to well after the glide has landed.
    await page.evaluate<number>(FIT_BOARD);
    await page.waitForFunction(CAMERA_STILL, undefined, { timeout: 10_000, polling: "raf" });
    let outcome: AlignOutcome | null = null;
    const frames = await recordFrames(page, async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
      outcome = await page.evaluate<AlignOutcome | null>(ALIGN_LEFT);
      await new Promise((resolve) => setTimeout(resolve, RECORD_AFTER_MS));
    });
    const budgets: unknown = JSON.parse(
      await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
    );
    return {
      browser: `Edge ${browser.version()}`,
      headless,
      align: alignReport(budgets, { frames, outcome }),
    };
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * Whether a report from measureAlign met the budget.
 */
export function alignPasses(result: Record<string, unknown>): boolean {
  const reading = result["align"];
  if (typeof reading !== "object" || reading === null || !("budget" in reading)) return false;
  const budget = reading.budget;
  return typeof budget === "object" && budget !== null && "passes" in budget &&
    budget.passes === true;
}

/**
 * Writes the report to `path` (from reportPathOf, from the repository's root), making its folder
 * first: the folder does not exist on a checkout that has not run the probe before.
 */
export async function writeAlignReport(
  path: string,
  result: Record<string, unknown>,
): Promise<void> {
  const file = new URL(`../../${path}`, import.meta.url);
  await Deno.mkdir(new URL(".", file), { recursive: true });
  await Deno.writeTextFile(
    file,
    `${JSON.stringify(result, null, 2)}
`,
  );
}

if (import.meta.main) {
  const path = reportPathOf(Deno.args);
  const result = await measureAlign(!Deno.args.includes("--headed"));
  if (result === null) {
    throw new NotFoundError({ message: `the build has no ${ALIGN_STORY}` });
  }
  printLine(JSON.stringify(result, null, 2));
  if (path !== null) await writeAlignReport(path, result);
  if (Deno.args.includes("--enforce") && !alignPasses(result)) {
    throw new InvalidOperationError({ message: "the aligned board missed its budget" });
  }
}
