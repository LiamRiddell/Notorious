/**
 * @module
 * The floating material's blur probe (#1694, design specification 2.1.4), `deno task
 * storybook:material`. It opens the built Storybook's board with every floating part open over
 * 10,000 blocks (`Board/Floating material`). It pans the board with a middle button drag and zooms
 * it with Ctrl and the wheel, using Playwright's real mouse and keyboard, with
 * `--material-float-blur` set to each blur it weighs: 8, 18 and 0 px by default (`--blurs=8,18,0`).
 * It runs `--runs` times each (default 5) on each screen (default 1280 x 720 at 100 percent and
 * 1920 x 1080 at 125 percent), the blurs in a turning order so a drift in the machine falls on
 * each alike.
 *
 * Each run reads the lowest frame rate over any second (against `canvas.pan-zoom.fps`) and the
 * 99th percentile frame time (against the 16.7 ms of `canvas.lod.p99-frame`) across both
 * gestures. The report gives every run, the median per blur and screen, and the blur the rule
 * picks: of 8 and 18, the one that holds both budgets on every screen with the most margin, 8 on a
 * tie; when neither holds, none. `--headed` shows the window, and `--report=<path>` also writes the
 * report as JSON.
 */
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import { printLine } from "../../tools/printing.ts";
import type { FrameStatistics } from "./frameStatistics.ts";
import { recordFrames } from "./probeGestures.ts";
import { serveFolder } from "./staticServer.ts";
import { launchBrowser, type PlaywrightBrowser, type PlaywrightPage } from "./storybookPackages.ts";
import { openStory, storyIds, storyPassed, storyUrl } from "./storyPages.ts";

/**
 * The story measured: every floating part open over the 10,000 block board.
 */
export const MATERIAL_STORY = "board-floating-material--every-part-over-the-board";

/**
 * The lowest frame rate any second may fall to (`canvas.pan-zoom.fps`).
 */
export const FPS_FLOOR = 60;

/**
 * The longest 99th percentile frame time, in milliseconds (`canvas.lod.p99-frame`).
 */
export const P99_CEILING_MS = 16.7;

/**
 * How long each gesture runs, in milliseconds.
 */
const GESTURE_MS = 3_000;

/**
 * Two margins closer than this share count as a tie, which 8 wins.
 */
export const TIE_SHARE = 0.02;

/**
 * One screen the board is drawn on: its size in CSS pixels and its device pixel ratio.
 */
export interface ProbeScreen {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}

/**
 * What one run measured at one blur on one screen.
 */
export interface MaterialRun {
  readonly blur: number;
  readonly screen: string;
  readonly lowestFps: number;
  readonly p99FrameMs: number;
}

/**
 * The screens weighed by default: a small laptop's, and a 1080p display at 125 percent.
 */
export const DEFAULT_SCREENS: readonly ProbeScreen[] = Object.freeze([
  { width: 1280, height: 720, scale: 1 },
  { width: 1536, height: 864, scale: 1.25 },
]);

/**
 * A screen's name in the report: its size in device pixels and its scale.
 */
export function screenName(screen: ProbeScreen): string {
  const width = Math.round(screen.width * screen.scale);
  const height = Math.round(screen.height * screen.scale);
  return `${width}x${height}@${Math.round(screen.scale * 100)}%`;
}

/**
 * The whole numbers of a `--name=1,2,3` argument, or `fallback` when it is not given. Refuses a
 * value that is not a whole number from 0 to `most`.
 */
export function numbersOf(
  args: readonly string[],
  name: string,
  fallback: readonly number[],
  most: number,
): number[] {
  const given = args.find((arg) => arg.startsWith(`--${name}=`));
  if (given === undefined) return [...fallback];
  // An empty part would read as 0, so it is refused rather than measured.
  const values = given.slice(name.length + 3).split(",").map((part) =>
    part.trim() === "" ? Number.NaN : Number(part.trim())
  );
  if (
    values.length === 0 ||
    values.some((value) => !Number.isSafeInteger(value) || value < 0 || value > most)
  ) {
    throw new InvalidOperationError({
      message: `--${name} takes whole numbers from 0 to ${most}`,
    });
  }
  return values;
}

/**
 * The median of `values`, or NaN for none.
 */
export function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle] ?? Number.NaN
    : ((sorted[middle - 1] ?? Number.NaN) + (sorted[middle] ?? Number.NaN)) / 2;
}

/**
 * How far a blur's median readings on one screen sit inside both budgets, as the smaller share:
 * negative when either budget is missed.
 */
export function marginOf(runs: readonly MaterialRun[]): number {
  const fps = median(runs.map((run) => run.lowestFps));
  const p99 = median(runs.map((run) => run.p99FrameMs));
  if (!Number.isFinite(fps) || !Number.isFinite(p99)) {
    return Number.NEGATIVE_INFINITY;
  }
  return Math.min(
    (fps - FPS_FLOOR) / FPS_FLOOR,
    (P99_CEILING_MS - p99) / P99_CEILING_MS,
  );
}

/**
 * How far the board misses the budgets on `screen` with no blur, as a negative margin, or 0 when
 * it holds them or was not measured without a blur.
 */
function boardMiss(runs: readonly MaterialRun[], screen: string): number {
  const bare = runs.filter((run) => run.blur === 0 && run.screen === screen);
  if (bare.length === 0) return 0;
  const margin = marginOf(bare);
  return Number.isFinite(margin) ? Math.min(0, margin) : 0;
}

/**
 * The blur the rule picks from 8 and 18 (design specification 2.1.4): the one that holds both
 * budgets on every screen with the most margin, its margin the smallest over the screens; 8 on a
 * tie; null when neither holds, so the material drops its blur while the board moves. A miss the
 * board makes with no blur at all (the 0 px runs) is the board's, not the material's: each blur's
 * margin is counted from the 0 px margin when that misses too (ADR-0411).
 */
export function chosenBlur(runs: readonly MaterialRun[]): number | null {
  const screens = [...new Set(runs.map((run) => run.screen))];
  if (screens.length === 0) return null;
  const margin = (blur: number) =>
    Math.min(
      ...screens.map((screen) =>
        marginOf(
          runs.filter((run) => run.blur === blur && run.screen === screen),
        ) -
        boardMiss(runs, screen)
      ),
    );
  const eight = margin(8);
  const eighteen = margin(18);
  if (!(eight >= 0) && !(eighteen >= 0)) return null;
  if (!(eighteen >= 0)) return 8;
  if (!(eight >= 0)) return 18;
  return eighteen - eight > TIE_SHARE ? 18 : 8;
}

/**
 * Sets the material's blur on the page's root, as the token would.
 */
function setBlur(page: PlaywrightPage, blur: number): Promise<null> {
  return page.evaluate<null>(
    `(() => { document.documentElement.style.setProperty("--material-float-blur", "${blur}px"); return null; })()`,
  );
}

/**
 * Drags with the middle button round a circle in the middle of the screen.
 */
async function pan(page: PlaywrightPage, screen: ProbeScreen): Promise<void> {
  const middle = { x: screen.width / 2, y: screen.height / 2 };
  await page.mouse.move(middle.x + 160, middle.y);
  await page.mouse.down({ button: "middle" });
  const started = performance.now();
  while (performance.now() - started < GESTURE_MS) {
    const angle = ((performance.now() - started) / 1_000) * Math.PI * 2;
    await page.mouse.move(
      middle.x + Math.cos(angle) * 160,
      middle.y + Math.sin(angle) * 160,
    );
    await new Promise((resolve) => setTimeout(resolve, 8));
  }
  await page.mouse.up({ button: "middle" });
}

/**
 * Turns the wheel with Ctrl held: ten notches in, ten out, and again, one every 40 ms.
 */
async function zoom(page: PlaywrightPage, screen: ProbeScreen): Promise<void> {
  await page.mouse.move(screen.width * 0.4, screen.height * 0.45);
  await page.keyboard.down("Control");
  const started = performance.now();
  for (let notch = 0; performance.now() - started < GESTURE_MS; notch++) {
    await page.mouse.wheel(0, Math.floor(notch / 10) % 2 === 0 ? -120 : 120);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  await page.keyboard.up("Control");
}

/**
 * One run at `blur`: the pan and the zoom, read together.
 */
async function measureRun(
  page: PlaywrightPage,
  screen: ProbeScreen,
  blur: number,
): Promise<MaterialRun> {
  await setBlur(page, blur);
  const readings: (FrameStatistics | undefined)[] = [
    await recordFrames(page, () => pan(page, screen)),
    await recordFrames(page, () => zoom(page, screen)),
  ];
  const measured = readings.filter((reading) => reading !== undefined);
  if (measured.length !== readings.length) {
    throw new InvalidOperationError({ message: "a gesture drew no frames" });
  }
  return {
    blur,
    screen: screenName(screen),
    lowestFps: Math.min(...measured.map((reading) => reading.lowestFps)),
    p99FrameMs: Math.max(...measured.map((reading) => reading.p99FrameMs)),
  };
}

/**
 * Every run on one screen: `runs` rounds, each through every blur in a turning order.
 */
async function measureScreen(
  browser: PlaywrightBrowser,
  url: string,
  screen: ProbeScreen,
  blurs: readonly number[],
  runs: number,
): Promise<MaterialRun[]> {
  const context = await browser.newContext({
    viewport: { width: screen.width, height: screen.height },
    deviceScaleFactor: screen.scale,
  });
  const page = await context.newPage();
  const phase = await openStory(page, storyUrl(url, MATERIAL_STORY, "light"));
  if (!storyPassed(phase)) {
    throw new InvalidOperationError({ message: `the story ended ${phase}` });
  }
  const results: MaterialRun[] = [];
  for (let round = 0; round < runs; round++) {
    // Each round starts one blur later, so no blur always runs first or last.
    for (let step = 0; step < blurs.length; step++) {
      const blur = blurs[(round + step) % blurs.length] ?? 0;
      results.push(await measureRun(page, screen, blur));
    }
  }
  await context.close();
  return results;
}

/**
 * Runs the probe and answers its report.
 */
export async function runMaterialProbe(
  args: readonly string[],
): Promise<Record<string, unknown>> {
  const blurs = numbersOf(args, "blurs", [8, 18, 0], 64);
  const [runs = 5] = numbersOf(args, "runs", [5], 50);
  const build = new URL("../../dist/storybook/static/", import.meta.url);
  const ids = storyIds(
    JSON.parse(await Deno.readTextFile(new URL("index.json", build))),
  );
  if (!ids.includes(MATERIAL_STORY)) {
    throw new NotFoundError({
      message: `the build has no story ${MATERIAL_STORY}`,
    });
  }
  // Serve the built Storybook, then measure every blur on each screen in one browser.
  const server = serveFolder(build);
  const browser = await launchBrowser(!args.includes("--headed"));
  try {
    const results: MaterialRun[] = [];
    for (const screen of DEFAULT_SCREENS) {
      results.push(
        ...await measureScreen(browser, server.url, screen, blurs, runs),
      );
    }
    return {
      browser: `Edge ${browser.version()}`,
      runs: results,
      ...summaryOf(results),
    };
  } finally {
    await browser.close();
    await server.close();
  }
}

/**
 * The median readings per blur and screen, and the blur the rule picks.
 */
export function summaryOf(
  runs: readonly MaterialRun[],
): Record<string, unknown> {
  const keys = [...new Set(runs.map((run) => `${run.blur}px ${run.screen}`))];
  const medians = Object.fromEntries(keys.map((key) => {
    const matching = runs.filter((run) => `${run.blur}px ${run.screen}` === key);
    return [key, {
      lowestFps: median(matching.map((run) => run.lowestFps)),
      p99FrameMs: median(matching.map((run) => run.p99FrameMs)),
      margin: marginOf(matching),
    }];
  }));
  return { medians, chosen: chosenBlur(runs) };
}

if (import.meta.main) {
  const report = await runMaterialProbe(Deno.args);
  const text = JSON.stringify(report, null, 2);
  printLine(text);
  const target = Deno.args.find((arg) => arg.startsWith("--report="))?.slice(
    "--report=".length,
  );
  if (target !== undefined) await Deno.writeTextFile(target, `${text}\n`);
}
