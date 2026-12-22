/// <reference lib="dom" />
/**
 * @module
 * The zoom card's motion and stability (design 4.3.4, #1709): the minimap opens from the card's top
 * edge and leaves toward it, each on its own animation, and with less motion asked for it fades in
 * and goes at once; the level's text, from 9% to 400%, never moves the buttons beside it.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { chromeReady } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The minimap's box, or null while none is drawn.
 */
function minimap(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-board-zoom] .nui-minimap");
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
 * Hides the minimap and waits for it to be gone from the page.
 */
async function hideTheMinimap(): Promise<void> {
  useBoardStore.getState().setMinimapVisible(false);
  await waitUntil(() => minimap() === null, "the minimap gone");
}

/**
 * The minimap leaves over one beat on its exit animation, taking no press, then goes; shown again
 * it opens on its enter animation.
 */
export async function minimapOpensAndCloses(): Promise<void> {
  await chromeReady();
  await waitUntil(() => minimap() !== null, "the minimap");
  useBoardStore.getState().setMinimapVisible(false);
  await animationFrames(2);
  const leaving = minimap();
  if (leaving === null) throw new StoryCheckError("the minimap was taken away, not held to leave");
  expectTrue(
    animationsOn(leaving).includes("nui-minimap-exit"),
    `the exit animation runs (animations: ${animationsOn(leaving).join(",")}; marked: ${
      leaving.closest("[data-minimap-leaving]") !== null
    }; map slot: ${document.querySelector("[data-board-zoom] .nui-zoom-control__map")?.className})`,
  );
  expectEqual(getComputedStyle(leaving).pointerEvents, "none", "a leaving map takes no press");
  await waitUntil(() => minimap() === null, "the minimap gone after its beat");
  useBoardStore.getState().setMinimapVisible(true);
  await waitUntil(() => minimap() !== null, "the minimap drawn again");
  await animationFrames(1);
  expectTrue(animationsOn(minimap()).includes("nui-minimap-enter"), "the enter animation runs");
}

/**
 * With less motion asked for the minimap goes at once, and fades in rather than scales.
 */
export async function minimapFadesUnderReducedMotion(): Promise<void> {
  await chromeReady();
  await withReducedMotion(async () => {
    await hideTheMinimap();
    expectTrue(minimap() === null, "gone at once");
    useBoardStore.getState().setMinimapVisible(true);
    await waitUntil(() => minimap() !== null, "the minimap drawn again");
    await animationFrames(1);
    const names = animationsOn(minimap());
    expectTrue(!names.includes("nui-minimap-enter"), "no scale in");
    expectTrue(!names.includes("nui-minimap-exit"), "no exit");
  });
}

/**
 * The left edge of a zoom card button named `name`.
 */
function leftOf(name: string): number {
  const button = document.querySelector<HTMLElement>(
    `[data-board-zoom] button[aria-label='${name}']`,
  );
  if (button === null) throw new StoryCheckError(`no ${name} button`);
  return button.getBoundingClientRect().left;
}

/**
 * The level reads 9%, 100% and 400% in turn and Zoom out and Zoom in stay where they are.
 */
export async function levelKeepsItsNeighbors(): Promise<void> {
  const state = await settledHarness();
  await chromeReady();
  const places: { out: number; in: number }[] = [];
  for (const zoom of [0.09, 1, 4]) {
    const camera = state.camera();
    state.setCamera({ ...camera, zoom });
    await waitUntil(
      () =>
        document.querySelector("[data-board-zoom] [data-level]")?.textContent?.includes(
          `${Math.round(zoom * 100)}%`,
        ) === true,
      `the level reading ${Math.round(zoom * 100)}%`,
    );
    await animationFrames(2);
    places.push({ out: leftOf("Zoom out"), in: leftOf("Zoom in") });
  }
  const [first, ...others] = places;
  for (const place of others) {
    expectNear(place.out, first?.out ?? 0, 0.5, "Zoom out stays put");
    expectNear(place.in, first?.in ?? 0, 0.5, "Zoom in stays put");
  }
}
