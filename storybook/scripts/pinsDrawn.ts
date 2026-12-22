/**
 * @module
 * Whether the pins of a board were really drawn when it was read (#2926). A board of comments is
 * read for the frames its pan and zoom take, and a layer that draws no pin at all is the cheapest
 * frame there is: the first reading of the pin layer's fix read 97 frames a second over a layer
 * where 0 of 10,000 pins were on the page. The page counts the pins it holds and the pins it draws
 * (the ones not hidden) before and after each gesture, and a reading of a board that has pins
 * counts only when every one it should hold is on the page and `pinsLeast` of them are drawn: all of
 * a board of 150 or fewer, and 40 of a grouped one. The count is taken when each gesture begins,
 * where the board is fitted and every pin is in view; a count taken later says nothing, since a
 * board panned or zoomed has only some of its pins in view.
 */
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The pins a page holds and the ones it draws.
 */
export interface PinCount {
  readonly held: number;
  readonly drawn: number;
}

/**
 * The most pins in view that the layer draws one by one (ADR-0519, `DENSE_PINS` in the comments
 * plugin, which a test holds this to): a board holding this many or fewer must draw every pin.
 */
export const UNGROUPED_PINS = 150;

/**
 * The fewest pins a grouped board must draw at the fit: a board of 10,000 draws 56 and one of 1,000
 * draws 80 at a screen of 1,280 by 720, so a layer under this is a layer that is not drawing.
 */
export const GROUPED_LEAST = 40;

/**
 * The fewest pins a board that holds `expected` pins must draw at the fit: all of them when it holds
 * no more than the layer draws one by one, `GROUPED_LEAST` of them (or all, when fewer) when the
 * layer groups them.
 */
export function pinsLeast(expected: number): number {
  return expected <= UNGROUPED_PINS ? expected : Math.min(expected, GROUPED_LEAST);
}

/**
 * The page script that counts the pins held and drawn.
 */
export const COUNT_PINS = `(() => ({
  held: document.querySelectorAll("[data-comment-pin]").length,
  drawn: document.querySelectorAll("[data-comment-pin]:not([hidden])").length,
}))()`;

/**
 * The page script that forgets the count of pins a wait kept, run before each wait: the count is
 * kept on the page between polls, and a page that was used for another story must not settle a
 * new wait at once on what the last one left.
 */
export const RESET_PINS_SETTLED = "globalThis.notoriousProbePinsHeld = undefined";

/**
 * The page script, polled each frame, that answers true once the page holds `expected` pins and
 * the number has not changed for 20 frames: the layer mounts a board's pins a few at a time
 * (`usePinsMounted`, #2983), so a count taken before the last one is mounted is no count, and a
 * board that has not begun to mount any (a count of 0 before the first frame) is not settled when
 * it is expected to hold some. A count that is not a whole number of zero or more is expected to
 * be 0.
 */
export function pinsSettledScript(expected: number): string {
  const whole = Number.isInteger(expected) && expected >= 0 ? expected : 0;
  return `(() => {
  const held = document.querySelectorAll("[data-comment-pin]").length;
  const last = globalThis.notoriousProbePinsHeld;
  if (last !== undefined && last.held === held) last.frames += 1;
  else globalThis.notoriousProbePinsHeld = { held, frames: 0 };
  return held === ${whole} && globalThis.notoriousProbePinsHeld.frames >= 20;
})()`;
}

/**
 * Waits, up to `timeoutMs`, until the page holds `expected` pins and the count has stopped changing,
 * after forgetting what an earlier wait on the same page kept.
 */
export async function waitForPins(
  page: PlaywrightPage,
  expected: number,
  timeoutMs = 60_000,
): Promise<void> {
  await page.evaluate(RESET_PINS_SETTLED);
  await page.waitForFunction(pinsSettledScript(expected), undefined, {
    timeout: timeoutMs,
    polling: "raf",
  });
}

/**
 * How many pins a story's board should hold once settled: one for every block of the board of
 * comments, one for every note of the alpha board (read from the page's harness), none for the rest.
 */
export async function pinsExpectedOn(
  page: Pick<PlaywrightPage, "evaluate">,
  story: string,
  blocks: number,
): Promise<number> {
  if (story.includes("comment-board")) return blocks;
  if (!story.includes("alpha-board")) return 0;
  const notes = await page.evaluate<number>(
    `globalThis.notoriousStoryHarness?.blocks().filter((block) => block.kind === "note").length ?? 0`,
  );
  return Number.isInteger(notes) && notes >= 0 ? notes : 0;
}

/**
 * A count as the page sent it, or null for anything that is not two whole numbers of zero or more.
 */
export function pinCount(value: unknown): PinCount | null {
  if (typeof value !== "object" || value === null) return null;
  const held: unknown = Reflect.get(value, "held");
  const drawn: unknown = Reflect.get(value, "drawn");
  const whole = (number: unknown): number is number =>
    typeof number === "number" && Number.isInteger(number) && number >= 0;
  return whole(held) && whole(drawn) ? { held, drawn } : null;
}

/**
 * The lower of two counts' drawn pins, so the worst of the pan and the zoom is the reading; a count
 * that is missing makes the whole missing.
 */
export function leastDrawn(first: PinCount | null, second: PinCount | null): PinCount | null {
  if (first === null || second === null) return null;
  return {
    held: Math.min(first.held, second.held),
    drawn: Math.min(first.drawn, second.drawn),
  };
}

/**
 * Whether a board that should hold `expected` pins held them and drew enough: all of them on the
 * page, and `pinsLeast` of them drawn. A missing
 * count, a count of nothing and an expectation that is not a number above zero are refused.
 */
export function pinsDrawn(count: PinCount | null, expected: number): boolean {
  if (count === null || !Number.isInteger(expected) || expected <= 0) return false;
  return count.held >= expected && count.drawn >= pinsLeast(expected);
}
