/// <reference lib="dom" />
/**
 * @module
 * Play steps for connectors stacked between the cards (#187, ADR-0125): a line joins two stickies,
 * and a third sticky stacked above the line covers its middle. At 60% the kit's cards draw the
 * line as an svg after the cards under it and before the sticky over it; sent to the back with
 * Page Down, the sticky no longer covers the line, which goes back to the canvas over the cards;
 * Ctrl+Z covers it again. At 25% the scene draws the cards itself, and the line among them.
 */
import type { Point } from "@notorious/canvas";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey, waitForSteadyCamera } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

const LINE = "line-under";
const FROM = "sticky-from";
const TO = "sticky-to";
const COVER = "sticky-cover";

/**
 * The cards and lines the page lays out, in order, the last drawn over the rest.
 */
function drawnOrder(): string[] {
  return [...document.querySelectorAll<Element>("[data-block], svg[data-line]")]
    .map((element) =>
      element instanceof HTMLElement && element.dataset["block"] !== undefined
        ? element.dataset["block"]
        : `line:${element.getAttribute("data-line") ?? ""}`
    );
}

/**
 * Waits until the kit's cards draw the line between the stickies it joins and the one over it.
 */
async function expectLineBetween(): Promise<void> {
  await waitUntil(
    () => drawnOrder().join() === [FROM, TO, `line:${LINE}`, COVER].join(),
    "the line drawn after the stickies it joins and before the one over it",
  );
  const line = expectDefined(
    document.querySelector(`svg[data-line="${LINE}"]`) ?? undefined,
    "the line",
  );
  expectTrue(
    (line.querySelector("path")?.getAttribute("d") ?? "").startsWith("M"),
    "its path",
  );
}

/**
 * Waits until no card covers the line, so the kit's cards draw it nowhere.
 */
async function expectLineOver(): Promise<void> {
  await waitUntil(
    () => document.querySelector(`svg[data-line="${LINE}"]`) === null,
    "the line back on the canvas over the cards",
  );
}

/**
 * Centers the camera on the board at `zoom`.
 */
async function lookAt(state: HarnessState, zoom: number): Promise<void> {
  const middle: Point = { x: 450, y: 80 };
  state.setCamera({
    x: middle.x - state.canvas.clientWidth / 2 / zoom,
    y: middle.y - state.canvas.clientHeight / 2 / zoom,
    zoom,
  });
  await waitForSteadyCamera(() => state.camera());
}

/**
 * At 60%: the line between the cards; Page Down on the covering sticky frees it; Ctrl+Z covers
 * it again.
 */
export async function lineBetweenTheCards(): Promise<void> {
  const state = await settledHarness();
  expectTrue(state.kitCardsDrawn(), "the kit's cards drawn at this zoom");
  await expectLineBetween();
  state.select([COVER]);
  await animationFrames(2);
  await pressKey("PageDown");
  await waitUntil(
    () => state.drawOrder()[0] === COVER,
    "the covering sticky at the back",
  );
  await expectLineOver();
  await pressKey("z", { ctrlKey: true });
  await expectLineBetween();
}

/**
 * At 25%, under the kit's cards' zoom: the scene draws the line among its own cards while the
 * sticky covers it, and over them once the sticky is at the back.
 */
export async function lineBetweenTheSprites(): Promise<void> {
  const state = await settledHarness();
  await lookAt(state, 0.25);
  expectTrue(!state.kitCardsDrawn(), "the scene draws the cards at 25%");
  await waitUntil(
    () => state.buriedConnectors().includes(LINE),
    "the line drawn among the scene's cards",
  );
  state.select([COVER]);
  await animationFrames(2);
  await pressKey("PageDown");
  await waitUntil(
    () => state.buriedConnectors().length === 0,
    "the line over the cards",
  );
  expectSameList(
    state.drawOrder(),
    [COVER, FROM, TO],
    "the covering sticky at the back",
  );
}
