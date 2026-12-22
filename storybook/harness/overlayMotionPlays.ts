/// <reference lib="dom" />
/**
 * @module
 * Play steps for the overlay's motion (#1724, design specification 4.13 and 4.17): the handle
 * under the pointer grows from `handle-size` to `handle-size-hover` with its edge turning the
 * selection blue, and keeps its size under reduced motion; the hover line fades in and out over
 * `duration-fast`, and shows at once under reduced motion; the handle is drawn in the kit's
 * `selection-handle` and edged in `handle-stroke`, read from the page.
 */
import { handleCenter, type HandlePoint, type Point } from "@notorious/canvas";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, clickOnCanvas, hoverOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { waitForList } from "./editSteps.ts";
import { overlayPixel, overlaySettled, sameColor, tokenChannels } from "./selectionPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * Selects `id` alone with a click on its middle and waits for the selection to show whole.
 */
async function selectedAlone(state: HarnessState, id: string): Promise<void> {
  const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await clickOnCanvas(state.canvas, middle);
  await waitForList(
    () => state.selection(),
    [id],
    `the selection after clicking ${id}`,
  );
  await overlaySettled(state);
}

/**
 * The selection's south east handle as the overlay drew it last, and its center on screen.
 */
function southEast(
  state: HarnessState,
): { handle: HandlePoint; center: Point } {
  const handles = state.overlay()?.handles ?? [];
  const handle = expectDefined(
    handles.find((entry) => entry.handle === "se"),
    "the selection's se handle",
  );
  return { handle, center: handleCenter(state.camera(), handle) };
}

/**
 * The growth of the handle under the pointer, frame by frame, until it stops changing.
 */
async function growthUntilSteady(state: HarnessState): Promise<number[]> {
  const seen: number[] = [];
  for (let frame = 0; frame < 40; frame++) {
    seen.push(state.overlay()?.handle?.growth ?? -1);
    if (
      seen.length > 3 && seen.slice(-3).every((value) => value === seen.at(-1))
    ) break;
    await animationFrames(1);
  }
  return seen;
}

/**
 * A selected block's handle grows under the pointer through sizes between the two tokens, its
 * edge turns blue, its fill is `selection-handle` at rest, and it shrinks back when the pointer
 * leaves.
 */
export async function handleGrowsOnHover(id: string): Promise<void> {
  const state = await settledHarness();
  await selectedAlone(state, id);
  const { center } = southEast(state);
  // At rest: the handle's middle is the kit's selection-handle, edged in handle-stroke.
  const [red, green, blue] = overlayPixel(state, center);
  const fill = tokenChannels("--selection-handle");
  expectTrue(
    sameColor([red, green, blue], fill),
    `the handle's fill ${fill}, not ${red}`,
  );
  await hoverOnCanvas(state.canvas, center);
  const growth = await growthUntilSteady(state);
  expectTrue(
    state.overlay()?.handle?.name === "se",
    "the se handle is the one that grows",
  );
  expectTrue(growth.at(-1) === 1, `it grew all the way (${growth.join(", ")})`);
  expectTrue(
    growth.some((value) => value > 0 && value < 1),
    `it grew through sizes between (${growth.join(", ")})`,
  );
  // Grown, a pixel 5 out from its middle is inside the 12 pixel handle, not clear board.
  const [, , , alpha] = overlayPixel(state, { x: center.x + 5, y: center.y });
  expectTrue(
    alpha > 200,
    `the grown handle reaches 5 pixels out (alpha ${alpha})`,
  );
  await hoverOnCanvas(state.canvas, { x: center.x + 80, y: center.y + 80 });
  await animationFrames(2);
  expectTrue(
    (state.overlay()?.handle ?? null) === null,
    "no handle grows once the pointer leaves",
  );
}

/**
 * Under reduced motion the handle under the pointer is named, so its edge turns blue, but it
 * keeps its size: color changes are kept, growth is dropped.
 */
export async function handleKeepsItsSizeUnderReducedMotion(
  id: string,
): Promise<void> {
  const state = await settledHarness();
  await withReducedMotion(async () => {
    await selectedAlone(state, id);
    const { center } = southEast(state);
    await hoverOnCanvas(state.canvas, center);
    const growth = await growthUntilSteady(state);
    expectTrue(
      state.overlay()?.handle?.name === "se",
      "the se handle is named",
    );
    expectTrue(
      growth.every((value) => value === 0),
      `no growth (${growth.join(", ")})`,
    );
  });
}

/**
 * The hover line fades in through opacities between 0 and 1 over `duration-fast`, and out again
 * when the pointer leaves, before it goes.
 */
export async function hoverLineFades(id: string): Promise<void> {
  const state = await settledHarness();
  const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await hoverOnCanvas(state.canvas, { x: 4, y: 4 });
  await animationFrames(2);
  await hoverOnCanvas(state.canvas, middle);
  const rising = await alphasUntilSteady(state);
  expectTrue(rising.at(-1) === 1, `the line ends whole (${rising.join(", ")})`);
  expectTrue(
    rising.some((value) => value > 0 && value < 1),
    `it faded in (${rising.join(", ")})`,
  );
  await hoverOnCanvas(state.canvas, { x: 4, y: 4 });
  const falling = await alphasUntilSteady(state);
  expectTrue(
    falling.some((value) => value > 0 && value < 1),
    `it faded out (${falling.join(", ")})`,
  );
  expectTrue(state.overlay()?.hover === null, "and then went");
}

/**
 * Under reduced motion the hover line shows whole in the first frame it is drawn.
 */
export async function hoverLineAtOnceUnderReducedMotion(
  id: string,
): Promise<void> {
  const state = await settledHarness();
  const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await withReducedMotion(async () => {
    await hoverOnCanvas(state.canvas, { x: 4, y: 4 });
    await animationFrames(2);
    await hoverOnCanvas(state.canvas, middle);
    await animationFrames(1);
    expectTrue(
      state.overlay()?.hover?.alpha === 1,
      "the line is whole at once",
    );
  });
}

/**
 * The hover line's opacity frame by frame, until it stops changing (-1 for no line).
 */
async function alphasUntilSteady(state: HarnessState): Promise<number[]> {
  const seen: number[] = [];
  for (let frame = 0; frame < 40; frame++) {
    seen.push(state.overlay()?.hover?.alpha ?? -1);
    if (
      seen.length > 3 && seen.slice(-3).every((value) => value === seen.at(-1))
    ) break;
    await animationFrames(1);
  }
  return seen;
}
