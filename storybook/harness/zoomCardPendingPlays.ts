/// <reference lib="dom" />
/**
 * @module
 * The zoom card and the minimap before the board has arrived (#3372): the level is not drawn as a
 * guess but as a skeleton bar and the minimap as a skeleton in its final size, nothing moves, and
 * when the camera arrives the swap runs over `duration-swap` and the card reads the true level.
 */
import { MINIMAP_SIZE } from "../../packages/app/src/boardMinimap.tsx";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { chromeReady } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The level button.
 */
function level(): HTMLElement {
  const button = document.getElementById("board-zoom-level");
  if (button === null) {
    throw new StoryCheckError("the zoom level was not drawn");
  }
  return button;
}

/**
 * The minimap's swap box, or null while none is drawn.
 */
function swapBox(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    "[data-board-zoom] [data-content-swap]",
  );
}

/**
 * Takes the board's camera away, as before the board arrives, and answers it to put back.
 */
async function awaitTheBoard() {
  await chromeReady();
  const camera = useBoardStore.getState().camera;
  if (camera === null) {
    throw new StoryCheckError("the story's board had no camera to hold back");
  }
  useBoardStore.setState({ camera: null, zoomTarget: null });
  await waitUntil(
    () => swapBox()?.getAttribute("data-content-swap") === "waiting",
    "the minimap's skeleton",
  );
  return camera;
}

/**
 * The card as drawn while the board is awaited: the number is transparent, a bar of `skeleton-bar`
 * height shows in its place, the minimap box keeps its size and holds a skeleton, and the level
 * takes no press.
 */
export async function zoomCardWaits(): Promise<void> {
  await awaitTheBoard();
  // The level fades to the bar over the swap, so wait for it.
  await waitUntil(
    () => getComputedStyle(level()).color === "rgba(0, 0, 0, 0)",
    "the number faded out",
  );
  // The number is transparent and the skeleton bar, a pseudo element of the level, shows.
  const button = level();
  expectEqual(
    getComputedStyle(button).color,
    "rgba(0, 0, 0, 0)",
    "the number is not drawn",
  );
  await waitUntil(
    () => getComputedStyle(button, "::after").opacity === "1",
    "the skeleton bar shown",
  );
  // The minimap is a skeleton in its box, whose size is final, and the map is not mounted.
  const box = swapBox();
  if (box === null) throw new StoryCheckError("the minimap box was not drawn");
  expectTrue(
    box.querySelector("[data-skeleton=nodes]") !== null,
    "the minimap is a skeleton",
  );
  expectTrue(
    document.querySelector("[data-board-minimap]") === null,
    "no map before the board",
  );
  const rect = box.getBoundingClientRect();
  expectNear(rect.width, MINIMAP_SIZE.width, 1, "the skeleton keeps the minimap's width");
  expectNear(rect.height, MINIMAP_SIZE.height, 1, "the skeleton keeps the minimap's height");
  // The button is named as loading and disabled, with no percent in its name.
  await waitUntil(
    () => level().getAttribute("aria-label") === "Zoom level loading",
    "the level named as loading",
  );
  expectEqual(level().getAttribute("aria-disabled"), "true", "the level is marked disabled");
  // A press on the level opens nothing while the level is not known.
  level().click();
  await animationFrames(2);
  expectTrue(
    document.querySelector("[role=menu]") === null,
    "the level opens no menu yet",
  );
}

/**
 * The camera arrives: the card keeps its size, the minimap swaps in over `duration-swap` and the
 * level reads the true number. With less motion asked for the swap is one frame.
 */
export async function zoomCardArrives(): Promise<void> {
  const camera = await awaitTheBoard();
  // The sizes before the camera arrives, to compare with the sizes after.
  const before = swapBox()?.getBoundingClientRect();
  const card = document.querySelector("[data-board-zoom]")
    ?.getBoundingClientRect();
  // The camera arrives: the map mounts and the skeleton leaves after the swap.
  useBoardStore.getState().setCamera(camera);
  await waitUntil(
    () => document.querySelector("[data-board-minimap]") !== null,
    "the minimap",
  );
  await waitUntil(
    () => swapBox()?.querySelector("[data-swap-skeleton]") === null,
    "the skeleton gone after the swap",
  );
  // Nothing moved: the box and the card kept their size and the level reads the true number.
  const after = swapBox()?.getBoundingClientRect();
  const cardAfter = document.querySelector("[data-board-zoom]")
    ?.getBoundingClientRect();
  expectNear(
    after?.height ?? 0,
    before?.height ?? -1,
    0.5,
    "the minimap box kept its height",
  );
  expectNear(
    cardAfter?.width ?? 0,
    card?.width ?? -1,
    0.5,
    "the card kept its width",
  );
  expectNear(
    cardAfter?.height ?? 0,
    card?.height ?? -1,
    0.5,
    "the card kept its height",
  );
  expectEqual(
    level().textContent,
    `${Math.round(camera.zoom * 100)}%`,
    "the true level",
  );
  expectTrue(
    getComputedStyle(level()).color !== "rgba(0, 0, 0, 0)",
    "the number is drawn",
  );
}

/**
 * Under reduced motion the swap is one frame: the skeleton is gone the frame the camera arrives.
 */
export async function zoomCardArrivesReducedMotion(): Promise<void> {
  await withReducedMotion(async () => {
    const camera = await awaitTheBoard();
    useBoardStore.getState().setCamera(camera);
    await waitUntil(
      () => document.querySelector("[data-board-minimap]") !== null,
      "the minimap",
    );
    await animationFrames(2);
    expectTrue(
      swapBox()?.querySelector("[data-swap-skeleton]") === null,
      "no skeleton left",
    );
  });
}
