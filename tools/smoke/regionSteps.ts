/**
 * @module
 * The step of the everyday run that holds the keyboard's regions to account on the built app
 * (#1731): with the keyboard on the board, F6 is pressed until the ring is back on the board, then
 * Shift+F6 once, and the regions it visited are read from the page and checked by `regionPlan.ts`.
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { MODIFIERS, type PageDriver, pause } from "./pageDriver.ts";
import { MAX_REGION_PRESSES, ringProblem } from "./regionPlan.ts";

/**
 * How long a press gets before the page is read: the keyboard moves in the same task.
 */
const PRESS_SETTLE_MS = 150;

/**
 * The region the keyboard is in now: the `data-region` of what has it, or "" for none.
 */
async function regionNow(page: PageDriver): Promise<string> {
  const name = await page.evaluate(
    `document.activeElement?.closest("[data-region]")?.getAttribute("data-region") ?? ""`,
  );
  return typeof name === "string" ? name : "";
}

/**
 * Puts the keyboard on the board's own stop, as "Skip to the board" does.
 */
async function focusBoard(page: PageDriver): Promise<void> {
  const focused = await page.evaluate(`(() => {
    const stop = document.querySelector("[data-board-focus]");
    if (!(stop instanceof HTMLElement)) return false;
    stop.focus({ preventScroll: true });
    return document.activeElement === stop;
  })()`);
  if (focused !== true) throw new InvalidOperationError({ message: "the board takes no keyboard" });
}

/**
 * Cycles the regions: F6 from the board until it is back, then Shift+F6; throws what is wrong.
 */
export async function cycleRegions(page: PageDriver): Promise<void> {
  await focusBoard(page);
  const forward: string[] = [];
  for (let press = 0; press < MAX_REGION_PRESSES; press++) {
    await page.key("F6");
    await pause(PRESS_SETTLE_MS);
    forward.push(await regionNow(page));
    if (forward.at(-1) === "board") break;
  }
  await page.key("F6", MODIFIERS.shift);
  await pause(PRESS_SETTLE_MS);
  const problem = ringProblem(forward, [await regionNow(page)]);
  if (problem !== null) throw new InvalidOperationError({ message: problem });
  // Leave the keyboard where the rest of the run expects it.
  await focusBoard(page);
}
