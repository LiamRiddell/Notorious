/// <reference lib="dom" />
/**
 * @module
 * How the context toolbar answers a press on the board (#4431). A press on a block just selected
 * reaches the block while the bar comes in: in a new window, with the one-time wheel banner over
 * the board, a sticky near the top is pressed twice. With nothing selected the bar is More alone
 * and would fit above it, beside the banner; with the sticky's sections it fits only below. It is
 * placed once, below, and the second press opens the sticky. And a bar pinned over more stickies
 * than the window shows stands still while a press with Shift takes one from the selection and puts
 * it back.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOpen, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, clientPoint, doubleClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  showAt,
  toolbarAtRest,
  toolbarElement,
  toolbarOnCanvas,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The sticky of the story's board, and where its top left corner goes on the canvas: left of the
 * banner, high enough that the bar above it is level with the banner.
 */
const STICKY = "kind-sticky";
const BESIDE_THE_BANNER = { x: 180, y: 190 };

/**
 * How many frames are read after a press: more than the bar's glide and enter take together.
 */
const FRAMES = 36;

/**
 * Whether what a press would meet at the middle of the sticky is the bar.
 */
function barTakesThePress(state: HarnessState): boolean {
  const middle = expectDefined(state.blockOnScreen(STICKY), "the sticky on screen");
  const { clientX, clientY } = clientPoint(state.canvas, middle);
  return document.elementFromPoint(clientX, clientY)?.closest("[data-context-toolbar]") !== null;
}

/**
 * Presses the sticky and reads the bar as it comes in: placed once, below, never over the sticky's
 * middle.
 */
async function barComesInOnce(state: HarnessState): Promise<void> {
  const before = state.toolbar().placements;
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(STICKY), "the sticky on screen"),
  );
  let taken = 0;
  for (let frame = 0; frame < FRAMES; frame++) {
    if (barTakesThePress(state)) taken++;
    await animationFrames(1);
  }
  await waitUntil(toolbarShown, "the bar shown");
  expectEqual(state.toolbar().placements - before, 1, "times the bar was placed");
  expectEqual(toolbarElement().dataset["side"], "below", "the side it came in on");
  expectEqual(taken, 0, "frames in which the bar would have taken a press on the sticky");
}

/**
 * The bar comes in once beside a sticky under the banner, and a double press there opens it.
 */
export async function aSecondPressReachesTheSticky(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () => document.querySelector("[data-wheel-banner]") !== null,
    "the wheel banner over the board",
  );
  await showAt(state, STICKY, BESIDE_THE_BANNER);
  await barComesInOnce(state);
  // Moved away and back, the bar keeps no side: the double press starts as in a new window.
  state.select([]);
  await waitUntil(() => !toolbarShown(), "the bar taken away");
  await showAt(state, STICKY, { ...BESIDE_THE_BANNER, x: BESIDE_THE_BANNER.x + 40 });
  await showAt(state, STICKY, BESIDE_THE_BANNER);
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(STICKY), "the sticky on screen"),
  );
  await waitUntil(() => editorOpen(STICKY), "the sticky open for writing");
  await toolbarAtRest();
  expectTrue(!barTakesThePress(state), "the bar at rest beside the sticky being written on");
}

/**
 * How many motions the bar is given while `body` runs, however slow the frames are.
 */
async function motionsDuring(body: () => Promise<void>): Promise<number> {
  const bar = toolbarElement();
  const animate = bar.animate.bind(bar);
  let motions = 0;
  Object.defineProperty(bar, "animate", {
    configurable: true,
    value: (...given: Parameters<HTMLElement["animate"]>) => {
      motions++;
      return animate(...given);
    },
  });
  try {
    await body();
  } finally {
    // The page's own is under it, on the prototype.
    Reflect.deleteProperty(bar, "animate");
  }
  return motions;
}

/**
 * Where the bar is on the canvas, as numbers to compare.
 */
function barPlace(state: HarnessState): readonly number[] {
  const { x, y, w, h } = toolbarOnCanvas(state);
  return [x, y, w, h];
}

/**
 * With more stickies selected than the window shows, the bar is pinned over them. A press with
 * Shift takes one from the selection and the next puts it back, and the bar, placed anew each time
 * in the same place, is given no motion at all: it neither blinks nor slides.
 */
export async function aPinnedBarStandsStill(): Promise<void> {
  const state = await settledHarness();
  const all = state.blocks().map((block) => block.id);
  const middle = { x: state.canvas.clientWidth / 2, y: state.canvas.clientHeight / 2 };
  const near = (id: string): number => {
    const at = state.blockOnScreen(id);
    return at === undefined ? Infinity : Math.hypot(at.x - middle.x, at.y - middle.y);
  };
  const pressed = expectDefined(
    all.toSorted((left, right) => near(left) - near(right))[0],
    "a sticky near the middle",
  );
  // Everything selected, the bar at rest over it: what it is compared with from here on.
  state.select(all);
  await waitUntil(toolbarShown, "the bar over them all");
  await toolbarAtRest();
  expectEqual(toolbarElement().dataset["side"], "pinned", "the side over more than the window");

  const place = barPlace(state);
  const motions = await motionsDuring(async () => {
    // Out of the selection, and back into it.
    for (const count of [all.length - 1, all.length]) {
      const { placements } = state.toolbar();
      const at = expectDefined(state.blockOnScreen(pressed), "the sticky on screen");
      await clickOnCanvas(state.canvas, at, { shiftKey: true });
      await waitUntil(() => state.selection().length === count, `${count} selected`);
      await waitUntil(() => state.toolbar().placements > placements, "the bar placed anew");
      expectSameList(barPlace(state), place, `the bar's place with ${count} selected`);
    }
  });
  expectEqual(motions, 0, "motions the bar was given");
  expectTrue(toolbarShown(), "the bar still shown");
}
