/**
 * @module
 * Drags a block from the tool rail over the 10,000 block board alone against the Storybook build
 * (`deno task storybook:ghost-drag`, #3444) and prints its report: the pointer is held in the
 * board's 48 pixel edge band for the length of a pan run, the ghost follows it and the view pans, and
 * the lowest frame rate is read against `canvas.pan-zoom.fps`. `--enforce` stops with code 1 when the
 * budget is missed, `--headed` shows the window and `--cpu-slowdown=4` slows the processor.
 */
import { delay } from "../../packages/common/module.ts";
import { printLine } from "../../tools/printing.ts";
import { NotFoundError } from "../../packages/validation/errors.ts";
import { cameraTravel, START_CAMERA_SAMPLES, TAKE_CAMERA_SAMPLES } from "./cameraTravel.ts";
import {
  DRAG_BOXES,
  dragBoxes,
  GHOST_DRAG_MS,
  GHOST_DRAG_STORY,
  GHOST_STATE,
  type GhostDragMeasurement,
  ghostDragReport,
  ghostState,
  holdPoint,
} from "./ghostDragProbe.ts";
import {
  CAMERA_STEADY,
  cpuSlowdownOf,
  FIT_BOARD,
  probeSession,
} from "./performanceProbe/probeSetup.ts";
import { DISPLAY_HZ, launchSwitches, RENDERER } from "./probeFacts.ts";
import { recordFrames } from "./probeGestures.ts";
import { withSetup } from "./refreshRate.ts";
import { serveFolder } from "./staticServer.ts";
import { VIEWPORT } from "./storyMeasures.ts";
import { launchBrowser, type PlaywrightPage } from "./storybookPackages.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";

/**
 * Presses on the sticky slot, carries the ghost across the board into the end edge band and holds it
 * there, swaying, for GHOST_DRAG_MS. Answers whether the ghost was over the board at the end.
 */
async function dragIntoTheBand(page: PlaywrightPage): Promise<boolean> {
  const boxes = dragBoxes(await page.evaluate<unknown>(DRAG_BOXES));
  if (boxes === null) {
    throw new NotFoundError({
      message: "the story shows no rail slot or board to drag from",
    });
  }
  const { from, board } = boxes;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const middle = {
    x: (board.left + board.right) / 2,
    y: (board.top + board.bottom) / 2,
  };
  await page.mouse.move(middle.x, middle.y, { steps: 12 });
  const started = performance.now();
  while (performance.now() - started < GHOST_DRAG_MS) {
    const at = holdPoint(board, performance.now() - started);
    await page.mouse.move(at.x, at.y);
    await delay(8);
  }
  const over = ghostState(await page.evaluate<unknown>(GHOST_STATE)).over === "board";
  await page.mouse.up();
  return over;
}

/**
 * Opens the story, fits the board and measures one drag.
 */
async function measureDrag(
  page: PlaywrightPage,
  url: string,
): Promise<GhostDragMeasurement> {
  const phase = await openStory(page, storyUrl(url, GHOST_DRAG_STORY, "light"));
  if (!storyPassed(phase)) {
    throw new NotFoundError({ message: `the story ended ${phase}` });
  }
  await page.evaluate<number>(FIT_BOARD);
  await page.waitForFunction(CAMERA_STEADY, undefined, {
    timeout: 10_000,
    polling: "raf",
  });
  // The refresh rate and the renderer are read before the drag and after it (refreshRate.ts); the
  // camera is sampled every frame so a drag that never panned the view is refused.
  const { result, rate } = await withSetup(page, async () => {
    await page.evaluate<boolean>(START_CAMERA_SAMPLES);
    let over = false;
    const frames = await recordFrames(page, async () => {
      over = await dragIntoTheBand(page);
    });
    const samples = await page.evaluate<unknown[]>(TAKE_CAMERA_SAMPLES);
    return { frames, over, samples: Array.isArray(samples) ? samples : [] };
  });
  const state = ghostState(await page.evaluate<unknown>(GHOST_STATE));
  return {
    blocks: state.blocks,
    ghostOverBoard: result.over,
    frames: result.frames,
    travel: cameraTravel(result.samples),
    rate,
  };
}

if (import.meta.main) {
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  if (!ids.includes(GHOST_DRAG_STORY)) {
    throw new NotFoundError({
      message: `the build has no story ${GHOST_DRAG_STORY}`,
    });
  }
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
    const { page } = await probeSession(browser, cpuSlowdownOf(Deno.args));
    printLine(
      `probe: drawn by ${await page.evaluate<string>(
        RENDERER,
      )}; frames paced at about ${await page
        .evaluate<number>(DISPLAY_HZ)} Hz`,
    );
    report = ghostDragReport(
      budgets,
      await measureDrag(page, server.url),
      VIEWPORT,
    );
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
