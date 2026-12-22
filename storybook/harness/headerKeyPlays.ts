/// <reference lib="dom" />
/**
 * @module
 * Play steps for the block header from the keyboard (design specification §3.4): Tab on the
 * board's stop goes to the selected block's first header button and on through the rest, one
 * focus ring is drawn on the button the keyboard is on and on no other, Shift+Tab goes back,
 * Escape returns to the board's stop and takes the ring off, and Enter on a button presses it.
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * Presses and releases `key` on `target`, as the keyboard does with the element that has it.
 */
async function pressOnElement(
  target: Element,
  key: string,
  shiftKey = false,
): Promise<void> {
  const fields = {
    key,
    shiftKey,
    bubbles: true,
    cancelable: true,
    composed: true,
  };
  target.dispatchEvent(new KeyboardEvent("keydown", fields));
  target.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(3);
}

/**
 * The board's own stop in the keyboard's order.
 */
export function boardStop(): HTMLElement {
  const stop = document.querySelector<HTMLElement>(
    '[data-board-focus][role="application"]',
  );
  return expectDefined(stop ?? undefined, "the board's stop");
}

/**
 * The id of the header button the keyboard is on, or null when it is on none.
 */
function focusedButton(): string | null {
  const active = document.activeElement;
  return active instanceof HTMLElement ? active.getAttribute("data-header-button") : null;
}

/**
 * The box shadow drawn on block `id`'s header button `action` on the canvas: "none" without the
 * focus ring.
 */
function ringOn(id: string, action: string): string {
  const button = document.querySelector<HTMLElement>(
    `[data-header-actions="${CSS.escape(id)}"] [data-header-action="${CSS.escape(action)}"]`,
  );
  return getComputedStyle(
    expectDefined(button ?? undefined, `the ${action} button of ${id}`),
  )
    .boxShadow;
}

/**
 * Block `id` selected: Tab on the board's stop reaches the first button of its header (the
 * chevron) and draws the ring on it alone; Tab again reaches More and moves the ring; Shift+Tab
 * goes back; Escape returns to the board's stop and the ring leaves; a press on the chevron
 * from the keyboard folds the block.
 */
export async function tabReachesHeaderButtons(id: string): Promise<void> {
  const state = await settledHarness();
  // Select the block, so its header offers buttons, and put the keyboard on the board's stop.
  state.select([id]);
  await animationFrames(4);
  const stop = boardStop();
  stop.focus();
  expectTrue(
    document.activeElement === stop,
    "the keyboard on the board's stop",
  );
  await pressOnElement(stop, "Tab");
  await waitUntil(() => focusedButton() === "fold", "Tab reaching the chevron");
  expectTrue(
    ringOn(id, "fold") !== "none",
    "the focus ring drawn on the chevron",
  );
  expectSameList([ringOn(id, "more")], ["none"], "no ring on More yet");
  const first = expectDefined(
    document.activeElement ?? undefined,
    "the focused button",
  );
  await pressOnElement(first, "Tab");
  await waitUntil(() => focusedButton() === "more", "Tab reaching More");
  await waitUntil(
    () => ringOn(id, "fold") === "none",
    "the ring leaving the chevron",
  );
  expectTrue(ringOn(id, "more") !== "none", "the focus ring drawn on More");
  await pressOnElement(
    expectDefined(document.activeElement ?? undefined, "More"),
    "Tab",
    true,
  );
  await waitUntil(
    () => focusedButton() === "fold",
    "Shift+Tab back to the chevron",
  );
  await pressOnElement(
    expectDefined(document.activeElement ?? undefined, "chevron"),
    "Escape",
  );
  await waitUntil(
    () => document.activeElement === stop,
    "Escape back on the board's stop",
  );
  await waitUntil(
    () => ringOn(id, "fold") === "none" && ringOn(id, "more") === "none",
    "the ring taken off by leaving",
  );
  await foldFromKeyboard(id, stop);
}

/**
 * Tab from the board's stop to the chevron and a press on it, which Enter makes in a browser:
 * block `id` folds.
 */
async function foldFromKeyboard(id: string, stop: HTMLElement): Promise<void> {
  const state = await settledHarness();
  await pressOnElement(stop, "Tab");
  await waitUntil(
    () => focusedButton() === "fold",
    "Tab reaching the chevron again",
  );
  // The browser turns Enter on a focused button into its click, which a synthetic key does not.
  const chevron = expectDefined(
    document.activeElement ?? undefined,
    "the chevron",
  );
  expectTrue(chevron instanceof HTMLElement, "the chevron a button");
  if (chevron instanceof HTMLElement) chevron.click();
  await waitUntil(
    () => state.block(id)?.collapsed === true,
    `${id} folded by the chevron pressed from the keyboard`,
  );
}
