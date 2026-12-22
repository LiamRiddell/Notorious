/// <reference lib="dom" />
/**
 * @module
 * The scroll wheel's choice (#2664, design specification 4.18.7) on the board and in its one-time
 * banner. A mouse turn is a notch of 100 pixels on the one axis; a touchpad's two fingers send
 * small fractional deltas on both. With Pans a mouse wheel moves the board and never zooms; with
 * Zooms it zooms at the pointer and Shift pans it sideways; a touchpad pans in both. The banner
 * asks once on a sliding control with Done, and never comes back once answered.
 */
import {
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clientPoint, waitForSteadyCamera } from "./gestures.ts";
import { wheelAsked } from "../../packages/app/src/wheelChoiceBanner.tsx";
import { BANNER_DEVICE } from "./wheelBannerStory.tsx";
import type { HarnessState } from "./harnessState.ts";

/**
 * Sends one wheel event over the middle of the board, then waits past the burst gap so the next
 * is read afresh, and for the camera to come to rest.
 */
async function turn(
  state: HarnessState,
  deltas: { readonly deltaX?: number; readonly deltaY: number; readonly shiftKey?: boolean },
): Promise<{ readonly x: number; readonly y: number; readonly zoom: number }> {
  const canvas = state.canvas;
  const middle = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
  canvas.dispatchEvent(
    new WheelEvent("wheel", {
      ...clientPoint(canvas, middle),
      deltaX: deltas.deltaX ?? 0,
      deltaY: deltas.deltaY,
      shiftKey: deltas.shiftKey === true,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
  const settled = await waitForSteadyCamera(() => state.camera());
  await new Promise((resolve) => setTimeout(resolve, 200));
  return settled;
}

/**
 * With the choice Pans, the default, a mouse notch moves the board and never zooms it.
 */
export async function wheelPansByDefault(): Promise<void> {
  const state = await settledHarness();
  state.setNavigationMode("auto", "pans");
  const before = state.camera();
  const after = await turn(state, { deltaY: 100 });
  expectNear(after.zoom, before.zoom, 1e-9, "a notch never zooms");
  expectTrue(after.y > before.y, "a notch down shows what lies below");
}

/**
 * With the choice Zooms a mouse notch zooms at the pointer by one step, Shift and the wheel pans
 * sideways, and a touchpad's two fingers pan in both axes.
 */
export async function wheelZoomsWhenChosen(): Promise<void> {
  const state = await settledHarness();
  state.setNavigationMode("auto", "zooms");
  const before = state.camera();
  const zoomed = await turn(state, { deltaY: -100 });
  expectNear(zoomed.zoom, before.zoom * 1.2, 1e-3, "a notch up zooms in by a step");
  const sideways = await turn(state, { deltaY: 100, shiftKey: true });
  expectNear(sideways.zoom, zoomed.zoom, 1e-9, "Shift and the wheel does not zoom");
  expectTrue(sideways.x > zoomed.x, "Shift and the wheel pans sideways");
  const touchpad = await turn(state, { deltaX: 3.5, deltaY: 11.25 });
  expectNear(touchpad.zoom, sideways.zoom, 1e-9, "a touchpad's scroll pans, never zooms");
  expectTrue(touchpad.y > sideways.y && touchpad.x > sideways.x, "it pans on both axes");
}

/**
 * The banner's button with these words.
 */
function bannerButton(words: string): HTMLElement {
  const button = [...document.querySelectorAll<HTMLElement>("[data-wheel-banner] button")]
    .find((one) => (one.textContent ?? "").trim() === words);
  if (button === undefined) throw new StoryCheckError(`no "${words}" button in the banner`);
  return button;
}

/**
 * Where the board's banner lane starts below the window's top at the packaged smoke's window size,
 * in pixels (measured on its screenshot), and the band of the canvas, below it, where the smoke
 * presses to place a note and a sticky: no banner may reach into it.
 */
const BOARD_LANE_TOP = 105;

/**
 * The kit's control-xl, the height of the banner lane's row, in pixels.
 */
const CONTROL_XL = 48;
const WORKING_BAND_TOP = 170;

/**
 * The banner is one row of the banner lane's height, its title on one line, so it never reaches
 * the band of the board where blocks are placed and presses land (#2703): its height stays within
 * a quarter over `control-xl`, and set at the board lane's top it ends above the band.
 */
function expectOneRow(): void {
  const slot = document.querySelector<HTMLElement>(".nui-banner-slot");
  if (slot === null) throw new StoryCheckError("the banner slot is not on the page");
  const box = slot.getBoundingClientRect();
  expectTrue(
    box.height <= CONTROL_XL * 1.25,
    `the banner is one row, ${box.height} px tall against ${CONTROL_XL} px`,
  );
  expectTrue(
    BOARD_LANE_TOP + box.height <= WORKING_BAND_TOP,
    `on the board's lane it would end at ${BOARD_LANE_TOP + box.height}, over the working band`,
  );
  const title = slot.querySelector<HTMLElement>(
    "[data-part='title'], .nui-banner__title, h2, h3, p",
  );
  if (title !== null) {
    expectTrue(title.getBoundingClientRect().height < 30, "the title stays on one line");
  }
}

/**
 * The banner's radios: Pan, then Zoom.
 */
function bannerRadios(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-wheel-banner] [role='radio']")];
}

/**
 * The banner offers Pan and Zoom on a sliding control and Done, in one row; the chosen side runs
 * the command at once, and Done ends the question for good.
 */
export async function wheelBannerAsksOnce(): Promise<void> {
  await waitUntil(() => document.querySelector("[data-wheel-banner]") !== null, "the banner");
  await animationFrames(3);
  expectOneRow();
  // The visible words of the row, in order: the two sides, then Done.
  const labels = [...document.querySelectorAll("[data-wheel-banner] button")]
    .map((one) => (one.textContent ?? "").trim())
    .filter((text) => text !== "");
  expectSameList(labels.slice(0, 3), ["Pan", "Zoom", "Done"], "the two sides and Done");
  expectEqual(bannerRadios()[0]?.getAttribute("aria-checked"), "true", "Pan is chosen first");
  // Choosing a side moves the choice and leaves the question open.
  bannerRadios()[1]?.click();
  await waitUntil(() => bannerRadios()[1]?.getAttribute("aria-checked") === "true", "Zoom chosen");
  expectTrue(
    document.querySelector("[data-wheel-banner]") !== null,
    "choosing a side does not end the question",
  );
  // Done ends it, and the device keeps that it asked.
  bannerButton("Done").click();
  await waitUntil(() => document.querySelector("[data-wheel-banner]") === null, "the banner gone");
  expectTrue(wheelAsked(BANNER_DEVICE), "the device kept that the wheel was asked about");
}

/**
 * Enter on the control confirms the choice and ends the question; the arrow key before it moves
 * the choice without ending it.
 */
export async function wheelBannerEnterConfirms(): Promise<void> {
  await waitUntil(() => document.querySelector("[data-wheel-banner]") !== null, "the banner");
  const [pan, zoom] = bannerRadios();
  pan?.focus();
  // The arrow key moves the choice to Zoom and the question stays open.
  pan?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  await waitUntil(() => zoom?.getAttribute("aria-checked") === "true", "the arrow moved it");
  expectTrue(!wheelAsked(BANNER_DEVICE), "an arrow key does not end the question");
  // Enter on the control confirms it.
  const enter = { key: "Enter", bubbles: true, cancelable: true };
  zoom?.dispatchEvent(new KeyboardEvent("keydown", enter));
  await waitUntil(() => document.querySelector("[data-wheel-banner]") === null, "the banner gone");
  expectTrue(wheelAsked(BANNER_DEVICE), "Enter confirmed");
}

/**
 * The close button ends the question and leaves the choice as it was.
 */
export async function wheelBannerDismisses(): Promise<void> {
  await waitUntil(() => document.querySelector("[data-wheel-banner]") !== null, "the banner");
  const close = document.querySelector<HTMLElement>("[data-wheel-banner] [aria-label='Dismiss']");
  if (close === null) throw new StoryCheckError("no Dismiss button in the banner");
  close.click();
  await waitUntil(() => document.querySelector("[data-wheel-banner]") === null, "the banner gone");
  expectTrue(wheelAsked(BANNER_DEVICE), "dismissing ends it for good too");
  await animationFrames(2);
}

/**
 * The banner as it first appears: it is there, in one row, its entrance finished, so a picture of
 * it is the same each time.
 */
export async function wheelBannerWaits(): Promise<void> {
  await waitUntil(() => document.querySelector("[data-wheel-banner]") !== null, "the banner");
  await Promise.all(document.getAnimations().map((animation) => animation.finished));
  await animationFrames(2);
  expectOneRow();
  expectEqual(bannerRadios()[0]?.getAttribute("aria-checked"), "true", "Pan is chosen first");
}
