/// <reference lib="dom" />
/**
 * @module
 * The find bar's motion (design 4.3.5, #1710): it enters from the board's top edge on its own
 * animation and leaves upward on another, taking no press as it goes; with less motion asked for it
 * fades in and is gone at once.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { keyOnFocus } from "./railPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The find bar's island, or null while none is drawn.
 */
function island(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-find-bar] > [data-measure='find-bar']");
}

/**
 * The names of the CSS animations running on `element`.
 */
function animationsOn(element: HTMLElement | null): string[] {
  return (element?.getAnimations() ?? []).flatMap((motion) =>
    motion instanceof CSSAnimation ? [motion.animationName] : []
  );
}

/**
 * Opens the bar with Ctrl+F.
 */
async function open(): Promise<void> {
  await keyOnFocus("f", { ctrlKey: true });
  await waitUntil(() => island() !== null, "the find bar");
}

/**
 * What a bar leaving looked like: the animations on it and whether it took a press.
 */
interface LeavingBar {
  readonly animations: readonly string[];
  readonly pointerEvents: string;
}

/**
 * Runs `close` and answers the bar as it was the first time it was drawn leaving, or null when it
 * was taken away without leaving. The page is watched for the change itself rather than sampled
 * on frames: a slow frame (a loaded machine) can outlast the whole beat, and a sample taken after
 * it sees the bar gone though it was held.
 */
async function watchLeaving(close: () => Promise<void>): Promise<LeavingBar | null> {
  let seen: LeavingBar | null = null;
  const look = () => {
    const bar = island();
    if (seen !== null || bar === null || bar.closest("[data-find-leaving]") === null) return;
    seen = { animations: animationsOn(bar), pointerEvents: getComputedStyle(bar).pointerEvents };
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true });
  try {
    await close();
    look();
  } finally {
    observer.disconnect();
  }
  return seen;
}

/**
 * The bar enters on its enter animation and, closed by Escape, is held to leave on its exit,
 * taking no press, before it is gone.
 */
export async function findBarEntersAndLeaves(): Promise<void> {
  await settledHarness();
  await open();
  await animationFrames(1);
  expectTrue(animationsOn(island()).includes("nui-find-enter"), "the enter animation runs");
  await waitUntil(
    () => island()?.getAnimations().every((motion) => motion.playState === "finished") === true,
    "the enter over",
  );
  const leaving = await watchLeaving(() => keyOnFocus("Escape"));
  if (leaving === null) throw new StoryCheckError("the bar was taken away, not held to leave");
  expectTrue(leaving.animations.includes("nui-find-exit"), "the exit animation runs");
  expectEqual(leaving.pointerEvents, "none", "a leaving bar takes no press");
  await waitUntil(() => island() === null, "the bar gone after its beat");
}

/**
 * With less motion asked for the bar goes at once and fades in rather than rises.
 */
export async function findBarFadesUnderReducedMotion(): Promise<void> {
  await settledHarness();
  await withReducedMotion(async () => {
    await open();
    await animationFrames(1);
    const names = animationsOn(island());
    expectTrue(!names.includes("nui-find-enter"), "no rise in");
    await keyOnFocus("Escape");
    await animationFrames(2);
    expectTrue(island() === null, "gone at once");
  });
}
