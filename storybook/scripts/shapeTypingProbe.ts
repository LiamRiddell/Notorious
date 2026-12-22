/**
 * @module
 * The shape's keystroke reading (#1824), alone with `--shape-typing`: on the 10,000 block board an
 * agent adds a shape holding almost 6,000 characters, the most a shape holds (ADR-0082), Enter
 * opens its text where it sits, and keys are typed into it at each of KEYSTROKE_ZOOMS, each
 * measured from its `keydown` to the end of the frame showing it (keystrokeProbe.ts) against the
 * canvas.keystroke budget. Every key makes the shape fit its text again (`shapeFit`, a cache miss
 * for each new text), which is the cost this reading holds to the budget.
 */
import { delay } from "../../packages/common/module.ts";
import { InvalidOperationError, NotFoundError } from "../../packages/validation/errors.ts";
import { KEYSTROKE_ZOOMS, readingPasses, slowestKeystroke, type ZoomTyping } from "./blockProbe.ts";
import { budgetOf } from "./frameStatistics.ts";
import { EDITOR_FOCUSED, KEYSTROKES, keystrokeStatistics, typeMeasured } from "./keystrokeProbe.ts";
import { showBlockScript } from "./probeGestures.ts";
import { openStory, storyPassed, storyUrl } from "./storyPages.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The id of the shape the probe adds.
 */
export const PROBE_SHAPE = "probe-shape";

/**
 * The most a shape's text holds, in characters (ADR-0082).
 */
export const SHAPE_TEXT_LIMIT = 6000;

/**
 * How many characters the probe's shape starts with: what is left of the limit after the keys
 * typed at each zoom, so every key is taken and none is refused by the field.
 */
export const START_CHARACTERS = SHAPE_TEXT_LIMIT - KEYSTROKES * KEYSTROKE_ZOOMS.length;

const SENTENCE = "The team agreed to ship the smaller change first and measure it. ";

/**
 * The probe's text: prose of exactly START_CHARACTERS characters, the size of a shape that was
 * filled by a long paste.
 */
export function probeShapeText(): string {
  return SENTENCE.repeat(Math.ceil(START_CHARACTERS / SENTENCE.length)).slice(0, START_CHARACTERS);
}

/**
 * A script for the page that has an agent add the probe's shape 400 board units to the right of
 * every block, 320 units wide and 240 high. True once the board took it.
 */
export function shapeAddScript(): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    if (harness === undefined) return false;
    let right = 0;
    for (const block of harness.blocks()) right = Math.max(right, block.x + block.w);
    const block = {
      id: ${JSON.stringify(PROBE_SHAPE)},
      kind: "shape",
      x: Math.round(right + 400),
      y: 0,
      w: 320,
      h: 240,
      text: ${JSON.stringify(probeShapeText())},
      style: { shape: "rectangle" },
    };
    return harness.remote([{ command: "board.block.add", input: { block } }], "Agent");
  })()`;
}

/**
 * A script for the page that selects the probe's shape alone. True once it is selected.
 */
export function shapeSelectScript(): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    const block = harness?.block(${JSON.stringify(PROBE_SHAPE)});
    if (block === undefined) return false;
    harness.select([block.id]);
    return true;
  })()`;
}

/**
 * Answers a page script's value, failing with `what` when it is null or false.
 */
async function needed<Value>(page: PlaywrightPage, script: string, what: string): Promise<Value> {
  const value = await page.evaluate<Value | null>(script);
  if (value === null || value === false) {
    throw new NotFoundError({ message: `the shape probe found no ${what}` });
  }
  return value;
}

/**
 * What the shape reading measured: the board's blocks and the keys typed at each zoom.
 */
export interface ShapeTypingRun {
  readonly blocks: number;
  readonly typing: readonly ZoomTyping[];
}

/**
 * Adds the probe's shape, opens its text with Enter at 100%, types into it at each of
 * KEYSTROKE_ZOOMS measuring each key, and leaves with Escape.
 */
export async function measureShapeTyping(page: PlaywrightPage): Promise<readonly ZoomTyping[]> {
  await needed<boolean>(page, shapeAddScript(), "shape added");
  await needed<boolean>(page, showBlockScript(PROBE_SHAPE, 1), "shape at 100%");
  await delay(600);
  await needed<boolean>(page, shapeSelectScript(), "shape selected");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.waitForFunction(EDITOR_FOCUSED, undefined, { timeout: 10_000, polling: "raf" });
  const typing: ZoomTyping[] = [];
  for (const zoom of KEYSTROKE_ZOOMS) {
    await needed<boolean>(page, showBlockScript(PROBE_SHAPE, zoom), `shape at ${zoom * 100}%`);
    await delay(600);
    typing.push({ zoom, statistics: keystrokeStatistics(await typeMeasured(page)) });
  }
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  return typing;
}

/**
 * Opens the 10,000 block board `story` and measures the shape's keys on it; null when the build
 * has no such story.
 */
export async function measureShapeTypingStory(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
  story: string,
): Promise<ShapeTypingRun | null> {
  if (!ids.includes(story)) return null;
  const phase = await openStory(page, storyUrl(url, story, "light"));
  if (!storyPassed(phase)) {
    throw new InvalidOperationError({ message: `the story ${story} ended ${phase}` });
  }
  const blocks = await page.evaluate<number>(
    `(() => { const h = globalThis.notoriousStoryHarness; if (h === undefined) return -1; h.fitBoard(); return h.blocks().length; })()`,
  );
  await page.waitForFunction(
    `(() => {
      const camera = globalThis.notoriousStoryHarness?.camera();
      const key = camera === undefined ? "" : [camera.x, camera.y, camera.zoom].join(",");
      const state = globalThis.notoriousProbeSteady ??= { key: "", frames: 0 };
      state.frames = key !== "" && key === state.key ? state.frames + 1 : 0;
      state.key = key;
      return state.frames >= 6;
    })()`,
    undefined,
    { timeout: 10_000, polling: "raf" },
  );
  return { blocks, typing: await measureShapeTyping(page) };
}

/**
 * The report of `--shape-typing`: the keys typed into the shape and the canvas.keystroke budget
 * beside the slowest zoom, which counts only when enough keys were measured at every zoom.
 */
export function shapeTypingReport(
  budgets: unknown,
  run: ShapeTypingRun,
  minimumBlocks: number,
): Record<string, unknown> {
  const keystrokeMs = slowestKeystroke(run.typing);
  const found = budgetOf(budgets, "canvas.keystroke");
  const keystroke = found === undefined ? null : {
    id: "canvas.keystroke",
    ...found,
    reading: keystrokeMs,
    passes: readingPasses(found, keystrokeMs, run.blocks, minimumBlocks),
  };
  return { shapeTyping: run.typing, budgets: [keystroke].filter((each) => each !== null) };
}
