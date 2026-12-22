/// <reference lib="dom" />
/**
 * @module
 * Play steps for the sticky's interaction states (#1891, sticky.md §5), in the theme shown: a
 * control of its bar held down takes the pressed fill and scales; focused from the keyboard it
 * draws the one outer focus ring; and with less motion asked for the same pressed bar starts no
 * animation.
 */
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames } from "./gestures.ts";
import { expectPressed } from "./pressedChecks.ts";
import { withReducedMotion } from "./storyMotion.ts";
import { selectAndSeeToolbar, toolbarControl } from "./toolbarPlays.ts";

/**
 * The single board's sticky.
 */
const STICKY = "kind-sticky";

/**
 * The sticky's Size control, the one that opens its sizes.
 */
const SIZE_CONTROL = "sticky.size.size";

/**
 * A sticky selected with its bar shown: its Size control.
 */
async function sizeControl(): Promise<HTMLButtonElement> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, STICKY);
  return toolbarControl(SIZE_CONTROL);
}

/**
 * The Size control held down, as a held Enter or Space marks it: the pressed fill and
 * `scale-pressed`, then let go.
 */
export async function stickyControlPressed(): Promise<void> {
  const control = await sizeControl();
  await expectPressed(control, "accent-pressed", true, "the sticky's Size control");
  control.setAttribute("data-key-press", "true");
  await animationFrames(2);
}

/**
 * The Size control focused from the keyboard: it holds the keyboard and the focus ring is drawn
 * outside it, never an inset ring.
 */
export async function stickyControlFocused(): Promise<void> {
  const control = await sizeControl();
  // A key first, so the browser draws the ring a keyboard focus gets.
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  control.focus();
  await animationFrames(2);
  expectTrue(document.activeElement === control, "the keyboard on the Size control");
  const ring = expectDefined(getComputedStyle(control).boxShadow, "the control's shadow");
  expectTrue(ring !== "none" && !ring.startsWith("inset"), `an outer focus ring, not ${ring}`);
}

/**
 * Less motion asked for: the same pressed control starts no animation anywhere in the bar.
 */
export async function stickyControlReducedMotion(): Promise<void> {
  const control = await sizeControl();
  await withReducedMotion(async () => {
    control.setAttribute("data-key-press", "true");
    await animationFrames(3);
    const bar = expectDefined(control.closest("[data-visible]") ?? undefined, "the bar");
    const running = bar.getAnimations({ subtree: true }).filter((animation) =>
      animation.playState === "running"
    );
    expectTrue(running.length === 0, `no animation running, found ${running.length}`);
    control.removeAttribute("data-key-press");
  });
}
