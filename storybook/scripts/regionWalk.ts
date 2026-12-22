/**
 * @module
 * The walk of the whole page by Tab and Shift+Tab (#2994), with a real keyboard: from page load it
 * presses the key until the page ends or comes round, reading each press from the page (which part
 * has the keyboard, and the region it is in). A stop that keeps Tab (the board, where Tab steps
 * between blocks) is left with F6, which is named in the reading; any other stop that Tab does not
 * leave is a keyboard trap. `regionWalkPlan.ts` judges what was read.
 */
import { press } from "./regionDrive.ts";
import { MAX_WALK_PRESSES, type WalkReading, type WalkStop } from "./regionWalkPlan.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * Where the keyboard is: a number the page gives each part the first time it holds the keyboard
 * (an empty text for nothing) and the region it is in.
 */
interface PartReading {
  readonly part: string;
  readonly region: string;
  readonly keeps: boolean;
}

/**
 * A script for the page that answers which part has the keyboard, keeping one number per part so a
 * part met again is known.
 */
const READ_PART = `(() => {
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) {
    return { part: "", region: "", keeps: false };
  }
  const state = (globalThis.__walkParts ??= { ids: new WeakMap(), next: 1 });
  if (!state.ids.has(active)) state.ids.set(active, "part" + state.next++);
  const region = active.closest("[data-region]")?.getAttribute("data-region") ?? "";
  return { part: state.ids.get(active), region, keeps: active.hasAttribute("data-board-focus") };
})()`;

/**
 * A script for the page that puts the keyboard's starting point at the start of the document with
 * nothing focused, as a page just loaded has it, whatever a story left focused.
 */
const RESET_START = `(() => {
  document.activeElement?.blur();
  const mark = document.createElement("span");
  mark.tabIndex = -1;
  document.body.prepend(mark);
  mark.focus();
  mark.remove();
  return document.activeElement === document.body || document.activeElement === null;
})()`;

/**
 * Walks the page from where it was loaded by `key`, leaving a stop Tab does not leave with F6, and
 * answers what it saw. It ends when the keyboard leaves the page (nothing has it after a real
 * stop), comes round to the first stop, or the presses run out.
 */
export async function walkPage(
  page: PlaywrightPage,
  key: "Tab" | "Shift+Tab",
): Promise<WalkReading> {
  const stops: WalkStop[] = [];
  await page.evaluate<boolean>(RESET_START);
  let here = await page.evaluate<PartReading>(READ_PART);
  for (let presses = 0; presses < MAX_WALK_PRESSES; presses++) {
    // The board's stop keeps Tab for stepping between blocks (a step selects one, which changes the
    // page), so it is left with F6 going forward and Shift+F6 going back, on the side of the page
    // not walked yet, without a Tab pressed on it.
    const escape = key === "Tab" ? "F6" : "Shift+F6";
    await press(page, here.keeps ? escape : key);
    let next = await page.evaluate<PartReading>(READ_PART);
    let leftBy: WalkStop["leftBy"] = here.keeps ? "f6" : "tab";
    if (!here.keeps && next.part !== "" && next.part === here.part) {
      // Tab stayed on a stop that does not keep it: F6 is tried, and the walk names the trap.
      await press(page, escape);
      next = await page.evaluate<PartReading>(READ_PART);
      leftBy = "f6";
    }
    // Nothing held before the first real stop is no stop, but a second press that leaves the
    // keyboard on nothing is one the plan names.
    if (here.part !== "" || next.part === "") stops.push({ ...here, leftBy });
    if (here.part === "" && next.part === "" && stops.length > 1) return { stops, wrapped: false };
    if (next.part !== "" && next.part === here.part) return { stops, wrapped: false };
    const first = stops.find((stop) => stop.part !== "");
    const leftThePage = next.part === "" && here.part !== "";
    // A region ring that lands on a stop already walked has come round the page.
    const cameRound = first !== undefined && next.part === first.part ||
      leftBy === "f6" && stops.some((stop) => stop.part === next.part);
    if (leftThePage || cameRound) return { stops, wrapped: true };
    here = next;
  }
  return { stops, wrapped: false };
}
