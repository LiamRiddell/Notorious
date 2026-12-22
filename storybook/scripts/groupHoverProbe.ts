/**
 * @module
 * The hover reading of a group of 5,000 members (#1822, `canvas.selection.hover`): the board holds
 * one group and the 5,000 blocks it gathers, the pointer sweeps over it with no button held, and
 * each pointer move is timed from its dispatch to the end of the handling (the time the page spends
 * drawing the group's dashed mark and hit testing its members), against the 1 ms budget. It is run
 * alone with `deno task storybook:perf-board --board=groupHover`.
 *
 * A reading counts only when the pointer really moved over the group: the board has the group and
 * its members, the sweep made enough moves, the pointer's place changed between them, and the board
 * drew the hover of the group on most of them (the overlay's `hover` held the group's box). A run
 * that did none of that measured an idle page and is refused by name, not read.
 */
import { delay } from "../../packages/common/module.ts";
import { InvalidOperationError } from "../../packages/validation/errors.ts";
import { percentile } from "./frameStatistics.ts";
import { openStory, storyPassed, storyUrl } from "./storyPages.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The entry of the board in `deno task storybook:perf-board --board=<entry>`.
 */
export const GROUP_HOVER_ENTRY = "groupHover";

/**
 * The story of the board: one group and 5,000 members.
 */
export const GROUP_HOVER_STORY = "canvas-board--one-group-of-five-thousand-board";

/**
 * The budget the reading is held to.
 */
export const GROUP_HOVER_BUDGET = "canvas.selection.hover";

/**
 * How many members the group holds.
 */
export const GROUP_MEMBERS = 5_000;

/**
 * How many pointer moves the sweep makes.
 */
export const HOVER_MOVES = 240;

/**
 * The share of the moves on which the group must be drawn hovered for the reading to count.
 */
export const MOST_HOVERED_SHARE = 0.8;

/**
 * The fewest distinct places the pointer must have been moved to.
 */
export const FEWEST_PLACES = 60;

/**
 * What the page's sweep reports: each move's handling time, how many moves found the group
 * hovered, the distinct places the pointer was moved to, and what the board held.
 */
export interface HoverSweep {
  readonly times: readonly number[];
  readonly hovered: number;
  readonly places: number;
  readonly members: number;
  readonly groups: number;
}

/**
 * The script for the page that fits the board and answers once the camera has settled, so the
 * group's box is on screen. True when the board has the group.
 */
export const FIT_GROUP = `(async () => {
  const harness = globalThis.notoriousStoryHarness;
  if (harness === undefined) return false;
  harness.fitBoard();
  let kept = "";
  for (let frames = 0, still = 0; still < 8 && frames < 600; frames++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const camera = harness.camera();
    const key = [camera.x, camera.y, camera.zoom].join(",");
    still = key === kept ? still + 1 : 0;
    kept = key;
  }
  return harness.blocks().some((block) => block.kind === "group");
})()`;

/**
 * The script for the page that sweeps the pointer over the group, no button held, and answers the
 * HoverSweep. Each move goes to a different place inside the group's box on screen; after it the
 * page waits a frame, so the hover is drawn, and notes whether the overlay holds a hover.
 */
export const SWEEP_SCRIPT = `(async () => {
  const harness = globalThis.notoriousStoryHarness;
  const blocks = harness.blocks();
  const group = blocks.find((block) => block.kind === "group");
  const members = blocks.filter((block) => block.parent !== null && block.parent === group?.id).length;
  const groups = blocks.filter((block) => block.kind === "group").length;
  if (group === undefined) return { times: [], hovered: 0, places: 0, members, groups };
  const camera = harness.camera();
  const box = harness.canvas.getBoundingClientRect();
  const left = box.left + (group.x - camera.x) * camera.zoom;
  const top = box.top + (group.y - camera.y) * camera.zoom;
  const width = group.w * camera.zoom;
  const height = group.h * camera.zoom;
  const times = [];
  const seen = new Set();
  let hovered = 0;
  for (let move = 0; move < ${HOVER_MOVES}; move++) {
    const x = left + width * (0.1 + 0.8 * ((move * 0.381966) % 1));
    const y = top + height * (0.1 + 0.8 * ((move * 0.618034) % 1));
    seen.add(Math.round(x) + "," + Math.round(y));
    const beganAt = performance.now();
    harness.canvas.dispatchEvent(new PointerEvent("pointermove", {
      clientX: x, clientY: y, buttons: 0, button: -1, pointerId: 1, pointerType: "mouse",
      isPrimary: true, bubbles: true, cancelable: true, composed: true,
    }));
    times.push(performance.now() - beganAt);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (harness.overlay()?.hover != null) hovered++;
  }
  return { times, hovered, places: seen.size, members, groups };
})()`;

/**
 * Why a sweep does not count as a reading of one group of 5,000 members hovered, or null when it
 * does: the board must hold exactly one group with its 5,000 members, the sweep must have made
 * its moves to enough different places, and the group must have been drawn hovered on most of them.
 */
export function refusalOf(sweep: HoverSweep): string | null {
  if (sweep.groups !== 1) return `the board holds ${sweep.groups} groups, not one`;
  if (sweep.members < GROUP_MEMBERS) {
    return `the group holds ${sweep.members} members, not ${GROUP_MEMBERS}`;
  }
  if (sweep.times.length < HOVER_MOVES) {
    return `the pointer made ${sweep.times.length} moves of ${HOVER_MOVES}`;
  }
  if (sweep.places < FEWEST_PLACES) {
    return `the pointer moved to ${sweep.places} places, not ${FEWEST_PLACES}`;
  }
  if (!(sweep.hovered >= sweep.times.length * MOST_HOVERED_SHARE)) {
    return `the group was drawn hovered on ${sweep.hovered} of ${sweep.times.length} moves`;
  }
  return null;
}

/**
 * The 95th percentile of the sweep's handling times, in milliseconds; none when no time is a number.
 */
export function hoverP95(times: readonly number[]): number {
  const usable = times.filter((time) => Number.isFinite(time) && time >= 0).sort((first, second) =>
    first - second
  );
  return usable.length === 0 ? Number.NaN : percentile(usable, 0.95);
}

/**
 * The report of one sweep against the budget: what was measured, the reading, the limit and whether
 * it passes. A refused sweep reads nothing and never passes.
 */
export function groupHoverReport(
  limit: number | undefined,
  sweep: HoverSweep,
): Record<string, unknown> {
  const refused = refusalOf(sweep);
  const reading = refused === null ? hoverP95(sweep.times) : Number.NaN;
  const passes = refused === null && limit !== undefined && Number.isFinite(reading) &&
    reading <= limit;
  return {
    story: GROUP_HOVER_STORY,
    members: sweep.members,
    moves: sweep.times.length,
    places: sweep.places,
    hoveredMoves: sweep.hovered,
    refused,
    budget: {
      id: GROUP_HOVER_BUDGET,
      limit: limit ?? null,
      p95Ms: Number.isFinite(reading) ? reading : null,
      passes,
    },
  };
}

/**
 * The limit of `canvas.selection.hover` in the budgets file, or undefined when it names none.
 */
export function hoverLimitIn(budgets: unknown): number | undefined {
  const list = typeof budgets === "object" && budgets !== null
    ? Reflect.get(budgets, "budgets")
    : undefined;
  if (!Array.isArray(list)) return undefined;
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) continue;
    if (Reflect.get(entry, "id") !== GROUP_HOVER_BUDGET) continue;
    const limit = Reflect.get(entry, "limit");
    return typeof limit === "number" && Number.isFinite(limit) ? limit : undefined;
  }
  return undefined;
}

/**
 * Reads the HoverSweep a page answered, refusing anything that is not one.
 */
export function sweepOf(value: unknown): HoverSweep {
  const field = (name: string): unknown =>
    typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
  const count = (name: string): number => {
    const found = field(name);
    return typeof found === "number" && Number.isFinite(found) && found >= 0 ? found : 0;
  };
  const times = field("times");
  return {
    times: Array.isArray(times)
      ? times.filter((time): time is number => typeof time === "number")
      : [],
    hovered: count("hovered"),
    places: count("places"),
    members: count("members"),
    groups: count("groups"),
  };
}

/**
 * Opens the board's story and sweeps the pointer over its group once. Fails when the build has no
 * such story or it does not end passed.
 */
export async function measureGroupHover(
  page: PlaywrightPage,
  url: string,
  ids: readonly string[],
): Promise<HoverSweep> {
  if (!ids.includes(GROUP_HOVER_STORY)) {
    throw new InvalidOperationError({ message: `the build has no story ${GROUP_HOVER_STORY}` });
  }
  const phase = await openStory(page, storyUrl(url, GROUP_HOVER_STORY, "light"));
  if (!storyPassed(phase)) {
    throw new InvalidOperationError({ message: `the story ${GROUP_HOVER_STORY} ended ${phase}` });
  }
  const found = await page.evaluate<boolean>(FIT_GROUP);
  if (found !== true) {
    throw new InvalidOperationError({ message: "the board has no group to hover" });
  }
  await delay(300);
  return sweepOf(await page.evaluate<unknown>(SWEEP_SCRIPT));
}
